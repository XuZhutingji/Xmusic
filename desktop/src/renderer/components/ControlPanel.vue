<script setup lang="ts">
/**
 * 三处控件之一：右下圆钮 + 面板（唯一功能入口，clean-room）。
 * 圆钮半藏右缘、hover 滑出；开面板后同位变白底黑 X，再点收回，一次到位。
 * 面板从圆钮位置向上长出（transform-origin 锚右下），tab 收全部功能：
 * 队列 / 歌单 / 风格（整套包+歌词形态）/ 声音（人声分离等）/ 更多。
 * 舞台优先：面板是浮层，打开时舞台退后压暗但不卸载、不抢播放。
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { PLAY_MODE_LABELS, usePlayerStore } from '../stores/player'
import { usePlaylistsStore } from '../stores/playlists'
import { useSearchStore } from '../stores/search'
import { useSettingsStore } from '../stores/settings'
import { useUiStore } from '../stores/ui'
import { useVizStore } from '../stores/viz'
import { STYLE_PACKS } from '../stylePacks'
import { lyricsModeDef } from '../lyricsModes'
import { formatMs } from '../utils/time'
import AppIcon from './AppIcon.vue'
import CoverImg from './CoverImg.vue'
import SeparationPanel from './SeparationPanel.vue'
import AddToPlaylist from './AddToPlaylist.vue'
import PlaylistNameDialog from './PlaylistNameDialog.vue'
import CustomSettingsPanel from './CustomSettingsPanel.vue'

const playerStore = usePlayerStore()
const playlistsStore = usePlaylistsStore()
const searchStore = useSearchStore()
const settingsStore = useSettingsStore()
const uiStore = useUiStore()
const vizStore = useVizStore()

const TABS = [
  { id: 'queue', name: '队列' },
  { id: 'playlists', name: '歌单' },
  { id: 'style', name: '风格' },
  { id: 'sound', name: '声音' },
  { id: 'custom', name: '自定义' },
  { id: 'more', name: '更多' },
] as const

const playModeLabel = computed(() => PLAY_MODE_LABELS[playerStore.playMode])
const currentLyricsName = computed(() =>
  lyricsModeDef(uiStore.effectiveLyricsMode(playerStore.currentTrack?.id ?? '', playerStore.currentTrack ?? undefined)).name,
)
function platformLabel(platform: string): string {
  if (platform === 'qq') return 'QQ 音乐'
  if (platform === 'netease') return '网易云'
  return '本地'
}

/* ===== 更多 tab：每日/本地（原左抽屉逻辑迁入，行为不变） ===== */
const dailyBusy = ref<'' | 'qq' | 'netease'>('')
const localBusy = ref(false)
const toastText = ref('')
let toastTimer: ReturnType<typeof setTimeout> | null = null
function toast(message: string) {
  toastText.value = message
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toastText.value = '' }, 4200)
}
async function toggleWallpaperProto(event: Event) {
  const input = event.target as HTMLInputElement
  const next = await uiStore.toggleWallpaperProto()
  input.checked = next
  toast(next
    ? '壁纸播放器样机已开启（实验）：主窗最小化，Esc 或样机左上角退出'
    : '壁纸播放器样机已关闭')
}
async function fetchDaily(platform: 'qq' | 'netease') {
  if (dailyBusy.value) return
  dailyBusy.value = platform
  try {
    const result = await window.api.fetchDaily(platform)
    if (result.status === 'ok') {
      await playlistsStore.selectAfterImport(result.playlist.id)
      uiStore.openPanel('playlists')
      toast(`已拉取${result.playlist.name}，共 ${result.playlist.tracks.length} 首`)
    } else {
      toast(result.message)
      if (result.code === 'LOGIN_REQUIRED') settingsStore.openPanel()
    }
  } catch (err) {
    toast(`每日推荐拉取失败：${err instanceof Error ? err.message : String(err)}`)
  } finally {
    dailyBusy.value = ''
  }
}
async function importLocal() {
  if (localBusy.value) return
  localBusy.value = true
  try {
    const result = await window.api.importLocalFolder()
    if (result.status === 'ok') {
      await playlistsStore.selectAfterImport(result.playlist.id)
      uiStore.openPanel('playlists')
      toast(`已导入本地音乐 ${result.playlist.tracks.length} 首${result.skipped ? `，跳过 ${result.skipped} 首` : ''}`)
    } else if (result.code !== 'CANCELLED') {
      toast(result.message)
    }
  } catch (err) {
    toast(`本地导入失败：${err instanceof Error ? err.message : String(err)}`)
  } finally {
    localBusy.value = false
  }
}
/* 应用内弹窗替代 window.prompt（Electron 不支持，搬手机端方案） */
const nameDialog = ref<{ kind: 'create' | 'rename'; title: string; initial: string; playlistId?: string } | null>(null)
function createPlaylist() {
  nameDialog.value = { kind: 'create', title: '新建歌单名称', initial: '我的歌单' }
}
function renamePlaylist(id: string, oldName: string) {
  nameDialog.value = { kind: 'rename', title: '重命名歌单', initial: oldName, playlistId: id }
}
async function confirmNameDialog(name: string) {
  const dialog = nameDialog.value
  nameDialog.value = null
  if (!dialog) return
  try {
    if (dialog.kind === 'create') {
      await playlistsStore.create(name)
      toast(`已创建歌单「${name}」`)
    } else if (dialog.playlistId && name !== dialog.initial) {
      await playlistsStore.rename(dialog.playlistId, name)
      toast('歌单已重命名')
    }
  } catch (err) {
    toast(`操作失败：${err instanceof Error ? err.message : String(err)}`)
  }
}
async function deletePlaylist(id: string, name: string) {
  if (!window.confirm(`删除歌单「${name}」？歌曲本身不会被删除。`)) return
  await playlistsStore.remove(id)
  toast('歌单已删除')
}
/* 点击逻辑统一：外部点击关闭面板（圆钮同钮开关、Esc 关闭在 App 层栈） */
function onDocPointerDown(e: PointerEvent) {
  if (!uiStore.panelOpen) return
  const t = e.target as HTMLElement
  if (t.closest('.control-panel') || t.closest('.panel-fab') || t.closest('.playlist-name-dialog')) return
  uiStore.closePanel()
}
onMounted(() => document.addEventListener('pointerdown', onDocPointerDown, true))
onBeforeUnmount(() => document.removeEventListener('pointerdown', onDocPointerDown, true))
function cycleLyrics() {
  const id = playerStore.currentTrack?.id ?? ''
  const mode = uiStore.cycleLyricsMode(id, playerStore.currentTrack ?? undefined)
  toast(`歌词形态：${lyricsModeDef(mode).name}`)
}
</script>

