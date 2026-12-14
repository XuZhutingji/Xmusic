/**
 * 阶段 4 · 三种粒子模式的几何生成（纯逻辑，无 DOM / three 依赖，Node 可直接转译测试）。
 *
 * 只在「切模式 / 改粒子数」时重算一次（12000 粒子 <2ms），逐帧动画全部在顶点着色器里
 * 用 uniform（时间 + 三频段 + 感应强度）驱动，CPU 每帧零属性回写。
 *
 * 模式（对应 P0-3 规格 + 参考截图）：
 * - vortex 漩涡星云：对数螺旋 3 臂星系（参考图 2 中心螺旋放射粒子）。aBand=归一化半径，
 *   满足「低频对应中心、高频对应边缘」；绕心角速度随 bass 加快。
 * - sphere 音浪球体：斐波那契均匀球（参考图 2 v1.3.0 的 3D 球形粒子）。aBand 用黄金比
 *   散布，使三频段响应在球面上均匀铺开。
 * - wave 波浪场：平面网格波场。aBand=到中心距离，边缘（高频）波纹更碎更亮。
 */

export type VizMode = 'vortex' | 'sphere' | 'wave'

export const VIZ_MODES: { id: VizMode; name: string }[] = [
  { id: 'vortex', name: '漩涡星云' },
  { id: 'sphere', name: '音浪球体' },
  { id: 'wave', name: '波浪场' },
]

/** 确定性伪随机（mulberry32）：同 seed 同布局，方便回归测试与截图对比 */
export function makeRng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export interface ModeGeometry {
  /** 顶点位置 xyz * count */
  positions: Float32Array
  /** 每粒子 [半径/离中心参数, 相位, 基础速度] * count */
  params: Float32Array
  /** 每粒子频段索引 0..1（0=低频区，1=高频区） */
  band: Float32Array
  /** 每粒子基础点径（px，着色器再乘透视因子） */
  size: Float32Array
  count: number
}

/** 漩涡星云：3 条对数螺旋臂 + 半径越远越厚的星系盘 */
export function buildVortex(count: number, seed = 20261210): ModeGeometry {
  const rng = makeRng(seed)
  const positions = new Float32Array(count * 3)
  const params = new Float32Array(count * 3)
  const band = new Float32Array(count)
  const size = new Float32Array(count)
  const ARMS = 3
  for (let i = 0; i < count; i++) {
    const t = Math.pow(rng(), 0.75) // 中心密、外缘疏的反比分布
    const arm = Math.floor(rng() * ARMS)
    const armAngle = (arm / ARMS) * Math.PI * 2
    const wind = t * Math.PI * 4.4 // 螺旋缠绕角
    const radius = 0.7 + t * 7.6 + (rng() - 0.5) * 0.5
    const theta = armAngle + wind + (rng() - 0.5) * (0.35 + t * 0.35) // 越外越散
    positions[i * 3] = Math.cos(theta) * radius
    positions[i * 3 + 1] = (rng() - 0.5) * (0.25 + t * 1.5) // 盘厚随半径增长
    positions[i * 3 + 2] = Math.sin(theta) * radius
    params[i * 3] = radius
    params[i * 3 + 1] = theta // 相位即起始角
    params[i * 3 + 2] = 0.05 + (1 - t) * 0.22 // 内圈转得快（星系差速）
    band[i] = t // 低频在中心，高频在边缘
    size[i] = 0.6 + rng() * (0.5 + t * 1.1)
  }
  return { positions, params, band, size, count }
}

/** 音浪球体：斐波那契均匀分布 + 少量半径抖动做出厚度 */
export function buildSphere(count: number, seed = 20261210, radius = 3.4): ModeGeometry {
  const rng = makeRng(seed)
  const positions = new Float32Array(count * 3)
  const params = new Float32Array(count * 3)
  const band = new Float32Array(count)
  const size = new Float32Array(count)
  const GOLDEN = Math.PI * (3 - Math.sqrt(5))
  for (let i = 0; i < count; i++) {
    const y = 1 - (i / Math.max(1, count - 1)) * 2
    const r = Math.sqrt(Math.max(0, 1 - y * y))
    const theta = GOLDEN * i + (rng() - 0.5) * 0.04
    const jitterR = radius * (0.92 + rng() * 0.16)
    positions[i * 3] = Math.cos(theta) * r * jitterR
    positions[i * 3 + 1] = y * jitterR
    positions[i * 3 + 2] = Math.sin(theta) * r * jitterR
    params[i * 3] = jitterR
    params[i * 3 + 1] = rng() * Math.PI * 2
    params[i * 3 + 2] = 0.02 + rng() * 0.06
    band[i] = (i * 0.6180339887) % 1 // 黄金比散布：三频段响应均匀覆盖球面
    size[i] = 0.6 + rng() * 1.2
  }
  return { positions, params, band, size, count }
}

/** 波浪场：中心对称平面网格，越外越稀 */
export function buildWave(count: number, seed = 20261210, extent = 7.5): ModeGeometry {
  const rng = makeRng(seed)
  const positions = new Float32Array(count * 3)
  const params = new Float32Array(count * 3)
  const band = new Float32Array(count)
  const size = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    const t = Math.sqrt(rng()) // 盘面上均匀：r^2 采样
    const ang = rng() * Math.PI * 2
    const x = Math.cos(ang) * t * extent
    const z = Math.sin(ang) * t * extent
    positions[i * 3] = x
    positions[i * 3 + 1] = 0
    positions[i * 3 + 2] = z
    params[i * 3] = t * extent
    params[i * 3 + 1] = rng() * Math.PI * 2
    params[i * 3 + 2] = 0.05 + rng() * 0.1
    band[i] = t
    size[i] = 0.6 + rng() * 1.0
  }
  return { positions, params, band, size, count }
}

export function buildModeGeometry(mode: VizMode, count: number, seed = 20261210): ModeGeometry {
  switch (mode) {
    case 'vortex':
      return buildVortex(count, seed)
    case 'sphere':
      return buildSphere(count, seed)
    case 'wave':
      return buildWave(count, seed)
  }
}
