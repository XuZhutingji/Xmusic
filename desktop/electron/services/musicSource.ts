import { neteasePlayUrl, searchNetease } from '../api/sources/netease'
import { qqPlayUrl, searchQq } from '../api/sources/qq'

/**
 * 多源音乐聚合（musicdl 思路的 Electron 原生实现，不引入 Python）。
 *
 * 两个用途：
 *   1. aggregateSearch(keyword)：用户主动搜索 → 只返回已校验可完整播放的原版候选
 *   2. resolveForTrack(...)：导入歌单里 QQ/网易云拿不到直链的曲目
 *      → 按「歌名 + 歌手 + 专辑 + 时长」去外部源找**同版原曲**，命中才用
 *
 * 匹配铁律（宁可不出声，也不放错版）：
 *   ① 基础标题归一化完全相等，且版本标记集合完全一致
 *      （目标是 Live 就只能配 Live，目标是录音室版就绝不能配 Live/DJ/伴奏/翻唱）
 *   ② 主唱必须对上：候选第一歌手须在目标歌手集合内，且目标第一歌手须在候选集合内
 *      （只蹭到 feat. 歌手名字的翻唱/合作版不算原唱）
 *   ③ 时长差 ≤5s；歌名+歌手+专辑全对上时放宽到 ≤10s。时长未知时不做兜底匹配
 *   ④ 直链必须通过总字节数校验，试听片段一律视为无直链（见 validate.ts）
 */

export type MusicSourceId = 'netease' | 'qq'

export interface UnionSong {
  src: MusicSourceId
  key: string
  title: string
  artist: string
  album: string
  durationSec: number
  coverUrl: string
  isPaid?: boolean
  previewOnly?: boolean
  unavailable?: boolean
  /** 在所属平台搜索结果中的名次（0 起）：原唱判定用平台自身相关性排序，
      不能用合并后的全局下标——网易云结果排在前面会把 QQ 第 1 名的原唱挤掉 */
  rank?: number
}

export interface SearchHit {
  /** `${src}:${key}`，与 Track.id 同构，可直接入库当 trackId */
  id: string
  src: MusicSourceId
  title: string
  artist: string
  album: string
  durationSec: number
  coverUrl: string
  /** 平台权益：付费曲（结果保留，起播用用户本人会员 Cookie） */
  isPaid?: boolean
  /** 平台权益：已下架 / 无版权 */
  unavailable?: boolean
}

export interface MusicSourceOptions {
  /** 用户自己的网易云会员 Cookie（VIP 曲合法播放用） */
  neteaseCookie?: string
  /** 用户自己的 QQ 会员 Cookie（VIP 曲合法播放用） */
  qqCookie?: string
  /** 兜底时排除的曲目 id（原平台曲目自身，避免原地打转） */
  excludeId?: string
  /** 增量结果回调（聚合搜索专用）：原唱筛出即先推一版（未验直链），
      直链校验完的最终版仍走 aggregateSearch 的返回值 */
  onPartial?: (hits: SearchHit[]) => void
  /** 调用方取消信号：超时/重搜时透传给底层 HTTP 与探针 */
  signal?: AbortSignal
}

/* ---------- 搜索性能：缓存 / 超时 / 并发预算 ----------
 * 旧链路巨慢的三处：①搜索返回前做直链预校验扇出，单个候选 QQ 走
 * vkey→probe→换档→匿名重试、网易走 standard→exhigh→outer→匿名
 * 重试，探针超时 12s，一首慢的拖几十秒；②无缓存，重复搜同一词
 * 全程重跑；③单平台无超时上限，QQ 三通道串行+重试、网易
 * cloud→legacy 串行，慢平台拖死整轮。
 * 现在：搜索只做元数据检索与原唱过滤，直链验证统一留在起播
 * resolveAudio；双源并行且各有截止时间，结果/候选池/直链成功
 * 三级缓存，同词并发合并。 */

/** 单平台搜索截止：正常 <2s，超了就先用另一平台的结果出歌 */
const SOURCE_SEARCH_DEADLINE_MS = 6000
/** 搜索返回路径不扇出验链：验证只影响排序、不增删歌曲，
 *  一次并发扇出会拖慢上屏，并浪费网络/进程资源。 */

const RESULT_CACHE_TTL_MS = 5 * 60_000
const POOL_CACHE_TTL_MS = 3 * 60_000
const PLAY_URL_CACHE_TTL_MS = 5 * 60_000

interface CacheEntry<T> {
  value: T
  expiresAt: number
}

/** 带 TTL 的小缓存（Map 插入序即 LRU 序，超限淘汰最旧） */
class TtlCache<T> {
  private map = new Map<string, CacheEntry<T>>()
  constructor(private maxSize = 200) {}
  get(key: string): T | undefined {
    const entry = this.map.get(key)
    if (!entry) return undefined
    if (entry.expiresAt <= Date.now()) {
      this.map.delete(key)
      return undefined
    }
    this.map.delete(key)
    this.map.set(key, entry)
    return entry.value
  }
  set(key: string, value: T, ttlMs: number): void {
    this.map.delete(key)
    this.map.set(key, { value, expiresAt: Date.now() + ttlMs })
    while (this.map.size > this.maxSize) {
      const oldest = this.map.keys().next().value
      if (oldest === undefined) break
      this.map.delete(oldest)
    }
  }
}

const resultCache = new TtlCache<SearchHit[]>()
const poolCache = new TtlCache<UnionSong[]>()
const playUrlCache = new TtlCache<string>()
/** 同关键词并发搜索合并为一轮（双击/重搜不重复打平台） */
const aggregateInflight = new Map<string, Promise<SearchHit[]>>()

