/**
 * 曲风氛围推断（clean-room 原创，纯前端、无新依赖）。
 *
 * 目的：同一套风格包（主用 rhythm「律动海报」，机制对其它包同样生效）
 * 不再千篇一律——按歌曲元数据推断氛围类型，不同曲风换不同的歌词形态池、
 * 配色饱和/明暗与动效强度（逐字弹跳幅度、运镜幅度/速度）。
 *
 * 推断输入只有现有元数据：歌名 / 歌手 / 专辑（强信号）+ 歌词关键词
 * （弱信号、封顶计分，避免一首歌词里偶然出现一个词就翻类）+ 时长
 * （仅作极弱辅助）。没有曲风字段可用，这是关键词打分，不是真分类器：
 * 命中明确时很准，无命中时按 trackId 哈希在柔和类里确定性兜底，
 * 保证「同一首歌每次一样、不同歌明显不同」。
 *
 * 一致性：带歌词的推断结果按 trackId 缓存（会话内），之后无歌词的
 * 调用（命令面板/控制面板显示模式名）复用同一结论，不会两处不一致；
 * 主页聚焦时已加载歌词，进播放页时通常直接命中缓存、不中途换形态。
 */
import { hashTrackId, type LyricsModeId } from './lyricsModes'

export type GenreMoodId =
  | 'ballad' // 抒情慢歌
  | 'rock' // 摇滚燃
  | 'electronic' // 电子律动
  | 'rap' // 说唱
  | 'folk' // 民谣清新
  | 'guofeng' // 古风
  | 'jazz' // 爵士慵懒
  | 'night' // 伤感夜晚

export interface GenreMoodDef {
  id: GenreMoodId
  /** 中文显示名 */
  name: string
  /**
   * 该曲风的歌词形态池（现有 lyrics mode 的子集）：
   * 横排巨字=frame/classic、竖排=poster/mistcol、散布=immersive、
   * 弧线=arc、斜落/拆行=diagonal/tilt、叠卡=stack、圆环=ring。
   * 实际生效池 = 本池 ∩ 当前风格包 lyricsPool（交集为空则用包池）。
   */
  lyricsPool: LyricsModeId[]
  /** 氛围底饱和度倍率（CSS filter saturate 的目标值） */
  saturation: number
  /** 氛围底明度（CSS filter brightness 的目标值） */
  brightness: number
  /** 当前字弹跳幅度 px（越大越燃，慢歌克制） */
  bouncePx: number
  /** 运镜幅度倍率（1=现有基线） */
  camAmp: number
  /** 运镜跟随速度倍率（>1 更跟手/更快，<1 更慵懒） */
  camSpeed: number
  /** 曲风强调色（描边/辉光的第二色，封面取色仍是主色） */
  accent: string
  /** 歌词字重 */
  fontWeight: number
}

export const GENRE_MOODS: GenreMoodDef[] = [
  {
    id: 'ballad', name: '抒情慢歌',
    lyricsPool: ['giantglow', 'walllist', 'floatjoin', 'classic', 'arc', 'frame'],
    saturation: 0.62, brightness: 0.52, bouncePx: 6, camAmp: 0.72, camSpeed: 0.8,
    accent: '#e8b4d8', fontWeight: 700,
  },
  {
    id: 'rock', name: '摇滚燃',
    lyricsPool: ['giantglow', 'walllist', 'floatjoin', 'immersive', 'tilt', 'diagonal'],
    saturation: 0.95, brightness: 0.58, bouncePx: 18, camAmp: 1.3, camSpeed: 1.35,
    accent: '#ff7a59', fontWeight: 900,
  },
  {
    id: 'electronic', name: '电子律动',
    lyricsPool: ['giantglow', 'walllist', 'floatjoin', 'frame', 'ring', 'diagonal'],
    saturation: 1.15, brightness: 0.6, bouncePx: 15, camAmp: 1.18, camSpeed: 1.3,
    accent: '#59d8ff', fontWeight: 800,
  },
  {
    id: 'rap', name: '说唱',
    lyricsPool: ['giantglow', 'walllist', 'floatjoin', 'tilt', 'diagonal', 'immersive'],
    saturation: 0.85, brightness: 0.56, bouncePx: 14, camAmp: 1.12, camSpeed: 1.25,
    accent: '#ffd659', fontWeight: 850,
  },
  {
    id: 'folk', name: '民谣清新',
    lyricsPool: ['giantglow', 'walllist', 'floatjoin', 'classic', 'arc', 'stack'],
    saturation: 0.7, brightness: 0.6, bouncePx: 7, camAmp: 0.8, camSpeed: 0.85,
    accent: '#a8d8a8', fontWeight: 600,
  },
  {
    id: 'guofeng', name: '古风',
    lyricsPool: ['giantglow', 'walllist', 'floatjoin', 'poster', 'mistcol'],
    saturation: 0.66, brightness: 0.54, bouncePx: 5, camAmp: 0.66, camSpeed: 0.72,
    accent: '#d8b46a', fontWeight: 700,
  },
  {
    id: 'jazz', name: '爵士慵懒',
    lyricsPool: ['giantglow', 'walllist', 'floatjoin', 'stack', 'classic', 'arc'],
    saturation: 0.74, brightness: 0.56, bouncePx: 8, camAmp: 0.7, camSpeed: 0.68,
    accent: '#c9a86a', fontWeight: 650,
  },
  {
    id: 'night', name: '伤感夜晚',
    lyricsPool: ['giantglow', 'walllist', 'floatjoin', 'mistcol', 'classic', 'frame'],
    saturation: 0.5, brightness: 0.45, bouncePx: 5, camAmp: 0.62, camSpeed: 0.7,
    accent: '#8fa8e8', fontWeight: 700,
  },
]

