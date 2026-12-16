import axios from 'axios'
import { DESKTOP_UA } from '../http'

/**
 * 音频直链校验：拿到 URL 不等于能播完整原曲。
 *
 * QQ/网易云无版权/VIP 曲都可能返回「看起来是音频、实际只有
 * 试听片段」或 0 字节 HTML。起播前用 Range 只取首个分片，根据
 * Content-Range 的总字节数（或 200 时的 Content-Length）+ 期望时长判定
 * 是否为完整音轨；判定不过就当作没有直链，交给上层换源或明确报错，
 * 绝不把试听片段当完整歌曲放出去。
 */

export interface AudioProbeOptions {
  referer?: string
  cookie?: string
  /** 期望完整时长（秒）；未知时只做最低字节数与音频类型校验 */
  expectedDurationSec?: number
  timeoutMs?: number
  /** 调用方取消信号：超时/换源时立刻中断探测请求 */
  signal?: AbortSignal
}

export interface AudioProbeResult {
  ok: boolean
  /** 跟随重定向后的最终 CDN 地址（ok 时用它播放，避免二次跳转丢 Cookie/Referer） */
  finalUrl: string
  totalBytes: number
  contentType: string
  reason: string
}

/**
 * 完整音轨的最低平均码率假设：48 kbps = 6000 B/s。
 * 主流平台免费档多为 128 kbps MP3（16000 B/s），AAC 低档约 48 kbps；低于 48 kbps 对应的总字节数，基本可断定是
 * 试听片段或截断文件。留一点余量取 5200 B/s，避免误杀低码率完整曲。
 */
const MIN_BYTES_PER_SEC = 5200
/** 无期望时长时的绝对下限：约 50 秒 @48kbps 以下不可能是完整歌曲 */
const MIN_TOTAL_BYTES = 320_000

function parseTotalBytes(headers: Record<string, unknown>, status: number): number {
  const range = String(headers['content-range'] ?? '')
  const m = range.match(/\/(\d+)\s*$/)
  if (m) return Number(m[1])
  if (status === 200) {
    const len = Number(headers['content-length'] ?? 0)
    if (Number.isFinite(len) && len > 0) return len
  }
  return 0
}

/** 首字节魔数粗检：MP3(ID3/帧同步) / M4A(ftyp) / OGG / FLAC / WAV */
function looksLikeAudio(buf: Buffer): boolean {
  if (buf.length < 4) return false
  if (buf.subarray(0, 3).toString('latin1') === 'ID3') return true
  if (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) return true // MPEG 帧同步
  const head = buf.subarray(0, 12).toString('latin1')
  if (head.startsWith('OggS') || head.startsWith('fLaC') || head.startsWith('RIFF')) return true
  if (head.slice(4, 8) === 'ftyp') return true // mp4/m4a
  return false
}

