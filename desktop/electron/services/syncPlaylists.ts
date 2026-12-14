import type { AuthPlatform, Playlist } from '../../src/shared/ipc'
import { requestJson, DESKTOP_UA } from '../api/http'
import { fetchNeteasePlaylist, fetchNeteasePlaylistCount } from '../api/netease'
import { fetchQqPlaylist, fetchQqPlaylistCount } from '../api/qq'
import { httpsCover } from '../api/sources/netease'
import { qqGtk } from './qrLogin'

/**
 * 扫码登录后本人歌单：两段式（列表供勾选 → 按勾选导入）。
 *
 *   listUserPlaylists(platform, cookie)
 *     只拉歌单元数据（id/名/封面/曲数/自建或收藏），不拉曲目——
 *     旧实现列表阶段就把每个歌单全量曲目拉回来，歌单多时极慢且
 *     任一歌单为空/失败就整表缺项。网易云走 /api/user/playlist
 *     分页；QQ 走 fcg_user_created_diss（自建）+ 收藏歌单接口 +
 *     个人主页兜底，三路合并去重。
 *   fetchUserPlaylistById(platform, cookie, id)
 *     勾选后才拉单个歌单完整曲目，底层复用链接导入的歌单拉取
 *     （fetchQqPlaylist/fetchNeteasePlaylist 保留不删，只是 UI
 *     不再暴露链接导入入口）。
 *   fetchUserPlaylists(...)
 *     旧全量同步兼容入口（列表 + 逐个拉曲目），新 UI 不再用。
 *
 * 只用用户本人扫码登录 Cookie；日志只记阶段/接口码/条数，
 * 不记 Cookie、uin、歌单 id 明文。
 */

export type UserPlaylistKind = 'created' | 'subscribed' | 'liked' | 'unknown'

export interface UserPlaylistSummary {
  /** `${platform}:${rawId}`，与 Playlist.id 同构，勾选导入直接回传 */
  id: string
  platform: AuthPlatform
  /** 平台内歌单 id（QQ dissid / 网易云 playlist id） */
  rawId: string
  name: string
  coverUrl: string
  trackCount: number
  kind: UserPlaylistKind
  isPrivate: boolean
}

export class UserPlaylistsError extends Error {
  constructor(
    message: string,
    public readonly code: 'LOGIN_REQUIRED' | 'EMPTY' | 'NETWORK' | 'UNKNOWN',
  ) {
    super(message)
    this.name = 'UserPlaylistsError'
  }
}

function syncLog(stage: string, fields: Record<string, string | number | boolean> = {}): void {
  const safe = Object.entries(fields)
    .map(([k, v]) => `${k}=${String(v).replace(/[^\w.,:/-]/g, '_').slice(0, 160)}`)
    .join(' ')
  console.log(`[sync-playlists] stage=${stage}${safe ? ` ${safe}` : ''}`)
}

/** 旧深挖收集（保留兼容导出）：从任意响应里收集 dissid→歌单名 */
export function collectDissIds(body: unknown, out = new Map<string, string>()): Map<string, string> {
  if (!body || typeof body !== 'object') return out
  const o = body as Record<string, unknown>
  const id = o.dissid ?? o.tid
  const name = o.dissname ?? o.title ?? o.name
  if (
    (typeof id === 'string' || typeof id === 'number') &&
    /^\d{5,}$/.test(String(id)) &&
    typeof name === 'string' &&
    name
  ) {
    out.set(String(id), name)
  }
  for (const v of Object.values(o)) {
    if (Array.isArray(v)) v.forEach((x) => collectDissIds(x, out))
    else if (v && typeof v === 'object') collectDissIds(v, out)
  }
  return out
}

// ---------------- 网易云 ----------------

