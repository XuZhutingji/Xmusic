<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { aggregateSearch } from './services/aggregate'
import { getLyrics, resolvePlayUrl } from './services/player'
import {
  fetchNeteaseDaily, fetchNeteasePlaylist, fetchQqPlaylist, parsePlaylistRef,
} from './services/sources'
import { httpRequest } from './services/http'
import type { Cookies, LyricsLine, Playlist, Song } from './services/types'

/* ---------- 状态（localStorage 持久化） ---------- */
function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch { return fallback }
}
function save(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* 忽略 */ }
}

const playlists = ref<Playlist[]>(load('xmusic.playlists', []))
const cookies = reactive<Cookies>(load('xmusic.cookies', { qq: '', netease: '' }))
const activePlaylistId = ref<string>(playlists.value[0]?.id ?? '')
const queue = ref<Song[]>([])
const queueIndex = ref(-1)
const current = computed<Song | null>(() => queue.value[queueIndex.value] ?? null)
const selected = ref<Song | null>(null) // 中央卡预览
const playing = ref(false)
const loadingTrack = ref(false)
const progress = ref(0)
const duration = ref(0)
const lyrics = ref<LyricsLine[]>([])
const view = ref<'home' | 'now'>('home')
const panel = ref<'' | 'search' | 'import' | 'settings'>('')
const toast = ref('')
const lyricMode = ref<'framed' | 'glow'>('framed')
let toastTimer = 0
function showToast(msg: string) {
  toast.value = msg
  clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => (toast.value = ''), 3200)
}

const activePlaylist = computed(
  () => playlists.value.find((p) => p.id === activePlaylistId.value) ?? playlists.value[0] ?? null,
)
const wallTracks = computed(() => activePlaylist.value?.tracks ?? [])

watch(playlists, (v) => save('xmusic.playlists', v), { deep: true })
watch(cookies, (v) => save('xmusic.cookies', v), { deep: true })

/* ---------- 音频 ---------- */
const audio = new Audio()
audio.preload = 'auto'
audio.addEventListener('timeupdate', () => (progress.value = audio.currentTime))
audio.addEventListener('loadedmetadata', () => (duration.value = audio.duration || 0))
audio.addEventListener('play', () => (playing.value = true))
audio.addEventListener('pause', () => (playing.value = false))
audio.addEventListener('ended', () => next())
audio.addEventListener('error', () => {
  if (loadingTrack.value) return
  showToast('播放出错，试试下一首')
})

const currentLineIndex = computed(() => {
  const t = progress.value * 1000
  let idx = -1
  for (let i = 0; i < lyrics.value.length; i++) {
    if (lyrics.value[i].timeMs <= t) idx = i
    else break
  }
  return idx
})
const currentLine = computed(() => lyrics.value[currentLineIndex.value] ?? null)
const nextLine = computed(() => lyrics.value[currentLineIndex.value + 1] ?? null)
const prevLine = computed(() => lyrics.value[currentLineIndex.value - 1] ?? null)

function fmt(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) sec = 0
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  return `${m}:${String(s).padStart(2, '0')}`
}

async function playSong(song: Song, list: Song[]) {
  queue.value = list
  queueIndex.value = list.findIndex((s) => s.id === song.id)
  selected.value = song
  await loadAndPlay(song)
}

async function loadAndPlay(song: Song) {
  loadingTrack.value = true
  lyrics.value = []
  progress.value = 0
  duration.value = song.durationSec
  try {
    const url = await resolvePlayUrl(song, cookies)
    if (!url) {
      showToast(song.isPaid
        ? '这首是 VIP 曲，粘贴本人会员 Cookie 后可播'
        : '没找到可播的原唱音源')
      loadingTrack.value = false
      return
    }
    audio.src = url
    await audio.play()
    updateMediaSession(song)
    getLyrics(song, cookies).then((lines) => {
      if (current.value?.id === song.id) lyrics.value = lines
    })
  } catch {
    showToast('播放失败，网络或音源异常')
  } finally {
    loadingTrack.value = false
  }
}

