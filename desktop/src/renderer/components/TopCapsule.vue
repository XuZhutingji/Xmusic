<script setup lang="ts">
/**
 * 三处控件之一：顶部中央胶囊（主页/播放页/全风格位置锁死）。
 * 主页：歌单名（开面板·歌单 tab）｜搜索｜风格包名（开面板·风格 tab）。
 * 播放页：返回主页｜歌名·歌手｜搜索。常驻退后（半透明），hover 浮起。
 */
import { computed } from 'vue'
import { usePlaylistsStore } from '../stores/playlists'
import { usePlayerStore } from '../stores/player'
import { useSearchStore } from '../stores/search'
import { useUiStore } from '../stores/ui'
import { stylePackDef } from '../stylePacks'
import AppIcon from './AppIcon.vue'

const props = withDefaults(defineProps<{ space?: 'home' | 'player' }>(), { space: 'home' })
const emit = defineEmits<{ back: [] }>()

const playlistsStore = usePlaylistsStore()
const playerStore = usePlayerStore()
const searchStore = useSearchStore()
const uiStore = useUiStore()

const leftLabel = computed(() =>
  props.space === 'player'
    ? (playerStore.currentTrack?.title ?? '播放页')
    : (playlistsStore.selected?.name ?? 'Xmusic'),
)
const packName = computed(() => stylePackDef(uiStore.stylePackId).name)

function onLeft() {
  if (props.space === 'player') emit('back')
  else uiStore.togglePanel('playlists')
}
</script>

<template>
  <header class="top-capsule" aria-label="顶部导航">
    <button
      type="button"
      class="tc-seg tc-left"
      :title="space === 'player' ? '返回主页（Esc）' : '歌单'"
      @click="onLeft"
    >
      <AppIcon v-if="space === 'player'" name="chevron-left" />
      <span class="tc-name">{{ leftLabel }}</span>
          </button>
    <span class="tc-sep" aria-hidden="true"></span>
    <button type="button" class="tc-seg tc-search" aria-label="搜索" title="搜索音乐（QQ 音乐 / 网易云）" @click="searchStore.togglePanel()">
      <AppIcon name="search" />
      <span class="tc-search-hint">搜索歌曲</span>
    </button>
    <span class="tc-sep" aria-hidden="true"></span>
    <button type="button" class="tc-seg tc-ico" title="风格包（整套切换）" :aria-label="`风格包：${packName}`" @click="uiStore.togglePanel('style')">
      <AppIcon name="layers" />
    </button>
  </header>
</template>

<style scoped>
.top-capsule {
  position: fixed;
  top: var(--chrome-top);
  left: 50%;
  transform: translateX(-50%);
  z-index: 40;
  display: flex;
  align-items: center;
  gap: 1px;
  padding: 3px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.09);
  background: rgba(9, 12, 17, 0.34);
  backdrop-filter: blur(24px) saturate(1.15);
  -webkit-backdrop-filter: blur(24px) saturate(1.15);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.30), inset 0 1px 0 rgba(255, 255, 255, 0.07);
  /* 常驻退后：静止半透明贴顶，hover 浮起变实 */
  opacity: 0.62;
  transition: opacity var(--dur-move) var(--ease-standard), background var(--dur-move) var(--ease-standard),
    transform var(--dur-move) var(--ease-out);
}
.top-capsule:hover,
.top-capsule:focus-within {
  opacity: 1;
  background: rgba(11, 15, 21, 0.78);
  transform: translateX(-50%) translateY(2px);
}
.tc-seg {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 30px;
  padding: 0 12px;
  border: none;
  border-radius: 999px;
  background: transparent;
  color: var(--text-1);
  font-size: 12.5px;
  letter-spacing: 0.03em;
  cursor: pointer;
  white-space: nowrap;
  transition: color var(--dur-fast) var(--ease-standard), background var(--dur-fast) var(--ease-standard),
    transform var(--dur-fast) var(--ease-out);
}
.tc-seg:hover { color: var(--text-0); background: rgba(255, 255, 255, 0.07); }
.tc-seg:active { transform: scale(0.96); }
.tc-seg svg { width: 14px; height: 14px; flex-shrink: 0; }
.tc-name { max-width: 140px; font-size: 12px; letter-spacing: .04em; overflow: hidden; text-overflow: ellipsis; color: var(--text-0); }
.tc-ico { width: 30px; padding: 0; justify-content: center; }
.tc-sep { width: 1px; height: 14px; background: rgba(255, 255, 255, 0.1); flex-shrink: 0; }
@media (max-width: 760px) {
  .tc-name { max-width: 110px; }
}
</style>
