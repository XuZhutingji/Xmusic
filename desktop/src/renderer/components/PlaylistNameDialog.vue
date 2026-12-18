<script setup lang="ts">
/**
 * 应用内歌单名弹窗（桌面版，搬手机端 openPrompt/confirmPrompt 方案）：
 * Electron 渲染进程不支持 window.prompt（调用即抛错、无提示），
 * 新建/重命名歌单此前三处全走 prompt，点了大概率没反应。
 * 空名禁用确认，Enter 确认、Esc/点遮罩取消，打开自动聚焦并全选。
 */
import { nextTick, ref, watch } from 'vue'

const props = withDefaults(
  defineProps<{ open: boolean; title: string; initial?: string; confirmLabel?: string }>(),
  { initial: '', confirmLabel: '创建' },
)
const emit = defineEmits<{ confirm: [name: string]; cancel: [] }>()

const value = ref('')
const inputRef = ref<HTMLInputElement | null>(null)

watch(
  () => props.open,
  (open) => {
    if (!open) return
    value.value = props.initial
    void nextTick(() => {
      inputRef.value?.focus()
      inputRef.value?.select()
    })
  },
)

function confirm() {
  const name = value.value.trim()
  if (!name) return
  emit('confirm', name)
}
</script>

<template>
  <Teleport to="body">
    <Transition name="pnd">
      <div v-if="open" class="playlist-name-dialog" @click.self="emit('cancel')">
        <section class="pnd-card" role="dialog" aria-modal="true" :aria-label="title">
          <h2 class="pnd-title">{{ title }}</h2>
          <input
            ref="inputRef"
            v-model="value"
            class="pnd-field"
            type="text"
            maxlength="60"
            placeholder="歌单名称"
            @keyup.enter="confirm"
            @keyup.esc="emit('cancel')"
          />
          <div class="pnd-actions">
            <button type="button" class="pnd-btn pnd-btn--ghost" @click="emit('cancel')">取消</button>
            <button type="button" class="pnd-btn" :disabled="!value.trim()" @click="confirm">
              {{ confirmLabel }}
            </button>
          </div>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.playlist-name-dialog {
  position: fixed;
  inset: 0;
  z-index: 200;
  background: rgba(4, 6, 10, 0.62);
  display: grid;
  place-items: center;
  padding: 24px;
}
.pnd-card {
  width: min(420px, 100%);
  color: var(--ui-ink, #eef1f6);
  background: var(--ui-surface, rgba(17, 21, 30, 0.97));
  border: 1px solid var(--ui-line, rgba(255, 255, 255, 0.12));
  border-radius: 24px;
  padding: 22px;
  box-shadow: var(--ui-shadow, 0 24px 64px rgba(0, 0, 0, 0.5));
}
.pnd-title {
  font-size: 18px;
  font-weight: 800;
  margin: 0 0 16px;
}
.pnd-field {
  width: 100%;
  box-sizing: border-box;
  padding: 12px 14px;
  border-radius: 14px;
  border: 1px solid var(--ui-line, rgba(255, 255, 255, 0.18));
  background: color-mix(in srgb, var(--ui-ink, #eef1f6) 6%, transparent);
  color: var(--ui-ink, #eef1f6);
  font-size: 15px;
  outline: none;
}
.pnd-field:focus {
  border-color: var(--cover-accent, #e879c6);
}
.pnd-actions {
  display: flex;
  gap: 10px;
  margin-top: 16px;
}
.pnd-btn {
  flex: 1;
  padding: 11px 0;
  border-radius: 999px;
  border: 1px solid transparent;
  background: var(--cover-accent, #e879c6);
  color: #14161c;
  font-size: 14px;
  font-weight: 700;
  cursor: pointer;
  transition: transform var(--dur-press, 120ms) var(--ease-soft, ease), opacity 160ms ease;
}
.pnd-btn:active:not(:disabled) {
  transform: scale(0.97);
}
.pnd-btn:disabled {
  opacity: 0.4;
  cursor: default;
}
.pnd-btn--ghost {
  background: transparent;
  border-color: var(--ui-line, rgba(255, 255, 255, 0.22));
  color: var(--ui-ink, #eef1f6);
  font-weight: 500;
}
.pnd-enter-active,
.pnd-leave-active {
  transition: opacity 0.3s var(--ease, ease);
}
.pnd-enter-active .pnd-card,
.pnd-leave-active .pnd-card {
  transition: transform 0.35s var(--ease, ease);
}
.pnd-enter-from,
.pnd-leave-to {
  opacity: 0;
}
.pnd-enter-from .pnd-card,
.pnd-leave-to .pnd-card {
  transform: translateY(18px) scale(0.97);
}
</style>
