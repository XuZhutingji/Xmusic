/**
 * 播放页歌词舞台模式注册表（1.1.0 删除凝彩黑条纹，共十模式，clean-room 原创实现）。
 *
 * 灵感来自 Folia「多模式歌词舞台 + 随歌曲切换」的形态思路（AGPL-3.0，
 * 只借鉴概念，模式排版与代码全部自行重写，未复制其代码/素材）。
 *
 * 随歌切换：每首歌按 trackId 做 FNV-1a 哈希确定性选模式——同一首歌每次
 * 进播放页都是同一模式，不同歌形态不同；手动切换（播放页右下钮 / Ctrl+K）
 * 后在本首歌内保持，换歌回到哈希选择。覆盖状态在 stores/ui.ts。
 */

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

export interface LyricsModeDef {
  id: LyricsModeId
  /** 中文显示名（模式切换提示 / 命令面板） */
  name: string
  /** 一句话形态说明 */
  hint: string
}

export const LYRICS_MODES: LyricsModeDef[] = [
  { id: 'frame', name: '取景框', hint: '巨字横排 · 逐字取景框 · RGB 色散' },
  { id: 'classic', name: '辉光', hint: '居中两行 · 逐字辉光三态' },
  { id: 'tilt', name: '斜阶', hint: '拆行斜体错落 · 逐行点亮' },
  { id: 'poster', name: '竖排海报', hint: '巨字竖排多列 · 单一橙红强调' },
  { id: 'diagonal', name: '斜落', hint: '逐字沿斜线下落 · 字号递减' },
  { id: 'chat', name: '群聊', hint: '聊天气泡交替 · 当前句放大上滚' },
  { id: 'immersive', name: '沉浸海报', hint: '拆词海报 · 关键词巨字 · 上一句残影' },
  { id: 'ring', name: '圆环', hint: '分段圆环进度 · 环心歌词' },
  { id: 'steps', name: '台阶', hint: '玻璃台阶层叠 · 逐行落位' },
  { id: 'stitch', name: '绣线', hint: '编辑式左文右图 · 红线进度' },
  { id: 'arc', name: '弧轨', hint: '歌词沿浅弧逐字微倾 · 光带横贯' },
  { id: 'stack', name: '叠卡', hint: '倾斜叠放歌词卡 · 双语逐字点亮' },
  { id: 'mistcol', name: '雾蓝竖列', hint: '雾蓝底 · 竖排错落 · 逐字浮现' },
  { id: 'walllist', name: '墨迹残影', hint: '浅雾底深墨大字自由落位 · 已唱行残影轨迹' },
  { id: 'floatjoin', name: '字母漂浮拼合', hint: '深雾光柱随封面变色 · 发光衬线字漂浮拼合 · 空心残影' },
  { id: 'giantglow', name: '巨字发光', hint: '深雾底随封面变色 · 巨字传送带左移推镜 · 虚线选框 · 逐字点亮色散' },
  { id: 'brushdiag', name: '对角手写', hint: '亮雾封面底 · 深墨手写大字右上散布 · 旧句左下锚点 · 右侧悬浮封面卡' },
  { id: 'camspace', name: '运镜海报', hint: '2.5D 排版海报空间 · 虚拟相机整首推进横移 · 四层视差前景光带遮挡' },
]

export function lyricsModeDef(id: LyricsModeId): LyricsModeDef {
  return LYRICS_MODES.find((m) => m.id === id) ?? LYRICS_MODES[0]!
}

