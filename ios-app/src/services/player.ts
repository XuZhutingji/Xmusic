import { neteaseLyrics, neteasePlayUrl, qqLyrics, qqPlayUrl } from './sources'
import { findMatchedSong, resolveForTrack } from './aggregate'
import { httpsAudioUrl } from './http'
import type { Cookies, LyricsLine, Song } from './types'

/**
 * 播放解析：原平台直链优先（VIP 走本人 Cookie），拿不到时聚合匹配
 * 另一平台同版原唱；都拿不到返回明确原因，由 UI 如实提示，绝不假播。
 * 失败原因分四类：vip（需本人会员登录）/ unavailable（下架或地区）/
 * nomatch（两平台都没同版原唱可播直链）/ network（接口请求失败）。
 */
export type PlayFailReason = 'vip' | 'unavailable' | 'nomatch' | 'network'
export interface PlayResolveResult {
  url: string | null
  via: 'direct' | 'aggregate' | 'cache' | null
  reason: PlayFailReason | null
  detail: string
}

/* 直链短缓存：切歌来回/暂停续播不必每次重走 vkey+聚合搜索（真机上那是数秒等待）。
   签名直链会过期，只缓存 8 分钟；播放报错时上层传 force 绕过缓存换新链。 */
const urlCache = new Map<string, { url: string; at: number }>()
const URL_CACHE_MS = 8 * 60 * 1000
export function invalidatePlayUrl(songId: string) { urlCache.delete(songId) }

export async function resolvePlayUrlDetailed(
  song: Song,
  cookies: Cookies,
  opts: { force?: boolean; skipDirect?: boolean } = {},
): Promise<PlayResolveResult> {
  if (!opts.force && !opts.skipDirect) {
    const hit = urlCache.get(song.id)
    if (hit && Date.now() - hit.at < URL_CACHE_MS) {
      return { url: hit.url, via: 'cache', reason: null, detail: '' }
    }
  }
  const ownCookie = song.src === 'qq' ? cookies.qq : cookies.netease
  // VIP/下架且本人未登录该平台：原平台直链注定拿不到，先聚合另一平台同版原唱，省一轮空等
  const directFirst = !opts.skipDirect && !(song.isPaid && !ownCookie) && !song.unavailable
  const diag = { errors: [] as string[] }
  let networkFailed = false

  const tryDirect = async (): Promise<string | null> => {
    try {
      const url = song.src === 'qq'
        ? await qqPlayUrl(song.key, cookies.qq, song.durationSec)
        : await neteasePlayUrl(song.key, cookies.netease, song.durationSec)
      return url ? httpsAudioUrl(url) : null
    } catch (err) {
      networkFailed = true
      diag.errors.push(err instanceof Error ? err.message : String(err))
      return null
    }
  }
  const tryAggregate = async (): Promise<string | null> => {
    try {
      const matched = await resolveForTrack(
        song.title, song.artist, song.durationSec * 1000, song.album,
        { qqCookie: cookies.qq, neteaseCookie: cookies.netease, excludeId: song.id, diag },
      )
      return matched?.url ? httpsAudioUrl(matched.url) : null
    } catch (err) {
      networkFailed = true
      diag.errors.push(err instanceof Error ? err.message : String(err))
      return null
    }
  }

  const attempts: Array<['direct' | 'aggregate', () => Promise<string | null>]> = directFirst
    ? [['direct', tryDirect], ['aggregate', tryAggregate]]
    : opts.skipDirect
      ? [['aggregate', tryAggregate]]
      : [['aggregate', tryAggregate], ['direct', tryDirect]]
  for (const [via, fn] of attempts) {
    const url = await fn()
    if (url) {
      urlCache.set(song.id, { url, at: Date.now() })
      return { url, via, reason: null, detail: '' }
    }
  }
  if (diag.errors.length) networkFailed = true
  const reason: PlayFailReason = networkFailed && !song.isPaid && !song.unavailable
    ? 'network'
    : song.isPaid && !ownCookie ? 'vip'
    : song.unavailable ? 'unavailable'
    : networkFailed ? 'network' : 'nomatch'
  const detail = {
    vip: '这首是 VIP 曲，扫码登录本人会员后可播（另一平台也没找到同版原唱）',
    unavailable: '这首在原平台已下架/地区受限，另一平台也没找到同版原唱',
    nomatch: 'QQ 与网易云都没找到可播的同版原唱直链',
    network: '音源接口请求失败，检查网络后重试',
  }[reason]
  return { url: null, via: null, reason, detail }
}

export async function resolvePlayUrl(song: Song, cookies: Cookies): Promise<string | null> {
  return (await resolvePlayUrlDetailed(song, cookies)).url
}

const TIME_TAG = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g

export function parseLrc(lrc: string): LyricsLine[] {
  const lines: LyricsLine[] = []
  for (const raw of (lrc ?? '').split(/\r?\n/)) {
    const tags = [...raw.matchAll(TIME_TAG)]
    if (!tags.length) continue
    const text = raw.replace(TIME_TAG, '').trim()
    if (!text) continue
    for (const tag of tags) {
      const frac = tag[3] ? Number(tag[3].padEnd(3, '0')) : 0
      lines.push({ timeMs: Number(tag[1]) * 60000 + Number(tag[2]) * 1000 + frac, text })
    }
  }
  return lines.sort((a, b) => a.timeMs - b.timeMs)
}

export function mergeTranslation(lines: LyricsLine[], translationLrc: string): LyricsLine[] {
  const trans = parseLrc(translationLrc)
  if (!trans.length) return lines
  return lines.map((line) => {
    let best: LyricsLine | null = null
    let bestDiff = Infinity
    for (const t of trans) {
      const diff = Math.abs(t.timeMs - line.timeMs)
      if (diff < bestDiff) { bestDiff = diff; best = t }
    }
    return best && bestDiff <= 1500 && best.text !== line.text
      ? { ...line, translation: best.text }
      : line
  })
}

const lyricsCache = new Map<string, LyricsLine[]>()

async function fetchLyrics(src: string, key: string, cookies: Cookies): Promise<LyricsLine[]> {
  try {
    const { lyric, translation } = src === 'qq'
      ? await qqLyrics(key, cookies.qq)
      : await neteaseLyrics(key, cookies.netease)
    return mergeTranslation(parseLrc(lyric), translation)
  } catch { return [] }
}

export async function getLyrics(song: Song, cookies: Cookies): Promise<LyricsLine[]> {
  const cached = lyricsCache.get(song.id)
  if (cached) return cached
  let lines = await fetchLyrics(song.src, song.key, cookies)
  if (!lines.length) {
    const matched = await findMatchedSong(
      song.title, song.artist, song.durationSec * 1000, song.album,
      { qqCookie: cookies.qq, neteaseCookie: cookies.netease, excludeId: song.id },
    ).catch(() => null)
    if (matched) lines = await fetchLyrics(matched.src, matched.key, cookies)
  }
  // 空歌词不落永久缓存（第二批，与桌面同口径）：下次播放重试
  if (lines.length > 0) lyricsCache.set(song.id, lines)
  return lines
}
