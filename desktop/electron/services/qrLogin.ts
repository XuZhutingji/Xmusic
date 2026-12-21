import { randomUUID } from 'node:crypto'
import axios from 'axios'
import QRCode from 'qrcode'
import { DESKTOP_UA } from '../api/http'
import type { AccountProfile, AuthPlatform, QrPollState } from '../../src/shared/ipc'

/**
 * 扫码登录本人账号（0.6.0）：替代手动粘贴 Cookie。
 *
 * 网易云：新版桌面接口 interface.music.163.com/api/login/qrcode/*
 *   unikey（type=3 表单，无需 weapi 加密）→ 二维码内容
 *   https://music.163.com/login?codekey=<unikey> → 轮询 client/login
 *   状态码 800 过期 / 801 等待扫码 / 802 已扫待确认 / 803 成功
 *   （Cookie 在响应体 cookie 字段与 Set-Cookie 头里，含 MUSIC_U）。
 *   旧 weapi/type=1 链已被网易风控（-462/8821），故用 type=3 新链；
 *   轮询若回风控码，给人话提示并保留粘贴 Cookie 备选。
 *
 * QQ 音乐：QQ 互联 ptlogin2 扫码链（极简顺序，2026-12-11 对照成熟
 * 开源实现的协议事实重写；旧版自加的 xlogin 预取、check_sig 逐跳跟随、
 * 整 jar 送 authorize、surl 编码回调、四轮 authorize 兜底都不是官方
 * 链路的一环，反而会让 graph 判会话不一致/回调不合法——真机即
 * 「授权了但登录态未建立」）：
 *   ptqrshow（appid=716027609，pt_3rd_aid=100497308，s=8 高清图，
 *     不带任何 Cookie，Referer=xui 根）取二维码图+qrsig
 *   → ptqrlogin 轮询（66 未失效/67 已扫待确认/65 过期/0 成功，
 *     只带 qrsig 一个 Cookie，无 login_sig）
 *   → 成功跳转 URL 里取 uin+ptsigx，check_sig 单跳 GET 不跟重定向、
 *     不带 Cookie，p_skey 就在这跳的 Set-Cookie 里
 *   → graph.qq.com/oauth2.0/authorize 单次 POST 表单不跟重定向，
 *     Cookie 只带 check_sig 那跳下发的，g_tk=hash5381(p_skey)，
 *     redirect_uri 为注册回调原文（surl 不编码），code 在 302 Location
 *   → u.y.qq.com QQConnectLogin.LoginServer/QQLogin 换 musickey，
 *   组装成现有格式 `uin=o<uin>; qm_keyst=<musickey>; qqmusic_key=...`。
 *   换 musickey 失败不再假报成功：按阶段报错并给出 QQ 错误码。
 *
 * 全程只登录用户本人账号，Cookie 只落本机 settings；诊断日志只记
 * 阶段/状态码/Cookie 名与长度，绝不记 qrsig/code/musickey/Cookie 值。
 */

export interface QrSession {
  platform: AuthPlatform
  /** 网易云 unikey / QQ qrsig */
  key: string
  /** 会话内 Cookie jar（name=value），轮询与换票时携带 */
  jar: Map<string, string>
  createdAt: number
  /** 脱敏诊断串（阶段/状态码/耗时/Cookie 名，绝不含票据值），透传 UI 显示 */
  diagnostic?: string
}

export interface QrStartOutcome {
  session: QrSession
  /** 二维码图片 data URL（网易云本地生成 / QQ 官方图转 base64） */
  qrImage: string
  diagnostic?: string
}

export interface QrPollOutcome {
  state: QrPollState
  message: string
  /** 成功时组装好的 Cookie 串（供落盘） */
  cookie?: string
  /** 脱敏诊断串（阶段/状态码/耗时/Cookie 名），UI 直接显示供截图反馈 */
  diagnostic?: string
}

/**
 * 脱敏诊断串：只允许阶段名/状态码/耗时/布尔/Cookie 名，
 * 值一律清洗为 [\w.,:/-] 并截断，票据值永不进诊断（导出供测试）。
 */
/** 诊断值安全化：疑似凭据字段整值打码；其余只留安全字符并截断 */
function safeDiagnosticValue(key: string, value: string | number | boolean): string {
  if (/ticket|token|key|sig|cookie|auth/i.test(key)) return '[redacted]'
  return String(value).replace(/[^\w.,:/-]/g, '_').slice(0, 160)
}

export function formatQrDiagnostic(
  stage: string,
  fields: Record<string, string | number | boolean> = {},
): string {
  const safe = Object.entries(fields)
    .map(([k, v]) => `${k}=${safeDiagnosticValue(k, v)}`)
    .join(' ')
  return `stage=${stage}${safe ? ` ${safe}` : ''}`
}

function setDiag(
  session: QrSession,
  stage: string,
  fields: Record<string, string | number | boolean> = {},
): string {
  session.diagnostic = formatQrDiagnostic(stage, fields)
  qrLog(stage, fields)
  return session.diagnostic
}

/**
 * ptqrlogin 单次轮询超时。旧版 8s 竞速中止：QQ 接口在慢网络/被限速时
 * 单请求可达 20s+（云端实测连续 20.8s），8s 中止后渲染层立刻重发、
 * 每一轮都在响应到达前被自己掐掉，状态永远推进不了——真机即
 * 「扫了/确认了没反应」。轮询本就是单飞（上一轮返回才排下一轮），
 * 放宽只会让状态晚点到、不会叠请求，故不再竞速掐断。服务端长轮询
 * 本身就压约 21s 才回（云端实测连续 20.8–21.0s），25s 上限在用户
 * 慢网络下余量太薄：响应到达前被 abort 掐掉，已扫/已授权状态整轮
 * 丢弃、还要再等一整轮长轮询，真机即「手机授权后没反应」。放宽到
 * 40s 给长轮询+网络抖动留足余量（单飞，不会叠请求）。
 */
export const QQ_POLL_TIMEOUT_MS = 40000

