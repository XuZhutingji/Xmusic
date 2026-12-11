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
 * QQ 链与桌面 qrLogin.ts 同口径（2026-12-11 对照成熟开源实现的
 * 协议事实重写）：旧版自加的 xlogin 预取、check_sig 逐跳跟随、
 * 整 jar 送 authorize、surl 编码回调、四轮 authorize 兜底都不是
 * 官方链路的一环，反而让 graph 判会话不一致/回调不合法——真机即
 * 「授权了但登录态未建立」。极简顺序：ptqrshow 不带 Cookie 出码
 * → ptqrlogin 只带 qrsig 轮询 → 成功跳转取 uin+ptsigx，check_sig
 * 单跳不跟重定向换 p_skey → authorize 单次 POST 不跟重定向、
 * Cookie 只带 check_sig 那跳下发的、回调原文 surl 不编码，
 * code 在 302 Location → QQLogin 换 musickey；换不到按阶段报错，
 * 绝不假报成功。
 * Cookie 只落本机，诊断信息不含任何凭据值。
 */

export type QrState = 'waiting' | 'scanned' | 'expired' | 'success' | 'error'
export interface QrSession {
  platform: SourceId
  key: string
  jar: Map<string, string>
  createdAt: number
}
export interface QrStart { session: QrSession; qrImage: string; diag?: string }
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
// 回调与注册值逐字一致：login_type=1 + surl 原文不编码
// （旧版编码 surl 会被 authorize 判回调不合法/不下发 code）
const QQ_REDIRECT_URI =
  'https://y.qq.com/portal/wx_redirect.html?login_type=1&surl=https://y.qq.com/'
const QQ_XUI_REFERER = 'https://xui.ptlogin2.qq.com/'

