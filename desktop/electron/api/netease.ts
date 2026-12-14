import type { Playlist, Track } from '../../src/shared/ipc'
import { requestJson, DESKTOP_UA } from './http'
import { ImportError } from './errors'
import { httpsCover } from './sources/netease'

/**
 * 网易云音乐歌单拉取。
 *
 * 数据源（2026-12-10 审计修复）：优先直连官方接口，不再依赖未打包的
 * 本地 NeteaseCloudMusicApi 服务——此前默认 http://127.0.0.1:3000，
 * 用户机器上没跑该服务时网易云歌单导入必然失败。
 *   GET https://music.163.com/api/v6/playlist/detail?id=<歌单ID>
 *     响应：{ code: 200, playlist: { name, coverImgUrl, trackIds: [{id}] } }
 *   GET https://music.163.com/api/song/detail?ids=[id1,id2,...]（每批 100 首）
 *     响应：{ code: 200, songs: [ { name, artists: [{name}], album: {name,picUrl}, duration(毫秒) } ] }
 *   带用户自己的网易云 Cookie 时私有歌单也可拉。
 * 直连失败时回退本地 NCM 服务（PULSE_NETEASE_API 可覆盖地址）：
 *   GET /playlist/detail、/song/detail?ids=<id1,id2,...>（ar/al/dt 字段形态）
 */

/** 每批 song_detail 的 id 数量（URL 长度保护） */
const SONG_BATCH = 100

interface NeteasePlaylistResponse {
  code?: number
  msg?: string
  playlist?: {
    name?: string
    coverImgUrl?: string
    trackCount?: number
    trackIds?: Array<{ id: number }>
  } | null
}

interface NeteaseSongResponse {
  code?: number
  songs?: Array<{
    id?: number
    name?: string
    ar?: Array<{ name?: string }>
    al?: { name?: string; picUrl?: string }
    dt?: number
  }>
}

export function neteaseBaseUrl(): string {
  return process.env.PULSE_NETEASE_API ?? 'http://127.0.0.1:3000'
}

/** 可选 realIP（绕开网易云 -460 网络环境风控；任意公网 IP 即可，如 116.25.146.25） */
function neteaseRealIpParam(): string {
  const ip = process.env.PULSE_NETEASE_REALIP
  return ip ? `&realIP=${encodeURIComponent(ip)}` : ''
}

interface DirectSong {
  id?: number
  name?: string
  artists?: Array<{ name?: string }>
  album?: { name?: string; picUrl?: string }
  duration?: number
}

/** 官方 song/detail 单曲 → Track（导出供测试） */
export function mapDirectSong(s: DirectSong): Track | null {
  if (s.id == null || !s.name) return null
  return {
    id: `netease:${s.id}`,
    title: s.name,
    artist: (s.artists ?? []).map((a) => a.name).filter(Boolean).join(' / '),
    album: s.album?.name ?? '',
    durationMs: s.duration ?? 0,
    coverUrl: httpsCover(s.album?.picUrl),
    audioUrl: null,
  }
}

function directHeaders(cookie: string): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': DESKTOP_UA,
    Referer: 'https://music.163.com/',
  }
  if (cookie) headers.Cookie = cookie
  return headers
}

/** 直连官方接口拉歌单；失败抛错由上层回退本地服务 */
async function fetchNeteasePlaylistDirect(playlistId: string, cookie: string): Promise<Playlist> {
  const detail = await requestJson<NeteasePlaylistResponse>(
    `https://music.163.com/api/v6/playlist/detail?id=${encodeURIComponent(playlistId)}`,
    { headers: directHeaders(cookie) },
  )
  if (detail.code !== 200) {
    if (detail.code === 401 || detail.code === 20001) {
      throw new ImportError(
        `该网易云歌单需要登录（code=${detail.code}）。私有歌单请先在设置里粘贴网易云 Cookie。`,
        'LOGIN_REQUIRED',
      )
    }
    throw new ImportError(`网易云接口返回异常（code=${detail.code ?? '未知'}）`, 'UNKNOWN')
  }
  const pl = detail.playlist
  const trackIds = pl?.trackIds ?? []
  if (!pl || trackIds.length === 0) {
    throw new ImportError('歌单为空或不可见：可能是不存在的歌单，或网易云私有歌单（需要登录 Cookie）', 'EMPTY')
  }
  const tracks: Track[] = []
  for (let i = 0; i < trackIds.length; i += SONG_BATCH) {
    const ids = trackIds.slice(i, i + SONG_BATCH).map((t) => t.id)
    const batch = await requestJson<{ code?: number; songs?: DirectSong[] }>(
      `https://music.163.com/api/song/detail?ids=${encodeURIComponent(JSON.stringify(ids))}`,
      { headers: directHeaders(cookie) },
    )
    if (batch.code !== 200 || !batch.songs) {
      throw new ImportError(`网易云歌曲详情接口返回异常（code=${batch.code ?? '未知'}）`, 'UNKNOWN')
    }
    // song/detail 返回顺序不保证与 ids 一致，按歌单顺序重排
    const byId = new Map(batch.songs.map((s) => [s.id, s]))
    for (const id of ids) {
      const raw = byId.get(id)
      const track = raw ? mapDirectSong(raw) : null
      if (track) tracks.push(track)
    }
  }
  return {
    id: `netease:${playlistId}`,
    platform: 'netease',
    name: pl.name ?? `网易云歌单 ${playlistId}`,
    coverUrl: httpsCover(pl.coverImgUrl),
    tracks,
  }
}

