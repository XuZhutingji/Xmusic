import type { ResolveAudioResult, Track } from '../src/shared/ipc'
import { requestJson } from './api/http'
import { neteaseBaseUrl } from './api/netease'
import { neteasePlayUrl } from './api/sources/netease'
import { qqPlayUrl } from './api/sources/qq'
import { probeAudioUrl } from './api/sources/validate'
import type { AudioProxy } from './audioProxy'
import type { AppDb } from './db'
import { resolveForTrack } from './services/musicSource'

/**
 * 播放地址解析服务：保证放的是导入曲目的同版完整原曲，拿不到就明确报错。
 *
 *   qq:<songmid>   → vkey.GetVkeyServer（带用户会员 Cookie，失败匿名重试）→ 校验完整性
 *   netease:<id>   → 官方 song/url（带 Cookie）→ outer url → 本地 NCM /song/url
 *   kuwo:<rid>     → 旧库遗留曲目，不再用酷我，按元数据去 QQ/网易云聚合匹配
 *   平台自身拿不到完整直链（VIP/区域受限）→ 自动去另一平台找严格同版原曲
 *   （见 musicSource），导入的歌也能直接听，不直接报错
 *   仍拿不到 → 返回分类错误并说明原因，绝不静默、绝不拿别的版本顶替
 *
 * 所有直链起播前都按期望时长做总字节数校验（validate.ts），
 * 登记进本地代理的精确 URL 白名单后才返回给渲染层。
 */

interface NeteaseSongUrlResponse {
  code?: number
  data?: Array<{
    url?: string | null
    /** 试听信息：有值说明只是片段，绝不能当完整歌曲 */
    trialInfo?: unknown
    freeTrialInfo?: unknown
  }>
}

const FALLBACK_TTL_MS = 15 * 60 * 1000

interface FallbackEntry {
  url: string
  expiresAt: number
}

export class AudioService {
  private readonly fallbackCache = new Map<string, FallbackEntry>()
  /** 已解析直链缓存（含原平台）：导入后预解析与重复播放直接复用，复用前重新校验 */
  private readonly resolvedCache = new Map<string, FallbackEntry>()

  constructor(
    private readonly proxy: AudioProxy,
    private readonly db: AppDb,
  ) {}

  /**
   * 导入后首播预检：后台静默预解析前几首并缓存直链，
   * 用户点第一首时不用等聚合匹配。串行跑、不阻塞导入返回，失败静默。
   */
  prewarm(trackIds: string[]): void {
    void (async () => {
      for (const trackId of trackIds.slice(0, 5)) {
        try {
          await this.resolve(trackId)
        } catch {
          // 预检失败不打扰用户，正式播放时会再走一遍并给出明确错误
        }
      }
    })()
  }

  /** 渲染进程起播入口：trackId 形如 `qq:002q8...` / `netease:299258`（旧库 kuwo: 走聚合匹配） */
  async resolve(trackId: string): Promise<ResolveAudioResult> {
    const sep = trackId.indexOf(':')
    if (sep <= 0) {
      return { status: 'error', code: 'NO_URL', message: `无效的歌曲标识：${trackId}` }
    }
    const platform = trackId.slice(0, sep)
    const id = trackId.slice(sep + 1)
    const track = this.lookupTrack(trackId)
    const expectedSec = track && track.durationMs > 0 ? track.durationMs / 1000 : 0

    // 0) 已解析缓存（预检/重复播放）：重新校验直链，过期则走完整管线
    const cached = this.resolvedCache.get(trackId)
    if (cached && cached.expiresAt > Date.now()) {
      const probe = await probeAudioUrl(cached.url, { expectedDurationSec: expectedSec })
      if (probe.ok) return { status: 'ok', url: this.wrap(probe.finalUrl) }
      this.resolvedCache.delete(trackId)
    }

    // 0.5) 本地曲：audioUrl 存绝对路径，经代理 /local 通道播放
    if (platform === 'local') {
      const filePath = track?.audioUrl ?? ''
      if (filePath) return { status: 'ok', url: this.proxy.registerLocalFile(filePath) }
      return { status: 'error', code: 'NO_URL', message: '本地文件路径丢失，请重新导入该文件夹' }
    }

    // 1) 平台自身解析（VIP 曲靠用户自己的会员 Cookie 拿完整直链）
    let base: ResolveAudioResult
    if (platform === 'qq') base = await this.resolveQq(id, expectedSec)
    else if (platform === 'netease') base = await this.resolveNetease(id, expectedSec)
    else base = { status: 'error', code: 'NO_URL', message: '原平台已不支持，正在聚合匹配' }

    if (base.status === 'ok') {
      this.rememberResolved(trackId, base.url)
      return base
    }

    // 2) 兜底：去其他官方源找严格同版、且校验为完整音轨的原曲
    const fallback = await this.resolveFallback(trackId, track)
    if (fallback) {
      this.resolvedCache.set(trackId, { url: fallback, expiresAt: Date.now() + FALLBACK_TTL_MS })
      return { status: 'ok', url: this.wrap(fallback) }
    }

    // 3) 兜底也没命中：短文案说人话，不带 songmid 等技术细节
    const title = track?.title || '这首歌'
    const hasAnyCookie =
      Boolean(this.db.getSetting('qq_cookie').trim()) ||
      Boolean(this.db.getSetting('netease_cookie').trim())
    const message = hasAnyCookie
      ? `《${title}》在 QQ 与网易云都拿不到可播原版，Cookie 可能已过期，请重新粘贴`
      : `《${title}》在 QQ 与网易云都需会员，粘贴会员 Cookie 后可听`
    return { status: 'error', code: 'VIP', message }
  }