const NE_BASE = 'https://interface.music.163.com/api/login/qrcode'
const NE_COOKIE_SEED = 'os=pc; appver=3.0.0; osver=Microsoft-Windows-10-Professional-build-19041-64bit; channel=netease'
const QQ_APPID = '716027609'
const QQ_3RD_AID = '100497308'

function jarToHeader(jar: Map<string, string>): string {
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ')
}

/**
 * 登录票据类 Cookie：桌面 jar 只按名字存、没有域名作用域，而浏览器/
 * 原生 Cookie 仓是按域名分开的。check_sig 逐跳链里后续跳（login_jump
 * 等）常对另一个域名下发同名空值/过期清理，浏览器里只清那个域名的，
 * 名字 jar 里却会把刚收集到的 p_skey 一并删掉——真机表现为扫码确认
 * 后「登录态未建立」。同理后续跳的同名不同值（另一域名的作用域票据）
 * 覆盖首跳值后，authorize 拿错票据判未登录（100035）。故票据类
 * Cookie 一旦拿到非空值，本会话内不被空值删除、也不被异值覆盖
 * （每轮扫码都是新 jar，不存在跨会话残留问题）。
 */
const PROTECTED_AUTH_COOKIES = new Set([
  'p_skey', 'skey', 'uin', 'p_uin', 'pt2gguin', 'qm_keyst', 'qqmusic_key', 'pt_oauth_token',
  // 与手机版 sync.ts 同口径：网易云 MUSIC_U 同样不被后续空值清理删掉
  'MUSIC_U',
])

/** 把 Set-Cookie 头数组并入 jar（只取 name=value，忽略属性；空值/已过期视为删除） */
export function mergeSetCookies(jar: Map<string, string>, setCookies: string[] | undefined): void {
  for (const line of setCookies ?? []) {
    const pair = line.split(';')[0]?.trim()
    const eq = pair?.indexOf('=') ?? -1
    if (!pair || eq <= 0) continue
    const name = pair.slice(0, eq).trim()
    const value = pair.slice(eq + 1).trim().replace(/^"|"$/g, '')
    const expired =
      !value || /expires=Thu, 01 Jan 1970/i.test(line) || /max-age=0(?:;|$)/i.test(line)
    const existing = jar.get(name)
    if (PROTECTED_AUTH_COOKIES.has(name) && existing) {
      // 已有票据：空值清理/异值覆盖都跳过（域名作用域差异，见上）
      continue
    }
    if (expired) jar.delete(name)
    else jar.set(name, value)
  }
}

/**
 * 从 fetch Headers 取 Set-Cookie 数组。Electron/Node 版本差异下
 * getSetCookie 可能缺失，此时把合并的 set-cookie 头按
 * 「逗号后跟 token=」切开（Expires 日期里的逗号不能误切）。
 */
export function getSetCookies(headers: Headers): string[] {
  const anyHeaders = headers as Headers & { getSetCookie?: () => string[] }
  if (typeof anyHeaders.getSetCookie === 'function') {
    try {
      return anyHeaders.getSetCookie()
    } catch {
      /* 落到合并头解析 */
    }
  }
  const combined = headers.get('set-cookie')
  if (!combined) return []
  return combined.split(/,\s*(?=[^;,=]+?=)/)
}

/** 脱敏诊断日志：只留阶段/状态码/Cookie 名/长度，凭据值与 uin 一律不进日志 */
export function qrLog(stage: string, fields: Record<string, string | number | boolean> = {}): void {
  const safe = Object.entries(fields)
    .map(([k, v]) => `${k}=${safeDiagnosticValue(k, v)}`)
    .join(' ')
  console.log(`[qq-qr] stage=${stage}${safe ? ` ${safe}` : ''}`)
}

function jarNames(jar: Map<string, string>): string {
  return [...jar.keys()].sort().join(',')
}

/** 响应体容错成对象：axios 在 Content-Type 非 JSON 时回字符串（与手机版同口径） */
function asRecord(data: unknown): Record<string, unknown> {
  if (typeof data === 'string') {
    try {
      return JSON.parse(data) as Record<string, unknown>
    } catch {
      return {}
    }
  }
  return (data ?? {}) as Record<string, unknown>
}

/** 解析 "a=1; b=2" 形式的 Cookie 串进 jar */
export function mergeCookieString(jar: Map<string, string>, cookie: string): void {
  for (const part of cookie.split(';')) {
    const eq = part.indexOf('=')
    if (eq <= 0) continue
    const name = part.slice(0, eq).trim()
    const value = part.slice(eq + 1).trim()
    // 响应体 cookie 串里偶有同名空值占位（如 MUSIC_U=）：空值绝不能
    // 覆盖/删掉刚从 Set-Cookie 收集到的真票据，否则已授权却判没凭据
    if (!value) continue
    jar.set(name, value)
  }
}

/** QQ ptqrtoken：qrsig 的 hash33 */
export function qqQrToken(qrsig: string): number {
  let hash = 0
  for (let i = 0; i < qrsig.length; i++) hash += (hash << 5) + qrsig.charCodeAt(i)
  return hash & 0x7fffffff
}

/**
 * 解析 ptuiCB('code','0','redirect','0','msg','nick')。
 * 逐个扫描引号串：容忍参数间空格、双引号形态、昵称/提示里转义的引号，
 * 旧正则在这些形态下会整包解析失败、轮询永远停在「等待扫码」。
 */
export function parsePtuiCb(text: string): { code: string; redirect: string; message: string; nickname: string } | null {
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
  return { code: args[0], redirect: args[2] ?? '', message: args[4] ?? '', nickname: args[5] ?? '' }
}

/** QQ g_tk：hash5381（authorize 表单/音乐接口签名用，入参通常是 p_skey） */
export function qqGtk(skey: string): number {
  let hash = 5381
  for (let i = 0; i < skey.length; i++) hash += (hash << 5) + skey.charCodeAt(i)
  return hash & 0x7fffffff
}

