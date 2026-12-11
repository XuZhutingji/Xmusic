/**
 * 曲风氛围推断（clean-room 自写，无新依赖）。
 *
 * 从歌名 / 歌手 / 专辑 / 歌词关键词打分推断氛围类型，同歌结果确定
 * （纯函数 + 确定性 hash 兜底），不同歌映射到不同的歌词排版形态、
 * 配色明暗与动效强度，避免播放页千篇一律。
 *
 * 分类 id 与桌面端尽量同名（英文 id）：
 *   ballad 抒情 / rock 摇滚 / electronic 电子 / rap 说唱 /
 *   folk 民谣 / gufeng 古风 / jazz 爵士 / melancholy 伤感
 *
 * variant 复用现有逐字版式子集：stack 横排巨字叠压 / scatter 散布 /
 * vertical 竖排 / arc 弧线；altVariant 每 4 行轮换一次，避免整首同脸。
 * align 决定歌词块靠左/居中/靠右；intensity 0~1 驱动散布幅度、
 * 运镜幅度与逐字弹跳；veil 是背景压暗强度（越大越暗）；
 * accent 是该曲风的辉光色（与封面取色叠加使用，不替代取色）。
 */
export type GenreId =
  | 'ballad' | 'rock' | 'electronic' | 'rap'
  | 'folk' | 'gufeng' | 'jazz' | 'melancholy'

export type LyricForm = 'stack' | 'scatter' | 'vertical' | 'arc'

export interface GenreMood {
  id: GenreId
  label: string
  variant: LyricForm
  altVariant: LyricForm
  align: 'left' | 'center' | 'right'
  /** 动效强度 0~1：散布幅度 / 运镜 / 弹跳 */
  intensity: number
  /** 逐字入场间隔 ms（越小越快） */
  charDelay: number
  /** 背景压暗 0~1（越大越暗） */
  veil: number
  /** 曲风辉光色 */
  accent: string
  /** 字重 */
  weight: number
  /** 同歌确定性种子 0~1：同曲风内再错开对齐/幅度细节 */
  seed: number
}

interface GenreDef extends Omit<GenreMood, 'seed'> {
  /** [关键词, 权重]；歌名/专辑命中权重高于歌词（见 classify 里的倍率） */
  keywords: Array<[string, number]>
}

