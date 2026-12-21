import type { LyricsLine, Track } from '../../src/shared/ipc'
import { neteaseLyrics } from '../api/sources/netease'
import { qqLyrics } from '../api/sources/qq'
import { findMatchedSong } from './musicSource'
import { readSiblingLrc } from './localMusic'

/**
 * 歌词服务：QQ / 网易云官方歌词接口，LRC 解析为行数组（含翻译对齐）。
 * 导入曲目原平台无歌词时，用聚合匹配到的同版原曲歌词；
 * 库里旧的 kuwo: 曲目同样按元数据匹配 QQ/网易云。
 * 无歌词返回空数组，不报错打扰播放。
 */

const TIME_TAG = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g

/** LRC 文本 → 按时间排序的歌词行（导出供测试） */
export function parseLrc(lrc: string): LyricsLine[] {
  const lines: LyricsLine[] = []
  for (const raw of (lrc ?? '').split(/\r?\n/)) {
    const tags = [...raw.matchAll(TIME_TAG)]
    if (tags.length === 0) continue
    const text = raw.replace(TIME_TAG, '').trim()
    if (!text) continue
    for (const tag of tags) {
      const min = Number(tag[1])
      const sec = Number(tag[2])
      const frac = tag[3] ? Number(tag[3].padEnd(3, '0')) : 0
      lines.push({ timeMs: min * 60_000 + sec * 1000 + frac, text })
    }
  }
  return lines.sort((a, b) => a.timeMs - b.timeMs)
}

/** 把翻译 LRC 按时间就近对齐到原词行（容差 1.5s，导出供测试） */
export function mergeTranslation(lines: LyricsLine[], translationLrc: string): LyricsLine[] {
  const trans = parseLrc(translationLrc)
  if (trans.length === 0) return lines
  return lines.map((line) => {
    let best: LyricsLine | null = null
    let bestDiff = Infinity
    for (const t of trans) {
      const diff = Math.abs(t.timeMs - line.timeMs)
      if (diff < bestDiff) {
        bestDiff = diff
        best = t
      }
    }
    return best && bestDiff <= 1500 && best.text !== line.text
      ? { ...line, translation: best.text }
      : line
  })
}

export interface LyricsOptions {
  qqCookie?: string
  neteaseCookie?: string
}

const cache = new Map<string, LyricsLine[]>()

async function fetchByPlatform(
  platform: string,
  id: string,
  options: LyricsOptions,
): Promise<LyricsLine[]> {
  try {
    if (platform === 'qq') {
      const { lyric, translation } = await qqLyrics(id, options.qqCookie ?? '')
      return mergeTranslation(parseLrc(lyric), translation)
    }
    if (platform === 'netease') {
      const { lyric, translation } = await neteaseLyrics(id, options.neteaseCookie ?? '')
      return mergeTranslation(parseLrc(lyric), translation)
    }
  } catch {
    return []
  }
  return []
}

/** 按曲目取歌词：原平台优先，无则聚合匹配同版原曲的歌词 */
export async function getLyricsForTrack(
  track: Track | null,
  options: LyricsOptions = {},
): Promise<LyricsLine[]> {
  if (!track) return []
  const cached = cache.get(track.id)
  if (cached) return cached

  const sep = track.id.indexOf(':')
  const platform = sep > 0 ? track.id.slice(0, sep) : ''
  const id = sep > 0 ? track.id.slice(sep + 1) : ''

  // 本地曲优先同名 .lrc（用户自己的歌词文件），无则按元数据聚合匹配
  if (platform === 'local' && track.audioUrl) {
    const lrc = await readSiblingLrc(track.audioUrl)
    if (lrc) {
      const localLines = parseLrc(lrc)
      if (localLines.length > 0) {
        cache.set(track.id, localLines)
        return localLines
      }
    }
  }

  let lines = await fetchByPlatform(platform, id, options)
  if (lines.length === 0 && track.title) {
    try {
      const matched = await findMatchedSong(track.title, track.artist, track.durationMs, track.album, {
        qqCookie: options.qqCookie,
        neteaseCookie: options.neteaseCookie,
        excludeId: track.id,
      })
      if (matched) lines = await fetchByPlatform(matched.src, matched.key, options)
    } catch {
      lines = []
    }
  }
  // 空歌词不落永久缓存：网络抖动/未登录首播拿到空，下次播放重试，
  // 不用重启 app（第二批修复）。非空才缓存。
  if (lines.length > 0) cache.set(track.id, lines)
  return lines
}
