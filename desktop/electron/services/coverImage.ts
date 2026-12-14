import axios from 'axios'
import { DESKTOP_UA } from '../api/http'

/**
 * 主进程取封面图（2026-12-13 PC 同步手机封面取色）：
 * QQ/网易云封面 CDN 不带 CORS 头，渲染层 crossOrigin 直载必被拒、
 * 画布取不到色（雾/运镜/UI 强调色一直退回写死色）。主进程取回
 * 转 data URL 给渲染层采样，与手机 CapacitorHttp 原生通道同口径。
 * 安全约束：只放行 https + QQ/网易云图床域名后缀，图片类型与
 * 3MB 上限，超时 8s；失败一律回空串，渲染层保留上一套色板。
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

function refererFor(host: string): string {
  if (host.includes('126.net') || host.includes('163.com')) return 'https://music.163.com/'
  return 'https://y.qq.com/'
}

export async function fetchCoverImageDataUrl(rawUrl: string): Promise<string> {
  try {
    const url = new URL(String(rawUrl ?? '').replace(/^http:\/\//i, 'https://'))
    if (url.protocol !== 'https:') return ''
    const host = url.hostname.toLowerCase()
    if (!COVER_HOST_SUFFIXES.some((s) => host === s.slice(1) || host.endsWith(s))) return ''
    const res = await axios.get<ArrayBuffer>(url.toString(), {
      responseType: 'arraybuffer',
      timeout: 8000,
      maxContentLength: MAX_COVER_BYTES,
      maxBodyLength: MAX_COVER_BYTES,
      headers: { 'User-Agent': DESKTOP_UA, Referer: refererFor(host) },
      validateStatus: (st) => st === 200 || st === 206,
    })
    const type = String(res.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase()
    if (!type.startsWith('image/')) return ''
    const buf = Buffer.from(res.data)
    if (buf.length < 512 || buf.length > MAX_COVER_BYTES) return ''
    return `data:${type};base64,${buf.toString('base64')}`
  } catch {
    return ''
  }
}
