<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import defaultWallpaperMobile from './assets/default-wallpaper-mobile.mp4'
import { Capacitor, registerPlugin } from '@capacitor/core'
import { aggregateSearch } from './services/aggregate'
import { getLyrics, resolvePlayUrl } from './services/player'
import {
  fetchNeteaseDaily, fetchNeteasePlaylist, fetchQqPlaylist, parsePlaylistRef,
} from './services/sources'
import { httpRequest } from './services/http'
import type { Cookies, LyricsLine, Playlist, Song } from './services/types'
import { STYLE_PACKS, isStylePackId, type StylePackId } from './stylePacks'

/* ============================================================
   Xmusic 2.0 手机端 · 竖屏减法设计
   每屏一个焦点：主页=一张封面，播放页=一句歌词。
   常驻控件只有两个：顶部灵动岛 + 底部一条玻璃胶囊。
   其余功能（搜索/导入/歌单/风格包/播放方式/Cookie/每日）
   全部收进底部抽屉与长按菜单。音源逻辑在 services/，未改动。
   ============================================================ */

/* ---------- 状态（localStorage 持久化，键名与 1.1 兼容） ---------- */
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
const selected = ref<Song | null>(null) // 主页焦点封面
const playing = ref(false)
const loadingTrack = ref(false)
const progress = ref(0)
const duration = ref(0)
const lyrics = ref<LyricsLine[]>([])
const view = ref<'home' | 'now'>('home')
type Panel = '' | 'drawer' | 'styles' | 'playlists' | 'search' | 'import' | 'settings' | 'songmenu' | 'stems'
const panel = ref<Panel>('')
const menuSong = ref<Song | null>(null)
const toast = ref('')
const lyricMode = ref<'framed' | 'glow'>('framed')

/* 风格包：五套整套切换（主界面+播放界面配套），持久化 */
const stylePack = ref<StylePackId>((() => {
  try { const v = localStorage.getItem('xmusic-style-pack'); return isStylePackId(v) ? v : 'free' } catch { return 'free' }
})())
const packName = computed(() => STYLE_PACKS.find(p => p.id === stylePack.value)?.name ?? '')
const packFlash = ref('')
let packFlashTimer = 0
function setStylePack(id: StylePackId) {
  stylePack.value = id
  try { localStorage.setItem('xmusic-style-pack', id) } catch { /* 忽略 */ }
  packFlash.value = STYLE_PACKS.find(p => p.id === id)?.name ?? ''
  clearTimeout(packFlashTimer)
  packFlashTimer = window.setTimeout(() => (packFlash.value = ''), 1400)
}
function randomStylePack() {
  const others = STYLE_PACKS.filter(p => p.id !== stylePack.value)
  const pick = others[Math.floor(Math.random() * others.length)]
  if (pick) setStylePack(pick.id)
}
const clockText = ref('')
function tickClock() {
  clockText.value = new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
}
tickClock()
setInterval(tickClock, 10000)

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
const selectedIdx = computed(() => wallTracks.value.findIndex(s => s.id === selected.value?.id))
const peekPrev = computed(() => wallTracks.value.length > 1
  ? wallTracks.value[(selectedIdx.value - 1 + wallTracks.value.length) % wallTracks.value.length] : null)
const peekNext = computed(() => wallTracks.value.length > 1
  ? wallTracks.value[(selectedIdx.value + 1) % wallTracks.value.length] : null)
/** 底部胶囊承载的歌：正在播的优先，否则焦点封面 */
const capsuleSong = computed(() => current.value ?? selected.value)
const capsuleLabel = computed(() => !current.value ? '轻点播放'
  : loadingTrack.value ? '载入中' : playing.value ? '正在播放' : '已暂停')

watch(playlists, (v) => save('xmusic.playlists', v), { deep: true })
watch(cookies, (v) => save('xmusic.cookies', v), { deep: true })
watch(activePlaylistId, () => {
  if (wallTracks.value.length && !wallTracks.value.some(s => s.id === selected.value?.id)) {
    selected.value = current.value ?? wallTracks.value[0]
  }
})

/* ---------- 音频 ---------- */
const audio = new Audio()
audio.preload = 'auto'
audio.addEventListener('timeupdate', () => (progress.value = audio.currentTime))
audio.addEventListener('loadedmetadata', () => (duration.value = audio.duration || 0))
audio.addEventListener('play', () => (playing.value = true))
audio.addEventListener('pause', () => (playing.value = false))
audio.addEventListener('ended', () => next(true))
;(window as unknown as { __xmusicAudio: HTMLAudioElement }).__xmusicAudio = audio

/* 播放方式：顺序/随机/单曲循环/列表循环（持久化） */
type PlayMode = 'sequence' | 'shuffle' | 'one' | 'all'
const PLAY_MODE_LABELS: Record<PlayMode, string> = { sequence: '顺序播放', shuffle: '随机播放', one: '单曲循环', all: '列表循环' }
const PLAY_MODE_ICONS: Record<PlayMode, string> = { sequence: '⇥', shuffle: '⇄', one: '①', all: '↻' }
const playMode = ref<PlayMode>(load('xmusic.playMode', 'all'))
function cyclePlayMode() {
  const order: PlayMode[] = ['sequence', 'shuffle', 'one', 'all']
  playMode.value = order[(order.indexOf(playMode.value) + 1) % order.length]!
  save('xmusic.playMode', playMode.value)
  showToast(`播放方式：${PLAY_MODE_LABELS[playMode.value]}`)
}
audio.addEventListener('error', () => {
  if (loadingTrack.value) return
  showToast('播放出错，试试下一首')
})

/* ---------- 人声 / 伴奏分离（保留桌面版功能，手机版即时中置/侧边声道法） ----------
   stemBalance: -100 纯伴奏（侧边 L-R）/ 0 原曲 / +100 纯人声（中置 L+R），自由比例。
   WebAudio 需要音源带 CORS：开启分离时以 crossOrigin 重新载入当前曲，
   音源不支持时自动恢复原曲播放并提示，绝不静音假播。 */
const stemBalance = ref<number>(load('xmusic.stemBalance', 0))
const stemLabel = computed(() => stemBalance.value === 0 ? '原曲'
  : stemBalance.value > 0 ? `人声 ${stemBalance.value}%` : `伴奏 ${-stemBalance.value}%`)
