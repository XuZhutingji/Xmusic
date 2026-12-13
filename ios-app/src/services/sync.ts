import { Capacitor, CapacitorCookies } from '@capacitor/core'
import QRCode from 'qrcode'
import { DESKTOP_UA, getJson, httpRequest, postJson } from './http'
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
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err)
    return {
      state: 'waiting',
      message: '网络抖动，继续等待扫码…',
      diag: `stage=poll platform=${session.platform} err=${detail.slice(0, 80)}`,
    }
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
  // 与桌面同口径分页拉全（旧版只拉第一页 100 个，歌单多的账号后面全丢）
  const out: RemotePlaylist[] = []
  const seen = new Set<string>()
  for (let page = 0; page < 10; page++) {
    const body = await getJson<{
      playlist?: Array<{ id?: number; name?: string; coverImgUrl?: string; trackCount?: number }>
      more?: boolean
    }>(`https://music.163.com/api/user/playlist?uid=${uid}&limit=100&offset=${page * 100}`, headers)
    const batch = (body.playlist ?? []).filter((p) => p.id && p.name)
    for (const p of batch) {
      const remoteId = String(p.id)
      if (seen.has(remoteId)) continue
      seen.add(remoteId)
      out.push({
        platform: 'netease' as const,
        remoteId,
        name: p.name!,
        coverUrl: httpsCover(p.coverImgUrl),
        trackCount: Number(p.trackCount ?? 0) || 0,
      })
    }
    if (batch.length < 100 || body.more === false) break
  }
  // 首数为 0 的逐个查详情总数补上（与桌面 fetchNeteasePlaylistCount 同口径，
  // 旧版手机网易云没有这一步，缺字段的歌单直接显示 0 首）
  const zero = out.filter((i) => !i.trackCount)
  for (let i = 0; i < zero.length; i += 8) {
    await Promise.all(zero.slice(i, i + 8).map(async (item) => {
      const detail = await getJson<{
        playlist?: { trackCount?: number; trackIds?: unknown[] }
      }>(`https://music.163.com/api/v6/playlist/detail?id=${encodeURIComponent(item.remoteId)}`,
        headers).catch(() => null)
      item.trackCount =
        Number(detail?.playlist?.trackCount ?? detail?.playlist?.trackIds?.length ?? 0) || 0
    }))
  }
  return out
}

/**
 * QQ 歌单首数提取（与桌面 syncPlaylists 同口径，2026-12-12 真机
 * 「两个歌单显示零首」修复）：数值字段字符串数字也认（旧版只认
 * number 类型，接口回 "123" 就变 0），再认 subtitle 里的「123首」。
 */
function qqTrackCount(o: Record<string, unknown>): number {
  for (const k of ['song_cnt', 'songnum', 'song_num', 'total_song_num', 'trackCount',
    'song_count', 'songCnt', 'total', 'total_num', 'num', 'count', 'diss_song_cnt']) {
    const n = Number(o[k] ?? 0) || 0
    if (n > 0) return n
  }
  for (const k of ['subtitle', 'desc', 'description']) {
    const m = /(\d+)\s*首/.exec(String(o[k] ?? ''))
    if (m) return Number(m[1]) || 0
  }
  return 0
}

/** QQ 歌单清单在各接口里形状不一，递归收集 dissid+名称+封面+曲数；
 *  同一歌单多处出现时封面/首数各自独立补（先到的一份可能缺首数） */
function collectQqDiss(body: unknown, out: Map<string, RemotePlaylist>) {
  if (!body || typeof body !== 'object') return
  const o = body as Record<string, unknown>
  // dirid 是目录号（201 我喜欢等）不是 dissid，拿它拉歌单必失败，只认 dissid/tid
  const id = o.dissid ?? o.tid
  const name = o.dissname ?? o.title ?? o.name
  if ((typeof id === 'string' || typeof id === 'number') && /^\d{5,}$/.test(String(id))
    && typeof name === 'string' && name) {
    const cover = o.logo ?? o.diss_cover ?? o.picurl ?? o.pic_url ?? o.cover ?? o.imgurl
    const coverUrl = httpsCover(typeof cover === 'string' ? cover : '')
    const trackCount = qqTrackCount(o)
    const prev = out.get(String(id))
    if (!prev) {
      out.set(String(id), { platform: 'qq', remoteId: String(id), name, coverUrl, trackCount })
    } else {
      if (!prev.coverUrl && coverUrl) prev.coverUrl = coverUrl
      if (!prev.trackCount && trackCount) prev.trackCount = trackCount
    }
  }
  for (const v of Object.values(o)) {
    if (Array.isArray(v)) v.forEach((x) => collectQqDiss(x, out))
    else if (v && typeof v === 'object') collectQqDiss(v, out)
  }
}

