<script setup lang="ts">
/**
 * 三处控件之一：底部悬浮胶囊（主页/播放页共用，位置锁死，永不挤压内容）。
 * 默认只露「时间—进度—时间」细 pill；悬停/聚焦才展开播放控制
 * （展开延迟 20ms 防路过闪烁、收起延迟 100ms 防抖，窄 peek 热区在胶囊下方）。
 * 点展开态歌名 = 进播放页（主页）/ 回主页（播放页）；播放永远是显式圆钮。
 */
import { computed, onBeforeUnmount, ref } from 'vue'
import { usePlayerStore } from '../stores/player'
import { useUiStore } from '../stores/ui'
import { formatMs } from '../utils/time'
import AppIcon from './AppIcon.vue'
import CoverImg from './CoverImg.vue'
import VolumeWater from './VolumeWater.vue'
import { useCoverColor } from '../composables/useCoverColor'

const props = withDefaults(defineProps<{ space?: 'home' | 'player' }>(), { space: 'home' })
const emit = defineEmits<{ 'open-now-playing': []; 'close-now-playing': [] }>()

const playerStore = usePlayerStore()
const uiStore = useUiStore()

const hasTrack = computed(() => playerStore.currentTrack !== null)
const coverColor = useCoverColor(() => playerStore.currentTrack?.coverUrl)
const capsuleStyle = computed<Record<string, string>>(() => ({
  '--cover-accent': coverColor.value.hex,
  '--cover-glow': coverColor.value.glow,
}))
const durationMs = computed(() => playerStore.currentTrack?.durationMs ?? 0)
const progressScaled = computed(() => Math.round(playerStore.progress * 1000))
const progressStyle = computed<Record<string, string>>(() => ({
  '--fill': `${playerStore.progress * 100}%`,
}))

function onSeek(event: Event) {
  playerStore.seekRatio(Number((event.target as HTMLInputElement).value) / 1000)
}
function onTrackClick() {
  if (props.space === 'player') emit('close-now-playing')
  else if (uiStore.homePreviewing) uiStore.requestFocusPlaying()
  else emit('open-now-playing')
}

/* 展开/收起延迟：进 20ms、出 100ms；切歌不主动弹出 */
const expanded = ref(false)
let expandTimer: ReturnType<typeof setTimeout> | null = null
let collapseTimer: ReturnType<typeof setTimeout> | null = null
function onEnter() {
  if (collapseTimer) { clearTimeout(collapseTimer); collapseTimer = null }
  if (expanded.value) return
  expandTimer = setTimeout(() => { expanded.value = true }, 20)
}
function onLeave() {
  if (expandTimer) { clearTimeout(expandTimer); expandTimer = null }
  collapseTimer = setTimeout(() => { expanded.value = false }, 100)
}
onBeforeUnmount(() => {
  if (expandTimer) clearTimeout(expandTimer)
  if (collapseTimer) clearTimeout(collapseTimer)
})
</script>

