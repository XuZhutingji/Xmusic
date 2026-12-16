<script setup lang="ts">
/**
 * 命令面板（0.4.0 简版，Ctrl+K）：居中玻璃面板，输入过滤命令，
 * 键盘上下 + 回车执行，Esc 关闭。命令覆盖搜歌/扫码同步/歌词模式/播放控制/会员设置。
 * z-index 80 居所有弹层之上，播放页内也可切换歌词模式。
 */
import { computed, nextTick, ref, watch } from 'vue'
import { useUiStore } from '../stores/ui'
import { usePlayerStore } from '../stores/player'
import { useSearchStore } from '../stores/search'
import { useSettingsStore } from '../stores/settings'
import { useVizStore } from '../stores/viz'
import { usePlaylistsStore } from '../stores/playlists'
import { lyricsModeDef, nextLyricsMode, type LyricsModeId } from '../lyricsModes'
import { STYLE_PACKS, stylePackDef } from '../stylePacks'
import AppIcon, { type IconName } from './AppIcon.vue'

const emit = defineEmits<{ 'open-now-playing': [] }>()

const uiStore = useUiStore()
const playerStore = usePlayerStore()
const searchStore = useSearchStore()
const settingsStore = useSettingsStore()
const vizStore = useVizStore()
const playlistsStore = usePlaylistsStore()

interface Command {
  id: string
  label: string
  hint: string
  icon: IconName
  keywords: string
  run: () => void
}

const query = ref('')
const activeIndex = ref(0)
const inputRef = ref<HTMLInputElement | null>(null)
const listRef = ref<HTMLElement | null>(null)

const currentMode = computed<LyricsModeId>(() =>
  uiStore.effectiveLyricsMode(playerStore.currentTrack?.id ?? '', playerStore.currentTrack ?? undefined),
)