/** 列表里首数仍为 0 的歌单，逐个查详情总数补上（只拿总数不拉曲目） */
async function backfillQqCounts(list: RemotePlaylist[], cookie: string): Promise<void> {
  // 不封顶 12 个（歌单多时第 13 个起仍 0 首）；每批 8 个并发补完全部
  const zero = list.filter((i) => !i.trackCount)
  for (let i = 0; i < zero.length; i += 8) {
  await Promise.all(zero.slice(i, i + 8).map(async (item) => {
    const url = 'https://c.y.qq.com/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg'
      + `?type=1&json=1&utf8=1&onlysong=0&nosign=1&disstid=${item.remoteId}`
      + '&song_begin=0&song_num=1&g_tk=5381&loginUin=0&hostUin=0&format=json'
      + '&inCharset=utf8&outCharset=utf-8&notice=0&platform=yqq.json&needNewCode=0'
    const body = await getJson<{ cdlist?: Array<{ total_song_num?: number; songlist?: unknown[] }> }>(
      url, { Referer: 'https://y.qq.com/', 'User-Agent': DESKTOP_UA, Cookie: cookie },
    ).catch(() => null)
    const cd = body?.cdlist?.[0]
    item.trackCount = Number(cd?.total_song_num ?? cd?.songlist?.length ?? 0) || 0
  }))
  }
}

async function fetchQqRemote(cookie: string): Promise<RemotePlaylist[]> {
  const uin = extractQqUin(cookie)
  if (!uin) throw new Error('QQ 登录态无效，请重新扫码或更新 Cookie')
  const headers = { Referer: 'https://y.qq.com/', 'User-Agent': DESKTOP_UA, Cookie: cookie }
  const gtk = qqGtk(/(?:^|;\s*)p_skey=([^;]+)/.exec(cookie)?.[1] ?? '')
  const out = new Map<string, RemotePlaylist>()
  for (const url of [
    `https://c.y.qq.com/rsc/fcgi-bin/fcg_user_created_diss?hostUin=${uin}&sin=0&size=100&g_tk=${gtk}&loginUin=${uin}&format=json&inCharset=utf8&outCharset=utf-8`,
    `https://c.y.qq.com/fav/fcgi-bin/fcg_get_profile_order_asset.fcg?ct=20&cid=205360956&userid=${uin}&reqtype=3&sin=0&ein=100&g_tk=${gtk}&loginUin=${uin}&format=json&inCharset=utf8&outCharset=utf-8`,
    `https://c.y.qq.com/rsc/fcgi-bin/fcg_get_profile_homepage.fcg?cid=205360838&userid=${uin}&reqfrom=1&g_tk=${gtk}&loginUin=${uin}&format=json`,
  ]) {
    const body = await getJson<unknown>(url, headers).catch(() => null)
    collectQqDiss(body, out)
  }
  const list = [...out.values()]
  await backfillQqCounts(list, cookie)
  return list
}

/** 同步本人歌单列表（不拉曲目）；未登录/登录态失效时抛人话错误 */
export async function fetchRemotePlaylists(platform: SourceId, cookie: string): Promise<RemotePlaylist[]> {
  if (!cookie) throw new Error('未登录，请先扫码或粘贴本人 Cookie')
  const list = platform === 'qq' ? await fetchQqRemote(cookie) : await fetchNeteaseRemote(cookie)
  if (!list.length) throw new Error('没拉到歌单，登录态可能已过期，请重新扫码')
  return list
}

// ---------------- 账号与会员状态（与桌面 qrLogin.ts 同口径） ----------------