<template>
  <!-- 面板浮层：从右下圆钮长出 -->
  <Transition name="cp-panel">
    <aside v-if="uiStore.panelOpen" class="control-panel" aria-label="功能面板">
      <nav class="cp-tabs" role="tablist" aria-label="面板分类">
        <button
          v-for="tab in TABS"
          :key="tab.id"
          type="button"
          role="tab"
          class="cp-tab"
          :class="{ 'is-on': uiStore.panelTab === tab.id }"
          :aria-selected="uiStore.panelTab === tab.id"
          @click="uiStore.panelTab = tab.id"
        >{{ tab.name }}</button>
      </nav>

      <div class="cp-body">
        <!-- 队列 -->
        <section v-if="uiStore.panelTab === 'queue'" class="cp-section">
          <p class="cp-head">播放队列 · {{ playerStore.queue.length }}</p>
          <button
            v-for="(track, index) in playerStore.queue"
            :key="`${track.id}-${index}`"
            type="button"
            class="cp-row"
            :class="{ 'is-current': index === playerStore.currentIndex }"
            @click="playerStore.playQueue(playerStore.queue, index)"
          >
            <span class="cp-row-no">{{ String(index + 1).padStart(2, '0') }}</span>
            <CoverImg class="cp-row-cover" empty-class="cp-row-cover cp-row-cover--empty" :src="track.coverUrl" :initial="track.title" lazy />
            <span class="cp-row-meta"><b>{{ track.title }}</b><i>{{ track.artist || '未知歌手' }}</i></span>
            <span v-if="index === playerStore.currentIndex" class="playing-bars" :class="{ 'is-paused': !playerStore.isPlaying }"><i></i><i></i><i></i></span>
            <span v-else class="cp-row-time">{{ formatMs(track.durationMs) }}</span>
          </button>
          <p v-if="playerStore.queue.length === 0" class="cp-empty">播放一首歌后，队列会出现在这里。</p>
        </section>

        <!-- 歌单 -->
        <section v-else-if="uiStore.panelTab === 'playlists'" class="cp-section">
          <p class="cp-head">歌单 · {{ playlistsStore.playlists.length }}
            <button type="button" class="cp-mini-btn" @click="createPlaylist">＋ 新建</button>
          </p>
          <div
            v-for="playlist in playlistsStore.playlists"
            :key="playlist.id"
            class="cp-row cp-row--playlist"
            :class="{ 'is-current': playlist.id === playlistsStore.selectedId }"
            role="button"
            tabindex="0"
            @click="playlistsStore.select(playlist.id)"
            @keydown.enter="playlistsStore.select(playlist.id)"
          >
            <CoverImg class="cp-row-cover" empty-class="cp-row-cover cp-row-cover--empty" :src="playlist.coverUrl" :initial="playlist.name" lazy />
            <span class="cp-row-meta"><b>{{ playlist.name }}</b><i>{{ platformLabel(playlist.platform) }} · {{ playlist.tracks.length }} 首</i></span>
            <span class="cp-row-actions">
              <button type="button" title="重命名" @click.stop="renamePlaylist(playlist.id, playlist.name)">改名</button>
              <button type="button" title="删除歌单" @click.stop="deletePlaylist(playlist.id, playlist.name)">删除</button>
            </span>
          </div>
          <p v-if="playlistsStore.playlists.length === 0" class="cp-empty">还没有歌单，去「更多」扫码同步一份吧。</p>
          <template v-if="playlistsStore.selected">
            <p class="cp-head cp-head--sub">「{{ playlistsStore.selected.name }}」的歌曲</p>
            <div v-for="track in playlistsStore.selected.tracks" :key="track.id" class="cp-row cp-row--track">
              <span class="cp-row-meta"><b>{{ track.title }}</b><i>{{ track.artist }}</i></span>
              <button type="button" class="cp-mini-btn" title="从歌单移除" @click="playlistsStore.removeTrack(playlistsStore.selected.id, track.id)">移除</button>
            </div>
          </template>
        </section>

        <!-- 风格：整套包一键切换（主页+播放页配套），控件位置不变 -->
        <section v-else-if="uiStore.panelTab === 'style'" class="cp-section">
          <p class="cp-head">风格包 · 整套切换</p>
          <button
            v-for="pack in STYLE_PACKS"
            :key="pack.id"
            type="button"
            class="cp-pack"
            :class="{ 'is-on': pack.id === uiStore.stylePackId }"
            @click="uiStore.setStylePack(pack.id)"
          >
            <span class="cp-pack-meta"><b>{{ pack.name }}</b><i>{{ pack.hint }}</i></span>
            <span v-if="pack.id === uiStore.stylePackId" class="cp-pack-on">当前</span>
          </button>
          <p class="cp-head cp-head--sub">歌词形态</p>
          <button type="button" class="cp-action" @click="cycleLyrics">
            <AppIcon name="lyrics" /><span>当前：{{ currentLyricsName }}（点按换一种）</span>
          </button>
          <button type="button" class="cp-action" @click="uiStore.cycleTheme(); toast('主题空间已切换')">
            <AppIcon name="layers" /><span>切换主题空间</span>
          </button>
          <label class="cp-toggle">
            <span>按歌曲情绪自动换风格包</span>
            <input type="checkbox" :checked="uiStore.emotionAutoPack" @change="uiStore.emotionAutoPack = ($event.target as HTMLInputElement).checked" />
          </label>
        </section>

        <!-- 声音 -->
        <section v-else-if="uiStore.panelTab === 'sound'" class="cp-section">
          <p class="cp-head">播放方式</p>
          <button type="button" class="cp-action" @click="toast(`播放方式：${PLAY_MODE_LABELS[playerStore.cyclePlayMode()]}`)">
            <AppIcon name="repeat" /><span>{{ playModeLabel }}（点按切换）</span>
          </button>
          <button type="button" class="cp-action" :class="{ 'is-on': playerStore.muted }" @click="playerStore.toggleMute()">
            <AppIcon :name="playerStore.muted || playerStore.volume === 0 ? 'volume-x' : 'volume'" />
            <span>{{ playerStore.muted ? '已静音（点按恢复）' : '静音' }}</span>
          </button>
          <p class="cp-head cp-head--sub">人声 / 伴奏分离</p>
          <SeparationPanel />
          <AddToPlaylist v-if="playerStore.currentTrack" :track="playerStore.currentTrack" label="＋ 把当前歌加入歌单" />
          <p v-else class="cp-empty">先播放一首歌，再分离人声或加入歌单。</p>
        </section>

        <!-- 自定义：预设+分栏细调，背景播放页实时预览 -->
        <section v-else-if="uiStore.panelTab === 'custom'" class="cp-section">
          <CustomSettingsPanel />
        </section>

        <!-- 更多 -->
        <section v-else class="cp-section">
          <p class="cp-head">找歌与同步</p>
          <button type="button" class="cp-action" @click="searchStore.togglePanel()">
            <AppIcon name="search" /><span>搜索音乐（QQ 音乐 / 网易云）</span>
          </button>
          <button type="button" class="cp-action" @click="settingsStore.togglePanel()">
            <AppIcon name="user" /><span>扫码登录 · 同步歌单 · 会员账号</span>
          </button>
          <button type="button" class="cp-action" :disabled="!!dailyBusy" @click="fetchDaily('netease')">
            <AppIcon name="sun" /><span>{{ dailyBusy === 'netease' ? '拉取中…' : '网易云每日推荐' }}</span>
          </button>
          <button type="button" class="cp-action" :disabled="!!dailyBusy" @click="fetchDaily('qq')">
            <AppIcon name="sun" /><span>{{ dailyBusy === 'qq' ? '拉取中…' : 'QQ 音乐每日 30 首' }}</span>
          </button>
          <button type="button" class="cp-action" :disabled="localBusy" @click="importLocal">
            <AppIcon name="folder" /><span>{{ localBusy ? '扫描中…' : '导入本地音乐文件夹' }}</span>
          </button>
          <p class="cp-head cp-head--sub">舞台与桌面</p>
          <label class="cp-toggle">
            <span>桌面歌词小窗</span>
            <input type="checkbox" :checked="uiStore.desktopLyricsOn" @change="uiStore.toggleDesktopLyrics()" />
          </label>
          <label
            class="cp-toggle cp-toggle--proto"
            title="实验样机：透明窗近似桌面共存，不是 Wallpaper Engine 真壁纸层；默认关"
          >
            <span class="cp-toggle-label">
              <span>壁纸播放器样机（实验）</span>
              <i>透明全屏近似融合 · 封面取色歌词 + 极简控件 · 默认关，不替代定版形态</i>
            </span>
            <input type="checkbox" :checked="uiStore.wallpaperProtoOn" @change="toggleWallpaperProto" />
          </label>
          <label class="cp-toggle">
            <span>粒子地形</span>
            <input type="checkbox" :checked="uiStore.particleTerrainOn" @change="uiStore.toggleParticleTerrain()" />
          </label>
          <label class="cp-toggle">
            <span>留白模式（T）</span>
            <input type="checkbox" :checked="uiStore.blankMode" @change="uiStore.blankMode = ($event.target as HTMLInputElement).checked" />
          </label>
          <button type="button" class="cp-action" @click="vizStore.panelOpen = true">
            <AppIcon name="particles" /><span>粒子可视化设置</span>
          </button>
          <button type="button" class="cp-action" @click="uiStore.closePanel(); uiStore.commandPaletteOpen = true">
            <AppIcon name="command" /><span>命令面板（Ctrl+K）</span>
          </button>
        </section>
      </div>
      <Transition name="cp-toast"><p v-if="toastText" class="cp-toast" role="status">{{ toastText }}</p></Transition>
    </aside>
  </Transition>

  <PlaylistNameDialog
    :open="!!nameDialog"
    :title="nameDialog?.title ?? ''"
    :initial="nameDialog?.initial ?? ''"
    :confirm-label="nameDialog?.kind === 'rename' ? '保存' : '创建'"
    @confirm="confirmNameDialog"
    @cancel="nameDialog = null"
  />

  <!-- 右下圆钮：同位开关，半藏右缘 hover 滑出，开面板变 X -->
  <button
    type="button"
    class="panel-fab"
    :class="{ 'is-open': uiStore.panelOpen }"
    :title="uiStore.panelOpen ? '关闭面板' : '打开面板'"
    :aria-label="uiStore.panelOpen ? '关闭面板' : '打开面板'"
    :aria-expanded="uiStore.panelOpen"
    @click="uiStore.togglePanel()"
  >
    <Transition name="icon-swap" mode="out-in">
      <AppIcon :key="uiStore.panelOpen ? 'close' : 'sliders'" :name="uiStore.panelOpen ? 'close' : 'sliders'" />
    </Transition>
  </button>
