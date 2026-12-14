<script setup lang="ts">
/**
 * 全应用统一封面图（0.3.0 真机反馈修复）：
 * - http 封面自动升级 https（网易云 picUrl 是 http，CSP img-src 只放行
 *   https，旧库里已存的 http 封面同样靠这里救回，不出破图）
 * - referrerpolicy="no-referrer"：QQ/网易云图床对带外站 Referer 的请求
 *   可能 403，不带 Referer 最稳
 * - 加载失败或无封面时显示首字渐变占位，绝不露破图图标
 * 尺寸/圆角由调用方传入的 class 决定（父组件 scoped 样式作用于根元素）。
 */
import { computed, ref, watch } from 'vue'

const props = withDefaults(
  defineProps<{
    src?: string
    alt?: string
    /** 占位首字来源（歌名/歌单名） */
    initial?: string
    /** 占位时附加的 class（调用方的 --empty 变体） */
    emptyClass?: string
    lazy?: boolean
  }>(),
  { src: '', alt: '', initial: '', emptyClass: '', lazy: false },
)

const failed = ref(false)
const normalizedSrc = computed(() => (props.src ?? '').replace(/^http:\/\//i, 'https://'))
const showImg = computed(() => Boolean(normalizedSrc.value) && !failed.value)
const initialChar = computed(() => props.initial.trim().charAt(0) || 'X')

watch(normalizedSrc, () => {
  failed.value = false
})
</script>

<template>
  <img
    v-if="showImg"
    :src="normalizedSrc"
    :alt="alt"
    :loading="lazy ? 'lazy' : undefined"
    decoding="async"
    draggable="false"
    referrerpolicy="no-referrer"
    @error="failed = true"
  />
  <span v-else :class="['cover-img-empty', emptyClass]" aria-hidden="true">{{ initialChar }}</span>
</template>

<style scoped>
/* 2.6.0 根因修复：封面根元素必须自带尺寸约束。此前 img 无宽高，按原图
   自然尺寸撑爆父容器（雾面封面溢出整屏、歌名被压到胶囊上）；封面加载
   失败时占位 span 也无尺寸，只剩深色空框，看起来像黑屏竖条。
   调用方传入的 class 仍可覆盖（父 scoped 选择器特异性更高）。 */
img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.cover-img-empty {
  display: grid;
  place-items: center;
  width: 100%;
  height: 100%;
  min-height: 100%;
  font-family: var(--font-serif);
  color: rgba(255, 255, 255, 0.82);
  background:
    radial-gradient(120% 120% at 28% 18%, rgba(168, 184, 173, 0.34), transparent 55%),
    linear-gradient(155deg, #39424c 0%, #1c222a 52%, #10141a 100%);
}
</style>