const commands = computed<Command[]>(() => [
  {
    id: 'search',
    label: '搜索音乐',
    hint: 'QQ 音乐 + 网易云聚合，只保留原唱',
    icon: 'search',
    keywords: 'search sousuo 搜歌 查找',
    run: () => searchStore.openPanel(),
  },
  {
    id: 'sync-playlists',
    label: '扫码同步歌单',
    hint: '扫码登录后勾选要导入的本人歌单',
    icon: 'import',
    keywords: 'sync import daoru tongbu 歌单 同步 扫码',
    run: () => settingsStore.openPanel(),
  },
  {
    id: 'lyrics-mode',
    label: `切换歌词模式：${lyricsModeDef(currentMode.value).name} → ${lyricsModeDef(nextLyricsMode(currentMode.value)).name}`,
    hint: '播放页歌词舞台形态，本首歌内保持',
    icon: 'layers',
    keywords: 'lyrics mode geci moshi 歌词 模式 舞台',
    run: () => {
      const id = playerStore.currentTrack?.id
      if (id) uiStore.cycleLyricsMode(id, playerStore.currentTrack ?? undefined)
    },
  },
  ...STYLE_PACKS.map((pack): Command => ({
    id: `pack-${pack.id}`,
    label: `风格包：${pack.name}${uiStore.stylePackId === pack.id ? '（当前）' : ''}`,
    hint: `${pack.home} → ${pack.playing}`,
    icon: 'layers',
    keywords: `style pack fengge ${pack.id} ${pack.name} 风格包 整套切换`,
    run: () => uiStore.setStylePack(pack.id),
  })),
  {
    id: 'home-view',
    label: uiStore.homeView === 'carousel' ? '主界面：切换到封面墙' : '主界面：切换到雾中展柜',
    hint: '1.0.0 纵深轮播 / 封面瀑布墙',
    icon: 'layers',
    keywords: 'home view carousel wall zhanguo fengmianqiang 展柜 封面墙 主界面',
    run: () => uiStore.toggleHomeView(),
  },
  {
    id: 'theme',
    label: '切换主题空间（流光/浮名/心象/群唱/浅雾）',
    hint: '与歌词模式解耦的情绪空间',
    icon: 'particles',
    keywords: 'theme liuguang fuming xinxiang qunchang qianwu 主题 流光 浮名 心象 群唱 浅雾',
    run: () => uiStore.cycleTheme(),
  },
  {
    id: 'particle-terrain',
    label: uiStore.particleTerrainOn ? '关闭粒子地形' : '开启粒子地形',
    hint: '沉浸粒子随播放起伏',
    icon: 'particles',
    keywords: 'particle terrain lizi dixing 粒子 地形',
    run: () => uiStore.toggleParticleTerrain(),
  },
  {
    id: 'toggle-play',
    label: playerStore.isPlaying ? '暂停' : '播放',
    hint: playerStore.currentTrack
      ? `${playerStore.currentTrack.title} · ${playerStore.currentTrack.artist}`
      : '未在播放',
    icon: playerStore.isPlaying ? 'pause' : 'play',
    keywords: 'play pause bofang zanting 播放 暂停',
    run: () => playerStore.togglePlay(),
  },
  {
    id: 'next',
    label: '下一首',
    hint: '播放队列中的下一首',
    icon: 'next',
    keywords: 'next xiayishou 下一首 切歌',
    run: () => playerStore.next(),
  },
  {
    id: 'prev',
    label: '上一首',
    hint: '播放队列中的上一首',
    icon: 'prev',
    keywords: 'prev shangyishou 上一首 切歌',
    run: () => playerStore.prev(),
  },
  {
    id: 'now-playing',
    label: '打开全屏播放页',
    hint: '多模式歌词舞台，Esc 返回',
    icon: 'expand',
    keywords: 'fullscreen now playing quanping 播放页 全屏 歌词',
    run: () => emit('open-now-playing'),
  },
  {
    id: 'shuffle',
    label: playerStore.shuffle ? '关闭随机播放' : '开启随机播放',
    hint: '队列随机顺序',
    icon: 'shuffle',
    keywords: 'shuffle suiji 随机',
    run: () => playerStore.toggleShuffle(),
  },
  {
    id: 'repeat',
    label: '切换循环模式',
    hint:
      playerStore.repeatMode === 'all'
        ? '当前：列表循环'
        : playerStore.repeatMode === 'one'
          ? '当前：单曲循环'
          : '当前：不循环',
    icon: 'repeat',
    keywords: 'repeat xunhuan 循环 单曲',
    run: () => playerStore.cycleRepeat(),
  },
  {
    id: 'daily-netease',
    label: '网易云每日推荐',
    hint: '登录后拉取今日日推进封面墙',
    icon: 'sun',
    keywords: 'daily recommend meiri tuijian 每日 推荐 日推 网易云',
    run: () => {
      void window.api.fetchDaily('netease').then((r) => {
        if (r.status === 'ok') void playlistsStore.selectAfterImport(r.playlist.id)
        else settingsStore.openPanel()
      })
    },
  },
  {
    id: 'daily-qq',
    label: 'QQ 每日 30 首',
    hint: '登录后拉取今日 30 首进封面墙',
    icon: 'sun',
    keywords: 'daily qq meiri 30 每日 三十首 qq',
    run: () => {
      void window.api.fetchDaily('qq').then((r) => {
        if (r.status === 'ok') void playlistsStore.selectAfterImport(r.playlist.id)
        else settingsStore.openPanel()
      })
    },
  },
  {
    id: 'local-import',
    label: '导入本地音乐',
    hint: '扫描文件夹 mp3/flac/m4a/wav/ogg 入库',
    icon: 'folder',
    keywords: 'local import bendi yinyue 本地 文件夹 导入',
    run: () => {
      void window.api.importLocalFolder().then((r) => {
        if (r.status === 'ok') void playlistsStore.selectAfterImport(r.playlist.id)
      })
    },
  },
  {
    id: 'desktop-lyrics',
    label: uiStore.desktopLyricsOn ? '关闭桌面歌词' : '开启桌面歌词',
    hint: '置顶小窗显示当前行，可拖动/锁定穿透',
    icon: 'lyrics',
    keywords: 'desktop lyrics zhuomian geci 桌面 歌词 小窗',
    run: () => { void uiStore.toggleDesktopLyrics() },
  },
  {
    id: 'wallpaper-proto',
    label: uiStore.wallpaperProtoOn ? '关闭壁纸播放器样机（实验）' : '开启壁纸播放器样机（实验）',
    hint: '透明全屏近似桌面融合 · 默认关 · 非真壁纸层',
    icon: 'expand',
    keywords: 'wallpaper bizi proto yangji 壁纸 播放器 样机 桌面 融合 实验',
    run: () => { void uiStore.toggleWallpaperProto() },
  },
  {
    id: 'settings',
    label: '会员账号设置',
    hint: '粘贴本人 QQ / 网易云会员 Cookie',
    icon: 'user',
    keywords: 'vip cookie huiyuan zhanghao 会员 账号 设置',
    run: () => settingsStore.openPanel(),
  },
  {
    id: 'viz',
    label: '粒子设置',
    hint: '背景粒子雾形态与密度',
    icon: 'particles',
    keywords: 'viz particles lizi 粒子 背景',
    run: () => { vizStore.panelOpen = true },
  },
])

