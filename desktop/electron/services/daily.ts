import type { Playlist, Track } from '../../src/shared/ipc'
import { requestJson, DESKTOP_UA } from '../api/http'
import { httpsCover } from '../api/sources/netease'
import { extractQqUin, qqCoverUrl } from '../api/sources/qq'
import { fetchQqPlaylist } from '../api/qq'

/**
 * 每日推荐（0.7.0）：登录本人账号后拉取，入库为特殊歌单进封面墙。
 *   网易云：GET music.163.com/api/v3/discovery/recommend/songs（带 MUSIC_U）
 *           云端匿名实测返回 data.dailySongs（ar/al/dt 形态）；带 Cookie 为个性化日推。
 *           旧 /api/v1/discovery/recommend/songs（recommend 数组）作回退。
 *   QQ 每日 30 首：musicu music.ai_track_daily_svr/GetDailyTrack（带本人 Cookie+uin；
 *           云端匿名实测 req.code=500005，疑似需登录态，待真机验证）；
 *           回退 music.recommend.RecommendFeed/get_recommend_feed（带 Cookie 时
 *           货架里应出现「每日30首」卡片，取其 dissid 再走歌单拉取）。
 * 只用官方接口 + 本人凭据，不绕付费墙；解析函数导出供单测。
 */

