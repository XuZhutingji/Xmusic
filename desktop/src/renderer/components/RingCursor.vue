<script setup lang="ts">
/**
 * 圆环光标（0.8.0，clean-room 原创）：细描边圆环以 lerp 慢跟随指针，
 * 悬停带 data-cursor 的元素时圆环放大、圆内换词（封面 PLAY / 歌词 LYRICS）。
 * uiStore.ringCursorOn 可关（Ctrl+K「圆环光标」）；触屏/reduced-motion 自动禁用，
 * 输入框内恢复文本光标。只动 transform/opacity，rAF 驱动。
 */
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useUiStore } from '../stores/ui'
import { windowActivity } from '../composables/useWindowActivity'

const uiStore = useUiStore()
const label = ref('')
const visible = ref(false)
const ringRef = ref<HTMLElement | null>(null)

let targetX = -100
let targetY = -100
let x = -100
let y = -100
let raf = 0
let enabled = false

function loop() {
  x += (targetX - x) * 0.16
  y += (targetY - y) * 0.16
  const el = ringRef.value
  if (el) el.style.transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, -50%)`
  raf = requestAnimationFrame(loop)
}

/* 资源占用：窗口隐藏/失焦时圆环跟随循环暂停，回焦/回显自动续跑 */
function syncLoop() {
  if (windowActivity.hidden.value || !windowActivity.focused.value) {
    if (raf) { cancelAnimationFrame(raf); raf = 0 }
    return
  }
  if (enabled && !raf) raf = requestAnimationFrame(loop)
}
function onMove(event: MouseEvent) {
  targetX = event.clientX
  targetY = event.clientY
  visible.value = true
  const t = event.target as HTMLElement | null
  const host = t?.closest?.('[data-cursor]') as HTMLElement | null
  label.value = host?.dataset.cursor ?? ''
}

function onLeave() {
  visible.value = false
}

function start() {
  if (enabled) return
  if (!window.matchMedia('(pointer: fine)').matches) return
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  enabled = true
  document.documentElement.classList.add('ring-cursor-on')
  window.addEventListener('mousemove', onMove, { passive: true })
  document.documentElement.addEventListener('mouseleave', onLeave)
  raf = requestAnimationFrame(loop)
}

function stop() {
  if (!enabled) return
  enabled = false
  document.documentElement.classList.remove('ring-cursor-on')
  window.removeEventListener('mousemove', onMove)
  document.documentElement.removeEventListener('mouseleave', onLeave)
  cancelAnimationFrame(raf)
  visible.value = false
  label.value = ''
}

watch(
  () => uiStore.ringCursorOn,
  (on) => (on ? start() : stop()),
)
watch(
  () => [windowActivity.hidden.value, windowActivity.focused.value] as const,
  () => syncLoop(),
)

onMounted(() => {
  if (uiStore.ringCursorOn) start()
})
onBeforeUnmount(stop)
</script>

<template>
  <div
    v-if="uiStore.ringCursorOn"
    ref="ringRef"
    class="ring-cursor"
    :class="{ 'is-visible': visible, 'has-label': !!label }"
    aria-hidden="true"
  >
    <span class="ring-cursor-label">{{ label }}</span>
  </div>
</template>

<style scoped>
.ring-cursor {
  position: fixed;
  left: 0;
  top: 0;
  z-index: 120;
  width: 34px;
  height: 34px;
  border: 1px solid rgba(244, 246, 245, 0.65);
  border-radius: 50%;
  display: grid;
  place-items: center;
  pointer-events: none;
  opacity: 0;
  transition: opacity 240ms var(--ease-soft), background 280ms var(--ease-soft),
    border-color 280ms var(--ease-soft);
  will-change: transform;
}
.ring-cursor.is-visible {
  opacity: 1;
}
.ring-cursor.has-label {
  width: 62px;
  height: 62px;
  background: rgba(8, 11, 16, 0.34);
  border-color: rgba(244, 246, 245, 0.85);
  backdrop-filter: blur(2px);
  -webkit-backdrop-filter: blur(2px);
}
.ring-cursor-label {
  font-size: 8.5px;
  font-weight: 600;
  letter-spacing: 0.22em;
  text-indent: 0.22em;
  color: rgba(244, 246, 245, 0.92);
  opacity: 0;
  transition: opacity 200ms var(--ease-soft);
}
.ring-cursor.has-label .ring-cursor-label {
  opacity: 1;
}
</style>
