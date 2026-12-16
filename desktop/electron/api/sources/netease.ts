import axios from 'axios'
import { probeAudioUrl, validatedAudioUrl } from './validate'

/**
 * 网易云音乐源（免登录搜索；VIP 曲播放用用户自己的会员 Cookie）。
 *
 * 搜索  https://music.163.com/api/cloudsearch/pc（type=1 单曲）
 *       返回 al.picUrl 专辑封面与 privilege 播放权益；
 *       旧 /api/search/get 不带封面 URL，只作 cloudsearch 失败时兜底。
 * 直链  优先官方 song/url 类接口 /api/song/enhance/player/url/v1
 *       （带用户会员 Cookie，拒绝 freeTrialInfo 试听），
 *       其次 outer url 302 到 CDN。Cookie 失败时匿名重试，
 *       过期 Cookie 不应连累免费歌。所有直链都按总字节数 +
 *       期望时长校验完整性（见 validate.ts），返回最终 CDN 地址。
 * 歌词  https://music.163.com/api/song/lyric（lrc + tlyric）
 */

const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'

export interface NeteaseSong {
  src: 'netease'
  key: string
  title: string
  artist: string
  album: string
  durationSec: number
  coverUrl: string
  /** fee=1 为 VIP 付费曲：匿名大概率拿不到完整直链，需用户会员 Cookie */
  isPaid?: boolean
  /** 已下架/无版权：搜索与兜底都应跳过 */
  unavailable?: boolean
}

/**
 * 封面 URL 升级 https：网易云 picUrl 是 http://，渲染层 CSP
 * img-src 只放行 https，http 封面会被拦成破图（0.3.0 真机反馈）。
 */
export function httpsCover(url: string | undefined): string {
  return (url ?? '').replace(/^http:\/\//i, 'https://')
}

function neHeaders(cookie = ''): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': DESKTOP_UA,
    Referer: 'https://music.163.com/',
  }
  if (cookie) headers.Cookie = cookie
  return headers
}

interface CloudSong {
  id?: number
  name?: string
  dt?: number
  fee?: number
  ar?: Array<{ name?: string }>
  al?: { name?: string; picUrl?: string }
  privilege?: { st?: number; pl?: number }
}

/** cloudsearch 单曲 → 统一结构（导出供测试） */
export function mapCloudSong(s: CloudSong): NeteaseSong | null {
  if (!s?.id || !s.name) return null
  const st = s.privilege?.st
  return {
    src: 'netease',
    key: String(s.id),
    title: s.name,
    artist: (s.ar ?? []).map((a) => a.name).filter(Boolean).join(' / '),
    album: s.al?.name ?? '',
    durationSec: s.dt ? Math.round(s.dt / 1000) : 0,
    coverUrl: httpsCover(s.al?.picUrl),
    isPaid: s.fee === 1,
    // st<0 为下架/无版权；但 pl>0 时仍可播，不误杀
    unavailable: typeof st === 'number' && st < 0 && !(s.privilege?.pl && s.privilege.pl > 0),
  }
}

async function searchCloud(keyword: string, limit: number, cookie: string, signal?: AbortSignal): Promise<NeteaseSong[]> {
  const res = await axios.get('https://music.163.com/api/cloudsearch/pc', {
    params: { s: keyword, type: 1, limit: Math.max(1, Math.min(60, limit)), offset: 0 },
    headers: neHeaders(cookie),
    timeout: 12000,
    signal,
  })
  const songs: CloudSong[] = res.data?.result?.songs ?? []
  const out: NeteaseSong[] = []
  for (const raw of songs) {
    const mapped = mapCloudSong(raw)
    if (mapped) out.push(mapped)
    if (out.length >= limit) break
  }
  return out
}

