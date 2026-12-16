<script setup lang="ts">
/**
 * 主页空间（新 UI 系统，clean-room）：中央一张大卡 + 侧卡半露 + 大量留白，
 * 背景是封面取色流体（FluidBackground），画面上只有一个主角。
 * 点击语义写死：卡 = 聚焦（滑入中央，不播放）；大卡右下圆播放钮 = 播放/暂停；
 * 大卡上的展开钮 / 底部胶囊歌名 = 进播放页；Esc 逐层退（App 层栈统一处理）。
 * Mineradio 式手势：drag 阈值 6px（超过才算拖、松手不触发点击），
 * 左右窄 peek 热区 hover 才浮出切换钮，常驻侧卡退后、hover 浮起。
 * 四套风格包是四种真不同的空间逻辑（clean-room，学 Folia 的
 * Grid 中央卡/Bravais 磁贴墙/Lattice 队列墙/集合轮播与 Mineradio 舞台优先）：
 * slant=左斜切详情面板（大封面+编号曲目列）+右 3D 倾斜专辑墙；
 * misthand=右大卡+左侧竖排艺人+纵向雾中卡列；
 * rhythm=律动海报 Folia 三态：整面规则等大拼贴墙出血+中央格膨胀小播放器（格内歌词三行）；
 * free=CoverFlow 弧形纵深+倒影展柜；
 * bravais=无界拼贴：整面不等大磁贴墙+中央格膨胀成小播放器（学 Folia Bravais 结构，clean-room）。
 * 卡位全部用 transform 编码，切包时五张卡从一套空间滑到另一套；
 * 点击语义与三处控件全包锁死不变。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { usePlaylistsStore } from '../stores/playlists'
import { usePlayerStore } from '../stores/player'
import { useSettingsStore } from '../stores/settings'
import { useUiStore } from '../stores/ui'
import { useTrackLyrics, activeLineIndex, lineProgressAt } from '../composables/useLyrics'
import { stageCharsOf } from '../lyricsModes'
import { inferGenreMood } from '../genreMood'
import { useCoverColor } from '../composables/useCoverColor'
import { formatMs } from '../utils/time'
import type { Track } from '../../shared/ipc'
import AppIcon from './AppIcon.vue'
import CoverImg from './CoverImg.vue'
import ParticleTerrain from './ParticleTerrain.vue'

const props = defineProps<{ suspended?: boolean }>()
const emit = defineEmits<{ 'open-now-playing': [] }>()

const playlistsStore = usePlaylistsStore()
const playerStore = usePlayerStore()
const settingsStore = useSettingsStore()
const uiStore = useUiStore()

const tracks = computed<Track[]>(() => playlistsStore.selected?.tracks ?? [])
const focusIndex = ref(0)
const focusedTrack = computed<Track | null>(() => tracks.value[focusIndex.value] ?? null)
const currentTrack = computed(() => playerStore.currentTrack)
const isFocusedCurrent = computed(
  () => !!focusedTrack.value && focusedTrack.value.id === currentTrack.value?.id,
)
const previewing = computed(
  () => !!currentTrack.value && !!focusedTrack.value && !isFocusedCurrent.value,
)
watch(previewing, (v) => { uiStore.homePreviewing = v }, { immediate: true })
onBeforeUnmount(() => { uiStore.homePreviewing = false })

/* 流体背景取色源 = 焦点曲（换焦点即 crossfade，不黑闪） */
watch(focusedTrack, (t) => {
  uiStore.ambientCoverUrl = t?.coverUrl ?? ''
  uiStore.ambientTitle = t?.title ?? ''
}, { immediate: true })

const coverColor = useCoverColor(() => focusedTrack.value?.coverUrl)

/* 焦点曲歌词（大卡下方一行 / rhythm 中央格三行共用） */
const lyrics = useTrackLyrics(() => focusedTrack.value?.id)
/* 焦点曲曲风氛围（genreMood）：rhythm 中央格描边第二色/歌词字重随曲风微调，
   带歌词推断会进会话缓存，进播放页选形态时复用同一结论 */
const focusedMood = computed(() =>
  focusedTrack.value
    ? inferGenreMood({
        ...focusedTrack.value,
        lyricsText: lyrics.displayLines.value.slice(0, 14).map((l) => l.text).join(' ') || undefined,
      })
    : null,
)
const stageStyle = computed<Record<string, string>>(() => ({
  '--cover-accent': coverColor.value.hex,
  '--cover-glow': coverColor.value.glow,
  '--cover-soft': coverColor.value.soft,
  '--cover-deep': coverColor.value.deep,
  '--cover-fog': coverColor.value.fog,
  '--cover-ink': coverColor.value.ink,
  '--mood-accent': focusedMood.value?.accent ?? coverColor.value.hex,
  '--mood-weight': String(focusedMood.value?.fontWeight ?? 700),
}))
const lyricLine = computed(() => {
  if (!isFocusedCurrent.value) return ''
  const lines = lyrics.displayLines.value
  const idx = activeLineIndex(lines, playerStore.positionMs)
  return idx >= 0 ? (lines[idx]?.text ?? '') : ''
})

/* rhythm 中央格歌词三行：正在播放时上一行淡/当前行逐字点亮/下一行淡；
   只是聚焦预览时展示开头三行作预览（当前行不点亮，不冒充播放进度） */
const focusLyricLines = computed(() => {
  const lines = lyrics.displayLines.value
  if (lines.length === 0) return null
  if (isFocusedCurrent.value) {
    const active = activeLineIndex(lines, playerStore.positionMs)
    const idx = Math.min(Math.max(active, 0), lines.length - 1)
    return {
      prev: lines[idx - 1]?.text ?? '',
      cur: lines[idx]?.text ?? '',
      next: lines[idx + 1]?.text ?? '',
      progress: lineProgressAt(lines, active, playerStore.positionMs, focusedTrack.value?.durationMs ?? 0),
    }
  }
  return {
    prev: lines[0]?.text ?? '',
    cur: lines[1]?.text ?? lines[0]!.text,
    next: lines[2]?.text ?? '',
    progress: 0,
  }
})
const focusLyricChars = computed(() =>
  stageCharsOf(focusLyricLines.value?.cur ?? '', focusLyricLines.value?.progress ?? 0),
)

/* ===== 陈列：中央大卡 + ±1/±2 侧卡半露（循环取卡，少歌不重复） ===== */
interface Slot { track: Track; index: number; offset: number }
const slots = computed<Slot[]>(() => {
  const list = tracks.value
  const n = list.length
  if (n === 0) return []
  const out: Slot[] = []
  const seen = new Set<number>()
  for (const offset of [-2, -1, 0, 1, 2]) {
    const index = ((focusIndex.value + offset) % n + n) % n
    if (seen.has(index)) continue
    seen.add(index)
    out.push({ track: list[index]!, index, offset })
  }
  return out
})

function setFocus(index: number) {
  const n = tracks.value.length
  if (n === 0) return
  focusIndex.value = ((index % n) + n) % n
}
function stepFocus(delta: number) { setFocus(focusIndex.value + delta) }

/* ===== rhythm 律动海报：Folia 经典三态（clean-room 借鉴形态）=====
   整面规则等大拼贴墙（7 列 × 5 行、直角、3px 黑缝、出血裁切）+
   中央焦点格原地膨胀成大方格小播放器。排布与 bravais 不等大磁贴
   明显区别：rhythm 是规则网格 + 大中央格，bravais 是不等大磁贴。
   墙格绝对映射（换焦点墙不重排，FLIP 才有出发点）；点小格=聚焦且
   中央格从被点位置 FLIP 膨胀（复用 bravais 的 FLIP 逻辑），
   双击=播放进舞台；拖墙/滚轮/方向键换焦点沿用现有语义。 */
const isRhythm = computed(() => uiStore.stylePackId === 'rhythm')
const isBravais = computed(() => uiStore.stylePackId === 'bravais')
/** 两套墙形态（rhythm 规则墙 / bravais 磁贴墙）共用求解、拖墙与点击语义 */
const isWallPack = computed(() => isBravais.value || isRhythm.value)

/* ===== 主页封面墙网格求解（2026-12-12 用户指错位后重做）=====
 * 对照吃发霉的面包 folia 前 26 秒：点哪张哪张边移边长大到中央大卡，
 * 邻居被挤开让位、旧大卡缩小挤到外围、落定严丝合缝。
 * 旧实现给每格任意 transform 外推，终态必然重叠/黑缝/错位。
 * 新求解：中央大卡占确定的整格区域（hole，3×3 格），每张封面被
 * 分配到确定的格位（assigned col/row/span），占用格集合保证两两
 * 不重叠；贪心按离 hole 距离处理（近的先占位、远的被链式挤开，
 * 最外圈挤出墙外），bravais 不等大磁贴允许跨度变形（2×2↔1×1 等）
 * 并有修复遍补齐未覆盖格——终态整墙严丝合缝、缝隙统一 3px。
 * 动画只是 transform 从旧格位滑到新格位（850ms 轻弹簧+距离 stagger），
 * 中途可重叠，落定必对齐网格。拖墙自由平移停住保留；点击时镜头
 * 把 hole 推到画面中央（pan 动画），再点中央卡黑场展开。 */
interface WallTile { key: number; index: number; track: Track; col: number; row: number; c: number; r: number }
interface WallGeom { cols: number; rows: number; left: number; top: number; w: number; h: number; holeC: number; holeR: number; morph: boolean }
const WALL_GEOM: Record<string, WallGeom> = {
  // 2026-12-12 用户：封面太密 → 格子放大、密度降约 1/4-1/3。
  // rhythm cell 11.33vw × 14vh（原 8.5×12），hole 3×3 = 34vw × 42vh
  rhythm: { cols: 15, rows: 11, left: -45, top: -32, w: 170, h: 154, holeC: 3, holeR: 3, morph: false },
  // bravais cell 12vw × 16.33vh（原 10×14），hole 3×2 = 36vw × 32.7vh
  bravais: { cols: 20, rows: 12, left: -64, top: -37, w: 240, h: 196, holeC: 3, holeR: 2, morph: true },
}
const wallGeom = computed<WallGeom>(() => WALL_GEOM[isBravais.value ? 'bravais' : 'rhythm']!)
const cellW = computed(() => wallGeom.value.w / wallGeom.value.cols)
const cellH = computed(() => wallGeom.value.h / wallGeom.value.rows)

const rhythmTiles = computed<WallTile[]>(() => {
  const list = tracks.value
  if (list.length === 0) return []
  const { cols, rows } = WALL_GEOM.rhythm!
  return Array.from({ length: cols * rows }, (_, i) => {
    const index = (i + Math.floor(i / cols) * 3) % list.length
    return { key: i, index, track: list[index]!, col: i % cols, row: Math.floor(i / cols), c: 1, r: 1 }
  })
})
/* 10×6 固定铺砖（离线算好的严丝合缝排布）：[列,行,跨列,跨行] */
const BRAVAIS_LAYOUT: Array<[number, number, number, number]> = [
  [1,1,2,1],[3,1,1,1],[4,1,1,2],[5,1,1,1],[6,1,1,1],[7,1,2,1],[9,1,1,1],
  [10,1,1,2],[1,2,1,1],[2,2,2,2],[5,2,1,2],[6,2,1,1],[7,2,2,2],[9,2,1,2],
  [1,3,1,2],[4,3,1,2],[6,3,1,1],[10,3,1,1],[2,4,2,2],[5,4,2,1],[7,4,1,2],
  [8,4,1,1],[9,4,1,1],[10,4,1,1],[1,5,1,1],[4,5,2,1],[6,5,1,2],[8,5,1,1],
  [9,5,2,2],[1,6,1,1],[2,6,1,1],[3,6,1,1],[4,6,2,1],[7,6,1,1],[8,6,1,1],
]
const bravaisTiles = computed<WallTile[]>(() => {
  const list = tracks.value
  if (list.length === 0) return []
  const out: WallTile[] = []
  for (const oy of [0, 6]) for (const ox of [0, 10])
    BRAVAIS_LAYOUT.forEach(([col, row, c, r], i) => {
      const index = (i + Math.floor(i / 8) * 2 + ox + oy * 2) % list.length
      out.push({ key: out.length, index, track: list[index]!, col: col - 1 + ox, row: row - 1 + oy, c, r })
    })
  return out
})
const wallTiles = computed<WallTile[]>(() => (isBravais.value ? bravaisTiles.value : rhythmTiles.value))

