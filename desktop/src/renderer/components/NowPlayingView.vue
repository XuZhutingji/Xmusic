<script setup lang="ts">
/**
 * 全屏播放页（0.5.0 Xmusic 多模式歌词舞台，clean-room 原创）：
 * 十种模式随歌曲哈希变体（取景框/辉光/斜阶/竖排海报/斜落/群聊/沉浸海报/圆环/台阶/绣线，见 lyricsModes.ts；1.1.0 已删凝彩），
 * 右下钮或 Ctrl+K 手动切换、本首歌内保持；背景/胶囊/控件/译文/红错全模式共用。
 * 模式 A 沿用 0.3.0 二次对齐版（按用户抖音参考视频 2.84 秒帧）：
 * 近黑深青/橄榄灰雾底（封面深度模糊 + 暗角 + 左下浅灰烟雾高光），右半大面积留空；
 * 巨字歌词位于画面左部偏中横排超大字，整行随逐字推进缓慢左移、左端裁切渐隐；
 * 每字细线取景框（四角短折线角标）：已唱实线框，当前字虚线框 + 四角小三角箭头；
 * 字为白芯强发光 bloom + 红/蓝 RGB 色散描边，不以金色填充为主。
 * 译文在约 82% 高度居中灰白细衬线小字；底部中央极小进度胶囊（两端极小时间 + 细进度线），
 * 播放/切歌/随机/循环/音量鼠标移动时浮现、静止淡出；右下极小线性图标组。
 * 装饰：细白 L 形取景线、小 + 号、四角星芒、漂浮小圆环/方块阶梯，低透明度缓慢漂移。
 * 无歌词时歌名巨字同样框选推进；失败红错横幅完整显示；Esc/返回退出（极淡）。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { usePlayerStore } from '../stores/player'
import { useVizStore } from '../stores/viz'
import { useUiStore } from '../stores/ui'
import { usePlaylistsStore } from '../stores/playlists'
import { useTrackLyrics, activeLineIndex, lineProgressAt } from '../composables/useLyrics'
import {
  lyricsModeDef,
  splitPosterColumns,
  splitTiltLines,
  stageCharsOf,
  posterTokensOf,
  textUnits,
  hashTrackId,
  charUnits,
  type LyricsModeId,
} from '../lyricsModes'
import { useCoverColor } from '../composables/useCoverColor'
import { windowActivity } from '../composables/useWindowActivity'
import { inferGenreMood, type GenreMoodId } from '../genreMood'
import { formatMs } from '../utils/time'
import type { LyricsLine } from '../../shared/ipc'
import AppIcon from './AppIcon.vue'
import CoverImg from './CoverImg.vue'
import ParticleTerrain from './ParticleTerrain.vue'
import FogGlass from './FogGlass.vue'
import CamText from './CamText.vue'

const emit = defineEmits<{ close: [] }>()

const playerStore = usePlayerStore()
const vizStore = useVizStore()
const uiStore = useUiStore()
const playlistsStore = usePlaylistsStore()
const track = computed(() => playerStore.currentTrack)
const durationMs = computed(() => track.value?.durationMs ?? 0)
const progressScaled = computed(() => Math.round(playerStore.progress * 1000))
const progressStyle = computed<Record<string, string>>(() => ({
  '--fill': `${playerStore.progress * 100}%`,
}))

/* 封面取色：背景雾色/氛围光跟随当前曲封面（600ms 插值） */
const coverColor = useCoverColor(() => track.value?.coverUrl)
const npStyle = computed<Record<string, string>>(() => ({
  '--cover-accent': coverColor.value.hex,
  '--cover-glow': coverColor.value.glow,
  '--cover-soft': coverColor.value.soft,
  '--cover-deep': coverColor.value.deep,
  '--cover-fog': coverColor.value.fog,
  '--cover-ink': coverColor.value.ink,
}))

const queueLabel = computed(() => {
  if (playerStore.queue.length === 0 || playerStore.currentIndex < 0) return ''
  const cur = String(playerStore.currentIndex + 1).padStart(2, '0')
  const total = String(playerStore.queue.length).padStart(2, '0')
  return `${cur} / ${total}`
})


function onSeek(event: Event) {
  const value = Number((event.target as HTMLInputElement).value)
  playerStore.seekRatio(value / 1000)
}

/* 封面卡三图标（第三/第四套共用）：此前是纯装饰 span，点了没反应。
   接真功能且不改外观：♡ 收藏到「我的收藏」（已在则实心）、
   ⤢ 全屏开关、··· 打开更多面板（同钮再点关）。 */
const likedCurrent = computed(() => {
  const t = track.value
  return !!t && playlistsStore.isFavorite(t.id)
})
/* 爱心是开关：实心再点取消收藏，空心点加入；结果如实提示，
   且不切走当前歌单上下文（store 内建单 select:false） */
async function likeCurrent() {
  const t = track.value
  if (!t) return
  try {
    const action = await playlistsStore.toggleFavorite(t)
    modeToast.value = action === 'added' ? '已加入我的收藏' : '已取消收藏'
  } catch (err) {
    modeToast.value = `收藏操作失败：${err instanceof Error ? err.message : String(err)}`
  }
  if (modeToastTimer) clearTimeout(modeToastTimer)
  modeToastTimer = setTimeout(() => { modeToast.value = '' }, 1800)
}
function toggleFullscreen() {
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
  else void document.documentElement.requestFullscreen().catch(() => {})
}

/* 新 UI：播放页只留歌词舞台，控件全走三处锁死位置（顶胶囊/底胶囊/右下圆钮面板），
   人声分离等功能在面板「声音」tab，Esc 逐层退由 App 层栈统一处理。 */

/* ===== 歌词数据（与主界面中央卡共用 composable + 缓存） ===== */
const trackLyrics = useTrackLyrics(() => track.value?.id)
const displayLines = trackLyrics.displayLines
const hasLyrics = trackLyrics.hasLyrics
const lyricsLoading = trackLyrics.loading

/* ===== 曲风氛围（genreMood）：歌名/歌手/专辑 + 歌词关键词推断 =====
   决定歌词形态池（曲风池 ∩ 风格包池）、氛围底饱和/明暗、逐字弹跳
   幅度与运镜幅度/速度；同一首歌确定性、不同曲风明显不同。
   主页聚焦时已带歌词推断并缓存，进播放页通常不中途换形态。 */
const moodMeta = computed(() =>
  track.value
    ? {
        ...track.value,
        lyricsText: displayLines.value.slice(0, 14).map((l) => l.text).join(' ') || undefined,
      }
    : undefined,
)
const mood = computed(() => (moodMeta.value ? inferGenreMood(moodMeta.value) : null))
const moodStyle = computed<Record<string, string>>(() => {
  const m = mood.value
  if (!m) return {} as Record<string, string>
  return {
    '--mood-accent': m.accent,
    '--mood-sat': String(m.saturation),
    '--mood-bright': String(m.brightness),
    '--mood-bounce': `${m.bouncePx}px`,
    '--mood-weight': String(m.fontWeight),
    // RGB 色散间距随动效强度走：燃/电子拉大，慢歌/古风收小
    '--mood-rgb': m.bouncePx >= 14 ? '0.045em' : m.bouncePx <= 6 ? '0.02em' : '0.032em',
  }
})

/* ===== 歌词模式：按曲风选形态（池内按歌哈希），手动切换本首歌内保持 ===== */
const mode = computed<LyricsModeId>(() =>
  uiStore.effectiveLyricsMode(track.value?.id ?? '', moodMeta.value),
)
const modeDef = computed(() => lyricsModeDef(mode.value))

/** 模式名提示：切换/换歌时短暂浮现 */
const modeToast = ref('')
let modeToastTimer: ReturnType<typeof setTimeout> | null = null
watch(mode, (m) => {
  modeToast.value = `已切换到${lyricsModeDef(m).name}歌词`
  if (modeToastTimer) clearTimeout(modeToastTimer)
  modeToastTimer = setTimeout(() => { modeToast.value = '' }, 1800)
})

/** 当前行：最后一个 timeMs <= positionMs 的行；未到首行时为 -1（舞台先展示首行未点亮） */
const activeIndex = computed(() => activeLineIndex(displayLines.value, playerStore.positionMs))

/** 舞台展示的行号：未到首行时展示首行，播完后停在末行 */
const stageIndex = computed(() =>
  displayLines.value.length === 0
    ? -1
    : Math.min(Math.max(activeIndex.value, 0), displayLines.value.length - 1),
)
const stageLine = computed<LyricsLine | null>(() =>
  stageIndex.value >= 0 ? displayLines.value[stageIndex.value]! : null,
)

/** 幽灵行：±1 / ±2 行极淡散布左部背景（右半留空，不存在则不渲染） */
function ghostLine(offset: number): LyricsLine | null {
  const i = stageIndex.value + offset
  return i >= 0 && i < displayLines.value.length ? displayLines.value[i]! : null
}
const ghostPrev2 = computed(() => ghostLine(-2))
const ghostPrev = computed(() => ghostLine(-1))
const ghostNext = computed(() => ghostLine(1))
const ghostNext2 = computed(() => ghostLine(2))
/* 形态一 墨迹残影（对 fuyutsik 参考）：无封面无列表，当前行大字自由落位，
   每句换一种落位（横排右下/竖排左/斜向错落/横排左上），已唱行缩小变淡
   留在别处成残影轨迹；逐行出现，不逐字卡拉OK。 */
const inkVariant = computed(() => ((stageIndex.value % 4) + 4) % 4)
const inkChars = computed(() => {
  const n = stageChars.value.length
  void n // 行内字号基本一致（参考层级差在行间），不再自创中央 hero 放大
  return stageChars.value.map(c => {
    const seed = ((stageIndex.value * 73 + c.index * 29) % 100) / 100
    const punct = /[，。！？、,.!?…—·「」『』（）()]/.test(c.ch)
    return { ...c, scale: (punct ? .68 : .97 + seed * .06).toFixed(2),
      drop: ((seed - .5) * .17).toFixed(2) + 'em', rot: ((seed - .5) * 3.6).toFixed(1) + 'deg' }
  })
})
/* 形态二 字母漂浮拼合（对 7D7.B.6 参考）：未唱字散布漂浮，唱到逐字飞回拼合；
   字号差极大（关键词大、虚词小），基线错落。 */
const floatChars = computed(() => {
  // 长行（尤其中英混排）收敛错落幅度：行越长，基线错位与字号差越小，
  // 否则换行后两行字母交错重叠（2026-12-12 截图实测）。
  // 中文按词组散布：连续汉字每 2 字一组共享组偏移、组内只留小抖动，
  // 飞入途中词组不拆散、不互相压字（0356 截图「身体」叠字即此因）；
  // 拉丁字母仍逐字漂浮（参考的字母拼合感）。
  const damp = Math.min(1, 8 / Math.max(stageUnits.value, 8))
  const chars = stageChars.value
  const isCjk = (ch: string) => /[\u3400-\u9fff\uf900-\ufaff]/.test(ch)
  let cjkRun = 0 // 当前连续汉字串内序号，遇非汉字清零
  return chars.map(c => {
    const seed = (stageIndex.value * 97 + c.index * 31) % 100 / 100
    const seed2 = (stageIndex.value * 57 + c.index * 17) % 100 / 100
    const big = seed > .72
    if (!isCjk(c.ch)) {
      cjkRun = 0
      return { ...c, fx: ((seed - .5) * 4.6 * damp).toFixed(2) + 'em', fy: ((seed2 - .5) * 3.2 * damp).toFixed(2) + 'em', fr: ((seed - .5) * 60 * damp).toFixed(0) + 'deg',
        fs: (big ? 1 + .18 * damp : 0.94 + seed * .08 * damp).toFixed(2), base: ((seed2 - .5) * .05 * damp).toFixed(2) + 'em' }
    }
    const group = Math.floor(cjkRun / 2)
    cjkRun += 1
    // 组种子只跟组号走：同组两字同偏移，词组整体漂移
    const gSeed = (stageIndex.value * 97 + group * 53) % 100 / 100
    const gSeed2 = (stageIndex.value * 57 + group * 29) % 100 / 100
    const jx = (seed - .5) * .22 * damp // 组内抖动上限 .11em，压不到邻字
    const jy = (seed2 - .5) * .3 * damp
    return { ...c,
      fx: ((gSeed - .5) * 1.7 * damp + jx).toFixed(2) + 'em',
      fy: ((gSeed2 - .5) * 2.0 * damp + jy).toFixed(2) + 'em',
      fr: ((gSeed - .5) * 26 * damp + (seed - .5) * 6 * damp).toFixed(0) + 'deg',
      fs: (big ? 1 + .1 * damp : 0.96 + seed * .05 * damp).toFixed(2),
      base: ((gSeed2 - .5) * .05 * damp).toFixed(2) + 'em' }
  })
})
/** 间奏空镜：距下一句还远（前奏未到首行 / 长间隙中段）时三套参考形态
 *  只留呼吸圆点，不让上一句歌词干挂着。阈值保守，正常句间不触发。 */
const isInterlude = computed(() => {
  if (!hasLyrics.value || !playerStore.isPlaying) return false
  const pos = playerStore.positionMs
  const lines = displayLines.value
  if (activeIndex.value < 0) return lines.length > 0 && lines[0]!.timeMs - pos > 6000
  const cur = lines[activeIndex.value]
  const next = lines[activeIndex.value + 1]
  if (!cur || !next) return false
  return next.timeMs - cur.timeMs > 14000 && pos - cur.timeMs > 5000 && next.timeMs - pos > 6000
})
/**
 * 行内逐字进度 0..1：无逐字时间戳时按当前行 timeMs → 下一行 timeMs 线性插值；
 * 末行到整曲时长为止。未到首行时为 0。无歌词时用整曲进度推进歌名巨字。
 */
const lineProgress = computed(() => {
  if (!hasLyrics.value) return playerStore.progress
  return lineProgressAt(displayLines.value, activeIndex.value, playerStore.positionMs, durationMs.value)
})

/** 舞台巨字文本：有歌词用当前行，无歌词用歌名 */
const stageText = computed(() => stageLine.value?.text ?? track.value?.title ?? '')

/** 译文行：当前行译文；无歌词时歌手名占这个位置 */
const subLine = computed(() => {
  if (hasLyrics.value) return stageLine.value?.translation?.trim() ?? ''
  if (lyricsLoading.value) return '歌词加载中…'
  return track.value?.artist?.trim() || ''
})

const stageUnits = computed(() => textUnits(stageText.value))

/** 逐字三态拆分（各模式共用）：已唱 / 当前 / 未唱 */
const stageChars = computed(() => stageCharsOf(stageText.value, lineProgress.value))
/* 形态三 传送带推镜（对友人A 参考）：整行随进度左移、新字右入，镜头持续推近。 */
/* 巨字字号沿行递减（参考首字约 18% 屏高→末字约 8%），不再整行等大塞满 */
const giantChars = computed(() => {
  const n = Math.max(stageChars.value.length, 1)
  return stageChars.value.map(c => ({ ...c, scale: (n === 1 ? 1 : 1.16 - (c.index / (n - 1)) * .52).toFixed(2) }))
})
const giantStyle = computed<Record<string, string>>(() => ({
  '--units': String(Math.max(stageUnits.value, 5)),
  transform: `translateX(${(0.6 - lineProgress.value * 1.2).toFixed(2)}vw) scale(${(1 + lineProgress.value * .02).toFixed(3)})`,
}))

/* ===== 第三套 对角手写（2026-12-12 用户指定 fuyutsik Folia 0.7.26 前 4.5 秒，clean-room）=====
 * 当前句拆词块（汉字 2 字一组、拉丁整词）散布右上，基线起伏/单字微倾/大小不一；
 * 旧句一行留左下锚点成对角；新词逐个淡入去模糊上浮，旧句淡出加模糊不滑出。 */
