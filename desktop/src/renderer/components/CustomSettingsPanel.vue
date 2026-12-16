<script setup lang="ts">
/**
 * 自定义设置面板（2026-12-12，结构学 Folia 莫奈自定义：预设 + 分栏细调 + 实时预览）。
 * 桌面/手机共用同一份组件（两端文件逐字一致）。面板浮在播放页之上，
 * 背景就是当前播放页，拖滑杆立刻看到变化。参数见 customSettings.ts。
 */
import { ref } from 'vue'
import {
  custom, setCustom, applyPreset, resetCustom,
  CUSTOM_PRESETS, CUSTOM_FONTS, type CustomSettings,
} from '../customSettings'

const SECTIONS = [
  { id: 'preset', name: '预设' },
  { id: 'anim', name: '歌词动画' },
  { id: 'bg', name: '背景' },
  { id: 'font', name: '字体' },
  { id: 'sub', name: '字幕' },
  { id: 'global', name: '全局' },
] as const
type SectionId = (typeof SECTIONS)[number]['id']
const section = ref<SectionId>('preset')

function num(key: keyof CustomSettings, e: Event): void {
  setCustom(key, Number((e.target as HTMLInputElement).value) as never)
}
function bool(key: keyof CustomSettings, e: Event): void {
  setCustom(key, (e.target as HTMLInputElement).checked as never)
}
/* 背景压暗：滑杆值=压暗程度（往右更暗），bgDarken 存的是亮度，取反 */
function darken(e: Event): void {
  setCustom('bgDarken', 1 - Number((e.target as HTMLInputElement).value))
}
const pct = (v: number) => `${Math.round(v * 100)}%`
</script>