interface WallState { focusKey: number | null; hole: { col: number; row: number }; pan: { x: number; y: number } }
const wallStates = ref<Record<string, WallState>>({
  rhythm: { focusKey: null, hole: { col: 7, row: 4 }, pan: { x: 0, y: 0 } },
  bravais: { focusKey: null, hole: { col: 8, row: 4 }, pan: { x: 0, y: 0 } },
})
const wallState = computed<WallState>(() => wallStates.value[isBravais.value ? 'bravais' : 'rhythm']!)
const focusTileKey = computed(() => wallState.value.focusKey)
const wallDrag = ref({ active: false })
const wallSnapping = ref(false)
let snapTimer = 0
const wallPan = computed<{ x: number; y: number }>({
  get: () => wallState.value.pan,
  set: (v) => { wallState.value.pan = v },
})
function wallBounds() {
  const g = wallGeom.value
  return {
    minX: (-(g.left + g.w - 100) / 100) * window.innerWidth,
    maxX: (-g.left / 100) * window.innerWidth,
    minY: (-(g.top + g.h - 100) / 100) * window.innerHeight,
    maxY: (-g.top / 100) * window.innerHeight,
  }
}
const clampPan = (x: number, y: number) => {
  const b = wallBounds()
  return { x: Math.max(b.minX, Math.min(b.maxX, x)), y: Math.max(b.minY, Math.min(b.maxY, y)) }
}

/** 网格求解：返回每张封面的确定格位（焦点格除外，它长成中央大卡） */
const wallLayout = computed(() => {
  const g = wallGeom.value
  const tiles = wallTiles.value
  const hole = wallState.value.hole
  const focusKey = wallState.value.focusKey
  const out = new Map<number, { col: number; row: number; c: number; r: number; delay: number }>()
  if (!tiles.length) return out
  const occ = new Set<string>()
  for (let x = hole.col; x < hole.col + g.holeC; x++)
    for (let y = hole.row; y < hole.row + g.holeR; y++) occ.add(`${x},${y}`)
  const hcx = hole.col + g.holeC / 2
  const hcy = hole.row + g.holeR / 2
  const dist = (t: WallTile) => Math.hypot(t.col + t.c / 2 - hcx, t.row + t.r / 2 - hcy)
  // 近 hole 的大磁贴先占位，其余按距离链式被挤开
  const pool = tiles.filter((t) => t.key !== focusKey)
    .sort((a, b) => {
      const ka = dist(a) < 4.5 ? -a.c * a.r : dist(a) * 0.01
      const kb = dist(b) < 4.5 ? -b.c * b.r : dist(b) * 0.01
      return ka - kb
    })
  for (const t of pool) {
    const variants: Array<[number, number]> = g.morph
      ? [...new Map([[t.c, t.r], [1, 1], [2, 1], [1, 2], [2, 2]].map((v) => [v.join('x'), v] as const)).values()] as Array<[number, number]>
      : [[t.c, t.r]]
    let best: { score: number; x: number; y: number; c: number; r: number } | null = null
    const vx = t.col + t.c / 2 - hcx
    const vy = t.row + t.r / 2 - hcy
    const norm = Math.hypot(vx, vy) || 1
    for (const [c, r] of variants) {
      for (let x = -4; x < g.cols + 4; x++) {
        for (let y = -4; y < g.rows + 4; y++) {
          let free = true
          for (let dx = 0; dx < c && free; dx++)
            for (let dy = 0; dy < r; dy++)
              if (occ.has(`${x + dx},${y + dy}`)) { free = false; break }
          if (!free) continue
          const d = Math.hypot(x - t.col, y - t.row)
          const outward = ((x - t.col) * vx + (y - t.row) * vy) / norm
          const inside = x >= 0 && x + c <= g.cols && y >= 0 && y + r <= g.rows
          const score = d - 0.42 * outward + 1.1 * Math.abs(c * r - t.c * t.r) + (inside ? 0 : 5)
          if (!best || score < best.score) best = { score, x, y, c, r }
        }
      }
    }
    const b = best!
    out.set(t.key, { col: b.x, row: b.y, c: b.c, r: b.r, delay: Math.round(Math.min(150, Math.max(0, (dist(t) - 1) * 34))) })
    for (let dx = 0; dx < b.c; dx++)
      for (let dy = 0; dy < b.r; dy++) occ.add(`${b.x + dx},${b.y + dy}`)
  }
  // 修复遍：未覆盖的格子由相邻封面生长补齐或墙外封面移入，保证无黑洞
  for (let guard = 0; guard < 40; guard++) {
    const seen = new Set<string>()
    for (const t of pool) {
      const a = out.get(t.key)!
      for (let dx = 0; dx < a.c; dx++)
        for (let dy = 0; dy < a.r; dy++) seen.add(`${a.col + dx},${a.row + dy}`)
    }
    let holeCell: { x: number; y: number } | null = null
    for (let x = 0; x < g.cols && !holeCell; x++)
      for (let y = 0; y < g.rows; y++) {
        const inHole = x >= hole.col && x < hole.col + g.holeC && y >= hole.row && y < hole.row + g.holeR
        if (!inHole && !seen.has(`${x},${y}`)) { holeCell = { x, y }; break }
      }
    if (!holeCell) break
    const { x, y } = holeCell
    let done = false
    for (const t of pool) {
      const a = out.get(t.key)!
      const tries: Array<[number, number, number, number]> = [
        [a.col, a.row, a.c + 1, a.r], [a.col, a.row, a.c, a.r + 1],
        [a.col - 1, a.row, a.c + 1, a.r], [a.col, a.row - 1, a.c, a.r + 1],
      ]
      for (const [nx, ny, nc, nr] of tries) {
        if (!(x >= nx && x < nx + nc && y >= ny && y < ny + nr)) continue
        let ok = true
        for (let dx = 0; dx < nc && ok; dx++)
          for (let dy = 0; dy < nr; dy++) {
            const cx = nx + dx
            const cy = ny + dy
            const own = cx >= a.col && cx < a.col + a.c && cy >= a.row && cy < a.row + a.r
            const inHole = cx >= hole.col && cx < hole.col + g.holeC && cy >= hole.row && cy < hole.row + g.holeR
            if (inHole || (!own && seen.has(`${cx},${cy}`))) { ok = false; break }
          }
        if (ok) { out.set(t.key, { ...a, col: nx, row: ny, c: nc, r: nr }); done = true; break }
      }
      if (done) break
    }
    if (done) continue
    const outside = pool.filter((t) => {
      const a = out.get(t.key)!
      return !(a.col >= 0 && a.col + a.c <= g.cols && a.row >= 0 && a.row + a.r <= g.rows)
    })
    if (!outside.length) break
    const t = outside.reduce((best, t) => {
      const a = out.get(t.key)!
      const ba = out.get(best.key)!
      return Math.hypot(a.col - x, a.row - y) < Math.hypot(ba.col - x, ba.row - y) ? t : best
    })
    out.set(t.key, { ...out.get(t.key)!, col: x, row: y, c: 1, r: 1 })
  }
  return out
})

