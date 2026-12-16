<script setup lang="ts">
/**
 * 封面取色流体背景（clean-room）：双层 crossfade——新封面先离屏解码，
 * 成功后才淡入盖住旧层，旧层在淡入完成前不清空，切歌/换焦点不黑闪。
 * 层内 = 深度模糊封面 + 取色光斑缓慢漂移 + 暗角；舞台优先，背景永不吃点击。
 */
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { usePlayerStore } from '../stores/player'
import { useUiStore } from '../stores/ui'
import { useCoverColor } from '../composables/useCoverColor'
import { windowActivity } from '../composables/useWindowActivity'

const props = withDefaults(defineProps<{ space?: 'home' | 'player' }>(), { space: 'home' })
const playerStore = usePlayerStore()
const uiStore = useUiStore()

const source = computed(() => {
  if (props.space === 'player' && playerStore.currentTrack) {
    return { url: playerStore.currentTrack.coverUrl, title: playerStore.currentTrack.title }
  }
  return { url: uiStore.ambientCoverUrl, title: uiStore.ambientTitle }
})
const coverColor = useCoverColor(() => source.value.url)

interface Layer { key: number; url: string; title: string; shown: boolean }
const layers = ref<Layer[]>([])
let seq = 0
let cleanupTimer: ReturnType<typeof setTimeout> | null = null