/** Cookie 指纹：缓存键只用哈希，不存 Cookie 原文；换账号自动换缓存 */
function cookieFingerprint(options: MusicSourceOptions): string {
  const raw = `${options.neteaseCookie ?? ''}\0${options.qqCookie ?? ''}`
  let hash = 5381
  for (let i = 0; i < raw.length; i++) hash = ((hash << 5) + hash + raw.charCodeAt(i)) | 0
  return (hash >>> 0).toString(36)
}

/** 给 promise 加截止时间：超时返回 fallback（底层请求继续跑，结果丢弃） */
async function withDeadline<T>(
  promise: Promise<T>,
  deadlineMs: number,
  fallback: T,
): Promise<{ value: T; timedOut: boolean }> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise.then((value) => ({ value, timedOut: false })),
      new Promise<{ value: T; timedOut: boolean }>((resolve) => {
        timer = setTimeout(() => resolve({ value: fallback, timedOut: true }), deadlineMs)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/** 基础标题归一化：去括号补充说明、去 feat. 尾巴、去重制版后缀、去标点空格 */
export function normTitle(input: string): string {
  return input
    .toLowerCase()
    // 繁简归一 + 全角拉丁转半角（第二批）：繁体标题与简体同版能对上
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .split('')
    .map((ch) => TRAD_TO_SIMP[ch] ?? ch)
    .join('')
    .replace(/\([^)]*\)|（[^）]*）|\[[^\]]*\]|【[^】]*】/g, ' ')
    .replace(/\b(feat|ft)\.?\s.*$/g, ' ')
    .replace(/[-–—]\s*(remaster(ed)?|single|ep)\b.*$/g, ' ')
    .replace(/[\s\-_·.,!?'\"“”‘’、，。！？：；/\\|]/g, '')
    .trim()
}

/** 歌手归一化：去分隔与空格，并去掉重音符号（bôa → boa） */
const TRAD_TO_SIMP: Record<string, string> = {
  見: '见', 覺: '觉', 觀: '观', 親: '亲', 讓: '让', 誰: '谁', 謝: '谢', 話: '话',
  語: '语', 詩: '诗', 詞: '词', 誠: '诚', 諾: '诺', 謊: '谎', 變: '变', 戀: '恋',
  師: '师', 麼: '么', 這: '这', 們: '们', 國: '国', 愛: '爱', 樂: '乐', 島: '岛',
  櫻: '樱', 澤: '泽', 濱: '滨', 廣: '广', 東: '东', 車: '车', 馬: '马', 龍: '龙',
  鳳: '凤', 雲: '云', 風: '风', 傑: '杰', 倫: '伦', 華: '华', 劉: '刘', 張: '张',
  陳: '陈', 黃: '黄', 楊: '杨', 吳: '吴', 鄭: '郑', 蔡: '蔡', 許: '许', 歡: '欢',
  傷: '伤', 淚: '泪', 夢: '梦', 憶: '忆', 願: '愿', 遠: '远', 邊: '边', 過: '过',
  還: '还', 歲: '岁', 時: '时', 間: '间', 點: '点', 聽: '听', 說: '说', 講: '讲',
  讀: '读', 寫: '写', 給: '给', 記: '记', 認: '认', 識: '识', 應: '应', 該: '该',
  當: '当', 將: '将', 進: '进', 連: '连', 達: '达', 選: '选', 遺: '遗', 錯: '错',
  鐵: '铁', 銀: '银', 錢: '钱', 門: '门', 閉: '闭', 開: '开', 關: '关', 聞: '闻',
  聲: '声', 響: '响', 飛: '飞', 飄: '飘', 霧: '雾', 雪: '雪', 靈: '灵', 靜: '静',
  顏: '颜', 顧: '顾', 頭: '头', 臉: '脸', 眼: '眼', 雙: '双', 單: '单', 隻: '只',
  條: '条', 個: '个', 為: '为', 與: '与', 於: '于', 從: '从', 來: '来', 後: '后',
  裡: '里', 內: '内', 萬: '万', 億: '亿', 兩: '两', 幾: '几', 無: '无', 沒: '没',
  並: '并', 會: '会', 實: '实', 現: '现', 場: '场', 慶: '庆', 節: '节', 禮: '礼',
  曆: '历', 歷: '历', 歸: '归', 離: '离', 難: '难', 易: '易', 雜: '杂', 亂: '乱',
  優: '优', 憂: '忧', 懷: '怀', 驚: '惊', 嚇: '吓', 嘆: '叹', 喚: '唤', 喪: '丧',
  圓: '圆', 團: '团', 圍: '围', 圖: '图', 園: '园', 壓: '压', 壞: '坏', 塊: '块',
  堅: '坚', 報: '报',
}
export function normArtist(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\s&、,/\\]/g, '')
    .split('')
    .map((ch) => TRAD_TO_SIMP[ch] ?? ch)
    .join('')
}

/**
 * 版本标记分类。标题与专辑都查（专辑名带 Live 时曲目多半也是现场版）。
 * 注意避免误伤歌名本身含 Live 的录音室曲（如 "Live Forever"）：
 * live 只认括号/连字符/后缀位置的标记。
 */
