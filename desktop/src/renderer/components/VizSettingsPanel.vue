<script setup lang="ts">
/**
 * 阶段 4 · 粒子设置面板（参考 Prism Particle Radio 右侧参数面板）：
 * 模式切换 / 粒子密度 3000–40000 / 随乐感应 MOTION 0–200% /
 * 粒子形状 / 粒子颜色（含跟随曲目自动轮换）/ 总开关。
 * 全部操作只写 viz store，渲染侧由 VizBackground 统一应用。
 */
import { computed } from 'vue'
import { useVizStore, VIZ_SHAPES, PARTICLE_MIN, PARTICLE_MAX, MOTION_MAX } from '../stores/viz'
import { VIZ_MODES } from '../viz/geometry'
import { VIZ_THEMES } from '../viz/themes'
import AppIcon from './AppIcon.vue'

const vizStore = useVizStore()

const motionPercent = computed(() => Math.round(vizStore.motion * 100))
const countScaled = computed(() => Math.round(vizStore.particleCount / 100))

function onCountInput(event: Event) {
  vizStore.particleCount = Number((event.target as HTMLInputElement).value) * 100
}

function onMotionInput(event: Event) {
  vizStore.motion = Number((event.target as HTMLInputElement).value) / 100
}
</script>

<template>
  <transition name="viz-panel">
    <aside v-if="vizStore.panelOpen" class="viz-panel glass" role="dialog" aria-label="粒子可视化设置">
      <header class="vizp-head">
        <strong>粒子可视化</strong>
        <button type="button" class="btn-icon" title="收起面板" @click="vizStore.panelOpen = false">
          <AppIcon name="close" />
        </button>
      </header>

      <p v-if="vizStore.usingFallback" class="vizp-fallback">
        当前环境 WebGL 不可用，已降级为 Canvas 2D 简化粒子（2000 点）。
      </p>

      <section class="vizp-group">
        <span class="vizp-label">模式</span>
        <div class="vizp-seg">
          <button
            v-for="m in VIZ_MODES"
            :key="m.id"
            type="button"
            class="vizp-seg-btn"
            :class="{ 'is-on': vizStore.mode === m.id }"
            @click="vizStore.mode = m.id"
          >
            {{ m.name }}
          </button>
        </div>
      </section>

      <section class="vizp-group">
        <span class="vizp-label">粒子密度 <em>{{ vizStore.particleCount.toLocaleString() }}</em></span>
        <input
          class="vizp-range"
          type="range"
          :min="PARTICLE_MIN / 100"
          :max="PARTICLE_MAX / 100"
          step="10"
          :value="countScaled"
          aria-label="粒子数量"
          @input="onCountInput"
        />
      </section>

      <section class="vizp-group">
        <span class="vizp-label">随乐感应 <em>{{ motionPercent }}%</em></span>
        <input
          class="vizp-range"
          type="range"
          min="0"
          :max="MOTION_MAX * 100"
          step="5"
          :value="motionPercent"
          aria-label="随乐感应强度"
          @input="onMotionInput"
        />
      </section>

      <section class="vizp-group">
        <span class="vizp-label">粒子形状</span>
        <div class="vizp-seg">
          <button
            v-for="s in VIZ_SHAPES"
            :key="s.id"
            type="button"
            class="vizp-seg-btn"
            :class="{ 'is-on': vizStore.shape === s.id }"
            @click="vizStore.shape = s.id"
          >
            {{ s.name }}
          </button>
        </div>
      </section>

      <section class="vizp-group">
        <span class="vizp-label">粒子颜色</span>
        <div class="vizp-themes">
          <button
            type="button"
            class="vizp-theme-btn"
            :class="{ 'is-on': vizStore.themeId === 'auto' }"
            title="跟随曲目自动轮换"
            @click="vizStore.themeId = 'auto'"
          >
            <span class="vizp-swatch vizp-swatch--auto">A</span>
            跟随曲目
          </button>
          <button
            v-for="t in VIZ_THEMES"
            :key="t.id"
            type="button"
            class="vizp-theme-btn"
            :class="{ 'is-on': vizStore.themeId === t.id }"
            :title="t.name"
            @click="vizStore.themeId = t.id"
          >
            <span class="vizp-swatch" :style="{ background: t.swatch }"></span>
            {{ t.name }}
          </button>
        </div>
      </section>

      <footer class="vizp-foot">
        <button type="button" class="btn btn-small" @click="vizStore.cycleMode()">切换模式</button>
        <button
          type="button"
          class="btn btn-small"
          :class="{ 'btn-primary': !vizStore.enabled }"
          @click="vizStore.enabled = !vizStore.enabled"
        >
          {{ vizStore.enabled ? '关闭粒子' : '开启粒子' }}
        </button>
      </footer>
    </aside>
  </transition>