function pushLayer(url: string, title: string) {
  const top = layers.value[layers.value.length - 1]
  if (top && top.url === url) { top.title = title; return }
  const layer: Layer = { key: ++seq, url, title, shown: false }
  layers.value = [...layers.value.slice(-1), layer]
  const reveal = () => {
    layer.shown = true
    if (cleanupTimer) clearTimeout(cleanupTimer)
    // 淡入（--dur-show）走完再撤旧层，期间旧层一直在下面托底
    cleanupTimer = setTimeout(() => {
      layers.value = layers.value.filter((l) => l.key === layer.key)
    }, slowBg.value ? 920 : 520)
  }
  if (!url) { requestAnimationFrame(reveal); return }
  const img = new Image()
  img.referrerPolicy = 'no-referrer'
  img.onload = () => { void img.decode().catch(() => undefined).then(reveal) }
  img.onerror = reveal
  img.src = url.replace(/^http:\/\//i, 'https://')
}

watch(source, (s) => pushLayer(s.url, s.title), { immediate: true })
onBeforeUnmount(() => { if (cleanupTimer) clearTimeout(cleanupTimer) })

/* 资源占用：窗口隐藏/最小化/失焦时暂停取色光斑漂移（纯 CSS 层），
   回焦自动恢复；封面 crossfade 与模糊底不受影响 */
const activitySuspended = computed(
  () => windowActivity.hidden.value || !windowActivity.focused.value,
)

/* 切歌放慢（同步手机）：slant/misthand 主页背景 crossfade .88s，
   与 HomeStage 卡位 .82s 同节拍；其余包/播放页保持 .48s。 */
const slowBg = computed(() =>
  props.space === 'home' && (uiStore.stylePackId === 'slant' || uiStore.stylePackId === 'misthand'))
const fluidStyle = computed<Record<string, string>>(() => ({
  '--fluid-accent': coverColor.value.hex,
  '--fluid-glow': coverColor.value.glow,
  '--fluid-soft': coverColor.value.soft,
  '--fluid-deep': coverColor.value.deep,
}))
</script>

<template>
  <div class="fluid-bg" :class="[`is-${space}`, { 'is-slow-bg': slowBg, 'is-suspended': activitySuspended }]" :style="fluidStyle" aria-hidden="true">
    <div
      v-for="layer in layers"
      :key="layer.key"
      class="fluid-layer"
      :class="{ 'is-shown': layer.shown }"
    >
      <img
        v-if="layer.url"
        class="fluid-cover"
        :src="layer.url.replace(/^http:\/\//i, 'https://')"
        alt=""
        referrerpolicy="no-referrer"
        draggable="false"
      />
      <span v-else class="fluid-empty">{{ layer.title.slice(0, 1) || '夜' }}</span>
    </div>
    <span class="fluid-blob fluid-blob--a"></span>
    <span class="fluid-blob fluid-blob--b"></span>
    <span class="fluid-scrim"></span>
  </div>
</template>

<style scoped>
.fluid-bg {
  position: fixed;
  inset: 0;
  z-index: 0;
  overflow: hidden;
  pointer-events: none;
  /* 底色随封面 deep 走（此前写死墨绿 rgba(43,56,52)，封面层未盖满/
     加载时露一层绿，与当前封面氛围脱节；2026-12-14 PC 先行） */
  background:
    radial-gradient(110% 85% at 72% 6%,
      color-mix(in srgb, var(--fluid-deep, #2b3834) 55%, transparent) 0%, transparent 55%),
    linear-gradient(180deg,
      color-mix(in srgb, var(--fluid-deep, #0a0d11) 62%, #000) 0%,
      color-mix(in srgb, var(--fluid-deep, #0d1117) 52%, #000) 55%,
      color-mix(in srgb, var(--fluid-deep, #090c10) 58%, #000) 100%);
}
.fluid-layer {
  position: absolute;
  inset: -6%;
  opacity: 0;
  transition: opacity var(--dur-show) var(--ease-inout);
  will-change: opacity;
}
.fluid-layer.is-shown { opacity: 1; }
.fluid-bg.is-slow-bg .fluid-layer { transition: opacity .88s cubic-bezier(.25,.72,.24,1); }
.fluid-bg.is-slow-bg .fluid-blob { transition: background .88s cubic-bezier(.25,.72,.24,1); }
.fluid-cover {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
  filter: blur(72px) saturate(1.35) brightness(0.8);
  transform: scale(1.12);
}
.fluid-empty {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  font-family: var(--font-serif);
  font-size: 42vh;
  color: rgba(244, 246, 245, 0.05);
  background: radial-gradient(80% 70% at 50% 38%, var(--fluid-soft), transparent 70%);
}
.fluid-blob {
  position: absolute;
  border-radius: 50%;
  filter: blur(90px);
  opacity: 0.62;
  transition: background var(--dur-show) var(--ease-inout);
}
.fluid-blob--a {
  width: 52vw; height: 52vw; left: -14vw; top: -22vw;
  background: radial-gradient(circle, var(--fluid-glow), transparent 68%);
  animation: fluid-drift-a 26s var(--ease-inout) infinite alternate;
}
.fluid-blob--b {
  width: 44vw; height: 44vw; right: -12vw; bottom: -20vw;
  background: radial-gradient(circle, var(--fluid-soft), transparent 68%);
  animation: fluid-drift-b 32s var(--ease-inout) infinite alternate;
}
@keyframes fluid-drift-a { from { transform: translate3d(0, 0, 0) scale(1); } to { transform: translate3d(6vw, 4vh, 0) scale(1.14); } }
@keyframes fluid-drift-b { from { transform: translate3d(0, 0, 0) scale(1.1); } to { transform: translate3d(-5vw, -5vh, 0) scale(0.96); } }
.fluid-scrim {
  position: absolute;
  inset: 0;
  background:
    radial-gradient(ellipse at 50% 42%, transparent 0%, rgba(5, 7, 10, 0.34) 62%, rgba(5, 7, 10, 0.72) 100%),
    linear-gradient(180deg, rgba(5, 7, 10, 0.42), transparent 26%, transparent 68%, rgba(5, 7, 10, 0.6));
}
.fluid-bg.is-player .fluid-cover { filter: blur(84px) saturate(1.15) brightness(0.55); }
/* 窗口隐藏/失焦：暂停光斑漂移动画，回来自动续播 */
.fluid-bg.is-suspended .fluid-blob { animation-play-state: paused; }
@media (prefers-reduced-motion: reduce) {
  .fluid-blob { animation: none; }
  .fluid-layer { transition-duration: var(--dur-fast); }
}
</style>
