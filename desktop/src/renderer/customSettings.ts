import { reactive } from 'vue'

/**
 * 自定义设置（2026-12-12，学 Folia 莫奈自定义的结构：预设 + 分栏细调 + 实时预览）。
 * 桌面/手机共用同一份模块（两端文件逐字一致）。
 * 参数即时生效：写入 CSS 变量（背景/字体/字幕/动效时长）+
 * CamText/FogGlass 直接读 reactive 值（镜头/文字动势/氛围）。
 * 默认值 = 定版五套现状，不动滑杆画面不变。持久化 localStorage。
 */

export type CustomFontId = 'serif' | 'hand' | 'sans' | 'kai'

export interface CustomSettings {
  presetId: string
  /* 歌词动画 */
  animIntensity: number // 0.2–2.2 动画强度
  cameraIntensity: number // 0–2.2 镜头运动强度
  textMomentum: number // 0.2–2.2 文字动势
  charRhythm: boolean // 逐字律动
  /* 背景 */
  bgBlur: number // 0–80 px
  bgDarken: number // 0.05–1.0 背景亮度（越小越暗）
  glowIntensity: number // 0–3 光晕强度
  atmosphere: number // 0.2–2.6 氛围浓度（雾/光晕/装饰）
  /* 字体 */
  fontId: CustomFontId
  fontScale: number // 0.55–1.7
  fontWeight: number // 300–900
  letterSpacing: number // -0.05–0.5 em
  /* 字幕 */
  subtitleOn: boolean
  subtitleScale: number // 0.5–2
  /* 全局 */
  controlsAutoHide: boolean
  animSpeed: number // 0.4–2 动画速度
  perfMode: boolean // 性能模式：降模糊/装饰
}

export const CUSTOM_DEFAULTS: CustomSettings = {
  presetId: 'default',
  animIntensity: 1,
  cameraIntensity: 1,
  textMomentum: 1,
  charRhythm: true,
  bgBlur: 28,
  bgDarken: 0.34,
  glowIntensity: 1,
  atmosphere: 1,
  fontId: 'serif',
  fontScale: 1,
  fontWeight: 700,
  letterSpacing: 0.02,
  subtitleOn: true,
  subtitleScale: 1,
  controlsAutoHide: true,
  animSpeed: 1,
  perfMode: false,
}

export interface CustomPreset {
  id: string
  name: string
  hint: string
  /** 整套预设配套的播放形态（风格包 id）：点选时连形态一起切，
      经 xmusic-custom-preset-pack 事件通知宿主（桌面 ui store / 手机本地 ref）。
      每个非默认预设都带形态（主页骨架+播放形态整套换），只有定版原样不切。
      忧郁雾感→律动海报 rhythm，黑金海报→雾中展柜 free（运镜），
      清透日常→雾字跳动 misthand（奶白雾面），舞台律动→无界拼贴 bravais（巨字海报）。 */
  packId?: string
  /** 场景雾层：全屏 tint/雾/暗角渐变（body::after，面板之下、舞台之上）。
      此前 --custom-* 只有运镜 CamText 与雾面 FogGlass 消费，其余形态与主页
      点预设几乎无变化（用户反馈「点了没区别」）；场景层保证任何形态/主页
      点选立刻整套变样。空字符串 = 无场景层（定版原样）。 */
  scene: string
  /** 面板里预设卡的色样渐变，一眼分清五套 */
  chip: string
  values: Partial<CustomSettings>
}