function togglePlay() {
  if (!current.value) return
  if (audio.paused) audio.play().catch(() => showToast('播放失败'))
  else audio.pause()
}
function next() {
  if (!queue.value.length) return
  queueIndex.value = (queueIndex.value + 1) % queue.value.length
  const song = queue.value[queueIndex.value]
  selected.value = song
  loadAndPlay(song)
}
function prev() {
  if (!queue.value.length) return
  if (audio.currentTime > 3) { audio.currentTime = 0; return }
  queueIndex.value = (queueIndex.value - 1 + queue.value.length) % queue.value.length
  const song = queue.value[queueIndex.value]
  selected.value = song
  loadAndPlay(song)
}
function seek(e: Event) {
  const v = Number((e.target as HTMLInputElement).value)
  audio.currentTime = v
  progress.value = v
}

function updateMediaSession(song: Song) {
  try {
    if (!('mediaSession' in navigator)) return
    navigator.mediaSession.metadata = new MediaMetadata({
      title: song.title, artist: song.artist, album: song.album,
      artwork: song.coverUrl ? [{ src: song.coverUrl, sizes: '500x500' }] : [],
    })
    navigator.mediaSession.setActionHandler('play', () => audio.play())
    navigator.mediaSession.setActionHandler('pause', () => audio.pause())
    navigator.mediaSession.setActionHandler('nexttrack', () => next())
    navigator.mediaSession.setActionHandler('previoustrack', () => prev())
  } catch { /* 忽略 */ }
}

/* ---------- 搜索 ---------- */
const searchKw = ref('')
const searchResults = ref<Song[]>([])
const searching = ref(false)
async function doSearch() {
  const kw = searchKw.value.trim()
  if (!kw || searching.value) return
  searching.value = true
  searchResults.value = []
  try {
    searchResults.value = await aggregateSearch(kw, 12, {
      qqCookie: cookies.qq, neteaseCookie: cookies.netease,
    })
    if (!searchResults.value.length) showToast('没搜到原唱版本')
  } catch {
    showToast('搜索失败，检查网络')
  } finally {
    searching.value = false
  }
}
function addToLibrary(song: Song) {
  let lib = playlists.value.find((p) => p.id === 'local:library')
  if (!lib) {
    lib = { id: 'local:library', platform: 'local', name: '我的收藏', coverUrl: song.coverUrl, tracks: [] }
    playlists.value.unshift(lib)
  }
  if (!lib.tracks.some((s) => s.id === song.id)) lib.tracks.unshift(song)
  activePlaylistId.value = lib.id
  showToast('已加入我的收藏')
}

/* ---------- 导入歌单 ---------- */
const importText = ref('')
const importHint = ref<'qq' | 'netease'>('qq')
const importing = ref(false)
async function doImport() {
  const refParsed = parsePlaylistRef(importText.value, importHint.value)
  if (!refParsed) { showToast('没识别出歌单链接，检查一下'); return }
  importing.value = true
  try {
    let { platform, id } = refParsed
    if (!id && refParsed.shortLink) {
      const res = await httpRequest(refParsed.shortLink)
      const again = parsePlaylistRef(res.url, platform)
      if (!again?.id) throw new Error('短链解析失败，换完整歌单链接试试')
      platform = again.platform
      id = again.id
    }
    const playlist = platform === 'qq'
      ? await fetchQqPlaylist(id, cookies.qq)
      : await fetchNeteasePlaylist(id, cookies.netease)
    const exist = playlists.value.findIndex((p) => p.id === playlist.id)
    if (exist >= 0) playlists.value.splice(exist, 1, playlist)
    else playlists.value.unshift(playlist)
    activePlaylistId.value = playlist.id
    panel.value = ''
    importText.value = ''
    showToast(`已导入「${playlist.name}」${playlist.tracks.length} 首`)
  } catch (err) {
    showToast(err instanceof Error ? err.message : '导入失败')
  } finally {
    importing.value = false
  }
}

