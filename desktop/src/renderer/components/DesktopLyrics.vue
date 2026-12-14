<script setup lang="ts">
/**
 * 桌面歌词小窗（0.7.0）：独立置顶透明窗（#desktop-lyrics 路由挂载），
 * 当前行逐字粉点亮 + 下一行小字；整窗可拖动（app-region: drag），
 * 悬停浮现锁定（鼠标穿透）/关闭钮；数据由主窗经主进程推送同步。
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import type { DesktopLyricsPayload } from '../../shared/ipc'
import { stageCharsOf } from '../lyricsModes'

const payload = ref<DesktopLyricsPayload>({
  title: '',
  artist: '',
  current: 'Xmusic 桌面歌词',
  next: '播放一首歌，歌词会出现在这里',
  lineProgress: 0,
  isPlaying: false,
  locked: false,
})
let unsubscribe: (() => void) | null = null

const chars = computed(() => stageCharsOf(payload.value.current, payload.value.lineProgress))

async function toggleLock() {
  payload.value = { ...payload.value, locked: await window.api.setDesktopLyricsLocked(!payload.value.locked) }
}

async function close() {
  await window.api.toggleDesktopLyrics()
}

onMounted(() => {
  unsubscribe = window.api.onDesktopLyricsData((data) => {
    payload.value = data
  })
})
onBeforeUnmount(() => unsubscribe?.())
</script>

<template>
  <div class="desktop-lyrics" :class="{ 'is-locked': payload.locked }">
    <div class="dl-bar">
      <span class="dl-title">{{ payload.title }}<template v-if="payload.artist"> · {{ payload.artist }}</template></span>
      <span class="dl-actions">
        <button type="button" :title="payload.locked ? '解锁（恢复可拖动）' : '锁定（鼠标穿透）'" @click="toggleLock">
          {{ payload.locked ? '解锁' : '锁定' }}
        </button>
        <button type="button" title="关闭桌面歌词" @click="close">关闭</button>
      </span>
    </div>
    <p class="dl-current" aria-live="off">
      <span v-for="c in chars" :key="c.index" class="dl-char" :class="`is-${c.state}`">{{ c.ch }}</span>
    </p>
    <p class="dl-next">{{ payload.next }}</p>
  </div>
</template>

<style scoped>
.desktop-lyrics {
  height: 100vh;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 4px;
  padding: 10px 28px 14px;
  border-radius: 18px;
  background: rgba(8, 10, 14, 0.42);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  border: 1px solid rgba(255, 255, 255, 0.08);
  -webkit-app-region: drag;
  cursor: move;
  overflow: hidden;
}
.desktop-lyrics.is-locked {
  cursor: default;
  background: rgba(8, 10, 14, 0.28);
}
.dl-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 18px;
}
.dl-title {
  font-size: 11px;
  letter-spacing: 0.08em;
  color: rgba(244, 246, 245, 0.55);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.dl-actions {
  display: inline-flex;
  gap: 6px;
  opacity: 0;
  transition: opacity 220ms var(--ease-soft);
  -webkit-app-region: no-drag;
}
.desktop-lyrics:hover .dl-actions {
  opacity: 1;
}
.dl-actions button {
  padding: 2px 10px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.06);
  color: rgba(244, 246, 245, 0.85);
  font-size: 11px;
  cursor: pointer;
}
.dl-actions button:hover {
  background: rgba(255, 255, 255, 0.14);
}
.dl-current {
  font-size: clamp(24px, 4.6vw, 34px);
  font-weight: 600;
  line-height: 1.25;
  text-align: center;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  text-shadow: 0 2px 14px rgba(0, 0, 0, 0.75);
}
.dl-char {
  color: rgba(244, 246, 245, 0.88);
  transition: color 180ms var(--ease-soft);
}
.dl-char.is-sung {
  color: var(--pink-strong);
}
.dl-char.is-current {
  color: #fff;
  text-shadow: 0 0 16px var(--pink-glow);
}
.dl-next {
  font-size: 14px;
  text-align: center;
  color: rgba(244, 246, 245, 0.45);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  text-shadow: 0 1px 8px rgba(0, 0, 0, 0.7);
}
</style>
