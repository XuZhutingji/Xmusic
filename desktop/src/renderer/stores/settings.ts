import { defineStore } from 'pinia'
import { reactive, ref } from 'vue'
import { usePlaylistsStore } from './playlists'
import type {
  AccountProfile,
  AppSettings,
  AuthPlatform,
  AuthStatus,
  QrPollState,
  SyncPlaylistSummary,
} from '../../shared/ipc'

/**
 * 会员账号设置（0.6.0 扫码登录）。
 * 主路径：QQ / 网易云扫码登录本人账号，Cookie 由主进程落盘；
 * 扫码成功自动拉取本人歌单列表，用户勾选后才导入所选（无链接导入）。
 * 粘贴 Cookie 保留为折叠备选，已登录卡可手动重新同步勾选。
 * 免登录也能用：免费曲走原平台直链，VIP 曲去其他平台找同版原唱。
 */

export interface QrCardState {
  /** idle 未开始 / loading 取码中 / waiting 等待扫码 / scanned 已扫待确认 / success / expired / error */
  phase: 'idle' | 'loading' | QrPollState
  qrImage: string
  message: string
  /** 脱敏诊断串（主进程回传，设置页小字显示供截图反馈；无票据值） */
  diagnostic: string
}

const freshCard = (): QrCardState => ({ phase: 'idle', qrImage: '', message: '', diagnostic: '' })

