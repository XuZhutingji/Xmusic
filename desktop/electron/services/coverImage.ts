import axios from 'axios'
import { nativeImage } from 'electron'
import { DESKTOP_UA } from '../api/http'

/**
 * 主进程取封面图（2026-12-13 PC 同步手机封面取色）：
 * QQ/网易云封面 CDN 不带 CORS 头，渲染层 crossOrigin 直载必被拒、
 * 画布取不到色（雾/运镜/UI 强调色一直退回写死色）。主进程取回
 * 转 data URL 给渲染层采样，与手机 CapacitorHttp 原生通道同口径。
 * 安全约束：只放行 https + QQ/网易云图床域名后缀，图片类型与
 * 3MB 上限，超时 8s；失败一律回空串，渲染层保留上一套色板。
 *
 * 3.14 R6 资源占用：
 * - URL → data URL 复用缓存（LRU，条数与总字符双上限），切回同一封面不再重复下载/编码；
 * - 失败短暂退避（同一 URL 20s 内不再重复请求），避免网络抖动时反复切歌重试；
 * - 解码尺寸上限：原始封面最长边 > 768px 时在主进程缩到 768 再回传
 *   （渲染层只用来取色/模糊氛围底，768 足够），降低 IPC 体积与渲染层解码内存。
 */
const COVER_HOST_SUFFIXES = [
  '.gtimg.cn', // QQ 音乐封面 y.gtimg.cn
  '.126.net', // 网易云封面 p*.music.126.net
  '.163.com',
  '.qpic.cn',
  '.qlogo.cn', // QQ 头像/歌单图
  '.qq.com',
] as const

const MAX_COVER_BYTES = 3 * 1024 * 1024
const MAX_COVER_DIM = 768
const CACHE_MAX_ENTRIES = 32
const CACHE_MAX_CHARS = 16 * 1024 * 1024
const FAIL_BACKOFF_MS = 20_000

const dataUrlCache = new Map<string, string>()
let cachedChars = 0
const inFlight = new Map<string, Promise<string>>()
const failedUntil = new Map<string, number>()

function cacheGet(key: string): string | null {
  const hit = dataUrlCache.get(key)
  if (hit === undefined) return null
  // LRU：命中移到队尾
  dataUrlCache.delete(key)
  dataUrlCache.set(key, hit)
  return hit
}

function cachePut(key: string, dataUrl: string): void {
  const old = dataUrlCache.get(key)
  if (old !== undefined) {
    cachedChars -= old.length
    dataUrlCache.delete(key)
  }
  dataUrlCache.set(key, dataUrl)
  cachedChars += dataUrl.length
  while (dataUrlCache.size > CACHE_MAX_ENTRIES || cachedChars > CACHE_MAX_CHARS) {
    const oldest = dataUrlCache.entries().next().value
    if (!oldest) break
    dataUrlCache.delete(oldest[0])
    cachedChars -= oldest[1].length
  }
}

function markFailed(key: string): void {
  if (failedUntil.size >= 64) {
    const oldest = failedUntil.keys().next().value
    if (oldest !== undefined) failedUntil.delete(oldest)
  }
  failedUntil.set(key, Date.now() + FAIL_BACKOFF_MS)
}

function refererFor(host: string): string {
  if (host.includes('126.net') || host.includes('163.com')) return 'https://music.163.com/'
  return 'https://y.qq.com/'
}

/** 解码尺寸上限：超过 768px 的封面缩到 768 再回传；失败/小图原样返回 */
function capDecodedSize(dataUrl: string, type: string, buf: Buffer): string {
  try {
    const img = nativeImage.createFromBuffer(buf)
    if (img.isEmpty()) return dataUrl
    const { width, height } = img.getSize()
    const maxDim = Math.max(width, height)
    if (maxDim <= MAX_COVER_DIM) return dataUrl
    const scale = MAX_COVER_DIM / maxDim
    const resized = img.resize({
      width: Math.max(1, Math.round(width * scale)),
      height: Math.max(1, Math.round(height * scale)),
      quality: 'good',
    })
    if (type === 'image/png') {
      const png = resized.toPNG()
      if (png && png.length > 0) return `data:image/png;base64,${png.toString('base64')}`
    }
    const jpeg = resized.toJPEG(84)
    if (jpeg && jpeg.length > 0) return `data:image/jpeg;base64,${jpeg.toString('base64')}`
    return dataUrl
  } catch {
    return dataUrl
  }
}

export async function fetchCoverImageDataUrl(rawUrl: string): Promise<string> {
  let url: URL
  try {
    url = new URL(String(rawUrl ?? '').replace(/^http:\/\//i, 'https://'))
  } catch {
    return ''
  }
  if (url.protocol !== 'https:') return ''
  const host = url.hostname.toLowerCase()
  if (!COVER_HOST_SUFFIXES.some((s) => host === s.slice(1) || host.endsWith(s))) return ''
  const key = url.toString()

  const cached = cacheGet(key)
  if (cached !== null) return cached

  const backoff = failedUntil.get(key)
  if (backoff && Date.now() < backoff) return ''

  const pending = inFlight.get(key)
  if (pending) return pending

  const task = (async (): Promise<string> => {
    try {
      const res = await axios.get<ArrayBuffer>(key, {
        responseType: 'arraybuffer',
        timeout: 8000,
        maxContentLength: MAX_COVER_BYTES,
        maxBodyLength: MAX_COVER_BYTES,
        headers: { 'User-Agent': DESKTOP_UA, Referer: refererFor(host) },
        validateStatus: (st) => st === 200 || st === 206,
      })
      const type = String(res.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase()
      if (!type.startsWith('image/')) {
        markFailed(key)
        return ''
      }
      const buf = Buffer.from(res.data)
      if (buf.length < 512 || buf.length > MAX_COVER_BYTES) {
        markFailed(key)
        return ''
      }
      const dataUrl = capDecodedSize(`data:${type};base64,${buf.toString('base64')}`, type, buf)
      cachePut(key, dataUrl)
      failedUntil.delete(key)
      return dataUrl
    } catch {
      markFailed(key)
      return ''
    }
  })()
  inFlight.set(key, task)
  try {
    return await task
  } finally {
    if (inFlight.get(key) === task) inFlight.delete(key)
  }
}