const VERSION_TAG_PATTERNS: Array<[string, RegExp]> = [
  ['live', /(?:[(（\[【\-–—]\s*live\b|\blive\s*[)）\]】]|演唱会|现场版|现场录音)/i],
  ['remix', /\b(remix|dj)\b|radio\s*edit|混音|夜店版|电音版/i],
  ['cover', /\bcover\b|翻唱|翻奏|原唱[:：]/i],
  ['instrumental', /伴奏|纯音乐|instrumental|karaoke|伴唱|off\s*vocal/i],
  ['acoustic', /钢琴版|吉他版|acoustic|unplugged|不插电/i],
  ['sped', /加速|降速|倍速|变速|sped\s*up|slowed|男声版|女声版|抖音版|氛围版|0\.\d+\s*x/i],
  ['demo', /\bdemo\b|试听|片段|剪辑版/i],
  ['bgm', /\bbgm\b|环绕版|黑胶版|铃声版/i],
  ['medley', /串烧|组曲|\bmedley\b/i],
  ['cantonese', /粤语版|粵語版|粤语|粵語|cantonese/i],
  ['mandarin', /国语版|國語版|普通话版|国语|國語|mandarin/i],
  ['english', /英文版|英语版|english\s*version/i],
  ['japanese', /日文版|日语版|japanese\s*version/i],
  ['korean', /韩文版|韩语版|korean\s*version/i],
  ['chorus', /合唱版|合唱|对唱版|对唱|群星版/i],
  ['rerecord', /重录版|重錄版|重新录制|新录版|re-?recorded/i],
]

export function versionTags(title: string, album = ''): Set<string> {
  const text = `${title} ${album}`
  const tags = new Set<string>()
  for (const [tag, re] of VERSION_TAG_PATTERNS) {
    if (re.test(text)) tags.add(tag)
  }
  return tags
}

function sameTags(a: Set<string>, b: Set<string>): boolean {
  if (a.size !== b.size) return false
  for (const t of a) if (!b.has(t)) return false
  return true
}

/** 是否带非原版版本标记（搜索过滤用：只保留录音室原版） */
export function isVersiony(text: string): boolean {
  return versionTags(text).size > 0
}

/** 把歌手串按顺序拆成片段（保留顺序，第一位即主唱） */
function splitArtists(s: string): string[] {
  return s
    .replace(/[（()）[\]【】]/g, ' ')
    .split(/[/&、,;；]+|\bfeat\.?\b|\bft\.?\b/i)
    .map((x) => normArtist(x.trim()))
    .filter((x) => x.length >= 2)
}

/**
 * 歌手是否对得上（主唱口径）：
 * 候选第一歌手必须在目标歌手集合内，且目标第一歌手必须在候选集合内。
 * 这样「翻唱歌手 feat. 原唱」不会因为蹭到原唱名字就通过。
 */
export function artistMatches(target: string, candidate: string): boolean {
  const as = splitArtists(target)
  const cs = splitArtists(candidate)
  if (as.length === 0 || cs.length === 0) return false
  if (as.includes(cs[0]) && cs.includes(as[0])) return true
  // 歌手名带后缀差异（如「周杰伦」vs「周杰伦JayChou」、「邓紫棋」vs「G.E.M.邓紫棋」）：
  // 主唱互为子串才算对上，但蹭名上传要挡：「田馥甄的小迷妹」含「的」、
  // 「HF薛之谦」只有 2 字母前缀，都不是原唱本人
  const a0 = as[0]
  const c0 = cs[0]
  if (a0.length < 2 || c0.length < 2) return false
  const [short, long] = a0.length <= c0.length ? [a0, c0] : [c0, a0]
  if (!long.includes(short)) return false
  const extra = long.replace(short, '')
  if (extra.includes('的')) return false
  if (/^[a-z]{1,2}$/.test(extra)) return false
  return true
}

/** 专辑是否对得上（加分/放宽时长用，不作唯一硬闸：精选集收录同一录音很常见） */
export function albumMatches(target: string, candidate: string): boolean {
  const t = normTitle(target)
  const c = normTitle(candidate)
  if (!t || !c) return false
  return t === c || t.includes(c) || c.includes(t)
}

/** 候选打分（0–100）：只用于排序，是否采用由 isOriginalMatch 决定 */
export function scoreCandidate(
  candidate: UnionSong,
  title: string,
  artist: string,
  durationMs: number,
  album = '',
): number {
  let score = 0
  if (normTitle(candidate.title) === normTitle(title)) score += 50
  if (sameTags(versionTags(candidate.title, candidate.album), versionTags(title, album))) score += 15
  else score -= 60
  if (artist && artistMatches(artist, candidate.artist)) score += 25
  else score -= 20
  if (album && candidate.album && albumMatches(album, candidate.album)) score += 10
  if (candidate.isPaid) score -= 4
  if (candidate.unavailable) score -= 15
  if (durationMs > 0 && candidate.durationSec > 0) {
    const diff = Math.abs(candidate.durationSec - durationMs / 1000)
    if (diff <= 2) score += 10
    else if (diff <= 5) score += 6
    else if (diff > 10) score -= 40
  }
  return Math.max(0, Math.min(100, score))
}

/**
 * 同版原曲判定。任何一关不过就返回 false：
 * 基础标题相等 + 版本标记一致 + 主唱对上 + 时长贴近（或专辑佐证）。
 */