export const useSettingsStore = defineStore('settings', () => {
  const open = ref(false)
  const loading = ref(false)
  const saving = ref(false)
  const error = ref('')
  const info = ref('')
  const qqCookie = ref('')
  const neteaseCookie = ref('')
  const pasteOpen = ref(false)

  const profiles = reactive<Record<AuthPlatform, AccountProfile | null>>({
    qq: null,
    netease: null,
  })
  const hasCookie = reactive<Record<AuthPlatform, boolean>>({ qq: false, netease: false })
  const qr = reactive<Record<AuthPlatform, QrCardState>>({
    qq: freshCard(),
    netease: freshCard(),
  })
  const pollTimers: Partial<Record<AuthPlatform, ReturnType<typeof setTimeout>>> = {}
  const pollFailures: Record<AuthPlatform, number> = { qq: 0, netease: 0 }
  /* 2.9.0 扫码加固：过期自动刷新（上限 3 次）、轮询失败不判死、
     generation 守卫防关面板后旧轮询回写。轮询节奏与手机版同口径：
     立刻首轮 + 返回后约 1.2s 再轮，不做指数退避拖慢状态上屏。 */
  const QR_AUTO_REFRESH_MAX = 3
  /** 主进程单次同步导入上限：UI 先拦，避免 >50 个歌单被静默截断 */
  const SYNC_IMPORT_MAX = 50
  const qrAutoRefresh: Record<AuthPlatform, number> = { qq: 0, netease: 0 }
  const qrGeneration: Record<AuthPlatform, number> = { qq: 0, netease: 0 }

  function applyStatus(status: AuthStatus): void {
    profiles.qq = status?.qq ?? null
    profiles.netease = status?.netease ?? null
    hasCookie.qq = !!status?.qqHasCookie
    hasCookie.netease = !!status?.neteaseHasCookie
  }

  function openPanel(): void {
    open.value = true
    error.value = ''
    info.value = ''
    void load()
  }

  function togglePanel(): void {
    if (open.value) closePanel()
    else openPanel()
  }

  function closePanel(): void {
    open.value = false
    closeSyncPicker()
    stopQr('qq')
    stopQr('netease')
  }

  async function load(): Promise<void> {
    loading.value = true
    try {
      const [s, status] = await Promise.all([window.api.getSettings(), window.api.getAuthStatus()])
      qqCookie.value = s?.qqCookie ?? ''
      neteaseCookie.value = s?.neteaseCookie ?? ''
      applyStatus(status)
    } catch (err) {
      error.value = `读取设置失败：${err instanceof Error ? err.message : String(err)}`
    } finally {
      loading.value = false
    }
  }

  async function save(): Promise<void> {
    saving.value = true
    error.value = ''
    info.value = ''
    try {
      const payload: AppSettings = {
        qqCookie: qqCookie.value.trim(),
        neteaseCookie: neteaseCookie.value.trim(),
      }
      const saved = await window.api.saveSettings(payload)
      qqCookie.value = saved?.qqCookie ?? ''
      neteaseCookie.value = saved?.neteaseCookie ?? ''
      applyStatus(await window.api.getAuthStatus())
      info.value = '已保存，重新播放即生效（每次起播都会重新解析直链）'
    } catch (err) {
      error.value = `保存失败：${err instanceof Error ? err.message : String(err)}`
    } finally {
      saving.value = false
    }
  }

  function stopPolling(platform: AuthPlatform): void {
    if (pollTimers[platform]) {
      clearTimeout(pollTimers[platform])
      delete pollTimers[platform]
    }
  }
  function schedulePoll(platform: AuthPlatform, generation: number, immediate = false): void {
    stopPolling(platform)
    // 与手机版同口径：取码后立刻首轮、之后每轮返回后约 1.2s 再轮
    // （手机版 1.5s interval + 单飞占位）。旧版首轮先等 2s、失败还
    // 指数退避到 8s，叠上 QQ 服务端约 21s 长轮询，扫码/授权状态
    // 要等半分钟以上才上屏——「手机授权后没反应」。单飞保证不叠请求，
    // 固定短间隔只会让状态更早到。
    pollTimers[platform] = setTimeout(() => void pollOnce(platform, generation), immediate ? 0 : 1200)
  }

  /** 停止扫码（关面板/退出登录/切走时），并通知主进程清会话 */
  function stopQr(platform: AuthPlatform): void {
    qrGeneration[platform] += 1
    qrAutoRefresh[platform] = 0
    stopPolling(platform)
    // 无论 expired/error 都通知主进程清旧会话；success 后通常无会话，
    // 重复 cancel 无副作用。这样关面板/切平台不会留下旧连接或旧落盘窗口。
    qr[platform] = freshCard()
    void window.api.cancelQrLogin(platform).catch(() => undefined)
  }

  async function startQr(platform: AuthPlatform, autoRefresh = false, notice = ''): Promise<void> {
    stopPolling(platform)
    pollFailures[platform] = 0
    if (!autoRefresh) qrAutoRefresh[platform] = 0
    const generation = ++qrGeneration[platform]
    qr[platform] = { phase: 'loading', qrImage: '', message: '正在获取二维码…', diagnostic: qr[platform].diagnostic }
    try {
      const result = await window.api.startQrLogin(platform)
      // 旧取码的成功/失败都不能回写新一轮界面（连点刷新竞态）
      if (generation !== qrGeneration[platform]) return
      if (result.status === 'error') {
        qr[platform] = { phase: 'error', qrImage: '', message: result.message, diagnostic: result.diagnostic ?? qr[platform].diagnostic }
        return
      }
      qr[platform] = {
        phase: 'waiting',
        qrImage: result.qrImage,
        diagnostic: result.diagnostic ?? qr[platform].diagnostic,
        message: notice
          ? `${notice}（已自动刷新二维码 ${qrAutoRefresh[platform]}/${QR_AUTO_REFRESH_MAX}，请重新扫码）`
          : autoRefresh
            ? `二维码已自动刷新（${qrAutoRefresh[platform]}/${QR_AUTO_REFRESH_MAX}），请重新扫码`
            : platform === 'qq' ? '用手机 QQ 扫码登录' : '用网易云音乐 App 扫码登录',
      }
      schedulePoll(platform, generation, true)
    } catch (err) {
      if (generation !== qrGeneration[platform]) return
      qr[platform] = {
        phase: 'error',
        qrImage: '',
        message: `二维码获取失败：${err instanceof Error ? err.message : String(err)}`,
        diagnostic: qr[platform].diagnostic,
      }
    }
  }

  async function pollOnce(platform: AuthPlatform, generation: number): Promise<void> {
    if (generation !== qrGeneration[platform]) return
    try {
      const result = await window.api.pollQrLogin(platform)
      if (generation !== qrGeneration[platform]) return
      if (result.state === 'success') {
        stopPolling(platform)
        qrAutoRefresh[platform] = 0
        qr[platform] = { phase: 'success', qrImage: qr[platform].qrImage, message: result.message, diagnostic: result.diagnostic ?? qr[platform].diagnostic }
        if (result.profile) profiles[platform] = result.profile
        hasCookie[platform] = true
        info.value = result.message + '，正在拉取你的歌单…'
        // 不 await load()：主进程成功回执带占位账号、真实资料后台
        // 刷新，load() 里的 authStatus 会等那条慢链（基础信息+VIP
        // 探针）走完才回，旧版 await 它让成功界面迟迟不上屏、歌单
        // 勾选也跟着拖。后台 load 到了再把昵称/会员状态刷上屏，
        // 与手机版「成功立即报、资料并行拉」同口径。
        void load()
        await openSyncPicker(platform)
        return
      }
      if (result.state === 'expired') {
        stopPolling(platform)
        if (qrAutoRefresh[platform] < QR_AUTO_REFRESH_MAX) {
          qrAutoRefresh[platform] += 1
          qr[platform] = { phase: 'loading', qrImage: '', diagnostic: result.diagnostic ?? qr[platform].diagnostic,
            message: `二维码已过期，正在自动刷新（${qrAutoRefresh[platform]}/${QR_AUTO_REFRESH_MAX}）…` }
          setTimeout(() => { if (generation === qrGeneration[platform]) void startQr(platform, true) }, 600)
        } else {
          qr[platform] = { phase: 'expired', qrImage: '', diagnostic: result.diagnostic ?? qr[platform].diagnostic,
            message: '二维码多次过期，请点刷新二维码重试' }
        }
        return
      }
      if (result.state === 'error') {
        // 授权已消费/换票失败时旧码已死（主进程已删会话）：与过期同
        // 策略自动刷新新码重扫（上限内），保留原错误原因；旧版停在
        // error 死局、只剩手动按钮，用户感知即「授权了不登录」。
        // 连错达上限才停下，保留手动刷新与粘贴 Cookie，避免无限刷码。
        stopPolling(platform)
        if (qrAutoRefresh[platform] < QR_AUTO_REFRESH_MAX) {
          qrAutoRefresh[platform] += 1
          qr[platform] = { phase: 'loading', qrImage: '', diagnostic: result.diagnostic ?? qr[platform].diagnostic,
            message: `${result.message}，正在刷新二维码…` }
          const notice = result.message
          setTimeout(() => { if (generation === qrGeneration[platform]) void startQr(platform, true, notice) }, 600)
        } else {
          qr[platform] = { phase: 'error', qrImage: '', message: result.message, diagnostic: result.diagnostic ?? qr[platform].diagnostic }
        }
        return
      }
      if (result.state === 'waiting' && result.message !== '等待扫码') {
        pollFailures[platform] += 1
        if (pollFailures[platform] >= 3) {
          qr[platform] = { phase: 'waiting', qrImage: qr[platform].qrImage, diagnostic: result.diagnostic ?? qr[platform].diagnostic,
            message: '网络有点抖，正在自动重试，二维码仍有效…' }
        }
        schedulePoll(platform, generation)
        return
      }
      pollFailures[platform] = 0
      qr[platform] = {
        phase: result.state,
        qrImage: qr[platform].qrImage,
        message: result.state === 'scanned' ? '已扫码，请在手机上确认登录' : result.message,
        diagnostic: result.diagnostic ?? qr[platform].diagnostic,
      }
      schedulePoll(platform, generation)
    } catch {
      if (generation !== qrGeneration[platform]) return
      pollFailures[platform] += 1
      if (pollFailures[platform] >= 3) {
        qr[platform] = { phase: qr[platform].phase === 'scanned' ? 'scanned' : 'waiting',
          qrImage: qr[platform].qrImage, diagnostic: qr[platform].diagnostic, message: '网络有点抖，正在自动重试，二维码仍有效…' }
      }
      schedulePoll(platform, generation)
    }
  }

  /* ===== 扫码同步勾选：拉列表 → 勾选 → 导入所选 ===== */
  const syncPicker = reactive<{
    platform: AuthPlatform | null
    loading: boolean
    importing: boolean
    items: SyncPlaylistSummary[]
    selected: string[]
    error: string
  }>({ platform: null, loading: false, importing: false, items: [], selected: [], error: '' })

  async function openSyncPicker(platform: AuthPlatform): Promise<void> {
    syncPicker.platform = platform
    syncPicker.loading = true
    syncPicker.importing = false
    syncPicker.items = []
    syncPicker.selected = []
    syncPicker.error = ''
    try {
      const r = await window.api.listSyncPlaylists(platform)
      if (syncPicker.platform !== platform) return
      if (r.status === 'ok') {
        syncPicker.items = r.playlists
        // 默认勾选未导入的；已导入的默认不勾（勾选=覆盖更新）
        syncPicker.selected = r.playlists.filter((p) => !p.alreadyImported).map((p) => p.id)
        info.value = `已拉取 ${r.playlists.length} 个歌单，勾选要导入的`
      } else {
        syncPicker.error = r.message
      }
    } catch (err) {
      syncPicker.error = `歌单列表拉取失败：${err instanceof Error ? err.message : String(err)}`
    } finally {
      if (syncPicker.platform === platform) syncPicker.loading = false
    }
  }
  function closeSyncPicker(): void {
    syncPicker.platform = null
    syncPicker.items = []
    syncPicker.selected = []
    syncPicker.error = ''
  }
  function toggleSyncItem(id: string): void {
    if (syncPicker.selected.includes(id)) {
      syncPicker.selected = syncPicker.selected.filter((x) => x !== id)
      return
    }
    if (syncPicker.selected.length >= SYNC_IMPORT_MAX) {
      info.value = `一次最多导入 ${SYNC_IMPORT_MAX} 个歌单，请先取消部分勾选`
      return
    }
    syncPicker.selected = [...syncPicker.selected, id]
  }
  function setSyncAll(on: boolean): void {
    syncPicker.selected = on ? syncPicker.items.slice(0, SYNC_IMPORT_MAX).map((p) => p.id) : []
    info.value = on && syncPicker.items.length > SYNC_IMPORT_MAX
      ? `已勾选前 ${SYNC_IMPORT_MAX} 个歌单，其余请分批导入`
      : ''
  }
  async function confirmSyncImport(): Promise<void> {
    const platform = syncPicker.platform
    if (!platform || syncPicker.importing || syncPicker.selected.length === 0) return
    syncPicker.importing = true
    syncPicker.error = ''
    try {
      const r = await window.api.importSyncPlaylists(platform, [...syncPicker.selected])
      if (r.status === 'ok') {
        await usePlaylistsStore().loadFromDb()
        info.value = `已导入 ${r.count} 个歌单：${r.names.join('、')}`
        closeSyncPicker()
      } else {
        syncPicker.error = r.message
      }
    } catch (err) {
      syncPicker.error = `导入失败：${err instanceof Error ? err.message : String(err)}`
    } finally {
      syncPicker.importing = false
    }
  }

  async function logout(platform: AuthPlatform): Promise<void> {
    stopQr(platform)
    try {
      applyStatus(await window.api.logout(platform))
      if (platform === 'qq') qqCookie.value = ''
      else neteaseCookie.value = ''
      qr[platform] = freshCard()
      info.value = platform === 'qq' ? '已退出 QQ 音乐登录' : '已退出网易云登录'
    } catch (err) {
      error.value = `退出登录失败：${err instanceof Error ? err.message : String(err)}`
    }
  }

  return {
    open,
    loading,
    saving,
    error,
    info,
    qqCookie,
    neteaseCookie,
    pasteOpen,
    profiles,
    hasCookie,
    qr,
    openPanel,
    closePanel,
    togglePanel,
    load,
    save,
    startQr,
    stopQr,
    logout,
    syncPicker,
    openSyncPicker,
    closeSyncPicker,
    toggleSyncItem,
    setSyncAll,
    confirmSyncImport,
  }
})