/** 拉取网易云歌单：官方直连优先，失败回退本地 NCM 服务。cookie 为用户自己的网易云 Cookie（私有歌单用）。 */
export async function fetchNeteasePlaylist(playlistId: string, cookie = ''): Promise<Playlist> {
  try {
    return await fetchNeteasePlaylistDirect(playlistId, cookie)
  } catch (err) {
    // 需要登录/空歌单是确定性结论，不再回退；网络类失败才试本地服务
    if (err instanceof ImportError && (err.code === 'LOGIN_REQUIRED' || err.code === 'EMPTY')) throw err
    console.log(`[netease-import] 直连失败，回退本地服务：${String(err)}`)
  }
  const base = neteaseBaseUrl()

  // 1) 歌单详情（trackIds 全量在此返回）
  const detail = await requestJson<NeteasePlaylistResponse>(
    `${base}/playlist/detail?id=${encodeURIComponent(playlistId)}${neteaseRealIpParam()}`,
  )

  if (detail.code !== 200) {
    // 401/20001 = 需要登录（私有歌单）；其余按接口原码透传
    if (detail.code === 401 || detail.code === 20001) {
      throw new ImportError(
        `该网易云歌单需要登录（code=${detail.code}${detail.msg ? `，${detail.msg}` : ''}）。私有歌单需要在设置 → 账号中配置 Cookie。`,
        'LOGIN_REQUIRED',
      )
    }
    throw new ImportError(`网易云接口返回异常（code=${detail.code ?? '未知'}）`, 'UNKNOWN')
  }

  const pl = detail.playlist
  const trackIds = pl?.trackIds ?? []
  if (!pl || trackIds.length === 0) {
    throw new ImportError(
      '歌单为空或不可见：可能是不存在的歌单，或网易云私有歌单（需要登录 Cookie）',
      'EMPTY',
    )
  }

  // 2) 批量补齐歌曲详情（每批 100 首，串行避免压垮本地服务）
  const tracks: Track[] = []
  for (let i = 0; i < trackIds.length; i += SONG_BATCH) {
    const ids = trackIds
      .slice(i, i + SONG_BATCH)
      .map((t) => t.id)
      .join(',')
    const batch = await requestJson<NeteaseSongResponse>(
      `${base}/song/detail?ids=${encodeURIComponent(ids)}${neteaseRealIpParam()}`,
    )
    if (batch.code !== 200 || !batch.songs) {
      throw new ImportError(`网易云歌曲详情接口返回异常（code=${batch.code ?? '未知'}）`, 'UNKNOWN')
    }
    for (const s of batch.songs) {
      if (s.id == null || !s.name) continue
      tracks.push({
        id: `netease:${s.id}`,
        title: s.name,
        artist: (s.ar ?? []).map((a) => a.name).filter(Boolean).join(' / '),
        album: s.al?.name ?? '',
        durationMs: s.dt ?? 0,
        coverUrl: httpsCover(s.al?.picUrl),
        audioUrl: null,
      })
    }
  }

  return {
    id: `netease:${playlistId}`,
    platform: 'netease',
    name: pl.name ?? `网易云歌单 ${playlistId}`,
    coverUrl: httpsCover(pl.coverImgUrl),
    tracks,
  }
}

/** 只拿歌单总首数（列表首数缺失时补数用）；失败回 0 */
export async function fetchNeteasePlaylistCount(playlistId: string, cookie = ''): Promise<number> {
  try {
    const detail = await requestJson<NeteasePlaylistResponse>(
      `https://music.163.com/api/v6/playlist/detail?id=${encodeURIComponent(playlistId)}`,
      { headers: directHeaders(cookie), retries: 1 },
    )
    const pl = detail.playlist
    return Number(pl?.trackCount ?? pl?.trackIds?.length ?? 0) || 0
  } catch {
    return 0
  }
}
