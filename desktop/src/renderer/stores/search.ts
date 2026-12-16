import { defineStore } from 'pinia'
import type { SearchSong } from '../../shared/ipc'
import { usePlaylistsStore } from './playlists'

/**
 * 聚合音乐搜索：
 *   一处输入 → QQ 音乐 + 网易云找同名曲 → 勾选入库（带封面）→ 直接可播
 *
 * 搜索在主进程做（第三方接口一律走主进程），这里只管状态与勾选。
 * 增量出结果：主进程原唱一筛出来就先推一版（onSearchPartial），
 * 直链校验完的最终版再覆盖；搜索中可改词重搜，序号丢弃过期结果。
 */

/** 搜索轮次序号：只有最新一轮的结果/增量能落到界面上 */
let searchSeq = 0
let partialSubscribed = false
/** 本轮增量版的歌曲 id：最终版到达时保留用户在增量阶段取消的勾选 */
let partialIds: string[] = []
export const useSearchStore = defineStore('search', {
  state: () => ({
    open: false,
    keyword: '',
    loading: false,
    importing: false,
    error: '',
    info: '',
    songs: [] as SearchSong[],
    /** 勾选的歌曲 id 列表 */
    selected: [] as string[],
    /** 正在搜索的关键词（增量推送靠它对号，过期推送直接丢弃） */
    searchingKeyword: '',
  }),
  getters: {
    selectedSongs(state): SearchSong[] {
      const set = new Set(state.selected)
      return state.songs.filter((s) => set.has(s.id))
    },
  },
  actions: {
    openPanel() {
      this.open = true
      this.error = ''
      this.info = ''
    },
    closePanel() {
      this.open = false
    },
    togglePanel() {
      if (this.open) this.closePanel()
      else this.openPanel()
    },
    isSelected(id: string): boolean {
      return this.selected.includes(id)
    },
    toggle(id: string) {
      const i = this.selected.indexOf(id)
      if (i >= 0) this.selected.splice(i, 1)
      else this.selected.push(id)
    },
    toggleAll() {
      this.selected = this.selected.length === this.songs.length ? [] : this.songs.map((s) => s.id)
    },
    /** 订阅主进程增量结果（只订一次）：先出原唱，不等直链验证 */
    ensurePartialSubscription() {
      if (partialSubscribed || typeof window.api.onSearchPartial !== 'function') return
      partialSubscribed = true
      window.api.onSearchPartial((payload) => {
        if (!this.loading || payload.keyword !== this.searchingKeyword) return
        if (payload.songs.length === 0) return
        this.songs = payload.songs
        partialIds = payload.songs.map((s) => s.id)
        // 默认全选：用户搜歌就是为了听
        this.selected = [...partialIds]
        this.info = `先命中 ${payload.songs.length} 首，正在校验直链…`
      })
    },
    async search(): Promise<void> {
      const kw = this.keyword.trim()
      if (!kw) {
        this.error = '请输入歌名 / 歌手 / 关键词'
        return
      }
      this.ensurePartialSubscription()
      const seq = ++searchSeq
      partialIds = []
      this.searchingKeyword = kw
      this.loading = true
      this.error = ''
      this.info = ''
      try {
        const result = await window.api.searchSongs(kw)
        if (seq !== searchSeq) return // 已有更新一轮搜索，过期结果丢弃
        if (result.status === 'ok') {
          // 保留用户在增量阶段取消的勾选，其余默认全选
          const deselected = new Set(partialIds.filter((id) => !this.selected.includes(id)))
          this.songs = result.songs
          this.selected = result.songs.map((s) => s.id).filter((id) => !deselected.has(id))
          this.info = `命中 ${result.songs.length} 首（QQ 音乐 + 网易云聚合，已过滤非原版版本与试听片段）`
        } else {
          this.songs = []
          this.selected = []
          this.error = result.message
        }
      } catch (err) {
        if (seq !== searchSeq) return
        this.songs = []
        this.selected = []
        this.error = `搜索失败：${err instanceof Error ? err.message : String(err)}`
      } finally {
        if (seq === searchSeq) {
          this.loading = false
          this.searchingKeyword = ''
        }
      }
    },
    /** 把勾选曲目入库为一个歌单，成功后刷新歌单胶囊行并选中 */
    async importSelected(): Promise<boolean> {
      // 逐字段摊平成纯对象：Pinia 的响应式 Proxy 过不了 Electron 的 structured clone
      const songs = this.selectedSongs.map((s) => ({
        id: s.id,
        src: s.src,
        title: s.title,
        artist: s.artist,
        album: s.album,
        durationSec: s.durationSec,
        coverUrl: s.coverUrl,
        isPaid: s.isPaid,
        unavailable: s.unavailable,
      }))
      if (songs.length === 0) {
        this.error = '请先勾选要入库的歌曲'
        return false
      }
      const name = (this.keyword.trim() || '搜索入库').slice(0, 40)
      this.importing = true
      this.error = ''
      try {
        const result = await window.api.importSearchSongs(`搜索：${name}`, songs)
        if (result.status === 'ok') {
          const playlistsStore = usePlaylistsStore()
          await playlistsStore.loadFromDb()
          playlistsStore.select(result.playlist.id)
          this.info = `已入库 ${songs.length} 首到「${result.playlist.name}」`
          this.open = false
          return true
        }
        this.error = result.message
        return false
      } catch (err) {
        this.error = `入库失败：${err instanceof Error ? err.message : String(err)}`
        return false
      } finally {
        this.importing = false
      }
    },
  },
})
