import { Capacitor, CapacitorCookies } from '@capacitor/core'
import QRCode from 'qrcode'
import { DESKTOP_UA, getJson, httpRequest } from './http'
import { extractQqUin } from './sources'
import type { SourceId } from './types'

/**
 * 手机端扫码/登录同步歌单（替代链接导入，与桌面同方向）：
 * 扫码登录本人 QQ / 网易云账号 → 拉本人歌单列表 → 用户勾选后逐个导入。
 * 手机上二维码供另一台设备扫，或截图后在 QQ/网易云 App 内扫一扫识别。
 * 已粘贴 Cookie 登录的也可直接同步列表，不强制扫码。
 *
 * 3.1.0 实测修「扫码授权了不登录」：旧手机版是桌面早期实现的移植，
 * 缺了桌面后来逐环补齐的整条 QQ 链——无 xlogin 预取（pt_login_sig 为空）、
 * ptqrlogin 的 action 传绝对时间戳、Referer 不是 xlogin 页、
 * authorize 只发 GET（官方码表 100012=非 POST，拿不到 code）、
 * authorize 前不派生 uin（graph 判定未登录 100035）、换 musickey 失败
 * 还被吞掉并拿只有 uin 的空壳登录态报成功。用户在手机 QQ 里点了确认，
 * 这边却永远登不上/登上也是空壳。本版按桌面 qrLogin.ts 已验证的顺序
 * 完整移植（clean-room 同为自写代码）：xlogin 预取 → ptqrshow(s=8 高清)
 * → ptqrlogin 轮询（action=已耗时）→ check_sig 逐跳收集 Cookie
 * → 派生 uin → authorize POST 表单（g_tk=hash5381(p_skey)，GET 兜底）
 * → QQLogin 换 musickey；换不到 musickey 按阶段报错，绝不假报成功。
 * Cookie 只落本机，诊断信息不含任何凭据值。
 */

export type QrState = 'waiting' | 'scanned' | 'expired' | 'success' | 'error'
export interface QrSession {
  platform: SourceId
  key: string
  jar: Map<string, string>
  createdAt: number
}
export interface QrStart { session: QrSession; qrImage: string }
export interface QrPoll { state: QrState; message: string; cookie?: string; diag?: string }

export interface RemotePlaylist {
  platform: SourceId
  remoteId: string
  name: string
  coverUrl: string
  trackCount: number
}

const NE_BASE = 'https://interface.music.163.com/api/login/qrcode'
const NE_SEED = 'os=pc; appver=3.0.0; osver=Microsoft-Windows-10-Professional-build-19041-64bit; channel=netease'
const QQ_APPID = '716027609'
const QQ_3RD_AID = '100497308'
const QQ_REDIRECT_URI = 'https://y.qq.com/portal/wx_redirect.html?login_type=2&s_url=https://y.qq.com/'
const QQ_XLOGIN_URL =
  'https://xui.ptlogin2.qq.com/cgi-bin/xlogin?appid=' + QQ_APPID +
  '&daid=383&style=33&login_text=' + encodeURIComponent('登录') +
  '&hide_title_bar=1&hide_border=1&target=self&s_url=' +
  encodeURIComponent('https://graph.qq.com/oauth2.0/login_jump') +
  `&pt_3rd_aid=${QQ_3RD_AID}`

