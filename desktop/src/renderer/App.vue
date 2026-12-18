<script setup lang="ts">
/**
 * 应用骨架（0.7.0 转场衔接重做，clean-room 原创）：
 * 主页↔播放页共享元素 FLIP——中央卡封面克隆层从卡矩形原地放大成全屏环境，
 * 边框淡出、其余墙卡退散虚化（HomeStage 按 uiStore.stagePhase 驱动），
 * 播放页内容延迟淡入上浮；退出严格逆动画收缩回中央卡原位、边框重现。
 * 底部胶囊/灵动岛全程常驻只缩放。时长 640ms 软缓动，只动 transform/opacity/filter。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import HomeStage from './components/HomeStage.vue'
import PlayerBar from './components/PlayerBar.vue'
import NowPlayingView from './components/NowPlayingView.vue'
import CommandPalette from './components/CommandPalette.vue'
import SearchPanel from './components/SearchPanel.vue'
import SettingsPanel from './components/SettingsPanel.vue'
import VizBackground from './components/VizBackground.vue'
import VizSettingsPanel from './components/VizSettingsPanel.vue'
import FluidBackground from './components/FluidBackground.vue'
import TopCapsule from './components/TopCapsule.vue'
import ControlPanel from './components/ControlPanel.vue'
import BlindBox, { type BlindTrack } from './components/BlindBox.vue'
import { useSearchStore } from './stores/search'
import { useSettingsStore } from './stores/settings'
import { useVizStore } from './stores/viz'
import bunnyIcon from './assets/bunny-icon.png'
import { stylePackDef } from './stylePacks'
import { usePlaylistsStore } from './stores/playlists'
import { usePlayerStore } from './stores/player'
import { useUiStore } from './stores/ui'
import { getSpectrum, initAudioEngine } from './audio/engine'
import { useTrackLyrics, activeLineIndex, lineProgressAt } from './composables/useLyrics'
import { useCoverColor } from './composables/useCoverColor'
import { setWindowActivitySuspended } from './composables/useWindowActivity'
import { custom, initCustomSettings } from './customSettings'
import type { SearchSong, Track, WallpaperProtoPayload } from '../shared/ipc'

const playlistsStore = usePlaylistsStore()
const searchStore = useSearchStore()
const settingsStore = useSettingsStore()
const vizStore = useVizStore()
const playerStore = usePlayerStore()
const uiStore = useUiStore()
/* 全局 UI 主题（2026-12-13 v3）：所有面板/弹窗/按钮随当前风格包+封面走。
   根容器挂 pack-* 类 + 封面取色变量，global.css 的 --ui-* 令牌按包变质感。 */
const uiCoverColor = useCoverColor(() => playerStore.currentTrack?.coverUrl || uiStore.ambientCoverUrl || null)
const uiThemeStyle = computed(() => ({
  '--cover-accent': uiCoverColor.value.hex,
  '--cover-glow': uiCoverColor.value.glow,
  '--cover-soft': uiCoverColor.value.soft,
  '--cover-on-accent': uiCoverColor.value.onAccent,
  '--cover-deep': uiCoverColor.value.deep,
  '--cover-fog': uiCoverColor.value.fog,
  '--cover-ink': uiCoverColor.value.ink,
  '--accent-on-dark': uiCoverColor.value.accentOnDark,
  '--accent-on-light': uiCoverColor.value.accentOnLight,
}))
const uiPackClass = computed(() => `pack-${uiStore.stylePackId} theme-${uiStore.themeId}`)

const nowPlayingOpen = ref(false)
/* 每日音乐盲盒：全部歌单去重为抽盒池，揭晓自动播放；浮层无缝盖在当前画面中间 */
const blindPoolTracks = computed<Track[]>(() => {
  const seen = new Set<string>(); const out: Track[] = []
  for (const pl of playlistsStore.playlists) for (const t of pl.tracks) {
    if (seen.has(t.id)) continue; seen.add(t.id); out.push(t)
  }
  return out
})
/* 传给 BlindBox 的池：真歌单优先；池空时用 ensureBlindDemo 拉到的真曲
   真封面兜底（此前拉了却没传进组件，桌面没同步歌单时揭晓落内置演示、
   还被当当日盲盒冻结）；两者皆空才落组件内置演示 + playBlind 现搜。 */
const blindTracks = computed<BlindTrack[]>(() => {
  const src = blindPoolTracks.value.length ? blindPoolTracks.value : blindDemoTracks.value
  return src.map((t) => ({ id: t.id, title: t.title, artist: t.artist, coverUrl: t.coverUrl, album: t.album }))
})
/* 池为空（还没导入歌单）时不落 BlindBox 内置演示：上层用聚合搜索拉真曲真封面
   兜底，揭晓可直接播；拉取失败才回落内置演示，playBlind 再按歌名+歌手搜播。 */
