<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import bunnyIcon from './assets/bunny-icon.png'
import defaultWallpaperMobile from './assets/default-wallpaper-mobile.mp4'
import { Capacitor, registerPlugin } from '@capacitor/core'
import { aggregateSearch } from './services/aggregate'
import { getLyrics, resolvePlayUrl } from './services/player'
import {
  fetchNeteaseDaily, fetchNeteasePlaylist, fetchQqPlaylist, parsePlaylistRef,
} from './services/sources'
import { httpRequest } from './services/http'
import type { Cookies, LyricsLine, Playlist, Song } from './services/types'
import { STYLE_PACKS, migrateStylePackId, type StylePackId } from './stylePacks'

/* ============================================================
   Xmusic 2.5 手机端 · 主/播放融合双组合
   每屏一个焦点：主页=一张封面，播放页=一句歌词。
   组合一=封面墙中央卡放大进播放；组合二=全屏歌词律动舞台，可切换。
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
const progressPct = computed(() => (duration.value > 0 ? Math.min(100, (progress.value / duration.value) * 100) : 0))
const lyrics = ref<LyricsLine[]>([])
const view = ref<'home' | 'now'>('home')
type Panel = '' | 'drawer' | 'styles' | 'playlists' | 'search' | 'import' | 'settings' | 'songmenu' | 'stems'
const splashOn = ref(true); setTimeout(()=>{splashOn.value=false},1600)
const panel = ref<Panel>('')
/* 2.9.0 留白歌词舞台：播放页静止 2.5s 胶囊淡出只留进度细线，触摸即恢复；壁纸套静止 */
const chromeIdle = ref(false)
let chromeIdleTimer = 0
function wakeChrome() {
  chromeIdle.value = false
  clearTimeout(chromeIdleTimer)
  if (view.value === 'now' && !panel.value) {
    chromeIdleTimer = window.setTimeout(() => { if (view.value === 'now' && !panel.value) chromeIdle.value = true }, 2500)
  }
}
watch(view, () => wakeChrome())
watch(panel, () => wakeChrome())
const menuSong = ref<Song | null>(null)
const toast = ref('')
const lyricMode = ref<'framed' | 'glow'>('framed')