const jarHeader = (jar: Map<string, string>) => [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ')
const jarNames = (jar: Map<string, string>) => [...jar.keys()].sort().join(',')
/** 3.1.1 根因修：iOS CapacitorHttp(URLSession) 不保证 disableRedirects，
 * check_sig 自动跟跳时中间 302 的 Set-Cookie(p_skey) 不回 JS，jar 里
 * 永远没 p_skey →「已确认但登录态未建立」。票据其实进了原生
 * HTTPCookieStorage，从原生仓按域回收并入 jar（取码前已清仓，不串旧票）。 */
async function harvestNativeCookies(jar: Map<string, string>): Promise<void> {
  if (!Capacitor.isNativePlatform()) return
  for (const url of ['https://ssl.ptlogin2.qq.com/','https://xui.ptlogin2.qq.com/','https://graph.qq.com/','https://y.qq.com/','https://u.y.qq.com/','https://qq.com/']) {
    try {
      const got = await CapacitorCookies.getCookies({ url })
      for (const [k, v] of Object.entries(got ?? {})) if (v) jar.set(k, String(v))
    } catch { /* 单域失败不阻断 */ }
  }
}

function mergeCookieString(jar: Map<string, string>, cookie: string) {
  for (const part of cookie.split(';')) {
    const eq = part.indexOf('=')
    if (eq > 0) jar.set(part.slice(0, eq).trim(), part.slice(eq + 1).trim())
  }
}

/**
 * 原生层把多条 Set-Cookie 合并成一串（iOS allHeaderFields 以逗号拼、
 * 浏览器回退以换行拼），拆开逐条并入 jar；空值/已过期视为删除，
 * 免得旧 qrsig/p_skey 残留在 jar 里把新会话带偏。
 * 切分只认「逗号后跟 token=」，Expires 日期里的逗号不误切。
 */
function mergeSetCookieHeader(jar: Map<string, string>, header: string | undefined) {
  if (!header) return
  const lines = header.includes('\n')
    ? header.split('\n')
    : header.split(/,\s*(?=[^;,=]+?=)/)
  for (const line of lines) {
    const pair = line.split(';')[0]?.trim()
    const eq = pair?.indexOf('=') ?? -1
    if (!pair || eq <= 0) continue
    const name = pair.slice(0, eq).trim()
    const value = pair.slice(eq + 1).trim().replace(/^"|"$/g, '')
    const expired =
      !value || /expires=Thu, 01 Jan 1970/i.test(line) || /max-age=0(?:;|$)/i.test(line)
    if (expired) jar.delete(name)
    else jar.set(name, value)
  }
}

function qqQrToken(qrsig: string): number {
  let hash = 0
  for (let i = 0; i < qrsig.length; i++) hash += (hash << 5) + qrsig.charCodeAt(i)
  return hash & 0x7fffffff
}

/** QQ g_tk：hash5381（authorize 表单签名用，入参通常是 p_skey） */
function qqGtk(skey: string): number {
  let hash = 5381
  for (let i = 0; i < skey.length; i++) hash += (hash << 5) + skey.charCodeAt(i)
  return hash & 0x7fffffff
}

/**
 * 解析 ptuiCB('code','0','redirect','0','msg','nick')：逐个扫描引号串，
 * 容忍参数间空格、双引号形态与昵称里的转义引号；旧正则在这些形态下
 * 整包解析失败，轮询永远停在「等待扫码」——授权了也不登录的又一真因。
 */
function parsePtuiCb(text: string): { code: string; redirect: string; message: string } | null {
  const start = text.indexOf('ptuiCB(')
  if (start < 0) return null
  const args: string[] = []
  let i = start + 'ptuiCB('.length
  while (i < text.length && args.length < 6) {
    while (i < text.length && /[\s,]/.test(text[i])) i++
    const quote = text[i]
    if (quote !== "'" && quote !== '"') break
    i++
    let value = ''
    while (i < text.length && text[i] !== quote) {
      if (text[i] === '\\' && i + 1 < text.length) i++
      value += text[i]
      i++
    }
    if (i >= text.length) return null
    i++
    args.push(value)
  }
  if (args.length < 1 || !/^-?\d+$/.test(args[0])) return null
  return { code: args[0], redirect: args[2] ?? '', message: args[4] ?? '' }
}

/**
 * 从 jar/重定向 URL 派生 uin 并写回 jar（o<uin>）。check_sig 只下发
 * p_uin/pt2gguin 时 graph.qq.com 认不出登录态（authorize 回 100035），
 * 必须在 authorize 前补齐 uin。
 */
function deriveQqUin(jar: Map<string, string>, redirectUrl = ''): string {
  const fromUrl = /[?&]uin=o?(\d{5,12})/.exec(redirectUrl)?.[1] ?? ''
  const raw =
    fromUrl ||
    (jar.get('uin') ?? '').replace(/^o/, '') ||
    (jar.get('p_uin') ?? '').replace(/^o/, '') ||
    (jar.get('pt2gguin') ?? '').replace(/^o/, '')
  const uin = /^\d{5,12}$/.test(raw) ? raw : ''
  if (uin) jar.set('uin', `o${uin}`)
  return uin
}

function buildQqAuthorizeForm(jar: Map<string, string>): Record<string, string> {
  const now = Date.now()
  return {
    response_type: 'code',
    client_id: QQ_3RD_AID,
    redirect_uri: QQ_REDIRECT_URI,
    scope: 'get_user_info,get_app_friends',
    state: 'state',
    switch: '',
    from_ptlogin: '1',
    src: '1',
    update_auth: '1',
    openapi: '1010_1030',
    g_tk: String(qqGtk(jar.get('p_skey') ?? jar.get('skey') ?? '')),
    auth_time: String(now),
    ui: `${now}-${Math.floor(Math.random() * 1e9)}`,
  }
}

function extractAuthorizeCode(finalUrl: string, body = ''): string {
  try {
    const code = new URL(finalUrl).searchParams.get('code')
    if (code) return code
  } catch { /* finalUrl 非法时只看 body */ }
  const m =
    /[?&]code=([A-Za-z0-9_-]{8,})/.exec(body) ??
    /"code"\s*:\s*"([A-Za-z0-9_-]{8,})"/.exec(body)
  return m?.[1] ?? ''
}

function extractQqErrorCode(finalUrl: string, body = ''): string {
  const text = `${finalUrl} ${body.slice(0, 4000)}`
  return /(?:error|errCode|code)[=:"'\s]+(10\d{4})\b/.exec(text)?.[1] ?? /\b(1000\d{2})\b/.exec(text)?.[1] ?? ''
}

function qqAuthorizeErrorMessage(errorCode: string): string {
  const known: Record<string, string> = {
    '100035': 'QQ 登录态未建立（authorize 判定未登录）',
    '100010': 'QQ 授权回调地址不合法',
    '100012': 'QQ 授权请求方式被拒绝',
    '100030': 'QQ 授权被拒绝或已取消',
  }
  const detail = known[errorCode] ?? 'QQ 授权换取登录凭据失败'
  return `扫码已确认，但${detail}${errorCode ? `（${errorCode}）` : ''}，正在刷新二维码请重扫，或改用粘贴 Cookie`
}

/** QQLogin 响应容错提取 musickey/musicid（req/req_0/嵌套形态都认） */
function parseMusickeyResponse(data: unknown): { musickey: string; musicid: string } {
  let musickey = ''
  let musicid = ''
  const visit = (node: unknown, depth: number): void => {
    if (!node || typeof node !== 'object' || depth > 6 || (musickey && musicid)) return
    const obj = node as Record<string, unknown>
    if (!musickey && typeof obj.musickey === 'string' && obj.musickey) musickey = obj.musickey
    if (!musicid) {
      const id = obj.musicid ?? obj.str_musicid
      if ((typeof id === 'string' || typeof id === 'number') && String(id)) musicid = String(id)
    }
    for (const v of Object.values(obj)) visit(v, depth + 1)
  }
  visit(data, 0)
  return { musickey, musicid }
}

function asRecord(data: unknown): Record<string, unknown> {
  if (typeof data === 'string') {
    try { return JSON.parse(data) as Record<string, unknown> } catch { return {} }
  }
  return (data ?? {}) as Record<string, unknown>
}

async function toBase64(data: unknown): Promise<string> {
  if (typeof data === 'string') return data.replace(/^data:image\/\w+;base64,/, '')
  let buf: Uint8Array
  if (data instanceof ArrayBuffer) buf = new Uint8Array(data)
  else if (data instanceof Uint8Array) buf = data
  else if (typeof Blob !== 'undefined' && data instanceof Blob) buf = new Uint8Array(await data.arrayBuffer())
  else return ''
  let bin = ''
  for (let i = 0; i < buf.length; i += 0x8000) {
    bin += String.fromCharCode(...buf.subarray(i, i + 0x8000))
  }
  return btoa(bin)
}

// ---------------- 网易云扫码 ----------------

async function startNeteaseQr(): Promise<QrStart> {
  const jar = new Map<string, string>()
  mergeCookieString(jar, NE_SEED)
  const res = await httpRequest(`${NE_BASE}/unikey`, {
    method: 'POST',
    data: 'type=3',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Referer: 'https://music.163.com/',
      Cookie: jarHeader(jar),
    },
    timeoutMs: 30000,
  })
  mergeSetCookieHeader(jar, res.headers['set-cookie'])
  const unikey = String(asRecord(res.data).unikey ?? '')
  if (!unikey) throw new Error('网易云二维码获取失败，请重试或改用粘贴 Cookie 登录')
  // SVG data URL：不依赖 canvas，WebView/预览环境都可渲染且不糊
  const svg = await QRCode.toString(`https://music.163.com/login?codekey=${unikey}`, {
    type: 'svg', width: 280, margin: 2, errorCorrectionLevel: 'M',
  })
  const qrImage = `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`
  return { session: { platform: 'netease', key: unikey, jar, createdAt: Date.now() }, qrImage }
}

async function pollNeteaseQr(session: QrSession): Promise<QrPoll> {
  const res = await httpRequest(`${NE_BASE}/client/login`, {
    method: 'POST',
    data: `key=${encodeURIComponent(session.key)}&type=3`,
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Referer: 'https://music.163.com/',
      Cookie: jarHeader(session.jar),
    },
    timeoutMs: 30000,
  })
  mergeSetCookieHeader(session.jar, res.headers['set-cookie'])
  const body = asRecord(res.data)
  const code = Number(body.code ?? 0)
  if (code === 803) {
    if (typeof body.cookie === 'string') mergeCookieString(session.jar, body.cookie)
    if (!session.jar.has('MUSIC_U')) {
      return { state: 'error', message: '网易云已确认登录但没拿到登录凭据，正在刷新二维码请重扫，或改用粘贴 Cookie' }
    }
    return { state: 'success', message: '登录成功', cookie: jarHeader(session.jar) }
  }
  if (code === 802) return { state: 'scanned', message: '已扫码，请在网易云 App 里确认登录' }
  if (code === 801) return { state: 'waiting', message: '等待扫码' }
  if (code === 800) return { state: 'expired', message: '二维码已过期，正在刷新…' }
  return { state: 'error', message: '网易云要求完成安全验证，换个网络重试，或改用粘贴 Cookie 登录' }
}

