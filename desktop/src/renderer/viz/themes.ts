/**
 * 阶段 4 · 粒子配色主题（纯逻辑，无 DOM / three 依赖）。
 *
 * 主题取自 Mineradio / Prism Particle Radio 参考截图的视觉基调：
 * - 「青蓝 · Prism」：#71C9CE 主色（参考图 2 右侧面板当前色），中心亮白 → 边缘深青；
 * - 「蓝紫 · MIMI」：#6c8cff（现有应用 accent，参考图 4 蓝紫粒子浮雕）；
 * - 「极光 · Aurora」：青→紫→品红的极光过渡；
 * - 「暖屿 · Ember」：米白 → 珊瑚红渐变（参考图 3 Mineradio 启动窗 logo 渐变）。
 *
 * 每主题 5 个锚点色，按粒子「频段索引」(aBand, 0=中心/低频, 1=边缘/高频) 插值；
 * mid（中频）在 shader 里对锚点色做色相偏移，实现「中频驱动色相」。
 */

export interface VizTheme {
  id: string
  name: string
  /** 5 个 RGB 锚点（0..1 浮点），从中心到边缘 */
  stops: [number, number, number][]
  /** 面板展示用主色 hex */
  swatch: string
}

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '')
  const n = parseInt(h, 16)
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}

function build(id: string, name: string, hexStops: string[], swatch: string): VizTheme {
  return { id, name, stops: hexStops.map(hexToRgb), swatch }
}

export const VIZ_THEMES: VizTheme[] = [
  build('cyan', '青蓝 · Prism', ['#f2fbff', '#9fe8ff', '#71C9CE', '#3a97a8', '#1c5e74'], '#71C9CE'),
  build('violet', '蓝紫 · Pulse', ['#f4f6ff', '#a9bdff', '#6c8cff', '#4a5fd8', '#2d3a9e'], '#6c8cff'),
  build('aurora', '极光 · Aurora', ['#eafff6', '#7ff0d0', '#4bc9c9', '#8f7cff', '#c86cd8'], '#4bc9c9'),
  build('ember', '暖屿 · Ember', ['#fff4ec', '#ffc9a3', '#ff8a6b', '#e8544f', '#8f2f3a'], '#ff8a6b'),
]

export const VIZ_THEME_IDS = ['auto', ...VIZ_THEMES.map((t) => t.id)] as const
export type VizThemeId = (typeof VIZ_THEME_IDS)[number]

/** 字符串稳定哈希（FNV-1a）：「跟随曲目」自动选主题用 */
export function hashString(s: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/**
 * 解析生效主题：'auto' 跟随当前曲目 id 哈希轮换，其余按 id 直取。
 * 未知 id 回落到第一个主题（不抛错，可视化永不因配置问题挂掉）。
 */
export function resolveTheme(themeId: VizThemeId, trackKey: string): VizTheme {
  if (themeId === 'auto') {
    const index = hashString(trackKey) % VIZ_THEMES.length
    return VIZ_THEMES[index]
  }
  return VIZ_THEMES.find((t) => t.id === themeId) ?? VIZ_THEMES[0]
}

/** 按频段索引 t∈[0,1] 在 5 锚点间线性插值出 RGB（输出写进 out，避免每帧分配） */
export function sampleGradient(theme: VizTheme, t: number, out: [number, number, number]): void {
  const clamped = Math.min(0.9999, Math.max(0, t))
  const seg = Math.floor(clamped * (theme.stops.length - 1))
  const frac = clamped * (theme.stops.length - 1) - seg
  const a = theme.stops[seg]
  const b = theme.stops[seg + 1]
  out[0] = a[0] + (b[0] - a[0]) * frac
  out[1] = a[1] + (b[1] - a[1]) * frac
  out[2] = a[2] + (b[2] - a[2]) * frac
}