function tileStyle(tile: WallTile): Record<string, string> {
  const g = wallGeom.value
  const a = wallLayout.value.get(tile.key)
  const isFocus = tile.key === focusTileKey.value
  const ac = a?.c ?? tile.c
  const ar = a?.r ?? tile.r
  const dx = a ? ((a.col - tile.col) / ac) * 100 : 0
  const dy = a ? ((a.row - tile.row) / ar) * 100 : 0
  return {
    left: `${(tile.col / g.cols) * 100}%`,
    top: `${(tile.row / g.rows) * 100}%`,
    width: `${(ac / g.cols) * 100}%`,
    height: `${(ar / g.rows) * 100}%`,
    transform: `translate(${dx.toFixed(3)}%, ${dy.toFixed(3)}%)`,
    '--sq-delay': `${a?.delay ?? 0}ms`,
    zIndex: isFocus ? '0' : '1',
    opacity: isFocus ? '0' : '1',
    pointerEvents: isFocus ? 'none' : 'auto',
  }
}
/** 中央大卡 = hole 整格区域（随墙 pan 移动，拖动中淡出收起） */
const focusCardStyle = computed<Record<string, string>>(() => {
  const g = wallGeom.value
  const hole = wallState.value.hole
  const left = g.left + hole.col * cellW.value
  const top = g.top + hole.row * cellH.value
  const ov = focusCardOverride.value
  if (ov) {
    return {
      left: `${ov.left}px`, top: `${ov.top}px`,
      width: `${ov.width}px`, height: `${ov.height}px`,
      transition: 'none',
    }
  }
  return {
    left: `calc(${left}vw + ${wallPan.value.x}px)`,
    top: `calc(${top}vh + ${wallPan.value.y}px)`,
    width: `${g.holeC * cellW.value}vw`,
    height: `${g.holeR * cellH.value}vh`,
    transition: wallSnapping.value
      ? 'left 880ms cubic-bezier(0.22, 1.14, 0.36, 1), top 880ms cubic-bezier(0.22, 1.14, 0.36, 1), width 880ms cubic-bezier(0.22, 1.14, 0.36, 1), height 880ms cubic-bezier(0.22, 1.14, 0.36, 1), transform 480ms cubic-bezier(0.22, 1, 0.36, 1), opacity 380ms ease'
      : 'transform 480ms cubic-bezier(0.22, 1, 0.36, 1), opacity 380ms ease',
  }
})
/** 旧大卡缩小挤到外围的残影（FLIP 到它在新布局里的格位后淡出） */
const wallGhost = ref<{ track: Track; rect: { left: number; top: number; width: number; height: number }; to?: string } | null>(null)
/** 中央卡 FLIP 起点（被点封面矩形）：先钉在被点格，再 transition 长到 hole */
const focusCardOverride = ref<{ left: number; top: number; width: number; height: number } | null>(null)
const wallGhostEl = ref<HTMLElement | null>(null)
function cellViewportRect(col: number, row: number, c: number, r: number, pan: { x: number; y: number }) {
  const g = wallGeom.value
  return {
    left: ((g.left + col * cellW.value) / 100) * window.innerWidth + pan.x,
    top: ((g.top + row * cellH.value) / 100) * window.innerHeight + pan.y,
    width: ((c * cellW.value) / 100) * window.innerWidth,
    height: ((r * cellH.value) / 100) * window.innerHeight,
  }
}
function panToHole(hole: { col: number; row: number }) {
  const g = wallGeom.value
  const cx = g.left + (hole.col + g.holeC / 2) * cellW.value
  const cy = g.top + (hole.row + g.holeR / 2) * cellH.value
  return clampPan(((50 - cx) / 100) * window.innerWidth, ((45 - cy) / 100) * window.innerHeight)
}
function snapPanTo(target: { x: number; y: number }) {
  wallSnapping.value = true
  wallPan.value = target
  window.clearTimeout(snapTimer)
  snapTimer = window.setTimeout(() => { wallSnapping.value = false }, 920)
}
/** 点哪张哪张长成中央大卡：hole 移到被点格、镜头推到中央、邻居挤开 */
function activateWallTile(tile: WallTile, opts: { ghost?: boolean; fromRect?: DOMRect } = {}) {
  const st = wallState.value
  const g = wallGeom.value
  const oldKey = st.focusKey
  const oldTrack = wallTiles.value.find((t) => t.key === oldKey)?.track ?? focusedTrack.value
  const cardEl = wallFocusEl.value
  if (opts.ghost !== false && oldKey !== null && oldKey !== tile.key && oldTrack && cardEl) {
    const r = cardEl.getBoundingClientRect()
    wallGhost.value = { track: oldTrack, rect: { left: r.left, top: r.top, width: r.width, height: r.height } }
  }
  st.focusKey = tile.key
  st.hole = {
    col: Math.max(0, Math.min(g.cols - g.holeC, Math.round(tile.col + tile.c / 2 - g.holeC / 2))),
    row: Math.max(0, Math.min(g.rows - g.holeR, Math.round(tile.row + tile.r / 2 - g.holeR / 2))),
  }
  const targetPan = panToHole(st.hole)
  // 两段式（对照参考前 26 秒）：先在被点位置原地挤开——邻居被推开、
  // 被点封面长大，挤开过程看得见；420ms 后镜头再把大卡推到中央。
  // 旧版挤开与 pan 同时发生，位移互相抵消，看起来像没挤、直接跳。
  wallSnapping.value = true
  window.clearTimeout(snapTimer)
  snapTimer = window.setTimeout(() => snapPanTo(targetPan), 420)
  if (opts.fromRect) {
    const r = opts.fromRect
    focusCardOverride.value = { left: r.left, top: r.top, width: r.width, height: r.height }
    void nextTick(() => requestAnimationFrame(() => requestAnimationFrame(() => {
      focusCardOverride.value = null
    })))
  }
  if (wallGhost.value && oldKey !== null) {
    const ghost = wallGhost.value
    void nextTick(() => {
      const a = wallLayout.value.get(oldKey)
      const el = wallGhostEl.value
      if (!a || !el) { wallGhost.value = null; return }
      const to = cellViewportRect(a.col, a.row, a.c, a.r, targetPan)
      const dx = to.left + to.width / 2 - (ghost.rect.left + ghost.rect.width / 2)
      const dy = to.top + to.height / 2 - (ghost.rect.top + ghost.rect.height / 2)
      const sc = Math.max(0.1, to.width / ghost.rect.width)
      window.setTimeout(() => {
        if (wallGhost.value === ghost) ghost.to = `translate(${dx}px, ${dy}px) scale(${sc})`
      }, 420)
      window.setTimeout(() => { if (wallGhost.value === ghost) wallGhost.value = null }, 1360)
    })
  }
}
/** 焦点曲从外部变化（键盘/滚轮/播放跟随）：找离当前 hole 最近的那张同曲封面长大 */
function syncWallFocusToTrack() {
  if (!isWallPack.value || !wallTiles.value.length) return
  const st = wallState.value
  const cur = wallTiles.value.find((t) => t.key === st.focusKey)
  if (cur && cur.index === focusIndex.value) return
  const hcx = st.hole.col + wallGeom.value.holeC / 2
  const hcy = st.hole.row + wallGeom.value.holeR / 2
  const cands = wallTiles.value.filter((t) => t.index === focusIndex.value)
  if (!cands.length) return
  const tile = cands.reduce((best, t) =>
    Math.hypot(t.col + t.c / 2 - hcx, t.row + t.r / 2 - hcy) <
    Math.hypot(best.col + best.c / 2 - hcx, best.row + best.r / 2 - hcy) ? t : best)
  if (st.focusKey === null) {
    // 首次：hole 保持初始居中，只认领离 hole 最近的焦点封面（它在 hole 内被大卡替代）
    st.focusKey = tile.key
    return
  }
  activateWallTile(tile)
}
const wallStyle = computed<Record<string, string>>(() => {
  const g = wallGeom.value
  return {
    left: `${g.left}vw`, top: `${g.top}vh`, width: `${g.w}vw`, height: `${g.h}vh`,
    transform: `translate(${wallPan.value.x}px, ${wallPan.value.y}px)`,
    transition: wallSnapping.value ? 'transform 880ms cubic-bezier(0.22, 1.14, 0.36, 1)' : 'none',
  }
})
const rubber = (v: number, lo: number, hi: number) =>
  v < lo ? lo + (v - lo) * 0.32 : v > hi ? hi + (v - hi) * 0.32 : v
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
    // 边界弹簧：只拉回边界内，不回原位
    if (x < b.minX) vx += (b.minX - x) * 14 * dt
    if (x > b.maxX) vx += (b.maxX - x) * 14 * dt
    if (y < b.minY) vy += (b.minY - y) * 14 * dt
    if (y > b.maxY) vy += (b.maxY - y) * 14 * dt
    const decay = Math.exp(-2.6 * dt); vx *= decay; vy *= decay
    wallPan.value = { x, y }
    const settled = Math.hypot(vx, vy) < 6 && x >= b.minX - 0.5 && x <= b.maxX + 0.5 && y >= b.minY - 0.5 && y <= b.maxY + 0.5
    if (settled) {
      wallPan.value = clampPan(x, y)
      panRaf = 0; return
    }
    panRaf = requestAnimationFrame(tick)
  }
  panRaf = requestAnimationFrame(tick)
}
const wallFocusEl = ref<HTMLElement | null>(null)
let wallFlipFrom: DOMRect | null = null
function animateWallFocus() {
  // 中央卡边移边长大由 focusCardOverride → hole 的 CSS transition 完成
  wallFlipFrom = null
}
watch(focusIndex, () => {
  if (!isWallPack.value) return
  syncWallFocusToTrack()
  void nextTick(animateWallFocus)
})
watch(() => uiStore.stylePackId, () => { void nextTick(syncWallFocusToTrack) })
watch(() => tracks.value.map((t) => t.id).join(','), () => {
  wallStates.value.rhythm = { focusKey: null, hole: { col: 10, row: 5 }, pan: { x: 0, y: 0 } }
  wallStates.value.bravais = { focusKey: null, hole: { col: 8, row: 4 }, pan: { x: 0, y: 0 } }
  void nextTick(syncWallFocusToTrack)
})
function onTileClick(tile: WallTile, event: MouseEvent) {
  if (dragMoved || tile.key === focusTileKey.value) return
  wallFlipFrom = (event.currentTarget as HTMLElement).getBoundingClientRect()
  activateWallTile(tile, { fromRect: wallFlipFrom })
  setFocus(tile.index)
  void nextTick(animateWallFocus)
}
function onTileDblClick(tile: WallTile, event: MouseEvent) {
  if (dragMoved) return
  const r = (event.currentTarget as HTMLElement).getBoundingClientRect()
  uiStore.stageOrigin = { left: r.left, top: r.top, width: r.width, height: r.height }
  if (tile.key !== focusTileKey.value) activateWallTile(tile)
  setFocus(tile.index)
  playAt(tile.index)
  emit('open-now-playing')
}

/* slant 编号曲目列：点行 = 聚焦（与点卡同一语义，不播放） */
function onQueueRow(index: number) {
  if (dragMoved) return
  setFocus(index)
}
function playAt(index: number) {
  if (tracks.value.length > 0) playerStore.playQueue(tracks.value, index)
}

/* 卡 = 聚焦；已在中央的卡点击不做任何事（播放走圆钮，语义不混） */
function onCardClick(slot: Slot) {
  if (dragMoved) return
  if (slot.offset !== 0) setFocus(slot.index)
}
/* 显式圆播放钮 = 播放/暂停；展开钮 = 播放并进播放页 */
function onPlayButton() {
  if (isFocusedCurrent.value) playerStore.togglePlay()
  else playAt(focusIndex.value)
}
/* 再点中央大卡整卡 = 展开进全屏播放页（右下展开箭头同语义） */
function onFocusCardClick() {
  if (dragMoved) return
  onExpandButton()
}
function onExpandButton() {
  if (!isFocusedCurrent.value) playAt(focusIndex.value)
  const el = document.querySelector<HTMLElement>('.home-card.is-center .home-card-cover, .bravais-focus-cover, .rhythm-focus-cover')
  if (el) {
    const r = el.getBoundingClientRect()
    uiStore.stageOrigin = { left: r.left, top: r.top, width: r.width, height: r.height }
  }
  emit('open-now-playing')
}

/* ===== drag 阈值 6px：超过才算拖拽，拖后松手抑制点击；横拖过 56px 换焦点 ===== */
let dragStartX: number | null = null
let dragStartY = 0
let dragMoved = false
const dragX = ref(0)
function onPointerDown(event: PointerEvent) {
  if ((event.target as HTMLElement).closest('.home-play-btn, .home-expand-btn, .home-peek-btn, .home-empty-btn, .home-queue-row, button:not(.bravais-tile):not(.rhythm-tile):not(.home-card-hit)')) return
  dragStartX = event.clientX
  dragStartY = event.clientY
  dragMoved = false
  dragX.value = 0
  if (isWallPack.value) {
    stopPanInertia()
    panFrom = { ...wallPan.value }
    panSamples = [{ t: performance.now(), x: event.clientX, y: event.clientY }]
    try { (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId) } catch { /* 忽略 */ }
  }
}
function onPointerMove(event: PointerEvent) {
  if (dragStartX === null) return
  const dx = event.clientX - dragStartX
  const dy = event.clientY - dragStartY
  if (Math.abs(dx) > 5 || Math.abs(dy) > 5) dragMoved = true
  if (dragMoved) {
    dragX.value = dx
    if (isWallPack.value) {
      const b = wallBounds()
      wallPan.value = { x: rubber(panFrom.x + dx, b.minX, b.maxX), y: rubber(panFrom.y + dy, b.minY, b.maxY) }
      wallDrag.value = { active: true }
      uiStore.wallDragging = true
      panSamples.push({ t: performance.now(), x: event.clientX, y: event.clientY })
      if (panSamples.length > 6) panSamples.shift()
    }
  }
}
function onPointerUp() {
  if (dragStartX === null) return
  const dx = dragX.value
  dragStartX = null
  dragX.value = 0
  if (isWallPack.value) {
    // 松手停在拖到的位置：按最近采样速度惯性滑行衰减，不回原位
    wallDrag.value = { active: false }
    uiStore.wallDragging = false
    if (dragMoved && panSamples.length >= 2) {
      const a = panSamples[0]!, b = panSamples[panSamples.length - 1]!
      const dt = Math.max(16, b.t - a.t) / 1000
      const cap = (v: number) => Math.max(-1600, Math.min(1600, v))
      startPanInertia(cap((b.x - a.x) / dt), cap((b.y - a.y) / dt))
    }
  } else if (dragMoved && Math.abs(dx) > 56) stepFocus(dx < 0 ? 1 : -1)
  setTimeout(() => { dragMoved = false }, 0)
}
onBeforeUnmount(() => { uiStore.wallDragging = false; stopPanInertia() })

/* 滚轮换焦点：累积阈值 + 防抖；面板/弹层开时不抢 */
let wheelAccum = 0
let lastWheelAt = 0
function onWheel(event: WheelEvent) {
  if (uiStore.panelOpen || uiStore.commandPaletteOpen) return
  event.preventDefault()
  const now = Date.now()
  if (now - lastWheelAt < 160) return
  wheelAccum += Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (Math.abs(wheelAccum) < 28) return
  lastWheelAt = now
  stepFocus(wheelAccum > 0 ? 1 : -1)
  wheelAccum = 0
}

function onWindowKeydown(event: KeyboardEvent) {
  if (props.suspended || uiStore.commandPaletteOpen || uiStore.panelOpen) return
  const target = event.target as HTMLElement | null
  if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return
  switch (event.key) {
    case 'ArrowRight': event.preventDefault(); stepFocus(1); break
    case 'ArrowLeft': event.preventDefault(); stepFocus(-1); break
    case 'Enter':
      event.preventDefault()
      onPlayButton()
      break
  }
}

/* ===== 跟随：换歌单聚焦播放曲/首曲；播放切歌跟随，预览中不强抢 ===== */
watch(
  () => playlistsStore.selected?.id,
  () => {
    const currentId = currentTrack.value?.id
    const at = currentId ? tracks.value.findIndex((t) => t.id === currentId) : -1
    focusIndex.value = at >= 0 ? at : 0
  },
  { immediate: true },
)
function followPlaying(trackId: string) {
  const at = tracks.value.findIndex((t) => t.id === trackId)
  if (at >= 0) { focusIndex.value = at; return }
  const owner = playlistsStore.playlists.find((p) => p.tracks.some((t) => t.id === trackId))
  if (owner && owner.id !== playlistsStore.selectedId) playlistsStore.select(owner.id)
}
watch(
  () => currentTrack.value?.id,
  (id, prevId) => {
    if (!id || focusedTrack.value?.id === id) return
    if (!prevId || focusedTrack.value?.id === prevId) followPlaying(id)
  },
)
watch(() => uiStore.focusPlayingToken, () => {
  const id = currentTrack.value?.id
  if (id) followPlaying(id)
})
watch(() => tracks.value.length, (len) => {
  if (focusIndex.value >= len) focusIndex.value = Math.max(0, len - 1)
})

