<script setup lang="ts">
/**
 * 灵动岛（0.5.0 气泡水元素，clean-room 原创）：主界面顶部中央小胶囊。
 * 播放时展开为圆封面 + 歌名 + 波形条，未播放收缩为「未在播放」小点态；
 * 展开/收缩只动 transform/opacity/max-width 的小范围过渡，弹性柔缓动。
 * 位于顶部中央、中央卡上方留白区，不遮挡中央卡；点击进全屏播放页。
 */
import { computed } from 'vue'
import { usePlayerStore } from '../stores/player'
import { useCoverColor } from '../composables/useCoverColor'
import CoverImg from './CoverImg.vue'
import WaveformBars from './WaveformBars.vue'

const emit = defineEmits<{ 'open-now-playing': [] }>()
const playerStore = usePlayerStore()
const track = computed(() => playerStore.currentTrack)
const coverColor = useCoverColor(() => track.value?.coverUrl)
const islandStyle = computed<Record<string, string>>(() => ({
  '--cover-accent': coverColor.value.hex,
  '--cover-glow': coverColor.value.glow,
}))
</script>

<template>
  <button
    type="button"
    class="dynamic-island"
    :class="{ 'is-expanded': !!track, 'is-playing': playerStore.isPlaying }"
    :style="islandStyle"
    :title="track ? `${track.title} · ${track.artist}（打开播放页）` : '未在播放'"
    @click="track && emit('open-now-playing')"
  >
    <span v-if="track" class="island-inner">
      <CoverImg
        :key="`island-cover-${track.id}`"
        class="island-cover"
        empty-class="island-cover island-cover--empty"
        :src="track.coverUrl"
        :initial="track.title"
      />
      <span :key="`island-meta-${track.id}`" class="island-meta">
        <span class="island-title">{{ track.title }}</span>
        <span class="island-artist">{{ track.artist || '未知歌手' }}</span>
      </span>
      <WaveformBars :playing="playerStore.isPlaying" :bars="9" />
    </span>
    <span v-else class="island-inner">
      <span class="island-dot" aria-hidden="true"></span>
      <span class="island-idle">未在播放</span>
    </span>
  </button>
</template>

<style scoped>
.dynamic-island {
  position: absolute;
  top: 14px;
  left: 50%;
  z-index: 7;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 10px;
  height: 40px;
  padding: 0 16px 0 7px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 999px;
  background: rgba(5, 7, 10, 0.78);
  backdrop-filter: blur(24px) saturate(1.3);
  -webkit-backdrop-filter: blur(24px) saturate(1.3);
  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.5), 0 0 22px var(--cover-glow, transparent);
  color: inherit;
  cursor: pointer;
  max-width: min(420px, calc(100vw - 340px));
  transition:
    padding 460ms var(--ease-soft),
    box-shadow 600ms var(--ease-soft),
    background var(--dur) var(--ease-soft),
    transform var(--dur-fast) var(--ease-soft);
  animation: island-in 520ms var(--ease-soft);
}

.dynamic-island:not(.is-expanded) {
  padding: 0 16px;
  cursor: default;
}

.dynamic-island.is-expanded:hover {
  background: rgba(10, 13, 18, 0.88);
}

.dynamic-island:active {
  transform: translateX(-50%) scale(0.97);
}

@keyframes island-in {
  from { opacity: 0; transform: translateX(-50%) translateY(-10px) scale(0.92); }
  to { opacity: 1; transform: translateX(-50%) translateY(0) scale(1); }
}

.island-inner {
  display: contents;
}

.island-cover {
  width: 27px;
  height: 27px;
  border-radius: 50%;
  object-fit: cover;
  flex-shrink: 0;
  box-shadow: 0 0 0 1.5px var(--cover-accent, #e879c6);
  animation: island-cover-in 420ms var(--ease-soft);
}

.island-cover--empty {
  display: grid;
  place-items: center;
  font-family: var(--font-serif);
  font-size: 12px;
  color: rgba(255, 255, 255, 0.7);
  background: rgba(255, 255, 255, 0.08);
}

@keyframes island-cover-in {
  from { opacity: 0; transform: scale(0.7) rotate(-24deg); }
  to { opacity: 1; transform: scale(1) rotate(0deg); }
}

/* 播放时圆封面缓转，像黑胶 */
.dynamic-island.is-playing .island-cover {
  animation: island-cover-in 420ms var(--ease-soft), island-spin 14s linear 420ms infinite;
}

@keyframes island-spin {
  from { rotate: 0deg; }
  to { rotate: 360deg; }
}

.island-meta {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
  text-align: left;
  animation: island-meta-in 380ms var(--ease-soft);
}

@keyframes island-meta-in {
  from { opacity: 0; transform: translateY(4px); }
  to { opacity: 1; transform: translateY(0); }
}

.island-title {
  font-size: 12.5px;
  font-weight: 600;
  color: rgba(255, 255, 255, 0.94);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 190px;
}

.island-artist {
  font-size: 10px;
  letter-spacing: 0.04em;
  color: rgba(255, 255, 255, 0.5);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 190px;
}

.island-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.35);
  flex-shrink: 0;
}

.island-idle {
  font-size: 11.5px;
  letter-spacing: 0.1em;
  color: rgba(255, 255, 255, 0.52);
  white-space: nowrap;
}

@media (max-width: 1150px) {
  .dynamic-island {
    max-width: calc(100vw - 220px);
  }

  .island-title,
  .island-artist {
    max-width: 110px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .dynamic-island,
  .island-cover,
  .dynamic-island.is-playing .island-cover,
  .island-meta {
    animation: none;
  }
}
</style>
