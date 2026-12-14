<script setup lang="ts">
/**
 * 原创极简线性图标（24×24 网格，currentColor）。
 * 替代原先的 emoji 控件图标；形状均为基础几何图形手写路径。
 */
export type IconName =
  | 'play'
  | 'pause'
  | 'prev'
  | 'next'
  | 'shuffle'
  | 'repeat'
  | 'volume'
  | 'volume-x'
  | 'particles'
  | 'expand'
  | 'chevron-down'
  | 'close'
  | 'search'
  | 'chevron-left'
  | 'chevron-right'
  | 'import'
  | 'user'
  | 'list'
  | 'queue'
  | 'layers'
  | 'command'
  | 'sun'
  | 'folder'
  | 'lyrics'
  | 'sliders'

defineProps<{ name: IconName }>()
</script>

<template>
  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
    <!-- 播放 / 暂停 / 上一首 / 下一首：实心几何形 -->
    <path v-if="name === 'play'" d="M8 5.5v13l11-6.5z" fill="currentColor" />
    <template v-else-if="name === 'pause'">
      <rect x="6.5" y="5" width="3.6" height="14" fill="currentColor" />
      <rect x="13.9" y="5" width="3.6" height="14" fill="currentColor" />
    </template>
    <template v-else-if="name === 'prev'">
      <rect x="5" y="5.5" width="2.4" height="13" fill="currentColor" />
      <path d="M19 5.5v13L9.5 12z" fill="currentColor" />
    </template>
    <template v-else-if="name === 'next'">
      <path d="M5 5.5v13L14.5 12z" fill="currentColor" />
      <rect x="16.6" y="5.5" width="2.4" height="13" fill="currentColor" />
    </template>

    <!-- 以下为 1.6px 线性图标 -->
    <g
      v-else
      stroke="currentColor"
      stroke-width="1.6"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <template v-if="name === 'shuffle'">
        <path d="M3.5 7h3.2c4.6 0 5.4 10 10 10h3.8" />
        <path d="M17.8 13.8 20.8 17l-3 3.2" />
        <path d="M3.5 17h3.2c1.9 0 3.1-1.7 4.3-3.8" />
        <path d="M13.4 10.6c.9-1.8 1.9-3.6 3.3-3.6h3.8" />
        <path d="M17.8 3.8 20.8 7l-3 3.2" />
      </template>
      <template v-else-if="name === 'repeat'">
        <path d="M17.5 4.5 20.5 7.5l-3 3" />
        <path d="M20.5 7.5H8a4.5 4.5 0 0 0-4.5 4.5v.5" />
        <path d="M6.5 19.5 3.5 16.5l3-3" />
        <path d="M3.5 16.5H16a4.5 4.5 0 0 0 4.5-4.5v-.5" />
      </template>
      <template v-else-if="name === 'volume'">
        <path d="M4 9.5v5h3.5L12.5 19V5L7.5 9.5z" fill="currentColor" stroke="none" />
        <path d="M15.5 9.2a4.2 4.2 0 0 1 0 5.6" />
        <path d="M18 6.8a7.6 7.6 0 0 1 0 10.4" />
      </template>
      <template v-else-if="name === 'volume-x'">
        <path d="M4 9.5v5h3.5L12.5 19V5L7.5 9.5z" fill="currentColor" stroke="none" />
        <path d="m15.8 9.8 4.4 4.4M20.2 9.8l-4.4 4.4" />
      </template>
      <template v-else-if="name === 'particles'">
        <circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" />
        <circle cx="6" cy="7" r="1" fill="currentColor" stroke="none" opacity="0.75" />
        <circle cx="18" cy="7.5" r="1.1" fill="currentColor" stroke="none" opacity="0.6" />
        <circle cx="7" cy="17.5" r="1.1" fill="currentColor" stroke="none" opacity="0.6" />
        <circle cx="17.5" cy="17" r="0.9" fill="currentColor" stroke="none" opacity="0.8" />
        <circle cx="12" cy="4.5" r="0.8" fill="currentColor" stroke="none" opacity="0.5" />
      </template>
      <template v-else-if="name === 'expand'">
        <path d="M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5" />
      </template>
      <template v-else-if="name === 'chevron-down'">
        <path d="m5.5 9.5 6.5 6.5 6.5-6.5" />
      </template>
      <template v-else-if="name === 'search'">
        <circle cx="10.5" cy="10.5" r="6.5" />
        <path d="m15.5 15.5 5 5" />
      </template>
      <template v-else-if="name === 'chevron-left'">
        <path d="m14.5 5.5-6.5 6.5 6.5 6.5" />
      </template>
      <template v-else-if="name === 'chevron-right'">
        <path d="m9.5 5.5 6.5 6.5-6.5 6.5" />
      </template>
      <template v-else-if="name === 'import'">
        <path d="M12 4v10.5M7.5 10.5 12 15l4.5-4.5" />
        <path d="M4.5 19.5h15" />
      </template>
      <template v-else-if="name === 'user'">
        <circle cx="12" cy="8" r="3.6" />
        <path d="M5 19.5c1.4-3.2 4-4.8 7-4.8s5.6 1.6 7 4.8" />
      </template>
      <template v-else-if="name === 'close'">
        <path d="m6 6 12 12M18 6 6 18" />
      </template>
      <template v-else-if="name === 'list'">
        <path d="M8.5 6h12M8.5 12h12M8.5 18h12" />
        <circle cx="4" cy="6" r="1" fill="currentColor" stroke="none" />
        <circle cx="4" cy="12" r="1" fill="currentColor" stroke="none" />
        <circle cx="4" cy="18" r="1" fill="currentColor" stroke="none" />
      </template>
      <template v-else-if="name === 'sun'">
        <circle cx="12" cy="12" r="3.6" />
        <path d="M12 3v2.2M12 18.8V21M3 12h2.2M18.8 12H21M5.6 5.6l1.6 1.6M16.8 16.8l1.6 1.6M18.4 5.6l-1.6 1.6M7.2 16.8l-1.6 1.6" />
      </template>
      <template v-else-if="name === 'folder'">
        <path d="M3.5 6.5a1.5 1.5 0 0 1 1.5-1.5h4l2 2.5h8A1.5 1.5 0 0 1 20.5 9v8a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 17z" />
      </template>
      <template v-else-if="name === 'lyrics'">
        <path d="M4 7h13M4 12h16M4 17h9" />
        <circle cx="18.5" cy="17" r="1.6" fill="currentColor" stroke="none" />
      </template>
      <template v-else-if="name === 'queue'">
        <path d="M3.5 6h13M3.5 10.5h13M3.5 15h8" />
        <path d="M15.5 14.5v6l5-3z" fill="currentColor" stroke="none" />
      </template>
      <template v-else-if="name === 'layers'">
        <path d="m12 3.5 9 4.5-9 4.5-9-4.5z" />
        <path d="m3.8 12.6 8.2 4.1 8.2-4.1" />
        <path d="m3.8 16.8 8.2 4.1 8.2-4.1" />
      </template>
      <template v-else-if="name === 'sliders'">
        <path d="M4 7h9M17 7h3M4 12h3M11 12h9M4 17h11M19 17h1" />
        <circle cx="15" cy="7" r="2" />
        <circle cx="9" cy="12" r="2" />
        <circle cx="17" cy="17" r="2" />
      </template>
      <template v-else-if="name === 'command'">
        <path d="M9 9V5.5a2.5 2.5 0 1 0-2.5 2.5H9zm0 0v6m0-6h6m-6 6H6.5A2.5 2.5 0 1 0 9 17.5V15zm6 0v2.5a2.5 2.5 0 1 0 2.5-2.5H15zm0 0V9m0 6h-6m6-6h2.5A2.5 2.5 0 1 0 15 6.5V9z" />
      </template>
    </g>
  </svg>
</template>
