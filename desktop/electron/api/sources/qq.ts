import { requestJson, requestText } from '../http'
import { probeAudioUrl } from './validate'

/**
 * QQ 音乐源：官方搜索 + vkey 直链 + 歌词。
 *
 * 搜索  shc.y.qq.com/soso/fcgi-bin/search_for_qq_cp（旧版 GET 全量搜索，
 *       2026-12-13 实测匿名可返回完整列表；c.y.qq.com 同路径恒 500，
 *       必须走 shc 主机）→ musicu.fcg DoSearchForQQMusicDesktop（未登录/
 *       部分地区恒返回空列表，留作登录态下的补充通道）→ smartbox_new.fcg
 *       建议接口（只有约 4 条建议，此前是实际主力，用户端一断 QQ 整源
 *       0 首——搜「虚拟」只剩网易云 3 首即此因）。
 *       带 Cookie 搜空/失败时匿名重试一轮：过期/不完整的 Cookie 会让
 *       免费歌也搜不到（与 qqPlayUrl 同口径）。
 * 直链  musicu.fcg vkey.GetVkeyServer/CgiGetVkey
 *       先默认请求；purl 为空时用响应里 filename 的 media_mid
 *       （注意：media_mid 与 songmid 不同，用 songmid 拼文件名是错的）
 *       按 M800/M500/C400 逐档回退，每档都做完整性校验。
 *       配了会员 Cookie 先带 Cookie 试，失败再匿名重试——
 *       过期/不完整的 Cookie 会让免费歌也拿不到 purl。
 * 歌词  c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg（nobase64=1）
 * VIP 曲完整直链依赖用户自己的会员 Cookie（uin/loginflag 按真实账号走）。
 */

export interface QqSong {
  src: 'qq'
  /** songmid */
  key: string
  title: string
  artist: string
  album: string
  durationSec: number
  coverUrl: string
  isPaid?: boolean
}

interface QqSearchResponse {
  req?: {
    data?: {
      body?: {
        song?: {
          list?: Array<{
            mid?: string
            name?: string
            title?: string
            interval?: number
            singer?: Array<{ name?: string }>
            album?: { name?: string; mid?: string }
            pay?: { pay_play?: number }
          }>
        }
      }
    }
  }
}

interface QqVkeyResponse {
  req_0?: {
    code?: number
    data?: {
      sip?: string[]
      midurlinfo?: Array<{ purl?: string; filename?: string; result?: number }>
    }
  }
}

interface QqDetailResponse {
  req?: {
    data?: {
      track_info?: {
        mid?: string
        name?: string
        interval?: number
        singer?: Array<{ name?: string }>
        album?: { name?: string; mid?: string }
        pay?: { pay_play?: number }
        file?: { media_mid?: string }
      }
    }
  }
}

export function extractQqUin(cookie: string): string {
  const m = cookie.match(/(?:^|;\s*)(?:p_)?uin=o?(\d{5,12})/)
  return m ? m[1] : ''
}

/** 专辑封面：albummid 拼图（与歌单导入同一规则） */
export function qqCoverUrl(albummid: string | undefined): string {
  return albummid ? `https://y.gtimg.cn/music/photo_new/T002R300x300M000${albummid}.jpg` : ''
}

const GUID =
  process.env.PULSE_QQ_GUID ??
  String(Math.floor(Math.random() * 9_000_000_000) + 1_000_000_000)

function qqHeaders(cookie: string): Record<string, string> {
  const headers: Record<string, string> = { Referer: 'https://y.qq.com/' }
  // 粘贴/扫码来的 Cookie 可能混入换行，axios 会因非法 header 字符整请求抛错
  const clean = cookie.replace(/[\r\n]+/g, ' ').trim()
  if (clean) headers.Cookie = clean
  return headers
}

interface QqLegacySearchResponse {
  code?: number
  data?: {
    song?: {
      list?: Array<{
        songmid?: string
        songname?: string
        interval?: number
        singer?: Array<{ name?: string }>
        albumname?: string
        albummid?: string
        pay?: { payplay?: number; pay_play?: number }
      }>
    }
  }
}

/**
 * 旧版 GET 全量搜索（主力）：shc 主机匿名即返回完整列表，
 * 字段是旧命名（songmid/songname/albumname/pay.payplay）。
 */
