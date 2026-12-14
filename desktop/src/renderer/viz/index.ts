/**
 * 阶段 4 · 可视化入口：探测 WebGL 能力 → three.js 主路径 / Canvas 2D 兜底。
 *
 * 探测用独立探针 canvas（不占用真画布的 context——先 getContext 后再交给
 * THREE 会拿不到第二个 context）。WebGL2 → WebGL1 → 兜底，逐级降。
 */

import { VizScene, type VizHandle } from './scene'
import { Canvas2DViz } from './fallback2d'

function probeWebGL(): boolean {
  try {
    const probe = document.createElement('canvas')
    return !!(probe.getContext('webgl2') ?? probe.getContext('webgl'))
  } catch {
    return false
  }
}

export interface VisualizerOptions {
  /** 频谱提供方（audio/engine 的 getSpectrum） */
  getSpectrum: (bins: number) => Uint8Array
}

export function createVisualizer(canvas: HTMLCanvasElement, opts: VisualizerOptions): VizHandle {
  if (probeWebGL()) {
    return new VizScene(canvas, opts.getSpectrum)
  }
  return new Canvas2DViz(canvas, opts.getSpectrum)
}

export type { VizHandle } from './scene'
export { VIZ_MODES, type VizMode } from './geometry'
export { VIZ_THEMES, type VizThemeId, type VizTheme } from './themes'