const jarHeader = (jar: Map<string, string>) => [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ')
const jarNames = (jar: Map<string, string>) => [...jar.keys()].sort().join(',')
/** 3.1.1 根因修：iOS CapacitorHttp(URLSession) 不保证 disableRedirects，
 * check_sig 自动跟跳时中间 302 的 Set-Cookie(p_skey) 不回 JS，jar 里
 * 永远没 p_skey →「已确认但登录态未建立」。票据其实进了原生
 * HTTPCookieStorage，从原生仓按域回收并入 jar（取码前已清仓，不串旧票）。 */
/**
 * 登录票据类 Cookie（与桌面 PROTECTED_AUTH_COOKIES 同口径）：jar 只按
 * 名字存、没有域名作用域，后续跳对另一域名下发的同名空值/异值会把
 * 刚收集到的 p_skey 删掉或覆盖成另一作用域的票据，authorize 拿错票
 * 判未登录（100035）。票据一旦拿到非空值，本会话内不被空值删除、
 * 不被异值覆盖（每轮扫码都是新 jar 且取码前清原生仓，无跨会话残留）。
 */
const PROTECTED_AUTH_COOKIES = new Set([
  'p_skey', 'skey', 'uin', 'p_uin', 'pt2gguin', 'qm_keyst', 'qqmusic_key', 'pt_oauth_token', 'MUSIC_U',
])

async function harvestNativeCookies(jar: Map<string, string>): Promise<void> {
  if (!Capacitor.isNativePlatform()) return
  for (const url of ['https://ssl.ptlogin2.qq.com/','https://xui.ptlogin2.qq.com/','https://graph.qq.com/','https://y.qq.com/','https://u.y.qq.com/','https://qq.com/','https://music.163.com/','https://interface.music.163.com/']) {
    try {
      const got = await CapacitorCookies.getCookies({ url })
      for (const [k, v] of Object.entries(got ?? {})) {
        if (!v) continue
        // 票据首值优先：原生仓按域回收时后扫到的域（qq.com）同名异值
        // 不许覆盖先到的（graph/y.qq 作用域），与桌面 jar 保护一致
        if (PROTECTED_AUTH_COOKIES.has(k) && jar.has(k)) continue
        jar.set(k, String(v))
      }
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
    if (PROTECTED_AUTH_COOKIES.has(name) && jar.has(name)) continue // 票据不被空值删/异值覆盖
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
    ui: (globalThis.crypto?.randomUUID?.() ?? `${now}-${Math.floor(Math.random() * 1e9)}`),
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
  const diag = `stage=netease-poll code=${code} cookies=${jarNames(session.jar)}`
  if (code === 803) {
    if (typeof body.cookie === 'string') mergeCookieString(session.jar, body.cookie)
    if (!session.jar.has('MUSIC_U')) {
      // 原生层跟重定向/Set-Cookie 不回 JS 时 MUSIC_U 只进原生仓，回收一次
      await harvestNativeCookies(session.jar)
    }
    if (!session.jar.has('MUSIC_U')) {
      return { state: 'error', diag, message: '网易云已确认登录但没拿到登录凭据，正在刷新二维码请重扫，或改用粘贴 Cookie' }
    }
    return { state: 'success', message: '登录成功', cookie: jarHeader(session.jar), diag }
  }
  if (code === 802) return { state: 'scanned', message: '已扫码，请在网易云 App 里确认登录', diag }
  if (code === 801) return { state: 'waiting', message: '等待扫码', diag }
  if (code === 800) return { state: 'expired', message: '二维码已过期，正在刷新…', diag }
  return { state: 'error', diag, message: '网易云要求完成安全验证，换个网络重试，或改用粘贴 Cookie 登录' }
}

// ---------------- QQ 扫码 ----------------

async function startQqQr(): Promise<QrStart> {
  const jar = new Map<string, string>()
  // ptqrshow 不带任何 Cookie（旧版 xlogin 预取整串会话 Cookie 再
  // 出码、轮询整 jar 携带，ptlogin2 判会话不一致时确认后换票失败）
  const url =
    `https://ssl.ptlogin2.qq.com/ptqrshow?appid=${QQ_APPID}&e=2&l=M&s=8&d=72&v=4` +
    `&t=${Math.random()}&daid=383&pt_3rd_aid=${QQ_3RD_AID}`
  const res = await httpRequest(url, {
    headers: { Referer: QQ_XUI_REFERER },
    responseType: 'blob',
    timeoutMs: 30000,
  })
  mergeSetCookieHeader(jar, res.headers['set-cookie'])
  if (!jar.has('qrsig')) await harvestNativeCookies(jar)
  const qrsig = jar.get('qrsig') ?? ''
  const b64 = await toBase64(res.data)
  const diag = `stage=ptqrshow status=${res.status} hasQrsig=${Boolean(qrsig)} cookies=${jarNames(jar)}`
  if (res.status !== 200 || !qrsig || b64.length < 100) {
    throw new Error(`QQ 二维码获取失败，请重试或改用粘贴 Cookie 登录（诊断 ${diag}）`)
  }
  return {
    session: { platform: 'qq', key: qrsig, jar, createdAt: Date.now() },
    qrImage: `data:image/png;base64,${b64}`,
    diag,
  }
}

/**
 * check_sig 单跳换 p_skey：成功跳转 URL 里取 uin+ptsigx 按官方参数
 * 重组，GET 不跟重定向、不带 Cookie，p_skey 在这跳 Set-Cookie 里。
 * 旧版逐跳跟随 login_jump，中间跳同名空值/异值污染票据，
 * authorize 判未登录（100035）。iOS 原生层若仍自动跟跳，
 * p_skey 只进原生 Cookie 仓，回收一次兜底。
 */
async function fetchQqAuthJar(redirect: string): Promise<{ jar: Map<string, string>; status: number; trace: string }> {
  const jar = new Map<string, string>()
  let uin = ''
  let ptsigx = ''
  try {
    const u = new URL(redirect)
    uin = u.searchParams.get('uin') ?? ''
    ptsigx = u.searchParams.get('ptsigx') ?? ''
  } catch { /* 跳转 URL 非法 */ }
  if (!uin || !ptsigx) return { jar, status: 0, trace: 'no-uin-sigx' }
  const q = new URLSearchParams({
    uin, pttype: '1', service: 'ptqrlogin', nodirect: '0', ptsigx,
    s_url: 'https://graph.qq.com/oauth2.0/login_jump', ptlang: '2052',
    ptredirect: '100', aid: QQ_APPID, daid: '383', j_later: '0',
    low_login_hour: '0', regmaster: '0', pt_login_type: '3', pt_aid: '0',
    pt_aaid: '16', pt_light: '0', pt_3rd_aid: QQ_3RD_AID,
  })
  const res = await httpRequest(`https://ssl.ptlogin2.graph.qq.com/check_sig?${q.toString()}`, {
    headers: { Referer: QQ_XUI_REFERER },
    disableRedirects: true,
    timeoutMs: 30000,
  })
  mergeSetCookieHeader(jar, res.headers['set-cookie'])
  if (!jar.has('p_skey')) {
    await harvestNativeCookies(jar)
    if (!jar.has('p_skey')) {
      await new Promise((r) => setTimeout(r, 600))
      await harvestNativeCookies(jar)
    }
  }
  if (!jar.has('uin')) jar.set('uin', `o${uin.replace(/^o/, '')}`)
  return { jar, status: res.status, trace: `check_sig:${res.status}` }
}

/**
 * authorize 单次 POST 换 code（不跟重定向，code 在 302 Location；
 * Cookie 只带 check_sig 那跳下发的）→ QQLogin 换 musickey。
 * iOS 若自动跟跳到 wx_redirect，code 在最终 res.url 里，同样提取。
 */
async function exchangeQqMusicKey(
  authJar: Map<string, string>,
): Promise<{ musickey: string | null; errorCode: string; diag: string }> {
  const diag: string[] = []
  let code = ''
  let lastErrorCode = ''
  try {
    const res = await httpRequest('https://graph.qq.com/oauth2.0/authorize', {
      method: 'POST',
      data: new URLSearchParams(buildQqAuthorizeForm(authJar)).toString(),
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Cookie: jarHeader(authJar),
      },
      disableRedirects: true,
      timeoutMs: 30000,
    })
    mergeSetCookieHeader(authJar, res.headers['set-cookie'])
    const location = res.headers.location ?? ''
    const body = typeof res.data === 'string' ? res.data : JSON.stringify(res.data ?? '')
    code = extractAuthorizeCode(location || res.url || '', body)
    if (!code) lastErrorCode = extractQqErrorCode(location || res.url || '', body)
    diag.push(`auth:${res.status}/code=${code ? 1 : 0}${lastErrorCode ? `/err=${lastErrorCode}` : ''}`)
  } catch { diag.push('auth=neterr') }
  if (!code) return { musickey: null, errorCode: lastErrorCode, diag: diag.join(' ') }
  try {
    const res = await httpRequest('https://u.y.qq.com/cgi-bin/musicu.fcg', {
      method: 'POST',
      data: {
        comm: {
          ct: 24, cv: 4747474, platform: 'yqq.json', chid: '0', uin: 0,
          g_tk: 5381, g_tk_new_20200303: 5381, format: 'json',
          inCharset: 'utf-8', outCharset: 'utf-8', notice: 0, need_new_code: 1,
          tmeLoginType: 2,
        },
        req_0: { module: 'QQConnectLogin.LoginServer', method: 'QQLogin', param: { code } },
      },
      headers: { 'Content-Type': 'application/json' },
      timeoutMs: 30000,
    })
    mergeSetCookieHeader(authJar, res.headers['set-cookie'])
    const parsedKey = parseMusickeyResponse(res.data)
    const musickey = parsedKey.musickey || authJar.get('qm_keyst') || authJar.get('qqmusic_key') || ''
    const reqCode = (res.data as any)?.req_0?.code ?? (res.data as any)?.req?.code ?? (res.data as any)?.code ?? '?'
    diag.push(`qqlogin:${res.status}/req=${String(reqCode)}/key=${musickey ? 1 : 0}`)
    if (musickey) {
      if (parsedKey.musicid) authJar.set('uin', `o${parsedKey.musicid.replace(/^o/, '')}`)
      authJar.set('qm_keyst', musickey)
      authJar.set('qqmusic_key', musickey)
      return { musickey, errorCode: '', diag: diag.join(' ') }
    }
  } catch { diag.push('qqlogin=neterr') }
  return { musickey: null, errorCode: lastErrorCode, diag: diag.join(' ') }
}

async function pollQqQr(session: QrSession): Promise<QrPoll> {
  const u1 = encodeURIComponent('https://graph.qq.com/oauth2.0/login_jump')
  // 只带 qrsig、无 login_sig；action 为当前毫秒时间戳
  const url =
    `https://ssl.ptlogin2.qq.com/ptqrlogin?u1=${u1}&ptqrtoken=${qqQrToken(session.key)}` +
    `&ptredirect=0&h=1&t=1&g=1&from_ui=1&ptlang=2052&action=0-0-${Date.now()}` +
    `&js_ver=20102616&js_type=1&pt_uistyle=40&aid=${QQ_APPID}&daid=383&pt_3rd_aid=${QQ_3RD_AID}&has_onekey=1`
  // 单飞轮询、25s 上限（与桌面 QQ_POLL_TIMEOUT_MS 同口径）：旧手机版
  // 8s 竞速掐断，QQ 接口在慢网络/被限速时单请求可达 20s+，每一轮
  // 都在响应到达前被自己掐掉，状态永远推进不了——真机即「扫了/
  // 确认了没反应」（桌面已修、手机漏改）。轮询本就单飞（qrPolling
  // 占位），放宽只让状态晚点到、不会叠请求。迟到响应仍丢弃不并 jar。
  const pollStartedAt = Date.now()
  let timer = 0
  const res = await Promise.race([
    httpRequest(url, {
      headers: { Referer: QQ_XUI_REFERER, Cookie: `qrsig=${session.key}` },
      timeoutMs: 25000,
    }),
    new Promise<null>((resolve) => {
      timer = window.setTimeout(() => resolve(null), 25000)
    }),
  ]).finally(() => window.clearTimeout(timer))
  const pollMs = Date.now() - pollStartedAt
  if (!res) {
    return { state: 'waiting', diag: `stage=ptqrlogin status=timeout ms=${pollMs} cookies=${jarNames(session.jar)}`, message: 'QQ 登录接口暂时无响应，正在重试…' }
  }
  mergeSetCookieHeader(session.jar, res.headers['set-cookie'])
  const text = typeof res.data === 'string' ? res.data : JSON.stringify(res.data ?? '')
  const parsed = parsePtuiCb(text)
  if (!parsed || res.status !== 200) {
    // 接口偶发非 ptuiCB/非 200 不判死，但如实提示重试，
    // 不能伪装成正常「等待扫码」把真故障拖到二维码过期
    return { state: 'waiting', diag: `stage=ptqrlogin status=${res.status} parsed=${Boolean(parsed)} ms=${pollMs} cookies=${jarNames(session.jar)}`, message: 'QQ 登录接口暂时无响应，正在重试…' }
  }
  const pollDiag = `stage=ptqrlogin code=${parsed.code} ms=${pollMs} cookies=${jarNames(session.jar)}`
  if (parsed.code === '66' || parsed.code === '68' || parsed.code === '69') {
    return { state: 'waiting', message: '等待扫码', diag: pollDiag }
  }
  if (parsed.code === '67') return { state: 'scanned', message: '已扫码，请在手机 QQ 里确认登录', diag: pollDiag }
  if (parsed.code === '65') return { state: 'expired', message: '二维码已过期，正在刷新…', diag: pollDiag }
  if (parsed.code !== '0') {
    return {
      state: 'error',
      diag: pollDiag,
      message: (parsed.message || 'QQ 扫码登录失败，正在刷新二维码请重扫，或改用粘贴 Cookie').slice(0, 120),
    }
  }
  // 成功：check_sig 单跳换 p_skey，再 authorize 换 musickey
  let authJar: Map<string, string>
  let checkTrace = ''
  try {
    const got = await fetchQqAuthJar(parsed.redirect)
    authJar = got.jar
    checkTrace = got.trace
  } catch {
    return { state: 'error', message: 'QQ 已确认登录但换取登录凭据时网络失败，正在刷新二维码请重扫' }
  }
  deriveQqUin(authJar, parsed.redirect)
  if (!authJar.has('p_skey')) {
    return { state: 'error', diag: `check[${checkTrace}] cookies=${jarNames(authJar)}`, message: `QQ 已确认登录但登录态未建立（诊断 check[${checkTrace}] cookies=${jarNames(authJar)}），正在刷新二维码请重扫，或改用粘贴 Cookie` }
  }
  const exchange = await exchangeQqMusicKey(authJar)
  if (!exchange.musickey) {
    return { state: 'error', diag: exchange.diag, message: `${qqAuthorizeErrorMessage(exchange.errorCode)}（诊断 ${exchange.diag} cookies=${jarNames(authJar)}）` }
  }
  for (const [k, v] of authJar) session.jar.set(k, v)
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
  return { state: 'success', message: '登录成功', cookie: jarHeader(out), diag: `stage=success cookies=${jarNames(out)}` }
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