async function searchQqLegacy(
  keyword: string,
  limit: number,
  cookie: string,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<QqSong[]> {
  const q = new URLSearchParams({
    ct: '24', qqmusic_ver: '1298', new_json: '1', remoteplace: 'txt.yqq.song',
    searchid: String(Date.now()).slice(-10), t: '0', aggr: '1', cr: '1',
    catZhida: '1', lossless: '0', flag_qc: '0', p: '1',
    n: String(Math.max(1, Math.min(50, limit))), w: keyword, g_tk: '5381',
    loginUin: '0', hostUin: '0', format: 'json', inCharset: 'utf8',
    outCharset: 'utf-8', notice: '0', platform: 'yqq.json', needNewCode: '0',
  })
  const resp = await requestJson<QqLegacySearchResponse>(
    `https://shc.y.qq.com/soso/fcgi-bin/search_for_qq_cp?${q}`,
    // 搜索通道本身就是互为重试：单请求不再退避重试，避免一条慢通道
    // 吃掉聚合层 6s 截止、后面的兜底通道根本没机会启动
    { headers: qqHeaders(cookie), timeoutMs, retries: 0, signal },
  )
  const out: QqSong[] = []
  for (const s of resp.data?.song?.list ?? []) {
    if (!s.songmid || !s.songname) continue
    out.push({
      src: 'qq',
      key: s.songmid,
      title: s.songname,
      artist: (s.singer ?? []).map((x) => x.name).filter(Boolean).join(' / '),
      album: s.albumname ?? '',
      durationSec: s.interval ?? 0,
      coverUrl: qqCoverUrl(s.albummid),
      isPaid: (s.pay?.payplay ?? s.pay?.pay_play ?? 0) > 0,
    })
    if (out.length >= limit) break
  }
  return out
}

async function searchQqDesktop(
  keyword: string,
  limit: number,
  cookie: string,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<QqSong[]> {
  const resp = await requestJson<QqSearchResponse>('https://u.y.qq.com/cgi-bin/musicu.fcg', {
    method: 'POST',
    json: {
      comm: { ct: 24, cv: 0 },
      req: {
        module: 'music.search.SearchCgiService',
        method: 'DoSearchForQQMusicDesktop',
        param: {
          num_per_page: Math.max(1, Math.min(50, limit)),
          page_num: 1,
          query: keyword,
          search_type: 0,
        },
      },
    },
    headers: qqHeaders(cookie),
    timeoutMs,
    retries: 0,
    signal,
  })
  const list = resp.req?.data?.body?.song?.list ?? []
  const out: QqSong[] = []
  for (const s of list) {
    const title = s.name ?? s.title ?? ''
    if (!s.mid || !title) continue
    out.push({
      src: 'qq',
      key: s.mid,
      title,
      artist: (s.singer ?? []).map((x) => x.name).filter(Boolean).join(' / '),
      album: s.album?.name ?? '',
      durationSec: s.interval ?? 0,
      coverUrl: qqCoverUrl(s.album?.mid),
      isPaid: (s.pay?.pay_play ?? 0) > 0,
    })
    if (out.length >= limit) break
  }
  return out
}

/** 歌曲详情：补歌手/专辑/时长/封面（smartbox 兜底与歌词匹配用） */
export async function qqSongDetail(
  songmid: string,
  cookie = '',
  timeoutMs = 8000,
  signal?: AbortSignal,
): Promise<QqSong | null> {
  try {
    const resp = await requestJson<QqDetailResponse>('https://u.y.qq.com/cgi-bin/musicu.fcg', {
      method: 'POST',
      json: {
        comm: { ct: 24, cv: 0 },
        req: {
          module: 'music.pf_song_detail_svr',
          method: 'get_song_detail_yqq',
          param: { song_mid: songmid },
        },
      },
      headers: qqHeaders(cookie),
      timeoutMs,
      // 搜索兜底传短预算时不重试；独立详情查询保持原有一次重试
      retries: timeoutMs >= 8000 ? 1 : 0,
      signal,
    })
    const t = resp.req?.data?.track_info
    if (!t?.mid || !t.name) return null
    return {
      src: 'qq',
      key: t.mid,
      title: t.name,
      artist: (t.singer ?? []).map((x) => x.name).filter(Boolean).join(' / '),
      album: t.album?.name ?? '',
      durationSec: t.interval ?? 0,
      coverUrl: qqCoverUrl(t.album?.mid),
      isPaid: (t.pay?.pay_play ?? 0) > 0,
    }
  } catch {
    return null
  }
}

/**
 * smartbox 建议接口兜底：desktop 搜索恒空时用它拿 songmid，
 * 再逐首查详情补齐元数据。建议结果通常只有最相关的一首，
 * 但对「导入曲兜底匹配」足够（要找的正是那一首原版）。
 */
async function searchQqSmartbox(
  keyword: string,
  limit: number,
  cookie: string,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<QqSong[]> {
  const startedAt = Date.now()
  const url =
    'https://c.y.qq.com/splcloud/fcgi-bin/smartbox_new.fcg' +
    `?key=${encodeURIComponent(keyword)}&format=json`
  const text = await requestText(
    url,
    qqHeaders(cookie),
    Math.max(500, Math.min(1800, Math.floor(timeoutMs * 0.55))),
    signal,
  )
  let data: {
    data?: { song?: { itemlist?: Array<{ mid?: string; name?: string; singer?: string }> } }
  }
  try {
    data = JSON.parse(text)
  } catch {
    return []
  }
  const items = (data.data?.song?.itemlist ?? []).filter((x) => x.mid).slice(0, Math.min(limit, 12))
  const detailBudgetMs = Math.max(400, timeoutMs - (Date.now() - startedAt))
  const details = await Promise.all(
    items.map((x) => qqSongDetail(x.mid!, cookie, detailBudgetMs, signal)),
  )
  const out: QqSong[] = []
  details.forEach((d, i) => {
    if (d) out.push(d)
    else if (items[i].name) {
      out.push({
        src: 'qq',
        key: items[i].mid!,
        title: items[i].name!,
        artist: items[i].singer ?? '',
        album: '',
        durationSec: 0,
        coverUrl: '',
      })
    }
  })
  return out
}

type QqSearchChannel = (
  keyword: string,
  limit: number,
  cookie: string,
  timeoutMs: number,
  signal: AbortSignal,
) => Promise<QqSong[]>

/**
 * QQ 搜索总预算必须小于聚合层单源 6s 截止。此前三通道串行、每条
 * 请求还能 8s 超时后退避重试：legacy 一慢，desktop/smartbox 还没
 * 启动聚合层就已把 QQ 整源丢弃，表现为 QQ 0 首/搜索巨慢。
 * 现在 legacy+desktop 并行竞速，smartbox 延后 900ms 兜底；带
 * Cookie 全空时立刻匿名重试，Cookie 通道迟迟无结果则 2.6s 后
 * hedged 匿名并行。任一全量通道先有结果即采用；smartbox 只有
 * 建议条数，若全量通道还在跑则多等 500ms 优先全量结果。
 */
const QQ_SEARCH_BUDGET_MS = 5400
const QQ_SMARTBOX_DELAY_MS = 900
const QQ_ANON_HEDGE_MS = 2600
const QQ_SMARTBOX_GRACE_MS = 500

export async function searchQq(keyword: string, limit = 12, cookie = '', signal?: AbortSignal): Promise<QqSong[]> {
  const startedAt = Date.now()
  const channels: Array<[string, QqSearchChannel]> = [
    ['legacy', searchQqLegacy],
    ['desktop', searchQqDesktop],
    ['smartbox', searchQqSmartbox],
  ]

  return new Promise<QqSong[]>((resolve) => {
    let finished = false
    let anonLaunched = !cookie
    let cookieOutstanding = 0
    let primaryOutstanding = 0
    let totalOutstanding = 0
    let heldSmartbox: { hits: QqSong[]; label: string } | null = null
    const timers = new Set<ReturnType<typeof setTimeout>>()
    const controllers = new Set<AbortController>()

    const later = (fn: () => void, delayMs: number): void => {
      const timer = setTimeout(() => {
        timers.delete(timer)
        fn()
      }, delayMs)
      timers.add(timer)
    }
    const finish = (hits: QqSong[], label: string): void => {
      if (finished) return
      finished = true
      for (const timer of timers) clearTimeout(timer)
      timers.clear()
      for (const controller of controllers) controller.abort()
      controllers.clear()
      signal?.removeEventListener('abort', onAbort)
      if (hits.length > 0) {
        console.log(
          `[qq-search] "${keyword}" ${label}=${hits.length}` +
            ` top=${hits[0].title}/${hits[0].artist} elapsed=${Date.now() - startedAt}ms`,
        )
      } else {
        console.log(
          `[qq-search] "${keyword}" all channels empty elapsed=${Date.now() - startedAt}ms`,
        )
      }
      resolve(hits)
    }
    const onAbort = (): void => {
      finish([], 'aborted')
    }
    if (signal?.aborted) {
      finish([], 'aborted')
      return
    }
    signal?.addEventListener('abort', onAbort, { once: true })

    const remainingMs = (): number =>
      Math.max(400, QQ_SEARCH_BUDGET_MS - (Date.now() - startedAt))

    const launchAnon = (): void => {
      if (finished || anonLaunched) return
      anonLaunched = true
      launchRound('')
    }
    const maybeFinishEmpty = (): void => {
      if (!finished && anonLaunched && totalOutstanding === 0) {
        if (heldSmartbox) finish(heldSmartbox.hits, heldSmartbox.label)
        else finish([], 'empty')
      }
    }
    const launchRound = (ck: string): void => {
      for (const [name, fn] of channels) {
        const isPrimary = name !== 'smartbox'
        totalOutstanding++
        if (ck) cookieOutstanding++
        if (isPrimary) primaryOutstanding++
        const run = (): void => {
          if (finished) return
          const timeoutMs = isPrimary
            ? Math.min(4300, remainingMs())
            : Math.min(3300, remainingMs())
          const controller = new AbortController()
          controllers.add(controller)
          fn(keyword, limit, ck, timeoutMs, controller.signal)
            .then((hits) => {
              controllers.delete(controller)
              totalOutstanding--
              if (ck) cookieOutstanding--
              if (isPrimary) primaryOutstanding--
              if (finished) return
              // 每条通道都落一行诊断：真机能看到 legacy-first 竞速
              // 实际由哪条命中、哪条为空/失败，不用再靠结果倒推
              console.log(
                `[qq-search] "${keyword}" ${name}${ck ? '' : '(anon)'} result=${hits.length}` +
                  ` elapsed=${Date.now() - startedAt}ms`,
              )
              if (hits.length > 0) {
                const label = `${name}${ck ? '' : '(anon)'}`
                if (!isPrimary && primaryOutstanding > 0 && !heldSmartbox) {
                  heldSmartbox = { hits, label }
                  later(() => {
                    if (heldSmartbox) finish(heldSmartbox.hits, heldSmartbox.label)
                  }, QQ_SMARTBOX_GRACE_MS)
                } else {
                  finish(hits, label)
                }
                return
              }
              if (heldSmartbox && primaryOutstanding === 0) {
                finish(heldSmartbox.hits, heldSmartbox.label)
                return
              }
              if (ck && cookieOutstanding === 0) launchAnon()
              maybeFinishEmpty()
            })
            .catch((err: unknown) => {
              controllers.delete(controller)
              totalOutstanding--
              if (ck) cookieOutstanding--
              if (isPrimary) primaryOutstanding--
              if (finished) return
              console.log(
                `[qq-search] "${keyword}" ${name}${ck ? '' : '(anon)'} failed: ${String(err)}`,
              )
              if (heldSmartbox && primaryOutstanding === 0) {
                finish(heldSmartbox.hits, heldSmartbox.label)
                return
              }
              if (ck && cookieOutstanding === 0) launchAnon()
              maybeFinishEmpty()
            })
        }
        if (isPrimary) run()
        else later(run, QQ_SMARTBOX_DELAY_MS)
      }
    }

    later(() => {
      if (heldSmartbox) finish(heldSmartbox.hits, heldSmartbox.label)
      else finish([], 'deadline')
    }, QQ_SEARCH_BUDGET_MS)
    launchRound(cookie)
    if (cookie) later(launchAnon, QQ_ANON_HEDGE_MS)
  })
}

async function vkeyOnce(
  songmid: string,
  cookie: string,
  filenames: string[] | undefined,
  expectedDurationSec: number,
  signal?: AbortSignal,
): Promise<{ url: string | null; mediaMid: string }> {
  const uin = extractQqUin(cookie)
  const param: Record<string, unknown> = {
    guid: GUID,
    songmid: filenames ? filenames.map(() => songmid) : [songmid],
    songtype: filenames ? filenames.map(() => 0) : [0],
    uin: uin || '0',
    loginflag: uin ? 1 : 0,
    platform: '20',
  }
  if (filenames) param.filename = filenames
  const resp = await requestJson<QqVkeyResponse>('https://u.y.qq.com/cgi-bin/musicu.fcg', {
    method: 'POST',
    json: {
      comm: { uin: uin || 0, format: 'json', ct: 24, cv: 0 },
      req_0: { module: 'vkey.GetVkeyServer', method: 'CgiGetVkey', param },
    },
    headers: qqHeaders(cookie),
    retries: 1,
    signal,
  })
  const data = resp.req_0?.data
  const sip = data?.sip?.find((s) => /^https?:\/\//.test(s)) ?? 'https://aqqmusic.tc.qq.com/'
  let mediaMid = ''
  for (const info of data?.midurlinfo ?? []) {
    // filename 形如 C400<media_mid>.m4a，media_mid 与 songmid 不同
    const m = /^(?:M800|M500|C400|RS01)(.+)\.(?:mp3|m4a)$/.exec(info.filename ?? '')
    if (m) mediaMid = m[1]
    if (!info.purl) continue
    const remote = /^https?:\/\//.test(info.purl) ? info.purl : sip + info.purl
    const probe = await probeAudioUrl(remote, {
      referer: 'https://y.qq.com/',
      expectedDurationSec,
      signal,
    })
    if (probe.ok) return { url: probe.finalUrl, mediaMid }
  }
  return { url: null, mediaMid }
}

/**
 * songmid → 完整音轨直链（拿不到/只有试听片段返回 null，并给出原因）。
 * 顺序：带会员 Cookie 默认请求 → media_mid 音质档回退 →
 * 匿名重试（Cookie 过期/不完整时免费歌不应被连累）。
 */
export async function qqPlayUrl(
  songmid: string,
  cookie: string,
  expectedDurationSec = 0,
  signal?: AbortSignal,
): Promise<{ url: string; reason?: undefined } | { url: null; reason: string }> {
  const cookieVariants = cookie ? [cookie, ''] : ['']
  for (const ck of cookieVariants) {
    try {
      const first = await vkeyOnce(songmid, ck, undefined, expectedDurationSec, signal)
      if (first.url) return { url: first.url }
      if (first.mediaMid) {
        const filenames = [
          `M800${first.mediaMid}.mp3`,
          `M500${first.mediaMid}.mp3`,
          `C400${first.mediaMid}.m4a`,
        ]
        const second = await vkeyOnce(songmid, ck, filenames, expectedDurationSec, signal)
        if (second.url) return { url: second.url }
      }
    } catch {
      // 网络/接口异常：继续试下一个 Cookie 变体，最终由上层换源
    }
  }
  return { url: null, reason: 'QQ音乐未给出播放地址（VIP / 区域受限）' }
}

/** QQ 歌词原文（LRC + 翻译 LRC）；无歌词返回空串 */
export async function qqLyrics(
  songmid: string,
  cookie = '',
): Promise<{ lyric: string; translation: string }> {
  const url =
    'https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg' +
    `?songmid=${encodeURIComponent(songmid)}&format=json&nobase64=1&g_tk=5381`
  const text = await requestText(url, {
    Referer: 'https://y.qq.com/portal/player.html',
    ...(cookie ? { Cookie: cookie } : {}),
  })
  try {
    const data = JSON.parse(text) as { code?: number; lyric?: string; trans?: string }
    if (data.code !== 0) return { lyric: '', translation: '' }
    return { lyric: data.lyric ?? '', translation: data.trans ?? '' }
  } catch {
    return { lyric: '', translation: '' }
  }
}