const filtered = computed(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return commands.value
  return commands.value.filter(
    (c) => c.label.toLowerCase().includes(q) || c.keywords.includes(q) || c.hint.includes(q),
  )
})

watch(
  () => uiStore.commandPaletteOpen,
  (open) => {
    if (open) {
      query.value = ''
      activeIndex.value = 0
      void nextTick(() => inputRef.value?.focus())
    }
  },
)

watch(query, () => {
  activeIndex.value = 0
})

function close() {
  uiStore.closeCommandPalette()
}

function runAt(index: number) {
  const cmd = filtered.value[index]
  if (!cmd) return
  close()
  cmd.run()
}

function scrollActiveIntoView() {
  void nextTick(() => {
    listRef.value
      ?.querySelector<HTMLElement>('.cmd-row.is-active')
      ?.scrollIntoView({ block: 'nearest' })
  })
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    close()
  } else if (event.key === 'ArrowDown') {
    event.preventDefault()
    if (filtered.value.length > 0) {
      activeIndex.value = (activeIndex.value + 1) % filtered.value.length
      scrollActiveIntoView()
    }
  } else if (event.key === 'ArrowUp') {
    event.preventDefault()
    if (filtered.value.length > 0) {
      activeIndex.value =
        (activeIndex.value - 1 + filtered.value.length) % filtered.value.length
      scrollActiveIntoView()
    }
  } else if (event.key === 'Enter') {
    event.preventDefault()
    runAt(activeIndex.value)
  }
}
</script>