export const CUSTOM_PRESETS: CustomPreset[] = [
  {
    id: 'default', name: '定版原样', hint: '五套定版的出厂参数 · 不切形态、无雾层',
    scene: '', chip: 'linear-gradient(135deg,#3a4356,#141a24)',
    values: { ...CUSTOM_DEFAULTS, presetId: 'default' },
  },
  {
    id: 'mist', name: '忧郁雾感', hint: '切律动海报 · 手写慢字、奶雾紫蓝整屏起雾、镜头不动',
    packId: 'rhythm',
    scene: 'radial-gradient(90% 70% at 50% 0%, rgba(196,202,238,.36), transparent 62%),'
      + 'linear-gradient(180deg, rgba(214,218,240,.17), rgba(168,176,220,.31) 78%, rgba(140,150,205,.40)),'
      + 'radial-gradient(120% 90% at 50% 45%, transparent 54%, rgba(70,78,130,.36))',
    chip: 'linear-gradient(135deg,#c9cfee,#7e8ac4 62%,#4a548c)',
    values: {
      animIntensity: 0.4, cameraIntensity: 0.1, textMomentum: 0.35, charRhythm: true,
      bgBlur: 80, bgDarken: 0.58, glowIntensity: 2.8, atmosphere: 2.6,
      fontId: 'hand', fontScale: 1.15, fontWeight: 400, letterSpacing: 0.22,
      subtitleOn: true, subtitleScale: 0.8, animSpeed: 0.45,
    },
  },
  {
    id: 'blackgold', name: '黑金海报', hint: '切雾中展柜运镜 · 衬线900巨字、镜头强推、四周压黑底泛暖金',
    packId: 'free',
    scene: 'radial-gradient(80% 60% at 50% 42%, transparent 38%, rgba(0,0,0,.74) 100%),'
      + 'linear-gradient(180deg, rgba(58,42,14,.36), rgba(0,0,0,.56)),'
      + 'radial-gradient(62% 34% at 50% 108%, rgba(212,164,64,.32), transparent 70%)',
    chip: 'linear-gradient(135deg,#0a0a0c 42%,#8a6a24 78%,#e3bc5e)',
    values: {
      animIntensity: 1.8, cameraIntensity: 2.1, textMomentum: 2.0, charRhythm: true,
      bgBlur: 4, bgDarken: 0.05, glowIntensity: 1.6, atmosphere: 1.2,
      fontId: 'serif', fontScale: 1.55, fontWeight: 900, letterSpacing: 0,
      subtitleOn: false, subtitleScale: 1, animSpeed: 1.5,
    },
  },
  {
    id: 'clear', name: '清透日常', hint: '切雾字跳动奶白雾面 · 无衬线小字、背景最亮、无雾无暗角',
    packId: 'misthand',
    scene: 'linear-gradient(180deg, rgba(255,255,255,.15), rgba(255,255,255,.04) 55%, transparent)',
    chip: 'linear-gradient(135deg,#fbfcfa,#cfdcd2 58%,#93aa9c)',
    values: {
      animIntensity: 0.35, cameraIntensity: 0.15, textMomentum: 0.35, charRhythm: false,
      bgBlur: 2, bgDarken: 0.95, glowIntensity: 0.15, atmosphere: 0.25,
      fontId: 'sans', fontScale: 0.72, fontWeight: 500, letterSpacing: 0.06,
      subtitleOn: true, subtitleScale: 1.35, animSpeed: 0.85,
    },
  },
  {
    id: 'stage', name: '舞台律动', hint: '切无界拼贴巨字海报 · 逐字律动拉满、粉蓝舞台光、快',
    packId: 'bravais',
    scene: 'radial-gradient(55% 40% at 8% 0%, rgba(232,121,198,.32), transparent 65%),'
      + 'radial-gradient(55% 40% at 92% 100%, rgba(90,140,255,.32), transparent 65%),'
      + 'radial-gradient(120% 90% at 50% 45%, transparent 52%, rgba(5,4,18,.54))',
    chip: 'linear-gradient(135deg,#e879c6,#5a3d9e 55%,#3d6bff)',
    values: {
      animIntensity: 2.1, cameraIntensity: 1.9, textMomentum: 2.2, charRhythm: true,
      bgBlur: 34, bgDarken: 0.22, glowIntensity: 2.8, atmosphere: 2.0,
      fontId: 'serif', fontScale: 1.22, fontWeight: 900, letterSpacing: -0.02,
      subtitleOn: false, subtitleScale: 1, animSpeed: 1.8,
    },
  },
]