/** 网易云 /api/user/playlist 响应 → 摘要列表（导出供测试） */
export function parseNeteaseUserPlaylists(body: unknown, uid: string): UserPlaylistSummary[] {
  const list = (body as { playlist?: unknown[] })?.playlist
  if (!Array.isArray(list)) return []
  const out: UserPlaylistSummary[] = []
  const seen = new Set<string>()
  for (const raw of list) {
    const item = raw as Record<string, unknown>
    const rawId = String(item.id ?? '')
    const name = String(item.name ?? '')
    if (!/^\d+$/.test(rawId) || !name || seen.has(rawId)) continue
    seen.add(rawId)
    const creator = item.creator as Record<string, unknown> | undefined
    const creatorId = String(creator?.userId ?? item.userId ?? '')
    const isMine = creatorId !== '' && creatorId === String(uid)
    const liked = isMine && (/喜欢的音乐/.test(name) || Number(item.specialType ?? 0) === 5)
    out.push({
      id: `netease:${rawId}`,
      platform: 'netease',
      rawId,
      name,
      coverUrl: httpsCover(String(item.coverImgUrl ?? '')),
      trackCount: Number(item.trackCount ?? 0) || 0,
      kind: liked ? 'liked' : isMine ? 'created' : creatorId ? 'subscribed' : 'unknown',
      isPrivate: Number(item.privacy ?? 0) !== 0,
    })
  }
  return out
}

async function listNeteaseUserPlaylists(cookie: string): Promise<UserPlaylistSummary[]> {
  const headers = { 'User-Agent': DESKTOP_UA, Referer: 'https://music.163.com/', Cookie: cookie }
  const acct = await requestJson<{ profile?: { userId?: number }; account?: { id?: number } }>(
    'https://music.163.com/api/nuser/account/get',
    { headers, retries: 1 },
  ).catch(() => null)
  const uid = acct?.profile?.userId ?? acct?.account?.id
  if (!uid) throw new UserPlaylistsError('网易云登录态无效，请重新扫码', 'LOGIN_REQUIRED')
  const out: UserPlaylistSummary[] = []
  const seen = new Set<string>()
  // 分页拉全（每页 100，上限 10 页防异常死循环）
  for (let page = 0; page < 10; page++) {
    const body = await requestJson<{ code?: number; playlist?: unknown[]; more?: boolean }>(
      `https://music.163.com/api/user/playlist?uid=${uid}&limit=100&offset=${page * 100}`,
      { headers, retries: 1 },
    )
    const batch = parseNeteaseUserPlaylists(body, String(uid))
    syncLog('netease-list', { page, code: body?.code ?? 'none', count: batch.length })
    for (const item of batch) {
      if (!seen.has(item.rawId)) {
        seen.add(item.rawId)
        out.push(item)
      }
    }
    if (batch.length < 100 || body?.more === false) break
  }
  return out
}

// ---------------- QQ 音乐 ----------------

const QQ_COVER_KEYS = ['diss_cover', 'logo', 'picurl', 'pic_url', 'cover', 'imgurl']
const QQ_COUNT_KEYS = [
  'song_cnt', 'songnum', 'song_num', 'total_song_num', 'trackCount', 'song_count',
  'songCnt', 'total', 'total_num', 'num', 'count', 'diss_song_cnt',
]

/** 首数提取：数值字段优先（字符串数字也认），再认 subtitle/desc 里的「123首」（导出供测试） */
export function qqTrackCountFromObject(o: Record<string, unknown>): number {
  for (const k of QQ_COUNT_KEYS) {
    const n = Number(o[k] ?? 0) || 0
    if (n > 0) return n
  }
  for (const k of ['subtitle', 'desc', 'description']) {
    const m = /(\d+)\s*首/.exec(String(o[k] ?? ''))
    if (m) return Number(m[1]) || 0
  }
  return 0
}

function qqSummaryFromObject(
  o: Record<string, unknown>,
  kind: UserPlaylistKind,
): UserPlaylistSummary | null {
  const rawId = String(o.dissid ?? o.tid ?? '')
  const name = String(o.dissname ?? o.title ?? o.name ?? '')
  // dirid 是目录号（201 我喜欢等）不是 dissid，拿它拉歌单必失败，只认 dissid/tid
  if (!/^\d{5,}$/.test(rawId) || !name) return null
  const coverRaw = QQ_COVER_KEYS.map((k) => o[k]).find((v) => typeof v === 'string' && v) as
    | string
    | undefined
  const trackCount = qqTrackCountFromObject(o)
  const dirid = Number(o.dirid ?? 0)
  return {
    id: `qq:${rawId}`,
    platform: 'qq',
    rawId,
    name,
    coverUrl: httpsCover(coverRaw ?? ''),
    trackCount,
    kind: dirid === 201 || /我喜欢/.test(name) ? 'liked' : kind,
    isPrivate: Number(o.is_private ?? o.privacy ?? 0) !== 0,
  }
}

