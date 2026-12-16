<script setup lang="ts">
/**
 * 阶段 4 · 粒子背景层：全屏 canvas（z-index 0）+ 暗角遮罩，UI 骨架压在其上。
 * watch viz store 把模式/密度/感应/形状/主题应用到渲染句柄；
 * 「auto」主题跟随当前曲目 id 哈希轮换（换歌换色）。
 */
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { createVisualizer, type VizHandle } from '../viz'
import { getSpectrum } from '../audio/engine'
import { useVizStore } from '../stores/viz'
import { usePlayerStore } from '../stores/player'
import { resolveTheme } from '../viz/themes'
import { windowActivity } from '../composables/useWindowActivity'

/** 雾感强度：主界面压低存在感，播放页稍强（由 App 按播放页开关传入） */
withDefaults(defineProps<{ intensity?: 'main' | 'stage' }>(), { intensity: 'main' })

const canvasRef = ref<HTMLCanvasElement | null>(null)
const vizStore = useVizStore()
const playerStore = usePlayerStore()

let handle: VizHandle | null = null
let resizeObserver: ResizeObserver | null = null

/** 当前生效主题：'auto' 跟随曲目 id；未播放时用固定 key 保证稳定 */
const activeTheme = () =>
  resolveTheme(vizStore.themeId, playerStore.currentTrack?.id ?? 'idle')

onMounted(() => {
  const canvas = canvasRef.value
  if (!canvas) return
  try {
    handle = createVisualizer(canvas, { getSpectrum })
  } catch {
    handle = null
    return
  }
  vizStore.usingFallback = handle.kind === 'canvas2d'
  applyActivity()
  handle.setMode(vizStore.mode)
  handle.setCount(vizStore.particleCount)
  handle.setMotion(vizStore.motion)
  handle.setTheme(activeTheme())
  if (vizStore.enabled) handle.start()

  resizeObserver = new ResizeObserver(() => handle?.resize())
  resizeObserver.observe(canvas)
})

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  handle?.dispose()
  handle = null
})

/* 资源占用：窗口隐藏/最小化/遮挡 → 停帧；失焦 → 降 ~15fps；回焦恢复 */
function applyActivity() {
  if (!handle) return
  if (windowActivity.hidden.value || !vizStore.enabled) {
    handle.stop()
    return
  }
  handle.setLowPower(!windowActivity.focused.value)
  handle.start()
}
watch(
  () => vizStore.enabled,
  () => applyActivity(),
)
watch(
  () => [windowActivity.hidden.value, windowActivity.focused.value] as const,
  () => applyActivity(),
)
watch(
  () => vizStore.mode,
  (mode) => handle?.setMode(mode),
)
watch(
  () => vizStore.particleCount,
  (count) => handle?.setCount(count),
)
watch(
  () => vizStore.motion,
  (motion) => handle?.setMotion(motion),
)
watch(
  () => vizStore.shape,
  () => handle?.setShape(vizStore.shape === 'dot' ? 1 : vizStore.shape === 'ring' ? 2 : 0),
)
/** auto 主题：换歌换色；固定主题：只在主题 id 变化时切换 */
watch(
  [() => vizStore.themeId, () => playerStore.currentTrack?.id ?? 'idle'],
  () => handle?.setTheme(activeTheme()),
)
</script>

<template>
  <div
    v-show="vizStore.enabled"
    class="viz-layer"
    :class="{ 'viz-layer--stage': intensity === 'stage' }"
    aria-hidden="true"
  >
    <!-- 冷灰墨绿深底：粒子画布透明，氛围色由这层 CSS 提供 -->
    <div class="viz-deepspace"></div>
    <canvas ref="canvasRef" class="viz-canvas"></canvas>
    <!-- 暗角遮罩：中心透、边缘压暗；内容区另有底衬保证文字可读 -->
    <div class="viz-vignette"></div>
  </div>
</template>

<style scoped>
.viz-layer {
  position: fixed;
  inset: 0;
  z-index: 0;
  overflow: hidden;
}

.viz-deepspace {
  position: absolute;
  inset: 0;
  background:
    radial-gradient(110% 85% at 70% 8%, rgba(43, 56, 52, 0.34) 0%, transparent 55%),
    radial-gradient(85% 70% at 16% 88%, rgba(28, 36, 44, 0.36) 0%, transparent 60%),
    linear-gradient(180deg, #0b0e12 0%, #0e1218 55%, #0b0e12 100%);
}

/* 粒子是雾，不是烟花：主界面透明度 0.34 并降饱和，播放页 0.42 */
.viz-canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
  opacity: 0.16;
  filter: saturate(0.55) brightness(0.85);
  transition: opacity var(--dur-show) var(--ease-inout);
  will-change: opacity;
}

.viz-layer--stage .viz-canvas {
  /* 播放页歌词动画优先，粒子压到 0.42 不抢帧 */
  opacity: 0.24;
}

.viz-vignette {
  position: absolute;
  inset: 0;
  background: radial-gradient(
    ellipse at 50% 42%,
    rgba(6, 8, 11, 0) 0%,
    rgba(6, 8, 11, 0.3) 58%,
    rgba(6, 8, 11, 0.68) 100%
  );
  pointer-events: none;
}
</style>
