<script setup lang="ts">
/**
 * 壁纸播放器样机（3.14，实验，默认关；#wallpaper-proto 独立透明窗）：
 * 主窗负责播放与歌词/FFT 采样，经主进程转发到这里只做展示：
 * 封面取色半透明蒙层透出桌面壁纸 + 三行歌词 + 极简底部胶囊。
 * 机制边界见 .agents/DECISIONS.md：这是普通透明窗近似桌面共存，
 * 不是 Wallpaper Engine 真壁纸层，也不是 WorkerW 注入；不复用已删旧壁纸实现。
 * 低资源：播放且无操作自动隐藏 UI；隐藏/最小化时停 rAF、频谱与 CSS 动画。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { WallpaperCommand, WallpaperProtoPayload } from '../../shared/ipc'
import { useCoverColor } from '../composables/useCoverColor'
import { formatMs } from '../utils/time'
import AppIcon from './AppIcon.vue'
import CoverImg from './CoverImg.vue'

const payload = ref<WallpaperProtoPayload>({
  hasTrack: false,
  title: '',
  artist: '',
  coverUrl: '',
  current: 'Xmusic 壁纸播放器样机',
  translation: '',
  prev: '',
  next: '在桌面主窗口播放一首歌，歌词与封面取色会同步到这里',
  lineProgress: 0,
  isPlaying: false,
  positionMs: 0,
  durationMs: 0,
})

const coverColor = useCoverColor(() => payload.value.coverUrl || null)
const themeStyle = computed<Record<string, string>>(() => ({
  '--wp-accent': coverColor.value.hex,
  '--wp-glow': coverColor.value.glow,
  '--wp-soft': coverColor.value.soft,
  '--wp-on-accent': coverColor.value.onAccent,
  '--wp-deep': coverColor.value.deep,
  '--wp-fog': coverColor.value.fog,
  '--wp-ink': coverColor.value.ink,
  '--wp-accent-on-dark': coverColor.value.accentOnDark,
}))

const trackProgress = computed(() => {
  const duration = payload.value.durationMs
  if (!duration || duration <= 0) return 0
  return Math.min(1, Math.max(0, payload.value.positionMs / duration))
})

/* ===== 自动隐藏 UI：仅播放中且无指针/键盘操作 3.2s 后隐藏胶囊与样机标 ===== */
const IDLE_MS = 3200
const idle = ref(false)
/* 隐藏/最小化：停动画与频谱（主进程事件 + Page Visibility 双保险） */
const dormant = ref(false)
let idleTimer: ReturnType<typeof setTimeout> | null = null
function clearIdleTimer(): void {
  if (idleTimer) {
    clearTimeout(idleTimer)
    idleTimer = null
  }
}
function wake(): void {
  idle.value = false
  clearIdleTimer()
  if (dormant.value) return
  if (payload.value.isPlaying) {
    idleTimer = setTimeout(() => {
      if (payload.value.isPlaying && !dormant.value) idle.value = true
    }, IDLE_MS)
  }
}
let lastPokeAt = 0
function poke(): void {
  const now = performance.now()
  if (idle.value) {
    lastPokeAt = now
    wake()
    return
  }
  if (now - lastPokeAt < 160) return
  lastPokeAt = now
  wake()
}

/* ===== 可见性：隐藏/最小化停动画与频谱（主进程事件 + Page Visibility 双保险）===== */
let windowVisible = true
function applyVisibility(): void {
  const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden'
  const nextDormant = hidden || !windowVisible
  if (dormant.value === nextDormant) return
  dormant.value = nextDormant
  if (nextDormant) {
    clearIdleTimer()
    idle.value = false
    stopSpectrumLoop()
    clearCanvas()
  } else {
    wake()
    syncSpectrumLoop()
  }
}
function onDocumentVisibility(): void {
  applyVisibility()
}