function todayKey(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/* ============================== 网易云 ============================== */

interface NeteaseDailySong {
  id?: number
  name?: string
  ar?: Array<{ name?: string }>
  artists?: Array<{ name?: string }>
  al?: { name?: string; picUrl?: string }
  album?: { name?: string; picUrl?: string }
  dt?: number
  duration?: number
}

/** 网易云日推单曲 → Track（v3 ar/al/dt 与 v1 artists/album/duration 双形态，导出供测试） */
export function mapNeteaseDailySong(s: NeteaseDailySong): Track | null {
  if (s.id == null || !s.name) return null
  const artists = s.ar ?? s.artists ?? []
  const album = s.al ?? s.album
  return {
    id: `netease:${s.id}`,
    title: s.name,
    artist: artists.map((a) => a.name).filter(Boolean).join(' / '),
    album: album?.name ?? '',
    durationMs: s.dt ?? s.duration ?? 0,
    coverUrl: httpsCover(album?.picUrl),
    audioUrl: null,
  }
}

/** 从网易云日推响应体抽曲目（v3 data.dailySongs / v1 recommend，导出供测试） */
export function parseNeteaseDaily(body: unknown): Track[] {
  const b = body as {
    data?: { dailySongs?: NeteaseDailySong[] }
    recommend?: NeteaseDailySong[]
  } | null
  const list = b?.data?.dailySongs ?? b?.recommend ?? []
  const seen = new Set<string>()
  const out: Track[] = []
  for (const s of list) {
    const t = mapNeteaseDailySong(s)
    if (t && !seen.has(t.id)) {
      seen.add(t.id)
      out.push(t)
    }
  }
  return out
}

export async function fetchNeteaseDaily(cookie: string): Promise<Playlist> {
  const headers: Record<string, string> = {
    'User-Agent': DESKTOP_UA,
    Referer: 'https://music.163.com/',
  }
  if (cookie) headers.Cookie = cookie
  let tracks: Track[] = []
  const v3 = await requestJson<unknown>('https://music.163.com/api/v3/discovery/recommend/songs', {
    headers,
    retries: 1,
  }).catch(() => null)
  tracks = parseNeteaseDaily(v3)
  if (tracks.length === 0) {
    const v1 = await requestJson<unknown>('https://music.163.com/api/v1/discovery/recommend/songs', {
      headers,
      retries: 1,
    }).catch(() => null)
    tracks = parseNeteaseDaily(v1)
  }
  if (tracks.length === 0) throw new Error('网易云每日推荐为空，Cookie 可能已过期，请重新扫码登录')
  return {
    id: `netease:daily:${todayKey()}`,
    platform: 'netease',
    name: `每日推荐 · ${todayKey().slice(5)}`,
    coverUrl: tracks.find((t) => t.coverUrl)?.coverUrl ?? '',
    tracks,
  }
}

/* ============================== QQ 每日 30 首 ============================== */

interface QqRawSong {
  mid?: string
  songmid?: string
  name?: string
  songname?: string
  title?: string
  interval?: number
  singer?: Array<{ name?: string }>
  album?: { name?: string; mid?: string }
  albumname?: string
  albummid?: string
}

/** QQ 歌曲对象（多种字段形态）→ Track（导出供测试） */
export function mapQqDailySong(s: QqRawSong): Track | null {
  const mid = s.mid ?? s.songmid
  const title = s.name ?? s.songname ?? s.title
  if (!mid || !title) return null
  return {
    id: `qq:${mid}`,
    title,
    artist: (s.singer ?? []).map((x) => x.name).filter(Boolean).join(' / '),
    album: s.album?.name ?? s.albumname ?? '',
    durationMs: (s.interval ?? 0) * 1000,
    coverUrl: qqCoverUrl(s.album?.mid ?? s.albummid),
    audioUrl: null,
  }
}

/** 深挖响应里所有形似 QQ 歌曲的对象（mid+name+singer），去重（导出供测试） */
export function extractQqSongsDeep(body: unknown, limit = 60): Track[] {
  const out: Track[] = []
  const seen = new Set<string>()
  const walk = (node: unknown, depth: number): void => {
    if (out.length >= limit || depth > 8 || node == null) return
    if (Array.isArray(node)) {
      for (const item of node) walk(item, depth + 1)
      return
    }
    if (typeof node !== 'object') return
    const obj = node as Record<string, unknown>
    const track = mapQqDailySong(obj as QqRawSong)
    if (track && Array.isArray(obj.singer) && !seen.has(track.id)) {
      seen.add(track.id)
      out.push(track)
    }
    for (const v of Object.values(obj)) walk(v, depth + 1)
  }
  walk(body, 0)
  return out
}

/** 深挖推荐流里「每日」卡片的歌单 id（dissid，导出供测试） */
export function findDailyDissid(body: unknown): string {
  let found = ''
  const walk = (node: unknown, depth: number): void => {
    if (found || depth > 8 || node == null) return
    if (Array.isArray(node)) {
      for (const item of node) walk(item, depth + 1)
      return
    }
    if (typeof node !== 'object') return
    const obj = node as Record<string, unknown>
    const title = String(obj.title ?? obj.name ?? '')
    const id = obj.dissid ?? obj.id
    if (/每日|30\s*首/.test(title) && (typeof id === 'number' || typeof id === 'string') && String(id).length >= 5) {
      found = String(id)
      return
    }
    for (const v of Object.values(obj)) walk(v, depth + 1)
  }
  walk(body, 0)
  return found
}

async function qqMusicu(cookie: string, module: string, method: string, param: unknown): Promise<unknown> {
  const uin = extractQqUin(cookie)
  const headers: Record<string, string> = { Referer: 'https://y.qq.com/' }
  if (cookie) headers.Cookie = cookie
  return requestJson<unknown>('https://u.y.qq.com/cgi-bin/musicu.fcg', {
    method: 'POST',
    json: {
      comm: { ct: 24, cv: 0, uin: uin ? Number(uin) : 0 },
      req: { module, method, param },
    },
    headers,
    retries: 1,
  })
}

export async function fetchQqDaily(cookie: string): Promise<Playlist> {
  const uin = extractQqUin(cookie)
  // 主路径：每日 30 首专用模块（需登录态，云端匿名 500005，待真机验证）
  try {
    const body = await qqMusicu(cookie, 'music.ai_track_daily_svr', 'GetDailyTrack', {
      uin: uin ? Number(uin) : 0,
    })
    const tracks = extractQqSongsDeep(body, 30)
    if (tracks.length > 0) return qqDailyPlaylist(tracks)
  } catch {
    // 落到推荐流回退
  }
  // 回退：推荐流货架里找「每日30首」卡片 → dissid → 歌单拉取（带 Cookie）
  const feed = await qqMusicu(cookie, 'music.recommend.RecommendFeed', 'get_recommend_feed', {
    direction: 1,
    page: 1,
    s_num: 0,
    v_cache: [],
    v_uniq: [],
    sver: 7,
  })
  const dissid = findDailyDissid(feed)
  if (dissid) {
    const pl = await fetchQqPlaylist(dissid, cookie)
    return { ...pl, id: `qq:daily:${todayKey()}`, name: `每日 30 首 · ${todayKey().slice(5)}` }
  }
  const tracks = extractQqSongsDeep(feed, 30)
  if (tracks.length > 0) return qqDailyPlaylist(tracks)
  throw new Error('QQ 每日 30 首拉取为空，Cookie 可能已过期，请重新扫码登录')
}

function qqDailyPlaylist(tracks: Track[]): Playlist {
  return {
    id: `qq:daily:${todayKey()}`,
    platform: 'qq',
    name: `每日 30 首 · ${todayKey().slice(5)}`,
    coverUrl: tracks.find((t) => t.coverUrl)?.coverUrl ?? '',
    tracks: tracks.slice(0, 30),
  }
}