/**
 * 从 jar/重定向 URL 派生 uin 并写回 jar（o<uin>）。
 * check_sig 只下发 p_uin/pt2gguin 时 graph.qq.com 认不出登录态
 * （authorize 回 100035），必须在 authorize 前补齐 uin。
 */
export function deriveQqUin(jar: Map<string, string>, redirectUrl = ''): string {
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

// authorize 回调须与 QQ 互联为 100497308 注册的回调逐字一致：
// login_type=1 + surl 原文不编码。旧版把 surl 编码成
// surl=https%3A%2F%2Fy.qq.com%2F，authorize 按注册值比对时判回调
// 不合法（100010）或不下发 code——扫码确认后换不到 musickey。
export const QQ_REDIRECT_URI =
  'https://y.qq.com/portal/wx_redirect.html?login_type=1&surl=https://y.qq.com/'

/** authorize POST 表单（QQ 互联网页授权确认提交形态，导出供测试） */
export function buildQqAuthorizeForm(
  jar: Map<string, string>,
  now = Date.now(),
  ui = randomUUID(),
  redirectUri: string = QQ_REDIRECT_URI,
): Record<string, string> {
  return {
    response_type: 'code',
    client_id: QQ_3RD_AID,
    redirect_uri: redirectUri,
    scope: 'get_user_info,get_app_friends',
    state: 'state',
    switch: '',
    from_ptlogin: '1',
    src: '1',
    update_auth: '1',
    openapi: '1010_1030',
    g_tk: String(qqGtk(jar.get('p_skey') ?? jar.get('skey') ?? '')),
    auth_time: String(now),
    ui,
  }
}

/** 从 authorize 最终 URL / HTML body（meta refresh、JS 跳转）提取一次性 code */
export function extractAuthorizeCode(finalUrl: string, body = ''): string {
  try {
    const code = new URL(finalUrl).searchParams.get('code')
    if (code) return code
  } catch {
    /* finalUrl 非法时只看 body */
  }
  const m =
    /[?&]code=([A-Za-z0-9_-]{8,})/.exec(body) ??
    /"code"\s*:\s*"([A-Za-z0-9_-]{8,})"/.exec(body)
  return m?.[1] ?? ''
}

/** 从 authorize 响应提取 QQ 错误码（100035 未登录 / 100010 回调不合法等） */
export function extractQqErrorCode(finalUrl: string, body = ''): string {
  const text = `${finalUrl} ${body.slice(0, 4000)}`
  return /(?:error|errCode|code)[=:"'\s]+(10\d{4})\b/.exec(text)?.[1] ?? /\b(1000\d{2})\b/.exec(text)?.[1] ?? ''
}

export function qqAuthorizeErrorMessage(errorCode: string): string {
  const known: Record<string, string> = {
    '100035': 'QQ 登录态未建立（authorize 判定未登录）',
    '100010': 'QQ 授权回调地址不合法',
    '100012': 'QQ 授权请求方式被拒绝',
    '100030': 'QQ 授权被拒绝或已取消',
  }
  const detail = known[errorCode] ?? 'QQ 授权换取登录凭据失败'
  return `扫码已确认，但${detail}${errorCode ? `（${errorCode}）` : ''}，请重新扫码或改用粘贴 Cookie`
}

/** QQLogin 响应容错提取 musickey/musicid（req/req_0/嵌套形态都认） */
export function parseMusickeyResponse(data: unknown): { musickey: string; musicid: string } {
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

/** 网易云轮询状态码 → 统一状态（导出供测试） */
export function mapNeteaseQrCode(code: number): QrPollState {
  if (code === 803) return 'success'
  if (code === 802) return 'scanned'
  if (code === 801) return 'waiting'
  if (code === 800) return 'expired'
  return 'error'
}

/** QQ ptqrlogin 状态码 → 统一状态（导出供测试） */
export function mapQqQrCode(code: string): QrPollState {
  if (code === '0') return 'success'
  if (code === '67') return 'scanned'
  if (code === '66' || code === '68' || code === '69') return 'waiting'
  if (code === '65') return 'expired'
  return 'error'
}

function friendlyError(platform: AuthPlatform, err: unknown): string {
  const name = platform === 'qq' ? 'QQ 音乐' : '网易云'
  const msg = err instanceof Error ? err.message : String(err)
  // 取码失败时 startQqQr 已把脱敏诊断嵌进错误串：透传给 UI 截图反馈，
  // 旧版在这里整段丢掉，真机只剩一句「获取失败」无从定位卡在哪环
  const diag = /stage=[\w-]+[^)]*/.exec(msg)?.[0]?.trim()
  const suffix = diag ? `（诊断 ${diag}）` : ''
  if (/timeout|ETIMEDOUT|ECONNABORTED/i.test(msg)) return `${name}登录接口超时，检查网络后重试${suffix}`
  if (/ENOTFOUND|ECONNREFUSED|network/i.test(msg)) return `连不上${name}登录接口，检查网络后重试${suffix}`
  return `${name}扫码登录失败，请重试或改用粘贴 Cookie${suffix}`
}

// ---------------- 网易云 ----------------

async function startNeteaseQr(): Promise<QrStartOutcome> {
  const jar = new Map<string, string>()
  mergeCookieString(jar, NE_COOKIE_SEED)
  const res = await axios.post(`${NE_BASE}/unikey`, 'type=3', {
    headers: {
      'User-Agent': DESKTOP_UA,
      'Content-Type': 'application/x-www-form-urlencoded',
      Referer: 'https://music.163.com/',
      Cookie: jarToHeader(jar),
    },
    timeout: 30000,
  })
  mergeSetCookies(jar, res.headers['set-cookie'])
  const unikey = String(asRecord(res.data).unikey ?? '')
  if (!unikey) throw new Error('netease unikey empty')
  const qrImage = await QRCode.toDataURL(`https://music.163.com/login?codekey=${unikey}`, {
    width: 280,
    margin: 2,
    errorCorrectionLevel: 'M',
  })
  const diagnostic = formatQrDiagnostic('netease-unikey', { status: res.status, cookies: jarNames(jar) })
  return {
    session: { platform: 'netease', key: unikey, jar, createdAt: Date.now(), diagnostic },
    qrImage,
    diagnostic,
  }
}

async function pollNeteaseQr(session: QrSession): Promise<QrPollOutcome> {
  const res = await axios.post(
    `${NE_BASE}/client/login`,
    `key=${encodeURIComponent(session.key)}&type=3`,
    {
      headers: {
        'User-Agent': DESKTOP_UA,
        'Content-Type': 'application/x-www-form-urlencoded',
        Referer: 'https://music.163.com/',
        Cookie: jarToHeader(session.jar),
      },
      timeout: 30000,
      validateStatus: () => true,
    },
  )
  mergeSetCookies(session.jar, res.headers['set-cookie'])
  // Content-Type 非 JSON 时 axios 不解析、data 是字符串：与手机版
  // asRecord 同口径容错解析，否则 code 恒 0 判 error、授权了也登不上
  const body = asRecord(res.data)
  const code = Number(body.code ?? 0)
  const state = mapNeteaseQrCode(code)
  const diagnostic = setDiag(session, 'netease-poll', { code, cookies: jarNames(session.jar) })
  if (state === 'success') {
    // 成功 Cookie 可能在响应体 cookie 字段，也可能只在 Set-Cookie 头
    if (typeof body.cookie === 'string') mergeCookieString(session.jar, body.cookie)
    if (!session.jar.has('MUSIC_U')) {
      return { state: 'error', message: '网易云已确认登录但没拿到登录凭据，请重试或改用粘贴 Cookie', diagnostic }
    }
    return { state, message: '登录成功', cookie: jarToHeader(session.jar), diagnostic }
  }
  if (state === 'scanned') return { state, message: '已扫码，请在手机上确认登录', diagnostic }
  if (state === 'waiting') return { state, message: '等待扫码', diagnostic }
  if (state === 'expired') return { state, message: '二维码已过期，点刷新重新获取', diagnostic }
  // -462 / 8821 等风控码
  return {
    state: 'error',
    message: '网易云要求完成安全验证，换个网络重试，或改用粘贴 Cookie 登录',
    diagnostic,
  }
}

/** 用 Cookie 拉网易云账号信息验证登录态；失败返回 null */
export async function fetchNeteaseProfile(cookie: string): Promise<AccountProfile | null> {
  if (!cookie.includes('MUSIC_U=')) return null
  try {
    const res = await axios.post('https://music.163.com/api/nuser/account/get', '', {
      headers: {
        'User-Agent': DESKTOP_UA,
        Referer: 'https://music.163.com/',
        Cookie: cookie,
      },
      timeout: 30000,
      validateStatus: () => true,
    })
    const profile = res.data?.profile
    const account = res.data?.account
    if (!profile?.nickname) return null
    // account 与 profile 都带 vipType 且口径可能不一致（一边 0 一边有值）：
    // 旧版 `account?.vipType ?? profile?.vipType` 在 account 明确回 0 时
    // 不会再看 profile，真会员被判非会员。取两者较大值。
    const vipType = Math.max(Number(account?.vipType ?? 0) || 0, Number(profile?.vipType ?? 0) || 0)
    return {
      platform: 'netease',
      nickname: String(profile.nickname),
      avatarUrl: String(profile.avatarUrl ?? '').replace(/^http:\/\//i, 'https://'),
      isVip: vipType > 0,
      vipLabel: vipType > 0 ? '黑胶 VIP' : '',
      vipCheckedAt: Date.now(),
    }
  } catch {
    return null
  }
}

// ---------------- QQ 音乐 ----------------

const QQ_XUI_REFERER = 'https://xui.ptlogin2.qq.com/'

async function startQqQr(): Promise<QrStartOutcome> {
  const jar = new Map<string, string>()
  // ptqrshow 不带任何 Cookie（旧版先 xlogin 预取一整串会话 Cookie
  // 再出码、轮询整 jar 携带，ptlogin2 判会话不一致时扫码确认后
  // 换票失败；成熟实现全程只有 qrsig）。s=8 出 296px 高清图。
  const url =
    `https://ssl.ptlogin2.qq.com/ptqrshow?appid=${QQ_APPID}&e=2&l=M&s=8&d=72&v=4` +
    `&t=${Math.random()}&daid=383&pt_3rd_aid=${QQ_3RD_AID}`
  const res = await fetch(url, {
    headers: { 'User-Agent': DESKTOP_UA, Referer: QQ_XUI_REFERER },
    signal: AbortSignal.timeout(30000),
  })
  mergeSetCookies(jar, getSetCookies(res.headers))
  const qrsig = jar.get('qrsig') ?? ''
  const buf = Buffer.from(await res.arrayBuffer())
  const isPng = buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47
  qrLog('ptqrshow', { status: res.status, bytes: buf.length, png: isPng, hasQrsig: Boolean(qrsig), cookies: jarNames(jar) })
  if (res.status !== 200 || !qrsig || !isPng || buf.length < 100) {
    throw new Error(
      `qq qr image empty (${formatQrDiagnostic('ptqrshow', { status: res.status, bytes: buf.length, png: isPng, hasQrsig: Boolean(qrsig) })})`,
    )
  }
  const diagnostic = formatQrDiagnostic('ptqrshow', { status: res.status, cookies: jarNames(jar) })
  return {
    session: { platform: 'qq', key: qrsig, jar, createdAt: Date.now(), diagnostic },
    qrImage: `data:image/png;base64,${buf.toString('base64')}`,
    diagnostic,
  }
}

interface ExchangeOutcome {
  musickey: string | null
  errorCode: string
  stage: string
  diagnostic: string
}

/**
 * check_sig 单跳换 p_skey：成功跳转 URL 里只有 uin+ptsigx 有用，
 * 按官方参数重组 check_sig，GET 不跟重定向、不带 Cookie，
 * p_skey/pt_oauth_token 就在这跳的 Set-Cookie 里。旧版逐跳跟随
 * login_jump 等后续页，中间跳对别的域名下发的同名空值/异值会
 * 污染票据，authorize 随即判未登录（100035）。
 */
export function buildQqCheckSigUrl(uin: string, ptsigx: string): string {
  const q = new URLSearchParams({
    uin, pttype: '1', service: 'ptqrlogin', nodirect: '0', ptsigx,
    s_url: 'https://graph.qq.com/oauth2.0/login_jump', ptlang: '2052',
    ptredirect: '100', aid: QQ_APPID, daid: '383', j_later: '0',
    low_login_hour: '0', regmaster: '0', pt_login_type: '3', pt_aid: '0',
    pt_aaid: '16', pt_light: '0', pt_3rd_aid: QQ_3RD_AID,
  })
  return `https://ssl.ptlogin2.graph.qq.com/check_sig?${q.toString()}`
}

export function parseQqCheckSigParams(redirect: string): { uin: string; ptsigx: string } {
  try {
    const u = new URL(redirect)
    return { uin: u.searchParams.get('uin') ?? '', ptsigx: u.searchParams.get('ptsigx') ?? '' }
  } catch {
    return { uin: '', ptsigx: '' }
  }
}

async function fetchQqAuthJar(redirect: string): Promise<{ jar: Map<string, string>; status: number }> {
  const { uin, ptsigx } = parseQqCheckSigParams(redirect)
  const jar = new Map<string, string>()
  if (!uin || !ptsigx) return { jar, status: 0 }
  const res = await axios.get<string>(buildQqCheckSigUrl(uin, ptsigx), {
    headers: { 'User-Agent': DESKTOP_UA, Referer: QQ_XUI_REFERER },
    timeout: 30000,
    maxRedirects: 0,
    responseType: 'text',
    transformResponse: [(data: unknown) => data],
    validateStatus: () => true,
  })
  mergeSetCookies(jar, res.headers['set-cookie'])
  if (!jar.has('uin')) jar.set('uin', `o${uin.replace(/^o/, '')}`)
  return { jar, status: res.status }
}

/**
 * authorize 单次 POST 换 code（不跟重定向，code 在 302 Location，
 * 跟到 wx_redirect 页反而可能让页面脚本把一次性 code 先消费掉；
 * Cookie 只带 check_sig 那跳下发的，整 jar 混入 qrsig 等临时票据
 * 会让 graph 判会话不一致）→ QQLogin 换 musickey。
 */
async function exchangeQqMusicKey(authJar: Map<string, string>): Promise<ExchangeOutcome> {
  let code = ''
  let diagnostic = formatQrDiagnostic('authorize', { cookies: jarNames(authJar) })
  try {
    const res = await axios.post<string>(
      'https://graph.qq.com/oauth2.0/authorize',
      new URLSearchParams(buildQqAuthorizeForm(authJar)).toString(),
      {
        headers: {
          'User-Agent': DESKTOP_UA,
          'Content-Type': 'application/x-www-form-urlencoded',
          Cookie: jarToHeader(authJar),
        },
        timeout: 30000,
        maxRedirects: 0,
        responseType: 'text',
        transformResponse: [(data: unknown) => data],
        validateStatus: () => true,
      },
    )
    mergeSetCookies(authJar, res.headers['set-cookie'])
    const location = String(res.headers.location ?? '')
    const body = typeof res.data === 'string' ? res.data : ''
    code = extractAuthorizeCode(location, body)
    const errorCode = code ? '' : extractQqErrorCode(location, body)
    diagnostic = formatQrDiagnostic('authorize', {
      status: res.status, hasCode: Boolean(code), errorCode: errorCode || 'none', cookies: jarNames(authJar),
    })
    qrLog('authorize', { status: res.status, hasCode: Boolean(code), errorCode: errorCode || 'none', cookies: jarNames(authJar) })
    if (!code) return { musickey: null, errorCode, stage: 'authorize', diagnostic }
  } catch {
    diagnostic = formatQrDiagnostic('authorize', { status: 'network-error', cookies: jarNames(authJar) })
    qrLog('authorize', { status: 'network-error' })
    return { musickey: null, errorCode: '', stage: 'authorize', diagnostic }
  }
  try {
    const res = await axios.post(
      'https://u.y.qq.com/cgi-bin/musicu.fcg',
      {
        comm: {
          ct: 24, cv: 4747474, platform: 'yqq.json', chid: '0', uin: 0,
          g_tk: 5381, g_tk_new_20200303: 5381, format: 'json',
          inCharset: 'utf-8', outCharset: 'utf-8', notice: 0, need_new_code: 1,
          tmeLoginType: 2,
        },
        req_0: { module: 'QQConnectLogin.LoginServer', method: 'QQLogin', param: { code } },
      },
      {
        headers: { 'User-Agent': DESKTOP_UA, 'Content-Type': 'application/json' },
        timeout: 30000,
        validateStatus: () => true,
      },
    )
    mergeSetCookies(authJar, res.headers['set-cookie'])
    const parsedKey = parseMusickeyResponse(asRecord(res.data))
    // 与手机版 sync.ts 同口径：musickey 有时只在 QQLogin 的
    // Set-Cookie（qm_keyst/qqmusic_key）里、响应体不带，旧桌面版
    // 只认响应体 → 已授权却判换票失败、自动刷码让用户重扫死循环
    const musickey = parsedKey.musickey || authJar.get('qm_keyst') || authJar.get('qqmusic_key') || ''
    const musicid = parsedKey.musicid
    const reqCode = Number(
      (res.data as { req_0?: { code?: number }; req?: { code?: number } })?.req_0?.code ??
      (res.data as { req?: { code?: number } })?.req?.code ?? NaN,
    )
    diagnostic = formatQrDiagnostic('qqlogin', {
      status: res.status, reqCode: Number.isNaN(reqCode) ? 'none' : reqCode,
      hasMusickey: Boolean(musickey), cookies: jarNames(authJar),
    })
    qrLog('qqlogin', { status: res.status, reqCode: Number.isNaN(reqCode) ? 'none' : reqCode, hasMusickey: Boolean(musickey) })
    if (musickey) {
      if (musicid) authJar.set('uin', `o${musicid.replace(/^o/, '')}`)
      authJar.set('qm_keyst', musickey)
      authJar.set('qqmusic_key', musickey)
      return { musickey, errorCode: '', stage: 'authorize', diagnostic }
    }
    return { musickey: null, errorCode: '', stage: 'qqlogin', diagnostic }
  } catch {
    diagnostic = formatQrDiagnostic('qqlogin', { status: 'network-error', cookies: jarNames(authJar) })
    qrLog('qqlogin', { status: 'network-error' })
    return { musickey: null, errorCode: '', stage: 'qqlogin', diagnostic }
  }
}

async function pollQqQr(session: QrSession): Promise<QrPollOutcome> {
  const u1 = encodeURIComponent('https://graph.qq.com/oauth2.0/login_jump')
  // 只带 qrsig、无 login_sig（与出码的无 Cookie 会话自洽）；
  // action 为当前毫秒时间戳
  const url =
    `https://ssl.ptlogin2.qq.com/ptqrlogin?u1=${u1}&ptqrtoken=${qqQrToken(session.key)}` +
    `&ptredirect=0&h=1&t=1&g=1&from_ui=1&ptlang=2052&action=0-0-${Date.now()}` +
    `&js_ver=20102616&js_type=1&pt_uistyle=40&aid=${QQ_APPID}&daid=383&pt_3rd_aid=${QQ_3RD_AID}&has_onekey=1`
  // 单飞轮询、40s 上限（见 QQ_POLL_TIMEOUT_MS）：慢响应等它回来，
  // 不再掐断重发把自己饿死；真挂死时 40s 后回 waiting 重试。
  const pollStartedAt = Date.now()
  const ctrl = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const raced = await Promise.race([
    (async () => {
      const res = await fetch(url, {
        headers: {
          'User-Agent': DESKTOP_UA,
          Referer: QQ_XUI_REFERER,
          Cookie: `qrsig=${session.key}`,
        },
        signal: ctrl.signal,
      })
      return { res, text: await res.text() }
    })(),
    new Promise<null>((resolve) => {
      timer = setTimeout(() => { ctrl.abort(); resolve(null) }, QQ_POLL_TIMEOUT_MS)
    }),
  ]).finally(() => clearTimeout(timer))
  const pollMs = Date.now() - pollStartedAt
  if (!raced) {
    const diagnostic = setDiag(session, 'ptqrlogin', { status: 'timeout', ms: pollMs, cookies: jarNames(session.jar) })
    return { state: 'waiting', message: 'QQ 登录接口暂时无响应，正在重试…', diagnostic }
  }
  const { res } = raced
  mergeSetCookies(session.jar, getSetCookies(res.headers))
  const parsed = parsePtuiCb(raced.text)
  if (!parsed || res.status !== 200) {
    // 接口偶发非 ptuiCB/非 200 不判死，但要让渲染层走退避并提示，
    // 不能伪装成正常「等待扫码」把真故障拖到二维码过期
    const diagnostic = setDiag(session, 'ptqrlogin', { status: res.status, parsed: Boolean(parsed), ms: pollMs, cookies: jarNames(session.jar) })
    return { state: 'waiting', message: 'QQ 登录接口暂时无响应，正在重试…', diagnostic }
  }
  const state = mapQqQrCode(parsed.code)
  const pollDiag = setDiag(session, 'ptqrlogin', { code: parsed.code, ms: pollMs, cookies: jarNames(session.jar) })
  if (state === 'waiting') return { state, message: '等待扫码', diagnostic: pollDiag }
  if (state === 'scanned') return { state, message: '已扫码，请在手机上确认登录', diagnostic: pollDiag }
  if (state === 'expired') return { state, message: '二维码已过期，点刷新重新获取', diagnostic: pollDiag }
  if (state !== 'success') {
    return {
      state: 'error',
      message: (parsed.message || 'QQ 扫码登录失败，请重试或改用粘贴 Cookie').slice(0, 120),
      diagnostic: pollDiag,
    }
  }
  // 成功：check_sig 单跳换 p_skey，再 authorize 换 musickey
  let authJar: Map<string, string>
  try {
    const got = await fetchQqAuthJar(parsed.redirect)
    authJar = got.jar
    setDiag(session, 'check-sig', { status: got.status, cookies: jarNames(authJar) })
  } catch {
    const diagnostic = setDiag(session, 'check-sig', { status: 'network-error', cookies: jarNames(session.jar) })
    return { state: 'error', message: 'QQ 已确认登录但换取登录凭据时网络失败，请重新扫码', diagnostic }
  }
  deriveQqUin(authJar, parsed.redirect)
  if (!authJar.has('p_skey')) {
    const diagnostic = setDiag(session, 'check-sig', { hasPSkey: false, cookies: jarNames(authJar) })
    return {
      state: 'error',
      message: 'QQ 已确认登录但登录态未建立，请截图下方诊断反馈或改用粘贴 Cookie',
      diagnostic,
    }
  }
  const exchange = await exchangeQqMusicKey(authJar)
  session.diagnostic = exchange.diagnostic
  if (!exchange.musickey) {
    return {
      state: 'error',
      message: qqAuthorizeErrorMessage(exchange.errorCode),
      diagnostic: exchange.diagnostic,
    }
  }
  for (const [k, v] of authJar) session.jar.set(k, v)
  const finalUin = deriveQqUin(session.jar)
  if (!finalUin) {
    return { state: 'error', message: 'QQ 已确认登录但没拿到账号信息，请重试或改用粘贴 Cookie', diagnostic: exchange.diagnostic }
  }
  // 只落盘有用字段，避免把 qrsig 等临时票据存进设置
  const keep = ['uin', 'qm_keyst', 'qqmusic_key', 'p_skey', 'skey', 'pt2gguin', 'p_uin', 'RK', 'ptcz']
  const out = new Map<string, string>()
  for (const k of keep) {
    const v = session.jar.get(k)
    if (v) out.set(k, v)
  }
  const diagnostic = setDiag(session, 'success', { via: exchange.stage, cookies: jarNames(out) })
  return { state, message: '登录成功', cookie: jarToHeader(out), diagnostic }
}

/**
 * QQ 会员判定（2026-12-12 真机反馈修复）：get_user_baseinfo_v2 只回
 * 昵称/头像等基础信息，实测不带 vip_type/is_vip——旧版只认这几个
 * 猜的字段，真会员恒判非会员。现两路判定：
 *   ① 深挖响应里一切 vip 相关数值字段（vip_type/is_vip/vipType/
 *      isVip/vip_flag 等，含嵌套对象），任一 >0 即会员；
 *   ② 字段全无/全 0 时用本人 Cookie 探一首长期 VIP 独占曲的
 *      vkey 直链（成熟开源实现的通用做法）：带 Cookie 拿到 purl
 *      且匿名拿不到，才判会员——匿名对照组保证探针曲日后转免费
 *      时不会把所有人误判会员。只探 purl 有无，不下载音频。
 */

/** 深挖对象里 vip 相关数值字段的最大值（导出供测试，手机同口径） */
export function qqVipValueFromInfo(info: unknown, depth = 0): number {
  if (!info || typeof info !== 'object' || depth > 6) return 0
  let best = 0
  for (const [k, v] of Object.entries(info as Record<string, unknown>)) {
    if (/vip/i.test(k) && (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean')) {
      if (/(^|_)id$|uin|guid/i.test(k)) continue
      let n = v === true || v === 'true' ? 1 : Number(v) || 0
      if (!n && typeof v === 'string' && /end|expir|until|deadline/i.test(k)) {
        const t = Date.parse(v)
        if (!Number.isNaN(t)) n = t
      }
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

// 手机硬化版搬回桌面（第二批）：逐字段解析 Cookie、authst 候选
// qqmusic_key 优先、三探针、无结论重试且不推翻已有证据、主页第二信号、
// 昵称为空不阻断判定。旧版正则取先出现的 qm_keyst、单探针、异常判非会员。
const QQ_VIP_PROBE_MIDS = ['004YZbkL2MNHoY', '0039MnYb0qxYhV', '001zMQr71F1Qo8']

interface QqAuth { uin: string; cookieHeader: string; authstCandidates: string[]; tmeLoginType: number; pSkey: string }

export function parseQqAuth(cookie: string): QqAuth | null {
  const fields = new Map<string, string>()
  const text = cookie.replace(/^\s*cookie\s*:/i, '')
  for (const part of text.split(/[;\n]/)) {
    const eq = part.indexOf('=')
    if (eq <= 0) continue
    const name = part.slice(0, eq).trim()
    let value = part.slice(eq + 1).trim().replace(/^"|"$/g, '')
    if (!name || !value) continue
    if (/^(qm_keyst|qqmusic_key|p_skey|skey)$/.test(name) && value.includes('%')) {
      try { value = decodeURIComponent(value) } catch { /* 原文保留 */ }
    }
    fields.set(name, value)
  }
  let uin = ''
  for (const k of ['uin', 'p_uin', 'qqmusic_uin', 'pt2gguin']) {
    const raw = (fields.get(k) ?? '').replace(/^o/i, '')
    if (/^\d{5,12}$/.test(raw)) { uin = raw; break }
  }
  if (!uin) return null
  const authstCandidates = [...new Set(
    [fields.get('qqmusic_key') ?? '', fields.get('qm_keyst') ?? ''].filter(Boolean),
  )]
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

/** vkey 响应里是否有可用 purl（导出供测试） */
export function qqVkeyHasPurl(data: unknown): boolean {
  const infos =
    (data as { req_0?: { data?: { midurlinfo?: Array<{ purl?: string }> } } })?.req_0?.data
      ?.midurlinfo ?? []
  return infos.some((i) => typeof i?.purl === 'string' && i.purl.length > 0)
}

interface VkeyEntry { mid: string; purl: string; filename: string }

/** 一次 vkey 探针：null=无结论（异常/形状不对），与明确回空 purl 严格区分 */
async function qqVkeyRequest(
  auth: QqAuth | null, authst: string, mids: string[], filenames?: string[],
): Promise<VkeyEntry[] | null> {
  try {
    const param: Record<string, unknown> = {
      guid: String(Math.floor(Math.random() * 9_000_000_000) + 1_000_000_000),
      songmid: mids, songtype: mids.map(() => 0),
      uin: auth ? auth.uin : '0', loginflag: auth ? 1 : 0, platform: '20',
    }
    if (filenames) param.filename = filenames
    const res = await axios.post(
      'https://u.y.qq.com/cgi-bin/musicu.fcg',
      {
        comm: { ct: 24, cv: 0, format: 'json', uin: auth ? Number(auth.uin) : 0, authst, tmeLoginType: auth?.tmeLoginType ?? 2 },
        req_0: { module: 'vkey.GetVkeyServer', method: 'CgiGetVkey', param },
      },
      {
        headers: {
          'User-Agent': DESKTOP_UA, Referer: 'https://y.qq.com/',
          'Content-Type': 'application/json',
          ...(auth ? { Cookie: auth.cookieHeader } : {}),
        },
        timeout: 20000, validateStatus: () => true,
      },
    )
    const infos = res.data?.req_0?.data?.midurlinfo ?? res.data?.req?.data?.midurlinfo
    if (!Array.isArray(infos)) return null
    return infos.map((info: { purl?: string; filename?: string; songmid?: string }, i: number) => ({
      mid: typeof info?.songmid === 'string' && info.songmid ? info.songmid : (mids[i] ?? ''),
      purl: typeof info?.purl === 'string' ? info.purl : '',
      filename: typeof info?.filename === 'string' ? info.filename : '',
    }))
  } catch { return null }
}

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

async function probeQqVipAuthMids(auth: QqAuth): Promise<Set<string>> {
  for (const authst of [...auth.authstCandidates, '']) {
    const entries = await qqVkeyRequestRetry(auth, authst, QQ_VIP_PROBE_MIDS)
    if (!entries) break
    const got = purlMidsOf(entries)
    if (got.size) return got
    const mids: string[] = []; const filenames: string[] = []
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

/** 探针判定：带本人 Cookie 有直链、匿名没有→会员；匿名无结论不推翻直链证据 */
export async function probeQqVip(cookie: string, _uin = ''): Promise<boolean> {
  const auth = parseQqAuth(cookie)
  if (!auth) return false
  const authMids = await probeQqVipAuthMids(auth)
  if (!authMids.size) return false
  const anonEntries = await qqVkeyRequestRetry(null, '', QQ_VIP_PROBE_MIDS)
  if (!anonEntries) return true
  const anonMids = purlMidsOf(anonEntries)
  return [...authMids].some((mid) => !anonMids.has(mid))
}

async function fetchQqBaseInfo(auth: QqAuth): Promise<{ nickname: string; avatar: string; isVip: boolean }> {
  for (const authst of [...auth.authstCandidates, '']) {
    try {
      const res = await axios.post(
        'https://u.y.qq.com/cgi-bin/musicu.fcg',
        {
          comm: { ct: 24, cv: 0, format: 'json', uin: Number(auth.uin), authst, tmeLoginType: auth.tmeLoginType },
          req: { module: 'userInfo.BaseUserInfoServer', method: 'get_user_baseinfo_v2', param: { vec_uin: [auth.uin] } },
        },
        {
          headers: { 'User-Agent': DESKTOP_UA, Referer: 'https://y.qq.com/', 'Content-Type': 'application/json', Cookie: auth.cookieHeader },
          timeout: 30000, validateStatus: () => true,
        },
      )
      const d = (res.data?.req?.data ?? {}) as Record<string, unknown>
      const map = (d.map_userinfo ?? {}) as Record<string, Record<string, unknown>>
      const info = map[auth.uin] ?? (d.userinfo as Record<string, unknown> | undefined) ?? d
      const nickname = String(info?.nick ?? info?.nickname ?? '')
      const isVip = qqVipValueFromInfo(info) > 0 || qqVipValueFromInfo(d) > 0
      if (nickname || isVip) return { nickname, avatar: String(info?.headurl ?? info?.avatar ?? ''), isVip }
    } catch { /* 换 authst 候选 */ }
  }
  return { nickname: '', avatar: '', isVip: false }
}

async function fetchQqHomepageInfo(auth: QqAuth): Promise<{ nickname: string; isVip: boolean }> {
  try {
    const url = 'https://c.y.qq.com/rsc/fcgi-bin/fcg_get_profile_homepage.fcg'
      + `?cid=205360838&userid=${auth.uin}&reqfrom=1&g_tk=${qqGtk(auth.pSkey)}`
      + `&loginUin=${auth.uin}&format=json&inCharset=utf8&outCharset=utf-8`
    const res = await axios.get(url, {
      headers: { 'User-Agent': DESKTOP_UA, Referer: 'https://y.qq.com/', Cookie: auth.cookieHeader },
      timeout: 30000, validateStatus: () => true,
    })
    const d = (res.data?.data ?? {}) as Record<string, unknown>
    const creator = (d.creator ?? d.userinfo ?? d) as Record<string, unknown>
    return {
      nickname: String(creator?.nick ?? creator?.nickname ?? ''),
      isVip: qqVipValueFromInfo(creator) > 0,
    }
  } catch { return { nickname: '', isVip: false } }
}

/** 用 Cookie 拉 QQ 账号信息；昵称缺失不阻断会员判定（手机硬化版） */
export async function fetchQqProfile(cookie: string): Promise<AccountProfile | null> {
  const auth = parseQqAuth(cookie)
  if (!auth) return null
  const [base, home] = await Promise.all([fetchQqBaseInfo(auth), fetchQqHomepageInfo(auth)])
  const nickname = base.nickname || home.nickname
  let isVip = base.isVip || home.isVip
  if (!isVip) isVip = await probeQqVip(cookie)
  if (!nickname && !isVip) return null
  qrLog('qq-profile', { isVip })
  return {
    platform: 'qq',
    nickname: nickname || 'QQ 音乐用户',
    avatarUrl: (base.avatar || `https://q1.qlogo.cn/g?b=qq&nk=${auth.uin}&s=100`).replace(/^http:\/\//i, 'https://'),
    isVip,
    vipLabel: isVip ? 'QQ 音乐会员' : '',
    vipCheckedAt: Date.now(),
  }
}

// ---------------- 统一入口 ----------------

export async function startQrLogin(platform: AuthPlatform): Promise<QrStartOutcome> {
  // 取码接口偶发慢/抖动（尤其 QQ ptlogin2），重试 3 次再报错
  let lastError: unknown = null
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return platform === 'qq' ? await startQqQr() : await startNeteaseQr()
    } catch (err) {
      lastError = err
      if (attempt < 2) await new Promise((r) => setTimeout(r, 800 * (attempt + 1)))
    }
  }
  throw new Error(friendlyError(platform, lastError))
}

export async function pollQrLogin(session: QrSession): Promise<QrPollOutcome> {
  try {
    return session.platform === 'qq' ? await pollQqQr(session) : await pollNeteaseQr(session)
  } catch (err) {
    // 轮询单次网络抖动不判死刑：回 waiting 让渲染层继续轮，连续失败由渲染层计数
    const diagnostic = setDiag(session, 'poll', {
      status: 'network-error',
      cookies: jarNames(session.jar),
    })
    return { state: 'waiting', message: friendlyError(session.platform, err), diagnostic }
  }
}

export async function fetchAccountProfile(
  platform: AuthPlatform,
  cookie: string,
): Promise<AccountProfile | null> {
  return platform === 'qq' ? fetchQqProfile(cookie) : fetchNeteaseProfile(cookie)
}