/* ===== 底部低矮频谱：主窗只在样机可见且播放时推 0..255，这里 ~15fps 绘制 ===== */
const BAR_COUNT = 40
const FRAME_MS = 66
const canvasRef = ref<HTMLCanvasElement | null>(null)
let latestBins: number[] = []
let smoothed: number[] = []
let rafId = 0
let lastDrawAt = 0
let spectrumColor = 'rgba(255,255,255,0.78)'

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '')
  if (clean.length !== 6) return `rgba(255,255,255,${alpha})`
  const r = parseInt(clean.slice(0, 2), 16)
  const g = parseInt(clean.slice(2, 4), 16)
  const b = parseInt(clean.slice(4, 6), 16)
  if (![r, g, b].every((v) => Number.isFinite(v))) return `rgba(255,255,255,${alpha})`
  return `rgba(${r},${g},${b},${alpha})`
}
watch(
  () => coverColor.value.hex,
  (hex) => { spectrumColor = hexToRgba(hex, 0.8) },
  { immediate: true },
)

function resizeCanvas(): void {
  const canvas = canvasRef.value
  if (!canvas) return
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5)
  const w = Math.max(1, canvas.clientWidth)
  const h = Math.max(1, canvas.clientHeight)
  const tw = Math.round(w * dpr)
  const th = Math.round(h * dpr)
  if (canvas.width !== tw || canvas.height !== th) {
    canvas.width = tw
    canvas.height = th
  }
}
function clearCanvas(): void {
  const canvas = canvasRef.value
  if (canvas) {
    const ctx = canvas.getContext('2d')
    if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height)
  }
  smoothed = []
}
function drawSpectrum(now: number): void {
  rafId = 0
  if (dormant.value || !payload.value.isPlaying) return
  if (now - lastDrawAt < FRAME_MS) {
    rafId = requestAnimationFrame(drawSpectrum)
    return
  }
  lastDrawAt = now
  const canvas = canvasRef.value
  const ctx = canvas?.getContext('2d')
  if (!canvas || !ctx) {
    rafId = requestAnimationFrame(drawSpectrum)
    return
  }
  resizeCanvas()
  const w = canvas.width
  const h = canvas.height
  ctx.clearRect(0, 0, w, h)
  if (smoothed.length !== BAR_COUNT) smoothed = new Array<number>(BAR_COUNT).fill(0)
  const step = w / BAR_COUNT
  const gap = Math.max(1, step * 0.34)
  const barW = Math.max(1, step - gap)
  const bins = latestBins
  for (let i = 0; i < BAR_COUNT; i++) {
    const pick = bins.length ? Math.min(bins.length - 1, Math.floor((i / BAR_COUNT) * bins.length)) : -1
    const raw = pick >= 0 ? (bins[pick] ?? 0) / 255 : 0
    const prev = smoothed[i] ?? 0
    const value = prev * 0.72 + raw * 0.28
    smoothed[i] = value
    const barH = Math.max(1.5, value * h * 0.82)
    ctx.fillStyle = spectrumColor
    ctx.fillRect(i * step + gap / 2, h - barH, barW, barH)
    // 低透明镜像倒影，像贴底地平线但不抢歌词
    ctx.globalAlpha = 0.16
    ctx.fillRect(i * step + gap / 2, h - barH - barH * 0.55, barW, barH * 0.55)
    ctx.globalAlpha = 1
  }
  rafId = requestAnimationFrame(drawSpectrum)
}
function stopSpectrumLoop(): void {
  if (rafId) {
    cancelAnimationFrame(rafId)
    rafId = 0
  }
}
function syncSpectrumLoop(): void {
  const shouldRun = !dormant.value && payload.value.isPlaying && Boolean(canvasRef.value)
  if (shouldRun) {
    if (!rafId) {
      lastDrawAt = 0
      rafId = requestAnimationFrame(drawSpectrum)
    }
  } else {
    stopSpectrumLoop()
    clearCanvas()
  }
}

