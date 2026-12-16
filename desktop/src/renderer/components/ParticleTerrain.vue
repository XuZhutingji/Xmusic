<script setup lang="ts">
/**
 * 粒子地形沉浸层（1.0.0 原创）：Canvas 粒子网格成地形，随播放进度/呼吸起伏，
 * 颜色取封面主色。无音频分析权限时用正弦+进度驱动（视觉等价、零权限风险）；
 * 性能兜底：粒子数按设备像素比与帧耗时自适应降级，reduced-motion 静止一帧。
 */
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { windowActivity } from '../composables/useWindowActivity'
const props = defineProps<{ accent: string; playing: boolean; progress: number; voxel?: boolean }>()
const canvasRef = ref<HTMLCanvasElement | null>(null)
let raf = 0
let cols = 72
let rows = 30
let slowFrames = 0
/* 资源占用：隐藏/最小化停帧；常驻 ~30fps（慢波氛围层，60fps 无可见收益）、失焦 ~20fps */
let lowPower = false
let lastFrameAt = 0

function hexRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return [232, 121, 198]
  const n = parseInt(m[1]!, 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

function draw(t: number) {
  const canvas = canvasRef.value
  if (!canvas) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const w = canvas.width
  const h = canvas.height
  ctx.clearRect(0, 0, w, h)
  const [r, g, b] = hexRgb(props.accent)
  const time = t / 1000
  const amp = props.playing ? 0.42 : 0.16
  if (props.voxel) {
    const cx = w * 0.72, cy = h * 0.42, Rr = Math.min(w, h) * 0.24
    for (let j = 0; j < 26; j++) for (let i = 0; i < 26; i++) {
      const u = i / 25 * 2 - 1, v = j / 25 * 2 - 1, d = u * u + v * v
      if (d > 1) continue
      const z = Math.sqrt(1 - d), breathe = 1 + Math.sin(time * 1.2 + props.progress * 9) * 0.04 * amp
      const scatter = Math.max(0, u - 0.55) * (0.6 + 0.4 * Math.sin(time + j))
      const x = cx + (u + scatter * 0.8) * Rr * breathe, y = cy + v * Rr * breathe
      const s = 2.2 + z * 4.2
      ctx.fillStyle = `rgba(${r},${g},${b},${(0.14 + z * 0.55).toFixed(3)})`
      ctx.fillRect(x - s / 2, y - s / 2, s, s)
    }
    return
  }
  for (let j = 0; j < rows; j++) {
    const depth = j / (rows - 1) // 0 远 1 近
    const yBase = h * (0.52 + depth * 0.46)
    const spread = 0.35 + depth * 1.15
    // alpha 只随行深变化：整行共用一次 fillStyle，不再逐粒子拼 rgba 字符串
    ctx.fillStyle = `rgba(${r},${g},${b},${(0.05 + depth * 0.34).toFixed(3)})`
    for (let i = 0; i < cols; i++) {
      const u = i / (cols - 1) - 0.5
      const wave =
        Math.sin(u * 9 + time * 0.9 + depth * 4) * 0.5 +
        Math.sin(u * 17 - time * 1.4 + props.progress * 20) * 0.3 +
        Math.cos(depth * 7 - time * 0.6) * 0.2
      const lift = wave * h * 0.028 * amp * (0.4 + depth)
      const x = w / 2 + u * w * spread
      const y = yBase - lift
      const size = (0.45 + depth * 1.25) * (1 + Math.max(0, wave) * 0.5)
      ctx.beginPath()
      ctx.arc(x, y, size, 0, Math.PI * 2)
      ctx.fill()
    }
  }
}

function loop(t: number) {
  const minInterval = lowPower ? 50 : 33
  if (lastFrameAt && t - lastFrameAt < minInterval) { raf = requestAnimationFrame(loop); return }
  lastFrameAt = t
  const start = performance.now()
  draw(t)
  const cost = performance.now() - start
  if (cost > 26) {
    slowFrames++
    if (slowFrames > 24 && cols > 36) { cols = Math.floor(cols * 0.7); rows = Math.max(16, Math.floor(rows * 0.8)); slowFrames = 0 }
  } else slowFrames = Math.max(0, slowFrames - 1)
  raf = requestAnimationFrame(loop)
}

function resize() {
  const canvas = canvasRef.value
  if (!canvas) return
  const dpr = Math.min(1, window.devicePixelRatio || 1) // 柔光圆点不需要高清画布，封顶 1 省填充率
  canvas.width = Math.floor(window.innerWidth * dpr)
  canvas.height = Math.floor(window.innerHeight * dpr)
}

onMounted(() => {
  resize()
  window.addEventListener('resize', resize)
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) draw(1200)
  else if (!windowActivity.hidden.value) {
    lowPower = !windowActivity.focused.value
    raf = requestAnimationFrame(loop)
  }
})
onBeforeUnmount(() => { cancelAnimationFrame(raf); window.removeEventListener('resize', resize) })
watch(() => props.accent, () => draw(performance.now()))
watch(
  () => [windowActivity.hidden.value, windowActivity.focused.value] as const,
  ([hidden]) => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    if (hidden) {
      if (raf) { cancelAnimationFrame(raf); raf = 0 }
      return
    }
    lowPower = !windowActivity.focused.value
    lastFrameAt = 0
    if (!raf) raf = requestAnimationFrame(loop)
  },
)
</script>

<template>
  <canvas ref="canvasRef" class="particle-terrain" aria-hidden="true"></canvas>
</template>

<style scoped>
.particle-terrain { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
</style>