/** FNV-1a 32 位哈希：稳定、分布均匀，同一 trackId 永远同结果 */
export function hashTrackId(trackId: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < trackId.length; i++) {
    hash ^= trackId.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

/** 按歌曲确定性选模式（随歌变体，同一首歌固定） */
export function pickLyricsMode(trackId: string): LyricsModeId {
  if (!trackId) return 'frame'
  return LYRICS_MODES[hashTrackId(trackId) % LYRICS_MODES.length]!.id
}

/** 手动循环切换的下一个模式 */
export function nextLyricsMode(current: LyricsModeId): LyricsModeId {
  const i = LYRICS_MODES.findIndex((m) => m.id === current)
  return LYRICS_MODES[(i + 1) % LYRICS_MODES.length]!.id
}

/** 手动循环切换的上一个模式（右缘面板左箭头） */
export function prevLyricsMode(current: LyricsModeId): LyricsModeId {
  const i = LYRICS_MODES.findIndex((m) => m.id === current)
  return LYRICS_MODES[(i - 1 + LYRICS_MODES.length) % LYRICS_MODES.length]!.id
}

/* ===== 歌词文本拆分工具（各模式与主界面中央卡共用） ===== */

/** 字符宽度单位：CJK/全角记 1，拉丁/数字约 0.55，空格 0.35 */
export function charUnits(ch: string): number {
  if (ch === ' ') return 0.35
  return /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]/.test(ch)
    ? 1
    : 0.55
}

export function textUnits(text: string): number {
  return Array.from(text).reduce((sum, ch) => sum + charUnits(ch), 0)
}

export type CharState = 'sung' | 'current' | 'unsung'

export interface StageChar {
  ch: string
  state: CharState
  index: number
}

/** 按行内进度 0..1 逐字标注三态（已唱 / 当前 / 未唱） */
export function stageCharsOf(text: string, lineProgress: number): StageChar[] {
  const chars = Array.from(text)
  const n = chars.length
  const lit = Math.min(1, Math.max(0, lineProgress)) * n
  const currentAt = Math.floor(lit)
  return chars.map((ch, i) => ({
    ch: ch === ' ' ? '\u00a0' : ch,
    index: i,
    state: i < currentAt ? 'sung' : i === currentAt && lit < n ? 'current' : 'unsung',
  }))
}

/**
 * tilt 模式拆行：优先按标点/空格自然断句，不够则按宽度单位均分，
 * 目标 2–4 行；短行保持一行。
 */
export function splitTiltLines(text: string): string[] {
  const trimmed = text.trim()
  if (!trimmed) return []
  const units = textUnits(trimmed)
  if (units <= 7) return [trimmed]
  const target = units <= 14 ? 2 : units <= 24 ? 3 : 4
  // 先按标点与空格切成片段，再贪心合并到接近均宽
  const parts = trimmed
    .split(/(?<=[，。！？、；：,.!?;:\s])/)
    .map((p) => p.trim())
    .filter(Boolean)
  if (parts.length >= target) {
    const lines: string[] = []
    const per = units / target
    let buf = ''
    for (const part of parts) {
      if (buf && textUnits(buf) + textUnits(part) > per * 1.25 && lines.length < target - 1) {
        lines.push(buf)
        buf = part
      } else {
        buf += part
      }
    }
    if (buf) lines.push(buf)
    if (lines.length >= 2) return lines
  }
  // 无自然断点：按字符均分
  const chars = Array.from(trimmed)
  const lines: string[] = []
  const per = Math.ceil(chars.length / target)
  for (let i = 0; i < chars.length; i += per) {
    lines.push(chars.slice(i, i + per).join(''))
  }
  return lines
}

/**
 * poster 竖排分列：每列约 6 个宽度单位，列数随行长增长（上限 5 列，
 * 超出部分并入末列，舞台 mask 渐隐兜底）。
 */
export function splitPosterColumns(text: string): string[] {
  const trimmed = text.trim()
  if (!trimmed) return []
  const chars = Array.from(trimmed).filter((ch) => ch !== ' ')
  const columns: string[] = []
  let buf = ''
  let bufUnits = 0
  for (const ch of chars) {
    const u = charUnits(ch)
    if (buf && bufUnits + u > 6.5 && columns.length < 4) {
      columns.push(buf)
      buf = ch
      bufUnits = u
    } else {
      buf += ch
      bufUnits += u
    }
  }
  if (buf) columns.push(buf)
  return columns
}


