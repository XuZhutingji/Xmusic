import QRCode from 'qrcode'
import { DESKTOP_UA, getJson, httpRequest } from './http'
import { extractQqUin } from './sources'
import type { SourceId } from './types'

/**
 * 3.0.0 手机端扫码/登录同步歌单（替代链接导入，与桌面同方向）：
 * 扫码登录本人 QQ / 网易云账号 → 拉本人歌单列表 → 用户勾选后逐个导入。
 * 扫码链移植桌面 qrLogin.ts（官方接口、本人凭据，Cookie 只落本机）；
 * 手机上二维码供另一台设备扫，或截图后在 QQ/网易云 App 内扫一扫识别。
 * 已粘贴 Cookie 登录的也可直接同步列表，不强制扫码。
 */

export type QrState = 'waiting' | 'scanned' | 'expired' | 'success' | 'error'
export interface QrSession {
  platform: SourceId
  key: string
  jar: Map<string, string>
  createdAt: number
}
export interface QrStart { session: QrSession; qrImage: string }
export interface QrPoll { state: QrState; message: string; cookie?: string }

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

const jarHeader = (jar: Map<string, string>) => [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ')

function mergeCookieString(jar: Map<string, string>, cookie: string) {
  for (const part of cookie.split(';')) {
    const eq = part.indexOf('=')
    if (eq > 0) jar.set(part.slice(0, eq).trim(), part.slice(eq + 1).trim())
  }
}

/** 原生层可能把多条 Set-Cookie 合并成一串（逗号或换行分隔），拆开逐条并入 jar */
function mergeSetCookieHeader(jar: Map<string, string>, header: string | undefined) {
  if (!header) return
  const lines = header.includes('\n')
    ? header.split('\n')
    : header.split(/,(?=\s*[A-Za-z0-9_\-.]+=)/)
  for (const line of lines) {
    const pair = line.split(';')[0]?.trim()
    const eq = pair?.indexOf('=') ?? -1
    if (pair && eq > 0) jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim())
  }
}

function qqQrToken(qrsig: string): number {
  let hash = 0
  for (let i = 0; i < qrsig.length; i++) hash += (hash << 5) + qrsig.charCodeAt(i)
  return hash & 0x7fffffff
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
      return { state: 'error', message: '网易云已确认登录但没拿到登录凭据，请重试或改用粘贴 Cookie' }
    }
    return { state: 'success', message: '登录成功', cookie: jarHeader(session.jar) }
  }
  if (code === 802) return { state: 'scanned', message: '已扫码，请在网易云 App 里确认登录' }
  if (code === 801) return { state: 'waiting', message: '等待扫码' }
  if (code === 800) return { state: 'expired', message: '二维码已过期，点刷新重新获取' }
  return { state: 'error', message: '网易云要求完成安全验证，换个网络重试，或改用粘贴 Cookie 登录' }
}

// ---------------- QQ 扫码 ----------------

async function startQqQr(): Promise<QrStart> {
  const jar = new Map<string, string>()
  const url =
    `https://ssl.ptlogin2.qq.com/ptqrshow?appid=${QQ_APPID}&e=2&l=M&s=3&d=72&v=4` +
    `&t=${Math.random()}&daid=383&pt_3rd_aid=${QQ_3RD_AID}`
  const res = await httpRequest(url, {
    headers: { Referer: 'https://xui.ptlogin2.qq.com/' },
    responseType: 'blob',
    timeoutMs: 30000,
  })
  mergeSetCookieHeader(jar, res.headers['set-cookie'])
  const qrsig = jar.get('qrsig') ?? ''
  const b64 = await toBase64(res.data)
  if (!qrsig || b64.length < 100) throw new Error('QQ 二维码获取失败，请重试或改用粘贴 Cookie 登录')
  return {
    session: { platform: 'qq', key: qrsig, jar, createdAt: Date.now() },
    qrImage: `data:image/png;base64,${b64}`,
  }
}

/** 逐跳跟随重定向收集 Set-Cookie（自动重定向会丢中间票据） */
async function followRedirects(startUrl: string, jar: Map<string, string>, referer: string): Promise<string> {
  let url = startUrl
  for (let hop = 0; hop < 6; hop++) {
    const res = await httpRequest(url, {
      headers: { Referer: referer, Cookie: jarHeader(jar) },
      disableRedirects: true,
      timeoutMs: 30000,
    })
    mergeSetCookieHeader(jar, res.headers['set-cookie'])
    const location = res.headers.location
    if (res.status >= 300 && res.status < 400 && location) {
      url = new URL(location, url).toString()
      continue
    }
    return res.url || url
  }
  return url
}