// ---------------- QQ 扫码 ----------------

async function startQqQr(): Promise<QrStart> {
  const jar = new Map<string, string>()
  // 1) 预取 xlogin 会话 Cookie（pt_login_sig/uikey/pt_local_token）：
  //    ptqrlogin 的 login_sig 与整串 Cookie 都来自这一步，跳过它
  //    ptlogin2 判定会话不完整——扫了确认了也登不上。但 xlogin 慢
  //    网络下可达 20s+，旧版 15s 超时后静默跳过、拿不完整会话出码。
  //    改法与桌面一致：最多等 6s（正常网络保浏览器顺序）；超时先
  //    出码，xlogin 后台继续（30s 上限）并入同一 jar（不覆盖已有
  //    键），轮询每轮现读 jar，login_sig 自然补上。
  const xloginDone = (async () => {
    try {
      const pre = await httpRequest(QQ_XLOGIN_URL, {
        headers: { Referer: 'https://graph.qq.com/' },
        timeoutMs: 30000,
      })
      const fresh = new Map<string, string>()
      mergeSetCookieHeader(fresh, pre.headers['set-cookie'])
      for (const [k, v] of fresh) if (!jar.has(k)) jar.set(k, v)
    } catch { /* 继续取码 */ }
  })()
  await Promise.race([xloginDone, new Promise((r) => setTimeout(r, 6000))])
  // 2) ptqrshow 取码：s=8 出 296px 高清图（s=3 仅 111px，放大模糊难扫），
  //    携带 xlogin 会话 Cookie，Referer 用 xlogin 页（浏览器真实顺序）
  const url =
    `https://ssl.ptlogin2.qq.com/ptqrshow?appid=${QQ_APPID}&e=2&l=M&s=8&d=72&v=4` +
    `&t=${Math.random()}&daid=383&pt_3rd_aid=${QQ_3RD_AID}`
  const res = await httpRequest(url, {
    headers: {
      Referer: QQ_XLOGIN_URL,
      ...(jar.size ? { Cookie: jarHeader(jar) } : {}),
    },
    responseType: 'blob',
    timeoutMs: 30000,
  })
  mergeSetCookieHeader(jar, res.headers['set-cookie'])
  const qrsig = jar.get('qrsig') ?? ''
  const b64 = await toBase64(res.data)
  if (res.status !== 200 || !qrsig || b64.length < 100) {
    throw new Error('QQ 二维码获取失败，请重试或改用粘贴 Cookie 登录')
  }
  return {
    session: { platform: 'qq', key: qrsig, jar, createdAt: Date.now() },
    qrImage: `data:image/png;base64,${b64}`,
  }
}