export interface AccountProfile {
  platform: SourceId
  nickname: string
  isVip: boolean
  vipLabel: string
}

/** 深挖响应里 vip 相关数值字段的最大值（桌面 qqVipValueFromInfo 同口径，
 *  手机端多挖两层：主页接口的会员字段埋在 data.creator 更深处） */
function qqVipValueFromInfo(info: unknown, depth = 0): number {
  if (!info || typeof info !== 'object' || depth > 6) return 0
  let best = 0
  for (const [k, v] of Object.entries(info as Record<string, unknown>)) {
    if (/vip/i.test(k) && (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean')) {
      // vip_id/uin 类标识不是会员证据；到期/时间戳类字段必须未过期才算
      // （旧版任何 vip* 正数都算会员，过期会员的 vip_end_time 也 >0 会误报，
      // 且深挖先命中就不再走探针，真状态被时间戳盖掉）
      if (/(^|_)id$|uin|guid/i.test(k)) continue
      let n = v === true || v === 'true' ? 1 : Number(v) || 0
      if (!n && typeof v === 'string' && /end|expir|until|deadline/i.test(k)) {
        const t = Date.parse(v)
        if (!Number.isNaN(t)) n = t
      }
      // 只把时间戳量级的值按到期时刻判；vip_valid=1、剩余天数这类小数值仍是会员证据
      if ((/end|expir|until|deadline/i.test(k) && n > 1e8) || n > 1e9) {
        const ms = n > 1e12 ? n : n * 1000
        n = ms > Date.now() ? 1 : 0
      }
      if (n > best) best = n
    } else if (v && typeof v === 'object') {
      best = Math.max(best, qqVipValueFromInfo(v, depth + 1))
    }
  }
  return best
}

/**
 * Cookie 字段解析（真 VIP 被判非会员的手机端根因之一）：
 * 旧版 authst 用正则取字符串里先出现的 qm_keyst/qqmusic_key——扫码落盘
 * 顺序恰是 qm_keyst 在前，而 musicu 认的 authst 是 qqmusic_key；粘贴的
 * Cookie 里两者还可能一新一旧、带引号/URL 编码/换行/「Cookie:」前缀/
 * 重复字段，正则取到旧值或整串被原生层拒发，探针就按未登录回空 purl。
 * 这里逐字段解析：去前缀引号、票据字段解码、重复字段后值覆盖空值不
 * 覆盖、重组成干净的 Cookie 头；authst 候选 qqmusic_key 优先、
 * qm_keyst 兜底、最后还有「只带 Cookie 不带 authst」（与 sources.ts
 * 播放 vkey 同路）逐个试，任一拿到直链即算数。
 */
interface QqAuth {
  uin: string
  cookieHeader: string
  authstCandidates: string[]
  tmeLoginType: number
  pSkey: string
}

function parseQqAuth(cookie: string): QqAuth | null {
  const fields = new Map<string, string>()
  const text = cookie.replace(/^\s*cookie\s*:/i, '')
  for (const part of text.split(/[;\n]/)) {
    const eq = part.indexOf('=')
    if (eq <= 0) continue
    const name = part.slice(0, eq).trim()
    let value = part.slice(eq + 1).trim().replace(/^"|"$/g, '')
    if (!name || !value) continue
    if (/^(qm_keyst|qqmusic_key|p_skey|skey)$/.test(name) && value.includes('%')) {
      try { value = decodeURIComponent(value) } catch { /* 非编码原文，保留 */ }
    }
    fields.set(name, value)
  }
  let uin = ''
  for (const k of ['uin', 'p_uin', 'qqmusic_uin', 'pt2gguin']) {
    const raw = (fields.get(k) ?? '').replace(/^o/i, '')
    if (/^\d{5,12}$/.test(raw)) { uin = raw; break }
  }
  if (!uin) uin = extractQqUin(cookie)
  if (!uin) return null
  const authstCandidates = [...new Set(
    [fields.get('qqmusic_key') ?? '', fields.get('qm_keyst') ?? ''].filter(Boolean),
  )]
  // 补齐 musicu 认的字段名：只有 qqmusic_uin/qm_keyst 的粘贴 Cookie
  // 也能被服务端认出登录态（只补缺失，不覆盖已有值）
  if (!fields.has('uin')) fields.set('uin', `o${uin}`)
  if (authstCandidates.length) {
    if (!fields.has('qqmusic_key')) fields.set('qqmusic_key', authstCandidates[0])
    if (!fields.has('qm_keyst')) fields.set('qm_keyst', authstCandidates[0])
  }
  const loginType = Number(fields.get('tmeLoginType') ?? 0)
  return {
    uin,
    cookieHeader: [...fields.entries()].map(([k, v]) => `${k}=${v}`).join('; '),
    authstCandidates,
    tmeLoginType: loginType === 1 || loginType === 2 ? loginType : 2,
    pSkey: fields.get('p_skey') ?? '',
  }
}

/**
 * 清原生 Cookie 仓（真 VIP 被判非会员的另一手机端根因）：CapacitorHttp
 * 走原生 URLSession，扫码/接口响应下发的票据会进 HTTPCookieStorage 并
 * 被自动附带——「匿名对照」请求其实带着本人登录票据，同样拿到 purl，
 * 旧逻辑随即判非会员；带 Cookie 的请求也可能同名字段重复、服务端取
 * 到旧值。本 App 登录态只认手工 Cookie 头（见 startQrLogin），判定前
 * 与匿名探针前各清一次仓，让两组请求都只认我们显式给的头。
 */
async function clearNativeCookies(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return
  await CapacitorCookies.clearAllCookies().catch(() => undefined)
}

// 周杰伦长期绿钻独占曲三首（晴天两个版本 + 夜曲）：单曲下架/转免费/
// 接口对单曲抖动时其余探针仍能判定；逐曲与匿名对照，任一首「带本人
// Cookie 有直链、匿名没有」即会员，转免费的探针曲自动失效不误报。
const QQ_VIP_PROBE_MIDS = ['004YZbkL2MNHoY', '0039MnYb0qxYhV', '001zMQr71F1Qo8']

interface VkeyEntry { mid: string; purl: string; filename: string }

/**
 * 一次 vkey 探针请求。回 null = 无结论（网络异常/响应形状不对），
 * 与「接口明确回了但没有 purl」严格区分：旧版两者都算 false，一次
 * 抖动就把真会员判成非会员。auth 为 null 时是真匿名对照（不带
 * Cookie 头、uin=0、loginflag=0，调用前已清原生仓）。
 */
async function qqVkeyRequest(
  auth: QqAuth | null, authst: string, mids: string[], filenames?: string[],
): Promise<VkeyEntry[] | null> {
  try {
    const param: Record<string, unknown> = {
      guid: String(Math.floor(Math.random() * 9_000_000_000) + 1_000_000_000),
      songmid: mids,
      songtype: mids.map(() => 0),
      uin: auth ? auth.uin : '0',
      loginflag: auth ? 1 : 0,
      platform: '20',
    }
    if (filenames) param.filename = filenames
    const data = await postJson<{
      req_0?: { data?: { midurlinfo?: Array<{ purl?: string; filename?: string; songmid?: string }> } }
      req?: { data?: { midurlinfo?: Array<{ purl?: string; filename?: string; songmid?: string }> } }
    }>(
      'https://u.y.qq.com/cgi-bin/musicu.fcg',
      {
        comm: {
          ct: 24, cv: 0, format: 'json',
          uin: auth ? Number(auth.uin) : 0,
          authst,
          tmeLoginType: auth?.tmeLoginType ?? 2,
        },
        req_0: { module: 'vkey.GetVkeyServer', method: 'CgiGetVkey', param },
      },
      { Referer: 'https://y.qq.com/', ...(auth ? { Cookie: auth.cookieHeader } : {}) },
    )
    const infos = data?.req_0?.data?.midurlinfo ?? data?.req?.data?.midurlinfo
    if (!Array.isArray(infos)) return null
    return infos.map((info, i) => ({
      mid: typeof info?.songmid === 'string' && info.songmid ? info.songmid : (mids[i] ?? ''),
      purl: typeof info?.purl === 'string' ? info.purl : '',
      filename: typeof info?.filename === 'string' ? info.filename : '',
    }))
  } catch {
    return null
  }
}

/** 无结论时重试（明确回空 purl 不重试）；重试仍无结论回 null */
async function qqVkeyRequestRetry(
  auth: QqAuth | null, authst: string, mids: string[], filenames?: string[],
): Promise<VkeyEntry[] | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const got = await qqVkeyRequest(auth, authst, mids, filenames)
    if (got) return got
    if (attempt < 2) await new Promise((r) => setTimeout(r, 500 * (attempt + 1)))
  }
  return null
}