export function isOriginalMatch(
  c: UnionSong,
  title: string,
  durationMs: number,
  artist = '',
  album = '',
  allowUnavailable = false,
): boolean {
  // unavailable（privilege st<0/pl=0）是账号/地区相关的权益标记：
  // 默认不配，但兜底最后尝试时可放行——直链校验会做最终裁决，
  // 国内网络/带会员 Cookie 时这类候选的 outer url 有时仍可播
  if (!c.title || c.previewOnly || (c.unavailable && !allowUnavailable)) return false
  if (!c.durationSec || c.durationSec < 50) return false
  if (normTitle(c.title) !== normTitle(title)) return false
  if (!sameTags(versionTags(c.title, c.album), versionTags(title, album))) return false

  const targetSec = durationMs > 0 ? durationMs / 1000 : 0
  const diff = targetSec > 0 ? Math.abs(c.durationSec - targetSec) : Infinity
  const albumOk = Boolean(album && c.album && albumMatches(album, c.album))

  if (targetSec > 0) {
    if (diff > 5 && !(albumOk && diff <= 10)) return false
  } else if (!albumOk) {
    // 目标时长未知时没有可靠锚点：必须有专辑佐证才敢配
    return false
  }

  if (!artist || !c.artist) return false
  if (artistMatches(artist, c.artist)) return true

  // 跨语种歌手名（Utada ↔ 宇多田ヒカル）：只在时长几乎严丝合缝且专辑同名时放行。
  // 但专辑名=歌名的单曲不算佐证——翻唱上传常把专辑填成歌名、时长照抄原版，
  // 2026-12-10 用户歌单审计实测：麦恩莉/七里香/安和桥的翻唱靠此后门冒充原唱
  const albumStrong =
    albumOk && normTitle(album) !== normTitle(title) && normTitle(c.album) !== normTitle(c.title)
  // 还必须是真的跨语种（一边拉丁字母、一边汉字/假名/谚文）：
  // 两边都是中文名却对不上就是翻唱（成都/半盒利群、如愿/莉莉晓审计实测）
  const a0 = splitArtists(artist)[0] ?? ''
  const c0 = splitArtists(c.artist)[0] ?? ''
  const isLatin = (s: string) => /^[a-z0-9.]+$/.test(s)
  const crossLanguage = isLatin(a0) !== isLatin(c0)
  return diff <= 3 && albumStrong && crossLanguage
}

interface SearchAllResult {
  songs: UnionSong[]
  /** 双源都按时返回、且不是「一源空一源有」（空源可能是通道全挂，
      分不清就不缓存，免得把故障结果钉住几分钟） */
  cacheable: boolean
}

/**
 * QQ + 网易云并行搜索，单源 6s 截止：慢/挂的平台不拖整轮，
 * 先用另一平台出结果。候选池缓存 3 分钟（补搜变体、兜底匹配、
 * 重复搜索都受益）。
 */
async function searchAll(
  keyword: string,
  limit: number,
  options: MusicSourceOptions = {},
): Promise<SearchAllResult> {
  const cacheKey = `${keyword.toLowerCase()}|${limit}|${cookieFingerprint(options)}`
  const cached = poolCache.get(cacheKey)
  if (cached) return { songs: cached, cacheable: true }

  const neteaseController = new AbortController()
  const qqController = new AbortController()
  const [netease, qq] = await Promise.all([
    withDeadline(
      searchNetease(keyword, limit, options.neteaseCookie ?? '', neteaseController.signal).catch(() => null),
      SOURCE_SEARCH_DEADLINE_MS,
      null,
    ).then((r) => {
      if (r.timedOut) neteaseController.abort()
      return r
    }),
    withDeadline(
      searchQq(keyword, limit, options.qqCookie ?? '', qqController.signal).catch(() => null),
      SOURCE_SEARCH_DEADLINE_MS,
      null,
    ).then((r) => {
      if (r.timedOut) qqController.abort()
      return r
    }),
  ])
  if (netease.timedOut) console.log(`[search] "${keyword}" netease 超过 ${SOURCE_SEARCH_DEADLINE_MS}ms，先用 QQ 结果`)
  if (qq.timedOut) console.log(`[search] "${keyword}" qq 超过 ${SOURCE_SEARCH_DEADLINE_MS}ms，先用网易云结果`)

  const out: UnionSong[] = []
  for (const r of [netease, qq]) {
    r.value?.forEach((song, i) => out.push({ ...song, rank: i }))
  }
  const bothSettled = !netease.timedOut && !qq.timedOut && netease.value !== null && qq.value !== null
  const oneSideEmpty = (netease.value?.length ?? 0) === 0 !== ((qq.value?.length ?? 0) === 0)
  const cacheable = bothSettled && !oneSideEmpty
  if (cacheable) poolCache.set(cacheKey, out, POOL_CACHE_TTL_MS)
  return { songs: out, cacheable }
}

async function playUrlOf(song: UnionSong, options: MusicSourceOptions): Promise<string | null> {
  // 只缓存成功直链（5 分钟）：失败可能是瞬时故障，不钉住；
  // 搜索验证与播放兜底共用，搜过验通的歌起播兜底不用再验一轮
  const cacheKey = `${song.src}:${song.key}|${cookieFingerprint(options)}`
  const cached = playUrlCache.get(cacheKey)
  if (cached) return cached
  try {
    let url: string | null
    if (song.src === 'qq') {
      const r = await qqPlayUrl(song.key, options.qqCookie ?? '', song.durationSec, options.signal)
      url = r.url
    } else {
      url = await neteasePlayUrl(song.key, options.neteaseCookie ?? '', song.durationSec, options.signal)
    }
    if (url) playUrlCache.set(cacheKey, url, PLAY_URL_CACHE_TTL_MS)
    return url
  } catch {
    return null
  }
}

/** 字符 bigram 集合（部分关键词召回/相关性用，与手机 aggregate.ts 同步）：
 *  「修炼爱」与「修炼爱情」共享 修炼/炼爱 */
function bigrams(text: string): string[] {
  const t = normTitle(text)
  const out: string[] = []
  for (let i = 0; i + 2 <= t.length; i++) out.push(t.slice(i, i + 2))
  return [...new Set(out)]
}
/** a 的 bigram 有多少出现在 b 里（0–1）；a 太短时退化为子串判断（导出供测试） */
export function partialOverlap(a: string, b: string): number {
  const grams = bigrams(a)
  if (!grams.length) return normTitle(b).includes(normTitle(a)) && normTitle(a) ? 1 : 0
  const target = normTitle(b)
  return grams.filter((g) => target.includes(g)).length / grams.length
}