/**
 * QQ 歌单列表响应 → 摘要（导出供测试）。各接口形态不一
 * （data.disslist / data.list / 深层嵌套），统一深挖带 dissid 的对象，
 * 但只认 dissid/tid，避免旧 collectDissIds 把歌曲/目录误当歌单。
 */
export function parseQqUserPlaylists(body: unknown, kind: UserPlaylistKind): UserPlaylistSummary[] {
  const out: UserPlaylistSummary[] = []
  const seen = new Set<string>()
  const visit = (node: unknown, depth: number): void => {
    if (!node || typeof node !== 'object' || depth > 8) return
    if (Array.isArray(node)) {
      node.forEach((x) => visit(x, depth + 1))
      return
    }
    const o = node as Record<string, unknown>
    const summary = qqSummaryFromObject(o, kind)
    if (summary && !seen.has(summary.rawId)) {
      seen.add(summary.rawId)
      out.push(summary)
    }
    for (const v of Object.values(o)) visit(v, depth + 1)
  }
  visit(body, 0)
  return out
}

function qqCookieValue(cookie: string, name: string): string {
  return new RegExp(`(?:^|;\\s*)${name}=([^;]+)`).exec(cookie)?.[1] ?? ''
}

async function listQqUserPlaylists(cookie: string): Promise<UserPlaylistSummary[]> {
  const uin = cookie.match(/(?:^|;\s*)(?:p_)?uin=o?(\d{5,12})/)?.[1]
  if (!uin) throw new UserPlaylistsError('QQ 登录态无效，请重新扫码', 'LOGIN_REQUIRED')
  if (!qqCookieValue(cookie, 'qm_keyst') && !qqCookieValue(cookie, 'qqmusic_key') && !qqCookieValue(cookie, 'p_skey')) {
    throw new UserPlaylistsError('QQ 登录凭据不完整，请重新扫码登录', 'LOGIN_REQUIRED')
  }
  const headers = { 'User-Agent': DESKTOP_UA, Referer: 'https://y.qq.com/', Cookie: cookie }
  const gtk = qqGtk(qqCookieValue(cookie, 'p_skey') || qqCookieValue(cookie, 'skey'))
  const sources: Array<{ label: string; kind: UserPlaylistKind; url: string }> = [
    {
      label: 'created',
      kind: 'created',
      url:
        `https://c.y.qq.com/rsc/fcgi-bin/fcg_user_created_diss?hostUin=${uin}&sin=0&size=100` +
        `&g_tk=${gtk}&loginUin=${uin}&format=json&inCharset=utf8&outCharset=utf-8`,
    },
    {
      label: 'subscribed',
      kind: 'subscribed',
      url:
        `https://c.y.qq.com/fav/fcgi-bin/fcg_get_profile_order_asset.fcg?ct=20&cid=205360956` +
        `&userid=${uin}&reqtype=3&sin=0&ein=100&g_tk=${gtk}&loginUin=${uin}&format=json&inCharset=utf8&outCharset=utf-8`,
    },
    {
      label: 'homepage',
      kind: 'unknown',
      url:
        `https://c.y.qq.com/rsc/fcgi-bin/fcg_get_profile_homepage.fcg?cid=205360838&userid=${uin}` +
        `&reqfrom=1&g_tk=${gtk}&loginUin=${uin}&format=json`,
    },
  ]
  const merged = new Map<string, UserPlaylistSummary>()
  // 自建优先：先到先得，收藏/主页只补缺，避免主页的 unknown 覆盖 kind
  for (const source of sources) {
    try {
      const body = await requestJson<{ code?: number }>(source.url, { headers, retries: 1 })
      const batch = parseQqUserPlaylists(body, source.kind)
      syncLog(`qq-list-${source.label}`, { code: body?.code ?? 'none', count: batch.length })
      for (const item of batch) {
        const prev = merged.get(item.rawId)
        if (!prev) merged.set(item.rawId, item)
        else {
          // 封面/首数各自独立补：旧版 else-if 链在封面被补上后
          // 首数永远补不进来，列表里就是「0 首」（2026-12-12 真机反馈）
          if (!prev.coverUrl && item.coverUrl) prev.coverUrl = item.coverUrl
          if (!prev.trackCount && item.trackCount) prev.trackCount = item.trackCount
          if (prev.kind === 'unknown' && item.kind !== 'unknown') prev.kind = item.kind
        }
      }
    } catch {
      syncLog(`qq-list-${source.label}`, { status: 'failed' })
    }
  }
  return [...merged.values()]
}