let stemCtx: AudioContext | null = null
let stemOrigGain: GainNode | null = null
let stemMidGain: GainNode | null = null
let stemSideGain: GainNode | null = null
let stemGraphReady = false
function applyStemGains() {
  if (!stemCtx) return
  const m = stemBalance.value / 100
  const t = stemCtx.currentTime
  stemOrigGain?.gain.setTargetAtTime(1 - Math.abs(m), t, 0.03)
  stemMidGain?.gain.setTargetAtTime(m > 0 ? m : 0, t, 0.03)
  stemSideGain?.gain.setTargetAtTime(m < 0 ? -m : 0, t, 0.03)
}
function ensureStemGraph() {
  if (stemGraphReady) { void stemCtx?.resume().catch(() => undefined); return }
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctx) return
  stemCtx = new Ctx()
  const src = stemCtx.createMediaElementSource(audio)
  stemOrigGain = stemCtx.createGain()
  src.connect(stemOrigGain); stemOrigGain.connect(stemCtx.destination)
  const splitter = stemCtx.createChannelSplitter(2)
  src.connect(splitter)
  const mk = (lSign: number, rSign: number) => {
    const merger = stemCtx!.createChannelMerger(2)
    const out = stemCtx!.createGain(); out.gain.value = 0
    for (const [ch, sign] of [[0, lSign], [1, rSign]] as const) {
      const g = stemCtx!.createGain(); g.gain.value = sign * 0.5
      splitter.connect(g, ch)
      g.connect(merger, 0, 0); g.connect(merger, 0, 1)
    }
    merger.connect(out); out.connect(stemCtx!.destination)
    return out
  }
  stemMidGain = mk(1, 1)
  stemSideGain = mk(1, -1)
  stemGraphReady = true
  applyStemGains()
}
async function setStemBalance(v: number) {
  const prev = stemBalance.value
  stemBalance.value = Math.max(-100, Math.min(100, Math.round(v)))
  save('xmusic.stemBalance', stemBalance.value)
  if (stemBalance.value !== 0) ensureStemGraph()
  applyStemGains()
  if ((prev === 0) !== (stemBalance.value === 0) && current.value && audio.src) {
    const pos = audio.currentTime
    const wasPlaying = !audio.paused
    const ok = await reloadCurrentForStem(pos, wasPlaying)
    if (!ok && stemBalance.value !== 0) {
      stemBalance.value = 0
      save('xmusic.stemBalance', 0)
      applyStemGains()
      await reloadCurrentForStem(pos, wasPlaying)
      showToast('该音源不支持分离，已恢复原曲')
    }
  }
}
async function reloadCurrentForStem(pos: number, wasPlaying: boolean): Promise<boolean> {
  const url = audio.src
  if (!url) return false
  if (stemBalance.value !== 0) audio.crossOrigin = 'anonymous'
  else audio.removeAttribute('crossorigin')
  audio.src = url
  try {
    await new Promise<void>((resolve, reject) => {
      const onOk = () => { cleanup(); resolve() }
      const onErr = () => { cleanup(); reject(new Error('load')) }
      const cleanup = () => { audio.removeEventListener('canplay', onOk); audio.removeEventListener('error', onErr) }
      audio.addEventListener('canplay', onOk)
      audio.addEventListener('error', onErr)
      audio.load()
      setTimeout(onErr, 12000)
    })
    audio.currentTime = pos
    if (wasPlaying) await audio.play()
    return true
  } catch { return false }
}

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
const splitTokens = computed(() => {
  const text = currentLine.value?.text ?? current.value?.title ?? ''
  return text.split(/\s+/).filter(Boolean).length > 1
    ? text.split(/\s+/).filter(Boolean)
    : Array.from(text.replace(/\s+/g, '')).reduce<string[]>((acc, ch, i) => {
        if (i % 2 === 0) acc.push(ch); else acc[acc.length - 1] += ch
        return acc
      }, [])
})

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
    if (stemBalance.value !== 0) { ensureStemGraph(); audio.crossOrigin = 'anonymous' }
    else audio.removeAttribute('crossorigin')
    audio.src = url
    try {
      await audio.play()
    } catch (e) {
      if (stemBalance.value === 0) throw e
      stemBalance.value = 0
      save('xmusic.stemBalance', 0)
      applyStemGains()
      audio.removeAttribute('crossorigin')
      audio.src = url
      await audio.play()
      showToast('该音源不支持分离，已恢复原曲')
    }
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
  if (!current.value) {
    if (selected.value) playSong(selected.value, wallTracks.value)
    return
  }
  if (audio.paused) audio.play().catch(() => showToast('播放失败'))
  else audio.pause()
}
/** 点焦点封面：没在播这首→播放；正在播这首→进播放页 */
function tapHero() {
  if (!selected.value) return
  if (current.value?.id === selected.value.id) view.value = 'now'
  else playSong(selected.value, wallTracks.value)
}
function next(auto = false) {
  if (!queue.value.length) {
    // 还没开始播放时，左右滑只是移动焦点
    if (peekNext.value) selected.value = peekNext.value
    return
  }
  if (auto && playMode.value === 'one') {
    audio.currentTime = 0
    audio.play().catch(() => undefined)
    return
  }
  if (playMode.value === 'shuffle' && queue.value.length > 1) {
    let idx = queueIndex.value
    while (idx === queueIndex.value) idx = Math.floor(Math.random() * queue.value.length)
    queueIndex.value = idx
  } else if (auto && playMode.value === 'sequence' && queueIndex.value >= queue.value.length - 1) {
    return
  } else {
    queueIndex.value = (queueIndex.value + 1) % queue.value.length
  }
  const song = queue.value[queueIndex.value]
  selected.value = song
  loadAndPlay(song)
}
function prev() {
  if (!queue.value.length) {
    if (peekPrev.value) selected.value = peekPrev.value
    return
  }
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

/* ---------- iOS 原生灵动岛（Live Activity）桥 ----------
   原生插件 DynamicIsland 由 ios/App/App/DynamicIslandPlugin.swift 提供，
   Widget 扩展源码在 ios/XmusicWidget/（需在 Xcode 里加 target，见 docs）。
   非原生环境（安卓/Web 预览）静默跳过，界面内的灵动岛形态照常工作。 */
interface DynamicIslandPlugin {
  update(opts: { title: string; artist: string; coverUrl: string; playing: boolean }): Promise<void>
  end(): Promise<void>
}
const dynamicIsland = registerPlugin<DynamicIslandPlugin>('DynamicIsland')
watch([current, playing], () => {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'ios') return
  const song = current.value
  const call = song
    ? dynamicIsland.update({ title: song.title, artist: song.artist, coverUrl: song.coverUrl, playing: playing.value })
    : dynamicIsland.end()
  call.catch(() => { /* 原生扩展未接入时忽略 */ })
})

/* ---------- 手势：左右滑切歌，上下滑进出播放页 ---------- */
let touchStart: { x: number; y: number; t: number } | null = null
let suppressClickUntil = 0
function onTouchStart(e: TouchEvent) {
  const t = e.touches[0]
  touchStart = t ? { x: t.clientX, y: t.clientY, t: Date.now() } : null
}
function onTouchEnd(e: TouchEvent) {
  if (!touchStart || panel.value) { touchStart = null; return }
  const t = e.changedTouches[0]
  if (!t) return
  const dx = t.clientX - touchStart.x
  const dy = t.clientY - touchStart.y
  touchStart = null
  const ax = Math.abs(dx); const ay = Math.abs(dy)
  if (Math.max(ax, ay) < 56) return
  const target = e.target as HTMLElement
  if (target.closest('input, textarea, .sheet-mask')) return
  suppressClickUntil = Date.now() + 350
  if (ax > ay * 1.4) {
    if (dx < 0) next(); else prev()
  } else if (ay > ax * 1.4) {
    if (dy < 0 && view.value === 'home' && capsuleSong.value) view.value = 'now'
    else if (dy > 0 && view.value === 'now') view.value = 'home'
  }
}
function onClickCapture(e: MouseEvent) {
  if (Date.now() < suppressClickUntil) { e.stopPropagation(); e.preventDefault() }
}

/* ---------- 长按菜单 ---------- */
let pressTimer = 0
let pressOrigin: { x: number; y: number } | null = null
function pressStart(e: TouchEvent | MouseEvent, song: Song | null) {
  if (!song) return
  const p = 'touches' in e ? e.touches[0] : e
  pressOrigin = p ? { x: p.clientX, y: p.clientY } : null
  clearTimeout(pressTimer)
  pressTimer = window.setTimeout(() => {
    menuSong.value = song
    panel.value = 'songmenu'
    suppressClickUntil = Date.now() + 400
    try { navigator.vibrate?.(12) } catch { /* 忽略 */ }
  }, 520)
}
function pressMove(e: TouchEvent) {
  const t = e.touches[0]
  if (t && pressOrigin && Math.hypot(t.clientX - pressOrigin.x, t.clientY - pressOrigin.y) > 12) {
    clearTimeout(pressTimer)
  }
}
function pressEnd() { clearTimeout(pressTimer) }

/* ---------- 搜索（QQ + 网易云聚合，只保留原唱完整版） ---------- */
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
    panel.value = ''
    showToast('每日推荐已更新')
  } catch (err) {
    showToast(err instanceof Error ? err.message : '每日推荐拉取失败')
    panel.value = 'settings'
  } finally {
    dailyLoading.value = false
  }
}

/* ---------- 歌单管理 ---------- */
function removePlaylist(id: string) {
  playlists.value = playlists.value.filter((p) => p.id !== id)
  if (activePlaylistId.value === id) activePlaylistId.value = playlists.value[0]?.id ?? ''
}
function createPlaylist() {
  const name = window.prompt('新建歌单名称', '我的歌单')
  if (!name?.trim()) return
  const playlist = { id: `local:custom-${Date.now()}`, platform: 'local' as const, name: name.trim(), coverUrl: '', tracks: [] as Song[] }
  playlists.value.unshift(playlist)
  activePlaylistId.value = playlist.id
  showToast(`已创建歌单「${name.trim()}」`)
}
function renamePlaylist(id: string, oldName: string) {
  const name = window.prompt('重命名歌单', oldName)
  if (!name?.trim()) return
  const target = playlists.value.find((p) => p.id === id)
  if (target) target.name = name.trim()
}
function deletePlaylist(id: string, name: string) {
  if (!window.confirm(`删除歌单「${name}」？`)) return
  removePlaylist(id)
  showToast('歌单已删除')
}
function addSongToPlaylist(song: Song) {
  if (!playlists.value.length) { createPlaylist(); if (!playlists.value.length) return }
  const names = playlists.value.map((p, i) => `${i + 1}. ${p.name}`).join('\n')
  const choice = window.prompt(`加入哪个歌单？输入序号：\n${names}`, '1')
  const idx = Number(choice) - 1
  const target = playlists.value[idx]
  if (!target) return
  if (!target.tracks.some((t: Song) => t.id === song.id)) target.tracks.push(song)
  if (!target.coverUrl && song.coverUrl) target.coverUrl = song.coverUrl
  showToast(`已加入「${target.name}」`)
}
function removeSongFromPlaylist(playlistId: string, songId: string) {
  const target = playlists.value.find((p) => p.id === playlistId)
  if (target) target.tracks = target.tracks.filter((t: Song) => t.id !== songId)
  showToast('已从歌单移除')
}
const menuSongInActive = computed(() =>
  !!menuSong.value && wallTracks.value.some(s => s.id === menuSong.value!.id))