<template>
  <div class="player-capsule-wrap" @mouseenter="onEnter" @mouseleave="onLeave">
    <p v-if="playerStore.playbackError" class="pb-error-banner" role="alert">
      {{ playerStore.playbackError }}
    </p>
    <!-- 窄 peek 热区：胶囊下方贴边带，指针贴底也能唤出展开态 -->
    <span class="pb-peek" aria-hidden="true"></span>
    <footer
      class="player-capsule"
      :class="{ 'is-player': space === 'player', 'is-expanded': expanded, 'has-error': !!playerStore.playbackError, 'is-empty': !hasTrack }"
      :style="capsuleStyle"
      aria-label="播放控制"
      @focusin="onEnter"
      @focusout="onLeave"
    >
      <!-- 展开态左簇：封面+歌名（点进/出播放页） -->
      <button
        type="button"
        class="pb-track pb-cluster"
        :disabled="!hasTrack"
        :title="space === 'player' ? '返回主页' : uiStore.homePreviewing ? '回到正在播放' : '打开播放页'"
        :tabindex="expanded ? 0 : -1"
        @click="onTrackClick"
      >
        <CoverImg
          v-if="playerStore.currentTrack"
          :key="`cover-${playerStore.currentTrack.id}`"
          class="pb-cover"
          empty-class="pb-cover pb-cover--empty"
          :src="playerStore.currentTrack.coverUrl"
          :initial="playerStore.currentTrack.title"
        />
        <span v-else class="pb-cover pb-cover--empty" aria-hidden="true">X</span>
        <span class="pb-meta">
          <span class="pb-title">{{ playerStore.currentTrack?.title ?? '未在播放' }}</span>
          <span class="pb-artist">{{ playerStore.currentTrack?.artist || '点大卡上的圆钮开始' }}</span>
        </span>
      </button>

      <!-- 常驻：时间—进度—时间（收起态唯一内容） -->
      <div class="pb-progress">
        <span class="pb-time">{{ formatMs(playerStore.positionMs) }}</span>
        <input
          class="thin-range"
          type="range"
          min="0"
          max="1000"
          step="1"
          :value="progressScaled"
          :style="progressStyle"
          :disabled="!hasTrack"
          aria-label="播放进度"
          @input="onSeek"
        />
        <span class="pb-time">{{ formatMs(durationMs) }}</span>
      </div>

      <!-- 展开态右簇：切歌/播放/音量/展开 -->
      <div class="pb-controls pb-cluster">
        <button type="button" class="pb-btn" :disabled="!hasTrack" title="上一首" :tabindex="expanded ? 0 : -1" @click="playerStore.prev()">
          <AppIcon name="prev" />
        </button>
        <button
          type="button"
          class="pb-btn pb-btn--main"
          :disabled="!hasTrack"
          :title="playerStore.isPlaying ? '暂停' : '播放'"
          :tabindex="expanded ? 0 : -1"
          @click="playerStore.togglePlay()"
        >
          <Transition name="icon-swap" mode="out-in">
            <AppIcon :key="playerStore.isPlaying ? 'pause' : 'play'" :name="playerStore.isPlaying ? 'pause' : 'play'" />
          </Transition>
        </button>
        <button type="button" class="pb-btn" :disabled="!hasTrack" title="下一首" :tabindex="expanded ? 0 : -1" @click="playerStore.next()">
          <AppIcon name="next" />
        </button>
        <span class="pb-volume-wrap">
          <button
            type="button"
            class="pb-btn"
            title="音量"
            :tabindex="expanded ? 0 : -1"
            @click="playerStore.toggleMute()"
          >
            <AppIcon :name="playerStore.muted || playerStore.volume === 0 ? 'volume-x' : 'volume'" />
          </button>
          <span class="pb-volume-pop"><VolumeWater /></span>
        </span>
        <button
          type="button"
          class="pb-btn"
          :disabled="!hasTrack"
          :title="space === 'player' ? '返回主页' : '打开播放页'"
          :tabindex="expanded ? 0 : -1"
          @click="onTrackClick"
        >
          <AppIcon :name="space === 'player' ? 'chevron-down' : 'expand'" />
        </button>
      </div>
    </footer>
  </div>
</template>

