/**
 * IPC 通道与共享类型定义。
 * 这是主进程 / preload / 渲染进程三方共用的唯一事实源：
 * 通道名、载荷结构、window.api 的能力签名全部在这里定义，
 * 任何一方改动必须先改这里（任务约束四：统一的类型定义文件 src/shared/ipc.ts）。
 */

/** IPC 通道名集合（渲染进程只允许使用这里声明的通道） */
export const IPC_CHANNELS = {
  /** 获取应用运行信息（版本 / 运行时 / userData 路径） */
  APP_GET_INFO: 'app:get-info',
  /** 读出数据库中的全部歌单 */
  PLAYLISTS_LIST: 'playlists:list',
  PLAYLIST_CREATE: 'playlists:create',
  PLAYLIST_RENAME: 'playlists:rename',
  PLAYLIST_DELETE: 'playlists:delete',
  PLAYLIST_ADD_TRACK: 'playlists:add-track',
  PLAYLIST_REMOVE_TRACK: 'playlists:remove-track',
  /** 人声分离模型：内置状态/准备模型（仅损坏修复时有进度）/分离结果缓存 */
  SEPARATION_MODEL_STATUS: 'separation:model-status',
  SEPARATION_MODEL_ENSURE: 'separation:model-ensure',
  SEPARATION_MODEL_PROGRESS: 'separation:model-progress',
  SEPARATION_MODEL_CANCEL: 'separation:model-cancel',
  SEPARATION_CACHE_GET: 'separation:cache-get',
  SEPARATION_CACHE_PUT: 'separation:cache-put',
  /** 主窗渲染层报告：分离双轨 250ms 同步定时器在跑，主窗最小化时需放行 preciseWork */
  PRECISE_WORK_SET: 'background:precise-work',
  /** 解析歌曲可播放地址（主进程经本地音频代理返回 127.0.0.1 地址） */
  PLAYER_RESOLVE_AUDIO: 'player:resolve-audio',
  /** 拉取歌词（QQ / 网易云官方歌词接口，聚合匹配时用匹配曲目的歌词） */
  PLAYER_LYRICS: 'player:lyrics',
  /** 主进程取封面图回 data URL（CDN 无 CORS，渲染层画布取色靠它） */
  COVER_FETCH_IMAGE: 'cover:fetch-image',
  /** 多源聚合搜索（关键词 → 各音源候选列表） */
  SEARCH_SONGS: 'search:songs',
  /** 聚合搜索增量结果事件（原唱筛出先推一版，直链校验完的最终版走 invoke 返回） */
  SEARCH_PARTIAL: 'search:partial',
  /** 把搜索结果里的勾选曲目入库为一个歌单 */
  SEARCH_IMPORT: 'search:import',
  /** 读取会员 Cookie 设置（QQ / 网易云） */
  SETTINGS_GET: 'settings:get',
  /** 保存会员 Cookie 设置 */
  SETTINGS_SET: 'settings:set',
  /** 开始扫码登录（返回二维码图，主进程持有会话） */
  AUTH_QR_START: 'auth:qr-start',
  /** 轮询扫码状态 */
  AUTH_QR_POLL: 'auth:qr-poll',
  /** 取消扫码会话 */
  AUTH_QR_CANCEL: 'auth:qr-cancel',
  /** 查询双平台登录状态（头像/昵称/会员标识） */
  AUTH_STATUS: 'auth:status',
  /** 退出登录（清除该平台 Cookie 与账号信息） */
  AUTH_LOGOUT: 'auth:logout',
  /** 扫码登录后拉取本人歌单列表（只回摘要，完整曲目主进程缓存待勾选） */
  AUTH_SYNC_LIST: 'auth:sync-list',
  /** 导入勾选的同步歌单（按 id 从主进程缓存取完整曲目入库） */
  AUTH_SYNC_IMPORT: 'auth:sync-import',
  /** 每日推荐：网易云每日推荐 / QQ 每日 30 首（带本人登录 Cookie） */
  DAILY_FETCH: 'daily:fetch',
  /** 本地音乐导入：选文件夹扫描入库为本地歌单 */
  LOCAL_IMPORT_FOLDER: 'local:import-folder',
  /** 桌面歌词小窗开关（返回开关后状态） */
  DESKTOP_LYRICS_TOGGLE: 'desktop-lyrics:toggle',
  /** 桌面歌词锁定穿透开关 */
  DESKTOP_LYRICS_LOCK: 'desktop-lyrics:lock',
  /** 主窗把当前歌词状态推给主进程，再转发桌面歌词窗 */
  DESKTOP_LYRICS_PUSH: 'desktop-lyrics:push',
  /** 主进程 → 桌面歌词窗的数据事件（webContents.send） */
  DESKTOP_LYRICS_DATA: 'desktop-lyrics:data',
  /** 壁纸画布透明全屏窗开关（1.1.0，近似贴桌面，非真壁纸引擎） */
  WALLPAPER_WINDOW_SET: 'wallpaper:window-set',
  /** 壁纸窗 → 主窗的播放命令转发 */
  WALLPAPER_COMMAND: 'wallpaper:command',
  WALLPAPER_COMMAND_DATA: 'wallpaper:command-data',
  /** 扫描本机 Wallpaper Engine 创意工坊壁纸库（只索引不复制） */
  WALLPAPER_SCAN: 'wallpaper:scan',
  WALLPAPER_PICK_DIR: 'wallpaper:pick-dir',
  /** 壁纸播放器样机（3.14，实验，默认关）：独立透明全屏窗开关 */
  WALLPAPER_PROTO_SET: 'wallpaper-proto:set',
  /** 主窗 → 主进程：样机展示状态推送（主进程缓存并转发样机窗） */
  WALLPAPER_PROTO_PUSH: 'wallpaper-proto:push',
  /** 主窗 → 主进程：样机频谱数据（仅样机可见且播放时发送） */
  WALLPAPER_PROTO_SPECTRUM: 'wallpaper-proto:spectrum',
  /** 主进程 → 样机窗：展示状态 */
  WALLPAPER_PROTO_DATA: 'wallpaper-proto:data',
  /** 主进程 → 样机窗：频谱数据（0..255，最多 64 项） */
  WALLPAPER_PROTO_SPECTRUM_DATA: 'wallpaper-proto:spectrum-data',
  /** 样机窗 → 主进程：播放命令转发 */
  WALLPAPER_PROTO_COMMAND: 'wallpaper-proto:command',
  /** 主进程 → 主窗：样机窗命令（含 exit，用于同步开关状态） */
  WALLPAPER_PROTO_COMMAND_DATA: 'wallpaper-proto:command-data',
  /** 主进程 → 主窗：样机窗是否可见/未最小化（不可见时主窗停频谱采样） */
  WALLPAPER_PROTO_VIEW_STATE: 'wallpaper-proto:view-state',
  /** 主进程 → 样机窗：自身是否可见/未最小化（隐藏时停动画与频谱） */
  WALLPAPER_PROTO_WINDOW_STATE: 'wallpaper-proto:window-state',
} as const

