import { neteaseLyrics, neteasePlayUrl, qqLyrics, qqPlayUrl } from './sources'
import { findMatchedSong, resolveForTrack } from './aggregate'
import type { Cookies, LyricsLine, Song } from './types'

/**
 * 播放解析：原平台直链优先（VIP 走本人 Cookie），拿不到时聚合匹配
 * 另一平台同版原唱；都拿不到返回 null，由 UI 明确提示，绝不假播。
 */
export async function resolvePlayUrl(song: Song, cookies: Cookies): Promise<string | null> {
  const direct = song.src === 'qq'
    ? await qqPlayUrl(song.key, cookies.qq, song.durationSec)
    : await neteasePlayUrl(song.key, cookies.netease, song.durationSec)
  if (direct) return direct
  const matched = await resolveForTrack(
    song.title, song.artist, song.durationSec * 1000, song.album,
    { qqCookie: cookies.qq, neteaseCookie: cookies.netease, excludeId: song.id },
  )
  return matched?.url ?? null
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
  lyricsCache.set(song.id, lines)
  return lines
}
