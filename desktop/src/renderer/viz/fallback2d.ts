/**
 * 阶段 4 · Canvas 2D 兜底可视化（仅 WebGL 不可用时启用）。
 *
 * 这是显式降级路径而非主实现：粒子数压到 2000、用 2D 画布画柔光圆点，
 * 同样吃 BandSmoother 的三频段电平做半径/亮度/扩散映射，保证旧机器/禁用
 * GPU 场景下界面不死板。真正的 three.js Points 主路径在 scene.ts（P0-3）。
 */

import { BandSmoother } from './dsp'
import type { VizMode } from './geometry'
import { makeRng } from './geometry'
import type { VizTheme } from './themes'
import { VIZ_THEMES, sampleGradient } from './themes'
import type { VizHandle } from './scene'
import { VIZ_FRAME_MS, VIZ_LOW_POWER_FRAME_MS, pickVizPixelRatio } from './budget'

const FALLBACK_COUNT = 2000

interface Dot {
  angle: number
  radius: number
  speed: number
  band: number
  size: number
}

export class Canvas2DViz implements VizHandle {
  readonly kind = 'canvas2d' as const
  private readonly ctx: CanvasRenderingContext2D
  private readonly smoother = new BandSmoother(0.42, 0.08)
  private readonly dots: Dot[] = []
  private readonly rgb: [number, number, number] = [0, 0, 0]
  private rafId = 0
  private running = false
  private lowPower = false
  private lastFrameAt = 0
  private motion = 1
  private theme: VizTheme | null = null
  private mode: VizMode = 'vortex'
  private startTime = performance.now()
  private getSpectrum: (bins: number) => Uint8Array

  constructor(
    private readonly canvas: HTMLCanvasElement,
    getSpectrum: (bins: number) => Uint8Array,
  ) {
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Canvas 2D 不可用')
    this.ctx = ctx
    this.getSpectrum = getSpectrum
    const rng = makeRng(20261210)
    for (let i = 0; i < FALLBACK_COUNT; i++) {
      this.dots.push({
        angle: rng() * Math.PI * 2,
        radius: 0.06 + Math.pow(rng(), 0.75) * 0.9,
        speed: 0.1 + rng() * 0.4,
        band: rng(),
        size: 0.8 + rng() * 1.8,
      })
    }
    this.resize()
  }

  start(): void {
    if (this.running) return
    this.running = true
    this.lastFrameAt = 0
    const loop = (time: number) => {
      if (!this.running) return
      this.rafId = requestAnimationFrame(loop)
      // 帧率门控（资源占用 R1）：常规 30fps 上限，失焦 ~15fps；隐藏时由外层直接 stop
      const minInterval = this.lowPower ? VIZ_LOW_POWER_FRAME_MS : VIZ_FRAME_MS
      if (this.lastFrameAt && time - this.lastFrameAt < minInterval) return
      this.lastFrameAt = time
      this.frame()
    }
    this.rafId = requestAnimationFrame(loop)
  }

  stop(): void {
    this.running = false
    this.lastFrameAt = 0
    if (this.rafId) cancelAnimationFrame(this.rafId)
    this.rafId = 0
  }

  setLowPower(on: boolean): void {
    if (this.lowPower === on) return
    this.lowPower = on
    if (!on) this.lastFrameAt = 0
  }

  setMode(_mode: VizMode): void {
    this.mode = _mode // 兜底层三模式共用极坐标盘面，仅记录避免判等失败
  }

  setCount(_count: number): void {
    /* 兜底层固定 2000 粒子，忽略密度调节（低配机性能优先） */
  }

  setTheme(theme: VizTheme): void {
    this.theme = theme
  }

  setShape(_shape: number): void {
    /* 兜底层固定柔光圆点 */
  }

  setMotion(motion: number): void {
    this.motion = motion
  }

  resize(): void {
    const w = this.canvas.clientWidth || window.innerWidth
    const h = this.canvas.clientHeight || window.innerHeight
    const dpr = pickVizPixelRatio(w, h, window.devicePixelRatio || 1)
    this.canvas.width = Math.round(w * dpr)
    this.canvas.height = Math.round(h * dpr)
  }

  dispose(): void {
    this.stop()
  }

  private frame(): void {
    const w = this.canvas.width
    const h = this.canvas.height
    const t = (performance.now() - this.startTime) / 1000
    this.smoother.update(this.getSpectrum(512))
    let { bass, mid, treble } = this.smoother
    if (bass + mid + treble < 0.02) {
      bass = 0.06 + 0.05 * Math.sin(t * 0.6)
    }

    this.ctx.globalCompositeOperation = 'source-over'
    this.ctx.fillStyle = 'rgba(4, 6, 10, 0.55)'
    this.ctx.fillRect(0, 0, w, h)
    this.ctx.globalCompositeOperation = 'lighter'

    const cx = w / 2
    const cy = h / 2
    const base = Math.min(w, h) * 0.42
    for (const dot of this.dots) {
      const ang = dot.angle + t * (dot.speed + bass * this.motion * 0.8)
      const spread = 1 + mid * this.motion * 0.25 * dot.band
      const r = dot.radius * base * spread * (1 + bass * this.motion * 0.18)
      const x = cx + Math.cos(ang) * r
      const y = cy + Math.sin(ang) * r * (this.mode === 'wave' ? 0.35 : 0.9) // wave 压扁成椭圆盘
      const flicker = 0.55 + treble * this.motion * 0.9 * (0.5 + 0.5 * Math.sin(t * 30 + dot.angle * 9))
      sampleGradient(this.theme ?? VIZ_THEMES[0], dot.band, this.rgb)
      const radius = dot.size * (w / 1280) * (1 + bass * 0.5 * this.motion)
      const alpha = Math.max(0.05, Math.min(0.85, flicker * 0.55))
      this.ctx.fillStyle = `rgba(${Math.round(this.rgb[0] * 255)}, ${Math.round(this.rgb[1] * 255)}, ${Math.round(this.rgb[2] * 255)}, ${alpha.toFixed(3)})`
      this.ctx.beginPath()
      this.ctx.arc(x, y, radius, 0, Math.PI * 2)
      this.ctx.fill()
    }
  }
}
