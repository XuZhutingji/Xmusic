import http from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import axios from 'axios'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { extname } from 'node:path'
import { createHash } from 'node:crypto'
import { DESKTOP_UA } from './api/http'

/**
 * 本地音频代理（阶段 3 核心）：
 *   http://127.0.0.1:<随机端口>/audio?u=<encodeURIComponent(上游直链)>
 *
 * 为什么需要：渲染进程 <audio> 直连 QQ/网易云 CDN 会被防盗链（Referer 校验）挡，
 * 且跨域媒体无法接 AnalyserNode（WebAudio 对跨域无 CORS 音频输出静音）。
 * 主进程代理补齐 Referer/UA，并加 Access-Control-Allow-Origin 让 FFT 可用。
 *
 * 安全约束：
 * - 只监听 127.0.0.1，不暴露到局域网
 * - 上游精确 URL 白名单：只有经过 resolveAudio 校验并登记过的直链才放行，
 *   且登记带过期时间与该直链专属的 Referer（Cookie 只在确有需要时登记）
 * - 透传 Range 请求（拖动进度条秒响应，206 分片直传）
 * - 上游返回 HTML/JSON 等非音频内容时直接 502，绝不把错误页喂给 <audio> 假装播放
 */

/** 透传的响应头（其余上游头一律丢弃） */
const PASS_HEADERS = [
  'content-type',
  'content-length',
  'content-range',
  'accept-ranges',
  'last-modified',
  'etag',
] as const

interface AllowedEntry {
  referer: string
  cookie?: string
  expiresAt: number
}

/** 直链登记有效期：覆盖一次完整播放 + 拖动进度，过期后需重新解析 */
const ALLOW_TTL_MS = 2 * 60 * 60 * 1000

function defaultReferer(host: string): string {
  if (host.includes('126.net') || host.includes('music.163')) return 'https://music.163.com/'
  return 'https://y.qq.com/'
}

const LOCAL_MIME: Record<string, string> = {
  '.mp3': 'audio/mpeg', '.flac': 'audio/flac', '.m4a': 'audio/mp4',
  '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.aac': 'audio/aac', '.opus': 'audio/opus',
}

export class AudioProxy {
  private server: http.Server | null = null
  private port = 0
  private readonly allowedUrls = new Map<string, AllowedEntry>()
  /** 本地文件登记：token（路径哈希）→ 绝对路径；只放行导入过的本地曲 */
  private readonly localFiles = new Map<string, string>()

  /** 登记本地音频文件，返回代理 URL（Range 流式，AnalyserNode 可用） */
  registerLocalFile(filePath: string): string {
    const token = createHash('sha1').update(filePath).digest('hex').slice(0, 20)
    this.localFiles.set(token, filePath)
    return `http://127.0.0.1:${this.port}/local?t=${token}`
  }