interface FollowResult { finalUrl: string; status: number; body: string; trace: string }

/**
 * 逐跳跟随重定向收集 Set-Cookie（自动重定向会丢中间票据）。
 * 整 jar 发送（含 pt_oauth_token，白名单挑拣会丢登录态）；每跳
 * Referer 更新为上一跳；终点 body 带回供 authorize 提取 code/错误码。
 */
async function followRedirects(
  startUrl: string,
  jar: Map<string, string>,
  referer: string,
  form?: Record<string, string>,
): Promise<FollowResult> {
  let url = startUrl
  let ref = referer
  let body = ''
  let status = 0
  const trace: string[] = []
  for (let hop = 0; hop < 8; hop++) {
    const isPost = hop === 0 && !!form
    const res = await httpRequest(url, {
      method: isPost ? 'POST' : 'GET',
      data: isPost ? new URLSearchParams(form).toString() : undefined,
      headers: {
        Referer: ref,
        Cookie: jarHeader(jar),
        ...(isPost ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
      },
      disableRedirects: true,
      timeoutMs: 30000,
    })
    mergeSetCookieHeader(jar, res.headers['set-cookie'])
    await harvestNativeCookies(jar)
    status = res.status
    trace.push(`${new URL(url).hostname}:${status}`)
    body = typeof res.data === 'string' ? res.data : JSON.stringify(res.data ?? '')
    const location = res.headers.location
    if (res.status >= 300 && res.status < 400 && location) {
      ref = url
      url = new URL(location, url).toString()
      continue
    }
    return { finalUrl: res.url || url, status, body, trace: trace.join('>') }
  }
  return { finalUrl: url, status, body, trace: trace.join('>') }
}

/** authorize 换 code（POST 表单优先，GET 兜底）→ QQLogin 换 musickey */
async function exchangeQqMusicKey(
  jar: Map<string, string>,
): Promise<{ musickey: string | null; errorCode: string; diag: string }> {
  let lastErrorCode = ''
  const diag: string[] = []
  const attempts: Array<() => Promise<FollowResult>> = [
    // GET 只回授权页 HTML 拿不到 code（100012=非 POST），必须 POST 表单
    () => followRedirects(
      'https://graph.qq.com/oauth2.0/authorize', jar, QQ_XLOGIN_URL, buildQqAuthorizeForm(jar)),
    () => followRedirects(
      'https://graph.qq.com/oauth2.0/authorize?response_type=code' +
        `&client_id=${QQ_3RD_AID}&redirect_uri=${encodeURIComponent(QQ_REDIRECT_URI)}` +
        '&scope=get_user_info,get_app_friends&state=state&display=pc',
      jar, QQ_XLOGIN_URL),
  ]
  for (const attempt of attempts) {
    let code = ''
    try {
      const landed = await attempt()
      code = extractAuthorizeCode(landed.finalUrl, landed.body)
      diag.push(`auth[${landed.trace}]code=${code ? 1 : 0}`)
      if (!code) {
        const errorCode = extractQqErrorCode(landed.finalUrl, landed.body)
        if (errorCode) lastErrorCode = errorCode
      }
    } catch { diag.push('auth=neterr'); continue }
    if (!code) continue
    // code 一次性：拿到就立刻换 musickey
    try {
      const uin = deriveQqUin(jar)
      const res = await httpRequest('https://u.y.qq.com/cgi-bin/musicu.fcg', {
        method: 'POST',
        data: {
          comm: { ct: 24, cv: 0, format: 'json', uin: uin ? Number(uin) : 0, authst: '', tmeLoginType: 2 },
          req: { module: 'QQConnectLogin.LoginServer', method: 'QQLogin', param: { code } },
        },
        headers: { 'Content-Type': 'application/json', Referer: 'https://y.qq.com/', Cookie: jarHeader(jar) },
        timeoutMs: 30000,
      })
      mergeSetCookieHeader(jar, res.headers['set-cookie'])
      await harvestNativeCookies(jar)
      const parsedKey = parseMusickeyResponse(res.data)
      const musickey = parsedKey.musickey || jar.get('qm_keyst') || jar.get('qqmusic_key') || ''
      const musicid = parsedKey.musicid
      diag.push(`qqlogin:${res.status}/req=${String((res.data as any)?.req?.code ?? (res.data as any)?.code ?? '?')}/key=${musickey ? 1 : 0}`)
      if (musickey) {
        if (musicid) jar.set('uin', `o${musicid.replace(/^o/, '')}`)
        jar.set('qm_keyst', musickey)
        jar.set('qqmusic_key', musickey)
        return { musickey, errorCode: '', diag: diag.join(' ') }
      }
    } catch { diag.push('qqlogin=neterr') /* code 已消费，下一轮 authorize 拿新 code 再试 */ }
  }
  return { musickey: null, errorCode: lastErrorCode, diag: diag.join(' ') }
}

async function pollQqQr(session: QrSession): Promise<QrPoll> {
  const u1 = encodeURIComponent('https://graph.qq.com/oauth2.0/login_jump')
  // action 是页面已耗时（毫秒），不是绝对时间戳；login_sig 取 xlogin 的 pt_login_sig
  const elapsed = Math.max(0, Date.now() - session.createdAt)
  const url =
    `https://ssl.ptlogin2.qq.com/ptqrlogin?u1=${u1}&ptqrtoken=${qqQrToken(session.key)}` +
    `&ptredirect=0&h=1&t=1&g=1&from_ui=1&ptlang=2052&action=0-0-${elapsed}` +
    `&js_ver=20032614&js_type=1&login_sig=${encodeURIComponent(session.jar.get('pt_login_sig') ?? '')}` +
    `&pt_uistyle=40&aid=${QQ_APPID}&daid=383&pt_3rd_aid=${QQ_3RD_AID}&from_ptqr=1&`
  // 状态轮询 8s 竞速：原生通道偶发挂起时旧版要等满 30s，期间
  // qrPolling 一直占位、interval 全空转，用户扫了也迟迟不见「已扫码」。
  // 只竞速状态查询本身；迟到响应直接丢弃（不并 jar、不与下一轮重叠
  // 回写）；确认后的 check_sig/换票链不截断，授权不白扫。
  let timer = 0
  const res = await Promise.race([
    httpRequest(url, {
      headers: { Referer: QQ_XLOGIN_URL, Cookie: jarHeader(session.jar) },
      timeoutMs: 8000,
    }),
    new Promise<null>((resolve) => {
      timer = window.setTimeout(() => resolve(null), 8000)
    }),
  ]).finally(() => window.clearTimeout(timer))
  if (!res) return { state: 'waiting', message: 'QQ 登录接口暂时无响应，正在重试…' }
  mergeSetCookieHeader(session.jar, res.headers['set-cookie'])
  const text = typeof res.data === 'string' ? res.data : JSON.stringify(res.data ?? '')
  const parsed = parsePtuiCb(text)
  if (!parsed || res.status !== 200) {
    // 接口偶发非 ptuiCB/非 200 不判死，但如实提示重试，
    // 不能伪装成正常「等待扫码」把真故障拖到二维码过期
    return { state: 'waiting', message: 'QQ 登录接口暂时无响应，正在重试…' }
  }
  if (parsed.code === '66' || parsed.code === '68' || parsed.code === '69') {
    return { state: 'waiting', message: '等待扫码' }
  }
  if (parsed.code === '67') return { state: 'scanned', message: '已扫码，请在手机 QQ 里确认登录' }
  if (parsed.code === '65') return { state: 'expired', message: '二维码已过期，正在刷新…' }
  if (parsed.code !== '0') {
    return {
      state: 'error',
      message: (parsed.message || 'QQ 扫码登录失败，正在刷新二维码请重扫，或改用粘贴 Cookie').slice(0, 120),
    }
  }
  // 成功：check_sig 逐跳换 p_skey/pt_oauth_token 等，再 authorize 换 musickey
  if (!parsed.redirect) {
    return { state: 'error', message: 'QQ 已确认登录但没拿到跳转凭据，正在刷新二维码请重扫，或改用粘贴 Cookie' }
  }
  let checkTrace = ''
  try {
    checkTrace = (await followRedirects(parsed.redirect, session.jar, QQ_XLOGIN_URL)).trace
    await harvestNativeCookies(session.jar)
    if (!session.jar.has('p_skey') && !session.jar.has('skey')) {
      // 原生仓回收偶发延迟：等 600ms 再收一次，仍无才判失败
      await new Promise((r) => setTimeout(r, 600))
      await harvestNativeCookies(session.jar)
    }
  } catch {
    return { state: 'error', message: 'QQ 已确认登录但换取登录凭据时网络失败，正在刷新二维码请重扫' }
  }
  // authorize 前派生 uin（graph 靠 uin 认人，只有 p_uin 会回 100035）
  deriveQqUin(session.jar, parsed.redirect)
  if (!session.jar.has('p_skey') && !session.jar.has('skey')) {
    return { state: 'error', diag: `check[${checkTrace}] cookies=${jarNames(session.jar)}`, message: `QQ 已确认登录但登录态未建立（诊断 check[${checkTrace}] cookies=${jarNames(session.jar)}），正在刷新二维码请重扫，或改用粘贴 Cookie` }
  }
  const exchange = await exchangeQqMusicKey(session.jar)
  if (!exchange.musickey) {
    // 不再拿只有 uin/p_skey 的空壳登录态假报成功：同步歌单/VIP 都会失败，
    // 表现为「授权了不登录」。按阶段报错并刷新二维码重扫。
    return { state: 'error', diag: exchange.diag, message: `${qqAuthorizeErrorMessage(exchange.errorCode)}（诊断 ${exchange.diag} cookies=${jarNames(session.jar)}）` }
  }
  if (!deriveQqUin(session.jar)) {
    return { state: 'error', message: 'QQ 已确认登录但没拿到账号信息，正在刷新二维码请重扫，或改用粘贴 Cookie' }
  }
  // 只落盘有用字段，避免把 qrsig 等临时票据存进设置
  const keep = ['uin', 'qm_keyst', 'qqmusic_key', 'p_skey', 'skey', 'pt2gguin', 'p_uin', 'RK', 'ptcz']
  const out = new Map<string, string>()
  for (const k of keep) {
    const v = session.jar.get(k)
    if (v) out.set(k, v)
  }
  return { state: 'success', message: '登录成功', cookie: jarHeader(out) }
}

export async function startQrLogin(platform: SourceId): Promise<QrStart> {
  // 原生 URLSession 会自动存/发 HTTPCookieStorage 里的 Cookie，与
  // 手工 jar 并行：上轮残留的 qrsig/p_skey 可能与本轮同名重复发送，
  // 服务端取到旧值即「扫了授权了却登不上」。取码前清掉原生残留，
  // 本轮全程只认手工 jar（App 不依赖 WebView Cookie）。
  if (Capacitor.isNativePlatform()) {
    await CapacitorCookies.clearAllCookies().catch(() => undefined)
  }
  let lastError: unknown = null
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return platform === 'qq' ? await startQqQr() : await startNeteaseQr()
    } catch (err) {
      lastError = err
      if (attempt < 2) await new Promise((r) => setTimeout(r, 800 * (attempt + 1)))
    }
  }
  throw lastError instanceof Error ? lastError : new Error('二维码获取失败，请重试')
}