async function searchLegacy(keyword: string, limit: number, cookie: string, signal?: AbortSignal): Promise<NeteaseSong[]> {
  const res = await axios.get('https://music.163.com/api/search/get', {
    params: { s: keyword, type: 1, limit: Math.max(1, Math.min(60, limit)), offset: 0 },
    headers: neHeaders(cookie),
    timeout: 12000,
    signal,
  })
  const songs: unknown[] = res.data?.result?.songs ?? []
  const out: NeteaseSong[] = []
  for (const raw of songs) {
    const s = raw as {
      id?: number
      name?: string
      duration?: number
      fee?: number
      status?: number
      album?: { name?: string; picUrl?: string }
      artists?: { name?: string }[]
    }
    if (!s?.id || !s.name) continue
    out.push({
      src: 'netease',
      key: String(s.id),
      title: s.name,
      artist: (s.artists ?? []).map((a) => a.name).filter(Boolean).join(' / '),
      album: s.album?.name ?? '',
      durationSec: s.duration ? Math.round(s.duration / 1000) : 0,
      coverUrl: httpsCover(s.album?.picUrl),
      isPaid: s.fee === 1,
      unavailable: typeof s.status === 'number' && s.status < 0,
    })
    if (out.length >= limit) break
  }
  return out
}

export async function searchNetease(keyword: string, limit = 12, cookie = '', signal?: AbortSignal): Promise<NeteaseSong[]> {
  try {
    const cloud = await searchCloud(keyword, limit, cookie, signal)
    if (cloud.length > 0) return cloud
  } catch {
    // cloudsearch 失败回退旧接口
  }
  return searchLegacy(keyword, limit, cookie, signal)
}

interface EnhanceUrlItem {
  url?: string | null
  code?: number
  freeTrialInfo?: unknown
  freeTrialPrivilege?: { resConsumable?: boolean; userConsumable?: boolean }
}

/** 官方 song/url 类接口：带 Cookie 拿完整直链，试听一律拒绝 */
async function enhancePlayUrl(
  id: string,
  cookie: string,
  expectedDurationSec: number,
  signal?: AbortSignal,
): Promise<string | null> {
  for (const level of ['standard', 'exhigh']) {
    try {
      const res = await axios.get('https://music.163.com/api/song/enhance/player/url/v1', {
        params: { ids: `[${id}]`, level, encodeType: 'mp3' },
        headers: neHeaders(cookie),
        timeout: 12000,
        signal,
      })
      const item = (res.data?.data?.[0] ?? null) as EnhanceUrlItem | null
      if (!item?.url || item.code !== 200) continue
      if (item.freeTrialInfo) continue
      const probe = await probeAudioUrl(item.url, {
        referer: 'https://music.163.com/',
        expectedDurationSec,
        signal,
      })
      if (probe.ok) return probe.finalUrl
    } catch {
      // 继续试下一档/外链
    }
  }
  return null
}

/**
 * 网易云完整音轨直链（拿不到/只有试听片段返回 null）。
 * 顺序：enhance song/url（带 Cookie）→ outer url（带 Cookie）→
 * 匿名重试 enhance + outer（过期 Cookie 不连累免费歌）。
 */
export async function neteasePlayUrl(
  id: string,
  cookie: string,
  expectedDurationSec = 0,
  signal?: AbortSignal,
): Promise<string | null> {
  const cookieVariants = cookie ? [cookie, ''] : ['']
  for (const ck of cookieVariants) {
    const enhanced = await enhancePlayUrl(id, ck, expectedDurationSec, signal)
    if (enhanced) return enhanced
    const outer = `https://music.163.com/song/media/outer/url?id=${encodeURIComponent(id)}.mp3`
    const url = await validatedAudioUrl(outer, {
      referer: 'https://music.163.com/',
      cookie: ck || undefined,
      expectedDurationSec,
      signal,
    })
    if (url) return url
  }
  return null
}

/** 网易云歌词原文（LRC + 翻译 LRC）；无歌词返回空串 */
export async function neteaseLyrics(
  id: string,
  cookie = '',
  signal?: AbortSignal,
): Promise<{ lyric: string; translation: string }> {
  const res = await axios.get('https://music.163.com/api/song/lyric', {
    params: { id, lv: -1, kv: -1, tv: -1 },
    headers: neHeaders(cookie),
    timeout: 12000,
    signal,
  })
  return {
    lyric: res.data?.lrc?.lyric ?? '',
    translation: res.data?.tlyric?.lyric ?? '',
  }
}