const blindDemoTracks = ref<Track[]>([])
let blindDemoLoading = false
function searchSongToTrack(t: SearchSong): Track {
  return {
    id: t.id, title: t.title, artist: t.artist, album: t.album,
    durationMs: Math.round(t.durationSec * 1000), coverUrl: t.coverUrl, audioUrl: null,
  }
}
async function ensureBlindDemo() {
  if (blindPoolTracks.value.length || blindDemoTracks.value.length || blindDemoLoading) return
  blindDemoLoading = true
  try {
    const seeds = ['周杰伦', '林俊杰', '邓紫棋', '陈奕迅', '薛之谦', '毛不易', '李荣浩']
    const kw = seeds[Math.floor(Date.now() / 86400000) % seeds.length]!
    const result = await window.api.searchSongs(kw)
    if (result.status === 'ok') {
      blindDemoTracks.value = result.songs
        .filter((t) => t.coverUrl && !t.unavailable)
        .sort((a, b) => Number(a.isPaid ?? false) - Number(b.isPaid ?? false))
        .slice(0, 8)
        .map(searchSongToTrack)
    }
  } catch { /* 网络失败保留空池，BlindBox 内置演示 + playBlind 搜播兜底 */ }
  finally { blindDemoLoading = false }
}
async function playBlind(t: BlindTrack) {
  // 队列去重：同一首在多个歌单里只留一份，顺序播放不连播同一首
  const all = blindPoolTracks.value
  const localIdx = all.findIndex((x) => x.id === t.id)
  if (localIdx >= 0) { playerStore.playQueue(all, localIdx); return }
  const demoIdx = blindDemoTracks.value.findIndex((x) => x.id === t.id)
  if (demoIdx >= 0) { playerStore.playQueue(blindDemoTracks.value, demoIdx); return }
  /* 内置演示曲（无封面占位）：按歌名+歌手现搜原唱真曲播放 */
  try {
    const result = await window.api.searchSongs(`${t.title} ${t.artist}`)
    if (result.status === 'ok' && result.songs.length) {
      const found = result.songs
        .filter((x) => !x.unavailable)
        .sort((a, b) => Number(a.isPaid ?? false) - Number(b.isPaid ?? false))
        .map(searchSongToTrack)
      if (found.length) {
        blindDemoTracks.value = found
        // 优先歌名+歌手都对得上且有封面的原唱，其次歌名对得上
        let idx = found.findIndex((x) => x.title.includes(t.title) && x.artist.includes(t.artist) && x.coverUrl)
        if (idx < 0) idx = found.findIndex((x) => x.title.includes(t.title) && x.coverUrl)
        playerStore.playQueue(found, idx >= 0 ? idx : 0)
        return
      }
    }
    playerStore.setPlaybackError('没搜到这首，同步歌单后盲盒会抽你的歌')
  } catch (err) {
    playerStore.setPlaybackError(`搜索失败：${err instanceof Error ? err.message : String(err)}`)
  }
}
/* 盲盒入口在主页左下小胶囊；每次打开 app 开屏后自动弹一次，
   当天已开过则弹已开揭晓态（BlindBox 内判定）。无取消按钮，点外面关。 */