/** 可扫码登录的平台 */
export type AuthPlatform = 'qq' | 'netease'

/** 登录账号信息（扫码或粘贴 Cookie 验证后得到） */
export interface AccountProfile {
  platform: AuthPlatform
  nickname: string
  avatarUrl: string
  isVip: boolean
  /** 会员标识文案，如「黑胶 VIP」「QQ 音乐会员」，非会员为空串 */
  vipLabel: string
  /** 会员状态最近一次核实时间（ms）；缺失/过期时 authStatus 会重验，
   *  避免旧版本判错的「非会员」被缓存永久沿用 */
  vipCheckedAt?: number
}

/** 双平台登录状态：null 表示未登录/凭据无效 */
export interface AuthStatus {
  qq: AccountProfile | null
  netease: AccountProfile | null
  /** 已保存 Cookie 但未能验证出账号信息（如过期/风控），UI 提示重新登录 */
  qqHasCookie: boolean
  neteaseHasCookie: boolean
}

/** 扫码轮询状态 */
export type QrPollState = 'waiting' | 'scanned' | 'success' | 'expired' | 'error'

export type QrStartResult =
  | { status: 'ok'; qrImage: string; diagnostic?: string }
  | { status: 'error'; message: string; diagnostic?: string }

export interface QrPollResult {
  state: QrPollState
  message: string
  /** 脱敏诊断串（阶段/状态码/Cookie 名，无票据值），设置页直接显示 */
  diagnostic?: string
  /** 成功时带回账号信息（Cookie 已由主进程落盘，不回传渲染层） */
  profile?: AccountProfile | null
}

/** 会员凭据设置（决定 VIP 曲能否拿原版直链） */
export interface AppSettings {
  qqCookie: string
  neteaseCookie: string
}

/** 应用运行信息 */
export interface AppInfo {
  /** package.json 中的版本号 */
  version: string
  electron: string
  node: string
  chrome: string
  /** Windows 打包后所有持久化数据的落点（app.getPath('userData')） */
  userDataPath: string
}