export function genreMoodDef(id: GenreMoodId): GenreMoodDef {
  return GENRE_MOODS.find((m) => m.id === id) ?? GENRE_MOODS[0]!
}

export interface GenreMoodInput {
  id?: string
  title?: string
  artist?: string
  album?: string
  durationMs?: number
  /** 歌词文本（建议传前十余行拼接即可，内部封顶计分） */
  lyricsText?: string
}

/**
 * 关键词表：[词, 权重]。歌名/专辑/歌手命中按权重计，歌词命中按
 * 权重×0.35 计且每类歌词总分封顶，避免长歌词把类别冲偏。
 * 歌手名单只收风格极明确的少量代表（宁缺毋滥，错分比兜底更糟）。
 */
const KEYWORDS: Record<GenreMoodId, Array<[string, number]>> = {
  ballad: [
    ['情歌', 3], ['慢歌', 3], ['抒情', 3], ['钢琴', 2], ['ballad', 3], ['acoustic version', 2],
    ['周杰伦', 2], ['林俊杰', 2], ['张学友', 2], ['陈奕迅', 2], ['李荣浩', 2], ['薛之谦', 2],
    ['温柔', 1], ['告白', 1], ['想念', 1], ['思念', 1],
  ],
  rock: [
    ['摇滚', 4], ['乐队', 3], ['rock', 4], ['metal', 4], ['punk', 4], ['live版', 1],
    ['beyond', 3], ['五月天', 2], ['痛仰', 4], ['新裤子', 4], ['草东', 4], ['万能青年旅店', 4],
    ['二手玫瑰', 4], ['刺猬', 3], ['逃跑计划', 3], ['海阔天空', 3], ['怒放', 2], ['燃', 1],
    ['吉他', 1], ['自由', 1], ['远方', 1],
  ],
  electronic: [
    ['电子', 4], ['电音', 4], ['dj', 4], ['remix', 4], ['混音', 3], ['edm', 4], ['techno', 4],
    ['house', 3], ['dubstep', 4], ['synth', 3], ['霓虹', 2], ['派对', 2], ['舞曲', 3],
    ['蹦迪', 3], ['夜店', 3], ['club', 3], ['beat', 2], ['律动', 2],
  ],
  rap: [
    ['说唱', 4], ['rap', 4], ['hip hop', 4], ['hip-hop', 4], ['嘻哈', 4], ['freestyle', 4],
    ['flow', 2], ['diss', 3], ['trap', 3], ['gai', 2], ['艾热', 3], ['法老', 3], ['马思唯', 3],
    ['街头', 1], ['兄弟', 1],
  ],
  folk: [
    ['民谣', 4], ['folk', 4], ['木吉他', 3], ['赵雷', 3], ['朴树', 3], ['李健', 2], ['毛不易', 2],
    ['陈粒', 3], ['宋冬野', 4], ['马頔', 4], ['尧十三', 4], ['好妹妹', 3], ['成都', 2],
    ['平凡之路', 2], ['南山南', 3], ['故乡', 2], ['田野', 2], ['麦田', 2], ['清风', 1], ['小镇', 1],
  ],
  guofeng: [
    ['古风', 4], ['国风', 4], ['戏腔', 4], ['昆曲', 4], ['京剧', 4], ['琵琶', 3], ['古筝', 3],
    ['笛', 2], ['萧', 2], ['江湖', 3], ['长安', 3], ['洛阳', 2], ['江南', 2], ['青花瓷', 3],
    ['东风破', 3], ['发如雪', 3], ['红尘', 2], ['天涯', 2], ['明月', 1], ['桃花', 2], ['山水', 2],
    ['梨花', 2], ['衣袂', 3], ['剑', 1], ['侠', 2], ['千年', 1], ['轮回', 1],
  ],
  jazz: [
    ['爵士', 4], ['jazz', 4], ['蓝调', 4], ['blues', 4], ['bossa', 4], ['swing', 3],
    ['萨克斯', 3], ['咖啡馆', 2], ['慵懒', 3], ['lounge', 3], ['chill', 2], ['微醺', 2], ['红酒', 1],
  ],
  night: [
    ['深夜', 3], ['午夜', 3], ['凌晨', 3], ['失眠', 3], ['晚安', 2], ['夜晚', 2], ['夜里', 2],
    ['伤感', 3], ['心碎', 3], ['眼泪', 2], ['哭', 1], ['孤独', 2], ['寂寞', 2], ['遗憾', 2],
    ['后来', 1], ['再见', 1], ['分手', 2], ['一个人', 1], ['moonlight', 2], ['midnight', 3],
    ['lonely', 2], ['goodbye', 2],
  ],
}

