/**
 * 全屏粒子可视化资源预算（3.14 资源占用 R1，clean-room）：
 * - 像素比上限：canvas 按 devicePixelRatio 渲染，封顶 1.25，避免高分屏把
 *   全屏透明粒子层放大到 2x/3x 像素量；同时设总像素预算，4K 屏自动降倍。
 * - 帧率门控：常规 30fps 上限（粒子是慢速雾感，视觉与 60fps 无差异），
 *   失焦/低功耗 15fps；隐藏/最小化时由外层 stop() 完全停帧。
 * 只影响渲染分辨率与提交频率，不改粒子数量、配色、透明度与画面构图。
 */

/** 像素比上限（原 1.5） */
export const VIZ_MAX_DPR = 1.25
/** 单帧渲染像素预算（宽×高×dpr²），约 1080p 下的 1.16x */
export const VIZ_MAX_PIXELS = 2_800_000
/** 像素比下限：超 4K 屏也不至于糊成色块 */
export const VIZ_MIN_DPR = 0.7
/** 常规上限 30fps */
export const VIZ_FRAME_MS = 1000 / 30
/** 失焦/低功耗 15fps */
export const VIZ_LOW_POWER_FRAME_MS = 66

/** 按 CSS 尺寸与设备像素比选一个受预算约束的渲染像素比 */
export function pickVizPixelRatio(width: number, height: number, devicePixelRatio = 1): number {
  const w = Math.max(1, Number(width) || 1)
  const h = Math.max(1, Number(height) || 1)
  const dpr = Math.max(1, Number(devicePixelRatio) || 1)
  const capped = Math.min(dpr, VIZ_MAX_DPR)
  const area = w * h
  if (area * capped * capped <= VIZ_MAX_PIXELS) return capped
  return Math.max(VIZ_MIN_DPR, Math.sqrt(VIZ_MAX_PIXELS / area))
}