  private lookupTrack(trackId: string): Track | null {
    try {
      return this.db.getTrack(trackId)
    } catch {
      return null
    }
  }

  /** 从代理 URL 还原上游直链存入缓存（wrap 的逆操作） */
  private rememberResolved(trackId: string, proxyUrl: string): void {
    try {
      const remote = new URL(proxyUrl).searchParams.get('u')
      if (remote) {
        this.resolvedCache.set(trackId, { url: remote, expiresAt: Date.now() + FALLBACK_TTL_MS })
      }
    } catch {
      // 缓存失败不影响播放
    }
  }

  /** 已校验直链 → 登记精确白名单 → 返回代理直链 */
  private wrap(remoteUrl: string): string {
    this.proxy.registerAllowedUrl(remoteUrl)
    return `http://127.0.0.1:${this.proxy.getPort()}/audio?u=${encodeURIComponent(remoteUrl)}`
  }

  /**
   * QQ：vkey.GetVkeyServer。先按原有默认请求（已知可用），
   * purl 为空或校验为试听片段时，再按音质文件名逐档回退
   * （M800=320k / M500=128k / C400=m4a），每档都校验完整性。
   * 会员 Cookie 注入后 uin/loginflag 按真实账号走，VIP 曲才能拿完整 purl。
   */
  private async resolveQq(songmid: string, expectedSec: number): Promise<ResolveAudioResult> {
    const cookie = this.db.getSetting('qq_cookie').trim()
    const result = await qqPlayUrl(songmid, cookie, expectedSec)
    if (result.url) return { status: 'ok', url: this.wrap(result.url) }
    return { status: 'error', code: 'VIP', message: result.reason ?? 'QQ音乐未给出播放地址' }
  }

  /**
   * 网易云：先走 outer url（带用户会员 Cookie），校验完整性；
   * 再回落本地 NCM 服务 /song/url（同样带 Cookie，拒绝 trialInfo 试听）。
   */
  private async resolveNetease(songId: string, expectedSec: number): Promise<ResolveAudioResult> {
    const cookie = this.db.getSetting('netease_cookie').trim()
    const direct = await neteasePlayUrl(songId, cookie, expectedSec)
    if (direct) return { status: 'ok', url: this.wrap(direct) }

    try {
      const params = new URLSearchParams({ id: songId })
      const ip = process.env.PULSE_NETEASE_REALIP
      if (ip) params.set('realIP', ip)
      if (cookie) params.set('cookie', cookie)
      const resp = await requestJson<NeteaseSongUrlResponse>(
        `${neteaseBaseUrl()}/song/url?${params.toString()}`,
        { retries: 0, timeoutMs: 6000 },
      )
      const item = resp.data?.[0]
      if (resp.code !== 200 || !item?.url) {
        return {
          status: 'error',
          code: 'VIP',
          message: '网易云未给出完整播放地址（无版权或需会员）',
        }
      }
      if (item.trialInfo || item.freeTrialInfo) {
        return {
          status: 'error',
          code: 'VIP',
          message: '网易云只返回试听片段（需会员）',
        }
      }
      const probe = await probeAudioUrl(item.url, {
        referer: 'https://music.163.com/',
        expectedDurationSec: expectedSec,
      })
      if (!probe.ok) {
        return {
          status: 'error',
          code: 'VIP',
          message: '网易云直链未通过完整性校验',
        }
      }
      return { status: 'ok', url: this.wrap(probe.finalUrl) }
    } catch {
      // 本地 NCM 服务未部署是常态，不把它的连接错误当作歌曲本身的问题
      return {
        status: 'error',
        code: 'VIP',
        message: '网易云未给出完整播放地址（无版权、需会员或地区受限）',
      }
    }
  }

  /** 外部源兜底（15 分钟缓存；复用前重新校验直链，过期/失效则重新找） */
  private async resolveFallback(trackId: string, track: Track | null): Promise<string | null> {
    if (!track?.title) return null
    const expectedSec = track.durationMs > 0 ? track.durationMs / 1000 : 0

    const cached = this.fallbackCache.get(trackId)
    if (cached && cached.expiresAt > Date.now()) {
      const probe = await probeAudioUrl(cached.url, { expectedDurationSec: expectedSec })
      if (probe.ok) return probe.finalUrl
      this.fallbackCache.delete(trackId)
    }

    try {
      const result = await resolveForTrack(track.title, track.artist, track.durationMs, track.album, {
        neteaseCookie: this.db.getSetting('netease_cookie').trim(),
        qqCookie: this.db.getSetting('qq_cookie').trim(),
        excludeId: trackId,
      })
      if (!result) return null
      this.fallbackCache.set(trackId, { url: result.url, expiresAt: Date.now() + FALLBACK_TTL_MS })
      return result.url
    } catch {
      return null
    }
  }
}