function coverStyle(song: Song) {
  return song.coverUrl ? { backgroundImage: `url("${song.coverUrl}")` } : {}
}
function initial(song: Song) { return (song.title || '♪').slice(0, 1) }
function pad(n: number) { return String(n).padStart(2, '0') }

onMounted(() => {
  if (wallTracks.value.length) selected.value = wallTracks.value[0]
})
</script>

<template>
  <div class="app" :class="[`pack-${stylePack}`, `view-${view}`]"
    @touchstart.passive="onTouchStart" @touchend.passive="onTouchEnd" @click.capture="onClickCapture">
    <!-- 背景层：随风格包与焦点封面走 -->
    <video v-if="stylePack === 'wallpaper'" class="bg bg-video" :src="defaultWallpaperMobile" autoplay muted loop playsinline /><div v-else class="bg" :style="selected ? coverStyle(selected) : {}" />
    <div class="bg-veil" />
    <div v-if="stylePack === 'stardust'" class="stars" aria-hidden="true"><i v-for="n in 26" :key="n" :style="{ left: `${(n * 37) % 100}%`, top: `${(n * 53) % 72}%`, opacity: 0.25 + (n % 5) * 0.14 }" /></div>

    <!-- 拾音灯边缘光：播放时四边随强调色呼吸（今晚抖音学习融入，不占布局） -->
    <div v-if="playing" class="edge-glow" aria-hidden="true" />

    <!-- ===== 灵动岛：顶部黑色胶囊 =====
         无歌时是纯黑小胶囊（点开抽屉）；播放时展开封面+歌名+波形（点开播放页）；
         播放页里收成紧凑形态。长按出歌曲菜单。 -->
    <button class="island" :class="{ expanded: current && view === 'home', compact: current && view === 'now' }"
      aria-label="灵动岛"
      @click="current ? (view = view === 'home' ? 'now' : 'home') : (panel = 'drawer')"
      @touchstart.passive="pressStart($event, current)" @touchmove.passive="pressMove" @touchend.passive="pressEnd"
      @mousedown="pressStart($event, current)" @mouseup="pressEnd" @mouseleave="pressEnd">
      <template v-if="current">
        <span class="island-cover" :style="coverStyle(current)" />
        <span v-if="view === 'home'" class="island-title">{{ current.title }}</span>
        <span class="island-wave" :class="{ on: playing }" aria-hidden="true"><i /><i /><i /><i /><i /></span>
      </template>
      <span v-else class="island-dot" aria-hidden="true" />
    </button>

    <!-- ===== 主页：一个焦点 ===== -->
    <main v-show="view === 'home'" class="home">
      <header class="toprow">
        <button class="wordmark" @click="panel = 'drawer'">Xmusic</button>
        <button class="pack-name" @click="panel = 'styles'">{{ packName }} ⌄</button>
      </header>

      <div v-if="!wallTracks.length" class="empty">
        <p class="empty-kicker">XMUSIC</p>
        <h1>雾里还没有歌</h1>
        <p class="empty-sub">导入 QQ / 网易云歌单，<br />或搜索原唱加入收藏。</p>
        <div class="empty-actions">
          <button class="cta" @click="panel = 'import'">导入歌单</button>
          <button class="cta ghost" @click="panel = 'search'">搜索歌曲</button>
        </div>
      </div>

      <section v-else-if="selected" class="hero" :key="stylePack + selected.id">
        <!-- 邻居封面只在边缘探头，点按换焦点 -->
        <button v-if="peekPrev && (stylePack === 'slant' || stylePack === 'free')" class="peek peek-l" aria-label="上一首"
          :style="coverStyle(peekPrev)" @click="selected = peekPrev" />
        <button v-if="peekNext && (stylePack === 'slant' || stylePack === 'free')" class="peek peek-r" aria-label="下一首"
          :style="coverStyle(peekNext)" @click="selected = peekNext" />

        <template v-if="stylePack === 'slant'">
          <p class="hero-index">{{ pad(selectedIdx + 1) }} <span>/ {{ pad(wallTracks.length) }}</span></p>
          <div class="hero-cover slant-cover" :style="coverStyle(selected)" role="button" aria-label="播放"
            @click="tapHero"
            @touchstart.passive="pressStart($event, selected)" @touchmove.passive="pressMove" @touchend.passive="pressEnd"
            @mousedown="pressStart($event, selected)" @mouseup="pressEnd" @mouseleave="pressEnd">
            <span v-if="!selected.coverUrl" class="cover-initial">{{ initial(selected) }}</span>
          </div>
          <h1 class="hero-title slant-title">{{ selected.title }}</h1>
          <p class="hero-artist slant-artist">{{ selected.artist }}</p>
        </template>

        <template v-else-if="stylePack === 'misthand'">
          <p class="mist-vertical">{{ selected.artist }}</p>
          <div class="hero-cover mist-cover" :style="coverStyle(selected)" role="button" aria-label="播放"
            @click="tapHero"
            @touchstart.passive="pressStart($event, selected)" @touchmove.passive="pressMove" @touchend.passive="pressEnd"
            @mousedown="pressStart($event, selected)" @mouseup="pressEnd" @mouseleave="pressEnd">
            <span v-if="!selected.coverUrl" class="cover-initial">{{ initial(selected) }}</span>
          </div>
          <h1 class="hero-title mist-title">{{ selected.title }}</h1>
          <p class="mist-hand">{{ current?.id === selected.id && currentLine ? currentLine.text : '雾里写字，歌在慢慢散开' }}</p>
        </template>

        <template v-else-if="stylePack === 'stardust'">
          <div class="star-diamond" aria-hidden="true" />
          <p class="hero-index star-index">{{ pad(selectedIdx + 1) }} <span>/ {{ pad(wallTracks.length) }}</span></p>
          <div class="hero-cover star-cover" :style="coverStyle(selected)" role="button" aria-label="播放"
            @click="tapHero"
            @touchstart.passive="pressStart($event, selected)" @touchmove.passive="pressMove" @touchend.passive="pressEnd"
            @mousedown="pressStart($event, selected)" @mouseup="pressEnd" @mouseleave="pressEnd">
            <span v-if="!selected.coverUrl" class="cover-initial">{{ initial(selected) }}</span>
            <span class="anchors" aria-hidden="true"><i /><i /><i /><i /></span>
          </div>
          <h1 class="hero-title star-title">{{ selected.title }}</h1>
          <p class="hero-artist star-artist">{{ selected.artist }}</p>
        </template>

        <template v-else-if="stylePack === 'wallpaper'">
          <div class="wp-clock"><span>XMUSIC</span><b>{{ clockText }}</b></div>
          <div class="wp-center" role="button" aria-label="播放" @click="tapHero"
            @touchstart.passive="pressStart($event, selected)" @touchmove.passive="pressMove" @touchend.passive="pressEnd"
            @mousedown="pressStart($event, selected)" @mouseup="pressEnd" @mouseleave="pressEnd">
            <p class="wp-lyric">{{ current?.id === selected.id && currentLine ? currentLine.text : selected.title }}</p>
            <p class="wp-sub">{{ selected.title }} · {{ selected.artist }}</p>
          </div>
        </template>

        <template v-else>
          <p class="hero-index">{{ pad(selectedIdx + 1) }} <span>/ {{ pad(wallTracks.length) }}</span></p>
          <div class="free-stage">
            <div class="hero-cover free-cover" :style="coverStyle(selected)" role="button" aria-label="播放"
              @click="tapHero"
              @touchstart.passive="pressStart($event, selected)" @touchmove.passive="pressMove" @touchend.passive="pressEnd"
              @mousedown="pressStart($event, selected)" @mouseup="pressEnd" @mouseleave="pressEnd">
              <span v-if="!selected.coverUrl" class="cover-initial">{{ initial(selected) }}</span>
            </div>
            <div class="free-reflect" :style="coverStyle(selected)" aria-hidden="true" />
          </div>
          <h1 class="hero-title free-title">{{ selected.title }}</h1>
          <p class="hero-artist">{{ selected.artist }}</p>
          <p v-if="current?.id === selected.id && currentLine" class="free-lyric">{{ currentLine.text }}</p>
        </template>
      </section>

      <p v-if="wallTracks.length" class="hint-line">左右滑切歌 · 上滑播放页 · 长按菜单</p>
    </main>

    <!-- ===== 播放页：一句歌词 ===== -->
    <main v-show="view === 'now'" class="now">
      <button v-if="stylePack === 'free'" class="lyric-mode-btn"
        @click="lyricMode = lyricMode === 'framed' ? 'glow' : 'framed'">
        {{ lyricMode === 'framed' ? '取景框' : '辉光' }}
      </button>
      <div v-if="current" class="stage" :key="stylePack"
        @touchstart.passive="pressStart($event, current)" @touchmove.passive="pressMove" @touchend.passive="pressEnd"
        @mousedown="pressStart($event, current)" @mouseup="pressEnd" @mouseleave="pressEnd">
        <div v-if="stylePack === 'stardust'" class="star-diamond now-diamond" aria-hidden="true" />
        <p v-if="stylePack === 'wallpaper'" class="now-clock">{{ clockText }}</p>
        <p v-if="stylePack === 'misthand'" class="mist-vertical now-vertical">{{ current.artist }}</p>

        <template v-if="stylePack === 'slant'">
          <p class="stage-dim">{{ prevLine?.text ?? '' }}</p>
          <div class="split" :key="currentLineIndex">
            <span v-for="(t, i) in splitTokens" :key="i" class="split-token"
              :class="{ key: i === Math.floor(splitTokens.length / 2) }"
              :style="{ transform: `rotate(${i % 2 ? 3 : -4}deg) translateY(${(i % 3) * 8}px)`, animationDelay: `${i * 45}ms` }">{{ t }}</span>
          </div>
          <p class="stage-dim">{{ nextLine?.text ?? '' }}</p>
        </template>
        <template v-else-if="stylePack === 'free' && lyricMode === 'framed'">
          <p class="stage-dim">{{ prevLine?.text ?? '' }}</p>
          <div class="frame-current" :key="currentLineIndex">
            <span v-for="(ch, i) in (currentLine?.text ?? current.title)" :key="i" class="frame-ch"
              :style="{ animationDelay: `${i * 40}ms` }">{{ ch }}</span>
          </div>
          <p v-if="currentLine?.translation" class="stage-trans">{{ currentLine.translation }}</p>
          <p class="stage-dim">{{ nextLine?.text ?? '' }}</p>
        </template>
        <template v-else>
          <p class="stage-dim">{{ prevLine?.text ?? '' }}</p>
          <p class="stage-current" :key="currentLineIndex">{{ currentLine?.text ?? current.title }}</p>
          <p v-if="currentLine?.translation" class="stage-trans">{{ currentLine.translation }}</p>
          <p class="stage-dim">{{ nextLine?.text ?? '' }}</p>
        </template>
        <p v-if="!lyrics.length" class="stage-nolyric">{{ current.title }} · {{ current.artist }}</p>
      </div>
      <div v-else class="stage"><p class="stage-nolyric">先选一首歌</p></div>
    </main>

    <!-- ===== 底部唯一控件：一条玻璃胶囊（主页/播放页形态互变） ===== -->
    <Transition name="capsule">
      <div v-if="capsuleSong" class="capsule" :class="{ tall: view === 'now' }"
        @touchstart.passive="pressStart($event, capsuleSong)" @touchmove.passive="pressMove" @touchend.passive="pressEnd"
        @mousedown="pressStart($event, capsuleSong)" @mouseup="pressEnd" @mouseleave="pressEnd">
        <template v-if="view === 'home'">
          <button class="capsule-main" @click="current ? (view = 'now') : tapHero()">
            <span class="capsule-cover" :class="{ spin: playing }" :style="coverStyle(capsuleSong)" />
            <span class="capsule-meta">
              <span class="capsule-label">{{ capsuleLabel }}</span>
              <span class="capsule-title">{{ capsuleSong.title }} · {{ capsuleSong.artist }}</span>
            </span>
          </button>
          <button class="capsule-play" aria-label="播放/暂停" @click.stop="togglePlay">
            {{ loadingTrack ? '…' : playing ? '❚❚' : '▶' }}
          </button>
        </template>
        <template v-else-if="current">
          <div class="capsule-now-head">
            <span class="capsule-now-title">{{ current.title }}<small> · {{ current.artist }}</small></span>
            <span class="capsule-now-btns">
              <button class="mode-btn" @click="panel = 'stems'">{{ stemLabel }}</button>
              <button class="mode-btn" :title="PLAY_MODE_LABELS[playMode]" @click="cyclePlayMode">
                {{ PLAY_MODE_ICONS[playMode] }} {{ PLAY_MODE_LABELS[playMode].slice(0, 2) }}
              </button>
            </span>
          </div>
          <div class="seek-row">
            <span>{{ fmt(progress) }}</span>
            <input class="seek" type="range" min="0" :max="duration || 0" step="0.1" :value="progress" @input="seek" />
            <span>{{ fmt(duration) }}</span>
          </div>
          <div class="capsule-btns">
            <button aria-label="上一首" @click="prev">⏮</button>
            <button class="capsule-play big" aria-label="播放/暂停" @click="togglePlay">
              {{ loadingTrack ? '…' : playing ? '❚❚' : '▶' }}
            </button>
            <button aria-label="下一首" @click="next()">⏭</button>
          </div>
        </template>
      </div>
    </Transition>

    <!-- ===== 抽屉 / 面板：所有次级功能收在这里 ===== -->
    <Transition name="sheet">
      <div v-if="panel" class="sheet-mask" @click.self="panel = ''">
        <section class="sheet" :class="{ tall: panel === 'playlists' || panel === 'search' }">
          <div class="sheet-grab" aria-hidden="true" />
          <div class="sheet-head">
            <span>{{ { drawer: '我的音乐', styles: '风格包', playlists: '歌单', search: '搜索原唱', import: '导入歌单', settings: '设置', songmenu: '歌曲', stems: '人声 / 伴奏' }[panel] }}</span>
            <button class="icon-btn" @click="panel = ''">✕</button>
          </div>

          <!-- 抽屉 -->
          <template v-if="panel === 'drawer'">
            <div class="chips">
              <button v-for="p in playlists" :key="p.id" class="chip"
                :class="{ active: p.id === activePlaylist?.id }"
                @click="activePlaylistId = p.id">{{ p.name }}</button>
              <button class="chip dashed" @click="createPlaylist">＋ 新建歌单</button>
            </div>
            <p v-if="activePlaylist" class="sheet-sub">{{ activePlaylist.name }} · {{ activePlaylist.tracks.length }} 首</p>
            <div class="drawer-grid">
              <button @click="panel = 'search'"><b>⌕</b><span>搜索原唱</span></button>
              <button @click="panel = 'import'"><b>＋</b><span>导入歌单</span></button>
              <button @click="loadDaily"><b>◐</b><span>{{ dailyLoading ? '拉取中…' : '每日推荐' }}</span></button>
              <button @click="panel = 'playlists'"><b>☰</b><span>歌单列表</span></button>
              <button @click="panel = 'styles'"><b>✦</b><span>风格包</span></button>
              <button @click="cyclePlayMode"><b>{{ PLAY_MODE_ICONS[playMode] }}</b><span>{{ PLAY_MODE_LABELS[playMode] }}</span></button>
              <button v-if="capsuleSong" @click="addSongToPlaylist(capsuleSong)"><b>♡</b><span>当前入歌单</span></button>
              <button @click="panel = 'stems'"><b>◍</b><span>人声/伴奏 · {{ stemLabel }}</span></button>
              <button @click="panel = 'settings'"><b>⚙</b><span>会员 Cookie</span></button>
            </div>
            <p class="hint">手势：左右滑切歌 · 上滑进播放页 · 下滑返回 · 长按封面/胶囊出歌曲菜单。</p>
          </template>

          <!-- 风格包：整套切换 -->
          <template v-else-if="panel === 'styles'">
            <button v-for="p in STYLE_PACKS" :key="p.id" class="style-card" :class="{ on: p.id === stylePack }"
              @click="setStylePack(p.id); panel = ''">
              <span class="style-thumb" :class="`thumb-${p.id}`" :style="selected ? coverStyle(selected) : {}" />
              <span class="style-meta"><b>{{ p.name }}</b><small>{{ p.hint }}</small></span>
              <span v-if="p.id === stylePack" class="style-check">✓</span>
            </button>
            <button class="cta wide ghost-cta" @click="randomStylePack(); panel = ''">⚄ 随机换一套</button>
            <p class="hint">一套风格同时决定主界面与播放界面，一键整套切换；不满意就随机换一套。</p>
          </template>

          <!-- 歌单列表 -->
          <template v-else-if="panel === 'playlists'">
            <div v-for="p in playlists" :key="p.id" class="pl-row" :class="{ active: p.id === activePlaylist?.id }">
              <button class="pl-main" @click="activePlaylistId = p.id">
                <span class="pl-cover" :style="p.coverUrl ? { backgroundImage: `url(&quot;${p.coverUrl}&quot;)` } : {}" />
                <span class="pl-meta"><b>{{ p.name }}</b><small>{{ p.tracks.length }} 首</small></span>
              </button>
              <button class="mini-cta ghost" @click="renamePlaylist(p.id, p.name)">改名</button>
              <button class="mini-cta ghost" @click="deletePlaylist(p.id, p.name)">删除</button>
            </div>
            <button class="cta wide ghost-cta" @click="createPlaylist">＋ 新建歌单</button>
            <p class="sheet-sub" v-if="activePlaylist">「{{ activePlaylist.name }}」曲目 · 点按播放，长按更多</p>
            <div class="track-list">
              <button v-for="(song, i) in wallTracks" :key="song.id + i" class="track-row"
                :class="{ on: current?.id === song.id }"
                @click="playSong(song, wallTracks); panel = ''"
                @touchstart.passive="pressStart($event, song)" @touchmove.passive="pressMove" @touchend.passive="pressEnd"
                @mousedown="pressStart($event, song)" @mouseup="pressEnd" @mouseleave="pressEnd">
                <span class="track-idx">{{ pad(i + 1) }}</span>
                <span class="track-cover" :style="coverStyle(song)" />
                <span class="track-meta"><b>{{ song.title }}</b><small>{{ song.artist }}</small></span>
                <span v-if="current?.id === song.id && playing" class="track-bars"><i /><i /><i /></span>
              </button>
            </div>
          </template>

          <!-- 搜索 -->
          <template v-else-if="panel === 'search'">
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
                <button class="mini-cta ghost" @click="addSongToPlaylist(song)">＋歌单</button>
              </div>
            </div>
          </template>

          <!-- 导入 -->
          <template v-else-if="panel === 'import'">
            <div class="seg">
              <button :class="{ active: importHint === 'qq' }" @click="importHint = 'qq'">QQ音乐</button>
              <button :class="{ active: importHint === 'netease' }" @click="importHint = 'netease'">网易云</button>
            </div>
            <textarea v-model="importText" class="field area" rows="3"
              placeholder="粘贴歌单链接或分享文案，如 https://y.qq.com/n/ryqq/playlist/8111112269" />
            <button class="cta wide" :disabled="importing" @click="doImport">
              {{ importing ? '导入中…' : '导入歌单' }}
            </button>
            <p class="hint">支持 QQ / 网易云歌单链接与纯数字 ID（选好平台）。私有歌单需先粘贴对应平台 Cookie。</p>
          </template>

          <!-- 设置 Cookie -->
          <template v-else-if="panel === 'settings'">
            <label class="label">QQ 音乐 Cookie（本人会员，VIP 曲播放用）</label>
            <textarea v-model="cookies.qq" class="field area" rows="3"
              placeholder="uin=o123456; qm_keyst=…; qqmusic_key=…" />
            <label class="label">网易云 Cookie（本人会员 / 每日推荐用）</label>
            <textarea v-model="cookies.netease" class="field area" rows="3"
              placeholder="MUSIC_U=…; __csrf=…" />
            <p class="hint">
              手机上扫自己的登录码不方便，移动版用粘贴 Cookie：电脑浏览器登录
              y.qq.com / music.163.com 后从开发者工具复制。Cookie 只存在本机，不上传。
            </p>
            <button class="cta wide" @click="panel = ''; showToast('已保存')">保存</button>
          </template>

          <!-- 人声 / 伴奏分离 -->
          <template v-else-if="panel === 'stems'">
            <div class="stem-presets">
              <button :class="{ on: stemBalance === -100 }" @click="setStemBalance(-100)">纯伴奏</button>
              <button :class="{ on: stemBalance === 0 }" @click="setStemBalance(0)">原曲</button>
              <button :class="{ on: stemBalance === 100 }" @click="setStemBalance(100)">纯人声</button>
            </div>
            <div class="stem-row">
              <span>伴奏</span>
              <input class="seek stem-seek" type="range" min="-100" max="100" step="1"
                :value="stemBalance" @input="setStemBalance(Number(($event.target as HTMLInputElement).value))" />
              <span>人声</span>
            </div>
            <p class="stem-now">当前：{{ stemLabel }}</p>
            <p class="hint">拖动自由控制人声与伴奏比例：往左去人声只留伴奏，往右去伴奏只留人声，中间为原曲。手机版为即时声道分离，个别音源不支持时会自动恢复原曲。</p>
          </template>

          <!-- 长按歌曲菜单 -->
          <template v-else-if="panel === 'songmenu' && menuSong">
            <div class="menu-head">
              <span class="result-cover big" :style="coverStyle(menuSong)" />
              <span class="result-meta">
                <span class="result-title">{{ menuSong.title }}</span>
                <span class="result-sub">{{ menuSong.artist }} · {{ menuSong.album }}</span>
              </span>
            </div>
            <div class="menu-list">
              <button @click="current?.id === menuSong.id ? togglePlay() : playSong(menuSong, wallTracks); panel = ''">
                {{ current?.id === menuSong.id && playing ? '暂停' : '播放这首' }}</button>
              <button @click="view = 'now'; panel = ''">进入播放页</button>
              <button @click="addSongToPlaylist(menuSong)">加入歌单…</button>
              <button @click="addToLibrary(menuSong)">加入我的收藏</button>
              <button v-if="menuSongInActive && activePlaylist"
                @click="removeSongFromPlaylist(activePlaylist.id, menuSong.id); panel = ''">从当前歌单移除</button>
              <button @click="cyclePlayMode">播放方式 · {{ PLAY_MODE_LABELS[playMode] }}</button>
              <button @click="panel = 'stems'">人声 / 伴奏 · {{ stemLabel }}</button>
              <button @click="panel = 'styles'">换风格包 · {{ packName }}</button>
              <button @click="panel = 'settings'">会员 Cookie 设置</button>
            </div>
          </template>
        </section>
      </div>
    </Transition>

    <Transition name="toast"><div v-if="packFlash" class="toast pack-toast">风格包 · {{ packFlash }}</div></Transition>
    <Transition name="toast"><div v-if="toast" class="toast">{{ toast }}</div></Transition>
  </div>