/**
 * 搜索相关性打分（导出供测试）：精确歌名 > 标题前缀（部分关键词的
 * 主召回形态，如 never → Never See Me Again）> 标题包含 > 分词命中；
 * 平台自身名次作强信号（QQ smartbox 第 2 名就是平台认定的高相关，
 * 旧打分完全忽略名次，前缀命中会被一堆同分结果淹没到 limit 之外）。
 */
export function relevanceScore(song: UnionSong, keyword: string): number {
  const kw = normTitle(keyword)
  const title = normTitle(song.title)
  const artist = normArtist(song.artist)
  const tokens = keyword.split(/\s+/).map((t) => normTitle(t)).filter((t) => t.length >= 2)
  let score = 0
  if (title && kw && title === kw) score += 80
  else if (title && kw && title.startsWith(kw)) score += 55
  else if (title && kw && title.includes(kw)) score += 35
  else if (title && kw && kw.includes(title)) score += 30
  // 分词覆盖：多词部分关键词（never see）标题里词越全越靠前
  if (tokens.length > 1 && title) {
    const hit = tokens.filter((t) => title.includes(t)).length
    score += Math.round((hit / tokens.length) * 20)
    if (hit === tokens.length) score += 6
  }
  // 部分歌名靠 bigram 重叠（与手机同步）：关键词不是标题子串时
  // （漏字/截断，如「修炼情」→「修炼爱情」）也给贴合分，relaxed 召回
  // 的结果才排得上来；已命中精确/前缀/包含的不重复加
  if (title && kw && !title.includes(kw) && !kw.includes(title)) {
    score += Math.round(partialOverlap(keyword, song.title) * 22)
  }
  if (artist && normArtist(keyword).includes(artist)) score += 25
  // 部分歌手名：「周杰」→「周杰伦」
  else if (artist && normArtist(keyword).length >= 2 && artist.includes(normArtist(keyword))) score += 18
  // 平台名次陡衰减：第 1 名 +18、第 2 名 +16……第 10 名后归零
  if (typeof song.rank === 'number') score += Math.max(0, 18 - song.rank * 2)
  if (song.album) score += 6
  if (song.coverUrl) score += 2
  if (song.isPaid) score -= 6
  if (song.unavailable) score -= 10
  return score
}

/**
 * 是否把结果硬限定在与关键词同名的歌内。
 * 旧逻辑：池子里只要有歌名恰等于关键词（如搜 never 时网易云有一堆
 * 歌名就叫 Never），就把 Never See Me Again 这类前缀命中的原唱全
 * 过滤掉——部分关键词搜索直接失效。
 * 现在只在关键词明显是完整歌名时收窄：中文歌名（晴天/说好不哭）
 * 或 ≥3 个英文词（Come Back To Me）；单个英文词/双词按部分关键词
 * 处理，精确同名靠相关性排最前，前缀命中紧随其后。
 */
export function shouldNarrowToExactTitle(keyword: string, hasExactTitle: boolean): boolean {
  if (!hasExactTitle) return false
  const kw = keyword.trim()
  if (/[\u4e00-\u9fa5]/.test(kw) && normTitle(kw).length >= 2) return true
  return kw.split(/\s+/).filter(Boolean).length >= 3
}

/**
 * 同名候选只保留原唱：按标题分组，用跨平台一致性、出现次数、
 * 排名与官方专辑给歌手打分，胜出歌手即原唱，其他歌手的翻唱
 * 一律过滤——哪怕翻唱可播、原唱暂时需会员也不拿翻唱凑数。
 * 跨语种同名歌手（Utada / 宇多田ヒカル）分数接近时一并保留。
 */