const purlMidsOf = (entries: VkeyEntry[]) =>
  new Set(entries.filter((e) => e.purl && e.mid).map((e) => e.mid))

/**
 * 带本人登录态探三首独占曲，拿到 purl 的 mid 集合。
 * authst 逐候选试（qqmusic_key → qm_keyst → 只带 Cookie）：某候选
 * 明确回空 purl 才换下一个；网络无结论则停（换候选也只会再超时）。
 * 首轮回 filename 却无 purl 时按 sources.ts 播放同路，用 filename 里
 * 的 media_mid 拼 M500/C400 音质档再探一次（部分曲默认档不下发 purl）。
 */
async function probeQqVipAuthMids(auth: QqAuth): Promise<Set<string>> {
  for (const authst of [...auth.authstCandidates, '']) {
    const entries = await qqVkeyRequestRetry(auth, authst, QQ_VIP_PROBE_MIDS)
    if (!entries) break
    const got = purlMidsOf(entries)
    if (got.size) return got
    const mids: string[] = []
    const filenames: string[] = []
    for (const e of entries) {
      const mediaMid = /^(?:M800|M500|C400|RS01)(.+)\.(?:mp3|m4a)$/.exec(e.filename)?.[1]
      if (!e.mid || !mediaMid) continue
      mids.push(e.mid, e.mid)
      filenames.push(`M500${mediaMid}.mp3`, `C400${mediaMid}.m4a`)
    }
    if (filenames.length) {
      const retry = await qqVkeyRequestRetry(auth, authst, mids, filenames)
      if (retry && purlMidsOf(retry).size) return purlMidsOf(retry)
    }
  }
  return new Set()
}

