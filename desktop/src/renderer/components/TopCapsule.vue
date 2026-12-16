<script setup lang="ts">
/**
 * 三处控件之一：顶部中央胶囊（主页/播放页/全风格位置锁死）。
 * 3.14 低风险去繁：v10 已隐藏左上歌单/返回段与分隔线，这里删掉死标记，
 * 只保留搜索与风格包入口（返回仍可 Esc / 底部胶囊箭头）。常驻退后，hover 浮起。
 */
import { computed } from 'vue'
import { useSearchStore } from '../stores/search'
import { useUiStore } from '../stores/ui'
import { stylePackDef } from '../stylePacks'
import AppIcon from './AppIcon.vue'

const searchStore = useSearchStore()
const uiStore = useUiStore()

const packName = computed(() => stylePackDef(uiStore.stylePackId).name)
</script>

<template>
  <header class="top-capsule" aria-label="顶部导航">
    <button type="button" class="tc-seg tc-search" aria-label="搜索" title="搜索音乐（QQ 音乐 / 网易云）" @click="searchStore.togglePanel()">
      <AppIcon name="search" />
      <span class="tc-search-hint">搜索歌曲</span>
    </button>
    <button type="button" class="tc-seg tc-ico" title="风格包（整套切换）" :aria-label="`风格包：${packName}`" @click="uiStore.togglePanel('style')">
      <AppIcon name="layers" />
    </button>
  </header>
</template>

<style scoped>
.top-capsule {
  position: fixed;
  top: var(--chrome-top);
  left: 50%;
  transform: translateX(-50%);
  z-index: 40;
  display: flex;
  align-items: center;
  gap: 1px;
  padding: 3px;
  border-radius: 999px;
  border: 1px solid var(--ui-line, rgba(255, 255, 255, 0.09));
  background: var(--ui-surface, rgba(9, 12, 17, 0.34));
  backdrop-filter: blur(24px) saturate(1.15);
  -webkit-backdrop-filter: blur(24px) saturate(1.15);
  box-shadow: var(--ui-shadow, 0 12px 32px rgba(0, 0, 0, 0.30), inset 0 1px 0 rgba(255, 255, 255, 0.07));
  /* 常驻退后：静止半透明贴顶，hover 浮起变实（0.74 保住 --ui-sub 小字/图标的对比度） */
  opacity: 0.74;
  transition: opacity var(--dur-move) var(--ease-standard), background var(--dur-move) var(--ease-standard),
    transform var(--dur-move) var(--ease-out);
}
.top-capsule:hover,
.top-capsule:focus-within {
  opacity: 1;
  background: color-mix(in srgb, var(--cover-deep, #0b0f15) 78%, transparent);
  transform: translateX(-50%) translateY(2px);
}
.tc-seg {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 30px;
  padding: 0 12px;
  border: none;
  border-radius: 999px;
  background: transparent;
  color: var(--ui-sub, var(--text-1));
  font-size: 12.5px;
  letter-spacing: 0.03em;
  cursor: pointer;
  white-space: nowrap;
  transition: color var(--dur-fast) var(--ease-standard), background var(--dur-fast) var(--ease-standard),
    transform var(--dur-fast) var(--ease-out);
}
/* 3.14 去繁：搜索文字提示默认收起（只留图标胶囊），hover/聚焦展开 */
.tc-search-hint {
  max-width: 0;
  opacity: 0;
  overflow: hidden;
  white-space: nowrap;
  transition: max-width var(--dur-move) var(--ease-standard), opacity var(--dur-move) var(--ease-standard);
}
.top-capsule:hover .tc-search-hint,
.top-capsule:focus-within .tc-search-hint {
  max-width: 72px;
  opacity: 1;
}
.tc-seg:hover {
  color: var(--ui-ink, var(--text-0));
  background: color-mix(in srgb, var(--ui-ink, #f4f6f5) 7%, transparent);
}
.tc-seg:active { transform: scale(0.96); }
.tc-seg svg { width: 14px; height: 14px; flex-shrink: 0; }
.tc-ico { width: 30px; padding: 0; justify-content: center; }
</style>