async function exchangeQqMusicKey(jar: Map<string, string>): Promise<void> {
  try {
    const authorizeUrl =
      'https://graph.qq.com/oauth2.0/authorize?response_type=code' +
      `&client_id=${QQ_3RD_AID}&redirect_uri=` +
      encodeURIComponent('https://y.qq.com/portal/wx_redirect.html?login_type=2&s_url=https://y.qq.com/') +
      '&state=state&display=pc'
    const finalUrl = await followRedirects(authorizeUrl, jar, 'https://graph.qq.com/')
    const code = new URL(finalUrl).searchParams.get('code') ?? ''
    if (!code) return
    const res = await httpRequest('https://u.y.qq.com/cgi-bin/musicu.fcg', {
      method: 'POST',
      data: {
        comm: { ct: 24, cv: 0, format: 'json', uin: 0, authst: '', tmeLoginType: 2 },
        req: { module: 'QQConnectLogin.LoginServer', method: 'QQLogin', param: { code } },
      },
      headers: { 'Content-Type': 'application/json', Referer: 'https://y.qq.com/', Cookie: jarHeader(jar) },
      timeoutMs: 30000,
    })
    const data = asRecord(asRecord(asRecord(res.data).req).data)
    const musickey = String(data.musickey ?? '')
    const musicid = String(data.musicid ?? data.str_musicid ?? '')
    if (!musickey) return
    if (musicid) jar.set('uin', `o${musicid.replace(/^o/, '')}`)
    jar.set('qm_keyst', musickey)
    jar.set('qqmusic_key', musickey)
  } catch { /* 退回 check_sig 的 Cookie jar，仍可同步歌单 */ }
}

async function pollQqQr(session: QrSession): Promise<QrPoll> {
  const u1 = encodeURIComponent('https://graph.qq.com/oauth2.0/login_jump')
  const url =
    `https://ssl.ptlogin2.qq.com/ptqrlogin?u1=${u1}&ptqrtoken=${qqQrToken(session.key)}` +
    `&ptredirect=0&h=1&t=1&g=1&from_ui=1&ptlang=2052&action=0-0-${Date.now()}` +
    `&js_ver=20032614&js_type=1&login_sig=${encodeURIComponent(session.jar.get('pt_login_sig') ?? '')}` +
    `&pt_uistyle=40&aid=${QQ_APPID}&daid=383&pt_3rd_aid=${QQ_3RD_AID}&from_ptqr=1&`
  const res = await httpRequest(url, {
    headers: { Referer: 'https://xui.ptlogin2.qq.com/', Cookie: jarHeader(session.jar) },
    timeoutMs: 30000,
  })
  mergeSetCookieHeader(session.jar, res.headers['set-cookie'])
  const text = typeof res.data === 'string' ? res.data : JSON.stringify(res.data ?? '')
  const m = text.match(/ptuiCB\('([^']*)','[^']*','([^']*)','[^']*','([^']*)',\s*'([^']*)'\)/)
  if (!m) return { state: 'waiting', message: '等待扫码' }
  const [, code, redirect, message] = m
  if (code === '66' || code === '68' || code === '69') return { state: 'waiting', message: '等待扫码' }
  if (code === '67') return { state: 'scanned', message: '已扫码，请在手机 QQ 里确认登录' }
  if (code === '65') return { state: 'expired', message: '二维码已过期，点刷新重新获取' }
  if (code !== '0') return { state: 'error', message: message || 'QQ 扫码登录失败，请重试或改用粘贴 Cookie' }
  if (redirect) await followRedirects(redirect, session.jar, 'https://ssl.ptlogin2.qq.com/')
  await exchangeQqMusicKey(session.jar)
  const uin = (session.jar.get('uin') ?? session.jar.get('pt2gguin') ?? '').replace(/^o/, '')
  if (uin) session.jar.set('uin', `o${uin}`)
  if (!uin && !session.jar.has('qm_keyst')) {
    return { state: 'error', message: 'QQ 已确认登录但没拿到登录凭据，请重试或改用粘贴 Cookie' }
  }
  const keep = ['uin', 'qm_keyst', 'qqmusic_key', 'p_skey', 'skey', 'pt2gguin', 'p_uin', 'RK', 'ptcz']
  const out = new Map<string, string>()
  for (const k of keep) {
    const v = session.jar.get(k)
    if (v) out.set(k, v)
  }
  return { state: 'success', message: '登录成功', cookie: jarHeader(out) }
}

export async function startQrLogin(platform: SourceId): Promise<QrStart> {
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
