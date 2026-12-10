import { CapacitorHttp } from '@capacitor/core'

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
      connectTimeout: opts.timeoutMs ?? 15000,
      readTimeout: opts.timeoutMs ?? 15000,
    })
    const hdrs: Record<string, string> = {}
    for (const [k, v] of Object.entries(res.headers ?? {})) hdrs[k.toLowerCase()] = String(v)
    return { status: res.status, headers: hdrs, data: res.data, url: res.url ?? url }
  } catch (err) {
    // 浏览器环境无原生桥时回退 fetch
    if (typeof window !== 'undefined' && !('Capacitor' in window)) throw err
    const r = await fetch(url, {
      method,
      headers,
      body: opts.data != null ? JSON.stringify(opts.data) : undefined,
    })
    const hdrs: Record<string, string> = {}
    r.headers.forEach((v, k) => (hdrs[k.toLowerCase()] = v))
    const text = await r.text()
    let data: unknown = text
    try { data = JSON.parse(text) } catch { /* keep text */ }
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

/**
 * 直链完整性校验（桌面版 validate.ts 的移动端简化版）：
 * HEAD 取 Content-Length / Content-Type，按期望时长估最低字节数，
 * 试听片段与 HTML/JSON 错误页一律拒绝。HEAD 不给长度时放行给播放器裁决
 * （QQ vkey 无 purl、网易云 freeTrialInfo 已在上层拦截）。
 */
export async function probeAudioUrl(
  url: string,
  expectedDurationSec = 0,
  referer = '',
): Promise<string | null> {
  if (!/^https?:\/\//i.test(url)) return null
  try {
    const res = await httpRequest(url, {
      method: 'HEAD',
      headers: referer ? { Referer: referer } : {},
      timeoutMs: 10000,
    })
    if (res.status !== 200 && res.status !== 206) return null
    const type = res.headers['content-type'] ?? ''
    if (/text\/html|application\/json|text\/plain/i.test(type)) return null
    const len = Number(res.headers['content-length'] ?? 0)
    if (len > 0) {
      const min = expectedDurationSec >= 50 ? expectedDurationSec * 5200 : 320_000
      if (len < min) return null
    }
    return res.url || url
  } catch {
    return null
  }
}
