/** 3.2.0 移动端风格包（clean-room 原创）：五套完整搭配，与桌面同 id / 同名 / 同顺序。
 *  定义层与 desktop/src/renderer/stylePacks.ts 对齐：不只换舞台母题+主页骨架，
 *  还带主题、主页骨架类型（homeView）、播放页歌词形态与配套形态池
 *  （lyricsMode / lyricsPool）；按钮位置与点击模型全套一致。
 *  桌面壁纸包已删除：旧存档 'desktop' / 'wallpaper' 一律迁移到斜切舞台。 */
export type StylePackId = 'slant' | 'misthand' | 'rhythm' | 'free' | 'bravais'

/** 与桌面 lyricsModes.ts 同 id 集合（手机只消费本包用到的形态，元数据保持同构） */
export type LyricsModeId =
  | 'frame'
  | 'classic'
  | 'tilt'
  | 'poster'
  | 'diagonal'
  | 'chat'
  | 'immersive'
  | 'ring'
  | 'steps'
  | 'stitch'
  | 'arc'
  | 'stack'
  | 'mistcol'
  | 'walllist'
  | 'floatjoin'
  | 'giantglow'
  | 'brushdiag'
  | 'camspace'

/** 与桌面 themes.ts 同 id 集合（主题情绪空间，手机按风格包走各自底色/质感） */
export type ThemeId = 'liuguang' | 'fuming' | 'xinxiang' | 'qunchang' | 'qianwu'

/** 主页排版骨架：carousel=中央大卡+侧卡；wall=拼贴封面墙+中央膨胀格 */
export type HomeView = 'carousel' | 'wall'

export interface StylePackDef {
  id: StylePackId
  name: string
  hint: string
  home: string
  playing: string
  themeId: ThemeId
  homeView: HomeView
  lyricsMode: LyricsModeId | null
  /** 配套播放模式池：随歌哈希在池内变，不千篇一律 */
  lyricsPool: LyricsModeId[]
}

export const STYLE_PACKS: StylePackDef[] = [
  {
    id: 'slant', name: '斜切舞台', hint: '左斜切详情+编号列+右倾斜墙 / 斜切面板舞台',
    home: '左斜切详情面板 · 编号曲目列 · 右 3D 倾斜专辑墙',
    playing: '墨迹残影：浅雾底深墨大字自由落位 · 已唱行残影',
    themeId: 'xinxiang', homeView: 'wall', lyricsMode: 'walllist', lyricsPool: ['walllist'],
  },
  {
    id: 'misthand', name: '雾字跳动', hint: '右大卡+竖排艺人+纵向卡列 / 雾带辉光歌词',
    home: '右大卡 · 左竖排艺人 · 纵向雾中卡列',
    playing: '字母漂浮拼合：深雾光柱随封面变色 · 发光衬线字',
    themeId: 'liuguang', homeView: 'carousel', lyricsMode: 'floatjoin', lyricsPool: ['floatjoin'],
  },
  {
    // Folia 经典三态（clean-room 借鉴形态）：规则等大拼贴墙 → 中央格原地
    // 膨胀成小播放器 → 全屏封面溶解氛围 + 巨字歌词。歌词形态池是曲风池
    // （genreMood.ts）的并集，实际按曲风收窄：慢歌横排/弧线、摇滚散布、
    // 古风竖排、电子取景框/圆环……不千篇一律。
    id: 'rhythm', name: '律动海报', hint: '规则拼贴墙+中央膨胀小播放器 / 对角手写大字+右侧悬浮封面卡',
    home: '整面规则拼贴墙出血 · 中央格膨胀小播放器 · 格内歌词三行',
    playing: '对角手写：亮雾底深墨大字右上散布 · 旧句左下锚点 · 右侧悬浮封面卡',
    themeId: 'qunchang', homeView: 'wall', lyricsMode: 'brushdiag',
    lyricsPool: ['brushdiag'],
  },
  {
    id: 'free', name: '雾中展柜', hint: 'CoverFlow 纵深+倒影展柜 / 运镜海报空间',
    home: 'CoverFlow 弧形纵深 · 倒影 · 地光展柜',
    playing: '运镜海报：字簇散布世界坐标 · 相机整首推进横移 · 前景光带扫过遮挡',
    themeId: 'liuguang', homeView: 'carousel', lyricsMode: 'camspace', lyricsPool: ['camspace'],
  },
  {
    id: 'bravais', name: '无界拼贴', hint: '整面不等大磁贴墙+中央膨胀小播放器 / 拼贴溶解巨字歌词',
    home: '无边距磁贴墙铺满 · 中央格原地膨胀 · 拖墙浏览',
    playing: '拼贴墙溶解成氛围底 · 巨字歌词占满',
    themeId: 'fuming', homeView: 'wall', lyricsMode: 'poster', lyricsPool: ['poster', 'immersive'],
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

/** FNV-1a 32 位哈希：稳定、分布均匀，同一 key 永远同结果 */
function hashKey(text: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

/** 按歌曲确定性取本包歌词形态（lyricsPool 池内随歌变；单元素池直接返回） */
export function pickPackLyricsMode(pack: StylePackDef, trackKey = ''): LyricsModeId | null {
  if (!pack.lyricsPool.length) return pack.lyricsMode
  if (pack.lyricsPool.length === 1) return pack.lyricsPool[0] ?? pack.lyricsMode
  return pack.lyricsPool[hashKey(trackKey || pack.id) % pack.lyricsPool.length] ?? pack.lyricsMode
}