export const CUSTOM_FONTS: { id: CustomFontId; name: string; stack: string }[] = [
  { id: 'serif', name: '衬线', stack: '"Noto Serif CJK SC","Source Han Serif SC","Songti SC",STSong,SimSun,serif' },
  { id: 'hand', name: '手写', stack: '"Ma Shan Zheng","Zhi Mang Xing","KaiTi","STKaiti",serif' },
  { id: 'sans', name: '无衬线', stack: '-apple-system,"Segoe UI","Microsoft YaHei UI","PingFang SC",sans-serif' },
  { id: 'kai', name: '楷体', stack: '"KaiTi","STKaiti","Kaiti SC","Noto Serif CJK SC",serif' },
]

const KEY = 'xmusic-custom-settings-v1'

/* 数值参数合法区间（与面板滑杆一致）；存档损坏/越界时钳回，避免 NaN 写进 CSS 变量把画面弄坏 */
const NUM_RANGES: Partial<Record<keyof CustomSettings, [number, number]>> = {
  animIntensity: [0.2, 2.2], cameraIntensity: [0, 2.2], textMomentum: [0.2, 2.2],
  bgBlur: [0, 80], bgDarken: [0.05, 1], glowIntensity: [0, 3], atmosphere: [0.2, 2.6],
  fontScale: [0.55, 1.7], fontWeight: [300, 900], letterSpacing: [-0.05, 0.5],
  subtitleScale: [0.5, 2], animSpeed: [0.4, 2],
}

function loadSaved(): CustomSettings {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return { ...CUSTOM_DEFAULTS }
    const parsed = JSON.parse(raw) as Partial<CustomSettings>
    const merged: CustomSettings = { ...CUSTOM_DEFAULTS, ...parsed }
    for (const [key, range] of Object.entries(NUM_RANGES) as [keyof CustomSettings, [number, number]][]) {
      const v = Number(merged[key])
      merged[key] = (Number.isFinite(v) ? Math.min(range[1], Math.max(range[0], v)) : CUSTOM_DEFAULTS[key]) as never
    }
    if (!CUSTOM_FONTS.some((f) => f.id === merged.fontId)) merged.fontId = CUSTOM_DEFAULTS.fontId
    if (merged.presetId !== 'custom' && !CUSTOM_PRESETS.some((p) => p.id === merged.presetId)) merged.presetId = 'custom'
    return merged
  } catch {
    return { ...CUSTOM_DEFAULTS }
  }
}

/** 全局单例（两端同一口径）；改字段即实时预览，applyCustomSettings 落 CSS 变量 */
export const custom = reactive<CustomSettings>(loadSaved())

let saveTimer: ReturnType<typeof setTimeout> | null = null
function persist(): void {
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    try { localStorage.setItem(KEY, JSON.stringify({ ...custom })) } catch { /* 忽略 */ }
  }, 160)
}

/* ===== 预设场景层 + 风格面板字清晰（2026-12-13）=====
   场景层走 body::after（z 44：舞台/主页之上，桌面面板 45/弹窗 60、
   手机 sheet 60 之下），只是一层静态渐变 + opacity 过渡，不加模糊层。
   风格面板字糊根因：融合层把面板字压到 10.5–12px/300 字重/alpha .42–.72
   还带大半径 text-shadow 发光；这里只抬风格/自定义相关选择器的
   字号、字重、对比并去掉字影，底色与布局不动。放本模块注入是因为
   桌面/手机共用此文件，且避开并行改动中的 global.css / App.vue。 */
