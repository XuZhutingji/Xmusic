<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import type { Track } from '../../shared/ipc'
import { usePlaylistsStore } from '../stores/playlists'

const props = defineProps<{ track: Track | null; label?: string }>()
const playlistsStore = usePlaylistsStore()
const open = ref(false)
const busy = ref(false)
const done = ref('')
const root = ref<HTMLElement | null>(null)

function onDocPointer(e: PointerEvent) {
  if (root.value && !root.value.contains(e.target as Node)) open.value = false
}
function onDocKey(e: KeyboardEvent) {
  if (e.key === 'Escape') open.value = false
}
watch(open, (v) => {
  if (v) {
    document.addEventListener('pointerdown', onDocPointer, true)
    document.addEventListener('keydown', onDocKey, true)
  } else {
    document.removeEventListener('pointerdown', onDocPointer, true)
    document.removeEventListener('keydown', onDocKey, true)
  }
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocPointer, true)
  document.removeEventListener('keydown', onDocKey, true)
})

async function addTo(playlistId: string, name: string) {
  if (!props.track || busy.value) return
  busy.value = true
  try {
    await playlistsStore.addTrack(playlistId, props.track)
    done.value = `已加入「${name}」`
    setTimeout(() => { open.value = false; done.value = '' }, 900)
  } finally {
    busy.value = false
  }
}

async function createAndAdd() {
  if (!props.track || busy.value) return
  const name = window.prompt('新建歌单名称', '我的歌单')
  if (!name?.trim()) return
  busy.value = true
  try {
    const playlist = await playlistsStore.create(name.trim())
    await playlistsStore.addTrack(playlist.id, props.track)
    done.value = `已加入「${name.trim()}」`
    setTimeout(() => { open.value = false; done.value = '' }, 900)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <span ref="root" class="add-to-playlist">
    <button type="button" class="atp-btn" :disabled="!track" title="加入歌单" @click.stop="open = !open">
      {{ label ?? '＋ 歌单' }}
    </button>
    <span v-if="open" class="atp-menu" @click.stop>
      <button
        v-for="playlist in playlistsStore.playlists"
        :key="playlist.id"
        type="button"
        class="atp-row"
        :disabled="busy"
        @click="addTo(playlist.id, playlist.name)"
      >
        {{ playlist.name }}<i>{{ playlist.tracks.length }} 首</i>
      </button>
      <button type="button" class="atp-row atp-new" :disabled="busy" @click="createAndAdd">＋ 新建歌单并加入</button>
      <span v-if="done" class="atp-done">{{ done }}</span>
    </span>
  </span>
</template>

<style scoped>
.add-to-playlist{position:relative;display:inline-flex}
.atp-btn{border:1px solid var(--ui-line,rgba(255,255,255,.22));background:color-mix(in srgb,var(--ui-ink,#f4f6f5) 6%,transparent);color:var(--ui-ink,inherit);border-radius:999px;padding:5px 12px;font-size:12px;cursor:pointer;white-space:nowrap;transition:background var(--dur-press) var(--ease-soft),border-color var(--dur-press) var(--ease-soft),transform var(--dur-press) var(--ease-soft)}
.atp-btn:hover:not(:disabled){background:color-mix(in srgb,var(--cover-accent,#e879c6) 16%,transparent);border-color:color-mix(in srgb,var(--cover-accent,#e879c6) 45%,transparent)}
.atp-btn:active:not(:disabled){transform:scale(.95)}
.atp-btn:disabled{opacity:.4;cursor:default}
.atp-menu{position:absolute;bottom:calc(100% + 8px);right:0;z-index:80;min-width:210px;max-height:300px;overflow-y:auto;display:flex;flex-direction:column;gap:2px;padding:8px;border-radius:16px;background:var(--ui-surface,rgba(16,18,24,.92));border:1px solid var(--ui-line,rgba(255,255,255,.16));box-shadow:var(--ui-shadow,0 18px 50px rgba(0,0,0,.5));backdrop-filter:blur(18px)}
/* 菜单底已被 global 融合层撤成透明，行文字须吃 --ui-* 令牌随风格包走，
   否则雾字浅色包下白字浮在浅底上看不见（与 ControlPanel 同口径） */
.atp-row{display:flex;justify-content:space-between;gap:14px;border:0;background:none;color:var(--ui-ink,#fff);text-align:left;padding:9px 12px;border-radius:10px;cursor:pointer;font-size:13px;transition:background var(--dur-press) var(--ease-soft)}
.atp-row:active{background:color-mix(in srgb,var(--cover-accent,#e879c6) 20%,transparent)}
.atp-row:hover{background:color-mix(in srgb,var(--cover-accent,#e879c6) 14%,transparent);color:var(--ui-ink,#fff)!important}
.atp-row i{font-style:normal;color:var(--ui-faint,rgba(255,255,255,.5));font-size:11px}
.atp-new{color:var(--cover-accent,#f9a8d4)}
.atp-done{padding:6px 12px;font-size:12px;color:var(--accent-strong,#86efac)}
</style>