/* 风格包：五套整套切换（主界面+播放界面配套），持久化 */
const stylePack = ref<StylePackId>((() => {
  try { return migrateStylePackId(localStorage.getItem('xmusic-style-pack')) } catch { return 'free' }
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


/* ---------- 2.4 主/播放融合双组合（可切换，持久化） ----------
   wall  = 组合一：封面墙 + 中央卡，点中央卡放大进播放页
   stage = 组合二：全屏歌词律动舞台，主页与播放页同一舞台 */
type FusionMode = 'wall' | 'stage'
const fusionMode = ref<FusionMode>(load('xmusic.fusionMode', 'wall'))
function setFusionMode(m: FusionMode) {
  fusionMode.value = m
  save('xmusic.fusionMode', m)
  showToast(m === 'wall' ? '组合一 · 封面墙中央卡' : '组合二 · 全屏歌词舞台')
}
const expanding = ref(false)

/* 封面加载失败记录：失败/无封面时走雾面渐变占位，绝不露黑框 */
const brokenCovers = ref<Set<string>>(new Set())
function coverOk(song: Song | null | undefined): boolean {
  return !!song?.coverUrl && !brokenCovers.value.has(song.id)
}
function markCoverBroken(song: Song) {
  if (brokenCovers.value.has(song.id)) return
  const nextSet = new Set(brokenCovers.value); nextSet.add(song.id)
  brokenCovers.value = nextSet
}

/* ---------- 2.4 用户上传壁纸（视频/图片）与背景合二为一 ----------
   上传后自动切到「壁纸画布」并作为全 App 背景；objectURL 即时生效，
   Blob 存 IndexedDB 持久化，图片另存压缩 dataURL 到 localStorage 兜底，
   小视频也尝试 dataURL；任一恢复成功即可跨重启保留。 */
interface CustomWallpaper { kind: 'image' | 'video'; url: string; name: string }
const customWallpaper = ref<CustomWallpaper | null>(null)
const wallpaperInput = ref<HTMLInputElement | null>(null)
let wallpaperObjectUrl = ''
function idbWallpaper(mode: 'get' | 'put' | 'delete', value?: unknown): Promise<unknown> {
  return new Promise((resolve) => {
    try {
      const open = indexedDB.open('xmusic-wallpaper', 1)
      open.onupgradeneeded = () => { open.result.createObjectStore('kv') }
      open.onerror = () => resolve(null)
      open.onsuccess = () => {
        const db = open.result
        const tx = db.transaction('kv', mode === 'get' ? 'readonly' : 'readwrite')
        const store = tx.objectStore('kv')
        const req = mode === 'get' ? store.get('custom')
          : mode === 'put' ? store.put(value, 'custom') : store.delete('custom')
        req.onsuccess = () => { resolve(req.result ?? null); db.close() }
        req.onerror = () => { resolve(null); db.close() }
      }
    } catch { resolve(null) }
  })
}
function setWallpaperUrl(kind: 'image' | 'video', url: string, name: string, isObjectUrl: boolean) {
  if (wallpaperObjectUrl) URL.revokeObjectURL(wallpaperObjectUrl)
  wallpaperObjectUrl = isObjectUrl ? url : ''
  customWallpaper.value = { kind, url, name }
}
async function restoreWallpaper() {
  const saved = await idbWallpaper('get') as { kind: 'image' | 'video'; name: string; blob: Blob } | null
  if (saved?.blob) {
    setWallpaperUrl(saved.kind, URL.createObjectURL(saved.blob), saved.name || '我的壁纸', true)
    return
  }
  try {
    const raw = localStorage.getItem('xmusic.customWallpaperData')
    if (raw) {
      const d = JSON.parse(raw) as { kind: 'image' | 'video'; name: string; dataUrl: string }
      if (d.dataUrl) setWallpaperUrl(d.kind, d.dataUrl, d.name || '我的壁纸', false)
    }
  } catch { /* 忽略 */ }
}
function persistWallpaperDataUrl(kind: 'image' | 'video', name: string, file: File) {
  const saveData = (dataUrl: string) => {
    try { localStorage.setItem('xmusic.customWallpaperData', JSON.stringify({ kind, name, dataUrl })) }
    catch { /* 超配额则只靠 IndexedDB */ }
  }
  if (kind === 'video') {
    if (file.size > 2_500_000) return
    const r = new FileReader(); r.onload = () => saveData(String(r.result)); r.readAsDataURL(file)
    return
  }
  // 图片压缩到最长边 1080 再存 dataURL，尽量塞进 localStorage
  const url = URL.createObjectURL(file)
  const img = new Image()
  img.onload = () => {
    URL.revokeObjectURL(url)
    const scale = Math.min(1, 1080 / Math.max(img.width, img.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(img.width * scale))
    canvas.height = Math.max(1, Math.round(img.height * scale))
    canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height)
    try { saveData(canvas.toDataURL('image/jpeg', 0.82)) } catch { /* 忽略 */ }
  }
  img.onerror = () => URL.revokeObjectURL(url)
  img.src = url
}
async function onWallpaperFile(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  const kind = file.type.startsWith('video/') ? 'video'
    : file.type.startsWith('image/') ? 'image' : null
  if (!kind) { showToast('请选择图片或视频作为壁纸'); return }
  setWallpaperUrl(kind, URL.createObjectURL(file), file.name, true)
  setStylePack('wallpaper') // 自动设为壁纸背景，界面与壁纸合二为一
  panel.value = ''
  showToast('已设为壁纸背景')
  void idbWallpaper('put', { kind, name: file.name, blob: file })
  persistWallpaperDataUrl(kind, file.name, file)
}
async function clearWallpaper() {
  if (wallpaperObjectUrl) URL.revokeObjectURL(wallpaperObjectUrl)
  wallpaperObjectUrl = ''
  customWallpaper.value = null
  try { localStorage.removeItem('xmusic.customWallpaperData') } catch { /* 忽略 */ }
  await idbWallpaper('delete')
  showToast('已恢复默认壁纸')
}
function pickWallpaper() { wallpaperInput.value?.click() }

const activePlaylist = computed(
  () => playlists.value.find((p) => p.id === activePlaylistId.value) ?? playlists.value[0] ?? null,
)
const wallTracks = computed(() => activePlaylist.value?.tracks ?? [])
/** 组合一封面墙格子：真实封面 + 雾面星点填充格（不露空框），至少 20 格 */
const wallCells = computed(() => {
  const tracks = wallTracks.value.slice(0, 24)
  const total = Math.max(20, Math.ceil(tracks.length / 4) * 4)
  return Array.from({ length: total }, (_, i) => ({
    key: tracks[i] ? `t-${tracks[i]!.id}-${i}` : `fill-${i}`,
    song: tracks[i] ?? null,
    seed: i,
  }))
})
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

/* ---------- 2.4 歌词逐字弹簧律动 ----------
   按当前行起止时间估算逐字进度：已唱字点亮、当前字弹簧跳动、未唱字雾化。 */
const lyricChars = computed(() => Array.from(currentLine.value?.text ?? current.value?.title ?? ''))
const activeCharIndex = computed(() => {
  if (!currentLine.value || !lyricChars.value.length) return -1
  const start = currentLine.value.timeMs
  const end = nextLine.value?.timeMs ?? start + 4000
  const ratio = Math.max(0, Math.min(1, (progress.value * 1000 - start) / Math.max(600, end - start)))
  return Math.min(lyricChars.value.length - 1, Math.floor(ratio * lyricChars.value.length))
})
/** 组合二主页舞台歌词：有当前行用当前行，否则用焦点歌曲名 */
const stageChars = computed(() => current.value && currentLine.value
  ? lyricChars.value
  : Array.from(selected.value?.title ?? ''))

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
/** 组合一：点中央卡——播放并放大飞入播放页（与主页同一张封面连续过渡） */
function tapCentral() {
  if (!selected.value || expanding.value) return
  const song = selected.value
  expanding.value = true
  if (current.value?.id !== song.id) void playSong(song, wallTracks.value)
  window.setTimeout(() => { view.value = 'now'; expanding.value = false }, 560)
}
/** 组合二：点全屏歌词舞台——没在播先播焦点歌，随后进入同一舞台的播放页 */
function tapStage() {
  if (current.value) { view.value = 'now'; return }
  if (!selected.value) return
  void playSong(selected.value, wallTracks.value)
  view.value = 'now'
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
  wakeChrome()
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
  void restoreWallpaper()
})
</script>

<template>
  <div v-if="splashOn" class="splash"><img :src="bunnyIcon" alt=""/><p>XMUSIC</p></div>
  <div class="app" :class="[`pack-${stylePack}`, `view-${view}`, { 'chrome-idle': chromeIdle }]"
    @touchstart.passive="onTouchStart" @touchend.passive="onTouchEnd" @click.capture="onClickCapture">
    <!-- 背景层：随风格包与焦点封面走 -->
    <!-- 用户上传壁纸优先：视频/图片与界面背景合二为一；否则壁纸包用默认视频，其余包用焦点封面雾化 -->
    <video v-if="customWallpaper?.kind === 'video'" class="bg bg-video" :src="customWallpaper.url"
      autoplay muted loop playsinline preload="auto" disablepictureinpicture />
    <div v-else-if="customWallpaper?.kind === 'image'" class="bg bg-custom-image"
      :style="{ backgroundImage: `url(&quot;${customWallpaper.url}&quot;)` }" />
    <video v-else-if="stylePack === 'wallpaper'" class="bg bg-video" :src="defaultWallpaperMobile"
      autoplay muted loop playsinline preload="auto" disablepictureinpicture />
    <div v-else class="bg" :style="selected && coverOk(selected) ? coverStyle(selected) : {}" />
    <div class="bg-veil" />

    <!-- 拾音灯边缘光：播放时四边随强调色呼吸（今晚抖音学习融入，不占布局） -->
    <div v-if="playing" class="edge-glow" aria-hidden="true" />

    <!-- ===== 主页：一个焦点 ===== -->
    <main v-show="view === 'home'" class="home">
      <header class="toprow">
        <button class="wordmark" @click="panel = 'drawer'">Xmusic</button>
        <button class="pack-name" @click="panel = 'styles'">{{ packName }} ⌄</button>
      </header>

      <div v-if="!wallTracks.length" class="empty">
        <p class="empty-kicker">XMUSIC</p>
        <h1>雾里还没有歌</h1>
        <p class="empty-sub">扫码/登录同步 QQ / 网易云歌单，<br />或搜索原唱加入收藏。</p>
        <div class="empty-actions">
          <button class="cta" @click="panel = 'import'">导入歌单</button>
          <button class="cta ghost" @click="panel = 'search'">搜索歌曲</button>
        </div>
      </div>

      <!-- 组合一：封面墙 + 中央卡放大进播放 -->
      <section v-else-if="selected && fusionMode === 'wall'" class="fusion-wall" :class="{ expanding }">
        <div class="wall-grid" aria-label="封面墙">
          <template v-for="cell in wallCells" :key="cell.key">
            <button v-if="cell.song" class="wall-cell"
              :class="{ on: cell.song.id === selected.id, nocover: !coverOk(cell.song) }"
              :aria-label="cell.song.title"
              @click="cell.song.id === selected.id ? tapCentral() : (selected = cell.song)"
              @touchstart.passive="pressStart($event, cell.song)" @touchmove.passive="pressMove" @touchend.passive="pressEnd"
              @mousedown="pressStart($event, cell.song)" @mouseup="pressEnd" @mouseleave="pressEnd">
              <img v-if="coverOk(cell.song)" class="cover-fill" :src="cell.song.coverUrl" alt="" draggable="false"
                @error="markCoverBroken(cell.song)" />
              <span v-else class="cell-fallback">
                <i v-for="n in 6" :key="n" class="cell-star"
                  :style="{ left: `${(cell.seed * 29 + n * 17) % 88 + 4}%`, top: `${(cell.seed * 41 + n * 23) % 82 + 6}%` }" />
                <b>{{ initial(cell.song) }}</b>
              </span>
            </button>
            <div v-else class="wall-cell fill" aria-hidden="true">
              <span class="cell-fallback">
                <i v-for="n in 7" :key="n" class="cell-star"
                  :style="{ left: `${(cell.seed * 31 + n * 19) % 88 + 4}%`, top: `${(cell.seed * 43 + n * 27) % 82 + 6}%`, opacity: 0.3 + (n % 4) * 0.16 }" />
              </span>
            </div>
          </template>
        </div>

        <div class="central-wrap">
          <p class="hero-index">{{ pad(selectedIdx + 1) }} <span>/ {{ pad(wallTracks.length) }}</span></p>
          <div class="central-card" :class="[`central-${stylePack}`, { nocover: !coverOk(selected) }]"
            role="button" aria-label="播放并进入播放页" @click="tapCentral"
            @touchstart.passive="pressStart($event, selected)" @touchmove.passive="pressMove" @touchend.passive="pressEnd"
            @mousedown="pressStart($event, selected)" @mouseup="pressEnd" @mouseleave="pressEnd">
            <img v-if="coverOk(selected)" class="cover-fill" :src="selected.coverUrl" alt="" draggable="false"
              @error="markCoverBroken(selected)" />
            <span v-else class="cell-fallback big">
              <i v-for="n in 12" :key="n" class="cell-star"
                :style="{ left: `${(n * 37) % 90 + 3}%`, top: `${(n * 53) % 86 + 4}%` }" />
              <b>{{ initial(selected) }}</b>
            </span>
          </div>
          <h1 class="hero-title central-title">{{ selected.title }}</h1>
          <p class="hero-artist">{{ selected.artist }}</p>
          <p v-if="current?.id === selected.id && currentLine" class="free-lyric">{{ currentLine.text }}</p>
          <p v-else-if="stylePack === 'misthand'" class="mist-hand">雾里写字，歌在慢慢散开</p>
          <p v-else-if="stylePack === 'wallpaper'" class="wp-sub">{{ clockText }} · 点中央封面进入播放</p>
          <!-- 2.7.0 三态中间态：中央卡即小播放器，当前歌词句+进度与播放同步，控制排与桌面一致 -->
          <p v-if="current?.id === selected.id && currentLine" class="mid-lyric" :key="current.id + currentLineIndex">{{ currentLine.text }}</p>
          <div v-if="current?.id === selected.id" class="mid-progress" aria-hidden="true"><i :style="{ width: `${progressPct}%` }" /></div>
          <div class="mid-controls" @click.stop>
            <button type="button" class="mid-btn" aria-label="上一首" @click="prev">‹‹</button>
            <button type="button" class="mid-btn is-play" :aria-label="playing ? '暂停' : '播放'"
              @click="current?.id === selected.id ? togglePlay() : playSong(selected, wallTracks)">{{ playing && current?.id === selected.id ? '❚❚' : '▶' }}</button>
            <button type="button" class="mid-btn" aria-label="下一首" @click="next()">››</button>
            <button type="button" class="mid-enter" @click="tapCentral">展开舞台</button>
          </div>
        </div>
      </section>

      <!-- 组合二：全屏歌词律动舞台（主页即舞台，点按进播放页同一舞台） -->
      <section v-else-if="selected" class="fusion-stage" role="button" aria-label="进入播放页"
        @click="tapStage"
        @touchstart.passive="pressStart($event, current ?? selected)" @touchmove.passive="pressMove" @touchend.passive="pressEnd"
        @mousedown="pressStart($event, current ?? selected)" @mouseup="pressEnd" @mouseleave="pressEnd">
        <span class="stage-ring" :class="{ on: playing }" aria-hidden="true" />
        <span class="stage-disc" :class="{ spin: playing, nocover: !coverOk(current ?? selected) }">
          <img v-if="coverOk(current ?? selected)" class="cover-fill" :src="(current ?? selected)!.coverUrl" alt=""
            draggable="false" @error="markCoverBroken((current ?? selected)!)" />
          <b v-else>{{ initial(current ?? selected) }}</b>
        </span>
        <p class="stage-dim fusion-dim">{{ prevLine?.text ?? '' }}</p>
        <div class="stage-current lyric-spring fusion-lyric" :key="currentLineIndex + (current?.id ?? selected.id)">
          <span v-for="(ch, i) in stageChars" :key="i" class="lyr-ch"
            :class="{ sung: !current || !currentLine || i < activeCharIndex, active: !!current && i === activeCharIndex && playing }"
            :style="{ animationDelay: `${i * 55}ms` }">{{ ch === ' ' ? ' ' : ch }}</span>
        </div>
        <p class="stage-dim fusion-dim">{{ nextLine?.text ?? '' }}</p>
        <p class="fusion-song">{{ (current ?? selected).title }} · {{ (current ?? selected).artist }}</p>
        <p class="fusion-tip">{{ current ? '点按进入播放页' : '点按播放并进入舞台' }}</p>
      </section>

      <p v-if="wallTracks.length" class="hint-line">{{ fusionMode === 'wall' ? '点墙选歌 · 点中央卡放大播放' : '逐字律动 · 点舞台进播放页' }} · 左右滑切歌</p>
    </main>

    <!-- ===== 播放页：一句歌词 ===== -->
    <main v-show="view === 'now'" class="now">
      <div v-if="current" class="stage" :class="{ 'stage-fusion': fusionMode === 'stage' }" :key="stylePack + fusionMode"
        @touchstart.passive="pressStart($event, current)" @touchmove.passive="pressMove" @touchend.passive="pressEnd"
        @mousedown="pressStart($event, current)" @mouseup="pressEnd" @mouseleave="pressEnd">
        <div v-if="stylePack === 'rhythm'" class="rhythm-bar" aria-hidden="true" />
        <p v-if="stylePack === 'wallpaper'" class="now-clock">{{ clockText }}</p>
        <p v-if="stylePack === 'misthand'" class="mist-vertical now-vertical">{{ current.artist }}</p>

        <template v-if="stylePack === 'slant'">
          <p class="stage-dim">{{ prevLine?.text ?? '' }}</p>
          <div class="split" :key="currentLineIndex">
            <span v-for="(t, i) in splitTokens" :key="i" class="split-token"
              :class="{ key: i === Math.floor(splitTokens.length / 2) }"
              :style="{ '--rot': `${i % 2 ? 3 : -4}deg`, '--ty': `${(i % 3) * 8}px`, animationDelay: `${i * 60}ms` }">{{ t }}</span>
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
          <div class="stage-current lyric-spring" :key="currentLineIndex">
            <span v-for="(ch, i) in lyricChars" :key="i" class="lyr-ch"
              :class="{ sung: !currentLine || i < activeCharIndex, active: i === activeCharIndex && playing }"
              :style="{ animationDelay: `${i * 55}ms` }">{{ ch === ' ' ? ' ' : ch }}</span>
          </div>
          <p v-if="currentLine?.translation" class="stage-trans">{{ currentLine.translation }}</p>
          <p class="stage-dim">{{ nextLine?.text ?? '' }}</p>
        </template>
        <p v-if="!lyrics.length" class="stage-nolyric">{{ current.title }} · {{ current.artist }}</p>
      </div>
      <div v-else class="stage"><p class="stage-nolyric">先选一首歌</p></div>
    </main>

    <!-- 2.9.0 进度细线常驻锚点：胶囊淡出后只剩这一条 -->
    <div v-if="view === 'now' && current" class="progress-anchor" aria-hidden="true"><i :style="{ width: `${progressPct}%` }" /></div>
    <!-- ===== 底部唯一控件：一条玻璃胶囊（主页/播放页形态互变） ===== -->
    <Transition name="capsule">
      <div v-if="capsuleSong" class="capsule" :class="{ tall: view === 'now', 'is-idle': chromeIdle && view === 'now' }"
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

    <input ref="wallpaperInput" type="file" accept="image/*,video/*" hidden @change="onWallpaperFile" />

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
              <button @click="pickWallpaper"><b>▣</b><span>上传壁纸</span></button>
              <button @click="panel = 'settings'"><b>⚙</b><span>会员 Cookie</span></button>
            </div>
            <p class="hint">手势：左右滑切歌 · 上滑进播放页 · 下滑返回 · 长按封面/胶囊出歌曲菜单。</p>
          </template>

          <!-- 风格包：整套切换 -->
          <template v-else-if="panel === 'styles'">
            <button v-for="p in STYLE_PACKS" :key="p.id" class="style-card" :class="{ on: p.id === stylePack }"
              @click="setStylePack(p.id); panel = ''">
              <span class="style-thumb" :class="`thumb-${p.id}`" :style="coverOk(selected) ? coverStyle(selected!) : {}" />
              <span class="style-meta"><b>{{ p.name }}</b><small>{{ p.hint }}</small></span>
              <span v-if="p.id === stylePack" class="style-check">✓</span>
            </button>
            <p class="sheet-sub">主 / 播放融合组合</p>
            <div class="seg">
              <button :class="{ active: fusionMode === 'wall' }" @click="setFusionMode('wall')">组合一 · 封面墙中央卡</button>
              <button :class="{ active: fusionMode === 'stage' }" @click="setFusionMode('stage')">组合二 · 歌词舞台</button>
            </div>
            <p class="sheet-sub">我的壁纸（图片 / 视频，与界面合二为一）</p>
            <div class="row">
              <button class="cta grow-cta" @click="pickWallpaper">上传壁纸并设为背景</button>
              <button v-if="customWallpaper" class="cta ghost" @click="clearWallpaper">恢复默认</button>
            </div>
            <p class="hint">{{ customWallpaper
              ? `当前壁纸：${customWallpaper.name}（${customWallpaper.kind === 'video' ? '视频' : '图片'}），已保存到本机，重启后自动恢复。`
              : '上传后自动切到壁纸画布并作为全 App 背景，保存在本机（IndexedDB / dataURL），重启后自动恢复。' }}</p>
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

/* ---- 律动海报 rhythm ---- */
.pack-rhythm { --accent: #aebfff; }
.pack-rhythm .bg { opacity: .3; filter: blur(70px) saturate(1.5) hue-rotate(18deg); }
.pack-rhythm .bg-veil { background: radial-gradient(110% 78% at 50% 38%, rgba(27,44,85,.66), rgba(5,9,20,.97) 76%); }
.stars { position: absolute; inset: 0; pointer-events: none; }
.stars i { position: absolute; width: 2.5px; height: 2.5px; border-radius: 50%; background: #dfe8ff; }
.rhythm-diamond-removed { position: absolute; left: 50%; top: 44%; width: min(82vw, 336px); aspect-ratio: 1;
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
.pack-rhythm .peek { width: 52px; height: 52px; top: 42%; border: 1px solid rgba(190,205,255,.4); }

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
.pack-rhythm .stage { text-align: center; align-items: center; }
.pack-rhythm .stage-current { font-weight: 300; letter-spacing: .14em;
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
.thumb-rhythm { border: 1px solid #aebfff; box-shadow: 0 0 18px rgba(120,150,255,.55); border-radius: 2px; }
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

/* ================= 2.4：封面填满 / 空格美化 / 壁纸稳定 / 逐字弹簧 / 双组合 ================= */
/* 封面一律 object-fit 填满，提亮，不露黑底 */
.cover-fill { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; display: block; }
.hero-cover, .central-card, .wall-cell, .stage-disc { overflow: hidden; }
.mist-cover, .central-misthand {
  border: 6px solid #fbfbfa; filter: none;
  background: linear-gradient(150deg, #eef0ee, #cfd6d2 55%, #aebbb8);
  box-shadow: 0 40px 84px rgba(30,30,34,.30);
}
.central-misthand .cover-fill, .mist-cover .cover-fill {
  filter: brightness(1.22) saturate(1.08) contrast(.95) grayscale(.18);
}
.star-cover, .central-rhythm {
  background: radial-gradient(120% 120% at 30% 20%, #33477e, #16224a 55%, #0a1230);
  border: 1px solid rgba(223,232,255,.65);
}
.central-rhythm .cover-fill, .star-cover .cover-fill { filter: brightness(1.14) saturate(1.12); }
.central-slant .cover-fill { filter: brightness(1.08) saturate(1.1); }
.central-free { border: 1.5px solid rgba(240,166,216,.85);
  box-shadow: 0 34px 90px rgba(0,0,0,.7), 0 0 44px rgba(232,121,198,.28); }
.central-wallpaper { border: 1px solid rgba(255,255,255,.35);
  box-shadow: 0 34px 90px rgba(0,0,0,.65); }
.central-slant { clip-path: polygon(0 0, 100% 0, 88% 100%, 0 100%); border-radius: 2px !important; }
.central-misthand { transform: rotate(-2deg); border-radius: 3px !important; }
.central-rhythm { overflow: visible; border-radius: 3px !important;
  box-shadow: 0 0 0 7px rgba(10,18,40,.35), 0 0 58px rgba(120,150,255,.45), 0 34px 80px rgba(0,0,0,.65); }

/* 无封面/填充格：雾面渐变 + 星点，绝不露空框黑框 */
.cell-fallback { position: absolute; inset: 0; display: grid; place-items: center;
  background:
    radial-gradient(90% 90% at 25% 15%, rgba(190,205,255,.5), transparent 55%),
    radial-gradient(80% 80% at 80% 85%, rgba(240,166,216,.38), transparent 55%),
    linear-gradient(155deg, #3a4a72, #1d2a4d 52%, #101a36); }
.pack-misthand .cell-fallback {
  background:
    radial-gradient(90% 90% at 25% 15%, rgba(255,255,255,.85), transparent 55%),
    linear-gradient(155deg, #e8ebe8, #c3ccc8 55%, #9fb0ab); }
.cell-fallback b { font-family: var(--serif); font-size: 30px; font-weight: 500;
  color: rgba(255,255,255,.88); text-shadow: 0 4px 22px rgba(0,0,0,.45); }
.pack-misthand .cell-fallback b { color: rgba(25,26,30,.72); text-shadow: none; }
.cell-fallback.big b { font-size: 76px; }
.cell-star { position: absolute; width: 3px; height: 3px; border-radius: 50%;
  background: #e6eeff; box-shadow: 0 0 7px 1px rgba(190,205,255,.85); opacity: .8; }
.pack-misthand .cell-star { background: #fff; box-shadow: 0 0 7px 1px rgba(255,255,255,.9); }

/* 壁纸画布去抖：视频钉死全屏、无过渡/缩放动画、独立合成层 */
.bg-video { inset: 0; width: 100%; height: 100%; object-fit: cover;
  transform: translateZ(0); backface-visibility: hidden; will-change: transform;
  transition: none; animation: none; pointer-events: none; }
.bg-custom-image { inset: 0; filter: brightness(.94) saturate(1.05); opacity: 1;
  background-size: cover; background-position: center; transition: opacity .6s var(--ease); }
.pack-wallpaper .bg { transition: opacity .6s var(--ease); }
.pack-wallpaper .hero, .pack-wallpaper .fusion-wall, .pack-wallpaper .fusion-stage { animation: none; }
/* 通用入场去抖：只淡入+微位移，不再缩放/模糊整屏 */
@keyframes heroIn { from { opacity: 0; transform: translateY(8px); } }
@keyframes lineIn { from { opacity: 0; transform: translateY(10px); } }

/* 双组合切换 */
.fusion-switch { position: relative; z-index: 6; display: flex; gap: 6px; justify-content: center;
  padding: 12px 24px 0; }
.fusion-switch button { font-size: 11.5px; letter-spacing: .14em; color: var(--sub);
  padding: 7px 14px; border-radius: 999px; border: 1px solid rgba(140,150,170,.32);
  background: rgba(14,18,26,.32); backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px);
  transition: all .4s var(--ease); }
.pack-misthand .fusion-switch button { background: rgba(255,255,255,.45); }
.fusion-switch button.on { color: var(--ink); border-color: var(--accent);
  box-shadow: 0 0 18px rgba(240,166,216,.28); }
.pack-misthand .fusion-switch button.on { color: #191a1e; border-color: rgba(25,26,30,.55); box-shadow: none; }

/* 组合一：封面墙 + 中央卡 */
.fusion-wall { flex: 1; position: relative; display: flex; align-items: center; justify-content: center;
  padding: 6px 20px 8px; animation: heroIn .55s var(--ease); }
.wall-grid { position: absolute; inset: 2px 14px 6px; display: grid;
  grid-template-columns: repeat(4, 1fr); grid-auto-rows: 1fr; gap: 8px;
  opacity: .52; filter: saturate(.92) brightness(.9);
  -webkit-mask-image: radial-gradient(88% 82% at 50% 46%, #000 46%, transparent 96%);
  mask-image: radial-gradient(88% 82% at 50% 46%, #000 46%, transparent 96%);
  transition: opacity .45s var(--ease), filter .45s var(--ease); }
.wall-cell { position: relative; border-radius: 12px; padding: 0; min-height: 0;
  background: linear-gradient(155deg, #3a4a72, #16224a);
  box-shadow: inset 0 0 0 1px rgba(255,255,255,.14); transition: box-shadow .35s var(--ease); }
.wall-cell .cover-fill { filter: brightness(1.1) saturate(1.06); }
.pack-misthand .wall-cell .cover-fill { filter: brightness(1.22) grayscale(.2); }
.pack-rhythm .wall-cell { border-radius: 4px; box-shadow: inset 0 0 0 1px rgba(190,205,255,.45); }
.pack-slant .wall-cell { border-radius: 2px; clip-path: polygon(0 0, 100% 0, 90% 100%, 0 100%); }
.wall-cell.on { box-shadow: inset 0 0 0 2px var(--accent), 0 0 22px rgba(240,166,216,.5); }
.wall-cell.fill { pointer-events: none; }
.central-wrap { position: relative; z-index: 2; display: flex; flex-direction: column;
  align-items: center; padding: 0 10px; }
.central-wrap .hero-index { margin-bottom: 16px; text-shadow: 0 2px 14px rgba(0,0,0,.6); }
.central-card { position: relative; width: min(60vw, 252px); aspect-ratio: 1; border-radius: 16px;
  background: linear-gradient(155deg, #46557c, #1d2a4d);
  box-shadow: 0 36px 92px rgba(0,0,0,.72);
  transition: transform .46s cubic-bezier(.3,1.25,.4,1), opacity .46s var(--ease), border-radius .46s var(--ease);
  cursor: pointer; }
.central-card:active { transform: scale(.978); }
.central-card .cover-fill { filter: brightness(1.13) saturate(1.08); border-radius: inherit; }
.central-title { margin-top: 24px; text-shadow: 0 6px 34px rgba(0,0,0,.55); }
.pack-misthand .central-title { text-shadow: none; font-family: var(--serif); font-weight: 500; }
.pack-rhythm .central-title { font-weight: 300; letter-spacing: .3em; text-indent: .3em; }
.pack-slant .central-title { font-style: italic; font-weight: 900; transform: skewX(-6deg); }
/* 中央卡放大飞入播放页 */
.fusion-wall.expanding .central-card { transform: scale(2.15); opacity: 0; border-radius: 4px; }
.fusion-wall.expanding .wall-grid { opacity: 0; filter: blur(10px) brightness(.7); }
.fusion-wall.expanding .central-title,
.fusion-wall.expanding .hero-artist,
.fusion-wall.expanding .hero-index { opacity: 0; transition: opacity .3s var(--ease); }

/* 组合二：全屏歌词律动舞台 */
.fusion-stage { flex: 1; position: relative; display: flex; flex-direction: column;
  align-items: center; justify-content: center; text-align: center;
  padding: 10px 9vw 6px; gap: 22px; cursor: pointer; animation: heroIn .55s var(--ease); }
.stage-ring { position: absolute; left: 50%; top: 46%; width: min(86vw, 360px); aspect-ratio: 1;
  border-radius: 50%; border: 1px solid rgba(255,255,255,.16);
  transform: translate(-50%,-50%); pointer-events: none; }
.stage-ring.on { animation: ringPulse 2.4s ease-in-out infinite; }
@keyframes ringPulse {
  0%,100% { transform: translate(-50%,-50%) scale(1); opacity: .5; }
  50% { transform: translate(-50%,-50%) scale(1.07); opacity: 1; } }
.stage-disc { position: relative; width: 92px; height: 92px; border-radius: 50%; flex: none;
  background: linear-gradient(155deg, #46557c, #1d2a4d);
  box-shadow: 0 22px 54px rgba(0,0,0,.6), inset 0 0 0 2px rgba(255,255,255,.25);
  display: grid; place-items: center; }
.stage-disc b { font-family: var(--serif); font-size: 34px; color: rgba(255,255,255,.9); }
.stage-disc .cover-fill { filter: brightness(1.13); }
.stage-disc.spin { animation: spin 14s linear infinite; }
.fusion-lyric { font-size: clamp(38px, 11vw, 54px); text-align: center; }
.fusion-dim { text-align: center; max-width: 84vw; }
.fusion-song { margin: 2px 0 0; font-size: 13px; letter-spacing: .24em; color: var(--sub); }
.fusion-tip { margin: 0; font-size: 11px; letter-spacing: .3em; color: var(--sub); opacity: .7; }
.stage-fusion .stage-current { font-size: clamp(38px, 11vw, 54px); }

/* 歌词逐字弹簧跳动 */
.lyric-spring { display: flex; flex-wrap: wrap; }
.pack-rhythm .lyric-spring, .pack-wallpaper .lyric-spring,
.fusion-stage .lyric-spring { justify-content: center; }
.lyr-ch { display: inline-block; opacity: .42;
  animation: lyrSpring .66s cubic-bezier(.34,1.8,.4,1) both;
  transition: opacity .3s var(--ease), color .3s var(--ease); will-change: transform; }
.lyr-ch.sung { opacity: 1; }
.lyr-ch.active { opacity: 1; color: var(--accent);
  text-shadow: 0 0 24px var(--accent);
  animation: lyrSpring .66s cubic-bezier(.34,1.8,.4,1) both,
             lyrPulse .46s ease-in-out infinite alternate; }
.pack-misthand .lyr-ch.active { color: #191a1e; text-shadow: 0 6px 20px rgba(25,26,30,.35); }
@keyframes lyrSpring {
  0% { transform: translateY(16px) scale(.8) rotate(-3deg); }
  45% { transform: translateY(-11px) scale(1.16) rotate(1.5deg); }
  70% { transform: translateY(4px) scale(.96) rotate(-.6deg); }
  100% { transform: translateY(0) scale(1) rotate(0); } }
@keyframes lyrPulse {
  from { transform: translateY(0) scale(1.04); }
  to { transform: translateY(-8px) scale(1.17); } }
.split-token { transform: rotate(var(--rot, 0deg)) translateY(var(--ty, 0));
  animation: tokenSpring .66s cubic-bezier(.34,1.8,.4,1) both; }
@keyframes tokenSpring {
  0% { transform: rotate(var(--rot,0deg)) translateY(calc(var(--ty,0px) + 18px)) scale(.82); opacity: .3; }
  45% { transform: rotate(var(--rot,0deg)) translateY(calc(var(--ty,0px) - 10px)) scale(1.13); opacity: 1; }
  100% { transform: rotate(var(--rot,0deg)) translateY(var(--ty,0px)) scale(1); opacity: 1; } }
.frame-ch { animation: lyrSpring .66s cubic-bezier(.34,1.8,.4,1) both; }

/* 小封面占位渐变（歌单/搜索/胶囊/风格缩略图不露黑框） */
.pl-cover, .track-cover, .result-cover, .capsule-cover, .island-cover, .style-thumb {
  background-color: #2c3a5e;
  background-image: linear-gradient(150deg, #54679b, #27355c 58%, #16224a); }
.thumb-misthand { background-image: linear-gradient(150deg, #f2f3f1, #c9d1cd); }
.thumb-rhythm { background-image: radial-gradient(110% 110% at 30% 20%, #3d5396, #101c42); }
.thumb-wallpaper { background-image: linear-gradient(160deg, #7d8fb8, #2c3a5e 60%, #101a36); }
.grow-cta { flex: 1; }

@media (prefers-reduced-motion: reduce) {
  .lyr-ch, .lyr-ch.active, .split-token, .frame-ch, .stage-ring.on, .stage-disc.spin {
    animation: none !important; }
  .lyr-ch { opacity: .85; }
}

/* ===== 2.5 手机端同五套搭配：律动海报替代星尘 / 雾字强跳 / 壁纸静融合 ===== */
.pack-rhythm { --accent: #ffb37a; }
.pack-rhythm .bg { opacity: .42; filter: blur(56px) saturate(1.35) brightness(.8); }
.pack-rhythm .bg-veil { background: linear-gradient(180deg, rgba(24,14,8,.62), rgba(10,6,4,.96) 72%); }
.central-rhythm { width: min(74vw, 310px); border-radius: 4px !important; overflow: hidden;
  box-shadow: 0 44px 100px rgba(0,0,0,.78), 0 0 0 1px rgba(255,255,255,.28); }
.central-rhythm .cover-fill { filter: brightness(1.12) saturate(1.14); }
.pack-rhythm .central-title { font-weight: 900; letter-spacing: .02em; text-align: left; align-self: flex-start; }
.pack-rhythm .hero-artist { align-self: flex-start; letter-spacing: .3em; }
.pack-rhythm .wall-cell { border-radius: 3px; box-shadow: inset 0 0 0 1px rgba(255,179,122,.4); }
.pack-rhythm .stage { text-align: left; align-items: flex-start; padding-left: 8vw; padding-right: 8vw; }
.pack-rhythm .stage-current { font-weight: 900; letter-spacing: .02em; justify-content: flex-start;
  font-size: clamp(40px, 12vw, 58px); }
.pack-rhythm .lyr-ch.active { outline: 1.5px dashed rgba(255,255,255,.8); outline-offset: 5px; border-radius: 4px; }
.rhythm-bar { position: absolute; left: 8vw; right: 8vw; bottom: 18vh; height: 2px;
  background: linear-gradient(90deg, transparent, rgba(255,255,255,.75), transparent); }
.thumb-rhythm { background-image: linear-gradient(155deg, #8a5636, #2a160b 62%, #120d0a); }
/* 雾字跳动：只有这套当前字大幅弹跳，其余套克制 */
.lyr-ch.active { animation: lyrSpringSoft .56s cubic-bezier(.34,1.56,.64,1) both; }
@keyframes lyrSpringSoft { 0% { transform: translateY(5px) scale(.96); } 55% { transform: translateY(-6px) scale(1.07); } 100% { transform: translateY(0) scale(1.03); } }
.pack-misthand .lyr-ch.active, .pack-rhythm .lyr-ch.active {
  animation: lyrSpring .66s cubic-bezier(.34,1.8,.4,1) both, lyrPulse .46s ease-in-out infinite alternate; }
/* 壁纸静融合：背景钉死、歌词不跳、无整屏动画 */
.pack-wallpaper .bg, .pack-wallpaper .bg-video, .pack-wallpaper .bg-custom-image {
  transition: none !important; animation: none !important; transform: none; }
.pack-wallpaper .lyr-ch, .pack-wallpaper .lyr-ch.active { animation: none !important; transform: none !important; }
.pack-wallpaper .stage-ring { display: none; }
@media (prefers-reduced-motion: reduce) { .pack-rhythm .lyr-ch.active { animation: none !important; } }

/* ===== 2.6.0 手机：雾面不黑屏/封面必显 + 壁纸基本静止 + 忧郁雾感 =====
   雾面此前 bg 全灰+过亮、veil 近不透明，封面雾几乎看不见；改为低饱和
   雾面透出封面色，中央卡定尺寸裁切，无封面走首字渐变占位（已有 fallback）。 */
.pack-misthand .bg{filter:grayscale(.55) blur(54px) brightness(1.16) saturate(.8);opacity:.72;
  background-color:#c9cbc8}
.pack-misthand .bg-veil{background:linear-gradient(180deg,rgba(238,238,236,.5),rgba(228,229,226,.78) 58%,rgba(222,223,220,.94))}
.central-misthand{overflow:hidden;border:1px solid rgba(25,26,30,.16);
  box-shadow:0 40px 90px rgba(30,30,34,.32)}
.central-misthand .cover-fill{filter:grayscale(.3) brightness(1.03)}
.pack-misthand .cell-fallback{background:linear-gradient(155deg,#9aa0a4,#5c646b 55%,#33383e);color:rgba(255,255,255,.9)}
.central-card{max-height:44vh}
.hero-title{max-width:88vw;overflow:hidden;text-overflow:ellipsis}
/* 壁纸套基本静止：停 hero/歌词/旋转封面/边缘光/岛波形位移，只留淡入 */
.pack-wallpaper *,.pack-wallpaper *::before,.pack-wallpaper *::after{animation:none!important}
.pack-wallpaper .edge-glow{display:none!important}
.pack-wallpaper .capsule-cover.spin{animation:none!important}
.pack-wallpaper .bg,.pack-wallpaper .bg-video{animation:wp-fade-260 1400ms ease both!important}
@keyframes wp-fade-260{from{opacity:0}to{opacity:1}}
.pack-wallpaper .central-card{transform:none!important}
@media (prefers-reduced-motion:reduce){.app *{animation:none!important}}

/* 2.6.0 手机三态：墙格邻居变暗让位，中央小播放器控制排 */
.wall-grid{opacity:.4;filter:saturate(.8) brightness(.78) blur(1px)}
.wall-cell.on{filter:none}
.mid-controls{display:flex;align-items:center;gap:10px;margin-top:18px;position:relative;z-index:3}
.mid-btn{width:40px;height:40px;border-radius:50%;border:1px solid rgba(255,255,255,.28);
  background:rgba(10,13,18,.45);color:#fff;font-size:15px;backdrop-filter:blur(12px)}
.mid-btn.is-play{width:50px;height:50px;background:#fff;color:#111;border-color:#fff;font-size:17px}
.mid-enter{border:1px solid rgba(255,255,255,.32);background:rgba(10,13,18,.4);color:#fff;
  border-radius:999px;padding:10px 16px;letter-spacing:.14em;font-size:12px;backdrop-filter:blur(12px)}
.pack-misthand .mid-btn{background:rgba(255,255,255,.55);color:#191a1e;border-color:rgba(25,26,30,.2)}
.pack-misthand .mid-btn.is-play{background:#191a1e;color:#fff}
.pack-misthand .mid-enter{background:rgba(255,255,255,.5);color:#191a1e;border-color:rgba(25,26,30,.25)}
.pack-wallpaper .mid-controls{animation:none!important}

/* ===== 2.7.0 手机三态打磨：中央卡即小播放器，展开/收回几何连续 =====
   墙格邻居变暗模糊有过渡（非跳变）；中央卡展开时放大溶解、控制排错峰浮起；
   当前歌词句与进度同步显示在控制排上方；壁纸套只淡入不位移。 */
.wall-grid{transition:opacity .55s ease,filter .55s ease}
.wall-cell{transition:opacity .45s ease,filter .45s ease,transform .45s cubic-bezier(.22,1.12,.36,1)}
.central-card{transition:transform .56s cubic-bezier(.22,1.12,.36,1),opacity .45s ease,border-radius .56s ease}
.fusion-wall.expanding .central-card{transform:scale(1.06);opacity:.92}
.fusion-wall.expanding .wall-grid{opacity:.18;filter:blur(3px) brightness(.6) saturate(.7)}
.mid-controls>*{animation:mid-rise-270 .56s cubic-bezier(.22,1.12,.36,1) both}
.mid-controls>*:nth-child(2){animation-delay:60ms}.mid-controls>*:nth-child(3){animation-delay:110ms}
.mid-controls>*:nth-child(4){animation-delay:170ms}
@keyframes mid-rise-270{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:none}}
.mid-lyric{margin:14px 0 0;max-width:86vw;font-size:15px;line-height:1.5;color:rgba(255,255,255,.88);
  text-shadow:0 2px 14px rgba(0,0,0,.7);animation:mid-rise-270 .5s ease both}
.mid-progress{width:min(300px,72vw);height:2px;margin-top:12px;border-radius:99px;
  background:rgba(255,255,255,.2);overflow:hidden}
.mid-progress i{display:block;height:100%;background:rgba(255,255,255,.9)}
.pack-wallpaper .central-card,.pack-wallpaper .wall-grid,.pack-wallpaper .wall-cell{transition:opacity .9s ease!important;transform:none!important}
.pack-wallpaper .mid-controls>*,.pack-wallpaper .mid-lyric{animation:none!important}
@media (prefers-reduced-motion:reduce){.central-card,.wall-grid,.wall-cell{transition:none}.mid-controls>*,.mid-lyric{animation:none}}
/* ===== 2.9.0 手机留白舞台 + 壁纸轻染（与桌面同步） ===== */
.capsule{transition:opacity .62s var(--ease),transform .62s var(--ease),filter .62s var(--ease)}
.capsule.is-idle{opacity:0!important;pointer-events:none!important;transform:translateY(14px);filter:blur(4px)}
.progress-anchor{position:fixed;left:7vw;right:7vw;bottom:calc(18px + env(safe-area-inset-bottom));height:2px;z-index:6;
  border-radius:99px;background:rgba(255,255,255,.16);overflow:hidden;opacity:.4;transition:opacity .62s var(--ease)}
.progress-anchor i{display:block;height:100%;background:rgba(255,255,255,.9)}
.chrome-idle .progress-anchor{opacity:.95}
.stage-dim{transition:opacity .7s var(--ease),filter .7s var(--ease),transform .7s var(--ease)}
.chrome-idle .stage-dim{opacity:.18!important;filter:blur(2.5px);transform:scale(.985)}
@keyframes focus-breathe-290{0%,100%{text-shadow:0 8px 44px rgba(0,0,0,.5)}50%{text-shadow:0 8px 64px rgba(255,255,255,.32)}}
.chrome-idle .stage-current{animation:focus-breathe-290 5.2s ease-in-out infinite}
.pack-wallpaper.chrome-idle .stage-current{animation:none!important}
.pack-wallpaper .capsule{background:linear-gradient(120deg,rgba(140,150,175,.26),rgba(8,11,16,.44));
  border-color:rgba(200,212,232,.4)}
.pack-wallpaper .stage-current{text-shadow:0 6px 40px rgba(0,0,0,.8),0 0 30px rgba(160,175,205,.34)}
@media (prefers-reduced-motion:reduce){.chrome-idle .stage-current{animation:none!important}}

</style>

<style>.splash{position:fixed;inset:0;z-index:99;background:#161616;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;color:#f3ead9}.splash img{width:112px;height:112px;border-radius:26px;animation:sp 1.2s cubic-bezier(.34,1.56,.64,1) both}.splash p{letter-spacing:.55em;text-indent:.55em;font-size:12px}@keyframes sp{0%{transform:translateY(24px) scale(.82);opacity:0}55%{transform:translateY(-8px) scale(1.04);opacity:1}100%{transform:none;opacity:1}}</style>
