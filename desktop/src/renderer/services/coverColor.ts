
/**
 * 封面取色共用服务（2026-12-13 用户：p2 雾玻璃播放器整体跟着
 * 歌曲封面走，背景色调 UI 全跟封面）。
 * PC 同步（2026-12-13）：与手机 services/coverColor 同口径色板。
 * 真因备忘：QQ/网易云封面 CDN 不带 CORS 头，crossOrigin 直载
 * 在 Electron（webSecurity 默认开、file:// 源）同样必被拒、画布
 * 取不到色——此前 PC useCoverColor/FogGlass/CamText 的 crossOrigin
 * 采样一直退回粉紫/紫蓝/黑金。封面图经主进程 IPC 取回成 data URL
 * （同源可读画布）再采样；主进程不可用（浏览器预览）回退
 * crossOrigin 直载、再退无 CORS 直载（只画不读）。
 * 色板按封面主色相生成一整套：deep 深底 / fog 浅雾 / ink 湿痕
 * 墨色 / accent 强调 / glow 光晕 / mid 中间调，雾玻璃与宿主
 * UI 共用同一份（按 URL 缓存，切歌不重复取图）。
 */
export type RGB = [number, number, number]
export interface CoverPalette {
  /** 主色相 0..360 / 饱和 0..1（灰阶封面 sat≈0） */
  hue: number
  sat: number
  /** 封面平均明度 0..1 */
  light: number
  dominant: RGB
  deep: RGB
  ink: RGB
  mid: RGB
  accent: RGB
  glow: RGB
  fog: RGB
  fogDeep: RGB
}

export function hslToRgb(h: number, s: number, l: number): RGB {
  const c = (1 - Math.abs(2 * l - 1)) * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = l - c / 2
  let r = 0, g = 0, b = 0
  if (h < 60) [r, g] = [c, x]
  else if (h < 120) [r, g] = [x, c]
  else if (h < 180) [g, b] = [c, x]
  else if (h < 240) [g, b] = [x, c]
  else if (h < 300) [r, b] = [x, c]
  else [r, b] = [c, x]
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255]
}
export const rgba = (c: RGB, a: number) =>
  `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${a})`
export const rgbCss = (c: RGB) => rgba(c, 1).replace('rgba', 'rgb').replace(',1)', ')')
export const mixRgb = (a: RGB, b: RGB, t: number): RGB =>
  [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]

/** 无封面/取色失败时的中性雾蓝（旧定版氛围，只作兜底） */
export const FALLBACK_PALETTE: CoverPalette = paletteFromHsl(232, 0.42, 0.4, [70, 80, 110])

function paletteFromHsl(h: number, sat: number, light: number, dominant: RGB): CoverPalette {
  /* v11 高级化（2026-12-13 用户：p2 整体廉价；2026-12-14 同步 PC）：
     封面色只留色相倾向，饱和压到三成以内、整体压暗——廉价感主因是
     高饱和紫雾整屏平铺。ink 改暖白湿痕（深雾面上抹开的亮字），fog 是
     低饱和雾调，不再是奶亮色块。 */
  const s = Math.min(0.34, Math.max(0.15, sat * 0.52))
  const gray = sat < 0.12
  const hs = gray ? 0.04 : s
  return {
    hue: h, sat, light, dominant,
    deep: hslToRgb(h, gray ? 0.06 : Math.min(0.4, s + 0.05), 0.085),
    ink: hslToRgb(h, gray ? 0.03 : hs * 0.32, 0.93),
    mid: hslToRgb(h, hs * 0.8, 0.3),
    accent: hslToRgb(h, gray ? 0.1 : s, 0.52),
    glow: hslToRgb(h, hs * 0.45, 0.8),
    fog: hslToRgb(h, hs * 0.38, 0.68),
    fogDeep: hslToRgb(h, hs * 0.7, 0.34),
  }
}

