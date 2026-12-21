<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue'
import bunnyIcon from './assets/bunny-icon.png'
import { Capacitor, registerPlugin } from '@capacitor/core'
import { aggregateSearch } from './services/aggregate'
import { fetchAudioBlobUrl } from './services/http'
import { getLyrics, invalidatePlayUrl, resolvePlayUrlDetailed } from './services/player'
import { fetchNeteaseDaily, fetchNeteasePlaylist, fetchQqPlaylist } from './services/sources'
import {
  fetchAccountProfile, fetchRemotePlaylists, pollQrLogin, startQrLogin,
  type AccountProfile, type QrSession, type RemotePlaylist,
} from './services/sync'
import { loadPlaylistsFromIdb, savePlaylistsToIdb } from './services/storage'
import type { Cookies, LyricsLine, Playlist, Song } from './services/types'
import {
  STYLE_PACKS, stylePackDef, pickPackLyricsMode, migrateStylePackId,
  type LyricsModeId, type StylePackId,
} from './stylePacks'
import { classifyGenreMood, genreMoodStyle } from './genreMood'
import FogGlass from './FogGlass.vue'
import { encodeWavAsync, ensureDownloadedModelUrl, ensureModelUrl, getCachedStems, isAbortError, putCachedStems, separateWithMdx } from './services/mdx'
import CamText from './CamText.vue'
import CustomSettingsPanel from './components/CustomSettingsPanel.vue'
import BlindBox, { type BlindTrack } from './components/BlindBox.vue'
import { custom, initCustomSettings } from './customSettings'

/* ============================================================
   Xmusic 移动端新 UI（与桌面同设计语言，三端同步）
   两空间：主页（中央大卡+侧卡半露、大留白）⇄ 播放页（全屏歌词舞台）。
   控件三处锁死、全风格不变位：顶部胶囊 / 底部进度胶囊（触摸展开）/
   右下圆钮（开面板⇄同位变 ×）。卡点击=聚焦，播放=卡上显式圆钮。
   背景=封面取色双层 crossfade；动效词表见 style.css（0.12/0.22/0.30/0.48）。
   其余功能（搜索/扫码同步/歌单/风格包/播放方式/人声/Cookie/每日）
   全收进右下圆钮的面板与长按菜单。音源逻辑在 services/，未改动。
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
/* 上次队列持久化：灵动岛/锁屏点回 App 时进程可能已被杀，current 为空
   旧版就只停在主页。恢复队列+位置（不自动播放），点回直接落播放页。 */
const savedQueue = load<{ queue: Song[]; index: number; pos: number }>('xmusic.lastQueue', { queue: [], index: -1, pos: 0 })
const queue = ref<Song[]>(Array.isArray(savedQueue.queue) ? savedQueue.queue : [])
const queueIndex = ref(queue.value.length ? Math.min(Math.max(0, savedQueue.index), queue.value.length - 1) : -1)
let pendingResumeSec = queueIndex.value >= 0 && savedQueue.pos > 3 ? savedQueue.pos : 0
const current = computed<Song | null>(() => queue.value[queueIndex.value] ?? null)
const selected = ref<Song | null>(queue.value[queueIndex.value] ?? null) // 主页焦点封面
const playing = ref(false)
const loadingTrack = ref(false)
const progress = ref(0)
const duration = ref(0)
const progressPct = computed(() => (duration.value > 0 ? Math.min(100, (progress.value / duration.value) * 100) : 0))
const lyrics = ref<LyricsLine[]>([])
const view = ref<'home' | 'now'>('home')
type Panel = '' | 'drawer' | 'styles' | 'playlists' | 'search' | 'sync' | 'settings' | 'songmenu' | 'stems' | 'custom'
const splashOn = ref(true); setTimeout(()=>{splashOn.value=false},1600)
const panel = ref<Panel>('')
/** 面板统一开关：打开/关闭都清掉长按计时，防止长按菜单在关面板后又自己弹出来（关不掉感） */
function openPanel(next: Panel) { clearTimeout(pressTimer); capsuleExpanded.value = false; chromeManualHidden.value = false; chromeIdle.value = false; panel.value = next; if (next === 'stems') void maybeModelSeparate() }
function closePanel() { clearTimeout(pressTimer); notifySepBackground(); panel.value = ''; menuSong.value = null; chromeManualHidden.value = false; wakeChrome() }
/** 分离进行中离开面板：不卡返回、后台继续，完成后自动切换；想停回面板点取消 */
function notifySepBackground() {
  if (panel.value === 'stems' && modelSepBusy.value) showToast('分离在后台继续，完成后自动切换；回人声/伴奏可取消')
}
/* 底部进度胶囊：默认只露 时间—进度—时间，触摸展开控制层，4s 无操作自动收回 */
const capsuleExpanded = ref(false)
let capsuleTimer = 0
function setCapsuleExpanded(on: boolean) {
  capsuleExpanded.value = on
  clearTimeout(capsuleTimer)
  if (on) capsuleTimer = window.setTimeout(() => { capsuleExpanded.value = false }, 4500)
}
function pokeCapsule() { if (capsuleExpanded.value) setCapsuleExpanded(true) }
/** 右下圆钮：同一个按钮同一位置，开面板⇄变 × 关面板（点一下开、再点一下关） */
function togglePanelFab() {
  chromeManualHidden.value = false
  chromeIdle.value = false
  if (panel.value) closePanel()
  else openPanel('drawer')
}
/** 面板内返回逐层：子面板→抽屉→关面板，永不一步跳没 */
function panelBack() {
  if (panel.value && panel.value !== 'drawer') { notifySepBackground(); openPanel('drawer') }
  else closePanel()
}
/* 自动隐藏真隐藏（第二轮）：仅 playing&&current 时计时，播放页 3.5s /
   主页 5s 后控件 opacity 0 + visibility hidden + pointer-events none
   （CSS 见 style.css 末层），只留 progress-anchor 细线。面板/盲盒/
   胶囊展开/弹窗打开或暂停时不隐藏且立即显形。pointerdown/wheel/
   keydown 唤醒（节流 250ms 重排计时）；唤醒那次点击 suppress 舞台
   隐藏 350ms，防 pointerdown 唤醒、click 又把控件藏回去的竞态——
   尤其返回按钮位置：真隐藏时第一下只唤醒（点击落点是舞台），
   第二下返回按钮已显形可正常点，不会循环藏掉。手动隐藏（单击
   舞台）同样可被任意触摸/按键唤回，不再锁死。 */
const chromeIdle = ref(false)
let chromeIdleTimer = 0
const chromeManualHidden = ref(false)
let chromeSuppressStageHideUntil = 0
let chromeLastPokeAt = 0
function chromeCanAutoHide() {
  return playing.value && !!current.value && custom.controlsAutoHide
    && !panel.value && !blindOpen.value && !capsuleExpanded.value && !promptDialog.value
}
function scheduleChromeHide() {
  clearTimeout(chromeIdleTimer)
  if (!chromeCanAutoHide() || chromeManualHidden.value) return
  chromeIdleTimer = window.setTimeout(() => {
    if (chromeCanAutoHide() && !chromeManualHidden.value) chromeIdle.value = true
  }, view.value === 'now' ? 3500 : 5000)
}
function wakeChrome() {
  chromeManualHidden.value = false
  chromeIdle.value = false
  scheduleChromeHide()
}
/** 用户活动唤醒：隐藏中第一下只唤醒并 suppress 随后的舞台 click */
function pokeChrome(e?: Event) {
  const target = e?.target as HTMLElement | null
  const onControl = !!target?.closest?.('button, a, input, textarea, select, label, .sheet, .prompt-card')
  const hidden = chromeIdle.value || chromeManualHidden.value
  if (hidden) {
    // 播放页自动隐藏时返回键仍常驻可点：点到已显形控件直接执行，
    // 不再先唤醒（否则顶栏位移，click 落空 = 返回点不动）；
    // 点到舞台空白才唤醒控件并把这一次点击留作唤醒，不误触隐藏。
    if (onControl) return
    const now = Date.now()
    chromeSuppressStageHideUntil = now + 350
    chromeLastPokeAt = now
    wakeChrome()
    return
  }
  if (onControl) { scheduleChromeHide(); return }
  const now = Date.now()
  if (now - chromeLastPokeAt < 250) return
  chromeLastPokeAt = now
  scheduleChromeHide()
}
window.addEventListener('pointerdown', pokeChrome, { passive: true })
window.addEventListener('wheel', pokeChrome, { passive: true })
window.addEventListener('keydown', pokeChrome)
watch(view, () => { wakeChrome(); startCameraLoop() })
watch([playing, current], () => {
  // 暂停/无歌不隐藏：立即显形并停计时；恢复播放重新计时
  if (!playing.value || !current.value) {
    clearTimeout(chromeIdleTimer)
    chromeManualHidden.value = false
    chromeIdle.value = false
  } else scheduleChromeHide()
})
watch(capsuleExpanded, (on) => { if (on) { clearTimeout(chromeIdleTimer); chromeIdle.value = false } else scheduleChromeHide() })
function onStageBlankClick(e: MouseEvent) {
  const t = e.target as HTMLElement
  if (t.closest('button, input, a')) return
  if (Date.now() < chromeSuppressStageHideUntil) return
  if (!chromeIdle.value && !chromeManualHidden.value) {
    if (!playing.value || !current.value) return // 暂停不隐藏
    chromeManualHidden.value = true
    chromeIdle.value = true
    clearTimeout(chromeIdleTimer)
  } else {
    wakeChrome()
  }
}
watch(progress, () => { if (!playing.value) startCameraLoop() })
watch(panel, (v) => {
  if (v) { clearTimeout(chromeIdleTimer); chromeManualHidden.value = false; chromeIdle.value = false }
  else { wakeChrome(); startCameraLoop() }
})
const menuSong = ref<Song | null>(null)
const toast = ref('')
/* 应用内弹窗（替代 window.prompt：安卓 WebView 不支持原生 prompt，
   调用会无响应/白屏）。新建/改名=输入框，加入歌单=歌单列表点选。 */
interface PromptDialogState {
  kind: 'create' | 'rename' | 'pick'
  title: string
  value: string
  playlistId?: string
  song?: Song
}
const promptDialog = ref<PromptDialogState | null>(null)
const promptInput = ref<HTMLInputElement | null>(null)
function openPrompt(dialog: PromptDialogState) {
  promptDialog.value = dialog
  if (dialog.kind !== 'pick') {
    void nextTick(() => { promptInput.value?.focus(); promptInput.value?.select() })
  }
}
function closePrompt() { promptDialog.value = null }

/* 风格包：五套整套切换（主界面+播放界面配套），持久化 */
const stylePack = ref<StylePackId>((() => {
  try { return migrateStylePackId(localStorage.getItem('xmusic-style-pack')) } catch { return 'slant' }
})())
const packName = computed(() => STYLE_PACKS.find(p => p.id === stylePack.value)?.name ?? '')
/** 风格包元数据（与桌面定义层同构）：主页骨架/歌词形态/主题都由元数据驱动，
 *  切包 = 换整套搭配（墙⇄轮播、歌词形态、主题），不只是换色。 */
const packDef = computed(() => stylePackDef(stylePack.value))
const packHomeView = computed(() => packDef.value.homeView)
const isWallHome = computed(() => packHomeView.value === 'wall')
const packLyricsMode = computed<LyricsModeId | null>(() =>
  pickPackLyricsMode(packDef.value, current.value?.id ?? selected.value?.id ?? ''))
const packFlash = ref('')
let packFlashTimer = 0
function setStylePack(id: StylePackId) {
  stylePack.value = id
  try { localStorage.setItem('xmusic-style-pack', id) } catch { /* 忽略 */ }
  packFlash.value = STYLE_PACKS.find(p => p.id === id)?.name ?? ''
  clearTimeout(packFlashTimer)
  packFlashTimer = window.setTimeout(() => (packFlash.value = ''), 1400)
}

/* ---------- 屏幕方向：竖屏 / 横屏（设置里切换，持久化） ----------
   原生清单已放行横屏（Info.plist / AndroidManifest），物理旋转直接走
   横屏布局；同时尝试 screen.orientation.lock 锁定所选方向。iOS
   WKWebView 不支持 lock、安卓 WebView 多半也要全屏才给锁，所以手机
   上方向不一致时用 CSS 旋转 .app 兜底（force-* 类，见 style.css）：
   选横屏立刻横过来，之后把手机转到横屏时视口翻转、旋转自动撤掉，
   两种状态共用同一套横屏布局，无缝衔接。平板/桌面大屏不强转，
   只靠物理旋转 + lock。横屏主页=封面墙铺满+中央卡，播放=全屏沉浸歌词。 */
type OrientationPref = 'auto' | 'portrait' | 'landscape'
/* 默认 auto：物理旋转即跟随（横屏沉浸/竖屏主页）。旧版默认竖屏存档无法与
   用户主动选竖屏区分，一次性迁移到 auto 并打 v2 标记，之后的选择照常记住。 */
const orientationPref = ref<OrientationPref>((() => {
  const stored = load<string>('xmusic.orientation', '')
  if (!load<boolean>('xmusic.orientation.v2', false)) {
    save('xmusic.orientation', 'auto'); save('xmusic.orientation.v2', true)
    return 'auto'
  }
  return stored === 'portrait' || stored === 'landscape' ? stored : 'auto'
})())
const viewportLandscape = ref(window.innerWidth > window.innerHeight)
const phoneViewport = ref(Math.min(window.innerWidth, window.innerHeight) <= 540)
const isLandscape = computed(() => orientationPref.value === 'landscape'
  || (orientationPref.value === 'auto' && viewportLandscape.value))
const forceLandscape = computed(() => orientationPref.value === 'landscape' && !viewportLandscape.value && phoneViewport.value)
const forcePortrait = computed(() => orientationPref.value === 'portrait' && viewportLandscape.value && phoneViewport.value)
function syncViewportOrientation() {
  viewportLandscape.value = window.innerWidth > window.innerHeight
  phoneViewport.value = Math.min(window.innerWidth, window.innerHeight) <= 540
}
window.addEventListener('resize', syncViewportOrientation)
window.addEventListener('orientationchange', syncViewportOrientation)
window.visualViewport?.addEventListener('resize', syncViewportOrientation)
window.matchMedia?.('(orientation: landscape)').addEventListener?.('change', syncViewportOrientation)
function lockScreenOrientation(pref: OrientationPref) {
  try {
    const so = screen.orientation as ScreenOrientation & {
      lock?: (o: string) => Promise<void>; unlock?: () => void
    }
    if (pref === 'auto') so?.unlock?.()
    else so?.lock?.(pref)?.catch(() => undefined)
  } catch { /* 不支持 lock 的 WebView 靠 CSS 旋转兜底，auto 靠物理旋转 */ }
}
function setOrientation(pref: OrientationPref) {
  orientationPref.value = pref
  save('xmusic.orientation', pref)
  save('xmusic.orientation.v2', true)
  lockScreenOrientation(pref)
  syncViewportOrientation()
  showToast(pref === 'auto' ? '自动方向 · 跟随手机旋转'
    : pref === 'landscape' ? '已切横屏 · 封面墙 + 沉浸歌词' : '已切竖屏')
}

let toastTimer = 0
function showToast(msg: string) {
  toast.value = msg
  clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => (toast.value = ''), 3200)
}


/* 主页只有一套：封面墙（wall）选歌 → 中央小播放器 → 展开进 now 播放页。
   旧「组合一/组合二」切换与 stage 主页舞台已删，旧存档键不再读取。 */
const expanding = ref(false)
const contracting = ref(false)
let stageTimer = 0
/* 三态：wall 封面墙选歌 / mid 中央卡小播放器（正在播焦点歌）/ stage 全屏留白歌词舞台 */
const homeState = computed<'wall' | 'mid' | 'stage'>(() =>
  view.value === 'now' ? 'stage'
    : current.value && selected.value && current.value.id === selected.value.id ? 'mid' : 'wall')
const motionMq = window.matchMedia?.('(prefers-reduced-motion: reduce)')
let reducedMotionCache = !!motionMq?.matches
motionMq?.addEventListener?.('change', (e) => { reducedMotionCache = e.matches })
const reducedMotion = () => reducedMotionCache
/** 中间态 → 舞台：中央封面放大溶解、墙退入雾中，舞台歌词随后浮起（同一空间连续） */
function enterStage() {
  capsuleExpanded.value = false
  if (view.value === 'now' || expanding.value) return
  clearTimeout(stageTimer); contracting.value = false
  if (reducedMotion()) { view.value = 'now'; return }
  expanding.value = true
  stageTimer = window.setTimeout(() => { view.value = 'now'; expanding.value = false }, 520)
}
/** 舞台 → 中间态：歌词先沉回雾里，再落回中央小播放器（逆向连续，不跳变） */
function exitStage() {
  capsuleExpanded.value = false
  chromeIdle.value = false
  chromeManualHidden.value = false
  // 展开动画中途也能取消：清计时器直接落回主页，界面永不卡在半路关不掉
  if (expanding.value) { clearTimeout(stageTimer); expanding.value = false; view.value = 'home'; return }
  if (view.value !== 'now' || contracting.value) return
  closePanel()
  if (reducedMotion()) { view.value = 'home'; return }
  contracting.value = true
  clearTimeout(stageTimer)
  stageTimer = window.setTimeout(() => { view.value = 'home'; contracting.value = false }, 380)
}

/** 返回逐层（Esc / 安卓返回键经 history / 下滑共用同一栈）：
 *  弹窗 → 面板（子面板先回抽屉）→ 胶囊展开层 → 播放页 → 主页。
 *  返回 true 表示吃掉这一层；主页无层可退返回 false 交给系统。 */
function goBackLayer(): boolean {
  if (promptDialog.value) { closePrompt(); return true }
  if (blindOpen.value) { blindOpen.value = false; refreshBlindOpened(); return true }
  if (panel.value) { panelBack(); return true }
  if (view.value === 'now' || expanding.value) { exitStage(); return true }
  if (capsuleExpanded.value) { setCapsuleExpanded(false); return true }
  return false
}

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


const activePlaylist = computed(
  () => playlists.value.find((p) => p.id === activePlaylistId.value) ?? playlists.value[0] ?? null,
)
const wallTracks = computed(() => activePlaylist.value?.tracks ?? [])
/* 歌单曲目列表先渲 80 行，点「显示更多」再 +80（大歌单开面板不卡） */
const trackListLimit = ref(80)
watch(activePlaylistId, () => { trackListLimit.value = 80 })
/* 歌单内找歌（导入大歌单后不用一首首翻）：输入即过滤当前歌单
   （歌名/歌手/专辑，忽略大小写、空格与标点），歌单行同时标注
   「含 N 首匹配」方便跨歌单找；定位按钮一键滚到正在播放那行。
   归一化检索串按歌曲 id 缓存，大歌单逐键输入不重复拼串。 */
const plFilter = ref('')
const plFlashIdx = ref(-1)
let plFlashTimer = 0
const normFind = (v: string) => v.toLowerCase().replace(/[\s\-_·・.,，。'"“”‘’()（）\[\]【】/\\|]+/g, '')
const plQuery = computed(() => normFind(plFilter.value))
const findHayCache = new Map<string, string>()
function songMatches(song: Song, q: string): boolean {
  if (!q) return true
  let hay = findHayCache.get(song.id)
  if (!hay) {
    hay = normFind(`${song.title}${song.artist}${song.album ?? ''}`)
    if (findHayCache.size > 4000) findHayCache.clear()
    findHayCache.set(song.id, hay)
  }
  return hay.includes(q)
}
const filteredTracks = computed(() => wallTracks.value
  .map((song, idx) => ({ song, idx }))
  .filter(({ song }) => songMatches(song, plQuery.value)))
/** 歌单行过滤：歌单名命中或含匹配曲目才显示，matches 供行内标注 */
const visiblePlaylists = computed(() => playlists.value
  .map((pl) => ({
    pl,
    matches: plQuery.value ? pl.tracks.filter((t) => songMatches(t, plQuery.value)).length : 0,
  }))
  .filter(({ pl, matches }) => !plQuery.value || matches > 0 || normFind(pl.name).includes(plQuery.value)))
watch(plFilter, () => { trackListLimit.value = 80 })
watch(panel, (v) => { if (v !== 'playlists') { plFilter.value = ''; plFlashIdx.value = -1 } })
/** 滚到曲目行并闪一下（定位当前播放 / 回车跳首个匹配共用） */
async function scrollToTrackRow(idx: number) {
  trackListLimit.value = Math.max(trackListLimit.value, idx + 40)
  await nextTick()
  document.getElementById(`pl-track-${idx}`)
    ?.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' })
  plFlashIdx.value = idx
  window.clearTimeout(plFlashTimer)
  plFlashTimer = window.setTimeout(() => { plFlashIdx.value = -1 }, 1600)
}
/** 定位当前播放：不在当前歌单就先切到它所在的歌单，再滚过去 */
async function locateCurrentTrack() {
  const cur = current.value
  if (!cur) { showToast('还没有正在播放的歌曲'); return }
  let idx = wallTracks.value.findIndex((t) => t.id === cur.id)
  if (idx < 0) {
    const owner = playlists.value.find((pl) => pl.tracks.some((t) => t.id === cur.id))
    if (!owner) { showToast('正在播放的歌不在歌单里（搜索 / 盲盒来源）'); return }
    activePlaylistId.value = owner.id
    idx = owner.tracks.findIndex((t) => t.id === cur.id)
    await nextTick() // 等 activePlaylistId 的 watch 重置完渲染上限再扩
  }
  plFilter.value = ''
  await scrollToTrackRow(idx)
}
/* 每日音乐盲盒：全部歌单去重为抽盒池，揭晓自动播放 */
const blindPoolSongs = computed<Song[]>(() => {
  const seen = new Set<string>(); const out: Song[] = []
  for (const pl of playlists.value) for (const t of pl.tracks) {
    if (seen.has(t.id)) continue; seen.add(t.id); out.push(t)
  }
  return out
})
/* 池为空（还没导入歌单）时不落 BlindBox 内置演示：上层用 aggregateSearch
   拉真曲真封面兜底，揭晓可直接播；拉取失败才回落内置演示，playBlind 再搜播。 */
const blindDemoSongs = ref<Song[]>([])
let blindDemoLoading = false
async function ensureBlindDemo() {
  if (blindPoolSongs.value.length || blindDemoSongs.value.length || blindDemoLoading) return
  blindDemoLoading = true
  try {
    const seeds = ['周杰伦', '林俊杰', '邓紫棋', '陈奕迅', '薛之谦', '毛不易', '李荣浩']
    const kw = seeds[Math.floor(Date.now() / 86400000) % seeds.length]!
    const found = await aggregateSearch(kw, 12, {
      qqCookie: cookies.qq, neteaseCookie: cookies.netease,
    })
    blindDemoSongs.value = found
      .filter((t) => t.coverUrl)
      .sort((a, b) => Number(a.isPaid ?? false) - Number(b.isPaid ?? false))
      .slice(0, 8)
  } catch { /* 网络失败保留空池，BlindBox 内置演示 + playBlind 搜播兜底 */ }
  finally { blindDemoLoading = false }
}
const blindTracks = computed<BlindTrack[]>(() => {
  const src = blindPoolSongs.value.length ? blindPoolSongs.value : blindDemoSongs.value
  return src.map((t) => ({ id: t.id, title: t.title, artist: t.artist, coverUrl: t.coverUrl, album: t.album }))
})
const blindOpen = ref(false)
watch(blindOpen, (on) => {
  if (on) { clearTimeout(chromeIdleTimer); chromeManualHidden.value = false; chromeIdle.value = false }
  else scheduleChromeHide()
})
/* 盲盒入口在主页左下小胶囊；每次打开 app 开屏后自动弹一次，
   当天已开过则弹已开揭晓态（BlindBox 内判定）。无取消按钮，点外面关。 */
const blindOpenedToday = ref(false)
function refreshBlindOpened() {
  const d = new Date()
  const key = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`
  try { blindOpenedToday.value = localStorage.getItem('xmusic-blindbox-opened') === key } catch { /* 忽略 */ }
}
refreshBlindOpened()
async function playBlind(t: BlindTrack) {
  // 队列去重：同一首在多个歌单里只留一份（blindPoolSongs 已去重）
  const all = blindPoolSongs.value
  const local = all.find((x) => x.id === t.id)
  if (local) { void playSong(local, all); return }
  const demo = blindDemoSongs.value.find((x) => x.id === t.id)
  if (demo) { void playSong(demo, blindDemoSongs.value); return }
  /* 内置演示曲（无封面占位）：按歌名+歌手现搜原唱真曲播放 */
  try {
    showToast(`正在为你找《${t.title}》…`)
    const found = await aggregateSearch(`${t.title} ${t.artist}`, 8, {
      qqCookie: cookies.qq, neteaseCookie: cookies.netease,
    })
    const song = found.find((x) => x.title.includes(t.title) && x.coverUrl) ?? found[0]
    if (song) { blindDemoSongs.value = found; void playSong(song, found); return }
    showToast('没搜到这首，同步歌单后盲盒会抽你的歌')
  } catch { showToast('搜索失败，检查网络后重试') }
}
/** 封面墙格子：真实封面 + 雾面星点填充格（不露空框），至少 20 格 */
const wallCells = computed(() => {
  // 横屏墙铺满：8 列 × 4 行；竖屏 4 列 × 5 行
  const cols = isLandscape.value ? 8 : 4
  const tracks = wallTracks.value.slice(0, cols * (isLandscape.value ? 4 : 6))
  const total = Math.max(isLandscape.value ? 32 : 20, Math.ceil(tracks.length / cols) * cols)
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
/** 主页「接下来」横条：焦点之后顺排（回绕），点按或横滑松手只聚焦不播放 */
const queueStrip = computed(() => {
  const list = wallTracks.value
  if (list.length < 2) return []
  const i = selectedIdx.value >= 0 ? selectedIdx.value : 0
  return Array.from({ length: Math.min(10, list.length - 1) },
    (_, k) => list[(i + 1 + k) % list.length])
})
/** 底部胶囊承载的歌：正在播的优先，否则焦点封面 */
const capsuleSong = computed(() => current.value ?? selected.value)
const capsuleLabel = computed(() => !current.value ? '轻点播放'
  : loadingTrack.value ? '载入中' : playing.value ? '正在播放' : '已暂停')

/* 歌单落盘：IndexedDB 为主（配额大），localStorage 兜底+留时间戳标记。
   防抖 400ms 合并连续变更，避免大歌单全量序列化堵主线程（导入卡/白屏）。
   localStorage 写失败（超配额）不再等于丢数据，IDB 那份才是准的。 */
let playlistsSaveTimer = 0
let playlistsHydrated = false
function persistPlaylists() {
  const savedAt = Date.now()
  void savePlaylistsToIdb(playlists.value, savedAt)
  save('xmusic.playlists', playlists.value)
  save('xmusic.playlists.savedAt', savedAt)
}
watch(playlists, () => {
  if (!playlistsHydrated) return // 水合完成前不落盘，免得旧 LS 数据盖掉 IDB 新数据
  window.clearTimeout(playlistsSaveTimer)
  playlistsSaveTimer = window.setTimeout(persistPlaylists, 400)
}, { deep: true })
/** 启动水合：IDB 与 LS 谁新用谁；IDB 还没有就把 LS 旧数据迁过去 */
async function hydratePlaylists() {
  try {
    const fromIdb = await loadPlaylistsFromIdb()
    const lsSavedAt = load<number>('xmusic.playlists.savedAt', 0)
    if (fromIdb && fromIdb.savedAt >= lsSavedAt) {
      playlists.value = fromIdb.playlists
      if (!playlists.value.some((p) => p.id === activePlaylistId.value)) {
        activePlaylistId.value = playlists.value[0]?.id ?? ''
      }
    } else if (playlists.value.length) {
      await savePlaylistsToIdb(playlists.value, lsSavedAt || Date.now())
    }
  } catch { /* IDB 不可用时继续用 LS 那份，不阻断启动 */ }
  playlistsHydrated = true
}
watch([queue, queueIndex], () => {
  if (queue.value.length) save('xmusic.lastQueue', { queue: queue.value.slice(0, 200), index: queueIndex.value, pos: pendingResumeSec || progress.value })
}, { deep: false })
watch(cookies, (v) => save('xmusic.cookies', v), { deep: true })
watch([activePlaylistId, wallTracks], () => {
  // 焦点必须落在当前歌单内：导入替换同 id 歌单、删歌、新建空歌单后
  // selected 为空/不在墙内时主页会整屏空白（真机 p2 空状态 bug）
  if (!wallTracks.value.length) { if (!current.value) selected.value = null; return }
  if (!wallTracks.value.some(s => s.id === selected.value?.id)) {
    selected.value = wallTracks.value.find(s => s.id === current.value?.id) ?? wallTracks.value[0]
  }
}, { immediate: true })

/* ---------- 音频 ---------- */
/* 双元素隔离（分离真生效的关键）：plainAudio 播远程直链、永不接 WebAudio；
   stemAudio 只播取回的本地 blob 并接声道图。旧版单元素接图后回原曲播
   远程直链必静音（无 CORS 污染），滑杆拖回中间就没声。 */
function makeAudioEl() {
  const el = new Audio()
  el.preload = 'auto'
  el.setAttribute('playsinline', '')
  return el
}
const plainAudio = makeAudioEl()
const stemAudio = makeAudioEl()
let audio: HTMLAudioElement = plainAudio
/* iOS WKWebView：异步解析直链（数秒）后再 audio.play() 会丢用户手势激活，
   被 NotAllowedError 拒播——导入歌「点播没反应」的一大真因。
   点播手势里同步用静音片段解锁音频元素，之后异步 play 才放行。 */
let audioUnlocked = false
const SILENT_WAV = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA='
function unlockAudio() {
  // 声道图必须在点播手势里建好并 resume：滑杆 input（拖动中）不算 iOS
  // 用户激活，在那里新建的 AudioContext 会停在 suspended，之后切到
  // stemAudio 是整首静音、拖滑杆毫无可听变化——手机上「人声控制没用」
  // 的主因。ensureStemGraph 是后文函数声明（提升），调用时声明已执行。
  ensureStemGraph()
  resumeStemCtx()
  if (audioUnlocked) return
  audioUnlocked = true
  for (const el of [plainAudio, stemAudio]) {
    if (el.src && !el.paused) continue
    const prevSrc = el.src
    el.muted = true
    el.src = SILENT_WAV
    el.play().then(() => {
      el.muted = false
      if (!el.src.startsWith('data:')) return // 真直链已接管，别动它
      el.pause()
      if (prevSrc) el.src = prevSrc; else el.removeAttribute('src')
    }).catch(() => { el.muted = false; if (el.src.startsWith('data:')) audioUnlocked = false })
  }
}
let lastPosSave = 0
for (const el of [plainAudio, stemAudio]) {
  el.addEventListener('timeupdate', () => {
    if (el !== audio) return
    // 节流：progress 一变整棵单文件组件重渲染（封面墙+逐字+ HUD），
    // timeupdate 原生约 4Hz 全量更新是播放页掉帧主因之一；0.2s 步进足够
    // 主页步进 0.5s（墙/胶囊不用逐帧），播放页 0.2s 保逐字
    if (Math.abs(el.currentTime - progress.value) >= (view.value === 'home' ? 0.5 : 0.2) || el.ended) progress.value = el.currentTime
    if (Date.now() - lastPosSave > 5000 && current.value) {
      lastPosSave = Date.now()
      updatePositionState()
      save('xmusic.lastQueue', { queue: queue.value.slice(0, 200), index: queueIndex.value, pos: el.currentTime })
    }
  })
  el.addEventListener('loadedmetadata', () => { if (el === audio) duration.value = el.duration || 0 })
  el.addEventListener('play', () => { if (el === audio) { playing.value = true; audioUnlocked = true; startCameraLoop(); updatePositionState() } })
  el.addEventListener('pause', () => { if (el === audio) { playing.value = false; updatePositionState() } })
  el.addEventListener('ended', () => { if (el === audio) next(true) })
}
;(window as unknown as { __xmusicAudio: () => HTMLAudioElement }).__xmusicAudio = () => audio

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
for (const el of [plainAudio, stemAudio]) el.addEventListener('error', () => {
  if (el !== audio) return
  if (loadingTrack.value || !el.src || el.src.startsWith('data:')) return
  showToast('播放中断，点播放键重试')
})

/* ---------- 人声 / 伴奏分离（通道法滑杆真生效） ----------
   stemBalance: -100 纯伴奏（侧边 L-R）/ 0 原曲 / +100 纯人声（中置 L+R），自由比例。
   旧版没法用的真因：QQ/网易云 CDN 不带 CORS 头，crossOrigin 载入被拒、
   不带 crossOrigin 时 createMediaElementSource 输出静音，滑杆一拖就
   失败回弹到原曲。修法：开启分离时经原生通道把整首取回成本地 blob
   （同源，见 http.fetchAudioBlobUrl）再进 WebAudio 声道图，位置与
   播放状态无缝接续；之后拖滑杆只改增益、即时生效不再重载。
   取回失败才恢复原曲并如实提示，绝不静音假播。 */
const stemBalance = ref<number>(load('xmusic.stemBalance', 0))
const stemLabel = computed(() => stemBalance.value === 0 ? '原曲'
  : stemBalance.value > 0 ? `人声 ${stemBalance.value}%` : `伴奏 ${-stemBalance.value}%`)
const stemLoading = ref(false)
let stemCtx: AudioContext | null = null
let stemOrigGain: GainNode | null = null
let stemMidGain: GainNode | null = null
let stemSideGain: GainNode | null = null
let stemGraphReady = false
let stemMaster: AudioNode | null = null
/* 当前曲的远程直链与已取回的本地 blob（只缓存一首，换歌即释放） */
let currentRemoteUrl = ''
let stemBlobUrl = ''
let stemBlobFor = ''
let stemReloadTimer = 0
let stemReloadToken = 0
function resumeStemCtx() {
  // iOS 上 AudioContext 常以 suspended/interrupted 起步或被系统打断，
  // 图一旦接上 audio 元素，不 resume 就是整首静音——每次交互都唤醒。
  // 后台不唤醒：分离已切回 plain 保活（见 visibilitychange），
  // statechange 里硬 resume 只会和系统挂起打架、还耗电。
  if (document.hidden) return
  if (stemCtx && stemCtx.state !== 'running') void stemCtx.resume().catch(() => undefined)
}
/* 分离后台切 plain：WebAudio 声道图在后台会被系统挂起（iOS 尤其），
   stemAudio 接在图上等于静音/被杀；plainAudio 直链不接图，后台照常播
   （iOS audio 后台模式 / 安卓媒体前台服务保活）。切后台强制回 plain
   但保留 stemBalance 比例，回前台自动切回分离，用户无感知。 */
let stemBgSuspended = false
function applyStemGains() {
  if (!stemCtx) return
  resumeStemCtx()
  // 感知曲线：线性比例下拖到 ±40 几乎听不出差异（像没生效），
  // 用 0.7 次幂把中段抬起来，拖一点就明显、两端仍是纯人声/纯伴奏
  const raw = stemBalance.value / 100
  const m = Math.sign(raw) * Math.pow(Math.abs(raw), 0.7)
  const t = stemCtx.currentTime
  if (modelStemsReady()) {
    // 模型双轨就绪：干净双轨增益，声道法三路全关（不再残留）
    stemOrigGain?.gain.setTargetAtTime(0, t, 0.03)
    stemMidGain?.gain.setTargetAtTime(0, t, 0.03)
    stemSideGain?.gain.setTargetAtTime(0, t, 0.03)
    modelVocGain?.gain.setTargetAtTime(raw >= 0 ? 1 : 1 + raw, t, 0.03)
    modelInstGain?.gain.setTargetAtTime(raw <= 0 ? 1 : 1 - raw, t, 0.03)
    return
  }
  stemOrigGain?.gain.setTargetAtTime(Math.pow(1 - Math.abs(m), 1.2), t, 0.03)
  stemMidGain?.gain.setTargetAtTime(m > 0 ? Math.min(1.25, m * 1.2) : 0, t, 0.03)
  // 侧边信号天然弱一截，伴奏侧多补偿，拖到 -100 不至于小声到像没声
  stemSideGain?.gain.setTargetAtTime(m < 0 ? Math.min(1.4, -m * 1.45) : 0, t, 0.03)
}
function ensureStemGraph(): boolean {
  if (stemGraphReady) { resumeStemCtx(); return true }
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctx) return false
  try {
  stemCtx = new Ctx({ latencyHint: 'interactive' })
  stemCtx.addEventListener?.('statechange', () => { if (playing.value) resumeStemCtx() })
  // 强制立体声通路：WKWebView 有把 MediaElementSource 降单声道的先例，
  // L=R 时侧边信号恒为 0、中置等于原曲，滑杆拖满也听不出任何差异
  try { stemCtx.destination.channelCount = Math.min(2, stemCtx.destination.maxChannelCount || 2) } catch { /* 忽略 */ }
  const src = stemCtx.createMediaElementSource(stemAudio) // 只接分离元素，原曲元素永不污染
  src.channelCount = 2; src.channelCountMode = 'explicit'; src.channelInterpretation = 'speakers'
  const comp = stemCtx.createDynamicsCompressor()
  comp.threshold.value = -14; comp.ratio.value = 6; comp.attack.value = 0.004; comp.release.value = 0.18
  comp.connect(stemCtx.destination)
  stemMaster = comp
  stemOrigGain = stemCtx.createGain()
  src.connect(stemOrigGain); stemOrigGain.connect(stemMaster!)
  const splitter = stemCtx.createChannelSplitter(2)
  splitter.channelCount = 2; splitter.channelCountMode = 'explicit'
  src.connect(splitter)
  const mk = (lSign: number, rSign: number) => {
    const merger = stemCtx!.createChannelMerger(2)
    merger.channelCount = 2; merger.channelCountMode = 'explicit'
    const out = stemCtx!.createGain(); out.gain.value = 0
    for (const [ch, sign] of [[0, lSign], [1, rSign]] as const) {
      const g = stemCtx!.createGain(); g.gain.value = sign * 0.5
      splitter.connect(g, ch)
      g.connect(merger, 0, 0); g.connect(merger, 0, 1)
    }
    merger.connect(out); out.connect(stemMaster!)
    return out
  }
  stemMidGain = mk(1, 1)
  stemSideGain = mk(1, -1)
  stemGraphReady = true
  resumeStemCtx()
  applyStemGains()
  return true
  } catch {
    // 建图失败绝不拖垮播放：清掉半成品，上层据此回原曲并提示
    stemCtx = null; stemGraphReady = false
    stemOrigGain = stemMidGain = stemSideGain = null; stemMaster = null
    return false
  }
}
/** 等声道图真跑起来再切换：ctx 还 suspended 就切过去等于静音假播。
 *  返回 false 时上层保持 plainAudio 原曲继续出声并提示。 */
async function ensureStemCtxRunning(): Promise<boolean> {
  if (!ensureStemGraph() || !stemCtx) return false
  if (stemCtx.state === 'running') return true
  try {
    await Promise.race([
      stemCtx.resume(),
      new Promise((r) => window.setTimeout(r, 900)),
    ])
  } catch { /* 落到下面统一判定 */ }
  return (stemCtx as AudioContext | null)?.state === 'running'
}
let stemBlobInflight: { url: string; promise: Promise<string> } | null = null
let stemBlobWanted = '' // 最近一次想要的直链：旧歌的取回晚到时不许覆盖新歌缓存
let stemBlobLoadingCount = 0
async function fetchStemBlob(remoteUrl: string): Promise<string> {
  try {
    return await fetchAudioBlobUrl(remoteUrl) // 原生通道，不受 CORS 限制
  } catch (e) {
    // 原生通道偶发失败（大文件过桥/超时）时再试 WebView fetch：
    // CDN 带 CORS 头时能救回，不带则立刻抛错、仍按原失败处理回原曲
    const r = await fetch(remoteUrl, { mode: 'cors' }).catch(() => null)
    if (!r?.ok) throw e
    const b = await r.blob()
    if (b.size < 64 * 1024) throw e
    return URL.createObjectURL(b)
  }
}
async function ensureStemBlob(remoteUrl: string): Promise<string> {
  stemBlobWanted = remoteUrl
  if (stemBlobUrl && stemBlobFor === remoteUrl) return stemBlobUrl
  // 并发去重：切歌预载与滑杆切换同时取同一首时只发一次请求，
  // 否则后到者 revoke 先到者正在播的 blob URL 会直接断声
  if (stemBlobInflight?.url === remoteUrl) return stemBlobInflight.promise
  stemLoading.value = true
  stemBlobLoadingCount++
  const promise = (async () => {
    const blobUrl = await fetchStemBlob(remoteUrl)
    if (stemBlobWanted !== remoteUrl) {
      URL.revokeObjectURL(blobUrl) // 已切歌：这份没人用了，别覆盖新歌缓存
      return blobUrl
    }
    if (stemBlobUrl && stemBlobUrl !== blobUrl) URL.revokeObjectURL(stemBlobUrl)
    stemBlobUrl = blobUrl
    stemBlobFor = remoteUrl
    return blobUrl
  })()
  stemBlobInflight = { url: remoteUrl, promise }
  try { return await promise } finally {
    if (stemBlobInflight?.promise === promise) stemBlobInflight = null
    if (--stemBlobLoadingCount <= 0) { stemBlobLoadingCount = 0; stemLoading.value = false }
  }
}
/** 滑杆 pointerdown（真手势）时预热：建图+resume 抢在拖动 input 之前，
 *  并提前取回 blob，拖动松手即切、之后拖动只改增益即时可听 */
function prefetchStem() {
  ensureStemGraph()
  resumeStemCtx()
  if (current.value && currentRemoteUrl && !document.hidden) {
    void ensureStemBlob(currentRemoteUrl).catch(() => undefined)
  }
}
async function loadAudioSrc(el: HTMLAudioElement, src: string, pos: number, wasPlaying: boolean): Promise<void> {
  el.removeAttribute('crossorigin')
  el.src = src
  await new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => { cleanup(); reject(new Error('load timeout')) }, 20000)
    const onOk = () => { cleanup(); resolve() }
    const onErr = () => { cleanup(); reject(new Error('load error')) }
    const cleanup = () => {
      window.clearTimeout(timer)
      el.removeEventListener('canplay', onOk)
      el.removeEventListener('loadeddata', onOk)
      el.removeEventListener('error', onErr)
    }
    el.addEventListener('canplay', onOk)
    el.addEventListener('loadeddata', onOk)
    el.addEventListener('error', onErr)
    el.load()
  })
  if (pos > 0) {
    try { el.currentTime = Math.min(pos, Math.max(0, (el.duration || pos) - 0.2)) } catch { /* 忽略 */ }
  }
  if (wasPlaying) { resumeStemCtx(); await el.play() }
}
/** 滑杆跨过原曲/分离边界时在双元素间无缝切换（位置/播放态接续）：
 *  进分离→blob 载入 stemAudio 后切过去、plainAudio 暂停留作退路；
 *  回原曲→切回 plainAudio 的远程直链。任一方向失败都留在原元素继续出声，
 *  绝不静音。已在分离元素上时拖动只改增益，即时生效。 */
let stemSyncInflight: Promise<void> | null = null
let stemSyncTarget: 'stem' | 'plain' | null = null
let stemSyncForUrl = ''
async function syncStemSource(opts: { quiet?: boolean; forcePlain?: boolean } = {}) {
  if (!current.value || !currentRemoteUrl) return
  const needStem = !opts.forcePlain && stemBalance.value !== 0
  if (needStem && document.hidden) { stemBgSuspended = true; return } // 后台不进分离，回前台再切
  const target = needStem ? 'stem' : 'plain'
  // 同方向、同曲的在途切换直接复用：拖动中每次 input 都调用也不会
  // 把正在下载 blob 的切换作废重来；反方向/换歌则新开一轮并作废旧的
  if (stemSyncInflight && stemSyncTarget === target && stemSyncForUrl === currentRemoteUrl) {
    return stemSyncInflight
  }
  if (needStem === (audio === stemAudio) && !stemSyncInflight) return
  const run = runSyncStemSource(opts, needStem)
  stemSyncInflight = run; stemSyncTarget = target; stemSyncForUrl = currentRemoteUrl
  try { await run } finally {
    if (stemSyncInflight === run) { stemSyncInflight = null; stemSyncTarget = null; stemSyncForUrl = '' }
  }
}
async function runSyncStemSource(opts: { quiet?: boolean; forcePlain?: boolean }, needStem: boolean) {
  const token = ++stemReloadToken
  if (needStem === (audio === stemAudio)) return // 已在目标元素上（本次调用只为作废反方向在途切换）
  const pos = audio.currentTime
  try {
    if (needStem) {
      if (!opts.quiet) showToast('正在载入分离音频，稍等几秒…')
      const blobUrl = await ensureStemBlob(currentRemoteUrl)
      if (token !== stemReloadToken || stemBalance.value === 0 || document.hidden) {
        if (document.hidden && stemBalance.value !== 0) stemBgSuspended = true
        return
      }
      applyStemGains()
      // 声道图没跑起来就切过去 = 静音假播、滑杆怎么拖都听不见：
      // 先确认 running，起不来就抛错走下面回原曲（plain 还在出声）
      if (!(await ensureStemCtxRunning())) throw new Error('分离声道未启动，已保持原曲播放')
      if (token !== stemReloadToken || stemBalance.value === 0 || document.hidden) {
        if (document.hidden && stemBalance.value !== 0) stemBgSuspended = true
        return
      }
      applyStemGains()
      await loadAudioSrc(stemAudio, blobUrl, pos, false)
      if (token !== stemReloadToken || stemBalance.value === 0 || document.hidden) {
        if (document.hidden && stemBalance.value !== 0) stemBgSuspended = true
        return
      }
      // 切换瞬间重取位置/播放态：取回 blob 的几秒里用户可能已暂停/拖进度，
      // 用开始时的快照会把暂停的歌擅自播起来、位置也倒退
      const posNow = plainAudio.currentTime
      const playingNow = !plainAudio.paused
      if (Math.abs(stemAudio.currentTime - posNow) > 0.12) {
        try { stemAudio.currentTime = posNow } catch { /* 忽略 */ }
      }
      audio = stemAudio
      duration.value = stemAudio.duration || duration.value
      progress.value = stemAudio.currentTime
      // 先让新元素出声再停旧的：play 被拒时旧元素还在响，不留静音空窗
      stemAudio.muted = false; stemAudio.volume = 1 // 防解锁静音片段的 muted 残留
      if (playingNow) {
        try { resumeStemCtx(); await stemAudio.play() }
        catch (e) { audio = plainAudio; throw e }
        if (stemCtx?.state !== 'running') {
          // 元素在播但声道图被系统挂起 = 静音：趁 plain 还没停切回去
          audio = plainAudio; stemAudio.pause()
          throw new Error('分离声道未启动，已保持原曲播放')
        }
      }
      plainAudio.pause()
      if (document.hidden && stemBalance.value !== 0) {
        // 切换途中进了后台：forcePlain 可能已提前返回（当时还在 plain），
        // 现在落点是 stem，必须再切回 plain，否则后台声道图被挂起=静音
        stemBgSuspended = true
        void syncStemSource({ quiet: true, forcePlain: true })
        return
      }
      if (!opts.quiet) showToast(`分离已生效 · ${stemLabel.value}`)
    } else {
      // plain 的 src 必须是当前曲直链：旧曲残留 src 会切回上一首的声音
      if (plainAudio.src !== currentRemoteUrl) {
        await loadAudioSrc(plainAudio, currentRemoteUrl, pos, false)
        if (token !== stemReloadToken || (!opts.forcePlain && stemBalance.value !== 0)) return
      }
      const posNow = stemAudio.currentTime
      const playingNow = !stemAudio.paused
      if (Math.abs(plainAudio.currentTime - posNow) > 0.12) {
        try { plainAudio.currentTime = posNow } catch { /* 忽略 */ }
      }
      audio = plainAudio
      plainAudio.muted = false; plainAudio.volume = 1
      duration.value = plainAudio.duration || duration.value
      progress.value = plainAudio.currentTime
      // 先 plain 出声再停 stem：后台切换 play 若被系统拒，分离声还在，
      // 不会切成静音（catch 里也不清比例，仍留在 stem 继续播）
      if (playingNow) {
        try { await plainAudio.play() }
        catch (e) { audio = stemAudio; throw e }
      }
      stemAudio.pause()
      if (opts.forcePlain) void stemCtx?.suspend().catch(() => undefined) // 后台挂起声道图省电，回前台 resume
      if (!opts.quiet) showToast('已回到原曲')
    }
  } catch (e) {
    if (token !== stemReloadToken) return
    if (needStem && audio !== stemAudio) {
      stemBalance.value = 0
      save('xmusic.stemBalance', 0)
      applyStemGains()
      const msg = e instanceof Error ? e.message : ''
      showToast(msg.includes('已保持原曲') ? msg : '该音源取回失败，已保持原曲播放')
    } else if (!needStem && audio === stemAudio && !opts.forcePlain) {
      showToast('回到原曲失败，继续当前播放')
    }
  }
}

/* ---------- 模型分离（默认主路径，声道法仅临时预览） ----------
   UVR MDX-Net 本地推理（onnxruntime-web，音频不出本机）：模型随
   App 出厂自带（约64MB 随包），打开面板/拖滑杆即整首分离，
   用户侧不下载。分离不阻塞 UI：推理走 Worker、主线程分片 yield，
   关闭/返回面板后台继续，面板内可取消（干净退出、不切双轨）。
   手机推理比桌面慢（整首可能数分钟），期间声道法预览先听着；
   双轨按歌曲缓存 IndexedDB，重复播放免重算。 */
const modelSepStatus = ref('')
const modelSepProgress = ref(0)
const modelSepBusy = ref(false)
let modelVocEl: HTMLAudioElement | null = null
let modelInstEl: HTMLAudioElement | null = null
let modelVocGain: GainNode | null = null
let modelInstGain: GainNode | null = null
let modelStemsFor = ''
let modelSepToken = 0
let modelSepAbort: AbortController | null = null
let modelSyncTimer = 0
function modelStemsReady(): boolean {
  return Boolean(modelVocEl && modelInstEl && current.value && modelStemsFor === current.value.id)
}
function syncModelStems() {
  if (!modelVocEl || !modelInstEl) return
  const main = audio === stemAudio ? stemAudio : plainAudio
  for (const el of [modelVocEl, modelInstEl]) {
    if (Math.abs(el.currentTime - main.currentTime) > 0.15) {
      try { el.currentTime = main.currentTime } catch { /* 未就绪 */ }
    }
    const shouldPlay = !main.paused && audio === stemAudio && !document.hidden
    if (shouldPlay && el.paused) { resumeStemCtx(); void el.play().catch(() => undefined) }
    if (!shouldPlay && !el.paused) el.pause()
  }
}
function clearModelStems() {
  window.clearInterval(modelSyncTimer)
  for (const el of [modelVocEl, modelInstEl]) {
    if (el) { el.pause(); const src = el.src; el.removeAttribute('src'); el.load(); if (src.startsWith('blob:')) URL.revokeObjectURL(src) }
  }
  modelVocEl = modelInstEl = null
  modelVocGain = modelInstGain = null
  modelStemsFor = ''
}
async function applyModelStems(trackId: string, vocals: ArrayBuffer, instrumental: ArrayBuffer): Promise<boolean> {
  if (!(await ensureStemCtxRunning()) || !stemCtx || !stemMaster) return false
  clearModelStems()
  const mk = (buf: ArrayBuffer) => {
    const el = new Audio(URL.createObjectURL(new Blob([buf], { type: 'audio/wav' })))
    el.preload = 'auto'
    const src = stemCtx!.createMediaElementSource(el)
    const gain = stemCtx!.createGain(); gain.gain.value = 0
    src.connect(gain); gain.connect(stemMaster!)
    return { el, gain }
  }
  const v = mk(vocals); const i = mk(instrumental)
  modelVocEl = v.el; modelInstEl = i.el; modelVocGain = v.gain; modelInstGain = i.gain
  modelStemsFor = trackId
  applyStemGains()
  syncModelStems()
  modelSyncTimer = window.setInterval(syncModelStems, 250)
  return true
}
async function maybeModelSeparate() {
  const track = current.value
  if (!track || !currentRemoteUrl || modelSepBusy.value) return
  if (modelStemsFor === track.id && modelVocEl) return
  const token = ++modelSepToken
  const abort = new AbortController()
  modelSepAbort = abort
  const { signal } = abort
  const isCurrent = () => token === modelSepToken && current.value?.id === track.id
  modelSepBusy.value = true; modelSepProgress.value = 0
  try {
    const cached = await getCachedStems(track.id)
    if (!isCurrent() || signal.aborted) return
    if (cached) {
      modelSepStatus.value = await applyModelStems(track.id, cached.vocals, cached.instrumental)
        ? '已载入缓存的模型分离（干净双轨）' : '模型双轨载入失败，暂用声道法预览'
      return
    }
    // 模型出厂自带：直接取包内资源，不下载、不等网络
    modelSepStatus.value = '载入自带分离模型…'
    const modelUrl = await ensureModelUrl(undefined, signal)
    if (!isCurrent() || signal.aborted) return
    modelSepStatus.value = '载入整首音频…'
    const blobUrl = await ensureStemBlob(currentRemoteUrl)
    const data = await (await fetch(blobUrl, { signal })).arrayBuffer()
    if (!isCurrent() || signal.aborted) return
    const ctx = new OfflineAudioContext(2, 44100, 44100)
    const decoded = await ctx.decodeAudioData(data)
    const frames = Math.ceil(decoded.duration * 44100)
    const offline = new OfflineAudioContext(2, frames, 44100)
    const source = offline.createBufferSource(); source.buffer = decoded
    source.connect(offline.destination); source.start()
    const rendered = await offline.startRendering()
    if (!isCurrent() || signal.aborted) return
    const left = rendered.getChannelData(0).slice()
    const right = (rendered.numberOfChannels > 1 ? rendered.getChannelData(1) : rendered.getChannelData(0)).slice()
    modelSepStatus.value = '本地模型分离中（音频不出本机，手机上需等一会儿）…'
    const result = await separateWithMdx(modelUrl, left, right, (ratio) => {
      if (!isCurrent()) return
      modelSepProgress.value = ratio
      modelSepStatus.value = `本地模型分离中 ${Math.round(ratio * 100)}%（完成前为声道法临时预览）`
    }, {
      signal,
      // 仅包内模型损坏/缺失时才走旧下载路径兜底，正常永不触发
      fallbackModelUrl: () => ensureDownloadedModelUrl((received, total) => {
        if (!isCurrent()) return
        modelSepProgress.value = total > 0 ? received / total : 0
        modelSepStatus.value = `自带模型不可用，兜底下载 ${(received / 1048576).toFixed(1)} / ${(total / 1048576).toFixed(1)} MB`
      }, signal),
    })
    if (!isCurrent() || signal.aborted) return
    modelSepStatus.value = '分离完成，正在生成双轨…'
    const vocals = await encodeWavAsync(result.vocals[0], result.vocals[1], result.sampleRate, signal)
    const instrumental = await encodeWavAsync(result.instrumental[0], result.instrumental[1], result.sampleRate, signal)
    await putCachedStems(track.id, vocals, instrumental)
    if (!isCurrent() || signal.aborted) return
    modelSepProgress.value = 1
    const applied = await applyModelStems(track.id, vocals, instrumental)
    modelSepStatus.value = applied
      ? '模型分离完成（干净双轨），拖动滑杆调比例' : '模型分离完成并缓存，双轨载入失败暂用声道法'
    if (panel.value !== 'stems') showToast(applied ? '模型分离完成，已切换干净双轨' : '模型分离完成并缓存')
  } catch (e) {
    if (isAbortError(e) || signal.aborted) {
      // 干净取消：不切双轨、不缓存半成品，当前播放（原曲/声道法）不受影响
      if (isCurrent()) { modelSepStatus.value = '已取消分离，继续当前播放'; modelSepProgress.value = 0 }
    } else if (isCurrent()) {
      modelSepStatus.value = `模型分离失败：${e instanceof Error ? e.message : String(e)}（暂用声道法预览）`
      if (panel.value !== 'stems') showToast('模型分离失败，暂用声道法预览')
    }
  } finally {
    if (token === modelSepToken) { modelSepBusy.value = false; modelSepAbort = null }
  }
}

/** 取消分离：立即发信号，当前推理块结束后干净退出；UI/播放全程不受影响 */
function cancelModelSeparate() {
  if (!modelSepBusy.value || !modelSepAbort) return
  modelSepStatus.value = '正在取消分离…'
  modelSepAbort.abort()
}

function setStemBalance(v: number, immediate = false) {
  stemBalance.value = Math.max(-100, Math.min(100, Math.round(v)))
  if (stemBalance.value === 0) stemBgSuspended = false
  if (stemBalance.value !== 0 && !currentRemoteUrl && immediate) showToast('已记住比例，播放歌曲后分离自动生效')
  save('xmusic.stemBalance', stemBalance.value)
  if (stemBalance.value !== 0) { ensureStemGraph(); void maybeModelSeparate() }
  applyStemGains() // 已在 blob 上时拖动即时听见比例变化
  window.clearTimeout(stemReloadTimer)
  if (immediate || stemBalance.value !== 0 || stemSyncInflight) {
    // 进分离立刻开始取回 blob（同方向在途切换会被复用，不重来）；
    // 拖回 0 且还在下载时立刻作废，别等下载完又擅自切过去
    void syncStemSource()
  } else {
    // 退回原曲留 180ms：拖动穿过中心时不来回抖动切换元素
    stemReloadTimer = window.setTimeout(() => { void syncStemSource() }, 180)
  }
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
const fogProgress = computed(() => {
  if (!currentLine.value) return 0
  const start = currentLine.value.timeMs
  const end = nextLine.value?.timeMs ?? start + 4000
  return Math.max(0, Math.min(1, (progress.value * 1000 - start) / Math.max(600, end - start)))
})
const splitTokens = computed(() => {
  const text = currentLine.value?.text ?? current.value?.title ?? ''
  return text.split(/\s+/).filter(Boolean).length > 1
    ? text.split(/\s+/).filter(Boolean)
    : Array.from(text.replace(/\s+/g, '')).reduce<string[]>((acc, ch, i) => {
        if (i % 2 === 0) acc.push(ch); else acc[acc.length - 1] += ch
        return acc
      }, [])
})

/* ---------- 曲风氛围（rhythm 按曲风变样子，见 genreMood.ts） ----------
   焦点歌/正在播的歌各算一份；歌词只喂给正在播的那首，浏览别的歌时
   只靠歌名/歌手/专辑，避免拿当前歌词给焦点歌分类。 */
const lyricsText = computed(() => lyrics.value.slice(0, 60).map(l => l.text).join(' '))
const selectedMood = computed(() => selected.value
  ? classifyGenreMood({
      title: selected.value.title, artist: selected.value.artist, album: selected.value.album,
      lyricsText: current.value?.id === selected.value.id ? lyricsText.value : '',
    })
  : classifyGenreMood({ title: '', artist: '' }))
const currentMood = computed(() => current.value
  ? classifyGenreMood({
      title: current.value.title, artist: current.value.artist, album: current.value.album,
      lyricsText: lyricsText.value,
    })
  : selectedMood.value)
const selectedMoodStyle = computed(() => genreMoodStyle(selectedMood.value))

/* ---------- Folia 拼贴墙格子（rhythm 主页） ----------
   整面墙铺满：竖屏 4×7、横屏 8×4，直角黑缝；以焦点歌为中心取
   窗口（歌多时邻歌都在墙上，歌少时循环填满不露空框）。每格带
   距中心距离档位，邻格压暗、远格更暗，中央格由小播放器盖住膨胀。 */
interface FoliaCell { key: number; song: Song; col: number; row: number; dim: number; index: number }
/* 2026-12-12 用户：封面太密 → 格子放大密度降约 1/4-1/3（横屏 14→11 列、
   竖屏 8→6 列），中央卡 hole 相应收为 3×2 / 2×2 保持比例协调 */
/* p3 排太满：整墙格子从竖屏 6×11 / 横屏 11×6 降到 5×9 / 8×6（约减 1/3），
   格子放大、墙不再密不透风；中央 hole 仍 2×2 保持小播放器份量。 */
/* 三套墙包共用挤开机制、但几何必须真不同（序 2026-12-16 反馈主页只剩
   两种/风格包重复）：slant 格大而疏、中央卡更宽；rhythm 保持已认可的
   5×9 规则拼贴；bravais 格小而密、中央卡竖长。切包 watch 已 resetWallHome，
   hole/pan 按新几何重算。 */
const foliaGeom = computed(() => {
  const land = isLandscape.value
  if (stylePack.value === 'slant') return land
    ? { cols: 7, rows: 5, left: -18, top: -24, w: 136, h: 148, holeC: 2, holeR: 2, hole0: { col: 2, row: 1 } }
    : { cols: 4, rows: 7, left: -22, top: -27, w: 144, h: 154, holeC: 2, holeR: 2, hole0: { col: 1, row: 2 } }
  if (stylePack.value === 'bravais') return land
    ? { cols: 10, rows: 7, left: -26, top: -34, w: 152, h: 168, holeC: 3, holeR: 3, hole0: { col: 3, row: 2 } }
    : { cols: 6, rows: 10, left: -34, top: -40, w: 168, h: 180, holeC: 2, holeR: 3, hole0: { col: 2, row: 3 } }
  return land
    ? { cols: 8, rows: 6, left: -22, top: -30, w: 148, h: 156, holeC: 2, holeR: 2, hole0: { col: 3, row: 2 } }
    : { cols: 5, rows: 9, left: -30, top: -36, w: 160, h: 174, holeC: 2, holeR: 2, hole0: { col: 2, row: 3 } }
})
const foliaCells = computed<FoliaCell[]>(() => {
  const { cols, rows } = foliaGeom.value
  const list = wallTracks.value
  if (!list.length) return []
  const cx = (cols - 1) / 2
  const cy = (rows - 1) / 2
  return Array.from({ length: cols * rows }, (_, i) => {
    const index = (i + Math.floor(i / cols) * 2) % list.length
    const dist = Math.hypot((i % cols) - cx, Math.floor(i / cols) - cy)
    return {
      key: i, song: list[index]!, col: i % cols, row: Math.floor(i / cols),
      dim: dist < 1.6 ? 0 : dist < 2.6 ? 1 : dist < 3.6 ? 2 : 3, index,
    }
  })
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
/** 巨字自适应：短句顶满屏宽，长句自动收一档，永远占大半屏不溢出 */
/* 字号同时受屏宽与舞台高约束：只按 vw 时短句在矮屏/控制舱占位下会顶出舞台 */
const lyricStageStyle = computed(() => {
  const n = Math.max(lyricChars.value.length, 1)
  // cqw/cqh = .app 容器宽/高：自然横屏与 CSS 强转横屏数值一致，
  // 不受物理视口 vw/dvh 互换影响。横屏舞台宽而矮，字号档位整体放大。
  const size = isLandscape.value
    ? (n <= 6 ? 'min(12cqw,24cqh)' : n <= 9 ? 'min(10cqw,20cqh)'
      : n <= 13 ? 'min(8cqw,16cqh)' : n <= 18 ? 'min(6.4cqw,13cqh)'
      : n <= 26 ? 'min(5.4cqw,11cqh)' : 'min(4.8cqw,9.5cqh)')
    : (n <= 6 ? 'min(18cqw,10.5cqh)' : n <= 9 ? 'min(16cqw,9.5cqh)'
      : n <= 13 ? 'min(13.5cqw,8.5cqh)' : n <= 18 ? 'min(11cqw,7.5cqh)'
      : n <= 26 ? 'min(9.5cqw,6.8cqh)' : 'min(8.2cqw,6cqh)')
  return { '--lyr-size': size } as Record<string, string>
})
/** rhythm 舞台样式 = 巨字字号 + 曲风变量（辉光色/压暗/强度/字重） */
const currentMoodStyle = computed(() => ({
  ...lyricStageStyle.value, ...genreMoodStyle(currentMood.value),
}))

/* 逐字版式轮换：每句换一种排布（弧线/散点/叠排/竖排），顺序按风格包错开，
   同一句内稳定、换句才轮换；版式只改逐字 --vx/--vy/--vr/--vs 变量，
   与运镜/逐字点亮叠加不冲突。 */
type LyricVariant = 'arc' | 'scatter' | 'stack' | 'vertical'
/* 每套一个签名版式（3/4 的行）+ 一个专属副版式（每 4 行一次）：
   旧版四套轮换同一组四种版式，播几句就同脸（用户反馈三种重复换色） */
const VARIANT_ORDER: Record<StylePackId, [LyricVariant, LyricVariant]> = {
  slant: ['stack', 'stack'],
  misthand: ['vertical', 'vertical'],
  rhythm: ['stack', 'scatter'],
  free: ['arc', 'arc'],
  bravais: ['scatter', 'scatter'],
}
/* 由 stylePacks.ts 的 lyricsMode / lyricsPool 元数据映射逐字版式；
   节拍/方向仍由各套自身的模板与字体决定，这里只消费元数据不另造形态。 */
const MODE_VARIANT: Partial<Record<LyricsModeId, LyricVariant>> = {
  walllist: 'stack', floatjoin: 'vertical', brushdiag: 'scatter', camspace: 'arc',
  poster: 'scatter', immersive: 'stack',
}
const MODE_ALT: Partial<Record<LyricsModeId, LyricVariant>> = {
  walllist: 'stack', floatjoin: 'vertical', brushdiag: 'stack', camspace: 'arc',
  poster: 'stack', immersive: 'scatter',
}
const lineVariant = computed<LyricVariant>(() => {
  // rhythm 按曲风定形态（古风/伤感竖排、说唱/摇滚散布、电子/爵士弧线、
  // 抒情/民谣横排叠压），每 4 行轮换该曲风的副形态；其余套不变。
  if (stylePack.value === 'rhythm') {
    const m = currentMood.value
    return Math.abs(currentLineIndex.value) % 4 === 3 ? m.altVariant : m.variant
  }
  const mode = packLyricsMode.value
  const [fallbackMain, fallbackSub] = VARIANT_ORDER[stylePack.value]
  const main = (mode && MODE_VARIANT[mode]) || fallbackMain
  const sub = (mode && MODE_ALT[mode]) || fallbackSub
  return Math.abs(currentLineIndex.value) % 4 === 3 ? sub : main
})
/** 确定性伪随机：同一句同一字位置稳定，不逐帧抖 */
function seedRand(seed: number) {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453
  return x - Math.floor(x)
}
function charVariantStyle(i: number, n: number): Record<string, string> {
  const v = lineVariant.value
  const t = n <= 1 ? 0.5 : i / (n - 1)
  const seed = currentLineIndex.value * 97 + i * 13
  // rhythm 动效强度随曲风：伤感/古风收着（amp≈0.6），说唱/摇滚放开（amp≈1.1）
  const amp = stylePack.value === 'rhythm' ? 0.35 + 0.75 * currentMood.value.intensity : 1
  if (v === 'arc') {
    return {
      '--vx': '0px',
      '--vy': `${(-Math.sin(t * Math.PI) * 0.42 * amp).toFixed(3)}em`,
      '--vr': `${((t - 0.5) * 26 * amp).toFixed(1)}deg`,
      '--vs': (1 + Math.sin(t * Math.PI) * 0.16 * amp).toFixed(3),
    }
  }
  if (v === 'scatter') {
    return {
      '--vx': `${((seedRand(seed) - 0.5) * 0.22 * amp).toFixed(3)}em`,
      '--vy': `${((seedRand(seed + 1) - 0.5) * 0.72 * amp).toFixed(3)}em`,
      '--vr': `${((seedRand(seed + 2) - 0.5) * 30 * amp).toFixed(1)}deg`,
      '--vs': (0.82 + seedRand(seed + 3) * 0.5 * amp).toFixed(3),
    }
  }
  if (v === 'stack') {
    return {
      '--vx': `${((i % 2 ? 0.1 : -0.06) * amp).toFixed(2)}em`,
      '--vy': `${(((i % 3) - 1) * 0.14 * amp).toFixed(3)}em`,
      '--vr': `${((i % 2 ? 2.5 : -2.5) * amp).toFixed(1)}deg`,
      '--vs': (i % 4 === 0 ? 1 + 0.22 * amp : 0.94).toFixed(2),
    }
  }
  return { '--vx': '0px', '--vy': '0px', '--vr': '0deg', '--vs': '1' } // vertical 由容器 writing-mode 实现
}
/** 逐字样式缓存：progress 每 0.2s 触发整树重渲染时不再逐字重算伪随机/拼对象 */
const CHAR_DELAY: Record<StylePackId, number> = { slant: 60, misthand: 70, rhythm: 45, free: 40, bravais: 55 }
const charStyles = computed(() => lyricChars.value.map((_, i) => ({
  ...charVariantStyle(i, lyricChars.value.length),
  '--i': i, '--n': lyricChars.value.length,
  // rhythm 逐字间隔随曲风（说唱快、伤感慢）
  animationDelay: `${i * (stylePack.value === 'rhythm' ? currentMood.value.charDelay : CHAR_DELAY[stylePack.value])}ms`,
})))
/* 漂浮拼合（手机，与桌面 floatjoin 同口径）：连续汉字每 2 字一组共享
   散布偏移防压字，拉丁逐字；入场从散布飞回拼合，唱到只点亮不飞。 */
const floatStyles = computed(() => lyricChars.value.map((ch, i) => {
  const chars = lyricChars.value
  const units = Math.max(1, chars.reduce((a, c) => a + (/[\u4e00-\u9fff]/.test(c) ? 1 : 0.55), 0))
  const damp = Math.min(1, 8 / units)
  const isCjk = /[\u4e00-\u9fff]/.test(ch)
  const g = isCjk ? Math.floor(i / 2) : i
  const seed = currentLineIndex.value * 131 + g * 17
  const jx = isCjk ? (seedRand(seed + 5) - 0.5) * 0.22 : 0
  const jy = isCjk ? (seedRand(seed + 6) - 0.5) * 0.22 : 0
  return {
    '--fx': `${(((seedRand(seed) - 0.5) * 1.7 + jx) * damp).toFixed(3)}em`,
    '--fy': `${(((seedRand(seed + 1) - 0.5) * 2 + jy) * damp).toFixed(3)}em`,
    '--fr': `${((seedRand(seed + 2) - 0.5) * 26 * damp).toFixed(1)}deg`,
    '--i': String(i),
    animationDelay: `${i * 22}ms`,
  } as Record<string, string>
}))
/* ===== 第三套 对角手写（手机，与桌面 brushdiag 同形态）=====
   当前句词块散布右上、旧句左下锚点、右侧悬浮封面卡、底部小字幕。 */
type MChar = { ch: string; index: number; state: 'sung' | 'current' | 'unsung' }
function mCharsOf(text: string, prog: number): MChar[] {
  const chars = Array.from(text)
  const lit = Math.min(1, Math.max(0, prog)) * chars.length
  const cur = Math.floor(lit)
  return chars.map((ch, i) => ({
    ch: ch === ' ' ? '\u00a0' : ch, index: i,
    state: i < cur ? 'sung' as const : i === cur && lit < chars.length ? 'current' as const : 'unsung' as const,
  }))
}
const lineProg = computed(() => {
  if (!currentLine.value) return 0
  const start = currentLine.value.timeMs
  const end = nextLine.value?.timeMs ?? start + 4000
  return Math.max(0, Math.min(1, (progress.value * 1000 - start) / Math.max(600, end - start)))
})
const brushBlocks = computed(() => {
  const chars = mCharsOf(currentLine.value?.text ?? current.value?.title ?? '', lineProg.value)
  const blocks: { key: number; drop: string; gap: string; chars: (MChar & { scale: string; rot: string; drop: string })[] }[] = []
  let i = 0
  while (i < chars.length) {
    const ch = chars[i].ch
    let j = i + 1
    if (/[\u3400-\u9fff]/.test(ch)) {
      if (j < chars.length && /[\u3400-\u9fff]/.test(chars[j].ch)) j += 1
    } else if (/[A-Za-z0-9]/.test(ch)) {
      while (j < chars.length && /[A-Za-z0-9'’-]/.test(chars[j].ch)) j += 1
    }
    const seed = seedRand(currentLineIndex.value * 61 + blocks.length * 37)
    const seed2 = seedRand(currentLineIndex.value * 43 + blocks.length * 53)
    blocks.push({
      key: i,
      drop: `${((seed - 0.5) * 0.34).toFixed(2)}em`,
      gap: `${(0.04 + seed2 * 0.2).toFixed(2)}em`,
      chars: chars.slice(i, j).map((c) => {
        const cs = seedRand(currentLineIndex.value * 73 + c.index * 29)
        return { ...c, scale: (0.9 + cs * 0.24).toFixed(2), rot: `${((cs - 0.5) * 6).toFixed(1)}deg`, drop: `${((cs - 0.5) * 0.16).toFixed(2)}em` }
      }),
    })
    i = j
    while (i < chars.length && chars[i].ch === '\u00a0') i += 1
  }
  return blocks
})

/* ===== 第四套 运镜海报（手机，与桌面 camspace 同形态）=====
   字簇散布世界坐标（横排/竖排/对角/散点逐句变），相机整首推进横移
   斜移轻滚转，Catmull-Rom 穿字簇中心句间不停，四层视差。 */
function camClusterPos(i: number) {
  return {
    x: i * 86,
    y: Math.sin(i * 2.3 + 0.6) * 14,
    rot: [-4, 3, -9, 6][((i % 4) + 4) % 4],
    stretch: [1, 1.14, 0.9, 1.06][((i % 4) + 4) % 4],
  }
}
function camGroupsOf(text: string, prog: number) {
  const chars = mCharsOf(text, prog)
  const tokens: { chars: MChar[]; units: number }[] = []
  let i = 0
  while (i < chars.length) {
    const ch = chars[i].ch
    let j = i + 1
    if (/[\u3400-\u9fff]/.test(ch)) {
      while (j < chars.length && /[\u3400-\u9fff]/.test(chars[j].ch) && j - i < 3) j += 1
    } else if (/[A-Za-z0-9]/.test(ch)) {
      while (j < chars.length && /[A-Za-z0-9'’-]/.test(chars[j].ch)) j += 1
    }
    const slice = chars.slice(i, j)
    tokens.push({ chars: slice, units: slice.reduce((a, c) => a + (/[\u3400-\u9fff]/.test(c.ch) ? 1 : 0.55), 0) })
    i = j
    while (i < chars.length && chars[i].ch === '\u00a0') i += 1
  }
  if (!tokens.length) return []
  const groups: { chars: MChar[]; units: number }[] = []
  const totalUnits = tokens.reduce((a, t) => a + t.units, 0)
  const per = Math.ceil(tokens.length / Math.min(4, Math.max(2, Math.ceil(totalUnits / 3.4))))
  for (let k = 0; k < tokens.length; k += per) {
    const part = tokens.slice(k, k + per)
    groups.push({ chars: part.flatMap((t) => t.chars), units: part.reduce((a, t) => a + t.units, 0) })
  }
  const keyAt = groups.reduce((best, g, gi) => (g.units > groups[best].units ? gi : best), 0)
  return groups.map((g, gi) => ({
    key: gi, chars: g.chars,
    kind: gi === keyAt ? 'key' : gi % 2 ? 'sub' : 'mid',
    size: gi === keyAt
      ? `clamp(60px, min(40cqh, ${(128 / Math.max(g.units, 1)).toFixed(1)}cqw), 340px)`
      : undefined,
  }))
}
const camClusters = computed(() => {
  const out: { idx: number; offset: number; groups: ReturnType<typeof camGroupsOf>; style: Record<string, string> }[] = []
  for (const offset of [-1, 0, 1]) {
    const idx = currentLineIndex.value + offset
    const line = idx >= 0 && idx < lyrics.value.length ? lyrics.value[idx] : null
    const text = line?.text ?? (offset === 0 ? current.value?.title ?? '' : '')
    if (!text) continue
    const pos = camClusterPos(Math.max(idx, 0))
    const lp = lineProg.value
    const opacity = offset === 0 ? 1
      : offset < 0 ? Math.max(0, 0.55 * (1 - lp / 0.3))
      : lp > 0.82 ? ((lp - 0.82) / 0.18) * 0.9 : 0
    out.push({
      idx, offset,
      groups: camGroupsOf(text, offset === 0 ? lineProg.value : offset < 0 ? 1 : 0),
      style: {
        left: `calc(50% + ${pos.x}cqw)`,
        top: `calc(50% + ${pos.y}cqh)`,
        transform: `translate(-50%,-50%) rotate(${pos.rot}deg) scaleY(${pos.stretch})`,
        opacity: opacity.toFixed(3),
      },
    })
  }
  return out
})
let camSmoothM: { x: number; y: number; s: number; r: number } | null = null
const camWorldEl = ref<HTMLElement | null>(null)
const camDecorEl = ref<HTMLElement | null>(null)
const camFgEl = ref<HTMLElement | null>(null)

/* ===== 主页拖墙（手机触摸，与桌面同规格）=====
   用户抓住封面墙画面自由拖动平移：墙面铺得超出四边（竖屏
   175%×186%、横屏 175%×175%），1:1 跟手、无自动放大；松手
   惯性滑行衰减停在拖到的位置，不回弹原位；边缘橡皮筋阻尼，
   只回弹到边界内不露空白。中央展开砖拖动中淡出、松手恢复。
   6px 阈值区分点击/拖动，拖完抑制误触。 */
const wallPan = ref({ x: 0, y: 0 })
const wallDrag = ref({ active: false })
/* ===== 主页封面墙网格求解（手机，与桌面同口径，2026-12-12 错位重做）=====
 * 中央大卡占确定整格区域（hole 3×2），每张封面分配到确定格位，
 * 占用集保证不重叠；点哪张哪张边移边长大到中央、邻居链式挤开、
 * 旧大卡缩小挤到外围（残影 FLIP），落定严丝合缝、缝隙统一 2px。
 * 拖墙自由平移停住保留，点击镜头把 hole 推回画面中央。 */
const focusCellKey = ref<number | null>(null)
const wallHole = ref({ ...foliaGeom.value.hole0 })
const wallSnapping = ref(false)
let wallSnapTimer = 0
const wallGhost = ref<{ song: Song; rect: { left: number; top: number; width: number; height: number }; to?: string } | null>(null)
const focusCardOverride = ref<{ left: number; top: number; width: number; height: number } | null>(null)
const wallGhostEl = ref<HTMLElement | null>(null)
const foliaCentralEl = ref<HTMLElement | null>(null)
const wallLayout = computed(() => {
  const g = foliaGeom.value
  const hole = wallHole.value
  const out = new Map<number, { col: number; row: number; delay: number }>()
  const occ = new Set<string>()
  for (let x = hole.col; x < hole.col + g.holeC; x++)
    for (let y = hole.row; y < hole.row + g.holeR; y++) occ.add(`${x},${y}`)
  const hcx = hole.col + g.holeC / 2
  const hcy = hole.row + g.holeR / 2
  const pool = foliaCells.value.filter((c) => c.key !== focusCellKey.value)
    .sort((a, b) => Math.hypot(a.col + .5 - hcx, a.row + .5 - hcy) - Math.hypot(b.col + .5 - hcx, b.row + .5 - hcy))
  for (const t of pool) {
    const vx = t.col + .5 - hcx
    const vy = t.row + .5 - hcy
    const norm = Math.hypot(vx, vy) || 1
    let best: { score: number; x: number; y: number } | null = null
    for (let x = -4; x < g.cols + 4; x++) {
      for (let y = -4; y < g.rows + 4; y++) {
        if (occ.has(`${x},${y}`)) continue
        const d = Math.hypot(x - t.col, y - t.row)
        const outward = ((x - t.col) * vx + (y - t.row) * vy) / norm
        const inside = x >= 0 && x < g.cols && y >= 0 && y < g.rows
        const score = d - 0.42 * outward + (inside ? 0 : 5)
        if (!best || score < best.score) best = { score, x, y }
      }
    }
    const b = best!
    out.set(t.key, { col: b.x, row: b.y, delay: Math.round(Math.min(150, Math.max(0, (Math.hypot(t.col + .5 - hcx, t.row + .5 - hcy) - 1) * 34))) })
    occ.add(`${b.x},${b.y}`)
  }
  return out
})
function foliaCellStyle(cell: FoliaCell): Record<string, string> {
  const g = foliaGeom.value
  const a = wallLayout.value.get(cell.key)
  const isFocus = cell.key === focusCellKey.value
  return {
    left: `${(cell.col / g.cols) * 100}%`,
    top: `${(cell.row / g.rows) * 100}%`,
    width: `${100 / g.cols}%`,
    height: `${100 / g.rows}%`,
    transform: `translate(${a ? (a.col - cell.col) * 100 : 0}%, ${a ? (a.row - cell.row) * 100 : 0}%)`,
    '--sq-delay': `${a?.delay ?? 0}ms`,
    zIndex: isFocus ? '0' : '1',
    opacity: isFocus ? '0' : '1',
    pointerEvents: isFocus ? 'none' : 'auto',
  }
}
const foliaCentralStyle = computed<Record<string, string>>(() => {
  const ov = focusCardOverride.value
  if (ov) {
    return {
      left: `${ov.left}px`, top: `${ov.top}px`,
      width: `${ov.width}px`, height: `${ov.height}px`,
      transition: 'none',
    }
  }
  const g = foliaGeom.value
  const left = g.left + wallHole.value.col * (g.w / g.cols)
  const top = g.top + wallHole.value.row * (g.h / g.rows)
  return {
    left: `calc(${left}cqw + ${wallPan.value.x}px)`,
    top: `calc(${top}cqh + ${wallPan.value.y}px)`,
    width: `${g.holeC * (g.w / g.cols)}cqw`,
    height: `${g.holeR * (g.h / g.rows)}cqh`,
    transition: wallSnapping.value
      ? 'left 880ms cubic-bezier(.22,1.14,.36,1),top 880ms cubic-bezier(.22,1.14,.36,1),width 880ms cubic-bezier(.22,1.14,.36,1),height 880ms cubic-bezier(.22,1.14,.36,1),transform .48s cubic-bezier(.22,1,.36,1),opacity .38s ease'
      : 'transform .48s cubic-bezier(.22,1,.36,1),opacity .38s ease',
  }
})
function wallBounds() {
  const g = foliaGeom.value
  const W = appEl.value?.clientWidth || window.innerWidth
  const H = appEl.value?.clientHeight || window.innerHeight
  return {
    minX: (-(g.left + g.w - 100) / 100) * W, maxX: (-g.left / 100) * W,
    minY: (-(g.top + g.h - 100) / 100) * H, maxY: (-g.top / 100) * H,
  }
}
const clampWallPan = (x: number, y: number) => {
  const b = wallBounds()
  return { x: Math.max(b.minX, Math.min(b.maxX, x)), y: Math.max(b.minY, Math.min(b.maxY, y)) }
}
/** 把指定 hole 推到画面中心（x 50%、y 47%）所需的 pan，点击落位与初始/切方向重置共用 */
function centeredWallPan(hole: { col: number; row: number }) {
  const g = foliaGeom.value
  const W = appEl.value?.clientWidth || window.innerWidth
  const H = appEl.value?.clientHeight || window.innerHeight
  const cx = g.left + (hole.col + g.holeC / 2) * (g.w / g.cols)
  const cy = g.top + (hole.row + g.holeR / 2) * (g.h / g.rows)
  return clampWallPan(((50 - cx) / 100) * W, ((47 - cy) / 100) * H)
}
/** 初始/切横竖屏：hole 回当前方向的初始格、pan 推到居中（旧版 pan=0，
    横屏冷启动 hole 还停在竖屏格、中央卡整个在画面外） */
function resetWallHome() {
  focusCellKey.value = null
  wallHole.value = { ...foliaGeom.value.hole0 }
  wallPan.value = centeredWallPan(wallHole.value)
}
let wallFocusToken = 0
function activateWallCell(cell: FoliaCell, fromRect?: DOMRect) {
  if (!isWallHome.value) return
  const token = ++wallFocusToken
  const g = foliaGeom.value
  const oldKey = focusCellKey.value
  const oldSong = foliaCells.value.find((c) => c.key === oldKey)?.song
  const cardEl = foliaCentralEl.value
  if (oldKey !== null && oldKey !== cell.key && oldSong && cardEl) {
    const r = cardEl.getBoundingClientRect()
    wallGhost.value = { song: oldSong, rect: { left: r.left, top: r.top, width: r.width, height: r.height } }
  }
  focusCellKey.value = cell.key
  wallHole.value = {
    col: Math.max(0, Math.min(g.cols - g.holeC, Math.round(cell.col + .5 - g.holeC / 2))),
    row: Math.max(0, Math.min(g.rows - g.holeR, Math.round(cell.row + .5 - g.holeR / 2))),
  }
  const W = appEl.value?.clientWidth || window.innerWidth
  const H = appEl.value?.clientHeight || window.innerHeight
  const targetPan = centeredWallPan(wallHole.value)
  // 两段式与桌面同口径：先原地挤开看得见，420ms 后镜头推中央
  wallSnapping.value = true
  window.setTimeout(() => { if (token === wallFocusToken) wallPan.value = targetPan }, 420)
  if (fromRect) {
    focusCardOverride.value = { left: fromRect.left, top: fromRect.top, width: fromRect.width, height: fromRect.height }
    void nextTick(() => requestAnimationFrame(() => requestAnimationFrame(() => {
      focusCardOverride.value = null
    })))
  }
  window.clearTimeout(wallSnapTimer)
  wallSnapTimer = window.setTimeout(() => { wallSnapping.value = false }, 1340)
  if (wallGhost.value && oldKey !== null) {
    const ghost = wallGhost.value
    void nextTick(() => {
      if (token !== wallFocusToken) return
      const a = wallLayout.value.get(oldKey)
      const el = wallGhostEl.value
      if (!a || !el) { wallGhost.value = null; return }
      const to = {
        left: ((g.left + a.col * (g.w / g.cols)) / 100) * W + targetPan.x,
        top: ((g.top + a.row * (g.h / g.rows)) / 100) * H + targetPan.y,
        width: ((g.w / g.cols) / 100) * W,
      }
      const dx = to.left + to.width / 2 - (ghost.rect.left + ghost.rect.width / 2)
      const dy = to.top + ((g.h / g.rows) / 100) * H / 2 - (ghost.rect.top + ghost.rect.height / 2)
      const sc = Math.max(0.1, to.width / ghost.rect.width)
      window.setTimeout(() => {
        if (token === wallFocusToken && wallGhost.value === ghost) ghost.to = `translate(${dx}px, ${dy}px) scale(${sc})`
      }, 420)
      window.setTimeout(() => { if (token === wallFocusToken && wallGhost.value === ghost) wallGhost.value = null }, 1360)
    })
  }
}
function syncWallFocus() {
  if (!isWallHome.value) return
  if (!foliaCells.value.length || !selected.value) return
  const cur = foliaCells.value.find((c) => c.key === focusCellKey.value)
  if (cur && cur.song.id === selected.value.id) return
  const g = foliaGeom.value
  const hcx = wallHole.value.col + g.holeC / 2
  const hcy = wallHole.value.row + g.holeR / 2
  const cands = foliaCells.value.filter((c) => c.song.id === selected.value!.id)
  if (!cands.length) return
  const cell = cands.reduce((best, c) =>
    Math.hypot(c.col + .5 - hcx, c.row + .5 - hcy) < Math.hypot(best.col + .5 - hcx, best.row + .5 - hcy) ? c : best)
  if (focusCellKey.value === null) { focusCellKey.value = cell.key; return }
  activateWallCell(cell)
}
watch(() => selected.value?.id, () => { if (isWallHome.value) syncWallFocus() })
watch(stylePack, (pack) => {
  ++wallFocusToken // 切包作废旧墙动画计时，防落到新包上
  if (stylePackDef(pack).homeView === 'wall') {
    void nextTick(() => { resetWallHome(); syncWallFocus() })
  }
})
watch(isLandscape, () => {
  if (!isWallHome.value) return
  // 等 .app 的 force-* 类落定、容器尺寸翻转后再算居中 pan
  void nextTick(() => { if (isWallHome.value) { resetWallHome(); syncWallFocus() } })
})
const wallDragStyle = computed<Record<string, string>>(() => {
  const g = foliaGeom.value
  return {
    left: `${g.left}%`, top: `${g.top}%`, width: `${g.w}%`, height: `${g.h}%`,
    transform: `translate(${wallPan.value.x}px, ${wallPan.value.y}px)`,
    transition: wallSnapping.value
      ? 'transform 880ms cubic-bezier(.22,1.14,.36,1),opacity 500ms cubic-bezier(.4,0,.2,1),filter 500ms cubic-bezier(.4,0,.2,1)'
      : 'opacity 500ms cubic-bezier(.4,0,.2,1),filter 500ms cubic-bezier(.4,0,.2,1)',
  }
})
const rubber = (v: number, lo: number, hi: number) =>
  v < lo ? lo + (v - lo) * 0.32 : v > hi ? hi + (v - hi) * 0.32 : v
let wallDragFrom: { x: number; y: number; id: number } | null = null
let wallDragMoved = false
let panFrom = { x: 0, y: 0 }
let panSamples: Array<{ t: number; x: number; y: number }> = []
let panRaf = 0
function stopPanInertia() { if (panRaf) cancelAnimationFrame(panRaf); panRaf = 0 }
function startPanInertia(vx: number, vy: number) {
  stopPanInertia()
  let last = performance.now()
  const tick = (now: number) => {
    const dt = Math.min(50, now - last) / 1000; last = now
    const b = wallBounds()
    let { x, y } = wallPan.value
    x += vx * dt; y += vy * dt
    if (x < b.minX) vx += (b.minX - x) * 14 * dt
    if (x > b.maxX) vx += (b.maxX - x) * 14 * dt
    if (y < b.minY) vy += (b.minY - y) * 14 * dt
    if (y > b.maxY) vy += (b.maxY - y) * 14 * dt
    const decay = Math.exp(-2.6 * dt); vx *= decay; vy *= decay
    wallPan.value = { x, y }
    if (Math.hypot(vx, vy) < 6 && x >= b.minX - 0.5 && x <= b.maxX + 0.5 && y >= b.minY - 0.5 && y <= b.maxY + 0.5) {
      wallPan.value = clampWallPan(x, y)
      panRaf = 0; return
    }
    panRaf = requestAnimationFrame(tick)
  }
  panRaf = requestAnimationFrame(tick)
}
function wallPointerDown(e: PointerEvent) {
  if ((e.target as HTMLElement).closest('button:not(.folia-cell)')) return
  wallDragFrom = { x: e.clientX, y: e.clientY, id: e.pointerId }
  wallDragMoved = false
  stopPanInertia()
  panFrom = { ...wallPan.value }
  panSamples = [{ t: performance.now(), x: e.clientX, y: e.clientY }]
}
function wallPointerMove(e: PointerEvent) {
  if (!wallDragFrom || e.pointerId !== wallDragFrom.id) return
  let dx = e.clientX - wallDragFrom.x
  let dy = e.clientY - wallDragFrom.y
  if (forceLandscape.value) { const raw = dx; dx = dy; dy = -raw }
  else if (forcePortrait.value) { const raw = dx; dx = -dy; dy = raw }
  if (Math.hypot(dx, dy) > 5) wallDragMoved = true
  if (!wallDragMoved) return
  const b = wallBounds()
  wallPan.value = { x: rubber(panFrom.x + dx, b.minX, b.maxX), y: rubber(panFrom.y + dy, b.minY, b.maxY) }
  wallDrag.value = { active: true }
  panSamples.push({ t: performance.now(), x: e.clientX, y: e.clientY })
  if (panSamples.length > 6) panSamples.shift()
  wakeChrome()
}
function wallPointerUp(e: PointerEvent) {
  if (!wallDragFrom || e.pointerId !== wallDragFrom.id) return
  wallDragFrom = null
  if (wallDragMoved) suppressClickUntil = Date.now() + 350
  wallDrag.value = { active: false }
  if (wallDragMoved && panSamples.length >= 2) {
    const a = panSamples[0]!, b = panSamples[panSamples.length - 1]!
    const dt = Math.max(16, b.t - a.t) / 1000
    const cap = (v: number) => Math.max(-1400, Math.min(1400, v))
    // 强制横/竖屏时速度轴与画面轴互换，与 move 同口径
    let vx = cap((b.x - a.x) / dt), vy = cap((b.y - a.y) / dt)
    if (forceLandscape.value) { const raw = vx; vx = vy; vy = -raw }
    else if (forcePortrait.value) { const raw = vx; vx = -vy; vy = raw }
    startPanInertia(vx, vy)
  }
  wallDragMoved = false
}

const tokenStyles = computed(() => splitTokens.value.map((_, i) => ({
  '--rot': `${i % 2 ? 3 : -4}deg`, '--ty': `${(i % 3) * 8}px`,
  ...charVariantStyle(i, splitTokens.value.length),
  '--i': i, '--n': splitTokens.value.length,
  animationDelay: `${i * 60}ms`,
})))
/** 粒子层：12 颗雾尘，位置/大小/时延确定性生成，播放时漂移 */
const particles = computed(() => Array.from({ length: 12 }, (_, i) => ({
  left: `${(seedRand(i * 7 + 1) * 94 + 3).toFixed(1)}%`,
  top: `${(seedRand(i * 7 + 2) * 88 + 4).toFixed(1)}%`,
  size: `${(2 + seedRand(i * 7 + 3) * 4).toFixed(1)}px`,
  delay: `${(seedRand(i * 7 + 4) * 6).toFixed(2)}s`,
  dur: `${(5 + seedRand(i * 7 + 5) * 6).toFixed(2)}s`,
  op: (0.25 + seedRand(i * 7 + 6) * 0.55).toFixed(2),
})))

/* ---------- 3.1 歌词运镜引擎 ----------
   rAF 逐帧读 audio.currentTime 算当前行进度（timeupdate 只有 ~4Hz，
   逐字必然跳格），直接写 CSS 变量不触发 Vue 重渲染：
   --line-p 行进度驱动逐字点亮/放大（CSS calc），--cam-* 驱动整句
   镜头（推/摇/斜移，四套方向不同），背景反向视差。镜头状态逐帧
   lerp 逼近目标，换行时镜头连续滑动不跳变；暂停即停帧省电。 */
const appEl = ref<HTMLElement | null>(null)
const bgEl = ref<HTMLElement | null>(null)
const camEl = ref<HTMLElement | null>(null)
const echoEl = ref<HTMLElement | null>(null)
let camRaf = 0
let camLastTs = 0
let camLineIdx = -1
watch(currentLineIndex, (idx) => { camLineIdx = idx }, { immediate: true })
const cam = { x: 0, y: 0, s: 1, r: 0 }
function cameraTarget(pack: StylePackId, p: number) {
  switch (pack) {
    case 'slant': return { x: -18 + 36 * p, y: 12 - 24 * p, s: 1.0 + 0.08 * p, r: -1.6 + 2.6 * p }
    case 'misthand': return { x: 8 - 16 * p, y: 16 - 32 * p, s: 0.99 + 0.05 * p, r: 0.6 - 1.2 * p }
    case 'rhythm': return { x: 0, y: 0, s: 1, r: 0 } // 对角手写：画面静止，动效在词块入场
    default: return { x: -8 + 16 * p, y: 12 - 24 * p, s: 0.98 + 0.12 * p, r: -0.5 + 1 * p }
  }
}
/* ---------- 背景：封面取色双层 crossfade ----------
   两层 .bg-layer 轮换：新封面先解码成功才翻到前层，旧层留在底下
   淡出，切歌/换焦点不黑闪（Mineradio 双层纪律）。取色用小画布采样
   饱和像素均值写 --cover-accent（CORS 污染/失败就保留风格包强调色）。 */
const bgLayers = ref<[string, string]>(['', ''])
const bgFront = ref<0 | 1>(0)
let bgToken = 0
const focusCoverUrl = computed(() => {
  const song = view.value === 'now' ? (current.value ?? selected.value) : selected.value
  return song && coverOk(song) ? song.coverUrl : ''
})
function sampleAccent(url: string, token: number) {
  const img = new Image()
  img.crossOrigin = 'anonymous'
  img.onload = () => {
    if (token !== bgToken) return
    try {
      const cv = document.createElement('canvas'); cv.width = 24; cv.height = 24
      const cx = cv.getContext('2d'); if (!cx) return
      cx.drawImage(img, 0, 0, 24, 24)
      const d = cx.getImageData(0, 0, 24, 24).data
      let r = 0, g = 0, b = 0, w = 0
      for (let i = 0; i < d.length; i += 4) {
        const R = d[i], G = d[i + 1], B = d[i + 2]
        const mx = Math.max(R, G, B), mn = Math.min(R, G, B)
        const weight = (mx - mn) / 255 * (mx / 255) + 0.02
        r += R * weight; g += G * weight; b += B * weight; w += weight
      }
      if (!w) return
      r /= w; g /= w; b /= w
      const lift = (v: number) => Math.round(Math.min(255, v * 1.25 + 36))
      const [lr, lg, lb] = [lift(r), lift(g), lift(b)]
      appEl.value?.style.setProperty('--cover-accent', `rgb(${lr},${lg},${lb})`)
      /* 选字纯黑白二选一：比较纯白/纯黑与封面色的 WCAG 对比度取高者，
         不再用近黑 #10131a 凑（中亮度封面色上两边都糊）。 */
      const lin = (v: number) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4) }
      const lumOf = (r: number, g: number, b: number) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
      const lum = lumOf(lr, lg, lb)
      appEl.value?.style.setProperty('--cover-on-accent',
        1.05 / (lum + 0.05) >= (lum + 0.05) / 0.05 ? '#ffffff' : '#000000')
      /* 派生强调字色：深底用提亮版、浅底用压暗版（混到亮度达标为止），
         top-stem/capsule-label 吃它，不再直接用封面色当字色。 */
      const mixTo = (target: number, minLum: number, maxLum: number) => {
        let f = 0
        let rgb = [lr, lg, lb]
        while (f < 0.85 && (lumOf(rgb[0]!, rgb[1]!, rgb[2]!) < minLum || lumOf(rgb[0]!, rgb[1]!, rgb[2]!) > maxLum)) {
          f += 0.05
          rgb = [lr, lg, lb].map((v) => Math.round(v + (target - v) * f))
        }
        return `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`
      }
      appEl.value?.style.setProperty('--accent-on-dark', mixTo(255, 0.32, 1))
      appEl.value?.style.setProperty('--accent-on-light', mixTo(0, 0, 0.09))
    } catch { /* 画布被污染：保留风格包强调色 */ }
  }
  img.src = url
}
watch(focusCoverUrl, (url) => {
  const token = ++bgToken
  if (!url) { bgLayers.value = ['', '']; return }
  if (bgLayers.value[bgFront.value] === url) return
  const img = new Image()
  img.onload = () => {
    if (token !== bgToken) return
    const back = (1 - bgFront.value) as 0 | 1
    const next: [string, string] = [...bgLayers.value] as [string, string]
    next[back] = url
    bgLayers.value = next
    requestAnimationFrame(() => { if (token === bgToken) bgFront.value = back })
  }
  img.src = url
  sampleAccent(url, token)
}, { immediate: true })

function cameraVisible() {
  return !document.hidden && !panel.value
    && view.value === 'now'
}
function cameraFrame(ts = 0) {
  camRaf = 0
  // 主页封面墙/面板打开/后台时歌词舞台不可见：停帧，别空转 rAF 烧 GPU
  if (!cameraVisible()) { camLastTs = 0; return }
  // 限 60fps：ProMotion 120Hz 下逐帧写样式成本翻倍，运镜 60 已丝滑
  if (playing.value && ts && camLastTs && ts - camLastTs < 15) {
    camRaf = requestAnimationFrame(cameraFrame)
    return
  }
  const dt = camLastTs && ts ? Math.min(100, ts - camLastTs) : 16.7
  camLastTs = ts
  const line = camLineIdx >= 0 ? lyrics.value[camLineIdx] : undefined
  let p = 0
  if (line && current.value) {
    const start = line.timeMs
    const end = lyrics.value[camLineIdx + 1]?.timeMs ?? start + 4000
    p = Math.max(0, Math.min(1, (audio.currentTime * 1000 - start) / Math.max(600, end - start)))
  }
  const reduced = reducedMotion()
  const t = cameraTarget(stylePack.value, reduced ? 0.5 : p)
  // dt 校正的 lerp：60/120Hz 收敛速度一致；暂停/seek 时一帧到位不拖尾
  const k = reduced || !playing.value ? 1 : 1 - Math.exp(-dt / 300)
  cam.x += (t.x - cam.x) * k; cam.y += (t.y - cam.y) * k
  cam.s += (t.s - cam.s) * k; cam.r += (t.r - cam.r) * k
  // 只写运镜层自身：旧版把 7 个 CSS 变量写在根 .app 上，WebKit 每帧
  // 对整棵子树做样式失效/重算（封面墙、面板全陪跑），是掉帧主因
  if (stylePack.value === 'free' && camWorldEl.value) {
    // 运镜海报 v2：镜头跟歌词节奏（Folia 机制：焦点按逐字开唱时刻插值、
    // 0.5 阻尼向簇心收、首尾停住；句尾 18% 才推进下一簇，无全局漂移）
    const idx = Math.max(0, camLineIdx)
    const focusOf = (ci: number, text: string, pr: number) => {
      const pos = camClusterPos(ci)
      const groups = Math.max(1, camGroupsOf(text, 0).length)
      const frac = Math.min(1, Math.max(0, pr))
      return {
        x: pos.x + (frac - 0.5) * 40 * 0.72,
        y: pos.y + (frac * (groups - 1) - (groups - 1) / 2) * 17 * 0.72,
        r: Math.max(-2, Math.min(2, -pos.rot * 0.32)),
      }
    }
    const curText = lyrics.value[idx]?.text ?? current.value?.title ?? ''
    const cur = focusOf(idx, curText, p)
    // 27 秒式取景飞行：句首拉远露整句→句中推近当前词→句尾回落推进
    const ss = (v: number) => { const x = Math.min(1, Math.max(0, v)); return x * x * (3 - 2 * x) }
    const push = p < 0.14 ? 0.92 + 0.08 * ss(p / 0.14)
      : p < 0.52 ? 1.0 + 0.24 * ss((p - 0.14) / 0.38)
      : p < 0.82 ? 1.24 - 0.05 * ss((p - 0.52) / 0.3)
      : 1.19 - 0.27 * ss((p - 0.82) / 0.18)
    let pose = { ...cur, s: push }
    const nextLine = lyrics.value[idx + 1]
    if (nextLine && p >= 0.82) {
      const t = (p - 0.82) / 0.18
      const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2
      const nxt = focusOf(idx + 1, nextLine.text, 0)
      pose = {
        x: cur.x + (nxt.x - cur.x) * e,
        y: cur.y + (nxt.y - cur.y) * e,
        s: push + (0.92 - push) * e,
        r: cur.r + (nxt.r - cur.r) * e,
      }
    }
    // 位姿临界阻尼平滑（τ=110ms），丝滑无抖
    if (!camSmoothM || Math.abs(pose.x - camSmoothM.x) > 40) camSmoothM = { ...pose }
    else {
      const kk = 1 - Math.exp(-dt / 110)
      camSmoothM = {
        x: camSmoothM.x + (pose.x - camSmoothM.x) * kk,
        y: camSmoothM.y + (pose.y - camSmoothM.y) * kk,
        s: camSmoothM.s + (pose.s - camSmoothM.s) * kk,
        r: camSmoothM.r + (pose.r - camSmoothM.r) * kk,
      }
    }
    pose = camSmoothM
    const W = appEl.value?.clientWidth || window.innerWidth
    const H = appEl.value?.clientHeight || window.innerHeight
    const px = (pose.x * W) / 100
    const py = (pose.y * H) / 100
    const rad = (pose.r * Math.PI) / 180
    const layerT = (f: number) => {
      const sc = 1 + (pose.s - 1) * f
      const tx = -sc * (px * f * Math.cos(rad) - py * f * Math.sin(rad))
      const ty = -sc * (px * f * Math.sin(rad) + py * f * Math.cos(rad))
      return `translate3d(${tx.toFixed(1)}px,${ty.toFixed(1)}px,0) scale(${sc.toFixed(4)}) rotate(${(pose.r * f).toFixed(3)}deg)`
    }
    if (camEl.value) camEl.value.style.transform = 'none'
    camWorldEl.value.style.transform = layerT(1)
    if (camDecorEl.value) camDecorEl.value.style.transform = layerT(0.6)
    if (camFgEl.value) camFgEl.value.style.transform = layerT(1.4)
    if (bgEl.value) bgEl.value.style.transform = `translate3d(${(-px * 0.3).toFixed(1)}px,${(-py * 0.3).toFixed(1)}px,0) scale(1.18)`
    if (playing.value) camRaf = requestAnimationFrame(cameraFrame)
    else camLastTs = 0
    return
  }
  const layer = camEl.value
  if (stylePack.value === 'free') {
    // free 内层 CamText 自带运镜，外层 lyric-camera 恒等，不叠双层位移
    if (layer) { layer.style.setProperty('--line-p', p.toFixed(4)); layer.style.transform = 'none' }
    if (bgEl.value) bgEl.value.style.transform = 'none'
    if (echoEl.value) echoEl.value.style.transform = 'translate(-50%,-50%) scale(1.18)'
    if (playing.value) camRaf = requestAnimationFrame(cameraFrame)
    else camLastTs = 0
    return
  }
  if (layer) {
    layer.style.setProperty('--line-p', p.toFixed(4))
    const tilt = stylePack.value === 'slant' && !reduced
      ? ` perspective(900px) rotateX(${(4 - p * 7).toFixed(2)}deg) rotateY(${(-8 + p * 14).toFixed(2)}deg)` : ''
    layer.style.transform = `translate3d(${cam.x.toFixed(2)}px,${cam.y.toFixed(2)}px,0) scale(${cam.s.toFixed(4)}) rotate(${cam.r.toFixed(3)}deg)${tilt}`
  }
  if (bgEl.value) {
    bgEl.value.style.transform = `translate3d(${(-cam.x * 0.45).toFixed(2)}px,${(-cam.y * 0.45).toFixed(2)}px,0) scale(1.06)`
  }
  if (echoEl.value) {
    echoEl.value.style.transform = `translate(calc(-50% + ${(-cam.x * 0.55).toFixed(2)}px),calc(-50% + ${(-cam.y * 0.55).toFixed(2)}px)) scale(1.18)`
  }
  if (playing.value) camRaf = requestAnimationFrame(cameraFrame)
  else camLastTs = 0
}
function startCameraLoop() {
  if (!camRaf && cameraVisible()) camRaf = requestAnimationFrame(cameraFrame)
}
function fmt(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) sec = 0
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  return `${m}:${String(s).padStart(2, '0')}`
}

async function playSong(song: Song, list: Song[]) {
  unlockAudio()
  if (current.value?.id !== song.id) pendingResumeSec = 0
  queue.value = list
  queueIndex.value = list.findIndex((s) => s.id === song.id)
  selected.value = song
  await loadAndPlay(song)
}

let loadToken = 0
async function loadAndPlay(song: Song, opts: { force?: boolean; skipDirect?: boolean; retried?: boolean } = {}) {
  const token = ++loadToken
  ++stemReloadToken // 作废上一首未完成的分离切换，防它切到新歌头上
  currentRemoteUrl = ''
  plainAudio.pause(); stemAudio.pause()
  modelSepToken += 1; modelSepAbort?.abort(); modelSepAbort = null; clearModelStems(); modelSepStatus.value = ''; modelSepBusy.value = false
  if (stemBalance.value !== 0) window.setTimeout(() => void maybeModelSeparate(), 800)
  loadingTrack.value = true
  lyrics.value = []
  progress.value = 0
  duration.value = song.durationSec
  try {
    const resolved = await resolvePlayUrlDetailed(song, cookies, opts)
    if (token !== loadToken) return // 已切歌，旧解析结果作废
    if (!resolved.url) {
      showToast(resolved.detail)
      return
    }
    currentRemoteUrl = resolved.url
    // 锁屏/灵动岛元数据与歌词不等 play() 成功：NotAllowedError 时也要齐全
    updateMediaSession(song)
    // 空歌词不缓存（第二批）：首播拿到空时同曲 12 秒后重试一次
    const loadLyrics = (attempt: number): void => {
      getLyrics(song, cookies).then((lines) => {
        if (token !== loadToken || current.value?.id !== song.id) return
        lyrics.value = lines
        if (lines.length === 0 && attempt === 0) {
          window.setTimeout(() => loadLyrics(1), 12_000)
        }
      }).catch(() => undefined)
    }
    loadLyrics(0)
    // 分离开启也不阻塞出声：先 plainAudio 直链立即播，blob 取回后
    // syncStemSource 无缝切到 stemAudio（旧版等整首下载完才出声，
    // 且给 plain 设 src+preload 还会平行再下载一遍整首）
    const stemPending = stemBalance.value !== 0
    audio = plainAudio
    plainAudio.removeAttribute('crossorigin')
    plainAudio.src = resolved.url
    try {
      await audio.play()
    } catch (e) {
      if (token !== loadToken) return
      const name = e instanceof Error ? e.name : ''
      if (name === 'NotAllowedError') {
        // 直链已就绪只差手势：保留 src，用户点播放键即播，不再报笼统失败
        showToast('已载入，点播放键开始')
        if (stemPending) void syncStemSource({ quiet: true }) // 先把分离 blob 预载好，点播放直接是分离声
        return
      }
      if (stemBalance.value !== 0 && audio === stemAudio) {
        stemBalance.value = 0
        save('xmusic.stemBalance', 0)
        applyStemGains()
        audio = plainAudio
        plainAudio.src = resolved.url
        await plainAudio.play()
        showToast('分离播放失败，已恢复原曲')
      } else if (!opts.retried) {
        // 直链过期/CDN 拒播：作废缓存换一条新链（优先聚合另一平台）再试一次
        invalidatePlayUrl(song.id)
        await loadAndPlay(song, { force: true, skipDirect: resolved.via === 'direct', retried: true })
        return
      } else {
        throw e
      }
    }
    if (token !== loadToken) return
    // 试听片段兜底裁决：实际时长远小于歌曲时长 = 只拿到片段，换聚合源重播
    if (song.durationSec >= 50 && audio.duration > 0 && audio.duration < song.durationSec * 0.5) {
      audio.pause()
      invalidatePlayUrl(song.id)
      if (!opts.retried) {
        showToast('原平台只给试听片段，正在换同版原唱…')
        await loadAndPlay(song, { force: true, skipDirect: true, retried: true })
      } else {
        showToast('只拿到试听片段：VIP 曲请扫码登录本人会员')
      }
      return
    }
    if (pendingResumeSec > 3 && song.durationSec > pendingResumeSec + 5) {
      try { audio.currentTime = pendingResumeSec; progress.value = pendingResumeSec } catch { /* 忽略 */ }
    }
    pendingResumeSec = 0
    if (stemPending) void syncStemSource({ quiet: true })
  } catch (e) {
    if (token === loadToken) {
      const code = audio.error?.code
      showToast(code === 2 ? '播放失败：网络中断，检查网络后点播放键重试'
        : code === 3 ? '播放失败：音频解码异常，换一首或稍后重试'
        : code === 4 ? '播放失败：直链已失效或被平台拒绝，点播放键换源重试'
        : '播放失败，点播放键重试')
    }
  } finally {
    if (token === loadToken) loadingTrack.value = false
  }
}

async function playFromRemote() {
  if (!current.value) return
  if (audio.ended) { try { audio.currentTime = 0 } catch { /* 忽略 */ } progress.value = 0 }
  if (!audio.src || audio.src.startsWith('data:') || audio.error) {
    void loadAndPlay(current.value, { force: !!audio.error })
    return
  }
  if (audio === stemAudio && (document.hidden || stemCtx?.state !== 'running')) {
    if (!document.hidden && await ensureStemCtxRunning() && audio === stemAudio) {
      await audio.play().catch(() => undefined)
      return
    }
    // 图起不来/在后台：切 plain 直链保活出声，分离比例保留
    stemBgSuspended = stemBalance.value !== 0
    await syncStemSource({ quiet: true, forcePlain: true })
    if (audio.paused) await audio.play().catch(() => { if (current.value) void loadAndPlay(current.value, { force: true }) })
    return
  }
  await audio.play().catch(() => { if (current.value) void loadAndPlay(current.value, { force: true }) })
}
function togglePlay() {
  unlockAudio()
  resumeStemCtx()
  if (!current.value) {
    if (selected.value) playSong(selected.value, wallTracks.value)
    return
  }
  if (!audio.paused) { audio.pause(); return }
  if (audio.ended) { try { audio.currentTime = 0 } catch { /* 忽略 */ } }
  // 上次解析失败/直链失效时 src 为空或已报错：重新走完整解析链，而不是对空元素 play
  if (!audio.src || audio.src.startsWith('data:') || audio.error) {
    void loadAndPlay(current.value, { force: !!audio.error })
    return
  }
  audio.play().catch(() => { void loadAndPlay(current.value!, { force: true }) })
  if (audio === stemAudio && stemCtx?.state !== 'running') {
    // 元素在播但声道图被系统打断 = 静音假播：唤醒不成就切回 plain
    void ensureStemCtxRunning().then((ok) => {
      if (!ok && audio === stemAudio && !audio.paused) {
        stemBgSuspended = stemBalance.value !== 0
        void syncStemSource({ quiet: true, forcePlain: true })
      }
    })
  }
}
/** 点焦点封面：没在播这首→播放；正在播这首→进播放页 */
function tapHero() {
  if (!selected.value) return
  if (current.value?.id === selected.value.id) enterStage()
  else playSong(selected.value, wallTracks.value)
}
/** 点中央卡/焦点视觉区——播放并放大飞入播放页（与主页同一张封面连续过渡） */
function tapCentral() {
  if (!selected.value || expanding.value) return
  const song = selected.value
  // 先落到中间态（中央卡即小播放器开始播），再展开到舞台，避免墙直跳全屏
  if (current.value?.id !== song.id) void playSong(song, wallTracks.value)
  enterStage()
}
/** 卡点击=聚焦（只换中央卡，不播放）；播放永远走显式圆钮 */
function focusSong(song: Song | null, cell?: FoliaCell, event?: MouseEvent) {
  if (!song) return
  if (cell && cell.key !== focusCellKey.value) {
    activateWallCell(cell, event ? (event.currentTarget as HTMLElement).getBoundingClientRect() : undefined)
  }
  if (song.id !== selected.value?.id) selected.value = song
}
/** 中央卡圆钮：没播这首→只播不跳（留在主页）；正在播这首→暂停/继续 */
function playSelected() {
  if (!selected.value) return
  if (current.value?.id === selected.value.id) togglePlay()
  else void playSong(selected.value, wallTracks.value)
}
/** 主页控制行上下首：焦点就是正在播的歌→真切歌；只是在浏览别的歌→移动焦点，
 *  不打断正在播的（与左右滑语义一致） */
function homePrev() {
  if (current.value && selected.value && current.value.id === selected.value.id) prev()
  else focusStep(-1)
}
function homeNext() {
  if (current.value && selected.value && current.value.id === selected.value.id) next()
  else focusStep(1)
}
/** 主页左右滑=移动焦点（不打断正在播的歌）；播放页左右滑=切歌 */
function focusStep(dir: 1 | -1) {
  const list = wallTracks.value
  if (list.length < 2) return
  const i = selectedIdx.value >= 0 ? selectedIdx.value : 0
  selected.value = list[(i + dir + list.length) % list.length]
}
/* 「接下来」横条：横滑预览、松手且惯性停稳后自动聚焦滑到左缘的那首，
   不再必须点按；语义同点按聚焦，不打断正在播的歌。吸附点=每格左缘
   （CSS scroll-snap），滑过半格才算滑到下一格，轻蹭/滑回原位不误切。
   聚焦后横条按新焦点重排（焦点之后的歌），滚动位归零免得停在半截。 */
const queueRowEl = ref<HTMLElement | null>(null)
let queueTouching = false
let queueUserScrolled = false
let queueStartLeft = 0
let queueSettleTimer = 0
let queueResetting = false
function queueScheduleSettle() {
  window.clearTimeout(queueSettleTimer)
  queueSettleTimer = window.setTimeout(queueSettle, 170)
}
function onQueueTouchStart() {
  queueTouching = true
  queueUserScrolled = false
  queueStartLeft = queueRowEl.value?.scrollLeft ?? 0
  window.clearTimeout(queueSettleTimer)
}
function onQueueScroll() {
  const el = queueRowEl.value
  if (!el || queueResetting) return
  if (Math.abs(el.scrollLeft - queueStartLeft) > 6) queueUserScrolled = true
  // 按住不松手只预览不切换；松手后惯性/吸附滚动每帧续命计时，停稳才判定
  if (!queueTouching && queueUserScrolled) queueScheduleSettle()
}
function onQueueRelease() {
  queueTouching = false
  if (queueUserScrolled) queueScheduleSettle()
}
function queueSettle() {
  const el = queueRowEl.value
  if (!el || queueTouching || !queueUserScrolled) return
  queueUserScrolled = false
  const items = el.children
  if (items.length < 2) return
  const step = (items[1] as HTMLElement).offsetLeft - (items[0] as HTMLElement).offsetLeft
  if (step <= 0) return
  const idx = Math.round(el.scrollLeft / step)
  const target = queueStrip.value[idx]
  if (idx < 1 || !target || target.id === selected.value?.id) {
    queueStartLeft = el.scrollLeft // 没滑到下一格：重新标定，免得下次小滑误判
    return
  }
  queueResetting = true
  focusSong(target)
  void nextTick(() => {
    if (queueRowEl.value) queueRowEl.value.scrollLeft = 0
    queueStartLeft = 0
    window.setTimeout(() => { queueResetting = false }, 90)
  })
}
function next(auto = false) {
  if (!auto) unlockAudio()
  if (!queue.value.length) {
    // 还没开始播放时，左右滑只是移动焦点
    if (peekNext.value) selected.value = peekNext.value
    return
  }
  if (auto && playMode.value === 'one') {
    audio.currentTime = 0
    progress.value = 0
    audio.play().catch(() => undefined)
    pushIsland(true) // 单曲循环 current/playing 都不变，不主动推锁屏进度会停在结尾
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
  unlockAudio()
  if (!queue.value.length) {
    if (peekPrev.value) selected.value = peekPrev.value
    return
  }
  if (audio.currentTime > 3) {
    audio.currentTime = 0
    progress.value = 0
    pushIsland(true) // 回到本曲开头同理，锁屏/灵动岛进度立即归零
    return
  }
  queueIndex.value = (queueIndex.value - 1 + queue.value.length) % queue.value.length
  const song = queue.value[queueIndex.value]
  selected.value = song
  loadAndPlay(song)
}
function seek(e: Event) {
  const raw = Number((e.target as HTMLInputElement).value)
  if (!Number.isFinite(raw)) return
  const v = Math.max(0, duration.value > 0 ? Math.min(raw, duration.value) : raw)
  try { audio.currentTime = v } catch { /* 忽略 */ }
  progress.value = v
  updatePositionState()
  pushIsland(true) // 应用内拖进度也要同步 iOS 锁屏卡/灵动岛，不能等 5 秒节流推送
  pushAndroidMedia(true)
  startCameraLoop() // 暂停拖进度时歌词运镜一帧到位
}

/** 锁屏进度条靠 positionState 推算：不给它，锁屏只显示歌名没有进度/拖动 */
function updatePositionState() {
  try {
    if (!('mediaSession' in navigator)) return
    navigator.mediaSession.playbackState = playing.value ? 'playing' : 'paused'
    const dur = audio.duration || duration.value
    if (dur > 0 && Number.isFinite(dur) && navigator.mediaSession.setPositionState) {
      navigator.mediaSession.setPositionState({
        duration: dur,
        position: Math.min(Math.max(0, audio.currentTime || progress.value), dur),
        playbackRate: audio.playbackRate || 1,
      })
    }
  } catch { /* 忽略 */ }
}
function updateMediaSession(song: Song) {
  try {
    if (!('mediaSession' in navigator)) return
    navigator.mediaSession.metadata = new MediaMetadata({
      title: song.title, artist: song.artist, album: song.album,
      artwork: song.coverUrl ? [{ src: song.coverUrl, sizes: '500x500' }] : [],
    })
    navigator.mediaSession.setActionHandler('play', () => { void playFromRemote() })
    navigator.mediaSession.setActionHandler('pause', () => audio.pause())
    navigator.mediaSession.setActionHandler('nexttrack', () => next())
    navigator.mediaSession.setActionHandler('previoustrack', () => prev())
    navigator.mediaSession.setActionHandler('seekto', (d) => {
      if (d.seekTime != null) {
        try { audio.currentTime = d.seekTime } catch { /* 忽略 */ }
        progress.value = d.seekTime
        updatePositionState()
      }
    })
    navigator.mediaSession.setActionHandler('seekbackward', (d) => {
      try { audio.currentTime = Math.max(0, audio.currentTime - (d.seekOffset || 10)) } catch { /* 忽略 */ }
    })
    navigator.mediaSession.setActionHandler('seekforward', (d) => {
      try { audio.currentTime = audio.currentTime + (d.seekOffset || 10) } catch { /* 忽略 */ }
    })
  } catch { /* 忽略 */ }
}

/* ---------- iOS 原生灵动岛（Live Activity）+ 原生锁屏卡桥 ----------
   原生插件 DynamicIsland 由 ios/App/App/DynamicIslandPlugin.swift 提供，
   Widget 扩展源码在 ios/XmusicWidget/（需在 Xcode 里加 target，见 docs）。
   update 一份数据同时喂 Live Activity 与 MPNowPlayingInfoCenter 锁屏卡
   （大封面 + 歌名 + 歌手·歌词行 + 可拖进度）；锁屏/耳机的
   MPRemoteCommandCenter 命令经 'remote' 事件回这里。
   非原生环境（安卓/Web 预览）静默跳过，界面内的灵动岛形态照常工作。 */
interface DynamicIslandPlugin {
  update(opts: { title: string; artist: string; album: string; coverUrl: string; playing: boolean; lyric: string; progress: number; position: number; duration: number; updatedAt: number }): Promise<void>
  end(): Promise<void>
  consumePendingOpen(): Promise<{ pending: boolean }>
  addListener(event: 'openNow', cb: () => void): Promise<{ remove: () => void }>
  addListener(event: 'remote', cb: (d: { action: string; seekTime: number }) => void): Promise<{ remove: () => void }>
}
const dynamicIsland = registerPlugin<DynamicIslandPlugin>('DynamicIsland')
let islandLastPush = 0
function pushIsland(force = false) {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'ios') return
  const nowMs = Date.now()
  if (!force && nowMs - islandLastPush < 900) return
  islandLastPush = nowMs
  const song = current.value
  // 位置取数：切歌解析中 audio 还是上一首的 currentTime，用已归零的 progress；
  // 真直链已接管时以 audio.currentTime 为准（含 seek 到 0，不能用 || 回退旧 progress）；
  // 尚无直链（恢复队列未播）时用 progress。时长同理优先已同步的 duration
  // （loadAndPlay 先写入歌曲时长，loadedmetadata 再校准），避免新歌名配旧时长
  const hasRealSrc = !!audio.src && !audio.src.startsWith('data:')
  const position = loadingTrack.value || !hasRealSrc ? progress.value : audio.currentTime
  const call = song
    ? dynamicIsland.update({
        title: song.title, artist: song.artist, album: song.album, coverUrl: song.coverUrl,
        playing: playing.value, lyric: currentLine.value?.text ?? '',
        progress: duration.value > 0 ? Math.min(1, progress.value / duration.value) : 0,
        position,
        duration: duration.value > 0 ? duration.value : (audio.duration || 0),
        updatedAt: Date.now() / 1000,
      })
    : dynamicIsland.end()
  call.catch(() => { /* 原生扩展未接入时忽略 */ })
}
/* ---------- 安卓媒体前台服务 / 通知桥 ----------
   原生 PlaybackService（framework MediaSession + mediaPlayback 前台
   服务）负责后台保活与通知栏媒体卡，声音仍由 WebView 出；这里推
   状态、收通知/MediaSession 控制回流。非安卓静默跳过。 */
interface MediaPlaybackPlugin {
  update(opts: { title: string; artist: string; album: string; coverUrl: string; playing: boolean; position: number; duration: number }): Promise<void>
  stop(): Promise<void>
  addListener(event: 'action', cb: (d: { action: string; seekTime: number }) => void): Promise<{ remove: () => void }>
}
const mediaPlayback = registerPlugin<MediaPlaybackPlugin>('MediaPlayback')
const isAndroidNative = () => Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android'
let androidMediaLastPush = 0
function pushAndroidMedia(force = false) {
  if (!isAndroidNative()) return
  const nowMs = Date.now()
  if (!force && nowMs - androidMediaLastPush < 900) return
  androidMediaLastPush = nowMs
  const song = current.value
  const call = song
    ? mediaPlayback.update({
        title: song.title, artist: song.artist, album: song.album, coverUrl: song.coverUrl,
        playing: playing.value,
        position: audio.currentTime || progress.value,
        duration: audio.duration || duration.value || 0,
      })
    : mediaPlayback.stop()
  call.catch(() => { /* 原生插件未接入时忽略，WebView MediaSession 兜底 */ })
}
if (isAndroidNative()) {
  mediaPlayback.addListener('action', (d) => {
    if (d.action === 'play') {
      if (!current.value) { if (selected.value) playSong(selected.value, wallTracks.value) }
      else if (audio.paused) void playFromRemote()
    } else if (d.action === 'pause' || d.action === 'stop') {
      audio.pause()
    } else if (d.action === 'next') next()
    else if (d.action === 'prev') prev()
    else if (d.action === 'seek' && Number.isFinite(d.seekTime)) {
      try { audio.currentTime = d.seekTime } catch { /* 忽略 */ }
      progress.value = d.seekTime
      updatePositionState()
    }
    pushAndroidMedia(true)
  }).catch(() => undefined)
}
watch([current, playing, currentLineIndex], () => { pushIsland(true); pushAndroidMedia(true) })
watch(() => Math.floor(progress.value / 5), () => { pushIsland(); pushAndroidMedia() })
/* 点按灵动岛/锁屏横幅经 xmusic://now 回到 App：直接落到播放页。
   热启动走 openNow 事件，冷启动深链暂存在原生侧，挂载后取走。 */
function openNowFromIsland() {
  dynamicIsland.consumePendingOpen().catch(() => undefined) // 清原生 pending，防下次启动误跳
  closePanel()
  if (!current.value && !selected.value && wallTracks.value.length) selected.value = wallTracks.value[0]
  view.value = 'now'
  wakeChrome()
}
if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'ios') {
  dynamicIsland.addListener('openNow', openNowFromIsland).catch(() => undefined)
  dynamicIsland.consumePendingOpen()
    .then((r) => { if (r.pending) openNowFromIsland() })
    .catch(() => undefined)
  /* 原生锁屏卡 / 耳机远程命令回流（MPRemoteCommandCenter）。
     只在 iOS 原生注册，与安卓 MediaPlayback 的 'action' 监听互斥，不会双重执行；
     Web MediaSession 的 handler 在 WKWebView 里不驱动系统锁屏卡，与此也不冲突。 */
  dynamicIsland.addListener('remote', (d) => {
    if (d.action === 'play') {
      if (!current.value) { if (selected.value) playSong(selected.value, wallTracks.value) }
      else if (audio.paused) void playFromRemote() // 含 stem 图挂起时切 plain 保活
    } else if (d.action === 'pause') {
      audio.pause()
    } else if (d.action === 'toggle') {
      togglePlay()
    } else if (d.action === 'next') next()
    else if (d.action === 'prev') prev()
    else if (d.action === 'seek' && Number.isFinite(d.seekTime)) {
      // 原生侧已钳过一次，这里再按 JS 侧时长钳一遍，防两边时长认知不一致
      const dur = audio.duration || duration.value
      const v = Math.max(0, dur > 0 && Number.isFinite(dur) ? Math.min(d.seekTime, dur) : d.seekTime)
      try { audio.currentTime = v } catch { /* 忽略 */ }
      progress.value = v
      updatePositionState()
      startCameraLoop() // 暂停时锁屏拖进度，歌词运镜一帧到位
    }
    pushIsland(true) // 命令执行后立即回推锁屏卡/灵动岛，不等 watch/节流
  }).catch(() => undefined)
}

/* ---------- 手势：左右滑切歌，上下滑进出播放页 ---------- */
let touchStart: { x: number; y: number; t: number } | null = null
let suppressClickUntil = 0
function onTouchStart(e: TouchEvent) {
  pokeChrome(e)
  const t = e.touches[0]
  touchStart = t ? { x: t.clientX, y: t.clientY, t: Date.now() } : null
}
function onTouchEnd(e: TouchEvent) {
  if (!touchStart || panel.value || promptDialog.value) { touchStart = null; return }
  const t = e.changedTouches[0]
  if (!t) return
  let dx = t.clientX - touchStart.x
  let dy = t.clientY - touchStart.y
  touchStart = null
  // 强转时触摸坐标是物理屏的，换算回界面坐标再判滑动方向
  if (forceLandscape.value) { const raw = dx; dx = dy; dy = -raw }
  else if (forcePortrait.value) { const raw = dx; dx = -dy; dy = raw }
  const ax = Math.abs(dx); const ay = Math.abs(dy)
  if (Math.max(ax, ay) < 56) return
  const target = e.target as HTMLElement
  // 「接下来」横条的横滑归它自己（松手聚焦滑到的歌），不触发整页左右滑切焦点；
  // 封面墙主页的拖动归墙自己平移浏览，不触发上滑进播放页/左右滑切焦点
  // （序 2026-12-16 真机反馈：主页划着划着就进播放器了）。
  // 进播放页仍走中央卡点击、「舞台 ›」展开钮与底部胶囊。
  if (target.closest('input, textarea, .sheet-mask, .queue-strip, .folia-home')) return
  suppressClickUntil = Date.now() + 350
  if (ax > ay * 1.4) {
    if (view.value === 'home') focusStep(dx < 0 ? 1 : -1)
    else if (dx < 0) next(); else prev()
  } else if (ay > ax * 1.4) {
    if (dy < 0 && view.value === 'home' && current.value) enterStage()
    else if (dy > 0 && view.value === 'now') goBackLayer()
  }
}
function onClickCapture(e: MouseEvent) {
  if (Date.now() < suppressClickUntil) { e.stopPropagation(); e.preventDefault() }
}

/* ---------- 长按菜单 ---------- */
let pressTimer = 0
let pressOrigin: { x: number; y: number } | null = null
let pressFired = false
function pressStart(e: TouchEvent | MouseEvent, song: Song | null) {
  if (!song) return
  const p = 'touches' in e ? e.touches[0] : e
  pressOrigin = p ? { x: p.clientX, y: p.clientY } : null
  clearTimeout(pressTimer)
  pressFired = false
  pressTimer = window.setTimeout(() => {
    pressFired = true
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
function pressEnd() {
  clearTimeout(pressTimer)
  // 长按已经弹出菜单：松手时补一次点击抑制，长按再久也不会顺手触到
  // 底下的「点封面进播放页 / 点胶囊展开」（按钮无反应/误触的常见来源）。
  if (pressFired) { suppressClickUntil = Date.now() + 400; pressFired = false }
}
/* 面板下拉关闭：抓手/标题栏下滑 >64px 即关，长列表滚到底也能关 */
let sheetDragFrom: { x: number; y: number } | null = null
function sheetDragStart(e: TouchEvent) {
  const t = e.touches[0]
  sheetDragFrom = t ? { x: t.clientX, y: t.clientY } : null
}
function sheetDragEnd(e: TouchEvent) {
  const t = e.changedTouches[0]
  if (t && sheetDragFrom) {
    let dx = t.clientX - sheetDragFrom.x
    let dy = t.clientY - sheetDragFrom.y
    if (forceLandscape.value) { const raw = dx; dx = dy; dy = -raw }
    else if (forcePortrait.value) { const raw = dx; dx = -dy; dy = raw }
    if (dy > 64) closePanel()
  }
  sheetDragFrom = null
}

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
function openCurrentSongMenu() {
  if (!current.value) return
  menuSong.value = current.value
  openPanel('songmenu')
}
function isInLibrary(song: Song | null | undefined): boolean {
  if (!song) return false
  return !!playlists.value.find((p) => p.id === 'local:library')?.tracks.some((s) => s.id === song.id)
}
/* 爱心是开关：已收藏→取消，未收藏→加入；状态与提示都如实，
   且不切 activePlaylistId——收藏不该把主页封面墙上下文换走 */
function toggleLibrary(song: Song) {
  let lib = playlists.value.find((p) => p.id === 'local:library')
  if (!lib) {
    lib = { id: 'local:library', platform: 'local', name: '我的收藏', coverUrl: song.coverUrl, tracks: [] }
    playlists.value.unshift(lib)
  }
  if (lib.tracks.some((s) => s.id === song.id)) {
    lib.tracks = lib.tracks.filter((s) => s.id !== song.id)
    showToast('已取消收藏')
  } else {
    lib.tracks.unshift(song)
    if (!lib.coverUrl && song.coverUrl) lib.coverUrl = song.coverUrl
    showToast('已加入我的收藏')
  }
}

/* ---------- 扫码/登录同步歌单（替代链接导入） ----------
   选平台 → 未登录显示二维码轮询（过期自动刷新），已登录直接拉本人歌单列表
   → 勾选要导入的歌单 → 逐个拉曲目合并入库（同 id 覆盖更新）。 */
const syncPlatform = ref<'qq' | 'netease'>('qq')
const qrImage = ref('')
const qrMsg = ref('')
const qrBusy = ref(false)
let qrSession: QrSession | null = null
let qrTimer = 0
let qrPolling = false
const remoteList = ref<RemotePlaylist[]>([])
const remoteLoading = ref(false)
const remoteSelected = ref<Set<string>>(new Set())
const importingSelected = ref(false)
const importProgress = ref('')
const syncError = ref('')
const syncLoggedIn = computed(() => !!cookies[syncPlatform.value])
const syncProfile = ref<AccountProfile | null>(null)
const remoteKey = (r: RemotePlaylist) => `${r.platform}:${r.remoteId}`
const alreadyImported = (r: RemotePlaylist) => playlists.value.some((p) => p.id === remoteKey(r))

function stopQrPoll() {
  clearInterval(qrTimer)
  qrTimer = 0
  qrSession = null
}
let qrGeneration = 0
let qrErrorStreak = 0
/* 过期自动刷新上限（与桌面 QR_AUTO_REFRESH_MAX 同步）：服务端若对每张
   新码都立刻回过期，旧版无限刷码打接口且用户永远扫不上；连刷 3 次
   仍过期就停下，留手动「刷新二维码」与粘贴 Cookie 出路。
   manual=用户主动取码（重置计数）/ expired=过期自动刷新（计数递增后
   调用）/ error=换票失败自动刷新（不重置过期计数，防两种失败交替绕过上限） */
const QR_AUTO_REFRESH_MAX = 3
let qrAutoRefresh = 0
async function startQr(mode: 'manual' | 'expired' | 'error' = 'manual') {
  stopQrPoll()
  if (mode === 'manual') qrAutoRefresh = 0
  const gen = ++qrGeneration
  qrBusy.value = true
  qrImage.value = ''
  qrMsg.value = '正在获取二维码…'
  try {
    const platform = syncPlatform.value
    const { session, qrImage: img, diag } = await startQrLogin(platform)
    if (gen !== qrGeneration || panel.value !== 'sync' || syncPlatform.value !== platform) return
    qrSession = session
    qrImage.value = img
    qrMsg.value = (mode === 'expired'
      ? `二维码已自动刷新（${qrAutoRefresh}/${QR_AUTO_REFRESH_MAX}），请重新扫码`
      : '等待扫码') + (diag ? `\n诊断 ${diag}` : '')
    qrTimer = window.setInterval(() => { void pollQr() }, 1500)
    void pollQr()
  } catch (err) {
    if (gen === qrGeneration) qrMsg.value = err instanceof Error ? err.message : '二维码获取失败'
  } finally {
    if (gen === qrGeneration) qrBusy.value = false
  }
}
async function pollQr() {
  const sess = qrSession
  if (!sess || qrPolling || panel.value !== 'sync') return
  qrPolling = true
  try {
    const out = await pollQrLogin(sess)
    if (qrSession !== sess) return // 期间已刷新/切平台，旧会话结果作废
    qrMsg.value = out.message + (out.diag ? `\n诊断 ${out.diag}` : '')
    if (out.state === 'success' && out.cookie) {
      // 登录态立即同步落盘（不等 watch 的异步保存），切后台/杀进程也不丢；
      // 平台以会话为准，不以当前界面选中为准
      cookies[sess.platform] = out.cookie
      save('xmusic.cookies', { qq: cookies.qq, netease: cookies.netease })
      qrErrorStreak = 0
      qrAutoRefresh = 0
      stopQrPoll()
      qrImage.value = ''
      showToast(`${sess.platform === 'qq' ? 'QQ 音乐' : '网易云'}登录成功，正在同步歌单列表`)
      if (syncPlatform.value === sess.platform && panel.value === 'sync') await loadRemoteList()
    } else if (out.state === 'expired') {
      if (qrAutoRefresh < QR_AUTO_REFRESH_MAX) {
        qrAutoRefresh += 1
        qrMsg.value = `二维码已过期，正在自动刷新（${qrAutoRefresh}/${QR_AUTO_REFRESH_MAX}）…`
        await startQr('expired') // 过期自动刷新，不用手动点（上限内）
      } else {
        stopQrPoll()
        qrImage.value = ''
        qrMsg.value = '二维码多次过期，请点刷新二维码重试'
      }
    } else if (out.state === 'error') {
      // 授权已消费/换票失败时旧码已死：自动刷新新码重扫（连错 3 次停下，
      // 保留手动刷新与粘贴 Cookie，避免无限循环刷码）
      stopQrPoll()
      qrErrorStreak++
      if (qrErrorStreak <= 2 && panel.value === 'sync') {
        const platform = sess.platform
        window.setTimeout(() => {
          if (panel.value === 'sync' && syncPlatform.value === platform && !cookies[platform]) void startQr('error')
        }, 1600)
      } else {
        qrImage.value = ''
      }
    } else if (out.state === 'scanned') {
      qrErrorStreak = 0
    }
  } finally {
    qrPolling = false
  }
}
let remoteLoadToken = 0
async function loadRemoteList() {
  const platform = syncPlatform.value
  const token = ++remoteLoadToken
  remoteLoading.value = true
  syncError.value = ''
  // 会员状态与歌单列表并行拉（失败不阻断同步，界面只少一行状态）
  void fetchAccountProfile(platform, cookies[platform]).then((prof) => {
    if (token === remoteLoadToken && syncPlatform.value === platform) syncProfile.value = prof
  })
  remoteList.value = []
  remoteSelected.value = new Set()
  try {
    const list = await fetchRemotePlaylists(platform, cookies[platform])
    if (token !== remoteLoadToken || syncPlatform.value !== platform) return
    remoteList.value = list
    // 默认勾选尚未导入的，已导入的不重复勾（可手动勾选更新）
    remoteSelected.value = new Set(
      remoteList.value.filter((r) => !alreadyImported(r)).map(remoteKey))
  } catch (err) {
    if (token !== remoteLoadToken) return
    // 登录态过期时给明确出路（界面有重新扫码按钮），不只弹一闪而过的 toast
    syncError.value = err instanceof Error ? err.message : '歌单列表同步失败'
    showToast(syncError.value)
  } finally {
    if (token === remoteLoadToken) remoteLoading.value = false
  }
}
function logoutSync() {
  cookies[syncPlatform.value] = ''
  save('xmusic.cookies', { qq: cookies.qq, netease: cookies.netease })
  remoteList.value = []
  remoteSelected.value = new Set()
  syncError.value = ''
  syncProfile.value = null
  void startQr()
}
function saveCookieAndSync() {
  save('xmusic.cookies', { qq: cookies.qq, netease: cookies.netease })
  if (!cookies.qq && !cookies.netease) { showToast('还没填 Cookie：先扫码登录，或粘贴本人 Cookie'); return }
  openSync(cookies.qq ? 'qq' : 'netease')
}
function openSync(platform?: 'qq' | 'netease') {
  if (importingSelected.value) { showToast('正在导入歌单，稍等完成'); return }
  if (platform) syncPlatform.value = platform
  panel.value = 'sync'
  qrErrorStreak = 0
  if (syncLoggedIn.value) { stopQrPoll(); qrImage.value = ''; void loadRemoteList() }
  else void startQr()
}
function switchSyncPlatform(platform: 'qq' | 'netease') {
  if (syncPlatform.value === platform || importingSelected.value) return
  syncPlatform.value = platform
  remoteList.value = []
  openSync(platform)
}
watch(panel, (v) => { if (v !== 'sync') stopQrPoll() })
function toggleRemote(r: RemotePlaylist) {
  if (importingSelected.value) return
  const next = new Set(remoteSelected.value)
  const k = remoteKey(r)
  if (next.has(k)) next.delete(k); else next.add(k)
  remoteSelected.value = next
}
async function importSelected() {
  const chosen = remoteList.value.filter((r) => remoteSelected.value.has(remoteKey(r)))
  if (!chosen.length || importingSelected.value) return
  importingSelected.value = true
  let ok = 0
  let firstId = ''
  const imported: Playlist[] = []
  try {
    for (const [i, r] of chosen.entries()) {
      importProgress.value = `正在导入 ${i + 1}/${chosen.length}「${r.name}」…`
      try {
        const playlist = r.platform === 'qq'
          ? await fetchQqPlaylist(r.remoteId, cookies.qq)
          : await fetchNeteasePlaylist(r.remoteId, cookies.netease)
        if (!playlist.tracks.length) throw new Error('empty')
        imported.push(playlist) // 先收集，全部拉完再一次性赋值+落盘
        if (!firstId) firstId = playlist.id
        ok++
      } catch { /* 单个失败跳过，最后汇总 */ }
    }
    if (imported.length) {
      const next = [...playlists.value]
      for (const playlist of imported) {
        const exist = next.findIndex((p) => p.id === playlist.id)
        if (exist >= 0) next.splice(exist, 1, playlist)
        else next.unshift(playlist)
      }
      playlists.value = next
      persistPlaylists() // 批量落盘一次，避免逐个全量序列化堵主线程
    }
    if (firstId) {
      activePlaylistId.value = firstId
      const first = playlists.value.find((pl) => pl.id === firstId)
      if (first?.tracks.length) selected.value = first.tracks[0]
    }
    showToast(ok === chosen.length
      ? `已导入 ${ok} 个歌单，点封面即可播放`
      : `已导入 ${ok}/${chosen.length} 个歌单，其余拉取失败可重试`)
    if (ok && panel.value === 'sync') closePanel()
  } finally {
    importingSelected.value = false
    importProgress.value = ''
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
    closePanel()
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
/* 无参：模板 @click="createPlaylist" 会把点击事件当实参传入，不能在这里接 song */
function createPlaylist() {
  openPrompt({ kind: 'create', title: '新建歌单名称', value: '我的歌单' })
}
function renamePlaylist(id: string, oldName: string) {
  openPrompt({ kind: 'rename', title: '重命名歌单', value: oldName, playlistId: id })
}
/** 输入类弹窗（新建/改名）确认；空名不关弹窗（确认按钮已禁用，这里兜底） */
function confirmPrompt() {
  const dialog = promptDialog.value
  if (!dialog || dialog.kind === 'pick') return
  const name = dialog.value.trim()
  if (!name) return
  closePrompt()
  if (dialog.kind === 'create') {
    const playlist = { id: `local:custom-${Date.now()}`, platform: 'local' as const, name, coverUrl: '', tracks: [] as Song[] }
    // 无歌单时从「加入歌单」进来：建好直接把歌放进去，不再多弹一次选择
    if (dialog.song) {
      playlist.tracks.push(dialog.song)
      if (dialog.song.coverUrl) playlist.coverUrl = dialog.song.coverUrl
    }
    playlists.value.unshift(playlist)
    activePlaylistId.value = playlist.id
    showToast(dialog.song ? `已创建歌单「${name}」并加入歌曲` : `已创建歌单「${name}」`)
  } else {
    const target = playlists.value.find((p) => p.id === dialog.playlistId)
    if (target) target.name = name
  }
}
function deletePlaylist(id: string, name: string) {
  if (!window.confirm(`删除歌单「${name}」？`)) return
  removePlaylist(id)
  showToast('歌单已删除')
}
function addSongToPlaylist(song: Song) {
  if (!playlists.value.length) {
    openPrompt({ kind: 'create', title: '新建歌单名称', value: '我的歌单', song })
    return
  }
  openPrompt({ kind: 'pick', title: '加入哪个歌单？', value: '', song })
}
function pickPlaylistForSong(target: Playlist) {
  const song = promptDialog.value?.song
  closePrompt()
  if (!song) return
  const already = target.tracks.some((t: Song) => t.id === song.id)
  if (!already) target.tracks.push(song)
  if (!target.coverUrl && song.coverUrl) target.coverUrl = song.coverUrl
  showToast(already ? `已在「${target.name}」里` : `已加入「${target.name}」`)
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

/* 自定义预设整套切换：忧郁雾感→第三套雾面 / 黑金海报→第四套运镜 */
function onCustomPresetPack(e: Event) {
  const id = (e as CustomEvent<string>).detail as StylePackId
  if (id && id !== stylePack.value) setStylePack(id)
}
onMounted(() => {
  initCustomSettings()
  window.addEventListener('xmusic-custom-preset-pack', onCustomPresetPack)
  void hydratePlaylists()
  syncViewportOrientation()
  lockScreenOrientation(orientationPref.value)
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'ios') {
    dynamicIsland.consumePendingOpen()
      .then((r) => { if (r.pending) openNowFromIsland() })
      .catch(() => undefined)
  }
  if (wallTracks.value.length && !selected.value) selected.value = wallTracks.value[0]
  /* 等歌单水合完再弹，避免池子为空落到演示数据被冻结成当日盲盒；
     最多等约 6 秒，超时照常弹演示兜底 */
  let blindWait = 0
  const tryBlindAuto = () => {
    if (!playlistsHydrated && blindWait < 20) {
      blindWait++
      setTimeout(tryBlindAuto, 300)
      return
    }
    void ensureBlindDemo()
    blindOpen.value = true
  }
  setTimeout(tryBlindAuto, 1900)
  resetWallHome()
  syncWallFocus()
  for (const el of [plainAudio, stemAudio]) { el.style.display = 'none'; document.body.appendChild(el) }
  if (current.value) { duration.value = current.value.durationSec; progress.value = pendingResumeSec }
  // 截图扫码要切到 QQ/网易云 App 确认，期间 WebView 定时器被系统冻结；
  // 切回前台立刻轮询一次，授权结果马上落地，不等 interval 慢慢恢复
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      // 分离后台切 plain 保活（比例保留）；在途的进分离切换被 token 作废。
      // 暂停中也切：锁屏点播放走的是 plain 直链，不依赖被挂起的声道图。
      if (stemBalance.value !== 0 && current.value && currentRemoteUrl) {
        stemBgSuspended = true
        void syncStemSource({ quiet: true, forcePlain: true })
      }
      pushAndroidMedia(true) // 进后台前把最新位置/状态钉进媒体通知
      return
    }
    if (stemBgSuspended && stemBalance.value !== 0 && current.value && currentRemoteUrl) {
      stemBgSuspended = false
      void syncStemSource({ quiet: true }) // 回前台自动恢复分离比例
    } else {
      resumeStemCtx()
    }
    startCameraLoop()
    if (panel.value === 'sync' && qrSession) void pollQr()
  })
  window.addEventListener('focus', () => {
    if (panel.value === 'sync' && qrSession) void pollQr()
  })
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') goBackLayer()
  })
  /* 安卓返回键/WebView 后退走同一层栈：吃掉一层就补一条 history，
     主页无层可退时不再拦截，交给系统退出 */
  try {
    history.pushState({ xmusic: 1 }, '')
    window.addEventListener('popstate', () => {
      if (goBackLayer()) history.pushState({ xmusic: 1 }, '')
    })
  } catch { /* file:// 等环境无 history 权限时忽略，Esc/下滑仍可用 */ }
})
</script>

<template>
  <div v-if="splashOn" class="splash" :class="{ 'force-landscape': forceLandscape, 'force-portrait': forcePortrait }"><img :src="bunnyIcon" alt=""/><p>XMUSIC</p></div>
  <div ref="appEl" class="app"
    :class="[`pack-${stylePack}`, `view-${view}`, `state-${homeState}`, `home-${packHomeView}`, `theme-${packDef.themeId}`, { 'chrome-idle': chromeIdle, contracting, 'wall-dragging': wallDrag.active, 'is-landscape': isLandscape, 'force-landscape': forceLandscape, 'force-portrait': forcePortrait }]"
    :data-home-view="packHomeView" :data-theme="packDef.themeId"
    @touchstart.passive="onTouchStart" @touchend.passive="onTouchEnd" @touchcancel.passive="pressEnd" @click.capture="onClickCapture">
    <!-- 背景层：封面取色双层 crossfade（新层解码成功才翻面，旧层垫底淡出，不黑闪） -->
    <div ref="bgEl" class="bg-stack" aria-hidden="true">
      <div v-for="(u, i) in bgLayers" :key="i" class="bg-layer"
        :class="{ front: bgFront === i && !!u }"
        :style="u ? { backgroundImage: `url(&quot;${u}&quot;)` } : {}" />
    </div>
    <div class="bg-veil" />
    <div class="cover-glow" aria-hidden="true" />

    <!-- 拾音灯边缘光：播放时四边随强调色呼吸（今晚抖音学习融入，不占布局） -->
    <div v-if="playing" class="edge-glow" aria-hidden="true" />

    <!-- ===== 控件①顶部胶囊：两空间同位同高，只换内容 ===== -->
    <header class="top-capsule" :class="{ 'in-now': view === 'now' }">
      <template v-if="view === 'home'">
        <span class="top-mark">Xmusic</span>
        <span class="top-div" aria-hidden="true" />
        <button class="top-pl" @click="openPanel('playlists')">
          {{ activePlaylist?.name ?? '我的音乐' }}<i aria-hidden="true">⌄</i>
        </button>
        <button class="top-ico" aria-label="搜索原唱" @click="openPanel('search')">⌕</button>
      </template>
      <template v-else>
        <button class="top-back" aria-label="返回主页" @click="goBackLayer">‹</button>
        <span class="top-song">
          <b>{{ current?.title ?? '播放页' }}</b>
          <small>{{ current?.artist ?? '' }}</small>
        </span>
        <span v-if="stemBalance !== 0" class="top-stem">{{ stemLabel }}</span>
      </template>
    </header>

    <!-- ===== 空间一 · 主页：中央大卡 + 侧卡半露，大留白 ===== -->
    <main v-show="view === 'home'" class="home">

      <div v-if="!wallTracks.length" class="empty" :class="`empty-${stylePack}`">
        <span class="empty-orn" aria-hidden="true"><i /><i /><i /><i /><i /></span>
        <p class="empty-kicker">XMUSIC · {{ packName }}</p>
        <h1>{{ activePlaylist ? `「${activePlaylist.name}」还是空的` : '雾里还没有歌' }}</h1>
        <p class="empty-sub">{{ activePlaylist
          ? '这个歌单里还没有歌曲。同步你的 QQ / 网易云歌单，或搜索原唱加入。'
          : '扫码登录同步 QQ / 网易云歌单，或搜索原唱加入收藏，导入后点封面即可播放。' }}</p>
        <div class="empty-actions">
          <button class="cta" @click="openSync()">同步歌单</button>
          <button class="cta ghost" @click="openPanel('search')">搜索歌曲</button>
          <button v-if="playlists.length" class="cta ghost" @click="openPanel('playlists')">换个歌单</button>
        </div>
        <p class="empty-tip">右下圆钮打开面板，搜索 / 歌单 / 同步 / 风格都在里面</p>
      </div>
      <!-- 有歌但焦点未就绪的兜底：永不整屏空白 -->
      <div v-else-if="!selected" class="empty">
        <h1>{{ wallTracks[0].title }}</h1>
        <p class="empty-sub">{{ wallTracks.length }} 首歌已就绪</p>
        <div class="empty-actions">
          <button class="cta" @click="selected = wallTracks[0]">进入封面墙</button>
          <button class="cta ghost" @click="playSong(wallTracks[0], wallTracks)">直接播放</button>
        </div>
      </div>

      <!-- rhythm 主页 = Folia 形态：整面拼贴墙（直角黑缝、邻格压暗、
           格内小歌名），中央焦点格膨胀成大方格小播放器（全彩+取色
           描边发光，格内歌名/歌手/歌词一行/播放/展开/细进度）。
           点小格只聚焦、圆钮播放、展开钮/双击进舞台，与其它套一致。
           横屏墙更宽（8×4）。序号在格顶、歌名在格底，互不压。 -->
      <section v-else-if="selected && isWallHome" class="folia-home"
        :class="[stylePack === 'rhythm' ? `genre-${selectedMood.id}` : '', { expanding, 'wall-dragging': wallDrag.active }]"
        :style="stylePack === 'rhythm' ? selectedMoodStyle : undefined"
        @pointerdown="wallPointerDown" @pointermove="wallPointerMove"
        @pointerup="wallPointerUp" @pointercancel="wallPointerUp">
        <div class="folia-wall" :style="wallDragStyle" aria-label="封面拼贴墙，点格聚焦，拖动整墙">
          <button v-for="cell in foliaCells" :key="cell.key" class="folia-cell"
            :class="[`dim-${cell.dim}`, { on: cell.key === focusCellKey }]"
            :style="foliaCellStyle(cell)"
            :data-key="cell.key"
            :data-cell="wallLayout.get(cell.key) ? `${wallLayout.get(cell.key)!.col},${wallLayout.get(cell.key)!.row}` : ''"
            :aria-label="`聚焦 ${cell.song.title}`"
            @click="focusSong(cell.song, cell, $event)"
            @dblclick="focusSong(cell.song, cell, $event); tapCentral()">
            <img v-if="coverOk(cell.song)" class="cover-fill" :src="cell.song.coverUrl" alt=""
              draggable="false" @error="markCoverBroken(cell.song)" />
            <span v-else class="cell-fallback"><b>{{ initial(cell.song) }}</b></span>
            <span class="folia-cell-title">{{ cell.song.title }}</span>
          </button>
        </div>

        <div v-if="wallGhost" ref="wallGhostEl" class="wall-ghost" aria-hidden="true"
          :style="{ left: `${wallGhost.rect.left}px`, top: `${wallGhost.rect.top}px`, width: `${wallGhost.rect.width}px`, height: `${wallGhost.rect.height}px`, transform: wallGhost.to || 'none', opacity: wallGhost.to ? 0 : 1 }">
          <img v-if="coverOk(wallGhost.song)" class="cover-fill" :src="wallGhost.song.coverUrl" alt="" draggable="false" />
          <span v-else class="cell-fallback"><b>{{ initial(wallGhost.song) }}</b></span>
        </div>
        <div class="folia-central" ref="foliaCentralEl" :style="foliaCentralStyle"
          :data-hole="`${wallHole.col},${wallHole.row}`"
          @click="tapCentral"
          @touchstart.passive="pressStart($event, selected)" @touchmove.passive="pressMove" @touchend.passive="pressEnd"
          @mousedown="pressStart($event, selected)" @mouseup="pressEnd" @mouseleave="pressEnd">
          <img v-if="coverOk(selected)" class="cover-fill" :src="selected.coverUrl" alt=""
            draggable="false" @error="markCoverBroken(selected)" />
          <span v-else class="cell-fallback big"><b>{{ initial(selected) }}</b></span>
          <span class="folia-scrim" aria-hidden="true" />
          <span class="folia-top">
            <span class="folia-index">{{ pad(selectedIdx + 1) }} / {{ pad(wallTracks.length) }}</span>
            <span class="folia-genre">{{ selectedMood.label }}</span>
          </span>
          <div class="folia-meta">
            <h1 class="folia-title">{{ selected.title }}</h1>
            <p class="folia-artist">{{ selected.artist }}<template v-if="selected.album"> · {{ selected.album }}</template></p>
            <p class="folia-lyric">{{ current?.id === selected.id && currentLine
              ? currentLine.text
              : (selected.durationSec ? fmt(selected.durationSec) : '') }}</p>
            <div class="folia-controls">
              <button class="folia-step" aria-label="上一首" @click.stop="homePrev">⏮</button>
              <button class="folia-play"
                :aria-label="playing && current?.id === selected.id ? '暂停' : '播放这首'"
                @click.stop="playSelected">
                {{ loadingTrack && current?.id === selected.id ? '…' : playing && current?.id === selected.id ? '❚❚' : '▶' }}
              </button>
              <button class="folia-step" aria-label="下一首" @click.stop="homeNext">⏭</button>
              <button class="folia-expand" aria-label="展开进播放页舞台" @click.stop="tapCentral">舞台 ›</button>
            </div>
            <!-- 细进度只此一处（rhythm 主页底部胶囊让位，见 CSS） -->
            <span class="folia-progress" aria-hidden="true">
              <i :style="{ transform: `scaleX(${current?.id === selected.id ? progressPct / 100 : 0})` }" />
            </span>
          </div>
        </div>
      </section>

      <!-- 一套骨架四套母题：控件与卡位全风格锁死，风格只换卡面处理/
           标题排版/签名装饰；横屏另铺整面封面墙垫底（见 .wall-grid） -->
      <section v-else-if="selected" class="carousel" :class="{ expanding }">
        <div v-if="isLandscape" class="wall-grid" aria-hidden="true">
          <div v-for="cell in wallCells" :key="cell.key" class="wall-cell"
            :class="{ on: cell.song?.id === selected.id }">
            <img v-if="cell.song && coverOk(cell.song)" class="cover-fill" :src="cell.song.coverUrl"
              alt="" draggable="false" @error="markCoverBroken(cell.song)" />
            <span v-else class="cell-fallback">
              <i v-for="n in 5" :key="n" class="cell-star"
                :style="{ left: `${(cell.seed * 31 + n * 19) % 88 + 4}%`, top: `${(cell.seed * 43 + n * 27) % 82 + 6}%`, opacity: 0.3 + (n % 4) * 0.16 }" />
              <b v-if="cell.song">{{ initial(cell.song) }}</b>
            </span>
          </div>
        </div>

        <div class="card-stage">
          <button v-if="peekPrev" :key="'side-l-' + peekPrev.id" class="side-card side-l" :aria-label="`聚焦 ${peekPrev.title}`"
            @click="focusSong(peekPrev)">
            <img v-if="coverOk(peekPrev)" class="cover-fill" :src="peekPrev.coverUrl" alt=""
              draggable="false" @error="markCoverBroken(peekPrev)" />
            <span v-else class="cell-fallback big"><b>{{ initial(peekPrev) }}</b></span>
          </button>
          <button v-if="peekNext" :key="'side-r-' + peekNext.id" class="side-card side-r" :aria-label="`聚焦 ${peekNext.title}`"
            @click="focusSong(peekNext)">
            <img v-if="coverOk(peekNext)" class="cover-fill" :src="peekNext.coverUrl" alt=""
              draggable="false" @error="markCoverBroken(peekNext)" />
            <span v-else class="cell-fallback big"><b>{{ initial(peekNext) }}</b></span>
          </button>

          <div class="central-card" :key="selected.id" :class="`central-${stylePack}`"
            @click="tapCentral"
            @touchstart.passive="pressStart($event, selected)" @touchmove.passive="pressMove" @touchend.passive="pressEnd"
            @mousedown="pressStart($event, selected)" @mouseup="pressEnd" @mouseleave="pressEnd">
            <img v-if="coverOk(selected)" class="cover-fill" :src="selected.coverUrl" alt=""
              draggable="false" @error="markCoverBroken(selected)" />
            <span v-else class="cell-fallback big">
              <i v-for="n in 12" :key="n" class="cell-star"
                :style="{ left: `${(n * 37) % 90 + 3}%`, top: `${(n * 53) % 86 + 4}%` }" />
              <b>{{ initial(selected) }}</b>
            </span>
            <!-- 封面保持完整方形，不压序号/播放钮；律动柱只在 rhythm 套贴封面下缘 -->
            <span v-if="stylePack === 'rhythm'" class="poster-bars card-bars"
              :class="{ on: playing && current?.id === selected.id }" aria-hidden="true">
              <i v-for="n in 9" :key="n" :style="{ animationDelay: `${n * 90}ms` }" />
            </span>
          </div>
          <p v-if="stylePack === 'misthand'" class="mist-vertical home-vertical">{{ selected.artist }}</p>
          <span v-if="stylePack === 'free'" class="frame-corners" aria-hidden="true"><i /><i /><i /><i /></span>
        </div>

        <!-- 封面下半区：歌名区 → 控制行 → 接下来横条（进度只留底部胶囊一处） -->
        <div class="home-under">
          <div class="card-meta" :key="'meta-' + selected.id">
            <div class="meta-title-row">
              <h1 class="central-title">{{ selected.title }}</h1>
              <span class="meta-index" aria-hidden="true">{{ pad(selectedIdx + 1) }}/{{ pad(wallTracks.length) }}</span>
            </div>
            <p class="hero-artist">{{ selected.artist }}<template v-if="selected.album"> · {{ selected.album }}</template><template v-if="selected.durationSec"> · {{ fmt(selected.durationSec) }}</template></p>
            <p class="mid-lyric" :key="current?.id === selected.id && currentLine ? current.id + currentLineIndex : 'idle'">{{
              current?.id === selected.id && currentLine ? currentLine.text : '' }}</p>
          </div>

          <!-- 控制行：舞台小钮 | 上一首 播放/暂停 下一首 | 播放方式 -->
          <div class="home-controls">
            <button class="ctl-side ctl-stage" aria-label="展开进播放页舞台" @click="tapCentral">舞台 ›</button>
            <button class="ctl-step" aria-label="上一首" @click="homePrev">⏮</button>
            <button class="ctl-play" :aria-label="playing && current?.id === selected.id ? '暂停' : '播放这首'"
              @click="playSelected">
              {{ loadingTrack && current?.id === selected.id ? '…' : playing && current?.id === selected.id ? '❚❚' : '▶' }}
            </button>
            <button class="ctl-step" aria-label="下一首" @click="homeNext">⏭</button>
            <button class="ctl-side" :aria-label="`播放方式 ${PLAY_MODE_LABELS[playMode]}`"
              @click="cyclePlayMode">{{ PLAY_MODE_ICONS[playMode] }}</button>
          </div>

          <!-- 接下来：横向小封面条填下半屏，点按或横滑松手聚焦（不打断播放） -->
          <div v-if="queueStrip.length" class="queue-strip">
            <p class="queue-label">接下来</p>
            <div ref="queueRowEl" class="queue-row" @scroll.passive="onQueueScroll"
              @touchstart.passive="onQueueTouchStart" @touchend.passive="onQueueRelease"
              @touchcancel.passive="onQueueRelease">
              <button v-for="s in queueStrip" :key="s.id" class="queue-item"
                :class="{ playing: current?.id === s.id }" :aria-label="`聚焦 ${s.title}`"
                @click="focusSong(s)">
                <span class="queue-cover">
                  <img v-if="coverOk(s)" class="cover-fill" :src="s.coverUrl" alt=""
                    draggable="false" @error="markCoverBroken(s)" />
                  <span v-else class="cell-fallback"><b>{{ initial(s) }}</b></span>
                </span>
                <span class="queue-title">{{ s.title }}</span>
                <span class="queue-artist">{{ s.artist }}</span>
              </button>
            </div>
          </div>
        </div>
      </section>
    </main>

    <!-- ===== 空间二 · 播放页：全屏歌词舞台，控件仍是那三处 ===== -->
    <main v-show="view === 'now'" class="now" :class="{ contracting }">
      <div v-if="current" class="stage" :key="stylePack"
        :class="[stylePack === 'rhythm' ? `genre-${currentMood.id}` : '', stylePack === 'rhythm' ? `genre-align-${currentMood.align}` : '', `lyrics-${packLyricsMode ?? 'none'}`]"
        :data-lyrics-mode="packLyricsMode ?? ''"
        :style="stylePack === 'rhythm' ? currentMoodStyle : lyricStageStyle" @click="onStageBlankClick"
        @touchstart.passive="pressStart($event, current)" @touchmove.passive="pressMove" @touchend.passive="pressEnd"
        @mousedown="pressStart($event, current)" @mouseup="pressEnd" @mouseleave="pressEnd">
        <div v-if="coverOk(current)" class="now-glow" :style="coverStyle(current)" aria-hidden="true" />
        <!-- 粒子雾尘层（景深最前） -->
        <span class="particles" :class="{ on: playing }" aria-hidden="true">
          <i v-for="(pt, i) in particles" :key="i"
            :style="{ left: pt.left, top: pt.top, width: pt.size, height: pt.size, animationDelay: pt.delay, animationDuration: pt.dur, opacity: pt.op }" />
        </span>
        <!-- 景深回声层：当前句放大模糊的色差残影，反向视差 -->
        <p v-if="currentLine" ref="echoEl" class="lyric-echo" :key="'echo-' + currentLineIndex" aria-hidden="true">{{ currentLine.text }}</p>
        <!-- rhythm 播放页走 Folia 沉浸：封面溶解压暗 + 巨字歌词占大半屏，
             不再挂光柱/律动柱装饰；形态与辉光由曲风（genre-*）决定 -->
        <div v-if="stylePack === 'slant'" class="slant-rule" aria-hidden="true" />
        <div v-if="stylePack === 'slant'" class="arch-slant-banner" aria-hidden="true">
          <img v-if="coverOk(current)" :src="current.coverUrl" alt="" />
          <p>{{ current.title }}<small>{{ current.artist }}</small></p>
        </div>
        <p v-if="stylePack === 'misthand'" class="mist-vertical now-vertical">{{ current.artist }}</p>
        <ol v-if="stylePack === 'slant'" class="arch-slant-list" aria-hidden="true">
          <li class="is-past">{{ prevLine?.text ?? '' }}</li>
          <li class="is-next">{{ nextLine?.text ?? '' }}</li>
        </ol>
        <p class="stage-dim stage-dim-prev" :class="{ 'mist-dim': stylePack === 'misthand' }">{{ prevLine?.text ?? '' }}</p>

        <!-- 运镜层：整句随行进度推/摇/斜移（--cam-* 由 rAF 逐帧写），四套方向不同 -->
        <div ref="camEl" class="lyric-camera" :class="`variant-${lineVariant}`">
          <template v-if="packLyricsMode === 'walllist'">
            <div class="split" :key="currentLineIndex">
              <span v-for="(t, i) in splitTokens" :key="i" class="split-token cam-ch"
                :class="{ key: i === Math.floor(splitTokens.length / 2), sung: i < splitTokens.length * (activeCharIndex + 1) / Math.max(1, lyricChars.length) }"
                :style="tokenStyles[i]">{{ t }}</span>
            </div>
          </template>
          <template v-else-if="packLyricsMode === 'floatjoin'">
            <div class="mist-lyric" :key="currentLineIndex">
              <span v-for="(ch, i) in lyricChars" :key="i" class="mist-ch cam-ch"
                :class="{ sung: !currentLine || i < activeCharIndex, active: i === activeCharIndex && playing }"
                :style="floatStyles[i]">{{ ch === ' ' ? '\u00a0' : ch }}</span>
            </div>
          </template>
          <template v-else-if="packLyricsMode === 'brushdiag'">
            <div class="brush-stage fogglass-stage">
              <FogGlass :active="view === 'now' && !panel" :cover-url="current.coverUrl" :text="currentLine?.text ?? current.title"
                :prev-text="prevLine?.text ?? ''" :progress="fogProgress" :seed="currentLineIndex" />
              <aside class="brush-card">
                <img v-if="coverOk(current)" :src="current.coverUrl" alt="" draggable="false" @error="markCoverBroken(current)" />
                <span v-else class="cell-fallback"><b>{{ initial(current) }}</b></span>
                <p class="brush-card-title">{{ current.title }}</p>
                <p class="brush-card-artist">{{ current.artist }}</p>
                <p class="brush-card-icons"><button type="button" :aria-label="isInLibrary(current) ? '取消收藏' : '加入我的收藏'" :aria-pressed="isInLibrary(current)" @click.stop="current && toggleLibrary(current)">{{ isInLibrary(current) ? '♥' : '♡' }}</button><button type="button" aria-label="横竖屏切换" @click.stop="setOrientation(isLandscape ? 'portrait' : 'landscape')">⤢</button><button type="button" aria-label="歌曲菜单" @click.stop="openCurrentSongMenu">···</button></p>
              </aside>
              <div class="brush-sub" aria-hidden="true">
                <p>{{ current.title }} · {{ current.artist }}</p>
              </div>
            </div>
          </template>
          <template v-else-if="packLyricsMode === 'camspace'">
            <div class="camspace-stage">
              <CamText :active="view === 'now' && !panel" :text="currentLine?.text ?? current.title" :prev-text="prevLine?.text ?? ''"
                :next-text="nextLine?.text ?? ''" :progress="fogProgress" :index="currentLineIndex"
                :cover-url="current.coverUrl" :song-key="current.id" />
              <aside class="cam-card">
                <button type="button" class="cam-card-x" aria-label="收回封面墙" @click.stop="goBackLayer">×</button>
                <img v-if="coverOk(current)" :src="current.coverUrl" alt="" draggable="false" @error="markCoverBroken(current)" />
                <span v-else class="cell-fallback"><b>{{ initial(current) }}</b></span>
                <p class="cam-card-icons"><button type="button" :aria-label="isInLibrary(current) ? '取消收藏' : '加入我的收藏'" :aria-pressed="isInLibrary(current)" @click.stop="current && toggleLibrary(current)">{{ isInLibrary(current) ? '♥' : '♡' }}</button><button type="button" aria-label="横竖屏切换" @click.stop="setOrientation(isLandscape ? 'portrait' : 'landscape')">⤢</button><button type="button" aria-label="歌曲菜单" @click.stop="openCurrentSongMenu">···</button></p>
                <p class="cam-card-title">{{ current.title }}</p>
                <p class="cam-card-artist">{{ current.artist }}</p>
              </aside>
              <div class="cam-next" aria-hidden="true">
                <span class="cam-seg"><i :style="{ width: `${progressPct}%` }" /></span>
              </div>
            </div>
          </template>
          <template v-else>
            <div class="tile-lyric" :key="currentLineIndex" :class="[`lyrics-${packLyricsMode ?? 'none'}`, `variant-${lineVariant}`]">
              <span v-for="(ch, i) in lyricChars" :key="i" class="tile-ch cam-ch"
                :class="{ sung: !currentLine || i < activeCharIndex, active: i === activeCharIndex && playing }"
                :style="charStyles[i]">{{ ch === ' ' ? '\u00a0' : ch }}</span>
            </div>
          </template>
        </div>

        <p v-if="currentLine?.translation" class="stage-trans" :class="{ 'mist-dim': stylePack === 'misthand' }">{{ currentLine.translation }}</p>
        <p class="stage-dim stage-dim-next" :class="{ 'mist-dim': stylePack === 'misthand' }">{{ nextLine?.text ?? '' }}</p>
        <div v-if="stylePack === 'slant'" class="stage-foot" aria-hidden="true">
          <p>{{ current.title }} · {{ current.artist }}</p>
        </div>
        <p v-if="!lyrics.length" class="stage-nolyric">{{ loadingTrack ? '载入中…' : `${current.title} · ${current.artist}` }}</p>
      </div>
      <div v-else class="stage stage-empty">
        <p class="stage-nolyric">{{ selected ? `${selected.title} · ${selected.artist}` : '还没有正在播放的歌' }}</p>
        <div class="empty-actions">
          <button v-if="selected" class="cta" @click="playSong(selected, wallTracks)">播放这首</button>
          <button class="cta ghost" @click="exitStage">回主页选歌</button>
          <button class="cta ghost" @click="openSync()">同步歌单</button>
        </div>
      </div>
    </main>

    <!-- ===== 控件②底部进度胶囊：默认只露进度，触摸展开控制层 ===== -->
    <Transition name="capsule">
      <div v-if="current" class="capsule" :class="{ expanded: capsuleExpanded }"
        @touchstart.passive="pressStart($event, current)" @touchmove.passive="pressMove" @touchend.passive="pressEnd"
        @mousedown="pressStart($event, current)" @mouseup="pressEnd" @mouseleave="pressEnd">
        <div v-if="capsuleExpanded" class="capsule-expand" @click.stop="pokeCapsule">
          <button class="capsule-song" @click="view === 'now' ? exitStage() : enterStage()">
            <span class="capsule-cover" :class="{ spin: playing }" :style="coverStyle(current)" />
            <span class="capsule-meta">
              <span class="capsule-label">{{ capsuleLabel }} · {{ view === 'now' ? '点回主页' : '点进舞台' }}</span>
              <span class="capsule-title">{{ current.title }} · {{ current.artist }}</span>
            </span>
            <span class="capsule-go" aria-hidden="true">{{ view === 'now' ? '⌄' : '›' }}</span>
          </button>
          <div class="seek-row" @touchstart.stop @mousedown.stop>
            <span>{{ fmt(progress) }}</span>
            <input class="seek" type="range" min="0" :max="duration || 0" step="0.1" :value="progress"
              aria-label="播放进度" @input="seek" />
            <span>{{ fmt(duration) }}</span>
          </div>
          <div class="capsule-btns">
            <button class="mode-btn" :aria-label="`播放方式 ${PLAY_MODE_LABELS[playMode]}`"
              @click="cyclePlayMode">{{ PLAY_MODE_ICONS[playMode] }}</button>
            <button aria-label="上一首" @click="prev">⏮</button>
            <button class="capsule-play big" aria-label="播放/暂停" @click="togglePlay">
              {{ loadingTrack ? '…' : playing ? '❚❚' : '▶' }}
            </button>
            <button aria-label="下一首" @click="next()">⏭</button>
            <button class="mode-btn" aria-label="人声伴奏" @click="openPanel('stems')">◍</button>
          </div>
          <div class="deck-stem" @touchstart.stop @mousedown.stop>
            <button class="deck-stem-label" @click="setStemBalance(-100, true)">伴奏</button>
            <input class="seek stem-seek" type="range" min="-100" max="100" step="1" aria-label="人声伴奏比例"
              :value="stemBalance" @pointerdown="prefetchStem" @input="setStemBalance(Number(($event.target as HTMLInputElement).value))" />
            <button class="deck-stem-label" @click="setStemBalance(100, true)">人声</button>
            <span class="deck-stem-val">{{ stemLoading ? '载入…' : stemLabel }}</span>
          </div>
        </div>
        <button class="capsule-pill" :aria-expanded="capsuleExpanded"
          :aria-label="capsuleExpanded ? '收起播放控制' : '展开播放控制'"
          @click="setCapsuleExpanded(!capsuleExpanded)">
          <span class="pill-time">{{ fmt(progress) }}</span>
          <span class="pill-track" aria-hidden="true"><i :style="{ transform: `scaleX(${progressPct / 100})` }" /></span>
          <span class="pill-time">{{ fmt(duration) }}</span>
        </button>
        <button class="capsule-play pill-play" aria-label="播放/暂停" @click.stop="togglePlay">
          {{ loadingTrack ? '…' : playing ? '❚❚' : '▶' }}
        </button>
      </div>
    </Transition>

    <!-- 控件真隐藏时只留这条细进度线 -->
    <div v-if="current" class="progress-anchor" aria-hidden="true">
      <i :style="{ transform: `scaleX(${progressPct / 100})` }" />
    </div>

    <!-- 每日盲盒入口：主页左下不抢眼小胶囊（启动还会自动弹一次） -->
    <button v-if="view === 'home' && !panel" class="blind-entry" type="button"
      :class="{ 'above-capsule': !!current }"
      :aria-label="blindOpenedToday ? '查看今日已开盲盒' : '开启今日盲盒'"
      @click="void ensureBlindDemo(); blindOpen = true">
      <i aria-hidden="true">?</i>盲盒<em v-if="!blindOpenedToday" aria-hidden="true" />
    </button>

    <!-- ===== 控件③右下圆钮：开面板 ⇄ 同位变 × ===== -->
    <button class="fab" :class="{ open: !!panel }"
      :aria-label="panel ? '关闭面板' : '打开面板'" :aria-expanded="!!panel"
      @click="togglePanelFab">
      <svg v-if="!panel" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h9M17 7h3M4 12h3M11 12h9M4 17h11M19 17h1" /><circle cx="15" cy="7" r="2.2" /><circle cx="9" cy="12" r="2.2" /><circle cx="17" cy="17" r="2.2" /></svg>
      <svg v-else viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
    </button>

    <!-- ===== 抽屉 / 面板：所有次级功能收在这里 ===== -->
    <Transition name="sheet">
      <div v-if="panel" class="sheet-mask" @click.self="goBackLayer">
        <section class="sheet" :class="{ tall: panel === 'playlists' || panel === 'search' || panel === 'sync' }">
          <div class="sheet-headbar" @touchstart.passive="sheetDragStart" @touchend.passive="sheetDragEnd">
            <div class="sheet-grab" aria-hidden="true" />
            <div class="sheet-head">
              <button v-if="panel !== 'drawer'" class="icon-btn sheet-back" aria-label="返回上一层" @click="goBackLayer">‹</button>
              <span>{{ { drawer: '我的音乐', styles: '风格包', playlists: '歌单', search: '搜索原唱', sync: '同步歌单', settings: '设置', songmenu: '歌曲', stems: '人声 / 伴奏', custom: '自定义' }[panel] }}</span>
            </div>
          </div>

          <!-- 抽屉 -->
          <template v-if="panel === 'drawer'">
            <div class="drawer-body">
              <div class="chips-row">
                <div class="chips">
                  <button v-for="p in playlists" :key="p.id" class="chip"
                    :class="{ active: p.id === activePlaylist?.id }"
                    @click="activePlaylistId = p.id">{{ p.name }}</button>
                </div>
                <button class="chip dashed chip-new" @click="createPlaylist">＋ 新建</button>
              </div>
              <p v-if="activePlaylist" class="sheet-sub">{{ activePlaylist.name }} · {{ activePlaylist.tracks.length }} 首</p>
              <div class="drawer-grid drawer-grid-main">
                <button @click="openPanel('search')"><b>⌕</b><span>搜索原唱</span></button>
                <button @click="openSync()"><b>⇅</b><span>同步歌单</span></button>
                <button @click="loadDaily"><b>◐</b><span>{{ dailyLoading ? '拉取中…' : '每日推荐' }}</span></button>
                <button @click="openPanel('styles')"><b>✦</b><span>风格包</span></button>
              </div>
              <details class="drawer-more">
                <summary>更多</summary>
                <div class="drawer-more-list">
                  <button @click="openPanel('playlists')"><b>☰</b><span>歌单列表</span></button>
                  <button @click="cyclePlayMode"><b>{{ PLAY_MODE_ICONS[playMode] }}</b><span>{{ PLAY_MODE_LABELS[playMode] }}</span></button>
                  <button v-if="capsuleSong" @click="addSongToPlaylist(capsuleSong)"><b>♡</b><span>当前入歌单</span></button>
                  <button @click="openPanel('stems')"><b>◍</b><span>人声/伴奏 · {{ stemLabel }}</span></button>
                  <button @click="openPanel('custom')"><b>✎</b><span>自定义</span></button>
                  <button @click="openPanel('settings')"><b>⚙</b><span>设置 / 登录</span></button>
                </div>
              </details>
            </div>
          </template>

          <!-- 风格包：整套切换 -->
          <template v-else-if="panel === 'styles'">
            <button v-for="p in STYLE_PACKS" :key="p.id" class="style-card" :class="{ on: p.id === stylePack }"
              @click="setStylePack(p.id); closePanel()">
              <span class="style-thumb" :class="`thumb-${p.id}`" :style="coverOk(selected) ? coverStyle(selected!) : {}" />
              <span class="style-meta"><b>{{ p.name }}</b><small>{{ p.hint }}</small></span>
              <span v-if="p.id === stylePack" class="style-check">✓</span>
            </button>
            <p class="hint">一套风格同时决定主界面与播放界面，一键整套切换；按钮位置与点击方式全套一致。</p>
          </template>

          <!-- 歌单列表：顶部找歌（过滤当前歌单 + 跨歌单标注匹配）+ 定位正在播放 -->
          <template v-else-if="panel === 'playlists'">
            <div class="pl-find">
              <div class="pl-find-field">
                <span class="pl-find-ico" aria-hidden="true">⌕</span>
                <input v-model="plFilter" class="pl-find-input" type="search" enterkeyhint="search"
                  autocomplete="off" autocapitalize="off" placeholder="在歌单里找歌：歌名 / 歌手 / 专辑"
                  aria-label="在歌单里找歌"
                  @keyup.enter="filteredTracks.length && scrollToTrackRow(filteredTracks[0]!.idx)"
                  @keyup.esc="plFilter = ''" />
                <button v-if="plFilter" class="pl-find-clear" aria-label="清除搜索" @click="plFilter = ''">✕</button>
              </div>
              <button class="pl-locate" :disabled="!current" @click="locateCurrentTrack">
                <span aria-hidden="true">◎</span>定位播放</button>
            </div>
            <div v-for="{ pl: p, matches } in visiblePlaylists" :key="p.id" class="pl-row"
              :class="{ active: p.id === activePlaylist?.id }">
              <button class="pl-main" @click="activePlaylistId = p.id">
                <span class="pl-cover" :style="p.coverUrl ? { backgroundImage: `url(&quot;${p.coverUrl}&quot;)` } : {}" />
                <span class="pl-meta"><b>{{ p.name }}</b>
                  <small>{{ p.tracks.length }} 首<template v-if="plQuery && matches"> · 含 {{ matches }} 首匹配</template></small></span>
              </button>
              <button class="mini-cta ghost" @click="renamePlaylist(p.id, p.name)">改名</button>
              <button class="mini-cta ghost" @click="deletePlaylist(p.id, p.name)">删除</button>
            </div>
            <p v-if="plQuery && !visiblePlaylists.length" class="hint pl-empty">
              没有歌单含「{{ plFilter.trim() }}」，换个关键词试试。</p>
            <button class="cta wide ghost-cta" @click="createPlaylist">＋ 新建歌单</button>
            <p class="sheet-sub" v-if="activePlaylist">{{ plQuery
              ? `在「${activePlaylist.name}」找到 ${filteredTracks.length} 首`
              : `「${activePlaylist.name}」${wallTracks.length} 首 · 点行聚焦，圆钮播放，长按更多` }}</p>
            <div class="track-list">
              <div v-for="{ song, idx } in filteredTracks.slice(0, trackListLimit)" :key="song.id + idx"
                :id="`pl-track-${idx}`" class="track-row"
                :class="{ on: current?.id === song.id, focused: selected?.id === song.id, flash: plFlashIdx === idx }"
                @touchstart.passive="pressStart($event, song)" @touchmove.passive="pressMove" @touchend.passive="pressEnd"
                @mousedown="pressStart($event, song)" @mouseup="pressEnd" @mouseleave="pressEnd">
                <button class="track-main" @click="focusSong(song); closePanel()">
                  <span class="track-idx">{{ pad(idx + 1) }}</span>
                  <span class="track-cover" :style="coverStyle(song)" />
                  <span class="track-meta"><b>{{ song.title }}</b><small>{{ song.artist }}</small></span>
                  <span v-if="current?.id === song.id && playing" class="track-bars"><i /><i /><i /></span>
                </button>
                <button class="track-play" :aria-label="`播放 ${song.title}`"
                  @click="current?.id === song.id ? togglePlay() : playSong(song, wallTracks)">
                  {{ playing && current?.id === song.id ? '❚❚' : '▶' }}
                </button>
              </div>
            </div>
            <p v-if="plQuery && activePlaylist && !filteredTracks.length" class="hint pl-empty">
              「{{ activePlaylist.name }}」里没有匹配的歌<template v-if="visiblePlaylists.some(({ matches }) => matches)">，
              点上方标注匹配的歌单切换过去看</template>。
              <button class="pl-empty-clear" @click="plFilter = ''">清除搜索</button></p>
            <button v-if="filteredTracks.length > trackListLimit" class="cta wide ghost-cta track-more"
              @click="trackListLimit += 80">显示更多（还剩 {{ filteredTracks.length - trackListLimit }} 首）</button>
          </template>

          <!-- 搜索 -->
          <template v-else-if="panel === 'search'">
            <div class="row search-row">
              <input v-model="searchKw" class="field grow" placeholder="歌名 / 部分歌名 / 歌手，如：修炼爱、周杰"
                @keyup.enter="doSearch" />
              <button class="cta" :disabled="searching" @click="doSearch">{{ searching ? '搜…' : '搜索' }}</button>
            </div>
            <p class="hint">QQ + 网易云聚合，只保留原唱完整版；VIP 曲需扫码登录本人会员。</p>
            <div class="results">
              <div v-for="song in searchResults" :key="song.id" class="result">
                <span class="result-cover" :style="coverStyle(song)" />
                <span class="result-meta">
                  <span class="result-title">{{ song.title }}</span>
                  <span class="result-sub">{{ song.artist }} · {{ song.src === 'qq' ? 'QQ' : '网易云' }}{{ song.isPaid ? ' · VIP' : '' }}</span>
                </span>
                <span class="result-actions">
                  <button class="mini-cta" @click="playSong(song, searchResults); closePanel()">播放</button>
                  <button class="mini-cta ghost" @click="toggleLibrary(song)">{{ isInLibrary(song) ? '取消收藏' : '收藏' }}</button>
                  <button class="mini-cta ghost" @click="addSongToPlaylist(song)">＋歌单</button>
                </span>
              </div>
            </div>
          </template>

          <!-- 扫码/登录同步歌单：列表勾选导入 -->
          <template v-else-if="panel === 'sync'">
            <div v-if="!syncLoggedIn" class="sync-hero"><span class="sync-bunny"><img :src="bunnyIcon" alt="" /></span>
              <p class="sync-hero-hint">扫码登录本人会员，歌单自动同步</p></div>
            <div class="seg sync-seg">
              <button :class="{ active: syncPlatform === 'qq' }" @click="switchSyncPlatform('qq')"><i class="sync-mark is-qq">Q</i>QQ音乐</button>
              <button :class="{ active: syncPlatform === 'netease' }" @click="switchSyncPlatform('netease')"><i class="sync-mark is-netease">云</i>网易云</button>
            </div>
            <template v-if="!syncLoggedIn">
              <div class="qr-box" :class="`is-${syncPlatform}`">
                <div class="qr-frame"><i class="qr-corner tl" /><i class="qr-corner tr" /><i class="qr-corner bl" /><i class="qr-corner br" />
                <img v-if="qrImage" class="qr-img" :src="qrImage" alt="登录二维码" />
                <p v-else class="qr-placeholder">{{ qrBusy ? '获取中…' : '扫码登录' }}</p></div>
                <p class="qr-msg">{{ qrMsg }}</p>
                <button class="cta ghost" :disabled="qrBusy" @click="startQr()">刷新二维码</button>
              </div>
              <p class="hint">用{{ syncPlatform === 'qq' ? '手机 QQ' : '网易云 App' }}扫码，或截图后在 App 里识别相册。登录后自动同步歌单。</p>
              <button class="cta wide ghost-cta" @click="openPanel('settings')">改用粘贴 Cookie 登录</button>
            </template>
            <template v-else>
              <div class="row sync-account">
                <span class="sync-profile">{{ syncProfile
                  ? `${syncProfile.nickname} · ${syncProfile.isVip ? `${syncProfile.vipLabel}，会员已生效` : '已登录（非会员）'}`
                  : '已登录' }}</span>
                <button class="mini-cta ghost sync-logout" :disabled="importingSelected"
                  @click="logoutSync">退出登录</button>
              </div>
              <div class="row sync-head">
                <span class="sheet-sub sync-sub">{{ remoteLoading ? '正在同步歌单列表…'
                  : `共 ${remoteList.length} 个歌单，已选 ${remoteSelected.size} 个` }}</span>
                <button class="mini-cta ghost" :disabled="remoteLoading" @click="loadRemoteList">重新同步</button>
              </div>
              <div class="results">
                <button v-for="r in remoteList" :key="remoteKey(r)" class="result remote-row"
                  :class="{ on: remoteSelected.has(remoteKey(r)) }" @click="toggleRemote(r)">
                  <span class="result-cover" :style="r.coverUrl ? { backgroundImage: `url(&quot;${r.coverUrl}&quot;)` } : {}" />
                  <span class="result-meta">
                    <span class="result-title">{{ r.name }}</span>
                    <span class="result-sub">{{ r.trackCount ? `${r.trackCount} 首` : '曲数未知' }}{{ alreadyImported(r) ? ' · 已导入（勾选可更新）' : '' }}</span>
                  </span>
                  <span class="remote-check">{{ remoteSelected.has(remoteKey(r)) ? '✓' : '' }}</span>
                </button>
                <p v-if="syncError" class="hint">{{ syncError }}</p>
                <p v-else-if="!remoteLoading && !remoteList.length" class="hint">
                  还没有歌单列表，点「重新同步」；若登录态已过期，重新扫码登录。</p>
              </div>
              <div class="sync-footer">
              <div class="row sync-actions">
                <button class="cta ghost" :disabled="!remoteList.length"
                  @click="remoteSelected = new Set(remoteList.map(remoteKey))">全选</button>
                <button class="cta ghost" :disabled="!remoteSelected.size"
                  @click="remoteSelected = new Set()">清空</button>
                <button class="cta sync-import" :disabled="!remoteSelected.size || importingSelected"
                  @click="importSelected">
                  {{ importingSelected ? '导入中…' : `导入所选 ${remoteSelected.size} 个` }}
                </button>
              </div>
              <p v-if="importProgress" class="hint sync-progress">{{ importProgress }}</p>
              </div>
            </template>
          </template>

          <!-- 自定义：预设+分栏细调，面板浮在播放页上实时预览 -->
          <template v-else-if="panel === 'custom'">
            <CustomSettingsPanel />
          </template>

          <!-- 设置：屏幕方向 + Cookie -->
          <template v-else-if="panel === 'settings'">
            <label class="label">屏幕方向</label>
            <div class="seg orient-seg" role="group" aria-label="屏幕方向">
              <button :class="{ active: orientationPref === 'auto' }" @click="setOrientation('auto')">自动</button>
              <button :class="{ active: orientationPref === 'portrait' }" @click="setOrientation('portrait')">
                <i class="orient-ico" aria-hidden="true" />竖屏</button>
              <button :class="{ active: orientationPref === 'landscape' }" @click="setOrientation('landscape')">
                <i class="orient-ico land" aria-hidden="true" />横屏</button>
            </div>
            <p class="hint orient-hint">默认自动：把手机转横屏即封面墙铺满 + 全屏沉浸歌词，转回竖屏即主页；
              选竖屏/横屏则锁定该方向。选择会记住。</p>
            <label class="label">QQ 音乐 Cookie（本人会员，VIP 曲播放用）</label>
            <textarea v-model="cookies.qq" class="field area" rows="3"
              placeholder="uin=o123456; qm_keyst=…; qqmusic_key=…" />
            <label class="label">网易云 Cookie（本人会员 / 每日推荐用）</label>
            <textarea v-model="cookies.netease" class="field area" rows="3"
              placeholder="MUSIC_U=…; __csrf=…" />
            <p class="hint">
              扫码是首选登录方式；Cookie 为备选：电脑浏览器登录 y.qq.com / music.163.com
              后从开发者工具复制本人 Cookie 粘贴。只存在本机，不上传。
            </p>
            <button class="cta wide" @click="saveCookieAndSync">保存并同步歌单</button>
          </template>

          <!-- 人声 / 伴奏分离 -->
          <template v-else-if="panel === 'stems'">
            <div class="stem-presets">
              <button :class="{ on: stemBalance === -100 }" @click="setStemBalance(-100, true)">纯伴奏</button>
              <button :class="{ on: stemBalance === 0 }" @click="setStemBalance(0, true)">原曲</button>
              <button :class="{ on: stemBalance === 100 }" @click="setStemBalance(100, true)">纯人声</button>
            </div>
            <div class="stem-row">
              <span>伴奏</span>
              <input class="seek stem-seek" type="range" min="-100" max="100" step="1"
                :value="stemBalance" @pointerdown="prefetchStem" @input="setStemBalance(Number(($event.target as HTMLInputElement).value))" />
              <span>人声</span>
            </div>
            <p class="stem-now">当前：{{ stemLabel }}{{ stemLoading ? ' · 载入分离音频中…' : '' }}</p>
            <p v-if="modelSepStatus" class="hint">{{ modelSepStatus }}</p>
            <div v-if="modelSepBusy" class="stem-progress"><i :style="{ width: `${Math.round(modelSepProgress * 100)}%` }"></i></div>
            <button v-if="modelSepBusy" class="mini-cta ghost" @click="cancelModelSeparate">取消分离</button>
            <p class="hint">默认模型分离（UVR MDX-Net 本地推理，音频不出本机）：模型随 App 自带、不需下载，打开面板即整首分离，完成后是干净双轨、去人声/去伴奏无残留；手机上分离需等一会儿，期间滑杆是声道法临时预览（会有残留），关闭面板后台继续、完成自动切换，也可点上方取消。结果按歌曲缓存。</p>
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
              <button @click="current?.id === menuSong.id ? togglePlay() : playSong(menuSong, wallTracks); closePanel()">
                {{ current?.id === menuSong.id && playing ? '暂停' : '播放这首' }}</button>
              <button @click="closePanel(); enterStage()">进入播放页</button>
              <button @click="addSongToPlaylist(menuSong)">加入歌单…</button>
              <button @click="toggleLibrary(menuSong)">{{ isInLibrary(menuSong) ? '取消收藏' : '加入我的收藏' }}</button>
              <button v-if="menuSongInActive && activePlaylist"
                @click="removeSongFromPlaylist(activePlaylist.id, menuSong.id); closePanel()">从当前歌单移除</button>
              <button @click="cyclePlayMode">播放方式 · {{ PLAY_MODE_LABELS[playMode] }}</button>
              <button @click="openPanel('stems')">人声 / 伴奏 · {{ stemLabel }}</button>
              <button @click="openPanel('styles')">换风格包 · {{ packName }}</button>
              <button @click="openPanel('settings')">会员 Cookie 设置</button>
            </div>
          </template>
        </section>
      </div>
    </Transition>

    <!-- ===== 应用内弹窗：替代 window.prompt（安卓 WebView 不支持） ===== -->
    <Transition name="prompt">
      <div v-if="promptDialog" class="prompt-mask" @click.self="closePrompt">
        <section class="prompt-card" role="dialog" aria-modal="true" :aria-label="promptDialog.title">
          <h2 class="prompt-title">{{ promptDialog.title }}</h2>
          <template v-if="promptDialog.kind === 'pick'">
            <div class="prompt-list">
              <button v-for="p in playlists" :key="p.id" class="prompt-option" @click="pickPlaylistForSong(p)">
                <span class="pl-cover" :style="p.coverUrl ? { backgroundImage: `url(&quot;${p.coverUrl}&quot;)` } : {}" />
                <span class="pl-meta"><b>{{ p.name }}</b><small>{{ p.tracks.length }} 首</small></span>
              </button>
            </div>
            <button class="cta ghost wide" @click="closePrompt">取消</button>
          </template>
          <template v-else>
            <input ref="promptInput" v-model="promptDialog.value" class="field" type="text"
              :placeholder="promptDialog.kind === 'create' ? '歌单名称' : '新的歌单名称'"
              enterkeyhint="done" @keyup.enter="confirmPrompt" />
            <div class="prompt-actions">
              <button class="cta ghost" @click="closePrompt">取消</button>
              <button class="cta" :disabled="!promptDialog.value.trim()" @click="confirmPrompt">
                {{ promptDialog.kind === 'create' ? '创建' : '保存' }}</button>
            </div>
          </template>
        </section>
      </div>
    </Transition>

    <Transition name="bb-fade">
      <BlindBox v-if="blindOpen" :tracks="blindTracks" :demo="!blindPoolSongs.length" :ambient-cover="current?.coverUrl || ''"
        :lyric-line="currentLine?.text || ''"
        @play="playBlind" @close="blindOpen = false; refreshBlindOpened()" />
    </Transition>
    <Transition name="toast"><div v-if="packFlash" class="toast pack-toast">风格包 · {{ packFlash }}</div></Transition>
    <Transition name="toast"><div v-if="toast" class="toast">{{ toast }}</div></Transition>
  </div>
</template>

<style scoped>
/* ================= 2.0 减法骨架 ================= */
.app {
  --ink: #f4f6fa; --sub: rgba(244,246,250,.78); --accent: #f0a6d8;
  --serif: Georgia, 'Songti SC', 'STSong', serif;
  position: relative; height: 100%; overflow: hidden; color: var(--ink);
  transition:color .6s var(--ease);
}
.bg {
  position: absolute; inset: -70px; background-size: cover; background-position: center;
  filter: blur(calc(var(--custom-bg-blur, 28px) * 0.86)) brightness(calc(var(--custom-bg-bright, .34) / .34)) saturate(1.25); opacity: .5;
  transition:opacity .9s var(--ease);
}
.bg-veil { position: absolute; inset: 0; transition:opacity .3s ease;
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
  transition:1.35,.4,1),1.35,.4,1);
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
.island-wave i { width: 3px; height: 5px; border-radius: 2px; background: var(--accent); transition:opacity .3s ease; }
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
  transition:transform .6s var(--ease);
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
  transition:opacity .5s var(--ease), transform .5s var(--ease);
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
.pack-misthand { --ink: #191a1e; --sub: rgba(25,26,30,.72); --accent: #191a1e; }
.pack-misthand .bg { filter: grayscale(1) blur(24px) brightness(1.5); opacity: .55; }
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
.pack-rhythm .bg { opacity: .3; filter: blur(24px) saturate(1.5) hue-rotate(18deg); }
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
  backdrop-filter: blur(24px) saturate(1.5); -webkit-backdrop-filter: blur(24px) saturate(1.5);
  box-shadow: 0 22px 56px rgba(0,0,0,.5);
  display: flex; align-items: center; gap: 8px;
  transition:opacity .3s ease;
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
  box-shadow: 0 8px 26px rgba(0,0,0,.35); transition:transform .3s var(--ease); }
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
.capsule-enter-active, .capsule-leave-active { transition:all .55s var(--ease); }
.capsule-enter-from, .capsule-leave-to { opacity: 0; transform: translateY(28px); }

/* ---- 抽屉 / 面板 ---- */
.sheet-mask { position: absolute; inset: 0; z-index: 40; background: rgba(4,6,10,.55);
  display: flex; align-items: flex-end; }
.sheet { width: 100%; max-height: 82%; overflow-y: auto; color: #eef1f6;
  background: rgba(17,21,30,.94); backdrop-filter: blur(24px); -webkit-backdrop-filter: blur(24px);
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
  border: 1px solid rgba(255,255,255,.07); transition:opacity .3s ease; }
.drawer-grid button:active { background: rgba(255,255,255,.14); }
.drawer-grid b { font-size: 20px; font-weight: 500; }
.drawer-grid span { font-size: 11.5px; color: rgba(238,241,246,.72); white-space: nowrap; }

.style-card { display: flex; align-items: center; gap: 15px; width: 100%; text-align: left;
  padding: 12px; border-radius: 20px; margin-bottom: 10px;
  background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.08);
  transition:all .35s var(--ease); }
.style-card.on { border-color: rgba(255,255,255,.75); background: rgba(255,255,255,.1); }
.style-thumb { width: 56px; height: 56px; border-radius: 12px; flex: none;
  background-size: cover; background-position: center; background-color: #232b3a; }
.thumb-slant { clip-path: polygon(0 0, 100% 0, 84% 100%, 0 100%); border-radius: 0; }
.thumb-misthand { filter: grayscale(1); border: 4px solid #fbfbfa; border-radius: 2px; transform: rotate(-2deg); }
.thumb-rhythm { border: 1px solid #aebfff; box-shadow: 0 0 18px rgba(120,150,255,.55); border-radius: 2px; }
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
.sheet-enter-active, .sheet-leave-active { transition:opacity .4s var(--ease); }
.sheet-enter-active .sheet, .sheet-leave-active .sheet { transition:transform .55s var(--ease); }
.sheet-enter-from, .sheet-leave-to { opacity: 0; }
.sheet-enter-from .sheet, .sheet-leave-to .sheet { transform: translateY(70px); }

/* ---- 应用内弹窗（替代 window.prompt，盖在面板之上） ---- */
.prompt-mask { position: absolute; inset: 0; z-index: 60; background: rgba(4,6,10,.62);
  display: grid; place-items: center; padding: 24px; }
.prompt-card { width: min(420px, 100%); max-height: 82%; overflow-y: auto; color: #eef1f6;
  background: rgba(17,21,30,.97); border: 1px solid rgba(255,255,255,.12);
  border-radius: 24px; padding: 22px; box-shadow: 0 24px 64px rgba(0,0,0,.5); }
.prompt-title { font-size: 18px; font-weight: 800; margin: 0 0 16px; }
.prompt-actions { display: flex; gap: 10px; margin-top: 16px; }
.prompt-actions .cta { flex: 1; }
.prompt-list { display: flex; flex-direction: column; }
.prompt-option { display: flex; align-items: center; gap: 12px; width: 100%;
  text-align: left; padding: 10px 2px; color: inherit;
  border-bottom: 1px solid rgba(255,255,255,.06); }
.prompt-option:active { color: #f0a6d8; }
.prompt-enter-active, .prompt-leave-active { transition:opacity .3s var(--ease); }
.prompt-enter-active .prompt-card, .prompt-leave-active .prompt-card { transition:transform .35s var(--ease); }
.prompt-enter-from, .prompt-leave-to { opacity: 0; }
.prompt-enter-from .prompt-card, .prompt-leave-to .prompt-card { transform: translateY(18px) scale(.97); }

.toast { position: absolute; left: 50%; top: calc(env(safe-area-inset-top) + 68px);
  transform: translateX(-50%); z-index: 50; max-width: 86vw;
  background: rgba(10,13,19,.9); backdrop-filter: blur(16px);
  border: 1px solid rgba(240,166,216,.45); color: #eef1f6;
  padding: 11px 18px; border-radius: 999px; font-size: 14px; text-align: center; }
.pack-toast { letter-spacing: .22em; }
.toast-enter-active, .toast-leave-active { transition:all .4s var(--ease); }
.toast-enter-from, .toast-leave-to { opacity: 0; transform: translateX(-50%) translateY(-12px); }

/* 封面一律 object-fit 填满，提亮，不露黑底 */
.cover-fill { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; display: block; }
.hero-cover, .central-card, .wall-cell { overflow: hidden; }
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

/* 通用入场去抖：只淡入+微位移，不再缩放/模糊整屏 */
@keyframes heroIn { from { opacity: 0; transform: translateY(8px); } }
@keyframes lineIn { from { opacity: 0; transform: translateY(10px); } }

/* 封面墙 + 中央卡（主页唯一形态） */
.fusion-wall { flex: 1; position: relative; display: flex; align-items: center; justify-content: center;
  padding: 6px 20px 8px; animation: heroIn .55s var(--ease); }
.wall-grid { position: absolute; inset: 2px 14px 6px; display: grid;
  grid-template-columns: repeat(4, 1fr); grid-auto-rows: 1fr; gap: 8px;
  opacity: .52; filter: saturate(.92) brightness(.9);
  -webkit-mask-image: radial-gradient(88% 82% at 50% 46%, #000 46%, transparent 96%);
  mask-image: radial-gradient(88% 82% at 50% 46%, #000 46%, transparent 96%);
  transition:opacity .45s var(--ease); }
.wall-cell { position: relative; border-radius: 12px; padding: 0; min-height: 0;
  background: linear-gradient(155deg, #3a4a72, #16224a);
  box-shadow: inset 0 0 0 1px rgba(255,255,255,.14); transition:box-shadow .35s var(--ease); }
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
  transition:transform .46s cubic-bezier(.3,1.25,.4,1), opacity .46s var(--ease);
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
.fusion-wall.expanding .hero-index { opacity: 0; transition:opacity .3s var(--ease); }

/* 歌词逐字弹簧跳动 */
.lyr-ch { display: inline-block; opacity: .42;
  animation: lyrSpring .66s cubic-bezier(.34,1.8,.4,1) both;
  transition:opacity .3s var(--ease), color .3s var(--ease); will-change: transform; }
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

@media (prefers-reduced-motion: reduce) {
  .lyr-ch, .lyr-ch.active, .split-token, .frame-ch {
    animation: none !important; }
  .lyr-ch { opacity: .85; }
}

.pack-rhythm { --accent: #ffb37a; }
.pack-rhythm .bg { opacity: .42; filter: blur(24px) saturate(1.35) brightness(.8); }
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
@media (prefers-reduced-motion: reduce) { .pack-rhythm .lyr-ch.active { animation: none !important; } }

/* 雾面：低饱和透出封面色，中央卡定尺寸裁切，无封面走首字渐变占位 */
.pack-misthand .bg{filter:grayscale(.55) blur(24px) brightness(1.16) saturate(.8);opacity:.72;
  background-color:#c9cbc8}
.pack-misthand .bg-veil{background:linear-gradient(180deg,rgba(238,238,236,.5),rgba(228,229,226,.78) 58%,rgba(222,223,220,.94))}
.central-misthand{overflow:hidden;border:1px solid rgba(25,26,30,.16);
  box-shadow:0 40px 90px rgba(30,30,34,.32)}
.central-misthand .cover-fill{filter:grayscale(.3) brightness(1.03)}
.pack-misthand .cell-fallback{background:linear-gradient(155deg,#9aa0a4,#5c646b 55%,#33383e);color:rgba(255,255,255,.9)}
.central-card{max-height:44vh}
.hero-title{max-width:88vw;overflow:hidden;text-overflow:ellipsis}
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

/* ===== 2.7.0 手机三态打磨：中央卡即小播放器，展开/收回几何连续 =====
   墙格邻居变暗模糊有过渡（非跳变）；中央卡展开时放大溶解、控制排错峰浮起。 */
.wall-grid{transition:opacity .55s ease}
.wall-cell{transition:opacity .45s ease,transform .45s cubic-bezier(.22,1.12,.36,1)}
.central-card{transition:transform .56s cubic-bezier(.22,1.12,.36,1),opacity .45s ease}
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
@media (prefers-reduced-motion:reduce){.central-card,.wall-grid,.wall-cell{transition:none}.mid-controls>*,.mid-lyric{animation:none}}
.capsule{transition:opacity .62s var(--ease),transform .62s var(--ease)}
.capsule.is-idle{opacity:0!important;pointer-events:none!important;transform:translateY(14px);filter:blur(4px)}
.progress-anchor{position:fixed;left:7vw;right:7vw;bottom:calc(18px + env(safe-area-inset-bottom));height:2px;z-index:6;
  border-radius:99px;background:rgba(255,255,255,.16);overflow:hidden;opacity:.4;transition:opacity .62s var(--ease)}
.progress-anchor i{display:block;height:100%;background:rgba(255,255,255,.9)}
.chrome-idle .progress-anchor{opacity:.95}
.stage-dim{transition:opacity .7s var(--ease),transform .7s var(--ease)}
.chrome-idle .stage-dim{opacity:.18!important;filter:blur(2.5px);transform:scale(.985)}
@keyframes focus-breathe-290{0%,100%{text-shadow:0 8px 44px rgba(0,0,0,.5)}50%{text-shadow:0 8px 64px rgba(255,255,255,.32)}}
.chrome-idle .stage-current{animation:focus-breathe-290 5.2s ease-in-out infinite}
@media (prefers-reduced-motion:reduce){.chrome-idle .stage-current{animation:none!important}}


/* ===== 3.0.0 Folia 三态留白 + 搜索列表防重叠（与桌面同方向） =====
   墙：邻格退雾、选中格原地亮起；中间态：中央卡即小播放器，控制排/歌词句/
   进度错峰浮起；舞台：封面溶解为氛围、只留一句歌词，控件静止淡出。
   展开/收回同一几何逆向，时长 520/380ms，缓动 cubic-bezier(.22,1,.36,1)。 */
.state-wall .wall-grid{opacity:.46}
.state-mid .wall-grid{opacity:.3;filter:saturate(.72) brightness(.68) blur(1.5px)}
.wall-cell.on{transform:scale(1.045);z-index:1}
.central-card{animation:central-in-300 .52s cubic-bezier(.22,1,.36,1) both}
@keyframes central-in-300{from{opacity:.35;transform:scale(.965);filter:blur(6px)}to{opacity:1;transform:none;filter:none}}
.central-title{animation:central-in-300 .52s cubic-bezier(.22,1,.36,1) both}
.state-mid .central-card{box-shadow:0 40px 100px rgba(0,0,0,.78),0 0 0 1px rgba(255,255,255,.14)}
/* 展开：封面放大溶解进氛围，墙与文字先退场，舞台歌词后浮起 */
.fusion-wall.expanding .central-card{transform:scale(1.32);opacity:0;filter:blur(10px);border-radius:6px;
  transition:transform .52s cubic-bezier(.22,1,.36,1),opacity .44s ease}
.fusion-wall.expanding .wall-grid{opacity:0;filter:blur(12px) brightness(.55) saturate(.6)}
.fusion-wall.expanding .central-title,.fusion-wall.expanding .hero-artist,
.fusion-wall.expanding .hero-index,.fusion-wall.expanding .mid-controls,
.fusion-wall.expanding .mid-lyric,.fusion-wall.expanding .mid-progress,
.fusion-wall.expanding .free-lyric,.fusion-wall.expanding .mist-hand{
  opacity:0;transform:translateY(8px);transition:opacity .3s ease,transform .3s ease}
.view-now .bg{opacity:.34;filter:blur(24px) saturate(1.12)}
.pack-misthand.view-now .bg{opacity:.6}
.now .stage{animation:stage-in-300 .62s cubic-bezier(.22,1,.36,1) both;padding-left:10vw;padding-right:10vw;gap:30px}
@keyframes stage-in-300{from{opacity:0;transform:scale(.97) translateY(14px);filter:blur(8px)}to{opacity:1;transform:none;filter:none}}
.now.contracting .stage{opacity:0;transform:scale(.975) translateY(16px);filter:blur(8px);
  transition:opacity .36s ease,transform .38s cubic-bezier(.22,1,.36,1)}
.now.contracting .capsule,.contracting .progress-anchor{opacity:0!important;transition:opacity .3s ease}
/* 留白：舞台只留一件事——上下大留白、邻句更淡、当前句呼吸 */
.stage-dim{opacity:.5}
.chrome-idle .stage-dim{opacity:.14!important}
.hint-line{transition:opacity .5s ease}
.state-mid .hint-line{opacity:.45}
/* 搜索列表：网格定列（封面|信息|操作），操作区独立成列不挤信息；
   窄屏操作区落到第二行右对齐，按钮永不与标题/彼此重叠 */
.result{display:grid;grid-template-columns:46px minmax(0,1fr) auto;align-items:center;column-gap:11px;row-gap:8px}
.result-meta{overflow:hidden}
.result-title,.result-sub{display:block}
.result-actions{display:flex;gap:6px;align-items:center;flex:none}
.result-actions .mini-cta{white-space:nowrap;min-height:36px;padding:8px 11px;line-height:1}
@media (max-width:400px){
  .result{grid-template-columns:46px minmax(0,1fr)}
  .result-actions{grid-column:2;justify-content:flex-end}
}
@media (prefers-reduced-motion:reduce){
  .central-card,.central-title,.now .stage{animation:none!important}
  .fusion-wall.expanding .central-card,.now.contracting .stage{transition:none!important}
}

/* 同步歌单面板：二维码 + 勾选列表 */
.qr-box{display:flex;flex-direction:column;align-items:center;gap:14px;padding:10px 0 4px}
.qr-img{width:220px;height:220px;border-radius:18px;background:#fff;padding:10px;box-sizing:border-box}
.qr-placeholder{width:220px;height:220px;display:grid;place-items:center;border-radius:18px;
  background:rgba(255,255,255,.06);border:1px dashed rgba(255,255,255,.25);color:rgba(238,241,246,.6);margin:0}
.qr-msg{margin:0;color:rgba(238,241,246,.75);font-size:14px;letter-spacing:.06em;text-align:center;white-space:pre-line;word-break:break-all}
.sync-head{align-items:center;justify-content:space-between}
.sync-sub{margin:0}
.remote-row{width:100%;text-align:left;cursor:pointer}
.remote-check{width:26px;height:26px;flex:none;border-radius:50%;display:grid;place-items:center;
  border:1.5px solid rgba(255,255,255,.35);color:#111;font-size:15px;font-weight:800}
.remote-row.on .remote-check{background:#fff;border-color:#fff}
.sync-actions{margin-top:16px}
.sync-actions .cta{padding:13px 16px}
.sync-import{flex:1}
/* ===== 真机修复轮：空状态 / 关闭 / 四套真差异（布局·歌词形态·动效，不只换色） ===== */
/* 关闭与返回：永不淡出、热区 ≥44px、长列表滚动时标题栏粘性常驻 */
.now-top{position:relative;z-index:30;display:flex;justify-content:space-between;align-items:center;
  padding:calc(env(safe-area-inset-top) + 54px) 20px 0}
.now-back{min-height:44px;padding:10px 18px 10px 14px;border-radius:999px;font-size:14px;letter-spacing:.14em;
  color:var(--ink);background:rgba(128,136,150,.18);border:1px solid rgba(128,136,150,.4);
  backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px)}
.now-back:active{transform:scale(.96)}
.chrome-idle .now-top{opacity:.92}
.sheet-headbar{position:sticky;top:-10px;z-index:5;margin:-10px -20px 4px;padding:10px 20px 0;
  background:rgba(17,21,30,.96);border-radius:28px 28px 0 0}
.sheet-close{width:44px;height:44px;font-size:17px;flex:none}
.stage-empty{align-items:center;text-align:center;gap:22px}
.stage-empty .empty-actions{flex-wrap:wrap;justify-content:center}

/* 空状态：每套有自己的形态与引导，雾字浅底上按钮必须可读 */
.empty{position:relative;z-index:2}
.empty-actions{flex-wrap:wrap;justify-content:center}
.empty-tip{margin:22px 0 0;font-size:11px;letter-spacing:.24em;color:var(--sub)}
.empty-orn{display:flex;gap:7px;margin-bottom:26px}
.empty-orn i{width:34px;height:34px;border-radius:8px;background:rgba(128,136,150,.22);
  border:1px solid rgba(128,136,150,.35);animation:emptyFloat 3.2s ease-in-out infinite}
.empty-orn i:nth-child(2){animation-delay:.25s}.empty-orn i:nth-child(3){animation-delay:.5s}
.empty-orn i:nth-child(4){animation-delay:.75s}.empty-orn i:nth-child(5){animation-delay:1s}
@keyframes emptyFloat{0%,100%{transform:translateY(0)}50%{transform:translateY(-7px)}}
.empty-slant{align-items:flex-start;text-align:left;padding-left:30px}
.empty-slant h1{font-style:italic;font-weight:900;transform:skewX(-6deg)}
.empty-slant .empty-orn i{border-radius:2px;clip-path:polygon(0 0,100% 0,84% 100%,0 100%)}
.empty-misthand h1{font-weight:500}
.empty-misthand .empty-orn i{background:#fbfbfa;border:5px solid #fff;border-radius:2px;
  transform:rotate(-3deg);box-shadow:0 14px 30px rgba(30,30,34,.22);animation-name:emptyFloat}
.empty-misthand .cta.ghost{background:rgba(255,255,255,.65);color:#191a1e;border:1px solid rgba(25,26,30,.3)}
.empty-rhythm{align-items:flex-start;text-align:left;padding-left:30px}
.empty-rhythm h1{font-weight:900;letter-spacing:.02em}
.empty-rhythm .empty-orn{align-items:flex-end;height:44px}
.empty-rhythm .empty-orn i{width:7px;border-radius:3px;background:#ffb37a;border:none}
.empty-rhythm .empty-orn i:nth-child(1){height:16px}.empty-rhythm .empty-orn i:nth-child(2){height:34px}
.empty-rhythm .empty-orn i:nth-child(3){height:22px}.empty-rhythm .empty-orn i:nth-child(4){height:42px}
.empty-rhythm .empty-orn i:nth-child(5){height:18px}
.empty-free .empty-orn i{border:1.5px dashed rgba(240,166,216,.75);background:transparent;border-radius:4px}

/* ---- p1 斜切舞台：左置斜面布局（墙斜切、卡靠左、标题压卡斜体巨字） ---- */
.pack-slant .wall-grid{transform:skewY(-4deg) scale(1.06);opacity:.34}
.pack-slant .fusion-wall{justify-content:flex-start;padding-left:26px}
.pack-slant .central-wrap{align-items:flex-start;text-align:left}
.pack-slant .central-card{width:min(72vw,300px)}
.pack-slant .central-title{font-size:clamp(42px,12vw,58px);text-align:left;margin-top:-24px;
  position:relative;z-index:3;line-height:1.02}
.pack-slant .hero-artist{text-align:left;letter-spacing:.34em}
.pack-slant .mid-controls,.pack-slant .mid-progress{align-self:flex-start}
.slant-rule{position:absolute;left:-10vw;right:-10vw;top:30%;height:1px;transform:rotate(-7deg);
  background:linear-gradient(90deg,transparent,rgba(255,255,255,.55),transparent);pointer-events:none}

/* ---- p2 雾字跳动：墙退成雾、拍立得相框居中、竖排歌手、衬线手写 ---- */
.pack-misthand .wall-grid{opacity:.15;filter:grayscale(.7) blur(2.5px) brightness(1.15);transform:scale(.97)}
.pack-misthand .central-card{width:min(58vw,240px);border:9px solid #fbfbfa;border-bottom-width:30px;
  box-shadow:0 44px 90px rgba(30,30,34,.34)}
.pack-misthand .central-title{font-size:clamp(30px,8.4vw,40px);margin-top:26px}
.home-vertical{top:6%;right:-6vw}
.mist-lyric{writing-mode:vertical-rl;text-orientation:upright;max-height:52vh;margin:0 auto;
  font-family:var(--serif);font-style:italic;font-size:clamp(30px,8.6vw,42px);line-height:1.5;letter-spacing:.12em}
.mist-ch{display:inline-block;opacity:.4;animation:mistIn .9s var(--ease) both;transition:opacity .35s var(--ease)}
.mist-ch.sung{opacity:1}
.mist-ch.active{opacity:1;animation:mistIn .9s var(--ease) both,lyrPulse .5s ease-in-out infinite alternate}
@keyframes mistIn{from{opacity:0;filter:blur(7px);transform:translateY(-10px)}}
.pack-misthand .stage{align-items:center;text-align:center}
.mist-dim{text-align:center}

/* ---- p3 律动海报：大海报卡+底部胶片墙+律动柱，海报式左下标题 ---- */
.pack-rhythm .wall-grid{inset:auto 0 0 0;height:17%;grid-template-columns:repeat(8,1fr);
  opacity:.5;-webkit-mask-image:linear-gradient(180deg,transparent,#000 55%);
  mask-image:linear-gradient(180deg,transparent,#000 55%)}
.pack-rhythm .fusion-wall{align-items:flex-start;padding-top:2vh}
.pack-rhythm .central-wrap{align-items:flex-start;width:100%}
.pack-rhythm .central-card{width:min(80vw,330px);max-height:40vh;align-self:center}
.pack-rhythm .central-title{font-size:clamp(40px,11.5vw,56px);line-height:1.04;margin-top:20px}
.poster-bars{display:flex;align-items:flex-end;gap:4px;height:30px;margin-bottom:14px}
.poster-bars i{width:5px;height:8px;border-radius:3px;background:#ffb37a;opacity:.85}
.poster-bars.on i{animation:posterBar .72s ease-in-out infinite alternate}
@keyframes posterBar{from{height:6px}to{height:28px}}
.pack-rhythm .poster-bars{align-self:flex-start}
.now-bars{position:absolute;left:8vw;bottom:20vh;margin:0}
.pack-rhythm .lyr-ch{animation:stampIn .5s cubic-bezier(.2,1.4,.3,1) both}
@keyframes stampIn{from{opacity:0;transform:scale(1.45) translateY(8px)}}

/* ---- p4 雾中展柜：取景框四角+倒影+辉光字，墙呈环形让位 ---- */
.pack-free .wall-grid{-webkit-mask-image:radial-gradient(72% 62% at 50% 46%,transparent 42%,#000 78%);
  mask-image:radial-gradient(72% 62% at 50% 46%,transparent 42%,#000 78%);opacity:.55}
/* 展柜倒影已删（3.1.3c）：倒影压进歌名区显怪，且 Chromium 不认 box-reflect:none 覆盖 */
.frame-corners{position:absolute;inset:8% -4%;pointer-events:none;z-index:3}
.frame-corners i{position:absolute;width:22px;height:22px;border:2px solid rgba(240,166,216,.9)}
.frame-corners i:nth-child(1){left:0;top:0;border-right:none;border-bottom:none}
.frame-corners i:nth-child(2){right:0;top:0;border-left:none;border-bottom:none}
.frame-corners i:nth-child(3){left:0;bottom:0;border-right:none;border-top:none}
.frame-corners i:nth-child(4){right:0;bottom:0;border-left:none;border-top:none}
.pack-free .frame-ch{animation:frameGlow 2.8s ease-in-out infinite}
@keyframes frameGlow{0%,100%{text-shadow:2px 0 rgba(255,70,90,.5),-2px 0 rgba(70,160,255,.5),0 0 18px rgba(255,255,255,.25)}
  50%{text-shadow:2px 0 rgba(255,70,90,.75),-2px 0 rgba(70,160,255,.75),0 0 34px rgba(240,166,216,.8)}}
@media (prefers-reduced-motion:reduce){
  .empty-orn i,.poster-bars.on i,.mist-ch,.pack-free .frame-ch,.pack-rhythm .lyr-ch{animation:none!important}
}

/* ===== 3.1.0 播放页浅色封面防发白：背景压暗 + 暗幕加强 + 歌词对比 =====
   病根：舞台态 .bg 只降透明度不降亮度，浅封面糊成一片白雾；暗幕上半部
   仅 .5，歌词正落在最弱处；邻句 --sub(.58)×opacity(.5)≈.29、未唱字 .42，
   白字压白雾必然发淡。修法只作用于播放页（.view-now），主页氛围不动：
   深色三套把封面氛围压到 brightness .5 上下并叠双层暗幕（歌词区径向最深）；
   雾字套保留浅底身份，改为压低封面亮度/透明度 + 幕面更实更匀，墨字加深。
   歌词统一加深色投影作描边，未唱字/邻句/译文不透明度整体上调一档。 */
/* 背景压暗：深色套 */
.view-now .bg{opacity:.26;filter:blur(24px) saturate(.92) brightness(.5) contrast(1.06)}
.pack-slant.view-now .bg{opacity:.22;filter:blur(24px) saturate(.85) brightness(.44) contrast(1.06)}
.pack-rhythm.view-now .bg{opacity:.3;filter:blur(24px) saturate(1.05) brightness(.48) contrast(1.05)}
.pack-free.view-now .bg{opacity:.26;filter:blur(24px) saturate(.95) brightness(.5) contrast(1.06)}
/* 暗幕加强：径向罩住歌词区 + 纵向渐变兜底，顶部不再只有 .5 */
.view-now .bg-veil{background:
  radial-gradient(125% 72% at 50% 42%,rgba(4,6,10,.8),rgba(4,6,10,.58) 56%,rgba(4,6,10,.86) 100%),
  linear-gradient(180deg,rgba(6,8,13,.74),rgba(6,8,13,.88) 56%,rgba(5,7,11,.97))}
.pack-slant.view-now .bg-veil{background:
  radial-gradient(125% 72% at 50% 42%,rgba(3,4,7,.84),rgba(3,4,7,.64) 56%,rgba(3,4,7,.9) 100%),
  linear-gradient(180deg,rgba(4,5,8,.8),rgba(4,5,8,.93) 60%,#040507)}
.pack-rhythm.view-now .bg-veil{background:
  radial-gradient(125% 72% at 50% 42%,rgba(10,6,3,.8),rgba(10,6,3,.6) 56%,rgba(8,5,2,.88) 100%),
  linear-gradient(180deg,rgba(16,9,4,.76),rgba(10,6,3,.92) 62%,rgba(7,4,2,.98))}
/* 雾字套：浅底不翻黑，但封面不再提亮发白，幕面压实压匀 */
.pack-misthand.view-now .bg{opacity:.4;filter:grayscale(.55) blur(24px) brightness(.86) saturate(.72)}
.pack-misthand.view-now .bg-veil{background:
  radial-gradient(125% 72% at 50% 42%,rgba(226,227,223,.88),rgba(222,223,219,.8) 56%,rgba(214,215,211,.92) 100%),
  linear-gradient(180deg,rgba(232,233,230,.9),rgba(224,225,221,.94) 58%,rgba(216,217,213,.98))}
/* 歌词对比：当前句纯白 + 深投影描边（辉光保留但压到投影之后） */
.view-now .stage-current,.view-now .frame-current{color:#fff;
  text-shadow:0 3px 18px rgba(0,0,0,.78),0 12px 44px rgba(0,0,0,.6),0 0 26px rgba(240,166,216,.35)}
.pack-rhythm.view-now .stage-current{text-shadow:0 3px 18px rgba(0,0,0,.8),0 12px 44px rgba(0,0,0,.62),0 0 26px rgba(255,179,122,.4)}
.view-now .lyr-ch{opacity:.68}
.view-now .lyr-ch.sung{opacity:1}
.view-now .lyr-ch.active{opacity:1;text-shadow:0 3px 16px rgba(0,0,0,.75),0 0 24px var(--accent)}
.view-now .split-token{color:rgba(255,255,255,.74);text-shadow:0 3px 18px rgba(0,0,0,.78)}
.view-now .split-token.key{color:#fff;text-shadow:0 3px 20px rgba(0,0,0,.8),0 0 38px rgba(255,255,255,.45)}
.view-now .frame-ch{color:#fff}
/* 取景框辉光动画会覆盖静态投影，同步把深投影写进关键帧 */
@keyframes frameGlow{0%,100%{text-shadow:2px 0 rgba(255,70,90,.5),-2px 0 rgba(70,160,255,.5),0 3px 18px rgba(0,0,0,.78),0 0 18px rgba(255,255,255,.22)}
  50%{text-shadow:2px 0 rgba(255,70,90,.75),-2px 0 rgba(70,160,255,.75),0 3px 18px rgba(0,0,0,.78),0 0 34px rgba(240,166,216,.7)}}
/* 静止呼吸同样保留深投影，不再只剩白辉光 */
@keyframes focus-breathe-290{0%,100%{text-shadow:0 3px 18px rgba(0,0,0,.78),0 10px 44px rgba(0,0,0,.58)}
  50%{text-shadow:0 3px 18px rgba(0,0,0,.78),0 10px 58px rgba(0,0,0,.5),0 0 30px rgba(255,255,255,.28)}}
/* 邻句/译文/无歌词：去掉模糊与双重淡化，有效对比约翻倍；静止时仍退场 */
.view-now .stage-dim{color:rgba(244,246,250,.86);opacity:.8;filter:none;
  text-shadow:0 2px 16px rgba(0,0,0,.78)}
.view-now.chrome-idle .stage-dim{opacity:.24!important;filter:blur(2px)}
.view-now .stage-trans,.view-now .stage-nolyric{color:rgba(244,246,250,.82);
  text-shadow:0 2px 14px rgba(0,0,0,.78)}
/* 雾字套歌词：墨色加深、未唱字不再 .4、投影改浅色托底 */
.pack-misthand.view-now .stage-current,.pack-misthand.view-now .mist-lyric{color:#111318;
  text-shadow:0 2px 16px rgba(255,255,255,.6)}
.pack-misthand.view-now .mist-ch{opacity:.64}
.pack-misthand.view-now .mist-ch.sung,.pack-misthand.view-now .mist-ch.active{opacity:1;color:#111318}
.pack-misthand.view-now .stage-dim,.pack-misthand.view-now .stage-trans,
.pack-misthand.view-now .stage-nolyric{color:rgba(17,19,24,.8);opacity:.92;
  text-shadow:0 1px 12px rgba(255,255,255,.55)}
.pack-misthand.view-now.chrome-idle .stage-dim{opacity:.3!important}
.pack-misthand.view-now .mist-vertical{color:rgba(17,19,24,.72)}
/* 播放页顶部/胶囊在浅封面上同样压实，避免控件发白 */
.view-now .pack-name{color:rgba(244,246,250,.85);text-shadow:0 2px 12px rgba(0,0,0,.7)}
.pack-misthand.view-now .pack-name{color:rgba(17,19,24,.78);text-shadow:none}
.view-now .capsule{background:rgba(12,15,21,.68)}
.pack-misthand.view-now .capsule{background:rgba(255,255,255,.72)}
.view-now .progress-anchor{background:rgba(255,255,255,.28)}
.pack-misthand.view-now .progress-anchor{background:rgba(17,19,24,.22)}
.pack-misthand.view-now .progress-anchor i{background:rgba(17,19,24,.85)}


/* ===== 3.1.0 实测修：主页四套真形态 + 播放页沉浸 =====
   主页病根：四套共用「封面墙+中央卡」同一 DOM，只改 clip/透明度/颜色，
   切套像换色。本轮模板已拆成四种结构，此处给每种自己的版式几何：
   slant 对角带 / misthand 拍立得横线本 / rhythm 海报胶片 / free 展柜。
   播放页按沉浸结论：歌词占大半屏、逐字律动、封面溶解压暗、控件退成
   小胶囊且静止全淡出只剩进度细线。 */
.fusion-wall{padding:2px 0 4px}
.slant-home,.mist-home,.rhythm-home{position:relative;z-index:2;width:100%;height:100%;
  display:flex;flex-direction:column;animation:heroIn .55s var(--ease)}
.home-slant,.home-misthand,.home-rhythm{align-items:stretch;justify-content:flex-start}
.fusion-wall.expanding .slant-home,.fusion-wall.expanding .mist-home,
.fusion-wall.expanding .rhythm-home{opacity:0;transform:scale(1.04);filter:blur(8px);
  transition:opacity .44s ease,transform .52s cubic-bezier(.22,1,.36,1)}

/* --- slant：巨字压顶 + 对角封面带 + 编号索引 --- */
.slant-home{padding:1vh 0 0 26px;justify-content:center;gap:0}
.slant-kicker{margin:0;font-family:ui-monospace,Menlo,monospace;font-size:11px;
  letter-spacing:.34em;color:var(--sub)}
.slant-bigtitle{margin:10px 18px 0 0;font-size:clamp(42px,12.5vw,60px);line-height:1.04;
  font-weight:900;font-style:italic;letter-spacing:-.01em;transform:skewX(-6deg);
  transform-origin:left bottom;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;
  overflow:hidden;text-shadow:0 14px 44px rgba(0,0,0,.7);animation:central-in-300 .52s cubic-bezier(.22,1,.36,1) both}
.slant-artist{margin:12px 0 0;font-size:13px;letter-spacing:.36em;color:var(--sub)}
.slant-band{position:relative;margin:22px 0 0 -26px;width:calc(100% + 26px);height:29vh;min-height:180px;
  clip-path:polygon(0 9%,100% 0,100% 91%,0 100%);overflow:hidden;cursor:pointer;
  background:linear-gradient(155deg,#46557c,#1d2a4d)}
.slant-band .cover-fill{filter:brightness(1.1) saturate(1.08);transform:scale(1.06)}
.slant-band:active{opacity:.92}
.slant-band-play{position:absolute;right:30px;bottom:26px;width:52px;height:52px;border-radius:50%;
  display:grid;place-items:center;background:rgba(255,255,255,.94);color:#111;font-size:17px;
  box-shadow:0 14px 36px rgba(0,0,0,.5)}
.slant-lyric{margin-top:16px}
.slant-index{display:flex;gap:8px;overflow-x:auto;padding:18px 18px 6px 2px;scrollbar-width:none;
  -webkit-overflow-scrolling:touch}
.slant-index::-webkit-scrollbar{display:none}
.slant-index button{flex:none;display:flex;align-items:baseline;gap:8px;max-width:62vw;
  padding:10px 16px 10px 12px;transform:skewX(-10deg);border:1px solid rgba(255,255,255,.3);
  color:rgba(244,246,250,.78);background:rgba(10,13,18,.4);backdrop-filter:blur(10px)}
.slant-index button i{font-family:ui-monospace,Menlo,monospace;font-style:normal;font-size:11px;opacity:.65}
.slant-index button span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-weight:700;font-size:14px}
.slant-index button.on{background:#fff;color:#111;border-color:#fff}
.slant-home .mid-controls{margin-top:14px}

/* --- misthand：拍立得偏置 + 竖排歌手 + 横线本 --- */
.mist-home{padding:0 26px;justify-content:center;align-items:flex-start}
.mist-home .home-vertical{top:2%;right:8px}
.mist-polaroid{width:min(56vw,228px);background:#fbfbfa;padding:10px 10px 0;transform:rotate(-2.5deg);
  box-shadow:0 40px 84px rgba(30,30,34,.32);cursor:pointer;animation:central-in-300 .52s cubic-bezier(.22,1,.36,1) both}
.mist-polaroid:active{transform:rotate(-2.5deg) scale(.98)}
.mist-photo{position:relative;display:block;width:100%;aspect-ratio:1;overflow:hidden;
  background:linear-gradient(150deg,#eef0ee,#aebbb8)}
.mist-photo .cover-fill{filter:grayscale(.28) brightness(1.04)}
.mist-caption{display:block;padding:13px 4px 15px;text-align:center;font-family:var(--serif);
  font-size:19px;color:#26272c;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mist-handline{margin:20px 0 0;font-family:var(--serif);font-style:italic;font-size:16.5px;
  color:rgba(25,26,30,.72);max-width:82vw;line-height:1.6}
.mist-lines{width:min(86vw,360px);margin-top:14px;display:flex;flex-direction:column}
.mist-lines button{display:flex;align-items:baseline;gap:10px;padding:11px 2px;text-align:left;
  border-bottom:1px dotted rgba(25,26,30,.34);color:rgba(25,26,30,.78);font-family:var(--serif)}
.mist-lines button span{font-size:16px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:52vw}
.mist-lines button i{flex:1}
.mist-lines button small{font-size:12px;color:rgba(25,26,30,.5);white-space:nowrap}
.mist-lines button.on{color:#111318}
.mist-lines button.on span{font-weight:700}
.mist-home .mid-controls{margin-top:18px}

/* --- rhythm：整幅海报 + 胶片条 --- */
.rhythm-home{padding:0 20px;justify-content:center;align-items:center}
.poster{position:relative;width:min(88vw,352px);height:52vh;min-height:330px;overflow:hidden;
  border-radius:6px;cursor:pointer;background:linear-gradient(155deg,#8a5636,#2a160b);
  box-shadow:0 44px 100px rgba(0,0,0,.78),0 0 0 1px rgba(255,255,255,.24);
  animation:central-in-300 .52s cubic-bezier(.22,1,.36,1) both}
.poster:active{transform:scale(.99)}
.poster .cover-fill{filter:brightness(1.08) saturate(1.14)}
.poster::after{content:'';position:absolute;inset:0;
  background:linear-gradient(180deg,rgba(0,0,0,.18),transparent 34%,transparent 52%,rgba(5,3,2,.82))}
.poster .poster-bars{position:absolute;z-index:2;left:18px;top:16px;margin:0}
.poster-meta{position:absolute;z-index:2;left:20px;right:20px;bottom:18px;display:flex;
  flex-direction:column;gap:6px;color:#fff;text-align:left}
.poster-meta b{font-size:clamp(30px,9vw,42px);line-height:1.08;font-weight:900;
  display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;
  text-shadow:0 8px 34px rgba(0,0,0,.75)}
.poster-meta small{font-size:13px;letter-spacing:.26em;color:rgba(255,255,255,.82)}
.poster-no{position:absolute;z-index:2;right:18px;top:16px;font-family:ui-monospace,Menlo,monospace;
  font-size:11px;letter-spacing:.3em;color:rgba(255,255,255,.85);text-shadow:0 2px 12px rgba(0,0,0,.7)}
.filmstrip{display:flex;gap:8px;width:100%;overflow-x:auto;padding:16px 2px 4px;scrollbar-width:none;
  -webkit-overflow-scrolling:touch}
.filmstrip::-webkit-scrollbar{display:none}
.filmstrip button{position:relative;flex:none;width:56px;height:56px;border-radius:5px;overflow:hidden;
  background:linear-gradient(155deg,#5c4632,#241408);opacity:.62;filter:saturate(.85);
  transition:opacity .35s var(--ease),transform .35s var(--ease)}
.filmstrip button b{display:grid;place-items:center;height:100%;font-family:var(--serif);
  color:rgba(255,255,255,.9);font-size:20px}
.filmstrip button.on{opacity:1;filter:none;transform:translateY(-3px);
  box-shadow:0 0 0 2px #ffb37a,0 12px 28px rgba(0,0,0,.55)}
.rhythm-home .mid-controls{margin-top:12px}
.rhythm-home .mid-lyric{margin-top:14px}

/* --- free：展柜居中（环墙已在模板内） --- */
.home-free{justify-content:center}
.home-free .central-card{width:min(64vw,268px)}

/* --- 播放页沉浸：歌词占大半屏、封面溶解、控件退小胶囊 --- */
.now{padding-bottom:calc(env(safe-area-inset-bottom) + 132px)}
.now .stage{padding-top:calc(env(safe-area-inset-top) + 66px);gap:22px;justify-content:center}
.now-glow{position:absolute;left:50%;top:44%;width:92vw;height:92vw;max-width:460px;max-height:460px;
  transform:translate(-50%,-50%);border-radius:50%;background-size:cover;background-position:center;
  filter:blur(24px) saturate(1.2) brightness(.72);opacity:.34;pointer-events:none}
.pack-misthand .now-glow{opacity:.22;filter:blur(24px) grayscale(.4) brightness(1.02)}
.view-now .stage-current{font-size:clamp(56px,17vw,88px);line-height:1.28}
.view-now .stage-dim{font-size:15px;opacity:.66}
.view-now .frame-current{gap:2px}
.view-now .frame-ch{border:none;padding:0 1px;font-size:clamp(56px,17vw,88px);line-height:1.28;
  opacity:.62;animation:lyrSpringSoft .56s cubic-bezier(.34,1.56,.64,1) both}
.view-now .frame-ch.sung{opacity:1}
.view-now .frame-ch.active{opacity:1;color:var(--accent)}
.pack-slant.view-now .stage{align-items:flex-start}
.pack-slant.view-now .split{gap:4px 12px}
.pack-slant.view-now .split-token{font-size:clamp(36px,10.5vw,52px)}
.pack-slant.view-now .split-token.key{font-size:clamp(76px,23vw,116px)}
.pack-rhythm.view-now .stage-current{font-size:clamp(58px,17.5vw,92px)}
.pack-misthand.view-now .mist-lyric{font-size:clamp(48px,14vw,72px);max-height:68vh}
/* 胶囊收小：两行紧凑排，歌词区让出空间 */
.capsule.tall{padding:11px 18px 10px;gap:3px;border-radius:26px}
.capsule-now-title{font-size:14.5px}
.seek-row{font-size:10.5px}
.seek{height:18px}
.capsule-btns{gap:38px;font-size:19px}
.capsule-play.big{width:52px;height:52px;font-size:16px}
.mode-btn{padding:4px 10px;font-size:11.5px}
/* 静止沉浸：顶栏与胶囊全淡出（触摸任意处唤回），只剩歌词+进度细线 */
.now-top{transition:opacity .62s var(--ease),transform .62s var(--ease)}
.chrome-idle .now-top{opacity:0;pointer-events:none;transform:translateY(-8px)}
@media (prefers-reduced-motion:reduce){
  .slant-bigtitle,.mist-polaroid,.poster{animation:none!important}
  .fusion-wall.expanding .slant-home,.fusion-wall.expanding .mist-home,
  .fusion-wall.expanding .rhythm-home{transition:none!important}
}


/* 3.1.0 截图验收修正：取景框贴中央卡、free 歌词居中、辉光更透气 */
.home-free .frame-corners{inset:38px -10px auto;height:min(64vw,268px)}
.pack-free.view-now .stage{align-items:center;text-align:center}
.pack-free.view-now .frame-current{justify-content:center}
.pack-free.view-now .stage-dim,.pack-free.view-now .stage-trans{text-align:center}
.now-glow{opacity:.42;filter:blur(24px) saturate(1.25) brightness(.88)}
.mist-home .home-vertical{top:7%}

/* ===== 3.1 手机同步大变化：全屏 / 运镜巨字 / 四套真形态 / 控制舱 ===== */
/* 全屏无黑边：app 钉满物理屏，背景视差铺满，安全区只避让控件 */
.app{position:fixed;inset:0;height:100%;height:100dvh;width:100%}
.bg{transform:translate(var(--bg-x,0),var(--bg-y,0)) scale(1.06);will-change:transform}
.home,.now{height:100%}
/* 播放页重排：顶栏→曲目条→歌词舞台→控制舱，歌词占中段大半屏 */
.now{padding-bottom:calc(env(safe-area-inset-bottom) + 196px)}
.now-top{padding-top:calc(env(safe-area-inset-top) + 14px)}
.now-meta{position:relative;z-index:6;display:flex;align-items:center;gap:12px;
  padding:10px 22px 0;transition:opacity .62s var(--ease),transform .62s var(--ease)}
.now-meta-cover{width:46px;height:46px;border-radius:50%;flex:none;background-size:cover;background-position:center;
  background-color:#2c3a5e;box-shadow:inset 0 0 0 2px rgba(255,255,255,.25),0 10px 26px rgba(0,0,0,.45)}
.now-meta-cover.spin{animation:spin 12s linear infinite}
.now-meta-text{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.now-meta-text b{font-size:16px;font-weight:750;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.now-meta-text small{font-size:12.5px;color:var(--sub);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.chrome-idle .now-meta{opacity:0;pointer-events:none;transform:translateY(-8px)}
.now .stage{padding-top:8px;gap:18px;justify-content:center;min-height:0}
/* 运镜层 */
.lyric-camera{transform:translate(var(--cam-x,0),var(--cam-y,0)) scale(var(--cam-s,1)) rotate(var(--cam-r,0deg));
  will-change:transform;transform-origin:50% 55%}
/* 逐字连续点亮：--line-p(行进度)×--n−--i = 该字唱到的程度，calc 夹取；
   当前字靠 max(x,-x) 的峰值函数放大上浮，不依赖 4Hz 的 active 类跳格 */
.cam-ch{--cp:clamp(0,calc(var(--line-p,0)*var(--n,1) - var(--i,0)),1);
  --peak:calc(1 - clamp(0,max(calc(var(--cp) - .5),calc(.5 - var(--cp)))*2,1));
  opacity:calc(.5 + .5*var(--cp))!important}
.view-now .lyr-ch.cam-ch,.view-now .frame-ch.cam-ch,.view-now .mist-ch.cam-ch{
  transform:translateY(calc(var(--peak)*-9px)) scale(calc(1 + var(--peak)*.13))}
.view-now .split-token.cam-ch{transform:rotate(var(--rot,0deg)) translateY(calc(var(--ty,0px) + var(--peak)*-10px)) scale(calc(1 + var(--peak)*.1))}
/* 巨字：字号随句长自适应（--lyr-size），四套排布真不同 */
.view-now .frame-current{font-size:var(--lyr-size,17vw);justify-content:center;text-align:center}
.view-now .frame-ch{font-size:var(--lyr-size,17vw);line-height:1.24}
.pack-free.view-now .stage{align-items:center}
.rhythm-lyric{display:flex;flex-wrap:wrap;align-items:baseline;text-align:left;
  font-size:var(--lyr-size,17vw);font-weight:900;line-height:1.16;letter-spacing:-.01em;
  text-shadow:0 4px 22px rgba(0,0,0,.8),0 0 34px rgba(255,179,122,.35)}
.pack-rhythm.view-now .stage{align-items:flex-start;text-align:left}
.pack-rhythm.view-now .stage-dim{text-align:left}
.rhythm-lyric .lyr-ch.active{color:#ffb37a;outline:none}
.pack-slant.view-now .split-token{font-size:calc(var(--lyr-size,17vw)*.62)}
.pack-slant.view-now .split-token.key{font-size:calc(var(--lyr-size,17vw)*1.45)}
.pack-misthand.view-now .mist-lyric{font-size:calc(var(--lyr-size,17vw)*.92);max-height:62dvh}
.view-now .stage-dim{font-size:14.5px;min-height:22px}
/* 控制舱：贴底全宽玻璃舱（不再悬浮留黑缝），含进度/切歌/分离滑杆 */
.capsule.tall{left:0;right:0;bottom:0;border-radius:30px 30px 0 0;border-left:none;border-right:none;border-bottom:none;
  padding:14px 22px calc(env(safe-area-inset-bottom) + 14px);gap:6px}
.deck-stem{display:flex;align-items:center;gap:10px;padding-top:4px}
.deck-stem-label{font-size:12px;letter-spacing:.18em;color:var(--sub);padding:6px 2px;flex:none}
.deck-stem-val{font-size:12px;color:var(--ink);border:1px solid rgba(128,136,150,.45);
  border-radius:999px;padding:5px 11px;flex:none;min-width:64px}
.deck-stem .stem-seek{flex:1;height:26px}
.chrome-idle .capsule.tall{opacity:0;pointer-events:none;transform:translateY(18px)}
.capsule{transition:opacity .62s var(--ease),transform .62s var(--ease),background .6s var(--ease)}
@media (prefers-reduced-motion:reduce){
  .lyric-camera{transform:none!important}
  .view-now .cam-ch{transform:none!important}
  .now-meta-cover.spin{animation:none!important}
}

/* ===== 视频要点融入：版式轮换 / 多层景深 / 辉光色差 / HUD / 粒子 ===== */
/* 逐字变换 = 版式变量(--vx/--vy/--vr/--vs) × 唱到峰值放大，叠加不打架 */
.view-now .lyr-ch.cam-ch,.view-now .frame-ch.cam-ch,.view-now .mist-ch.cam-ch{
  transform:translate(var(--vx,0),calc(var(--vy,0px) + var(--peak)*-9px))
    rotate(var(--vr,0deg)) scale(calc(var(--vs,1)*(1 + var(--peak)*.13)))}
.view-now .split-token.cam-ch{
  transform:rotate(calc(var(--rot,0deg) + var(--vr,0deg)))
    translate(var(--vx,0),calc(var(--ty,0px) + var(--vy,0px) + var(--peak)*-10px))
    scale(calc(var(--vs,1)*(1 + var(--peak)*.1)))}
/* 辉光色差：红/青错位随唱到程度增强 */
.view-now .cam-ch{text-shadow:
  calc(var(--peak)*3px) 0 rgba(255,64,96,.55),
  calc(var(--peak)*-3px) 0 rgba(64,196,255,.55),
  0 3px 18px rgba(0,0,0,.78),0 0 calc(10px + var(--peak)*26px) var(--accent)}
.pack-misthand.view-now .cam-ch{text-shadow:
  calc(var(--peak)*2px) 0 rgba(255,64,96,.35),
  calc(var(--peak)*-2px) 0 rgba(64,160,255,.35),
  0 2px 16px rgba(255,255,255,.6)}
/* 版式轮换容器形态 */
.variant-stack .frame-current,.variant-stack .rhythm-lyric{max-width:66vw;margin:0 auto}
.pack-rhythm .variant-stack .rhythm-lyric{margin:0}
.variant-vertical .frame-current,.variant-vertical .rhythm-lyric,.variant-vertical .split{
  writing-mode:vertical-rl;text-orientation:upright;max-height:58dvh;margin:0 auto;flex-wrap:wrap}
.variant-vertical .frame-ch,.variant-vertical .rhythm-lyric .lyr-ch{line-height:1.3}
.pack-misthand .variant-arc .mist-lyric,.pack-misthand .variant-scatter .mist-lyric,
.pack-misthand .variant-stack .mist-lyric{writing-mode:horizontal-tb;max-height:none;text-align:center}
.variant-arc{padding-top:.5em}
.variant-scatter{padding:.35em 0}
/* 景深：邻句退远（小+糊+淡），回声层放大模糊反向视差，粒子在最前 */
.view-now .stage-dim{transform:scale(.96);filter:blur(1.6px);opacity:.5}
.chrome-idle .stage-dim{opacity:.16!important}
.lyric-echo{position:absolute;left:50%;top:46%;width:110vw;margin:0;z-index:0;pointer-events:none;
  transform:translate(calc(-50% + var(--cam-x,0px)*-.55),calc(-50% + var(--cam-y,0px)*-.55)) scale(1.18);
  font-size:calc(var(--lyr-size,17vw)*1.25);font-weight:900;line-height:1.25;text-align:center;
  color:transparent;-webkit-text-stroke:1px rgba(255,255,255,.16);
  text-shadow:6px 0 rgba(255,64,96,.14),-6px 0 rgba(64,196,255,.14);
  filter:blur(3px);opacity:.55;animation:lineIn .8s var(--ease) both}
.pack-misthand .lyric-echo{-webkit-text-stroke:1px rgba(17,19,24,.18);
  text-shadow:5px 0 rgba(255,64,96,.1),-5px 0 rgba(64,160,255,.1)}
.now .stage>*{position:relative;z-index:1}
.now .stage>.lyric-echo,.now .stage>.particles,.now .stage>.hud,.now .stage>.now-glow,.now .stage>.slant-rule,.now .stage>.rhythm-bar,.now .stage>.now-bars,.now .stage>.mist-vertical{position:absolute}
.particles{inset:0;z-index:3;pointer-events:none;overflow:hidden}
.particles i{position:absolute;border-radius:50%;background:var(--accent);
  box-shadow:0 0 8px var(--accent);animation:particleDrift 7s ease-in-out infinite alternate;
  animation-play-state:paused}
.particles.on i{animation-play-state:running}
@keyframes particleDrift{from{transform:translate(0,10px)}to{transform:translate(14px,-26px)}}
/* HUD 取景框 */
.hud{inset:6px 10px;z-index:4;pointer-events:none;font-family:ui-monospace,Menlo,monospace;
  font-size:10px;letter-spacing:.22em;color:rgba(244,246,250,.62);
  transition:opacity .62s var(--ease)}
.pack-misthand .hud{color:rgba(17,19,24,.55)}
.chrome-idle .hud{opacity:.22}
.hud-corner{position:absolute;width:18px;height:18px;border:1.5px solid currentColor;opacity:.7}
.hud-corner.tl{left:0;top:0;border-right:none;border-bottom:none}
.hud-corner.tr{right:0;top:0;border-left:none;border-bottom:none}
.hud-corner.bl{left:0;bottom:0;border-right:none;border-top:none}
.hud-corner.br{right:0;bottom:0;border-left:none;border-top:none}
.hud-tl{position:absolute;left:26px;top:2px}.hud-tr{position:absolute;right:26px;top:2px}
.hud-bl{position:absolute;left:26px;bottom:2px}.hud-br{position:absolute;right:26px;bottom:2px}
@media (prefers-reduced-motion:reduce){
  .particles i{animation:none!important}
  .lyric-echo{animation:none!important}
}


/* ===== 3.1 第二轮：运镜性能 + 四套签名层 ===== */
/* 入场动画 fill 改 backwards：旧 both 的 100% transform 永久覆盖
   cam-ch 的版式/峰值 transform，逐字运镜其实一直没生效（只剩整句镜头） */
.app .cam-ch{animation-fill-mode:backwards!important;will-change:auto}
.app .cam-ch.active{animation:lyrSpringSoft .56s cubic-bezier(.34,1.56,.64,1) backwards}
/* 逐字 text-shadow 不再随 --peak 逐帧 calc：每字每帧重绘阴影是 GPU 大头，
   峰值感由 transform/opacity 承担，阴影静态 */
.view-now .cam-ch{text-shadow:2px 0 rgba(255,64,96,.35),-2px 0 rgba(64,196,255,.35),0 3px 18px rgba(0,0,0,.78),0 0 18px var(--accent)}
.pack-misthand.view-now .cam-ch{text-shadow:0 2px 16px rgba(255,255,255,.6)}
/* 全屏模糊降档：bg 72→46px 且只在播放页合成层化；辉光 92vw/58px→80vw/38px */
.bg{transition:opacity .9s var(--ease);will-change:auto}
.view-now .bg{will-change:transform;filter:blur(24px) saturate(1.05) brightness(.52) contrast(1.05)}
.pack-slant.view-now .bg{filter:blur(24px) saturate(.9) brightness(.46) contrast(1.05)}
.pack-rhythm.view-now .bg{filter:blur(24px) saturate(1.05) brightness(.5) contrast(1.04)}
.pack-misthand.view-now .bg{filter:grayscale(.55) blur(24px) brightness(.88) saturate(.72)}
.now-glow{width:80vw;height:80vw;filter:blur(24px) saturate(1.2) brightness(.85)}
.pack-misthand .now-glow{filter:blur(24px) grayscale(.4) brightness(1.02)}
/* 回声/邻句去 filter：transform 视差时不再整层重栅格化 */
.lyric-echo{filter:none;text-shadow:none;opacity:.42;will-change:transform}
.view-now .stage-dim,.chrome-idle .stage-dim{filter:none!important}
.particles i{box-shadow:none}
/* 玻璃舱 backdrop 降档（运镜在其后移动时逐帧重模糊），面板本就近不透明直接去掉 */
.capsule{backdrop-filter:blur(14px) saturate(1.3);-webkit-backdrop-filter:blur(14px) saturate(1.3);background:rgba(16,20,28,.68)}
.sheet{backdrop-filter:none;-webkit-backdrop-filter:none}
.edge-glow{box-shadow:inset 0 0 28px 4px var(--accent)}
/* 四套签名层：不再四套同挂 HUD+粒子+回声（同脸+白烧 GPU），
   slant=斜切回声 / misthand=竖排+描边回声 / rhythm=律动柱 / free=取景框 HUD+粒子 */
.pack-slant .particles,.pack-slant .hud{display:none}
.pack-misthand .particles,.pack-misthand .hud{display:none}
.pack-rhythm .particles,.pack-rhythm .hud,.pack-rhythm .lyric-echo{display:none}
@media (prefers-reduced-motion:reduce){.lyric-echo{will-change:auto}}


/* ===== 5 视频要点（同桌面）：单色溶解竖排巨字 / 3D倾斜卡 / 流体手写取景框 /
   光柱竖排辉光 / 云雾手写 —— 分别落到竖排版式与四套签名，不新增第五套 ===== */
/* 1 单色溶解竖排巨字：竖排版式去彩、上下渐隐溶解（mask 静态，不逐帧重绘） */
.variant-vertical .frame-current,.variant-vertical .rhythm-lyric,.variant-vertical .split,
.pack-misthand .variant-vertical .mist-lyric{
  -webkit-mask-image:linear-gradient(180deg,transparent,#000 18%,#000 82%,transparent);
  mask-image:linear-gradient(180deg,transparent,#000 18%,#000 82%,transparent)}
.pack-free .variant-vertical .cam-ch,.pack-rhythm .variant-vertical .cam-ch{color:#f2f4f8;text-shadow:0 3px 18px rgba(0,0,0,.8),0 0 22px rgba(255,255,255,.35)}
.pack-misthand .variant-vertical .cam-ch{color:#23262b;text-shadow:0 2px 14px rgba(255,255,255,.55)}
/* 2 3D 倾斜卡（slant）：歌词层成卡面，运镜带 perspective 倾斜（JS），卡面静态投影 */
.pack-slant .lyric-camera{background:linear-gradient(155deg,rgba(255,255,255,.09),rgba(255,255,255,.02) 55%,rgba(0,0,0,.18));
  border:1px solid rgba(255,255,255,.16);border-radius:22px;padding:26px 22px;
  box-shadow:0 42px 90px rgba(0,0,0,.62),inset 0 1px 0 rgba(255,255,255,.14)}
/* 3 流体手写取景框（free）：HUD 四角流体圆角缓慢形变 + 衬线手写感巨字 */
.pack-free .hud-corner{border-radius:14px 3px 14px 3px;animation:fluidCorner 5.5s ease-in-out infinite alternate}
@keyframes fluidCorner{from{border-radius:14px 3px 14px 3px}to{border-radius:3px 16px 3px 16px}}
.pack-free.view-now .frame-ch{font-family:var(--serif);font-style:italic;font-weight:600}
/* 4 光柱竖排辉光（rhythm）：右侧竖直光柱 + 竖排歌手辉光，替代旧横线 */
.pack-rhythm .rhythm-bar{left:auto;right:7vw;top:12%;bottom:12%;width:3px;height:auto;border-radius:99px;
  background:linear-gradient(180deg,transparent,rgba(255,179,122,.95) 30%,rgba(255,255,255,.95) 50%,rgba(255,179,122,.95) 70%,transparent);
  box-shadow:0 0 22px 4px rgba(255,179,122,.55),0 0 64px 12px rgba(255,140,80,.28)}
.pack-rhythm .mist-vertical{display:none}
/* 5 云雾手写（misthand）：云雾渐变底 + 手写衬线斜体，字影如雾里洇开 */
.pack-misthand .now .stage{background:
  radial-gradient(90% 42% at 18% 22%,rgba(255,255,255,.75),transparent 70%),
  radial-gradient(80% 38% at 84% 68%,rgba(255,255,255,.55),transparent 70%),
  radial-gradient(70% 30% at 55% 88%,rgba(210,214,212,.5),transparent 70%)}
.pack-misthand.view-now .mist-ch{font-family:var(--serif);font-style:italic;font-weight:500;
  text-shadow:0 2px 18px rgba(255,255,255,.85),0 0 34px rgba(255,255,255,.5)}
@media (prefers-reduced-motion:reduce){.pack-free .hud-corner{animation:none!important}}

/* ===== 统一 now 布局 + 防溢出 + 四套形态拉开（覆盖上方历轮叠写） =====
   病根：now 顶栏/曲目条/舞台/控制舱各轮 padding 互相覆盖，舞台无裁剪盒，
   巨字只按 vw 定尺寸，运镜/散点版式把字推出屏外压住胶囊；主页视觉区
   写死 vh 高度，小屏顶到提示行与胶囊下。以下为唯一权威布局：
   now = 顶栏(auto) + 曲目条(auto) + 舞台(flex:1,min-height:0,裁剪) +
   底部预留控制舱高度；四套只在舞台内换形态，骨架与占位完全一致，
   点歌/展开/上滑/胶囊进入落点相同，不再跳版。 */
.now{--deck-reserve:calc(env(safe-area-inset-bottom) + 156px);
  display:flex;flex-direction:column;height:100%;min-height:0;
  padding-bottom:var(--deck-reserve);overflow:clip}
.home{display:flex;flex-direction:column;height:100%;min-height:0;overflow:clip}
.toprow,.now-top{flex:none;min-height:48px;box-sizing:border-box;
  padding:calc(env(safe-area-inset-top) + 14px) 20px 0}
.pack-name{max-width:42vw;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.now-back{flex:none}
.now-meta{flex:none;min-width:0;padding:8px 20px 0}
.now .stage{flex:1 1 auto;min-height:0;overflow:hidden;overflow:clip;
  padding:10px clamp(20px,8vw,36px) 6px;gap:clamp(12px,2.2dvh,22px);
  justify-content:center;isolation:isolate}
.now .stage>*{min-width:0;max-width:100%}
.lyric-camera{flex:0 1 auto;min-height:0;max-height:100%;width:100%;
  display:flex;align-items:center;justify-content:center;box-sizing:border-box}
.split,.mist-lyric,.rhythm-lyric,.frame-current{
  max-width:100%;max-height:100%;overflow-wrap:anywhere;word-break:break-word}
.variant-vertical .frame-current,.variant-vertical .rhythm-lyric,.variant-vertical .split{max-height:46dvh;max-width:88vw}
.stage-dim,.stage-trans,.stage-nolyric{flex:none;width:100%;max-width:100%;
  min-height:1.55em;max-height:3.1em;overflow:hidden;overflow-wrap:anywhere;
  display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.view-now .stage-dim{transform:none}
.stage-trans{min-height:0}
.lyric-echo{width:min(110vw,560px)}
.hud{inset:8px 12px}
.capsule{max-width:calc(100vw - 32px);box-sizing:border-box}
.capsule.tall{left:0;right:0;max-width:none}
.seek-row,.deck-stem{min-width:0}
.seek{min-width:0}
.seek-row>span,.deck-stem-label,.deck-stem-val{flex:none}
.capsule-btns{gap:clamp(24px,10vw,44px)}

/* 主页：视觉区可收缩，永不压提示行/胶囊；顶栏与 now 同高不跳 */
.fusion-wall{flex:1 1 auto;min-height:0;overflow:hidden;overflow:clip}
.hint-line{flex:none;padding-bottom:calc(env(safe-area-inset-bottom) + 88px)}
.slant-home,.mist-home,.rhythm-home{align-self:stretch;height:auto;min-height:0;
  justify-content:flex-start;padding-top:6px;
  transition:opacity .44s ease,transform .52s cubic-bezier(.22,1,.36,1)}
.central-wrap{max-height:100%;min-height:0;
  transition:opacity .44s ease,transform .52s cubic-bezier(.22,1,.36,1)}
.slant-band{flex:1 1 auto;min-height:118px;height:auto}
.slant-index,.mid-controls,.filmstrip{flex:none}
.mist-polaroid{width:min(54vw,27dvh,228px)}
.mist-lines{flex:0 1 auto;min-height:0;overflow:hidden}
.mist-handline{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.poster{flex:1 1 auto;min-height:0;height:auto}
.home-free .central-card{width:min(62vw,32dvh,268px)}
/* 展开舞台：四套同一退场几何（上浮淡出+墙退雾），不再一套放大一套淡出 */
.fusion-wall.expanding .slant-home,.fusion-wall.expanding .mist-home,
.fusion-wall.expanding .rhythm-home,.fusion-wall.expanding .central-wrap{
  opacity:0;transform:translateY(-12px) scale(.985);filter:blur(6px)}
.fusion-wall.expanding .central-card{transform:scale(1.08);opacity:.9;filter:blur(4px)}
.fusion-wall.expanding .wall-grid{opacity:0;filter:blur(10px) brightness(.6) saturate(.7)}

/* ---- slant 斜切舞台：左置斜面卡 + 反白关键词块（主页对角带同语言） ---- */
.pack-slant .slant-band{clip-path:polygon(0 12%,100% 0,100% 88%,0 100%)}
.pack-slant .slant-bigtitle{font-size:clamp(44px,13vw,64px)}
.pack-slant.view-now .stage{align-items:stretch;text-align:left}
.pack-slant .lyric-camera{justify-content:flex-start;padding:30px 24px;border-radius:6px;
  clip-path:polygon(0 4%,100% 0,97% 100%,0 96%)}
.pack-slant .split{transform:rotate(-3deg);max-width:94%}
.pack-slant.view-now .split-token{font-size:calc(var(--lyr-size,16vw)*.58);font-weight:900}
.pack-slant.view-now .split-token.key{font-size:calc(var(--lyr-size,16vw)*1.28);
  background:#fff;color:#0a0c10;padding:.02em .14em;box-shadow:0 16px 40px rgba(0,0,0,.55)}
.pack-slant .now-meta-cover{border-radius:4px;clip-path:polygon(0 0,100% 0,86% 100%,0 100%)}
.pack-slant .capsule{border-radius:12px}
.pack-slant .capsule.tall{border-radius:12px 12px 0 0}

/* ---- misthand 雾字跳动：浅纸横线本 + 偏置拍立得 + 竖排逐字 ---- */
.pack-misthand .mist-home{align-items:flex-start}
.pack-misthand .mist-polaroid{margin-left:4vw;transform:rotate(-4deg)}
.pack-misthand .mist-polaroid:active{transform:rotate(-4deg) scale(.98)}
.pack-misthand.view-now .stage{align-items:center;text-align:center;
  background:
    repeating-linear-gradient(180deg,transparent 0 35px,rgba(25,26,30,.13) 35px 36px),
    radial-gradient(90% 42% at 18% 22%,rgba(255,255,255,.75),transparent 70%),
    radial-gradient(80% 38% at 84% 68%,rgba(255,255,255,.55),transparent 70%)}
.pack-misthand .lyric-camera{justify-content:center}
.pack-misthand.view-now .mist-lyric{font-size:calc(var(--lyr-size,16vw)*.82);
  max-height:46dvh;max-width:88vw}
.pack-misthand .now-vertical{right:14px;top:12%;max-height:42%}
.pack-misthand .now-meta-cover{border-radius:4px;border:3px solid #fbfbfa;border-bottom-width:9px}
.pack-misthand .capsule.tall{border-radius:28px 28px 0 0}

/* ---- rhythm 律动海报：全幅海报主页 + 播放页左下海报块 + 右侧光柱 ---- */
.pack-rhythm .rhythm-home{padding:0;align-items:stretch}
.pack-rhythm .poster{width:100%;border-radius:0}
.pack-rhythm .filmstrip{padding-left:20px;padding-right:20px}
.pack-rhythm .rhythm-home .mid-controls{align-self:center}
.pack-rhythm .rhythm-home .mid-lyric{padding:0 20px}
.pack-rhythm.view-now .stage{align-items:stretch;text-align:left;
  justify-content:flex-end;padding-bottom:20px}
.pack-rhythm .lyric-camera{justify-content:flex-start}
.pack-rhythm .rhythm-lyric{max-width:88%;letter-spacing:-.02em}
.pack-rhythm.view-now .stage-dim{font-family:ui-monospace,Menlo,monospace;
  letter-spacing:.08em;text-align:left}
.pack-rhythm .now-bars{left:clamp(20px,8vw,36px);top:16px;bottom:auto}
.pack-rhythm .rhythm-bar{right:18px}
.pack-rhythm .now-meta-cover{border-radius:6px}
.pack-rhythm .capsule{border-radius:20px}
.pack-rhythm .capsule.tall{border-radius:20px 20px 0 0}

/* ---- free 雾中展柜：环墙 + 虚线取景框中央卡 + 居中辉光衬线巨字 ---- */
.pack-free .central-card{border-radius:26px;
  outline:1.5px dashed rgba(240,166,216,.75);outline-offset:12px}
.pack-free.view-now .stage{align-items:center;text-align:center}
.pack-free .lyric-camera{justify-content:center}
.pack-free .frame-current{justify-content:center;max-width:92%}
.pack-free.view-now .stage-dim,.pack-free.view-now .stage-trans{
  text-align:center;letter-spacing:.06em}
.pack-free .hud-corner{width:26px;height:26px;border-color:rgba(240,166,216,.9)}
.pack-free .capsule{border:1px solid rgba(240,166,216,.55)}
@media (prefers-reduced-motion:reduce){
  .slant-home,.mist-home,.rhythm-home,.central-wrap{transition:none!important}
}

/* ===== 横屏（设置里切、持久化）：主页封面墙铺满+中央卡 / 播放全屏沉浸歌词 =====
   尺寸一律 cqw/cqh（.app 容器单位，见 style.css）：自然横屏与 CSS 强转
   横屏同一套数值；安全区走 --sa-*（强转时已换算到界面四边）。矮屏优先
   保舞台：顶栏/曲目条压扁、控制舱并成单行、提示行撤掉，永不溢出。 */
.orient-seg{margin-bottom:8px}
.orient-seg button{display:flex;align-items:center;justify-content:center;gap:9px;min-height:44px}
.orient-ico{width:11px;height:18px;border:1.5px solid currentColor;border-radius:3px;flex:none}
.orient-ico.land{width:18px;height:11px}
.orient-hint{margin-top:0}

.app.is-landscape .frame-corners{display:none}
.app.is-landscape .wall-cell{border-radius:10px}
/* 空状态横屏压扁：不顶胶囊、不溢出 */
.app.is-landscape .empty{padding:0 calc(var(--sa-r) + 32px) 78px calc(var(--sa-l) + 32px)}
.app.is-landscape .empty-orn{margin-bottom:14px}
.app.is-landscape .empty-orn i{width:26px;height:26px}
.app.is-landscape .empty-kicker{margin-bottom:10px}
.app.is-landscape .empty h1{font-size:30px}
.app.is-landscape .empty-sub{margin:10px 0 18px;max-width:72cqw}
.app.is-landscape .empty-tip{margin-top:14px}

/* --- 横屏播放：全屏沉浸歌词，控制舱单行（进度|切歌|人声） --- */
.app.is-landscape .now{--deck-reserve:calc(var(--sa-b) + 76px)}
.app.is-landscape .stage-dim{font-size:13.5px}
.app.is-landscape .now-glow{width:72cqh;height:72cqh;max-width:none;max-height:none}
.app.is-landscape .lyric-echo{width:min(104cqw,980px)}
/* 竖排版式横屏改横排：宽屏横排才沉浸，竖排只会挤成窄柱 */
.app.is-landscape .variant-vertical .frame-current,
.app.is-landscape .variant-vertical .rhythm-lyric,
.app.is-landscape .variant-vertical .split,
.app.is-landscape.pack-misthand .mist-lyric{writing-mode:horizontal-tb;
  max-height:52cqh;max-width:100%;-webkit-mask-image:none;mask-image:none;text-align:center}
.app.is-landscape.pack-misthand .mist-lyric{font-size:calc(var(--lyr-size,12cqw)*.85)}
.app.is-landscape .mist-vertical{display:none}
.app.is-landscape .variant-stack .frame-current,
.app.is-landscape .variant-stack .rhythm-lyric{max-width:74cqw}
.app.is-landscape .capsule-btns{gap:24px}
.app.is-landscape .capsule-play.big{width:46px;height:46px}
.app.is-landscape .deck-stem{padding-top:0}
.app.is-landscape .progress-anchor{left:calc(var(--sa-l) + 7cqw);
  right:calc(var(--sa-r) + 7cqw);bottom:calc(var(--sa-b) + 8px)}

/* --- 强转竖屏（选竖屏但手机横着）：关键边距改走换算后的安全区 --- */
.app.force-portrait .toprow,.app.force-portrait .now-top{
  padding:calc(var(--sa-t) + 14px) calc(var(--sa-r) + 20px) 0 calc(var(--sa-l) + 20px)}
.app.force-portrait .now-meta{padding-inline:calc(var(--sa-l) + 20px) calc(var(--sa-r) + 20px)}
.app.force-portrait .now{--deck-reserve:calc(var(--sa-b) + 156px)}
.app.force-portrait .hint-line{padding-bottom:calc(var(--sa-b) + 88px)}
.app.force-portrait .capsule{bottom:calc(var(--sa-b) + 16px)}
.app.force-portrait .capsule.tall{bottom:0;padding-bottom:calc(var(--sa-b) + 14px)}
.app.force-portrait .sheet{padding-bottom:calc(var(--sa-b) + 26px);
  padding-left:calc(var(--sa-l) + 20px);padding-right:calc(var(--sa-r) + 20px)}
.app.force-portrait .toast{top:calc(var(--sa-t) + 68px)}
.app.force-portrait .progress-anchor{left:calc(var(--sa-l) + 7cqw);
  right:calc(var(--sa-r) + 7cqw);bottom:calc(var(--sa-b) + 18px)}
/* 强转竖屏尺寸换算：竖屏版式里的 vw/dvh 是物理横屏的，必须改按容器算，
   否则中央卡被 32dvh 压成小方块、标题按 9.5vw 溢出 */
.app.force-portrait .central-card{width:min(60cqw,252px);max-height:44cqh}
.app.force-portrait .home-free .central-card{width:min(62cqw,32cqh,268px)}
.app.force-portrait.pack-slant .central-card{width:min(72cqw,300px)}
.app.force-portrait.pack-misthand .central-card{width:min(58cqw,240px)}
.app.force-portrait.pack-rhythm .central-card{width:min(80cqw,330px);max-height:40cqh}
.app.force-portrait .home-free .frame-corners{height:min(64cqw,268px)}
.app.force-portrait .hero-title{font-size:clamp(34px,9.5cqw,46px);max-width:88cqw}
.app.force-portrait.pack-slant .central-title{font-size:clamp(42px,12cqw,58px)}
.app.force-portrait.pack-misthand .central-title{font-size:clamp(30px,8.4cqw,40px)}
.app.force-portrait.pack-rhythm .central-title{font-size:clamp(40px,11.5cqw,56px)}
.app.force-portrait .slant-bigtitle{font-size:clamp(42px,12.5cqw,60px)}
.app.force-portrait .slant-index button{max-width:62cqw}
.app.force-portrait .mist-polaroid{width:min(54cqw,27cqh,228px)}
.app.force-portrait .mist-lines{width:min(86cqw,360px)}
.app.force-portrait .mist-lines button span{max-width:52cqw}
.app.force-portrait .mist-handline{max-width:82cqw}
.app.force-portrait .poster{width:min(88cqw,352px)}
.app.force-portrait .poster-meta b{font-size:clamp(30px,9cqw,42px)}
.app.force-portrait .free-lyric{max-width:84cqw}
.app.force-portrait .mid-lyric{max-width:86cqw}
.app.force-portrait .mid-progress{width:min(300px,72cqw)}
.app.force-portrait .pack-name{max-width:42cqw}
.app.force-portrait .capsule{max-width:calc(100cqw - 32px)}
.app.force-portrait .capsule.tall{max-width:none}
.app.force-portrait .toast{max-width:86cqw}
.app.force-portrait .chip{max-width:52cqw}
.app.force-portrait .now-glow{width:min(80cqw,460px);height:min(80cqw,460px)}
.app.force-portrait .lyric-echo{width:min(110cqw,560px)}
.app.force-portrait .variant-vertical .frame-current,
.app.force-portrait .variant-vertical .rhythm-lyric,
.app.force-portrait .variant-vertical .split{max-height:46cqh;max-width:88cqw}
.app.force-portrait.pack-misthand .mist-lyric{max-height:62cqh;max-width:88cqw}



/* ================================================================
   移动端新 UI（与桌面同设计语言）：两空间 + 三处锁死控件
   动效词表（style.css 定义）：--m-fast .12 / --m-move .22 /
   --m-unfold .30 / --m-show .48；缓动 out/standard/inout 三条。
   本层动画只动 transform/opacity；模糊封顶：背景 24 / 玻璃 18
   （安卓 style.css 再降到 12 / 无 backdrop）。
   ================================================================ */
.app{--cover-accent:var(--accent)}
/* ---- 背景双层 crossfade + 取色辉光 ---- */
.bg-stack{position:absolute;inset:-48px;will-change:transform}
.bg-layer{position:absolute;inset:0;background-size:cover;background-position:center;
  filter:blur(24px) saturate(1.3);opacity:0;transition:opacity var(--m-show) var(--ease-out)}
.bg-layer.front{opacity:.55}
.app.view-now .bg-layer.front{opacity:.42}
.pack-slant .bg-layer.front{opacity:.36}
.pack-misthand .bg-layer{filter:grayscale(.9) blur(24px) brightness(1.45)}
.pack-misthand .bg-layer.front{opacity:.5}
.pack-rhythm .bg-layer{filter:blur(24px) saturate(1.45)}
.cover-glow{position:absolute;inset:0;pointer-events:none;opacity:.5;
  background:radial-gradient(90% 55% at 50% 30%,color-mix(in srgb,var(--cover-accent) 26%,transparent),transparent 70%);
  transition:opacity var(--m-show) var(--ease-out)}
.pack-misthand .cover-glow{opacity:.18}

/* ---- 控件①顶部胶囊（两空间同位） ---- */
.top-capsule{position:absolute;z-index:30;top:calc(var(--sa-t) + 12px);left:50%;
  transform:translateX(-50%);height:46px;max-width:calc(100cqw - 32px);
  display:flex;align-items:center;gap:10px;padding:0 8px 0 16px;border-radius:999px;
  background:rgba(14,17,24,.46);border:1px solid rgba(255,255,255,.14);
  backdrop-filter:blur(18px) saturate(1.4);-webkit-backdrop-filter:blur(18px) saturate(1.4);
  box-shadow:0 16px 40px rgba(0,0,0,.38);color:var(--ink);
  transition:opacity var(--m-unfold) var(--ease-out),transform var(--m-unfold) var(--ease-out)}
.pack-misthand .top-capsule{background:rgba(255,255,255,.55);border-color:rgba(25,26,30,.12);
  box-shadow:0 16px 40px rgba(30,30,34,.18)}
.top-mark{font-size:14px;font-weight:800;letter-spacing:.12em;flex:none}
.top-div{width:1px;height:18px;background:currentColor;opacity:.22;flex:none}
.top-pl{display:flex;align-items:center;gap:5px;min-width:0;max-width:44cqw;padding:8px 2px;
  font-size:13.5px;color:var(--sub);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.top-pl i{font-style:normal;opacity:.7}
.top-ico{width:36px;height:36px;border-radius:50%;flex:none;display:grid;place-items:center;
  font-size:18px;background:rgba(128,136,150,.18)}
.top-back{width:36px;height:36px;border-radius:50%;flex:none;display:grid;place-items:center;
  font-size:22px;line-height:1;background:rgba(128,136,150,.18);margin-left:-8px;position:relative}
/* 返回键热区 ≥44px：视觉仍是小圆，伪元素向四周各扩 7px */
.top-back::after{content:'';position:absolute;inset:-7px;border-radius:50%}
.top-song{display:flex;flex-direction:column;min-width:0;max-width:56cqw;line-height:1.2}
.top-song b{font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.top-song small{font-size:11px;color:var(--sub);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.top-stem{flex:none;font-size:11px;padding:4px 9px;border-radius:999px;
  border:1px solid color-mix(in srgb,var(--cover-accent) 60%,transparent);color:var(--cover-accent)}
.chrome-idle .top-capsule{opacity:0;pointer-events:none;transform:translateX(-50%) translateY(-10px)}

/* ---- 空间一主页：中央大卡 + 侧卡半露 ---- */
.home{padding-top:calc(var(--sa-t) + 70px)}
.carousel{position:relative;flex:1;display:flex;flex-direction:column;align-items:center;
  justify-content:center;min-height:0;padding:0 0 8px}
.card-stage{position:relative;width:100%;display:grid;place-items:center;flex:none}
.central-card{position:relative;z-index:2;width:min(66cqw,300px,40cqh);aspect-ratio:1;
  border-radius:22px;overflow:visible;cursor:pointer;
  box-shadow:0 36px 90px rgba(0,0,0,.62),0 0 54px color-mix(in srgb,var(--cover-accent) 30%,transparent);
  animation:cardIn var(--m-show) var(--ease-out) both;
  transition:transform var(--m-show) var(--ease-out),opacity var(--m-show) var(--ease-out)}
.central-card>.cover-fill,.central-card>.cell-fallback{border-radius:inherit}
@keyframes cardIn{from{opacity:0;transform:translateY(16px) scale(.96)}}
.carousel.expanding .central-card{transform:scale(1.22);opacity:0}
.carousel.expanding .side-card,.carousel.expanding .card-meta{opacity:0}
.side-card{position:absolute;top:50%;z-index:1;width:min(66cqw,300px,40cqh);aspect-ratio:1;
  border-radius:20px;overflow:hidden;padding:0;opacity:.62;
  filter:brightness(.68) saturate(.85);
  transition:opacity var(--m-move) var(--ease-out),transform var(--m-move) var(--ease-out)}
.side-card:active{opacity:.85}
.side-l{left:0;transform:translate(-58%,-50%) scale(.8) rotate(-4deg)}
.side-r{right:0;transform:translate(58%,-50%) scale(.8) rotate(4deg)}
.play-orb{position:absolute;right:14px;bottom:14px;z-index:3;width:58px;height:58px;border-radius:50%;
  background:#fff;color:#111;font-size:17px;display:grid;place-items:center;
  box-shadow:0 14px 34px rgba(0,0,0,.45);transition:transform var(--m-fast) var(--ease-out)}
.play-orb:active{transform:scale(.92)}
.stage-chip{position:absolute;left:14px;top:14px;z-index:3;padding:7px 13px;border-radius:999px;
  font-size:12.5px;letter-spacing:.14em;color:#fff;background:rgba(10,13,18,.52);
  border:1px solid rgba(255,255,255,.28);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px)}
.card-bars{position:absolute;left:16px;bottom:16px;z-index:2}
.card-meta{text-align:center;padding:26px 28px 0;max-width:100%;
  transition:opacity var(--m-unfold) var(--ease-out);animation:metaIn var(--m-unfold) var(--ease-out) both}
@keyframes metaIn{from{opacity:0;transform:translateY(10px)}}
.card-meta .hero-index{margin:0 0 16px;position:relative;z-index:2}
.card-meta .hero-index em{font-style:normal;margin-left:10px;letter-spacing:.3em;opacity:.75}
.central-title{margin:0;font-size:clamp(30px,8.6cqw,42px);font-weight:800;line-height:1.28;padding-top:.06em;
  letter-spacing:.01em;max-width:88cqw;overflow-wrap:anywhere}
.card-meta .hero-artist{margin-top:10px}
.card-meta .mid-lyric{margin:14px auto 0;max-width:84cqw;color:var(--cover-accent)}
.hint-line{padding:0 0 calc(var(--sa-b) + 92px)}
/* 四套母题只换卡面/标题/装饰，骨架与控件不动 */
.pack-slant .central-card{border-radius:4px;clip-path:polygon(0 0,100% 0,94% 100%,0 100%)}
.pack-slant .central-title{font-style:italic;font-weight:900;transform:skewX(-6deg)}
.pack-misthand .central-card{border-radius:3px;background:#fbfbfa;padding:12px 12px 34px;
  transform:rotate(-2deg);box-shadow:0 40px 84px rgba(30,30,34,.34)}
.pack-misthand .central-card>.cover-fill{filter:grayscale(.55)}
.pack-misthand .central-title{font-family:var(--serif);font-weight:600;letter-spacing:.05em}
.pack-misthand .play-orb{background:#191a1e;color:#fff;bottom:44px}
.pack-rhythm .central-card{border-radius:10px;outline:1px solid color-mix(in srgb,var(--cover-accent) 65%,transparent);outline-offset:7px}
.pack-rhythm .central-title{font-weight:300;letter-spacing:.16em;text-indent:.16em}
.pack-free .central-card{border-radius:26px;outline:1.5px dashed color-mix(in srgb,var(--cover-accent) 75%,transparent);outline-offset:12px}
.home-vertical{right:10px;top:0;z-index:3}
.frame-corners{position:absolute;inset:50% auto auto 50%;width:min(74cqw,336px,45cqh);aspect-ratio:1;
  transform:translate(-50%,-50%);pointer-events:none;z-index:2}

/* ---- 空间二播放页 ---- */
.now{padding-bottom:0}
.now .stage{padding:calc(var(--sa-t) + 76px) 8cqw calc(var(--sa-b) + 104px)}
.chrome-idle .stage-dim{opacity:.2}

/* ---- 控件②底部进度胶囊（触摸展开） ---- */
.capsule{left:16px;right:88px;bottom:calc(var(--sa-b) + 18px);min-height:56px;
  padding:6px 6px 6px 16px;border-radius:999px;gap:10px;
  backdrop-filter:blur(18px) saturate(1.4);-webkit-backdrop-filter:blur(18px) saturate(1.4);
  transition:opacity var(--m-unfold) var(--ease-out),transform var(--m-unfold) var(--ease-out)}
.capsule-pill{flex:1;display:flex;align-items:center;gap:12px;min-width:0;padding:10px 2px;color:var(--ink)}
.pill-time{font-family:ui-monospace,Menlo,monospace;font-size:11.5px;color:var(--sub);flex:none}
.pill-track{flex:1;height:3px;border-radius:2px;background:rgba(128,136,150,.35);overflow:hidden}
.pill-track i{display:block;height:100%;width:100%;border-radius:2px;background:var(--cover-accent);
  transform-origin:0 50%;transition:transform var(--m-move) linear}
.pill-play{width:44px;height:44px;font-size:14px}
.capsule-expand{position:absolute;left:0;right:0;bottom:calc(100% + 10px);
  padding:16px 18px 14px;border-radius:26px;color:var(--ink);
  background:rgba(14,17,24,.72);border:1px solid rgba(255,255,255,.14);
  backdrop-filter:blur(18px) saturate(1.4);-webkit-backdrop-filter:blur(18px) saturate(1.4);
  box-shadow:0 26px 64px rgba(0,0,0,.5);transform-origin:50% 100%;
  animation:expandIn var(--m-unfold) var(--ease-out) both}
.pack-misthand .capsule-expand{background:rgba(255,255,255,.82);border-color:rgba(25,26,30,.12)}
@keyframes expandIn{from{opacity:0;transform:translateY(14px) scale(.96)}}
.capsule-song{display:flex;align-items:center;gap:12px;width:100%;text-align:left;padding:0 0 6px}
.capsule-go{font-size:20px;color:var(--sub);flex:none}
.capsule-expand .capsule-btns{gap:16px;margin-top:2px}
.capsule-expand .capsule-play.big{width:56px;height:56px}
.capsule-expand .mode-btn{width:38px;height:38px;border-radius:50%;font-size:15px}
.capsule-expand .deck-stem{margin-top:4px}
.capsule-enter-active,.capsule-leave-active{transition:opacity var(--m-unfold) var(--ease-out),transform var(--m-unfold) var(--ease-out)}
.capsule-enter-from,.capsule-leave-to{opacity:0;transform:translateY(24px)}

/* ---- 控件③右下圆钮 ---- */
.fab{position:absolute;z-index:70;right:16px;bottom:calc(var(--sa-b) + 18px);
  width:56px;height:56px;border-radius:50%;display:grid;place-items:center;color:var(--ink);
  background:rgba(14,17,24,.52);border:1px solid rgba(255,255,255,.18);
  backdrop-filter:blur(18px) saturate(1.4);-webkit-backdrop-filter:blur(18px) saturate(1.4);
  box-shadow:0 18px 44px rgba(0,0,0,.45);
  transition:opacity var(--m-unfold) var(--ease-out),transform var(--m-fast) var(--ease-out),
    background-color var(--m-fast) var(--ease-standard),color var(--m-fast) var(--ease-standard)}
.fab svg{width:24px;height:24px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round}
.fab:active{transform:scale(.93)}
.fab.open{background:#fff;color:#111}
.pack-misthand .fab{background:rgba(255,255,255,.6);border-color:rgba(25,26,30,.14)}
.pack-misthand .fab.open{background:#191a1e;color:#fff}
.chrome-idle .fab:not(.open){opacity:0;pointer-events:none;transform:translateY(10px)}
/* 每日盲盒入口：主页左下幽灵小胶囊，不抢画面；未开时一颗小点 */
.blind-entry{position:absolute;z-index:70;left:16px;bottom:calc(var(--sa-b) + 30px);
  display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 13px 0 9px;border-radius:999px;
  border:1px solid rgba(255,255,255,.16);background:rgba(255,255,255,.03);color:rgba(244,246,250,.82);
  font-size:11px;letter-spacing:.14em;cursor:pointer;
  transition:opacity var(--m-unfold) var(--ease-out),background .35s,border-color .35s,transform .35s var(--ease-out)}
.blind-entry i{font-style:normal;display:grid;place-items:center;width:17px;height:17px;border-radius:6px;
  border:1px solid rgba(240,166,216,.55);color:#f0a6d8;font-size:10px;line-height:1}
.blind-entry em{width:5px;height:5px;border-radius:50%;background:#e879c6;box-shadow:0 0 8px rgba(232,121,198,.5)}
.blind-entry:active{transform:scale(.96)}
.chrome-idle .blind-entry{opacity:0;pointer-events:none;transform:translateY(10px)}

/* ---- 面板：从右下圆钮长出来 ---- */
.sheet-mask{z-index:60;background:rgba(4,6,10,.48);transition:opacity var(--m-unfold) var(--ease-out)}
.sheet{position:absolute;right:16px;bottom:calc(var(--sa-b) + 86px);
  width:min(420px,calc(100cqw - 32px));max-height:calc(100cqh - var(--sa-t) - var(--sa-b) - 170px);
  border-radius:26px;border:1px solid rgba(255,255,255,.12);
  padding:10px 20px 22px;transform-origin:calc(100% - 28px) 100%;
  backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px)}
.sheet.tall{height:auto;max-height:calc(100cqh - var(--sa-t) - var(--sa-b) - 170px)}
.sheet-head{justify-content:flex-start;gap:10px}
.sheet-back{flex:none;font-size:20px}
.sheet-enter-active,.sheet-leave-active{transition:opacity var(--m-unfold) var(--ease-out)}
.sheet-enter-active .sheet,.sheet-leave-active .sheet{transition:transform var(--m-unfold) var(--ease-out),opacity var(--m-unfold) var(--ease-out)}
.sheet-enter-from,.sheet-leave-to{opacity:0}
.sheet-enter-from .sheet,.sheet-leave-to .sheet{transform:translateY(18px) scale(.92);opacity:0}
.track-row{display:flex;align-items:center;gap:8px}
.track-main{flex:1;display:flex;align-items:center;gap:12px;text-align:left;min-width:0;color:inherit}
.track-row.focused .track-meta b{color:#fff}
.track-play{width:40px;height:40px;border-radius:50%;flex:none;display:grid;place-items:center;
  background:#fff;color:#111;font-size:12px;transition:transform var(--m-fast) var(--ease-out)}
.track-play:active{transform:scale(.92)}

/* ---- 横屏：唯一权威布局（方向/安全区/cqw·cqh；style.css 不再叠写） ---- */
.app.is-landscape .wall-grid{inset:0;grid-template-columns:repeat(8,1fr);gap:6px;opacity:.42;
  transform:none;filter:saturate(.85) brightness(.66);
  -webkit-mask-image:radial-gradient(58% 82% at 50% 50%,transparent 26%,#000 82%);
  mask-image:radial-gradient(58% 82% at 50% 50%,transparent 26%,#000 82%)}
.app.is-landscape .central-title{max-width:42cqw;text-align:left}
.app.is-landscape .card-meta .mid-lyric{margin-left:0;max-width:40cqw;
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.app.is-landscape .top-capsule{top:calc(var(--sa-t) + 10px);height:42px}
.app.is-landscape .capsule{left:50%;right:auto;transform:translateX(-50%);
  width:min(520px,calc(100cqw - var(--sa-l) - var(--sa-r) - 200px));
  bottom:calc(var(--sa-b) + 14px);min-height:52px}
.app.is-landscape .fab{bottom:calc(var(--sa-b) + 14px)}
.app.is-landscape .now .stage{padding:calc(var(--sa-t) + 58px) 6cqw calc(var(--sa-b) + 20px);
  gap:clamp(8px,2.4cqh,16px)}
.app.is-landscape .sheet{width:min(560px,calc(100cqw - var(--sa-l) - var(--sa-r) - 32px));
  max-height:calc(100cqh - var(--sa-t) - var(--sa-b) - 120px);bottom:calc(var(--sa-b) + 78px)}
.app.is-landscape .empty{padding-bottom:70px}
.toast{top:calc(var(--sa-t) + 72px)}
@media (prefers-reduced-motion:reduce){
  .central-card,.card-meta,.capsule-expand{animation:none}
  .bg-layer,.top-capsule,.capsule,.fab,.side-card,.sheet{transition:opacity var(--m-fast) linear}
}

/* ================================================================
   3.1.3c 手机主页排版重做（竖屏为主，横屏封面墙保留）
   病根：卡只有 66~72vw 且整块在「顶胶囊~说明小字」之间居中，
   上下各空一大截、下半屏全黑；旧 pack 规则残留（slant 标题
   margin-top:-24 / mist 58vw / rhythm max-height:40vh）压过新层。
   修法：大封面卡 ~86vw、4:5 竖卡（QQ 锁屏式），卡+歌名/歌手/
   歌词/进度成一整块，块在顶胶囊与底部胶囊之间居中偏上，
   上下留白等量；序号钉卡角；操作说明小字删除。
   四套真不同形态：斜切左置斜面 / 雾字拍立得+竖排歌手 /
   律动整幅海报左下标题 / 展柜取景框居中。控件位置与点击不变。
   动画仍只 transform/opacity，模糊不新增（安卓降级在 style.css）。
   ================================================================ */
.app.view-home .home{padding-top:calc(var(--sa-t) + 66px)}
.app.view-home .carousel{--card-w:min(86cqw,360px,41.6cqh);overflow:clip;
  justify-content:center;padding:4px 0 calc(var(--sa-b) + 88px)}
.app.view-home .carousel .central-card{width:var(--card-w);aspect-ratio:4/5;max-height:none}
.app.view-home .carousel .side-card{width:var(--card-w);aspect-ratio:4/5;opacity:.55}
.app.view-home .side-l{transform:translate(-76%,-50%) scale(.88) rotate(-3deg)}
.app.view-home .side-r{transform:translate(76%,-50%) scale(.88) rotate(3deg)}
.card-index{position:absolute;left:14px;top:14px;z-index:3;padding:5px 10px;border-radius:999px;
  font-family:ui-monospace,Menlo,monospace;font-size:11px;letter-spacing:.18em;color:#fff;
  background:rgba(10,13,18,.48);border:1px solid rgba(255,255,255,.24);pointer-events:none}
.app.view-home .stage-chip{left:auto;right:14px}
.app.view-home .card-meta{width:var(--card-w);padding:20px 2px 0;text-align:center}
.app.view-home .central-title{margin:0;font-size:clamp(30px,8.8cqw,40px);line-height:1.22}
.app.view-home .card-meta .hero-artist{margin:8px 0 0;text-align:center}
.app.view-home .card-meta .mid-lyric{margin:12px 0 0;max-width:100%;text-align:center;
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.home-progress{display:flex;align-items:center;gap:10px;margin-top:16px}
.home-progress>span:first-child,.home-progress>span:last-child{flex:none;
  font-family:ui-monospace,Menlo,monospace;font-size:11px;color:var(--sub)}
.home-track{flex:1;height:3px;border-radius:2px;background:rgba(128,136,150,.34);overflow:hidden}
.home-track i{display:block;height:100%;border-radius:2px;background:var(--cover-accent);
  transform-origin:0 50%;transition:transform var(--m-move) linear}

/* 斜切舞台：卡靠左、斜面裁切，标题左置斜体紧跟卡下 */
.app.view-home.pack-slant .carousel{--card-w:min(84cqw,352px,40.6cqh)}
.app.view-home.pack-slant .card-stage{justify-items:start;padding-left:7cqw}
.app.view-home.pack-slant .central-card{clip-path:polygon(0 0,100% 0,92% 100%,0 100%);border-radius:4px}
.app.view-home.pack-slant .side-card{clip-path:polygon(0 0,100% 0,92% 100%,0 100%);border-radius:4px}
.app.view-home.pack-slant .card-meta{align-self:flex-start;margin-left:7cqw;text-align:left}
.app.view-home.pack-slant .central-title{font-size:clamp(34px,9.6cqw,44px);font-style:italic;
  font-weight:900;transform:skewX(-6deg);text-align:left}
.app.view-home.pack-slant .card-meta .hero-artist,
.app.view-home.pack-slant .card-meta .mid-lyric{text-align:left;letter-spacing:.24em}
.app.view-home.pack-slant .play-orb{right:34px}

/* 雾字跳动：拍立得白框微倾 + 右侧竖排歌手，序号落在相纸下巴上 */
.app.view-home.pack-misthand .carousel{--card-w:min(78cqw,326px,37.7cqh)}
.app.view-home.pack-misthand .central-card{border:12px solid #fbfbfa;border-bottom-width:42px;
  padding:0;transform:rotate(-2deg)}
.app.view-home.pack-misthand .side-card{opacity:.42}
.app.view-home.pack-misthand .card-index{top:auto;bottom:-31px;left:4px;padding:0;
  background:none;border:0;color:rgba(25,26,30,.62)}
.app.view-home.pack-misthand .play-orb{bottom:16px;right:16px}
.app.view-home.pack-misthand .home-vertical{right:12px;top:8px;font-size:14px;letter-spacing:.38em}
.app.view-home.pack-misthand .central-title{font-size:clamp(29px,8.2cqw,38px);margin:0}

/* 律动海报：整幅大卡贴边，标题左下海报式，进度条加粗 */
.app.view-home.pack-rhythm .carousel{--card-w:min(90cqw,372px,43.5cqh)}
.app.view-home.pack-rhythm .card-meta{text-align:left}
.app.view-home.pack-rhythm .central-title{font-size:clamp(36px,10cqw,46px);font-weight:900;
  letter-spacing:.02em;text-indent:0;text-align:left;margin:0;line-height:1.14}
.app.view-home.pack-rhythm .card-meta .hero-artist,
.app.view-home.pack-rhythm .card-meta .mid-lyric{text-align:left}
.app.view-home.pack-rhythm .card-meta .hero-artist{letter-spacing:.28em}
.app.view-home.pack-rhythm .home-track{height:5px}

/* 雾中展柜：卡收进取景框居中，辉光标题；去掉倒影（撑高布局显怪） */
.app.view-home.pack-free .carousel{--card-w:min(80cqw,334px,38.7cqh)}
.app.view-home.pack-free .central-card{-webkit-box-reflect:none}
.app.view-home.pack-free .frame-corners{width:calc(var(--card-w) + 40px);aspect-ratio:4/5}
.app.view-home.pack-free .central-title{text-shadow:0 0 22px rgba(240,166,216,.55),
  0 4px 26px rgba(0,0,0,.55)}

/* 横屏：封面墙保留，卡回方形与右侧 meta 并排，进度行随 meta 宽 */
.app.is-landscape.view-home .home{padding-top:calc(var(--sa-t) + 58px)}
.app.is-landscape.view-home .carousel{padding:0 40px calc(var(--sa-b) + 66px)}
.app.is-landscape.view-home .carousel .central-card{width:min(58cqh,264px);aspect-ratio:1}
.app.is-landscape.view-home .card-stage{justify-items:center;padding-left:0}
.app.is-landscape.view-home .card-meta{width:min(340px,40cqw);padding:0;text-align:left}
.app.is-landscape.view-home .card-meta .hero-artist,
.app.is-landscape.view-home .card-meta .mid-lyric{text-align:left}
.app.is-landscape.view-home .central-title{font-size:clamp(28px,8cqh,42px);text-align:left}
.app.is-landscape.view-home.pack-slant .card-meta{margin-left:0}
.app.is-landscape.view-home.pack-free .frame-corners{width:calc(min(58cqh,264px) + 36px);aspect-ratio:1}
.app.is-landscape.view-home.pack-misthand .play-orb{bottom:16px}
@media (prefers-reduced-motion:reduce){.home-track i{transition:none}}

/* ================================================================
   3.1.3d 手机主页几何重改：正常播放器骨架，四套只换氛围细节
   病根（3.1.3c）：86vw 4:5 竖卡悬上半屏、下半屏空黑、斜切裁歪
   封面、序号胶囊压封面、巨型播放钮压卡角、进度两处重复、无
   上下首、邻歌看不见——像海报不像播放器。
   新骨架（四套统一）：安静顶栏 → ~80vw 方封面居中（邻歌左右
   半露一小条暗示可滑）→ 歌名/歌手/当前歌词一行 → 上一首·播放·
   下一首控制行 → 「接下来」横向小封面条填下半屏。进度只留
   底部胶囊一处。区别克制：slant 左置标题+斜纹底 / misthand
   竖排艺人+雾带 / rhythm 海报边框+律动柱 / free 取景框四角+
   辉光。动画只 transform/opacity，不新增模糊（安卓降级保留）。
   bravais（桌面拼贴墙同步中）在此安全回退为 rhythm 式呈现。
   ================================================================ */
/* ---- 顶栏：小而安静，不再大胶囊压画面（播放页顶栏不变） ---- */
.app.view-home .top-capsule{left:0;right:0;transform:none;height:48px;max-width:none;
  top:calc(var(--sa-t) + 6px);padding:0 20px;background:none;border:0;box-shadow:none;
  backdrop-filter:none;-webkit-backdrop-filter:none}
.app.view-home .top-mark{font-size:15px}
.app.view-home .top-pl{max-width:40cqw;font-size:13px}
.app.view-home .top-ico{margin-left:auto;width:38px;height:38px;background:rgba(128,136,150,.16)}
.app.view-home.pack-misthand .top-capsule{background:none;border:0;box-shadow:none}

/* ---- 骨架：整块在顶栏与底部胶囊/FAB 之间均匀分布 ---- */
.app.view-home .home{padding-top:calc(var(--sa-t) + 56px)}
.app.view-home .carousel{--card-w:min(78cqw,318px,37cqh);overflow:clip;
  justify-content:space-evenly;gap:14px;padding:2px 0 calc(var(--sa-b) + 84px)}
/* 旧 pack 层各写一份 --card-w（78~90cqw）会压过骨架，四套统一回 78cqw */
.app.view-home.pack-slant .carousel,.app.view-home.pack-misthand .carousel,
.app.view-home.pack-rhythm .carousel,.app.view-home.pack-free .carousel,
.app.view-home.pack-bravais .carousel{--card-w:min(78cqw,318px,37cqh)}
.app.view-home .card-stage{position:relative;z-index:1;width:100%}
.app.view-home .home-under{position:relative;z-index:1;width:100%;display:flex;
  flex-direction:column;align-items:center;gap:15px;
  transition:opacity var(--m-unfold) var(--ease-out)}
.app.view-home .carousel.expanding .home-under{opacity:0}

/* ---- 封面：正方形完整呈现，四套都不许 clip/倾斜歪封面 ---- */
.app.view-home .carousel .central-card{width:var(--card-w);aspect-ratio:1;max-height:none;
  border:0;padding:0;border-radius:18px;clip-path:none;transform:none;outline:none;
  background:none;overflow:hidden;
  box-shadow:0 28px 70px rgba(0,0,0,.55),0 0 46px color-mix(in srgb,var(--cover-accent) 26%,transparent)}
.app.view-home .carousel .side-card{width:var(--card-w);aspect-ratio:1;border-radius:18px;
  clip-path:none;opacity:.68;filter:brightness(.72) saturate(.88)}
.app.view-home .side-l{transform:translate(-74%,-50%) scale(.88)}
.app.view-home .side-r{transform:translate(74%,-50%) scale(.88)}

/* ---- 歌名区：紧跟封面，左对齐，宽度与封面齐 ---- */
.app.view-home .card-meta{width:var(--card-w);padding:0 2px;text-align:left;align-self:center;margin:0}
.app.view-home .meta-title-row{display:flex;align-items:baseline;gap:10px}
.app.view-home .central-title{flex:1;min-width:0;margin:0;font-size:23px;font-weight:750;
  line-height:1.25;letter-spacing:.01em;text-align:left;transform:none;
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.app.view-home .meta-index{flex:none;font-family:ui-monospace,Menlo,monospace;
  font-size:11px;letter-spacing:.12em;color:var(--sub)}
.app.view-home .card-meta .hero-artist{margin:5px 0 0;font-size:13px;text-align:left;
  letter-spacing:.02em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.app.view-home .card-meta .mid-lyric{margin:7px 0 0;min-height:20px;max-width:100%;
  font-size:13.5px;line-height:1.45;text-align:left;letter-spacing:.04em;
  color:color-mix(in srgb,var(--ink) 74%,transparent);
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis}

/* ---- 控制行：上一首 / 播放暂停 / 下一首居中，舞台与方式在两侧 ---- */
.app.view-home .home-controls{display:grid;align-items:center;justify-content:center;
  grid-template-columns:66px 50px 62px 50px 66px;gap:8px}
.app.view-home .ctl-play{width:62px;height:62px;border-radius:50%;display:grid;place-items:center;
  background:#fff;color:#111;font-size:19px;box-shadow:0 14px 34px rgba(0,0,0,.42);
  transition:transform var(--m-fast) var(--ease-out)}
.app.view-home .ctl-play:active{transform:scale(.93)}
.app.view-home .ctl-step{width:50px;height:50px;border-radius:50%;display:grid;place-items:center;
  font-size:19px;color:var(--ink);background:rgba(128,136,150,.15);
  transition:transform var(--m-fast) var(--ease-out)}
.app.view-home .ctl-step:active{transform:scale(.92)}
.app.view-home .ctl-side{height:36px;padding:0 12px;border-radius:999px;font-size:13px;
  letter-spacing:.1em;color:var(--sub);border:1px solid rgba(128,136,150,.32);
  display:grid;place-items:center;transition:transform var(--m-fast) var(--ease-out)}
.app.view-home .ctl-side:active{transform:scale(.94)}
.app.view-home .ctl-stage{justify-self:start}
.app.view-home .home-controls .ctl-side:last-child{justify-self:end;font-size:15px;letter-spacing:0}

/* ---- 接下来横条：下半屏有内容有浏览感 ---- */
.app.view-home .queue-strip{width:100%}
.app.view-home .queue-label{margin:0;padding:0 22px 8px;font-size:11px;
  letter-spacing:.3em;color:var(--sub)}
.app.view-home .queue-row{display:flex;gap:13px;overflow-x:auto;padding:2px 22px 4px;
  scrollbar-width:none;-webkit-overflow-scrolling:touch}
.app.view-home .queue-item{flex:none;width:64px;display:flex;flex-direction:column;gap:2px;
  text-align:left;transition:transform var(--m-fast) var(--ease-out),opacity var(--m-fast) var(--ease-out)}
.app.view-home .queue-item:active{transform:scale(.95);opacity:.8}
.app.view-home .queue-cover{position:relative;display:block;width:64px;height:64px;
  border-radius:12px;overflow:hidden;background:rgba(128,136,150,.18)}
.app.view-home .queue-cover .cover-fill,.app.view-home .queue-cover .cell-fallback{
  position:absolute;inset:0;width:100%;height:100%}
.app.view-home .queue-cover .cell-fallback b{font-size:22px}
.app.view-home .queue-item.playing .queue-cover{outline:2px solid var(--cover-accent);outline-offset:2px}
.app.view-home .queue-title{margin-top:5px;font-size:11.5px;line-height:1.3;color:var(--ink);
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.app.view-home .queue-artist{font-size:10.5px;line-height:1.3;color:var(--sub);
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis}

/* p1 斜切 / p2 雾字主页切歌放慢丝滑：原中央卡 .48s 前冲缓动、歌名区
   .30s、侧卡瞬间换图，读起来又快又跳。只这两套拉长到 .8s 级并换更匀
   的缓动，侧卡按歌 remount（模板 :key）淡入滑入，背景 crossfade 同步
   拉长；只动 transform/opacity。展开进舞台的 transition 不动（520ms
   定时切换），fill 用 backwards 免得动画结束后压住 :active/expanding。 */
.app.view-home.pack-slant .carousel .central-card,
.app.view-home.pack-misthand .carousel .central-card{
  animation:cardInSlow .82s cubic-bezier(.25,.72,.24,1) backwards}
@keyframes cardInSlow{from{opacity:0;transform:translateY(24px) scale(.945)}}
.app.view-home.pack-slant .card-meta,
.app.view-home.pack-misthand .card-meta{
  animation:metaInSlow .68s cubic-bezier(.25,.72,.24,1) .09s backwards}
@keyframes metaInSlow{from{opacity:0;transform:translateY(14px)}}
.app.view-home.pack-slant .side-l,.app.view-home.pack-misthand .side-l{
  animation:sideInL .78s cubic-bezier(.25,.72,.24,1) backwards}
.app.view-home.pack-slant .side-r,.app.view-home.pack-misthand .side-r{
  animation:sideInR .78s cubic-bezier(.25,.72,.24,1) backwards}
@keyframes sideInL{from{opacity:0;transform:translate(-94%,-50%) scale(.82)}
  to{opacity:.68;transform:translate(-74%,-50%) scale(.88)}}
@keyframes sideInR{from{opacity:0;transform:translate(94%,-50%) scale(.82)}
  to{opacity:.68;transform:translate(74%,-50%) scale(.88)}}
.app.view-home.pack-slant .bg-layer,.app.view-home.pack-misthand .bg-layer{
  transition:opacity .88s cubic-bezier(.25,.72,.24,1)}
/* 「接下来」横滑吸附：每格左缘为吸附点（scroll-padding 对齐左内边距
   22px），松手停稳后 JS 聚焦滑到左缘的那首；proximity 不强制吸附，
   滑到尾部够不着左缘的格子也能预览、不会被拽回。 */
.app.view-home .queue-row{scroll-snap-type:x proximity;scroll-padding-left:22px}
.app.view-home .queue-item{scroll-snap-align:start}
@media (prefers-reduced-motion:reduce){
  .app.view-home.pack-slant .carousel .central-card,
  .app.view-home.pack-misthand .carousel .central-card,
  .app.view-home.pack-slant .card-meta,.app.view-home.pack-misthand .card-meta,
  .app.view-home.pack-slant .side-card,.app.view-home.pack-misthand .side-card{animation:none}
}

/* ---- slant 斜切舞台：左置标题 + 斜纹背景（封面本身不斜切） ---- */
.app.view-home.pack-slant .carousel::before{content:'';position:absolute;inset:0;pointer-events:none;
  background:repeating-linear-gradient(115deg,transparent 0 46px,rgba(255,255,255,.045) 46px 47px)}
.app.view-home.pack-slant .card-meta{text-align:left;align-self:center;margin-left:0}
.app.view-home.pack-slant .card-stage{justify-items:center;padding-left:0}
.app.view-home.pack-slant .central-title{font-size:24px;font-style:italic;font-weight:900}
.app.view-home.pack-slant .card-meta .hero-artist{letter-spacing:.18em}
.app.view-home.pack-slant .central-card{border-radius:14px}

/* ---- misthand 雾字跳动：竖排艺人 + 雾带，浅底墨字 ---- */
.app.view-home.pack-misthand .carousel::before{content:'';position:absolute;inset:0;pointer-events:none;
  background:linear-gradient(180deg,transparent 30%,rgba(255,255,255,.5) 52%,transparent 74%)}
.app.view-home.pack-misthand .central-card{border-radius:16px;
  box-shadow:0 26px 60px rgba(30,30,34,.32),0 0 0 1px rgba(25,26,30,.08)}
.app.view-home.pack-misthand .central-title{font-family:var(--serif);font-weight:600;letter-spacing:.04em}
.app.view-home.pack-misthand .ctl-play{background:#191a1e;color:#fff}
.app.view-home.pack-misthand .ctl-step{background:rgba(25,26,30,.08)}
.app.view-home.pack-misthand .ctl-side{border-color:rgba(25,26,30,.24)}
.app.view-home.pack-misthand .home-vertical{right:10px;top:50%;transform:translateY(-50%);
  width:20px;white-space:nowrap;font-size:13px;letter-spacing:.4em;opacity:.55;z-index:3;
  max-height:70%;overflow:hidden}

/* ---- rhythm 律动海报：海报边框 + 封面下缘律动柱 ---- */
.app.view-home.pack-rhythm .central-card{border-radius:12px;
  outline:1px solid color-mix(in srgb,var(--cover-accent) 62%,transparent);outline-offset:8px}
.app.view-home.pack-rhythm .central-title{font-size:24px;font-weight:900;letter-spacing:.02em}
.app.view-home.pack-rhythm .card-meta .hero-artist{letter-spacing:.22em}
.app.view-home.pack-rhythm .card-bars{left:16px;bottom:14px;margin:0;height:24px;z-index:2}
.app.view-home.pack-bravais .central-card{border-radius:12px;
  outline:1px solid color-mix(in srgb,var(--cover-accent) 62%,transparent);outline-offset:8px}
.app.view-home.pack-bravais .central-title{font-size:24px;font-weight:900}

/* ---- free 雾中展柜：取景框四角贴封面 + 弱辉光（无倒影撑布局） ---- */
.app.view-home.pack-free .central-card{border-radius:20px}
.app.view-home.pack-free .frame-corners{width:calc(var(--card-w) + 30px);aspect-ratio:1;z-index:3}
.app.view-home.pack-free .central-title{text-shadow:0 0 18px rgba(240,166,216,.45),
  0 3px 20px rgba(0,0,0,.5)}
.app.view-home.pack-free .ctl-play{background:var(--pink,#e879c6);color:#fff}

/* ---- 横屏：封面墙垫底保留，卡左 + 右列（歌名/控制），横条让位给墙 ---- */
.app.is-landscape.view-home .home{padding-top:calc(var(--sa-t) + 54px)}
.app.is-landscape.view-home .carousel{flex-direction:row;justify-content:center;align-items:center;
  gap:38px;padding:0 44px calc(var(--sa-b) + 70px)}
.app.is-landscape.view-home .card-stage{width:auto}
.app.is-landscape.view-home .carousel .central-card{width:min(60cqh,252px)}
.app.is-landscape.view-home .side-card{display:none}
.app.is-landscape.view-home .home-under{width:min(370px,44cqw);align-items:stretch;gap:14px}
.app.is-landscape.view-home .card-meta{width:100%}
.app.is-landscape.view-home .central-title{font-size:26px}
.app.is-landscape.view-home .queue-strip{display:none}
.app.is-landscape.view-home .home-controls{justify-content:start}
.app.is-landscape.view-home.pack-free .frame-corners{width:calc(min(60cqh,252px) + 30px)}
.app.is-landscape.view-home.pack-misthand .home-vertical{display:none}
@media (prefers-reduced-motion:reduce){
  .app.view-home .ctl-play,.app.view-home .ctl-step,.app.view-home .queue-item{transition:none}
}

/* ================================================================
   rhythm 改 Folia 形态（clean-room 只借形态）+ 按曲风变样子
   主页：整面拼贴墙（直角黑缝/邻格压暗/格内小歌名）+ 中央焦点格
   膨胀成大方格小播放器；播放页：封面溶解模糊压暗 + 巨字歌词占
   大半屏逐字点亮弹跳、白字辉光轻色散，控件退小胶囊静止淡出。
   曲风变量 --genre-* 由 genreMood.ts 推断注入（见 genre-* 类）。
   动画只 transform/opacity；压暗用黑罩不用 filter；模糊封顶
   24px（背景层既有规则，安卓 style.css 降 12px）。
   治怪：中央格真居中、上下留白均衡（墙铺满无黑洞）、序号在格顶
   与歌名分离、细进度只在中央格一处（主页底部胶囊让位隐藏）。
   ================================================================ */
/* ---- 主页拼贴墙 ---- */
.folia-home{position:absolute;inset:0;z-index:1;overflow:clip;background:#000;color:#fff}
.folia-wall{position:absolute;background:#000}
.folia-cell{position:absolute;overflow:hidden;border-radius:0;padding:0;text-align:left;
  background:transparent;transition:transform 880ms cubic-bezier(.22,1.14,.36,1),opacity 420ms ease;
  transition-delay:var(--sq-delay,0ms);will-change:transform}
.folia-cell .cover-fill,.folia-cell .cell-fallback{position:absolute;inset:1px;width:calc(100% - 2px);height:calc(100% - 2px)}
/* 邻格压暗：距中心越远黑罩越厚（静态 opacity，不逐帧重栅格） */
.folia-cell::after{content:'';position:absolute;inset:1px;background:#000;pointer-events:none}
.folia-cell.dim-0::after{opacity:.18}
.folia-cell.dim-1::after{opacity:.38}
.folia-cell.dim-2::after{opacity:.56}
.folia-cell.dim-3::after{opacity:.7}
.folia-cell.on{box-shadow:inset 0 0 0 2px var(--genre-accent,#ffb37a)}
.folia-cell-title{position:absolute;left:6px;right:6px;bottom:5px;z-index:1;
  font-size:10.5px;line-height:1.25;color:rgba(255,255,255,.92);
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
  text-shadow:0 1px 6px rgba(0,0,0,.9),0 0 2px rgba(0,0,0,.8)}
/* 曲风明暗：整墙再压一层（中央格在罩之上保持全彩） */
.folia-home::after{content:'';position:absolute;inset:0;z-index:1;pointer-events:none;
  background:#000;opacity:calc(var(--genre-veil,.6)*.32)}
/* ---- 中央膨胀格 = 小播放器 ---- */
.folia-central{position:absolute;z-index:2;outline:2px solid rgba(255,255,255,.92);
  overflow:hidden;border-radius:6px;cursor:pointer;background:#14161c;
  outline:1.5px solid color-mix(in srgb,var(--cover-accent) 78%,var(--genre-accent,#ffb37a));
  outline-offset:0;
  box-shadow:0 34px 90px rgba(0,0,0,.72),
    0 0 44px color-mix(in srgb,var(--cover-accent) 42%,transparent),
    0 0 90px color-mix(in srgb,var(--genre-accent,#ffb37a) 26%,transparent);
  animation:foliaIn var(--m-show) var(--ease-out) backwards;
  transition:transform var(--m-show) var(--ease-out),opacity var(--m-show) var(--ease-out)}
@keyframes foliaIn{from{opacity:0;transform:scale(.86)}}
.folia-central .cover-fill,.folia-central .cell-fallback{
  position:absolute;inset:0;width:100%;height:100%;
  filter:brightness(1.06) saturate(1.12)}
.folia-scrim{position:absolute;inset:0;pointer-events:none;
  background:linear-gradient(180deg,rgba(0,0,0,.34),transparent 26%,transparent 44%,rgba(0,0,0,.82) 88%)}
.folia-top{position:absolute;top:10px;left:12px;right:12px;z-index:1;
  display:flex;justify-content:space-between;align-items:center;gap:8px}
.folia-index,.folia-genre{padding:4px 10px;border-radius:999px;font-size:11px;
  letter-spacing:.14em;color:#fff;background:rgba(8,10,14,.44);
  border:1px solid rgba(255,255,255,.26)}
.folia-index{font-family:ui-monospace,Menlo,monospace}
.folia-genre{color:var(--genre-accent,#ffb37a);border-color:color-mix(in srgb,var(--genre-accent,#ffb37a) 55%,transparent)}
.folia-meta{position:absolute;left:16px;right:16px;bottom:14px;z-index:1}
.folia-title{margin:0;font-size:24px;font-weight:800;line-height:1.2;letter-spacing:.01em;
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
  text-shadow:0 2px 14px rgba(0,0,0,.65)}
.folia-artist{margin:4px 0 0;font-size:13px;color:rgba(255,255,255,.78);
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.folia-lyric{margin:6px 0 0;min-height:19px;font-size:13px;line-height:1.45;
  color:color-mix(in srgb,var(--genre-accent,#ffb37a) 72%,#fff);
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.folia-controls{display:flex;align-items:center;gap:10px;margin-top:10px}
.folia-play{width:52px;height:52px;flex:none;border-radius:50%;display:grid;place-items:center;
  background:#fff;color:#111;font-size:17px;box-shadow:0 12px 30px rgba(0,0,0,.45);
  transition:transform var(--m-fast) var(--ease-out)}
.folia-play:active{transform:scale(.92)}
.folia-step{width:40px;height:40px;flex:none;border-radius:50%;display:grid;place-items:center;
  font-size:15px;color:#fff;background:rgba(10,13,18,.5);
  border:1px solid rgba(255,255,255,.3);
  transition:transform var(--m-fast) var(--ease-out)}
.folia-step:active{transform:scale(.92)}
.folia-expand{margin-left:auto;height:38px;padding:0 16px;border-radius:999px;
  font-size:13px;letter-spacing:.12em;color:#fff;background:rgba(10,13,18,.5);
  border:1px solid rgba(255,255,255,.34);
  transition:transform var(--m-fast) var(--ease-out)}
.folia-expand:active{transform:scale(.94)}
.folia-progress{display:block;height:3px;margin-top:12px;border-radius:2px;
  background:rgba(255,255,255,.26);overflow:hidden}
.folia-progress i{display:block;height:100%;width:100%;border-radius:2px;
  background:var(--genre-accent,#ffb37a);transform-origin:0 50%;
  transition:transform var(--m-move) linear}
/* 展开进舞台：中央格放大溶解、墙退后（同一空间连续，只 transform/opacity） */
/* 展开：整墙变暗淡出到近黑约0.5秒→歌词页淡入推近，不共享元素放大 */
.folia-home.expanding .folia-central{transform:scale(.985);opacity:.1}
.folia-home.expanding .folia-wall{opacity:.06;filter:brightness(.32) saturate(.6)}
.folia-wall{transition:opacity 500ms cubic-bezier(.4,0,.2,1),filter 500ms cubic-bezier(.4,0,.2,1)}
.app.pack-rhythm.view-now .stage{animation:stageWallIn 560ms cubic-bezier(.22,1,.36,1) both}
@keyframes stageWallIn{from{opacity:0;transform:scale(1.08)}to{opacity:1;transform:scale(1)}}
.now.contracting .stage{animation:stageWallOut 380ms cubic-bezier(.4,0,.2,1) both}
@keyframes stageWallOut{from{opacity:1;transform:scale(1)}to{opacity:0;transform:scale(.985)}}
/* 主页顶栏压在墙上：白字+暗影保可读；底部胶囊让位给中央格细进度 */
.app.view-home.pack-rhythm .top-capsule{color:#fff;text-shadow:0 1px 10px rgba(0,0,0,.85)}
.app.view-home.pack-rhythm .top-pl{color:rgba(255,255,255,.82)}
.app.view-home.pack-rhythm .top-ico{background:rgba(8,10,14,.44);color:#fff}
.app.view-home.pack-rhythm .capsule{display:none!important}
/* 主页标题随曲风微变（形态主差异在播放页） */
.folia-home.genre-gufeng .folia-title,.folia-home.genre-jazz .folia-title,
.folia-home.genre-folk .folia-title{font-family:var(--serif);letter-spacing:.08em}
.folia-home.genre-jazz .folia-title{font-style:italic}
.folia-home.genre-rap .folia-title,.folia-home.genre-rock .folia-title{
  font-weight:900;font-style:italic;letter-spacing:-.01em}
.folia-home.genre-melancholy .folia-title{font-weight:500;letter-spacing:.16em}
.folia-home.genre-electronic .folia-title{letter-spacing:.06em}
/* 三套墙包格面处理真拉开（几何见 foliaGeom）：slant 斜切格+左对齐大标题；
   bravais 无字磁贴墙、格面不压暗只靠黑缝，中央卡直角无圆角；
   rhythm 保持规则拼贴+曲风压暗原样。 */
.app.pack-slant .folia-cell .cover-fill,.app.pack-slant .folia-cell .cell-fallback{
  clip-path:polygon(0 0,100% 0,92% 100%,0 100%)}
.app.pack-slant .folia-cell::after{clip-path:polygon(0 0,100% 0,92% 100%,0 100%)}
.app.pack-slant .folia-title{font-style:italic;font-weight:900;transform:skewX(-6deg);transform-origin:0 100%}
.app.pack-slant .folia-central{border-radius:2px}
.app.pack-bravais .folia-cell-title{display:none}
.app.pack-bravais .folia-cell.dim-0::after{opacity:.04}
.app.pack-bravais .folia-cell.dim-1::after{opacity:.14}
.app.pack-bravais .folia-cell.dim-2::after{opacity:.26}
.app.pack-bravais .folia-cell.dim-3::after{opacity:.4}
.app.pack-bravais .folia-central{border-radius:0}
.app.pack-bravais .folia-title{font-weight:900;letter-spacing:-.01em}
.app.view-home.pack-slant .capsule,.app.view-home.pack-bravais .capsule{display:none!important}

/* ---- 播放页 Folia 沉浸 + 曲风形态 ---- */
.app.pack-rhythm.view-now .bg-layer.front{opacity:.46}
.app.pack-rhythm .stage::before{content:'';position:absolute;inset:0;z-index:0;
  pointer-events:none;
  background:radial-gradient(96% 72% at 50% 42%,transparent 30%,rgba(0,0,0,.58) 100%),
    linear-gradient(180deg,rgba(0,0,0,.34),transparent 30%,transparent 66%,rgba(0,0,0,.6));
  opacity:calc(.45 + var(--genre-veil,.6)*.55)}
.app.pack-rhythm.view-now .stage{padding-left:7cqw;padding-right:7cqw}
.app.pack-rhythm .lyric-camera{justify-content:center;width:100%}
.app.pack-rhythm .rhythm-lyric{max-width:92cqw;font-weight:var(--genre-weight,800);
  color:#fff;justify-content:center;text-align:center;
  text-shadow:2px 0 rgba(255,64,96,.32),-2px 0 rgba(64,196,255,.32),
    0 3px 18px rgba(0,0,0,.8),
    0 0 26px color-mix(in srgb,var(--genre-accent,#ffb37a) 62%,transparent)}
.app.pack-rhythm .rhythm-lyric .lyr-ch.active{color:var(--genre-accent,#ffb37a)}
.app.pack-rhythm .stage-dim{color:rgba(255,255,255,.52);text-align:center}
/* 对齐随曲风：说唱/摇滚/民谣靠左，古风靠右（竖排贴右），其余居中 */
.app.pack-rhythm .stage.genre-align-left .lyric-camera{justify-content:flex-start}
.app.pack-rhythm .stage.genre-align-right .lyric-camera{justify-content:flex-end}
.app.pack-rhythm .stage.genre-align-left{align-items:flex-start;text-align:left}
.app.pack-rhythm .stage.genre-align-left .rhythm-lyric{justify-content:flex-start;text-align:left}
.app.pack-rhythm .stage.genre-align-left .stage-dim{text-align:left}
.app.pack-rhythm .stage.genre-align-right{align-items:flex-end;text-align:right}
.app.pack-rhythm .stage.genre-align-right .stage-dim{text-align:right}
.app.pack-rhythm .stage.genre-align-center{align-items:center;text-align:center}
/* 各曲风字形：竖排类衬线拉字距，散布类重字斜压，弧线类轻盈 */
.app.pack-rhythm .genre-gufeng .rhythm-lyric{font-family:var(--serif);letter-spacing:.12em}
.app.pack-rhythm .genre-melancholy .rhythm-lyric{letter-spacing:.14em}
.app.pack-rhythm .genre-rap .rhythm-lyric,.app.pack-rhythm .genre-rock .rhythm-lyric{
  font-style:italic;letter-spacing:-.02em;font-size:calc(var(--lyr-size,17vw)*.98)}
.app.pack-rhythm .genre-electronic .rhythm-lyric{letter-spacing:.07em}
.app.pack-rhythm .genre-jazz .rhythm-lyric{font-family:var(--serif);font-style:italic}
.app.pack-rhythm .genre-folk .rhythm-lyric{font-family:var(--serif);letter-spacing:.05em}
.app.pack-rhythm .genre-ballad .rhythm-lyric{letter-spacing:.03em}
/* 竖排形态占高：给足舞台高，字号收一档防溢出 */
.app.pack-rhythm .variant-vertical .rhythm-lyric{max-height:62cqh;margin:0;font-size:calc(var(--lyr-size,17vw)*.78);line-height:1.34}
/* 未唱字也保持白字可读（点亮靠透明度+辉光色差分层） */
.app.pack-rhythm.view-now .cam-ch{opacity:calc(.62 + .38*var(--cp,0))!important}
/* 控件退小胶囊 + 静止淡出（顶栏/FAB 既有 chrome-idle 规则同步淡） */
.app.pack-rhythm.view-now .capsule{min-height:48px;border-radius:999px;
  background:rgba(10,12,18,.55)}
.app.pack-rhythm.view-now.chrome-idle .capsule{opacity:0;pointer-events:none;
  transform:translateY(14px)}
.app.is-landscape.pack-rhythm.view-now.chrome-idle .capsule{
  transform:translateX(-50%) translateY(14px)}

/* ---- 横屏：墙更宽（8×4），中央格居中 ---- */

.app.is-landscape .folia-meta{left:12px;right:12px;bottom:10px}
.app.is-landscape .folia-title{font-size:19px}
.app.is-landscape .folia-artist{font-size:12px;margin-top:2px}
.app.is-landscape .folia-lyric{min-height:16px;font-size:12px;margin-top:3px}
.app.is-landscape .folia-controls{gap:6px;margin-top:7px}
.app.is-landscape .folia-play{width:40px;height:40px;font-size:14px}
.app.is-landscape .folia-step{width:30px;height:30px;font-size:12px}
.app.is-landscape .folia-expand{height:32px;padding:0 10px;font-size:12px}
.app.is-landscape .folia-progress{margin-top:8px}
.app.is-landscape .folia-top{top:8px;left:9px;right:9px}
.app.is-landscape .folia-index,.app.is-landscape .folia-genre{font-size:10px;padding:3px 8px}
.app.is-landscape.pack-rhythm.view-now .stage{padding-left:9cqw;padding-right:9cqw}

@media (prefers-reduced-motion:reduce){
  .folia-central,.folia-wall,.folia-cell,.folia-play,.folia-step,.folia-expand{
    animation:none!important;transition:none!important}
  .folia-progress i{transition:none}
}
</style>

<style>.splash{position:fixed;inset:0;z-index:99;background:#161616;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;color:#f3ead9}.splash img{width:112px;height:112px;border-radius:26px;animation:sp 1.2s cubic-bezier(.34,1.56,.64,1) both}.splash p{letter-spacing:.55em;text-indent:.55em;font-size:12px}@keyframes sp{0%{transform:translateY(24px) scale(.82);opacity:0}55%{transform:translateY(-8px) scale(1.04);opacity:1}100%{transform:none;opacity:1}}
/* ===== 五套播放架构·手机（与桌面同骨架）===== */
/* 斜切：顶部斜切封面横幅 + 下方左对齐歌词列 */
.app.pack-slant.view-now .stage{justify-content:flex-start;padding-top:15vh}
.arch-slant-banner{position:absolute;left:0;right:0;top:0;height:24vh;overflow:hidden;clip-path:polygon(0 0,100% 0,100% 78%,0 100%);z-index:1}
.arch-slant-banner img{width:100%;height:100%;object-fit:cover;filter:brightness(.72) saturate(.85)}
.arch-slant-banner p{position:absolute;left:20px;bottom:16%;margin:0;font-size:22px;font-weight:800;color:#fff;transform:skewX(-6deg)}
.arch-slant-banner small{display:block;font-size:12px;letter-spacing:.24em;color:rgba(255,255,255,.72);margin-top:4px}
.app.pack-slant.view-now .split{justify-content:flex-start;text-align:left}
.app.pack-slant.view-now .stage-dim,.app.pack-slant.view-now .stage-trans{text-align:left}
/* 雾字：亮雾墨字竖排（唯一亮色） */
.app.pack-misthand.view-now .stage{color:#1c1e22}
.app.pack-misthand.view-now .mist-ch{color:rgba(28,30,34,.4)}
.app.pack-misthand.view-now .mist-ch.sung{color:rgba(28,30,34,.8)}
.app.pack-misthand.view-now .mist-ch.active{color:#101215}
.app.pack-misthand.view-now .stage-dim,.app.pack-misthand.view-now .stage-trans{color:rgba(28,30,34,.52)}
.app.pack-misthand.view-now .lyric-echo,.app.pack-misthand.view-now .particles{display:none}
/* 律动：中央格有界海报，格外拼贴格线 */
.arch-rhythm-cell{position:absolute;left:7vw;right:7vw;top:12%;bottom:16%;border:2px solid var(--accent,#aebfff);box-shadow:0 0 0 3px rgba(0,0,0,.85),0 0 44px rgba(174,191,255,.3);pointer-events:none;z-index:1}
.app.pack-rhythm.view-now .stage{background:repeating-linear-gradient(90deg,transparent 0 calc(25vw - 3px),rgba(0,0,0,.65) calc(25vw - 3px) 25vw),repeating-linear-gradient(0deg,transparent 0 calc(14.28vh - 3px),rgba(0,0,0,.65) calc(14.28vh - 3px) 14.28vh)}
.app.pack-rhythm.view-now .lyric-camera{max-width:78vw;margin:0 auto}
/* 展柜：玻璃卡陈列，封面卡头+卡内歌词 */
.app.pack-free.view-now .stage{margin:11vh 7vw 15vh;border:1px solid rgba(255,255,255,.24);border-radius:24px;background:linear-gradient(165deg,rgba(255,255,255,.09),rgba(255,255,255,.02) 55%);box-shadow:0 36px 90px rgba(0,0,0,.6),inset 0 1px 0 rgba(255,255,255,.28);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);overflow:hidden}
.arch-free-head{display:flex;flex-direction:column;align-items:center;gap:10px;padding-top:22px;z-index:2}
.arch-free-head img{width:92px;height:92px;border-radius:12px;object-fit:cover;box-shadow:0 16px 38px rgba(0,0,0,.55)}
.arch-free-head p{margin:0;font-size:12.5px;letter-spacing:.16em;color:rgba(240,244,242,.66)}
.card-lyric{display:flex;flex-wrap:wrap;justify-content:center;gap:4px 2px;text-align:center;padding:0 18px}
.card-ch{font-size:clamp(26px,7.6vw,38px);font-weight:700;color:rgba(240,244,242,.42)}
.card-ch.sung{color:rgba(240,244,242,.85)}
.card-ch.active{color:#fff}
/* 无界：字砖墙，每字一块砖+全屏格线 */
.app.pack-bravais.view-now .stage{background:repeating-linear-gradient(90deg,transparent 0 calc(25vw - 3px),rgba(0,0,0,.88) calc(25vw - 3px) 25vw),repeating-linear-gradient(0deg,transparent 0 calc(14.28vh - 3px),rgba(0,0,0,.88) calc(14.28vh - 3px) 14.28vh)}
.tile-lyric{display:flex;flex-wrap:wrap;justify-content:center;gap:6px;padding:0 10px}
.tile-ch{display:inline-flex;align-items:center;justify-content:center;min-width:1.5em;min-height:1.5em;font-size:clamp(30px,9vw,46px);font-weight:800;background:rgba(4,6,9,.74);border:1px solid rgba(255,255,255,.18);color:rgba(240,244,242,.45)}
.tile-ch.sung{color:rgba(240,244,242,.9)}
.tile-ch.active{background:var(--accent,#e879c6);color:#0a0c10}
.app.pack-bravais.view-now .lyric-echo,.app.pack-free.view-now .lyric-echo{display:none}

/* 三种播放页·手机：斜置墙+列表 / 字母漂浮拼合 / 巨字发光色散小译文 */
.arch-slant-list{list-style:none;margin:0;padding:0 22px;display:flex;flex-direction:column;gap:10px;z-index:2}
.arch-slant-list li{font-size:15px;color:rgba(240,244,242,.4);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.arch-slant-list li::before{content:'— ';color:var(--accent,#fff)}
.app.pack-slant.view-now .split-token{font-style:normal}
.app.pack-misthand.view-now .mist-ch{transition:transform .9s cubic-bezier(.22,1.4,.36,1),opacity .6s}
.app.pack-misthand.view-now .mist-ch:not(.sung):not(.active){transform:translate(calc(var(--vx,0px) * 3),calc(var(--vy,0px) * 3)) rotate(calc(var(--vr,0deg) * 1.6)) scale(.84);opacity:.36}
.app.pack-misthand.view-now .mist-ch.sung,.app.pack-misthand.view-now .mist-ch.active{transform:none}
.app.pack-rhythm.view-now .rhythm-lyric .lyr-ch{text-shadow:2px 0 rgba(255,60,80,.55),-2px 0 rgba(60,200,255,.55),0 0 34px rgba(255,255,255,.4)}
.app.pack-rhythm.view-now .stage-trans{font-size:13px;letter-spacing:.14em;opacity:.75}

/* ===== 2026-12-12 手机三套对齐桌面最终形态（墨迹残影/漂浮拼合/巨字发光）=====
   此前手机 slant 是斜切横幅、misthand 是亮雾竖排，与桌面三套对不上（用户说手机怪）。
   本块覆盖为同明暗同构图：浅雾深墨 / 深绿星雾薄荷衬线 / 深底巨字色散。 */
/* 一 墨迹残影：浅雾底、深墨衬线大字自由落位、上一行残影、底部三行 */
.app.pack-slant.view-now .stage{background:radial-gradient(80% 62% at 32% 24%,rgba(244,242,248,.96),rgba(222,218,234,.92) 55%,rgba(198,192,218,.94));justify-content:center;padding:calc(var(--sa-t) + 12cqh) 8cqw calc(var(--sa-b) + 12cqh);color:#232038}
.app.pack-slant.view-now .arch-slant-banner,.app.pack-slant.view-now .arch-slant-list,.app.pack-slant.view-now .slant-rule,.app.pack-slant.view-now .lyric-echo,.app.pack-slant.view-now .particles{display:none!important}
.app.pack-slant.view-now .now-glow{opacity:.5;filter:blur(30px) saturate(.85) brightness(1.28)}
.app.pack-slant.view-now .split{justify-content:flex-start;text-align:left;max-width:86vw}
.app.pack-slant.view-now .split-token{font-family:var(--serif);font-style:normal;font-weight:700;color:rgba(96,88,140,.5);text-shadow:none;font-size:calc(var(--lyr-size,15vw)*.92);line-height:1.08;transform:translateY(calc(var(--ty,0px)*.6)) rotate(calc(var(--rot,0deg)*.35))}
.app.pack-slant.view-now .split-token.key{font-size:calc(var(--lyr-size,15vw)*.92);color:rgba(28,26,52,.5)}
.app.pack-slant.view-now .split-token.sung{color:rgba(28,26,52,.82)}
.app.pack-slant.view-now .stage-dim-prev{position:absolute;left:8vw;top:11vh;width:auto;max-width:74vw;text-align:left;font-family:var(--serif);font-size:clamp(20px,5.6vw,28px);font-weight:500;color:rgba(44,42,78,.42);white-space:nowrap;overflow:hidden}
.app.pack-slant.view-now .stage-dim-next{display:none}
.app.pack-slant.view-now .stage-trans{display:none}
/* 二 漂浮拼合：深绿星雾、薄荷衬线斜体、入场散布飞回、上一行右侧竖列、下一行半拼预告 */
.app.pack-misthand.view-now .stage{background:radial-gradient(75% 85% at 50% 42%,rgba(10,38,32,.55),rgba(2,10,9,.96) 82%);color:#d9fff0;justify-content:center;padding:calc(var(--sa-t) + 10cqh) 10cqw calc(var(--sa-b) + 12cqh)}
.app.pack-misthand.view-now .now-glow{opacity:.34;filter:blur(30px) saturate(.7) brightness(.4) hue-rotate(18deg)}
.app.pack-misthand.view-now .mist-vertical{display:none}
.app.pack-misthand.view-now .mist-lyric{display:flex;flex-wrap:wrap;justify-content:center;align-content:center;max-width:86vw;line-height:1.42}
.app.pack-misthand.view-now .mist-ch{font-family:var(--serif);font-style:italic;font-weight:600;font-size:calc(var(--lyr-size,13vw)*.8);color:rgba(176,205,220,.62);opacity:.55;writing-mode:horizontal-tb;animation:mistFloatIn .72s cubic-bezier(.45,0,.2,1) backwards;transition:opacity .45s,color .4s,text-shadow .4s;transform:none}
@keyframes mistFloatIn{from{transform:translate(var(--fx,0),var(--fy,0)) rotate(var(--fr,0deg)) scale(.72)}to{transform:none}}
.app.pack-misthand.view-now .mist-ch.sung{color:#c9ffe9;opacity:.92;text-shadow:0 0 22px rgba(140,255,210,.5),0 0 5px rgba(220,255,240,.6);transform:none}
.app.pack-misthand.view-now .mist-ch.active{color:#fff;opacity:1;scale:1.18;text-shadow:0 0 40px rgba(160,255,220,.9),0 0 10px #fff;transform:none;animation:mistFloatIn .72s cubic-bezier(.45,0,.2,1) backwards}
.app.pack-misthand.view-now .stage-dim-prev{position:absolute;right:5vw;top:16%;width:auto;max-height:52vh;writing-mode:vertical-rl;font-family:var(--serif);font-size:15px;letter-spacing:.28em;color:rgba(170,255,222,.34);white-space:nowrap;overflow:hidden;-webkit-mask-image:linear-gradient(180deg,transparent,#000 16%,#000 84%,transparent);mask-image:linear-gradient(180deg,transparent,#000 16%,#000 84%,transparent)}
.app.pack-misthand.view-now .stage-dim-next{font-family:var(--serif);font-style:italic;font-size:clamp(18px,5vw,26px);color:rgba(190,220,230,.48);text-align:center;margin-top:5vh}
.app.pack-misthand.view-now .stage-trans{color:rgba(200,255,235,.45);text-align:center}
/* 三 巨字发光：深底、未唱柔光白整行在场、已唱色散、当前字虚线框、字号沿行递减、几何母题 */
.app.pack-rhythm.view-now .stage{background:radial-gradient(80% 85% at 18% 88%,rgba(210,230,220,.14),transparent 46%),radial-gradient(90% 90% at 50% 40%,rgba(6,42,34,.55),rgba(2,16,13,.96) 82%);justify-content:center;padding:calc(var(--sa-t) + 8cqh) 6cqw calc(var(--sa-b) + 10cqh)}
.app.pack-rhythm.view-now .arch-rhythm-cell{display:none}
.app.pack-rhythm.view-now .stage::before{content:'';position:absolute;inset:0;pointer-events:none;opacity:.5;background:linear-gradient(rgba(200,230,220,.05) 1px,transparent 1px),linear-gradient(90deg,rgba(200,230,220,.05) 1px,transparent 1px);background-size:14vw 14vw;-webkit-mask-image:radial-gradient(75% 70% at 50% 45%,#000 30%,transparent 82%);mask-image:radial-gradient(75% 70% at 50% 45%,#000 30%,transparent 82%)}
.app.pack-rhythm.view-now .stage::after{content:'';position:absolute;right:9vw;top:13vh;width:17vw;height:17vw;border:1px solid rgba(210,240,230,.16);border-radius:50%;pointer-events:none}
.app.pack-rhythm.view-now .now-glow{opacity:.3;filter:blur(30px) saturate(.95) brightness(.45) hue-rotate(14deg)}
.app.pack-rhythm.view-now .lyric-camera{max-width:90vw;margin:0}
.app.pack-rhythm.view-now .rhythm-lyric{justify-content:flex-start;max-width:90vw}
.app.pack-rhythm.view-now .rhythm-lyric .lyr-ch{font-family:var(--serif);font-weight:600;color:rgba(240,248,246,.96);opacity:.84;text-shadow:0 0 22px rgba(255,255,255,.38);font-size:calc(var(--lyr-size,15vw)*(1.16 - var(--i,0)/max(var(--n,1),1)*.52));line-height:1.12;padding:.03em .05em;border:1.5px dashed transparent;transition:border-color .12s linear,opacity .3s,text-shadow .3s}
.app.pack-rhythm.view-now .rhythm-lyric .lyr-ch.sung{opacity:.97;text-shadow:0 0 26px rgba(255,255,255,.5),3px 0 rgba(255,70,90,.55),-3px 0 rgba(70,200,255,.55)}
.app.pack-rhythm.view-now .rhythm-lyric .lyr-ch.active{opacity:1;color:#fff;border-color:rgba(255,255,255,.75);text-shadow:0 0 52px rgba(255,255,255,.9),0 0 14px #fff,4px 0 rgba(255,70,90,.75),-4px 0 rgba(70,200,255,.75)}
.app.pack-rhythm.view-now .stage-dim-prev,.app.pack-rhythm.view-now .stage-dim-next{display:none}
.app.pack-rhythm.view-now .stage-trans{color:rgba(235,248,244,.55);text-align:center}
/* 底部三行（墨迹/巨字共用，桌面同口径：原文/译文或歌手/歌名） */
.stage-foot{position:absolute;left:50%;bottom:calc(var(--sa-b) + 84px);transform:translateX(-50%);text-align:center;font-size:14px;line-height:1.65;letter-spacing:.06em;z-index:2;pointer-events:none;width:max-content;max-width:88cqw}
.stage-foot p{margin:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.app.pack-slant.view-now .stage-foot{color:rgba(60,55,95,.55)}
.app.pack-slant.view-now .stage-foot .is-cur{color:rgba(38,34,72,.85);font-weight:600}
.app.pack-rhythm.view-now .stage-foot{color:rgba(235,248,244,.5)}
.app.pack-rhythm.view-now .stage-foot .is-cur{color:rgba(240,248,246,.88);font-weight:600}
.stage-foot p:last-child{filter:blur(1px);opacity:.7}
@media (prefers-reduced-motion:reduce){.app.pack-misthand.view-now .mist-ch{animation:none!important}}

/* 0556 截图修正：旧竖排版式/玻璃板/底部行定位 */
.app.pack-slant.view-now .stage,.app.pack-misthand.view-now .stage,.app.pack-rhythm.view-now .stage{position:relative}
.app.pack-slant.view-now .lyric-camera,.app.pack-misthand.view-now .lyric-camera,.app.pack-rhythm.view-now .lyric-camera{background:none!important;border:0!important;box-shadow:none!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important;padding:0!important;writing-mode:horizontal-tb!important;max-height:none}
.app.pack-slant.view-now .split,.app.pack-misthand.view-now .mist-lyric,.app.pack-rhythm.view-now .rhythm-lyric{writing-mode:horizontal-tb!important;max-height:none;flex-direction:row}
.app.pack-misthand.view-now .mist-ch,.app.pack-rhythm.view-now .lyr-ch{writing-mode:horizontal-tb!important}
.app.pack-slant.view-now .stage-nolyric{color:rgba(60,55,95,.6);text-align:center}
.app.pack-misthand.view-now .stage-nolyric{color:rgba(200,255,235,.5);text-align:center}
.app.pack-rhythm.view-now .stage-nolyric{color:rgba(235,248,244,.5);text-align:center}

.app.pack-slant.view-now .split-token,.app.pack-slant.view-now .split-token.key{background:none!important;box-shadow:none!important;border:0!important}
.app.pack-slant.view-now .stage-foot,.app.pack-rhythm.view-now .stage-foot{position:fixed;bottom:calc(var(--sa-b) + 84px);left:50%;transform:translateX(-50%)}

.app.pack-slant.view-now .lyric-camera{clip-path:none!important}
.app.pack-slant.view-now .split{transform:rotate(-1deg)}

/* 2026-12-12 横屏三套收紧（844×390 截图实测）：舞台上下 padding 按 vh
   在矮屏把巨字+流内小字挤到底部三行上互相压字。横屏改固定留白，
   底部三行贴控制舱上方，流内 dim/trans 与三行重复直接撤掉。 */
.app.is-landscape.pack-slant.view-now .stage,
.app.is-landscape.pack-misthand.view-now .stage,
.app.is-landscape.pack-rhythm.view-now .stage{padding:calc(var(--sa-t) + 58px) 7cqw calc(var(--sa-b) + 112px)}
.app.is-landscape.pack-slant.view-now .stage-dim,
.app.is-landscape.pack-slant.view-now .stage-trans,
.app.is-landscape.pack-rhythm.view-now .stage-dim,
.app.is-landscape.pack-rhythm.view-now .stage-trans{display:none}
.app.is-landscape.pack-slant.view-now .stage-foot,
.app.is-landscape.pack-rhythm.view-now .stage-foot{bottom:calc(var(--sa-b) + 84px);font-size:12.5px;line-height:1.5}
.app.is-landscape.pack-misthand.view-now .stage-dim-next{margin-top:2.5cqh;font-size:clamp(15px,4.5cqh,20px)}
.app.is-landscape.pack-misthand.view-now .stage-trans{font-size:12.5px}
.app.is-landscape.pack-slant.view-now .stage-dim-prev{top:calc(var(--sa-t) + 64px);font-size:clamp(16px,5cqh,22px)}

/* ===== 第三套对角手写 / 第四套运镜海报 / 主页拖墙（2026-12-12，clean-room，与桌面同形态）===== */
.app.pack-rhythm.view-now .stage,.app.pack-free.view-now .stage,.app.pack-bravais.view-now .stage{position:relative;overflow:hidden}
.app.pack-rhythm.view-now .stage-dim,.app.pack-rhythm.view-now .stage-trans,
.app.pack-free.view-now .stage-dim,.app.pack-free.view-now .stage-trans,
.app.pack-bravais.view-now .stage-dim,.app.pack-bravais.view-now .stage-trans,
.app.pack-rhythm.view-now .lyric-echo,.app.pack-free.view-now .lyric-echo,
.app.pack-rhythm.view-now .particles,.app.pack-bravais.view-now .particles{display:none!important}
.app.pack-rhythm.view-now .stage::after,.app.pack-rhythm.view-now .now-glow,
.app.pack-free.view-now .now-glow,
.app.pack-rhythm.view-now .stage-nolyric,.app.pack-free.view-now .stage-nolyric,
.app.pack-bravais.view-now .stage-nolyric{display:none!important}
.app.pack-free.view-now .stage{margin:0;border:0;border-radius:0;background:none;box-shadow:none;backdrop-filter:none;-webkit-backdrop-filter:none}
/* 全屏铺满（竖/横屏）：必须显式清掉旧巨字版式留下的 max-width:90vw
   （rhythm）与 .stage>* 的 max-width:100% 上限，否则 lyric-camera 被
   钳在 90vw 左对齐，右边露出约 10% 深绿 stage 底色竖条；强转横屏时
   vw 还是物理竖屏宽，缺口更大。height/margin 同理锁死。 */
.app.pack-rhythm.view-now .lyric-camera,.app.pack-free.view-now .lyric-camera{
  position:absolute;inset:0;width:100%;height:100%;max-width:none;max-height:none;margin:0;
  background:none!important;border:0!important;
  box-shadow:none!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important;padding:0!important}
.app.pack-rhythm.view-now .stage,.app.pack-free.view-now .stage,.app.pack-bravais.view-now .stage{margin:0;align-self:stretch}
.brush-stage,.camspace-stage{width:100%;height:100%;max-width:none;max-height:none}
/* 对角手写亮雾底：封面全幅模糊亮上暗下 */
.app.pack-rhythm.view-now .bg-layer.front{opacity:.96}
.app.pack-rhythm.view-now .bg-veil{background:linear-gradient(180deg,rgba(246,248,252,.36),rgba(220,228,240,.10) 34%,rgba(24,30,44,.36) 78%,rgba(10,14,24,.64))!important}
.app.pack-rhythm.view-now .stage::before{display:none}
.brush-stage{position:absolute;inset:0;color:#141c30;overflow:hidden}
.brush-bokeh{position:absolute;inset:-6%;pointer-events:none;opacity:.55;animation:brushDrift 26s ease-in-out infinite alternate}
.brush-bokeh i{position:absolute;border-radius:50%;
  background:radial-gradient(circle at 34% 30%,rgba(255,255,255,.85),rgba(255,255,255,.14) 55%,transparent 72%);
  box-shadow:inset 0 0 0 1px rgba(255,255,255,.28)}
.brush-bokeh i:nth-child(1){left:10%;top:14%;width:26cqw;height:26cqw;opacity:.5}
.brush-bokeh i:nth-child(2){left:64%;top:7%;width:17cqw;height:17cqw;opacity:.42}
.brush-bokeh i:nth-child(3){left:34%;top:56%;width:12cqw;height:12cqw;opacity:.36}
.brush-bokeh i:nth-child(4){left:82%;top:50%;width:20cqw;height:20cqw;opacity:.3}
.brush-bokeh i:nth-child(5){left:20%;top:74%;width:10cqw;height:10cqw;opacity:.4}
@keyframes brushDrift{from{transform:translate3d(-1.2%,-.8%,0)}to{transform:translate3d(1.4%,1.1%,0)}}
.brush-line{position:absolute;left:4cqw;right:4cqw;top:9cqh;margin:0;text-align:left;
  font-family:"Ma Shan Zheng","Zhi Mang Xing","KaiTi","STKaiti",var(--serif);
  font-weight:700;line-height:1.18;letter-spacing:.01em;color:#16203a;
  font-size:clamp(40px,15.5cqw,120px)}
.app.is-landscape .brush-line{left:3.5cqw;right:3.5cqw;top:8cqh;font-size:clamp(44px,min(23cqh,12cqw),180px)}
.brush-block{display:inline-block;vertical-align:baseline;white-space:nowrap}
.brush-fog{position:absolute;inset:-4%;pointer-events:none;
  background:
    radial-gradient(72% 26% at 50% 58%,rgba(250,252,255,.62),rgba(232,238,250,.2) 56%,transparent 80%),
    radial-gradient(40% 24% at 22% 26%,rgba(255,255,255,.42),transparent 72%),
    radial-gradient(34% 20% at 76% 18%,rgba(255,255,255,.36),transparent 72%),
    radial-gradient(circle at 13% 71%,rgba(26,36,62,.16) 2.6px,transparent 4px),
    radial-gradient(circle at 31% 18%,rgba(26,36,62,.13) 1.8px,transparent 3px),
    radial-gradient(circle at 58% 12%,rgba(26,36,62,.15) 3.2px,transparent 5px),
    radial-gradient(circle at 83% 34%,rgba(255,255,255,.44) 2px,transparent 3.4px),
    radial-gradient(circle at 91% 78%,rgba(26,36,62,.14) 2.8px,transparent 4.4px),
    radial-gradient(circle,rgba(26,36,62,.07) 1.3px,transparent 2.3px),
    radial-gradient(circle,rgba(255,255,255,.2) 1px,transparent 1.9px);
  background-size:auto,auto,auto,auto,auto,auto,auto,auto,317px 263px,211px 179px;
  background-position:0 0,0 0,0 0,0 0,0 0,0 0,0 0,0 0,53px 97px,131px 41px;
  mix-blend-mode:screen;animation:brushFogDrift 24s ease-in-out infinite alternate}
.brush-fog::after{content:'';position:absolute;inset:0;opacity:.16;mix-blend-mode:overlay;
  background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='240' height='240'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.011 0.017' numOctaves='3' seed='7'/%3E%3C/filter%3E%3Crect width='240' height='240' filter='url(%23n)'/%3E%3C/svg%3E");
  background-size:720px 720px}
@keyframes brushFogDrift{from{transform:translate3d(-.8%,-.5%,0)}to{transform:translate3d(1%,.8%,0)}}
@property --wipe{syntax:'<number>';inherits:false;initial-value:0}
.brush-char{position:relative;display:inline-block;color:rgba(22,32,58,.8);
  background:linear-gradient(118deg,rgba(14,22,44,.88) 18%,rgba(70,90,140,.62) 38%,rgba(248,252,255,.95) 50%,rgba(30,44,78,.8) 62%,rgba(12,20,42,.9) 86%);
  -webkit-background-clip:text;background-clip:text;
  text-shadow:0 0 16px rgba(240,246,255,.42),2px 3px 10px rgba(20,32,64,.3);
  transition:opacity 1.1s cubic-bezier(.35,.65,.25,1),filter 1.1s cubic-bezier(.35,.65,.25,1)}
.brush-char.is-unsung{opacity:.06;filter:blur(4px)}
/* 手指逐笔抹开雾面：柔边遮罩沿书写方向渐进揭示+湿边高光带 */
.brush-char.is-current{color:transparent;
  -webkit-mask-image:linear-gradient(112deg,#000 calc(var(--wipe)*130% - 34%),rgba(0,0,0,.5) calc(var(--wipe)*130% - 14%),transparent calc(var(--wipe)*130% + 4%));
  mask-image:linear-gradient(112deg,#000 calc(var(--wipe)*130% - 34%),rgba(0,0,0,.5) calc(var(--wipe)*130% - 14%),transparent calc(var(--wipe)*130% + 4%));
  animation:brushFogWrite .95s cubic-bezier(.35,.65,.25,1) both}
.brush-char.is-current::after{content:attr(data-ch);position:absolute;inset:0;pointer-events:none;
  color:rgba(255,255,255,.9);filter:blur(2px);
  -webkit-mask-image:linear-gradient(112deg,transparent calc(var(--wipe)*130% - 22%),#000 calc(var(--wipe)*130% - 7%),transparent calc(var(--wipe)*130% + 7%));
  mask-image:linear-gradient(112deg,transparent calc(var(--wipe)*130% - 22%),#000 calc(var(--wipe)*130% - 7%),transparent calc(var(--wipe)*130% + 7%));
  animation:brushFogWrite .95s cubic-bezier(.35,.65,.25,1) both,brushFogEdge .95s cubic-bezier(.35,.65,.25,1) both}
@keyframes brushFogWrite{0%{--wipe:0;opacity:.16;filter:blur(3.2px)}55%{opacity:.82;filter:blur(1.4px)}100%{--wipe:1;opacity:1;filter:blur(.35px)}}
@keyframes brushFogEdge{0%{opacity:0}25%{opacity:.75}80%{opacity:.5}100%{opacity:0}}
.brush-char.is-sung{opacity:.84;filter:blur(.3px)}
.brush-veil{position:absolute;inset:-4%;pointer-events:none;mix-blend-mode:screen;opacity:.2;
  background:radial-gradient(46% 30% at 62% 34%,rgba(248,250,255,.55),transparent 72%),
    radial-gradient(38% 26% at 30% 62%,rgba(240,246,255,.42),transparent 74%),
    radial-gradient(30% 20% at 82% 72%,rgba(248,250,255,.36),transparent 72%);
  animation:brushFogDrift 28s ease-in-out infinite alternate-reverse}
.brush-old{position:absolute;left:6cqw;bottom:27cqh;max-width:56cqw;margin:0;
  font-family:"Ma Shan Zheng","KaiTi","STKaiti",var(--serif);font-weight:600;
  font-size:clamp(24px,7cqw,52px);line-height:1.32;color:rgba(22,32,58,.7);
  mix-blend-mode:multiply;animation:brushFogReturn 6.5s cubic-bezier(.35,.65,.25,1) forwards}
@keyframes brushFogReturn{from{opacity:.82;filter:blur(.5px);transform:translateY(0)}to{opacity:.13;filter:blur(5px);transform:translateY(7px)}}
.brush-card{position:absolute;right:3cqw;top:34cqh;width:19cqw;min-width:80px;padding:8px 8px 10px;
  border-radius:12px;background:rgba(16,22,36,.58);border:1px solid rgba(255,255,255,.22);
  box-shadow:0 20px 48px rgba(16,24,44,.35);backdrop-filter:blur(14px);
  animation:brushCardIn .8s cubic-bezier(.22,1,.36,1) .9s backwards}
.app.is-landscape .brush-card{width:13cqw;top:26cqh}
@keyframes brushCardIn{from{opacity:0;transform:translateX(22px)}to{opacity:1;transform:none}}
.brush-card img,.brush-card .cell-fallback{width:100%;aspect-ratio:1;object-fit:cover;border-radius:8px;display:block}
.brush-card-title{margin:7px 1px 0;font-size:12.5px;font-weight:700;color:#f2f5fa;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.brush-card-artist{margin:1px 1px 0;font-size:11px;color:rgba(226,234,246,.66);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.brush-card-icons{margin:6px 1px 0;display:flex;gap:12px;font-size:12px;color:rgba(226,234,246,.7)}
.brush-card-icons button,.cam-card-icons button{appearance:none;background:none;border:0;padding:4px;margin:-4px;font:inherit;color:inherit;cursor:pointer;line-height:1}
.brush-sub{position:absolute;left:50%;bottom:calc(var(--sa-b) + 96px);transform:translateX(-50%);text-align:center;pointer-events:none;width:92cqw}
.brush-sub p{margin:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:rgba(238,243,250,.74);font-size:12.5px;letter-spacing:.08em;text-shadow:0 2px 14px rgba(8,12,24,.7)}
.brush-sub p.is-cur{font-size:14.5px;font-weight:600;color:rgba(248,250,253,.95);margin-bottom:3px}

/* 运镜海报：2.5D 世界 + 四层视差，前景光带在字之上遮挡扫过 */
.app.pack-free.view-now .bg-layer.front{opacity:.62}
.app.pack-free.view-now .bg-veil{background:radial-gradient(85% 78% at 50% 44%,rgba(4,8,14,.22),rgba(2,5,9,.88) 88%)!important}
.camspace-stage{position:absolute;inset:0;overflow:hidden;color:#fff}
.cam-decor,.cam-world,.cam-fg{position:absolute;inset:0;will-change:transform;pointer-events:none}
.cam-decor{z-index:1;opacity:.95}
.cam-frame{position:absolute;border:1.5px solid rgba(210,235,248,.42)}
.cam-frame.is-a{left:8cqw;top:12cqh;width:44cqw;height:40cqh}
.cam-frame.is-b{right:6cqw;bottom:16cqh;width:34cqw;height:28cqh;border-color:rgba(190,220,235,.13)}
.cam-diamond{position:absolute;left:14cqw;bottom:18cqh;width:11cqh;height:11cqh;border:1px solid rgba(200,230,240,.24);transform:rotate(45deg)}
.cam-orbit{position:absolute;right:10cqw;top:10cqh;width:22cqh;height:22cqh;border:1px dashed rgba(200,230,240,.2);border-radius:50%;
  animation:camSpin 46s linear infinite}
.cam-orbit i{position:absolute;width:5px;height:5px;border-radius:50%;background:rgba(220,242,250,.75)}
.cam-orbit i:nth-child(1){left:50%;top:-3px}.cam-orbit i:nth-child(2){right:8%;bottom:12%}
.cam-orbit i:nth-child(3){left:6%;bottom:20%;width:3px;height:3px}
@keyframes camSpin{to{transform:rotate(360deg)}}
.cam-vf{position:absolute;width:26px;height:26px;border:1.5px solid rgba(205,232,244,.4)}
.cam-vf.is-tl{left:5cqw;top:7cqh;border-right:0;border-bottom:0}
.cam-vf.is-tr{right:5cqw;top:7cqh;border-left:0;border-bottom:0}
.cam-vf.is-bl{left:5cqw;bottom:10cqh;border-right:0;border-top:0}
.cam-vf.is-br{right:5cqw;bottom:10cqh;border-left:0;border-top:0}
.cam-rule{position:absolute;background:rgba(190,220,235,.13)}
.cam-rule.is-h{left:0;right:0;top:62%;height:1px}
.cam-rule.is-v{top:0;bottom:0;left:68%;width:1px}
.cam-world{z-index:2}
.cam-cluster{position:absolute;width:116cqw;text-align:center;transition:opacity .55s linear}
.cam-group{margin:0;line-height:.98;font-weight:900;letter-spacing:-.02em;white-space:nowrap}
.cam-group.is-key{font-size:clamp(64px,min(38cqh,27cqw),320px)}
.cam-group.is-mid{font-size:clamp(38px,min(17cqh,13.5cqw),140px);font-weight:900}
.cam-group.is-sub{font-size:clamp(22px,min(9cqh,7cqw),70px);font-weight:800;letter-spacing:.1em}
.app.is-landscape .cam-group.is-key{font-size:clamp(64px,min(40cqh,19cqw),340px)}
.app.is-landscape .cam-group.is-mid{font-size:clamp(38px,min(19cqh,9.5cqw),150px)}
.lay-1{display:flex;justify-content:center;gap:4cqw;flex-direction:row-reverse}
.lay-1 .cam-group{writing-mode:vertical-rl;margin:0 auto}
.lay-1 .cam-group.is-key{font-size:clamp(54px,min(28cqh,20cqw),240px)}
.lay-2 .cam-group:nth-child(odd){transform:translateX(-9cqw) rotate(-4deg)}
.lay-2 .cam-group:nth-child(even){transform:translateX(10cqw) rotate(3deg)}
.lay-3 .cam-group:nth-child(1){transform:translate(-8cqw,-3cqh) rotate(-6deg)}
.lay-3 .cam-group:nth-child(2){transform:translate(5cqw,2cqh) rotate(4deg)}
.lay-3 .cam-group:nth-child(3){transform:translate(-4cqw,5cqh) rotate(-2deg)}
.lay-3 .cam-group:nth-child(4){transform:translate(9cqw,-2cqh) rotate(7deg)}
.cam-char{position:relative;display:inline-block;color:rgba(168,208,222,.4);
  animation:camDrift 3.6s ease-in-out infinite alternate,camIn .72s cubic-bezier(.22,1,.36,1) backwards;
  animation-delay:calc(var(--i,0)*-0.37s),calc(var(--i,0)*45ms);
  transition:color .45s cubic-bezier(.35,.65,.25,1),text-shadow .45s cubic-bezier(.35,.65,.25,1)}
@keyframes camIn{from{opacity:0;translate:0 .38em;filter:blur(7px)}to{opacity:1;translate:0 0;filter:blur(0)}}
.cam-group.is-sub .cam-char{color:transparent;-webkit-text-stroke:2.5px rgba(220,242,252,.92);text-shadow:0 0 22px rgba(160,220,255,.35)}
.cam-group.is-sub .cam-char.is-sung{color:rgba(255,255,255,.9);-webkit-text-stroke:1px rgba(255,255,255,.35)}
.cam-group.is-sub .cam-char.is-current{color:#fff;-webkit-text-stroke:1px rgba(255,255,255,.4)}
.cam-group.is-mid .cam-char{color:rgba(225,242,250,.66);-webkit-text-stroke:1.4px rgba(220,242,252,.75)}
.cam-group.is-mid .cam-char.is-sung,.cam-group.is-mid .cam-char.is-current{color:#fff}
.cam-group.is-key .cam-char{color:#fff}
.cam-group.is-key .cam-char.is-sung{text-shadow:0 0 54px rgba(255,255,255,.95),0 0 18px #fff,4px 0 rgba(255,70,90,.55),-4px 0 rgba(70,200,255,.55)}
@keyframes camDrift{from{transform:translateY(-.028em) rotate(-1.1deg)}to{transform:translateY(.032em) rotate(1.2deg)}}
.cam-char::before{content:attr(data-ch);position:absolute;left:0;top:0;z-index:-1;
  color:transparent;-webkit-text-stroke:1px rgba(190,225,240,.34);opacity:.55;
  transform:translate(.07em,.05em) rotate(2.4deg);pointer-events:none}
.cam-char.is-sung{color:#fff;text-shadow:0 0 40px rgba(255,255,255,.85),3px 0 rgba(255,70,90,.5),-3px 0 rgba(70,200,255,.5)}
.cam-char.is-current{color:#fff;scale:1.14;text-shadow:0 0 72px rgba(255,255,255,1),0 0 20px #fff,5px 0 rgba(255,70,90,.65),-5px 0 rgba(70,200,255,.65)}
.cam-fg{z-index:3}
.cam-band{position:absolute;left:-30%;top:16%;width:160%;height:15cqh;transform:rotate(-13deg);
  background:linear-gradient(180deg,transparent,rgba(190,225,255,.16) 42%,rgba(255,255,255,.24) 55%,transparent);
  filter:blur(14px);mix-blend-mode:screen;animation:camBand 7.5s ease-in-out infinite alternate}
@keyframes camBand{from{transform:rotate(-13deg) translateY(-8cqh)}to{transform:rotate(-9deg) translateY(32cqh)}}
.cam-arc{position:absolute;right:-24cqw;bottom:-36cqh;width:72cqw;height:72cqw;border-radius:50%;
  border:8cqh solid rgba(170,215,240,.07);filter:blur(6px)}
.cam-next{position:absolute;left:50%;bottom:calc(var(--sa-b) + 96px);transform:translateX(-50%);z-index:4;text-align:center;pointer-events:none;width:92cqw}
.cam-next p{margin:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:12.5px;letter-spacing:.1em;color:rgba(225,238,246,.55);text-shadow:0 2px 14px rgba(0,0,0,.8)}
.cam-next p:first-child{font-size:14px;color:rgba(240,248,252,.78);margin-bottom:3px}

/* 主页拖墙：抓墙自由平移、松手惯性停住不回位，中央砖拖动中收起 */
.folia-home{touch-action:none}
.folia-wall{will-change:transform;cursor:grab}
.folia-home.wall-dragging .folia-wall{transition:none}
.folia-central{transition:transform .48s cubic-bezier(.22,1,.36,1),opacity .38s ease}
.folia-home.wall-dragging .folia-central{transform:scale(.52);opacity:0;pointer-events:none}
.wall-ghost{position:absolute;z-index:4;overflow:hidden;border-radius:6px;pointer-events:none;transition:transform 880ms cubic-bezier(.22,1.14,.36,1),opacity 880ms cubic-bezier(.22,1,.36,1);box-shadow:0 24px 60px rgba(0,0,0,.6),0 0 0 2px rgba(255,255,255,.85);will-change:transform,opacity}
.wall-ghost .cover-fill,.wall-ghost .cell-fallback{position:absolute;inset:0;width:100%;height:100%}
.app.wall-dragging .top-capsule{opacity:1!important;pointer-events:auto}
.app.view-home.pack-rhythm.wall-dragging .capsule{display:flex!important;opacity:1!important;pointer-events:auto}
.cam-plus{position:absolute;width:20px;height:20px;opacity:.55}
.cam-plus::before,.cam-plus::after{content:'';position:absolute;background:rgba(205,232,244,.65)}
.cam-plus::before{left:50%;top:0;width:1px;height:100%}
.cam-plus::after{top:50%;left:0;height:1px;width:100%}
.cam-plus.is-a{left:20cqw;top:18cqh}.cam-plus.is-b{right:24cqw;bottom:22cqh;transform:scale(.7)}
.cam-flower{position:absolute;left:7cqw;top:32cqh;width:9cqh;height:9cqh;border:1px solid rgba(200,230,240,.3);
  border-radius:62% 38% 62% 38%;animation:camSpin 52s linear infinite}
.cam-flower::before,.cam-flower::after{content:'';position:absolute;inset:0;border:1px solid rgba(200,230,240,.22);border-radius:62% 38% 62% 38%}
.cam-flower::before{transform:rotate(60deg)}.cam-flower::after{transform:rotate(120deg)}
.cam-ring{position:absolute;right:16cqw;top:14cqh;width:12cqh;height:12cqh;border-radius:50%;
  border:1px dashed rgba(200,230,240,.26);animation:camSpin 64s linear infinite reverse}
.cam-card{position:absolute;right:3cqw;bottom:calc(var(--sa-b) + 150px);z-index:5;width:24cqw;min-width:96px;
  padding:8px 8px 10px;border-radius:13px;background:rgba(8,12,18,.62);border:1px solid rgba(255,255,255,.16);
  box-shadow:0 20px 48px rgba(0,0,0,.55);backdrop-filter:blur(14px);
  animation:brushCardIn .8s cubic-bezier(.22,1,.36,1) .7s backwards}
.app.is-landscape .cam-card{width:13cqw;bottom:16cqh}
.cam-card img,.cam-card .cell-fallback{width:100%;aspect-ratio:1;object-fit:cover;border-radius:8px;display:block}
.cam-card-x{position:absolute;right:5px;top:5px;z-index:2;width:22px;height:22px;border:none;border-radius:50%;
  background:rgba(6,9,13,.55);color:rgba(244,246,245,.9);font-size:14px;line-height:1;cursor:pointer}
.cam-card-icons{margin:7px 1px 0;display:flex;gap:12px;font-size:12px;color:rgba(244,246,245,.66)}
.cam-card-title{margin:6px 1px 0;font-size:12.5px;font-weight:700;color:#f6f8f7;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cam-card-artist{margin:1px 1px 0;font-size:11px;color:rgba(244,246,245,.6);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cam-next .is-prev{opacity:.62}
.cam-seg{display:block;width:200px;height:3px;margin:8px auto 0;border-radius:2px;overflow:hidden;
  background:repeating-linear-gradient(90deg,rgba(255,255,255,.22) 0 14px,transparent 14px 18px)}
.cam-seg i{display:block;height:100%;background:repeating-linear-gradient(90deg,rgba(255,255,255,.92) 0 14px,transparent 14px 18px);transition:width .4s linear}
@media (prefers-reduced-motion:reduce){.brush-block,.brush-bokeh,.cam-char,.cam-band,.cam-orbit{animation:none}}
/* 主页墙二修（与桌面同口径）：拖动中央卡不再淡出留黑洞，随墙一起走；
   中央卡嵌墙式底栏（藏标签/歌词行、标题收小、直角白描边） */
.folia-home.wall-dragging .folia-central{transform:none;opacity:1;pointer-events:none}
.folia-central{border-radius:3px;outline:2px solid rgba(255,255,255,.92)}
.folia-top,.folia-lyric{display:none}
.folia-title{font-size:19px}
.folia-play{width:44px;height:44px}
.folia-step{width:34px;height:34px}
.folia-cell.dim-0::after{opacity:.06}
.folia-cell.dim-1::after{opacity:.16}
.folia-cell.dim-2::after{opacity:.3}
.folia-cell.dim-3::after{opacity:.44}
/* 封面白边裁切：墙格/中央卡封面放大 7% 裁边缘，不带白边入墙 */
.folia-cell .cover-fill,.folia-central .cover-fill{transform:scale(1.07)}


/* 雾面玻璃 v5：深夜紫蓝雾面，旧 CSS 雾层退役，卡/字幕浮在雾上 */
.brush-stage.fogglass-stage{background:#23265a}
/* 运镜 v2 做减法：封面卡/字幕退后 */
.camspace-stage .cam-card{width:19cqw;min-width:82px;opacity:.85}
.app.is-landscape .camspace-stage .cam-card{width:10.5cqw}
.camspace-stage .cam-next{opacity:.55}
.fogglass-stage .brush-card,.fogglass-stage .brush-sub{z-index:3}

/* ===== 面板/设置重排：实底毛玻璃不透杂字 / 分组清晰 / 图标统一 ===== */
.sheet-mask{background:rgba(4,7,12,.68);backdrop-filter:blur(20px) brightness(.78);
  -webkit-backdrop-filter:blur(20px) brightness(.78)}
.sheet{background:linear-gradient(168deg,rgba(26,34,48,.98),rgba(14,20,30,.99) 58%)!important;
  border:1px solid rgba(255,255,255,.14);border-radius:26px;
  box-shadow:0 34px 84px rgba(0,0,0,.62),inset 0 1px 0 rgba(255,255,255,.1);
  padding:12px 20px 24px}
.sheet-head{font-size:18px;font-weight:700;letter-spacing:.04em;margin-bottom:18px}
.sheet-sub{font-size:11px;font-weight:700;letter-spacing:.2em;color:rgba(238,241,246,.5);margin:20px 2px 10px}
.label{font-size:11px;font-weight:700;letter-spacing:.2em;color:rgba(238,241,246,.52);margin:22px 2px 10px}
.label:first-of-type{margin-top:2px}
.hint{color:rgba(238,241,246,.58);line-height:1.75}
.drawer-grid{gap:9px}
.drawer-grid button{padding:16px 2px 13px;border-radius:18px;background:rgba(255,255,255,.05);
  border:1px solid rgba(255,255,255,.08)}
.drawer-grid b{width:38px;height:38px;display:grid;place-items:center;border-radius:13px;
  background:rgba(255,255,255,.1);font-size:17px;line-height:1}
.drawer-grid span{color:rgba(238,241,246,.82)}
.chip{background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.08)}
.seg{background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.08);border-radius:15px;padding:4px}
.seg button{padding:11px;border-radius:11px}
.field{background:rgba(0,0,0,.3);border:1px solid rgba(255,255,255,.13);border-radius:15px;padding:14px 15px}
.cta{border-radius:15px;padding:14px 20px}
.cta.ghost,.cta.ghost-cta{background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.12)}
.style-card,.result,.pl-row{border-color:rgba(255,255,255,.07)}
.menu-list button{padding:16px 6px;border-bottom-color:rgba(255,255,255,.07)}
.remote-check{width:24px;height:24px;flex:none;display:grid;place-items:center;border-radius:8px;
  border:1.5px solid rgba(255,255,255,.35);background:rgba(255,255,255,.06);font-size:14px;font-weight:700;color:#14181d}
.remote-row.on .remote-check{background:#f2f5f3;border-color:transparent}

/* ================================================================
   3.14 手机同步轮（代码层已改，待真机验证）
   1) 风格包整套拉开：homeView=wall 的三套走拼贴墙（slant 斜切格 /
      rhythm 曲风墙 / bravais 磁贴墙），carousel 两套保留大卡+侧卡并
      恢复各自签名（misthand 拍立得相框 / free 取景框虚线）；
   2) 方向布局：竖屏/强转竖屏一律 cqw/cqh（不再被物理 vw/vh 带偏），
      横屏布局收回 App.vue 唯一权威；
   3) p1 拆词防重叠、p2 仅修动画流畅与 UI 乱（FogGlass/CamText 及字
      搭配方向不动）、p3 墙密度降档、p4/p5 竖屏定位与字砖尺寸修正。
   ================================================================ */
/* ---- 1. 风格包整套切换：墙包 / 轮播包各走自己的骨架 ---- */
.app.view-home.pack-slant .folia-home{--genre-accent:#ffffff;background:#0a080f}
.app.view-home.pack-bravais .folia-home{--genre-accent:var(--cover-accent,#f0a6d8);background:#07090d}
.app.view-home.pack-slant .folia-cell{clip-path:polygon(0 0,100% 0,92% 100%,0 100%)}
.app.view-home.pack-slant .folia-cell-title{font-style:italic}
.app.view-home.pack-slant .folia-central{clip-path:polygon(0 0,100% 0,94% 100%,0 100%);border-radius:4px}
.app.view-home.pack-bravais .folia-cell{border-radius:2px}
.app.view-home.pack-bravais .folia-central{border-radius:2px;outline-offset:0}
.app.view-home .folia-cell.dim-2 .folia-cell-title,
.app.view-home .folia-cell.dim-3 .folia-cell-title{opacity:0}
.app.view-home.pack-slant .capsule,.app.view-home.pack-rhythm .capsule,
.app.view-home.pack-bravais .capsule{display:none!important}
/* misthand：拍立得相框（content-box 保封面正方形，白框不压歌名区） */
.app.view-home.pack-misthand .carousel .central-card{box-sizing:content-box;
  border:10px solid #fbfbfa;border-bottom-width:34px;border-radius:3px;
  background:#fbfbfa;transform:rotate(-2deg);overflow:visible;
  box-shadow:0 30px 68px rgba(30,30,34,.32),0 0 0 1px rgba(25,26,30,.06)}
.app.view-home.pack-misthand .carousel .central-card .cover-fill{border-radius:0}
.app.is-landscape.view-home.pack-misthand .carousel .central-card{width:min(52cqh,210px);
  border-width:6px;border-bottom-width:20px}
.app.view-home.pack-free .carousel .central-card{outline:1.5px dashed rgba(240,166,216,.78);outline-offset:10px}

/* ---- 2. p1 斜切舞台：拆词巨字与上下句/底行不再互压 ---- */
.app.pack-slant.view-now .stage{padding:calc(var(--sa-t) + 11cqh) 7cqw calc(var(--sa-b) + 12cqh)}
.app.pack-slant.view-now .split{max-width:min(90cqw,760px);gap:2px 8px;line-height:1.04;align-content:center}
.app.pack-slant.view-now .split-token,
.app.pack-slant.view-now .split-token.key{font-size:calc(var(--lyr-size,15cqw)*.86);line-height:1.08}
.app.pack-slant.view-now .stage-dim-prev{left:7cqw;top:calc(var(--sa-t) + 62px);max-width:78cqw;
  font-size:clamp(16px,min(3.2cqh,5.4cqw),26px);line-height:1.3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.app.pack-slant.view-now .stage-foot{bottom:calc(var(--sa-b) + 84px);font-size:12.5px;line-height:1.5}
.app.is-landscape.pack-slant.view-now .stage{padding:calc(var(--sa-t) + 54px) 6cqw calc(var(--sa-b) + 100px)}
.app.is-landscape.pack-slant.view-now .split{max-width:86cqw;gap:1px 6px}
.app.is-landscape.pack-slant.view-now .split-token,
.app.is-landscape.pack-slant.view-now .split-token.key{font-size:calc(var(--lyr-size,12cqw)*.64);line-height:1.02}
.app.is-landscape.pack-slant.view-now .stage-foot{bottom:calc(var(--sa-b) + 72px);font-size:12px}

/* ---- 3. p2 雾字跳动：只修动画流畅与 UI 互压，字搭配方向/起雾玻璃不动 ---- */
.app.pack-misthand.view-now .stage{padding:calc(var(--sa-t) + 10cqh) 11cqw calc(var(--sa-b) + 12cqh)}
.app.pack-misthand.view-now .mist-lyric{max-width:100%;max-height:52cqh;line-height:1.3}
.app.pack-misthand.view-now .mist-ch{transition:opacity .28s ease,transform .36s var(--ease-out),scale .28s var(--ease-out)}
.app.pack-misthand.view-now .stage-dim-prev{right:3cqw;top:14%;max-height:34cqh;
  font-size:clamp(12px,3.2cqw,15px);opacity:.55}
.app.pack-misthand.view-now .stage-dim-next{margin-top:3.6cqh;
  font-size:clamp(16px,min(4.4cqh,4.8cqw),24px);line-height:1.35;max-height:2.7em}
.app.pack-misthand.view-now .stage-trans{font-size:clamp(12px,3.6cqw,14px);margin-top:1.2cqh}
.app.pack-misthand.view-now .progress-anchor{background:rgba(255,255,255,.24)}
.app.pack-misthand.view-now .progress-anchor i{background:rgba(233,255,245,.92)}
.app.is-landscape.pack-misthand.view-now .stage{padding:calc(var(--sa-t) + 54px) 8cqw calc(var(--sa-b) + 104px)}
.app.is-landscape.pack-misthand.view-now .mist-lyric{font-size:calc(var(--lyr-size,12cqw)*.62);max-height:100%;line-height:1.2}
.app.is-landscape.pack-misthand.view-now .stage-dim-prev{top:12%;right:3cqw;max-height:30cqh;font-size:12px}
.app.is-landscape.pack-misthand.view-now .stage-dim-next{margin-top:2cqh;font-size:clamp(13px,4.2cqh,18px)}
.app.is-landscape.pack-misthand.view-now .stage-trans{font-size:11.5px}

/* ---- 4. p3 律动海报：墙已降档（见 foliaGeom），播放页只理右侧封面卡 UI ---- */
.app.pack-rhythm.view-now .brush-card{top:calc(var(--sa-t) + 66px);right:3cqw;
  width:clamp(80px,18cqw,104px);z-index:4}
.app.is-landscape.pack-rhythm.view-now .brush-card{top:calc(var(--sa-t) + 48px);width:10.5cqw;min-width:74px}
.app.is-landscape.pack-rhythm.view-now .stage{padding:calc(var(--sa-t) + 54px) 7cqw calc(var(--sa-b) + 104px)}
.app.pack-rhythm.view-now .brush-sub{width:min(92cqw,calc(100cqw - 24cqw))}

/* ---- 5. p4 雾中展柜：竖屏卡片挪右上，cam-next 让位不互压 ---- */
.app.pack-free.view-now .cam-card{top:calc(var(--sa-t) + 68px);bottom:auto;right:3cqw;
  width:clamp(84px,20cqw,112px);min-width:84px;max-width:30cqw;z-index:5}
.app.pack-free.view-now .cam-next{bottom:calc(var(--sa-b) + 78px);
  width:min(92cqw,calc(100cqw - 24cqw))}
.app.is-landscape.pack-free.view-now .cam-card{top:calc(var(--sa-t) + 44px);bottom:auto;
  width:9.5cqw;min-width:72px;right:2.5cqw}
.app.is-landscape.pack-free.view-now .cam-next{bottom:calc(var(--sa-b) + 74px)}

/* ---- 6. p5 无界拼贴：字砖墙尺寸改容器单位，横竖屏都收在安全区内 ---- */
.app.pack-bravais.view-now .stage{
  background:repeating-linear-gradient(90deg,transparent 0 calc(25cqw - 2px),rgba(0,0,0,.84) calc(25cqw - 2px) 25cqw),
    repeating-linear-gradient(0deg,transparent 0 calc(12.5cqh - 2px),rgba(0,0,0,.84) calc(12.5cqh - 2px) 12.5cqh);
  justify-content:center;padding:calc(var(--sa-t) + 72px) 6cqw calc(var(--sa-b) + 86px)}
.app.pack-bravais.view-now .tile-lyric{display:flex;flex-wrap:wrap;justify-content:center;
  align-content:center;gap:5px;padding:0;max-height:100%;overflow:hidden}
.app.pack-bravais.view-now .tile-ch{min-width:1.35em;min-height:1.35em;
  font-size:clamp(28px,min(8.6cqw,4.8cqh),44px);line-height:1.1;padding:0 .06em}
.app.pack-bravais.view-now .lyrics-immersive .tile-ch{background:rgba(4,6,9,.84)}
.app.pack-bravais.view-now .variant-stack .tile-lyric{justify-content:flex-start;text-align:left}
.app.is-landscape.pack-bravais.view-now .stage{padding:calc(var(--sa-t) + 52px) 5cqw calc(var(--sa-b) + 16px)}
.app.is-landscape.pack-bravais.view-now .tile-ch{font-size:clamp(20px,min(6.2cqh,4.2cqw),32px);
  min-width:1.3em;min-height:1.3em}

/* 强转竖屏（选竖屏但手机横着）：当前模板关键尺寸全部走 cqw/cqh/安全区，
   旧 vw/dvh 规则不外泄；只把常驻控件最大宽改按容器算 */
.app.force-portrait .capsule{max-width:calc(100cqw - 32px)}
.app.force-portrait .capsule.tall{max-width:none}
.app.force-portrait .sheet{max-width:calc(100cqw - 32px)}

/* ---- 7. 轮播两套主页几何拉开（序真机反馈「主页只剩两种/风格包重复」）----
   misthand/free 此前共用同一 --card-w 与居中骨架，只换卡面处理，
   切包像换色。竖屏分几何：misthand 拍立得收小左偏、右侧留给竖排
   歌手、邻卡退成雾里淡影、接下来横条同步收小；free 展柜卡放大
   居中、邻卡贴近更亮、歌名区居中。控件位置/点击、横屏、播放页不动。 */
.app.view-home.pack-misthand:not(.is-landscape) .carousel{--card-w:min(66cqw,272px,32cqh)}
.app.view-home.pack-misthand:not(.is-landscape) .card-stage{justify-items:start;padding-left:8cqw}
.app.view-home.pack-misthand:not(.is-landscape) .carousel:not(.expanding) .side-card{
  opacity:.38;filter:grayscale(.6) brightness(.94)}
.app.view-home.pack-misthand:not(.is-landscape) .card-meta{transform:translateX(-7cqw)}
.app.view-home.pack-misthand:not(.is-landscape) .queue-item{width:56px}
.app.view-home.pack-misthand:not(.is-landscape) .queue-cover{width:56px;height:56px;border-radius:8px}
.app.view-home.pack-free:not(.is-landscape) .carousel{--card-w:min(82cqw,340px,38.5cqh)}
.app.view-home.pack-free:not(.is-landscape) .carousel:not(.expanding) .side-card{
  opacity:.82;filter:brightness(.85) saturate(.95)}
.app.view-home.pack-free:not(.is-landscape) .side-l{transform:translate(-66%,-50%) scale(.92)}
.app.view-home.pack-free:not(.is-landscape) .side-r{transform:translate(66%,-50%) scale(.92)}
.app.view-home.pack-free:not(.is-landscape) .card-meta{text-align:center}
.app.view-home.pack-free:not(.is-landscape) .meta-title-row{justify-content:center}
.app.view-home.pack-free:not(.is-landscape) .central-title{flex:none;max-width:100%}
.app.view-home.pack-free:not(.is-landscape) .card-meta .hero-artist,
.app.view-home.pack-free:not(.is-landscape) .card-meta .mid-lyric{text-align:center}
</style>