onMounted(() => { window.addEventListener('keydown', onWindowKeydown); syncWallFocusToTrack() })
onBeforeUnmount(() => window.removeEventListener('keydown', onWindowKeydown))
</script>

<template>
  <div
    class="home-stage"
    :class="[`pack-${uiStore.stylePackId}`, `phase-${uiStore.stagePhase}`, { 'is-dragging': dragX !== 0, 'is-wall-dragging': wallDrag.active }]"
    :data-mood="focusedMood?.id"
    :style="stageStyle"
    @wheel="onWheel"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @pointercancel="onPointerUp"
  >
    <ParticleTerrain
      v-if="uiStore.particleTerrainOn && focusedTrack && !suspended"
      class="home-terrain"
      :accent="coverColor.hex"
      :playing="isFocusedCurrent && playerStore.isPlaying"
      :progress="playerStore.progress"
      :voxel="uiStore.voxelSkinOn"
    />

    <!-- 空状态：一句话 + 一个按钮，没有灰掉的控件 -->
    <div v-if="tracks.length === 0" class="home-empty">
      <p class="home-empty-line">
        {{ playlistsStore.loading ? '歌单加载中…' : '先扫码同步一份歌单，封面会在这里排开。' }}
      </p>
      <button v-if="!playlistsStore.loading" type="button" class="btn btn-primary home-empty-btn" @click="settingsStore.openPanel()">
        扫码同步歌单
      </button>
    </div>

    <template v-else-if="focusedTrack">
      <p v-if="uiStore.stylePackId === 'misthand'" class="home-vertical" aria-hidden="true">
        {{ focusedTrack.artist || 'Xmusic' }}
      </p>

      <!-- slant：左斜切详情面板（封面/标题/编号列都住在面板里） -->
      <div v-if="uiStore.stylePackId === 'slant'" class="home-slant-panel" aria-hidden="true">
        <p class="home-slant-label">
          {{ playlistsStore.selected?.name || '歌单' }}<span>{{ tracks.length }} 首</span>
        </p>
      </div>

      <!-- misthand：雾带 + 卡列上下雾化 -->
      <div v-if="uiStore.stylePackId === 'misthand'" class="home-mist" aria-hidden="true">
        <i class="home-mist-band is-a"></i><i class="home-mist-band is-b"></i><i class="home-mist-fog"></i>
      </div>

      <!-- free：展柜地光 + 地平线 -->
      <div v-if="uiStore.stylePackId === 'free'" class="home-floor" aria-hidden="true">
        <i class="home-floor-glow"></i><i class="home-floor-line"></i>
      </div>

      <!-- bravais 无界拼贴：整面磁贴墙 + 中央膨胀小播放器 -->
      <div v-if="isBravais" class="bravais-wrap">
        <div
          class="bravais-wall"
          :style="wallStyle"
        >
          <button
            v-for="tile in bravaisTiles"
            :key="tile.key"
            type="button"
            class="bravais-tile"
            :class="{
              'is-focus-track': tile.key === focusTileKey,
              'is-current': tile.track.id === currentTrack?.id,
            }"
            :style="tileStyle(tile)"
            :data-key="tile.key"
            :data-cell="wallLayout.get(tile.key) ? `${wallLayout.get(tile.key)!.col},${wallLayout.get(tile.key)!.row},${wallLayout.get(tile.key)!.c},${wallLayout.get(tile.key)!.r}` : ''"
            :title="`聚焦：${tile.track.title}`"
            :aria-label="`${tile.track.title} · ${tile.track.artist}`"
            @click="onTileClick(tile, $event)"
            @dblclick="onTileDblClick(tile, $event)"
          >
            <CoverImg
              class="bravais-tile-cover"
              empty-class="bravais-tile-cover bravais-tile-cover--empty"
              :src="tile.track.coverUrl"
              :initial="tile.track.title"
              lazy
            />
            <span class="bravais-tile-shade" aria-hidden="true"></span>
            <span class="bravais-tile-name" aria-hidden="true">{{ tile.track.title }}</span>
            <span v-if="tile.track.id === currentTrack?.id" class="home-card-playing bravais-tile-playing" aria-hidden="true">
              <span class="playing-bars" :class="{ 'is-paused': !playerStore.isPlaying }"><i></i><i></i><i></i></span>
            </span>
          </button>
        </div>
        <div class="bravais-vignette" aria-hidden="true"></div>

        <article
          :key="`bf-${focusedTrack.id}`"
          ref="wallFocusEl"
          class="bravais-focus"
          :style="focusCardStyle"
          :data-hole="`${wallState.hole.col},${wallState.hole.row}`"
          :aria-label="`${focusedTrack.title} · ${focusedTrack.artist}`"
          title="再点一次进播放页"
          @click="onFocusCardClick"
        >
          <CoverImg
            class="bravais-focus-cover"
            empty-class="bravais-focus-cover bravais-focus-cover--empty"
            :src="focusedTrack.coverUrl"
            :initial="focusedTrack.title"
          />
          <span class="bravais-focus-shade" aria-hidden="true"></span>
          <div class="bravais-focus-info">
            <p class="bravais-focus-label">
              {{ isFocusedCurrent ? (playerStore.isPlaying ? '正在播放' : '已暂停') : '焦点' }}
              <span>{{ String(focusIndex + 1).padStart(2, '0') }} / {{ String(tracks.length).padStart(2, '0') }}</span>
            </p>
            <h1 class="bravais-focus-title">{{ focusedTrack.title }}</h1>
            <p class="bravais-focus-artist">
              {{ focusedTrack.artist || '未知歌手' }}<span v-if="focusedTrack.album"> · {{ focusedTrack.album }}</span>
              <span> · {{ formatMs(focusedTrack.durationMs) }}</span>
            </p>
            <p v-if="lyricLine" :key="lyricLine" class="bravais-focus-lyric">{{ lyricLine }}</p>
            <p v-else-if="isFocusedCurrent && playerStore.playbackError" class="home-error" role="alert">
              {{ playerStore.playbackError }}
            </p>
          </div>
          <button
            type="button"
            class="home-play-btn bravais-play-btn"
            :title="isFocusedCurrent && playerStore.isPlaying ? '暂停' : '播放'"
            :aria-label="isFocusedCurrent && playerStore.isPlaying ? '暂停' : '播放'"
            @click.stop="onPlayButton"
          >
            <Transition name="icon-swap" mode="out-in">
              <AppIcon
                :key="isFocusedCurrent && playerStore.isPlaying ? 'pause' : 'play'"
                :name="isFocusedCurrent && playerStore.isPlaying ? 'pause' : 'play'"
              />
            </Transition>
          </button>
          <button
            type="button"
            class="home-expand-btn bravais-expand-btn"
            title="进入播放页"
            aria-label="进入播放页"
            @click.stop="onExpandButton"
          >
            <AppIcon name="expand" />
          </button>
          <span class="bravais-progress" aria-hidden="true">
            <i :style="{ transform: `scaleX(${isFocusedCurrent ? playerStore.progress : 0})` }"></i>
          </span>
        </article>
        <div
          v-if="wallGhost"
          ref="wallGhostEl"
          class="wall-ghost"
          aria-hidden="true"
          :style="{ left: `${wallGhost.rect.left}px`, top: `${wallGhost.rect.top}px`, width: `${wallGhost.rect.width}px`, height: `${wallGhost.rect.height}px`, transform: wallGhost.to || 'none', opacity: wallGhost.to ? 0 : 1 }"
        >
          <CoverImg class="wall-ghost-cover" empty-class="wall-ghost-cover" :src="wallGhost.track.coverUrl" :initial="wallGhost.track.title" />
        </div>
      </div>


      <!-- rhythm 律动海报：规则等大拼贴墙 + 中央膨胀小播放器（Folia 三态，clean-room） -->
      <div v-if="isRhythm" class="rhythm-wrap">
        <div
          class="rhythm-wall"
          :style="wallStyle"
        >
          <button
            v-for="tile in rhythmTiles"
            :key="tile.key"
            type="button"
            class="rhythm-tile"
            :class="{
              'is-focus-track': tile.key === focusTileKey,
              'is-current': tile.track.id === currentTrack?.id,
            }"
            :style="tileStyle(tile)"
            :data-key="tile.key"
            :data-cell="wallLayout.get(tile.key) ? `${wallLayout.get(tile.key)!.col},${wallLayout.get(tile.key)!.row},${wallLayout.get(tile.key)!.c},${wallLayout.get(tile.key)!.r}` : ''"
            :title="`聚焦：${tile.track.title}`"
            :aria-label="`${tile.track.title} · ${tile.track.artist}`"
            @click="onTileClick(tile, $event)"
            @dblclick="onTileDblClick(tile, $event)"
          >
            <CoverImg
              class="rhythm-tile-cover"
              empty-class="rhythm-tile-cover rhythm-tile-cover--empty"
              :src="tile.track.coverUrl"
              :initial="tile.track.title"
              lazy
            />
            <span class="rhythm-tile-shade" aria-hidden="true"></span>
            <span class="rhythm-tile-no" aria-hidden="true">{{ String(tile.index + 1).padStart(2, '0') }}</span>
            <span class="rhythm-tile-meta" aria-hidden="true">
              <b>{{ tile.track.title }}</b>
              <i>{{ tile.track.artist || '未知歌手' }}</i>
            </span>
            <span v-if="tile.track.id === currentTrack?.id" class="home-card-playing rhythm-tile-playing" aria-hidden="true">
              <span class="playing-bars" :class="{ 'is-paused': !playerStore.isPlaying }"><i></i><i></i><i></i></span>
            </span>
          </button>
        </div>
        <div class="rhythm-vignette" aria-hidden="true"></div>

        <article
          :key="`rf-${focusedTrack.id}`"
          ref="wallFocusEl"
          class="rhythm-focus"
          :style="focusCardStyle"
          :data-hole="`${wallState.hole.col},${wallState.hole.row}`"
          :aria-label="`${focusedTrack.title} · ${focusedTrack.artist}`"
          title="再点一次进播放页"
          @click="onFocusCardClick"
        >
          <CoverImg
            class="rhythm-focus-cover"
            empty-class="rhythm-focus-cover rhythm-focus-cover--empty"
            :src="focusedTrack.coverUrl"
            :initial="focusedTrack.title"
          />
          <span class="rhythm-focus-shade" aria-hidden="true"></span>
          <div class="rhythm-focus-info">
            <p class="rhythm-focus-label">
              {{ isFocusedCurrent ? (playerStore.isPlaying ? '正在播放' : '已暂停') : '焦点' }}
              <span>· {{ String(focusIndex + 1).padStart(2, '0') }} / {{ String(tracks.length).padStart(2, '0') }}</span>
              <span v-if="focusedMood" class="rhythm-focus-mood">{{ focusedMood.name }}</span>
            </p>
            <h1 class="rhythm-focus-title">{{ focusedTrack.title }}</h1>
            <p class="rhythm-focus-artist">
              {{ focusedTrack.artist || '未知歌手' }}<span v-if="focusedTrack.album"> · {{ focusedTrack.album }}</span>
              <span> · {{ formatMs(focusedTrack.durationMs) }}</span>
            </p>
            <div v-if="focusLyricLines" class="rhythm-focus-lyrics" aria-hidden="true">
              <p class="rhythm-lyric-side">{{ focusLyricLines.prev || '\u00a0' }}</p>
              <p class="rhythm-lyric-current">
                <span
                  v-for="c in focusLyricChars"
                  :key="c.index"
                  class="rhythm-lyric-char"
                  :class="`is-${c.state}`"
                >{{ c.ch }}</span>
              </p>
              <p class="rhythm-lyric-side">{{ focusLyricLines.next || '\u00a0' }}</p>
            </div>
            <p v-else-if="isFocusedCurrent && playerStore.playbackError" class="home-error" role="alert">
              {{ playerStore.playbackError }}
            </p>
          </div>
          <div class="rhythm-focus-controls">
            <button
              type="button"
              class="home-expand-btn rhythm-expand-btn"
              title="进入播放页"
              aria-label="进入播放页"
              @click.stop="onExpandButton"
            >
              <AppIcon name="expand" />
            </button>
            <button
              type="button"
              class="home-play-btn rhythm-play-btn"
              :title="isFocusedCurrent && playerStore.isPlaying ? '暂停' : '播放'"
              :aria-label="isFocusedCurrent && playerStore.isPlaying ? '暂停' : '播放'"
              @click.stop="onPlayButton"
            >
              <Transition name="icon-swap" mode="out-in">
                <AppIcon
                  :key="isFocusedCurrent && playerStore.isPlaying ? 'pause' : 'play'"
                  :name="isFocusedCurrent && playerStore.isPlaying ? 'pause' : 'play'"
                />
              </Transition>
            </button>
          </div>
          <span class="rhythm-progress" aria-hidden="true">
            <i :style="{ transform: `scaleX(${isFocusedCurrent ? playerStore.progress : 0})` }"></i>
          </span>
        </article>
        <div
          v-if="wallGhost"
          ref="wallGhostEl"
          class="wall-ghost"
          aria-hidden="true"
          :style="{ left: `${wallGhost.rect.left}px`, top: `${wallGhost.rect.top}px`, width: `${wallGhost.rect.width}px`, height: `${wallGhost.rect.height}px`, transform: wallGhost.to || 'none', opacity: wallGhost.to ? 0 : 1 }"
        >
          <CoverImg class="wall-ghost-cover" empty-class="wall-ghost-cover" :src="wallGhost.track.coverUrl" :initial="wallGhost.track.title" />
        </div>
      </div>

      <div v-if="!isWallPack" class="home-cards" :style="{ '--drag-x': `${dragX}px` }">
        <article
          v-for="slot in slots"
          :key="slot.track.id"
          class="home-card"
          :class="{
            'is-center': slot.offset === 0,
            'is-side': slot.offset !== 0,
            'is-current': slot.track.id === currentTrack?.id,
          }"
          :style="{ '--offset': String(slot.offset), '--dist': String(Math.abs(slot.offset)), '--sgn': String(Math.sign(slot.offset)), zIndex: String(5 - Math.abs(slot.offset)) }"
          :aria-label="`${slot.track.title} · ${slot.track.artist}`"
        >
          <button
            type="button"
            class="home-card-hit"
            :title="slot.offset === 0 ? slot.track.title : `聚焦：${slot.track.title}`"
            @click="onCardClick(slot)"
          >
            <CoverImg
              class="home-card-cover"
              empty-class="home-card-cover home-card-cover--empty"
              :src="slot.track.coverUrl"
              :initial="slot.track.title"
              :lazy="slot.offset !== 0"
            />
            <span class="home-card-shade" aria-hidden="true"></span>
            <span v-if="slot.track.id === currentTrack?.id" class="home-card-playing" aria-hidden="true">
              <span class="playing-bars" :class="{ 'is-paused': !playerStore.isPlaying }"><i></i><i></i><i></i></span>
            </span>
          </button>
          <template v-if="slot.offset === 0">
            <button
              type="button"
              class="home-play-btn"
              :title="isFocusedCurrent && playerStore.isPlaying ? '暂停' : '播放'"
              :aria-label="isFocusedCurrent && playerStore.isPlaying ? '暂停' : '播放'"
              @click.stop="onPlayButton"
            >
              <Transition name="icon-swap" mode="out-in">
                <AppIcon
                  :key="isFocusedCurrent && playerStore.isPlaying ? 'pause' : 'play'"
                  :name="isFocusedCurrent && playerStore.isPlaying ? 'pause' : 'play'"
                />
              </Transition>
            </button>
            <button
              type="button"
              class="home-expand-btn"
              title="进入播放页"
              aria-label="进入播放页"
              @click.stop="onExpandButton"
            >
              <AppIcon name="expand" />
            </button>
          </template>
        </article>
        <div
          v-if="wallGhost"
          ref="wallGhostEl"
          class="wall-ghost"
          aria-hidden="true"
          :style="{ left: `${wallGhost.rect.left}px`, top: `${wallGhost.rect.top}px`, width: `${wallGhost.rect.width}px`, height: `${wallGhost.rect.height}px`, transform: wallGhost.to || 'none', opacity: wallGhost.to ? 0 : 1 }"
        >
          <CoverImg class="wall-ghost-cover" empty-class="wall-ghost-cover" :src="wallGhost.track.coverUrl" :initial="wallGhost.track.title" />
        </div>
      </div>

      <div v-if="!isWallPack" :key="`meta-${focusedTrack.id}`" class="home-meta">
        <h1 class="home-title">{{ focusedTrack.title }}</h1>
        <p class="home-artist">
          {{ focusedTrack.artist || '未知歌手' }}
          <span v-if="focusedTrack.album"> · {{ focusedTrack.album }}</span>
          <span> · {{ formatMs(focusedTrack.durationMs) }}</span>
          <span class="home-meta-no">{{ String(focusIndex + 1).padStart(2, '0') }} / {{ String(tracks.length).padStart(2, '0') }}</span>
        </p>
        <p v-if="lyricLine" :key="lyricLine" class="home-lyric">{{ lyricLine }}</p>
        <p v-else-if="isFocusedCurrent && playerStore.playbackError" class="home-error" role="alert">
          {{ playerStore.playbackError }}
        </p>
      </div>
      <!-- slant 编号曲目列：焦点上下各两首，点行聚焦不播放 -->
      <nav v-if="uiStore.stylePackId === 'slant'" class="home-queue" aria-label="曲目列">
        <button
          v-for="slot in slots"
          :key="`q-${slot.track.id}`"
          type="button"
          class="home-queue-row"
          :class="{ 'is-focus': slot.offset === 0, 'is-current': slot.track.id === currentTrack?.id }"
          :title="`聚焦：${slot.track.title}`"
          @click="onQueueRow(slot.index)"
        >
          <span class="home-queue-no">{{ String(slot.index + 1).padStart(2, '0') }}</span>
          <span class="home-queue-title">{{ slot.track.title }}</span>
          <span class="home-queue-artist">{{ slot.track.artist }}</span>
          <span v-if="slot.track.id === currentTrack?.id" class="home-queue-dot" aria-hidden="true"></span>
        </button>
      </nav>

      <p v-if="!isWallPack" class="home-giant" aria-hidden="true">{{ focusedTrack.title }}</p>

      <div v-if="!isWallPack" class="home-peek home-peek--left">
        <button type="button" class="home-peek-btn" title="上一首聚焦" aria-label="上一首聚焦" @click="stepFocus(-1)">
          <AppIcon name="chevron-left" />
        </button>
      </div>
      <div v-if="!isWallPack" class="home-peek home-peek--right">
        <button type="button" class="home-peek-btn" title="下一首聚焦" aria-label="下一首聚焦" @click="stepFocus(1)">
          <AppIcon name="chevron-right" />
        </button>
      </div>
    </template>
  </div>
