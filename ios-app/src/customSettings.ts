import { reactive } from 'vue'

/**
 * 自定义设置（2026-12-12，学 Folia 莫奈自定义的结构：预设 + 分栏细调 + 实时预览）。
 * 桌面/手机共用同一份模块（两端文件逐字一致）。
 * 参数即时生效：写入 CSS 变量（背景/字体/字幕/动效时长）+
 * CamText/FogGlass 直接读 reactive 值（镜头/文字动势/氛围）。
 * 默认值 = 定版五套现状，不动滑杆画面不变。持久化 localStorage。
 */

export type CustomFontId = 'serif' | 'hand' | 'sans' | 'kai'

export interface CustomSettings {
  presetId: string
  /* 歌词动画 */
  animIntensity: number // 0.2–2.2 动画强度
  cameraIntensity: number // 0–2.2 镜头运动强度
  textMomentum: number // 0.2–2.2 文字动势
  charRhythm: boolean // 逐字律动
  /* 背景 */
  bgBlur: number // 0–80 px
  bgDarken: number // 0.05–1.0 背景亮度（越小越暗）
  glowIntensity: number // 0–3 光晕强度
  atmosphere: number // 0.2–2.6 氛围浓度（雾/光晕/装饰）
  /* 字体 */
  fontId: CustomFontId
  fontScale: number // 0.55–1.7
  fontWeight: number // 300–900
  letterSpacing: number // -0.05–0.5 em
  /* 字幕 */
  subtitleOn: boolean
  subtitleScale: number // 0.5–2
  /* 全局 */
  controlsAutoHide: boolean
  animSpeed: number // 0.4–2 动画速度
  perfMode: boolean // 性能模式：降模糊/装饰
}

export const CUSTOM_DEFAULTS: CustomSettings = {
  presetId: 'default',
  animIntensity: 1,
  cameraIntensity: 1,
  textMomentum: 1,
  charRhythm: true,
  bgBlur: 28,
  bgDarken: 0.34,
  glowIntensity: 1,
  atmosphere: 1,
  fontId: 'serif',
  fontScale: 1,
  fontWeight: 700,
  letterSpacing: 0.02,
  subtitleOn: true,
  subtitleScale: 1,
  controlsAutoHide: true,
  animSpeed: 1,
  perfMode: false,
}

export interface CustomPreset {
  id: string
  name: string
  hint: string
  /** 整套预设配套的播放形态（风格包 id）：点选时连形态一起切，
      经 xmusic-custom-preset-pack 事件通知宿主（桌面 ui store / 手机本地 ref）。
      忧郁雾感→第三套雾面 rhythm，黑金海报→第四套运镜 free；其余不切形态。 */
  packId?: string
  values: Partial<CustomSettings>
}

export const CUSTOM_PRESETS: CustomPreset[] = [
  { id: 'default', name: '定版原样', hint: '五套定版的出厂参数', values: { ...CUSTOM_DEFAULTS, presetId: 'default' } },
  {
    id: 'mist', name: '忧郁雾感', hint: '切第三套雾面 · 手写慢字、奶雾紫蓝、镜头不动',
    packId: 'rhythm',
    values: {
      animIntensity: 0.4, cameraIntensity: 0.1, textMomentum: 0.35, charRhythm: true,
      bgBlur: 80, bgDarken: 0.58, glowIntensity: 2.8, atmosphere: 2.6,
      fontId: 'hand', fontScale: 1.15, fontWeight: 400, letterSpacing: 0.22,
      subtitleOn: true, subtitleScale: 0.8, animSpeed: 0.45,
    },
  },
  {
    id: 'blackgold', name: '黑金海报', hint: '切第四套运镜 · 衬线900巨字、镜头强推、背景最暗暖金',
    packId: 'free',
    values: {
      animIntensity: 1.8, cameraIntensity: 2.1, textMomentum: 2.0, charRhythm: true,
      bgBlur: 4, bgDarken: 0.05, glowIntensity: 1.6, atmosphere: 1.2,
      fontId: 'serif', fontScale: 1.55, fontWeight: 900, letterSpacing: 0,
      subtitleOn: false, subtitleScale: 1, animSpeed: 1.5,
    },
  },
  {
    id: 'clear', name: '清透日常', hint: '背景清晰明亮、动效克制、小字',
    values: {
      animIntensity: 0.35, cameraIntensity: 0.15, textMomentum: 0.35, charRhythm: false,
      bgBlur: 2, bgDarken: 0.95, glowIntensity: 0.15, atmosphere: 0.25,
      fontId: 'sans', fontScale: 0.72, fontWeight: 500, letterSpacing: 0.06,
      subtitleOn: true, subtitleScale: 1.35, animSpeed: 0.85,
    },
  },
  {
    id: 'stage', name: '舞台律动', hint: '逐字律动+镜头文字双拉满、快',
    values: {
      animIntensity: 2.1, cameraIntensity: 1.9, textMomentum: 2.2, charRhythm: true,
      bgBlur: 34, bgDarken: 0.22, glowIntensity: 2.8, atmosphere: 2.0,
      fontId: 'serif', fontScale: 1.22, fontWeight: 900, letterSpacing: -0.02,
      subtitleOn: false, subtitleScale: 1, animSpeed: 1.8,
    },
  },
]

export const CUSTOM_FONTS: { id: CustomFontId; name: string; stack: string }[] = [
  { id: 'serif', name: '衬线', stack: '"Noto Serif CJK SC","Source Han Serif SC","Songti SC",STSong,SimSun,serif' },
  { id: 'hand', name: '手写', stack: '"Ma Shan Zheng","Zhi Mang Xing","KaiTi","STKaiti",serif' },
  { id: 'sans', name: '无衬线', stack: '-apple-system,"Segoe UI","Microsoft YaHei UI","PingFang SC",sans-serif' },
  { id: 'kai', name: '楷体', stack: '"KaiTi","STKaiti","Kaiti SC","Noto Serif CJK SC",serif' },
]

