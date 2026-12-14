/**
 * 封面取色（PC 同步手机 2026-12-13）：当前曲封面色板驱动 UI 强调色、
 * 播放页背景雾色与灵动岛波形色，整套跟封面走。
 *
 * 实现：走 services/coverColor（主进程 IPC 取图，CDN 无 CORS 时
 * crossOrigin 直载必被拒——旧实现一直退回粉紫 #E879C6，与雾玻璃
 * 写死紫蓝、运镜退回黑金同因）。色板与手机共用口径：accent 提亮
 * 一档作强调色，另下发 deep/fog/ink 与深/浅底派生字色。
 * 颜色切换用 rAF 在 900ms 内插值（每歌色板交叉淡化），不跳变；
 * 取色失败保留上一套（不缓存失败，下次切回来可重试），无封面
 * 回退中性雾蓝（手机 FALLBACK_PALETTE），不再回粉紫。
 */
import { onBeforeUnmount, ref, watch, type Ref } from 'vue'
import {
  FALLBACK_PALETTE, getCoverPalette, rgbCss, type CoverPalette, type RGB,
} from '../services/coverColor'

export interface CoverColor {
  /** 主色 hex */
  hex: string
  /** rgba() 字符串，可直接进 box-shadow / background */
  glow: string
  soft: string
  /** 实心封面色底上的字色：纯黑/纯白按 WCAG 对比度二选一 */
  onAccent: string
  /** 色板深底 / 浅雾 / 湿痕墨色（雾玻璃宿主 UI 共用，手机同名变量） */
  deep: string
  fog: string
  ink: string
  /** 派生强调字色：深底提亮版 / 浅底压暗版 */
  accentOnDark: string
  accentOnLight: string
}

/** accent 提亮一档（手机 sampleAccent 同口径） */
const brighten = (c: RGB): RGB =>
  c.map((v) => Math.min(255, v * 1.12 + 22)) as RGB

function toHex([r, g, b]: RGB): string {
  return `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`.toUpperCase()
}

/** WCAG 相对亮度：实心底选字色 / 派生字色达标判定用 */
function relLuminance(r: number, g: number, b: number): number {
  const lin = (v: number) => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

interface PaletteState {
  accent: RGB
  deep: RGB
  fog: RGB
  ink: RGB
}
const stateOf = (pal: CoverPalette): PaletteState => ({
  accent: brighten(pal.accent), deep: pal.deep, fog: pal.fog, ink: pal.ink,
})

function toCoverColor(st: PaletteState): CoverColor {
  const [r, g, b] = st.accent.map((v) => Math.round(v)) as RGB
  const lum = relLuminance(r, g, b)
  // 纯白/纯黑二选一（手机同口径，不再用近黑凑）
  const onAccent = 1.05 / (lum + 0.05) >= (lum + 0.05) / 0.05 ? '#ffffff' : '#000000'
  const mixTo = (target: number, minLum: number, maxLum: number) => {
    let f = 0
    let rgb: RGB = [r, g, b]
    while (f < 0.85 && (relLuminance(...rgb) < minLum || relLuminance(...rgb) > maxLum)) {
      f += 0.05
      rgb = [r, g, b].map((v) => Math.round(v + (target - v) * f)) as RGB
    }
    return rgbCss(rgb)
  }
  return {
    hex: toHex(st.accent),
    glow: `rgba(${r}, ${g}, ${b}, 0.42)`,
    soft: `rgba(${r}, ${g}, ${b}, 0.16)`,
    onAccent,
    deep: rgbCss(st.deep),
    fog: rgbCss(st.fog),
    ink: rgbCss(st.ink),
    accentOnDark: mixTo(255, 0.32, 1),
    accentOnLight: mixTo(0, 0, 0.09),
  }
}

/**
 * 跟随封面 URL 的氛围色：900ms rAF 插值过渡。
 * 用法：const coverColor = useCoverColor(() => track.value?.coverUrl)
 * 模板里 :style="{ '--cover-accent': coverColor.hex, '--cover-glow': coverColor.glow }"
 */
export function useCoverColor(getUrl: () => string | undefined | null): Ref<CoverColor> {
  let currentState = stateOf(FALLBACK_PALETTE)
  const current = ref<CoverColor>(toCoverColor(currentState))
  let raf = 0
  let token = 0

  function animateTo(target: PaletteState) {
    cancelAnimationFrame(raf)
    const from: PaletteState = {
      accent: [...currentState.accent] as RGB, deep: [...currentState.deep] as RGB,
      fog: [...currentState.fog] as RGB, ink: [...currentState.ink] as RGB,
    }
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      currentState = target
      current.value = toCoverColor(target)
      return
    }
    const start = performance.now()
    const mix = (a: RGB, b: RGB, e: number): RGB =>
      [a[0] + (b[0] - a[0]) * e, a[1] + (b[1] - a[1]) * e, a[2] + (b[2] - a[2]) * e]
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / 900)
      const e = 1 - Math.pow(1 - t, 3)
      currentState = {
        accent: mix(from.accent, target.accent, e),
        deep: mix(from.deep, target.deep, e),
        fog: mix(from.fog, target.fog, e),
        ink: mix(from.ink, target.ink, e),
      }
      current.value = toCoverColor(currentState)
      if (t < 1) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
  }

  watch(
    getUrl,
    (url) => {
      const my = ++token
      if (!url) {
        animateTo(stateOf(FALLBACK_PALETTE))
        return
      }
      void getCoverPalette(url).then((pal) => {
        // 取色失败保留上一套，不跳回兜底色（手机同口径）
        if (pal && my === token) animateTo(stateOf(pal))
      })
    },
    { immediate: true },
  )

  onBeforeUnmount(() => cancelAnimationFrame(raf))
  return current
}
