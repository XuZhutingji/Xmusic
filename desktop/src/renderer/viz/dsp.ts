/**
 * 阶段 4 · 频谱 DSP（纯逻辑，无 DOM / three 依赖，可被 Node 测试直接转译验证）。
 *
 * 数据链路：engine AnalyserNode(fftSize 2048 → frequencyBinCount 1024)
 *   → getSpectrum(N) 取前 N bin（0..255）
 *   → logBucket64() 聚合为 64 频段（对数分桶，低频细分、高频合并）
 *   → BandSmoother EMA 平滑（快攻慢放，视觉不闪烁也不拖沓）
 *   → 低/中/高三频段（bass / mid / treble，0..1）驱动粒子
 *
 * 低/中/高与粒子区的映射约定（参考 Prism Particle Radio「低频对应中心、高频对应边缘」）：
 *   bass  → 相机推拉 + 整体缩放呼吸；mid → 径向扩散 + 色相偏移；treble → 亮度闪烁 + 抖动位移。
 */

export interface Bands {
  bass: number
  mid: number
  treble: number
}

/** 64 频段对数分桶：bin 索引边界按 log 刻度生成（首桶单 bin，末桶最宽） */
export function logBucketEdges(binCount: number, buckets = 64): number[] {
  const edges: number[] = []
  for (let i = 0; i <= buckets; i++) {
    // 指数刻度：0..binCount-1，再取整并保证严格递增
    const e = Math.floor((binCount - 1) * Math.pow(i / buckets, 2.2))
    edges.push(Math.min(binCount - 1, e))
  }
  for (let i = 1; i < edges.length; i++) {
    if (edges[i] <= edges[i - 1]) edges[i] = edges[i - 1] + 1
  }
  return edges
}

/** 桶边界缓存（R2）：每帧频谱长度固定，避免逐帧重建边界数组 */
const edgeCache = new Map<number, number[]>()
function cachedBucketEdges(binCount: number): number[] {
  const hit = edgeCache.get(binCount)
  if (hit) return hit
  const edges = logBucketEdges(binCount)
  if (edgeCache.size >= 4) {
    const first = edgeCache.keys().next().value
    if (first !== undefined) edgeCache.delete(first)
  }
  edgeCache.set(binCount, edges)
  return edges
}

/** 把 0..255 的频谱数组聚合为 64 个 0..1 频段（每桶取桶内最大值，比均值更跟拍） */
export function logBucket64(spectrum: Uint8Array, out?: Float32Array): Float32Array {
  const buckets = out ?? new Float32Array(64)
  const edges = cachedBucketEdges(spectrum.length)
  for (let i = 0; i < 64; i++) {
    let peak = 0
    for (let j = edges[i]; j < edges[i + 1] && j < spectrum.length; j++) {
      const v = spectrum[j]
      if (v > peak) peak = v
    }
    buckets[i] = peak / 255
  }
  return buckets
}

/** 64 频段 → 三频段宏电平：桶 0-5 低频、6-27 中频、28-63 高频（对数分桶下的近似听感区间） */
export function macroBands(buckets: Float32Array): Bands {
  const avg = (from: number, to: number) => {
    let sum = 0
    for (let i = from; i < to; i++) sum += buckets[i]
    return sum / (to - from)
  }
  // 高频能量天然偏低，给 2.2 倍增益使视觉量级与低中频可比
  return { bass: avg(0, 6), mid: avg(6, 28), treble: Math.min(1, avg(28, 64) * 2.2) }
}

/**
 * EMA 平滑器：新值高于当前（起拍）用快系数，低于当前（衰减）用慢系数——
 * 视觉上鼓点立刻打出去、再缓缓落回来。平滑系数可注入（测试/调参用）。
 */
export class BandSmoother {
  private readonly buckets = new Float32Array(64)
  /** R2：复用原始频谱缓冲，每帧不再新分配 Float32Array(64) */
  private readonly raw = new Float32Array(64)
  bass = 0
  mid = 0
  treble = 0

  constructor(
    private readonly attack = 0.42,
    private readonly release = 0.08,
  ) {}

  /** 输入一帧原始频谱（0..255），更新平滑后的 64 频段与三宏频段 */
  update(spectrum: Uint8Array): void {
    const raw = logBucket64(spectrum, this.raw)
    for (let i = 0; i < 64; i++) {
      const a = raw[i] > this.buckets[i] ? this.attack : this.release
      this.buckets[i] += (raw[i] - this.buckets[i]) * a
    }
    const m = macroBands(this.buckets)
    this.bass += (m.bass - this.bass) * (m.bass > this.bass ? this.attack : this.release)
    this.mid += (m.mid - this.mid) * (m.mid > this.mid ? this.attack : this.release)
    this.treble += (m.treble - this.treble) * (m.treble > this.treble ? this.attack : this.release)
  }

  /** 平滑后的 64 频段拷贝（着色用） */
  spectrum64(): Float32Array {
    return this.buckets.slice()
  }
}