</template>

<style scoped>
.home-stage {
  position: relative;
  height: 100%;
  overflow: hidden;
}
.home-terrain {
  position: absolute;
  inset: 0;
  opacity: 0.28;
  pointer-events: none;
}
.home-empty {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 22px;
  padding: 0 32px;
  text-align: center;
}
.home-empty-line {
  font-family: var(--font-serif);
  font-size: clamp(20px, 2.6vw, 30px);
  font-weight: 400;
  letter-spacing: 0.06em;
  color: var(--text-0);
}
.home-empty-btn { height: 38px; padding: 0 26px; border-radius: 999px; font-size: 13px; }

.home-cards {
  position: absolute;
  inset: 0;
  z-index: 2;
  transform: translateX(calc(var(--drag-x, 0px) * 0.35));
  transition: transform var(--dur-move) var(--ease-out);
}
.home-stage.is-dragging .home-cards { transition: none; }
.home-card {
  position: absolute;
  left: 50%;
  top: 46%;
  width: min(375px, 42vh, 72vw);
  aspect-ratio: 1;
  transform:
    translate(-50%, -50%)
    translateX(calc(var(--offset) * min(372px, 30vw)))
    scale(calc(1 - var(--dist) * 0.22));
  opacity: calc(1 - var(--dist) * 0.38);
  filter: saturate(calc(1 - var(--dist) * 0.3)) brightness(calc(1 - var(--dist) * 0.28));
  transition: transform var(--dur-show) var(--ease-out), opacity var(--dur-unfold) var(--ease-standard),
    filter var(--dur-unfold) var(--ease-standard);
  will-change: transform, opacity;
}
.home-card.is-side:hover {
  opacity: 0.96;
  filter: saturate(0.98) brightness(0.96);
}
/* hover 浮起走卡面本身，四套陈列的卡位 transform 不被 hover 覆盖 */
.home-card.is-side:hover .home-card-hit { transform: translateY(-7px) scale(1.025); }
.home-card-hit {
  position: relative;
  display: block;
  width: 100%;
  height: 100%;
  padding: 0;
  border: none;
  border-radius: 18px;
  background: #0c1016;
  cursor: pointer;
  overflow: hidden;
  box-shadow: 0 34px 90px rgba(0, 0, 0, 0.55), inset 0 0 0 1px rgba(255, 255, 255, 0.1);
  transition: box-shadow var(--dur-move) var(--ease-standard), transform var(--dur-fast) var(--ease-out);
}
.home-card.is-center .home-card-hit {
  cursor: default;
  box-shadow: 0 40px 110px rgba(0, 0, 0, 0.6), 0 0 60px var(--cover-glow, transparent),
    inset 0 0 0 1px rgba(255, 255, 255, 0.16);
}
.home-card.is-current .home-card-hit {
  box-shadow: 0 40px 110px rgba(0, 0, 0, 0.6), 0 0 0 1.5px var(--cover-accent),
    0 0 64px var(--cover-glow, transparent);
}
.home-card-hit:active { transform: scale(0.99); }
.home-card-cover { width: 100%; height: 100%; object-fit: cover; display: block; }
.home-card-cover--empty {
  display: grid;
  place-items: center;
  font-family: var(--font-serif);
  font-size: 96px;
  color: rgba(244, 246, 245, 0.4);
  background: linear-gradient(155deg, hsl(320 26% 24%), hsl(260 30% 12%));
}
.home-card-shade {
  position: absolute;
  inset: 0;
  background: linear-gradient(180deg, transparent 62%, rgba(4, 6, 9, 0.42));
  pointer-events: none;
}
.home-card-playing {
  position: absolute;
  left: 16px;
  top: 16px;
  padding: 7px 9px;
  border-radius: 999px;
  background: rgba(6, 9, 13, 0.55);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
}
.home-play-btn {
  position: absolute;
  right: 16px;
  bottom: 16px;
  z-index: 2;
  width: 52px;
  height: 52px;
  display: grid;
  place-items: center;
  border: none;
  border-radius: 50%;
  background: rgba(244, 246, 245, 0.96);
  color: #14181d;
  cursor: pointer;
  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.45);
  transition: transform var(--dur-fast) var(--ease-out), background var(--dur-fast) var(--ease-standard);
}
.home-play-btn:hover { background: #fff; transform: scale(1.06); }
.home-play-btn:active { transform: scale(0.94); }
.home-play-btn svg { width: 20px; height: 20px; display: block; }
.home-expand-btn {
  position: absolute;
  right: 16px;
  top: 16px;
  z-index: 2;
  width: 36px;
  height: 36px;
  display: grid;
  place-items: center;
  border: 1px solid rgba(255, 255, 255, 0.18);
  border-radius: 50%;
  background: rgba(6, 9, 13, 0.42);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  color: var(--text-1);
  cursor: pointer;
  opacity: 0.55;
  transition: opacity var(--dur-move) var(--ease-standard), color var(--dur-fast) var(--ease-standard),
    transform var(--dur-fast) var(--ease-out);
}
.home-card.is-center:hover .home-expand-btn { opacity: 1; }
.home-expand-btn:hover { color: var(--text-0); }
.home-expand-btn:active { transform: scale(0.92); }
.home-expand-btn svg { width: 15px; height: 15px; display: block; }
.icon-swap-enter-active,
.icon-swap-leave-active { transition: opacity var(--dur-fast) var(--ease-out), transform var(--dur-fast) var(--ease-out); }
.icon-swap-enter-from,
.icon-swap-leave-to { opacity: 0; transform: scale(0.7); }

.home-meta {
  position: absolute;
  left: 50%;
  top: calc(46% + min(375px, 42vh, 72vw) / 2 + 26px);
  transform: translateX(-50%);
  width: min(640px, 86vw);
  text-align: center;
  z-index: 6;
  pointer-events: none;
  animation: home-meta-in var(--dur-unfold) var(--ease-out);
  transition: left var(--dur-show) var(--ease-out), top var(--dur-show) var(--ease-out),
    width var(--dur-show) var(--ease-out);
}
@keyframes home-meta-in {
  from { opacity: 0; transform: translateX(-50%) translateY(10px); }
  to { opacity: 1; transform: translateX(-50%) translateY(0); }
}
.home-title {
  font-size: clamp(26px, 3.4vw, 40px);
  font-weight: 500;
  letter-spacing: 0.04em;
  line-height: 1.2;
  color: var(--text-0);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.home-artist {
  margin-top: 7px;
  font-size: 12.5px;
  letter-spacing: 0.08em;
  color: var(--text-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.home-meta-no { margin-left: 14px; color: var(--text-3); font-variant-numeric: tabular-nums; }
.home-lyric {
  margin-top: 12px;
  font-family: var(--font-serif);
  font-size: 15px;
  letter-spacing: 0.05em;
  color: var(--text-1);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  animation: home-meta-in var(--dur-move) var(--ease-out);
}
.home-error { margin-top: 12px; font-size: 12px; color: #eda49e; line-height: 1.6; }
.home-giant {
  position: absolute;
  z-index: 1;
  left: 50%;
  bottom: 6.5vh;
  transform: translateX(-50%);
  margin: 0;
  font-family: var(--font-serif);
  font-size: clamp(48px, 8vw, 118px);
  line-height: 1;
  letter-spacing: 0.08em;
  white-space: nowrap;
  color: transparent;
  -webkit-text-stroke: 1px rgba(244, 246, 245, 0.05);
  pointer-events: none;
  user-select: none;
}
.home-vertical {
  position: absolute;
  left: 5vw;
  top: 50%;
  transform: translateY(-50%);
  writing-mode: vertical-rl;
  font-family: var(--font-serif);
  font-size: clamp(20px, 2.6vw, 34px);
  letter-spacing: 0.5em;
  color: rgba(244, 246, 245, 0.34);
  pointer-events: none;
}

.home-peek {
  position: absolute;
  top: 22%;
  bottom: 22%;
  width: 28px;
  z-index: 6;
  display: flex;
  align-items: center;
}
.home-peek--left { left: 0; justify-content: flex-start; }
.home-peek--right { right: 0; justify-content: flex-end; }
.home-peek-btn {
  width: 40px;
  height: 40px;
  display: grid;
  place-items: center;
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 50%;
  background: rgba(9, 12, 17, 0.55);
  backdrop-filter: blur(18px);
  -webkit-backdrop-filter: blur(18px);
  color: var(--text-0);
  cursor: pointer;
  opacity: 0;
  pointer-events: none;
  transform: translateX(8px);
  transition: opacity var(--dur-move) var(--ease-out), transform var(--dur-move) var(--ease-out);
}
.home-peek--left .home-peek-btn { transform: translateX(-8px); margin-left: 14px; }
.home-peek--right .home-peek-btn { margin-right: 14px; }
.home-peek:hover .home-peek-btn,
.home-peek:focus-within .home-peek-btn {
  opacity: 1;
  pointer-events: auto;
  transform: translateX(0);
}
.home-peek-btn svg { width: 17px; height: 17px; display: block; }

/* ===== 四套主页 = 四种空间逻辑（控件/点击语义锁死，只换陈列） =====
   卡位全用 transform（vw/vh 编码），切包时卡片从一套空间滑进另一套。 */
@keyframes home-layer-in { from { opacity: 0; } to { opacity: 1; } }
.home-slant-panel, .home-mist, .home-floor {
  position: absolute;
  inset: 0;
  pointer-events: none;
  animation: home-layer-in var(--dur-show) var(--ease-out);
}

/* ---------- slant 斜切舞台：左详情面板 + 右倾斜专辑墙 ---------- */
.home-slant-panel {
  right: auto;
  width: 40vw;
  z-index: 1;
  clip-path: polygon(0 0, 100% 0, 85% 100%, 0 100%);
  background:
    linear-gradient(100deg, var(--cover-soft), transparent 72%),
    linear-gradient(180deg, rgba(16, 20, 26, 0.88), rgba(9, 12, 16, 0.94));
  box-shadow: inset -1px 0 0 rgba(255, 255, 255, 0.08);
}
.home-slant-panel::after {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  right: 5.2vw;
  width: 2px;
  background: linear-gradient(180deg, transparent, var(--cover-accent), transparent);
  opacity: 0.55;
  transform: skewX(-6.5deg);
}
.home-slant-label {
  position: absolute;
  left: 8.5vw;
  top: 10.5vh;
  margin: 0;
  font-size: 12px;
  letter-spacing: 0.34em;
  color: var(--text-1);
  white-space: nowrap;
}
.home-slant-label span { margin-left: 14px; color: var(--text-3); letter-spacing: 0.14em; }
.pack-slant .home-cards { perspective: 1500px; }
.pack-slant .home-card.is-center {
  transform: translate(-50%, -50%) translateX(-30vw) translateY(-12vh) rotate(-1deg) scale(0.9);
}
.pack-slant .home-card.is-side {
  /* 右侧 2×2 对角墙：-1 左上 / -2 左下 / +1 右下 / +2 右上，整墙向左倾 */
  transform: translate(-50%, -50%)
    translateX(calc(8.5vw + (var(--sgn) * 0.5 + 0.5) * 18vw))
    translateY(calc(var(--sgn) * (1.5 - var(--dist)) * 27vh))
    rotateY(-18deg) rotate(-2.5deg) scale(0.7);
  opacity: calc(1 - var(--dist) * 0.13);
}
.pack-slant .home-card-hit { clip-path: polygon(4.5% 0, 100% 0, 95.5% 100%, 0 100%); border-radius: 6px; }
.pack-slant .home-meta {
  left: 20.5vw;
  top: 48.5vh;
  width: 24vw;
  text-align: left;
}
.pack-slant .home-title { font-size: clamp(26px, 2.4vw, 34px); font-style: italic; transform: skewX(-6deg); transform-origin: left center; }
.pack-slant .home-meta-no { display: none; }
.pack-slant .home-lyric { display: none; }
.pack-slant .home-giant { display: none; }
.home-queue {
  position: absolute;
  z-index: 6;
  left: 8.5vw;
  top: 66.5vh;
  width: 23vw;
  display: flex;
  flex-direction: column;
}
.home-queue-row {
  position: relative;
  display: grid;
  grid-template-columns: 36px 1fr auto 10px;
  align-items: center;
  gap: 10px;
  padding: 7px 12px 7px 10px;
  border: none;
  border-top: 1px solid rgba(255, 255, 255, 0.08);
  background: transparent;
  color: var(--text-2);
  font-size: 13px;
  text-align: left;
  cursor: pointer;
  clip-path: polygon(1.5% 0, 100% 0, 98.5% 100%, 0 100%);
  transition: background var(--dur-move) var(--ease-standard), color var(--dur-move) var(--ease-standard);
}
.home-queue-row:last-child { border-bottom: 1px solid rgba(255, 255, 255, 0.08); }
.home-queue-row:hover { background: rgba(255, 255, 255, 0.06); color: var(--text-0); }
.home-queue-row.is-focus {
  background: linear-gradient(90deg, var(--cover-soft), rgba(255, 255, 255, 0.03));
  color: var(--text-0);
  box-shadow: inset 3px 0 0 var(--cover-accent);
}
.home-queue-no { font-variant-numeric: tabular-nums; letter-spacing: 0.12em; color: var(--text-3); }
.home-queue-row.is-focus .home-queue-no { color: var(--cover-accent); }
.home-queue-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.home-queue-artist { font-size: 11.5px; color: var(--text-3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 8vw; }
.home-queue-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--cover-accent); box-shadow: 0 0 10px var(--cover-glow); }

/* ---------- misthand 雾字跳动：右大卡 + 左竖排艺人 + 纵向卡列 ---------- */
.home-mist { z-index: 1; overflow: hidden; }
.home-mist-band {
  position: absolute;
  left: -10vw;
  width: 120vw;
  height: 34vh;
  border-radius: 50%;
  background: radial-gradient(ellipse at center, rgba(226, 234, 240, 0.13), transparent 68%);
  filter: blur(18px);
}
.home-mist-band.is-a { top: 6vh; animation: home-mist-drift 19s ease-in-out infinite alternate; }
.home-mist-band.is-b { bottom: 2vh; opacity: 0.75; animation: home-mist-drift 24s ease-in-out infinite alternate-reverse; }
@keyframes home-mist-drift { from { transform: translateX(-3vw); } to { transform: translateX(3vw); } }
.home-mist-fog {
  position: absolute;
  left: 23vw;
  top: 0;
  bottom: 0;
  width: 28vw;
  background: linear-gradient(180deg, rgba(10, 13, 17, 0.92), transparent 26%, transparent 74%, rgba(10, 13, 17, 0.92));
}
.pack-misthand .home-vertical {
  left: 9.5vw;
  z-index: 3;
  height: 84vh;
  display: flex;
  align-items: center;
  justify-content: center;
  white-space: nowrap;
  font-size: clamp(26px, 2.9vw, 40px);
  letter-spacing: 0.42em;
  color: rgba(232, 240, 244, 0.34);
  text-shadow: 0 0 34px var(--cover-glow);
}
.pack-misthand .home-card.is-center {
  transform: translate(-50%, -50%) translateX(17vw) translateY(-5vh) scale(1.05);
}
.pack-misthand .home-card.is-side {
  /* 纵向卡列：±1 上下邻卡，±2 没入上下雾里 */
  transform: translate(-50%, -50%) translateX(-13vw)
    translateY(calc(var(--offset) * 25vh))
    rotate(calc(var(--offset) * 1.6deg))
    scale(calc(0.6 - var(--dist) * 0.11));
  opacity: calc(0.62 - var(--dist) * 0.2); /* 深雾去拥挤：邻卡退进雾里（手机侧卡 .32 口径） */
  filter: saturate(calc(0.85 - var(--dist) * 0.18)) brightness(calc(1 - var(--dist) * 0.22))
    blur(calc(var(--dist) * 1.1px));
}
.pack-misthand .home-card-hit { border-radius: 38px; }
.pack-misthand .home-meta { left: 67vw; top: 64.5vh; width: min(560px, 52vw); }
.pack-misthand .home-title { font-family: var(--font-serif); font-weight: 400; letter-spacing: 0.18em; }
.pack-misthand .home-giant { display: none; }

/* 切歌放慢丝滑（PC 同步手机 2026-12-13）：slant/misthand 原卡位
   .48s 前冲、歌名 .30s，读起来又快又跳。只这两套拉长到 .82s 级
   并换更匀的缓动（手机 cardInSlow/metaInSlow 同参数），背景
   crossfade 在 FluidBackground 同步拉长到 .88s；只动
   transform/opacity/filter，拖拽中 transition:none 不受影响。 */
.pack-slant .home-card, .pack-misthand .home-card {
  transition: transform .82s cubic-bezier(.25,.72,.24,1),
    opacity .78s cubic-bezier(.25,.72,.24,1),
    filter .78s cubic-bezier(.25,.72,.24,1);
}
.pack-slant .home-meta, .pack-misthand .home-meta {
  animation: home-meta-in .68s cubic-bezier(.25,.72,.24,1) .09s backwards;
}
@media (prefers-reduced-motion: reduce) {
  .pack-slant .home-card, .pack-misthand .home-card { transition-duration: var(--dur-fast); }
  .pack-slant .home-meta, .pack-misthand .home-meta { animation: none; }
}

/* ---------- free 雾中展柜：CoverFlow 弧形纵深 + 倒影 ---------- */
.home-floor { z-index: 1; overflow: hidden; }
.home-floor-glow {
  position: absolute;
  left: 50%;
  bottom: 4vh;
  width: 76vw;
  height: 24vh;
  transform: translateX(-50%);
  border-radius: 50%;
  background: radial-gradient(ellipse at center, var(--cover-glow), transparent 66%);
  opacity: 0.5;
  filter: blur(24px);
}
.home-floor-line {
  position: absolute;
  left: 8vw;
  right: 8vw;
  bottom: 24.5vh;
  height: 1px;
  background: linear-gradient(90deg, transparent, rgba(244, 246, 245, 0.28), transparent);
}
.pack-free .home-cards { perspective: 1250px; }
.pack-free .home-card { transform-style: preserve-3d; }
.pack-free .home-card.is-center {
  transform: translate(-50%, -50%) translateY(-9vh) scale(1.03);
}
.pack-free .home-card.is-side {
  /* 弧形纵深：侧卡转身朝向中央并退到后方，越远越小越暗 */
  transform: translate(-50%, -50%)
    translateX(calc(var(--offset) * 19vw))
    translateY(calc(var(--dist) * 2.4vh - 9vh))
    translateZ(calc(var(--dist) * -170px))
    rotateY(calc(var(--offset) * -48deg))
    scale(calc(1 - var(--dist) * 0.05));
  opacity: calc(1 - var(--dist) * 0.17);
}
.pack-free .home-card-hit {
  border-radius: 14px;
  -webkit-box-reflect: below 12px linear-gradient(transparent 58%, rgba(255, 255, 255, 0.26));
}
.pack-free .home-meta { top: 76.5vh; }
.pack-free .home-giant {
  bottom: auto;
  top: 6vh;
  font-size: clamp(52px, 7vw, 104px);
  -webkit-text-stroke-color: rgba(244, 246, 245, 0.07);
}

/* ---------- bravais 无界拼贴：整面不等大磁贴墙 + 中央膨胀格 ----------
   无边距无顶栏，封面即界面；邻格变暗退让，中央格全彩+取色描边发光，
   格内长出歌名/歌词一行/播放钮/展开钮/进度。中央格上移避开底部胶囊。 */
.bravais-wrap { position: absolute; inset: 0; z-index: 2; overflow: hidden; background: #040506; }
.bravais-wall {
  position: absolute;
  background: #040506;
  cursor: grab;
  will-change: transform;
  touch-action: none;
}
.home-stage.is-dragging .bravais-wall { transition: none; cursor: grabbing; }
.bravais-tile {
  position: absolute;
  padding: 0; border: none;
  background: transparent;
  overflow: hidden;
  cursor: pointer;
  transition: transform 880ms cubic-bezier(0.22, 1.14, 0.36, 1), width 880ms cubic-bezier(0.22, 1.14, 0.36, 1), height 880ms cubic-bezier(0.22, 1.14, 0.36, 1), opacity 420ms ease;
  transition-delay: var(--sq-delay, 0ms);
  will-change: transform;
}
.bravais-tile-cover {
  position: absolute; inset: 1.5px;
  width: 100%; height: 100%;
  object-fit: cover; display: block;
  filter: brightness(0.55) saturate(0.7);
  transition: filter 460ms var(--ease-out), transform 620ms cubic-bezier(0.22, 1.18, 0.36, 1);
}
.bravais-tile:hover .bravais-tile-cover { filter: brightness(0.9) saturate(0.96); transform: scale(1.13); }
.bravais-tile.is-focus-track .bravais-tile-cover { filter: brightness(0.72) saturate(0.85); }
.bravais-tile.is-focus-track::after {
  content: ''; position: absolute; inset: 0; z-index: 2; pointer-events: none;
  box-shadow: inset 0 0 0 2px var(--cover-accent);
}
.bravais-tile-cover--empty {
  display: grid; place-items: center;
  font-family: var(--font-serif); font-size: 44px;
  color: rgba(244, 246, 245, 0.4);
  background: linear-gradient(155deg, hsl(320 26% 24%), hsl(260 30% 12%));
}
.bravais-tile-shade {
  position: absolute; inset: 1.5px; pointer-events: none;
  background: linear-gradient(180deg, transparent 58%, rgba(3, 4, 6, 0.62));
}
.bravais-tile-name {
  position: absolute; left: 10px; right: 8px; bottom: 8px;
  font-size: 11px; letter-spacing: 0.06em; text-align: left;
  color: rgba(244, 246, 245, 0.85);
  text-shadow: 0 1px 8px rgba(0, 0, 0, 0.8);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  pointer-events: none;
}
.bravais-tile-playing { left: 10px; top: 10px; padding: 5px 7px; }
.bravais-vignette {
  position: absolute; inset: 0; z-index: 2; pointer-events: none;
  background:
    linear-gradient(180deg, rgba(3, 4, 6, 0.5), transparent 16%, transparent 76%, rgba(3, 4, 6, 0.72)),
    radial-gradient(ellipse 72% 62% at 50% 44%, transparent 52%, rgba(3, 4, 6, 0.5));
}
.bravais-focus {
  position: absolute; z-index: 3;
  transition: left 880ms cubic-bezier(0.22, 1.14, 0.36, 1), top 880ms cubic-bezier(0.22, 1.14, 0.36, 1), transform 480ms cubic-bezier(0.22, 1, 0.36, 1), opacity 380ms ease;
  border-radius: 14px;
  overflow: hidden;
  background: #0c1016;
  box-shadow: 0 44px 120px rgba(0, 0, 0, 0.68), 0 0 0 1.5px var(--cover-accent),
    0 0 72px var(--cover-glow, transparent);
  will-change: transform, opacity;
}
.bravais-focus-cover { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; display: block; }
.bravais-focus-cover--empty {
  display: grid; place-items: center;
  font-family: var(--font-serif); font-size: 110px;
  color: rgba(244, 246, 245, 0.42);
  background: linear-gradient(155deg, hsl(320 26% 26%), hsl(260 30% 13%));
}
.bravais-focus-shade {
  position: absolute; inset: 0; pointer-events: none;
  background: linear-gradient(180deg, rgba(3, 4, 6, 0.18), transparent 34%, transparent 48%, rgba(3, 4, 6, 0.82) 88%);
}
.bravais-focus-info {
  position: absolute; left: 24px; right: 104px; bottom: 22px; z-index: 2;
  pointer-events: none;
  animation: bravais-info-in 560ms cubic-bezier(0.22, 1.18, 0.36, 1);
}
@keyframes bravais-info-in {
  from { opacity: 0; transform: translateY(14px); }
  to { opacity: 1; transform: translateY(0); }
}
.bravais-focus-label {
  margin: 0 0 7px;
  font-size: 10.5px; letter-spacing: 0.32em;
  color: rgba(244, 246, 245, 0.78);
}
.bravais-focus-label span { margin-left: 10px; letter-spacing: 0.14em; color: rgba(244, 246, 245, 0.5); font-variant-numeric: tabular-nums; }
.bravais-focus-title {
  margin: 0;
  font-size: clamp(25px, 2.7vw, 38px); font-weight: 600; line-height: 1.16; letter-spacing: 0.03em;
  color: #f6f8f7; text-shadow: 0 4px 30px rgba(0, 0, 0, 0.65);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.bravais-focus-artist {
  margin: 7px 0 0;
  font-size: 12.5px; letter-spacing: 0.08em;
  color: rgba(244, 246, 245, 0.74);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.bravais-focus-lyric {
  margin: 10px 0 0;
  font-family: var(--font-serif); font-size: 15px; letter-spacing: 0.05em;
  color: rgba(244, 246, 245, 0.94); text-shadow: 0 2px 18px rgba(0, 0, 0, 0.8);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  animation: bravais-info-in 420ms var(--ease-out);
}
.bravais-play-btn { right: 20px; bottom: 20px; width: 56px; height: 56px; }

.bravais-focus:hover .bravais-expand-btn { opacity: 1; }
.bravais-progress {
  position: absolute; left: 0; right: 0; bottom: 0; z-index: 2;
  height: 3px; background: rgba(244, 246, 245, 0.16); pointer-events: none;
}
.bravais-progress i {
  display: block; height: 100%;
  background: var(--cover-accent);
  transform-origin: left center;
  transition: transform 240ms linear;
}
.pack-bravais .home-terrain { opacity: 0.1; }
.wall-ghost { position: absolute; z-index: 4; overflow: hidden; border-radius: 8px; pointer-events: none; transition: transform 880ms cubic-bezier(0.22, 1.14, 0.36, 1), opacity 880ms cubic-bezier(0.22, 1, 0.36, 1);
  box-shadow: 0 30px 80px rgba(0,0,0,.6), 0 0 0 2px rgba(255,255,255,.85); will-change: transform, opacity; }
.wall-ghost-cover { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; display: block; }

/* ---------- rhythm 律动海报：规则等大拼贴墙 + 中央膨胀小播放器 ----------
   Folia 经典三态（clean-room 借鉴形态）：7 列规则网格铺满出血、直角、
   3px 黑缝、邻格压暗去饱和、格内左上序号+左下歌名/歌手、边缘裁切；
   中央焦点格原地膨胀成大方格小播放器（略偏左、全彩、封面取色描边
   发光+曲风第二色），格内长出标签/歌名/歌手/歌词三行/内嵌控制/进度线。
   与 bravais 区别：rhythm 等大规则网格+大中央格，bravais 不等大磁贴。 */
.rhythm-wrap { position: absolute; inset: 0; z-index: 2; overflow: hidden; background: #030304; }
.rhythm-wall {
  position: absolute;
  background: #030304;
  cursor: grab;
  will-change: transform;
  touch-action: none;
}
.home-stage.is-dragging .rhythm-wall { transition: none; cursor: grabbing; }
.rhythm-tile {
  position: absolute;
  padding: 0; border: none; border-radius: 0;
  background: transparent;
  overflow: hidden;
  cursor: pointer;
  transition: transform 880ms cubic-bezier(0.22, 1.14, 0.36, 1), opacity 420ms ease;
  transition-delay: var(--sq-delay, 0ms);
  will-change: transform;
}
.rhythm-tile-cover {
  position: absolute; inset: 1.5px;
  width: 100%; height: 100%;
  object-fit: cover; display: block;
  
  transition: filter 460ms var(--ease-out), transform 620ms cubic-bezier(0.22, 1.18, 0.36, 1);
}
.rhythm-tile:hover .rhythm-tile-cover { filter: brightness(0.94) saturate(0.98); transform: scale(1.13); }
.rhythm-tile.is-focus-track .rhythm-tile-cover { filter: brightness(0.8) saturate(0.85); }
.rhythm-tile.is-focus-track::after {
  content: ''; position: absolute; inset: 0; z-index: 2; pointer-events: none;
  box-shadow: inset 0 0 0 2px var(--cover-accent);
}
.rhythm-tile-cover--empty {
  display: grid; place-items: center;
  font-family: var(--font-serif); font-size: 44px;
  color: rgba(244, 246, 245, 0.4);
  background: linear-gradient(155deg, hsl(320 26% 24%), hsl(260 30% 12%));
}
.rhythm-tile-shade {
  position: absolute; inset: 1.5px; pointer-events: none;
  background: linear-gradient(180deg, rgba(3, 4, 6, 0.34), transparent 30%, transparent 56%, rgba(3, 4, 6, 0.68));
}
.rhythm-tile-no {
  position: absolute; left: 10px; top: 8px; z-index: 1;
  font-size: 10.5px; letter-spacing: 0.18em; font-variant-numeric: tabular-nums;
  color: rgba(244, 246, 245, 0.82);
  text-shadow: 0 1px 8px rgba(0, 0, 0, 0.85);
  pointer-events: none;
}
.rhythm-tile-meta {
  position: absolute; left: 10px; right: 8px; bottom: 8px; z-index: 1;
  display: flex; flex-direction: column; gap: 1px;
  text-align: left; pointer-events: none;
}
.rhythm-tile-meta b {
    letter-spacing: 0.04em;
  color: rgba(246, 248, 247, 0.94);
  text-shadow: 0 1px 10px rgba(0, 0, 0, 0.85);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.rhythm-tile-meta i {
  font-style: normal;  letter-spacing: 0.06em;
  color: rgba(244, 246, 245, 0.62);
  text-shadow: 0 1px 8px rgba(0, 0, 0, 0.85);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.rhythm-tile-playing { left: auto; right: 10px; top: 10px; padding: 5px 7px; z-index: 1; }
.rhythm-vignette {
  position: absolute; inset: 0; z-index: 2; pointer-events: none;
  
}
.rhythm-focus {
  position: absolute; z-index: 3;
  transition: left 880ms cubic-bezier(0.22, 1.14, 0.36, 1), top 880ms cubic-bezier(0.22, 1.14, 0.36, 1), transform 480ms cubic-bezier(0.22, 1, 0.36, 1), opacity 380ms ease;
  
  overflow: hidden;
  background: #0c1016;
  
  will-change: transform, opacity;
}
.rhythm-focus-cover {
  position: absolute; inset: 0; width: 100%; height: 100%;
  object-fit: cover; display: block;
  filter: saturate(1.06);
}
.rhythm-focus-cover--empty {
  display: grid; place-items: center;
  font-family: var(--font-serif); font-size: 120px;
  color: rgba(244, 246, 245, 0.42);
  background: linear-gradient(155deg, hsl(320 26% 26%), hsl(260 30% 13%));
}
.rhythm-focus-shade {
  position: absolute; inset: 0; pointer-events: none;
  
}
.rhythm-focus-info {
  position: absolute;    z-index: 2;
  pointer-events: none;
  animation: bravais-info-in 560ms cubic-bezier(0.22, 1.18, 0.36, 1);
}
.rhythm-focus-label {
  margin: 0 0 8px;
  font-size: 10.5px; letter-spacing: 0.32em;
  color: rgba(244, 246, 245, 0.84);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.rhythm-focus-label span { letter-spacing: 0.14em; color: rgba(244, 246, 245, 0.54); font-variant-numeric: tabular-nums; }
.rhythm-focus-label .rhythm-focus-mood { margin-left: 12px; color: var(--mood-accent); letter-spacing: 0.24em; }
.rhythm-focus-title {
  margin: 0;
    line-height: 1.14; letter-spacing: 0.03em;
  color: #f6f8f7; text-shadow: 0 4px 34px rgba(0, 0, 0, 0.68);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.rhythm-focus-artist {
  margin: 7px 0 0;
   letter-spacing: 0.08em;
  color: rgba(244, 246, 245, 0.74);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.rhythm-focus-lyrics { margin-top: 16px; }
.rhythm-lyric-side {
  margin: 0; min-height: 1.5em;   
  font-size: 14.5px; line-height: 1.5; letter-spacing: 0.05em;
  color: rgba(244, 246, 245, 0.42);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.rhythm-lyric-current {
  margin: 2px 0;
  font-size: clamp(19px, 1.9vw, 29px);
  font-weight: var(--mood-weight, 700);
  line-height: 1.28; letter-spacing: 0.03em;
  color: #fff; text-shadow: 0 3px 28px rgba(0, 0, 0, 0.72);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.rhythm-lyric-char { display: inline-block; transition: color 240ms var(--ease-standard), opacity 240ms var(--ease-standard), transform 300ms cubic-bezier(0.34, 1.56, 0.64, 1); }
.rhythm-lyric-char.is-unsung { color: rgba(244, 246, 245, 0.52); }
.rhythm-lyric-char.is-sung { color: #fff; }
.rhythm-lyric-char.is-current {
  color: #fff; transform: translateY(-0.06em) scale(1.13);
  text-shadow: 0 0 24px var(--mood-accent), 0 3px 28px rgba(0, 0, 0, 0.72);
  outline: 1px dashed rgba(255, 255, 255, 0.75); outline-offset: 4px; border-radius: 3px;
}
.rhythm-focus-controls {
  position: absolute;   z-index: 3;
  display: flex; align-items: center; 
}
.rhythm-play-btn { position: relative; right: auto; bottom: auto;   }
.rhythm-expand-btn { position: relative; right: auto; top: auto;   opacity: 0.9; }
.rhythm-focus:hover .rhythm-expand-btn { opacity: 1; }
.rhythm-progress {
  position: absolute; left: 0; right: 0; bottom: 0; z-index: 2;
  height: 3px; background: rgba(244, 246, 245, 0.16); pointer-events: none;
}
.rhythm-progress i {
  display: block; height: 100%;
  background: linear-gradient(90deg, var(--cover-accent), var(--mood-accent));
  transform-origin: left center;
  transition: transform 240ms linear;
}
/* 曲风微调（只动中央格气质，不动布局/控件）：古风衬线疏字距、摇滚更重、
   夜晚封面压暗、电子标签走强调色 */
.pack-rhythm[data-mood='guofeng'] .rhythm-lyric-current { font-family: var(--font-serif); letter-spacing: 0.12em; }
.pack-rhythm[data-mood='rock'] .rhythm-focus-title { font-weight: 900; }
.pack-rhythm[data-mood='night'] .rhythm-focus-cover { filter: saturate(0.88) brightness(0.92); }
.pack-rhythm[data-mood='electronic'] .rhythm-focus-label { color: var(--mood-accent); }
.pack-rhythm .home-terrain { opacity: 0.08; }
@media (max-height: 720px) {
  .rhythm-focus-info { left: 20px; right: 140px; bottom: 20px; }
  .rhythm-focus-lyrics { margin-top: 10px; }
  .rhythm-lyric-side { font-size: 13px; }
}

@media (max-height: 720px) {
  .home-giant { display: none; }
  .home-queue { top: 65vh; }
  .home-queue-row { padding: 5px 12px 5px 10px; }
  .home-queue-artist { display: none; }
  .pack-free .home-meta { top: 77vh; }
  .pack-misthand .home-meta { top: 66vh; }
}
/* 拖墙中：展开砖收起让整墙成为主角，松手恢复（墙停在拖到的位置） */

.home-stage.is-wall-dragging .bravais-vignette,
.home-stage.is-wall-dragging .rhythm-vignette { opacity: 0.35; }
.bravais-vignette, .rhythm-vignette { transition: opacity 420ms ease; }
/* 点击挤开：邻格 transform 850ms 轻弹簧外推让位，按距离 stagger；
   中央大卡白描边、整卡可点（再点进播放页），展开箭头落底部控制条 */
.bravais-tile, .rhythm-tile {
  transition: transform 850ms cubic-bezier(0.22, 1.14, 0.36, 1);
  transition-delay: var(--sq-delay, 0ms);
  will-change: transform;
}
.bravais-focus, .rhythm-focus {
  cursor: pointer;
  box-shadow: 0 44px 120px rgba(0, 0, 0, 0.68), 0 0 0 2px rgba(255, 255, 255, 0.92),
    0 0 72px var(--cover-glow, transparent);
}
.bravais-expand-btn { right: 88px; top: auto; bottom: 28px; opacity: 0.92; }
/* 展开转场（墙包）：整墙变暗淡出到近黑约 0.5 秒，不做共享元素放大 */
.bravais-wall, .rhythm-wall, .bravais-vignette, .rhythm-vignette {
  transition: opacity 500ms cubic-bezier(0.4, 0, 0.2, 1), filter 500ms cubic-bezier(0.4, 0, 0.2, 1);
}
.home-stage.phase-opening .bravais-wall, .home-stage.phase-opening .rhythm-wall,
.home-stage.phase-closing .bravais-wall, .home-stage.phase-closing .rhythm-wall {
  opacity: 0.06; filter: brightness(0.32) saturate(0.6);
}
.home-stage.phase-opening .bravais-focus, .home-stage.phase-opening .rhythm-focus,
.home-stage.phase-closing .bravais-focus, .home-stage.phase-closing .rhythm-focus {
  opacity: 0.1; transform: scale(0.985);
}
@media (prefers-reduced-motion: reduce) {
  .home-card, .home-cards, .bravais-wall, .bravais-tile-cover, .rhythm-wall, .rhythm-tile-cover { transition-duration: var(--dur-fast); }
  .home-meta, .home-lyric, .home-mist-band, .bravais-focus-info, .bravais-focus-lyric, .rhythm-focus-info { animation: none; }
}
/* ===== 主页墙 2026-12-12 二修（用户：还是跟上一个一样）=====
   抽帧诊断：拖动时中央卡淡出缩小、露出 3×3 黑洞（最扎眼）；
   点击挤开被 pan 抵消看不见；中央卡圆角大标题+歌词行像悬浮卡，
   不像参考里嵌在墙中的 3×3 格（底部一条信息带）。 */
.home-stage.is-wall-dragging .bravais-focus,
.home-stage.is-wall-dragging .rhythm-focus { transform: none; opacity: 1; pointer-events: none; }
.rhythm-tile-cover { filter: brightness(0.86) saturate(0.92); }
.rhythm-tile-no { display: none; }
.rhythm-tile-meta b { font-size: 11px; font-weight: 600; }
.rhythm-tile-meta i { font-size: 10px; opacity: 0.75; }
.rhythm-vignette {
  background: linear-gradient(180deg, rgba(3,4,6,0.34), transparent 14%, transparent 84%, rgba(3,4,6,0.5));
}
.rhythm-focus {
  border-radius: 3px;
  box-shadow: 0 18px 54px rgba(0,0,0,0.55), 0 0 0 2px rgba(255,255,255,0.92);
}
.rhythm-focus-label, .rhythm-focus-lyrics { display: none; }
.rhythm-focus-info { left: 16px; right: 118px; bottom: 14px; }
.rhythm-focus-title { font-size: 20px; font-weight: 700; }
.rhythm-focus-artist { font-size: 12px; margin-top: 3px; }
.rhythm-focus-shade {
  background: linear-gradient(180deg, transparent 52%, rgba(3,4,6,0.78) 92%);
}
.rhythm-play-btn { width: 44px; height: 44px; }
.rhythm-expand-btn { width: 36px; height: 36px; }
.rhythm-focus-controls { right: 14px; bottom: 14px; gap: 8px; }
/* 封面白边裁切（2026-12-12 用户问「如果呢」边边有白的：该封面原图
   本身白底，另有封面带白框）：墙格/中央卡封面统一 object-fit cover
   并放大 7% 裁掉边缘，任何封面不带白边入墙。 */
.rhythm-tile-cover, .bravais-tile-cover { transform: scale(1.07); }
.rhythm-focus-cover, .bravais-focus-cover { transform: scale(1.07); }

/* ===== p1/p2 主页随封面变色（2026-12-13 用户：p1 根据背景变颜色、
   所有 UI 跟背景/风格走；2026-12-14 PC 先行）播放页 p1/p2 已吃
   封面 token，主页这几处还是写死中性色：slant 面板底 rgba(16,20,26)、
   mist 雾带 rgba(226,234,240)、卡列雾化 rgba(10,13,17)、竖排字
   rgba(232,240,244)——换封面主页氛围不变，进出播放页像两个 app。
   改吃焦点封面 deep/fog/glow（stageStyle 已下发，插值溶接），
   排版/形态/动效不动，p3/p4/p5 不碰。 */
.home-slant-panel {
  background:
    linear-gradient(100deg, var(--cover-soft), transparent 72%),
    linear-gradient(180deg,
      color-mix(in srgb, var(--cover-deep, #10141a) 82%, rgba(0, 0, 0, 0.55)),
      color-mix(in srgb, var(--cover-deep, #090c10) 88%, rgba(0, 0, 0, 0.62)));
}
.home-mist-band {
  background: radial-gradient(ellipse at center,
    color-mix(in srgb, var(--cover-fog, #e2eaf0) 20%, transparent), transparent 68%);
}
.home-mist-fog {
  background: linear-gradient(180deg,
    color-mix(in srgb, var(--cover-deep, #0a0d11) 92%, transparent),
    transparent 26%, transparent 74%,
    color-mix(in srgb, var(--cover-deep, #0a0d11) 92%, transparent));
  /* 雾柱左右羽化：此前只有纵向渐变，截图能看到两条竖直硬边 */
  -webkit-mask-image: linear-gradient(90deg, transparent, #000 22%, #000 78%, transparent);
  mask-image: linear-gradient(90deg, transparent, #000 22%, #000 78%, transparent);
}
.pack-misthand .home-vertical {
  color: color-mix(in srgb, var(--cover-fog, #e8f0f4) 42%, transparent);
}
</style>
