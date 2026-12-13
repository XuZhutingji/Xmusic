import { Capacitor, CapacitorHttp } from '@capacitor/core'

/**
 * 原生 HTTP 通道：CapacitorHttp 走 iOS 原生网络栈，不受 WebView CORS 限制，
 * 可直连 QQ / 网易云官方接口并自定义 Referer / Cookie。
 * 浏览器预览时回退 fetch（多半被 CORS 拦，仅作开发调试）。
 */
export const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'

export interface HttpResult {
  status: number
  headers: Record<string, string>
  data: unknown
  url: string
}

interface ReqOptions {
  method?: 'GET' | 'POST' | 'HEAD'
  headers?: Record<string, string>
  data?: unknown
  timeoutMs?: number
  /** 扫码登录用：QQ 二维码图取 blob，换票逐跳收集 Set-Cookie 需手动重定向 */
  responseType?: 'arraybuffer' | 'blob' | 'json' | 'text' | 'document'
  disableRedirects?: boolean
}

export async function httpRequest(url: string, opts: ReqOptions = {}): Promise<HttpResult> {
  const method = opts.method ?? 'GET'
  const headers = { 'User-Agent': DESKTOP_UA, ...(opts.headers ?? {}) }
  try {
    const res = await CapacitorHttp.request({
      url,
      method,
      headers,
      data: opts.data,
      responseType: opts.responseType,
      disableRedirects: opts.disableRedirects,
      connectTimeout: opts.timeoutMs ?? 15000,
      readTimeout: opts.timeoutMs ?? 15000,
    })
    const hdrs: Record<string, string> = {}
    for (const [k, v] of Object.entries(res.headers ?? {})) hdrs[k.toLowerCase()] = String(v)
    return { status: res.status, headers: hdrs, data: res.data, url: res.url ?? url }
  } catch (err) {
    // 真机：CapacitorHttp 失败就是真失败（超时/SSL/断网），绝不回退 WebView fetch——
    // 那只会再撞 CORS 把真因盖掉。只有浏览器预览（无原生桥）才走 fetch。
    if (Capacitor.isNativePlatform()) throw err
    const r = await fetch(url, {
      method,
      headers,
      body: opts.data != null
        ? (typeof opts.data === 'string' ? opts.data : JSON.stringify(opts.data))
        : undefined,
      redirect: opts.disableRedirects ? 'manual' : 'follow',
    })
    const hdrs: Record<string, string> = {}
    r.headers.forEach((v, k) => (hdrs[k.toLowerCase()] = v))
    const setCookies = (r.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie?.()
    if (setCookies?.length) hdrs['set-cookie'] = setCookies.join('\n')
    let data: unknown
    if (opts.responseType === 'blob' || opts.responseType === 'arraybuffer') {
      data = await r.arrayBuffer()
    } else {
      const text = await r.text()
      data = text
      try { data = JSON.parse(text) } catch { /* keep text */ }
    }
    return { status: r.status, headers: hdrs, data, url: r.url }
  }
}

export async function getJson<T>(url: string, headers: Record<string, string> = {}): Promise<T> {
  const res = await httpRequest(url, { headers })
  if (typeof res.data === 'string') {
    try { return JSON.parse(res.data) as T } catch { return res.data as T }
  }
  return res.data as T
}

export async function postJson<T>(url: string, data: unknown, headers: Record<string, string> = {}): Promise<T> {
  const res = await httpRequest(url, {
    method: 'POST',
    data,
    headers: { 'Content-Type': 'application/json', ...headers },
  })
  if (typeof res.data === 'string') {
    try { return JSON.parse(res.data) as T } catch { return res.data as T }
  }
  return res.data as T
}

export async function getText(url: string, headers: Record<string, string> = {}): Promise<string> {
  const res = await httpRequest(url, { headers })
  return typeof res.data === 'string' ? res.data : JSON.stringify(res.data ?? '')
}

/** 音频直链一律升 https：QQ sip / 网易云 CDN 常给 http://，iOS ATS 与安卓
 *  cleartext 策略在真机上会直接拦掉 <audio>（桌面 Electron 不拦，所以桌面能播、手机不能）。 */
export function httpsAudioUrl(url: string): string {
  return url.replace(/^http:\/\//i, 'https://')
}

/**
 * 把音频直链经原生通道整首取回成本地 Blob URL（人声/伴奏分离用）。
 * QQ/网易云 CDN 不带 CORS 头：<audio crossOrigin> 直接载入会被浏览器
 * 拒载，不带 crossOrigin 时 createMediaElementSource 输出静音——旧版
 * 分离滑杆因此一拖就失败回弹。原生 CapacitorHttp 不受 CORS 限制，
 * 取回的 blob: 是同源资源，WebAudio 声道法可真生效。
 * 失败抛错，由上层恢复原曲并如实提示，绝不静音假播。
 */
export async function fetchAudioBlobUrl(url: string): Promise<string> {
  const res = await httpRequest(httpsAudioUrl(url), {
    responseType: 'blob',
    timeoutMs: 120000,
  })
  if (res.status !== 200 && res.status !== 206) {
    throw new Error(`音频取回失败（${res.status}）`)
  }
  let bytes: Uint8Array
  if (typeof res.data === 'string') {
    // 原生层 blob 以 base64 字符串过桥
    // 分块解码 + 块间 yield：整首歌 base64 有十几 MB，整段 atob+逐字
    // charCodeAt 是长同步任务会卡死 UI。每块 256K 字符（须为 4 的倍数，
    // 否则 atob 切片边界报错；填充符只在末尾），解完一块让出主线程一拍。
    const b64 = res.data.replace(/^data:[^,]*,/, '')
    bytes = new Uint8Array(Math.floor(b64.length * 3 / 4))
    let off = 0
    const CHUNK = 262144
    for (let i = 0; i < b64.length; i += CHUNK) {
      const bin = atob(b64.slice(i, i + CHUNK))
      for (let j = 0; j < bin.length; j++) bytes[off++] = bin.charCodeAt(j)
      if (i + CHUNK < b64.length) await new Promise((r) => setTimeout(r, 0))
    }
    bytes = bytes.subarray(0, off)
  } else if (res.data instanceof ArrayBuffer) {
    bytes = new Uint8Array(res.data)
  } else if (res.data instanceof Uint8Array) {
    bytes = res.data
  } else if (typeof Blob !== 'undefined' && res.data instanceof Blob) {
    bytes = new Uint8Array(await res.data.arrayBuffer())
  } else {
    throw new Error('音频取回失败（空响应）')
  }
  if (bytes.length < 64 * 1024) throw new Error('音频取回失败（文件过小）')
  const type = res.headers['content-type']?.split(';')[0]?.trim() || 'audio/mpeg'
  return URL.createObjectURL(new Blob([bytes as BlobPart], { type }))
}

/**
 * 直链完整性校验（桌面版 validate.ts 的移动端简化版）：
 * 只拒绝「确定不是完整音频」的证据——404/410、200 但 Content-Type 是
 * HTML/JSON 错误页、200 且 Content-Length 小到只可能是试听片段。
 * HEAD 被 CDN 拒（403/405/501）、重定向、超时、无长度等一律放行给
 * <audio> 裁决：此前把这些全判死，导致有效 purl/outer url 被误杀，
 * 导入歌单在真机上整批播不了。播放失败时上层会换新直链重试一次。
 */
export async function probeAudioUrl(
  url: string,
  expectedDurationSec = 0,
  referer = '',
): Promise<string | null> {
  if (!/^https?:\/\//i.test(url)) return null
  const httpsUrl = httpsAudioUrl(url)
  try {
    const res = await httpRequest(httpsUrl, {
      method: 'HEAD',
      headers: referer ? { Referer: referer } : {},
      timeoutMs: 8000,
    })
    if (res.status === 404 || res.status === 410) return null
    if (res.status === 200 || res.status === 206) {
      const type = res.headers['content-type'] ?? ''
      if (/text\/html|application\/json|text\/plain/i.test(type)) return null
      const len = Number(res.headers['content-length'] ?? 0)
      if (len > 0) {
        const min = expectedDurationSec >= 50 ? expectedDurationSec * 5200 : 320_000
        if (len < min) return null
      }
      return httpsAudioUrl(res.url || httpsUrl)
    }
    return httpsUrl // 403/405/3xx 等：HEAD 不可信，放行给播放器
  } catch {
    return httpsUrl // HEAD 网络抖动不等于直链无效
  }
}
