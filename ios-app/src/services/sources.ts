import { getJson, getText, postJson, probeAudioUrl, DESKTOP_UA } from './http'
import type { Playlist, Song } from './types'

/**
 * QQ 音乐 + 网易云官方接口（桌面版 electron/api 的移动端移植）。
 * 只走官方源：搜索、歌单、直链、歌词。VIP 曲直链依赖用户自己的会员
 * Cookie（扫码登录或设置里粘贴），不绕付费墙、不接灰色源。
 */

export function httpsCover(url: string | undefined): string {
  return (url ?? '').replace(/^http:\/\//i, 'https://')
}
export function qqCoverUrl(albummid: string | undefined): string {
  return albummid ? `https://y.gtimg.cn/music/photo_new/T002R500x500M000${albummid}.jpg` : ''
}

/* ---------------- 网易云 ---------------- */

function neHeaders(cookie = ''): Record<string, string> {
  const h: Record<string, string> = { Referer: 'https://music.163.com/' }
  if (cookie) h.Cookie = cookie
  return h
}

interface CloudSong {
  id?: number; name?: string; dt?: number; fee?: number
  ar?: Array<{ name?: string }>
  al?: { name?: string; picUrl?: string }
  privilege?: { st?: number; pl?: number }
}

function mapCloudSong(s: CloudSong): Song | null {
  if (!s?.id || !s.name) return null
  const st = s.privilege?.st
  return {
    id: `netease:${s.id}`, src: 'netease', key: String(s.id),
    title: s.name,
    artist: (s.ar ?? []).map((a) => a.name).filter(Boolean).join(' / '),
    album: s.al?.name ?? '',
    durationSec: s.dt ? Math.round(s.dt / 1000) : 0,
    coverUrl: httpsCover(s.al?.picUrl),
    isPaid: s.fee === 1,
    unavailable: typeof st === 'number' && st < 0 && !(s.privilege?.pl && s.privilege.pl > 0),
  }
}

export async function searchNetease(keyword: string, limit = 30, cookie = ''): Promise<Song[]> {
  const q = new URLSearchParams({ s: keyword, type: '1', limit: String(Math.max(1, Math.min(60, limit))), offset: '0' })
  try {
    const data = await getJson<{ result?: { songs?: CloudSong[] } }>(
      `https://music.163.com/api/cloudsearch/pc?${q}`, neHeaders(cookie))
    const out: Song[] = []
    for (const raw of data.result?.songs ?? []) {
      const m = mapCloudSong(raw)
      if (m) out.push(m)
    }
    if (out.length) return out
  } catch { /* 回退旧接口 */ }
  const data = await getJson<{ result?: { songs?: Array<Record<string, unknown>> } }>(
    `https://music.163.com/api/search/get?${q}`, neHeaders(cookie))
  const out: Song[] = []
  for (const s of data.result?.songs ?? []) {
    if (!s.id || !s.name) continue
    const album = s.album as { name?: string; picUrl?: string } | undefined
    out.push({
      id: `netease:${s.id}`, src: 'netease', key: String(s.id),
      title: String(s.name),
      artist: ((s.artists as Array<{ name?: string }>) ?? []).map((a) => a.name).filter(Boolean).join(' / '),
      album: album?.name ?? '',
      durationSec: s.duration ? Math.round(Number(s.duration) / 1000) : 0,
      coverUrl: httpsCover(album?.picUrl),
      isPaid: s.fee === 1,
      unavailable: typeof s.status === 'number' && s.status < 0,
    })
  }
  return out
}

async function neEnhanceUrl(id: string, cookie: string, expectedSec: number): Promise<string | null> {
  for (const level of ['standard', 'exhigh']) {
    try {
      const q = new URLSearchParams({ ids: `[${id}]`, level, encodeType: 'mp3' })
      const data = await getJson<{ data?: Array<{ url?: string; code?: number; freeTrialInfo?: unknown }> }>(
        `https://music.163.com/api/song/enhance/player/url/v1?${q}`, neHeaders(cookie))
      const item = data.data?.[0]
      if (!item?.url || item.code !== 200 || item.freeTrialInfo) continue
      const ok = await probeAudioUrl(item.url, expectedSec, 'https://music.163.com/')
      if (ok) return ok
    } catch { /* 下一档 */ }
  }
  return null
}

export async function neteasePlayUrl(id: string, cookie = '', expectedSec = 0): Promise<string | null> {
  for (const ck of cookie ? [cookie, ''] : ['']) {
    const enhanced = await neEnhanceUrl(id, ck, expectedSec)
    if (enhanced) return enhanced
    const outer = `https://music.163.com/song/media/outer/url?id=${encodeURIComponent(id)}.mp3`
    const ok = await probeAudioUrl(outer, expectedSec, 'https://music.163.com/')
    if (ok) return ok
  }
  return null
}

export async function neteaseLyrics(id: string, cookie = ''): Promise<{ lyric: string; translation: string }> {
  const q = new URLSearchParams({ id, lv: '-1', kv: '-1', tv: '-1' })
  const data = await getJson<{ lrc?: { lyric?: string }; tlyric?: { lyric?: string } }>(
    `https://music.163.com/api/song/lyric?${q}`, neHeaders(cookie))
  return { lyric: data.lrc?.lyric ?? '', translation: data.tlyric?.lyric ?? '' }
}

interface DirectSong {
  id?: number; name?: string; fee?: number
  artists?: Array<{ name?: string }>
  album?: { name?: string; picUrl?: string }
  duration?: number
  privilege?: { st?: number; pl?: number }
}

export async function fetchNeteasePlaylist(playlistId: string, cookie = ''): Promise<Playlist> {
  const detail = await getJson<{
    code?: number
    playlist?: { name?: string; coverImgUrl?: string; trackIds?: Array<{ id: number }> }
  }>(`https://music.163.com/api/v6/playlist/detail?id=${encodeURIComponent(playlistId)}`, neHeaders(cookie))
  if (detail.code !== 200 || !detail.playlist?.trackIds?.length) {
    throw new Error(detail.code === 401 || detail.code === 20001
      ? '该歌单需要登录，请先扫码登录网易云'
      : '歌单为空或不可见（不存在/私有歌单）')
  }
  const ids = detail.playlist.trackIds.map((t) => t.id)
  const tracks: Song[] = []
  for (let i = 0; i < ids.length; i += 100) {
    const batchIds = ids.slice(i, i + 100)
    const batch = await getJson<{ code?: number; songs?: DirectSong[] }>(
      `https://music.163.com/api/song/detail?ids=${encodeURIComponent(JSON.stringify(batchIds))}`,
      neHeaders(cookie))
    const byId = new Map((batch.songs ?? []).map((s) => [s.id, s]))
    for (const id of batchIds) {
      const s = byId.get(id)
      if (!s?.name) continue
      tracks.push({
        id: `netease:${id}`, src: 'netease', key: String(id), title: s.name,
        artist: (s.artists ?? []).map((a) => a.name).filter(Boolean).join(' / '),
        album: s.album?.name ?? '',
        durationSec: s.duration ? Math.round(s.duration / 1000) : 0,
        coverUrl: httpsCover(s.album?.picUrl),
        // 导入曲必须带权益标记，否则 VIP/下架曲播放失败时只能报笼统错误
        isPaid: s.fee === 1,
        unavailable: typeof s.privilege?.st === 'number' && s.privilege.st < 0
          && !(s.privilege.pl && s.privilege.pl > 0),
      })
    }
  }
  return {
    id: `netease:${playlistId}`, platform: 'netease',
    name: detail.playlist.name ?? `网易云歌单 ${playlistId}`,
    coverUrl: httpsCover(detail.playlist.coverImgUrl), tracks,
  }
}

/** 网易云每日推荐（需本人 Cookie 登录态） */
export async function fetchNeteaseDaily(cookie: string): Promise<Playlist> {
  if (!cookie) throw new Error('每日推荐需要先扫码登录网易云')
  const data = await getJson<{ code?: number; data?: { dailySongs?: CloudSong[] } }>(
    'https://music.163.com/api/v3/discovery/recommend/songs', neHeaders(cookie))
  const tracks = (data.data?.dailySongs ?? []).map(mapCloudSong).filter((s): s is Song => !!s)
  if (!tracks.length) throw new Error('每日推荐拉取失败，Cookie 可能已过期')
  return { id: 'netease:daily', platform: 'netease', name: '网易云每日推荐', coverUrl: tracks[0].coverUrl, tracks }
}

/* ---------------- QQ 音乐 ---------------- */

function qqHeaders(cookie = ''): Record<string, string> {
  const h: Record<string, string> = { Referer: 'https://y.qq.com/' }
  // 粘贴/扫码来的 Cookie 可能混入换行，非法 header 字符会让整请求失败
  const clean = cookie.replace(/[\r\n]+/g, ' ').trim()
  if (clean) h.Cookie = clean
  return h
}

export function extractQqUin(cookie: string): string {
  const m = cookie.match(/(?:^|;\s*)(?:p_)?uin=o?(\d{5,12})/)
  return m ? m[1] : ''
}

interface QqRawSong {
  mid?: string; name?: string; title?: string; interval?: number
  singer?: Array<{ name?: string }>
  album?: { name?: string; mid?: string }
  pay?: { pay_play?: number }
}

function mapQqSong(s: QqRawSong): Song | null {
  const title = s.name ?? s.title ?? ''
  if (!s.mid || !title) return null
  return {
    id: `qq:${s.mid}`, src: 'qq', key: s.mid, title,
    artist: (s.singer ?? []).map((x) => x.name).filter(Boolean).join(' / '),
    album: s.album?.name ?? '', durationSec: s.interval ?? 0,
    coverUrl: qqCoverUrl(s.album?.mid), isPaid: (s.pay?.pay_play ?? 0) > 0,
  }
}

async function searchQqDesktop(keyword: string, limit: number, cookie: string): Promise<Song[]> {
  const resp = await postJson<{ req?: { data?: { body?: { song?: { list?: QqRawSong[] } } } } }>(
    'https://u.y.qq.com/cgi-bin/musicu.fcg',
    {
      comm: { ct: 24, cv: 0 },
      req: {
        module: 'music.search.SearchCgiService', method: 'DoSearchForQQMusicDesktop',
        param: { num_per_page: Math.max(1, Math.min(50, limit)), page_num: 1, query: keyword, search_type: 0 },
      },
    }, qqHeaders(cookie))
  return (resp.req?.data?.body?.song?.list ?? []).map(mapQqSong).filter((s): s is Song => !!s)
}

export async function qqSongDetail(songmid: string, cookie = ''): Promise<Song | null> {
  try {
    const resp = await postJson<{ req?: { data?: { track_info?: QqRawSong } } }>(
      'https://u.y.qq.com/cgi-bin/musicu.fcg',
      {
        comm: { ct: 24, cv: 0 },
        req: {
          module: 'music.pf_song_detail_svr', method: 'get_song_detail_yqq',
          param: { song_mid: songmid },
        },
      }, qqHeaders(cookie))
    const t = resp.req?.data?.track_info
    return t ? mapQqSong(t) : null
  } catch { return null }
}

async function searchQqSmartbox(keyword: string, limit: number, cookie: string): Promise<Song[]> {
  const text = await getText(
    `https://c.y.qq.com/splcloud/fcgi-bin/smartbox_new.fcg?key=${encodeURIComponent(keyword)}&format=json`,
    qqHeaders(cookie))
  let data: { data?: { song?: { itemlist?: Array<{ mid?: string; name?: string; singer?: string }> } } }
  try { data = JSON.parse(text) } catch { return [] }
  const items = (data.data?.song?.itemlist ?? []).filter((x) => x.mid).slice(0, Math.min(limit, 8))
  const details = await Promise.all(items.map((x) => qqSongDetail(x.mid!, cookie)))
  const out: Song[] = []
  details.forEach((d, i) => {
    if (d) out.push(d)
    else if (items[i].name) {
      out.push({
        id: `qq:${items[i].mid}`, src: 'qq', key: items[i].mid!, title: items[i].name!,
        artist: items[i].singer ?? '', album: '', durationSec: 0, coverUrl: '',
      })
    }
  })
  return out
}

/**
 * 旧版 GET 全量搜索（主力，与桌面同步）：shc.y.qq.com 主机匿名即返回
 * 完整列表（c.y.qq.com 同路径恒 500）；字段是旧命名
 * （songmid/songname/albumname/pay.payplay）。2026-12-13 实测：
 * 搜「虚拟」返回 30 首、第 1 名陈粒原唱。此前主力 desktop 搜索恒空、
 * 只剩 smartbox 约 4 条建议兜底，用户端一断 QQ 整源 0 首。
 */
async function searchQqLegacy(keyword: string, limit: number, cookie: string): Promise<Song[]> {
  const q = new URLSearchParams({
    ct: '24', qqmusic_ver: '1298', new_json: '1', remoteplace: 'txt.yqq.song',
    searchid: String(Date.now()).slice(-10), t: '0', aggr: '1', cr: '1',
    catZhida: '1', lossless: '0', flag_qc: '0', p: '1',
    n: String(Math.max(1, Math.min(50, limit))), w: keyword, g_tk: '5381',
    loginUin: '0', hostUin: '0', format: 'json', inCharset: 'utf8',
    outCharset: 'utf-8', notice: '0', platform: 'yqq.json', needNewCode: '0',
  })
  const resp = await getJson<{
    data?: {
      song?: {
        list?: Array<{
          songmid?: string; songname?: string; interval?: number
          singer?: Array<{ name?: string }>
          albumname?: string; albummid?: string
          pay?: { payplay?: number; pay_play?: number }
        }>
      }
    }
  }>(`https://shc.y.qq.com/soso/fcgi-bin/search_for_qq_cp?${q}`, qqHeaders(cookie))
  const out: Song[] = []
  for (const s of resp.data?.song?.list ?? []) {
    if (!s.songmid || !s.songname) continue
    out.push({
      id: `qq:${s.songmid}`, src: 'qq', key: s.songmid, title: s.songname,
      artist: (s.singer ?? []).map((x) => x.name).filter(Boolean).join(' / '),
      album: s.albumname ?? '', durationSec: s.interval ?? 0,
      coverUrl: qqCoverUrl(s.albummid),
      isPaid: (s.pay?.payplay ?? s.pay?.pay_play ?? 0) > 0,
    })
    if (out.length >= limit) break
  }
  return out
}

export async function searchQq(keyword: string, limit = 30, cookie = ''): Promise<Song[]> {
  // 通道链：旧版全量搜索 → desktop → smartbox 建议；
  // 带 Cookie 整轮搜空/失败再匿名重试（过期 Cookie 不应连累免费歌搜索，
  // 与 qqPlayUrl 同口径）
  const channels = [searchQqLegacy, searchQqDesktop, searchQqSmartbox]
  for (const ck of cookie ? [cookie, ''] : ['']) {
    for (const fn of channels) {
      try {
        const hits = await fn(keyword, limit, ck)
        if (hits.length) return hits
      } catch { /* 下一个通道 */ }
    }
  }
  return []
}

const GUID = String(Math.floor(Math.random() * 9_000_000_000) + 1_000_000_000)

async function vkeyOnce(
  songmid: string, cookie: string, filenames: string[] | undefined, expectedSec: number,
): Promise<{ url: string | null; mediaMid: string }> {
  const uin = extractQqUin(cookie)
  const param: Record<string, unknown> = {
    guid: GUID,
    songmid: filenames ? filenames.map(() => songmid) : [songmid],
    songtype: filenames ? filenames.map(() => 0) : [0],
    uin: uin || '0', loginflag: uin ? 1 : 0, platform: '20',
  }
  if (filenames) param.filename = filenames
  const resp = await postJson<{
    req_0?: { data?: { sip?: string[]; midurlinfo?: Array<{ purl?: string; filename?: string }> } }
  }>('https://u.y.qq.com/cgi-bin/musicu.fcg', {
    comm: { uin: uin || 0, format: 'json', ct: 24, cv: 0 },
    req_0: { module: 'vkey.GetVkeyServer', method: 'CgiGetVkey', param },
  }, qqHeaders(cookie))
  const data = resp.req_0?.data
  const sip = data?.sip?.find((s) => /^https:\/\//.test(s)) ?? data?.sip?.find((s) => /^https?:\/\//.test(s)) ?? 'https://aqqmusic.tc.qq.com/'
  let mediaMid = ''
  for (const info of data?.midurlinfo ?? []) {
    const m = /^(?:M800|M500|C400|RS01)(.+)\.(?:mp3|m4a)$/.exec(info.filename ?? '')
    if (m) mediaMid = m[1]
    if (!info.purl) continue
    const remote = /^https?:\/\//.test(info.purl) ? info.purl : sip + info.purl
    const ok = await probeAudioUrl(remote, expectedSec, 'https://y.qq.com/')
    if (ok) return { url: ok, mediaMid }
  }
  return { url: null, mediaMid }
}

export async function qqPlayUrl(songmid: string, cookie = '', expectedSec = 0): Promise<string | null> {
  for (const ck of cookie ? [cookie, ''] : ['']) {
    try {
      const first = await vkeyOnce(songmid, ck, undefined, expectedSec)
      if (first.url) return first.url
      if (first.mediaMid) {
        // media_mid 与 songmid 不同，必须用响应 filename 里的 media_mid 拼音质档
        const filenames = [`M800${first.mediaMid}.mp3`, `M500${first.mediaMid}.mp3`, `C400${first.mediaMid}.m4a`]
        const second = await vkeyOnce(songmid, ck, filenames, expectedSec)
        if (second.url) return second.url
      }
    } catch { /* 下一个 Cookie 变体 */ }
  }
  return null
}

export async function qqLyrics(songmid: string, cookie = ''): Promise<{ lyric: string; translation: string }> {
  const url = 'https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg' +
    `?songmid=${encodeURIComponent(songmid)}&format=json&nobase64=1&g_tk=5381`
  const text = await getText(url, {
    Referer: 'https://y.qq.com/portal/player.html',
    ...(cookie ? { Cookie: cookie } : {}),
  })
  try {
    const data = JSON.parse(text) as { code?: number; lyric?: string; trans?: string }
    if (data.code !== 0) return { lyric: '', translation: '' }
    return { lyric: data.lyric ?? '', translation: data.trans ?? '' }
  } catch { return { lyric: '', translation: '' } }
}

export async function fetchQqPlaylist(disstid: string, cookie = ''): Promise<Playlist> {
  const page = async (begin: number, onlysong: 0 | 1) => {
    const q = new URLSearchParams({
      type: '1', json: '1', utf8: '1', onlysong: String(onlysong), nosign: '1',
      disstid, song_begin: String(begin), song_num: '100', g_tk: '5381',
      loginUin: '0', hostUin: '0', format: 'json', inCharset: 'utf8',
      outCharset: 'utf-8', notice: '0', platform: 'yqq.json', needNewCode: '0',
    })
    return getJson<{
      code: number
      cdlist?: Array<{
        dissname?: string; logo?: string; total_song_num?: number
        songlist?: Array<{
          songmid?: string; songname?: string; albumname?: string
          albummid?: string; interval?: number; singer?: Array<{ name?: string }>
          pay?: { pay_play?: number }
        }>
      }>
    }>(`https://c.y.qq.com/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg?${q}`,
      { Referer: 'https://y.qq.com/', 'User-Agent': DESKTOP_UA, ...(cookie ? { Cookie: cookie } : {}) })
  }
  const first = await page(0, 0)
  if (first.code === 10) throw new Error('QQ 歌单不存在')
  const cd = first.cdlist?.[0]
  if (first.code !== 0 || !cd?.songlist?.length) throw new Error('歌单为空或不可见（可能为私有歌单）')
  const total = cd.total_song_num ?? cd.songlist.length
  const raw = [...cd.songlist]
  for (let begin = 100; raw.length < total && begin < 20000; begin += 100) {
    const next = await page(begin, 1)
    const songs = next.cdlist?.[0]?.songlist ?? []
    if (!songs.length) break
    raw.push(...songs)
  }
  const tracks: Song[] = raw
    .filter((s) => s.songmid && s.songname)
    .map((s) => ({
      id: `qq:${s.songmid}`, src: 'qq' as const, key: s.songmid!, title: s.songname!,
      artist: (s.singer ?? []).map((x) => x.name).filter(Boolean).join(' / '),
      album: s.albumname ?? '', durationSec: s.interval ?? 0,
      coverUrl: qqCoverUrl(s.albummid), isPaid: (s.pay?.pay_play ?? 0) > 0,
    }))
  return {
    id: `qq:${disstid}`, platform: 'qq',
    name: cd.dissname ?? `QQ 歌单 ${disstid}`,
    coverUrl: httpsCover(cd.logo), tracks,
  }
}