const KEY = 'xmusic-custom-settings-v1'

/* 数值参数合法区间（与面板滑杆一致）；存档损坏/越界时钳回，避免 NaN 写进 CSS 变量把画面弄坏 */
const NUM_RANGES: Partial<Record<keyof CustomSettings, [number, number]>> = {
  animIntensity: [0.2, 2.2], cameraIntensity: [0, 2.2], textMomentum: [0.2, 2.2],
  bgBlur: [0, 80], bgDarken: [0.05, 1], glowIntensity: [0, 3], atmosphere: [0.2, 2.6],
  fontScale: [0.55, 1.7], fontWeight: [300, 900], letterSpacing: [-0.05, 0.5],
  subtitleScale: [0.5, 2], animSpeed: [0.4, 2],
}

function loadSaved(): CustomSettings {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return { ...CUSTOM_DEFAULTS }
    const parsed = JSON.parse(raw) as Partial<CustomSettings>
    const merged: CustomSettings = { ...CUSTOM_DEFAULTS, ...parsed }
    for (const [key, range] of Object.entries(NUM_RANGES) as [keyof CustomSettings, [number, number]][]) {
      const v = Number(merged[key])
      merged[key] = (Number.isFinite(v) ? Math.min(range[1], Math.max(range[0], v)) : CUSTOM_DEFAULTS[key]) as never
    }
    if (!CUSTOM_FONTS.some((f) => f.id === merged.fontId)) merged.fontId = CUSTOM_DEFAULTS.fontId
    if (merged.presetId !== 'custom' && !CUSTOM_PRESETS.some((p) => p.id === merged.presetId)) merged.presetId = 'custom'
    return merged
  } catch {
    return { ...CUSTOM_DEFAULTS }
  }
}

/** 全局单例（两端同一口径）；改字段即实时预览，applyCustomSettings 落 CSS 变量 */
export const custom = reactive<CustomSettings>(loadSaved())

let saveTimer: ReturnType<typeof setTimeout> | null = null
function persist(): void {
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    try { localStorage.setItem(KEY, JSON.stringify({ ...custom })) } catch { /* 忽略 */ }
  }, 160)
}

export function applyCustomSettings(): void {
  const root = document.documentElement
  const perf = custom.perfMode
  const font = CUSTOM_FONTS.find((f) => f.id === custom.fontId) ?? CUSTOM_FONTS[0]!
  root.style.setProperty('--custom-bg-blur', `${perf ? Math.min(custom.bgBlur, 12) : custom.bgBlur}px`)
  root.style.setProperty('--custom-bg-bright', String(custom.bgDarken))
  root.style.setProperty('--custom-glow', String(perf ? custom.glowIntensity * 0.6 : custom.glowIntensity))
  root.style.setProperty('--custom-atmosphere', String(perf ? Math.min(custom.atmosphere, 0.8) : custom.atmosphere))
  root.style.setProperty('--custom-font', font.stack)
  root.style.setProperty('--custom-font-scale', String(custom.fontScale))
  root.style.setProperty('--custom-font-weight', String(custom.fontWeight))
  root.style.setProperty('--custom-char-weight', String(Math.min(900, Math.max(300, custom.fontWeight + 200))))
  root.style.setProperty('--custom-decor', String(perf ? Math.min(custom.atmosphere, 0.8) : custom.atmosphere))
  root.style.setProperty('--custom-letter-spacing', `${custom.letterSpacing}em`)
  root.style.setProperty('--custom-subtitle-display', custom.subtitleOn ? 'block' : 'none')
  root.style.setProperty('--custom-subtitle-scale', String(custom.subtitleScale))
  /* 动画速度：缩放统一动效词表时长（速度大=时长短） */
  const sp = Math.max(0.4, custom.animSpeed)
  root.style.setProperty('--dur-fast', `${0.12 / sp}s`)
  root.style.setProperty('--dur-move', `${0.22 / sp}s`)
  root.style.setProperty('--dur-unfold', `${0.3 / sp}s`)
  root.style.setProperty('--dur-show', `${0.48 / sp}s`)
  ;(globalThis as unknown as { __xmusicCustom?: CustomSettings }).__xmusicCustom = custom
  document.body?.classList.toggle('custom-perf', perf)
  document.body?.classList.toggle('custom-no-char-rhythm', !custom.charRhythm)
  persist()
}

export function setCustom<K extends keyof CustomSettings>(key: K, value: CustomSettings[K]): void {
  custom[key] = value
  if (key !== 'presetId') custom.presetId = 'custom'
  applyCustomSettings()
}

export function applyPreset(id: string): void {
  const preset = CUSTOM_PRESETS.find((p) => p.id === id)
  if (!preset) return
  Object.assign(custom, CUSTOM_DEFAULTS, preset.values, { presetId: id })
  applyCustomSettings()
  /* 整套预设：配套播放形态一起切（雾感→雾面第三套 / 黑金→运镜第四套） */
  if (preset.packId) {
    try { window.dispatchEvent(new CustomEvent('xmusic-custom-preset-pack', { detail: preset.packId })) } catch { /* 忽略 */ }
  }
}

export function resetCustom(): void {
  Object.assign(custom, CUSTOM_DEFAULTS)
  applyCustomSettings()
}

export function initCustomSettings(): void {
  applyCustomSettings()
}