/** 已解码图片 → 色板；画布被污染/无可用像素返回 null */
export function sampleCoverPalette(img: HTMLImageElement): CoverPalette | null {
  try {
    const size = 28
    const canvas = document.createElement('canvas')
    canvas.width = size; canvas.height = size
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return null
    ctx.drawImage(img, 0, 0, size, size)
    const data = ctx.getImageData(0, 0, size, size).data
    const buckets = Array.from({ length: 12 }, () => ({ w: 0, r: 0, g: 0, b: 0 }))
    let grayW = 0, grayR = 0, grayG = 0, grayB = 0
    let lumSum = 0, lumN = 0
    for (let i = 0; i < data.length; i += 4) {
      const rr = data[i]!, gg = data[i + 1]!, bb = data[i + 2]!, aa = data[i + 3]!
      if (aa < 200) continue
      const mx = Math.max(rr, gg, bb), mn = Math.min(rr, gg, bb)
      const sat = mx === 0 ? 0 : (mx - mn) / mx
      const lum = (mx + mn) / 2 / 255
      lumSum += lum; lumN++
      if (lum < 0.05 || lum > 0.97) continue
      if (sat < 0.14) { grayW += 0.25; grayR += rr * 0.25; grayG += gg * 0.25; grayB += bb * 0.25; continue }
      let h = 0
      const dd = mx - mn
      if (mx === rr) h = ((gg - bb) / dd) % 6
      else if (mx === gg) h = (bb - rr) / dd + 2
      else h = (rr - gg) / dd + 4
      h = (h * 60 + 360) % 360
      const bk = buckets[Math.floor(h / 30) % 12]!
      const w = sat * sat * 3 + 0.2
      bk.w += w; bk.r += rr * w; bk.g += gg * w; bk.b += bb * w
    }
    const light = lumN ? lumSum / lumN : 0.4
    const best = buckets.reduce((a, b2) => (b2.w > a.w ? b2 : a))
    const src: RGB | null = best.w > 0.5
      ? [best.r / best.w, best.g / best.w, best.b / best.w]
      : grayW > 0 ? [grayR / grayW, grayG / grayW, grayB / grayW] : null
    if (!src) return null
    const [r, g, b] = src
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min
    const sat = max === 0 ? 0 : d / max
    let h = 232
    if (d > 0) {
      if (max === r) h = ((g - b) / d) % 6
      else if (max === g) h = (b - r) / d + 2
      else h = (r - g) / d + 4
      h = (h * 60 + 360) % 360
    }
    return paletteFromHsl(h, sat, light, src)
  } catch { return null }
}

function loadImage(src: string, cors: boolean): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image()
    if (cors) img.crossOrigin = 'anonymous'
    img.referrerPolicy = 'no-referrer'
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = src
  })
}

async function fetchCoverDataUrl(url: string): Promise<string | null> {
  try {
    const api = (window as unknown as { api?: { fetchCoverImage?: (u: string) => Promise<string> } }).api
    if (!api?.fetchCoverImage) return null
    const dataUrl = await api.fetchCoverImage(url)
    return dataUrl && dataUrl.startsWith('data:image/') ? dataUrl : null
  } catch { return null }
}

const imageCache = new Map<string, Promise<HTMLImageElement | null>>()
const paletteCache = new Map<string, CoverPalette>()

/** 取封面图（主进程 data URL 优先，画布可读）；同 URL 只取一次 */
export function fetchCoverImage(url: string): Promise<HTMLImageElement | null> {
  const hit = imageCache.get(url)
  if (hit) return hit
  const p = (async () => {
    const httpsUrl = url.replace(/^http:\/\//i, 'https://')
    if (/^(data|blob):/i.test(httpsUrl)) return loadImage(httpsUrl, false)
    const dataUrl = await fetchCoverDataUrl(httpsUrl)
    if (dataUrl) {
      const img = await loadImage(dataUrl, false)
      if (img) return img
    }
    const corsImg = await loadImage(httpsUrl, true)
    if (corsImg) return corsImg
    // 无 CORS 直载只能画不能读（画布污染）：不进缓存，下次重试主进程取图
    imageCache.delete(url)
    return loadImage(httpsUrl, false)
  })()
  imageCache.set(url, p)
  if (imageCache.size > 24) {
    const first = imageCache.keys().next().value
    if (first && first !== url) imageCache.delete(first)
  }
  return p
}

/** 封面色板（缓存）；取不到返回 null，调用方保留上一套/兜底 */
export async function getCoverPalette(url: string): Promise<CoverPalette | null> {
  const hit = paletteCache.get(url)
  if (hit) return hit
  const img = await fetchCoverImage(url)
  if (!img) return null
  const pal = sampleCoverPalette(img)
  if (pal) paletteCache.set(url, pal)
  else imageCache.delete(url) // 取色失败不留污染图缓存，下次切回来可重试主进程取图
  return pal
}