<template>
  <div class="custom-settings">
    <nav class="cs-sections" role="tablist" aria-label="自定义分类">
      <button
        v-for="s in SECTIONS" :key="s.id" type="button" role="tab"
        class="cs-section-tab" :class="{ 'is-on': section === s.id }"
        :aria-selected="section === s.id" @click="section = s.id"
      >{{ s.name }}</button>
    </nav>

    <!-- 预设：一键整套生效 -->
    <div v-if="section === 'preset'" class="cs-body">
      <button
        v-for="p in CUSTOM_PRESETS" :key="p.id" type="button"
        class="cs-preset" :class="{ 'is-on': custom.presetId === p.id }"
        @click="applyPreset(p.id)"
      >
        <span class="cs-preset-chip" :style="{ background: p.chip }" aria-hidden="true"></span>
        <span class="cs-preset-meta"><b>{{ p.name }}</b><i>{{ p.hint }}</i></span>
        <span v-if="custom.presetId === p.id" class="cs-on-badge">当前</span>
      </button>
      <p v-if="custom.presetId === 'custom'" class="cs-hint">已手动细调（自定义参数）。点任一预设可整套覆盖。</p>
      <p class="cs-hint">预设点选整套生效：形态、背景雾层、字体一起切（定版原样不切形态）；细调在各分栏里，拖动时背景实时预览。</p>
    </div>

    <!-- 歌词动画 -->
    <div v-else-if="section === 'anim'" class="cs-body">
      <label class="cs-row"><span>动画强度</span><b>{{ pct(custom.animIntensity) }}</b>
        <input type="range" min="0.2" max="2.2" step="0.01" :value="custom.animIntensity" @input="num('animIntensity', $event)" /></label>
      <label class="cs-row"><span>镜头运动强度</span><b>{{ pct(custom.cameraIntensity) }}</b>
        <input type="range" min="0" max="2.2" step="0.01" :value="custom.cameraIntensity" @input="num('cameraIntensity', $event)" /></label>
      <label class="cs-row"><span>文字动势</span><b>{{ pct(custom.textMomentum) }}</b>
        <input type="range" min="0.2" max="2.2" step="0.01" :value="custom.textMomentum" @input="num('textMomentum', $event)" /></label>
      <label class="cs-toggle"><span>逐字律动</span>
        <input type="checkbox" :checked="custom.charRhythm" @change="bool('charRhythm', $event)" /></label>
    </div>

    <!-- 背景 -->
    <div v-else-if="section === 'bg'" class="cs-body">
      <label class="cs-row"><span>背景模糊</span><b>{{ Math.round(custom.bgBlur) }}px</b>
        <input type="range" min="0" max="80" step="1" :value="custom.bgBlur" @input="num('bgBlur', $event)" /></label>
      <label class="cs-row"><span>背景压暗</span><b>{{ pct(1 - custom.bgDarken) }}</b>
        <input type="range" min="0" max="0.95" step="0.01" :value="1 - custom.bgDarken" @input="darken($event)" /></label>
      <label class="cs-row"><span>光晕强度</span><b>{{ pct(custom.glowIntensity) }}</b>
        <input type="range" min="0" max="3" step="0.01" :value="custom.glowIntensity" @input="num('glowIntensity', $event)" /></label>
      <label class="cs-row"><span>氛围浓度</span><b>{{ pct(custom.atmosphere) }}</b>
        <input type="range" min="0.2" max="2.6" step="0.01" :value="custom.atmosphere" @input="num('atmosphere', $event)" /></label>
    </div>

    <!-- 字体 -->
    <div v-else-if="section === 'font'" class="cs-body">
      <div class="cs-fonts" role="group" aria-label="字体选择">
        <button
          v-for="f in CUSTOM_FONTS" :key="f.id" type="button"
          class="cs-font" :class="{ 'is-on': custom.fontId === f.id }"
          :style="{ fontFamily: f.stack }"
          @click="setCustom('fontId', f.id)"
        >{{ f.name }} · 歌词</button>
      </div>
      <label class="cs-row"><span>字号</span><b>{{ pct(custom.fontScale) }}</b>
        <input type="range" min="0.55" max="1.7" step="0.01" :value="custom.fontScale" @input="num('fontScale', $event)" /></label>
      <label class="cs-row"><span>字重</span><b>{{ custom.fontWeight }}</b>
        <input type="range" min="300" max="900" step="100" :value="custom.fontWeight" @input="num('fontWeight', $event)" /></label>
      <label class="cs-row"><span>字距</span><b>{{ custom.letterSpacing.toFixed(2) }}em</b>
        <input type="range" min="-0.05" max="0.5" step="0.01" :value="custom.letterSpacing" @input="num('letterSpacing', $event)" /></label>
    </div>

    <!-- 字幕 -->
    <div v-else-if="section === 'sub'" class="cs-body">
      <label class="cs-toggle"><span>底部小字幕</span>
        <input type="checkbox" :checked="custom.subtitleOn" @change="bool('subtitleOn', $event)" /></label>
      <label class="cs-row"><span>字幕大小</span><b>{{ pct(custom.subtitleScale) }}</b>
        <input type="range" min="0.5" max="2" step="0.01" :value="custom.subtitleScale" @input="num('subtitleScale', $event)" /></label>
    </div>

    <!-- 全局 -->
    <div v-else class="cs-body">
      <label class="cs-toggle"><span>控件自动隐藏</span>
        <input type="checkbox" :checked="custom.controlsAutoHide" @change="bool('controlsAutoHide', $event)" /></label>
      <label class="cs-row"><span>动画速度</span><b>{{ pct(custom.animSpeed) }}</b>
        <input type="range" min="0.4" max="2" step="0.01" :value="custom.animSpeed" @input="num('animSpeed', $event)" /></label>
      <label class="cs-toggle"><span>性能模式（降模糊与氛围）</span>
        <input type="checkbox" :checked="custom.perfMode" @change="bool('perfMode', $event)" /></label>
    </div>

    <div class="cs-foot">
      <span class="cs-saved">参数自动保存，重启保留</span>
      <button type="button" class="cs-reset" @click="resetCustom()">恢复默认</button>
    </div>
  </div>
</template>