const SCENE_STYLE_ID = 'xmusic-preset-scene'
function ensureSceneStyle(): void {
  if (document.getElementById(SCENE_STYLE_ID)) return
  const el = document.createElement('style')
  el.id = SCENE_STYLE_ID
  el.textContent = `
body::after{content:'';position:fixed;inset:0;z-index:44;pointer-events:none;
  background:var(--preset-scene-bg,transparent);opacity:var(--preset-scene-on,0);
  transition:opacity .85s ease}
@media (prefers-reduced-motion:reduce){body::after{transition:none}}
/* 桌面风格面板：字号/字重/对比抬到可读，去发光字影 */
.control-panel .cp-tab{font-size:12px!important;font-weight:500!important;letter-spacing:.05em!important;
  color:color-mix(in srgb,var(--ui-ink,#f4f6f5) 66%,transparent)!important;text-shadow:none!important}
.control-panel .cp-tab:hover,.control-panel .cp-tab.is-on{color:var(--ui-ink,#fff)!important;text-shadow:none!important}
.control-panel .cp-head{font-size:11px!important;font-weight:600!important;
  color:color-mix(in srgb,var(--ui-ink,#f4f6f5) 62%,transparent)!important;text-shadow:none!important}
.control-panel .cp-pack{text-shadow:none!important}
.control-panel .cp-pack-meta b{font-size:14.5px!important;font-weight:600!important;color:var(--ui-ink,#fff)!important}
.control-panel .cp-pack-meta i{font-size:12px!important;line-height:1.55!important;
  color:color-mix(in srgb,var(--ui-ink,#f4f6f5) 76%,transparent)!important}
.control-panel .cp-action,.control-panel .cp-toggle{font-weight:500!important;text-shadow:none!important}
/* 手机风格面板（sheet 内的风格卡与说明字） */
body .app .sheet .style-card{text-shadow:none!important}
body .app .sheet .style-meta b{font-size:16.5px!important;font-weight:650!important;color:var(--ui-ink,#eef1f6)!important}
body .app .sheet .style-meta small{font-size:12.5px!important;line-height:1.55!important;
  color:color-mix(in srgb,var(--ui-ink,#eef1f6) 76%,transparent)!important}
body .app .sheet .hint{font-size:13px!important;line-height:1.65!important;
  color:color-mix(in srgb,var(--ui-ink,#eef1f6) 74%,transparent)!important;text-shadow:none!important}`
  document.head.appendChild(el)
}

/** 当前场景来源预设：手动细调（presetId='custom'）时保留所调预设的场景；
    重启后只剩 custom 时按氛围浓度给一层中性雾，不假装记得原预设。 */
let scenePresetId = CUSTOM_PRESETS.some((p) => p.id === custom.presetId) ? custom.presetId : 'custom'
let sceneDipTimer: ReturnType<typeof setTimeout> | null = null

function sceneBackground(): string {
  const preset = CUSTOM_PRESETS.find((p) => p.id === scenePresetId)
  if (preset) return preset.scene
  const fog = Math.min(0.34, Math.max(0, (custom.atmosphere - 0.2) / 2.4) * 0.34)
  return fog > 0.02
    ? `linear-gradient(180deg, rgba(190,198,220,${(fog * 0.55).toFixed(3)}), rgba(150,160,195,${fog.toFixed(3)}))`
    : ''
}