const blindOpenedToday = ref(false)
function refreshBlindOpened() {
  const d = new Date()
  const key = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`
  try { blindOpenedToday.value = localStorage.getItem('xmusic-blindbox-opened') === key } catch { /* 忽略 */ }
}
refreshBlindOpened()
let blindAutoTimer: ReturnType<typeof setTimeout> | null = null
const nowLeaving = ref(false)
const isWallPack = computed(() => uiStore.stylePackId === 'rhythm' || uiStore.stylePackId === 'bravais')
const splashOn = ref(!location.hash.includes('desktop-lyrics'))
setTimeout(() => { splashOn.value = false }, 1600)
/** 共享元素克隆层：中央卡封面放大/收缩的载体 */
const morph = ref<{ coverUrl: string; title: string } | null>(null)
const morphRef = ref<HTMLElement | null>(null)
let morphAnimation: Animation | null = null
let savedCardRect: RectLike | null = null

/* 2.9.0 三态统一节拍：墙→小播放器 560ms / 小播放器→全屏 640ms / Esc 收回 600ms，
   同一缓动族 cubic-bezier(.22,1.12,.36,1) 进、(.4,0,.2,1) 出，圆角 18px↔0 连续；
   克隆层只动 transform/opacity（filter 仅起止两帧、阴影静态不插值，保 60fps）。
   opening/closing 守卫防连点跳变。 */
const STAGE_MS = 480
const STAGE_CLOSE_MS = 480
const STAGE_EASE = 'cubic-bezier(.22,1,.36,1)'

function reducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

type RectLike = { left: number; top: number; width: number; height: number }
function centerCardRect(): RectLike | null {
  const el = document.querySelector<HTMLElement>('.center-card')
  if (!el) return null
  const r = el.getBoundingClientRect()
  return { left: r.left, top: r.top, width: r.width, height: r.height }
}
/** 2.7.0 三态原点：优先小播放器封面 rect（风格包无 .center-card 也能连续展开），
 *  其次中央卡；Esc 收回用同一原点，回到原格位置。 */
function stageOriginRect(): RectLike | null {
  return uiStore.stageOrigin ?? centerCardRect()
}

/** 克隆层定位到卡矩形（transform-origin 左上，靠 translate+scale 形变） */
function placeMorph(rect: RectLike) {
  const el = morphRef.value
  if (!el) return
  el.style.left = `${rect.left}px`
  el.style.top = `${rect.top}px`
  el.style.width = `${rect.width}px`
  el.style.height = `${rect.height}px`
}

async function openNowPlaying() {
  const track = playerStore.currentTrack
  if (!track || nowPlayingOpen.value || uiStore.stagePhase === 'opening' || uiStore.stagePhase === 'closing') return
  // 墙包展开（2026-12-12 用户参考）：整墙变暗淡出到近黑约 0.5 秒 →
  // 全屏歌词页淡入推近（scale 1.08→1），不要共享元素放大
  if (isWallPack.value && !reducedMotion()) {
    uiStore.stagePhase = 'opening'
    setTimeout(() => { if (uiStore.stagePhase === 'opening') nowPlayingOpen.value = true }, 500)
    await new Promise(r => setTimeout(r, 560))
    if (uiStore.stagePhase === 'opening') uiStore.stagePhase = 'playing'
    return
  }
  const rect = stageOriginRect()
  if (!rect || rect.width < 10 || rect.height < 10 || reducedMotion()) {
    nowPlayingOpen.value = true
    uiStore.stagePhase = 'playing'
    return
  }
  savedCardRect = rect
  uiStore.stagePhase = 'opening'
  morph.value = { coverUrl: track.coverUrl, title: track.title }
  await nextTick()
  placeMorph(rect)
  const el = morphRef.value
  if (!el) return
  // 3.1.0 等比 cover 放大（非等比拉伸是画面发白变形根源之一），
  // 终点溶解成舞台氛围底：压暗+大模糊+末段淡出露出歌词舞台，无跳变
  const sc = Math.max(window.innerWidth / rect.width, window.innerHeight / rect.height)
  const tx = (window.innerWidth - rect.width * sc) / 2 - rect.left
  const ty = (window.innerHeight - rect.height * sc) / 2 - rect.top
  morphAnimation?.cancel()
  // 3.1.0 只动 transform/opacity：全屏 filter 逐帧插值是转场掉帧主因，
  // 压暗交给克隆层暗幕 opacity，末段淡出露出已模糊压暗的舞台背景
  el.querySelector<HTMLElement>('.stage-morph-scrim')?.animate(
    [{ opacity: 0.25 }, { opacity: 1 }],
    { duration: STAGE_MS, easing: STAGE_EASE, fill: 'forwards' },
  )
  morphAnimation = el.animate(
    [
      { transform: 'translate(0, 0) scale(1, 1)', opacity: 1, borderRadius: '18px', offset: 0 },
      { transform: `translate(${tx}px, ${ty}px) scale(${sc * 1.015}, ${sc * 1.015})`, opacity: 1, borderRadius: '0px', offset: 0.78 },
      { transform: `translate(${tx}px, ${ty}px) scale(${sc}, ${sc})`, opacity: 0, borderRadius: '0px', offset: 1 },
    ],
    { duration: STAGE_MS, easing: STAGE_EASE, fill: 'forwards' },
  )
  // 克隆层先起飞，180ms 后再挂载播放页，避免重挂载抢转场首帧
  setTimeout(() => {
    if (uiStore.stagePhase === 'opening') nowPlayingOpen.value = true
  }, 180)
  try {
    await Promise.race([morphAnimation.finished, new Promise(r => setTimeout(r, 1100))])
  } catch {
    // 被新动画取消时直接收尾
  }
  morph.value = null
  if (uiStore.stagePhase === 'opening') uiStore.stagePhase = 'playing'
}

async function closeNowPlaying() {
  if (uiStore.stagePhase === 'closing') return
  if (!nowPlayingOpen.value && uiStore.stagePhase !== 'opening') return
  morphAnimation?.cancel()
  // 墙包收回：播放页淡出、封面墙从近黑淡回中央大卡形态（反向）
  if (isWallPack.value && !reducedMotion()) {
    uiStore.stagePhase = 'closing'
    nowLeaving.value = true
    await new Promise(r => setTimeout(r, 500))
    nowPlayingOpen.value = false
    nowLeaving.value = false
    uiStore.stageOrigin = null
    if (uiStore.stagePhase === 'closing') uiStore.stagePhase = 'home'
    return
  }
  const track = playerStore.currentTrack
  const rect = stageOriginRect() ?? savedCardRect
  if (!track || !rect || rect.width < 10 || rect.height < 10 || reducedMotion()) {
    nowPlayingOpen.value = false
    uiStore.stagePhase = 'home'
    return
  }
  uiStore.stagePhase = 'closing'
  morph.value = { coverUrl: track.coverUrl, title: track.title }
  await nextTick()
  placeMorph(rect)
  const el = morphRef.value
  // 播放页内容先快速淡出，克隆层随后收缩回卡位（逆动画）
  nowPlayingOpen.value = false
  if (!el) {
    morph.value = null
    uiStore.stagePhase = 'home'
    return
  }
  const sc = Math.max(window.innerWidth / rect.width, window.innerHeight / rect.height)
  const tx = (window.innerWidth - rect.width * sc) / 2 - rect.left
  const ty = (window.innerHeight - rect.height * sc) / 2 - rect.top
  morphAnimation?.cancel()
  el.querySelector<HTMLElement>('.stage-morph-scrim')?.animate(
    [{ opacity: 1 }, { opacity: 0.25 }],
    { duration: STAGE_CLOSE_MS, easing: 'cubic-bezier(.65,0,.35,1)', fill: 'forwards' },
  )
  morphAnimation = el.animate(
    [
      { transform: `translate(${tx}px, ${ty}px) scale(${sc}, ${sc})`, opacity: 0, borderRadius: '0px', offset: 0 },
      { transform: `translate(${tx}px, ${ty}px) scale(${sc}, ${sc})`, opacity: 1, borderRadius: '0px', offset: 0.22 },
      { transform: 'translate(0, 0) scale(1, 1)', opacity: 1, borderRadius: '18px', offset: 0.86 },
      { transform: 'translate(0, 0) scale(1, 1)', opacity: 0, borderRadius: '18px', offset: 1 },
    ],
    { duration: STAGE_CLOSE_MS, easing: 'cubic-bezier(.65,0,.35,1)', fill: 'forwards' },
  )
  try {
    await Promise.race([morphAnimation.finished, new Promise(r => setTimeout(r, 1100))])
  } catch {
    // 同上
  }
  morph.value = null
  uiStore.stageOrigin = null
  savedCardRect = null
  if (uiStore.stagePhase === 'closing') uiStore.stagePhase = 'home'
}

/**
 * 全局层栈：Esc 永远只退最上面一层，一次到位。
 * 命令面板（自带 Esc）> 搜索 > 账号设置 > 粒子设置 > 右下面板 > 播放页 > 主页（无动作）。
 * 转场动画进行中锁定导航输入（防连点多退），播放钮不受锁。
 */
function onGlobalKeydown(event: KeyboardEvent) {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault()
    uiStore.toggleCommandPalette()
    return
  }
  if (event.key === 'Escape') {
    if (uiStore.commandPaletteOpen) return // 命令面板自己关，避免双关
    if (uiStore.stagePhase === 'opening' || uiStore.stagePhase === 'closing') return
    if (searchStore.open) { searchStore.closePanel(); return }
    if (settingsStore.open) { settingsStore.closePanel(); return }
    if (vizStore.panelOpen) { vizStore.panelOpen = false; return }
    if (uiStore.panelOpen) { uiStore.closePanel(); return }
    if (nowPlayingOpen.value) { void closeNowPlaying(); return }
    return
  }
  const tag = (event.target as HTMLElement)?.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA') return
  if (event.key.toLowerCase() === 't' && !event.ctrlKey && !event.metaKey) uiStore.blankMode = !uiStore.blankMode
}

/* 自动隐藏真隐藏（PC 同步手机 2026-12-13）：此前 PC 只是半透明退后
   （底胶囊 .28/.88、盲盒 .35），NowPlaying 的 .is-idle 更是从未挂上的
   死 CSS。与手机同口径：仅 playing&&current 时计时，播放页 3.5s /
   主页 5s 后三处控件+盲盒入口 opacity 0 + visibility hidden +
   pointer-events none（CSS 见下方），只留底部细进度线。面板/盲盒/
   搜索/设置/命令面板打开或暂停时不隐藏且立即显形；任意移动/按键/
   滚轮唤醒并重排计时（移动节流 250ms，防 mousemove 高频重排）。 */
const chromeIdle = ref(false)
let chromeIdleTimer: ReturnType<typeof setTimeout> | null = null
let chromeLastPokeAt = 0
function chromeCanAutoHide() {
  return playerStore.isPlaying && !!playerStore.currentTrack && custom.controlsAutoHide
    && !uiStore.panelOpen && !uiStore.blindBoxOpen && !uiStore.commandPaletteOpen
    && !searchStore.open && !settingsStore.open && !vizStore.panelOpen
    && !uiStore.wallDragging
}
function scheduleChromeHide() {
  if (chromeIdleTimer) clearTimeout(chromeIdleTimer)
  if (!chromeCanAutoHide()) return
  chromeIdleTimer = setTimeout(() => {
    if (chromeCanAutoHide()) chromeIdle.value = true
  }, nowPlayingOpen.value ? 3500 : 5000)
}
function wakeChrome() {
  chromeIdle.value = false
  scheduleChromeHide()
}
function pokeChrome() {
  const now = Date.now()
  if (chromeIdle.value) { chromeLastPokeAt = now; wakeChrome(); return }
  if (now - chromeLastPokeAt < 250) return
  chromeLastPokeAt = now
  scheduleChromeHide()
}
watch(nowPlayingOpen, () => wakeChrome())
watch(
  () => [playerStore.isPlaying, playerStore.currentTrack?.id,
    uiStore.panelOpen, uiStore.blindBoxOpen, uiStore.commandPaletteOpen,
    searchStore.open, settingsStore.open, vizStore.panelOpen] as const,
  () => {
    // 暂停/无歌/面板打开：立即显形并停计时；恢复播放/关面板重新计时
    if (!chromeCanAutoHide()) {
      if (chromeIdleTimer) clearTimeout(chromeIdleTimer)
      chromeIdle.value = false
    } else scheduleChromeHide()
  },
)

/* ===== 桌面歌词同步：当前行/下一行/逐字进度推给主进程转发小窗 ===== */
watch(() => playerStore.currentTrack?.id, () => {
  const tr = playerStore.currentTrack
  if (tr && uiStore.emotionAutoPack) {
    const pack = uiStore.emotionPackFor(`${tr.title} ${tr.artist} ${tr.album ?? ''}`)
    if (pack !== uiStore.stylePackId) uiStore.setStylePack(pack)
  }
})
const desktopLyrics = useTrackLyrics(() => playerStore.currentTrack?.id)
const desktopPayload = computed(() => {
  const track = playerStore.currentTrack
  const lines = desktopLyrics.displayLines.value
  const idx = activeLineIndex(lines, playerStore.positionMs)
  const stageIdx = lines.length === 0 ? -1 : Math.min(Math.max(idx, 0), lines.length - 1)
  return {
    title: track?.title ?? '',
    artist: track?.artist ?? '',
    current: stageIdx >= 0 ? lines[stageIdx]!.text : (track?.title ?? 'Xmusic 桌面歌词'),
    next: stageIdx >= 0 ? (lines[stageIdx + 1]?.text ?? '') : (track?.artist ?? ''),
    lineProgress: lineProgressAt(lines, idx, playerStore.positionMs, track?.durationMs ?? 0),
    isPlaying: playerStore.isPlaying,
    locked: false,
    coverUrl: track?.coverUrl ?? '',
    progress: playerStore.progress,
  }
})
let pushTimer: ReturnType<typeof setTimeout> | null = null
watch(desktopPayload, (payload) => {
  if (!uiStore.desktopLyricsOn) return
  if (pushTimer) return
  pushTimer = setTimeout(() => {
    pushTimer = null
    void window.api.pushDesktopLyrics(desktopPayload.value).catch(() => undefined)
  }, 120)
  void payload
})
watch(
  () => uiStore.desktopLyricsOn,
  (on) => {
    if (on) void window.api.pushDesktopLyrics(desktopPayload.value).catch(() => undefined)
  },
)

/* ===== 壁纸播放器样机（3.14 实验，默认关）=====
   主窗只做数据源：按 120ms 节流推展示状态；频谱只在样机窗可见且播放时
   采样 40 bins × ~14fps 推给主进程，样机隐藏/最小化/暂停立即停发。 */
const wallpaperProtoPayload = computed<WallpaperProtoPayload>(() => {
  const track = playerStore.currentTrack
  const lines = desktopLyrics.displayLines.value
  const idx = activeLineIndex(lines, playerStore.positionMs)
  const stageIdx = lines.length === 0 ? -1 : Math.min(Math.max(idx, 0), lines.length - 1)
  const cur = stageIdx >= 0 ? lines[stageIdx] : undefined
  return {
    hasTrack: Boolean(track),
    title: track?.title ?? '',
    artist: track?.artist ?? '',
    coverUrl: track?.coverUrl ?? '',
    current: cur?.text ?? (track?.title ?? 'Xmusic 壁纸播放器样机'),
    translation: cur?.translation ?? '',
    prev: stageIdx > 0 ? (lines[stageIdx - 1]?.text ?? '') : '',
    next: stageIdx >= 0 ? (lines[stageIdx + 1]?.text ?? '') : '',
    lineProgress: lineProgressAt(lines, idx, playerStore.positionMs, track?.durationMs ?? 0),
    isPlaying: playerStore.isPlaying,
    positionMs: playerStore.positionMs,
    durationMs: track?.durationMs ?? 0,
  }
})
const wallProtoVisible = ref(true)
let wallProtoPushTimer: ReturnType<typeof setTimeout> | null = null
function pushWallpaperProtoNow(): void {
  if (!uiStore.wallpaperProtoOn) return
  window.api.pushWallpaperProto(wallpaperProtoPayload.value)
}
const WALLPAPER_SPECTRUM_BINS = 40
let wallpaperSpectrumTimer: ReturnType<typeof setInterval> | null = null
function stopWallpaperSpectrum(): void {
  if (wallpaperSpectrumTimer) {
    clearInterval(wallpaperSpectrumTimer)
    wallpaperSpectrumTimer = null
  }
}
function syncWallpaperSpectrum(): void {
  const shouldRun = uiStore.wallpaperProtoOn && wallProtoVisible.value && playerStore.isPlaying
  if (shouldRun) {
    if (!wallpaperSpectrumTimer) {
      wallpaperSpectrumTimer = setInterval(() => {
        if (!uiStore.wallpaperProtoOn || !wallProtoVisible.value || !playerStore.isPlaying) return
        window.api.pushWallpaperProtoSpectrum(Array.from(getSpectrum(WALLPAPER_SPECTRUM_BINS)))
      }, 70)
    }
  } else {
    stopWallpaperSpectrum()
    if (uiStore.wallpaperProtoOn) window.api.pushWallpaperProtoSpectrum([])
  }
}
watch(wallpaperProtoPayload, () => {
  if (!uiStore.wallpaperProtoOn || !wallProtoVisible.value || wallProtoPushTimer) return
  wallProtoPushTimer = setTimeout(() => {
    wallProtoPushTimer = null
    if (uiStore.wallpaperProtoOn && wallProtoVisible.value) pushWallpaperProtoNow()
  }, 120)
})
watch(
  () => uiStore.wallpaperProtoOn,
  (on) => {
    if (on) {
      // 新开/重开窗：先乐观置可见并推一帧，主进程 ready-to-show 后会再校准
      wallProtoVisible.value = true
      pushWallpaperProtoNow()
    }
    syncWallpaperSpectrum()
  },
)
watch(wallProtoVisible, (visible) => {
  if (visible && uiStore.wallpaperProtoOn) pushWallpaperProtoNow()
  syncWallpaperSpectrum()
})
/* 资源占用（R4 联动）：壁纸样机覆盖主屏时主窗虽被最小化但临时不节流，
   document.hidden 可能仍为 false；显式挂起主窗装饰动画/频谱可视化，
   只留样机所需的数据推送，退出样机立即恢复。 */
watch(
  [() => uiStore.wallpaperProtoOn, wallProtoVisible] as const,
  ([on, visible]) => setWindowActivitySuspended(on && visible),
  { immediate: true },
)
watch(
  () => playerStore.isPlaying,
  () => syncWallpaperSpectrum(),
)

const packFlash = ref('')
let packFlashTimer: ReturnType<typeof setTimeout> | null = null
watch(() => uiStore.packTransitionToken, () => {
  packFlash.value = stylePackDef(uiStore.stylePackId).name
  if (packFlashTimer) clearTimeout(packFlashTimer)
  packFlashTimer = setTimeout(() => { packFlash.value = '' }, 1500)
})
/* 自定义预设整套切换：忧郁雾感→第三套雾面 / 黑金海报→第四套运镜 */
function onCustomPresetPack(e: Event) {
  const id = (e as CustomEvent<string>).detail
  if (id && id !== uiStore.stylePackId) uiStore.setStylePack(id as never)
}
let unsubWallProtoCommand: (() => void) | null = null
let unsubWallProtoView: (() => void) | null = null
onMounted(() => {
  initCustomSettings()
  window.addEventListener('xmusic-custom-preset-pack', onCustomPresetPack)
  void playlistsStore.loadFromDb()
  initAudioEngine(playerStore)
  unsubWallProtoCommand = window.api.onWallpaperProtoCommand((command) => {
    if (command === 'toggle') playerStore.togglePlay()
    else if (command === 'next') playerStore.next(true)
    else if (command === 'prev') playerStore.prev()
    else if (command === 'exit') {
      uiStore.wallpaperProtoOn = false
      wakeChrome()
    }
  })
  unsubWallProtoView = window.api.onWallpaperProtoViewState((visible) => {
    wallProtoVisible.value = visible
  })
  window.addEventListener('keydown', onGlobalKeydown)
  window.addEventListener('mousemove', pokeChrome, { passive: true })
  window.addEventListener('pointerdown', pokeChrome, { passive: true })
  window.addEventListener('wheel', pokeChrome, { passive: true })
  window.addEventListener('keydown', pokeChrome)
  window.addEventListener('touchstart', pokeChrome, { passive: true })
  wakeChrome()
  if (!location.hash.includes('desktop-lyrics')) {
    /* 等歌单从 DB 加载完再弹：池子为空时会落到演示数据，
       用户抢先撕开会把演示曲冻结成当日盲盒且播不出来。
       最多等约 6 秒，超时（真无歌单/加载异常）照常弹演示兜底。 */
    let blindWait = 0
    const tryBlindAuto = () => {
      if (playlistsStore.loading && blindWait < 20) {
        blindWait++
        blindAutoTimer = setTimeout(tryBlindAuto, 300)
        return
      }
      void ensureBlindDemo()
      uiStore.blindBoxOpen = true
    }
    blindAutoTimer = setTimeout(tryBlindAuto, 1900)
  }
})

onBeforeUnmount(() => {
  window.removeEventListener('xmusic-custom-preset-pack', onCustomPresetPack)
  window.removeEventListener('keydown', onGlobalKeydown)
  window.removeEventListener('mousemove', pokeChrome)
  window.removeEventListener('pointerdown', pokeChrome)
  window.removeEventListener('wheel', pokeChrome)
  window.removeEventListener('keydown', pokeChrome)
  window.removeEventListener('touchstart', pokeChrome)
  if (chromeIdleTimer) clearTimeout(chromeIdleTimer)
  if (blindAutoTimer) clearTimeout(blindAutoTimer)
  morphAnimation?.cancel()
  if (pushTimer) clearTimeout(pushTimer)
  if (packFlashTimer) clearTimeout(packFlashTimer)
  if (wallProtoPushTimer) clearTimeout(wallProtoPushTimer)
  stopWallpaperSpectrum()
  setWindowActivitySuspended(false)
  unsubWallProtoCommand?.()
  unsubWallProtoView?.()
})
</script>

<template>
  <Transition name="splash"><div v-if="splashOn" class="splash" aria-hidden="true"><div class="splash-mark"><i class="splash-ring"></i><i class="splash-ring is-late"></i><img :src="bunnyIcon" alt="" /></div><p class="splash-word"><span v-for="(ch, i) in 'XMUSIC'" :key="i" :style="{ '--i': i }">{{ ch }}</span></p><span class="splash-bar"></span></div></Transition>
  <FluidBackground :space="nowPlayingOpen ? 'player' : 'home'" />
  <VizBackground :intensity="nowPlayingOpen ? 'stage' : 'main'" />
  <div class="app-shell ui-themed" :class="[uiPackClass, { 'is-blank': uiStore.blankMode, 'chrome-idle': chromeIdle }]" :style="uiThemeStyle">
    <main class="region-main">
      <HomeStage :suspended="nowPlayingOpen" @open-now-playing="openNowPlaying" />
    </main>
    <SearchPanel />
    <SettingsPanel />
    <VizSettingsPanel />
  </div>

  <div v-if="nowPlayingOpen" class="stage-wrap ui-themed" :class="[uiPackClass, { 'is-wall-enter': isWallPack, 'is-leaving': nowLeaving }]" :style="uiThemeStyle">
    <NowPlayingView @close="closeNowPlaying" />
  </div>

  <!-- 三处控件锁死：顶部中央胶囊 / 底部悬浮胶囊 / 右下圆钮面板 -->
  <div class="chrome-layer ui-themed" :class="[uiPackClass, { 'is-idle': chromeIdle, 'is-player': nowPlayingOpen, 'is-wall-dragging': uiStore.wallDragging }]" :style="uiThemeStyle">
    <TopCapsule />
    <PlayerBar
      :space="nowPlayingOpen ? 'player' : 'home'"
      @open-now-playing="openNowPlaying"
      @close-now-playing="closeNowPlaying"
    />
    <ControlPanel />
    <!-- idle 真隐藏时只留底部细进度线（手机 progress-anchor 同口径） -->
    <div v-if="chromeIdle && playerStore.currentTrack" class="idle-progress" aria-hidden="true">
      <i :style="{ width: `${playerStore.progress * 100}%` }"></i>
    </div>
    <!-- 每日盲盒入口：主页左下不抢眼小胶囊（启动还会自动弹一次） -->
    <button v-if="!nowPlayingOpen" class="blind-entry" type="button"
      :aria-label="blindOpenedToday ? '查看今日已开盲盒' : '开启今日盲盒'"
      @click="void ensureBlindDemo(); uiStore.blindBoxOpen = true">
      <i aria-hidden="true">?</i>盲盒<em v-if="!blindOpenedToday" aria-hidden="true" />
    </button>
  </div>

  <!-- 共享元素克隆层：中央卡封面 ↔ 全屏环境（z 在播放页之上、命令面板之下） -->
  <div v-if="morph" ref="morphRef" class="stage-morph" aria-hidden="true">
    <img v-if="morph.coverUrl" :src="morph.coverUrl" alt="" referrerpolicy="no-referrer" />
    <span v-else class="stage-morph-initial">{{ morph.title.slice(0, 1) }}</span>
    <span class="stage-morph-scrim"></span>
  </div>

  <Transition name="pack-flash"><p v-if="packFlash" class="pack-flash">风格包 · {{ packFlash }}</p></Transition>
  <div class="ui-themed" :class="uiPackClass" :style="uiThemeStyle"><CommandPalette @open-now-playing="openNowPlaying" /></div>
  <!-- 氛围层压 UI（v6 无底板五法①）：雪粒/封面光晕盖在控件之上，控件被环境包住 -->
  <div class="ui-atmosphere" :class="uiPackClass" :style="uiThemeStyle" aria-hidden="true"></div>
  <Transition name="bb-fade">
    <BlindBox v-if="uiStore.blindBoxOpen" :tracks="blindTracks" :demo="!blindPoolTracks.length"
      :ambient-cover="playerStore.currentTrack?.coverUrl || uiStore.ambientCoverUrl"
      :lyric-line="desktopPayload.current"
      @play="playBlind" @close="uiStore.blindBoxOpen = false; refreshBlindOpened()" />
  </Transition>
</template>

<style scoped>
.stage-wrap { position: fixed; inset: 0; z-index: 40; }
.stage-wrap.is-wall-enter { animation: stage-wall-in 560ms cubic-bezier(0.22, 1, 0.36, 1) both; }
@keyframes stage-wall-in {
  from { opacity: 0; transform: scale(1.08); }
  to { opacity: 1; transform: scale(1); }
}
.stage-wrap.is-leaving { animation: stage-wall-out 500ms cubic-bezier(0.4, 0, 0.2, 1) both; }
@keyframes stage-wall-out {
  from { opacity: 1; transform: scale(1); }
  to { opacity: 0; transform: scale(0.985); }
}
.stage-morph {
  position: fixed;
  z-index: 45;
  overflow: hidden;
  transform-origin: 0 0;
  pointer-events: none;
  will-change: transform, opacity;
  box-shadow: inset 0 0 0 1px var(--line-strong, rgba(255,255,255,.28)), 0 30px 80px rgba(0,0,0,.55);
  background: var(--bg-0, #0a0d12);
}
.stage-morph img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.stage-morph-initial {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  font-family: var(--font-serif);
  font-size: 72px;
  color: var(--text-1, rgba(244, 246, 245, 0.5));
  background: linear-gradient(155deg, var(--bg-2, #12161c), var(--bg-0, #0b0e12));
}
.stage-morph-scrim {
  position: absolute;
  inset: 0;
  background: linear-gradient(180deg, rgba(2, 5, 7, 0.62), rgba(2, 5, 7, 0.42) 40%, rgba(2, 5, 7, 0.88));
}
.pack-flash{position:fixed;left:50%;bottom:86px;transform:translateX(-50%);z-index:80;margin:0;padding:7px 16px;border-radius:999px;background:var(--bg-panel,rgba(8,11,16,.72));border:1px solid color-mix(in srgb,var(--cover-accent,#e879c6) 35%,transparent);color:var(--text-0,#fff);letter-spacing:.24em;font-size:11px}
.pack-flash-enter-active,.pack-flash-leave-active{transition:opacity var(--dur-show) var(--ease-out),transform var(--dur-show) var(--ease-out)}
.pack-flash-enter-from,.pack-flash-leave-to{opacity:0;transform:translate(-50%,-14px) scale(.94)}

/* 三处控件层：舞台优先、面板浮层；播放页静止时整体退后（hover 任意一处浮起），
   弹层（搜索/账号/命令）打开时控件退场不叠影。 */
.chrome-layer{transition:opacity var(--dur-unfold) var(--ease-standard)}
/* idle 真隐藏（同步手机）：三处控件+盲盒入口全隐且不可点，
   任意移动/按键唤醒（不再靠 hover 半显形）；visibility 延迟到
   淡出结束再切，显形时立即恢复。 */
.chrome-layer .top-capsule,.chrome-layer .player-capsule-wrap,
.chrome-layer .panel-fab,.chrome-layer .blind-entry{
  transition:opacity .5s ease,transform .5s ease,visibility 0s linear 0s}
.chrome-layer.is-idle .top-capsule{opacity:0;visibility:hidden;pointer-events:none;
  transform:translate(-50%,-14px);transition:opacity .5s ease,transform .5s ease,visibility 0s linear .5s}
.chrome-layer.is-idle .player-capsule-wrap{opacity:0;visibility:hidden;pointer-events:none;
  transform:translate(-50%,14px);transition:opacity .5s ease,transform .5s ease,visibility 0s linear .5s}
.chrome-layer.is-idle .panel-fab{opacity:0;visibility:hidden;pointer-events:none;
  transform:translate(10px,10px);transition:opacity .5s ease,transform .5s ease,visibility 0s linear .5s}
.idle-progress{position:fixed;left:50%;bottom:14px;transform:translateX(-50%);
  width:min(420px,46vw);height:2px;border-radius:2px;overflow:hidden;z-index:64;
  background:var(--ui-line,rgba(255,255,255,.14));pointer-events:none}
.idle-progress i{display:block;height:100%;background:var(--cover-accent,#e879c6);
  box-shadow:0 0 8px var(--cover-glow,rgba(232,121,198,.5));transition:width .4s linear}
.chrome-layer.is-wall-dragging .top-capsule{opacity:1!important;pointer-events:auto;transform:translate(-50%,0)}
.chrome-layer.is-wall-dragging .player-capsule-wrap{opacity:1!important}
body:has(.modal-mask) .chrome-layer,
body:has(.cmd-mask) .chrome-layer{opacity:0;pointer-events:none}
.app-shell.is-blank .home-giant,.app-shell.is-blank .home-meta{opacity:.14}
/* 每日盲盒入口：主页左下幽灵小胶囊，不抢画面；未开时一颗小点 */
.blind-entry{position:fixed;left:var(--chrome-side,22px);bottom:var(--chrome-bottom,22px);z-index:65;
  display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 13px 0 9px;border-radius:999px;
  border:1px solid var(--ui-line,rgba(255,255,255,.16));
  background:color-mix(in srgb,var(--ui-ink,#f4f6f5) 3%,transparent);color:var(--ui-ink,var(--text-0));
  font-size:11px;letter-spacing:.14em;cursor:pointer;
  transition:background .35s cubic-bezier(.22,1,.36,1),border-color .35s,transform .35s cubic-bezier(.22,1,.36,1)}
.blind-entry i{font-style:normal;display:grid;place-items:center;width:17px;height:17px;border-radius:6px;
  border:1px solid color-mix(in srgb,var(--cover-accent,#e879c6) 55%,var(--ui-line,rgba(255,255,255,.35)));
  color:var(--cover-accent,#e879c6);font-size:10px;line-height:1}
.blind-entry em{width:5px;height:5px;border-radius:50%;background:var(--cover-accent,#e879c6);
  box-shadow:0 0 8px var(--cover-glow,rgba(232,121,198,.5))}
.blind-entry:hover{background:color-mix(in srgb,var(--cover-accent,#e879c6) 14%,transparent);
  border-color:color-mix(in srgb,var(--cover-accent,#e879c6) 45%,transparent);transform:translateY(-1px)}
.blind-entry:active{transform:scale(.96)}
.chrome-layer.is-idle .blind-entry{opacity:0;visibility:hidden;pointer-events:none;
  transform:translateY(10px);transition:opacity .5s ease,transform .5s ease,visibility 0s linear .5s}
.blind-entry{transition:opacity .45s ease,background .35s,border-color .35s,transform .35s cubic-bezier(.22,1,.36,1)}
</style>

<style>
/* 3.1.0 第三轮·开屏入场编排铺满 1.6s 全程（此前动画 1.2s 内播完、尾段静止，
   演示虚拟时钟下更被真实时间提前烧完→开屏 97 帧全静止）：兔子弹跳落位后
   转入持续轻浮、双环扩散、XMUSIC 逐字错峰升起、进度线走满，退场整幕
   微放大淡出与主页入场衔接。全程 transform/opacity，无一帧静止。 */
.splash{position:fixed;inset:0;z-index:200;background:radial-gradient(72% 62% at 50% 44%,#20201e 0%,#161616 62%);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:20px;color:#f3ead9}
.splash::before{content:'';position:absolute;left:50%;top:44%;width:340px;height:340px;border-radius:50%;pointer-events:none;
  background:radial-gradient(circle,rgba(243,234,217,.13) 0%,transparent 68%);transform:translate(-50%,-50%);
  animation:splash-glow 1.6s ease-in-out both}
@keyframes splash-glow{0%{opacity:0;transform:translate(-50%,-50%) scale(.55)}55%{opacity:1}100%{opacity:.72;transform:translate(-50%,-50%) scale(1.14)}}
.splash-mark{position:relative;width:128px;height:128px}
.splash img{position:relative;z-index:1;width:128px;height:128px;border-radius:28px;display:block;
  animation:splash-bob .95s cubic-bezier(.34,1.56,.64,1) both,splash-float 1.5s .95s ease-in-out infinite alternate}
.splash-ring{position:absolute;inset:-6px;border-radius:34px;border:1px solid rgba(243,234,217,.5);pointer-events:none;
  animation:splash-ring 1.55s .18s cubic-bezier(.22,1,.36,1) both}
.splash-ring.is-late{animation-delay:.62s;border-color:rgba(243,234,217,.3)}
@keyframes splash-ring{0%{opacity:0;transform:scale(.86)}22%{opacity:.85}100%{opacity:0;transform:scale(1.34)}}
.splash-word{margin:0;font-size:13px;letter-spacing:.55em;text-indent:.55em;display:flex}
.splash-word span{display:inline-block;animation:splash-letter .62s cubic-bezier(.22,1,.36,1) both;animation-delay:calc(.34s + var(--i,0)*.075s)}
@keyframes splash-letter{0%{opacity:0;transform:translateY(14px) scale(.8)}60%{opacity:1;transform:translateY(-2px) scale(1.06)}100%{opacity:1;transform:none}}
.splash-bar{width:72px;height:2px;background:rgba(255,255,255,.16);overflow:hidden;position:relative;border-radius:2px;
  animation:splash-in .5s .3s both}
.splash-bar::after{content:'';position:absolute;inset:0;background:#f3ead9;transform-origin:left;animation:splash-bar 1.38s .2s cubic-bezier(.65,0,.35,1) both}
@keyframes splash-bob{0%{transform:translateY(30px) scale(.8) rotate(-3deg);opacity:0}52%{transform:translateY(-9px) scale(1.05) rotate(1.2deg);opacity:1}74%{transform:translateY(3px) scale(.985)}100%{transform:none;opacity:1}}
@keyframes splash-float{from{transform:translateY(0) scale(1)}to{transform:translateY(-5px) scale(1.018)}}
@keyframes splash-in{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
@keyframes splash-bar{from{transform:scaleX(0)}to{transform:scaleX(1)}}
.splash-leave-active{transition:opacity .45s ease,transform .45s cubic-bezier(.22,1,.36,1)}
.splash-leave-to{opacity:0;transform:scale(1.045)}
@media (prefers-reduced-motion:reduce){.splash img,.splash-ring,.splash-word span,.splash-bar,.splash-bar::after,.splash::before{animation:none}}
</style>
