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
