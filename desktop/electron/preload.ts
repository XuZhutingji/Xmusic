import { contextBridge, ipcRenderer } from 'electron'
import { IPC_CHANNELS, type DesktopLyricsPayload, type PulseApi, type SearchPartialPayload, type WallpaperCommand, type WallpaperProtoPayload } from '../src/shared/ipc'

/**
 * 渲染进程唯一的能力入口（window.api）。
 * 每新增一个主进程能力：先在 src/shared/ipc.ts 声明通道与类型，
 * 再在 main.ts 注册 handler，然后在这里补一个转发函数。
 */
const api: PulseApi = {
  getAppInfo: () => ipcRenderer.invoke(IPC_CHANNELS.APP_GET_INFO),
  listPlaylists: () => ipcRenderer.invoke(IPC_CHANNELS.PLAYLISTS_LIST),
  createPlaylist: (name, fixedId) => ipcRenderer.invoke(IPC_CHANNELS.PLAYLIST_CREATE, name, fixedId),
  renamePlaylist: (id, name) => ipcRenderer.invoke(IPC_CHANNELS.PLAYLIST_RENAME, id, name),
  deletePlaylist: (id) => ipcRenderer.invoke(IPC_CHANNELS.PLAYLIST_DELETE, id),
  addTrackToPlaylist: (playlistId, track) => ipcRenderer.invoke(IPC_CHANNELS.PLAYLIST_ADD_TRACK, playlistId, track),
  removeTrackFromPlaylist: (playlistId, trackId) => ipcRenderer.invoke(IPC_CHANNELS.PLAYLIST_REMOVE_TRACK, playlistId, trackId),
  separationModelStatus: () => ipcRenderer.invoke(IPC_CHANNELS.SEPARATION_MODEL_STATUS),
  ensureSeparationModel: () => ipcRenderer.invoke(IPC_CHANNELS.SEPARATION_MODEL_ENSURE),
  cancelSeparationModelDownload: () => ipcRenderer.invoke(IPC_CHANNELS.SEPARATION_MODEL_CANCEL),
  onSeparationProgress: (callback) => {
    const listener = (_e: unknown, p: { received: number; total: number }) => callback(p)
    ipcRenderer.on(IPC_CHANNELS.SEPARATION_MODEL_PROGRESS, listener)
    return () => ipcRenderer.removeListener(IPC_CHANNELS.SEPARATION_MODEL_PROGRESS, listener)
  },
  separationCacheGet: (trackId) => ipcRenderer.invoke(IPC_CHANNELS.SEPARATION_CACHE_GET, trackId),
  separationCachePut: (trackId, vocals, instrumental) => ipcRenderer.invoke(IPC_CHANNELS.SEPARATION_CACHE_PUT, trackId, vocals, instrumental),
  setPreciseBackgroundWork: (active) => ipcRenderer.invoke(IPC_CHANNELS.PRECISE_WORK_SET, Boolean(active)),
  resolveAudio: (trackId) => ipcRenderer.invoke(IPC_CHANNELS.PLAYER_RESOLVE_AUDIO, trackId),
  getLyrics: (trackId) => ipcRenderer.invoke(IPC_CHANNELS.PLAYER_LYRICS, trackId),
  fetchCoverImage: (url) => ipcRenderer.invoke(IPC_CHANNELS.COVER_FETCH_IMAGE, url),
  searchSongs: (keyword) => ipcRenderer.invoke(IPC_CHANNELS.SEARCH_SONGS, keyword),
  onSearchPartial: (callback) => {
    const listener = (_e: unknown, payload: SearchPartialPayload) => callback(payload)
    ipcRenderer.on(IPC_CHANNELS.SEARCH_PARTIAL, listener)
    return () => ipcRenderer.removeListener(IPC_CHANNELS.SEARCH_PARTIAL, listener)
  },
  importSearchSongs: (name, songs) => ipcRenderer.invoke(IPC_CHANNELS.SEARCH_IMPORT, name, songs),
  getSettings: () => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_GET),
  saveSettings: (settings) => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_SET, settings),
  startQrLogin: (platform) => ipcRenderer.invoke(IPC_CHANNELS.AUTH_QR_START, platform),
  pollQrLogin: (platform) => ipcRenderer.invoke(IPC_CHANNELS.AUTH_QR_POLL, platform),
  cancelQrLogin: (platform) => ipcRenderer.invoke(IPC_CHANNELS.AUTH_QR_CANCEL, platform),
  getAuthStatus: () => ipcRenderer.invoke(IPC_CHANNELS.AUTH_STATUS),
  logout: (platform) => ipcRenderer.invoke(IPC_CHANNELS.AUTH_LOGOUT, platform),
  listSyncPlaylists: (platform) => ipcRenderer.invoke(IPC_CHANNELS.AUTH_SYNC_LIST, platform),
  importSyncPlaylists: (platform, ids) => ipcRenderer.invoke(IPC_CHANNELS.AUTH_SYNC_IMPORT, platform, ids),
  fetchDaily: (platform) => ipcRenderer.invoke(IPC_CHANNELS.DAILY_FETCH, platform),
  importLocalFolder: () => ipcRenderer.invoke(IPC_CHANNELS.LOCAL_IMPORT_FOLDER),
  toggleDesktopLyrics: () => ipcRenderer.invoke(IPC_CHANNELS.DESKTOP_LYRICS_TOGGLE),
  setDesktopLyricsLocked: (locked) => ipcRenderer.invoke(IPC_CHANNELS.DESKTOP_LYRICS_LOCK, locked),
  pushDesktopLyrics: (payload) => ipcRenderer.invoke(IPC_CHANNELS.DESKTOP_LYRICS_PUSH, payload),
  onDesktopLyricsData: (callback) => {
    const listener = (_event: unknown, payload: DesktopLyricsPayload) => callback(payload)
    ipcRenderer.on(IPC_CHANNELS.DESKTOP_LYRICS_DATA, listener)
    return () => ipcRenderer.removeListener(IPC_CHANNELS.DESKTOP_LYRICS_DATA, listener)
  },
  setWallpaperWindow: (enabled, clickThrough) =>
    ipcRenderer.invoke(IPC_CHANNELS.WALLPAPER_WINDOW_SET, enabled, clickThrough),
  wallpaperCommand: (command) => ipcRenderer.invoke(IPC_CHANNELS.WALLPAPER_COMMAND, command),
  onWallpaperCommand: (callback) => {
    const listener = (_event: unknown, command: WallpaperCommand) => callback(command)
    ipcRenderer.on(IPC_CHANNELS.WALLPAPER_COMMAND_DATA, listener)
    return () => ipcRenderer.removeListener(IPC_CHANNELS.WALLPAPER_COMMAND_DATA, listener)
  },
  scanWallpaperLibrary: () => ipcRenderer.invoke(IPC_CHANNELS.WALLPAPER_SCAN),
  pickWallpaperDir: () => ipcRenderer.invoke(IPC_CHANNELS.WALLPAPER_PICK_DIR),
  setWallpaperProto: (enabled) => ipcRenderer.invoke(IPC_CHANNELS.WALLPAPER_PROTO_SET, enabled),
  pushWallpaperProto: (payload) => { ipcRenderer.send(IPC_CHANNELS.WALLPAPER_PROTO_PUSH, payload) },
  pushWallpaperProtoSpectrum: (bins) => { ipcRenderer.send(IPC_CHANNELS.WALLPAPER_PROTO_SPECTRUM, bins) },
  wallpaperProtoCommand: (command) => ipcRenderer.invoke(IPC_CHANNELS.WALLPAPER_PROTO_COMMAND, command),
  onWallpaperProtoData: (callback) => {
    const listener = (_event: unknown, payload: WallpaperProtoPayload) => callback(payload)
    ipcRenderer.on(IPC_CHANNELS.WALLPAPER_PROTO_DATA, listener)
    return () => ipcRenderer.removeListener(IPC_CHANNELS.WALLPAPER_PROTO_DATA, listener)
  },
  onWallpaperProtoSpectrum: (callback) => {
    const listener = (_event: unknown, bins: number[]) => callback(Array.isArray(bins) ? bins : [])
    ipcRenderer.on(IPC_CHANNELS.WALLPAPER_PROTO_SPECTRUM_DATA, listener)
    return () => ipcRenderer.removeListener(IPC_CHANNELS.WALLPAPER_PROTO_SPECTRUM_DATA, listener)
  },
  onWallpaperProtoCommand: (callback) => {
    const listener = (_event: unknown, command: WallpaperCommand) => callback(command)
    ipcRenderer.on(IPC_CHANNELS.WALLPAPER_PROTO_COMMAND_DATA, listener)
    return () => ipcRenderer.removeListener(IPC_CHANNELS.WALLPAPER_PROTO_COMMAND_DATA, listener)
  },
  onWallpaperProtoViewState: (callback) => {
    const listener = (_event: unknown, visible: boolean) => callback(Boolean(visible))
    ipcRenderer.on(IPC_CHANNELS.WALLPAPER_PROTO_VIEW_STATE, listener)
    return () => ipcRenderer.removeListener(IPC_CHANNELS.WALLPAPER_PROTO_VIEW_STATE, listener)
  },
  onWallpaperProtoWindowState: (callback) => {
    const listener = (_event: unknown, visible: boolean) => callback(Boolean(visible))
    ipcRenderer.on(IPC_CHANNELS.WALLPAPER_PROTO_WINDOW_STATE, listener)
    return () => ipcRenderer.removeListener(IPC_CHANNELS.WALLPAPER_PROTO_WINDOW_STATE, listener)
  },
}

contextBridge.exposeInMainWorld('api', api)