</template>

<style scoped>
/* ================= 2.0 减法骨架 ================= */
.app {
  --ink: #f4f6fa; --sub: rgba(244,246,250,.58); --accent: #f0a6d8;
  --serif: Georgia, 'Songti SC', 'STSong', serif;
  position: relative; height: 100%; overflow: hidden; color: var(--ink);
  transition: color .6s var(--ease);
}
.bg {
  position: absolute; inset: -70px; background-size: cover; background-position: center;
  filter: blur(64px) saturate(1.25); opacity: .5;
  transition: background-image .9s var(--ease), opacity .9s var(--ease), filter .9s var(--ease);
}
.bg-veil { position: absolute; inset: 0; transition: background .9s var(--ease);
  background: linear-gradient(180deg, rgba(10,13,19,.5), rgba(10,13,19,.86) 58%, #0a0d13); }
.home, .now { position: relative; height: 100%; display: flex; flex-direction: column; }

/* ---- 灵动岛 ---- */
.island {
  position: absolute; top: calc(env(safe-area-inset-top) + 12px); left: 50%;
  transform: translateX(-50%); z-index: 30;
  width: 122px; height: 36px; border-radius: 999px; background: #000;
  display: flex; align-items: center; justify-content: center; gap: 10px;
  padding: 0 14px; overflow: hidden;
  box-shadow: 0 10px 34px rgba(0,0,0,.45), inset 0 0 0 1px rgba(255,255,255,.07);
  transition: width .65s cubic-bezier(.3,1.35,.4,1), height .65s cubic-bezier(.3,1.35,.4,1);
}
.island.expanded { width: min(72vw, 302px); height: 44px; justify-content: space-between; }
.island.compact { width: 158px; height: 40px; justify-content: space-between; }
.island-dot { width: 9px; height: 9px; border-radius: 50%; background: #1c2330; box-shadow: inset 0 0 3px #3d5a8a; margin-left: auto; }
.island-cover { width: 30px; height: 30px; border-radius: 9px; flex: none;
  background-size: cover; background-position: center; background-color: #232b3a;
  animation: islandIn .55s var(--ease) both; }
.island-title { flex: 1; text-align: left; font-size: 14px; font-weight: 600; color: #fff;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; animation: islandIn .55s var(--ease) both; }
@keyframes islandIn { from { opacity: 0; transform: scale(.6); } }
.island-wave { display: flex; align-items: center; gap: 2.5px; height: 18px; flex: none; }
.island-wave i { width: 3px; height: 5px; border-radius: 2px; background: var(--accent); transition: height .4s var(--ease); }
.island-wave.on i { animation: wave 1.05s ease-in-out infinite; }
.island-wave.on i:nth-child(2) { animation-delay: .14s; }
.island-wave.on i:nth-child(3) { animation-delay: .28s; }
.island-wave.on i:nth-child(4) { animation-delay: .42s; }
.island-wave.on i:nth-child(5) { animation-delay: .56s; }
@keyframes wave { 0%,100% { height: 5px; } 50% { height: 17px; } }

/* ---- 主页骨架：顶部两枚小字，中间一个焦点，底部一条胶囊 ---- */
.toprow {
  display: flex; justify-content: space-between; align-items: center;
  padding: calc(env(safe-area-inset-top) + 62px) 24px 0; position: relative; z-index: 5;
}
.wordmark { font-size: 15px; font-weight: 700; letter-spacing: .14em; color: var(--ink); padding: 6px 2px; }
.pack-name { font-size: 12.5px; letter-spacing: .22em; color: var(--sub); padding: 6px 2px; }
.hero {
  flex: 1; position: relative; display: flex; flex-direction: column;
  align-items: center; justify-content: center; padding: 0 24px 14px;
  animation: heroIn .8s var(--ease);
}
@keyframes heroIn { from { opacity: 0; transform: scale(1.035); filter: blur(12px); } }
.hero-index { font-family: ui-monospace, Menlo, monospace; font-size: 12px; letter-spacing: .3em;
  color: var(--sub); margin: 0 0 22px; }
.hero-index span { opacity: .55; }
.hero-cover {
  position: relative; background-size: cover; background-position: center; background-color: #1c2330;
  display: grid; place-items: center; cursor: pointer;
  transition: transform .6s var(--ease);
}
.hero-cover:active { transform: scale(.975); }
.cover-initial { font-size: 84px; color: rgba(255,255,255,.45); }
.hero-title { margin: 30px 0 0; font-size: clamp(34px, 9.5vw, 46px); font-weight: 800;
  line-height: 1.12; text-align: center; max-width: 88vw; }
.hero-artist { margin: 10px 0 0; font-size: 14px; letter-spacing: .18em; color: var(--sub); text-align: center; }
.peek {
  position: absolute; top: 40%; width: 40px; height: 168px; z-index: 1; padding: 0;
  background-size: cover; background-position: center; background-color: #1c2330;
  opacity: .5; filter: brightness(.72) saturate(.85);
  transition: opacity .5s var(--ease), transform .5s var(--ease);
}
.peek:active { opacity: .9; }
.peek-l { left: 0; transform: translateX(-46%); border-radius: 0 14px 14px 0; }
.peek-r { right: 0; transform: translateX(46%); border-radius: 14px 0 0 14px; }
.hint-line { position: relative; z-index: 5; text-align: center; margin: 0;
  padding: 0 0 calc(env(safe-area-inset-bottom) + 96px);
  font-size: 10.5px; letter-spacing: .3em; color: var(--sub); opacity: .75; }

.empty { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center;
  text-align: center; padding: 0 36px 90px; }
.empty-kicker { letter-spacing: .55em; font-size: 11px; color: var(--sub); margin: 0 0 18px; }
.empty h1 { font-family: var(--serif); font-size: 38px; font-weight: 500; margin: 0; }
.empty-sub { color: var(--sub); line-height: 1.8; margin: 16px 0 30px; }
.empty-actions { display: flex; gap: 12px; }

/* ---- 雾中展柜 free ---- */
.free-stage { position: relative; }
.free-cover { width: min(78vw, 316px); aspect-ratio: 1; border-radius: 6px;
  border: 1.5px solid rgba(240,166,216,.85);
  box-shadow: 0 34px 90px rgba(0,0,0,.7), 0 0 44px rgba(232,121,198,.28); }
.free-reflect { display: none; }
.free-title { margin-top: 34px; }
.free-lyric { margin: 14px 0 0; font-size: 15.5px; font-weight: 600; color: var(--accent);
  text-align: center; max-width: 84vw; line-height: 1.5; }

/* ---- 斜切墙 slant ---- */
.pack-slant { --accent: #ffffff; }
.pack-slant .bg { opacity: .34; }
.pack-slant .bg-veil { background: linear-gradient(180deg, rgba(5,7,11,.66), rgba(5,7,11,.94) 62%, #05070b); }
.pack-slant .hero { align-items: flex-start; padding-left: 30px; }
.pack-slant .hero-index { margin-bottom: 18px; }
.slant-cover { width: min(82vw, 330px); aspect-ratio: 1;
  clip-path: polygon(0 0, 100% 0, 88% 100%, 0 100%);
  box-shadow: 0 34px 90px rgba(0,0,0,.75); }
.slant-title { text-align: left; font-style: italic; font-weight: 900; letter-spacing: -.01em;
  font-size: clamp(44px, 13vw, 62px); transform: skewX(-7deg) rotate(-2deg);
  margin-top: -26px; margin-left: 6px; position: relative; z-index: 2;
  text-shadow: 0 14px 44px rgba(0,0,0,.85); }
.slant-artist { text-align: left; margin-left: 12px; letter-spacing: .3em; }
.pack-slant .peek { clip-path: polygon(0 0, 100% 6%, 100% 100%, 0 94%); border-radius: 0; height: 210px; top: 34%; }

/* ---- 雾面手写 misthand（浅雾） ---- */
.pack-misthand { --ink: #191a1e; --sub: rgba(25,26,30,.55); --accent: #191a1e; }
.pack-misthand .bg { filter: grayscale(1) blur(70px) brightness(1.5); opacity: .55; }
.pack-misthand .bg-veil { background: linear-gradient(180deg, rgba(238,238,236,.72), rgba(226,227,224,.94) 60%, #e2e3e0); }
.mist-vertical { position: absolute; right: 22px; top: 12%; margin: 0; writing-mode: vertical-rl;
  font-family: var(--serif); font-size: 19px; letter-spacing: .3em; color: var(--sub); text-orientation: upright;
  max-height: 46vh; overflow: hidden; }
.mist-cover { width: min(70vw, 286px); aspect-ratio: 1; transform: rotate(-2deg);
  border: 10px solid #fbfbfa; filter: grayscale(.88);
  box-shadow: 0 44px 90px rgba(30,30,34,.34); }
.mist-cover:active { transform: rotate(-2deg) scale(.975); }
.mist-title { font-family: var(--serif); font-weight: 500; letter-spacing: .06em; }
.mist-hand { font-family: var(--serif); font-style: italic; font-size: 16px; color: var(--sub);
  margin: 14px 0 0; text-align: center; max-width: 80vw; line-height: 1.65; }
.pack-misthand .peek { filter: grayscale(1) brightness(.92); opacity: .55; height: 120px; }

/* ---- 星尘选框 stardust ---- */
.pack-stardust { --accent: #aebfff; }
.pack-stardust .bg { opacity: .3; filter: blur(70px) saturate(1.5) hue-rotate(18deg); }
.pack-stardust .bg-veil { background: radial-gradient(110% 78% at 50% 38%, rgba(27,44,85,.66), rgba(5,9,20,.97) 76%); }
.stars { position: absolute; inset: 0; pointer-events: none; }
.stars i { position: absolute; width: 2.5px; height: 2.5px; border-radius: 50%; background: #dfe8ff; }
.star-diamond { position: absolute; left: 50%; top: 44%; width: min(82vw, 336px); aspect-ratio: 1;
  border: 1px solid rgba(190,205,255,.4); transform: translate(-50%,-50%) rotate(45deg); pointer-events: none; }
.star-index { position: relative; z-index: 2; }
.star-cover { width: min(66vw, 270px); aspect-ratio: 1; z-index: 2;
  border: 1px solid rgba(223,232,255,.75);
  box-shadow: 0 0 0 7px rgba(10,18,40,.35), 0 0 58px rgba(120,150,255,.45), 0 34px 80px rgba(0,0,0,.65); }
.anchors i { position: absolute; width: 10px; height: 10px; background: #fff; border: 1.5px solid #7d9bff; z-index: 3; }
.anchors i:nth-child(1) { left: -6px; top: -6px; } .anchors i:nth-child(2) { right: -6px; top: -6px; }
.anchors i:nth-child(3) { right: -6px; bottom: -6px; } .anchors i:nth-child(4) { left: -6px; bottom: -6px; }
.star-title { font-weight: 300; letter-spacing: .34em; text-indent: .34em; font-size: clamp(28px, 8vw, 38px); }
.star-artist { letter-spacing: .4em; text-indent: .4em; }
.pack-stardust .peek { width: 52px; height: 52px; top: 42%; border: 1px solid rgba(190,205,255,.4); }

/* ---- 壁纸画布 wallpaper（全屏封面=壁纸） ---- */
.pack-wallpaper { --accent: #ffffff; }
.bg-video { width:100%; height:100%; object-fit:cover; }
.pack-wallpaper .bg { inset: 0; filter: brightness(.96) saturate(1.05); opacity: 1;
  background-size: 124% auto; background-position: 50% 0; background-repeat: no-repeat; }
.pack-wallpaper .toprow { text-shadow: 0 2px 16px rgba(0,0,0,.8); }
.pack-wallpaper .bg-veil { background: linear-gradient(180deg, rgba(0,0,0,.42), transparent 24%, rgba(5,6,10,.6) 44%, rgba(5,6,10,.98) 60%, #05060a); }
.pack-wallpaper .hero { justify-content: flex-start; padding-top: 4vh; }
.wp-clock { text-align: center; text-shadow: 0 4px 34px rgba(0,0,0,.75); display: flex; flex-direction: column; }
.wp-clock span { letter-spacing: .55em; text-indent: .55em; font-size: 11px; color: rgba(255,255,255,.85); }
.wp-clock b { font-size: 84px; font-weight: 200; line-height: 1.08; }
.wp-center { margin-top: auto; margin-bottom: 15vh; text-align: center; cursor: pointer; padding: 10px 16px; }
.wp-lyric { font-family: var(--serif); font-size: clamp(27px, 7.6vw, 36px); line-height: 1.45; margin: 0;
  text-shadow: 0 4px 36px rgba(0,0,0,.9); }
.wp-sub { margin: 14px 0 0; font-size: 13px; letter-spacing: .26em; color: rgba(255,255,255,.78);
  text-shadow: 0 2px 18px rgba(0,0,0,.9); }

/* ---- 播放页：一句歌词 ---- */
.now { padding-bottom: calc(env(safe-area-inset-bottom) + 168px); }
.lyric-mode-btn { position: absolute; top: calc(env(safe-area-inset-top) + 66px); right: 22px; z-index: 5;
  font-size: 12px; letter-spacing: .24em; color: var(--sub); padding: 8px 4px; }
.stage { position: relative; flex: 1; display: flex; flex-direction: column; justify-content: center;
  padding: calc(env(safe-area-inset-top) + 84px) 9vw 0; gap: 26px; }
.stage-dim { margin: 0; font-size: 16px; line-height: 1.55; color: var(--sub); opacity: .62;
  min-height: 25px; filter: blur(.4px); }
.stage-current { margin: 0; font-size: clamp(33px, 9.4vw, 46px); font-weight: 800; line-height: 1.34;
  animation: lineIn .65s var(--ease) both; }
.stage-trans { margin: -8px 0 0; font-size: 15px; color: var(--sub); }
.stage-nolyric { color: var(--sub); font-size: 16px; letter-spacing: .1em; }
@keyframes lineIn { from { opacity: 0; transform: translateY(18px); filter: blur(8px); } }

.pack-slant .stage { padding-left: 8vw; }
.split { display: flex; flex-wrap: wrap; gap: 6px 14px; align-items: baseline; }
.split-token { font-size: clamp(25px, 7.4vw, 36px); font-weight: 800; font-style: italic;
  color: rgba(255,255,255,.5); animation: lineIn .55s var(--ease) both; }
.split-token.key { font-size: clamp(56px, 16.5vw, 84px); color: #fff; line-height: 1.05;
  text-shadow: 0 0 38px rgba(255,255,255,.7); }

.pack-misthand .stage-current { font-family: var(--serif); font-style: italic; font-weight: 500; }
.now-vertical { top: 16%; }
.pack-stardust .stage { text-align: center; align-items: center; }
.pack-stardust .stage-current { font-weight: 300; letter-spacing: .14em;
  text-shadow: 0 0 26px rgba(150,175,255,.85), 0 0 60px rgba(120,150,255,.45); }
.now-diamond { top: 46%; }
.pack-wallpaper .stage { text-align: center; align-items: center; }
.pack-wallpaper .stage-current { font-family: var(--serif); font-weight: 500;
  text-shadow: 0 4px 38px rgba(0,0,0,.92); }
.pack-wallpaper .stage-dim { color: rgba(255,255,255,.72); text-shadow: 0 2px 20px rgba(0,0,0,.9); }
.now-clock { position: absolute; top: calc(env(safe-area-inset-top) + 72px); left: 0; right: 0;
  text-align: center; margin: 0; font-size: 44px; font-weight: 200;
  text-shadow: 0 4px 32px rgba(0,0,0,.85); }
.frame-current { display: flex; flex-wrap: wrap; gap: 6px; }
.frame-ch { font-size: clamp(34px, 10vw, 50px); font-weight: 800; line-height: 1.16; padding: 2px 5px;
  border: 1px dashed rgba(240,166,216,.55);
  text-shadow: 2px 0 rgba(255,70,90,.5), -2px 0 rgba(70,160,255,.5), 0 0 26px rgba(255,255,255,.32);
  animation: lineIn .55s var(--ease) both; }
.pack-free .stage-current { text-shadow: 0 0 20px rgba(240,166,216,.8), 0 0 48px rgba(232,121,198,.45); }

/* ---- 底部玻璃胶囊（唯一常驻控件） ---- */
.capsule {
  position: absolute; left: 16px; right: 16px; z-index: 20;
  bottom: calc(env(safe-area-inset-bottom) + 16px);
  min-height: 64px; border-radius: 999px; padding: 8px 10px 8px 8px;
  background: rgba(16,20,28,.52); border: 1px solid rgba(255,255,255,.15);
  backdrop-filter: blur(26px) saturate(1.5); -webkit-backdrop-filter: blur(26px) saturate(1.5);
  box-shadow: 0 22px 56px rgba(0,0,0,.5);
  display: flex; align-items: center; gap: 8px;
  transition: border-radius .55s var(--ease), background .6s var(--ease), padding .55s var(--ease);
}
.capsule.tall { border-radius: 30px; flex-direction: column; align-items: stretch;
  padding: 16px 20px 14px; gap: 8px; }
.pack-misthand .capsule { background: rgba(255,255,255,.52); border-color: rgba(25,26,30,.12);
  box-shadow: 0 22px 56px rgba(30,30,34,.22); }
.capsule-main { flex: 1; display: flex; align-items: center; gap: 12px; text-align: left;
  min-width: 0; padding: 0 4px 0 2px; }
.capsule-cover { width: 46px; height: 46px; border-radius: 50%; flex: none;
  background-size: cover; background-position: center; background-color: #2a3345;
  box-shadow: inset 0 0 0 2px rgba(255,255,255,.22); }
.capsule-cover.spin { animation: spin 10s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
.capsule-meta { flex: 1; display: flex; flex-direction: column; min-width: 0; }
.capsule-label { font-size: 10px; letter-spacing: .24em; color: var(--accent); }
.pack-misthand .capsule-label { color: rgba(25,26,30,.55); }
.capsule-title { font-size: 14.5px; font-weight: 650; color: var(--ink);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-top: 2px; }
.capsule-play { width: 48px; height: 48px; border-radius: 50%; flex: none;
  background: #fff; color: #111; font-size: 15px; display: grid; place-items: center;
  box-shadow: 0 8px 26px rgba(0,0,0,.35); transition: transform .3s var(--ease); }
.capsule-play:active { transform: scale(.92); }
.capsule-play.big { width: 60px; height: 60px; font-size: 18px; }
.pack-free .capsule-play { background: var(--pink, #e879c6); }
.pack-misthand .capsule-play { background: #191a1e; color: #fff; }
.capsule-now-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.capsule-now-title { font-size: 16px; font-weight: 750; color: var(--ink);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.capsule-now-title small { font-weight: 400; color: var(--sub); font-size: 13px; }
.mode-btn { flex: none; font-size: 12px; letter-spacing: .08em; color: var(--sub);
  border: 1px solid rgba(128,136,150,.4); border-radius: 999px; padding: 5px 11px; }
.seek-row { display: flex; align-items: center; gap: 10px; font-size: 11px;
  font-family: ui-monospace, Menlo, monospace; color: var(--sub); }
.seek { flex: 1; accent-color: var(--accent); height: 22px; }
.pack-misthand .seek { accent-color: #191a1e; }
.capsule-btns { display: flex; align-items: center; justify-content: center; gap: 44px; font-size: 21px; color: var(--ink); }
.capsule-btns > button:not(.capsule-play) { padding: 8px; }
.capsule-enter-active, .capsule-leave-active { transition: all .55s var(--ease); }
.capsule-enter-from, .capsule-leave-to { opacity: 0; transform: translateY(28px); }

/* ---- 抽屉 / 面板 ---- */
.sheet-mask { position: absolute; inset: 0; z-index: 40; background: rgba(4,6,10,.55);
  display: flex; align-items: flex-end; }
.sheet { width: 100%; max-height: 82%; overflow-y: auto; color: #eef1f6;
  background: rgba(17,21,30,.94); backdrop-filter: blur(28px); -webkit-backdrop-filter: blur(28px);
  border-radius: 28px 28px 0 0; border-top: 1px solid rgba(255,255,255,.1);
  padding: 10px 20px calc(env(safe-area-inset-bottom) + 26px); }
.sheet.tall { height: 82%; }
.sheet-grab { width: 40px; height: 4.5px; border-radius: 3px; background: rgba(255,255,255,.28);
  margin: 2px auto 14px; }
.sheet-head { display: flex; justify-content: space-between; align-items: center;
  font-size: 19px; font-weight: 800; margin-bottom: 16px; }
.sheet-sub { color: rgba(238,241,246,.55); font-size: 12.5px; letter-spacing: .1em; margin: 14px 0 10px; }
.icon-btn { width: 34px; height: 34px; border-radius: 50%; font-size: 15px;
  background: rgba(255,255,255,.08); display: grid; place-items: center; }
.chips { display: flex; gap: 8px; overflow-x: auto; padding-bottom: 4px; scrollbar-width: none; }
.chip { flex: none; padding: 8px 15px; border-radius: 999px; font-size: 13px;
  background: rgba(255,255,255,.07); color: rgba(238,241,246,.72); max-width: 52vw;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.chip.active { background: #fff; color: #111; font-weight: 700; }
.chip.dashed { border: 1px dashed rgba(255,255,255,.32); background: none; }
.drawer-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-top: 8px; }
.drawer-grid button { display: flex; flex-direction: column; align-items: center; gap: 8px;
  padding: 18px 2px 14px; border-radius: 18px; background: rgba(255,255,255,.055);
  border: 1px solid rgba(255,255,255,.07); transition: background .3s var(--ease); }
.drawer-grid button:active { background: rgba(255,255,255,.14); }
.drawer-grid b { font-size: 20px; font-weight: 500; }
.drawer-grid span { font-size: 11.5px; color: rgba(238,241,246,.72); white-space: nowrap; }

.style-card { display: flex; align-items: center; gap: 15px; width: 100%; text-align: left;
  padding: 12px; border-radius: 20px; margin-bottom: 10px;
  background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.08);
  transition: all .35s var(--ease); }
.style-card.on { border-color: rgba(255,255,255,.75); background: rgba(255,255,255,.1); }
.style-thumb { width: 56px; height: 56px; border-radius: 12px; flex: none;
  background-size: cover; background-position: center; background-color: #232b3a; }
.thumb-slant { clip-path: polygon(0 0, 100% 0, 84% 100%, 0 100%); border-radius: 0; }
.thumb-misthand { filter: grayscale(1); border: 4px solid #fbfbfa; border-radius: 2px; transform: rotate(-2deg); }
.thumb-stardust { border: 1px solid #aebfff; box-shadow: 0 0 18px rgba(120,150,255,.55); border-radius: 2px; }
.thumb-wallpaper { border-radius: 16px; }
.thumb-free { border: 1.5px solid rgba(240,166,216,.9); border-radius: 4px; }
.style-meta { flex: 1; display: flex; flex-direction: column; gap: 3px; }
.style-meta b { font-size: 16px; }
.style-meta small { color: rgba(238,241,246,.55); font-size: 12px; }
.style-check { font-size: 17px; padding-right: 6px; }

.pl-row { display: flex; align-items: center; gap: 9px; padding: 9px 0;
  border-bottom: 1px solid rgba(255,255,255,.06); }
.pl-main { flex: 1; display: flex; align-items: center; gap: 12px; text-align: left; min-width: 0; }
.pl-cover { width: 46px; height: 46px; border-radius: 10px; flex: none;
  background-size: cover; background-position: center; background-color: #2a3345; }
.pl-meta { display: flex; flex-direction: column; min-width: 0; }
.pl-meta b { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pl-meta small { color: rgba(238,241,246,.55); margin-top: 2px; }
.pl-row.active .pl-meta b { color: #f0a6d8; }
.track-list { display: flex; flex-direction: column; }
.track-row { display: flex; align-items: center; gap: 12px; padding: 9px 2px; text-align: left;
  border-bottom: 1px solid rgba(255,255,255,.05); }
.track-idx { font-family: ui-monospace, Menlo, monospace; font-size: 11px;
  color: rgba(238,241,246,.45); width: 22px; flex: none; }
.track-cover { width: 42px; height: 42px; border-radius: 8px; flex: none;
  background-size: cover; background-position: center; background-color: #2a3345; }
.track-meta { flex: 1; display: flex; flex-direction: column; min-width: 0; }
.track-meta b { font-size: 14.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.track-meta small { color: rgba(238,241,246,.55); margin-top: 1px;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.track-row.on .track-meta b { color: #f0a6d8; }
.track-bars { display: flex; gap: 2px; align-items: flex-end; height: 13px; flex: none; }
.track-bars i { width: 3px; background: #f0a6d8; animation: wave .9s ease-in-out infinite; }
.track-bars i:nth-child(2) { animation-delay: .2s; } .track-bars i:nth-child(3) { animation-delay: .4s; }

.row { display: flex; gap: 10px; }
.field { background: rgba(255,255,255,.07); border: 1px solid rgba(255,255,255,.1);
  border-radius: 14px; padding: 13px 15px; outline: none; width: 100%; color: #eef1f6; }
.field:focus { border-color: rgba(240,166,216,.65); }
.field.grow { flex: 1; }
.field.area { resize: none; line-height: 1.55; }
.cta { background: #fff; color: #111; font-weight: 700; padding: 13px 20px; border-radius: 14px; flex: none; }
.cta.ghost { background: rgba(255,255,255,.1); color: #eef1f6; }
.cta.wide { width: 100%; margin-top: 14px; }
.cta.ghost-cta { background: rgba(255,255,255,.07); color: #eef1f6; border: 1px dashed rgba(255,255,255,.25); }
.cta:disabled { opacity: .55; }
.hint { color: rgba(238,241,246,.55); font-size: 12.5px; line-height: 1.7; margin: 14px 0 0; }
.label { display: block; font-size: 13px; color: rgba(238,241,246,.6); margin: 14px 0 8px; }
.seg { display: flex; background: rgba(255,255,255,.07); border-radius: 13px; padding: 4px; margin-bottom: 14px; }
.seg button { flex: 1; padding: 10px; border-radius: 10px; color: rgba(238,241,246,.6); }
.seg button.active { background: #fff; color: #111; font-weight: 700; }
.results { margin-top: 8px; display: flex; flex-direction: column; }
.result { display: flex; align-items: center; gap: 11px; padding: 10px 0;
  border-bottom: 1px solid rgba(255,255,255,.06); }
.result-cover { width: 46px; height: 46px; border-radius: 9px; flex: none;
  background-size: cover; background-position: center; background-color: #2a3345; }
.result-cover.big { width: 58px; height: 58px; border-radius: 12px; }
.result-meta { flex: 1; display: flex; flex-direction: column; min-width: 0; }
.result-title { font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.result-sub { font-size: 12px; color: rgba(238,241,246,.55); margin-top: 2px;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mini-cta { background: #fff; color: #111; font-weight: 700; font-size: 12.5px;
  padding: 8px 12px; border-radius: 999px; flex: none; }
.mini-cta.ghost { background: rgba(255,255,255,.09); color: #eef1f6; }
.menu-head { display: flex; align-items: center; gap: 14px; padding-bottom: 16px;
  border-bottom: 1px solid rgba(255,255,255,.08); }
.menu-list { display: flex; flex-direction: column; padding-top: 6px; }
.menu-list button { text-align: left; padding: 15px 4px; font-size: 15.5px;
  border-bottom: 1px solid rgba(255,255,255,.05); }
.menu-list button:active { color: #f0a6d8; }
.edge-glow { position: absolute; inset: 0; z-index: 25; pointer-events: none;
  box-shadow: inset 0 0 42px 6px var(--accent); opacity: .16;
  animation: edge-breathe 2.6s ease-in-out infinite; }
@keyframes edge-breathe { 0%,100% { opacity: .09; } 50% { opacity: .22; } }
.capsule-now-btns { display: flex; gap: 6px; flex: none; }
.stem-presets { display: flex; gap: 8px; margin: 6px 0 18px; }
.stem-presets button { flex: 1; padding: 12px 0; border-radius: 14px; border: 1px solid rgba(255,255,255,.14);
  background: rgba(255,255,255,.06); color: #eef1f6; font-size: 14px; }
.stem-presets button.on { background: var(--accent); color: #14161c; border-color: transparent; font-weight: 600; }
.stem-row { display: flex; align-items: center; gap: 12px; font-size: 13px; color: rgba(238,241,246,.75); }
.stem-seek { flex: 1; }
.stem-now { text-align: center; margin: 14px 0 4px; font-size: 15px; letter-spacing: .06em; }
.sheet-enter-active, .sheet-leave-active { transition: opacity .4s var(--ease); }
.sheet-enter-active .sheet, .sheet-leave-active .sheet { transition: transform .55s var(--ease); }
.sheet-enter-from, .sheet-leave-to { opacity: 0; }
.sheet-enter-from .sheet, .sheet-leave-to .sheet { transform: translateY(70px); }

.toast { position: absolute; left: 50%; top: calc(env(safe-area-inset-top) + 68px);
  transform: translateX(-50%); z-index: 50; max-width: 86vw;
  background: rgba(10,13,19,.9); backdrop-filter: blur(16px);
  border: 1px solid rgba(240,166,216,.45); color: #eef1f6;
  padding: 11px 18px; border-radius: 999px; font-size: 14px; text-align: center; }
.pack-toast { letter-spacing: .22em; }
.toast-enter-active, .toast-leave-active { transition: all .4s var(--ease); }
.toast-enter-from, .toast-leave-to { opacity: 0; transform: translateX(-50%) translateY(-12px); }
</style>