const GENRES: GenreDef[] = [
  {
    id: 'gufeng', label: '古风', variant: 'vertical', altVariant: 'stack',
    align: 'right', intensity: 0.35, charDelay: 80, veil: 0.62,
    accent: '#d8c49a', weight: 600,
    keywords: [
      ['古风', 6], ['江湖', 4], ['长安', 4], ['洛阳', 3], ['江南', 3], ['红尘', 4],
      ['相思', 3], ['青丝', 4], ['白发', 2], ['剑', 2], ['侠', 3], ['琴', 2], ['笛', 3],
      ['月下', 2], ['花开', 1], ['彼岸', 3], ['轮回', 3], ['前世', 3], ['今生', 2],
      ['桃花', 2], ['烟雨', 3], ['楼兰', 4], ['敦煌', 4], ['戏腔', 5], ['国风', 6],
      ['山水', 2], ['归去', 2], ['故人', 3], ['长亭', 4], ['折柳', 4], ['胭脂', 3],
      ['青花', 4], ['宣纸', 4], ['水墨', 4], ['诗词', 3], ['宋词', 4], ['唐诗', 4],
      ['临摹', 3], ['泼墨', 4], ['丹青', 4], ['墨香', 4],
    ],
  },
  {
    id: 'rap', label: '说唱', variant: 'scatter', altVariant: 'stack',
    align: 'left', intensity: 1, charDelay: 28, veil: 0.72,
    accent: '#ffd166', weight: 900,
    keywords: [
      ['rap', 6], ['hiphop', 6], ['hip-hop', 6], ['说唱', 6], ['freestyle', 5],
      ['flow', 3], ['街头', 3], ['兄弟', 2], ['梦想', 1], [' hustle', 4], ['beat', 3],
      ['麦克风', 3], ['舞台', 1], ['冠军', 2], ['王者', 2], ['不服', 3], ['干就完了', 4],
      ['老子', 3], ['现金', 2], ['豪车', 2], ['派对', 2], ['party', 3], ['swag', 4],
    ],
  },
  {
    id: 'electronic', label: '电子', variant: 'arc', altVariant: 'scatter',
    align: 'center', intensity: 0.9, charDelay: 34, veil: 0.66,
    accent: '#7ae7ff', weight: 800,
    keywords: [
      ['edm', 6], ['dj', 5], ['remix', 6], ['电音', 6], ['电子', 5], ['蹦迪', 5],
      ['夜店', 4], ['霓虹', 3], ['激光', 3], ['未来', 1], ['机器人', 3], ['cyber', 4],
      ['赛博', 4], ['techno', 6], ['house', 3], ['dubstep', 6], ['电', 1], ['光年', 2],
      ['星球', 2], ['宇宙', 2], ['频率', 3], ['信号', 2], ['舞池', 4], ['狂欢', 3],
    ],
  },
  {
    id: 'rock', label: '摇滚', variant: 'scatter', altVariant: 'arc',
    align: 'left', intensity: 0.95, charDelay: 38, veil: 0.78,
    accent: '#ff7a59', weight: 900,
    keywords: [
      ['摇滚', 6], ['rock', 6], ['乐队', 4], ['吉他', 3], ['嘶吼', 4], ['怒吼', 4],
      ['自由', 2], ['公路', 3], ['摩托', 3], ['火焰', 2], ['燃烧', 3], ['叛逆', 4],
      ['青春', 1], ['理想', 2], ['远方', 1], ['风暴', 3], ['雷电', 2], ['无畏', 3],
      ['live', 2], ['现场', 2], ['金属', 4], ['朋克', 5], ['punk', 5], ['metal', 5],
    ],
  },
  {
    id: 'jazz', label: '爵士', variant: 'arc', altVariant: 'vertical',
    align: 'center', intensity: 0.45, charDelay: 66, veil: 0.58,
    accent: '#e8b4d8', weight: 500,
    keywords: [
      ['jazz', 6], ['爵士', 6], ['蓝调', 5], ['blues', 5], ['萨克斯', 5], ['咖啡', 2],
      ['酒吧', 3], ['威士忌', 4], ['红酒', 2], ['夜晚', 1], ['慵懒', 4], ['摇摆', 3],
      ['swing', 5], ['bossa', 5], ['钢琴', 2], ['小号', 4], ['午夜', 2], ['霓虹灯', 2],
    ],
  },
  {
    id: 'folk', label: '民谣', variant: 'stack', altVariant: 'vertical',
    align: 'left', intensity: 0.4, charDelay: 72, veil: 0.52,
    accent: '#a8d8a8', weight: 600,
    keywords: [
      ['民谣', 6], ['folk', 6], ['吉他', 2], ['故乡', 3], ['小镇', 3], ['田野', 3],
      ['麦田', 3], ['河流', 2], ['山川', 2], ['火车', 2], ['车站', 2], ['姑娘', 2],
      ['少年', 1], ['时光', 1], ['岁月', 2], ['木吉他', 4], ['口琴', 4], ['篝火', 3],
      ['草原', 3], ['海边', 1], ['渔村', 4], ['炊烟', 4], ['老街', 3], ['巷子', 2],
    ],
  },
  {
    id: 'melancholy', label: '伤感', variant: 'vertical', altVariant: 'stack',
    align: 'center', intensity: 0.3, charDelay: 88, veil: 0.82,
    accent: '#9db4e8', weight: 500,
    keywords: [
      ['伤感', 5], ['眼泪', 4], ['泪', 2], ['哭', 3], ['分手', 4], ['离别', 4],
      ['再见', 2], ['遗憾', 4], ['错过', 4], ['孤独', 4], ['寂寞', 4], ['一个人', 3],
      ['雨', 1], ['下雨', 3], ['冬天', 2], ['深夜', 2], ['失眠', 4], ['心碎', 5],
      ['痛', 2], ['伤', 2], ['回不去', 4], ['曾经', 1], ['忘不了', 4], ['放不下', 4],
      ['可惜', 3], ['无奈', 3], ['落寞', 4], ['忧郁', 5], ['悲伤', 5], ['难过', 4],
    ],
  },
  {
    id: 'ballad', label: '抒情', variant: 'stack', altVariant: 'arc',
    align: 'center', intensity: 0.55, charDelay: 58, veil: 0.6,
    accent: '#ffb3c8', weight: 700,
    keywords: [
      ['爱', 2], ['喜欢', 3], ['想你', 3], ['思念', 3], ['温柔', 3], ['拥抱', 3],
      ['亲吻', 3], ['心动', 4], ['告白', 4], ['情歌', 5], ['恋人', 3], ['我们', 1],
      ['陪伴', 3], ['守护', 2], ['星空', 2], ['月亮', 2], ['阳光', 1], ['微笑', 2],
      ['幸福', 3], ['甜蜜', 4], ['浪漫', 4], ['初恋', 4], ['牵手', 3], ['永远', 1],
    ],
  },
]