<style scoped>
.custom-settings { display: flex; flex-direction: column; min-height: 0; }
.cs-sections { display: flex; gap: 2px; flex-wrap: wrap; margin-bottom: 10px; }
.cs-section-tab {
  flex: 1 1 auto; height: 28px; padding: 0 6px; border: none; border-radius: 999px;
  background: color-mix(in srgb, var(--ui-ink, #f4f6f5) 5%, transparent);
  color: color-mix(in srgb, var(--ui-ink, #f4f6f5) 55%, transparent);
  font-size: 12px; letter-spacing: .04em; cursor: pointer; white-space: nowrap;
  transition: color .18s ease, background .18s ease;
}
.cs-section-tab:hover { color: var(--ui-ink, #fff); }
.cs-section-tab.is-on { color: var(--ui-invert-ink, #14181d); background: var(--ui-invert-bg, rgba(244,246,245,.92)); }
.cs-body { display: flex; flex-direction: column; gap: 4px; animation: cs-in .22s ease; }
@keyframes cs-in { from { opacity: 0; transform: translateY(5px); } to { opacity: 1; transform: none; } }
.cs-preset {
  display: flex; align-items: center; gap: 10px; width: 100%; text-align: left;
  padding: 12px 14px; margin-bottom: 6px; border-radius: 14px; cursor: pointer;
  border: 1px solid var(--ui-line, rgba(255,255,255,.07));
  background: color-mix(in srgb, var(--ui-ink, #f4f6f5) 3%, transparent);
  color: color-mix(in srgb, var(--ui-ink, #f4f6f5) 75%, transparent);
  transition: background .18s ease, border-color .18s ease;
}
.cs-preset:hover { background: color-mix(in srgb, var(--ui-ink, #f4f6f5) 6%, transparent); color: var(--ui-ink, #fff); }
.cs-preset.is-on {
  border-color: var(--cover-accent, var(--ui-line, rgba(244,246,245,.5)));
  background: color-mix(in srgb, var(--cover-accent, #e879c6) 13%, transparent);
  color: var(--ui-ink, #fff);
}
.cs-preset-meta { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.cs-preset-meta b { font-weight: 500; font-size: 14px; letter-spacing: .04em; }
.cs-preset-meta i { font-style: normal; font-size: 11.5px; color: var(--ui-sub, rgba(244,246,245,.45)); }
.cs-on-badge { font-size: 10.5px; letter-spacing: .14em; border: 1px solid color-mix(in srgb, var(--ui-ink, #f4f6f5) 35%, transparent); padding: 2px 8px; border-radius: 999px; }
.cs-hint { margin: 6px 4px 0; font-size: 11.5px; line-height: 1.7; color: var(--ui-sub, rgba(244,246,245,.42)); }
.cs-row {
  display: grid; grid-template-columns: 1fr auto; align-items: center; gap: 4px 12px;
  padding: 9px 12px; border-radius: 12px; color: var(--ui-ink, rgba(244,246,245,.78)); font-size: 13px; cursor: pointer;
}
.cs-row:hover { background: color-mix(in srgb, var(--cover-accent, #e879c6) 8%, transparent); }
.cs-row b { font-weight: 400; font-size: 12px; color: var(--ui-sub, rgba(244,246,245,.5)); font-variant-numeric: tabular-nums; }
.cs-row input[type='range'] { grid-column: 1 / -1; width: 100%; accent-color: var(--cover-accent, var(--accent-strong)); cursor: pointer; }
.cs-toggle {
  display: flex; align-items: center; justify-content: space-between;
  padding: 11px 12px; border-radius: 12px; color: var(--ui-ink, rgba(244,246,245,.78)); font-size: 13px; cursor: pointer;
}
.cs-toggle:hover { background: color-mix(in srgb, var(--cover-accent, #e879c6) 8%, transparent); }
.cs-toggle input { accent-color: var(--cover-accent, var(--accent-strong)); width: 16px; height: 16px; cursor: pointer; }
.cs-fonts { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-bottom: 6px; }
.cs-font {
  padding: 12px 8px; border-radius: 12px; cursor: pointer; font-size: 15px;
  border: 1px solid var(--ui-line, rgba(255,255,255,.08));
  background: color-mix(in srgb, var(--ui-ink, #f4f6f5) 3%, transparent);
  color: color-mix(in srgb, var(--ui-ink, #f4f6f5) 75%, transparent);
  transition: background .18s ease, border-color .18s ease;
}
.cs-font:hover { background: color-mix(in srgb, var(--ui-ink, #f4f6f5) 6%, transparent); color: var(--ui-ink, #fff); }
.cs-font.is-on {
  border-color: var(--cover-accent, var(--ui-line, rgba(244,246,245,.5)));
  background: color-mix(in srgb, var(--cover-accent, #e879c6) 13%, transparent);
  color: var(--ui-ink, #fff);
}
.cs-foot {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--ui-line, rgba(255,255,255,.07));
}
.cs-saved { font-size: 11px; color: var(--ui-faint, rgba(244,246,245,.38)); }
.cs-reset {
  border: 1px solid var(--ui-line, rgba(255,255,255,.16)); background: transparent;
  color: color-mix(in srgb, var(--ui-ink, #f4f6f5) 75%, transparent);
  font-size: 12px; padding: 6px 14px; border-radius: 999px; cursor: pointer;
  transition: color .18s ease, background .18s ease;
}
.cs-reset:hover { color: var(--ui-ink, #fff); background: color-mix(in srgb, var(--cover-accent, #e879c6) 12%, transparent); }
@media (prefers-reduced-motion: reduce) { .cs-body { animation: none; } }

/* ===== 面板字清晰（2026-12-13 用户：风格/自定义面板字糊）=====
   全局融合层把本面板字压到 11–12px / 300 字重 / alpha .42–.72 并带
   发光 text-shadow，压在透底上发虚。这里只抬字号、字重、对比并去字影，
   颜色吃 --ui-ink 派生（雾字浅色面板自动翻深字），底色/布局不动。
   !important + .custom-settings 前缀压过 global 融合层。 */
.custom-settings { text-shadow: none !important; }
.custom-settings .cs-section-tab {
  font-size: 12.5px !important; font-weight: 500 !important; height: 30px;
  color: color-mix(in srgb, var(--ui-ink, #f4f6f5) 66%, transparent) !important;
  text-shadow: none !important;
}
.custom-settings .cs-section-tab:hover { color: var(--ui-ink, #fff) !important; }
.custom-settings .cs-section-tab.is-on {
  color: var(--ui-ink, #fff) !important; font-weight: 650 !important;
  background: color-mix(in srgb, var(--ui-ink, #f4f6f5) 14%, transparent) !important;
  text-shadow: none !important;
}
.custom-settings .cs-preset {
  padding: 13px 14px; font-weight: 500 !important; text-shadow: none !important;
  color: var(--ui-ink, #f4f6f5) !important;
  background: color-mix(in srgb, var(--ui-ink, #f4f6f5) 6%, transparent) !important;
  border: 1px solid color-mix(in srgb, var(--ui-ink, #f4f6f5) 16%, transparent) !important;
}
.custom-settings .cs-preset:hover {
  background: color-mix(in srgb, var(--ui-ink, #f4f6f5) 11%, transparent) !important;
}
.custom-settings .cs-preset.is-on {
  border-color: var(--cover-accent, color-mix(in srgb, var(--ui-ink, #f4f6f5) 55%, transparent)) !important;
  background: color-mix(in srgb, var(--cover-accent, #e879c6) 13%, transparent) !important;
  color: var(--ui-ink, #fff) !important;
}
.cs-preset-chip {
  flex: none; width: 34px; height: 34px; border-radius: 10px;
  border: 1px solid color-mix(in srgb, var(--ui-ink, #f4f6f5) 22%, transparent);
  box-shadow: inset 0 1px 0 color-mix(in srgb, var(--ui-ink, #f4f6f5) 35%, transparent), 0 4px 12px rgba(0,0,0,.28);
}
.custom-settings .cs-preset-meta b { font-size: 14.5px; font-weight: 650; letter-spacing: .03em; }
.custom-settings .cs-preset-meta i {
  font-size: 12px; line-height: 1.55;
  color: color-mix(in srgb, var(--ui-ink, #f4f6f5) 76%, transparent) !important;
}
.custom-settings .cs-on-badge {
  font-size: 11px; font-weight: 600;
  color: var(--ui-ink, #fff) !important;
  border-color: color-mix(in srgb, var(--ui-ink, #f4f6f5) 45%, transparent) !important;
}
.custom-settings .cs-hint {
  font-size: 12px; line-height: 1.65;
  color: color-mix(in srgb, var(--ui-ink, #f4f6f5) 72%, transparent) !important;
}
.custom-settings .cs-row, .custom-settings .cs-toggle {
  font-size: 13.5px; font-weight: 500;
  color: var(--ui-ink, #f4f6f5) !important; text-shadow: none !important;
}
.custom-settings .cs-row b {
  font-size: 12.5px; font-weight: 600;
  color: color-mix(in srgb, var(--ui-ink, #f4f6f5) 78%, transparent) !important;
}
.custom-settings .cs-font {
  font-weight: 550 !important; text-shadow: none !important;
  color: var(--ui-ink, #f4f6f5) !important;
  background: color-mix(in srgb, var(--ui-ink, #f4f6f5) 6%, transparent) !important;
  border: 1px solid color-mix(in srgb, var(--ui-ink, #f4f6f5) 16%, transparent) !important;
}
.custom-settings .cs-font.is-on {
  border-color: var(--cover-accent, color-mix(in srgb, var(--ui-ink, #f4f6f5) 55%, transparent)) !important;
  background: color-mix(in srgb, var(--cover-accent, #e879c6) 13%, transparent) !important;
}
.custom-settings .cs-saved {
  font-size: 11.5px;
  color: color-mix(in srgb, var(--ui-ink, #f4f6f5) 68%, transparent) !important;
}
.custom-settings .cs-reset {
  font-size: 12.5px; font-weight: 550;
  color: var(--ui-ink, #f4f6f5) !important;
  border-color: color-mix(in srgb, var(--ui-ink, #f4f6f5) 32%, transparent) !important;
}
</style>