const brushBlocks = computed(() => {
  const chars = stageChars.value
  const blocks: { key: number; chars: typeof chars; drop: string; gap: string }[] = []
  let i = 0
  while (i < chars.length) {
    const ch = chars[i]!.ch
    let j = i + 1
    if (/[\u3400-\u9fff]/.test(ch)) {
      if (j < chars.length && /[\u3400-\u9fff]/.test(chars[j]!.ch)) j += 1
    } else if (/[A-Za-z0-9]/.test(ch)) {
      while (j < chars.length && /[A-Za-z0-9'’-]/.test(chars[j]!.ch)) j += 1
    }
    const seed = ((stageIndex.value * 61 + blocks.length * 37) % 100) / 100
    const seed2 = ((stageIndex.value * 43 + blocks.length * 53) % 100) / 100
    blocks.push({
      key: i,
      chars: chars.slice(i, j).map((c) => {
        const cs = ((stageIndex.value * 73 + c.index * 29) % 100) / 100
        return { ...c, scale: (0.9 + cs * 0.24).toFixed(2), rot: ((cs - 0.5) * 6).toFixed(1) + 'deg', drop: ((cs - 0.5) * 0.16).toFixed(2) + 'em' } as typeof c & { scale: string; rot: string; drop: string }
      }),
      drop: ((seed - 0.5) * 0.34).toFixed(2) + 'em',
      gap: (0.04 + seed2 * 0.2).toFixed(2) + 'em',
    })
    i = j
    while (i < chars.length && chars[i]!.ch === '\u00a0') i += 1
  }
  return blocks
})

/* ===== 第四套 运镜海报（2026-12-12 用户指定榆槡视频，clean-room）=====
 * 歌词是连续 2.5D 排版海报空间：每句字簇摆在世界坐标不同位置（横排/竖排/
 * 对角/散点逐句变），虚拟相机整首不停推进横移斜移轻滚转，从上一字簇飞到
 * 下一；无硬切，旧句被镜头甩出画外，新句对角进入。相机位置用 Catmull-Rom
 * 穿过相邻字簇中心，句间速度连续不停顿；缩放/滚转是全局相位的连续函数。 */
function camClusterPos(i: number): { x: number; y: number; rot: number; stretch: number } {
  // 世界坐标（vw/vh，相对画面中心）：横向每句推进约 78vw，纵向正弦错落
  return {
    x: i * 78,
    y: Math.sin(i * 2.3 + 0.6) * 15,
    rot: [-4, 3, -9, 6][((i % 4) + 4) % 4]!,
    stretch: [1, 1.14, 0.9, 1.06][((i % 4) + 4) % 4]!,
  }
}
interface CamGroup { key: number; chars: (typeof stageChars.value); kind: 'key' | 'sub' | 'mid'; size?: string }
function camGroupsOf(text: string, prog: number): CamGroup[] {
  const chars = stageCharsOf(text, prog)
  const tokens: { chars: typeof chars; units: number }[] = []
  let i = 0
  while (i < chars.length) {
    const ch = chars[i]!.ch
    let j = i + 1
    if (/[\u3400-\u9fff]/.test(ch)) {
      while (j < chars.length && /[\u3400-\u9fff]/.test(chars[j]!.ch) && j - i < 3) j += 1
    } else if (/[A-Za-z0-9]/.test(ch)) {
      while (j < chars.length && /[A-Za-z0-9'’-]/.test(chars[j]!.ch)) j += 1
    }
    const slice = chars.slice(i, j)
    tokens.push({ chars: slice, units: slice.reduce((a, c) => a + charUnits(c.ch), 0) })
    i = j
    while (i < chars.length && chars[i]!.ch === '\u00a0') i += 1
  }
  if (!tokens.length) return []
  // 一句拆 2-4 组：关键词组（最长词）巨字，其余次级/中级
  const groups: { chars: typeof chars; units: number }[] = []
  const totalUnits = tokens.reduce((a, t) => a + t.units, 0)
  const per = Math.ceil(tokens.length / Math.min(4, Math.max(2, Math.ceil(totalUnits / 3.4))))
  for (let k = 0; k < tokens.length; k += per) {
    const part = tokens.slice(k, k + per)
    groups.push({ chars: part.flatMap((t) => t.chars), units: part.reduce((a, t) => a + t.units, 0) })
  }
  const keyAt = groups.reduce((best, g, gi) => (g.units > groups[best]!.units ? gi : best), 0)
  return groups.map((g, gi) => ({
    key: gi,
    chars: g.chars,
    kind: gi === keyAt ? 'key' as const : gi % 2 ? 'sub' as const : 'mid' as const,
    // 关键词组按组宽反推字号：力量感优先，单字占屏高 1/3 以上、敢裁切出屏
    size: gi === keyAt
      ? `clamp(72px, min(40vh, ${(122 / Math.max(g.units, 1)).toFixed(1)}vw), 380px)`
      : undefined,
  }))
}
const camClusters = computed(() => {
  const out: { idx: number; offset: number; groups: CamGroup[]; style: Record<string, string> }[] = []
  for (const offset of [-1, 0, 1]) {
    const idx = stageIndex.value + offset
    const line = idx >= 0 && idx < displayLines.value.length ? displayLines.value[idx] : null
    const text = line?.text ?? (offset === 0 ? stageText.value : '')
    if (!text) continue
    const pos = camClusterPos(Math.max(idx, 0))
    const lp = lineProgress.value
    // 句间交叉淡化位移：旧簇句首 30% 内淡出、新簇句尾 18% 淡入
    const opacity = offset === 0 ? 1
      : offset < 0 ? Math.max(0, 0.55 * (1 - lp / 0.3))
      : lp > 0.82 ? ((lp - 0.82) / 0.18) * 0.9 : 0
    out.push({
      idx, offset,
      groups: camGroupsOf(text, offset === 0 ? lineProgress.value : offset < 0 ? 1 : 0),
      style: {
        left: `calc(50% + ${pos.x}vw)`,
        top: `calc(50% + ${pos.y}vh)`,
        transform: `translate(-50%,-50%) rotate(${pos.rot}deg) scaleY(${pos.stretch})`,
        opacity: opacity.toFixed(3),
      },
    })
  }
  return out
})
let camSmooth: { x: number; y: number; s: number; r: number; rx: number; ry: number } | null = null
const camWorldRef = ref<HTMLElement | null>(null)
const camDecorRef = ref<HTMLElement | null>(null)
const camFgRef = ref<HTMLElement | null>(null)
/** 运镜海报相机 v2（2026-12-12 用户纠正 + Folia 源码机制核实，clean-room）：
 * Folia 的相机不是自由漂移：焦点按每个语义字的开唱时刻在字与字之间插值，
 * 并以约 0.5 的阻尼系数向句段中心收（不完全贴字），首字前/末字后停住；
 * 整首按绝对时间编译成 shot，拖进度画面确定。照此机制自写：句内镜头
 * 跟着演唱进度逐字轻推（焦点=当前字在字簇内的位置×0.5 阻尼），唱到哪
 * 走到哪；句尾最后 18% 才 ease 推进到下一字簇首字，句间有明确推进段；
 * 缩放只做句内 1.0→1.06 的轻推、滚转只随字簇倾角在推进段过渡，
 * 不再有全局正弦漂移的 AI 感。背景=当前歌封面放大模糊（backdrop 层），
 * 前景光带与背景同源取色（screen 混合扫过）。 */
function camSpacePose(now: number): { x: number; y: number; s: number; r: number; rx: number; ry: number } {
  const idx = Math.max(0, stageIndex.value)
  let prog = lineProgress.value
  const line = stageLine.value
  if (line && playerStore.isPlaying) {
    const est = posStampMs + Math.min(400, now - posStamp)
    const next = displayLines.value[idx + 1]
    const end = next ? next.timeMs : Math.max(durationMs.value, line.timeMs + 1000)
    if (end > line.timeMs) prog = Math.min(1, Math.max(0, (est - line.timeMs) / (end - line.timeMs)))
  }
  const focusOf = (ci: number, text: string, pr: number) => {
    const pos = camClusterPos(ci)
    const n = Math.max(1, Array.from(text).length)
    const groups = Math.max(1, camGroupsOf(text, 0).length)
    const frac = Math.min(1, Math.max(0, pr))
    // 当前字在字簇内的近似位置（横向随字序、纵向随组序），×0.5 阻尼向簇心收
    const fx = (frac - 0.5) * 40 * 0.72
    const fy = (frac * (groups - 1) - (groups - 1) / 2) * 17 * 0.72
    return { x: pos.x + fx, y: pos.y + fy, r: Math.max(-2, Math.min(2, -pos.rot * 0.32)) }
  }
  const cur = focusOf(idx, stageText.value, prog)
  const nextLine = displayLines.value[idx + 1]
  // 27 秒式取景飞行（力量感）：句首拉远露整句（0.92）→ 关键词段猛推近
  // （1.24）→ 停顿段稳住微收（1.19）→ 句尾推进下一簇回落，全程连续
  const ss = (v: number) => { const x = Math.min(1, Math.max(0, v)); return x * x * (3 - 2 * x) }
  const push = prog < 0.14
    ? 0.92 + 0.08 * ss(prog / 0.14)
    : prog < 0.52
      ? 1.0 + 0.24 * ss((prog - 0.14) / 0.38)
      : prog < 0.82
        ? 1.24 - 0.05 * ss((prog - 0.52) / 0.3)
        : 1.19 - 0.27 * ss((prog - 0.82) / 0.18)
  /* rx/ry = 位姿相对当前字簇中心的偏移。簇心在句尾推进段随 e
     从 idx 连续滑到 idx+1 —— 旧写法在 camTick 里直接减 idx*78，
     换句瞬间背景相对位移跳 23vw，整屏卡一下（逐帧差分实测）。 */
  const centerY = (i: number) => Math.sin(i * 2.3 + 0.6) * 15
  if (!nextLine || prog < 0.82) {
    return { ...cur, s: push, rx: cur.x - idx * 78, ry: cur.y - centerY(idx) }
  }
  // 句尾推进段：easeInOut 滑向下一字簇首字焦点，缩放回落再起推
  const t = (prog - 0.82) / 0.18
  const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2
  const nxt = focusOf(idx + 1, nextLine.text, 0)
  const px2 = cur.x + (nxt.x - cur.x) * e
  const py2 = cur.y + (nxt.y - cur.y) * e
  return {
    x: px2,
    y: py2,
    s: push + (0.92 - push) * e,
    r: cur.r + (nxt.r - cur.r) * e,
    rx: px2 - (idx + e) * 78,
    ry: py2 - (centerY(idx) + (centerY(idx + 1) - centerY(idx)) * e),
  }
}

/* ===== 3.1.0 Folia 式运镜（clean-room 原创）：相机 rig =====
 * 每句一个镜头（推近/拉远/左摇/右摇/升镜，按曲+句号确定性哈希选），
 * 镜头目标随行内进度在起止位姿间 easeInOut 插值；实际位姿用临界阻尼
 * 弹簧逐帧追赶目标——换句时目标跳变被弹簧抹成连续运镜，不切镜。
 * 只写 transform（相机层 + 背景反向视差层），不触发 Vue 重渲染，保 60fps。
 * positionMs 是 timeupdate 阶梯值：按墙钟外推（上限 400ms）得到连续进度。 */
const cameraRef = ref<HTMLElement | null>(null)
const backdropRef = ref<HTMLElement | null>(null)
const depthFarRef = ref<HTMLElement | null>(null)
const depthNearRef = ref<HTMLElement | null>(null)
interface CamPose { x: number; y: number; s: number; r: number }
const SHOTS: { name: string; from: CamPose; to: CamPose }[] = [
  { name: 'PUSH IN', from: { x: 0.6, y: 0.4, s: 1.015, r: 0 }, to: { x: -0.8, y: -0.5, s: 1.13, r: -0.35 } },
  { name: 'PULL BACK', from: { x: -0.7, y: -0.4, s: 1.14, r: 0.3 }, to: { x: 0.5, y: 0.5, s: 1.02, r: 0 } },
  { name: 'PAN LEFT', from: { x: 1.35, y: 0.15, s: 1.06, r: 0.18 }, to: { x: -1.35, y: -0.15, s: 1.06, r: -0.18 } },
  { name: 'PAN RIGHT', from: { x: -1.35, y: -0.15, s: 1.06, r: -0.18 }, to: { x: 1.35, y: 0.15, s: 1.06, r: 0.18 } },
  { name: 'RISE', from: { x: 0.3, y: 1.5, s: 1.05, r: 0 }, to: { x: -0.3, y: -1.3, s: 1.1, r: 0 } },
  // 穿行：镜头穿过字层，巨字向四边裁出画面（景深层反向拉开）
  { name: 'DOLLY THROUGH', from: { x: 0.3, y: 0.2, s: 1.0, r: 0 }, to: { x: -0.8, y: -0.45, s: 1.2, r: -0.4 } },
  { name: 'ORBIT', from: { x: -1.1, y: 0.45, s: 1.08, r: -0.65 }, to: { x: 1.1, y: -0.45, s: 1.08, r: 0.65 } },
]
const shotName = computed(() => {
  const idx = Math.max(0, stageIndex.value)
  return SHOTS[hashTrackId(`${track.value?.id ?? ''}:${idx}`) % SHOTS.length]!.name
})
let cam: CamPose = { x: 0, y: 0, s: 1.04, r: 0 }
let pointerPar = { x: 0, y: 0 }
let posStamp = performance.now()
let posStampMs = 0
watch(() => playerStore.positionMs, (ms) => { posStampMs = ms; posStamp = performance.now() })
function camTarget(now: number): CamPose {
  const idx = Math.max(0, stageIndex.value)
  const shot = SHOTS[hashTrackId(`${track.value?.id ?? ''}:${idx}`) % SHOTS.length]!
  let prog = lineProgress.value
  const line = stageLine.value
  if (line && playerStore.isPlaying) {
    const est = posStampMs + Math.min(400, now - posStamp)
    const next = displayLines.value[idx + 1]
    const end = next ? next.timeMs : Math.max(durationMs.value, line.timeMs + 1000)
    if (end > line.timeMs) prog = Math.min(1, Math.max(0, (est - line.timeMs) / (end - line.timeMs)))
  }
  const e = prog < 0.5 ? 2 * prog * prog : 1 - Math.pow(-2 * prog + 2, 2) / 2
  // 聊天/绣线是信息型排版，运镜幅度收至 35%，不晃读；三套参考形态
  // 自带落位/拼合/左移，相机再全幅推会把巨字推出画面，同样收至 35%
  const damp = (['walllist', 'floatjoin', 'brushdiag', 'camspace'].includes(mode.value) ? 0 : ['chat', 'stitch', 'giantglow'].includes(mode.value) ? 0.35 : 1) * (mood.value?.camAmp ?? 1)
  const lerp = (a: number, b: number) => a + (b - a) * e
  return {
    x: lerp(shot.from.x, shot.to.x) * damp + pointerPar.x,
    y: lerp(shot.from.y, shot.to.y) * damp + pointerPar.y,
    s: 1 + (lerp(shot.from.s, shot.to.s) - 1) * damp,
    r: lerp(shot.from.r, shot.to.r) * damp,
  }
}
let camRaf = 0
let camLast = 0
let viewW = window.innerWidth
let viewH = window.innerHeight
function onCamResize() { viewW = window.innerWidth; viewH = window.innerHeight }
function startCam() {
  if (camRaf || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  camRaf = requestAnimationFrame(camTick)
}
function stopCam() {
  cancelAnimationFrame(camRaf)
  camRaf = 0
}
function camTick(now: number) {
  camRaf = requestAnimationFrame(camTick)
  if (document.hidden) { camLast = now; return }
  const dt = Math.min(50, now - (camLast || now))
  camLast = now
  const t = camTarget(now)
  const k = 1 - Math.exp(-dt / (170 / (mood.value?.camSpeed ?? 1))) // 弹簧时间常数 170ms÷曲风速度：慢歌慵懒、燃曲跟手
  cam = {
    x: cam.x + (t.x - cam.x) * k,
    y: cam.y + (t.y - cam.y) * k,
    s: cam.s + (t.s - cam.s) * k,
    r: cam.r + (t.r - cam.r) * k,
  }
  // 静止且已收敛（暂停/无视差变化）时跳过四层 transform 写入，省合成
  const settled = !playerStore.isPlaying &&
    Math.abs(t.x - cam.x) + Math.abs(t.y - cam.y) + Math.abs(t.s - cam.s) * 40 + Math.abs(t.r - cam.r) < 0.004
  if (settled) return
  const el = cameraRef.value
  if (el) {
    el.style.transform =
      `translate3d(${(cam.x * viewW) / 100}px, ${(cam.y * viewH) / 100}px, 0) scale(${cam.s}) rotate(${cam.r}deg)`
  }
  // 多层景深：远景巨字残影 0.55× 反向、近景粒子/HUD 1.5× 同向，纵深随运镜拉开
  const far = depthFarRef.value
  if (far) far.style.transform = `translate3d(${(-cam.x * viewW * 0.55) / 100}px, ${(-cam.y * viewH * 0.55) / 100}px, 0) scale(${1 + (cam.s - 1) * 0.4})`
  const near = depthNearRef.value
  if (near) near.style.transform = `translate3d(${(cam.x * viewW * 1.5) / 100}px, ${(cam.y * viewH * 1.5) / 100}px, 0) scale(${1 + (cam.s - 1) * 1.6})`
  if (mode.value === 'camspace') {
    // 四层视差：背景 0.3 / 制图装饰 0.6 / 歌词世界 1.0 / 前景光带 1.4
    // 位姿再过一层临界阻尼平滑（τ=110ms）：目标连续、实际更丝滑无抖
    const target = camSpacePose(now)
    if (!camSmooth || Math.abs(target.x - camSmooth.x) > 40) camSmooth = { ...target }
    else {
      const kk = 1 - Math.exp(-dt / 110)
      camSmooth = {
        x: camSmooth.x + (target.x - camSmooth.x) * kk,
        y: camSmooth.y + (target.y - camSmooth.y) * kk,
        s: camSmooth.s + (target.s - camSmooth.s) * kk,
        r: camSmooth.r + (target.r - camSmooth.r) * kk,
        rx: camSmooth.rx + (target.rx - camSmooth.rx) * kk,
        ry: camSmooth.ry + (target.ry - camSmooth.ry) * kk,
      }
    }
    const pose = camSmooth
    const px = (pose.x * viewW) / 100
    const py = (pose.y * viewH) / 100
    const rad = (pose.r * Math.PI) / 180
    const layerT = (f: number) => {
      const sc = 1 + (pose.s - 1) * f
      const tx = -sc * (px * f * Math.cos(rad) - py * f * Math.sin(rad))
      const ty = -sc * (px * f * Math.sin(rad) + py * f * Math.cos(rad))
      return `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(${sc.toFixed(4)}) rotate(${(pose.r * f).toFixed(3)}deg)`
    }
    if (camWorldRef.value) camWorldRef.value.style.transform = layerT(1)
    // 装饰/前景/背景是屏幕空间层：只吃相机相对当前字簇的位移，
    // 吃绝对世界坐标会随句号推进飞出画面（截图实测整层消失）
    const relX = (pose.rx * viewW) / 100
    const relY = (pose.ry * viewH) / 100
    const relT = (f: number) =>
      `translate3d(${(-relX * f).toFixed(1)}px, ${(-relY * f).toFixed(1)}px, 0) scale(${(1 + (pose.s - 1) * f).toFixed(4)}) rotate(${(pose.r * f).toFixed(3)}deg)`
    if (camDecorRef.value) camDecorRef.value.style.transform = relT(0.6)
    if (camFgRef.value) camFgRef.value.style.transform = relT(1.4)
    const bgEl2 = backdropRef.value
    if (bgEl2) bgEl2.style.transform = `translate3d(${(-relX * 0.3).toFixed(1)}px, ${(-relY * 0.3).toFixed(1)}px, 0) scale(1.18)`
    return
  }
  const bg = backdropRef.value
  if (bg) {
    // 背景反向视差（幅度 38%）+ 恒定放大防露边，与歌词层拉开纵深
    bg.style.transform =
      `translate3d(${(-cam.x * viewW * 0.38) / 100}px, ${(-cam.y * viewH * 0.38) / 100}px, 0) scale(1.07)`
  }
}

/* ===== 3.1.0 逐字版式轮换：每句换一种排版（平排/弧线/散点/竖排/斜落）=====
 * 版式按句序轮换（种子随曲），逐字偏移用 CSS 独立属性 translate/rotate/scale
 * 叠加在入场动画 transform 之外，互不打架；只作用于 frame/classic 主舞台。 */
type CineLayout = 'flat' | 'arc' | 'scatter' | 'vertical' | 'diagonal'
/* 版式轮换序列随曲风：慢歌平排/弧线、摇滚散点/斜落、古风竖排、夜晚竖排穿插 */
const MOOD_LAYOUT_SEQ: Record<GenreMoodId, CineLayout[]> = {
  ballad: ['flat', 'arc', 'flat', 'flat', 'arc', 'flat'],
  rock: ['scatter', 'diagonal', 'flat', 'scatter', 'diagonal', 'flat'],
  electronic: ['scatter', 'flat', 'diagonal', 'scatter', 'flat', 'arc'],
  rap: ['diagonal', 'scatter', 'flat', 'diagonal', 'flat', 'scatter'],
  folk: ['arc', 'flat', 'flat', 'arc', 'flat', 'flat'],
  guofeng: ['vertical', 'flat', 'vertical', 'arc', 'vertical', 'flat'],
  jazz: ['arc', 'flat', 'arc', 'flat', 'scatter', 'flat'],
  night: ['flat', 'vertical', 'flat', 'arc', 'flat', 'vertical'],
}
const cineLayout = computed<CineLayout>(() => {
  // 长句（>13 字）折行后弧线/散点/竖排的逐字偏移会把字甩开，只走平排保可读
  if (Array.from(stageText.value).length > 13) return 'flat'
  const seq = MOOD_LAYOUT_SEQ[mood.value?.id ?? 'ballad']
  const seed = hashTrackId(track.value?.id ?? 'xmusic') % seq.length
  return seq[(Math.max(0, stageIndex.value) + seed) % seq.length]!
})
const cineChars = computed(() => {
  const chars = stageChars.value
  const n = chars.length
  const layout = cineLayout.value
  const totalUnits = chars.reduce((sum, c) => sum + charUnits(c.ch), 0) || 1
  let cum = 0
  return chars.map((c) => {
    const unit = charUnits(c.ch)
    const mid = c.index - (n - 1) / 2
    let translate = '0px 0px'
    let rotate = '0deg'
    let scale = '1'
    if (layout === 'arc') {
      translate = `0px ${Math.min(0.2, Math.pow(Math.abs(mid), 1.6) * 0.012).toFixed(3)}em`
      rotate = `${Math.max(-7, Math.min(7, mid * 1.5)).toFixed(2)}deg`
    } else if (layout === 'scatter') {
      const h = hashTrackId(`${track.value?.id ?? ''}:${stageIndex.value}:${c.index}`)
      translate = `${(((h % 41) - 20) / 100).toFixed(2)}em ${((((h >> 6) % 61) - 30) / 100).toFixed(2)}em`
      rotate = `${(((h >> 12) % 15) - 7).toFixed(1)}deg`
      scale = (0.84 + ((h >> 18) % 36) / 100).toFixed(2)
    } else if (layout === 'vertical') {
      const dx = -(cum + unit / 2) + totalUnits / 2
      translate = `${dx.toFixed(3)}em ${(mid * 1.04).toFixed(3)}em`
    } else if (layout === 'diagonal') {
      translate = `0px ${(mid * 0.16).toFixed(3)}em`
      rotate = '-3deg'
    }
    cum += unit
    return { ...c, translate, rotate, scale }
  })
})
/* 近景粒子：确定性散布的尘光点（CSS 漂移+闪烁，transform/opacity only） */
const cineParticles = Array.from({ length: 44 }, (_, i) => {
  const h = hashTrackId(`particle:${i}`)
  return {
    left: `${(h % 1000) / 10}%`,
    top: `${((h >> 10) % 1000) / 10}%`,
    size: `${1.5 + ((h >> 20) % 30) / 10}px`,
    delay: `${-((h >> 5) % 14000) / 1000}s`,
    dur: `${9 + ((h >> 15) % 9000) / 1000}s`,
  }
})

/* ===== 3.1.0 退场行：换句时上一句逐字错峰散出（与新句入场同拍交叉） ===== */
const leavingLine = ref<{ key: string; text: string; left: boolean } | null>(null)
let leavingTimer: ReturnType<typeof setTimeout> | null = null
watch(stageIndex, (idx, prevIdx) => {
  if (prevIdx === undefined || prevIdx < 0 || idx === prevIdx) return
  const prev = displayLines.value[prevIdx]
  if (!prev || prev.text === stageText.value) return
  leavingLine.value = {
    key: `leave-${prev.timeMs}-${idx}`,
    text: prev.text,
    left: mode.value === 'frame' || mode.value === 'tilt' || mode.value === 'diagonal' || mode.value === 'immersive',
  }
  if (leavingTimer) clearTimeout(leavingTimer)
  leavingTimer = setTimeout(() => { leavingLine.value = null }, 540)
})
watch(() => track.value?.id, () => { leavingLine.value = null })
const leavingChars = computed(() =>
  leavingLine.value ? Array.from(leavingLine.value.text).map((ch, i) => ({ ch: ch === ' ' ? '\u00a0' : ch, i })) : [],
)

/* ===== 模式 C tilt：拆行 + 每行点亮进度 ===== */
const tiltLines = computed(() => splitTiltLines(stageText.value))
function tiltLineState(index: number): 'sung' | 'current' | 'unsung' {
  const total = tiltLines.value.length
  if (total === 0) return 'unsung'
  const at = lineProgress.value * total
  if (index < Math.floor(at)) return 'sung'
  if (index === Math.floor(at) && at < total) return 'current'
  return 'unsung'
}

/* ===== 模式 D poster：竖排分列 + 每列逐字三态（按全局字序） ===== */
const posterColumns = computed(() => {
  const cols = splitPosterColumns(stageText.value)
  const total = cols.reduce((sum, c) => sum + Array.from(c).length, 0)
  const lit = lineProgress.value * total
  const currentAt = Math.floor(lit)
  let offset = 0
  return cols.map((col) => {
    const chars = Array.from(col).map((ch, i) => {
      const global = offset + i
      return {
        ch,
        index: global,
        state:
          global < currentAt
            ? ('sung' as const)
            : global === currentAt && lit < total
              ? ('current' as const)
              : ('unsung' as const),
      }
    })
    offset += Array.from(col).length
    return chars
  })
})



/* ===== 模式 G 群聊：当前句 ±2 行气泡窗，左右交替 ===== */
const chatLines = computed(() => {
  if (displayLines.value.length === 0) {
    return track.value
      ? [{ key: `chat-title-${track.value.id}`, text: track.value.title, offset: 0 }]
      : []
  }
  const out: { key: string; text: string; offset: number }[] = []
  for (let offset = -2; offset <= 2; offset++) {
    const line = ghostLine(offset)
    if (line) out.push({ key: `chat-${line.timeMs}`, text: line.text, offset })
  }
  return out
})

/**
 * 整行左移量（em）：逐字推进时整行缓慢左移，当前字大致停留在画面左部；
 * 短行几乎不动，长行左移更多，左端被裁切渐隐。transform 过渡平滑衔接 positionMs 的阶梯更新。
 */
const stageStyle = computed<Record<string, string>>(() => {
  // 3.1.0 第三轮·frame 巨字溢出收敛：字号已按字宽单位反推到整行 ≤86vw，
  // 左移只做轻跟踪（长行末段略裁左端），不再靠大左移追赶溢出的右端。
  const shift = lineProgress.value * Math.max(0, stageUnits.value - 9) * 0.5
  return {
    '--units': String(Math.max(stageUnits.value, 6)),
    '--n': String(Math.max(Array.from(stageText.value).length, 1)),
    '--shift': shift.toFixed(3),
  }
})


/* ===== 0.8.0 新模式数据：沉浸海报拆词 / 圆环 / 台阶 / 绣线 ===== */
const posterTokens = computed(() => posterTokensOf(stageText.value, lineProgress.value))
/** 分段圆环：周长归一 100，行进度驱动 dashoffset */
const ringDash = computed(() => ({
  strokeDasharray: '100',
  strokeDashoffset: String(100 - Math.round(lineProgress.value * 1000) / 10),
}))
const stepsLines = computed(() => splitTiltLines(stageText.value))
function stepsState(index: number): 'sung' | 'current' | 'unsung' {
  const total = stepsLines.value.length
  if (total === 0) return 'unsung'
  const at = lineProgress.value * total
  if (index < Math.floor(at)) return 'sung'
  if (index === Math.floor(at) && at < total) return 'current'
  return 'unsung'
}
/** 绣线三行信息表：眉题编号 + 歌手/专辑/曲序时长 */
const stitchRows = computed(() => [
  { label: 'ARTIST', value: track.value?.artist || '未知歌手', note: '原唱' },
  { label: 'ALBUM', value: track.value?.album || '单曲', note: queueLabel.value || '—' },
  { label: 'LENGTH', value: formatMs(durationMs.value), note: modeDef.value.name },
])
const stitchNo = computed(() =>
  playerStore.currentIndex >= 0
    ? `NO.${String(playerStore.currentIndex + 1).padStart(2, '0')}`
    : 'NO.01',
)

/* ===== 切歌布页卷起 + 背景封面 600ms ease-out 交叉淡化（2026-12-14 与 p1/p2 同节奏） ===== */
const curlKey = ref(0)
const prevBackdrop = ref<{ id: string; coverUrl: string } | null>(null)
let backdropTimer: ReturnType<typeof setTimeout> | null = null
watch(
  () => track.value?.id,
  (id, prevId) => {
    if (!id || !prevId || id === prevId) return
    curlKey.value++
  },
)
watch(
  () => track.value?.coverUrl,
  (url, prevUrl) => {
    if (!prevUrl || prevUrl === url) return
    prevBackdrop.value = { id: prevUrl, coverUrl: prevUrl }
    if (backdropTimer) clearTimeout(backdropTimer)
    backdropTimer = setTimeout(() => { prevBackdrop.value = null }, 650)
  },
)

/* 鼠标视差：指针位置喂相机弹簧，不直接绑 transform */
let lastPointer = { x: -1, y: -1 }
function onPointerMove(event: MouseEvent) {
  if (Math.abs(event.clientX - lastPointer.x) + Math.abs(event.clientY - lastPointer.y) < 2) return
  lastPointer = { x: event.clientX, y: event.clientY }
  pointerPar = {
    x: (event.clientX / Math.max(1, window.innerWidth) - 0.5) * 0.9,
    y: (event.clientY / Math.max(1, window.innerHeight) - 0.5) * 0.7,
  }
}

onMounted(() => {
  // Esc 由 App 全局层栈处理（面板先关、再退播放页），此处不再自带
  posStampMs = playerStore.positionMs
  posStamp = performance.now()
  window.addEventListener('resize', onCamResize)
  // 资源占用：窗口隐藏/最小化时停运镜循环，回显自动恢复
  if (!windowActivity.hidden.value) startCam()
  watch(() => windowActivity.hidden.value, (hidden) => {
    if (hidden) stopCam()
    else startCam()
  })
})

onBeforeUnmount(() => {
  stopCam()
  window.removeEventListener('resize', onCamResize)
  if (leavingTimer) clearTimeout(leavingTimer)
  if (modeToastTimer) clearTimeout(modeToastTimer)
  if (backdropTimer) clearTimeout(backdropTimer)
})
</script>

<template>
  <section
    class="now-playing"
    :class="{
      'is-playing': playerStore.isPlaying,
      'mode-chat': mode === 'chat',
      'mode-immersive': mode === 'immersive',
      'mode-ring': mode === 'ring',
      'mode-steps': mode === 'steps',
      'mode-stitch': mode === 'stitch', 'mode-walllist': mode === 'walllist', 'mode-floatjoin': mode === 'floatjoin', 'mode-giantglow': mode === 'giantglow', 'mode-brushdiag': mode === 'brushdiag', 'mode-camspace': mode === 'camspace',
      'is-entering': uiStore.stagePhase === 'opening',
      [`theme-${uiStore.themeId}`]: true,
      [`pack-${uiStore.stylePackId}`]: true,
      [`mood-${mood?.id ?? 'ballad'}`]: true,
    }"
    :data-mood="mood?.id"
    :style="[npStyle, moodStyle]"
    aria-label="播放页"
    @mousemove="onPointerMove"
  >
    <!-- 近黑深青/橄榄灰雾底：封面深度模糊 + 暗角 + 左下浅灰烟雾高光 -->
    <div ref="backdropRef" class="np-backdrop" aria-hidden="true">
      <CoverImg
        v-if="track?.coverUrl"
        :key="`bg-${track.id}`"
        class="np-backdrop-img"
        empty-class="np-backdrop-img--empty"
        :src="track.coverUrl"
      />
      <CoverImg
        v-if="prevBackdrop"
        :key="`bg-prev-${prevBackdrop.id}`"
        class="np-backdrop-img np-backdrop-img--prev"
        empty-class="np-backdrop-img--empty"
        :src="prevBackdrop.coverUrl"
      />
      <div class="np-backdrop-scrim"></div>
      <div class="np-halftone" aria-hidden="true"></div>
      <div class="np-smoke"></div>
    </div>

    <!-- 1.0.0 主题空间层：流光光斑 / 浮名蓝图巨字 / 粒子地形 -->
    <!-- 1.1.0 风格包配套播放装饰：斜切母题 / 雾字跳动 / 律动海报 -->
    <div class="np-pack-layer" aria-hidden="true">
      <span class="np-pack-slant"></span>
      <span class="np-pack-stripes"></span>
      <span class="np-pack-mist np-pack-mist--a"></span>
      <span class="np-pack-mist np-pack-mist--b"></span>
      <span class="np-pack-frame"></span>
      <span class="np-pack-arcs"></span>
      <span class="np-pack-mosaic"></span>
      <span class="np-pack-rhythm-bar"></span>
      <span v-if="track" class="np-pack-vertical">{{ track.artist }}</span>
      <!-- 五套播放架构骨架（非装饰）：斜切左面板 / 律动中央格 / 展柜玻璃卡 -->
      <div v-if="track" class="np-arch-slant-panel">
        <CoverImg class="np-arch-slant-cover" empty-class="np-arch-slant-cover" :src="track.coverUrl" :initial="track.title" />
        <p class="np-arch-slant-title">{{ track.title }}</p>
        <p class="np-arch-slant-artist">{{ track.artist }}</p>
        <p v-if="track.album" class="np-arch-slant-album">{{ track.album }}</p>
      </div>
      <div class="np-arch-rhythm-cell"></div>
      <div v-if="track" class="np-arch-free-card">
        <CoverImg class="np-arch-free-cover" empty-class="np-arch-free-cover" :src="track.coverUrl" :initial="track.title" />
        <p class="np-arch-free-meta">{{ track.title }} · {{ track.artist }}</p>
      </div>
    </div>
    <div class="np-theme-layer" aria-hidden="true">
      <span class="np-bokeh np-bokeh--a"></span><span class="np-bokeh np-bokeh--b"></span>
      <p v-if="ghostPrev" class="np-blueprint-ghost">{{ ghostPrev.text }}</p>
      <ParticleTerrain v-if="uiStore.particleTerrainOn" :accent="coverColor.hex" :playing="playerStore.isPlaying" :progress="playerStore.progress" />
    </div>

    <!-- 原创取景装饰：L 形取景线 / 小 + 号 / 四角星芒 / 漂浮圆环与方块阶梯 -->
    <div class="np-decor" aria-hidden="true">
      <span class="decor-corner decor-corner--tl"></span>
      <span class="decor-corner decor-corner--br"></span>
      <span class="decor-plus decor-plus--a"></span>
      <span class="decor-plus decor-plus--b"></span>
      <svg class="decor-spark decor-spark--a" viewBox="0 0 24 24"><path d="M12 0 L14.2 9.8 L24 12 L14.2 14.2 L12 24 L9.8 14.2 L0 12 L9.8 9.8 Z" /></svg>
      <svg class="decor-spark decor-spark--b" viewBox="0 0 24 24"><path d="M12 0 L14.2 9.8 L24 12 L14.2 14.2 L12 24 L9.8 14.2 L0 12 L9.8 9.8 Z" /></svg>
      <span class="decor-ring decor-ring--a"></span>
      <span class="decor-ring decor-ring--b"></span>
      <span class="decor-steps">
        <i></i><i></i><i></i><i></i>
      </span>
      <svg class="decor-flower" viewBox="0 0 100 100" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1"><ellipse cx="50" cy="26" rx="13" ry="24"/><ellipse cx="50" cy="26" rx="13" ry="24" transform="rotate(72 50 50)"/><ellipse cx="50" cy="26" rx="13" ry="24" transform="rotate(144 50 50)"/><ellipse cx="50" cy="26" rx="13" ry="24" transform="rotate(216 50 50)"/><ellipse cx="50" cy="26" rx="13" ry="24" transform="rotate(288 50 50)"/><circle cx="50" cy="50" r="7"/></g></svg>
    </div>

    <!-- 切歌布页卷起：一道布面卷边光带横扫 + 舞台轻掀（key 变化重播） -->
    <div v-if="curlKey > 0" :key="`curl-${curlKey}`" class="np-curl" aria-hidden="true"></div>


    <template v-if="track">
      <!-- 3.1.0 远景层：上下句巨字描边残影，反向视差拉开景深 -->
      <div ref="depthFarRef" class="np-depth-far" aria-hidden="true">
        <p v-if="ghostPrev" class="np-depth-word is-prev">{{ ghostPrev.text }}</p>
        <p v-if="ghostNext" class="np-depth-word is-next">{{ ghostNext.text }}</p>
      </div>
      <!-- 3.1.0 相机层：运镜 transform 由 rAF 弹簧直写，不经 Vue 重渲染 -->
      <div ref="cameraRef" class="np-camera">
      <!-- 退场行：上一句逐字错峰散出，与新句入场交叉 -->
      <p v-if="leavingLine" :key="leavingLine.key" class="np-leaving" :class="{ 'is-left': leavingLine.left }" aria-hidden="true"><span v-for="c in leavingChars" :key="c.i" class="np-leaving-char" :style="{ '--i': String(c.i) }">{{ c.ch }}</span></p>
      <!-- 歌词舞台：十一种模式随歌曲变体，切换时背景不重绘、350ms 淡入淡出 -->
      <Transition name="np-mode" mode="out-in">
        <div :key="mode" class="np-mode-stage" aria-live="off">
          <!-- 模式 A 取景框：左部偏中巨字单行，逐字取景框 + RGB 色散，整行缓慢左移 -->
          <template v-if="mode === 'frame'">
            <p v-if="ghostPrev2" :key="`g-2-${ghostPrev2.timeMs}`" class="np-ghost np-ghost--prev2" aria-hidden="true">
              {{ ghostPrev2.text }}
            </p>
            <p v-if="ghostPrev" :key="`g-1-${ghostPrev.timeMs}`" class="np-ghost np-ghost--prev" aria-hidden="true">
              {{ ghostPrev.text }}
            </p>
            <p v-if="ghostNext" :key="`g1-${ghostNext.timeMs}`" class="np-ghost np-ghost--next" aria-hidden="true">
              {{ ghostNext.text }}
            </p>
            <p v-if="ghostNext2" :key="`g2-${ghostNext2.timeMs}`" class="np-ghost np-ghost--next2" aria-hidden="true">
              {{ ghostNext2.text }}
            </p>
            <div class="np-stage">
              <div
                :key="stageLine ? `line-${stageLine.timeMs}` : `title-${track.id}`"
                class="np-stage-line-wrap"
              >
                <h2 class="np-stage-line" :class="`layout-${cineLayout}`" :style="stageStyle" :aria-label="stageText">
                  <span v-for="c in cineChars" :key="c.index" class="cine-in" :style="{ '--i': String(c.index), translate: c.translate, rotate: c.rotate, scale: c.scale }" aria-hidden="true"><span class="np-char cine-rgb" :class="`is-${c.state}`" :data-ch="c.ch"><template v-if="c.state === 'current'"><i class="np-tri np-tri--tl"></i><i class="np-tri np-tri--tr"></i><i class="np-tri np-tri--bl"></i><i class="np-tri np-tri--br"></i></template>{{ c.ch }}</span></span>
                </h2>
              </div>
            </div>
          </template>

          <!-- 模式 B 辉光：居中大号歌词，逐字辉光三态，前后行退后 -->
          <div v-else-if="mode === 'classic'" class="np-classic">
            <p v-if="ghostPrev" :key="`c-prev-${ghostPrev.timeMs}`" class="np-classic-side" aria-hidden="true">
              {{ ghostPrev.text }}
            </p>
            <h2
              :key="stageLine ? `c-line-${stageLine.timeMs}` : `c-title-${track.id}`"
              class="np-classic-line" :class="`layout-${cineLayout}`" :style="stageStyle"
              :aria-label="stageText"
            >
              <span v-for="c in cineChars" :key="c.index" class="cine-in" :style="{ '--i': String(c.index), translate: c.translate, rotate: c.rotate, scale: c.scale }" aria-hidden="true"><span class="np-classic-char cine-rgb" :class="`is-${c.state}`" :data-ch="c.ch">{{ c.ch }}</span></span>
            </h2>
            <p v-if="ghostNext" :key="`c-next-${ghostNext.timeMs}`" class="np-classic-side is-next" aria-hidden="true">
              {{ ghostNext.text }}
            </p>
          </div>


          <div v-else-if="mode === 'arc'" class="np-arc">
            <p v-if="ghostPrev" class="np-classic-side">{{ ghostPrev.text }}</p>
            <h2 class="np-arc-line" :style="stageStyle" :aria-label="stageText">
              <span v-for="c in stageChars" :key="c.index" class="cine-in" :style="{ '--i': String(c.index) }"><span class="np-arc-char cine-rgb" :class="`is-${c.state}`" :data-ch="c.ch"
                :style="{ transform: `translateY(${Math.abs(c.index - stageChars.length / 2) * 3.2}px) rotate(${(c.index - stageChars.length / 2) * 2.4}deg)` }">{{ c.ch }}</span></span>
            </h2>
            <p v-if="ghostNext" class="np-classic-side is-next">{{ ghostNext.text }}</p>
          </div>
          <div v-else-if="mode === 'mistcol'" class="np-mistcol">
            <p class="np-mistcol-ghost">{{ ghostPrev?.text || '' }}</p>
            <h2 :aria-label="stageText"><span v-for="c in stageChars" :key="c.index" class="cine-in" :style="{ '--i': String(c.index) }"><span class="np-mistcol-char" :class="`is-${c.state}`" :style="{ transform: `translateY(${(c.index % 3) * 10}px)` }">{{ c.ch }}</span></span></h2>
            <p v-if="stageLine?.translation" class="np-mistcol-trans">{{ stageLine.translation }}</p>
            <p class="np-mistcol-ghost is-next">{{ ghostNext?.text || '' }}</p>
          </div>
          <div v-else-if="mode === 'stack'" class="np-stack">
            <div class="np-stack-card is-back" aria-hidden="true"><p>{{ ghostPrev?.text || track.title }}</p></div>
            <div class="np-stack-card is-front">
              <h2 :aria-label="stageText"><span v-for="c in stageChars" :key="c.index" class="cine-in" :style="{ '--i': String(c.index) }"><span class="np-stack-char cine-rgb" :class="`is-${c.state}`" :data-ch="c.ch">{{ c.ch }}</span></span></h2>
              <p v-if="stageLine?.translation" class="np-stack-trans">{{ stageLine.translation }}</p>
              <p class="np-stack-meta">{{ track.title }} · {{ track.artist }}</p>
            </div>
            <div class="np-stack-card is-next" aria-hidden="true"><p>{{ ghostNext?.text || '' }}</p></div>
          </div>
          <!-- 模式 C 斜阶：拆行斜体错落，逐行点亮，细线点缀 -->
          <div v-else-if="mode === 'tilt'" class="np-tilt">
            <div
              :key="stageLine ? `t-line-${stageLine.timeMs}` : `t-title-${track.id}`"
              class="np-tilt-lines"
              :aria-label="stageText"
            >
              <p
                v-for="(line, i) in tiltLines"
                :key="i"
                class="np-tilt-row"
                :class="[`is-${tiltLineState(i)}`, `tilt-row--${i % 4}`]"
                :style="{ '--row-i': String(i) }"
                aria-hidden="true"
              >
                <span class="np-tilt-rule" aria-hidden="true"></span><span class="cine-in" :style="{ '--i': String(i * 3) }">{{ line }}</span>
              </p>
            </div>
          </div>

          <!-- 模式 D 竖排海报：巨字竖排多列（右向左），淡网格，橙红单一强调 -->
          <div v-else-if="mode === 'poster'" class="np-poster">
            <div class="np-poster-grid" aria-hidden="true"></div>
            <div
              :key="stageLine ? `p-line-${stageLine.timeMs}` : `p-title-${track.id}`"
              class="np-poster-cols"
              :aria-label="stageText"
            >
              <p
                v-for="(col, ci) in posterColumns"
                :key="ci"
                class="np-poster-col"
                :class="{ 'is-serif': ci % 2 === 0 }"
                aria-hidden="true"
              >
                <span v-for="c in col" :key="c.index" class="cine-in" :style="{ '--i': String(c.index) }"><span class="np-poster-char cine-rgb" :class="`is-${c.state}`" :data-ch="c.ch">{{ c.ch }}</span></span>
              </p>
            </div>
          </div>

          <!-- 模式 E 斜落：逐字沿斜线下落，字号递减 -->
          <div v-else-if="mode === 'diagonal'" class="np-diagonal">
            <h2
              :key="stageLine ? `d-line-${stageLine.timeMs}` : `d-title-${track.id}`"
              class="np-diagonal-line"
              :aria-label="stageText"
            >
              <span v-for="c in stageChars" :key="c.index" class="cine-in" :style="{ '--i': String(c.index), fontSize: `max(34px, calc(clamp(72px, 15vh, 140px) * ${Math.max(0.5, 1 - c.index * 0.045)}))` }" aria-hidden="true"><span class="np-diagonal-char cine-rgb" :class="`is-${c.state}`" :data-ch="c.ch" :style="{ '--char-i': String(c.index) }">{{ c.ch }}</span></span>
            </h2>
          </div>

          <div v-else-if="mode === 'chat'" class="np-chat">
            <TransitionGroup name="np-chat-move" tag="div" class="np-chat-list">
              <div
                v-for="item in chatLines"
                :key="item.key"
                class="np-chat-row"
                :class="[
                  Math.abs(item.offset) % 2 === 0 ? 'is-left' : 'is-right',
                  { 'is-current': item.offset === 0, 'is-far': Math.abs(item.offset) === 2 },
                ]"
              >
                <CoverImg
                  class="np-chat-avatar"
                  empty-class="np-chat-avatar np-chat-avatar--empty"
                  :src="track.coverUrl"
                  :initial="track.title"
                />
                <p class="np-chat-bubble">{{ item.text }}</p>
              </div>
            </TransitionGroup>
          </div>

          <!-- 模式 H 沉浸海报：拆词海报编排，关键词纯白巨字、其余半透明，
               上一句退成大号残影裁切出画，细斜线轨迹，空间慢漂移 -->
          <div v-else-if="mode === 'immersive'" class="np-immersive" data-cursor="LYRICS">
            <p v-if="ghostPrev" :key="`im-prev-${ghostPrev.timeMs}`" class="np-immersive-ghost" aria-hidden="true">
              {{ ghostPrev.text }}
            </p>
            <div class="np-immersive-lines" aria-hidden="true"><i></i><i></i><i></i></div>
            <h2
              :key="stageLine ? `im-line-${stageLine.timeMs}` : `im-title-${track.id}`"
              class="np-immersive-line"
              :aria-label="stageText"
            >
              <span
                v-for="t in posterTokens"
                :key="t.index"
                class="np-immersive-token"
                :class="[`is-${t.state}`, { 'is-keyword': t.keyword }]"
                :style="{
                  fontSize: `calc(clamp(34px, 6.2vh, 64px) * ${t.scale})`,
                  transform: `translateY(${t.drop}em)`,
                  '--token-i': String(t.index),
                }"
                aria-hidden="true"
                ><span class="cine-in" :style="{ '--i': String(t.index * 2) }">{{ t.text }}</span></span>
            </h2>
            <p v-if="ghostNext" :key="`im-next-${ghostNext.timeMs}`" class="np-immersive-next" aria-hidden="true">
              {{ ghostNext.text }}
            </p>
          </div>

          <!-- 模式 I 圆环：分段圆环进度，环心拆词歌词，上下句小字 -->
          <div v-else-if="mode === 'ring'" class="np-ring" data-cursor="LYRICS">
            <svg class="np-ring-svg" viewBox="0 0 200 200" aria-hidden="true">
              <circle class="np-ring-track" cx="100" cy="100" r="88" pathLength="100" />
              <circle class="np-ring-arc" cx="100" cy="100" r="88" pathLength="100" :style="ringDash" />
              <circle class="np-ring-inner" cx="100" cy="100" r="74" pathLength="100" />
            </svg>
            <div class="np-ring-center">
              <p v-if="ghostPrev" class="np-ring-side" aria-hidden="true">{{ ghostPrev.text }}</p>
              <h2
                :key="stageLine ? `r-line-${stageLine.timeMs}` : `r-title-${track.id}`"
                class="np-ring-line"
                :aria-label="stageText"
              >
                <span
                  v-for="t in posterTokens"
                  :key="t.index"
                  class="np-ring-token"
                  :class="[`is-${t.state}`, { 'is-keyword': t.keyword }]"
                  :style="{ fontSize: `calc(clamp(30px, 5.6vh, 52px) * ${t.keyword ? 2.2 : t.scale})` }"
                  aria-hidden="true"
                ><span class="cine-in" :style="{ '--i': String(t.index * 2) }">{{ t.text }}</span></span>
              </h2>
              <p v-if="ghostNext" class="np-ring-side is-next" aria-hidden="true">{{ ghostNext.text }}</p>
            </div>
          </div>

          <!-- 模式 J 台阶：玻璃矩形层叠成阶，逐行落位点亮 -->
          <div v-else-if="mode === 'steps'" class="np-steps" data-cursor="LYRICS">
            <div
              :key="stageLine ? `st-line-${stageLine.timeMs}` : `st-title-${track.id}`"
              class="np-steps-stack"
              :aria-label="stageText"
            >
              <p
                v-for="(line, i) in stepsLines"
                :key="i"
                class="np-step"
                :class="`is-${stepsState(i)}`"
                :style="{ '--step-i': String(i), marginLeft: `${i * 7}vw` }"
                aria-hidden="true"
              >
                <span class="np-step-no">{{ String(i + 1).padStart(2, '0') }}</span><span class="cine-in" :style="{ '--i': String(i * 3) }">{{ line }}</span>
              </p>
            </div>
          </div>

          <!-- 形态一 墨迹残影：浅雾底+深墨大字自由落位，已唱行残影，底部三行小字 -->
          <div v-else-if="mode === 'walllist'" class="np-ink" :class="`ink-v${inkVariant}`">
            <p v-if="ghostPrev2" class="np-ink-ghost is-g2" aria-hidden="true">{{ ghostPrev2.text }}</p>
            <p v-if="ghostPrev" class="np-ink-ghost is-g1" aria-hidden="true">{{ ghostPrev.text }}</p>
            <h2 :key="stageLine ? `ink-${stageLine.timeMs}` : `ink-${track.id}`" class="np-ink-line" :style="{ '--units': String(Math.max(stageUnits, 5)) }" :aria-label="stageText">
              <span v-for="c in inkChars" :key="c.index" class="np-ink-char" :class="`is-${c.state}`"
                :style="{ '--i': String(c.index), fontSize: `calc(1em * ${c.scale})`, transform: `translateY(${c.drop}) rotate(${c.rot})` }" aria-hidden="true">{{ c.ch }}</span>
            </h2>
            <div class="np-ink-foot" aria-hidden="true">
              <p>{{ track.title }} · {{ track.artist }}</p>
            </div>
          </div>

          <!-- 形态二 字母漂浮拼合：深绿星雾+中央光柱，薄荷衬线发光，上一行空心巨字沉底 -->
          <div v-else-if="mode === 'floatjoin'" class="np-floatjoin">
            <span class="np-fj-aurora" aria-hidden="true"></span>
            <span class="np-fj-corner is-tl" aria-hidden="true"></span><span class="np-fj-corner is-tr" aria-hidden="true"></span>
            <span class="np-fj-corner is-bl" aria-hidden="true"></span><span class="np-fj-corner is-br" aria-hidden="true"></span>
            <p v-if="ghostPrev" class="np-fj-hollow" aria-hidden="true">{{ ghostPrev.text }}</p>
            <h2 :key="stageLine ? `fj-${stageLine.timeMs}` : `fj-${track.id}`" :style="{ '--units': String(Math.max(stageUnits, 5)) }" :aria-label="stageText">
              <span v-for="c in floatChars" :key="c.index" class="np-float-char" :class="`is-${c.state}`"
                :style="{ '--fx': c.fx, '--fy': c.fy, '--fr': c.fr, '--i': String(c.index), fontSize: `calc(1em * ${c.fs})`, '--base': c.base }" aria-hidden="true">{{ c.ch }}</span>
            </h2>
            <p v-if="ghostNext" class="np-floatjoin-next" aria-hidden="true">{{ ghostNext.text }}</p>
          </div>

          <!-- 形态三 传送带推镜：巨字横贯中部左移推近，虚线选框，逐字点亮色散 -->
          <div v-else-if="mode === 'giantglow'" class="np-giantglow" :class="`gg-v${((stageIndex % 3) + 3) % 3}`">
            <span :key="`dia-${stageIndex}`" class="np-gg-diamond" aria-hidden="true"></span>
            <h2 :key="stageLine ? `gg-${stageLine.timeMs}` : `gg-${track.id}`" :style="giantStyle" :aria-label="stageText">
              <span v-for="c in giantChars" :key="c.index" class="np-gg-box" :class="`is-${c.state}`" :style="{ fontSize: `calc(1em * ${c.scale})` }" aria-hidden="true"><span class="np-giant-char cine-rgb" :class="`is-${c.state}`" :style="{ '--i': String(c.index) }" :data-ch="c.ch">{{ c.ch }}</span></span>
            </h2>
            <p v-if="stageLine?.translation" class="np-giant-trans">{{ stageLine.translation }}</p>
          </div>

          <!-- 第三套 雾面玻璃（Canvas 真合成）：整面奶白雾层，歌词字形
               逐字擦除雾层露出湿痕；右侧深色悬浮封面卡，底部小字幕 -->
          <div v-else-if="mode === 'brushdiag'" class="np-brush np-fogglass" :aria-label="stageText">
            <FogGlass :cover-url="track.coverUrl" :text="stageText"
              :prev-text="ghostPrev?.text ?? ''" :progress="lineProgress"
              :seed="stageIndex" />
            <aside class="np-brush-card">
              <CoverImg class="np-brush-card-cover" empty-class="np-brush-card-cover" :src="track.coverUrl" :initial="track.title" />
              <p class="np-brush-card-title">{{ track.title }}</p>
              <p class="np-brush-card-artist">{{ track.artist }}</p>
              <p class="np-brush-card-icons"><button type="button" :title="likedCurrent ? '取消收藏' : '收藏到我的收藏'" :aria-label="likedCurrent ? '取消收藏' : '收藏到我的收藏'" :aria-pressed="likedCurrent" @click.stop="likeCurrent">{{ likedCurrent ? '♥' : '♡' }}</button><button type="button" title="全屏开关" aria-label="全屏开关" @click.stop="toggleFullscreen">⤢</button><button type="button" title="更多" aria-label="更多" @click.stop="uiStore.togglePanel('more')">···</button></p>
            </aside>
            <div class="np-brush-sub" aria-hidden="true">
              <p>{{ track.title }} · {{ track.artist }}</p>
            </div>
          </div>

          <!-- 第四套 运镜文字：三维字簇舞台，镜头沿阅读路径飞行穿字
               （字号大是镜头接近的结果）；右下小封面卡+底部小字幕锚点 -->
          <div v-else-if="mode === 'camspace'" class="np-camspace">
            <CamText :text="stageText" :prev-text="ghostPrev?.text ?? ''"
              :next-text="ghostNext?.text ?? ''" :progress="lineProgress" :index="stageIndex"
              :cover-url="track.coverUrl" :song-key="track.id" />
            <aside class="np-cam-card">
              <button type="button" class="np-cam-card-x" title="收回封面墙" aria-label="收回封面墙" @click.stop="emit('close')">×</button>
              <CoverImg class="np-cam-card-cover" empty-class="np-cam-card-cover" :src="track.coverUrl" :initial="track.title" />
              <p class="np-cam-card-icons"><button type="button" :title="likedCurrent ? '取消收藏' : '收藏到我的收藏'" :aria-label="likedCurrent ? '取消收藏' : '收藏到我的收藏'" :aria-pressed="likedCurrent" @click.stop="likeCurrent">{{ likedCurrent ? '♥' : '♡' }}</button><button type="button" title="全屏开关" aria-label="全屏开关" @click.stop="toggleFullscreen">⤢</button><button type="button" title="更多" aria-label="更多" @click.stop="uiStore.togglePanel('more')">···</button></p>
              <p class="np-cam-card-title">{{ track.title }}</p>
              <p class="np-cam-card-artist">{{ track.artist }}</p>
            </aside>
            <div class="np-cam-next" aria-hidden="true">
              <span class="np-cam-seg"><i :style="{ width: `${playerStore.progress * 100}%` }"></i></span>
            </div>
          </div>

          <!-- 间奏空镜圆点（三套参考形态共用）：长间隙只留呼吸点 -->
          <div v-if="isInterlude && ['walllist', 'floatjoin', 'giantglow', 'brushdiag', 'camspace'].includes(mode)" class="np-interlude" aria-hidden="true"><i></i><i></i><i></i></div>

          <!-- 模式 K 绣线：编辑式左文右图，衬线大歌名 + 编号眉题 + 三行信息表，
               罂粟红唯一强调，红线进度针眼拖动点，封面雾烟同心圆 -->
          <!-- 必须独立 v-if：上方间奏圆点是 v-if，用 v-else-if 会让绣线层
               与 ring/poster 等所有非参考形态同时渲染、画面叠成一团
               （2026-12-12 06:56 截图实测 free/bravais 中招） -->
          <div v-if="mode === 'stitch'" class="np-stitch">
            <div class="np-stitch-text">
              <p class="np-stitch-eyebrow">{{ stitchNo }} / NOW PLAYING<span class="np-stitch-dot">.</span></p>
              <h2 class="np-stitch-title">{{ track.title }}</h2>
              <p
                :key="stageLine ? `sc-line-${stageLine.timeMs}` : `sc-title-${track.id}`"
                class="np-stitch-lyric"
                data-cursor="LYRICS"
                :aria-label="stageText"
              >
                <span v-for="c in stageChars" :key="c.index" class="cine-in" :style="{ '--i': String(c.index) }" aria-hidden="true"><span class="np-stitch-char" :class="`is-${c.state}`">{{ c.ch }}</span></span>
              </p>
              <div class="np-stitch-table">
                <div v-for="row in stitchRows" :key="row.label" class="np-stitch-row">
                  <span class="np-stitch-label">{{ row.label }}</span>
                  <span class="np-stitch-value">{{ row.value }}</span>
                  <span class="np-stitch-note">{{ row.note }}</span>
                </div>
              </div>
              <div class="np-stitch-actions">
                <button type="button" class="np-stitch-play" @click="playerStore.togglePlay()">
                  {{ playerStore.isPlaying ? 'PAUSE' : 'PLAY' }}
                </button>
                <button type="button" class="np-stitch-next" @click="playerStore.next()">NEXT TRACK</button>
              </div>
              <div class="np-stitch-progress">
                <span class="np-time">{{ formatMs(playerStore.positionMs) }}</span>
                <input
                  class="np-thread-range"
                  type="range"
                  min="0"
                  max="1000"
                  step="1"
                  :value="progressScaled"
                  :style="progressStyle"
                  aria-label="播放进度（红线）"
                  @input="onSeek"
                />
                <span class="np-time">{{ formatMs(durationMs) }}</span>
              </div>
            </div>
            <div class="np-stitch-art" data-cursor="PLAY">
              <span class="np-stitch-circles" aria-hidden="true"><i></i><i></i><i></i></span>
              <CoverImg
                :key="`stitch-cover-${track.id}`"
                class="np-stitch-cover"
                empty-class="np-stitch-cover np-stitch-cover--empty"
                :src="track.coverUrl"
                :initial="track.title"
              />
              <span class="np-stitch-mist" aria-hidden="true"></span>
            </div>
          </div>
        </div>
      </Transition>
      </div>

      <!-- 3.1.0 近景层：尘光粒子（同向 1.5× 视差，穿行时从字前掠过） -->
      <div ref="depthNearRef" class="np-depth-near" aria-hidden="true">
        <i v-for="(pt, i) in cineParticles" :key="i" class="np-particle"
          :style="{ left: pt.left, top: pt.top, width: pt.size, height: pt.size, animationDelay: pt.delay, animationDuration: pt.dur }"></i>
      </div>

      <!-- 模式名提示：切换/换歌时短暂浮现 -->
      <Transition name="np-toast">
        <p v-if="modeToast" class="np-mode-toast" aria-hidden="true">{{ modeToast }}</p>
      </Transition>


      <!-- 译文：约 82% 高度居中灰白细衬线小字 -->
      <Transition name="np-sub" mode="out-in">
        <p v-if="subLine && !playerStore.playbackError && mode !== 'stitch'" :key="subLine" class="np-subline">
          {{ subLine }}
        </p>
      </Transition>

    </template>

    <div v-if="!track" class="np-empty">
      <p class="np-empty-note">未在播放</p>
      <button type="button" class="np-back np-back--static" @click="emit('close')">返回歌单</button>
    </div>
  </section>
</template>

<style scoped>
.now-playing {
  position: fixed;
  inset: 0;
  z-index: 40;
  overflow: hidden;
  /* 近黑深青 / 橄榄灰雾底 */
  
}

.now-playing.is-idle {
  cursor: none;
}

/* 0.7.0 转场：克隆层放大期间内容延迟 240ms 淡入上浮（App 编排 FLIP，640ms） */
.now-playing.is-entering .np-mode-stage,
.now-playing.is-entering .np-bottom,
.now-playing.is-entering .np-corner,
.now-playing.is-entering .np-back,
.now-playing.is-entering .np-decor {
  animation: np-content-in 540ms var(--ease-soft) 240ms both;
}
@keyframes np-content-in {
  from { opacity: 0; transform: translateY(18px); }
  to { opacity: 1; transform: translateY(0); }
}

/* ===== 氛围底：封面深度模糊压暗 + 暗角 + 左下烟雾 ===== */
.np-backdrop {
  position: absolute;
  inset: 0;
  overflow: hidden;
}

.np-backdrop-img {
  position: absolute;
  inset: -8%;
  width: 116%;
  height: 116%;
  object-fit: cover;

  animation: np-cover-fade 560ms var(--ease-soft);
  will-change: transform, opacity;
}

/* 封面加载失败时背景只留雾层，不显示占位字 */
.np-backdrop-img--empty {
  display: none;
}

@keyframes np-breathe {
  from { transform: scale(1); }
  to { transform: scale(1.035); }
}

@keyframes np-cover-fade {
  from { opacity: 0; }
  to { opacity: 0.55; }
}

.np-backdrop-scrim {
  position: absolute;
  inset: 0;
  /* 封面取色雾层：氛围色随当前曲封面平滑过渡 */
  box-shadow: inset 0 0 46vw var(--cover-soft, transparent);
  transition: box-shadow 600ms var(--ease-soft);
  background:
    radial-gradient(ellipse at 34% 42%, rgba(10, 18, 20, 0.05) 0%, rgba(3, 5, 6, 0.72) 80%),
    linear-gradient(180deg, rgba(4, 7, 8, 0.5) 0%, rgba(4, 7, 8, 0.05) 34%, rgba(3, 5, 6, 0.85) 100%);
}

/* 左下浅灰烟雾高光，缓慢漂移 */
.np-smoke {
  position: absolute;
  left: -12%;
  bottom: -22%;
  width: 62%;
  height: 58%;
  background: radial-gradient(ellipse at 40% 60%, rgba(205, 212, 200, 0.17) 0%, rgba(205, 212, 200, 0.05) 45%, transparent 72%);
  filter: blur(28px);
  animation: np-smoke-drift 16s ease-in-out infinite alternate;
  will-change: transform, opacity;
}

@keyframes np-smoke-drift {
  from { transform: translate3d(0, 0, 0); opacity: 0.85; }
  to { transform: translate3d(3.5%, -2.5%, 0); opacity: 1; }
}

/* ===== 取景装饰：L 线 / + 号 / 星芒 / 圆环 / 方块阶梯 ===== */
.np-decor {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 1;
}

.decor-corner {
  position: absolute;
  width: 44px;
  height: 44px;
  opacity: 0.4;
}

.decor-corner--tl {
  top: 26px;
  left: 26px;
  border-top: 1px solid rgba(240, 244, 242, 0.55);
  border-left: 1px solid rgba(240, 244, 242, 0.55);
}

.decor-corner--br {
  right: 26px;
  bottom: 26px;
  border-bottom: 1px solid rgba(240, 244, 242, 0.55);
  border-right: 1px solid rgba(240, 244, 242, 0.55);
}

.decor-plus {
  position: absolute;
  width: 15px;
  height: 15px;
  opacity: 0.45;
  animation: np-decor-drift 11s ease-in-out infinite alternate;
}

.decor-plus::before,
.decor-plus::after {
  content: "";
  position: absolute;
  background: rgba(240, 244, 242, 0.7);
}

.decor-plus::before {
  left: 50%;
  top: 0;
  width: 1px;
  height: 100%;
}

.decor-plus::after {
  top: 50%;
  left: 0;
  width: 100%;
  height: 1px;
}

.decor-plus--a { top: 12%; right: 9%; }
.decor-plus--b { top: 64%; right: 22%; width: 10px; height: 10px; opacity: 0.3; animation-delay: -4s; }

.decor-spark {
  position: absolute;
  fill: rgba(244, 246, 245, 0.75);
  animation: np-spark-pulse 5.5s ease-in-out infinite alternate;
}

.decor-spark--a { top: 20%; left: 7%; width: 17px; height: 17px; }
.decor-spark--b { top: 56%; right: 12%; width: 12px; height: 12px; animation-delay: -2.4s; }

@keyframes np-spark-pulse {
  from { transform: scale(0.72) rotate(0deg); opacity: 0.35; }
  to { transform: scale(1.12) rotate(24deg); opacity: 0.85; }
}

.decor-ring {
  position: absolute;
  border: 1px solid rgba(240, 244, 242, 0.32);
  border-radius: 50%;
  animation: np-decor-drift 13s ease-in-out infinite alternate;
}

.decor-ring--a { top: 15%; right: 26%; width: 26px; height: 26px; }
.decor-ring--b { bottom: 24%; left: 44%; width: 14px; height: 14px; opacity: 0.7; animation-delay: -6s; }

@keyframes np-decor-drift {
  from { transform: translate3d(-5px, 4px, 0); }
  to { transform: translate3d(6px, -6px, 0); }
}

/* 方块阶梯：四个小方块阶梯排布，极淡 */
.decor-steps {
  position: absolute;
  right: 16%;
  bottom: 30%;
  display: flex;
  align-items: flex-end;
  gap: 5px;
  opacity: 0.32;
  animation: np-decor-drift 15s ease-in-out infinite alternate-reverse;
}

.decor-steps i {
  display: block;
  width: 7px;
  border: 1px solid rgba(240, 244, 242, 0.6);
}

.decor-steps i:nth-child(1) { height: 7px; }
.decor-steps i:nth-child(2) { height: 13px; }
.decor-steps i:nth-child(3) { height: 19px; }
.decor-steps i:nth-child(4) { height: 25px; }

/* ===== 沉浸隐藏控件：浮现/淡出统一柔缓动 + 轻微上移 ===== */

.np-back {
  position: absolute;
  top: 18px;
  left: 22px;
  z-index: 5;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 6px 4px;
  border: none;
  background: transparent;
  color: rgba(232, 238, 236, 0.42);
  font-size: 12px;
  letter-spacing: 0.1em;
  cursor: pointer;
  transition: opacity 300ms var(--ease-soft), transform 300ms var(--ease-soft),
    color var(--dur) var(--ease-soft);
}

.np-back svg {
  width: 14px;
  height: 14px;
  display: block;
}

.np-back:hover {
  color: rgba(244, 246, 245, 0.92);
}

.np-back--static {
  position: static;
}

/* ===== 幽灵行：极淡散布左部 ===== */
.np-ghost {
  position: absolute;
  z-index: 1;
  left: 5vw;
  max-width: 58vw;
  font-family: var(--font-serif);
  white-space: nowrap;
  overflow: hidden;
  pointer-events: none;
  animation: np-ghost-in 560ms var(--ease-soft);
  mask-image: linear-gradient(90deg, #000 72%, transparent 100%);
  -webkit-mask-image: linear-gradient(90deg, #000 72%, transparent 100%);
}

@keyframes np-ghost-in {
  from { opacity: 0; transform: translateX(12px); }
  to { opacity: 1; transform: translateX(0); }
}

.np-ghost--prev {
  top: 19%;
  font-size: clamp(24px, 3vw, 42px);
  letter-spacing: 0.05em;
  color: rgba(238, 242, 240, 0.1);
}

.np-ghost--next {
  top: 56%;
  font-size: clamp(22px, 2.7vw, 38px);
  letter-spacing: 0.05em;
  color: rgba(238, 242, 240, 0.09);
}

.np-ghost--prev2 {
  top: 10%;
  font-size: clamp(16px, 1.9vw, 27px);
  letter-spacing: 0.06em;
  color: rgba(238, 242, 240, 0.05);
}

.np-ghost--next2 {
  top: 66%;
  font-size: clamp(16px, 1.9vw, 27px);
  letter-spacing: 0.06em;
  color: rgba(238, 242, 240, 0.06);
}

/* ===== 核心巨字：左部偏中（纵向约 30%-50%），横排超大字 ===== */
.np-stage {
  position: absolute;
  left: 0;
  right: 0;
  top: 27%;
  height: 30vh;
  z-index: 2;
  display: flex;
  align-items: center;
  pointer-events: none;
  /* 左端裁切渐隐，右端自然延伸进留空 */
  mask-image: linear-gradient(90deg, transparent 0%, #000 4.5%, #000 96%, transparent 100%);
  -webkit-mask-image: linear-gradient(90deg, transparent 0%, #000 4.5%, #000 96%, transparent 100%);
}

.np-stage-line-wrap {
  animation: np-line-in 440ms var(--ease-soft);
  will-change: transform, opacity;
}

@keyframes np-line-in {
  from {
    opacity: 0;
    transform: translateX(26px);
  }
  to {
    opacity: 1;
    transform: translateX(0);
  }
}

.np-stage-line {
  --units: 10;
  --shift: 0;
  font-family: var(--font-serif);
  font-weight: 600;
  /* 单字高约画面高 10-13%；长行按宽度单位适度缩小，仍保持巨字 */
  font-size: clamp(40px, min(17vh, calc(210vw / var(--units))), 168px);
  line-height: 1.32;
  letter-spacing: 0.04em;
  white-space: nowrap;
  /* 整行随逐字推进缓慢左移；positionMs 阶梯更新靠 transform 过渡抹平 */
  transform: translateX(calc(5.5vw - var(--shift) * 1em));
  transition: transform 300ms linear;
  will-change: transform;
}

/* 每字细线取景框：四角短折线角标（8 段渐变拼角），低透明度白 */
.np-char {
  --frame: rgba(240, 244, 242, 0.2);
  position: relative;
  display: inline-block;
  padding: 0.05em 0.07em;
  margin: 0 0.035em;
  transition: color 220ms var(--ease-soft), text-shadow 220ms var(--ease-soft);
  background:
    linear-gradient(var(--frame), var(--frame)) left top / 0.2em 1px,
    linear-gradient(var(--frame), var(--frame)) left top / 1px 0.2em,
    linear-gradient(var(--frame), var(--frame)) right top / 0.2em 1px,
    linear-gradient(var(--frame), var(--frame)) right top / 1px 0.2em,
    linear-gradient(var(--frame), var(--frame)) left bottom / 0.2em 1px,
    linear-gradient(var(--frame), var(--frame)) left bottom / 1px 0.2em,
    linear-gradient(var(--frame), var(--frame)) right bottom / 0.2em 1px,
    linear-gradient(var(--frame), var(--frame)) right bottom / 1px 0.2em;
  background-repeat: no-repeat;
}

/* 未唱：灰白弱光 + 极淡框 */
.np-char.is-unsung {
  color: rgba(232, 238, 236, 0.52);
  text-shadow:
    -1.5px 0 rgba(255, 48, 72, 0.28),
    1.5px 0 rgba(56, 150, 255, 0.28),
    0 0 14px rgba(220, 235, 240, 0.22);
}

/* 已唱：白芯强 bloom + 红/蓝 RGB 色散 + 实线框 */
.np-char.is-sung {
  --frame: rgba(244, 247, 246, 0.62);
  color: #ffffff;
  text-shadow:
    -2.5px 0 rgba(255, 40, 64, 0.6),
    2.5px 0 rgba(44, 140, 255, 0.6),
    0 0 18px rgba(255, 255, 255, 0.85),
    0 0 52px rgba(190, 224, 238, 0.5);
}

/* 当前字：最强 bloom + 虚线框 + 四角小三角箭头 */
.np-char.is-current {
  --frame: transparent;
  color: #ffffff;
  outline: 1px dashed rgba(244, 247, 246, 0.75);
  outline-offset: 3px;
  text-shadow:
    -3px 0 rgba(255, 40, 64, 0.75),
    3px 0 rgba(44, 140, 255, 0.75),
    0 0 24px rgba(255, 255, 255, 0.98),
    0 0 72px rgba(200, 232, 244, 0.68);
}

.np-tri {
  position: absolute;
  width: 0;
  height: 0;
  border-style: solid;
}

.np-tri--tl {
  top: -9px;
  left: -9px;
  border-width: 5px 5px 0 0;
  border-color: rgba(244, 247, 246, 0.9) transparent transparent transparent;
}

.np-tri--tr {
  top: -9px;
  right: -9px;
  border-width: 5px 0 0 5px;
  border-color: rgba(244, 247, 246, 0.9) transparent transparent transparent;
}

.np-tri--bl {
  bottom: -9px;
  left: -9px;
  border-width: 0 5px 5px 0;
  border-color: transparent transparent rgba(244, 247, 246, 0.9) transparent;
}

.np-tri--br {
  right: -9px;
  bottom: -9px;
  border-width: 0 0 5px 5px;
  border-color: transparent transparent rgba(244, 247, 246, 0.9) transparent;
}

/* ===== 译文：约 82% 高度居中灰白细衬线，约巨字 1/6，淡入淡出 ===== */
.np-subline {
  position: absolute;
  left: 50%;
  top: 80%;
  z-index: 3;
  transform: translateX(-50%);
  max-width: 82vw;
  font-family: var(--font-serif);
  font-weight: 300;
  font-size: clamp(14px, 1.9vh, 19px);
  letter-spacing: 0.1em;
  color: rgba(228, 234, 232, 0.68);
  text-align: center;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  pointer-events: none;
}

.np-sub-enter-active,
.np-sub-leave-active {
  transition: opacity 360ms var(--ease-soft), transform 360ms var(--ease-soft);
}

.np-sub-enter-from {
  opacity: 0;
  transform: translateX(-50%) translateY(6px);
}

.np-sub-leave-to {
  opacity: 0;
  transform: translateX(-50%) translateY(-4px);
}

/* ===== 底部中央：错误横幅 / 浮现控件行 / 极小进度胶囊 ===== */

@keyframes np-error-in {
  from { opacity: 0; transform: translateY(6px); }
  to { opacity: 1; transform: translateY(0); }
}

/* 浮现控件行：鼠标移动时出现在胶囊上方，静止淡出 */

/* 播放/暂停图标切换：缩放淡入，不跳变 */
.icon-swap-enter-active,
.icon-swap-leave-active {
  transition: opacity 200ms var(--ease-soft), transform 200ms var(--ease-soft);
}

.icon-swap-enter-from {
  opacity: 0;
  transform: scale(0.72);
}

.icon-swap-leave-to {
  opacity: 0;
  transform: scale(0.72);
}

/* 极小进度胶囊：宽约画面 18-24%，深色半透明，极小时间 + 细进度线 */

.np-time {
  color: rgba(196, 210, 214, 0.72);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  min-width: 30px;
  text-align: center;
  flex-shrink: 0;
}

/* 右下极小线性图标组 */

.np-empty {
  position: absolute;
  inset: 0;
  z-index: 2;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 18px;
}

.np-empty-note {
  font-family: var(--font-serif);
  font-size: 20px;
  letter-spacing: 0.2em;
  color: rgba(232, 238, 236, 0.45);
}

/* ===== 0.4.0 多模式歌词舞台 ===== */
.np-mode-stage {
  position: absolute;
  inset: 0;
  z-index: 2;
  pointer-events: none;
}

/* 模式切换：旧模式淡出、新模式 350ms 淡入，背景层不参与不重绘 */
.np-mode-enter-active,
.np-mode-leave-active {
  transition: opacity 350ms var(--ease-soft), transform 350ms var(--ease-soft);
}

.np-mode-enter-from {
  opacity: 0;
  transform: translateY(8px);
}

.np-mode-leave-to {
  opacity: 0;
  transform: translateY(-6px);
}

.np-mode-toast {
  position: absolute;
  top: 22px;
  left: 50%;
  z-index: 6;
  transform: translateX(-50%);
  padding: 7px 18px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 999px;
  background: rgba(10, 12, 18, 0.82);
  backdrop-filter: blur(18px);
  -webkit-backdrop-filter: blur(18px);
  font-size: 11.5px;
  letter-spacing: 0.1em;
  color: rgba(240, 244, 242, 0.82);
  white-space: nowrap;
  pointer-events: none;
}

.np-toast-enter-active,
.np-toast-leave-active {
  transition: opacity 300ms var(--ease-soft), transform 300ms var(--ease-soft);
}

.np-toast-enter-from,
.np-toast-leave-to {
  opacity: 0;
  transform: translateX(-50%) translateY(-6px);
}

.np-mode-label {
  font-size: 10.5px;
  letter-spacing: 0.18em;
  color: rgba(232, 238, 236, 0.42);
}

/* C/D/E 底部小字幕锚点（译文上方） */

/* --- 模式 B 辉光：居中逐字辉光三态 --- */
.np-classic {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3.2vh;
  padding: 0 9vw 9vh;
  text-align: center;
}

.np-classic-side {
  font-family: var(--font-serif);
  font-size: clamp(16px, 2.4vh, 22px);
  letter-spacing: 0.06em;
  color: rgba(232, 238, 236, 0.3);
  max-width: 72vw;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  animation: np-ghost-in 520ms var(--ease-soft);
}

.np-classic-side.is-next {
  color: rgba(232, 238, 236, 0.22);
}

.np-classic-line {
  font-family: var(--custom-font, var(--font-serif));
  font-weight: var(--custom-font-weight, 600);
  font-size: calc(clamp(32px, 5.2vw, 62px) * var(--custom-font-scale, 1));
  line-height: 1.42;
  letter-spacing: var(--custom-letter-spacing, 0.05em);
  max-width: 84vw;
  animation: np-line-in 440ms var(--ease-soft);
  will-change: transform, opacity;
}

.np-classic-char {
  display: inline-block;
  transition: color 240ms var(--ease-soft), text-shadow 240ms var(--ease-soft),
    transform 240ms var(--ease-soft);
}

.np-classic-char.is-unsung {
  color: rgba(232, 238, 236, 0.34);
}

.np-classic-char.is-sung {
  color: rgba(246, 248, 246, 0.92);
  text-shadow: 0 0 16px rgba(201, 214, 204, 0.5), 0 0 44px rgba(168, 184, 173, 0.32);
}

.np-classic-char.is-current {
  color: #ffffff;
  transform: scale(1.09);
  text-shadow:
    0 0 22px rgba(255, 255, 255, 0.9),
    0 0 64px rgba(190, 224, 200, 0.62),
    0 0 110px rgba(255, 112, 150, 0.28);
}

/* --- 模式 C 斜阶：拆行斜体错落 --- */
.np-tilt {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  padding: 0 10vw 10vh;
}

.np-tilt-lines {
  display: flex;
  flex-direction: column;
  gap: 1.6vh;
  animation: np-line-in 440ms var(--ease-soft);
  will-change: transform, opacity;
}

.np-tilt-row {
  display: flex;
  align-items: center;
  gap: 0.5em;
  font-family: var(--font-serif);
  font-style: italic;
  font-weight: 600;
  line-height: 1.3;
  letter-spacing: 0.04em;
  white-space: nowrap;
  transition: color 320ms var(--ease-soft), text-shadow 320ms var(--ease-soft),
    opacity 320ms var(--ease-soft), transform 320ms var(--ease-soft);
}

.tilt-row--0 { font-size: clamp(30px, 5.6vh, 54px); transform: rotate(-2deg); margin-left: 0; }
.tilt-row--1 { font-size: clamp(38px, 7.4vh, 72px); transform: rotate(1.2deg); margin-left: 7vw; }
.tilt-row--2 { font-size: clamp(26px, 4.6vh, 44px); transform: rotate(-1deg); margin-left: 2.5vw; }
.tilt-row--3 { font-size: clamp(34px, 6.4vh, 62px); transform: rotate(2deg); margin-left: 11vw; }

.np-tilt-rule {
  display: inline-block;
  width: 1.1em;
  height: 1px;
  flex-shrink: 0;
  background: currentColor;
  opacity: 0.4;
}

.np-tilt-row.is-unsung {
  color: rgba(232, 238, 236, 0.3);
}

.np-tilt-row.is-sung {
  color: rgba(246, 248, 246, 0.88);
  text-shadow: 0 0 18px rgba(220, 235, 240, 0.4);
}

.np-tilt-row.is-current {
  color: #ffffff;
  text-shadow:
    -2px 0 rgba(255, 40, 64, 0.5),
    2px 0 rgba(44, 140, 255, 0.5),
    0 0 26px rgba(255, 255, 255, 0.85),
    0 0 70px rgba(190, 224, 238, 0.5);
}

/* --- 模式 D 竖排海报 --- */
.np-poster {
  position: absolute;
  inset: 0;
  overflow: hidden;
}

.np-poster-grid {
  position: absolute;
  inset: 6% 7%;
  background:
    repeating-linear-gradient(90deg, rgba(240, 244, 242, 0.05) 0 1px, transparent 1px 92px),
    repeating-linear-gradient(0deg, rgba(240, 244, 242, 0.04) 0 1px, transparent 1px 92px);
  mask-image: radial-gradient(78% 78% at 50% 46%, #000 30%, transparent 100%);
  -webkit-mask-image: radial-gradient(78% 78% at 50% 46%, #000 30%, transparent 100%);
}

.np-poster-cols {
  position: absolute;
  top: 11%;
  right: 16%;
  height: 60vh;
  display: flex;
  flex-direction: row-reverse;
  gap: clamp(18px, 3.4vw, 46px);
  animation: np-line-in 460ms var(--ease-soft);
  will-change: transform, opacity;
}

.np-poster-col {
  writing-mode: vertical-rl;
  font-size: clamp(42px, 8.6vh, 80px);
  font-weight: 800;
  line-height: 1.16;
  letter-spacing: 0.14em;
  white-space: nowrap;
}

.np-poster-col.is-serif {
  font-family: var(--font-serif);
  font-weight: 600;
}

.np-poster-char {
  transition: color 240ms var(--ease-soft), text-shadow 240ms var(--ease-soft);
}

.np-poster-char.is-unsung {
  color: rgba(232, 238, 236, 0.3);
}

.np-poster-char.is-sung {
  color: rgba(246, 248, 246, 0.94);
  text-shadow: 0 0 20px rgba(240, 244, 242, 0.42);
}

.np-poster-char.is-current {
  color: #ff6a3d;
  text-shadow: 0 0 24px rgba(255, 106, 61, 0.72), 0 0 64px rgba(255, 106, 61, 0.4);
}

/* --- 模式 E 斜落：逐字沿斜线下落，字号递减 --- */
.np-diagonal {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: flex-start;
  padding: 16vh 8vw 0;
  overflow: hidden;
}

.np-diagonal-line {
  font-family: var(--font-serif);
  font-weight: 600;
  line-height: 1.15;
  letter-spacing: 0.02em;
  white-space: nowrap;
  transform: rotate(-5deg);
  transform-origin: left center;
}

.np-diagonal-char {
  display: inline-block;
  transform: translateY(calc(var(--char-i) * 0.3em));
  transition: color 240ms var(--ease-soft), text-shadow 240ms var(--ease-soft),
    opacity 240ms var(--ease-soft);
  animation: np-diagonal-drop 560ms var(--ease-soft) backwards;
  animation-delay: calc(var(--char-i) * 36ms);
}

@keyframes np-diagonal-drop {
  from { opacity: 0; translate: 0 -0.55em; }
  to { opacity: 1; translate: 0 0; }
}

.np-diagonal-char.is-unsung {
  color: rgba(232, 238, 236, 0.36);
}

.np-diagonal-char.is-sung {
  color: rgba(246, 248, 246, 0.92);
  text-shadow: 0 0 18px rgba(220, 235, 240, 0.48);
}

.np-diagonal-char.is-current {
  color: #ffffff;
  text-shadow:
    -2px 0 rgba(255, 40, 64, 0.55),
    2px 0 rgba(44, 140, 255, 0.55),
    0 0 26px rgba(255, 255, 255, 0.92),
    0 0 72px rgba(190, 224, 238, 0.55);
}

/* --- 模式 G 群聊：气泡交替，当前句放大近 2 倍 --- */
.np-chat {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0 8vw 10vh;
}

.np-chat-list {
  width: min(680px, 78vw);
  display: flex;
  flex-direction: column;
  gap: 2.4vh;
}

.np-chat-row {
  display: flex;
  align-items: flex-end;
  gap: 12px;
  transition: opacity 420ms var(--ease-soft), transform 460ms var(--ease-soft);
}

.np-chat-row.is-right {
  flex-direction: row-reverse;
}

.np-chat-row:not(.is-current) {
  opacity: 0.55;
  transform: scale(0.82);
}

.np-chat-row.is-far {
  opacity: 0.32;
  transform: scale(0.72);
}

.np-chat-row.is-left { transform-origin: left bottom; }
.np-chat-row.is-right { transform-origin: right bottom; }

.np-chat-row.is-current {
  opacity: 1;
  transform: scale(1);
}

.np-chat-avatar {
  width: 38px;
  height: 38px;
  border-radius: 50%;
  object-fit: cover;
  flex-shrink: 0;
  box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.14);
}

.np-chat-row.is-right .np-chat-avatar {
  box-shadow: 0 0 0 2px var(--pink);
}

.np-chat-avatar--empty {
  display: grid;
  place-items: center;
  font-family: var(--font-serif);
  font-size: 15px;
  color: rgba(255, 255, 255, 0.75);
  background: rgba(255, 255, 255, 0.1);
}

.np-chat-bubble {
  max-width: 72%;
  padding: 13px 20px;
  border-radius: 22px;
  background: rgba(52, 58, 66, 0.72);
  backdrop-filter: blur(16px);
  -webkit-backdrop-filter: blur(16px);
  font-family: var(--font-serif);
  font-size: clamp(17px, 2.4vh, 22px);
  line-height: 1.5;
  letter-spacing: 0.04em;
  color: rgba(240, 244, 242, 0.92);
  transition: font-size 420ms var(--ease-soft), padding 420ms var(--ease-soft),
    background 420ms var(--ease-soft), box-shadow 420ms var(--ease-soft);
}

.np-chat-row.is-right .np-chat-bubble {
  background: rgba(96, 62, 84, 0.66);
}

.np-chat-row.is-current .np-chat-bubble {
  padding: 22px 30px;
  font-size: clamp(28px, 4.6vh, 42px);
  font-weight: 600;
  background: rgba(70, 78, 88, 0.88);
  box-shadow: 0 24px 56px rgba(0, 0, 0, 0.45), 0 0 30px var(--cover-soft, transparent);
}

.np-chat-row.is-current.is-right .np-chat-bubble {
  background: rgba(122, 74, 104, 0.82);
}

/* 气泡随唱上滚：FLIP 位移 + 新气泡底部浮现 */
.np-chat-move-move {
  transition: transform 520ms var(--ease-soft);
}

.np-chat-move-enter-active {
  transition: opacity 460ms var(--ease-soft), transform 520ms var(--ease-soft);
}

.np-chat-move-enter-from {
  opacity: 0;
  transform: translateY(34px) scale(0.8);
}

.np-chat-move-leave-active {
  position: absolute;
  transition: opacity 360ms var(--ease-soft), transform 420ms var(--ease-soft);
}

.np-chat-move-leave-to {
  opacity: 0;
  transform: translateY(-30px) scale(0.76);
}

/* --- 右缘感应区 + 浮层控制面板 --- */

/* 浮现控件行里的水位音量弹层 */

@media (max-height: 720px) {
  .np-stage {
    top: 24%;
  }

  .np-subline {
    top: 78%;
  }

}

@media (prefers-reduced-motion: reduce) {
  .np-smoke,
  .decor-plus,
  .decor-spark,
  .decor-ring,
  .decor-steps,
  .np-backdrop-img,
  .now-playing.is-playing .np-backdrop-img,
  .np-stage-line-wrap,
  .np-ghost,
  .np-error,
  .np-classic-line,
  .np-classic-side,
  .np-tilt-lines,
  .np-poster-cols,
  .np-diagonal-char,
  .np-panel-cover {
    animation: none;
  }

  .np-chat-row,
  .np-chat-bubble,
  .np-side-panel {
    transition: none;
  }

  .np-stage-line {
    transition: none;
  }
}

/* ===== 0.8.0：背景交叉淡化 / 半调网点 / 布页卷起 ===== */
.np-backdrop-img--prev {
  animation: np-cover-out 600ms var(--ease-soft) forwards;
}
@keyframes np-cover-out {
  from { opacity: 0.55; }
  to { opacity: 0; }
}
.np-backdrop-img {
  animation-duration: 600ms;
}

.np-halftone {
  position: absolute;
  inset: 0;
  pointer-events: none;
  opacity: 0.16;
  mix-blend-mode: overlay;
  background-image: radial-gradient(rgba(255, 255, 255, 0.5) 0.7px, transparent 0.8px);
  background-size: 5px 5px;
}
.np-curl {
  position: absolute;
  inset: -6% -20%;
  z-index: 3;
  pointer-events: none;
  background: linear-gradient(100deg, transparent 42%, rgba(240, 244, 242, 0.14) 49%,
    rgba(0, 0, 0, 0.42) 52%, rgba(240, 244, 242, 0.05) 56%, transparent 64%);
  transform: translateX(-72%) skewX(-7deg);
  animation: np-curl-sweep 600ms var(--ease-soft) forwards;
  will-change: transform, opacity;
}
@keyframes np-curl-sweep {
  0% { transform: translateX(-72%) skewX(-7deg); opacity: 0; }
  18% { opacity: 1; }
  100% { transform: translateX(72%) skewX(-7deg); opacity: 0; }
}

/* ===== 模式 H 沉浸海报 ===== */
.np-immersive {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: auto;
}
.np-immersive-ghost {
  position: absolute;
  top: -4vh;
  left: -2vw;
  max-width: none;
  white-space: nowrap;
  font-family: var(--font-serif);
  font-weight: 700;
  font-size: clamp(72px, 17vh, 168px);
  line-height: 1;
  letter-spacing: 0.02em;
  color: rgba(240, 244, 242, 0.09);
  animation: np-immersive-drift 18s ease-in-out infinite alternate;
  pointer-events: none;
}
.np-immersive-lines {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.np-immersive-lines i {
  position: absolute;
  left: -10%;
  width: 120%;
  height: 1px;
  background: linear-gradient(90deg, transparent, rgba(240, 244, 242, 0.16), transparent);
  transform: rotate(-7deg);
}
.np-immersive-lines i:nth-child(1) { top: 30%; }
.np-immersive-lines i:nth-child(2) { top: 52%; opacity: 0.6; }
.np-immersive-lines i:nth-child(3) { top: 74%; opacity: 0.35; }
.np-immersive-line {
  position: absolute;
  left: 6vw;
  right: 4vw;
  top: 50%;
  transform: translateY(-54%);
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  column-gap: 0.32em;
  row-gap: 0.12em;
  font-family: var(--font-serif);
  font-weight: 600;
  line-height: 1.08;
  animation: np-immersive-in 520ms var(--ease-soft), np-immersive-drift 22s ease-in-out 520ms infinite alternate;
}
@keyframes np-immersive-in {
  from { opacity: 0; transform: translateY(-46%); }
  to { opacity: 1; transform: translateY(-54%); }
}
@keyframes np-immersive-drift {
  from { margin-left: 0; }
  to { margin-left: 1.6vw; }
}
.np-immersive-token {
  display: inline-block;
  color: rgba(240, 244, 242, 0.42);
  transition: color 260ms var(--ease-soft), text-shadow 260ms var(--ease-soft);
  animation: np-token-land 460ms var(--ease-soft) both;
  animation-delay: calc(var(--token-i) * 36ms);
}
@keyframes np-token-land {
  from { opacity: 0; translate: 0 14px; }
  to { opacity: 1; translate: 0 0; }
}
.np-immersive-token.is-sung { color: rgba(240, 244, 242, 0.66); }
.np-immersive-token.is-current { color: rgba(255, 255, 255, 0.92); }
.np-immersive-token.is-keyword {
  color: #fff;
  font-weight: 800;
  letter-spacing: 0.01em;
  text-shadow: 0 0 34px rgba(255, 255, 255, 0.42), 0 0 90px var(--cover-glow, transparent);
}
.np-immersive-token.is-keyword.is-unsung { color: rgba(255, 255, 255, 0.78); }
.np-immersive-next {
  position: absolute;
  left: 6vw;
  bottom: 17%;
  max-width: 70vw;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-family: var(--font-serif);
  font-size: clamp(15px, 2.2vh, 21px);
  letter-spacing: 0.08em;
  color: rgba(240, 244, 242, 0.34);
  pointer-events: none;
}

/* ===== 模式 I 圆环 ===== */
.np-ring {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  pointer-events: auto;
}
.np-ring-svg {
  position: absolute;
  width: min(74vh, 88vw);
  height: min(74vh, 88vw);
  transform: rotate(-90deg);
  animation: np-ring-breathe 12s ease-in-out infinite alternate;
}
@keyframes np-ring-breathe {
  from { scale: 1; opacity: 0.92; }
  to { scale: 1.018; opacity: 1; }
}
.np-ring-svg circle {
  fill: none;
}
.np-ring-track {
  stroke: rgba(240, 244, 242, 0.14);
  stroke-width: 1.6;
  stroke-dasharray: 0.7 1.55;
}
.np-ring-arc {
  stroke: var(--cover-accent, #e879c6);
  stroke-width: 2.4;
  stroke-linecap: round;
  filter: drop-shadow(0 0 7px var(--cover-glow, transparent));
  transition: stroke-dashoffset 300ms linear;
}
.np-ring-inner {
  stroke: rgba(240, 244, 242, 0.07);
  stroke-width: 1;
  stroke-dasharray: 0.4 2.1;
}
.np-ring-center {
  position: relative;
  width: min(52vh, 68vw);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2.6vh;
  text-align: center;
}
.np-ring-side {
  max-width: 100%;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-family: var(--font-serif);
  font-size: clamp(13px, 1.9vh, 18px);
  letter-spacing: 0.08em;
  color: rgba(240, 244, 242, 0.3);
}
.np-ring-line {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  align-items: baseline;
  column-gap: 0.3em;
  font-family: var(--font-serif);
  font-weight: 600;
  line-height: 1.15;
  animation: np-immersive-in 480ms var(--ease-soft);
}
.np-ring-token {
  color: rgba(240, 244, 242, 0.44);
  transition: color 260ms var(--ease-soft);
}
.np-ring-token.is-sung { color: rgba(240, 244, 242, 0.7); }
.np-ring-token.is-current,
.np-ring-token.is-keyword {
  color: #fff;
  text-shadow: 0 0 24px rgba(255, 255, 255, 0.4);
}

/* ===== 模式 J 台阶 ===== */
.np-steps {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  pointer-events: auto;
}
.np-steps-stack {
  margin-left: 9vw;
  display: flex;
  flex-direction: column;
  gap: 0;
  animation: np-steps-drift 24s ease-in-out infinite alternate;
}
@keyframes np-steps-drift {
  from { transform: translateX(0); }
  to { transform: translateX(1.4vw); }
}
.np-step {
  display: flex;
  align-items: baseline;
  gap: 18px;
  width: fit-content;
  max-width: 76vw;
  padding: 2.1vh 30px 2.1vh 24px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  background: rgba(10, 14, 20, 0.42);
  backdrop-filter: blur(16px) saturate(0.85);
  -webkit-backdrop-filter: blur(16px) saturate(0.85);
  font-family: var(--font-serif);
  font-size: clamp(26px, 4.6vh, 46px);
  font-weight: 600;
  line-height: 1.2;
  letter-spacing: 0.03em;
  color: rgba(240, 244, 242, 0.4);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  animation: np-step-land 560ms var(--ease-soft) both;
  animation-delay: calc(var(--step-i) * 90ms);
  transition: color 300ms var(--ease-soft), background 300ms var(--ease-soft),
    border-color 300ms var(--ease-soft);
}
.np-step + .np-step { margin-top: -1px; }
@keyframes np-step-land {
  from { opacity: 0; translate: -26px 10px; }
  to { opacity: 1; translate: 0 0; }
}
.np-step-no {
  font-family: var(--font-ui);
  font-size: 10px;
  letter-spacing: 0.2em;
  color: rgba(240, 244, 242, 0.38);
}
.np-step.is-sung { color: rgba(240, 244, 242, 0.68); }
.np-step.is-current {
  color: #fff;
  background: rgba(16, 22, 30, 0.62);
  border-color: rgba(255, 255, 255, 0.24);
  box-shadow: 0 22px 50px rgba(0, 0, 0, 0.42), inset 2px 0 0 var(--cover-accent, #e879c6);
  text-shadow: 0 0 26px rgba(255, 255, 255, 0.34);
}
.np-step.is-current .np-step-no { color: var(--cover-accent, #e879c6); }

/* ===== 模式 K 绣线（编辑式左文右图，罂粟红唯一强调） ===== */
.np-stitch {
  --poppy: #d93a2b;
  position: absolute;
  inset: 0;
  display: grid;
  grid-template-columns: minmax(0, 1.08fr) minmax(0, 0.92fr);
  align-items: center;
  gap: 4vw;
  padding: 7vh 6vw 13vh;
  pointer-events: auto;
}
.np-stitch-text {
  min-width: 0;
  animation: np-immersive-in 560ms var(--ease-soft);
}
.np-stitch-eyebrow {
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.34em;
  color: rgba(240, 244, 242, 0.55);
}
.np-stitch-dot { color: var(--poppy); }
.np-stitch-title {
  margin-top: 2.2vh;
  font-family: var(--font-serif);
  font-size: clamp(42px, 8.2vh, 84px);
  font-weight: 700;
  line-height: 1.04;
  letter-spacing: 0.01em;
  color: #f5f1e8;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.np-stitch-lyric {
  margin-top: 2.6vh;
  min-height: 1.5em;
  font-family: var(--font-serif);
  font-size: clamp(19px, 3vh, 30px);
  line-height: 1.45;
  letter-spacing: 0.04em;
  color: rgba(245, 241, 232, 0.55);
}
.np-stitch-char { transition: color 240ms var(--ease-soft); }
.np-stitch-char.is-sung { color: rgba(245, 241, 232, 0.92); }
.np-stitch-char.is-current {
  color: #fff;
  box-shadow: inset 0 -2px 0 var(--poppy);
}
.np-stitch-table {
  margin-top: 3.6vh;
  border-top: 1px solid rgba(245, 241, 232, 0.18);
}
.np-stitch-row {
  display: grid;
  grid-template-columns: 92px minmax(0, 1fr) auto;
  align-items: baseline;
  gap: 18px;
  padding: 1.5vh 0;
  border-bottom: 1px solid rgba(245, 241, 232, 0.14);
}
.np-stitch-label {
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.3em;
  color: rgba(245, 241, 232, 0.45);
}
.np-stitch-value {
  font-family: var(--font-serif);
  font-size: clamp(17px, 2.5vh, 24px);
  color: rgba(245, 241, 232, 0.94);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.np-stitch-note {
  font-family: var(--font-serif);
  font-style: italic;
  font-size: 13px;
  color: rgba(245, 241, 232, 0.48);
}
.np-stitch-actions {
  margin-top: 3.4vh;
  display: flex;
  align-items: center;
  gap: 28px;
}
.np-stitch-play {
  padding: 13px 34px;
  border: none;
  border-radius: 0;
  background: var(--poppy);
  color: #fff;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.3em;
  text-indent: 0.3em;
  cursor: pointer;
  transition: background var(--dur) var(--ease-soft), transform var(--dur-fast) var(--ease-soft);
}
.np-stitch-play:hover { background: #e84a38; }
.np-stitch-play:active { transform: scale(0.97); }
.np-stitch-next {
  padding: 6px 0;
  border: none;
  border-bottom: 1px solid rgba(245, 241, 232, 0.55);
  background: transparent;
  color: rgba(245, 241, 232, 0.85);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.3em;
  cursor: pointer;
  transition: color var(--dur) var(--ease-soft), border-color var(--dur) var(--ease-soft);
}
.np-stitch-next:hover {
  color: #fff;
  border-color: var(--poppy);
}
.np-stitch-progress {
  margin-top: 3.2vh;
  display: flex;
  align-items: center;
  gap: 14px;
}
/* 红线进度：1px 罂粟红线 + 针眼圆环拖动点 */
.np-thread-range {
  --fill: 0%;
  flex: 1;
  height: 18px;
  appearance: none;
  -webkit-appearance: none;
  background: transparent;
  outline: none;
  cursor: pointer;
}
.np-thread-range::-webkit-slider-runnable-track {
  height: 1px;
  background: linear-gradient(to right, var(--poppy) var(--fill), rgba(245, 241, 232, 0.22) var(--fill));
}
.np-thread-range::-webkit-slider-thumb {
  appearance: none;
  -webkit-appearance: none;
  width: 13px;
  height: 13px;
  margin-top: -6px;
  border-radius: 50%;
  border: 2px solid var(--poppy);
  background: rgba(8, 10, 14, 0.9);
  box-shadow: 0 0 0 3px rgba(217, 58, 43, 0.18);
}
.np-stitch-art {
  position: relative;
  justify-self: center;
  width: min(34vw, 58vh);
  aspect-ratio: 1;
}
.np-stitch-circles i {
  position: absolute;
  inset: 0;
  border: 1px solid rgba(245, 241, 232, 0.14);
  border-radius: 50%;
  animation: np-ring-breathe 13s ease-in-out infinite alternate;
}
.np-stitch-circles i:nth-child(2) { inset: -7%; opacity: 0.65; animation-delay: -4s; }
.np-stitch-circles i:nth-child(3) { inset: -14%; opacity: 0.38; animation-delay: -8s; }
.np-stitch-cover {
  position: absolute;
  inset: 6%;
  width: 88%;
  height: 88%;
  object-fit: cover;
  display: block;
  filter: saturate(0.82) brightness(0.94);
  box-shadow: 0 44px 100px rgba(0, 0, 0, 0.62);
  animation: center-cover-in 640ms var(--ease-soft);
}
.np-stitch-cover--empty {
  display: grid;
  place-items: center;
  font-family: var(--font-serif);
  font-size: 88px;
  color: rgba(245, 241, 232, 0.5);
  background: linear-gradient(155deg, #2a2f38, #12161d);
}
.np-stitch-mist {
  position: absolute;
  left: -8%;
  right: -8%;
  bottom: -4%;
  height: 34%;
  background: radial-gradient(ellipse at 50% 100%, rgba(230, 234, 228, 0.2), transparent 70%);
  filter: blur(18px);
  animation: np-smoke-drift 15s ease-in-out infinite alternate;
  pointer-events: none;
}
@media (max-width: 900px) {
  .np-stitch { grid-template-columns: 1fr; padding-bottom: 16vh; }
  .np-stitch-art { display: none; }
}
@media (prefers-reduced-motion: reduce) {
  .np-curl,
  .np-immersive-ghost,
  .np-immersive-line,
  .np-ring-svg,
  .np-steps-stack,
  .np-stitch-circles i {
    animation: none;
  }
}

/* ===== 1.0.0 主题空间 ===== */
.np-theme-layer{position:absolute;inset:0;z-index:1;pointer-events:none;overflow:hidden}
.np-bokeh{position:absolute;border-radius:50%;filter:blur(28px);background:var(--cover-glow);opacity:0;transition:opacity 900ms var(--ease-soft)}
.np-bokeh--a{width:36vw;height:36vw;left:-8vw;top:-12vh}.np-bokeh--b{width:24vw;height:24vw;right:-4vw;bottom:-8vh}

@keyframes bokeh-drift-np{from{transform:translate(0,0)}to{transform:translate(3vw,2vh) scale(1.1)}}

.np-blueprint-ghost{position:absolute;left:-2vw;top:6vh;font-family:var(--font-serif);font-weight:700;font-size:clamp(90px,17vw,240px);line-height:1;color:transparent;-webkit-text-stroke:1px rgba(255,255,255,.16);opacity:0;white-space:nowrap;transform:rotate(-3deg)}
.theme-fuming .np-blueprint-ghost{opacity:1}
.theme-fuming .np-theme-layer{background-image:linear-gradient(rgba(160,190,220,.09) 1px,transparent 1px),linear-gradient(90deg,rgba(160,190,220,.09) 1px,transparent 1px);background-size:76px 76px}

.theme-xinxiang .np-backdrop-img{filter:blur(28px) saturate(1.5) brightness(.85)!important;transform:scale(1.25)}
.theme-qunchang .np-mode-stage{inset:6vh 8vw;border:1px solid rgba(242,234,217,.28);background:rgba(8,10,14,.28);backdrop-filter:blur(6px)}
.theme-qianwu{background:linear-gradient(165deg,#f4f7f8,#dfe8ee 55%,#cfdde8)}
.theme-qianwu .np-backdrop-img{filter:blur(28px) saturate(.8) brightness(1.3)!important;opacity:.55}

.theme-qianwu .np-subline,.theme-qianwu .np-anchor,.theme-qianwu .np-time,.theme-qianwu .np-mode-label,.theme-qianwu .np-queue-label{color:#33414f!important}
.theme-qianwu .np-back{color:#33414f}

/* ===== 1.1.0 风格包配套播放界面 ===== */
.np-pack-layer{position:absolute;inset:0;pointer-events:none;z-index:2;overflow:hidden}
.pack-slant .np-pack-slant{display:block;position:absolute;top:0;height:100%;}
.pack-slant .np-immersive-token{transform:rotate(-4deg)}

.pack-misthand .np-classic-line{font-family:var(--font-serif);font-style:italic;}

/* 2.0 Folia 减法：歌词边距 7vw、宽≤62%、非当前 25-40%、控件3秒淡出(已有idle) */
.np-mode-stage{padding-left:7vw;padding-right:7vw}
.np-stage-line-wrap{max-width:62vw}
.np-ghost--prev,.np-ghost--next{opacity:.38!important}
.np-ghost--prev2,.np-ghost--next2{opacity:.22!important}
.np-classic-side{opacity:.34!important}

.np-arc{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:5vh}
.np-arc-line{font-family:var(--font-serif);font-size:clamp(36px,5vw,72px);margin:0;display:flex}
.np-arc-char{display:inline-block;opacity:.42;transition:opacity .4s var(--ease-soft),color .4s var(--ease-soft),transform .4s var(--ease-soft)}.np-arc-char.is-sung{opacity:1;color:#fff;text-shadow:0 0 26px rgba(190,170,255,.8)}.np-arc-char.is-current{opacity:1;color:#f3d9ff;transform:scale(1.14)}
.np-stack{position:absolute;inset:0;display:grid;place-items:center}
.np-stack-card{position:absolute;width:min(560px,62vw);padding:44px 48px;border-radius:18px;background:rgba(14,26,22,.82);border:1px solid rgba(255,255,255,.14);backdrop-filter:blur(22px);box-shadow:0 40px 90px rgba(0,0,0,.6)}
.np-stack-card.is-back{transform:rotate(-5deg) translate(-46px,-34px);opacity:.45}
.np-stack-card.is-next{transform:rotate(4deg) translate(52px,40px);opacity:.35;background:rgba(64,22,30,.8)}
.np-stack-card.is-front{transform:rotate(-1.2deg);z-index:2}
.np-stack-card h2{font-family:var(--font-serif);font-size:clamp(30px,3.6vw,52px);line-height:1.35;margin:0}
.np-stack-char{opacity:.4}.np-stack-char.is-sung,.np-stack-char.is-current{opacity:1;color:#fff}
.np-stack-trans{color:rgba(255,255,255,.62);font-style:italic;margin:16px 0 0}
.np-stack-meta{color:rgba(255,255,255,.45);font-size:11px;letter-spacing:.24em;margin:22px 0 0}

.np-mistcol{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;gap:6vw;background:linear-gradient(160deg,rgba(38,52,78,.55),rgba(10,14,24,.35))}
.np-mistcol h2{writing-mode:vertical-rl;font-family:var(--font-serif);font-size:clamp(34px,4.6vw,64px);letter-spacing:.18em;margin:0;max-height:72vh;color:rgba(210,224,248,.5)}
.np-mistcol-char{display:inline-block;transition:opacity .45s var(--ease-soft),color .45s var(--ease-soft),transform .45s var(--ease-soft)}.np-mistcol-char.is-sung{color:#eaf1ff;text-shadow:0 0 22px rgba(150,180,255,.75)}.np-mistcol-char.is-current{color:#fff;transform:scale(1.16)}
.np-mistcol-ghost{writing-mode:vertical-rl;font-family:var(--font-serif);font-size:18px;letter-spacing:.3em;color:rgba(190,208,240,.34);max-height:56vh;margin:0}
.np-mistcol-trans{writing-mode:vertical-rl;font-size:15px;letter-spacing:.24em;color:rgba(200,216,246,.55);max-height:56vh;margin:0}

/* 2.3 歌词灵动跳动：逐字弹簧律动（当前字弹跳、已唱字轻呼吸） */
@keyframes lyric-spring{0%{transform:translateY(10px) scale(.92) rotate(-2deg)}45%{transform:translateY(-14px) scale(1.16) rotate(1.5deg)}70%{transform:translateY(3px) scale(1.04)}100%{transform:translateY(-4px) scale(1.1)}}
@keyframes lyric-breathe{0%,100%{transform:translateY(0)}50%{transform:translateY(-3px)}}
.np-char,.np-classic-char,.np-poster-char,.np-diagonal-char,.np-arc-char,.np-stack-char,.np-mistcol-char{display:inline-block}

@media (prefers-reduced-motion:reduce){.np-char,.np-classic-char,.np-poster-char,.np-diagonal-char,.np-stack-char{animation:none!important}}

/* ===== 2.5 播放页与主界面成对联动 ===== */
/* 雾字跳动（友人A）：只有这套当前字大幅弹跳，其余套保持克制 */
@keyframes lyric-spring-soft{0%{transform:translateY(4px) scale(.97)}55%{transform:translateY(-6px) scale(1.06)}100%{transform:translateY(-2px) scale(1.04)}}
.np-char.is-current,.np-classic-char.is-current,.np-poster-char.is-current,.np-diagonal-char.is-current,.np-stack-char.is-current{animation:lyric-spring-soft 560ms cubic-bezier(.34,1.56,.64,1) both}
.pack-misthand .np-classic-char.is-current{animation:lyric-spring 680ms cubic-bezier(.34,1.56,.64,1) both;color:#fff}
.pack-misthand .np-classic-char.is-sung{animation:lyric-breathe 1.6s ease-in-out infinite}
/* 律动海报：Folia 沉浸舞台（clean-room）——封面溶解成同色调模糊氛围底，
   巨字歌词占大半屏、逐字律动、虚线取景框锚当前字（参数见文件尾收口块） */
.pack-rhythm{background:#07080c}
.pack-rhythm .np-char{position:relative}

/* ===== 2.6.0 忧郁雾感舞台 =====
   Folia 思路（clean-room）：歌词舞台为唯一中心、控件静止淡出、封面溶解为雾。
   雾面此前 backdrop 过灰过暗（grayscale .7 + blur 30）近乎黑屏，改为
   低饱和雾面且保证封面色可见；无封面时雾层渐变兜底不黑。 */
.now-playing{background:radial-gradient(115% 92% at 50% 40%,#171d24 0%,#0c1015 56%,#06080b 100%)}
.np-backdrop-img{filter:blur(28px) brightness(.52) saturate(.72);opacity:.72}
@keyframes np-cover-fade{from{opacity:0}to{opacity:.72}}

@keyframes np-breathe-260{from{transform:scale(1)}to{transform:scale(1.018)}}
.np-smoke{animation-duration:34s;opacity:.8}
.theme-liuguang .np-bokeh{opacity:.34;animation-duration:30s}
.theme-liuguang .np-backdrop-img{filter:blur(28px) saturate(.92) brightness(.62)!important}

.pack-misthand .np-classic-line{letter-spacing:.1em;text-shadow:0 8px 44px rgba(0,0,0,.8)}

@media (prefers-reduced-motion:reduce){.now-playing *{animation:none!important}}
/* ===== 2.7.0 三态衔接：底部小药丸锚点与小播放器控制排呼应 =====
   全屏展开时药丸从小播放器控制区方向（下方居中）浮起落位，不跳变；
   歌词舞台延迟淡入与封面溶解同拍。 */

@keyframes np-pill-anchor{from{opacity:0;transform:translateY(26px) scale(.92)}to{opacity:1;transform:none}}
.now-playing.is-entering .np-stage,.now-playing.is-entering .np-classic{animation:np-stage-rise 720ms var(--ease-soft) 140ms both}
@keyframes np-stage-rise{from{opacity:0;transform:translateY(18px)}to{opacity:1;transform:none}}

/* ===== 2.9.0 留白歌词舞台（clean-room） =====
   静止 2.5s：控件/胶囊/返回/角钮/装饰彻底淡出且不可点，鼠标隐藏（.is-idle 已有）；
   邻句更暗+轻微模糊缩小，当前句克制呼吸；进度细线常驻。 */
.now-playing .np-chrome,.now-playing .np-capsule,.now-playing .np-back,
.now-playing .np-corner,.now-playing .np-hover-row,.now-playing .np-decor{
  transition:opacity 620ms var(--ease-soft),transform 620ms var(--ease-soft)}
.now-playing.is-idle .np-chrome,.now-playing.is-idle .np-capsule,
.now-playing.is-idle .np-back,.now-playing.is-idle .np-corner,
.now-playing.is-idle .np-hover-row{opacity:0!important;pointer-events:none!important;
  transform:translateY(10px);filter:blur(4px)}
.now-playing.is-idle .np-decor{opacity:.18!important}
.now-playing.is-idle *{cursor:none!important}

.now-playing .np-ghost,.now-playing .np-classic-side,.now-playing .np-immersive-ghost,
.now-playing .np-immersive-next,.now-playing .np-ring-side,.now-playing .np-mistcol-ghost{
  transition:opacity 700ms var(--ease-soft),transform 700ms var(--ease-soft)}
.now-playing.is-idle .np-ghost--prev,.now-playing.is-idle .np-ghost--next,
.now-playing.is-idle .np-classic-side{opacity:.16!important;filter:blur(2.5px);transform:scale(.985)}
.now-playing.is-idle .np-ghost--prev2,.now-playing.is-idle .np-ghost--next2{opacity:.07!important;filter:blur(4px)}
@keyframes np-focus-breathe-290{0%,100%{text-shadow:0 10px 54px rgba(0,0,0,.55)}50%{text-shadow:0 10px 72px var(--cover-glow,rgba(255,255,255,.35))}}
.now-playing.is-idle.is-playing .np-classic-line,.now-playing.is-idle.is-playing .np-stage-line{
  animation:np-focus-breathe-290 5.2s ease-in-out infinite}
@media (prefers-reduced-motion:reduce){.now-playing.is-idle .np-classic-line{animation:none!important}}
/* 3.1.0 浅色封面不发白：舞台底再压暗、歌词区暗幕、字加深色晕影保对比 */

.now-playing .np-char.is-unsung,.now-playing .np-classic-char.is-unsung{opacity:.62}
.now-playing.is-entering .np-mode-stage{animation-delay:120ms}
/* 3.1.0 沉浸式舞台（Folia 参考结论 clean-room）：主歌词占屏高35-75%可裁切、
   白粗体柔光+RGB色散重影、逐字错峰入场、当前字缩放、译文底部小字、控件小胶囊 */
.now-playing .np-stage-line,.now-playing .np-classic-line{font-weight:800}
.now-playing .np-char,.now-playing .np-classic-char{display:inline-block;text-shadow:2px 0 rgba(255,80,110,.35),-2px 0 rgba(80,200,255,.35),0 2px 26px rgba(0,0,0,.85)}

@keyframes np-char-in{from{opacity:0;transform:translateY(.35em) scale(.94);filter:blur(6px)}to{opacity:1;transform:none;filter:none}}
.now-playing .np-subline{position:absolute;text-align:center;}

/* 3.1.0 巨字半屏修正：演示实测歌词偏小偏淡发灰。主歌词块占屏高约四至六成，
   未唱字不再灰到消失（.55-.7），背景再压暗保白字对比，译文/控件保持小。 */
.now-playing .np-backdrop-img{filter:blur(28px) brightness(.36) saturate(.58)!important;opacity:.82}

.now-playing .np-stage-line{line-height:1.22}
.now-playing .np-char.is-unsung{color:rgba(240,244,242,.74);opacity:1}
.now-playing .np-classic{gap:2.4vh;padding:0 5vw 8vh}
.now-playing .np-classic-line{line-height:1.28;max-width:94vw}
.now-playing .np-classic-char.is-unsung{color:rgba(240,244,242,.64)}
.now-playing .np-classic-char.is-sung{color:#fff}
.now-playing .np-classic-side{font-size:clamp(20px,3.4vh,32px);color:rgba(240,244,242,.42)}
.now-playing .np-ghost--prev{top:12%;font-size:clamp(36px,5.4vw,68px);color:rgba(240,244,242,.17)}
.now-playing .np-ghost--next{top:74%;font-size:clamp(32px,4.8vw,60px);color:rgba(240,244,242,.15)}
.now-playing .np-immersive-line{left:4vw;right:2vw;top:48%}
.now-playing .np-immersive-token{color:rgba(240,244,242,.7);font-size:clamp(42px,9vh,84px)!important;line-height:1.18}
.now-playing .np-immersive-token.is-sung{color:rgba(255,255,255,.94)}
.now-playing .np-immersive-token.is-current{color:#fff}
.now-playing .np-immersive-token.is-keyword{font-size:clamp(96px,27vh,230px)!important}
.now-playing .np-immersive-token.is-keyword.is-unsung{color:rgba(255,255,255,.92)}
.now-playing .np-immersive-next{font-size:clamp(20px,3.4vh,32px);color:rgba(240,244,242,.46);bottom:13%}
/* 斜阶按行数分档：单行巨字近半屏，多行逐档收小防溢出 */
.now-playing .tilt-row--0{font-size:clamp(96px,26vh,260px)}
.now-playing .np-tilt-lines:has(> .np-tilt-row:nth-child(2)) .tilt-row--0{font-size:clamp(76px,19vh,190px)}
.now-playing .np-tilt-lines:has(> .np-tilt-row:nth-child(2)) .tilt-row--1{font-size:clamp(88px,22vh,220px)}
.now-playing .np-tilt-lines:has(> .np-tilt-row:nth-child(3)) .tilt-row--0{font-size:clamp(56px,13.5vh,136px)}
.now-playing .np-tilt-lines:has(> .np-tilt-row:nth-child(3)) .tilt-row--1{font-size:clamp(68px,16.5vh,166px)}
.now-playing .np-tilt-lines:has(> .np-tilt-row:nth-child(3)) .tilt-row--2{font-size:clamp(48px,11.5vh,116px)}
.now-playing .np-tilt-lines:has(> .np-tilt-row:nth-child(3)) .tilt-row--3{font-size:clamp(60px,14.5vh,146px)}
.now-playing .np-tilt{padding:0 4vw 8vh}
.now-playing .np-tilt-lines{gap:.6vh}
.now-playing .np-tilt-row.is-unsung{color:rgba(240,244,242,.56)}
.now-playing .np-poster-cols{top:7%;height:74vh;right:10%}
.now-playing .np-poster-col{font-size:clamp(64px,13.5vh,128px)}
.now-playing .np-poster-char.is-unsung{color:rgba(240,244,242,.56)}
.now-playing .np-diagonal{padding:10vh 5vw 0}
.now-playing .np-diagonal-char.is-unsung{color:rgba(240,244,242,.6)}
.now-playing .np-chat-bubble{font-size:clamp(24px,4.2vh,40px)}
.now-playing .np-chat-row.is-current .np-chat-bubble{font-size:clamp(48px,9.5vh,92px);line-height:1.32}
.now-playing .np-ring-svg{width:min(88vh,94vw);height:min(88vh,94vw)}
.now-playing .np-ring-token{color:rgba(240,244,242,.68)}
.now-playing .np-ring-token.is-keyword{font-size:clamp(72px,16vh,150px)!important;color:#fff}
.now-playing .np-step{font-size:clamp(42px,8.6vh,84px);padding:1.5vh 30px 1.5vh 24px;line-height:1.24}
.now-playing .np-stitch-title{font-size:clamp(58px,11.5vh,118px)}
.now-playing .np-stitch-lyric{font-size:clamp(36px,6.8vh,64px);line-height:1.36;color:rgba(245,241,232,.74)}
.now-playing .np-arc-line{line-height:1.25}
.now-playing .np-arc-char{opacity:.62}
.now-playing .np-stack-card h2{font-size:clamp(50px,7.4vw,96px);line-height:1.3}
.now-playing .np-mistcol h2{font-size:clamp(54px,8.4vw,100px);color:rgba(240,246,255,.94);max-height:80vh}
.now-playing .np-mistcol-ghost{font-size:26px;color:rgba(210,224,248,.52)}

/* ===== 3.1.0 运镜文字特效（clean-room 原创，Folia 式气质）=====
   相机层 transform 由 rAF 弹簧直写（推拉/摇移/升镜+鼠标视差），
   背景反向视差；逐字外层 .cine-in 错峰入场、退场行逐字散出；
   RGB 重影用 ::before/::after 同字错位（screen 混合），柔光 text-shadow；
   全部只动 transform/opacity，filter 只在静态背景层。 */
.now-playing .np-camera{position:absolute;inset:0;z-index:2;transform-origin:50% 46%;will-change:transform;pointer-events:none}
.now-playing .np-backdrop{will-change:transform}
.now-playing:not(.theme-qianwu) .np-backdrop-img{filter:blur(28px) brightness(.47) saturate(.68)!important;opacity:.86}
/* 通用压暗随封面：deep 先混黑保住原压暗强度，只换色相来源（2026-12-14）；
   各模式自己的 scrim（walllist/floatjoin/giantglow/brushdiag/camspace）与
   浅色 misthand/qianwu 特例 specificity 更高或带 !important，不受影响 */
.now-playing .np-backdrop-scrim{background:radial-gradient(ellipse at 40% 44%,color-mix(in srgb,color-mix(in srgb,var(--cover-deep,#020507) 55%,#000) 44%,transparent) 0%,color-mix(in srgb,color-mix(in srgb,var(--cover-deep,#020507) 65%,#000) 86%,transparent) 82%),linear-gradient(180deg,color-mix(in srgb,color-mix(in srgb,var(--cover-deep,#020507) 60%,#000) 66%,transparent),color-mix(in srgb,color-mix(in srgb,var(--cover-deep,#020507) 55%,#000) 30%,transparent) 36%,color-mix(in srgb,color-mix(in srgb,var(--cover-deep,#020507) 65%,#000) 92%,transparent))}
.theme-qianwu .np-backdrop-scrim{background:linear-gradient(180deg,rgba(244,248,250,.5),rgba(226,234,240,.35) 55%,rgba(214,226,235,.8))!important}
/* 逐字入场：错峰 26ms/字（上限约 .55s），从下方 .42em + 微旋 + 缩小浮入 */
.now-playing .cine-in{display:inline-block;animation:cine-char-in 640ms cubic-bezier(.22,1,.36,1) both;animation-delay:min(calc(var(--i,0)*26ms),560ms);will-change:transform,opacity}
@keyframes cine-char-in{0%{opacity:0;transform:translateY(.42em) scale(.92) rotate(1.6deg)}55%{opacity:1}100%{opacity:1;transform:none}}
/* 退场行：巨字残影逐字向上散出，与新句交叉（同拍不空场） */
.now-playing .np-leaving{position:absolute;left:0;right:0;margin:0;text-align:center;pointer-events:none;
  font-family:var(--font-serif);font-weight:800;letter-spacing:.02em;line-height:1.22;
  white-space:nowrap;overflow:hidden}
.now-playing .np-leaving.is-left{right:auto;text-align:left;max-width:96vw}
.now-playing .np-leaving-char{display:inline-block;animation:cine-char-out 600ms cubic-bezier(.4,0,.2,1) both;animation-delay:min(calc(var(--i,0)*20ms),420ms);
  text-shadow:3px 0 rgba(255,80,110,.4),-3px 0 rgba(80,200,255,.4),0 0 34px rgba(255,255,255,.35)}
@keyframes cine-char-out{0%{opacity:.5;transform:none}100%{opacity:0;transform:translateY(-.5em) scale(1.06) rotate(-1.4deg)}}
/* RGB 色散重影：同字双影错位，当前字影距拉大（呼吸感），只动 transform/opacity */
.now-playing .cine-rgb{position:relative}
.now-playing .cine-rgb::before,.now-playing .cine-rgb::after{content:attr(data-ch);position:absolute;left:0;top:0;width:100%;height:100%;
  pointer-events:none;transition:transform 320ms var(--ease-soft),opacity 320ms var(--ease-soft)}
.now-playing .cine-rgb::before{color:rgba(255,64,96,.85);transform:translate(-.028em,.012em)}
.now-playing .cine-rgb::after{color:rgba(64,196,255,.85);transform:translate(.028em,-.012em)}
.now-playing .cine-rgb.is-current::before{opacity:.55;transform:translate(-.05em,.02em)}
.now-playing .cine-rgb.is-current::after{opacity:.55;transform:translate(.05em,-.02em)}

/* 当前字柔光脉冲（text-shadow 静态分层 + scale 过渡，不逐帧改 filter） */
.now-playing .np-char.is-current,.now-playing .np-classic-char.is-current{transform:scale(1.13);transition:transform 300ms cubic-bezier(.34,1.56,.64,1),color 240ms var(--ease-soft)}
/* 巨字半屏：classic 按字宽单位收放，长句折行仍占半屏且可被相机裁切 */
.now-playing .np-classic-line{font-size:clamp(50px,min(19.5vh,calc(178vw / var(--units,10))),175px)}
.now-playing .np-arc-line{font-size:clamp(52px,min(19vh,calc(190vw / var(--units,10))),150px)}
/* 译文小字：胶囊上方一线，细衬线 + 两侧短 rule，不抢巨字 */
.now-playing .np-subline{top:auto;bottom:11.5%;left:50%;right:auto;transform:translateX(-50%);max-width:80vw;
  font-size:clamp(12.5px,1.7vh,15px);letter-spacing:.16em;color:rgba(232,238,236,.72);opacity:1;
  text-shadow:0 1px 14px rgba(0,0,0,.9)}

/* 单胶囊控件条 */

@media (max-width:760px){}
@media (prefers-reduced-motion:reduce){
  .now-playing .cine-in,.now-playing .np-leaving-char{animation:none!important}
  .now-playing .np-camera,.now-playing .np-backdrop{transform:none!important}
}

/* ===== 3.1.0 多层景深 + HUD + 粒子 + 版式轮换 ===== */
.now-playing .np-depth-far{position:absolute;inset:0;z-index:1;pointer-events:none;overflow:hidden;will-change:transform}
.now-playing .np-depth-word{position:absolute;margin:0;white-space:nowrap;font-family:var(--font-serif);font-weight:800;
  line-height:1;color:transparent;-webkit-text-stroke:1px rgba(240,244,242,.08)}
.now-playing .np-depth-word.is-prev{left:-3vw;transform:rotate(-2deg)}
.now-playing .np-depth-word.is-next{right:-3vw;transform:rotate(1.6deg);-webkit-text-stroke-color:rgba(240,244,242,.06)}
.now-playing .np-depth-near{position:absolute;inset:-4%;z-index:3;pointer-events:none;overflow:hidden;will-change:transform}
.now-playing .np-particle{position:absolute;border-radius:50%;background:radial-gradient(circle,rgba(255,255,255,.95),rgba(255,255,255,0) 70%);
  opacity:0;animation:cine-particle linear infinite;will-change:transform,opacity}
@keyframes cine-particle{0%{opacity:0;transform:translate3d(0,2.2vh,0) scale(.7)}18%{opacity:.75}55%{opacity:.4}82%{opacity:.65}100%{opacity:0;transform:translate3d(1.6vw,-3.4vh,0) scale(1.15)}}

/* 版式变体字号：竖排收小成列、散点略收、弧线/斜落保持巨字 */

.now-playing .np-stage-line.layout-scatter,.now-playing .np-classic-line.layout-scatter{font-size:clamp(60px,min(21vh,calc(250vw / var(--units,10))),200px)}
.now-playing .np-classic-line.layout-vertical{max-width:96vw}
@media (prefers-reduced-motion:reduce){.now-playing .np-particle{animation:none!important;opacity:.25}
  .now-playing .np-depth-far,.now-playing .np-depth-near{transform:none!important}}
/* ===== 3.1.0 第二轮打磨：审查截图修复 =====
   退场行此前与当前句同位同字号叠成乱码巨字 → 收小上移降透明，只作残影；
   HUD 四角与返回钮/角钮/进度锚线重叠 → 逐角避让；邻句/远景降噪；
   逐字 will-change 与 mix-blend 是运镜掉帧大户 → 去掉（暗底上观感等价）。 */
.now-playing .np-leaving{top:15%;font-size:clamp(30px,7.5vh,72px);color:rgba(240,244,242,.55);z-index:1}
.now-playing .np-leaving.is-left{left:5.5vw}
@keyframes cine-char-out{0%{opacity:.3;transform:none}100%{opacity:0;transform:translateY(-.55em) scale(1.04) rotate(-1.2deg)}}
.now-playing .np-depth-word{font-size:clamp(90px,19vh,220px);-webkit-text-stroke-color:rgba(240,244,242,.055)}
.now-playing .np-depth-word.is-prev{top:-4vh}
.now-playing .np-depth-word.is-next{bottom:-5vh;-webkit-text-stroke-color:rgba(240,244,242,.04)}
.now-playing .np-ghost--prev{opacity:.2!important}
.now-playing .np-ghost--next{opacity:.16!important}
.now-playing .np-ghost--prev2,.now-playing .np-ghost--next2{opacity:.1!important}
.now-playing .np-classic-side{opacity:.26!important}
.now-playing .np-back{top:26px;left:36px;padding:7px 12px 7px 8px;border-radius:999px;
  background:rgba(6,10,13,.42);border:1px solid rgba(255,255,255,.1);backdrop-filter:blur(14px)}
.now-playing .np-back:active{transform:scale(.94)}

.now-playing .np-cine-in,.now-playing .cine-in{will-change:auto}
.now-playing .cine-rgb::before,.now-playing .cine-rgb::after{mix-blend-mode:normal;opacity:.2}
.now-playing .cine-rgb.is-current::before,.now-playing .cine-rgb.is-current::after{opacity:.38}
.now-playing .cine-rgb.is-unsung::before,.now-playing .cine-rgb.is-unsung::after{opacity:.09}
.now-playing .np-stage{top:19%;height:54vh}
.now-playing .np-stage-line{letter-spacing:0}
.now-playing .np-classic-line{text-wrap:balance}
.now-playing .np-classic-line.layout-arc{line-height:1.42}
.now-playing .np-halftone{opacity:.5}
.theme-fuming .np-mode-stage{filter:none}

.now-playing .np-empty-note{font-family:var(--font-serif);font-size:clamp(28px,4.5vh,42px);letter-spacing:.2em;color:rgba(240,244,242,.72)}
@media (max-width:900px){}
/* ===== 3.1.0 第二轮·视频母题融入 =====
   frame=手写巨字取景框+花形线稿；mistcol=夜景光柱+竖排辉光；slant 播放=紫色溶解。 */
.now-playing .decor-flower{position:absolute;right:6vw;top:16vh;width:clamp(90px,15vh,150px);height:auto;
  color:rgba(205,230,215,.34);animation:decor-flower-spin 60s linear infinite}
@keyframes decor-flower-spin{to{transform:rotate(360deg)}}
.now-playing.mode-chat .decor-flower,.now-playing.mode-stitch .decor-flower{display:none}
.now-playing .np-mistcol{background:linear-gradient(168deg,rgba(24,34,58,.5),rgba(8,12,22,.3)),
  linear-gradient(102deg,transparent 40%,rgba(190,215,255,.14) 50%,transparent 60%)}
.now-playing .np-mistcol-char.is-current{text-shadow:0 0 26px rgba(200,225,255,.95),0 0 60px rgba(140,180,255,.5)}
.now-playing.pack-slant .np-backdrop-img{filter:blur(28px) saturate(.68) brightness(.5) hue-rotate(16deg)!important}
@media (prefers-reduced-motion:reduce){.now-playing .decor-flower{animation:none}}
/* 3.1.0 第二轮·性能：背景封面呼吸/烟雾/光斑无限动画停掉，运镜视差保留 */
.now-playing.is-playing .np-backdrop-img{animation:np-cover-fade 700ms var(--ease-soft)}
.now-playing .np-smoke{animation:none}
.theme-liuguang .np-bokeh{animation:none}
/* ===== 3.1.0 第三轮·frame 巨字溢出收敛 =====
   此前字号 min(19.5vh,218vw/units)：每字实际占宽≈1.21em（含取景框 padding/
   margin），整行宽≈264vw 或短行直接冲出右缘 2 字以上，左移追不回、末字
   永远看不见。改为按占宽反推：整行 ≤86vw（含 2.5vw 左边距、运镜推近 1.13×
   后仍不出画），短行仍吃满 18vh 巨字。散点同理收至 ≤86vw（含 ±.2em 偏移）；
   竖排按字数 --n 限高（总高≈n×1.04em ≤60vh），长句不再上下冲出舞台；
   斜落/弧线逐字纵移在新字号下自然收进舞台。classic 折行不溢出，不动。 */
.now-playing .np-stage-line{font-size:clamp(38px,min(18vh,calc(86vw / (var(--units) * 1.21 + 0.6))),180px);
  transform:translateX(calc(2.5vw - var(--shift) * 1em))}
.now-playing .np-stage{mask-image:linear-gradient(90deg,transparent 0%,#000 3%,#000 98.5%,transparent 100%);
  -webkit-mask-image:linear-gradient(90deg,transparent 0%,#000 3%,#000 98.5%,transparent 100%)}
.now-playing .np-stage-line.layout-scatter{font-size:clamp(40px,min(19vh,calc(86vw / (var(--units,10) * 1.21 + 0.6))),190px)}
.now-playing .np-stage-line.layout-vertical,.now-playing .np-classic-line.layout-vertical{
  font-size:clamp(34px,min(10.5vh,calc(60vh / (var(--n,8) * 1.04))),104px)}

/* ===== 3.2.0 单胶囊舞台：人声浮层贴胶囊上方，只动 transform/opacity ===== */

@keyframes np-stems-in{from{opacity:0;transform:translate(-50%,10px) scale(.97)}to{opacity:1;transform:translateX(-50%)}}
@media (prefers-reduced-motion:reduce){}

/* ===== 3.1.3c 播放页四套空间拉开（与主页同母题，控件三处不动）=====
   slant=斜切面板+斜纹+舞台微旋右移；misthand=雾带+右侧竖排艺人+舞台左让；
   rhythm=Folia 沉浸舞台（封面溶解+巨字律动，随曲风变）；free=展柜弧环+两侧玻璃侧板+舞台收中。 */
.np-pack-stripes,.np-pack-mist,.np-pack-frame,.np-pack-arcs,.np-pack-vertical,.np-pack-mosaic{display:none}
.now-playing .np-mode-stage{transition:transform var(--dur-show) var(--ease-out)}
/* slant */
.pack-slant .np-pack-slant{left:0;width:40%;background:linear-gradient(100deg,rgba(0,0,0,.62),var(--cover-soft) 78%,transparent);clip-path:polygon(0 0,100% 0,82% 100%,0 100%)}
.pack-slant .np-pack-stripes{display:block;position:absolute;left:0;top:0;width:44%;height:100%;clip-path:polygon(0 0,100% 0,82% 100%,0 100%);background:repeating-linear-gradient(100deg,transparent 0 46px,rgba(255,255,255,.045) 46px 47px)}

/* misthand */
.pack-misthand .np-pack-mist{display:block;position:absolute;left:-12vw;width:124vw;height:36vh;border-radius:50%;background:radial-gradient(ellipse at center,rgba(226,234,240,.14),transparent 68%);filter:blur(20px)}
.pack-misthand .np-pack-mist--a{top:4vh;animation:np-mist-drift 20s ease-in-out infinite alternate}
.pack-misthand .np-pack-mist--b{bottom:0;opacity:.8;animation:np-mist-drift 26s ease-in-out infinite alternate-reverse}
@keyframes np-mist-drift{from{transform:translateX(-3vw)}to{transform:translateX(3vw)}}
.pack-misthand .np-pack-vertical{display:block;position:absolute;right:4.2vw;top:50%;transform:translateY(-50%);writing-mode:vertical-rl;font-family:var(--font-serif);font-size:clamp(22px,2.6vw,36px);letter-spacing:.55em;white-space:nowrap}

/* rhythm 律动海报：Folia 沉浸舞台（clean-room 借鉴形态，不抄代码/素材）
   删海报框/半调点/印刷错位；封面溶解成同色调模糊氛围底（压暗去饱和+
   暗角，饱和/明暗随曲风 --mood-sat/--mood-bright），巨字歌词占大半屏、
   逐字律动弹跳（幅度 --mood-bounce 随曲风）、白字辉光+轻微 RGB 色散
   （间距 --mood-rgb）、当前字虚线取景框，译文/锚点小字退到底部，
   控件只剩底部小胶囊（沿用现有）。形态本身由曲风池选（genreMood）。 */
.pack-rhythm .np-pack-frame,.pack-rhythm .np-pack-rhythm-bar,.pack-rhythm .np-halftone{display:none!important}
.pack-rhythm .np-backdrop-img{filter:blur(30px) saturate(var(--mood-sat,.62)) brightness(var(--mood-bright,.46))!important;transform:scale(1.08);opacity:.92}
.pack-rhythm .np-backdrop-scrim{background:radial-gradient(ellipse 78% 68% at 50% 44%,color-mix(in srgb,color-mix(in srgb,var(--cover-deep,#020407) 55%,#000) 34%,transparent) 0%,color-mix(in srgb,color-mix(in srgb,var(--cover-deep,#020407) 65%,#000) 86%,transparent) 84%),linear-gradient(180deg,color-mix(in srgb,color-mix(in srgb,var(--cover-deep,#020407) 60%,#000) 66%,transparent),color-mix(in srgb,color-mix(in srgb,var(--cover-deep,#020407) 55%,#000) 26%,transparent) 34%,color-mix(in srgb,color-mix(in srgb,var(--cover-deep,#020407) 65%,#000) 92%,transparent))}
.pack-rhythm .np-decor{opacity:.32}
/* qunchang 主题的舞台边框/玻璃底与 Folia 沉浸舞台冲突，rhythm 内去掉 */
.pack-rhythm .np-mode-stage{inset:0;border:none;background:transparent;backdrop-filter:none;-webkit-backdrop-filter:none}
.pack-rhythm .np-poster-grid{display:none}
.pack-rhythm .np-theme-layer .particle-terrain{display:none}
.pack-rhythm .np-stage{top:14%;height:62vh}
.pack-rhythm .np-stage-line,.pack-rhythm .np-classic-line{font-weight:var(--mood-weight,800)}
.pack-rhythm .np-char,.pack-rhythm .np-classic-char,.pack-rhythm .np-poster-char,.pack-rhythm .np-diagonal-char,.pack-rhythm .np-arc-char,.pack-rhythm .np-stack-char,.pack-rhythm .np-mistcol-char{text-shadow:0 0 34px rgba(255,255,255,.34),0 3px 30px rgba(0,0,0,.85)}
.pack-rhythm .cine-rgb::before{transform:translate(calc(var(--mood-rgb,.032em) * -1),.012em)}
.pack-rhythm .cine-rgb::after{transform:translate(var(--mood-rgb,.032em),-.012em)}
.pack-rhythm .cine-rgb.is-current::before{transform:translate(calc(var(--mood-rgb,.032em) * -1.6),.02em)}
.pack-rhythm .cine-rgb.is-current::after{transform:translate(calc(var(--mood-rgb,.032em) * 1.6),-.02em)}
@keyframes rhythm-char-bounce{0%{transform:translateY(calc(var(--mood-bounce,10px) * .55)) scale(.94) rotate(-1.5deg)}45%{transform:translateY(calc(var(--mood-bounce,10px) * -1)) scale(1.16) rotate(1.2deg)}70%{transform:translateY(calc(var(--mood-bounce,10px) * .18)) scale(1.05)}100%{transform:translateY(calc(var(--mood-bounce,10px) * -.22)) scale(1.11)}}
.pack-rhythm .np-char.is-current,.pack-rhythm .np-classic-char.is-current,.pack-rhythm .np-poster-char.is-current,.pack-rhythm .np-diagonal-char.is-current,.pack-rhythm .np-arc-char.is-current,.pack-rhythm .np-stack-char.is-current,.pack-rhythm .np-mistcol-char.is-current{animation:rhythm-char-bounce 640ms cubic-bezier(.34,1.56,.64,1) both;color:#fff;text-shadow:0 0 30px var(--mood-accent,rgba(255,255,255,.6)),0 3px 30px rgba(0,0,0,.85);outline:1.5px dashed rgba(255,255,255,.78);outline-offset:7px;border-radius:4px}
.pack-rhythm .np-immersive-token.is-current,.pack-rhythm .np-ring-token.is-current{color:#fff;text-shadow:0 0 30px var(--mood-accent,rgba(255,255,255,.6))}
.pack-rhythm .np-subline{bottom:11.5%}

@media (prefers-reduced-motion:reduce){.pack-rhythm .np-char.is-current,.pack-rhythm .np-classic-char.is-current,.pack-rhythm .np-poster-char.is-current,.pack-rhythm .np-diagonal-char.is-current,.pack-rhythm .np-arc-char.is-current,.pack-rhythm .np-stack-char.is-current,.pack-rhythm .np-mistcol-char.is-current{animation:none!important}}
/* free */
.pack-free .np-pack-layer{perspective:1250px}
.pack-free .np-pack-arcs{display:block;position:absolute;left:50%;bottom:-32vh;width:120vw;height:62vh;transform:translateX(-50%);border-radius:50%;background:repeating-radial-gradient(ellipse at center,transparent 0 54px,rgba(244,246,245,.09) 54px 55px);-webkit-mask-image:linear-gradient(180deg,transparent,#000 42%);mask-image:linear-gradient(180deg,transparent,#000 42%)}
.pack-free .np-pack-arcs::before,.pack-free .np-pack-arcs::after{content:'';position:absolute;top:-46vh;width:17vw;height:52vh;border:1px solid rgba(255,255,255,.22);border-radius:14px;background:linear-gradient(160deg,var(--cover-soft),rgba(255,255,255,.03));box-shadow:0 34px 90px rgba(0,0,0,.5)}
.pack-free .np-pack-arcs::before{left:4vw;transform:rotateY(52deg)}
.pack-free .np-pack-arcs::after{right:4vw;transform:rotateY(-52deg)}

@media (prefers-reduced-motion:reduce){.pack-misthand .np-pack-mist{animation:none}.now-playing .np-mode-stage{transition:none}}
/* bravais 无界拼贴：拼贴墙溶解成氛围底（磁贴格线+四角残格）+ 巨字歌词 */
.pack-bravais{background:#07090c}

.pack-bravais .np-pack-mosaic{display:block;position:absolute;inset:0;-webkit-mask-image:radial-gradient(ellipse 58% 52% at 50% 46%,transparent 34%,#000 88%);mask-image:radial-gradient(ellipse 58% 52% at 50% 46%,transparent 34%,#000 88%);}

/* ===== 五套播放架构（2026-12-11 用户反馈三套像/两套像后重做）=====
   区别不在装饰层：每套换空间骨架——分屏面板 / 亮雾墨字 / 中央格海报 /
   玻璃展柜卡 / 字砖墙。歌词模式池亦互斥（rhythm 保留曲风池，靠格框区分）。 */
.np-arch-slant-panel,.np-arch-rhythm-cell,.np-arch-free-card{display:none}

/* --- 斜切舞台：左 36% 斜切详情面板（封面+歌名），右区左对齐歌词列 --- */
.pack-slant .np-arch-slant-panel{display:flex;flex-direction:column;justify-content:center;position:absolute;left:0;top:0;width:37%;height:100%;padding:0 7% 0 5%;background:linear-gradient(105deg,rgba(6,8,12,.94),rgba(10,13,20,.88));clip-path:polygon(0 0,100% 0,84% 100%,0 100%);border-right:2px solid var(--cover-accent,#e879c6)}
.pack-slant .np-arch-slant-cover{width:min(24vw,42vh);height:min(24vw,42vh);object-fit:cover;clip-path:polygon(0 0,100% 0,92% 100%,0 100%);box-shadow:0 30px 80px rgba(0,0,0,.6)}
.pack-slant .np-arch-slant-title{margin-top:3.2vh;font-size:clamp(26px,3vw,44px);font-weight:800;line-height:1.15;color:#fff;transform:skewX(-6deg)}
.pack-slant .np-arch-slant-artist{margin-top:1vh;font-size:clamp(14px,1.3vw,19px);letter-spacing:.24em;color:rgba(240,244,242,.72)}
.pack-slant .np-arch-slant-album{margin-top:.6vh;font-size:12.5px;letter-spacing:.14em;color:rgba(240,244,242,.42)}
.pack-slant .np-pack-slant,.pack-slant .np-pack-stripes{display:none!important}
.pack-slant .np-mode-stage{left:41%;right:3%;width:auto;transform:none;padding:0}
.pack-slant .np-decor,.pack-slant .np-depth-far,.pack-slant .np-depth-near{display:none!important}
.pack-slant .np-anchor,.pack-slant .np-subline{left:41%;transform:none;text-align:left}
.pack-slant .np-backdrop-img{filter:blur(28px) saturate(.75) brightness(.42)!important}

/* --- 雾字跳动：亮雾底 + 深墨衬线字（全场唯一亮色舞台），歌词沉左下 --- */
.pack-misthand{background:linear-gradient(165deg,#e8eae6,#d7dbd6 55%,#c9cfc9)}
.pack-misthand .np-backdrop-img{filter:grayscale(.85) blur(28px) brightness(1.45) saturate(.35)!important;opacity:.5}
.pack-misthand .np-backdrop-scrim{background:linear-gradient(180deg,rgba(240,242,238,.55),rgba(226,230,224,.25) 45%,rgba(214,219,212,.8));box-shadow:none}
.pack-misthand .np-smoke{background:radial-gradient(ellipse at 40% 60%,rgba(255,255,255,.5),transparent 70%)}
.pack-misthand .np-decor,.pack-misthand .np-depth-far{display:none!important}
.pack-misthand .np-mode-stage{transform:none;padding:0 12vw 0 7vw}
.pack-misthand .np-classic{align-items:flex-start;justify-content:flex-end;text-align:left;padding:0 6vw 20vh 2vw}
.pack-misthand .np-classic-line,.pack-misthand .np-stage-line,.pack-misthand .np-arc-line,.pack-misthand .np-mistcol h2{color:#1c1e22!important;font-family:var(--font-serif);font-style:italic;text-shadow:0 2px 30px rgba(255,255,255,.65)}
.pack-misthand .np-classic-char,.pack-misthand .np-char,.pack-misthand .np-arc-char,.pack-misthand .np-mistcol-char{color:rgba(28,30,34,.42)!important;text-shadow:none!important}
.pack-misthand .np-classic-char.is-sung,.pack-misthand .np-char.is-sung,.pack-misthand .np-arc-char.is-sung,.pack-misthand .np-mistcol-char.is-sung{color:rgba(28,30,34,.78)!important}
.pack-misthand .np-classic-char.is-current,.pack-misthand .np-char.is-current,.pack-misthand .np-arc-char.is-current,.pack-misthand .np-mistcol-char.is-current{color:#101215!important}
.pack-misthand .cine-rgb::before,.pack-misthand .cine-rgb::after{display:none!important}
.pack-misthand .np-classic-side,.pack-misthand .np-anchor,.pack-misthand .np-subline{color:rgba(28,30,34,.5)!important}

.pack-misthand .np-pack-vertical{color:rgba(28,30,34,.45);text-shadow:none}
.pack-misthand .np-mistcol{align-items:flex-start}

/* --- 律动海报：中央格有界海报，格外拼贴墙压暗残留，巨字只在格内 --- */
.pack-rhythm .np-arch-rhythm-cell{display:block;position:absolute;left:15%;right:15%;top:9%;bottom:13%;border:2px solid var(--mood-accent,var(--cover-accent,#e879c6));box-shadow:0 0 0 3px rgba(0,0,0,.85),0 0 64px var(--cover-glow,rgba(232,121,198,.35)),inset 0 0 120px rgba(0,0,0,.45)}
.pack-rhythm .np-pack-mosaic{display:block;position:absolute;inset:0;background:repeating-linear-gradient(90deg,transparent 0 calc(12.5vw - 3px),rgba(0,0,0,.7) calc(12.5vw - 3px) 12.5vw),repeating-linear-gradient(0deg,transparent 0 calc(20vh - 3px),rgba(0,0,0,.7) calc(20vh - 3px) 20vh);-webkit-mask-image:radial-gradient(ellipse 46% 44% at 50% 47%,transparent 62%,#000 92%);mask-image:radial-gradient(ellipse 46% 44% at 50% 47%,transparent 62%,#000 92%);opacity:.9}
.pack-rhythm .np-mode-stage{left:17%;right:17%;top:11%;bottom:15%;width:auto;height:auto;transform:none;padding:0;overflow:hidden}
.pack-rhythm .np-decor{display:none!important}

/* --- 雾中展柜：中央玻璃展柜卡（封面在卡顶+歌词在卡内），两侧倾斜侧板+地光 --- */
.pack-free{background:radial-gradient(70% 55% at 50% 38%,#1a2029 0%,#07090d 70%)}
.pack-free .np-arch-free-card{display:flex;flex-direction:column;align-items:center;position:absolute;left:50%;top:7%;transform:translateX(-50%);width:min(46vw,620px);height:76%;border:1px solid rgba(255,255,255,.24);border-radius:22px;background:linear-gradient(165deg,rgba(255,255,255,.09),rgba(255,255,255,.02) 55%);box-shadow:0 44px 110px rgba(0,0,0,.65),inset 0 1px 0 rgba(255,255,255,.28);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px)}
.pack-free .np-arch-free-cover{width:118px;height:118px;margin-top:26px;border-radius:12px;object-fit:cover;box-shadow:0 18px 44px rgba(0,0,0,.55)}
.pack-free .np-arch-free-meta{margin-top:14px;font-size:13px;letter-spacing:.18em;color:rgba(240,244,242,.66)}
/* 居中不用 transform：入场动画 np-content-in 的 translateY 会盖掉
   translateX(-50%)，舞台整块偏右半个身位（2026-12-12 截图实测） */
.pack-free .np-mode-stage{left:calc(50% - min(21vw,280px));right:auto;top:34%;bottom:16%;width:min(42vw,560px);height:auto;transform:none;padding:0;overflow:hidden}
/* 圆环签名形态收进玻璃卡：默认 88vh 圆环在卡内被上下裁掉 */
.pack-free .np-ring-svg{width:min(46vh,38vw);height:min(46vh,38vw)}
.pack-free .np-ring-center{width:min(36vw,460px)}
.pack-free .np-ring-token.is-keyword{font-size:clamp(42px,8.5vh,72px)!important}
.pack-free .np-stage-line,.pack-free .np-classic-line{font-size:clamp(30px,4.6vh,54px)!important}
.pack-free .np-decor,.pack-free .np-depth-far{display:none!important}
.pack-free .np-backdrop-img{filter:blur(28px) saturate(.55) brightness(.3)!important;opacity:.4}

/* --- 无界拼贴：字砖墙——每字一块砖，格线贯穿全屏，无框无卡无面板 --- */
.pack-bravais .np-backdrop-img{filter:blur(6px) saturate(1.05) brightness(.5)!important;transform:scale(1.02);opacity:.75}
.pack-bravais .np-pack-mosaic{-webkit-mask-image:none;mask-image:none;opacity:1;background:repeating-linear-gradient(90deg,transparent 0 calc(10vw - 3px),rgba(0,0,0,.88) calc(10vw - 3px) 10vw),repeating-linear-gradient(0deg,transparent 0 calc(16.66vh - 3px),rgba(0,0,0,.88) calc(16.66vh - 3px) 16.66vh)}
.pack-bravais .np-mode-stage{transform:none;padding:0 5vw}
.pack-bravais .np-decor,.pack-bravais .np-depth-far,.pack-bravais .np-depth-near{display:none!important}
.pack-bravais .np-char,.pack-bravais .np-poster-char,.pack-bravais .np-immersive-token{display:inline-flex;align-items:center;justify-content:center;min-width:1.28em;min-height:1.28em;margin:.06em;background:rgba(4,6,9,.72);border:1px solid rgba(255,255,255,.16);box-shadow:inset 0 0 0 3px rgba(0,0,0,.6)}
.pack-bravais .np-char.is-current,.pack-bravais .np-poster-char.is-current{background:var(--cover-accent,#e879c6);color:#0a0c10!important}

/* 架构溢出修正：右区/格内/砖墙字号收进各自骨架 */
.pack-slant .np-mode-stage{top:16%;bottom:14%;overflow:hidden}
.pack-slant .np-diagonal-line,.pack-slant .np-tilt-row,.pack-slant .np-step{font-size:clamp(30px,6.2vh,58px)!important}
.pack-rhythm .np-stage-line,.pack-rhythm .np-classic-line{font-size:clamp(44px,min(15vh,calc(150vw / var(--units,10))),150px)!important}
.pack-bravais .np-poster-cols{justify-content:center;padding-right:6vw}
.pack-bravais .np-poster-char{font-size:clamp(40px,9vh,84px)!important}
.pack-bravais .np-stage-line{font-size:clamp(40px,min(14vh,calc(140vw / var(--units,10))),140px)!important}

/* ===== 三种播放页形态（2026-12-11 晚对三条参考逐帧重做） =====
   共性：播放时无封面无列表，封面只溶成全屏雾底，歌词是唯一主体，
   装饰层/点阵/面板全关，控件靠 chrome idle 淡出。 */
.now-playing.mode-walllist .np-pack-layer,.now-playing.mode-floatjoin .np-pack-layer,
.now-playing.mode-giantglow .np-pack-layer,.now-playing.mode-walllist .np-theme-layer,
.now-playing.mode-floatjoin .np-theme-layer,.now-playing.mode-giantglow .np-theme-layer,
.now-playing.mode-walllist .np-halftone,.now-playing.mode-floatjoin .np-halftone,
.now-playing.mode-giantglow .np-halftone,.now-playing.mode-walllist .np-decor,
.now-playing.mode-floatjoin .np-decor,.now-playing.mode-giantglow .np-decor,
.now-playing.mode-walllist .np-depth-far,.now-playing.mode-floatjoin .np-depth-far,
.now-playing.mode-giantglow .np-depth-far,.now-playing.mode-giantglow .np-subline,
.now-playing.mode-walllist .np-anchor,.now-playing.mode-floatjoin .np-anchor,
.now-playing.mode-walllist .np-subline,.now-playing.mode-floatjoin .np-subline,
.now-playing.mode-walllist .np-depth-near,.now-playing.mode-floatjoin .np-depth-near,.now-playing.mode-giantglow .np-depth-near,.now-playing.mode-walllist .np-leaving,
.now-playing.mode-floatjoin .np-leaving,.now-playing.mode-giantglow .np-leaving,
.now-playing.mode-walllist .np-curl,.now-playing.mode-floatjoin .np-curl,
.now-playing.mode-giantglow .np-curl{display:none!important}
.now-playing.mode-walllist .np-mode-stage,.now-playing.mode-floatjoin .np-mode-stage,
.now-playing.mode-giantglow .np-mode-stage{left:0;right:0;top:0;bottom:0;overflow:hidden}

/* 一 墨迹残影（fuyutsik/fume 参数）：浅雾底保留封面雾面亮斑，深墨衬线
   字重 600、行高 1.02、目标行高≈11.5%屏高；未唱 .07 近隐形、唱中 .985、
   已唱 .74 留痕；上一行以 ~55% 字号残影留在另一位置，不缩成小字。 */
.now-playing.mode-walllist .np-backdrop-img{filter:blur(70px) saturate(.85) brightness(1.28)}
.now-playing.mode-walllist .np-backdrop-scrim{background:radial-gradient(70% 60% at 32% 26%,rgba(244,242,248,.42),rgba(222,218,234,.30) 55%,rgba(196,190,216,.38));backdrop-filter:blur(18px)}
.np-ink{position:absolute;inset:0;color:#232038}
.np-ink-line{position:absolute;margin:0;font-family:var(--font-serif);line-height:1.02;
  font-size:clamp(40px,min(12.5vh,calc(92vw / var(--units,9))),124px);color:rgba(28,26,52,.94)}
.np-ink-char{display:inline-block;transition:opacity .28s ease-out}

.np-ink-char.is-current{opacity:.985;text-shadow:0 0 26px rgba(90,80,160,.35)}

.ink-v0 .np-ink-line{right:8vw;top:30vh;max-width:82vw;text-align:right}
.ink-v1 .np-ink-line{left:8vw;top:20vh;max-width:82vw}
.ink-v2 .np-ink-line{left:12vw;top:36vh;max-width:78vw;transform:rotate(-2deg)}
.ink-v3 .np-ink-line{right:9vw;top:22vh;max-width:78vw;text-align:right}
.np-ink-ghost{position:absolute;margin:0;font-family:var(--font-serif);font-weight:500;line-height:1.06;
  color:rgba(44,42,78,.42);max-width:70vw;white-space:nowrap;overflow:hidden}
.np-ink-ghost.is-g1{left:8vw;top:10vh;font-size:clamp(26px,6.5vh,64px)}
.ink-v1 .np-ink-ghost.is-g1{left:auto;right:8vw;top:auto;bottom:26vh;text-align:right}
.ink-v2 .np-ink-ghost.is-g1{top:12vh}
.ink-v3 .np-ink-ghost.is-g1{bottom:24vh;top:auto}
.np-ink-ghost.is-g2{right:9vw;top:7vh;font-size:clamp(18px,4vh,40px);opacity:.5}
.np-ink-foot{position:absolute;left:50%;bottom:11vh;transform:translateX(-50%);text-align:center;
  color:rgba(60,55,95,.55);font-size:clamp(14px,1.5vw,18px);line-height:1.65;letter-spacing:.06em}
.np-ink-foot p:last-child{filter:blur(1px);opacity:.7}
.np-ink-foot p{margin:0;white-space:nowrap}
.np-ink-foot .is-cur{color:rgba(38,34,72,.85);font-weight:600}

/* 二 字母漂浮拼合（7D7/lumiere 参数）：整行入场时字母从散布区飞回拼合
   （675–1275ms ease-in-out、逐字 stagger），拼好后静止；未唱灰蓝 .55、
   已唱薄荷发光、当前字放大 1.18。散布只发生在入场，不再唱到才飞。 */

.np-floatjoin{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6vh;padding:0 9vw;text-align:center}
.np-fj-aurora{position:absolute;left:50%;top:-6%;width:26vw;height:112%;transform:translateX(-50%) skewX(-4deg);
  background:linear-gradient(180deg,transparent,rgba(120,255,205,.13) 30%,rgba(90,220,190,.08) 62%,transparent);filter:blur(38px);animation:np-aurora 9s ease-in-out infinite alternate}
@keyframes np-aurora{from{opacity:.55;transform:translateX(-54%) skewX(-6deg)}to{opacity:1;transform:translateX(-46%) skewX(-2deg)}}
.np-fj-corner{position:absolute;width:26px;height:26px;border:1px solid rgba(190,255,230,.16)}
.np-fj-corner.is-tl{left:26px;top:26px;border-right:0;border-bottom:0}.np-fj-corner.is-tr{right:26px;top:26px;border-left:0;border-bottom:0}
.np-fj-corner.is-bl{left:26px;bottom:26px;border-right:0;border-top:0}.np-fj-corner.is-br{right:26px;bottom:26px;border-left:0;border-top:0}
.np-fj-hollow{position:absolute;margin:0;text-align:center;
  font-family:var(--font-serif);font-weight:600;line-height:1.1;
  -webkit-text-stroke:1px rgba(170,255,222,.045);white-space:nowrap;overflow:hidden;
  -webkit-mask-image:linear-gradient(90deg,transparent,#000 18%,#000 82%,transparent);mask-image:linear-gradient(90deg,transparent,#000 18%,#000 82%,transparent)}
.np-floatjoin h2{position:relative;margin:0;max-width:84vw;font-family:var(--font-serif);line-height:1.42;
  font-size:clamp(30px,min(8vh,calc(68vw / var(--units,10))),88px);color:#d9fff0}
.np-float-char{display:inline-block;vertical-align:baseline;margin:0 .015em;
  animation:np-fj-in .72s cubic-bezier(.45,0,.2,1) backwards;animation-delay:calc(var(--i,0)*22ms);
  transition:opacity .45s,color .4s,text-shadow .4s}
@keyframes np-fj-in{from{transform:translate(var(--fx),calc(var(--fy) + var(--base))) rotate(var(--fr)) scale(.72)}
  to{transform:translateY(var(--base)) rotate(0deg) scale(1)}}
.np-float-char.is-unsung{opacity:.5;color:rgba(176,205,220,.85);text-shadow:none}
.np-float-char.is-sung{opacity:.92;color:#c9ffe9;text-shadow:0 0 22px rgba(140,255,210,.5),0 0 5px rgba(220,255,240,.6)}
.np-float-char.is-current{opacity:1;color:#fff;scale:1.18;text-shadow:0 0 40px rgba(160,255,220,.9),0 0 10px #fff}
.np-floatjoin-next{position:relative;margin:0;font-family:var(--font-serif);}
@media (prefers-reduced-motion:reduce){.np-float-char,.np-ink-char,.np-fj-aurora{animation:none;transition:none}}

/* 三 巨字发光（友人A/sonnet type-impact 参数）：衬线巨字横贯、字号∝屏宽/字数、
   每行落位轮换（左/中/右），未唱 .16、已唱柔光、只有当前字强光+RGB 色散+虚线选框。 */
.now-playing.mode-giantglow .np-backdrop-img{filter:blur(95px) saturate(.95) brightness(.42) hue-rotate(14deg)}
.now-playing.mode-giantglow .np-backdrop-scrim{background:radial-gradient(80% 85% at 18% 88%,rgba(210,230,220,.16),transparent 46%),radial-gradient(90% 90% at 50% 40%,rgba(6,42,34,.40),rgba(2,16,13,.92) 80%)}
.np-giantglow{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;padding:0 3vw;overflow:hidden}
.gg-v0{align-items:flex-start;text-align:left;padding-left:5vw}.gg-v1{align-items:center;text-align:center}.gg-v2{align-items:flex-end;text-align:right}
.gg-v0{padding-bottom:14vh}.gg-v2{padding-top:12vh}

.np-giantglow h2{position:relative;margin:0;font-family:var(--font-serif);line-height:1.08;white-space:nowrap;
  font-size:clamp(44px,min(18vh,calc(90vw / var(--units,8))),184px);will-change:transform}
.np-gg-box{display:inline-block;border:1.5px dashed transparent;padding:.04em .06em;margin:0 .012em;transition:border-color .12s linear}
.np-gg-box.is-current{border-color:rgba(255,255,255,.75)}
.np-giant-char{display:inline-block;
  animation:np-gg-in .65s cubic-bezier(.16,1,.3,1) both;animation-delay:calc(var(--i,0)*45ms);
  transition:opacity .3s,color .3s,text-shadow .3s}
@keyframes np-gg-in{from{transform:scale(.86) translateY(.06em)}to{transform:scale(1) translateY(0)}}
.np-giant-char.is-sung{color:#f4fbf8;}
.np-giant-char.is-current{opacity:1;color:#fff;text-shadow:0 0 52px rgba(255,255,255,.9),0 0 14px #fff,4px 0 rgba(255,70,90,.75),-4px 0 rgba(70,200,255,.75)}
.np-giant-trans{position:absolute;bottom:11%;left:50%;transform:translateX(-50%);margin:0;font-size:clamp(15px,1.8vw,20px);letter-spacing:.08em;color:rgba(235,248,244,.55);white-space:nowrap}
/* 三套共性：进度收成底部中央小胶囊（参考宽 12–18%），不再横贯 */

/* ===== 2026-12-12 03:56 按 02:46 复核修正三套明暗/控件/字体 =====
   参考未唱字可读、已唱才上色差；胶囊常驻；运镜只留巨字（脚本侧已关另两套）。 */
.np-ink-line{font-weight:700;letter-spacing:.01em}
.np-ink-char.is-unsung{opacity:.45;color:rgba(96,88,140,.9)}
.np-ink-char.is-sung{opacity:.8}
/* ===== p1 墨迹残影随封面变色（2026-12-13 用户：p1 根据背景变颜色；
   2026-12-14 PC 先行）此前雾底/墨字/残影全是写死的紫调，换什么
   封面都一层紫。改吃宿主已下发的封面色板 token（useCoverColor
   900ms 插值，切歌平滑溶接）：雾底取 fog 浅雾、墨字取 deep 深底
   压黑保对比、未唱/残影同色系降透、当前字辉光取 accent。
   形态/排版/字号不动，只换颜色来源。 */
/* pack-slant 旧规则带 !important 且 hue-rotate(16deg)，会盖掉上面这条，
   故同级补一条 !important 去掉硬拧色（2026-12-14 核查发现） */
.now-playing.pack-slant.mode-walllist .np-backdrop-img{filter:blur(70px) saturate(.8) brightness(1.22)!important}
.now-playing.mode-walllist .np-backdrop-img{filter:blur(70px) saturate(.8) brightness(1.22)}
.now-playing.mode-walllist .np-backdrop-scrim{
  background:radial-gradient(70% 60% at 32% 26%,
    color-mix(in srgb,var(--cover-fog,#dcd8ea) 52%,rgba(255,255,255,.34)),
    color-mix(in srgb,var(--cover-fog,#dcd8ea) 38%,transparent) 55%,
    color-mix(in srgb,var(--cover-fog,#dcd8ea) 46%,transparent));
  backdrop-filter:blur(18px)}
.np-ink{color:color-mix(in srgb,var(--cover-deep,#232038) 82%,#000)}
.np-ink-line{color:color-mix(in srgb,var(--cover-deep,#1c1a34) 88%,#000)}
.np-ink-char.is-unsung{color:color-mix(in srgb,var(--cover-deep,#60588c) 62%,transparent)}
.np-ink-char.is-current{text-shadow:0 0 26px var(--cover-glow,rgba(90,80,160,.35))}
.np-ink-ghost{color:color-mix(in srgb,var(--cover-deep,#2c2a4e) 44%,transparent)}
.np-ink-foot{color:color-mix(in srgb,var(--cover-deep,#3c375f) 56%,transparent)}
.np-ink-foot .is-cur{color:color-mix(in srgb,var(--cover-deep,#262248) 86%,transparent)}
.np-floatjoin h2{font-style:italic;font-weight:600}
.now-playing.mode-floatjoin .np-backdrop-img{filter:blur(100px) saturate(.7) brightness(.34) hue-rotate(18deg)}
.now-playing.mode-floatjoin .np-backdrop-scrim{background:radial-gradient(70% 85% at 50% 42%,rgba(10,38,32,.22),rgba(2,10,9,.93) 80%)}
.np-fj-hollow{left:auto;right:4.5vw;top:16%;transform:none;width:auto;max-height:52vh;writing-mode:vertical-rl;
  font-size:clamp(18px,3vh,30px);letter-spacing:.28em;color:rgba(170,255,222,.34);-webkit-text-stroke:0;
  -webkit-mask-image:linear-gradient(180deg,transparent,#000 16%,#000 84%,transparent);mask-image:linear-gradient(180deg,transparent,#000 16%,#000 84%,transparent)}
.np-floatjoin-next{font-size:clamp(20px,3.3vh,34px);color:rgba(190,220,230,.48);filter:none;letter-spacing:.04em}
/* ===== p2 字母漂浮随封面变色（2026-12-13 用户：p2 还是很奇怪须重调；
   2026-12-14 PC 先行）此前极光/已唱辉光/竖排残字全是写死薄荷绿，
   背景还 hue-rotate(18deg) 硬往绿里拧——换什么封面都一层绿，
   与封面氛围脱节。改吃封面色板 token：深底 scrim 取 deep、
   极光与已唱辉光取 accent/glow、未唱与下一行取 fog 降透、
   当前字保持近白只换光晕色。散布拼合形态/字号/时序不动。 */
.now-playing.mode-floatjoin .np-backdrop-img{filter:blur(100px) saturate(.72) brightness(.36)}
.now-playing.mode-floatjoin .np-backdrop-scrim{background:radial-gradient(70% 85% at 50% 42%,
  color-mix(in srgb,var(--cover-deep,#0a2620) 34%,transparent),
  color-mix(in srgb,var(--cover-deep,#020a09) 88%,#000) 80%)}
.np-fj-aurora{background:linear-gradient(180deg,transparent,
  color-mix(in srgb,var(--cover-accent,#78ffcd) 20%,transparent) 30%,
  color-mix(in srgb,var(--cover-glow,#5adcbe) 13%,transparent) 62%,transparent)}
.np-fj-corner{border-color:color-mix(in srgb,var(--cover-glow,#beffe6) 20%,transparent)}
.np-fj-hollow{color:color-mix(in srgb,var(--cover-glow,#aaffde) 36%,transparent)}
.np-floatjoin h2{color:var(--cover-ink,#eafff6)}
.np-float-char.is-unsung{color:color-mix(in srgb,var(--cover-fog,#b0cddc) 82%,transparent)}
.np-float-char.is-sung{color:color-mix(in srgb,var(--cover-glow,#c9ffe9) 72%,#fff);
  text-shadow:0 0 22px color-mix(in srgb,var(--cover-accent,#8cffD2) 55%,transparent),0 0 5px color-mix(in srgb,var(--cover-glow,#dcfff0) 65%,transparent)}
.np-float-char.is-current{text-shadow:0 0 40px color-mix(in srgb,var(--cover-accent,#a0ffdc) 85%,transparent),0 0 10px #fff}
.np-floatjoin-next{color:color-mix(in srgb,var(--cover-fog,#bedce6) 52%,transparent)}
/* ===== 巨字发光随封面变色（2026-12-14 PC 先行）手动循环可达的遗留
   模式此前背景 hue-rotate(14deg) 硬往青绿拧、scrim/网格/圆环全是
   写死青绿，换什么封面都一层绿。与 p1/p2 同法改吃封面色板 token：
   深底 scrim 取 deep、左下雾光与装饰线取 fog/glow 降透；巨字近白
   与 RGB 色散是本模式身份，保持不动。形态/字号/时序不动。 */
/* pack/theme 层 backdrop filter 带 !important（slant 还带 hue-rotate），
   不补同级 !important 本模式的深雾底图永远不生效（截图核查发现） */
.now-playing.mode-giantglow .np-backdrop-img{filter:blur(95px) saturate(.95) brightness(.42)!important}
.now-playing.mode-giantglow .np-backdrop-scrim{background:radial-gradient(80% 85% at 18% 88%,color-mix(in srgb,var(--cover-fog,#d2e6dc) 16%,transparent),transparent 46%),radial-gradient(90% 90% at 50% 40%,color-mix(in srgb,var(--cover-deep,#062a22) 40%,transparent),color-mix(in srgb,var(--cover-deep,#02100d) 92%,#000) 80%)}
.np-giant-trans{color:color-mix(in srgb,var(--cover-fog,#ebf8f4) 55%,transparent)}
.np-giantglow::before{content:'';position:absolute;inset:0;pointer-events:none;opacity:.5;
  background:linear-gradient(rgba(200,230,220,.05) 1px,transparent 1px),linear-gradient(90deg,rgba(200,230,220,.05) 1px,transparent 1px);
  background-size:9vw 9vw;mask-image:radial-gradient(75% 70% at 50% 45%,#000 30%,transparent 82%)}
.np-giantglow::after{content:'';position:absolute;right:9vw;top:14vh;width:17vh;height:17vh;border:1px solid rgba(210,240,230,.16);
  border-radius:50%;pointer-events:none}
.np-gg-diamond{display:block;position:absolute;left:7vw;bottom:19vh;width:11vh;height:11vh;
  border:1.5px dashed rgba(220,245,238,.28);transform:rotate(45deg);pointer-events:none}
.np-giantglow h2{font-weight:600;letter-spacing:0}
.np-giant-char{opacity:.84;color:rgba(240,248,246,.96);text-shadow:0 0 22px rgba(255,255,255,.38)}
.np-giant-char.is-sung{opacity:.97;text-shadow:0 0 26px rgba(255,255,255,.5),3px 0 rgba(255,70,90,.55),-3px 0 rgba(70,200,255,.55)}
.np-giantglow::before{background:linear-gradient(color-mix(in srgb,var(--cover-fog,#c8e6dc) 5%,transparent) 1px,transparent 1px),linear-gradient(90deg,color-mix(in srgb,var(--cover-fog,#c8e6dc) 5%,transparent) 1px,transparent 1px)}
.np-giantglow::after{border-color:color-mix(in srgb,var(--cover-glow,#d2f0e6) 16%,transparent)}
.np-gg-diamond{border-color:color-mix(in srgb,var(--cover-glow,#dcf5ee) 28%,transparent)}

.np-mode-stage:has(.np-interlude) .np-ink-line,.np-mode-stage:has(.np-interlude) .np-floatjoin h2,.np-mode-stage:has(.np-interlude) .np-giantglow h2{opacity:.22;filter:blur(2px);transition:opacity .8s,filter .8s}
.np-interlude{position:absolute;left:50%;top:62%;transform:translateX(-50%);display:flex;gap:14px;pointer-events:none;z-index:5}
.np-interlude i{width:7px;height:7px;border-radius:50%;background:rgba(230,245,240,.75);animation:np-interlude-breath 1.8s ease-in-out infinite}
.np-interlude i:nth-child(2){animation-delay:.3s}.np-interlude i:nth-child(3){animation-delay:.6s}
@keyframes np-interlude-breath{0%,100%{opacity:.18;transform:scale(.8)}50%{opacity:.85;transform:scale(1.25)}}
@media (prefers-reduced-motion:reduce){.np-interlude i{animation:none;opacity:.5}}

/* ===== 第三套 对角手写 / 第四套 运镜海报（2026-12-12 用户指定参考，clean-room）===== */
.now-playing.mode-brushdiag .np-pack-layer,.now-playing.mode-camspace .np-pack-layer,
.now-playing.mode-brushdiag .np-theme-layer,.now-playing.mode-camspace .np-theme-layer,
.now-playing.mode-brushdiag .np-halftone,.now-playing.mode-camspace .np-halftone,
.now-playing.mode-brushdiag .np-decor,.now-playing.mode-camspace .np-decor,
.now-playing.mode-brushdiag .np-depth-far,.now-playing.mode-camspace .np-depth-far,
.now-playing.mode-brushdiag .np-depth-near,.now-playing.mode-camspace .np-depth-near,
.now-playing.mode-brushdiag .np-anchor,.now-playing.mode-camspace .np-anchor,
.now-playing.mode-brushdiag .np-subline,.now-playing.mode-camspace .np-subline,
.now-playing.mode-brushdiag .np-leaving,.now-playing.mode-camspace .np-leaving,
.now-playing.mode-brushdiag .np-curl,.now-playing.mode-camspace .np-curl{display:none!important}
.now-playing.mode-brushdiag .np-mode-stage,.now-playing.mode-camspace .np-mode-stage{left:0;right:0;top:0;bottom:0;width:auto;height:auto;padding:0;transform:none;overflow:hidden}

/* --- 对角手写：全幅模糊封面亮上暗下，光斑水珠慢漂 --- */
.now-playing.mode-brushdiag{background:linear-gradient(180deg,#dfe6ee,#8d99ac 58%,#2c3342)}
.now-playing.mode-brushdiag .np-backdrop-img{filter:blur(42px) saturate(.92) brightness(1.22) hue-rotate(-8deg);opacity:.96;animation:np-brush-bg 18s ease-in-out infinite alternate}
@keyframes np-brush-bg{from{transform:scale(1.04) translate(-.7%,-.5%)}to{transform:scale(1.1) translate(.8%,.7%)}}
.now-playing.mode-brushdiag .np-backdrop-scrim{background:linear-gradient(180deg,rgba(246,248,252,.34),rgba(220,228,240,.10) 34%,rgba(24,30,44,.34) 78%,rgba(10,14,24,.62))}
.np-brush{position:absolute;inset:0;color:#141c30}

@keyframes np-brush-drift{from{transform:translate3d(-1.2%,-.8%,0)}to{transform:translate3d(1.4%,1.1%,0)}}

/* 雾面玻璃：雾气云层+水珠雨点+柔光斑，字是抹开雾面露出的湿痕 */

@keyframes np-fog-drift{from{transform:translate3d(-.8%,-.5%,0)}to{transform:translate3d(1%,.8%,0)}}
@property --wipe{syntax:'<number>';inherits:false;initial-value:0}

/* 未唱：雾还没抹开，只透一点字影，柔和待写 */

/* 唱到：手指在雾面上一笔笔划开——柔边遮罩沿书写方向（左上→右下）
   渐进揭示，揭示边缘湿润化开（::after 白色湿边高光带随抹开前锋走），
   不是整字硬显；0.95s 连续缓动，写完与已唱态无缝衔接 */

@keyframes np-fog-write{
  0%{--wipe:0;opacity:.16;filter:blur(3.2px)}
  55%{opacity:.82;filter:blur(1.4px)}
  100%{--wipe:1;opacity:1;filter:blur(.35px)}}
@keyframes np-fog-edge{0%{opacity:0}25%{opacity:.75}80%{opacity:.5}100%{opacity:0}}
/* 已唱：湿痕留存半透明融进雾面，边缘水珠晕开、透出背景亮部 */

/* 字上再罩一层薄雾：字迹与背景互相化开，不像贴上去的实色字 */

@keyframes np-fog-return{from{opacity:.82;filter:blur(.5px);transform:translateY(0)}to{opacity:.13;filter:blur(5px);transform:translateY(7px)}}
.np-brush-card{position:absolute;right:1.6vw;top:36vh;width:10.5vw;min-width:118px;padding:9px 9px 11px;
  border-radius:12px;background:rgba(16,22,36,.58);border:1px solid rgba(255,255,255,.22);
  box-shadow:0 24px 60px rgba(16,24,44,.4);backdrop-filter:blur(14px);
  animation:np-brush-card-in .8s cubic-bezier(.22,1,.36,1) .9s backwards}
@keyframes np-brush-card-in{from{opacity:0;transform:translateX(26px)}to{opacity:1;transform:none}}
.np-brush-card-cover{width:100%;aspect-ratio:1;object-fit:cover;border-radius:9px;display:block}
.np-brush-card-title{margin:9px 2px 0;font-size:13px;font-weight:700;color:#f2f5fa;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.np-brush-card-artist{margin:2px 2px 0;font-size:11px;color:rgba(226,234,246,.66);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.np-brush-card-icons{margin:8px 2px 0;display:flex;gap:14px;font-size:13px;color:rgba(226,234,246,.7)}
.np-brush-card-icons button,.np-cam-card-icons button{appearance:none;background:none;border:0;padding:2px;margin:-2px;font:inherit;color:inherit;cursor:pointer;line-height:1}
.np-brush-sub{position:absolute;left:50%;bottom:9.5vh;transform:translateX(-50%);text-align:center;pointer-events:none}
.np-brush-sub p{margin:0;white-space:nowrap;color:rgba(238,243,250,.72);font-size:13px;letter-spacing:.08em;text-shadow:0 2px 14px rgba(8,12,24,.7)}
.np-brush-sub p.is-cur{font-size:15.5px;font-weight:600;color:rgba(248,250,253,.94);margin-bottom:3px}

/* --- 运镜海报：2.5D 世界 + 四层视差 --- */
.now-playing.mode-camspace{background:color-mix(in srgb,var(--cover-deep,#030507) 45%,#000)}
.now-playing.mode-camspace .np-backdrop-img{filter:blur(90px) saturate(1.05) brightness(.36);opacity:.97;transform:scale(1.35)}
.now-playing.mode-camspace .np-backdrop-scrim{background:radial-gradient(82% 78% at 50% 44%,color-mix(in srgb,color-mix(in srgb,var(--cover-deep,#04080e) 55%,#000) 18%,transparent),color-mix(in srgb,color-mix(in srgb,var(--cover-deep,#020509) 65%,#000) 88%,transparent) 86%)}
.np-camspace{position:absolute;inset:0;overflow:hidden;color:#fff}

@keyframes np-cam-spin{to{transform:rotate(360deg)}}

/* 逐字错落浮现：上浮+去模糊，translate 独立属性不与漂移 transform 打架 */
@keyframes np-cam-in{from{opacity:0;translate:0 .38em;filter:blur(7px)}to{opacity:1;translate:0 0;filter:blur(0)}}
/* 海报混排：关键词巨字实心发光，陪衬组描边空心/半透 */

@keyframes np-cam-drift{from{transform:translateY(-.028em) rotate(-1.1deg)}to{transform:translateY(.032em) rotate(1.2deg)}}

.is-off-1,.is-off1{opacity:.92}

@keyframes np-cam-band{from{transform:rotate(-13deg) translateY(-9vh)}to{transform:rotate(-9deg) translateY(34vh)}}

.np-cam-next{position:absolute;left:50%;bottom:9.5vh;transform:translateX(-50%);z-index:4;text-align:center;pointer-events:none}
.np-cam-next p{margin:0;white-space:nowrap;font-size:13px;letter-spacing:.1em;color:rgba(225,238,246,.55);text-shadow:0 2px 14px rgba(0,0,0,.8)}
.np-cam-next p:first-child{font-size:14.5px;color:rgba(240,248,252,.78);margin-bottom:3px}

/* 右下悬浮小封面卡：方形封面+图标行+歌名歌手+X 收回 */
.np-cam-card{position:absolute;right:2vw;bottom:11vh;z-index:5;width:11vw;min-width:132px;
  padding:10px 10px 12px;border-radius:14px;pointer-events:auto;
  background:color-mix(in srgb,color-mix(in srgb,var(--cover-deep,#080c12) 60%,#000) 62%,transparent);border:1px solid color-mix(in srgb,var(--cover-accent,#fff) 26%,rgba(255,255,255,.10));
  box-shadow:0 24px 60px rgba(0,0,0,.55);backdrop-filter:blur(16px);
  animation:np-brush-card-in .8s cubic-bezier(.22,1,.36,1) .7s backwards}
.np-cam-card-cover{width:100%;aspect-ratio:1;object-fit:cover;border-radius:9px;display:block}
.np-cam-card-x{position:absolute;right:6px;top:6px;z-index:2;width:24px;height:24px;border:none;border-radius:50%;
  background:color-mix(in srgb,color-mix(in srgb,var(--cover-deep,#06090d) 60%,#000) 55%,transparent);color:rgba(244,246,245,.9);font-size:15px;line-height:1;cursor:pointer}
.np-cam-card-x:hover{background:color-mix(in srgb,color-mix(in srgb,var(--cover-deep,#06090d) 60%,#000) 85%,transparent);color:#fff}
.np-cam-card-icons{margin:8px 2px 0;display:flex;gap:14px;font-size:13px;color:rgba(244,246,245,.66)}
.np-cam-card-title{margin:7px 2px 0;font-size:13.5px;font-weight:700;color:#f6f8f7;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.np-cam-card-artist{margin:2px 2px 0;font-size:11.5px;color:rgba(244,246,245,.6);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.np-cam-next .is-prev{opacity:.62}
.np-cam-seg{display:block;width:240px;height:3px;margin:9px auto 0;border-radius:2px;overflow:hidden;
  background:repeating-linear-gradient(90deg,rgba(255,255,255,.22) 0 14px,transparent 14px 18px)}
.np-cam-seg i{display:block;height:100%;
  background:repeating-linear-gradient(90deg,rgba(255,255,255,.92) 0 14px,transparent 14px 18px);
  transition:width .4s linear}
@media (prefers-reduced-motion:reduce){}
/* ===== 雾面玻璃 v5：深夜紫蓝雾面，旧 CSS 雾/字退役 =====
   v11 色板（2026-12-14 PC 同步）：fog 压暗到 L0.68 不再作字色，
   小卡/字幕字色改用暖白 ink（L0.93）保对比度，其余屏不受影响 */
.np-brush.np-fogglass{background:var(--cover-deep,#23265a);transition:background-color .9s ease}
.np-fogglass .np-brush-card{background:color-mix(in srgb,var(--cover-deep,#101624) 58%,transparent);
  border-color:color-mix(in srgb,var(--cover-accent,#fff) 42%,transparent);
  box-shadow:0 20px 48px color-mix(in srgb,var(--cover-deep,#000) 55%,transparent),0 0 34px color-mix(in srgb,var(--cover-accent,#fff) 18%,transparent);
  transition:background-color .9s ease,border-color .9s ease,box-shadow .9s ease}
.np-fogglass .np-brush-card-artist{color:color-mix(in srgb,var(--cover-ink,#e2eaf6) 72%,transparent)}
.np-fogglass .np-brush-card-icons{color:color-mix(in srgb,var(--cover-ink,#e2eaf6) 78%,transparent)}
.np-fogglass .np-brush-sub p{color:color-mix(in srgb,var(--cover-ink,#eef3fa) 82%,transparent);
  text-shadow:0 2px 14px color-mix(in srgb,var(--cover-deep,#080c18) 72%,transparent);transition:color .9s ease}
/* 运镜 v2 做减法：封面卡/字幕退后，不与字簇抢戏 */
.np-camspace .np-cam-card{width:8.6vw;min-width:104px;opacity:.84;transform:scale(.94);transform-origin:bottom right}
.np-camspace .np-cam-next{opacity:.52}
.np-camspace .np-cam-next p{font-size:12px}
.np-camspace .np-cam-next p:first-child{font-size:13px}
.np-fogglass .np-brush-card{z-index:3}
.np-fogglass .np-brush-sub{z-index:3}
/* chrome-idle（App.vue app-shell）/ is-idle：brush/cam 封面卡一并隐退，
   与移动端 .app.chrome-idle .brush-card/.cam-card 同口径（真隐藏不挡点击） */
.now-playing .np-brush-card,.now-playing .np-cam-card{
  transition:opacity 620ms var(--ease-soft),transform 620ms var(--ease-soft),visibility 0s linear 0s}
.chrome-idle .np-brush-card,.chrome-idle .np-cam-card,
.now-playing.is-idle .np-brush-card,.now-playing.is-idle .np-cam-card{
  opacity:0!important;visibility:hidden!important;pointer-events:none!important;
  transform:translateX(10px);
  transition:opacity 620ms var(--ease-soft),transform 620ms var(--ease-soft),visibility 0s linear 620ms}
</style>

