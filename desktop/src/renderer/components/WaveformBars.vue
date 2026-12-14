<script setup lang="ts">
/**
 * 播放波形条（0.5.0 气泡水元素）：竖条中间高、两端低，
 * 播放时 CSS 动画错峰律动，暂停时缓缓落回低位。纯 transform 动画。
 */
withDefaults(defineProps<{ playing?: boolean; bars?: number }>(), {
  playing: false,
  bars: 9,
})
</script>

<template>
  <span class="waveform" :class="{ 'is-playing': playing }" aria-hidden="true">
    <i
      v-for="i in bars"
      :key="i"
      :style="{
        '--bar-i': String(i - 1),
        '--bar-peak': String(0.45 + 0.55 * (1 - Math.abs(i - 1 - (bars - 1) / 2) / ((bars - 1) / 2 || 1))),
      }"
    ></i>
  </span>
</template>

<style scoped>
.waveform {
  display: inline-flex;
  align-items: center;
  gap: 2.5px;
  height: 18px;
}

.waveform i {
  display: block;
  width: 2.5px;
  height: 100%;
  border-radius: 2px;
  background: var(--cover-accent, #e879c6);
  transform-origin: center;
  transform: scaleY(0.16);
  transition: transform 520ms var(--ease-soft), background 600ms var(--ease-soft);
}

.waveform.is-playing i {
  animation: waveform-dance 0.9s ease-in-out infinite alternate;
  animation-delay: calc(var(--bar-i) * -0.11s);
}

@keyframes waveform-dance {
  from { transform: scaleY(calc(var(--bar-peak) * 0.28)); }
  to { transform: scaleY(var(--bar-peak)); }
}

@media (prefers-reduced-motion: reduce) {
  .waveform.is-playing i {
    animation: none;
    transform: scaleY(calc(var(--bar-peak) * 0.7));
  }
}
</style>
