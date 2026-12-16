import { defineStore } from 'pinia'
import {
  nextLyricsMode,
  pickLyricsMode,
  hashTrackId,
  type LyricsModeId,
} from '../lyricsModes'
import { nextTheme, type ThemeId } from '../themes'
import { migrateStylePackId, stylePackDef, type StylePackId } from '../stylePacks'
import { pickMoodLyricsMode, type GenreMoodInput } from '../genreMood'

const PACK_KEY = 'xmusic-style-pack'
function savedPack(): StylePackId {
  try { return migrateStylePackId(localStorage.getItem(PACK_KEY)) } catch { return 'slant' }
}

/**
 * 0.4.0 新增的纯 UI 状态（0.5.0 模式池扩到十一种）（不改任何已有 store 字段语义）：
 * - 命令面板（Ctrl+K）开关
 * - 主界面是否在预览非播放曲（驱动底部迷你胶囊位置与点击行为）
 * - 「回到正在播放卡」请求计数（迷你胶囊点击 → HomeStage 监听）
 * - 歌词模式手动覆盖（只对覆盖时的那首歌生效，换歌回到按歌哈希选择）
 */
export const useUiStore = defineStore('ui', {
  state: () => ({
    commandPaletteOpen: false,
    /** 主界面中央卡正在预览的不是正在播放的曲目 */
    homePreviewing: false,
    /** 每次请求回到播放卡 +1，HomeStage watch 后聚焦播放曲 */
    focusPlayingToken: 0,
    /** 手动覆盖的歌词模式及其所属曲目；曲目不匹配时视为无覆盖 */
    lyricsOverrideTrackId: '',
    lyricsOverrideMode: null as LyricsModeId | null,
    /** 主页↔播放页共享元素转场阶段（0.7.0）：墙卡退散/内容延迟淡入据此驱动 */
    stagePhase: 'home' as 'home' | 'opening' | 'playing' | 'closing',
    /** 2.7.0 三态共享元素锚点：小播放器封面 rect，全屏展开/Esc 收回都以它为几何原点 */
    stageOrigin: null as { left: number; top: number; width: number; height: number } | null,
    /** 桌面歌词小窗开关状态 */
    desktopLyricsOn: false,
    /** 壁纸播放器样机（3.14 实验，默认关，设置里开；透明全屏近似桌面融合） */
    wallpaperProtoOn: false,
    /** 圆环光标：用户明确鼠标移动不要圆圈效果，默认关且不挂载、不留开关入口 */
    ringCursorOn: false,
    /** 1.0.0 主界面形态：雾中展柜纵深轮播（默认）/ 封面墙 */
    homeView: stylePackDef(savedPack()).homeView as 'carousel' | 'wall',
    /** 1.0.0 命名主题（与歌词模式解耦） */
    themeId: stylePackDef(savedPack()).themeId as ThemeId,
    /** 粒子地形沉浸层开关 */
    particleTerrainOn: true,
    blankMode: false,
    voxelSkinOn: false,
    queueWallOn: false,
    staffProgressOn: false,
    emotionAutoPack: false,
    /** 左侧巨字歌手/歌单面板 */
    artistPanelOpen: false,
    /** 1.1.0 风格包：一套主界面+配套播放界面，一键整套切换（持久化） */
    stylePackId: savedPack() as StylePackId,
    /** 风格切换转场计数（App 监听做雾面交叉淡入） */
    packTransitionToken: 0,
    /** 右下圆钮面板（唯一功能入口）：开关 + 当前 tab，全风格/两空间位置锁死 */
    panelOpen: false,
    panelTab: 'queue' as 'queue' | 'playlists' | 'style' | 'lyrics' | 'sound' | 'custom' | 'more',
    /** 每日音乐盲盒无缝浮层（启动自动弹一次+主页左下小胶囊，无取消按钮点外面关） */
    blindBoxOpen: false,
    /** 主页焦点曲封面：流体背景取色源（播放页改用正在播放曲） */
    ambientCoverUrl: '',
    /** 主页拖墙中：搜索胶囊与底部迷你播放器淡入（HomeStage 写、App 读） */
    wallDragging: false,
    ambientTitle: '',
  }),
  actions: {
    async toggleDesktopLyrics() {
      this.desktopLyricsOn = await window.api.toggleDesktopLyrics()
      return this.desktopLyricsOn
    },
    async toggleWallpaperProto() {
      try {
        this.wallpaperProtoOn = await window.api.setWallpaperProto(!this.wallpaperProtoOn)
      } catch {
        // IPC 失败保持原状态
      }
      return this.wallpaperProtoOn
    },
    toggleHomeView() { this.homeView = this.homeView === 'carousel' ? 'wall' : 'carousel'; return this.homeView },
    /** 整套切换风格包：主界面形态+主题+配套歌词模式一起换，并持久化 */
    setStylePack(rawId: StylePackId): StylePackId {
      const id = migrateStylePackId(rawId)
      const def = stylePackDef(id)
      this.stylePackId = id
      this.themeId = def.themeId
      this.homeView = def.homeView
      this.lyricsOverrideTrackId = ''
      this.lyricsOverrideMode = null
      this.packTransitionToken++
      try { localStorage.setItem(PACK_KEY, id) } catch { /* 隐私模式忽略 */ }
      return id
    },
    emotionPackFor(text: string): StylePackId {
      const s = text
      if (/雪|冬|夜|雨|雾|海|梦/.test(s)) return 'misthand'
      if (/星|光|宇宙|银河/.test(s)) return 'rhythm'
      if (/手写|信|日记|回忆|旧/.test(s)) return 'misthand'
      if (/街|城|霓虹|舞|派对/.test(s)) return 'slant'
      return 'free'
    },
    cycleTheme(): ThemeId { this.themeId = nextTheme(this.themeId); return this.themeId },
    setTheme(id: ThemeId) { this.themeId = id },
    toggleParticleTerrain() { this.particleTerrainOn = !this.particleTerrainOn; return this.particleTerrainOn },
    toggleRingCursor() {
      this.ringCursorOn = !this.ringCursorOn
      return this.ringCursorOn
    },
    openPanel(tab?: 'queue' | 'playlists' | 'style' | 'lyrics' | 'sound' | 'custom' | 'more') {
      if (tab) this.panelTab = tab
      this.panelOpen = true
    },
    closePanel() { this.panelOpen = false },
    /** 右下圆钮同位开关：开=面板长出，关=同钮变 X 再点收回，一次到位 */
    togglePanel(tab?: 'queue' | 'playlists' | 'style' | 'lyrics' | 'sound' | 'custom' | 'more') {
      if (this.panelOpen && (!tab || tab === this.panelTab)) this.panelOpen = false
      else this.openPanel(tab)
    },
    toggleCommandPalette() {
      this.commandPaletteOpen = !this.commandPaletteOpen
    },
    closeCommandPalette() {
      this.commandPaletteOpen = false
    },
    requestFocusPlaying() {
      this.focusPlayingToken++
    },
    /**
     * 某首歌当前生效的歌词模式：手动覆盖（同曲）优先，否则按曲风选。
     * meta 传当前曲（歌名/歌手/专辑，播放页再带歌词样本）时走 genreMood：
     * 曲风形态池 ∩ 本套风格包池，池内按 trackId 哈希确定性选——同曲风
     * 同形态家族、不同曲风明显不同，同一首歌每次一致。不传 meta 时
     * 仍可用带歌词推断的会话缓存（见 genreMood 文件头）。
     */
    effectiveLyricsMode(trackId: string, meta?: GenreMoodInput): LyricsModeId {
      if (trackId && this.lyricsOverrideTrackId === trackId && this.lyricsOverrideMode) {
        return this.lyricsOverrideMode
      }
      const pool = stylePackDef(this.stylePackId).lyricsPool
      // 签名形态占一半：池首位是本套签名（斜置墙/漂浮拼合/巨字发光…），
      // 偶数哈希直接用签名，其余走曲风池——保证每套的脸常出现、不被交集吃掉
      // 斜切/雾字两套签名形态就是本套的脸，默认必出（变化在形态内部：落位/字号）；
      // 律动海报按曲风变，签名占 2/3；其余套签名占一半。
      if (pool?.length && ['slant', 'misthand', 'rhythm', 'free'].includes(this.stylePackId)) return pool[0]!
      // 注意：% 2 的结果只有 0/1，写 !== 2 会恒真、池内其余形态永远出不来
      if (pool?.length && trackId) {
        const h = hashTrackId(trackId)
        if (this.stylePackId === 'rhythm' ? h % 3 !== 2 : h % 2 === 0) return pool[0]!
      }
      if (pool?.length) return pickMoodLyricsMode({ ...meta, id: trackId || meta?.id }, pool).mode
      return pickLyricsMode(trackId)
    },
    /** 直接指定模式（右缘面板模式行左右箭头），覆盖只绑当前这首歌 */
    setLyricsMode(trackId: string, mode: LyricsModeId): LyricsModeId {
      this.lyricsOverrideTrackId = trackId
      this.lyricsOverrideMode = mode
      return mode
    },
    /** 手动循环切换模式，覆盖只绑当前这首歌 */
    cycleLyricsMode(trackId: string, meta?: GenreMoodInput): LyricsModeId {
      const next = nextLyricsMode(this.effectiveLyricsMode(trackId, meta))
      this.lyricsOverrideTrackId = trackId
      this.lyricsOverrideMode = next
      return next
    },
  },
})
