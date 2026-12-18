import { defineStore } from 'pinia'
import type { Track } from '../../shared/ipc'

/** 循环模式：列表循环 / 单曲循环 / 关闭 */
export type RepeatMode = 'all' | 'one' | 'off'
/** 播放方式：顺序 / 随机 / 单曲循环 / 列表循环 */
export type PlayMode = 'sequence' | 'shuffle' | 'one' | 'all'
export const PLAY_MODE_LABELS: Record<PlayMode, string> = {
  sequence: '顺序播放', shuffle: '随机播放', one: '单曲循环', all: '列表循环',
}
const PLAY_MODE_KEY = 'xmusic-play-mode'
function loadPlayMode(): PlayMode {
  try {
    const v = localStorage.getItem(PLAY_MODE_KEY)
    if (v === 'sequence' || v === 'shuffle' || v === 'one' || v === 'all') return v
  } catch { /* 忽略 */ }
  return 'all'
}

/**
 * 播放内核状态机（播放队列与歌单解耦，双击歌曲时以当前歌单为队列）。
 * 阶段 3：audio/engine.ts 把 <audio> 元素接到本 store——
 *   store.currentTrack 变化 → engine 换源起播；engine timeupdate → store.onTimeUpdate；
 *   store.seekTo（seekToken++）→ engine 应用 currentTime；engine ended → store.next(false)。
 * positionMs 由 engine 回写，UI 只读，不直接改。
 */
export const usePlayerStore = defineStore('player', {
  state: () => ({
    /** 播放队列（双击歌曲时由当前歌单整表拷贝而来，与歌单数据解耦） */
    queue: [] as Track[],
    currentIndex: -1,
    isPlaying: false,
    /** 当前播放位置，毫秒（engine timeupdate 回写；UI 拖动经 seekTo 提交） */
    positionMs: 0,
    /** seek 提交通道：UI 调 seekTo 时 +1，engine watch 该值应用 currentTime */
    seekToken: 0,
    /** 强制重载通道：同曲重播/不可播跳回同曲时 currentTrack id 不变、
     *  engine 的换源 watch 不触发，靠它通知 engine 重新 loadAndPlay */
    reloadToken: 0,
    volume: 0.8,
    muted: false,
    playMode: loadPlayMode(),
    repeatMode: (loadPlayMode() === 'one' ? 'one' : loadPlayMode() === 'sequence' ? 'off' : 'all') as RepeatMode,
    shuffle: loadPlayMode() === 'shuffle',
    /** 播放失败提示（VIP 曲目 / 解析失败 / 媒体错误），起播成功自动清除 */
    playbackError: '',
  }),
  getters: {
    currentTrack(state): Track | null {
      return state.currentIndex >= 0 ? (state.queue[state.currentIndex] ?? null) : null
    },
    /** 0..1 播放进度 */
    progress(state): number {
      const track = state.currentIndex >= 0 ? (state.queue[state.currentIndex] ?? null) : null
      if (!track || track.durationMs <= 0) return 0
      return Math.min(1, Math.max(0, state.positionMs / track.durationMs))
    },
  },
  actions: {
    /** 以给定歌曲列表为队列开始播放（双击歌曲入口） */
    playQueue(tracks: Track[], startIndex: number) {
      if (tracks.length === 0 || startIndex < 0 || startIndex >= tracks.length) return
      const sameTrack = this.currentTrack?.id === tracks[startIndex]!.id
      this.queue = [...tracks]
      this.currentIndex = startIndex
      this.positionMs = 0
      this.playbackError = ''
      this.isPlaying = true
      // 换了曲目靠 engine 换源 watch 起播；只有同曲重播才需强制重载，
      // 否则两条通道同时 loadAndPlay 会重复解析
      if (sameTrack) this.reloadToken++
    },
    togglePlay() {
      if (this.currentIndex >= 0) this.isPlaying = !this.isPlaying
    },
    /** manual=false 表示自动播完切歌（受单曲循环约束）；手动点击始终前进 */
    next(manual = true) {
      if (this.queue.length === 0) return
      if (!manual && this.repeatMode === 'one') {
        this.positionMs = 0
        this.seekToken++
        this.isPlaying = true
        return
      }
      let index: number
      if (this.shuffle && this.queue.length > 1) {
        do {
          index = Math.floor(Math.random() * this.queue.length)
        } while (index === this.currentIndex)
      } else {
        index = this.currentIndex + 1
        if (index >= this.queue.length) {
          if (this.repeatMode === 'off') {
            this.currentIndex = -1
            this.isPlaying = false
            this.positionMs = 0
            return
          }
          index = 0
        }
      }
      const sameTrack = index === this.currentIndex
      this.currentIndex = index
      this.positionMs = 0
      this.playbackError = ''
      this.isPlaying = true
      if (sameTrack) this.reloadToken++
    },
    /** 上一首：播放超过 3 秒先回曲首，否则切换上一首（到队首则绕到队尾） */
    prev() {
      if (this.queue.length === 0) return
      if (this.positionMs > 3000) {
        this.seekTo(0)
        return
      }
      const prevIndex = this.currentIndex <= 0 ? this.queue.length - 1 : this.currentIndex - 1
      const sameTrack = prevIndex === this.currentIndex
      this.currentIndex = prevIndex
      this.positionMs = 0
      this.playbackError = ''
      this.isPlaying = true
      if (sameTrack) this.reloadToken++
    },
    /** engine timeupdate 回写（UI 只读 positionMs，不直接改） */
    onTimeUpdate(ms: number) {
      this.positionMs = ms
    },
    /** UI 拖动进度条提交（positionMs 立即更新 + seekToken 通知 engine 应用 currentTime） */
    seekTo(ms: number) {
      const track = this.currentTrack
      if (!track) return
      this.positionMs = Math.round(Math.min(Math.max(0, ms), track.durationMs))
      this.seekToken++
    },
    /** 0..1 比例 seek */
    seekRatio(ratio: number) {
      const track = this.currentTrack
      if (!track) return
      this.seekTo(Math.round(Math.min(1, Math.max(0, ratio)) * track.durationMs))
    },
    setVolume(v: number) {
      this.volume = Math.min(1, Math.max(0, v))
      if (this.volume > 0) this.muted = false
    },
    toggleMute() {
      this.muted = !this.muted
    },
    setPlayMode(mode: PlayMode) {
      this.playMode = mode
      this.shuffle = mode === 'shuffle'
      this.repeatMode = mode === 'one' ? 'one' : mode === 'sequence' ? 'off' : 'all'
      try { localStorage.setItem(PLAY_MODE_KEY, mode) } catch { /* 忽略 */ }
    },
    cyclePlayMode() {
      const order: PlayMode[] = ['sequence', 'shuffle', 'one', 'all']
      this.setPlayMode(order[(order.indexOf(this.playMode) + 1) % order.length]!)
      return this.playMode
    },
    cycleRepeat() {
      this.cyclePlayMode()
    },
    toggleShuffle() {
      this.setPlayMode(this.playMode === 'shuffle' ? 'all' : 'shuffle')
    },
    /** engine 播放失败时写入（分类提示展示在播放条） */
    setPlaybackError(message: string) {
      this.playbackError = message
    },
    clearPlaybackError() {
      this.playbackError = ''
    },
  },
})