// ---------------- 统一入口 ----------------

/** 拉本人歌单摘要列表（供勾选导入）；未登录/凭据无效抛 UserPlaylistsError */
export async function listUserPlaylists(
  platform: AuthPlatform,
  cookie: string,
): Promise<UserPlaylistSummary[]> {
  if (!cookie.trim()) throw new UserPlaylistsError('未登录，请先扫码', 'LOGIN_REQUIRED')
  const list =
    platform === 'qq' ? await listQqUserPlaylists(cookie) : await listNeteaseUserPlaylists(cookie)
  if (!list.length) {
    throw new UserPlaylistsError('没拉到歌单，登录态可能过期，请重新扫码', 'EMPTY')
  }
  // 列表接口个别歌单不给首数字段（收藏/主页来源常见），显示成
  // 「0 首」会让用户以为歌单是空的：对零首的逐个查详情总数补上
  // （只拿总数不拉曲目；真空歌单查回来仍是 0，保持原样）。
  // 不再封顶 12 个——歌单多时第 13 个起仍显示 0 首就是旧 bug 残留；
  // 改为每批 8 个并发补完全部。补数失败不影响列表本身。
  const zeroCount = list.filter((i) => !i.trackCount)
  if (zeroCount.length) {
    for (let i = 0; i < zeroCount.length; i += 8) {
      await Promise.all(
        zeroCount.slice(i, i + 8).map(async (item) => {
          item.trackCount =
            platform === 'qq'
              ? await fetchQqPlaylistCount(item.rawId, cookie)
              : await fetchNeteasePlaylistCount(item.rawId, cookie)
        }),
      )
    }
    syncLog('backfill-count', {
      zero: zeroCount.length,
      filled: zeroCount.filter((i) => i.trackCount > 0).length,
    })
  }
  // 我喜欢 → 自建 → 收藏 → 其他，同类保持平台原序
  const order: Record<UserPlaylistKind, number> = { liked: 0, created: 1, subscribed: 2, unknown: 3 }
  return list
    .map((item, i) => ({ item, i }))
    .sort((a, b) => order[a.item.kind] - order[b.item.kind] || a.i - b.i)
    .map(({ item }) => item)
}

/**
 * 按勾选 id 拉单个本人歌单完整曲目。id 可带平台前缀（qq:123）或裸 id；
 * 底层复用链接导入的歌单拉取（保留不删），带本人 Cookie 拉私有歌单。
 */
export async function fetchUserPlaylistById(
  platform: AuthPlatform,
  cookie: string,
  playlistId: string,
): Promise<Playlist> {
  const rawId = String(playlistId).replace(/^(qq|netease):/, '').trim()
  if (!/^\d{3,}$/.test(rawId)) {
    throw new UserPlaylistsError('歌单 id 不合法，请重新同步列表后再试', 'UNKNOWN')
  }
  if (!cookie.trim()) throw new UserPlaylistsError('未登录，请先扫码', 'LOGIN_REQUIRED')
  return platform === 'qq' ? fetchQqPlaylist(rawId, cookie) : fetchNeteasePlaylist(rawId, cookie)
}

/** 旧全量同步兼容入口：列表后逐个拉曲目（单个失败跳过） */
export async function fetchUserPlaylists(platform: AuthPlatform, cookie: string): Promise<Playlist[]> {
  const summaries = await listUserPlaylists(platform, cookie)
  const out: Playlist[] = []
  for (const summary of summaries.slice(0, 30)) {
    try {
      const pl = await fetchUserPlaylistById(platform, cookie, summary.rawId)
      if (pl.tracks.length) out.push(pl)
    } catch {
      /* 单个失败跳过 */
    }
  }
  if (!out.length) throw new UserPlaylistsError('没拉到歌单，登录态可能过期，请重新扫码', 'EMPTY')
  return out
}