/** 确定性 hash（FNV-1a）：同歌永远同种子，兜底分类与细节错开都靠它 */
export function songSeed(title: string, artist: string): number {
  let h = 0x811c9dc5
  const s = `${title}\u0000${artist}`
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return ((h >>> 0) % 10000) / 10000
}

export interface GenreInput {
  title: string
  artist: string
  album?: string
  /** 歌词全文（可只传前若干行）；没有歌词时只靠歌名/歌手/专辑 */
  lyricsText?: string
}

/**
 * 打分：歌名命中 ×3、歌手/专辑 ×2、歌词 ×1（歌词每词最多计 3 次，
 * 防止副歌重复把分类带偏）。最高分胜出；并列时按 GENRES 顺序
 * （强特征曲风在前）取先者，保证确定性。零命中时用 hash 在
 * 抒情/民谣/伤感/爵士四个低强度类里兜底，不同歌仍有区别。
 */
export function classifyGenreMood(input: GenreInput): GenreMood {
  const title = (input.title || '').toLowerCase()
  const meta = `${input.artist || ''} ${input.album || ''}`.toLowerCase()
  const lyric = (input.lyricsText || '').toLowerCase().slice(0, 6000)
  let best: GenreDef | null = null
  let bestScore = 0
  for (const g of GENRES) {
    let score = 0
    for (const [kw, w] of g.keywords) {
      const k = kw.toLowerCase()
      if (title.includes(k)) score += w * 3
      if (meta.includes(k)) score += w * 2
      if (lyric) {
        let count = 0
        let at = lyric.indexOf(k)
        while (at >= 0 && count < 3) {
          count++
          at = lyric.indexOf(k, at + k.length)
        }
        score += w * count
      }
    }
    if (score > bestScore) { bestScore = score; best = g }
  }
  const seed = songSeed(input.title || '', input.artist || '')
  if (!best) {
    const calm = GENRES.filter(g =>
      g.id === 'ballad' || g.id === 'folk' || g.id === 'melancholy' || g.id === 'jazz')
    best = calm[Math.floor(seed * calm.length) % calm.length]
  }
  const { keywords: _kw, ...mood } = best
  return { ...mood, seed }
}

/** 映射成 CSS 变量，挂在 rhythm 主页/舞台容器上 */
export function genreMoodStyle(m: GenreMood): Record<string, string> {
  return {
    '--genre-accent': m.accent,
    '--genre-veil': String(m.veil),
    '--genre-intensity': String(m.intensity),
    '--genre-weight': String(m.weight),
    '--genre-seed': String(m.seed),
  }
}
