import { defineStore } from 'pinia'
import type { Playlist, Track } from '../../shared/ipc'

/**
 * 歌单仓库。启动时从 SQLite 恢复（loadFromDb）；
 * 同步导入确认后由 settings 流程调用 loadFromDb() 刷新，以数据库为唯一事实源。
 */
export const usePlaylistsStore = defineStore('playlists', {
  state: () => ({
    playlists: [] as Playlist[],
    selectedId: null as string | null,
    /** 启动加载态（避免空态文案闪烁） */
    loading: true,
  }),
  getters: {
    selected(state): Playlist | null {
      return state.playlists.find((p) => p.id === state.selectedId) ?? null
    },
    /** 我的收藏：固定 id 优先（与手机 local:library 同口径，改名不丢）；
     *  旧版按名字建的本地歌单作迁移兜底，只认 local 平台，
     *  同步进来的同名 QQ/网易云歌单不会被误认。 */
    favoritePlaylist(state): Playlist | null {
      return (
        state.playlists.find((p) => p.id === 'local:library') ??
        state.playlists.find((p) => p.platform === 'local' && p.name === '我的收藏') ??
        null
      )
    },
  },
  actions: {
    async loadFromDb() {
      this.loading = true
      try {
        this.playlists = await window.api.listPlaylists()
        if (this.selectedId && !this.playlists.some((p) => p.id === this.selectedId)) {
          this.selectedId = null
        }
        if (this.selectedId === null && this.playlists.length > 0) {
          this.selectedId = this.playlists[0]!.id
        }
      } finally {
        this.loading = false
      }
    },
    select(id: string) {
      this.selectedId = id
    },
    async create(name: string, opts?: { fixedId?: string; select?: boolean }) {
      const playlist = await window.api.createPlaylist(name, opts?.fixedId)
      const keepSelected = this.selectedId
      await this.loadFromDb()
      // 收藏建单不切走当前歌单上下文；显式新建才选中新歌单
      this.selectedId = opts?.select === false ? keepSelected : playlist.id
      return playlist
    },
    isFavorite(trackId: string): boolean {
      return !!this.favoritePlaylist?.tracks.some((t) => t.id === trackId)
    },
    /** 爱心开关：已收藏→取消，未收藏→加入。返回动作供界面如实提示。 */
    async toggleFavorite(track: Track): Promise<'added' | 'removed'> {
      let lib = this.favoritePlaylist
      if (lib?.tracks.some((t) => t.id === track.id)) {
        await this.removeTrack(lib.id, track.id)
        return 'removed'
      }
      if (!lib) lib = await this.create('我的收藏', { fixedId: 'local:library', select: false })
      await this.addTrack(lib.id, track)
      return 'added'
    },
    async rename(id: string, name: string) {
      await window.api.renamePlaylist(id, name)
      await this.loadFromDb()
    },
    async remove(id: string) {
      await window.api.deletePlaylist(id)
      if (this.selectedId === id) this.selectedId = null
      await this.loadFromDb()
    },
    async addTrack(playlistId: string, track: Track) {
      await window.api.addTrackToPlaylist(playlistId, { ...track })
      await this.loadFromDb()
    },
    async removeTrack(playlistId: string, trackId: string) {
      await window.api.removeTrackFromPlaylist(playlistId, trackId)
      await this.loadFromDb()
    },
    /** 导入完成后：刷新并选中新歌单 */
    async selectAfterImport(playlistId: string) {
      await this.loadFromDb()
      this.selectedId = playlistId
    },
  },
})
