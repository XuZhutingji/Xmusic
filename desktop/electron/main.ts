import { app, BrowserWindow, dialog, ipcMain, screen, shell } from 'electron'
import { join } from 'node:path'
import { existsSync } from 'node:fs'
import {
  IPC_CHANNELS,
  type AccountProfile,
  type AppInfo,
  type AppSettings,
  type AuthPlatform,
  type AuthStatus,
  type ImportResult,
  type SyncImportResult,
  type SyncListResult,
  type Playlist,
  type QrPollResult,
  type QrStartResult,
  type ResolveAudioResult,
  type LyricsResult,
  type SearchResult,
  type SearchSong,
  type DailyResult,
  type LocalImportResult,
  type DesktopLyricsPayload,
  type Track,
  type WallpaperCommand,
  type WallpaperProtoPayload,
} from '../src/shared/ipc'
import { openDefaultDb } from './db'
import { ImportService } from './importService'
import { AudioProxy } from './audioProxy'
import { AudioService } from './audioService'
import { aggregateSearch } from './services/musicSource'
import { getLyricsForTrack } from './services/lyrics'
import { fetchNeteaseDaily, fetchQqDaily } from './services/daily'
import { fetchUserPlaylistById, listUserPlaylists } from './services/syncPlaylists'
import { scanLocalFolder } from './services/localMusic'
import { fetchCoverImageDataUrl } from './services/coverImage'
import { scanWallpaperLibrary } from './services/wallpaperLibrary'
import {
  bundledSeparationModelPath, cancelSeparationModelDownload,
  ensureSeparationModel, separationCacheGet, separationCachePut,
  separationModelStatus,
} from './services/separation'
import {
  fetchAccountProfile,
  pollQrLogin,
  startQrLogin,
  type QrSession,
} from './services/qrLogin'

// 0.5.0 更名 Xmusic：app 名与窗口标题换新，但用户数据绝不能丢。
// Electron 的 userData 默认随 app 名走（%APPDATA%/<appName>），若直接改名，
// 旧版歌单/设置/会员 Cookie 所在的 %APPDATA%/PulsePlayer 就成了孤儿目录。
// 故在单实例锁与任何 getPath('userData') 之前显式固定：旧目录存在（含旧库）
// 就继续用旧目录；全新安装才用 %APPDATA%/Xmusic。数据库文件名 pulse-player.db
// 是内部名，保持不动，避免迁移风险。
app.setName('Xmusic')
{
  const appData = app.getPath('appData')
  const legacyUserData = join(appData, 'PulsePlayer')
  const legacyDb = join(legacyUserData, 'pulse-player.db')
  app.setPath(
    'userData',
    existsSync(legacyDb) || existsSync(legacyUserData)
      ? legacyUserData
      : join(appData, 'Xmusic'),
  )
}