</template>

<style scoped>
.viz-panel {
  position: fixed;
  /* 0.4.0：入口在左上浮动钮组，面板贴其右侧展开；播放页内仍可达 */
  left: 68px;
  top: 52px;
  z-index: 55;
  width: 262px;
  padding: 18px;
  border-radius: var(--ui-radius, var(--radius-panel));
  /* 随风格包/封面走：此前整块写死深色实底，不在 global 主题面板名单里，
     雾面浅色包下是一块深板子、也不跟封面色；令牌缺席时回退旧值 */
  background: var(--ui-surface, var(--bg-panel));
  border: 1px solid var(--ui-line, transparent);
  color: var(--ui-ink, var(--text-0));
  backdrop-filter: blur(var(--ui-blur, 20px)) saturate(1.3);
  -webkit-backdrop-filter: blur(var(--ui-blur, 20px)) saturate(1.3);
  box-shadow: var(--ui-shadow, 0 28px 72px rgba(0, 0, 0, 0.5));
  transition: background .6s var(--ease-soft), border-color .6s var(--ease-soft), color .6s var(--ease-soft);
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.vizp-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 13.5px;
  font-weight: 400;
  letter-spacing: 0.06em;
}

.vizp-fallback {
  padding: 8px 10px;
  border-radius: var(--radius-input);
  background: var(--danger-weak);
  border: 1px solid color-mix(in srgb, var(--danger, #e2685f) 30%, transparent);
  color: color-mix(in srgb, var(--danger, #e2685f) 55%, #fff);
  font-size: 11.5px;
  line-height: 1.6;
}

.vizp-group {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.vizp-label {
  font-size: 11.5px;
  letter-spacing: 0.1em;
  color: var(--ui-sub, var(--text-2));
}

.vizp-label em {
  float: right;
  font-style: normal;
  letter-spacing: 0;
  color: var(--cover-accent, var(--accent-strong));
  font-variant-numeric: tabular-nums;
}

.vizp-seg {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: 1fr;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--ui-line, var(--line));
  border-radius: var(--radius-input);
}

.vizp-seg-btn {
  height: 27px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--ui-sub, var(--text-2));
  font-size: 12px;
  cursor: pointer;
  transition: color var(--dur) var(--ease-soft), background var(--dur) var(--ease-soft);
}

.vizp-seg-btn:hover {
  color: var(--ui-ink, var(--text-0));
}

.vizp-seg-btn.is-on {
  background: color-mix(in srgb, var(--cover-accent, #ffffff) 16%, transparent);
  color: var(--ui-ink, var(--text-0));
}

.vizp-range {
  width: 100%;
  height: 14px;
  appearance: none;
  -webkit-appearance: none;
  background: transparent;
  outline: none;
  cursor: pointer;
}

.vizp-range::-webkit-slider-runnable-track {
  height: 1px;
  background: var(--ui-line, rgba(255, 255, 255, 0.16));
}

.vizp-range::-webkit-slider-thumb {
  appearance: none;
  -webkit-appearance: none;
  width: 10px;
  height: 10px;
  margin-top: -4.5px;
  border-radius: 50%;
  background: var(--cover-accent, rgba(244, 246, 245, 0.85));
}

.vizp-themes {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.vizp-theme-btn {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 27px;
  padding: 0 11px;
  border: 1px solid var(--ui-line, var(--line));
  border-radius: 999px;
  background: transparent;
  color: var(--ui-sub, var(--text-2));
  font-size: 11.5px;
  cursor: pointer;
  transition: color var(--dur) var(--ease-soft), border-color var(--dur) var(--ease-soft);
}

.vizp-theme-btn:hover {
  color: var(--ui-ink, var(--text-0));
}

.vizp-theme-btn.is-on {
  border-color: color-mix(in srgb, var(--cover-accent, #a8b8ad) 60%, transparent);
  color: var(--cover-accent, var(--accent-strong));
}

.vizp-swatch {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  filter: saturate(0.6);
}

.vizp-swatch--auto {
  display: grid;
  place-items: center;
  background: linear-gradient(135deg, var(--ui-ink, #d8ded9), var(--cover-accent, #77847c));
  color: var(--ui-invert-ink, #14181d);
  font-size: 7.5px;
  font-weight: 600;
}

.vizp-foot {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  padding-top: 14px;
  border-top: 1px solid var(--ui-line, var(--line));
}

.viz-panel-enter-active,
.viz-panel-leave-active {
  transition: opacity 300ms var(--ease-soft),
    transform 300ms var(--ease-soft);
}

.viz-panel-enter-from,
.viz-panel-leave-to {
  opacity: 0;
  transform: translateY(8px);
}
</style>
