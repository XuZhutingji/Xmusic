<script setup lang="ts">
/**
 * 竖向水位胶囊音量（0.5.0 气泡水元素，clean-room 原创）：
 * 蓝青液体渐变按音量填充，小气泡点持续上浮；拖动/点击/滚轮调音量，
 * 底部喇叭钮静音切换。水面用两层错相位波浪边，填充高度 300ms 柔过渡。
 */
import { computed, ref } from 'vue'
import { usePlayerStore } from '../stores/player'
import AppIcon from './AppIcon.vue'

const playerStore = usePlayerStore()
const level = computed(() => (playerStore.muted ? 0 : playerStore.volume))
const fillStyle = computed<Record<string, string>>(() => ({
  '--level': `${Math.round(level.value * 100)}%`,
}))
const percentLabel = computed(() => `${Math.round(level.value * 100)}%`)

const tubeRef = ref<HTMLElement | null>(null)
let dragging = false

function setFromPointer(event: PointerEvent) {
  const el = tubeRef.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  const ratio = 1 - (event.clientY - rect.top) / rect.height
  playerStore.setVolume(Math.min(1, Math.max(0, ratio)))
}

function onPointerDown(event: PointerEvent) {
  dragging = true
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  setFromPointer(event)
}

function onPointerMove(event: PointerEvent) {
  if (dragging) setFromPointer(event)
}

function onPointerUp() {
  dragging = false
}

function onWheel(event: WheelEvent) {
  event.preventDefault()
  playerStore.setVolume(playerStore.volume + (event.deltaY < 0 ? 0.05 : -0.05))
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'ArrowUp' || event.key === 'ArrowRight') {
    event.preventDefault()
    playerStore.setVolume(playerStore.volume + 0.05)
  } else if (event.key === 'ArrowDown' || event.key === 'ArrowLeft') {
    event.preventDefault()
    playerStore.setVolume(playerStore.volume - 0.05)
  }
}
</script>

<template>
  <div class="volume-water" :style="fillStyle">
    <span class="vw-percent">{{ percentLabel }}</span>
    <div
      ref="tubeRef"
      class="vw-tube"
      role="slider"
      tabindex="0"
      aria-label="音量"
      :aria-valuenow="Math.round(level * 100)"
      aria-valuemin="0"
      aria-valuemax="100"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerUp"
      @wheel="onWheel"
      @keydown="onKeydown"
    >
      <span class="vw-liquid" aria-hidden="true">
        <i class="vw-bubble vw-bubble--1"></i>
        <i class="vw-bubble vw-bubble--2"></i>
        <i class="vw-bubble vw-bubble--3"></i>
        <i class="vw-bubble vw-bubble--4"></i>
        <i class="vw-bubble vw-bubble--5"></i>
      </span>
      <span class="vw-glass" aria-hidden="true"></span>
    </div>
    <button
      type="button"
      class="vw-mute"
      :title="playerStore.muted ? '取消静音' : '静音'"
      @click="playerStore.toggleMute()"
    >
      <AppIcon :name="playerStore.muted || playerStore.volume === 0 ? 'volume-x' : 'volume'" />
    </button>
  </div>
</template>

<style scoped>
.volume-water {
  --level: 80%;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 7px;
}

.vw-percent {
  font-size: 10px;
  letter-spacing: 0.06em;
  color: var(--ui-sub, rgba(255, 255, 255, 0.55));
  font-variant-numeric: tabular-nums;
}

