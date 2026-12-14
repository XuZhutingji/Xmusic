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
    async create(name: string) {
      const playlist = await window.api.createPlaylist(name)
      await this.loadFromDb()
      this.selectedId = playlist.id
      return playlist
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