/** 无命中兜底池：只在柔和类里按哈希选，避免把慢歌误判成燃/电子 */
const FALLBACK_POOL: GenreMoodId[] = ['ballad', 'night', 'folk', 'jazz']

/** 带歌词推断的会话缓存：trackId → 结论（见文件头一致性说明） */
const lyricsBackedCache = new Map<string, GenreMoodId>()

function scoreMoods(input: GenreMoodInput): Record<GenreMoodId, number> {
  const meta = `${input.title ?? ''} ${input.artist ?? ''} ${input.album ?? ''}`.toLowerCase()
  const lyrics = (input.lyricsText ?? '').toLowerCase()
  const scores = Object.fromEntries(GENRE_MOODS.map((m) => [m.id, 0])) as Record<GenreMoodId, number>
  for (const mood of GENRE_MOODS) {
    let lyricScore = 0
    for (const [word, weight] of KEYWORDS[mood.id]) {
      if (meta.includes(word)) scores[mood.id] += weight
      else if (lyrics && lyrics.includes(word)) lyricScore += weight * 0.35
    }
    scores[mood.id] += Math.min(lyricScore, 2.4)
  }
  // 时长极弱辅助：超长曲更偏民谣/摇滚叙事，短曲更偏电子/说唱单曲
  const dur = input.durationMs ?? 0
  if (dur >= 360_000) { scores.folk += 0.4; scores.rock += 0.3 }
  if (dur > 0 && dur <= 150_000) { scores.electronic += 0.3; scores.rap += 0.3 }
  return scores
}

/**
 * 推断曲风氛围。确定性：同一输入永远同结果；无明确命中（最高分 <2）
 * 时按 trackId（无 id 时用歌名+歌手）哈希在柔和池里兜底。
 */
export function inferGenreMood(input: GenreMoodInput): GenreMoodDef {
  const id = input.id ?? ''
  if (id && !input.lyricsText) {
    const cached = lyricsBackedCache.get(id)
    if (cached) return genreMoodDef(cached)
  }
  const scores = scoreMoods(input)
  let best: GenreMoodId = 'ballad'
  let bestScore = -1
  // GENRE_MOODS 顺序即平局优先级（抒情 > 夜晚类靠后，避免夜词抢慢歌）
  for (const mood of GENRE_MOODS) {
    if (scores[mood.id] > bestScore) { best = mood.id; bestScore = scores[mood.id] }
  }
  if (bestScore < 2) {
    const seed = id || `${input.title ?? ''}:${input.artist ?? ''}` || 'xmusic'
    best = FALLBACK_POOL[hashTrackId(seed) % FALLBACK_POOL.length]!
  }
  if (id && input.lyricsText) lyricsBackedCache.set(id, best)
  return genreMoodDef(best)
}

/**
 * 按曲风选歌词模式：曲风池 ∩ 风格包池后按 trackId 哈希确定性选；
 * 交集为空（如某包池子与曲风完全不重叠）时退回包池哈希选。
 */
export function pickMoodLyricsMode(
  input: GenreMoodInput,
  packPool: LyricsModeId[],
): { mood: GenreMoodDef; mode: LyricsModeId } {
  const mood = inferGenreMood(input)
  const intersect = mood.lyricsPool.filter((m) => packPool.includes(m))
  const pool = intersect.length > 0 ? intersect : packPool
  const seed = input.id || `${input.title ?? ''}:${input.artist ?? ''}` || 'xmusic'
  return { mood, mode: pool[hashTrackId(seed) % pool.length]! }
}