export function applyCustomSettings(dipScene = false): void {
  const root = document.documentElement
  const perf = custom.perfMode
  const font = CUSTOM_FONTS.find((f) => f.id === custom.fontId) ?? CUSTOM_FONTS[0]!
  root.style.setProperty('--custom-bg-blur', `${perf ? Math.min(custom.bgBlur, 12) : custom.bgBlur}px`)
  root.style.setProperty('--custom-bg-bright', String(custom.bgDarken))
  root.style.setProperty('--custom-glow', String(perf ? custom.glowIntensity * 0.6 : custom.glowIntensity))
  root.style.setProperty('--custom-atmosphere', String(perf ? Math.min(custom.atmosphere, 0.8) : custom.atmosphere))
  root.style.setProperty('--custom-font', font.stack)
  root.style.setProperty('--custom-font-scale', String(custom.fontScale))
  root.style.setProperty('--custom-font-weight', String(custom.fontWeight))
  root.style.setProperty('--custom-char-weight', String(Math.min(900, Math.max(300, custom.fontWeight + 200))))
  root.style.setProperty('--custom-decor', String(perf ? Math.min(custom.atmosphere, 0.8) : custom.atmosphere))
  root.style.setProperty('--custom-letter-spacing', `${custom.letterSpacing}em`)
  root.style.setProperty('--custom-subtitle-display', custom.subtitleOn ? 'block' : 'none')
  root.style.setProperty('--custom-subtitle-scale', String(custom.subtitleScale))
  /* 动画速度：缩放统一动效词表时长（速度大=时长短） */
  const sp = Math.max(0.4, custom.animSpeed)
  root.style.setProperty('--dur-fast', `${0.12 / sp}s`)
  root.style.setProperty('--dur-move', `${0.22 / sp}s`)
  root.style.setProperty('--dur-unfold', `${0.3 / sp}s`)
  root.style.setProperty('--dur-show', `${0.48 / sp}s`)
  ;(globalThis as unknown as { __xmusicCustom?: CustomSettings }).__xmusicCustom = custom
  /* 字体整套生效：桌面歌词/主页大字全走 --font-serif、手机走 --serif，
     非默认预设（或手动选字体）时把两变量换成所选字体，五套形态一起变；
     定版原样撤掉覆盖，回到各形态定版字体。 */
  if (custom.presetId === 'default') {
    root.style.removeProperty('--font-serif')
    root.style.removeProperty('--serif')
  } else {
    root.style.setProperty('--font-serif', font.stack)
    root.style.setProperty('--serif', font.stack)
  }
  /* 场景雾层：预设切换时先沉一口气再浮起新场景（渐变本身不能插值，
     靠 opacity 交叉感）；滑杆细调时直接更新，不闪。 */
  ensureSceneStyle()
  const sceneBg = sceneBackground()
  const applyScene = () => {
    root.style.setProperty('--preset-scene-bg', sceneBg || 'transparent')
    root.style.setProperty('--preset-scene-on', sceneBg ? '1' : '0')
    if (document.body) document.body.dataset.customPreset = scenePresetId
  }
  if (sceneDipTimer) { clearTimeout(sceneDipTimer); sceneDipTimer = null }
  if (dipScene && sceneBg) {
    root.style.setProperty('--preset-scene-on', '0')
    sceneDipTimer = setTimeout(() => { sceneDipTimer = null; applyScene() }, 240)
  } else applyScene()
  document.body?.classList.toggle('custom-perf', perf)
  document.body?.classList.toggle('custom-no-char-rhythm', !custom.charRhythm)
  persist()
}

export function setCustom<K extends keyof CustomSettings>(key: K, value: CustomSettings[K]): void {
  custom[key] = value
  if (key !== 'presetId') custom.presetId = 'custom'
  applyCustomSettings()
}

export function applyPreset(id: string): void {
  const preset = CUSTOM_PRESETS.find((p) => p.id === id)
  if (!preset) return
  Object.assign(custom, CUSTOM_DEFAULTS, preset.values, { presetId: id })
  scenePresetId = id
  applyCustomSettings(true)
  /* 整套预设：配套形态一起切（主页骨架+播放形态），定版原样不切 */
  if (preset.packId) {
    try { window.dispatchEvent(new CustomEvent('xmusic-custom-preset-pack', { detail: preset.packId })) } catch { /* 忽略 */ }
  }
}

export function resetCustom(): void {
  Object.assign(custom, CUSTOM_DEFAULTS)
  scenePresetId = 'default'
  applyCustomSettings()
}

export function initCustomSettings(): void {
  applyCustomSettings()
}