/* ===== 主进程/主窗同步与命令 ===== */
let unsubData: (() => void) | null = null
let unsubSpectrum: (() => void) | null = null
let unsubWindowState: (() => void) | null = null

async function sendCommand(command: WallpaperCommand): Promise<void> {
  wake()
  try {
    await window.api.wallpaperProtoCommand(command)
  } catch {
    // 样机窗/主进程关闭瞬态，忽略
  }
}
function exitProto(): void {
  void sendCommand('exit')
}
function onKeydown(event: KeyboardEvent): void {
  poke()
  if (event.key === 'Escape') {
    event.preventDefault()
    exitProto()
  } else if (event.key === ' ' || event.code === 'Space') {
    event.preventDefault()
    if (payload.value.hasTrack) void sendCommand('toggle')
  }
}

watch(
  () => payload.value.isPlaying,
  () => {
    wake()
    syncSpectrumLoop()
  },
)
watch(
  () => [dormant.value, canvasRef.value] as const,
  () => syncSpectrumLoop(),
)

function onResize(): void {
  resizeCanvas()
  if (!dormant.value && payload.value.isPlaying) clearCanvas()
}

onMounted(() => {
  unsubData = window.api.onWallpaperProtoData((data) => {
    payload.value = data
  })
  unsubSpectrum = window.api.onWallpaperProtoSpectrum((bins) => {
    latestBins = Array.isArray(bins) ? bins : []
    if (dormant.value) clearCanvas()
  })
  unsubWindowState = window.api.onWallpaperProtoWindowState((visible) => {
    windowVisible = Boolean(visible)
    applyVisibility()
  })
  document.addEventListener('visibilitychange', onDocumentVisibility)
  window.addEventListener('keydown', onKeydown)
  window.addEventListener('resize', onResize)
  applyVisibility()
  syncSpectrumLoop()
})

onBeforeUnmount(() => {
  unsubData?.()
  unsubSpectrum?.()
  unsubWindowState?.()
  document.removeEventListener('visibilitychange', onDocumentVisibility)
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('resize', onResize)
  stopSpectrumLoop()
  clearIdleTimer()
})
</script>

<template>
  <div
    class="wp-proto"
    :class="{
      'is-idle': idle,
      'is-dormant': dormant,
      'is-paused': !payload.isPlaying,
      'has-track': payload.hasTrack,
    }"
    :style="themeStyle"
    @pointermove.passive="poke"
    @pointerdown.passive="poke"
    @wheel.passive="poke"
    @touchstart.passive="poke"
  >
    <!-- 封面取色半透明蒙层：透出桌面壁纸，静态渐变无模糊/无 backdrop，低资源 -->
    <div class="wp-wash" aria-hidden="true"></div>
    <div class="wp-vignette" aria-hidden="true"></div>

    <!-- 样机标 + 退出：操作时出现，播放无操作随胶囊一起隐 -->
    <div class="wp-sample-tag">
      <span class="wp-sample-dot" aria-hidden="true"></span>
      <span>壁纸播放器样机 · 实验</span>
      <button type="button" title="退出样机（Esc）" @click="exitProto">退出</button>
    </div>

    <!-- 三行歌词：上句 / 当前+译文 / 下句 -->
    <section class="wp-lyrics" aria-live="off">
      <p class="wp-line is-prev">{{ payload.prev }}</p>
      <div class="wp-current-wrap">
        <p class="wp-line is-current">{{ payload.current }}</p>
        <p v-if="payload.translation" class="wp-translation">{{ payload.translation }}</p>
      </div>
      <p class="wp-line is-next">{{ payload.next }}</p>
      <p v-if="!payload.hasTrack" class="wp-hint">主窗口播放后，歌词与封面色会自动同步到桌面样机</p>
    </section>

    <!-- 底部全宽低矮频谱地平线：仅可见且播放时绘制，隐藏/最小化停 -->
    <canvas ref="canvasRef" class="wp-spectrum" aria-hidden="true"></canvas>

    <!-- 极简控件胶囊：播放不动自动隐藏；移动/按键/暂停立即显形 -->
    <footer class="wp-capsule" aria-label="壁纸播放器样机控制">
      <CoverImg
        class="wp-cover"
        empty-class="wp-cover wp-cover--empty"
        :src="payload.coverUrl"
        :initial="payload.title || 'X'"
        alt=""
      />
      <button
        type="button"
        class="wp-btn"
        title="上一首"
        :disabled="!payload.hasTrack"
        @click="sendCommand('prev')"
      >
        <AppIcon name="prev" />
      </button>
      <button
        type="button"
        class="wp-btn wp-btn--main"
        :title="payload.isPlaying ? '暂停' : '播放'"
        :disabled="!payload.hasTrack"
        @click="sendCommand('toggle')"
      >
        <AppIcon :name="payload.isPlaying ? 'pause' : 'play'" />
      </button>
      <button
        type="button"
        class="wp-btn"
        title="下一首"
        :disabled="!payload.hasTrack"
        @click="sendCommand('next')"
      >
        <AppIcon name="next" />
      </button>
      <span class="wp-meta">
        <b>{{ payload.title || '未在播放' }}</b>
        <i>{{ payload.artist || 'Xmusic 3.14 样机' }}</i>
      </span>
      <span class="wp-time">{{ formatMs(payload.positionMs) }} / {{ formatMs(payload.durationMs) }}</span>
      <span class="wp-progress" aria-hidden="true">
        <i :style="{ width: `${trackProgress * 100}%` }"></i>
      </span>
    </footer>
  </div>