/** 歌曲来源平台 */
export type Platform = 'netease' | 'qq' | 'local'

/** 一首歌曲的元数据（阶段 2 导入时填充，本地库歌曲复用同一结构） */
export interface Track {
  /** 平台内唯一：`${platform}:${songId}` */
  id: string
  title: string
  artist: string
  album: string
  /** 时长，毫秒（网易云 dt / QQ interval*1000） */
  durationMs: number
  coverUrl: string
  /**
   * 可播放地址。阶段 3 起由本地音频代理（http://127.0.0.1:<port>/audio?u=...）
   * 或本地文件路径填充；元数据导入的歌单歌曲在未匹配本地文件前为 null。
   */
  audioUrl: string | null
}

/** 一个歌单 */
export interface Playlist {
  /** 平台内唯一：`${platform}:${playlistId}` */
  id: string
  platform: Platform
  name: string
  coverUrl: string
  tracks: Track[]
}

/** 导入失败分类（任务 P0-1：失败要分类提示，不允许笼统报错） */
export type ImportErrorCode =
  /** 链接无法识别（正则提取不到 {platform, id}） */
  | 'PARSE'
  /** 网络不通 / 本地网易云 API 服务未启动 */
  | 'NETWORK'
  /** 接口返回空（歌单无歌曲） */
  | 'EMPTY'
  /** 歌单不存在 */
  | 'NOT_FOUND'
  /** 需要登录（网易云私有歌单需 Cookie） */
  | 'LOGIN_REQUIRED'
  /** 其他未知错误 */
  | 'UNKNOWN'

/** 同步歌单摘要（勾选列表用，不带完整曲目） */
export interface SyncPlaylistSummary {
  id: string
  platform: AuthPlatform
  name: string
  coverUrl: string
  trackCount: number
  /** 本地库已有同 id 歌单（勾选导入会覆盖更新） */
  alreadyImported: boolean
  /** 我喜欢/自建/收藏（后端判定，UI 可分组展示） */
  kind?: 'created' | 'subscribed' | 'liked' | 'unknown'
  isPrivate?: boolean
}
export type SyncListResult =
  | { status: 'ok'; playlists: SyncPlaylistSummary[] }
  | { status: 'error'; message: string }
export type SyncImportResult =
  | { status: 'ok'; count: number; names: string[] }
  | { status: 'error'; message: string }

/** 确认导入的结果 */
export type ImportResult =
  | { status: 'ok'; playlist: Playlist }
  | { status: 'error'; code: ImportErrorCode; message: string }

/** 解析可播放地址的结果 */
export type ResolveAudioResult =
  | { status: 'ok'; /** 本地代理直链 http://127.0.0.1:<port>/audio?u=... */ url: string }
  | {
      status: 'error'
      /** VIP=需要会员；NO_URL=无在线音源（本地库未匹配）；NETWORK=解析接口不可达；UNKNOWN=未知 */
      code: 'VIP' | 'NO_URL' | 'NETWORK' | 'UNKNOWN'
      message: string
    }

/**
 * preload 暴露到 window.api 的能力签名。
 * 渲染进程通过 `window.api.xxx()` 调用主进程，禁止直接访问 ipcRenderer。
 */