export function filterOriginalArtists(
  candidates: UnionSong[],
  originalHints: string[] = [],
): UnionSong[] {
  const hintSet = new Set(originalHints.map((h) => normArtist(h)).filter(Boolean))
  const groups = new Map<string, UnionSong[]>()
  for (const c of candidates) {
    const key = normTitle(c.title)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(c)
  }
  const keep = new Set<UnionSong>()
  for (const group of groups.values()) {
    const byArtist = new Map<
      string,
      { songs: UnionSong[]; srcs: Set<string>; bestRank: number; score: number }
    >()
    group.forEach((song, idx) => {
      const primary = splitArtists(song.artist)[0] ?? normArtist(song.artist)
      if (!byArtist.has(primary)) {
        byArtist.set(primary, { songs: [], srcs: new Set(), bestRank: song.rank ?? idx, score: 0 })
      }
      const entry = byArtist.get(primary)!
      entry.songs.push(song)
      entry.srcs.add(song.src)
      entry.bestRank = Math.min(entry.bestRank, song.rank ?? idx)
    })
    if (byArtist.size <= 1) {
      group.forEach((song) => keep.add(song))
      continue
    }
    for (const [primary, entry] of byArtist) {
      entry.score =
        entry.srcs.size * 30 +
        // 条数封顶：同一歌手在单平台刷出 5 条下架记录不应压过另一平台的原唱
        Math.min(entry.songs.length, 2) * 10 +
        // 平台自身名次陡衰减：第 1 名是平台认定的最相关（多为原唱），
        // 用合并下标会让先入池的网易云翻唱压过 QQ 第 1 名的原唱
        Math.round(60 / (entry.bestRank + 1)) +
        (entry.songs.some((x) => x.album) ? 5 : 0) +
        (entry.songs.some((x) => !x.isPaid) ? 3 : 0) +
        // 标题带 with/feat. 合作歌手多为原版单曲，翻唱很少这样标
        (entry.songs.some((x) => /[(（]\s*(with|feat\.?|ft\.?)\b/i.test(x.title)) ? 8 : 0) +
        // 全曲无版权/下架（privilege st<0 且 pl=0）多为蹭热度翻唱上传，
        // 不能让它在原唱判定里赢过可播的原唱
        (entry.songs.every((x) => x.unavailable) ? -10 : 0) +
        // 其他版本标题里明写的「原唱：X」是最硬的原唱证据
        (hintSet.has(primary) ? 40 : 0)
    }
    const ranked = [...byArtist.values()].sort(
      (a, b) =>
        b.score - a.score ||
        Number(a.songs.every((x) => x.unavailable)) - Number(b.songs.every((x) => x.unavailable)) ||
        a.bestRank - b.bestRank,
    )
    const winner = ranked[0]
    for (const entry of ranked) {
      const isWinner = entry === winner
      // 跨语种同名歌手（Utada / 宇多田ヒカル）在两平台都会有多条记录；
      // 只出现一次的近分歌手多为翻唱，不再凭名次靠前保留
      const crossLanguagePeer = entry.score >= winner.score * 0.7 && entry.songs.length >= 2
      if (isWinner || crossLanguagePeer) entry.songs.forEach((song) => keep.add(song))
    }
  }
  return candidates.filter((c) => keep.has(c))
}

/**
 * 关键词里的歌手名（如「晴天 周杰伦」中的周杰伦）：结果主唱必须对上，
 * 否则搜到的全是标题里蹭原唱名字的翻唱。
 * 歌手 token 必须整词对上主唱片段，不能子串匹配——
 * 否则英文歌名里的 to/me 会被误判为歌手名，把原唱全过滤掉。
 * 关键词本身就是完整歌名时，歌名 token 不能再当歌手名：
 * 搜「Guts」时艺人 GuTs 会让 guts 被误判为歌手 token，
 * LAUV 原唱因主唱不对上被全过滤（2026-12-10 审计实测）。
 */
export function detectArtistTokens(
  pool: UnionSong[],
  tokens: string[],
  exactTitle: string,
  hasExactTitle: boolean,
): string[] {
  return tokens
    .map((t) => normArtist(t))
    .filter(
      (t) =>
        t.length >= 2 &&
        !(hasExactTitle && normTitle(t) === exactTitle) &&
        pool.some(
          (s) => splitArtists(s.artist).includes(t) || normArtist(s.artist) === t,
        ),
    )
}


/**
 * 从候选池筛原唱并按相关性排序（与手机 aggregate.ts 同步，导出供测试）。
 * strict：关键词明显是完整歌名时只留同名（shouldNarrowToExactTitle）、
 * 歌名/歌手 token 必须同时对上；部分关键词不收窄，前缀命中保留。
 * relaxed（部分关键词召回）：不因同名曲存在而丢掉标题包含关键词的歌，
 * 歌名/歌手任一侧部分对上（包含或 bigram 重叠过半）即保留。
 * 两种口径下非原版过滤与「同名只留原唱」完全一致，绝不拿翻唱凑数。
 * 此前桌面只有 strict 一条路：部分关键词（如「修炼爱」「周杰」）平台
 * 返回少、或 token 对不上时直接没结果，手机早有 relaxed 兜底。
 */
export function collectOriginals(
  pool: UnionSong[],
  kw: string,
  limit: number,
  relaxed: boolean,
): UnionSong[] {
  const tokens = kw.split(/\s+/).filter(Boolean)
  const exactTitle = normTitle(kw)
  const hasExactTitle = pool.some(
    (s) =>
      normTitle(s.title) === exactTitle &&
      s.durationSec >= 50 &&
      versionTags(s.title, s.album).size === 0,
  )
  const narrowToExact = shouldNarrowToExactTitle(kw, hasExactTitle)
  const artistTokens = detectArtistTokens(pool, tokens, exactTitle, hasExactTitle)
  if (relaxed) {
    // 部分歌手名 token（「周杰」对「周杰伦」）：整词对不上时按包含关系补认
    for (const t of tokens.map((x) => normArtist(x))) {
      if (t.length < 2 || artistTokens.includes(t)) continue
      if (hasExactTitle && normTitle(t) === exactTitle) continue
      if (pool.some((s) => splitArtists(s.artist).some((a) => a.includes(t) || t.includes(a)))) {
        artistTokens.push(t)
      }
    }
  }
  const titleTokens = tokens
    .map((t) => normTitle(t))
    .filter(
      (t) =>
        // 单字中文歌名片段（搜「晴」）也要能过滤/召回，不能因长度被丢掉
        (t.length >= 2 || /[\u4e00-\u9fff]/.test(t)) &&
        !artistTokens.includes(normArtist(t)) &&
        pool.some((s) => normTitle(s.title).includes(t) || t.includes(normTitle(s.title))),
    )

  const seenIds = new Set<string>()
  const candidates = pool.filter((s) => {
    const id = `${s.src}:${s.key}`
    if (seenIds.has(id)) return false
    seenIds.add(id)
    if (s.previewOnly) return false
    if (!s.durationSec || s.durationSec < 50) return false
    if (versionTags(s.title, s.album).size > 0) return false
    if (!s.artist) return false
    if (!relaxed) {
      if (narrowToExact && normTitle(s.title) !== exactTitle) return false
      if (
        titleTokens.length > 0 &&
        !titleTokens.some((t) => normTitle(s.title).includes(t) || t.includes(normTitle(s.title)))
      ) {
        return false
      }
      if (
        artistTokens.length > 0 &&
        !artistTokens.some(
          (t) => splitArtists(s.artist).includes(t) || normArtist(s.artist) === t,
        )
      ) {
        return false
      }
      return true
    }
    // relaxed：任一侧部分对上即保留（无 token 可判时全留，靠相关性排序）
    if (!titleTokens.length && !artistTokens.length) return true
    const titleHit =
      titleTokens.some((t) => normTitle(s.title).includes(t) || t.includes(normTitle(s.title))) ||
      partialOverlap(kw, s.title) >= 0.5
    const artistHit = artistTokens.some(
      (t) =>
        splitArtists(s.artist).some((a) => a.includes(t) || t.includes(a)) ||
        normArtist(s.artist).includes(t),
    )
    return titleHit || artistHit
  })
  // 其他版本（钢琴版/翻唱）标题里常明写「原唱：X」，收集为原唱证据
  const originalHints: string[] = []
  for (const s of pool) {
    const m = /原唱[:：]\s*([A-Za-z0-9\u4e00-\u9fa5·・]+)/.exec(s.title)
    if (m) originalHints.push(m[1])
  }
  // 原唱判定用各平台自身名次，判定后再按相关性排序
  return filterOriginalArtists(candidates, originalHints)
    .sort((a, b) => relevanceScore(b, kw) - relevanceScore(a, kw) || (a.rank ?? 99) - (b.rank ?? 99))
    .slice(0, Math.max(limit * 2, 24))
}

/**
 * 部分关键词的补搜变体（与手机同步，导出供测试）：平台对「修炼爱周杰」
 * 这类拼写/截断词常返回 0 条，拆成 token、首尾双字、去首/去尾再搜，
 * 合并候选池后走同一原唱闸门。
 */
export function recallVariants(kw: string): string[] {
  const tokens = kw.split(/\s+/).filter((t) => t.length >= 2)
  const joined = kw.replace(/\s+/g, '')
  const out: string[] = [...tokens]
  if (joined.length >= 3) {
    out.push(joined.slice(0, 2), joined.slice(-2), joined.slice(0, -1), joined.slice(1))
  }
  return [...new Set(out)].filter((v) => v.length >= 2 && v !== kw && v !== joined).slice(0, 5)
}

/** 原唱候选 → 搜索结果：跨源去重（同歌名+主唱+时长档只留一条）。
 *  排序直接沿用 collectOriginals 的相关性序；不在这里做直链验通
 *  加分，起播时由 resolveAudio 校验完整直链。 */
function hitsFromOriginals(originals: UnionSong[], limit: number): SearchHit[] {
  const hits: SearchHit[] = []
  const seenSongs = new Set<string>()
  for (const s of originals) {
    if (hits.length >= limit) break
    const primary = splitArtists(s.artist)[0] ?? normArtist(s.artist)
    const dedupeKey = `${normTitle(s.title)}|${primary}|${Math.round(s.durationSec / 10)}`
    if (seenSongs.has(dedupeKey)) continue
    seenSongs.add(dedupeKey)
    hits.push({
      id: `${s.src}:${s.key}`,
      src: s.src,
      title: s.title,
      artist: s.artist,
      album: s.album,
      durationSec: s.durationSec,
      coverUrl: s.coverUrl ?? '',
      isPaid: s.isPaid,
      unavailable: s.unavailable,
    })
  }
  return hits
}

async function runAggregateSearch(
  kw: string,
  limit: number,
  options: MusicSourceOptions,
): Promise<{ hits: SearchHit[]; cacheable: boolean }> {
  const emitPartial = (originals: UnionSong[]): void => {
    if (!options.onPartial || originals.length === 0) return
    try {
      options.onPartial(hitsFromOriginals(originals, limit))
    } catch {
      // 渲染窗已关等情况不影响搜索本身
    }
  }

  // 部分关键词（单/双英文词）前缀召回要更深的池子：网易云前 30 条
  // 常被同名歌与歌手名含关键词的歌占满（never 的前 30 里没有
  // Never See Me Again，靠 QQ smartbox 前缀建议 + 深池才召得回）
  const tokenCount = kw.split(/\s+/).filter(Boolean).length
  const isPartialLatin = !/[\u4e00-\u9fa5]/.test(kw) && tokenCount <= 2
  const main = await searchAll(kw, isPartialLatin ? 60 : 30, options)
  let pool = main.songs
  let cacheable = main.cacheable
  // 诊断日志（仅主进程控制台，不进 UI）：真机排查某平台 0 结果/原唱被过滤
  console.log(
    `[search] "${kw}" pool qq=${pool.filter((s) => s.src === 'qq').length}` +
      ` netease=${pool.filter((s) => s.src === 'netease').length}` +
      ` top=${pool.slice(0, 6).map((s) => `${s.src}#${s.rank}:${s.title}/${s.artist}`).join(' | ')}`,
  )
  let originals = collectOriginals(pool, kw, limit, false)
  // 增量出结果：原唱一筛出来先推给 UI，不等补搜
  emitPartial(originals)
  if (originals.length < 3) {
    // 部分关键词召回（与手机同步）：主搜结果太少时补搜变体并放宽匹配，
    // 合并后重筛；原唱闸门不变，relaxed 不比 strict 多就不换。
    // 变体并行搜（各自有单源截止+候选池缓存），不再是整轮串行等待
    const variants = recallVariants(kw)
    if (variants.length) {
      const extra = await Promise.all(variants.map((v) => searchAll(v, 20, options)))
      if (extra.some((r) => !r.cacheable)) cacheable = false
      const byId = new Map<string, UnionSong>()
      for (const song of [...pool, ...extra.flatMap((r) => r.songs)]) {
        const id = `${song.src}:${song.key}`
        const prev = byId.get(id)
        if (!prev || (song.rank ?? 99) < (prev.rank ?? 99)) byId.set(id, song)
      }
      pool = [...byId.values()]
    }
    const relaxed = collectOriginals(pool, kw, limit, true)
    if (relaxed.length > originals.length) {
      originals = relaxed
      emitPartial(originals)
    }
    console.log(
      `[search] "${kw}" partial-recall variants=${variants.join(',')} pool=${pool.length} originals=${originals.length}`,
    )
  }

  console.log(
    `[search] "${kw}" originals=` +
      originals.map((s) => `${s.src}:${s.title}/${s.artist}${s.unavailable ? '(unavailable)' : ''}`).join(' | '),
  )
  return { hits: hitsFromOriginals(originals, limit), cacheable }
}

/**
 * 聚合搜索：QQ + 网易云并行（单源 6s 截止）→ 过滤非原版/试听 →
 * 同名只留原唱 → 相关性排序 → 跨源去重。返回路径不做直链预校验
 * 扇出，可播性统一等用户点播时 resolveAudio 校验。
 * 增量：原唱筛出即经 options.onPartial 先推一版，UI 不用等补搜。
 * 缓存：同词结果 5 分钟（双源都健康才缓存，空结果不缓存免钉故障），
 * 同词并发合并为一轮。原唱暂时拿不到直链（VIP/地区）时仍返回
 * 原唱候选，播放时再聚合匹配或提示 Cookie，绝不拿翻唱凑数。
 * 关键词明显是完整歌名时结果限定在该歌名内；部分关键词走前缀/
 * 分词召回 + 相关性排序（精确 > 前缀 > 包含），原唱过滤照常；
 * 只搜到很少结果时按部分关键词召回（变体补搜 + 放宽匹配），原唱闸门不变。
 */
export async function aggregateSearch(
  keyword: string,
  limit = 12,
  options: MusicSourceOptions = {},
): Promise<SearchHit[]> {
  const kw = keyword.trim()
  if (!kw) return []
  const cacheKey = `${kw.toLowerCase()}|${limit}|${cookieFingerprint(options)}`
  const cached = resultCache.get(cacheKey)
  if (cached) {
    console.log(`[search] "${kw}" 命中结果缓存 ${cached.length} 首`)
    return cached.slice()
  }
  const inflight = aggregateInflight.get(cacheKey)
  if (inflight) return inflight.then((hits) => hits.slice())

  const promise = runAggregateSearch(kw, limit, options).then(({ hits, cacheable }) => {
    if (cacheable && hits.length > 0) resultCache.set(cacheKey, hits, RESULT_CACHE_TTL_MS)
    return hits
  })
  aggregateInflight.set(cacheKey, promise)
  try {
    return (await promise).slice()
  } finally {
    aggregateInflight.delete(cacheKey)
  }
}


export interface ExternalResolveResult {
  url: string
  matched: UnionSong
  score: number
}

/**
 * 给一首导入曲目在外部源找**同版原曲**的完整可播直链。
 * 关键词逐轮回退；闸门全过且直链通过完整性校验才采用，
 * 取不到返回 null，由调用方提示配会员 Cookie 或明确报错。
 */
export async function resolveForTrack(
  title: string,
  artist: string,
  durationMs: number,
  album = '',
  options: MusicSourceOptions = {},
): Promise<ExternalResolveResult | null> {
  const bareTitle = title.replace(/\([^)]*\)|（[^）]*）|\[[^\]]*\]|【[^】]*】/g, ' ').trim()
  const keywords = [
    `${title} ${artist}`.trim(),
    album ? `${bareTitle} ${album}`.trim() : '',
    bareTitle,
    title.trim(),
  ].filter((k, i, arr) => k.length >= 2 && arr.indexOf(k) === i)
  const tried = new Set<string>()
  if (options.excludeId) tried.add(options.excludeId)

  let unavailableAttempts = 0
  for (const keyword of keywords) {
    const candidates = (await searchAll(keyword, 30, options)).songs
    const ranked = candidates
      .filter(
        (c) =>
          !tried.has(`${c.src}:${c.key}`) &&
          isOriginalMatch(c, title, durationMs, artist, album, true),
      )
      .map((c) => ({ c, score: scoreCandidate(c, title, artist, durationMs, album) }))
      // 可播候选优先；unavailable 只是权益标记，最后尝试（直链校验裁决），
      // 总尝试数封顶 3，避免每首失败曲都拖长等待
      .sort((x, y) => Number(x.c.unavailable ?? false) - Number(y.c.unavailable ?? false) || y.score - x.score)

    for (const { c, score } of ranked.slice(0, 10)) {
      if (c.unavailable && unavailableAttempts >= 3) continue
      if (c.unavailable) unavailableAttempts++
      tried.add(`${c.src}:${c.key}`)
      const url = await playUrlOf(c, options)
      if (url) return { url, matched: c, score }
    }
  }
  return null
}