/**
 * 探针判定会员：带本人 Cookie 有直链、匿名没有 → 会员。
 * 异常不误判：带 Cookie 一侧无结论/无直链不声称会员；匿名一侧重试
 * 后仍无结论时不推翻已拿到的直链证据（探针曲为长期独占且已清原生
 * 仓防对照污染，一次匿名接口抖动不该把真会员打回非会员）。
 */
async function probeQqVip(auth: QqAuth): Promise<boolean> {
  const authMids = await probeQqVipAuthMids(auth)
  if (!authMids.size) return false
  await clearNativeCookies() // 带 Cookie 的探针响应可能又往原生仓塞了票据
  const anonEntries = await qqVkeyRequestRetry(null, '', QQ_VIP_PROBE_MIDS)
  if (!anonEntries) return true
  const anonMids = purlMidsOf(anonEntries)
  return [...authMids].some((mid) => !anonMids.has(mid))
}

/** 基础信息接口：昵称 + 深挖会员字段；authst 逐候选试到有昵称为止 */
async function fetchQqBaseInfo(auth: QqAuth): Promise<{ nickname: string; isVip: boolean }> {
  for (const authst of [...auth.authstCandidates, '']) {
    try {
      const data = await postJson<{ req?: { data?: Record<string, unknown> } }>(
        'https://u.y.qq.com/cgi-bin/musicu.fcg',
        {
          comm: {
            ct: 24, cv: 0, format: 'json', uin: Number(auth.uin),
            authst, tmeLoginType: auth.tmeLoginType,
          },
          req: {
            module: 'userInfo.BaseUserInfoServer',
            method: 'get_user_baseinfo_v2',
            param: { vec_uin: [auth.uin] },
          },
        },
        { Referer: 'https://y.qq.com/', Cookie: auth.cookieHeader },
      )
      const d = (data?.req?.data ?? {}) as Record<string, unknown>
      const map = (d.map_userinfo ?? {}) as Record<string, Record<string, unknown>>
      const info = map[auth.uin] ?? (d.userinfo as Record<string, unknown> | undefined) ?? d
      const nickname = String(info?.nick ?? info?.nickname ?? '')
      const isVip = qqVipValueFromInfo(info) > 0 || qqVipValueFromInfo(d) > 0
      if (nickname || isVip) return { nickname, isVip }
    } catch { /* 换下一个 authst 候选；全失败回空，由主页接口/探针兜底 */ }
  }
  return { nickname: '', isVip: false }
}