</template>

<style scoped>
.wp-proto {
  position: fixed;
  inset: 0;
  overflow: hidden;
  background: transparent;
  color: var(--wp-ink, #f4f6f5);
  font-family: var(--font-ui, -apple-system, 'Segoe UI', 'Microsoft YaHei UI', sans-serif);
  user-select: none;
  transition: opacity 0.35s ease;
}
.wp-proto.is-dormant {
  opacity: 0;
}
.wp-proto.is-dormant *,
.wp-proto.is-dormant *::before,
.wp-proto.is-dormant *::after {
  animation-play-state: paused !important;
  transition: none !important;
}
.wp-proto.is-idle {
  cursor: none;
}

/* 封面取色蒙层：只调透明度与渐变，透出桌面壁纸；不用 blur/backdrop */
.wp-wash,
.wp-vignette {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.wp-wash {
  background:
    radial-gradient(85% 62% at 50% 106%,
      color-mix(in srgb, var(--wp-accent, #e879c6) 44%, transparent),
      transparent 64%),
    radial-gradient(48% 40% at 84% 6%,
      color-mix(in srgb, var(--wp-glow, rgba(232, 121, 198, 0.42)) 70%, transparent),
      transparent 72%),
    linear-gradient(180deg,
      color-mix(in srgb, var(--wp-deep, #0b0e12) 34%, transparent) 0%,
      color-mix(in srgb, var(--wp-deep, #0b0e12) 44%, transparent) 48%,
      color-mix(in srgb, var(--wp-deep, #0b0e12) 66%, transparent) 100%);
  transition: background 0.9s ease;
}
.wp-vignette {
  background:
    linear-gradient(180deg, transparent 0%, transparent 30%,
      color-mix(in srgb, #000 32%, transparent) 66%,
      color-mix(in srgb, #000 56%, transparent) 100%);
}

/* 样机标 */
.wp-sample-tag {
  position: absolute;
  top: 22px;
  left: 24px;
  z-index: 4;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 30px;
  padding: 0 6px 0 12px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--wp-ink, #f4f6f5) 20%, transparent);
  background: color-mix(in srgb, var(--wp-deep, #0b0e12) 58%, transparent);
  color: color-mix(in srgb, var(--wp-ink, #f4f6f5) 85%, transparent);
  font-size: 11px;
  letter-spacing: 0.12em;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28);
  transition: opacity 0.4s ease, transform 0.4s ease, visibility 0s linear 0s;
}
.wp-sample-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--wp-accent, #e879c6);
  box-shadow: 0 0 10px var(--wp-glow, rgba(232, 121, 198, 0.42));
}
.wp-sample-tag button {
  height: 22px;
  padding: 0 10px;
  border: 1px solid color-mix(in srgb, var(--wp-ink, #f4f6f5) 20%, transparent);
  border-radius: 999px;
  background: color-mix(in srgb, var(--wp-ink, #f4f6f5) 7%, transparent);
  color: var(--wp-ink, #f4f6f5);
  font-size: 11px;
  letter-spacing: 0.04em;
  cursor: pointer;
}
.wp-sample-tag button:hover {
  background: color-mix(in srgb, var(--wp-accent, #e879c6) 26%, transparent);
}
.wp-proto.is-idle .wp-sample-tag {
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  transform: translateY(-8px);
  transition: opacity 0.4s ease, transform 0.4s ease, visibility 0s linear 0.4s;
}

/* 歌词 */
.wp-lyrics {
  position: absolute;
  left: 50%;
  bottom: clamp(120px, 21vh, 230px);
  z-index: 2;
  width: min(1120px, 84vw);
  transform: translateX(-50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  text-align: center;
  pointer-events: none;
}
.wp-line {
  margin: 0;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  line-height: 1.35;
  letter-spacing: 0.04em;
  text-shadow: 0 2px 16px rgba(0, 0, 0, 0.62), 0 0 2px rgba(0, 0, 0, 0.55);
}
.wp-line.is-prev,
.wp-line.is-next {
  min-height: 1.4em;
  font-size: clamp(14px, 1.6vw, 21px);
  color: color-mix(in srgb, var(--wp-ink, #f4f6f5) 62%, transparent);
  opacity: 0.72;
}
.wp-current-wrap {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  max-width: 100%;
}
.wp-line.is-current {
  font-size: clamp(30px, 4.5vw, 64px);
  font-weight: 650;
  letter-spacing: 0.02em;
  color: var(--wp-ink, #f4f6f5);
  text-shadow: 0 3px 22px rgba(0, 0, 0, 0.68), 0 0 26px var(--wp-glow, rgba(232, 121, 198, 0.42)),
    0 0 2px rgba(0, 0, 0, 0.6);
}
.wp-translation {
  margin: 0;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: clamp(13px, 1.45vw, 19px);
  line-height: 1.4;
  color: color-mix(in srgb, var(--wp-ink, #f4f6f5) 76%, transparent);
  text-shadow: 0 2px 12px rgba(0, 0, 0, 0.66);
}
.wp-hint {
  margin: 8px 0 0;
  font-size: 12px;
  letter-spacing: 0.12em;
  color: color-mix(in srgb, var(--wp-ink, #f4f6f5) 60%, transparent);
  text-shadow: 0 1px 10px rgba(0, 0, 0, 0.6);
}

/* 频谱地平线 */
.wp-spectrum {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 1;
  width: 100%;
  height: clamp(46px, 7.5vh, 82px);
  display: block;
  opacity: 0.7;
  pointer-events: none;
  transition: opacity 0.5s ease;
}
.wp-proto.is-idle .wp-spectrum {
  opacity: 0.46;
}
.wp-proto.is-paused .wp-spectrum,
.wp-proto.is-dormant .wp-spectrum {
  opacity: 0;
}

/* 底部极简控件胶囊 */
.wp-capsule {
  position: absolute;
  left: 50%;
  bottom: clamp(22px, 3.8vh, 40px);
  z-index: 3;
  width: min(620px, calc(100vw - 64px));
  min-height: 54px;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 7px 16px 10px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--wp-ink, #f4f6f5) 18%, transparent);
  background:
    linear-gradient(180deg,
      color-mix(in srgb, var(--wp-deep, #0b0e12) 76%, transparent),
      color-mix(in srgb, var(--wp-deep, #0b0e12) 88%, transparent));
  box-shadow: 0 18px 48px rgba(0, 0, 0, 0.4),
    inset 0 1px 0 color-mix(in srgb, var(--wp-ink, #f4f6f5) 10%, transparent);
  color: var(--wp-ink, #f4f6f5);
  transform: translateX(-50%);
  transition: opacity 0.4s ease, transform 0.4s ease, visibility 0s linear 0s;
}
.wp-proto.is-idle .wp-capsule {
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  transform: translate(-50%, 12px);
  transition: opacity 0.4s ease, transform 0.4s ease, visibility 0s linear 0.4s;
}
.wp-cover {
  width: 34px;
  height: 34px;
  flex: none;
  border-radius: 50%;
  object-fit: cover;
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--wp-ink, #f4f6f5) 22%, transparent),
    0 0 16px var(--wp-glow, rgba(232, 121, 198, 0.42));
}
.wp-cover--empty {
  display: grid;
  place-items: center;
  font-family: var(--font-serif);
  font-size: 13px;
  color: var(--wp-ink, #f4f6f5);
  background: color-mix(in srgb, var(--wp-accent, #e879c6) 26%, transparent);
}
.wp-btn {
  width: 32px;
  height: 32px;
  flex: none;
  display: grid;
  place-items: center;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: color-mix(in srgb, var(--wp-ink, #f4f6f5) 78%, transparent);
  cursor: pointer;
  transition: background 0.18s ease, color 0.18s ease, transform 0.18s ease;
}
.wp-btn svg {
  width: 15px;
  height: 15px;
  display: block;
}
.wp-btn:hover:not(:disabled) {
  color: var(--wp-ink, #f4f6f5);
  background: color-mix(in srgb, var(--wp-ink, #f4f6f5) 10%, transparent);
}
.wp-btn:active:not(:disabled) {
  transform: scale(0.92);
}
.wp-btn:disabled {
  opacity: 0.34;
  cursor: not-allowed;
}
.wp-btn--main {
  width: 38px;
  height: 38px;
  color: var(--wp-on-accent, #14181d);
  background: var(--wp-accent, #e879c6);
  box-shadow: 0 4px 16px var(--wp-glow, rgba(232, 121, 198, 0.42));
}
.wp-btn--main:hover:not(:disabled) {
  color: var(--wp-on-accent, #14181d);
  background: color-mix(in srgb, var(--wp-accent, #e879c6) 86%, #fff);
}
.wp-btn--main svg {
  width: 16px;
  height: 16px;
}
.wp-meta {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
  margin-left: 2px;
}
.wp-meta b {
  font-weight: 550;
  font-size: 12.5px;
  letter-spacing: 0.02em;
  color: var(--wp-ink, #f4f6f5);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.wp-meta i {
  font-style: normal;
  font-size: 10.5px;
  color: color-mix(in srgb, var(--wp-ink, #f4f6f5) 62%, transparent);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.wp-time {
  flex: none;
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  color: color-mix(in srgb, var(--wp-ink, #f4f6f5) 66%, transparent);
}
.wp-progress {
  position: absolute;
  left: 20px;
  right: 20px;
  bottom: 4px;
  height: 2px;
  border-radius: 2px;
  overflow: hidden;
  background: color-mix(in srgb, var(--wp-ink, #f4f6f5) 12%, transparent);
  pointer-events: none;
}
.wp-progress i {
  display: block;
  height: 100%;
  border-radius: 2px;
  background: var(--wp-accent, #e879c6);
  transition: width 0.4s linear;
}

@media (prefers-reduced-motion: reduce) {
  .wp-proto,
  .wp-wash,
  .wp-sample-tag,
  .wp-capsule,
  .wp-spectrum,
  .wp-progress i,
  .wp-btn {
    transition: none;
  }
}
</style>