export async function probeAudioUrl(url: string, options: AudioProbeOptions = {}): Promise<AudioProbeResult> {
  const fail = (reason: string, finalUrl = url, totalBytes = 0, contentType = ''): AudioProbeResult => ({
    ok: false,
    finalUrl,
    totalBytes,
    contentType,
    reason,
  })
  if (!/^https?:\/\//i.test(url)) return fail('直链不是 http(s) 地址')

  const headers: Record<string, string> = {
    'User-Agent': DESKTOP_UA,
    Range: 'bytes=0-4095',
  }
  if (options.referer) headers.Referer = options.referer
  if (options.cookie) headers.Cookie = options.cookie

  try {
    const res = await axios.get(url, {
      headers,
      timeout: options.timeoutMs ?? 12000,
      responseType: 'stream',
      maxRedirects: 5,
      validateStatus: () => true,
      decompress: false,
      signal: options.signal,
    })
    const finalUrl: string = res.request?.res?.responseUrl ?? url
    const contentType = String(res.headers['content-type'] ?? '')
    let totalBytes = parseTotalBytes(res.headers as Record<string, unknown>, res.status)
    if (totalBytes === 0 && (res.status === 200 || res.status === 206)) {
      // Range 被忽略/不回 Content-Range 的 CDN：HEAD 再确认总长度，避免误杀
      try {
        const head = await axios.head(finalUrl, {
          headers: { 'User-Agent': DESKTOP_UA, ...(options.referer ? { Referer: options.referer } : {}) },
          timeout: 8000,
          maxRedirects: 5,
          validateStatus: () => true,
          signal: options.signal,
        })
        const len = Number(head.headers['content-length'] ?? 0)
        if (Number.isFinite(len) && len > 0) totalBytes = len
      } catch {
        /* HEAD 失败不额外处罚，交给下面的未知长度判定 */
      }
    }

    // 只读首个数据块做魔数校验，随后立刻断开，避免整首下载
    const firstChunk: Buffer = await new Promise((resolve) => {
      const chunks: Buffer[] = []
      let settled = false
      const done = () => {
        if (settled) return
        settled = true
        clearTimeout(firstChunkTimer)
        try {
          res.data.destroy()
        } catch {
          /* 忽略 */
        }
        resolve(Buffer.concat(chunks))
      }
      res.data.on('data', (chunk: Buffer) => {
        chunks.push(chunk)
        if (Buffer.concat(chunks).length >= 64) done()
      })
      res.data.on('end', done)
      res.data.on('error', done)
      const firstChunkTimer = setTimeout(done, 4000)
      if (options.signal?.aborted) done()
    })

    if (res.status !== 200 && res.status !== 206) {
      return fail(`直链 HTTP ${res.status}`, finalUrl, totalBytes, contentType)
    }
    if (/text\/html|application\/json|text\/plain/i.test(contentType)) {
      return fail(`直链返回的不是音频（${contentType || '未知类型'}）`, finalUrl, totalBytes, contentType)
    }
    if (!/audio|octet-stream|video\/mp4/i.test(contentType) && !looksLikeAudio(firstChunk)) {
      return fail(`直链内容不像音频（${contentType || '未知类型'}）`, finalUrl, totalBytes, contentType)
    }
    if (firstChunk.length > 0 && !looksLikeAudio(firstChunk) && /audio/i.test(contentType) === false) {
      return fail('直链首字节不是音频格式', finalUrl, totalBytes, contentType)
    }

    const expected = options.expectedDurationSec ?? 0
    if (totalBytes > 0) {
      if (expected >= 50) {
        const minBytes = expected * MIN_BYTES_PER_SEC
        if (totalBytes < minBytes) {
          return fail(
            `直链只有 ${totalBytes} 字节，与完整时长 ${Math.round(expected)}s 不符（疑似试听片段）`,
            finalUrl,
            totalBytes,
            contentType,
          )
        }
      } else if (totalBytes < MIN_TOTAL_BYTES) {
        return fail(`直链只有 ${totalBytes} 字节，疑似试听片段`, finalUrl, totalBytes, contentType)
      }
    } else if (expected >= 50) {
      // 服务器既不给 Content-Range 也不给 Content-Length 时无法确认完整性；
      // 对已知时长的导入曲目宁可换源，也不冒险放片段。
      return fail('直链未提供总长度，无法确认是完整音轨', finalUrl, totalBytes, contentType)
    }

    return { ok: true, finalUrl, totalBytes, contentType, reason: 'ok' }
  } catch (err) {
    return fail(`直链校验请求失败：${err instanceof Error ? err.message : String(err)}`)
  }
}

/** 校验通过返回最终直链，否则返回 null（调用方换源/报错） */
export async function validatedAudioUrl(
  url: string | null,
  options: AudioProbeOptions = {},
): Promise<string | null> {
  if (!url) return null
  const probe = await probeAudioUrl(url, options)
  return probe.ok ? probe.finalUrl : null
}