/**
 * 只找同版原曲的匹配曲目（不验直链），歌词服务用：
 * 原平台无歌词时拿匹配曲目的歌词。闸门与播放兜底完全一致。
 */
export async function findMatchedSong(
  title: string,
  artist: string,
  durationMs: number,
  album = '',
  options: MusicSourceOptions = {},
): Promise<UnionSong | null> {
  const bareTitle = title.replace(/\([^)]*\)|（[^）]*）|\[[^\]]*\]|【[^】]*】/g, ' ').trim()
  const keywords = [`${title} ${artist}`.trim(), bareTitle].filter(
    (k, i, arr) => k.length >= 2 && arr.indexOf(k) === i,
  )
  for (const keyword of keywords) {
    const candidates = (await searchAll(keyword, 30, options)).songs
    const ranked = candidates
      .filter(
        (c) =>
          `${c.src}:${c.key}` !== options.excludeId &&
          // 歌词不依赖播放权益，unavailable 候选的歌词照样可用
          isOriginalMatch(c, title, durationMs, artist, album, true),
      )
      .map((c) => ({ c, score: scoreCandidate(c, title, artist, durationMs, album) }))
      .sort((x, y) => y.score - x.score)
    if (ranked.length > 0) return ranked[0].c
  }
  return null
}