export interface PulseApi {
  getAppInfo(): Promise<AppInfo>
  /** 从 SQLite 读出全部歌单 */
  listPlaylists(): Promise<Playlist[]>
  /** fixedId 仅 'local:library'（我的收藏固定标识，与手机端同口径） */
  createPlaylist(name: string, fixedId?: string): Promise<Playlist>
  renamePlaylist(id: string, name: string): Promise<void>
  deletePlaylist(id: string): Promise<void>
  addTrackToPlaylist(playlistId: string, track: Track): Promise<void>
  removeTrackFromPlaylist(playlistId: string, trackId: string): Promise<void>
  separationModelStatus(): Promise<{ ready: boolean; bundled: boolean; downloaded: boolean; sizeBytes: number }>
  ensureSeparationModel(): Promise<{ ok: boolean; message: string; modelUrl: string }>
  /** 取消正在进行的模型修复下载；无修复下载时返回 false */
  cancelSeparationModelDownload(): Promise<boolean>
  onSeparationProgress(callback: (p: { received: number; total: number }) => void): () => void
  separationCacheGet(trackId: string): Promise<{ vocals: ArrayBuffer; instrumental: ArrayBuffer } | null>
  separationCachePut(trackId: string, vocals: ArrayBuffer, instrumental: ArrayBuffer): Promise<void>
  /** 分离双轨需要精确 250ms 对齐时打开；清双轨/恢复原曲时关闭 */
  setPreciseBackgroundWork(active: boolean): Promise<void>
  /**
   * 解析一首歌的可播放地址（QQ vkey / 网易云 song/url → 包一层本地音频代理）。
   * 平台自身拿不到直链时，主进程会按「歌名+歌手」去外部源兜底。
   * 播放地址有时效，每次起播都重新解析，不做持久缓存。
   */
  resolveAudio(trackId: string): Promise<ResolveAudioResult>
  /** 拉取歌词行（按时间排序）；无歌词时返回空数组，不报错打扰播放 */
  getLyrics(trackId: string): Promise<LyricsResult>
  /** 主进程取封面图（仅 QQ/网易云图床白名单）回 data URL，失败回空串 */
  fetchCoverImage(url: string): Promise<string>
  /** 多源聚合搜索（musicdl 思路：一处输入，多音源找歌） */
  searchSongs(keyword: string): Promise<SearchResult>
  /** 订阅聚合搜索增量结果（先出原唱、后出校验完的最终版），返回退订函数 */
  onSearchPartial(callback: (payload: SearchPartialPayload) => void): () => void
  /** 搜索结果入库：勾选的曲目落成一个歌单（可直接播放） */
  importSearchSongs(name: string, songs: SearchSong[]): Promise<ImportResult>
  /** 读取会员 Cookie（空串表示未配置） */
  getSettings(): Promise<AppSettings>
  /** 保存会员 Cookie：配了会员账号，VIP 曲才能拿原版直链 */
  saveSettings(settings: AppSettings): Promise<AppSettings>
  /** 开始扫码登录本人账号，返回二维码图片 data URL */
  startQrLogin(platform: AuthPlatform): Promise<QrStartResult>
  /** 轮询扫码状态（渲染层约 2s 一次，成功/过期/错误后停止） */
  pollQrLogin(platform: AuthPlatform): Promise<QrPollResult>
  /** 取消扫码会话（关面板/刷新二维码时） */
  cancelQrLogin(platform: AuthPlatform): Promise<void>
  /** 查询双平台登录状态 */
  getAuthStatus(): Promise<AuthStatus>
  /** 退出登录：清除该平台 Cookie 与账号信息 */
  logout(platform: AuthPlatform): Promise<AuthStatus>
  /** 拉取本人歌单摘要列表供勾选（扫码成功后自动调用，也可手动重试） */
  listSyncPlaylists(platform: AuthPlatform): Promise<SyncListResult>
  /** 导入勾选的歌单 id（主进程缓存的完整曲目入库） */
  importSyncPlaylists(platform: AuthPlatform, ids: string[]): Promise<SyncImportResult>
  /** 拉每日推荐并入库为特殊歌单（网易云每日推荐 / QQ 每日 30 首）；未登录返回 LOGIN_REQUIRED */
  fetchDaily(platform: AuthPlatform): Promise<DailyResult>
  /** 选本地文件夹扫描音乐入库（主进程弹系统目录选择框；取消返回 CANCELLED） */
  importLocalFolder(): Promise<LocalImportResult>
  /** 开/关桌面歌词置顶小窗，返回开关后状态 */
  toggleDesktopLyrics(): Promise<boolean>
  /** 桌面歌词锁定（鼠标穿透）开关，返回锁定后状态 */
  setDesktopLyricsLocked(locked: boolean): Promise<boolean>
  /** 主窗推送当前歌词状态（桌面歌词窗同步用） */
  pushDesktopLyrics(payload: DesktopLyricsPayload): Promise<void>
  /** 桌面歌词窗订阅数据推送，返回退订函数 */
  onDesktopLyricsData(callback: (payload: DesktopLyricsPayload) => void): () => void
  /** 开/关壁纸画布透明全屏窗，返回开关后状态 */
  setWallpaperWindow(enabled: boolean, clickThrough: boolean): Promise<boolean>
  /** 壁纸窗发播放命令给主窗 */
  wallpaperCommand(command: WallpaperCommand): Promise<void>
  onWallpaperCommand(callback: (command: WallpaperCommand) => void): () => void
  scanWallpaperLibrary(): Promise<WallpaperLibraryResult>
  pickWallpaperDir(): Promise<WallpaperLibraryResult>
  /** 开/关壁纸播放器样机（3.14 实验，默认关），返回开关后状态 */
  setWallpaperProto(enabled: boolean): Promise<boolean>
  /** 主窗推送样机展示状态（send，不等待） */
  pushWallpaperProto(payload: WallpaperProtoPayload): void
  /** 主窗推送样机频谱（0..255；隐藏/最小化/暂停时不发） */
  pushWallpaperProtoSpectrum(bins: number[]): void
  /** 样机窗发播放命令给主进程转发 */
  wallpaperProtoCommand(command: WallpaperCommand): Promise<void>
  /** 样机窗订阅展示状态，返回退订函数 */
  onWallpaperProtoData(callback: (payload: WallpaperProtoPayload) => void): () => void
  /** 样机窗订阅频谱数据（空数组表示暂停/停止），返回退订函数 */
  onWallpaperProtoSpectrum(callback: (bins: number[]) => void): () => void
  /** 主窗订阅样机窗转发来的命令（含 exit），返回退订函数 */
  onWallpaperProtoCommand(callback: (command: WallpaperCommand) => void): () => void
  /** 主窗订阅样机窗可见状态（停频谱采样用），返回退订函数 */
  onWallpaperProtoViewState(callback: (visible: boolean) => void): () => void
  /** 样机窗订阅自身可见状态（停动画/频谱用），返回退订函数 */
  onWallpaperProtoWindowState(callback: (visible: boolean) => void): () => void
}