<style scoped>
.player-capsule-wrap {
  position: fixed;
  left: 50%;
  bottom: var(--chrome-bottom);
  z-index: 40;
  transform: translateX(-50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
}
/* 窄 peek 热区：贴底 14px 带 + 胶囊左右外扩，路过不误触、贴边能唤出 */
.pb-peek {
  position: absolute;
  left: -24px;
  right: -24px;
  bottom: calc(-1 * var(--chrome-bottom));
  height: calc(var(--chrome-bottom) + 10px);
}
.pb-error-banner {
  max-width: min(560px, calc(100vw - 64px));
  padding: 9px 18px;
  border: 1px solid color-mix(in srgb, var(--danger, #e2685f) 45%, transparent);
  border-radius: 16px;
  background: color-mix(in srgb, var(--danger, #e2685f) 16%, rgba(8, 11, 16, 0.92));
  backdrop-filter: blur(18px);
  -webkit-backdrop-filter: blur(18px);
  color: color-mix(in srgb, var(--danger, #e2685f) 60%, #fff);
  font-size: 12px;
  line-height: 1.55;
  text-align: center;
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  word-break: break-all;
  animation: pb-error-in var(--dur-unfold) var(--ease-out);
}
@keyframes pb-error-in {
  from { opacity: 0; transform: translateY(6px); }
  to { opacity: 1; transform: translateY(0); }
}

/* 收起态：只露进度细 pill；展开态长高长宽（只动 transform/opacity 的簇 + 胶囊尺寸一处） */
.player-capsule {
  position: relative;
  width: min(430px, calc(100vw - 48px));
  height: 34px;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 14px;
  border: 1px solid var(--ui-line, rgba(255, 255, 255, 0.11));
  border-radius: 999px;
  background: var(--ui-surface, rgba(8, 11, 16, 0.5));
  backdrop-filter: blur(26px) saturate(1.1);
  -webkit-backdrop-filter: blur(26px) saturate(1.1);
  box-shadow: var(--ui-shadow, 0 18px 44px rgba(0, 0, 0, 0.45), inset 0 1px 0 rgba(255, 255, 255, 0.07));
  opacity: 0.78;
  transition: width var(--dur-unfold) var(--ease-out), height var(--dur-unfold) var(--ease-out),
    opacity var(--dur-move) var(--ease-standard), background var(--dur-move) var(--ease-standard),
    border-color var(--dur-fast) var(--ease-standard);
}
/* 播放页收起态胶囊对齐参考宽 12–18%（时间—进度—时间常驻），展开才长宽 */
.player-capsule.is-player:not(.is-expanded) { width: clamp(200px, 17vw, 240px); opacity: .88; padding: 0 12px; }
.player-capsule.is-player:not(.is-expanded) .pb-progress { min-width: 0; gap: 7px; }
.pb-progress .thin-range { flex: 1; min-width: 0; }
.player-capsule.is-expanded {
  width: min(640px, calc(100vw - 48px));
  height: 56px;
  opacity: 1;
  background: var(--ui-surface, rgba(10, 14, 20, 0.82));
  box-shadow: var(--ui-shadow, 0 24px 56px rgba(0, 0, 0, 0.55)),
    0 0 34px var(--cover-glow, transparent),
    inset 0 1px 0 color-mix(in srgb, var(--ui-ink, #f4f6f5) 8%, transparent);
}
.player-capsule.has-error { border-color: color-mix(in srgb, var(--danger, #e2685f) 55%, transparent); }
.player-capsule.is-empty { opacity: 0.45; }
.player-capsule.is-empty.is-expanded { opacity: 0.85; }

/* 展开簇：收起时零宽+透明+不吃点击，展开时滑入（transform/opacity） */
.pb-cluster {
  opacity: 0;
  pointer-events: none;
  transform: translateY(4px) scale(0.96);
  transition: opacity var(--dur-move) var(--ease-out), transform var(--dur-move) var(--ease-out),
    max-width var(--dur-unfold) var(--ease-out), margin var(--dur-unfold) var(--ease-out);
}
.is-expanded .pb-cluster {
  opacity: 1;
  pointer-events: auto;
  transform: translateY(0) scale(1);
}

.pb-track {
  display: flex;
  align-items: center;
  gap: 10px;
  max-width: 0;
  margin-right: -10px;
  padding: 3px 6px 3px 3px;
  border: none;
  border-radius: 999px;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
  overflow: hidden;
  flex-shrink: 0;
}
.is-expanded .pb-track { max-width: 210px; margin-right: 0; }
.pb-track:hover:not(:disabled) { background: color-mix(in srgb, var(--ui-ink, #fff) 8%, transparent); }
.pb-track:disabled { cursor: default; }
.pb-cover {
  width: 34px;
  height: 34px;
  border-radius: 50%;
  object-fit: cover;
  flex-shrink: 0;
  background: var(--bg-2);
  box-shadow: 0 0 0 1.5px var(--cover-accent, rgba(255, 255, 255, 0.12)), 0 0 14px var(--cover-glow, transparent);
}
.pb-cover--empty {
  display: grid;
  place-items: center;
  font-family: var(--font-serif);
  font-size: 13px;
  color: var(--ui-faint, var(--text-3));
  background: color-mix(in srgb, var(--ui-ink, #fff) 6%, transparent);
}
.pb-meta { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.pb-title {
  font-size: 12.5px;
  color: var(--ui-ink, var(--text-0));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pb-artist {
  color: var(--ui-sub, var(--text-2));
  font-size: 10.5px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pb-progress {
  flex: 1;
  min-width: 90px;
  display: flex;
  align-items: center;
  gap: 9px;
}
.pb-time {
  color: var(--ui-faint, var(--text-3));
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  min-width: 28px;
}
.pb-time:last-child { text-align: right; }
.pb-progress .thin-range::-webkit-slider-runnable-track {
  height: 2px;
  background: linear-gradient(to right, var(--cover-accent, #e879c6) var(--fill),
    color-mix(in srgb, var(--ui-ink, #fff) 14%, transparent) var(--fill));
}
.pb-progress .thin-range::-webkit-slider-thumb {
  width: 9px;
  height: 9px;
  margin-top: -3.5px;
  opacity: 0;
  background: var(--ui-ink, #fff);
  box-shadow: 0 0 0 2px var(--cover-accent, #e879c6);
  transition: opacity var(--dur-fast) var(--ease-standard);
}
.is-expanded .pb-progress .thin-range::-webkit-slider-thumb,
.pb-progress .thin-range:hover::-webkit-slider-thumb { opacity: 1; }

.pb-controls {
  display: flex;
  align-items: center;
  gap: 2px;
  max-width: 0;
  margin-left: -10px;
  overflow: hidden;
  flex-shrink: 0;
}
.is-expanded .pb-controls { max-width: 230px; margin-left: 0; overflow: visible; }
.pb-btn {
  position: relative;
  width: 32px;
  height: 32px;
  flex-shrink: 0;
  display: grid;
  place-items: center;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--ui-sub, var(--text-2));
  cursor: pointer;
  transition: color var(--dur-fast) var(--ease-standard), background var(--dur-fast) var(--ease-standard),
    transform var(--dur-fast) var(--ease-out);
}
.pb-btn:active:not(:disabled) { transform: scale(0.9); }
.pb-btn svg { width: 15px; height: 15px; display: block; }
.pb-btn:hover:not(:disabled) {
  color: var(--ui-ink, var(--text-0));
  background: color-mix(in srgb, var(--ui-ink, #f4f6f5) 7%, transparent);
}
.pb-btn:disabled { opacity: 0.3; cursor: not-allowed; }
.pb-btn--main {
  width: 38px;
  height: 38px;
  color: var(--cover-on-accent, var(--ui-invert-ink, #14181d));
  background: var(--cover-accent, rgba(244, 246, 245, 0.94));
}
.pb-btn--main:hover:not(:disabled) {
  color: var(--cover-on-accent, var(--ui-invert-ink, #14181d));
  background: color-mix(in srgb, var(--cover-accent, #e879c6) 88%, #fff);
}
.pb-btn--main svg { width: 16px; height: 16px; }
.icon-swap-enter-active,
.icon-swap-leave-active { transition: opacity var(--dur-fast) var(--ease-out), transform var(--dur-fast) var(--ease-out); }
.icon-swap-enter-from,
.icon-swap-leave-to { opacity: 0; transform: scale(0.7); }

.pb-volume-wrap { position: relative; display: inline-flex; }
.pb-volume-pop {
  position: absolute;
  left: 50%;
  bottom: calc(100% + 14px);
  transform: translateX(-50%) translateY(8px) scale(0.94);
  padding: 12px 10px 8px;
  border: 1px solid var(--ui-line, rgba(255, 255, 255, 0.1));
  border-radius: 18px;
  background: var(--ui-surface, rgba(8, 12, 18, 0.88));
  backdrop-filter: blur(24px) saturate(1.2);
  -webkit-backdrop-filter: blur(24px) saturate(1.2);
  box-shadow: var(--ui-shadow, 0 22px 48px rgba(0, 0, 0, 0.52));
  opacity: 0;
  pointer-events: none;
  transition: opacity var(--dur-move) var(--ease-out), transform var(--dur-move) var(--ease-out);
}
.pb-volume-wrap:hover .pb-volume-pop,
.pb-volume-wrap:focus-within .pb-volume-pop {
  opacity: 1;
  pointer-events: auto;
  transform: translateX(-50%) translateY(0) scale(1);
}
@media (prefers-reduced-motion: reduce) {
  .pb-error-banner { animation: none; }
}
</style>