.vw-tube {
  position: relative;
  width: 30px;
  height: 118px;
  border-radius: 999px;
  overflow: hidden;
  /* 随风格/封面：此前白字+蓝青液体写死，雾面浅色胶囊上白字看不清、液体不跟封面 */
  background: color-mix(in srgb, var(--cover-accent, #ffffff) 8%, transparent);
  box-shadow:
    inset 0 0 0 1px var(--ui-line, rgba(255, 255, 255, 0.14)),
    inset 0 10px 18px rgba(0, 0, 0, 0.35);
  cursor: pointer;
  touch-action: none;
  outline: none;
}

.vw-tube:focus-visible {
  box-shadow:
    inset 0 0 0 1px color-mix(in srgb, var(--cover-accent, #7dd3fc) 75%, transparent),
    0 0 0 3px color-mix(in srgb, var(--cover-accent, #38bdf8) 22%, transparent);
}

/* 液体：高度随音量，顶部波浪边用径向渐变拼出起伏水面 */
.vw-liquid {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: var(--level);
  min-height: 0;
  background:
    radial-gradient(ellipse 90% 14px at 28% 0%, color-mix(in srgb, var(--cover-accent, #7dd3fc) 38%, rgba(255,255,255,.85)) 0%, transparent 70%),
    radial-gradient(ellipse 80% 12px at 78% 2px, color-mix(in srgb, var(--cover-accent, #7dd3fc) 62%, rgba(255,255,255,.7)) 0%, transparent 70%),
    linear-gradient(180deg,
      color-mix(in srgb, var(--cover-accent, #67e8f9) 72%, rgba(255,255,255,.92)) 0%,
      color-mix(in srgb, var(--cover-accent, #22d3ee) 90%, transparent) 34%,
      color-mix(in srgb, var(--cover-accent, #0e74e9) 76%, rgba(8,20,40,.92)) 100%);
  transition:opacity .3s ease;
  overflow: hidden;
}

.vw-bubble {
  position: absolute;
  bottom: -8px;
  border-radius: 50%;
  background: radial-gradient(circle at 32% 30%, rgba(255, 255, 255, 0.95), rgba(255, 255, 255, 0.18) 68%);
  animation: vw-rise linear infinite;
  opacity: 0;
}

.vw-bubble--1 { left: 22%; width: 5px; height: 5px; animation-duration: 2.6s; }
.vw-bubble--2 { left: 58%; width: 3.5px; height: 3.5px; animation-duration: 3.4s; animation-delay: -1.2s; }
.vw-bubble--3 { left: 40%; width: 6.5px; height: 6.5px; animation-duration: 4.1s; animation-delay: -2.3s; }
.vw-bubble--4 { left: 74%; width: 3px; height: 3px; animation-duration: 2.9s; animation-delay: -0.7s; }
.vw-bubble--5 { left: 12%; width: 4px; height: 4px; animation-duration: 3.8s; animation-delay: -3s; }

@keyframes vw-rise {
  0% { transform: translateY(0) translateX(0); opacity: 0; }
  14% { opacity: 0.9; }
  82% { opacity: 0.75; }
  100% { transform: translateY(-118px) translateX(2px); opacity: 0; }
}

/* 玻璃高光 */
.vw-glass {
  position: absolute;
  top: 6px;
  bottom: 6px;
  left: 5px;
  width: 6px;
  border-radius: 999px;
  background: linear-gradient(180deg, rgba(255, 255, 255, 0.34), rgba(255, 255, 255, 0.05));
  pointer-events: none;
}

.vw-mute {
  width: 30px;
  height: 30px;
  display: grid;
  place-items: center;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--ui-sub, rgba(255, 255, 255, 0.62));
  cursor: pointer;
  transition: color var(--dur) var(--ease-soft), background var(--dur) var(--ease-soft),
    transform var(--dur-fast) var(--ease-soft);
}

.vw-mute svg {
  width: 16px;
  height: 16px;
  display: block;
}

.vw-mute:hover {
  color: var(--ui-ink, #fff);
  background: color-mix(in srgb, var(--cover-accent, #ffffff) 14%, transparent);
}

.vw-mute:active {
  transform: scale(0.9);
}

@media (prefers-reduced-motion: reduce) {
  .vw-bubble {
    animation: none;
    opacity: 0.5;
    bottom: 18%;
  }

  .vw-liquid {
    transition: none;
  }
}
</style>