/**
 * 个人主页接口（歌单同步已在用同一接口）：creator 子树里常带会员
 * 字段与昵称，作为基础信息接口之外的第二会员信号；只挖 creator/
 * userinfo 子树，避免把关注列表里别人的 vip 标记算到本人头上。
 */
async function fetchQqHomepageInfo(auth: QqAuth): Promise<{ nickname: string; isVip: boolean }> {
  try {
    const url = 'https://c.y.qq.com/rsc/fcgi-bin/fcg_get_profile_homepage.fcg'
      + `?cid=205360838&userid=${auth.uin}&reqfrom=1&g_tk=${qqGtk(auth.pSkey)}`
      + `&loginUin=${auth.uin}&format=json&inCharset=utf8&outCharset=utf-8`
    const data = await getJson<{ data?: Record<string, unknown> }>(url, {
      Referer: 'https://y.qq.com/', 'User-Agent': DESKTOP_UA, Cookie: auth.cookieHeader,
    })
    const d = (data?.data ?? {}) as Record<string, unknown>
    const creator = (d.creator ?? d.userinfo ?? d) as Record<string, unknown>
    return {
      nickname: String(creator?.nick ?? creator?.nickname ?? ''),
      isVip: qqVipValueFromInfo(creator) > 0,
    }
  } catch {
    return { nickname: '', isVip: false }
  }
}

async function fetchQqProfile(cookie: string): Promise<AccountProfile | null> {
  const auth = parseQqAuth(cookie)
  if (!auth) return null
  await clearNativeCookies()
  // 基础信息 + 个人主页两路会员信号并行；旧版昵称为空直接回 null，
  // 探针根本没机会跑，界面就只剩「已登录（非会员）」——现在昵称
  // 缺失不阻断判定，有会员证据照样报会员（昵称给兜底文案）。
  const [base, home] = await Promise.all([fetchQqBaseInfo(auth), fetchQqHomepageInfo(auth)])
  const nickname = base.nickname || home.nickname
  let isVip = base.isVip || home.isVip
  if (!isVip) isVip = await probeQqVip(auth)
  if (!nickname && !isVip) return null
  return {
    platform: 'qq',
    nickname: nickname || 'QQ 音乐用户',
    isVip,
    vipLabel: isVip ? 'QQ 音乐会员' : '',
  }
}

async function fetchNeteaseProfile(cookie: string): Promise<AccountProfile | null> {
  if (!cookie.includes('MUSIC_U=')) return null
  try {
    const data = await getJson<{
      profile?: { nickname?: string; vipType?: number }
      account?: { vipType?: number }
    }>('https://music.163.com/api/nuser/account/get',
      { Referer: 'https://music.163.com/', Cookie: cookie })
    if (!data?.profile?.nickname) return null
    // account 与 profile 的 vipType 口径可能不一致，取较大值（与桌面同口径）
    const vipType = Math.max(
      Number(data.account?.vipType ?? 0) || 0, Number(data.profile?.vipType ?? 0) || 0)
    return {
      platform: 'netease', nickname: String(data.profile.nickname),
      isVip: vipType > 0, vipLabel: vipType > 0 ? '黑胶 VIP' : '',
    }
  } catch {
    return null
  }
}

/** 登录后拉账号+会员状态供界面显示；失败回 null（不阻断歌单同步） */
export async function fetchAccountProfile(
  platform: SourceId, cookie: string,
): Promise<AccountProfile | null> {
  if (!cookie) return null
  return platform === 'qq' ? fetchQqProfile(cookie) : fetchNeteaseProfile(cookie)
}
