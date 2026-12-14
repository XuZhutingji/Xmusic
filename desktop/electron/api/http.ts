import axios, { type AxiosRequestConfig } from 'axios'

/**
 * 主进程统一 HTTP 出口（任务约束四：第三方接口一律走主进程，统一 UA/Referer）。
 * 所有第三方请求必须经过这里：8s 超时、3 次指数退避重试。
 */

/** 统一桌面 UA（伪装 Windows Chrome，QQ/网易云接口对 UA 敏感） */
export const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'

export class HttpError extends Error {
  constructor(
    message: string,
    /** network = 连不上/超时（含本地 API 服务未启动）；badstatus = HTTP 非 2xx */
    public readonly kind: 'network' | 'badstatus' | 'badbody',
    public readonly status?: number,
    /** 非 2xx 时响应体片段（帮助识别网易云 -460 风控等业务错误码） */
    public readonly bodyPreview?: string,
  ) {
    super(message)
    this.name = 'HttpError'
  }
}

export interface JsonRequestOptions {
  method?: 'GET' | 'POST'
  headers?: Record<string, string>
  data?: unknown
  /** 请求体（POST JSON） */
  json?: unknown
  timeoutMs?: number
  retries?: number
  /** 竞速调用方取消落败请求，避免后台继续占用连接/打平台 */
  signal?: AbortSignal
}

/** 发 JSON 请求并解析 JSON 响应；失败重试 3 次（指数退避 1s/2s/4s），总超时 8s/次 */
export async function requestJson<T>(url: string, options: JsonRequestOptions = {}): Promise<T> {
  const { method = 'GET', headers = {}, timeoutMs = 8000, retries = 3 } = options

  let lastError: unknown = null
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) {
      // 指数退避：1s → 2s → 4s
      await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** (attempt - 1)))
    }
    try {
      const config: AxiosRequestConfig = {
        url,
        method,
        headers: { 'User-Agent': DESKTOP_UA, ...headers },
        timeout: timeoutMs,
        signal: options.signal,
        // 163cn.tv 短链等依赖重定向跳转
        maxRedirects: 5,
        validateStatus: (status) => status >= 200 && status < 300,
      }
      if (method === 'POST' && options.json !== undefined) {
        config.data = JSON.stringify(options.json)
        config.headers = { ...config.headers, 'Content-Type': 'application/json' }
      } else if (options.data !== undefined) {
        config.data = options.data
      }
      const response = await axios.request<T>(config)
      if (response.data == null) {
        throw new HttpError(`接口返回空响应体：${url}`, 'badbody')
      }
      return response.data
    } catch (err) {
      lastError = err
      if (options.signal?.aborted) break
      if (axios.isAxiosError(err)) {
        const kind = err.response ? 'badstatus' : 'network'
        let bodyPreview: string | undefined
        if (err.response?.data != null) {
          const raw = typeof err.response.data === 'string' ? err.response.data : JSON.stringify(err.response.data)
          bodyPreview = raw.slice(0, 200)
        }
        const detail = err.response
          ? `HTTP ${err.response.status}${bodyPreview ? `：${bodyPreview.slice(0, 120)}` : ''}`
          : err.code === 'ECONNREFUSED'
            ? '连接被拒绝'
            : err.message
        lastError = new HttpError(`请求失败（${detail}）：${url}`, kind, err.response?.status, bodyPreview)
        // HTTP 4xx（参数/资源问题）重试没有意义，直接抛出
        if (kind === 'badstatus' && err.response && err.response.status < 500) break
      }
    }
  }
  if (lastError instanceof HttpError) throw lastError
  throw new HttpError(`请求失败：${url}（${String(lastError)}）`, 'network')
}

/**
 * 发 GET 请求并返回原始文本（歌词/smartbox 这类纯文本或非标准 JSON 接口用）。
 * 同样带统一 UA 与重试；不做 JSON 解析。
 */
export async function requestText(
  url: string,
  headers: Record<string, string> = {},
  timeoutMs = 10000,
  signal?: AbortSignal,
): Promise<string> {
  const response = await axios.request<string>({
    url,
    method: 'GET',
    headers: { 'User-Agent': DESKTOP_UA, ...headers },
    timeout: timeoutMs,
    signal,
    maxRedirects: 5,
    responseType: 'text',
    transformResponse: [(data: unknown) => data],
    validateStatus: (status) => status >= 200 && status < 300,
  })
  return typeof response.data === 'string' ? response.data : String(response.data ?? '')
}
