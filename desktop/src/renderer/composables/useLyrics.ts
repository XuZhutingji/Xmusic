/**
 * 歌词数据 composable（0.4.0）：主界面中央卡与全屏播放页共用。
 * 走既有 window.api.getLyrics 契约，不新增 IPC；按 trackId 做模块级缓存，
 * 瀑布流里快速预览切卡时不重复请求、歌词区不闪烁。
 */
import { computed, ref, watch, type ComputedRef, type Ref } from 'vue'
import type { LyricsLine } from '../../shared/ipc'

const cache = new Map<string, LyricsLine[]>()

export interface TrackLyrics {
  lines: Ref<LyricsLine[]>
  /** 只展示有正文的行（空行/纯时间标记不占舞台） */
  displayLines: ComputedRef<LyricsLine[]>
  hasLyrics: ComputedRef<boolean>
  loading: Ref<boolean>
}

export function useTrackLyrics(trackId: () => string | null | undefined): TrackLyrics {
  const lines = ref<LyricsLine[]>([])
  const loading = ref(false)
  let token = 0

  watch(
    trackId,
    (id) => {
      const my = ++token
      if (!id) {
        lines.value = []
        loading.value = false
        return
      }
      const cached = cache.get(id)
      if (cached) {
        lines.value = cached
        loading.value = false
        return
      }
      loading.value = true
      lines.value = []
      const load = (attempt: number): void => {
        void window.api
          .getLyrics(id)
          .then((result) => {
            const sorted =
              result.status === 'ok'
                ? [...result.lines].sort((a, b) => a.timeMs - b.timeMs)
                : []
            // 空歌词不缓存（第二批）：首播网络抖动/未登录拿到空，
            // 同曲内 12 秒后自动重试一次，切走再切回也会重新拉，
            // 不用重启 app。非空才落缓存。
            if (sorted.length > 0) cache.set(id, sorted)
            if (my === token) {
              lines.value = sorted
              loading.value = false
              if (sorted.length === 0 && attempt === 0) {
                setTimeout(() => {
                  if (my === token) load(1)
                }, 12_000)
              }
            }
          })
          .catch(() => {
            if (my === token) {
              lines.value = []
              loading.value = false
              if (attempt === 0) {
                setTimeout(() => {
                  if (my === token) load(1)
                }, 12_000)
              }
            }
          })
      }
      load(0)
    },
    { immediate: true },
  )

  const displayLines = computed(() => lines.value.filter((l) => l.text.trim().length > 0))
  const hasLyrics = computed(() => displayLines.value.length > 0)
  return { lines, displayLines, hasLyrics, loading }
}

/** 当前行下标：最后一个 timeMs <= positionMs 的行；未到首行 -1（二分） */
export function activeLineIndex(displayLines: LyricsLine[], positionMs: number): number {
  let lo = 0
  let hi = displayLines.length - 1
  let ans = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (displayLines[mid]!.timeMs <= positionMs) {
      ans = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return ans
}

/**
 * 行内逐字进度 0..1：无逐字时间戳时按当前行 → 下一行时间线性插值，
 * 末行到整曲时长为止；未到首行（activeIndex<0）为 0。
 */
export function lineProgressAt(
  displayLines: LyricsLine[],
  activeIndex: number,
  positionMs: number,
  durationMs: number,
): number {
  if (activeIndex < 0) return 0
  const start = displayLines[activeIndex]?.timeMs
  if (start === undefined) return 0
  const next = displayLines[activeIndex + 1]
  const end = next ? next.timeMs : Math.max(durationMs, start + 1000)
  if (end <= start) return 1
  return Math.min(1, Math.max(0, (positionMs - start) / (end - start)))
}