  private async handleLocal(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const filePath = this.localFiles.get(url.searchParams.get('t') ?? '')
    if (!filePath) {
      res.writeHead(403, { 'Content-Type': 'text/plain' })
      res.end('local file not registered')
      return
    }
    let size: number
    try {
      size = (await stat(filePath)).size
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain' })
      res.end('local file missing')
      return
    }
    const mime = LOCAL_MIME[extname(filePath).toLowerCase()] ?? 'application/octet-stream'
    const range = req.headers.range
    const m = range ? /^bytes=(\d*)-(\d*)$/.exec(range) : null
    if (m && (m[1] || m[2])) {
      const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]))
      const end = m[1] && m[2] ? Math.min(size - 1, Number(m[2])) : size - 1
      if (start > end || start >= size) {
        res.writeHead(416, { 'Content-Range': `bytes */${size}` })
        res.end()
        return
      }
      res.writeHead(206, {
        'Content-Type': mime,
        'Content-Length': String(end - start + 1),
        'Content-Range': `bytes ${start}-${end}/${size}`,
        'Accept-Ranges': 'bytes',
        'Access-Control-Allow-Origin': '*',
      })
      createReadStream(filePath, { start, end }).pipe(res)
      return
    }
    res.writeHead(200, {
      'Content-Type': mime,
      'Content-Length': String(size),
      'Accept-Ranges': 'bytes',
      'Access-Control-Allow-Origin': '*',
    })
    createReadStream(filePath).pipe(res)
  }

  /** 登记一个已校验的完整音轨直链（精确 URL + 专属 Referer，2 小时过期） */
  registerAllowedUrl(remoteUrl: string, options: { referer?: string; cookie?: string } = {}): void {
    try {
      const u = new URL(remoteUrl)
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return
      // 顺手清理过期登记，避免 Map 无限增长
      const now = Date.now()
      for (const [key, entry] of this.allowedUrls) {
        if (entry.expiresAt <= now) this.allowedUrls.delete(key)
      }
      this.allowedUrls.set(remoteUrl, {
        referer: options.referer ?? defaultReferer(u.host),
        cookie: options.cookie,
        expiresAt: now + ALLOW_TTL_MS,
      })
    } catch {
      // 非法 URL 由调用方（resolveAudio）自行校验，这里忽略
    }
  }

  /** 启动监听（127.0.0.1 随机端口），返回实际端口 */
  start(): Promise<number> {
    this.server = http.createServer((req, res) => {
      void this.handle(req, res)
    })
    return new Promise((resolve, reject) => {
      this.server!.once('error', reject)
      this.server!.listen(0, '127.0.0.1', () => {
        const addr = this.server!.address() as AddressInfo
        this.port = addr.port
        resolve(this.port)
      })
    })
  }

  getPort(): number {
    return this.port
  }

  stop(): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!this.server) return resolve()
      this.server.close((err) => (err ? reject(err) : resolve()))
    })
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')

      if (url.pathname === '/local') {
        await this.handleLocal(req, res, url)
        return
      }

      if (url.pathname !== '/audio') {
        res.writeHead(404, { 'Content-Type': 'text/plain' })
        res.end('not found')
        return
      }

      const target = url.searchParams.get('u')
      if (!target) {
        res.writeHead(400, { 'Content-Type': 'text/plain' })
        res.end('missing u')
        return
      }

      let upstream: URL
      try {
        upstream = new URL(target)
      } catch {
        res.writeHead(400, { 'Content-Type': 'text/plain' })
        res.end('bad u')
        return
      }

      const allowed = this.allowedUrls.get(target)
      if (
        (upstream.protocol !== 'http:' && upstream.protocol !== 'https:') ||
        !allowed ||
        allowed.expiresAt <= Date.now()
      ) {
        // 未登记/已过期的直链一律 403（防止本代理被当作任意 SSRF 跳板）
        if (allowed) this.allowedUrls.delete(target)
        res.writeHead(403, { 'Content-Type': 'text/plain' })
        res.end('url not allowed')
        return
      }

      // 透传 Range（拖动进度条 → 206 分片直传，不整段重下）
      const headers: Record<string, string> = { 'User-Agent': DESKTOP_UA, Referer: allowed.referer }
      if (allowed.cookie) headers.Cookie = allowed.cookie
      if (req.headers.range) headers.Range = String(req.headers.range)

      const response = await axios.get(upstream.toString(), {
        headers,
        responseType: 'stream',
        timeout: 15000,
        maxRedirects: 5,
        // 3xx 重定向交给 axios；4xx/5xx 直接透传状态码
        validateStatus: (status) => status < 500,
        // 音频流不做 gzip 解压，字节原样透传（Range 场景下解压会破坏 content-range）
        decompress: false,
      })

      if (response.status >= 400) {
        response.data.destroy()
        res.writeHead(response.status, { 'Content-Type': 'text/plain' })
        res.end(`upstream ${response.status}`)
        return
      }

      // 防假播：上游回 HTML/JSON 错误页（无版权、直链过期常见）时明确失败，
      // 不能把错误页以 200 喂给 <audio>，否则界面看起来在放、实际没声。
      const upstreamType = String(response.headers['content-type'] ?? '')
      if (/text\/html|application\/json|text\/plain/i.test(upstreamType)) {
        response.data.destroy()
        res.writeHead(502, { 'Content-Type': 'text/plain' })
        res.end('upstream not audio')
        return
      }

      const outHeaders: Record<string, string | string[]> = {
        // 允许 <audio crossOrigin="anonymous"> 接 WebAudio AnalyserNode（阶段 4 FFT 依赖）
        'Access-Control-Allow-Origin': '*',
      }
      for (const key of PASS_HEADERS) {
        if (response.headers[key] != null) outHeaders[key] = response.headers[key] as string | string[]
      }
      res.writeHead(response.status, outHeaders)
      response.data.pipe(res)

      // 客户端中断（切歌）时立刻断开上游，不占带宽
      res.on('close', () => {
        response.data.destroy()
      })
    } catch {
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'text/plain' })
      }
      res.end('proxy error')
    }
  }
}