export type WallpaperKind = 'video' | 'image' | 'gif' | 'scene' | 'web' | 'other'
export interface WallpaperItem {
  id: string
  title: string
  kind: WallpaperKind
  /** 本机文件 file:// 直链（不复制大文件） */
  fileUrl: string
  previewUrl: string
  /** Scene/Web 需 WE 原生引擎；无引擎时预览图安全预览 */
  needsEngine: boolean
}
export interface WallpaperLibraryResult {
  items: WallpaperItem[]
  engineInstalled: boolean
  scannedDir: string
}

export type WallpaperCommand = 'toggle' | 'next' | 'prev' | 'exit'

/** 壁纸播放器样机展示状态（主窗 → 主进程 → 样机窗；只含展示数据，不含凭据） */
export interface WallpaperProtoPayload {
  hasTrack: boolean
  title: string
  artist: string
  coverUrl: string
  /** 当前歌词行 */
  current: string
  /** 当前行译文（无则空串） */
  translation: string
  /** 上一行 / 下一行（无则空串） */
  prev: string
  next: string
  /** 当前行逐字进度 0..1 */
  lineProgress: number
  isPlaying: boolean
  positionMs: number
  durationMs: number
}

/** 每日推荐拉取结果 */
export type DailyResult =
  | { status: 'ok'; playlist: Playlist }
  | { status: 'error'; code: 'LOGIN_REQUIRED' | 'EMPTY' | 'NETWORK' | 'UNKNOWN'; message: string }

/** 本地音乐导入结果 */
export type LocalImportResult =
  | { status: 'ok'; playlist: Playlist; skipped: number }
  | { status: 'error'; code: 'CANCELLED' | 'EMPTY' | 'UNKNOWN'; message: string }

/** 桌面歌词窗数据（主窗 → 主进程 → 歌词窗） */
export interface DesktopLyricsPayload {
  title: string
  artist: string
  current: string
  next: string
  /** 当前行逐字进度 0..1 */
  lineProgress: number
  isPlaying: boolean
  locked: boolean
  coverUrl?: string
  progress?: number
}

/** 多源搜索命中的一首歌（跨音源统一结构，id 可直接当 Track.id 用） */
export interface SearchSong {
  /** `${src}:${源内ID}`，例如 qq:0039MnYb0qxYhV / netease:347230 */
  id: string
  /** 音源标识：只用 qq / netease */
  src: string
  title: string
  artist: string
  album: string
  durationSec: number
  /** 专辑封面 URL（搜索结果与入库曲目都要带封面） */
  coverUrl: string
  /** 平台权益标记：付费曲。搜索仍保留候选，起播用用户本人会员 Cookie */
  isPaid?: boolean
  /** 平台权益标记：已下架 / 无版权 */
  unavailable?: boolean
}

/** 一行歌词 */
export interface LyricsLine {
  /** 起始时间，毫秒 */
  timeMs: number
  text: string
  /** 翻译行（有则带） */
  translation?: string
}

/** 歌词拉取结果 */
export type LyricsResult =
  | { status: 'ok'; lines: LyricsLine[] }
  | { status: 'error'; message: string }

/** 聚合搜索结果 */
export type SearchResult =
  | { status: 'ok'; songs: SearchSong[] }
  | { status: 'error'; message: string }

/** 聚合搜索增量结果（keyword 用于渲染层丢弃过期搜索的推送） */
export interface SearchPartialPayload {
  keyword: string
  songs: SearchSong[]
}