/* ---------- 每日推荐 ---------- */
const dailyLoading = ref(false)
async function loadDaily() {
  if (dailyLoading.value) return
  dailyLoading.value = true
  try {
    const playlist = await fetchNeteaseDaily(cookies.netease)
    const exist = playlists.value.findIndex((p) => p.id === playlist.id)
    if (exist >= 0) playlists.value.splice(exist, 1, playlist)
    else playlists.value.unshift(playlist)
    activePlaylistId.value = playlist.id
    showToast('每日推荐已更新')
  } catch (err) {
    showToast(err instanceof Error ? err.message : '每日推荐拉取失败')
    panel.value = 'settings'
  } finally {
    dailyLoading.value = false
  }
}

function removePlaylist(id: string) {
  playlists.value = playlists.value.filter((p) => p.id !== id)
  if (activePlaylistId.value === id) activePlaylistId.value = playlists.value[0]?.id ?? ''
}

function coverStyle(song: Song) {
  return song.coverUrl ? { backgroundImage: `url("${song.coverUrl}")` } : {}
}
function initial(song: Song) { return (song.title || '♪').slice(0, 1) }

onMounted(() => {
  if (wallTracks.value.length) selected.value = wallTracks.value[0]
})
</script>

<template>
  <div class="app">
    <!-- 雾感背景：当前封面模糊 -->
    <div class="fog-bg" :style="current ? coverStyle(current) : {}" />
    <div class="fog-veil" />

    <!-- ===== 主页：封面墙 ===== -->
    <main v-show="view === 'home'" class="home">
      <header class="topbar">
        <div class="brand">Xmusic</div>
        <div class="top-actions">
          <button class="icon-btn" @click="panel = 'search'" aria-label="搜索">⌕</button>
          <button class="icon-btn" @click="panel = 'import'" aria-label="导入歌单">＋</button>
          <button class="icon-btn" @click="panel = 'settings'" aria-label="设置">⚙</button>
        </div>
      </header>

      <div class="pills">
        <button class="pill daily" @click="loadDaily">{{ dailyLoading ? '拉取中…' : '每日推荐' }}</button>
        <button
          v-for="p in playlists" :key="p.id"
          class="pill" :class="{ active: p.id === activePlaylist?.id }"
          @click="activePlaylistId = p.id"
          @dblclick="removePlaylist(p.id)"
        >{{ p.name }}</button>
      </div>

      <div v-if="!wallTracks.length" class="empty">
        <div class="empty-title">雾里还没有歌</div>
        <p>导入 QQ / 网易云歌单，或搜索原唱加入收藏，封面墙就会亮起来。</p>
        <div class="empty-actions">
          <button class="cta" @click="panel = 'import'">导入歌单</button>
          <button class="cta ghost" @click="panel = 'search'">搜索歌曲</button>
        </div>
      </div>

      <div v-else class="wall">
        <button
          v-for="(song, i) in wallTracks" :key="song.id + i"
          class="cell" :class="{ playing: current?.id === song.id, selected: selected?.id === song.id }"
          @click="selected = song"
          @dblclick="playSong(song, wallTracks)"
        >
          <span class="cell-cover" :style="coverStyle(song)">
            <span v-if="!song.coverUrl" class="cell-initial">{{ initial(song) }}</span>
          </span>
          <span class="cell-idx">{{ String(i + 1).padStart(2, '0') }}</span>
          <span class="cell-meta">
            <span class="cell-title">{{ song.title }}</span>
            <span class="cell-artist">{{ song.artist }}</span>
          </span>
          <span v-if="current?.id === song.id && playing" class="cell-bars"><i /><i /><i /></span>
        </button>
      </div>

      <!-- 中央卡 -->
      <Transition name="card">
        <section v-if="selected && wallTracks.length" class="center-card">
          <div class="cc-cover" :style="coverStyle(selected)">
            <span v-if="!selected.coverUrl" class="cc-initial">{{ initial(selected) }}</span>
            <div class="cc-shade" />
            <div class="cc-body">
              <div class="cc-label">{{ current?.id === selected.id ? '正在播放' : '预览' }} · {{ selected.src === 'qq' ? 'QQ音乐' : '网易云' }}</div>
              <div class="cc-title">{{ selected.title }}</div>
              <div class="cc-artist">{{ selected.artist }}</div>
              <div v-if="current?.id === selected.id && currentLine" class="cc-lyric">{{ currentLine.text }}</div>
              <div class="cc-controls">
                <button @click="prev">⏮</button>
                <button class="cc-play" @click="current?.id === selected.id ? togglePlay() : playSong(selected, wallTracks)">
                  {{ loadingTrack && current?.id === selected.id ? '…' : current?.id === selected.id && playing ? '⏸' : '▶' }}
                </button>
                <button @click="next">⏭</button>
                <button class="cc-expand" @click="view = 'now'">⤢</button>
              </div>
            </div>
          </div>
        </section>
      </Transition>
    </main>

    <!-- ===== 播放页：歌词舞台 ===== -->
    <main v-show="view === 'now'" class="now" :class="lyricMode">
      <div class="now-bg" :style="current ? coverStyle(current) : {}" />
      <div class="now-veil" />
      <button class="now-back" @click="view = 'home'">⌄</button>
      <button class="now-mode" @click="lyricMode = lyricMode === 'framed' ? 'glow' : 'framed'">
        {{ lyricMode === 'framed' ? '取景框' : '辉光' }}
      </button>

      <div v-if="current" class="stage">
        <template v-if="lyricMode === 'framed'">
          <div class="frame-line prev">{{ prevLine?.text ?? '' }}</div>
          <div class="frame-current">
            <span v-for="(ch, i) in (currentLine?.text ?? current.title)" :key="i" class="frame-ch">{{ ch }}</span>
          </div>
          <div v-if="currentLine?.translation" class="frame-trans">{{ currentLine.translation }}</div>
          <div class="frame-line next">{{ nextLine?.text ?? '' }}</div>
        </template>
        <template v-else>
          <div class="glow-line dim">{{ prevLine?.text ?? '' }}</div>
          <div class="glow-current">{{ currentLine?.text ?? current.title }}</div>
          <div v-if="currentLine?.translation" class="glow-trans">{{ currentLine.translation }}</div>
          <div class="glow-line dim">{{ nextLine?.text ?? '' }}</div>
        </template>
        <div v-if="!lyrics.length" class="no-lyric">{{ current.title }} · {{ current.artist }}</div>
      </div>
      <div v-else class="stage"><div class="no-lyric">先选一首歌</div></div>

      <div v-if="current" class="now-controls">
        <div class="now-meta">
          <div class="now-title">{{ current.title }}</div>
          <div class="now-artist">{{ current.artist }}</div>
        </div>
        <input class="seek" type="range" min="0" :max="duration || 0" step="0.1" :value="progress" @input="seek" />
        <div class="now-times"><span>{{ fmt(progress) }}</span><span>{{ fmt(duration) }}</span></div>
        <div class="now-btns">
          <button @click="prev">⏮</button>
          <button class="now-play" @click="togglePlay">{{ loadingTrack ? '…' : playing ? '⏸' : '▶' }}</button>
          <button @click="next">⏭</button>
        </div>
      </div>
    </main>

    <!-- 迷你播放胶囊 -->
    <Transition name="mini">
      <button v-if="current && view === 'home'" class="mini" @click="view = 'now'">
        <span class="mini-cover" :style="coverStyle(current)" :class="{ spin: playing }" />
        <span class="mini-meta">
          <span class="mini-label">正在播放</span>
          <span class="mini-title">{{ current.title }} · {{ current.artist }}</span>
        </span>
        <span class="mini-btn" @click.stop="togglePlay">{{ playing ? '⏸' : '▶' }}</span>
      </button>
    </Transition>

    <!-- ===== 面板 ===== -->
    <Transition name="sheet">
      <div v-if="panel" class="sheet-mask" @click.self="panel = ''">
        <section class="sheet">
          <div class="sheet-head">
            <span>{{ panel === 'search' ? '搜索原唱' : panel === 'import' ? '导入歌单' : '设置' }}</span>
            <button class="icon-btn" @click="panel = ''">✕</button>
          </div>

          <template v-if="panel === 'search'">
            <div class="row">
              <input v-model="searchKw" class="field grow" placeholder="歌名 / 歌名 歌手，如：晴天 周杰伦"
                @keyup.enter="doSearch" />
              <button class="cta" :disabled="searching" @click="doSearch">{{ searching ? '搜…' : '搜索' }}</button>
            </div>
            <p class="hint">QQ + 网易云聚合，只保留原唱完整版；VIP 曲需本人会员 Cookie。</p>
            <div class="results">
              <div v-for="song in searchResults" :key="song.id" class="result">
                <span class="result-cover" :style="coverStyle(song)" />
                <span class="result-meta">
                  <span class="result-title">{{ song.title }}</span>
                  <span class="result-sub">{{ song.artist }} · {{ song.src === 'qq' ? 'QQ' : '网易云' }}{{ song.isPaid ? ' · VIP' : '' }}</span>
                </span>
                <button class="mini-cta" @click="playSong(song, searchResults); panel = ''">播放</button>
                <button class="mini-cta ghost" @click="addToLibrary(song)">收藏</button>
              </div>
            </div>
          </template>

          <template v-else-if="panel === 'import'">
            <div class="seg">
              <button :class="{ active: importHint === 'qq' }" @click="importHint = 'qq'">QQ音乐</button>
              <button :class="{ active: importHint === 'netease' }" @click="importHint = 'netease'">网易云</button>
            </div>
            <textarea v-model="importText" class="field area" rows="3"
              placeholder="粘贴歌单链接或分享文案，如 https://y.qq.com/n/ryqq/playlist/8111112269" />
            <button class="cta wide" :disabled="importing" @click="doImport">
              {{ importing ? '导入中…' : '导入到封面墙' }}
            </button>
            <p class="hint">支持 QQ / 网易云歌单链接与纯数字 ID（选好平台）。私有歌单需先粘贴对应平台 Cookie。</p>
          </template>

          <template v-else>
            <label class="label">QQ 音乐 Cookie（本人会员，VIP 曲播放用）</label>
            <textarea v-model="cookies.qq" class="field area" rows="3"
              placeholder="uin=o123456; qm_keyst=…; qqmusic_key=…" />
            <label class="label">网易云 Cookie（本人会员 / 每日推荐用）</label>
            <textarea v-model="cookies.netease" class="field area" rows="3"
              placeholder="MUSIC_U=…; __csrf=…" />
            <p class="hint">
              手机上扫自己的登录码不方便，iOS 版用粘贴 Cookie：电脑浏览器登录
              y.qq.com / music.163.com 后从开发者工具复制。Cookie 只存在本机，不上传。
            </p>
            <button class="cta wide" @click="panel = ''; showToast('已保存')">保存</button>
          </template>
        </section>
      </div>
    </Transition>

    <Transition name="toast"><div v-if="toast" class="toast">{{ toast }}</div></Transition>
  </div>