</template>

<style scoped>
.panel-fab {
  position: fixed;
  right: var(--chrome-side);
  bottom: var(--chrome-bottom);
  z-index: 46;
  width: 48px;
  height: 48px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  border: 1px solid var(--ui-line, rgba(255, 255, 255, 0.14));
  color: var(--text-1);
  cursor: pointer;
  /* 半藏右缘 peek：静止退后，hover 滑出浮起 */
  opacity: 0.66;
  transform: translateX(10px);
  transition: opacity var(--dur-move) var(--ease-standard), transform var(--dur-move) var(--ease-out),
    background var(--dur-fast) var(--ease-standard), color var(--dur-fast) var(--ease-standard);
}
.panel-fab:hover,
.panel-fab:focus-visible {
  opacity: 1;
  transform: translateX(0);
  color: var(--text-0);
  background: color-mix(in srgb, var(--cover-deep, #0e131b) 85%, transparent);
}
.panel-fab:active { transform: translateX(0) scale(0.94); }
.panel-fab.is-open {
  opacity: 1;
  transform: translateX(0);
  background: var(--ui-invert-bg, rgba(244, 246, 245, 0.95));
  color: var(--ui-invert-ink, #14181d);
  border-color: transparent;
}
.panel-fab svg { width: 19px; height: 19px; display: block; }
.icon-swap-enter-active,
.icon-swap-leave-active { transition: opacity var(--dur-fast) var(--ease-out), transform var(--dur-fast) var(--ease-out); }
.icon-swap-enter-from { opacity: 0; transform: rotate(-40deg) scale(0.7); }
.icon-swap-leave-to { opacity: 0; transform: rotate(40deg) scale(0.7); }

.control-panel {
  position: fixed;
  right: var(--chrome-side);
  bottom: calc(var(--chrome-bottom) + 60px);
  z-index: 45;
  
  max-width: calc(100vw - 36px);
  max-height: min(640px, calc(100vh - 150px));
  display: flex;
  flex-direction: column;

  transform-origin: calc(100% - 24px) calc(100% + 36px);
  overflow: hidden;
}
.cp-panel-enter-active,
.cp-panel-leave-active {
  transition: opacity var(--dur-unfold) var(--ease-out), transform var(--dur-unfold) var(--ease-out);
}
.cp-panel-enter-from,
.cp-panel-leave-to {
  opacity: 0;
  transform: scale(0.92) translateY(10px);
}
.cp-tabs {
  display: flex;

  
}
.cp-tab {
  flex: 1;
  
  border: none;
  border-radius: 999px;
  background: transparent;

  letter-spacing: 0.06em;
  cursor: pointer;
  transition: color var(--dur-fast) var(--ease-standard), background var(--dur-fast) var(--ease-standard);
}

.cp-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  scrollbar-gutter: stable;
  
}
.cp-section { display: flex; flex-direction: column;  animation: cp-in var(--dur-move) var(--ease-out); }
@keyframes cp-in { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: translateY(0); } }
.cp-head {
  display: flex;
  align-items: center;
  justify-content: space-between;

  
  
}

.cp-empty { padding: 22px 10px; text-align: center;  font-size: 12.5px; line-height: 1.8; }
.cp-mini-btn {
  border: none;
  background: transparent;
  
  font-size: 11.5px;
  letter-spacing: 0.04em;
  cursor: pointer;
  padding: 3px 8px;
  border-radius: 999px;
  transition: color var(--dur-fast) var(--ease-standard), background var(--dur-fast) var(--ease-standard);
}

.cp-row {
  display: flex;
  align-items: center;
  gap: 11px;
  width: 100%;
  padding: 7px 9px;
  border: none;
  border-radius: 12px;
  background: transparent;
  color: var(--text-1);
  text-align: left;
  cursor: pointer;
  transition: background var(--dur-fast) var(--ease-standard), color var(--dur-fast) var(--ease-standard);
}
.cp-row:hover { background: color-mix(in srgb, var(--cover-accent, #e879c6) 10%, transparent); color: var(--ui-ink, var(--text-0)); }
.cp-row.is-current { background: color-mix(in srgb, var(--cover-accent, #e879c6) 18%, transparent); color: var(--ui-ink, var(--text-0)); }
.cp-row-no { font-size: 10.5px; color: var(--text-3); font-variant-numeric: tabular-nums; width: 18px; flex-shrink: 0; }
.cp-row-cover { width: 36px; height: 36px; border-radius: 8px; object-fit: cover; flex-shrink: 0; background: var(--bg-2); }
.cp-row-cover--empty { display: grid; place-items: center; font-family: var(--font-serif);  }
.cp-row-meta { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.cp-row-meta b { font-weight: 400; font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cp-row-meta i { font-style: normal; font-size: 11px; color: var(--text-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cp-row-time { font-size: 11px; color: var(--text-3); font-variant-numeric: tabular-nums; }
.cp-row-actions { display: flex; gap: 2px; opacity: 0; transition: opacity var(--dur-fast) var(--ease-standard); }
.cp-row:hover .cp-row-actions { opacity: 1; }
.cp-row-actions button {
  border: none; background: transparent;  font-size: 11px;
  padding: 3px 7px; border-radius: 999px; cursor: pointer;
}

.cp-row--track { cursor: default; }

.cp-pack {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  
  border: 1px solid var(--ui-line, rgba(255, 255, 255, 0.07));

  color: var(--text-1);
  text-align: left;
  cursor: pointer;
  
  transition: background var(--dur-fast) var(--ease-standard), border-color var(--dur-fast) var(--ease-standard),
    transform var(--dur-fast) var(--ease-out);
}
.cp-pack:hover { background: color-mix(in srgb, var(--cover-accent, #e879c6) 12%, transparent); color: var(--ui-ink, var(--text-0)); }
.cp-pack:active { transform: scale(0.985); }
.cp-pack.is-on {   color: var(--text-0); }
.cp-pack-meta { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.cp-pack-meta b { font-weight: 500; font-size: 14px; letter-spacing: 0.04em; }
.cp-pack-meta i { font-style: normal; font-size: 11.5px; color: var(--text-2); line-height: 1.5; }
.cp-pack-on { font-size: 10.5px; letter-spacing: 0.14em; color: var(--ui-ink, var(--text-0)); border: 1px solid color-mix(in srgb, var(--ui-ink, #f4f6f5) 35%, transparent); padding: 2px 8px; border-radius: 999px; }

.cp-action {
  display: flex;
  align-items: center;
  gap: 11px;
  width: 100%;
  padding: 10px 12px;
  border: none;
  border-radius: 12px;
  background: transparent;
  color: var(--text-1);
  font-size: 13px;
  text-align: left;
  cursor: pointer;
  transition: background var(--dur-fast) var(--ease-standard), color var(--dur-fast) var(--ease-standard);
}
.cp-action:hover:not(:disabled) { background: color-mix(in srgb, var(--cover-accent, #e879c6) 10%, transparent); color: var(--ui-ink, var(--text-0)); }
.cp-action:disabled { opacity: 0.45; cursor: wait; }

.cp-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px;
  border-radius: 12px;
  color: var(--text-1);
  font-size: 13px;
  cursor: pointer;
  transition: background var(--dur-fast) var(--ease-standard);
}
.cp-toggle:hover { background: color-mix(in srgb, var(--cover-accent, #e879c6) 10%, transparent); }
.cp-toggle input { accent-color: var(--accent-strong); width: 15px; height: 15px; cursor: pointer; }

.cp-toast {
  margin: 0 12px 12px;
  padding: 9px 14px;
  border-radius: 12px;

  font-size: 12px;
  line-height: 1.6;
  text-align: center;
}
.cp-toast-enter-active,
.cp-toast-leave-active { transition: opacity var(--dur-move) var(--ease-out), transform var(--dur-move) var(--ease-out); }
.cp-toast-enter-from,
.cp-toast-leave-to { opacity: 0; transform: translateY(6px); }
@media (prefers-reduced-motion: reduce) {
  .cp-section { animation: none; }
}

/* ===== 面板重排：实底毛玻璃不透杂字 / 分组清晰 / 漂亮 toggle / 图标统一 ===== */
.control-panel {
  width: min(384px, calc(100vw - 36px));
  border-radius: 24px;
  border: 1px solid var(--ui-line, rgba(255,255,255,.14));
  background: var(--ui-surface, linear-gradient(168deg, rgba(24,31,43,.97), rgba(13,18,27,.98) 58%));
  box-shadow: var(--ui-shadow, 0 36px 90px rgba(0,0,0,.66), inset 0 1px 0 rgba(255,255,255,.1));
}
.cp-tabs { gap: 4px; padding: 14px 14px 10px; background: color-mix(in srgb,var(--ui-ink,#f4f6f5) 3%,transparent);
  border-bottom: 1px solid var(--ui-line, rgba(255,255,255,.09)); }
.cp-tab { height: 32px; font-size: 12.5px; color: var(--ui-sub, rgba(238,243,248,.62)); }
.cp-tab:hover { color: var(--ui-ink, #fff); background: color-mix(in srgb,var(--cover-accent,#e879c6) 12%,transparent); }
.cp-tab.is-on { color: var(--ui-invert-ink, #14181d); background: var(--ui-invert-bg, #f2f5f3); font-weight: 600;
  box-shadow: 0 4px 14px rgba(0,0,0,.35); }
.cp-body { padding: 16px 14px 18px; }
.cp-section { gap: 4px; }
.cp-head { margin: 4px 8px 10px; font-size: 11px; font-weight: 700; letter-spacing: .22em;
  color: var(--ui-sub, rgba(238,243,248,.52)); text-transform: none; }
.cp-head::after { content: ''; flex: 1; height: 1px; margin-left: 12px;
   }
.cp-head--sub { margin-top: 22px; }
.cp-head .cp-mini-btn { order: 2; margin-left: 10px; }
.cp-action, .cp-toggle, .cp-row {
  padding: 12px 13px; border-radius: 14px; font-size: 13.5px; color: var(--ui-ink, rgba(242,246,250,.92));
  background: color-mix(in srgb,var(--ui-ink,#f4f6f5) 4%,transparent);
  border: 1px solid var(--ui-line, rgba(255,255,255,.055));
}
.cp-action:hover:not(:disabled), .cp-toggle:hover, .cp-row:hover {
  background: color-mix(in srgb,var(--cover-accent,#e879c6) 12%,transparent);
  color: var(--ui-ink, #fff); border-color: var(--ui-line, rgba(255,255,255,.1)); }
.cp-action svg { width: 30px; height: 30px; padding: 7px; box-sizing: border-box; flex-shrink: 0;
  border-radius: 10px; background: color-mix(in srgb,var(--ui-ink,#f4f6f5) 9%,transparent);  }
.cp-pack { padding: 15px 16px; border-radius: 16px; background: color-mix(in srgb,var(--ui-ink,#f4f6f5) 4%,transparent);
  border-color: var(--ui-line, rgba(255,255,255,.08)); margin-bottom: 8px; }

/* toggle 开关：原生 checkbox 重绘 */
.cp-toggle input[type="checkbox"] {
  appearance: none; -webkit-appearance: none; width: 46px; height: 27px; flex-shrink: 0;
  border-radius: 999px; background: color-mix(in srgb,var(--ui-ink,#f4f6f5) 16%,transparent);
  border: 1px solid var(--ui-line, rgba(255,255,255,.14));
  position: relative; cursor: pointer; transition: background .32s var(--ease-out); margin: 0;
}
.cp-toggle input[type="checkbox"]::after {
  content: ''; position: absolute; top: 2px; left: 2px; width: 21px; height: 21px; border-radius: 50%;
  background: var(--ui-ink, #f4f6f5); box-shadow: 0 2px 8px rgba(0,0,0,.45);
  transition: transform .32s var(--ease-out);
}

.cp-toggle input[type="checkbox"]:checked::after { transform: translateX(19px); }
.cp-toggle input[type="checkbox"]:focus-visible { outline: 2px solid var(--cover-accent, rgba(168,184,173,.8)); outline-offset: 2px; }
.cp-toast {  border: 1px solid var(--ui-line, rgba(255,255,255,.12)); }
.panel-fab { background: var(--ui-surface, rgba(16,22,32,.92)); border-color: var(--ui-line, rgba(255,255,255,.16)); }

/* ===== 所有 UI 随风格/封面走（2026-12-13 13:56 轮补漏网）=====
   面板壳与行底已由 global 主题层接管，但子元素小字仍吃写死的近白
   --text-*：雾字浅色包下歌手/时长/空状态几乎看不见；开关还是固定绿。
   这里只改 scoped 子元素，令牌缺席时回退旧值，不动布局与点击逻辑。 */
.cp-tabs { border-bottom-color: var(--ui-line, rgba(255,255,255,.09)); }
.cp-head::after {
  background: linear-gradient(90deg, var(--ui-line, rgba(255,255,255,.16)), transparent);
}
.cp-empty { color: var(--ui-sub, var(--text-2)); }
.cp-mini-btn { color: var(--ui-sub, var(--text-2)); }
.cp-mini-btn:hover {
  color: var(--ui-ink, var(--text-0));
  background: var(--cover-soft, rgba(255,255,255,.07));
}
.cp-row-no, .cp-row-time { color: var(--ui-faint, var(--text-3)); }
.cp-row-meta i, .cp-pack-meta i { color: var(--ui-sub, var(--text-2)); }
.cp-row-cover--empty {
  color: var(--ui-faint, var(--text-3));
  background: color-mix(in srgb, var(--cover-accent, #e879c6) 10%, transparent);
}
.cp-row-actions button { color: var(--ui-sub, var(--text-2)); }
.cp-row-actions button:hover {
  color: var(--ui-ink, var(--text-0));
  background: var(--cover-soft, rgba(255,255,255,.08));
}
/* 当前播放行：global 行底是 !important，这里同级加重才压得住 */
.cp-row.is-current {
  background: radial-gradient(90% 130% at 18% 50%,
    color-mix(in srgb, var(--cover-accent, #e879c6) 20%, transparent), transparent 82%) !important;
}
.cp-pack.is-on {
  border-color: var(--cover-accent, rgba(244,246,245,.55)) !important;
  background: var(--cover-soft, rgba(255,255,255,.11)) !important;
}
.cp-action svg { color: var(--ui-sub, rgba(242,246,250,.55)) !important; }
.cp-action:hover:not(:disabled) svg { color: var(--cover-accent, #fff) !important; }
/* 开关：轨道吃墨色令牌（浅色包也看得见），开态吃封面色，不再固定绿 */
.cp-toggle input[type="checkbox"] {
  background: color-mix(in srgb, var(--ui-ink, #f4f6f5) 12%, transparent);
  border-color: var(--ui-line, rgba(255,255,255,.14));
}
.cp-toggle input[type="checkbox"]:checked {
  background: var(--cover-accent, #7fae8d);
  border-color: transparent;
}
.cp-toggle input[type="checkbox"]:focus-visible {
  outline-color: var(--cover-accent, rgba(168,184,173,.8));
}
.cp-toast {
  background: var(--cover-soft, rgba(255,255,255,.12));
  border-color: var(--ui-line, rgba(255,255,255,.12));
  color: var(--ui-ink, var(--text-0));
}
.cp-toggle-label {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
  text-align: left;
}
.cp-toggle-label i {
  font-style: normal;
  font-size: 11px;
  line-height: 1.5;
  color: var(--ui-sub, var(--text-2));
}
</style>