// 单实例锁（任务 P1：托盘常驻的前置）——NSIS 安装后二次双击只聚焦已有窗口
const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows().find((w) => w !== desktopLyricsWindow && w !== wallpaperWindow && w !== wallpaperProtoWindow) ?? BrowserWindow.getAllWindows()[0]
    if (win) {
      if (win.isMinimized()) win.restore()
      win.focus()
    }
  })

  let mainWindow: BrowserWindow | null = null
  let desktopLyricsWindow: BrowserWindow | null = null
  let wallpaperWindow: BrowserWindow | null = null
  let wallpaperProtoWindow: BrowserWindow | null = null
  let desktopLyricsLocked = false
  let lastDesktopPayload: DesktopLyricsPayload | null = null
  let importService: ImportService | null = null
  let audioService: AudioService | null = null
  let audioProxy: AudioProxy | null = null
  /** 渲染层声明分离双轨 precise 定时器在跑；窗口放行与扫码/壁纸放行取并集 */
  let rendererPreciseWork = false

  function createWindow(): void {
    mainWindow = new BrowserWindow({
      width: 1280,
      height: 800,
      minWidth: 1024,
      minHeight: 640,
      show: false,
      backgroundColor: '#0a0e14',
      title: 'Xmusic',
      autoHideMenuBar: true,
      webPreferences: {
        preload: join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        // Electron 20+ 默认 sandbox: true。sandboxed preload 只能 require electron 等少数内置模块，
        // 我们这里要 require ../src/shared/ipc 的通道常量，沙箱下会整段 preload 抛异常 →
        // contextBridge 不执行 → 渲染层 window.api 为 undefined（「IPC 调用失败」）。
        // 故显式关闭 sandbox；安全面由 contextIsolation + 无 nodeIntegration + 仅加载本地 file:// 页面保证。
        sandbox: false,
        // 3.14 R4 资源占用：默认恢复后台节流（隐藏/最小化时 Chromium 自动降频
        // 计时器与 rAF，省 CPU/GPU/电量）。少数确有后台精确节奏的场景
        // （壁纸样机/壁纸窗/桌面歌词可见时主窗被最小化仍要推歌词与频谱、
        // 扫码轮询进行中）由 syncMainBackgroundThrottling() 动态放开。
        backgroundThrottling: true,
      },
    })

    mainWindow.once('ready-to-show', () => {
      mainWindow?.show()
    })

    // 应用内不导航到外部站点，外链一律交给系统浏览器
    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
      void shell.openExternal(url)
      return { action: 'deny' }
    })

    mainWindow.on('closed', () => {
      mainWindow = null
      // 主窗关闭即退出：样机窗若还开着会变孤儿窗，先一起收掉
      if (wallpaperProtoWindow && !wallpaperProtoWindow.isDestroyed()) {
        wallpaperProtoWindow.destroy()
        wallpaperProtoWindow = null
      }
    })

    if (process.env.VITE_DEV_SERVER_URL) {
      // 开发：加载 Vite dev server，支持热更新
      void mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL)
    } else {
      // 生产：加载 vite build 产物（file:// 协议，base: './' 保证相对路径可用）
      void mainWindow.loadFile(join(__dirname, '../../dist/index.html'))
    }
  }

  // IPC：应用运行信息
  ipcMain.handle(IPC_CHANNELS.APP_GET_INFO, (): AppInfo => ({
    version: app.getVersion(),
    electron: process.versions.electron,
    node: process.versions.node,
    chrome: process.versions.chrome,
    userDataPath: app.getPath('userData'),
  }))

  app.whenReady().then(async () => {
    // SQLite 初始化：数据库文件固定在 userData 目录（打包后绝不写相对路径）
    const db = openDefaultDb(app.getPath('userData'))
    importService = new ImportService(db)

    // 本地音频代理：127.0.0.1 随机端口，只放行 resolveAudio 登记过的上游域名
    audioProxy = new AudioProxy()
    await audioProxy.start()
    audioService = new AudioService(audioProxy, db)

    // IPC：解析歌曲可播放地址（QQ vkey / 网易云 song/url → 本地代理直链）
    ipcMain.handle(IPC_CHANNELS.PLAYER_RESOLVE_AUDIO, (_event, trackId: string): Promise<ResolveAudioResult> =>
      audioService!.resolve(trackId),
    )

    // IPC：歌词（原平台优先，无则聚合匹配同版原曲；无歌词返回空数组）
    ipcMain.handle(IPC_CHANNELS.PLAYER_LYRICS, async (_event, trackId: string): Promise<LyricsResult> => {
      try {
        const lines = await getLyricsForTrack(db.getTrack(String(trackId ?? '')), {
          qqCookie: db.getSetting('qq_cookie').trim(),
          neteaseCookie: db.getSetting('netease_cookie').trim(),
        })
        return { status: 'ok', lines }
      } catch {
        return { status: 'ok', lines: [] }
      }
    })

    // IPC：封面取图（主进程取 QQ/网易云图床回 data URL，渲染层画布取色）
    ipcMain.handle(IPC_CHANNELS.COVER_FETCH_IMAGE, (_e, url: string): Promise<string> =>
      fetchCoverImageDataUrl(String(url ?? '')),
    )

    // IPC：歌单列表（启动加载 + 导入后刷新）
    ipcMain.handle(IPC_CHANNELS.PLAYLISTS_LIST, (): Playlist[] => importService!.listPlaylists())
    ipcMain.handle(IPC_CHANNELS.PLAYLIST_CREATE, (_e, name: string, fixedId?: string) =>
      db.createPlaylist(String(name || '新建歌单').slice(0, 60), fixedId === 'local:library' ? fixedId : undefined))
    ipcMain.handle(IPC_CHANNELS.PLAYLIST_RENAME, (_e, id: string, name: string) => db.renamePlaylist(id, String(name).slice(0, 60)))
    ipcMain.handle(IPC_CHANNELS.PLAYLIST_DELETE, (_e, id: string) => db.deletePlaylist(id))
    ipcMain.handle(IPC_CHANNELS.PLAYLIST_ADD_TRACK, (_e, playlistId: string, track: Track) => db.addTrackToPlaylist(playlistId, track))
    ipcMain.handle(IPC_CHANNELS.PLAYLIST_REMOVE_TRACK, (_e, playlistId: string, trackId: string) => db.removeTrackFromPlaylist(playlistId, trackId))
    const bundledModelPath = bundledSeparationModelPath(
      app.isPackaged,
      process.resourcesPath,
      app.getAppPath(),
    )
    ipcMain.handle(
      IPC_CHANNELS.SEPARATION_MODEL_STATUS,
      () => separationModelStatus(app.getPath('userData'), bundledModelPath),
    )
    ipcMain.handle(IPC_CHANNELS.SEPARATION_MODEL_ENSURE, async (event) => {
      const result = await ensureSeparationModel(
        app.getPath('userData'),
        bundledModelPath,
        (received, total) => {
          event.sender.send(IPC_CHANNELS.SEPARATION_MODEL_PROGRESS, { received, total })
        },
      )
      return {
        ok: result.ok,
        message: result.message,
        modelUrl: result.ok && result.path && audioProxy
          ? audioProxy.registerLocalFile(result.path)
          : '',
      }
    })
    ipcMain.handle(IPC_CHANNELS.SEPARATION_MODEL_CANCEL, () => cancelSeparationModelDownload())
    ipcMain.handle(IPC_CHANNELS.SEPARATION_CACHE_GET, (_e, trackId: string) => separationCacheGet(app.getPath('userData'), trackId))
    ipcMain.handle(IPC_CHANNELS.SEPARATION_CACHE_PUT, (_e, trackId: string, vocals: ArrayBuffer, instrumental: ArrayBuffer) =>
      separationCachePut(app.getPath('userData'), trackId, vocals, instrumental))

    // IPC：多源聚合搜索（musicdl 思路：一处输入，多音源找歌）
    ipcMain.handle(IPC_CHANNELS.SEARCH_SONGS, async (event, keyword: string): Promise<SearchResult> => {
      const kw = String(keyword ?? '').trim()
      if (!kw) return { status: 'error', message: '请输入歌名或歌手' }
      try {
        const songs = await aggregateSearch(kw, 15, {
          neteaseCookie: db.getSetting('netease_cookie').trim(),
          qqCookie: db.getSetting('qq_cookie').trim(),
          // 增量出结果：原唱筛出先推给渲染层，不等直链验证跑完
          onPartial: (partial) => {
            if (!event.sender.isDestroyed()) {
              event.sender.send(IPC_CHANNELS.SEARCH_PARTIAL, { keyword: kw, songs: partial })
            }
          },
        })
        if (songs.length === 0) return { status: 'error', message: `QQ 与网易云都没有搜到「${kw}」的可播原版` }
        return { status: 'ok', songs }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        console.error('[SEARCH_SONGS] 失败：', err)
        return { status: 'error', message: `搜索失败：${msg}` }
      }
    })

    // IPC：搜索结果入库（勾选曲目落成一个歌单，可直接播放）
    ipcMain.handle(IPC_CHANNELS.SEARCH_IMPORT, (_event, name: string, songs: SearchSong[]): ImportResult => {
      try {
        const list = Array.isArray(songs) ? songs : []
        if (list.length === 0) return { status: 'error', code: 'EMPTY', message: '没有勾选任何歌曲' }
        const nowId = `search:${Date.now()}`
        const playlist: Playlist = {
          id: nowId,
          platform: 'local',
          name: String(name || '搜索入库').slice(0, 60),
          coverUrl: String(list.find((s) => s.coverUrl)?.coverUrl || ''),
          tracks: list.map((s) => ({
            id: String(s.id),
            title: String(s.title || '未知歌曲'),
            artist: String(s.artist || ''),
            album: String(s.album || ''),
            durationMs: Math.round((Number(s.durationSec) || 0) * 1000),
            coverUrl: String(s.coverUrl || ''),
            audioUrl: null,
          })),
        }
        const result = importService!.confirmImport(playlist)
        if (result.status === 'ok') audioService?.prewarm(result.playlist.tracks.map((t) => t.id))
        return result
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        console.error('[SEARCH_IMPORT] 失败：', err)
        return { status: 'error', code: 'UNKNOWN', message: `入库失败：${msg}` }
      }
    })

    // IPC：渲染层声明后台精确工作（目前是分离双轨 250ms 同步）。
    // active=false 只是撤下渲染层这份放行，不误伤壁纸/桌面歌词/扫码已有判定。
    ipcMain.handle(IPC_CHANNELS.PRECISE_WORK_SET, (_event, active: boolean): void => {
      rendererPreciseWork = Boolean(active)
      syncMainBackgroundThrottling()
    })

    // IPC：会员 Cookie 读写（配了会员账号，VIP 曲才能拿原版直链）
    ipcMain.handle(IPC_CHANNELS.SETTINGS_GET, (): AppSettings => ({
      qqCookie: db.getSetting('qq_cookie') ?? '',
      neteaseCookie: db.getSetting('netease_cookie') ?? '',
    }))

    ipcMain.handle(IPC_CHANNELS.SETTINGS_SET, (_event, settings: AppSettings): AppSettings => {
      const qq = String(settings?.qqCookie ?? '').trim()
      const ne = String(settings?.neteaseCookie ?? '').trim()
      // Cookie 变更后旧账号信息作废，下次查状态时重新验证
      if (qq !== db.getSetting('qq_cookie')) db.setSetting('qq_account', '')
      if (ne !== db.getSetting('netease_cookie')) db.setSetting('netease_account', '')
      db.setSetting('qq_cookie', qq)
      db.setSetting('netease_cookie', ne)
      return { qqCookie: qq, neteaseCookie: ne }
    })

    // IPC：扫码登录本人账号（0.6.0，替代粘贴 Cookie；粘贴入口保留备选）
    const qrSessions = new Map<AuthPlatform, QrSession>()
    // ===== 3.14 R4：主窗后台节流动态开关 =====
    // 默认允许节流；仅在「确有后台精确节奏任务」时临时关闭：
    // - 壁纸样机/壁纸窗/桌面歌词窗可见：主窗常被最小化，但需按 70~120ms 推歌词/频谱；
    // - 扫码轮询会话在飞：渲染层 setTimeout 轮询，隐藏时被压到分钟级会扫不到。
    // 任务结束（窗关/会话清）立即恢复节流，不再全局常开。
    function syncMainBackgroundThrottling(): void {
      if (!mainWindow || mainWindow.isDestroyed()) return
      const visible = (win: BrowserWindow | null): boolean =>
        Boolean(win && !win.isDestroyed() && win.isVisible() && !win.isMinimized())
      const preciseWork =
        visible(wallpaperProtoWindow) ||
        visible(wallpaperWindow) ||
        visible(desktopLyricsWindow) ||
        qrSessions.size > 0 ||
        rendererPreciseWork
      try {
        mainWindow.webContents.setBackgroundThrottling(!preciseWork)
      } catch {
        // 窗口销毁瞬态：忽略
      }
    }
    // 取码序号：连点刷新/自动刷新与手动刷新重叠时，先发后到的旧取码
    // 绝不能覆盖新会话——否则界面显示新码、主进程轮询旧码，用户扫
    // 新码授权后轮询永远等不到，表现为「手机授权后没反应」
    const qrStartSeq: Record<AuthPlatform, number> = { qq: 0, netease: 0 }
    // 同一会话的并发轮询共享同一结果：授权 code 是一次性的，两路
    // 轮询同时换票必有一路失败并删会话/报 error 把成功盖掉
    const qrPollInFlight = new Map<AuthPlatform, { session: QrSession; promise: Promise<QrPollResult> }>()
    // 扫码成功后账号资料/VIP 判定后台刷新（不阻塞成功回执，见下）
    const profileRefreshInFlight = new Map<AuthPlatform, Promise<void>>()
    const cookieKey = (p: AuthPlatform) => (p === 'qq' ? 'qq_cookie' : 'netease_cookie')
    // 扫码刚换到的凭据必然有效；验证接口抖动时用占位账号呈现已登录，
    // 而不是回落到扫码区让用户以为「授权了不登录」。authStatus 见占位名会重验。
    const PLACEHOLDER_NICK: Record<AuthPlatform, string> = { qq: 'QQ 音乐账号', netease: '网易云账号' }
    const accountKey = (p: AuthPlatform) => (p === 'qq' ? 'qq_account' : 'netease_account')
    /** 会员状态重验的节流时间戳（内存即可，重启后允许立即重验一次） */
    const profileCheckAttemptAt = new Map<AuthPlatform, number>()

    function readStoredProfile(platform: AuthPlatform): AccountProfile | null {
      try {
        const raw = db.getSetting(accountKey(platform))
        if (!raw) return null
        const parsed = JSON.parse(raw) as AccountProfile
        return parsed?.nickname ? parsed : null
      } catch {
        return null
      }
    }

    /**
     * 后台拉账号资料并落盘（扫码成功专用）：fetchAccountProfile 对 QQ
     * 是基础信息 + 最多两路 VIP 探针串行、单请求超时 20–30s，慢网络
     * 下可达一分钟以上。旧版在轮询成功回执前 await 它，手机已授权、
     * 凭据已换到，界面却长时间停在「等待扫码/已扫码」零反馈——真机
     * 即「手机授权后没反应」，用户关面板还会把会话取消掉。手机版
     * sync.ts 是成功立即落盘报成功、资料并行后台拉，桌面照此口径：
     * 先回占位账号报成功，资料到了再更新缓存（authStatus 见占位名
     * 也会重验兜底）。
     */
    // 刷新进行中又扫码换了新凭据时排队的最新 Cookie（旧版直接 return，
    // 新凭据的资料永远不刷新，占位账号/非会员误报一直挂着）
    const profileRefreshPending = new Map<AuthPlatform, string>()
    function refreshProfileInBackground(platform: AuthPlatform, cookie: string): void {
      if (profileRefreshInFlight.has(platform)) {
        profileRefreshPending.set(platform, cookie)
        return
      }
      let promise: Promise<void>
      promise = (async () => {
        let current = cookie
        for (;;) {
          const verified = await fetchAccountProfile(platform, current).catch(() => null)
          // 期间用户已退出/换了凭据：旧验证结果不能覆盖新状态
          if (verified && db.getSetting(cookieKey(platform)) === current) {
            db.setSetting(accountKey(platform), JSON.stringify(verified))
          }
          const pending = profileRefreshPending.get(platform)
          profileRefreshPending.delete(platform)
          // 排队的新凭据仍是当前登录态才补刷一轮；authStatus 等的是
          // 这个 promise，补刷包含在内，不会读到半路的占位账号就走
          if (!pending || pending === current || db.getSetting(cookieKey(platform)) !== pending) break
          current = pending
        }
      })().finally(() => {
        if (profileRefreshInFlight.get(platform) === promise) profileRefreshInFlight.delete(platform)
      })
      profileRefreshInFlight.set(platform, promise)
    }

    async function authStatus(): Promise<AuthStatus> {
      const status: AuthStatus = {
        qq: readStoredProfile('qq'),
        netease: readStoredProfile('netease'),
        qqHasCookie: Boolean(db.getSetting('qq_cookie').trim()),
        neteaseHasCookie: Boolean(db.getSetting('netease_cookie').trim()),
      }
      // 有 Cookie 没账号信息（粘贴的/旧版本留下的），或扫码成功时
      // 验证接口抖动留下的占位账号：现验证一次并缓存。
      // 会员状态核实超过 12 小时（或旧缓存没记录核实时间）也重验：
      // 2026-12-12 真机反馈真会员显示非会员，正是判错结果被缓存
      // 永久沿用；重验失败保留旧缓存，10 分钟内不重复打接口。
      for (const platform of ['qq', 'netease'] as AuthPlatform[]) {
        const placeholder = status[platform]?.nickname === PLACEHOLDER_NICK[platform]
        const vipStale =
          Boolean(status[platform]) &&
          Date.now() - (status[platform]?.vipCheckedAt ?? 0) > 12 * 60 * 60 * 1000 &&
          Date.now() - (profileCheckAttemptAt.get(platform) ?? 0) > 10 * 60 * 1000
        if ((!status[platform] || placeholder || vipStale) && db.getSetting(cookieKey(platform)).trim()) {
          // 扫码成功后的后台刷新正在跑：等它落盘再读，别再串行打一遍
          // 基础信息+VIP 探针（旧版成功后渲染层 load() 会把整条慢链
          // 再走一遍，界面长时间没反应）
          const refreshing = profileRefreshInFlight.get(platform)
          if (refreshing) {
            await refreshing.catch(() => undefined)
            status[platform] = readStoredProfile(platform) ?? status[platform]
            continue
          }
          profileCheckAttemptAt.set(platform, Date.now())
          const profile = await fetchAccountProfile(platform, db.getSetting(cookieKey(platform)).trim())
          if (profile) {
            status[platform] = profile
            db.setSetting(accountKey(platform), JSON.stringify(profile))
          }
        }
      }
      return status
    }

    ipcMain.handle(
      IPC_CHANNELS.AUTH_QR_START,
      async (_event, platform: AuthPlatform): Promise<QrStartResult> => {
        const seq = ++qrStartSeq[platform]
        // 兜底清旧会话：即使渲染层漏发 cancel，新取码开始时也不保留旧
        // 连接/旧落盘窗口；在飞轮询靠会话身份比对自然作废。
        qrSessions.delete(platform)
        syncMainBackgroundThrottling()
        try {
          const { session, qrImage, diagnostic } = await startQrLogin(platform)
          // 期间又取了新码/已取消：旧码作废，绝不覆盖当前会话
          // （渲染层 generation 守卫也会忽略这张旧图）
          if (seq !== qrStartSeq[platform]) {
            return { status: 'error', message: '二维码已刷新，请扫最新一张' }
          }
          qrSessions.set(platform, session)
          syncMainBackgroundThrottling()
          return { status: 'ok', qrImage, diagnostic }
        } catch (err) {
          return { status: 'error', message: err instanceof Error ? err.message : '二维码获取失败，请重试' }
        }
      },
    )

    ipcMain.handle(
      IPC_CHANNELS.AUTH_QR_POLL,
      async (_event, platform: AuthPlatform): Promise<QrPollResult> => {
        const session = qrSessions.get(platform)
        if (!session) return { state: 'expired', message: '二维码已过期，点刷新重新获取' }
        // 同一会话已有轮询在飞：共享同一结果，不再并发打第二路
        // （授权 code 一次性，两路换票必有一路失败盖掉成功）
        const inFlight = qrPollInFlight.get(platform)
        if (inFlight?.session === session) return inFlight.promise
        const promise = (async (): Promise<QrPollResult> => {
          // 本地只做防泄漏上限，过期以服务端为准（QQ 65 / 网易云 800）：
          // 旧版 3 分钟硬过期在轮询前判死，用户扫码后慢确认、或换票
          // 链路慢时，授权已完成却被本地提前删会话——「授权了不登录」。
          if (Date.now() - session.createdAt > 10 * 60 * 1000) {
            if (qrSessions.get(platform) === session) qrSessions.delete(platform)
            syncMainBackgroundThrottling()
            return { state: 'expired', message: '二维码已过期，点刷新重新获取' }
          }
          const outcome = await pollQrLogin(session)
          // 轮询/换票是长异步（可达数十秒）：期间用户点了刷新/取消，
          // 会话已被新码替换或清掉。旧会话结果绝不能删新会话、更不能
          // 在用户取消后把旧授权的 Cookie 落盘——只认当前会话的结果
          if (qrSessions.get(platform) !== session) {
            return { state: 'waiting', message: '等待扫码', diagnostic: outcome.diagnostic }
          }
          if (outcome.state === 'success' && !outcome.cookie) {
            // 防御假成功：poller 异常返回 success 但凭据为空时，保留会话
            // 供下一次轮询/重试，渲染层不能打开同步面板。
            return {
              state: 'error',
              message: '登录成功但未拿到凭据，请重试或点刷新二维码',
              diagnostic: outcome.diagnostic,
            }
          }
          if (outcome.state === 'success' && outcome.cookie) {
            qrSessions.delete(platform)
            syncMainBackgroundThrottling()
            db.setSetting(cookieKey(platform), outcome.cookie)
            // 成功立即回执、资料后台刷新（见 refreshProfileInBackground）：
            // 旧版在这里 await 基础信息+VIP 探针串行慢链，手机授权后
            // 界面长时间零反馈——「授权后没反应」的根因。先落占位账号
            // 呈现已登录，真实昵称/会员状态到了再更新缓存。
            const uin = /(?:^|;\s*)(?:p_)?uin=o?(\d{5,12})/.exec(outcome.cookie)?.[1]
            const profile: AccountProfile = {
              platform,
              nickname: PLACEHOLDER_NICK[platform],
              avatarUrl: platform === 'qq' && uin ? `https://q1.qlogo.cn/g?b=qq&nk=${uin}&s=100` : '',
              isVip: false,
              vipLabel: '',
            }
            db.setSetting(accountKey(platform), JSON.stringify(profile))
            refreshProfileInBackground(platform, outcome.cookie)
            return {
              state: 'success',
              message: '登录成功',
              profile,
              diagnostic: outcome.diagnostic,
            }
          }
          if (outcome.state === 'expired' || outcome.state === 'error') {
            qrSessions.delete(platform)
            syncMainBackgroundThrottling()
          }
          return { state: outcome.state, message: outcome.message, diagnostic: outcome.diagnostic }
        })()
        qrPollInFlight.set(platform, { session, promise })
        try {
          return await promise
        } finally {
          if (qrPollInFlight.get(platform)?.promise === promise) qrPollInFlight.delete(platform)
        }
      },
    )

    ipcMain.handle(IPC_CHANNELS.AUTH_QR_CANCEL, (_event, platform: AuthPlatform): void => {
      qrStartSeq[platform] += 1
      qrSessions.delete(platform)
      syncMainBackgroundThrottling()
    })

    ipcMain.handle(IPC_CHANNELS.AUTH_STATUS, (): Promise<AuthStatus> => authStatus())

    ipcMain.handle(IPC_CHANNELS.AUTH_LOGOUT, (_event, platform: AuthPlatform): Promise<AuthStatus> => {
      qrStartSeq[platform] += 1
      qrSessions.delete(platform)
      syncMainBackgroundThrottling()
      profileRefreshPending.delete(platform)
      db.setSetting(cookieKey(platform), '')
      db.setSetting(accountKey(platform), '')
      return authStatus()
    })


    // IPC：扫码同步歌单两段式——先拉本人歌单摘要列表供勾选（只拉元数据，
    // 不全量拉曲目），用户勾选确认后才按 id 拉完整曲目入库。
    // 链接导入底层（fetchQqPlaylist/fetchNeteasePlaylist）保留复用，UI 不再暴露。
    ipcMain.handle(IPC_CHANNELS.AUTH_SYNC_LIST, async (_e, platform: AuthPlatform): Promise<SyncListResult> => {
      try {
        const cookie = db.getSetting(cookieKey(platform)).trim()
        const summaries = await listUserPlaylists(platform, cookie)
        const existing = new Set(importService!.listPlaylists().map((p) => p.id))
        return {
          status: 'ok',
          playlists: summaries.map((pl) => ({
            id: pl.id, platform, name: pl.name, coverUrl: pl.coverUrl,
            trackCount: pl.trackCount, alreadyImported: existing.has(pl.id),
            kind: pl.kind, isPrivate: pl.isPrivate,
          })),
        }
      } catch (err) { return { status: 'error', message: err instanceof Error ? err.message : String(err) } }
    })
    ipcMain.handle(
      IPC_CHANNELS.AUTH_SYNC_IMPORT,
      async (_e, platform: AuthPlatform, ids: string[]): Promise<SyncImportResult> => {
        try {
          const wanted = [...new Set((Array.isArray(ids) ? ids : []).filter((x) => typeof x === 'string'))].slice(0, 50)
          if (!wanted.length) return { status: 'error', message: '没有勾选任何歌单' }
          const cookie = db.getSetting(cookieKey(platform)).trim()
          if (!cookie) return { status: 'error', message: '未登录，请先扫码' }
          let count = 0; const names: string[] = []; const failed: string[] = []
          for (const id of wanted) {
            try {
              const pl = await fetchUserPlaylistById(platform, cookie, id)
              const r = importService!.confirmImport(pl)
              if (r.status === 'ok') { count++; names.push(pl.name); audioService?.prewarm(pl.tracks.map((t) => t.id)) }
              else failed.push(pl.name)
            } catch { failed.push(id) }
          }
          if (!count) return { status: 'error', message: '勾选的歌单未能导入，请重新同步列表后再试' }
          if (failed.length) console.log(`[sync-import] platform=${platform} ok=${count} failed=${failed.length}`)
          return { status: 'ok', count, names }
        } catch (err) { return { status: 'error', message: err instanceof Error ? err.message : String(err) } }
      },
    )
    // IPC：每日推荐（0.7.0，登录后拉取入库为特殊歌单；未登录明确提示扫码）
    ipcMain.handle(
      IPC_CHANNELS.DAILY_FETCH,
      async (_event, platform: AuthPlatform): Promise<DailyResult> => {
        const cookie = db.getSetting(platform === 'qq' ? 'qq_cookie' : 'netease_cookie').trim()
        if (!cookie) {
          return {
            status: 'error',
            code: 'LOGIN_REQUIRED',
            message:
              platform === 'qq'
                ? 'QQ 每日 30 首需要先扫码登录 QQ 音乐（点「会员」）'
                : '网易云每日推荐需要先扫码登录网易云（点「会员」）',
          }
        }
        try {
          const playlist = platform === 'qq' ? await fetchQqDaily(cookie) : await fetchNeteaseDaily(cookie)
          const result = importService!.confirmImport(playlist)
          if (result.status === 'ok') {
            audioService?.prewarm(result.playlist.tracks.map((t) => t.id))
            return { status: 'ok', playlist: result.playlist }
          }
          return { status: 'error', code: 'UNKNOWN', message: result.message }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err)
          console.error('[DAILY_FETCH] 失败：', err)
          return { status: 'error', code: 'NETWORK', message: `每日推荐拉取失败：${msg}` }
        }
      },
    )

    // IPC：本地音乐导入（选文件夹扫描入库；取消不报错打扰）
    ipcMain.handle(IPC_CHANNELS.LOCAL_IMPORT_FOLDER, async (): Promise<LocalImportResult> => {
      const picked = await dialog.showOpenDialog(mainWindow!, {
        title: '选择本地音乐文件夹',
        properties: ['openDirectory'],
      })
      const root = picked.filePaths[0]
      if (picked.canceled || !root) {
        return { status: 'error', code: 'CANCELLED', message: '已取消选择' }
      }
      try {
        const { playlist, skipped } = await scanLocalFolder(root)
        if (playlist.tracks.length === 0) {
          return {
            status: 'error',
            code: 'EMPTY',
            message: '该文件夹里没有找到 mp3/flac/m4a/wav/ogg 等音频文件',
          }
        }
        const result = importService!.confirmImport(playlist)
        if (result.status !== 'ok') {
          return { status: 'error', code: 'UNKNOWN', message: result.message }
        }
        return { status: 'ok', playlist: result.playlist, skipped }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        console.error('[LOCAL_IMPORT] 失败：', err)
        return { status: 'error', code: 'UNKNOWN', message: `本地导入失败：${msg}` }
      }
    })

    // IPC：桌面歌词置顶小窗（0.7.0）：透明、无边框、置顶、可拖动、锁定穿透
    function createDesktopLyricsWindow(): BrowserWindow {
      const area = screen.getPrimaryDisplay().workArea
      const win = new BrowserWindow({
        width: 720,
        height: 132,
        x: Math.round(area.x + (area.width - 720) / 2),
        y: area.y + area.height - 180,
        frame: false,
        transparent: true,
        alwaysOnTop: true,
        skipTaskbar: true,
        resizable: false,
        hasShadow: false,
        webPreferences: {
          preload: join(__dirname, 'preload.js'),
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: false,
          backgroundThrottling: true,
        },
      })
      win.setAlwaysOnTop(true, 'screen-saver')
      win.on('show', syncMainBackgroundThrottling)
      win.on('hide', syncMainBackgroundThrottling)
      win.on('minimize', syncMainBackgroundThrottling)
      win.on('restore', syncMainBackgroundThrottling)
      win.on('closed', () => {
        desktopLyricsWindow = null
        syncMainBackgroundThrottling()
      })
      const sendLast = () => {
        if (lastDesktopPayload && !win.isDestroyed()) {
          win.webContents.send(IPC_CHANNELS.DESKTOP_LYRICS_DATA, {
            ...lastDesktopPayload,
            locked: desktopLyricsLocked,
          })
        }
      }
      win.webContents.once('did-finish-load', sendLast)
      if (process.env.VITE_DEV_SERVER_URL) {
        void win.loadURL(`${process.env.VITE_DEV_SERVER_URL}#desktop-lyrics`)
      } else {
        void win.loadFile(join(__dirname, '../../dist/index.html'), { hash: 'desktop-lyrics' })
      }
      return win
    }

    ipcMain.handle(IPC_CHANNELS.DESKTOP_LYRICS_TOGGLE, (): boolean => {
      if (desktopLyricsWindow && !desktopLyricsWindow.isDestroyed()) {
        desktopLyricsWindow.close()
        desktopLyricsWindow = null
        syncMainBackgroundThrottling()
        return false
      }
      desktopLyricsWindow = createDesktopLyricsWindow()
      syncMainBackgroundThrottling()
      return true
    })

    ipcMain.handle(IPC_CHANNELS.DESKTOP_LYRICS_LOCK, (_event, locked: boolean): boolean => {
      desktopLyricsLocked = Boolean(locked)
      if (desktopLyricsWindow && !desktopLyricsWindow.isDestroyed()) {
        desktopLyricsWindow.setIgnoreMouseEvents(desktopLyricsLocked, { forward: true })
        if (lastDesktopPayload) {
          desktopLyricsWindow.webContents.send(IPC_CHANNELS.DESKTOP_LYRICS_DATA, {
            ...lastDesktopPayload,
            locked: desktopLyricsLocked,
          })
        }
      }
      return desktopLyricsLocked
    })

    ipcMain.handle(IPC_CHANNELS.DESKTOP_LYRICS_PUSH, (_event, payload: DesktopLyricsPayload): void => {
      lastDesktopPayload = payload
      if (desktopLyricsWindow && !desktopLyricsWindow.isDestroyed()) {
        desktopLyricsWindow.webContents.send(IPC_CHANNELS.DESKTOP_LYRICS_DATA, {
          ...payload,
          locked: desktopLyricsLocked,
        })
      }
      if (wallpaperWindow && !wallpaperWindow.isDestroyed()) {
        wallpaperWindow.webContents.send(IPC_CHANNELS.DESKTOP_LYRICS_DATA, payload)
      }
    })

    // IPC：壁纸画布（1.1.0）透明无边框全屏窗贴桌面。
    // 近似说明：Electron 无法真正嵌入 Windows 桌面图标层（WorkerW），
    // 故用透明全屏窗 + 不置顶 + 可鼠标穿透模拟；桌面图标不会透出，
    // 与 Wallpaper Engine 的真壁纸层有差异，UI 文案已如实说明。
    ipcMain.handle(
      IPC_CHANNELS.WALLPAPER_WINDOW_SET,
      (_event, enabled: boolean, clickThrough: boolean): boolean => {
        if (!enabled) {
          wallpaperWindow?.close()
          wallpaperWindow = null
          mainWindow?.show()
          mainWindow?.focus()
          syncMainBackgroundThrottling()
          return false
        }
        if (!wallpaperWindow || wallpaperWindow.isDestroyed()) {
          const bounds = screen.getPrimaryDisplay().bounds
          wallpaperWindow = new BrowserWindow({
            ...bounds,
            frame: false,
            transparent: true,
            alwaysOnTop: false,
            skipTaskbar: true,
            resizable: false,
            movable: false,
            hasShadow: false,
            focusable: true,
            webPreferences: {
              preload: join(__dirname, 'preload.js'),
              contextIsolation: true,
              nodeIntegration: false,
              sandbox: false,
              backgroundThrottling: true,
            },
          })
          wallpaperWindow.on('show', syncMainBackgroundThrottling)
          wallpaperWindow.on('hide', syncMainBackgroundThrottling)
          wallpaperWindow.on('minimize', syncMainBackgroundThrottling)
          wallpaperWindow.on('restore', syncMainBackgroundThrottling)
          wallpaperWindow.on('closed', () => {
            wallpaperWindow = null
            syncMainBackgroundThrottling()
          })
          wallpaperWindow.webContents.once('did-finish-load', () => {
            if (lastDesktopPayload && wallpaperWindow && !wallpaperWindow.isDestroyed()) {
              wallpaperWindow.webContents.send(IPC_CHANNELS.DESKTOP_LYRICS_DATA, lastDesktopPayload)
            }
          })
          if (process.env.VITE_DEV_SERVER_URL) {
            void wallpaperWindow.loadURL(`${process.env.VITE_DEV_SERVER_URL}#wallpaper`)
          } else {
            void wallpaperWindow.loadFile(join(__dirname, '../../dist/index.html'), { hash: 'wallpaper' })
          }
        }
        wallpaperWindow.setIgnoreMouseEvents(Boolean(clickThrough), { forward: true })
        wallpaperWindow.show()
        // 尽量沉到普通窗口之后：失焦 + 主窗最小化，桌面感更强
        mainWindow?.minimize()
        wallpaperWindow.blur()
        syncMainBackgroundThrottling()
        return true
      },
    )

    ipcMain.handle(IPC_CHANNELS.WALLPAPER_COMMAND, (_event, command: string): void => {
      if (command === 'exit') {
        wallpaperWindow?.close()
        wallpaperWindow = null
        mainWindow?.show()
        mainWindow?.focus()
        syncMainBackgroundThrottling()
      }
      mainWindow?.webContents.send(IPC_CHANNELS.WALLPAPER_COMMAND_DATA, command)
    })

    ipcMain.handle(IPC_CHANNELS.WALLPAPER_SCAN, () => scanWallpaperLibrary())
    ipcMain.handle(IPC_CHANNELS.WALLPAPER_PICK_DIR, async () => {
      const picked = await dialog.showOpenDialog(mainWindow!, {
        title: '选择 Wallpaper Engine 创意工坊目录（431960）',
        properties: ['openDirectory'],
      })
      const dir = picked.filePaths[0]
      return picked.canceled || !dir
        ? { items: [], engineInstalled: false, scannedDir: '' }
        : scanWallpaperLibrary(dir)
    })

    // ===== 3.14 壁纸播放器样机（实验，默认关；独立透明全屏窗近似桌面共存）=====
    // 机制边界见 .agents/DECISIONS.md：不是 Wallpaper Engine 真壁纸层，
    // 也不做 WorkerW 注入；只是一扇无边框透明普通窗铺在主屏工作区上方，
    // 借封面取色半透明蒙层与桌面壁纸做视觉融合样机。桌面图标/其他窗口
    // 的层级限制如实写在文档与设置说明里，不进正式默认。
    let lastWallpaperProtoPayload: WallpaperProtoPayload | null = null
    let lastWallpaperProtoSpectrum: number[] = []

    function wallpaperProtoActive(win: BrowserWindow | null): boolean {
      return Boolean(win && !win.isDestroyed() && win.isVisible() && !win.isMinimized())
    }

    function syncWallpaperProtoVisibility(): void {
      const active = wallpaperProtoActive(wallpaperProtoWindow)
      syncMainBackgroundThrottling()
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(IPC_CHANNELS.WALLPAPER_PROTO_VIEW_STATE, active)
      }
      if (wallpaperProtoWindow && !wallpaperProtoWindow.isDestroyed()) {
        wallpaperProtoWindow.webContents.send(IPC_CHANNELS.WALLPAPER_PROTO_WINDOW_STATE, active)
      }
    }

    function restoreMainWindowAfterProto(): void {
      if (mainWindow && !mainWindow.isDestroyed()) {
        if (mainWindow.isMinimized()) mainWindow.restore()
        mainWindow.show()
        mainWindow.focus()
      }
    }

    function createWallpaperProtoWindow(): BrowserWindow {
      // 只铺主屏工作区（不盖任务栏，保留切窗/退出可控）；非 alwaysOnTop：
      // 其他应用窗口可正常盖在上面，样机不抢最顶层。
      const area = screen.getPrimaryDisplay().workArea
      const win = new BrowserWindow({
        x: area.x,
        y: area.y,
        width: area.width,
        height: area.height,
        show: false,
        frame: false,
        transparent: true,
        backgroundColor: '#00000000',
        alwaysOnTop: false,
        skipTaskbar: true,
        resizable: false,
        movable: false,
        minimizable: true,
        maximizable: false,
        fullscreenable: false,
        hasShadow: false,
        focusable: true,
        title: 'Xmusic 壁纸播放器样机',
        webPreferences: {
          preload: join(__dirname, 'preload.js'),
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: false,
          // 样机窗保持默认后台节流：隐藏/最小化时连 Chromium 定时器也降频
          backgroundThrottling: true,
        },
      })
      win.setMenuBarVisibility(false)
      win.on('show', syncWallpaperProtoVisibility)
      win.on('hide', syncWallpaperProtoVisibility)
      win.on('minimize', syncWallpaperProtoVisibility)
      win.on('restore', syncWallpaperProtoVisibility)
      win.once('ready-to-show', () => {
        if (win.isDestroyed()) return
        win.show()
        win.focus()
        syncWallpaperProtoVisibility()
      })
      win.webContents.once('did-finish-load', () => {
        if (win.isDestroyed()) return
        if (lastWallpaperProtoPayload) {
          win.webContents.send(IPC_CHANNELS.WALLPAPER_PROTO_DATA, lastWallpaperProtoPayload)
        }
        if (lastWallpaperProtoSpectrum.length > 0) {
          win.webContents.send(IPC_CHANNELS.WALLPAPER_PROTO_SPECTRUM_DATA, lastWallpaperProtoSpectrum)
        }
        syncWallpaperProtoVisibility()
      })
      win.on('closed', () => {
        if (wallpaperProtoWindow === win) wallpaperProtoWindow = null
        lastWallpaperProtoSpectrum = []
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send(IPC_CHANNELS.WALLPAPER_PROTO_VIEW_STATE, false)
          mainWindow.webContents.send(IPC_CHANNELS.WALLPAPER_PROTO_COMMAND_DATA, 'exit')
        }
        restoreMainWindowAfterProto()
        syncMainBackgroundThrottling()
      })
      if (process.env.VITE_DEV_SERVER_URL) {
        void win.loadURL(`${process.env.VITE_DEV_SERVER_URL}#wallpaper-proto`)
      } else {
        void win.loadFile(join(__dirname, '../../dist/index.html'), { hash: 'wallpaper-proto' })
      }
      return win
    }

    ipcMain.handle(IPC_CHANNELS.WALLPAPER_PROTO_SET, (_event, enabled: boolean): boolean => {
      if (!enabled) {
        const win = wallpaperProtoWindow
        wallpaperProtoWindow = null
        if (win && !win.isDestroyed()) win.close()
        lastWallpaperProtoSpectrum = []
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send(IPC_CHANNELS.WALLPAPER_PROTO_VIEW_STATE, false)
        }
        restoreMainWindowAfterProto()
        syncMainBackgroundThrottling()
        return false
      }
      if (!wallpaperProtoWindow || wallpaperProtoWindow.isDestroyed()) {
        wallpaperProtoWindow = createWallpaperProtoWindow()
      } else if (!wallpaperProtoWindow.isVisible()) {
        wallpaperProtoWindow.show()
      }
      // 样机铺桌面：主窗最小化，避免主窗内容透在透明样机窗后面
      if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isMinimized()) {
        mainWindow.minimize()
      }
      syncMainBackgroundThrottling()
      return true
    })

    ipcMain.on(IPC_CHANNELS.WALLPAPER_PROTO_PUSH, (_event, payload: WallpaperProtoPayload): void => {
      lastWallpaperProtoPayload = payload
      if (wallpaperProtoWindow && !wallpaperProtoWindow.isDestroyed()) {
        wallpaperProtoWindow.webContents.send(IPC_CHANNELS.WALLPAPER_PROTO_DATA, payload)
      }
    })

    ipcMain.on(IPC_CHANNELS.WALLPAPER_PROTO_SPECTRUM, (_event, bins: number[]): void => {
      const safe = Array.isArray(bins)
        ? bins.slice(0, 64).map((v) => Math.max(0, Math.min(255, Math.round(Number(v) || 0))))
        : []
      lastWallpaperProtoSpectrum = safe
      if (wallpaperProtoWindow && !wallpaperProtoWindow.isDestroyed()) {
        wallpaperProtoWindow.webContents.send(IPC_CHANNELS.WALLPAPER_PROTO_SPECTRUM_DATA, safe)
      }
    })

    ipcMain.handle(IPC_CHANNELS.WALLPAPER_PROTO_COMMAND, (_event, command: WallpaperCommand): void => {
      if (command === 'exit') {
        const win = wallpaperProtoWindow
        wallpaperProtoWindow = null
        if (win && !win.isDestroyed()) win.close()
        syncMainBackgroundThrottling()
        return
      }
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(IPC_CHANNELS.WALLPAPER_PROTO_COMMAND_DATA, command)
      }
    })

    createWindow()

    app.on('activate', () => {
      // macOS 惯例：无窗口时点击 Dock 图标重新开窗（主目标是 Windows，仅保持惯例）
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })

  app.on('window-all-closed', () => {
    app.quit()
  })
}
