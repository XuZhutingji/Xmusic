/**
 * 3.2.0 风格包（clean-room 原创）：五套完整搭配，与手机端同 id / 同名 / 同顺序。
 * 风格只换舞台母题 + 主页排版骨架，按钮位置与点击模型全套一致（见计划
 * research/ui-system-32-plan.md）：左上菜单开抽屉、单击卡选中展开中间态、
 * 中间态点播放播放 / 点展开全屏、双击卡直接播放进舞台、舞台单击空白显隐控件。
 * 桌面壁纸包已删除：旧存档 'desktop' / 'wallpaper' 一律迁移到斜切舞台。
 */
import type { LyricsModeId } from './lyricsModes'
import type { ThemeId } from './themes'

export type StylePackId = 'slant' | 'misthand' | 'rhythm' | 'free' | 'bravais'

export interface StylePackDef {
  id: StylePackId
  name: string
  hint: string
  home: string
  playing: string
  themeId: ThemeId
  homeView: 'carousel' | 'wall'
  lyricsMode: LyricsModeId | null
  /** 配套播放模式池：随歌哈希在池内变，不千篇一律 */
  lyricsPool: LyricsModeId[]
}

export const STYLE_PACKS: StylePackDef[] = [
  {
    id: 'slant', name: '斜切舞台', hint: '左斜切详情+编号列+右倾斜墙 / 斜切面板舞台',
    home: '左斜切详情面板 · 编号曲目列 · 右 3D 倾斜专辑墙', playing: '墨迹残影：浅雾底深墨大字自由落位 · 已唱行残影',
    themeId: 'xinxiang', homeView: 'wall', lyricsMode: 'walllist', lyricsPool: ['walllist'],
  },
  {
    id: 'misthand', name: '雾字跳动', hint: '右大卡+竖排艺人+纵向卡列 / 雾带辉光歌词',
    home: '右大卡 · 左竖排艺人 · 纵向雾中卡列', playing: '字母漂浮拼合：深雾光柱随封面变色 · 发光衬线字',
    themeId: 'liuguang', homeView: 'carousel', lyricsMode: 'floatjoin', lyricsPool: ['floatjoin'],
  },
  {
    // Folia 经典三态（clean-room 借鉴形态）：规则等大拼贴墙 → 中央格原地
    // 膨胀成小播放器 → 全屏封面溶解氛围 + 巨字歌词。歌词形态池是曲风池
    // （genreMood.ts）的并集，实际按曲风收窄：慢歌横排/弧线、摇滚散布、
    // 古风竖排、电子取景框/圆环……不千篇一律。
    id: 'rhythm', name: '律动海报', hint: '规则拼贴墙+中央膨胀小播放器 / 对角手写大字+右侧悬浮封面卡',
    home: '整面规则拼贴墙出血 · 中央格膨胀小播放器 · 格内歌词三行', playing: '对角手写：亮雾底深墨大字右上散布 · 旧句左下锚点 · 右侧悬浮封面卡',
    themeId: 'qunchang', homeView: 'wall', lyricsMode: 'brushdiag',
    lyricsPool: ['brushdiag'],
  },
  {
    id: 'free', name: '雾中展柜', hint: 'CoverFlow 纵深+倒影展柜 / 运镜海报空间',
    home: 'CoverFlow 弧形纵深 · 倒影 · 地光展柜', playing: '运镜海报：字簇散布世界坐标 · 相机整首推进横移 · 前景光带扫过遮挡',
    themeId: 'liuguang', homeView: 'carousel', lyricsMode: 'camspace', lyricsPool: ['camspace'],
  },
  {
    id: 'bravais', name: '无界拼贴', hint: '整面不等大磁贴墙+中央膨胀小播放器 / 拼贴溶解巨字歌词',
    home: '无边距磁贴墙铺满 · 中央格原地膨胀 · 拖墙浏览', playing: '拼贴墙溶解成氛围底 · 巨字歌词占满',
    themeId: 'fuming', homeView: 'wall', lyricsMode: 'poster', lyricsPool: ['poster','immersive'],
  },
]

export function stylePackDef(id: StylePackId): StylePackDef {
  return STYLE_PACKS.find(p => p.id === id) ?? STYLE_PACKS[0]!
}
export function isStylePackId(v: string | null): v is StylePackId {
  return STYLE_PACKS.some(p => p.id === v)
}
/** 旧存档迁移：星尘选框→律动海报；桌面壁纸/旧壁纸融合→斜切舞台（3.2 删除壁纸包） */
export function migrateStylePackId(v: string | null): StylePackId {
  if (v === 'stardust') return 'rhythm'
  if (v === 'desktop' || v === 'wallpaper') return 'slant'
  return isStylePackId(v) ? v : 'slant'
}