<template>
  <Transition name="cmd-palette">
    <div
      v-if="uiStore.commandPaletteOpen"
      class="cmd-mask"
      @click.self="close"
      @keydown="onKeydown"
    >
      <div class="cmd-panel" role="dialog" aria-label="命令面板">
        <div class="cmd-input-row">
          <AppIcon name="command" class="cmd-input-icon" />
          <input
            ref="inputRef"
            v-model="query"
            class="cmd-input"
            type="text"
            placeholder="输入命令：搜歌、同步歌单、歌词模式、播放…"
            aria-label="命令搜索"
          />
          <kbd class="cmd-esc">Esc</kbd>
        </div>
        <div ref="listRef" class="cmd-list" role="listbox">
          <button
            v-for="(cmd, index) in filtered"
            :key="cmd.id"
            type="button"
            class="cmd-row"
            :class="{ 'is-active': index === activeIndex }"
            role="option"
            :aria-selected="index === activeIndex"
            @mouseenter="activeIndex = index"
            @click="runAt(index)"
          >
            <span class="cmd-row-icon"><AppIcon :name="cmd.icon" /></span>
            <span class="cmd-row-meta">
              <span class="cmd-row-label">{{ cmd.label }}</span>
              <span class="cmd-row-hint">{{ cmd.hint }}</span>
            </span>
          </button>
          <p v-if="filtered.length === 0" class="cmd-empty">没有匹配的命令</p>
        </div>
        <p class="cmd-foot">↑↓ 选择 · 回车执行 · Ctrl+K 开关</p>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.cmd-mask {
  position: fixed;
  inset: 0;
  z-index: 80;
  display: flex;
  justify-content: center;
  align-items: flex-start;
  padding: 13vh 24px 24px;
  background: color-mix(in srgb, var(--cover-deep, #04060a) 55%, transparent);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
}

.cmd-palette-enter-active,
.cmd-palette-leave-active {
  transition: opacity 260ms var(--ease-soft);
}

.cmd-palette-enter-active .cmd-panel,
.cmd-palette-leave-active .cmd-panel {
  transition: opacity 280ms var(--ease-soft), transform 280ms var(--ease-soft);
}

.cmd-palette-enter-from,
.cmd-palette-leave-to {
  opacity: 0;
}

.cmd-palette-enter-from .cmd-panel {
  opacity: 0;
  transform: translateY(10px) scale(0.98);
}

.cmd-palette-leave-to .cmd-panel {
  opacity: 0;
  transform: translateY(6px) scale(0.99);
}

.cmd-panel {
  width: min(560px, calc(100vw - 48px));
  border: 1px solid var(--ui-line, rgba(255, 255, 255, 0.12));
  border-radius: 18px;
  background: var(--ui-surface, rgba(12, 15, 21, 0.88));
  backdrop-filter: blur(28px) saturate(1.3);
  -webkit-backdrop-filter: blur(28px) saturate(1.3);
  box-shadow: var(--ui-shadow, 0 36px 88px rgba(0, 0, 0, 0.62));
  overflow: hidden;
  will-change: transform, opacity;
}

.cmd-input-row {
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 15px 18px;
  border-bottom: 1px solid var(--ui-line, rgba(255, 255, 255, 0.07));
}

.cmd-input-icon {
  width: 18px;
  height: 18px;
  flex-shrink: 0;
  color: var(--cover-accent, var(--pink));
}

.cmd-input {
  flex: 1;
  min-width: 0;
  border: none;
  background: transparent;
  outline: none;
  color: var(--ui-ink, rgba(255, 255, 255, 0.94));
  font-size: 15px;
  letter-spacing: 0.02em;
  user-select: text;
}

.cmd-input::placeholder {
  color: var(--ui-faint, rgba(255, 255, 255, 0.34));
}

.cmd-esc {
  padding: 2px 7px;
  border: 1px solid var(--ui-line, rgba(255, 255, 255, 0.14));
  border-radius: 5px;
  font-family: inherit;
  font-size: 10.5px;
  color: var(--ui-sub, rgba(255, 255, 255, 0.45));
}

.cmd-list {
  max-height: min(420px, 52vh);
  overflow-y: auto;
  scrollbar-gutter: stable;
  padding: 7px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.cmd-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 9px 11px;
  border: none;
  border-radius: 11px;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
  transition: background var(--dur) var(--ease-soft), transform var(--dur-fast) var(--ease-soft);
}

.cmd-row.is-active {
  background: color-mix(in srgb, var(--cover-accent, #e879c6) 16%, transparent);
}

.cmd-row:active {
  transform: scale(0.99);
}

.cmd-row-icon {
  width: 32px;
  height: 32px;
  flex-shrink: 0;
  display: grid;
  place-items: center;
  border: 1px solid var(--ui-line, rgba(255, 255, 255, 0.09));
  border-radius: 9px;
  background: color-mix(in srgb, var(--ui-ink, #f4f6f5) 4%, transparent);
  color: var(--ui-sub, rgba(255, 255, 255, 0.72));
  transition: color var(--dur) var(--ease-soft), border-color var(--dur) var(--ease-soft);
}

.cmd-row.is-active .cmd-row-icon {
  color: var(--cover-accent, var(--pink));
  border-color: color-mix(in srgb, var(--cover-accent, var(--pink, #e879c6)) 55%, transparent);
}

.cmd-row-icon svg {
  width: 16px;
  height: 16px;
  display: block;
}

.cmd-row-meta {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.cmd-row-label {
  font-size: 13.5px;
  color: var(--ui-ink, rgba(255, 255, 255, 0.92));
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.cmd-row-hint {
  font-size: 11.5px;
  color: var(--ui-sub, rgba(255, 255, 255, 0.42));
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.cmd-empty {
  padding: 22px 12px;
  text-align: center;
  font-size: 12.5px;
  color: var(--ui-sub, rgba(255, 255, 255, 0.42));
}

.cmd-foot {
  padding: 10px 18px 13px;
  border-top: 1px solid var(--ui-line, rgba(255, 255, 255, 0.06));
  font-size: 11px;
  letter-spacing: 0.06em;
  color: var(--ui-faint, rgba(255, 255, 255, 0.36));
}
</style>
