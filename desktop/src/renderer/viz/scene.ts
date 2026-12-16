/**
 * 阶段 4 · three.js 场景管理器：WebGLRenderer + 相机推拉 + RAF 循环 + resize。
 *
 * 职责边界：
 * - 从注入的 getSpectrum() 取每帧频谱（来自 audio/engine 的 AnalyserNode，fftSize 2048）
 * - BandSmoother 做 EMA 平滑 → PointCloud.applyFrame 写 uniform
 * - bass 驱动相机 z 推拉（平滑跟随，不打镜头）
 * - 未在播放（频谱全 0）时给一个极低的「待机呼吸」，粒子不僵死
 * - 资源预算（3.14 R1）：dpr 封顶 1.25 + 总像素预算；常规 30fps、失焦 15fps 门控
 */

import * as THREE from 'three'
import { BandSmoother } from './dsp'
import { PointCloud } from './particles'
import {
  VIZ_FRAME_MS,
  VIZ_LOW_POWER_FRAME_MS,
  pickVizPixelRatio,
} from './budget'
import type { VizMode } from './geometry'
import type { VizTheme } from './themes'

/** 每相机模式的基准 z（对上三种几何的取景范围） */
const CAMERA_Z: Record<VizMode, number> = { vortex: 11, sphere: 9.5, wave: 12.5 }

export interface VizHandle {
  start(): void
  stop(): void
  /** 失焦降帧：true 时 RAF 循环降到 ~15fps；恢复焦点传 false 回满帧 */
  setLowPower(on: boolean): void
  setMode(mode: VizMode): void
  setCount(count: number): void
  setTheme(theme: VizTheme): void
  setShape(shape: number): void
  setMotion(motion: number): void
  resize(): void
  dispose(): void
  /** 渲染实现标识（诊断/测试用） */
  readonly kind: 'three' | 'canvas2d'
}

export class VizScene implements VizHandle {
  readonly kind = 'three' as const
  private readonly renderer: THREE.WebGLRenderer
  private readonly scene = new THREE.Scene()
  private readonly camera = new THREE.PerspectiveCamera(55, 1, 0.1, 100)
  private readonly cloud: PointCloud
  private readonly smoother = new BandSmoother(0.42, 0.08)
  private readonly clock = new THREE.Clock()
  private rafId = 0
  private running = false
  private lowPower = false
  private lastFrameAt = 0
  private motion = 1
  private targetZ: number
  private mode: VizMode = 'vortex'
  private getSpectrum: (bins: number) => Uint8Array
  private disposed = false

  constructor(
    private readonly canvas: HTMLCanvasElement,
    getSpectrum: (bins: number) => Uint8Array,
  ) {
    this.getSpectrum = getSpectrum
    const dpr = this.pickDpr()
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: false, powerPreference: 'low-power' })
    this.renderer.setClearColor(0x000000, 0) // 透明底：CSS 星空底色透出来
    this.cloud = new PointCloud(dpr)
    this.scene.add(this.cloud.points)
    this.targetZ = CAMERA_Z.vortex
    this.camera.position.set(0, 2.2, this.targetZ)
    this.camera.lookAt(0, 0, 0)
    this.resize()
  }

  start(): void {
    if (this.running || this.disposed) return
    this.running = true
    this.lastFrameAt = 0
    this.clock.getDelta() // 重置基准，防止 tab 切换后 dt 巨跳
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

  setMode(mode: VizMode): void {
    if (this.mode === mode) return
    this.mode = mode
    this.targetZ = CAMERA_Z[mode]
    this.cloud.rebuild(mode, this.cloud.currentCount, this.lastTheme ?? undefined)
  }

  setCount(count: number): void {
    this.cloud.rebuild(this.mode, count, this.lastTheme ?? undefined)
  }

  setTheme(theme: VizTheme): void {
    this.lastTheme = theme
    this.cloud.setTheme(theme)
  }

  setShape(shape: number): void {
    this.cloud.setShape(shape)
  }

  setMotion(motion: number): void {
    this.motion = motion
  }

  resize(): void {
    const w = this.canvas.clientWidth || window.innerWidth
    const h = this.canvas.clientHeight || window.innerHeight
    const dpr = pickVizPixelRatio(w, h, window.devicePixelRatio || 1)
    this.renderer.setPixelRatio(dpr)
    this.renderer.setSize(w, h, false)
    this.cloud.setPixelRatio(dpr)
    this.camera.aspect = w / Math.max(1, h)
    this.camera.updateProjectionMatrix()
  }

  /** 当前 CSS 尺寸下的受预算像素比 */
  private pickDpr(): number {
    const w = this.canvas.clientWidth || window.innerWidth
    const h = this.canvas.clientHeight || window.innerHeight
    return pickVizPixelRatio(w, h, window.devicePixelRatio || 1)
  }

  dispose(): void {
    this.stop()
    this.cloud.dispose()
    this.renderer.dispose()
    this.disposed = true
  }

  private lastTheme: VizTheme | null = null

  private frame(): void {
    const dt = Math.min(this.clock.getDelta(), 0.1)
    this.smoother.update(this.getSpectrum(512))
    let { bass, mid, treble } = this.smoother

    // 待机（未播放/无 analyser）：极低呼吸电平，星系保持慢速旋转不僵死
    if (bass + mid + treble < 0.02) {
      bass = 0.06 + 0.05 * Math.sin(this.clock.elapsedTime * 0.6)
      mid = 0.03
    }

    this.cloud.applyFrame({ time: this.clock.elapsedTime, bass, mid, treble, motion: this.motion })

    // bass → 相机推拉（指数平滑，避免鼓点砸镜头）
    this.targetZ = CAMERA_Z[this.mode] - bass * this.motion * 1.6
    this.camera.position.z += (this.targetZ - this.camera.position.z) * Math.min(1, dt * 4)
    this.camera.lookAt(0, 0, 0)

    this.renderer.render(this.scene, this.camera)
  }
}