export async function pollQrLogin(session: QrSession): Promise<QrPoll> {
  try {
    return session.platform === 'qq' ? await pollQqQr(session) : await pollNeteaseQr(session)
  } catch {
    return { state: 'waiting', message: '网络抖动，继续等待扫码…' }
  }
}

// ---------------- 登录后同步歌单列表（只列清单，勾选后再拉曲目） ----------------

const httpsCover = (url?: string) => (url ?? '').replace(/^http:\/\//i, 'https://')

async function fetchNeteaseRemote(cookie: string): Promise<RemotePlaylist[]> {
  const headers = { Referer: 'https://music.163.com/', Cookie: cookie }
  const acct = await getJson<{ profile?: { userId?: number }; account?: { id?: number } }>(
    'https://music.163.com/api/nuser/account/get', headers).catch(() => null)
  const uid = acct?.profile?.userId ?? acct?.account?.id
  if (!uid) throw new Error('网易云登录态无效，请重新扫码或更新 Cookie')
  const body = await getJson<{
    playlist?: Array<{ id?: number; name?: string; coverImgUrl?: string; trackCount?: number }>
  }>(`https://music.163.com/api/user/playlist?uid=${uid}&limit=100&offset=0`, headers)
  return (body.playlist ?? [])
    .filter((p) => p.id && p.name)
    .map((p) => ({
      platform: 'netease' as const,
      remoteId: String(p.id),
      name: p.name!,
      coverUrl: httpsCover(p.coverImgUrl),
      trackCount: p.trackCount ?? 0,
    }))
}

/** QQ 歌单清单在两处接口里形状不一，递归收集 dissid+名称+封面+曲数 */
function collectQqDiss(body: unknown, out: Map<string, RemotePlaylist>) {
  if (!body || typeof body !== 'object') return
  const o = body as Record<string, unknown>
  const id = o.dissid ?? o.tid ?? o.dirid
  const name = o.dissname ?? o.title ?? o.name
  if ((typeof id === 'string' || typeof id === 'number') && String(id).length >= 5
    && typeof name === 'string' && name && !out.has(String(id))) {
    const cover = o.logo ?? o.diss_cover ?? o.picurl ?? o.cover
    const count = o.song_cnt ?? o.songnum ?? o.total_song_num ?? o.song_count
    out.set(String(id), {
      platform: 'qq',
      remoteId: String(id),
      name,
      coverUrl: httpsCover(typeof cover === 'string' ? cover : ''),
      trackCount: typeof count === 'number' ? count : 0,
    })
  }
  for (const v of Object.values(o)) {
    if (Array.isArray(v)) v.forEach((x) => collectQqDiss(x, out))
    else if (v && typeof v === 'object') collectQqDiss(v, out)
  }
}

async function fetchQqRemote(cookie: string): Promise<RemotePlaylist[]> {
  const uin = extractQqUin(cookie)
  if (!uin) throw new Error('QQ 登录态无效，请重新扫码或更新 Cookie')
  const headers = { Referer: 'https://y.qq.com/', 'User-Agent': DESKTOP_UA, Cookie: cookie }
  const out = new Map<string, RemotePlaylist>()
  for (const url of [
    `https://c.y.qq.com/rsc/fcgi-bin/fcg_user_created_diss?hostUin=${uin}&sin=0&size=50&format=json&inCharset=utf8&outCharset=utf-8`,
    `https://c.y.qq.com/rsc/fcgi-bin/fcg_get_profile_homepage.fcg?cid=205360838&userid=${uin}&reqfrom=1&format=json`,
  ]) {
    const body = await getJson<unknown>(url, headers).catch(() => null)
    collectQqDiss(body, out)
  }
  return [...out.values()]
}

/** 同步本人歌单列表（不拉曲目）；未登录/登录态失效时抛人话错误 */
export async function fetchRemotePlaylists(platform: SourceId, cookie: string): Promise<RemotePlaylist[]> {
  if (!cookie) throw new Error('未登录，请先扫码或粘贴本人 Cookie')
  const list = platform === 'qq' ? await fetchQqRemote(cookie) : await fetchNeteaseRemote(cookie)
  if (!list.length) throw new Error('没拉到歌单，登录态可能已过期，请重新扫码')
  return list
}