</template>

<style scoped>
.app { position: relative; height: 100%; overflow: hidden; }
.fog-bg, .now-bg {
  position: absolute; inset: -60px; background-size: cover; background-position: center;
  filter: blur(60px) saturate(1.2); opacity: 0.55; transition: background-image 0.8s var(--ease);
}
.fog-veil, .now-veil {
  position: absolute; inset: 0;
  background: linear-gradient(180deg, rgba(11,14,19,0.55), rgba(11,14,19,0.88) 55%, #0b0e13);
}
.home, .now { position: relative; height: 100%; display: flex; flex-direction: column; }
.topbar {
  display: flex; align-items: center; justify-content: space-between;
  padding: calc(env(safe-area-inset-top) + 14px) 18px 8px;
}
.brand { font-size: 22px; font-weight: 700; letter-spacing: 0.5px; }
.top-actions { display: flex; gap: 10px; }
.icon-btn {
  width: 38px; height: 38px; border-radius: 50%; font-size: 18px;
  background: rgba(255,255,255,0.08); backdrop-filter: blur(12px);
  display: grid; place-items: center;
}
.pills {
  display: flex; gap: 8px; overflow-x: auto; padding: 8px 18px 12px;
  scrollbar-width: none;
}
.pill {
  flex: none; padding: 7px 14px; border-radius: 999px; font-size: 13px;
  background: rgba(255,255,255,0.07); color: var(--muted);
  transition: all 0.35s var(--ease); max-width: 55vw;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.pill.active { background: var(--pink); color: #1a0f16; font-weight: 600; }
.pill.daily { color: var(--pink-strong); border: 1px solid rgba(232,121,198,0.45); }

.wall {
  flex: 1; overflow-y: auto; display: grid; grid-template-columns: repeat(3, 1fr);
  gap: 3px; padding: 0 3px 46vh; align-content: start;
}
.cell { position: relative; aspect-ratio: 1; overflow: hidden; text-align: left; padding: 0; }
.cell-cover {
  position: absolute; inset: 0; background-size: cover; background-position: center;
  background-color: #1c2330; filter: brightness(0.62);
  transition: filter 0.45s var(--ease), transform 0.45s var(--ease);
  display: grid; place-items: center;
}
.cell.selected .cell-cover, .cell.playing .cell-cover { filter: brightness(1); }
.cell:active .cell-cover { transform: scale(1.04); }
.cell-initial { font-size: 34px; color: rgba(255,255,255,0.5); }
.cell-idx {
  position: absolute; top: 6px; left: 7px; font-size: 9px; color: rgba(255,255,255,0.75);
}
.cell-meta {
  position: absolute; left: 0; right: 0; bottom: 0; padding: 18px 7px 6px;
  background: linear-gradient(180deg, transparent, rgba(0,0,0,0.72));
  display: flex; flex-direction: column;
}
.cell-title { font-size: 12px; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cell-artist { font-size: 10px; color: rgba(255,255,255,0.7); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cell-bars { position: absolute; top: 6px; right: 7px; display: flex; gap: 2px; align-items: flex-end; height: 12px; }
.cell-bars i { width: 3px; background: var(--pink-strong); animation: bars 0.9s ease-in-out infinite; }
.cell-bars i:nth-child(2) { animation-delay: 0.25s; }
.cell-bars i:nth-child(3) { animation-delay: 0.5s; }
@keyframes bars { 0%,100% { height: 4px; } 50% { height: 12px; } }

.empty { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; padding: 32px; text-align: center; }
.empty-title { font-size: 26px; font-weight: 700; }
.empty p { color: var(--muted); line-height: 1.7; margin: 0; }
.empty-actions { display: flex; gap: 12px; margin-top: 8px; }

.center-card {
  position: absolute; left: 50%; bottom: calc(env(safe-area-inset-bottom) + 84px);
  transform: translateX(-50%); width: min(86vw, 400px); aspect-ratio: 1;
  z-index: 5;
}
.cc-cover {
  position: relative; width: 100%; height: 100%; background-size: cover; background-position: center;
  background-color: #1c2330; border: 2px solid var(--pink);
  box-shadow: 0 24px 70px rgba(0,0,0,0.65), 0 0 34px rgba(232,121,198,0.35);
  display: grid; place-items: center; overflow: hidden;
}
.cc-initial { font-size: 90px; color: rgba(255,255,255,0.45); }
.cc-shade { position: absolute; inset: 0; background: linear-gradient(180deg, transparent 30%, rgba(0,0,0,0.78)); }
.cc-body { position: absolute; left: 8%; right: 8%; bottom: 6%; }
.cc-label { font-size: 11px; color: var(--pink-strong); letter-spacing: 1px; }
.cc-title { font-size: 26px; font-weight: 800; margin-top: 4px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cc-artist { font-size: 14px; color: rgba(255,255,255,0.75); margin-top: 2px; }
.cc-lyric { margin-top: 10px; font-size: 17px; font-weight: 600; color: var(--pink-strong); line-height: 1.45; }
.cc-controls { display: flex; align-items: center; gap: 22px; margin-top: 14px; font-size: 19px; }
.cc-play {
  width: 52px; height: 52px; border-radius: 50%; background: var(--pink); color: #1a0f16;
  font-size: 20px; display: grid; place-items: center;
}
.cc-expand { margin-left: auto; }
.card-enter-active, .card-leave-active { transition: all 0.55s var(--ease); }
.card-enter-from, .card-leave-to { opacity: 0; transform: translateX(-50%) translateY(36px) scale(0.94); }

.mini {
  position: absolute; left: 14px; right: 14px; bottom: calc(env(safe-area-inset-bottom) + 14px);
  height: 58px; border-radius: 16px; z-index: 6;
  background: rgba(20,26,36,0.82); backdrop-filter: blur(18px);
  border: 1px solid rgba(255,255,255,0.09);
  display: flex; align-items: center; gap: 12px; padding: 0 14px 0 9px; text-align: left;
}
.mini-cover { width: 40px; height: 40px; border-radius: 50%; background-size: cover; background-position: center; background-color: #2a3345; flex: none; }
.mini-cover.spin { animation: spin 9s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
.mini-meta { flex: 1; display: flex; flex-direction: column; overflow: hidden; }
.mini-label { font-size: 10px; color: var(--pink-strong); }
.mini-title { font-size: 14px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mini-btn { font-size: 20px; padding: 8px; }
.mini-enter-active, .mini-leave-active { transition: all 0.5s var(--ease); }
.mini-enter-from, .mini-leave-to { opacity: 0; transform: translateY(24px); }

/* 播放页 */
.now-back, .now-mode {
  position: absolute; top: calc(env(safe-area-inset-top) + 14px); z-index: 3;
  background: rgba(255,255,255,0.08); backdrop-filter: blur(12px); border-radius: 999px;
}
.now-back { left: 16px; width: 38px; height: 38px; font-size: 20px; }
.now-mode { right: 16px; padding: 9px 14px; font-size: 13px; color: var(--pink-strong); }
.stage {
  position: relative; flex: 1; display: flex; flex-direction: column;
  justify-content: center; padding: 0 8vw; gap: 18px;
}
.frame-line { font-size: 17px; color: rgba(255,255,255,0.34); line-height: 1.5; min-height: 26px; }
.frame-current { display: flex; flex-wrap: wrap; gap: 6px; }
.frame-ch {
  font-size: clamp(34px, 10vw, 52px); font-weight: 800; line-height: 1.15;
  padding: 2px 5px; border: 1px dashed rgba(240,166,216,0.55);
  text-shadow: 2px 0 rgba(255,70,90,0.55), -2px 0 rgba(70,160,255,0.55), 0 0 26px rgba(255,255,255,0.35);
  animation: chIn 0.6s var(--ease) both;
}
@keyframes chIn { from { opacity: 0; transform: translateY(14px); } }
.frame-trans { font-size: 15px; color: rgba(200,215,235,0.75); }
.glow-line.dim { font-size: 17px; color: rgba(255,255,255,0.32); line-height: 1.5; min-height: 26px; }
.glow-current {
  font-size: clamp(30px, 8.5vw, 44px); font-weight: 800; line-height: 1.35;
  color: #fff; text-shadow: 0 0 18px rgba(240,166,216,0.85), 0 0 46px rgba(232,121,198,0.5);
  animation: chIn 0.6s var(--ease) both;
}
.glow-trans { font-size: 15px; color: rgba(200,215,235,0.75); }
.no-lyric { color: var(--muted); font-size: 16px; }
.now-controls { position: relative; padding: 0 26px calc(env(safe-area-inset-bottom) + 26px); }
.now-title { font-size: 20px; font-weight: 800; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.now-artist { color: var(--muted); margin: 3px 0 16px; }
.seek { width: 100%; accent-color: var(--pink); }
.now-times { display: flex; justify-content: space-between; font-size: 12px; color: var(--muted); margin-top: 4px; }
.now-btns { display: flex; align-items: center; justify-content: center; gap: 38px; margin-top: 14px; font-size: 24px; }
.now-play {
  width: 68px; height: 68px; border-radius: 50%; background: var(--pink); color: #1a0f16;
  font-size: 26px; display: grid; place-items: center;
  box-shadow: 0 10px 34px rgba(232,121,198,0.4);
}

/* 面板 */
.sheet-mask {
  position: absolute; inset: 0; z-index: 10; background: rgba(4,6,10,0.6);
  display: flex; align-items: flex-end;
}
.sheet {
  width: 100%; max-height: 86%; overflow-y: auto;
  background: rgba(18,23,33,0.96); backdrop-filter: blur(24px);
  border-radius: 24px 24px 0 0; padding: 20px 20px calc(env(safe-area-inset-bottom) + 24px);
  border-top: 1px solid rgba(255,255,255,0.09);
}
.sheet-head { display: flex; justify-content: space-between; align-items: center; font-size: 19px; font-weight: 800; margin-bottom: 16px; }
.row { display: flex; gap: 10px; }
.field {
  background: rgba(255,255,255,0.07); border: 1px solid rgba(255,255,255,0.1);
  border-radius: 14px; padding: 13px 15px; outline: none; width: 100%;
}
.field:focus { border-color: rgba(232,121,198,0.6); }
.field.grow { flex: 1; }
.field.area { resize: none; line-height: 1.55; }
.cta {
  background: var(--pink); color: #1a0f16; font-weight: 700;
  padding: 13px 20px; border-radius: 14px; flex: none;
}
.cta.ghost { background: rgba(255,255,255,0.09); color: var(--text); }
.cta.wide { width: 100%; margin-top: 14px; }
.cta:disabled { opacity: 0.55; }
.hint { color: var(--muted); font-size: 13px; line-height: 1.65; }
.label { display: block; font-size: 13px; color: var(--muted); margin: 14px 0 8px; }
.seg { display: flex; background: rgba(255,255,255,0.07); border-radius: 13px; padding: 4px; margin-bottom: 14px; }
.seg button { flex: 1; padding: 10px; border-radius: 10px; color: var(--muted); transition: all 0.3s var(--ease); }
.seg button.active { background: var(--pink); color: #1a0f16; font-weight: 700; }
.results { margin-top: 10px; display: flex; flex-direction: column; }
.result { display: flex; align-items: center; gap: 12px; padding: 10px 0; border-bottom: 1px solid rgba(255,255,255,0.06); }
.result-cover { width: 48px; height: 48px; border-radius: 8px; background-size: cover; background-position: center; background-color: #2a3345; flex: none; }
.result-meta { flex: 1; display: flex; flex-direction: column; overflow: hidden; }
.result-title { font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.result-sub { font-size: 12px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mini-cta { background: var(--pink); color: #1a0f16; font-weight: 700; font-size: 13px; padding: 8px 13px; border-radius: 999px; flex: none; }
.mini-cta.ghost { background: rgba(255,255,255,0.09); color: var(--text); }
.sheet-enter-active, .sheet-leave-active { transition: opacity 0.4s var(--ease); }
.sheet-enter-active .sheet, .sheet-leave-active .sheet { transition: transform 0.5s var(--ease); }
.sheet-enter-from, .sheet-leave-to { opacity: 0; }
.sheet-enter-from .sheet, .sheet-leave-to .sheet { transform: translateY(60px); }

.toast {
  position: absolute; left: 50%; top: calc(env(safe-area-inset-top) + 70px);
  transform: translateX(-50%); z-index: 20; max-width: 86vw;
  background: rgba(10,13,19,0.88); backdrop-filter: blur(16px);
  border: 1px solid rgba(232,121,198,0.4); color: var(--text);
  padding: 11px 18px; border-radius: 999px; font-size: 14px; text-align: center;
}
.toast-enter-active, .toast-leave-active { transition: all 0.4s var(--ease); }
.toast-enter-from, .toast-leave-to { opacity: 0; transform: translateX(-50%) translateY(-12px); }
</style>
