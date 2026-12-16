<script setup lang="ts">
/**
 * 聚合搜索面板（0.3.0 按 Folia 参考视频二对齐，clean-room 原创）：
 * 顶部搜索框 + 左窄栏平台筛选（全部 / QQ 音乐 / 网易云，选中高亮，前端过滤已有结果）
 * + 右结果列表（封面 + 歌名 + 歌手/专辑 + 来源徽标 + 时长）。
 * 筛选切换与结果增减走 TransitionGroup FLIP + 淡入淡出，不跳变。
 */
import { computed, ref, watch } from 'vue'
import { useSearchStore } from '../stores/search'
import CoverImg from './CoverImg.vue'
import AddToPlaylist from './AddToPlaylist.vue'
import type { SearchSong, Track } from '../../shared/ipc'

const searchStore = useSearchStore()
function songToTrack(song: SearchSong): Track {
  return {
    id: song.id, title: song.title, artist: song.artist, album: song.album,
    durationMs: Math.round((song.durationSec ?? 0) * 1000), coverUrl: song.coverUrl, audioUrl: null,
  }
}

type SourceFilter = 'all' | 'qq' | 'netease'
const sourceFilter = ref<SourceFilter>('all')

// 搜索中也允许改词重搜（store 用序号丢弃过期结果），不再被 loading 锁死
const canSearch = computed(() => searchStore.keyword.trim().length > 0)
const allSelected = computed(
  () => searchStore.songs.length > 0 && searchStore.selected.length === searchStore.songs.length,
)

const filterOptions = computed<{ value: SourceFilter; label: string; count: number }[]>(() => [
  { value: 'all', label: '全部', count: searchStore.songs.length },
  { value: 'qq', label: 'QQ 音乐', count: searchStore.songs.filter((s) => s.src === 'qq').length },
  { value: 'netease', label: '网易云', count: searchStore.songs.filter((s) => s.src === 'netease').length },
])

/** 平台筛选只做前端过滤已有聚合结果，不重新请求 */
const visibleSongs = computed(() =>
  sourceFilter.value === 'all'
    ? searchStore.songs
    : searchStore.songs.filter((s) => s.src === sourceFilter.value),
)

/** 新一轮搜索结果到达时回到「全部」，避免停在空筛选上 */
watch(
  () => searchStore.songs,
  () => {
    sourceFilter.value = 'all'
  },
)

function sourceLabel(src: string): string {
  if (src === 'netease') return '网易云'
  if (src === 'qq') return 'QQ 音乐'
  return src
}

function fmtDuration(sec: number): string {
  if (!sec || sec <= 0) return '--:--'
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  return `${m}:${String(s).padStart(2, '0')}`
}
</script>