/* ===== 0.8.0 沉浸海报拆词：情感词表 + 长词规则挑关键词 ===== */

/** 情感/意象词表（中英）：命中即优先做海报关键词，纯白实心放大 */
const EMOTION_WORDS = [
  '思念', '想念', '眼泪', '泪', '心碎', '孤独', '寂寞', '温柔', '晚安', '再见',
  '永远', '如果', '梦', '月亮', '星星', '海', '雨', '雪', '风', '冬天', '夏天',
  '青春', '回忆', '遗憾', '爱', '喜欢', '心', '夜', '光', '影子', '人海', '走散',
  '重逢', '飘着', '荡秋千', '故事', '黄花', '童年', '记忆', '霓虹', '雾', '酒',
  'love', 'heart', 'dream', 'night', 'rain', 'forever', 'goodbye', 'lonely',
  'memory', 'light', 'shadow', 'tears', 'miss', 'home', 'sky', 'sea', 'wind',
]

export interface PosterToken {
  text: string
  index: number
  /** 关键词：纯白实心、字号放大近十倍差 */
  keyword: boolean
  state: CharState
  /** 相对字号倍率（关键词 ~3.2，其余 0.8–1.15 交替） */
  scale: number
  /** 基线错落偏移 em（确定性伪随机，慢漂移由 CSS 动画叠加） */
  drop: number
}

/**
 * 拆词海报分词：拉丁按空格词，中文先贪心匹配情感词表、余下 2–3 字成组；
 * 关键词 = 情感词命中（最多 2 个）或最长词；状态按行内进度逐词三态。
 */
export function posterTokensOf(text: string, lineProgress: number): PosterToken[] {
  const trimmed = text.trim()
  if (!trimmed) return []
  const raw: string[] = []
  if (/[A-Za-z]/.test(trimmed) && trimmed.includes(' ')) {
    raw.push(...trimmed.split(/\s+/).filter(Boolean))
  } else {
    const chars = Array.from(trimmed.replace(/\s+/g, ''))
    let i = 0
    while (i < chars.length) {
      const rest = chars.slice(i).join('')
      const hit = EMOTION_WORDS.filter((w) => w.length >= 2 && rest.startsWith(w))
        .sort((a, b) => b.length - a.length)[0]
      if (hit) {
        raw.push(hit)
        i += Array.from(hit).length
      } else if (chars.length - i <= 3) {
        raw.push(chars.slice(i).join(''))
        break
      } else {
        raw.push(chars.slice(i, i + 2).join(''))
        i += 2
      }
    }
  }
  if (raw.length === 0) return []
  const emotionAt = raw
    .map((t, i) => (EMOTION_WORDS.some((w) => t.toLowerCase().includes(w)) ? i : -1))
    .filter((i) => i >= 0)
  let keywordAt = emotionAt.slice(0, 2)
  if (keywordAt.length === 0) {
    let longest = 0
    raw.forEach((t, i) => {
      if (textUnits(t) > textUnits(raw[longest]!)) longest = i
    })
    keywordAt = [longest]
  }
  const totalUnits = raw.reduce((sum, t) => sum + textUnits(t), 0) || 1
  let acc = 0
  return raw.map((t, i) => {
    const start = acc / totalUnits
    acc += textUnits(t)
    const end = acc / totalUnits
    const state: CharState =
      lineProgress >= end ? 'sung' : lineProgress >= start ? 'current' : 'unsung'
    const keyword = keywordAt.includes(i)
    return {
      text: t,
      index: i,
      keyword,
      state,
      scale: keyword ? 3.1 : 0.82 + ((i * 37) % 4) * 0.11,
      drop: keyword ? 0 : (((i * 53) % 5) - 2) * 0.14,
    }
  })
}
