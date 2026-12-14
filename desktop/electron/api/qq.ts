import type { Playlist, Track } from '../../src/shared/ipc'
import { requestJson, DESKTOP_UA } from './http'
import { ImportError } from './errors'

/**
 * ============================ QQ 音乐歌单拉取（本文件为唯一集散地） ============================
 * 任务约束：QQ 接口签名/参数变动频繁 —— 所有 QQ 侧请求参数、header、字段映射集中写在
 * 这一个文件里，接口变动时只改这里。
 *
 * 实测可用端点（2026-12-10 验证记录见 scripts/test-stage2.mjs 输出）：
 *   GET https://c.y.qq.com/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg
 *     必需 header：
 *       Referer: https://y.qq.com/            （缺失会被拒）
 *       User-Agent: 桌面 Chrome UA            （统一由 http.ts 的 DESKTOP_UA 提供）
 *     关键 query 参数：
 *       type=1            固定
 *       json=1&utf8=1     JSON 输出
 *       onlysong=0        第 0 页请求带歌单元数据；后续翻页用 onlysong=1
 *       nosign=1          免签名
 *       disstid=<歌单ID>   目标歌单
 *       song_begin / song_num  翻页游标（0 基）
 *       g_tk=5381&loginUin=0&hostUin=0        未登录固定值
 *       format=json&inCharset=utf8&outCharset=utf-8&notice=0&platform=yqq.json&needNewCode=0
 *   响应：{ code, cdlist: [ { dissname, logo, total_song_num, cur_song_num, songlist: [...] } ] }
 *     songlist[] 字段：songname / singer[].name / albumname / albummid / interval(秒) / songmid / songid
 *     code=10 → 歌单不存在；code=0 且 cdlist 空 → 空/不可见
 *
 * 备选端点（当前实测返回 req.code 40000/500003，已弃用但保留说明，方便替换验证）：
 *   POST https://u.y.qq.com/cgi-bin/musicu.fcg
 *   body: {"comm":{"ct":24,"cv":0},"req":{"method":"GET","module":"music.srfDissInfo.aiDissInfo",
 *          "param":{"disstid":<id>,"tag":1,"userinfo":1,"song_begin":0,"song_num":100}}}
 *   2026-12-10 实测：多参数变体均返回 req.code=40000 / 500003，故阶段 2 采用上面的 fcg 端点。
 * ============================================================================================== */

const QQ_PLAYLIST_URL = 'https://c.y.qq.com/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg'

/** 翻页大小：QQ 该端点单页返回量有限，分页拉全量 */
const QQ_PAGE_SIZE = 100
/** 翻页保护上限（防异常歌单死循环） */
const QQ_MAX_PAGES = 200

/** QQ 原始响应类型（只声明用到的字段） */
interface QqCdinfoResponse {
  code: number
  cdlist?: Array<{
    dissname?: string
    logo?: string
    total_song_num?: number
    songlist?: Array<{
      songmid?: string
      songid?: number
      songname?: string
      albumname?: string
      albummid?: string
      interval?: number
      singer?: Array<{ name?: string }>
    }>
  }>
}

function qqRequestUrl(disstid: string, songBegin: number, onlysong: 0 | 1, songNum = QQ_PAGE_SIZE): string {
  const params = new URLSearchParams({
    type: '1',
    json: '1',
    utf8: '1',
    onlysong: String(onlysong),
    nosign: '1',
    disstid,
    song_begin: String(songBegin),
    song_num: String(songNum),
    g_tk: '5381',
    loginUin: '0',
    hostUin: '0',
    format: 'json',
    inCharset: 'utf8',
    outCharset: 'utf-8',
    notice: '0',
    platform: 'yqq.json',
    needNewCode: '0',
  })
  return `${QQ_PLAYLIST_URL}?${params.toString()}`
}

/** QQ 歌单封面的每首歌封面（无专辑图时由渲染层占位） */
function qqTrackCover(albummid: string | undefined): string {
  return albummid ? `https://y.gtimg.cn/music/photo_new/T002R300x300M000${albummid}.jpg` : ''
}

/** 拉取 QQ 音乐歌单（歌单元数据 + 全量歌曲，自动翻页）。失败抛出带分类信息的 Error。 */
export async function fetchQqPlaylist(disstid: string, cookie = ''): Promise<Playlist> {
  const cookieHeaders: Record<string, string> = cookie ? { Cookie: cookie } : {}
  // 第 0 页：onlysong=0，取歌单元数据 + 第一页歌曲
  const first = await requestJson<QqCdinfoResponse>(qqRequestUrl(disstid, 0, 0), {
    headers: { Referer: 'https://y.qq.com/', 'User-Agent': DESKTOP_UA, ...cookieHeaders },
  })

  if (first.code === 10) {
    throw new ImportError(`QQ音乐歌单 ${disstid} 不存在（code=10）`, 'NOT_FOUND')
  }
  const cd = first.cdlist?.[0]
  if (first.code !== 0 || !cd) {
    throw new ImportError(`QQ音乐接口返回空（code=${first.code}，cdlist 为空）`, 'EMPTY')
  }
  if (!cd.songlist || cd.songlist.length === 0) {
    throw new ImportError('歌单为空或不可见（可能为私有歌单）', 'EMPTY')
  }

  const total = cd.total_song_num ?? cd.songlist.length
  const rawSongs = [...cd.songlist]

  // 翻页补齐余下歌曲（>100 首的歌单）
  for (let page = 1; rawSongs.length < total && page < QQ_MAX_PAGES; page++) {
    const begin = page * QQ_PAGE_SIZE
    const next = await requestJson<QqCdinfoResponse>(qqRequestUrl(disstid, begin, 1), {
      headers: { Referer: 'https://y.qq.com/', ...cookieHeaders },
    })
    const songs = next.cdlist?.[0]?.songlist ?? []
    if (songs.length === 0) break // 没有更多了
    rawSongs.push(...songs)
  }

  const tracks: Track[] = rawSongs
    .filter((s) => s.songmid && s.songname)
    .map((s) => ({
      id: `qq:${s.songmid}`,
      title: s.songname ?? '',
      artist: (s.singer ?? []).map((x) => x.name).filter(Boolean).join(' / '),
      album: s.albumname ?? '',
      durationMs: (s.interval ?? 0) * 1000,
      coverUrl: qqTrackCover(s.albummid),
      audioUrl: null,
    }))

  return {
    id: `qq:${disstid}`,
    platform: 'qq',
    name: cd.dissname ?? `QQ音乐歌单 ${disstid}`,
    coverUrl: (cd.logo ?? '').replace(/^http:\/\//i, 'https://'),
    tracks,
  }
}

/**
 * 只拿歌单总首数（列表阶段某歌单首数字段缺失时补数用，不拉全量曲目）。
 * 拿不到（不存在/私有无权限/接口异常）回 0，由调用方保留原显示。
 */
export async function fetchQqPlaylistCount(disstid: string, cookie = ''): Promise<number> {
  try {
    const res = await requestJson<QqCdinfoResponse>(qqRequestUrl(disstid, 0, 0, 1), {
      headers: {
        Referer: 'https://y.qq.com/',
        'User-Agent': DESKTOP_UA,
        ...(cookie ? { Cookie: cookie } : {}),
      },
      retries: 1,
    })
    const cd = res.cdlist?.[0]
    return Number(cd?.total_song_num ?? cd?.songlist?.length ?? 0) || 0
  } catch {
    return 0
  }
}