<template>
  <Transition name="panel">
    <div v-if="searchStore.open" class="modal-mask" @click.self="searchStore.closePanel()">
      <div class="modal search-panel" role="dialog" aria-label="搜索音乐">
        <div class="search-row">
          <input
            v-model="searchStore.keyword"
            class="search-input"
            type="text"
            placeholder="歌名 / 歌手，例如：说好不哭 周杰伦"
            @keydown.enter.prevent="canSearch && searchStore.search()"
          />
          <button type="button" class="btn btn-primary" :disabled="!canSearch" @click="searchStore.search()">
            {{ searchStore.loading ? '搜索中…' : '搜索' }}
          </button>
        </div>

        <p v-if="searchStore.error" class="import-error" role="alert">{{ searchStore.error }}</p>
        <p v-else-if="searchStore.info" class="search-info">{{ searchStore.info }}</p>

        <div v-if="searchStore.songs.length > 0" class="search-result-head">
          <button type="button" class="btn btn-small" @click="searchStore.toggleAll()">
            {{ allSelected ? '全不选' : '全选' }}
          </button>
          <span class="dim">已选 {{ searchStore.selected.length }} / {{ searchStore.songs.length }}</span>
          <span v-if="sourceFilter !== 'all'" class="dim search-filter-count">
            当前筛选 {{ visibleSongs.length }} 首
          </span>
        </div>

        <!-- 左窄栏平台筛选 + 右结果列表 -->
        <div v-if="searchStore.songs.length > 0" class="search-body">
          <nav class="search-rail" aria-label="平台筛选">
            <button
              v-for="option in filterOptions"
              :key="option.value"
              type="button"
              class="search-rail-item"
              :class="{ 'is-active': sourceFilter === option.value }"
              :aria-pressed="sourceFilter === option.value"
              @click="sourceFilter = option.value"
            >
              <span class="search-rail-label">{{ option.label }}</span>
              <span class="search-rail-count">{{ option.count }}</span>
            </button>
          </nav>

          <div class="search-list-wrap">
            <TransitionGroup v-if="visibleSongs.length > 0" name="search-item" tag="ul" class="search-results">
              <li
                v-for="song in visibleSongs"
                :key="song.id"
                class="search-item"
                :class="{ 'is-checked': searchStore.isSelected(song.id) }"
                @click="searchStore.toggle(song.id)"
              >
                <input
                  type="checkbox"
                  :checked="searchStore.isSelected(song.id)"
                  @click.stop="searchStore.toggle(song.id)"
                />
                <CoverImg
                  class="search-song-cover"
                  empty-class="search-song-cover--empty"
                  :src="song.coverUrl"
                  :initial="song.title"
                  lazy
                />
                <span class="search-song-main">
                  <span class="search-song-title" :title="song.title">{{ song.title }}</span>
                  <span class="search-song-sub" :title="`${song.artist} · ${song.album}`">
                    {{ song.artist || '未知歌手' }}<template v-if="song.album"> · {{ song.album }}</template>
                  </span>
                </span>
                <span class="search-song-badges">
                  <span class="search-song-src" :class="`is-${song.src}`">{{ sourceLabel(song.src) }}</span>
                  <span v-if="song.unavailable" class="search-song-right" title="平台标记已下架 / 无版权，播放可能需要换源">下架</span>
                  <span v-else-if="song.isPaid" class="search-song-right" title="会员曲：登录本人会员后可播">VIP</span>
                </span>
                <span class="search-song-dur">{{ fmtDuration(song.durationSec) }}</span>
                <AddToPlaylist :track="songToTrack(song)" label="＋歌单" />
              </li>
            </TransitionGroup>
            <p v-else class="empty-hint search-empty">该平台暂无命中，换「全部」看看。</p>
          </div>
        </div>

        <div v-if="searchStore.songs.length === 0 && !searchStore.loading" class="search-idle">
          <p class="search-idle-ghost" aria-hidden="true">搜</p>
          <p class="search-idle-text">输入歌名或歌手的一部分即可，例如「never」或「周杰伦」。<br />QQ 音乐 + 网易云聚合，只留原唱完整版。</p>
        </div>
        <div v-else-if="searchStore.loading && searchStore.songs.length === 0" class="search-skeleton" aria-live="polite" aria-label="正在两个平台找原唱完整版">
          <div v-for="n in 5" :key="n" class="search-skeleton-row" aria-hidden="true">
            <span class="search-skeleton-cover"></span>
            <span class="search-skeleton-lines"><i></i><i></i></span>
            <span class="search-skeleton-dur"></span>
          </div>
        </div>

        <div class="modal-actions">
          <button type="button" class="btn" @click="searchStore.closePanel()">关闭</button>
          <button
            type="button"
            class="btn btn-primary"
            :disabled="searchStore.importing || searchStore.selected.length === 0"
            @click="searchStore.importSelected()"
          >
            {{ searchStore.importing ? '入库中…' : `入库 ${searchStore.selected.length} 首` }}
          </button>
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.search-panel {
  width: min(920px, 94vw);
  /* 固定高度：结果多少/筛选切换时面板不撑开跳变，列表内部滚动 */
  height: min(680px, calc(100vh - var(--capsule-height) - 94px));
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.search-row {
  display: flex;
  gap: 10px;
  flex-shrink: 0;
}

.search-input {
  flex: 1;
  min-width: 0;
  height: 38px;
  padding: 0 13px;
  border-radius: var(--radius-input);
  border: 1px solid var(--ui-line, var(--line-strong));
  background: color-mix(in srgb, var(--cover-deep, #04060a) 30%, transparent);
  color: var(--ui-ink, var(--text-0));
  font-size: 13.5px;
  user-select: text;
  transition: border-color var(--dur) var(--ease-soft), background var(--dur) var(--ease-soft);
}

.search-input::placeholder {
  color: var(--ui-faint, var(--text-3));
}

.search-input:focus {
  outline: none;
  border-color: var(--cover-accent, rgba(168, 184, 173, 0.55));
}

.search-row .btn {
  height: 38px;
  padding: 0 22px;
}

.search-result-head {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-top: 16px;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}

.search-filter-count {
  animation: search-fade-in 260ms var(--ease-soft);
}

@keyframes search-fade-in {
  from { opacity: 0; transform: translateX(-4px); }
  to { opacity: 1; transform: translateX(0); }
}

/* ===== 左窄栏 + 右列表 ===== */
.search-body {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: 132px minmax(0, 1fr);
  gap: 18px;
  margin-top: 12px;
  border-top: 1px solid var(--ui-line, var(--line));
  padding-top: 14px;
}

.search-rail {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-height: 0;
}

.search-rail-item {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  height: 38px;
  padding: 0 12px;
  border: none;
  border-radius: 10px;
  background: transparent;
  color: var(--ui-faint, var(--text-2));
  font-size: 13px;
  letter-spacing: 0.04em;
  cursor: pointer;
  transition: color var(--dur) var(--ease-soft), background var(--dur) var(--ease-soft),
    transform var(--dur) var(--ease-soft);
}

.search-rail-item::before {
  content: "";
  position: absolute;
  left: 0;
  top: 50%;
  width: 2px;
  height: 0;
  border-radius: 2px;
  background: var(--cover-accent, var(--accent-strong));
  transform: translateY(-50%);
  transition: opacity 260ms var(--ease-soft);
  opacity: 0;
}

.search-rail-item:hover {
  color: var(--ui-ink, var(--text-0));
  background: color-mix(in srgb, var(--cover-accent, #e879c6) 10%, transparent);
}

.search-rail-item:active {
  transform: scale(0.97);
  transition-duration: var(--dur-press);
}

.search-rail-item.is-active {
  color: var(--ui-ink, var(--text-0));
  background: color-mix(in srgb, var(--cover-accent, #e879c6) 16%, transparent);
}

.search-rail-item.is-active::before {
  height: 18px;
  opacity: 1;
}

.search-rail-count {
  font-size: 11px;
  color: var(--ui-faint, var(--text-3));
  font-variant-numeric: tabular-nums;
}

.search-rail-item.is-active .search-rail-count {
  color: var(--cover-accent, var(--accent-strong));
}

.search-list-wrap {
  min-height: 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.search-results {
  position: relative;
  list-style: none;
  margin: 0;
  padding: 0 2px 0 0;
  overflow-y: auto;
  min-height: 0;
  flex: 1;
  scrollbar-gutter: stable;
}

.search-item {
  display: grid;
  /* 6 个子项必须 6 列：旧 5 列把「＋歌单」挤到第二行压住下一行封面/复选框 */
  grid-template-columns: 20px 40px minmax(0, 1fr) auto 48px auto;
  align-items: center;
  gap: 12px;
  height: 52px;
  padding: 0 10px;
  border-bottom: 1px solid color-mix(in srgb, var(--ui-ink, #f4f6f5) 6%, transparent);
  border-radius: 10px;
  cursor: pointer;
  font-size: 13px;
  color: var(--ui-ink, var(--text-1));
  transition: background var(--dur) var(--ease-soft), color var(--dur) var(--ease-soft),
    box-shadow var(--dur) var(--ease-soft);
}

.search-item:hover {
  background: color-mix(in srgb, var(--cover-accent, #e879c6) 10%, transparent);
}

.search-item.is-checked {
  color: var(--ui-ink, var(--text-0));
  box-shadow: inset 2px 0 0 var(--cover-accent, var(--accent));
}

/* 筛选切换：FLIP 位移 + 淡入淡出，只用 transform/opacity */
.search-item-move {
  transition: transform 360ms var(--ease-soft);
}

.search-item-enter-active {
  transition: opacity 300ms var(--ease-soft), transform 300ms var(--ease-soft);
}

.search-item-leave-active {
  position: absolute;
  left: 0;
  right: 2px;
  transition: opacity 220ms var(--ease-soft), transform 220ms var(--ease-soft);
}

.search-item-enter-from {
  opacity: 0;
  transform: translateY(8px);
}

.search-item-leave-to {
  opacity: 0;
  transform: translateY(-6px);
}

.search-item input[type="checkbox"] {
  width: 14px;
  height: 14px;
}

.search-song-cover {
  width: 40px;
  height: 40px;
  border-radius: 8px;
  object-fit: cover;
  background: var(--ui-card, var(--bg-2));
  flex-shrink: 0;
}

.search-song-cover--empty {
  display: grid;
  place-items: center;
  font-family: var(--font-serif);
  font-size: 15px;
  color: var(--ui-faint, var(--text-3));
  background: linear-gradient(145deg,
    color-mix(in srgb, var(--ui-ink, #f4f6f5) 14%, transparent),
    color-mix(in srgb, var(--ui-ink, #f4f6f5) 3%, transparent));
}

.search-song-main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.search-song-title,
.search-song-sub {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.search-song-sub {
  color: var(--ui-sub, var(--text-2));
  font-size: 12px;
}

/* 来源徽标 */
.search-song-src {
  padding: 3px 9px;
  border: 1px solid var(--ui-line, rgba(255, 255, 255, 0.1));
  border-radius: 999px;
  font-size: 11px;
  letter-spacing: 0.06em;
  color: var(--ui-sub, var(--text-1));
  background: color-mix(in srgb, var(--ui-ink, #f4f6f5) 4%, transparent);
  white-space: nowrap;
}

/* 平台品牌色是标识色（QQ 绿 / 网易云暖红），只把字色与当前墨色相混，
   深/浅包都能读清，不改平台识别度。 */
.search-song-src.is-qq {
  color: color-mix(in srgb, #b9d6c2 60%, var(--ui-ink, #f4f6f5));
  border-color: rgba(120, 190, 150, 0.28);
  background: rgba(90, 160, 120, 0.1);
}

.search-song-src.is-netease {
  color: color-mix(in srgb, #e3b7b0 60%, var(--ui-ink, #f4f6f5));
  border-color: rgba(215, 130, 120, 0.28);
  background: rgba(190, 100, 90, 0.1);
}

.search-song-dur {
  text-align: right;
  color: var(--ui-sub, var(--text-2));
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.search-empty {
  animation: search-fade-in 300ms var(--ease-soft);
}

@media (max-width: 760px) {
  .search-body {
    grid-template-columns: 104px minmax(0, 1fr);
    gap: 12px;
  }
  /* 窄宽先收来源徽标，歌单按钮与封面/复选框永不重叠 */
  .search-item {
    grid-template-columns: 20px 40px minmax(0, 1fr) 48px auto;
  }
  .search-song-src {
    display: none;
  }
}
/* ===== 3.1.0 第二轮打磨：空状态填满固定高面板、页脚钉底不被胶囊遮 ===== */
.search-idle{flex:1;min-height:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;text-align:center}
.search-idle-ghost{margin:0;font-family:var(--font-serif);font-size:110px;line-height:1;color:transparent;-webkit-text-stroke:1px color-mix(in srgb,var(--ui-ink,#f4f6f5) 22%,transparent)}
.search-panel{background:var(--ui-surface,rgba(20,25,33,.94))}
.search-idle-text{margin:0;color:var(--ui-sub,var(--text-2));font-size:13px;line-height:1.9}
.search-panel .modal-actions{margin-top:auto;padding-top:18px;flex-shrink:0}
.search-item:active{background:color-mix(in srgb,var(--cover-accent,#e879c6) 16%,transparent)}
.search-rail-item:focus-visible,.search-item:focus-visible{outline:1.5px solid var(--ui-ink,rgba(255,255,255,.6));outline-offset:-1px}
</style>
