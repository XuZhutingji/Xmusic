<script setup lang="ts">
/**
 * 第四套运镜文字 v9（2026-12-13 用户：运镜要根据背景变颜色，
 * 背景深蓝固定、文字红蓝分离不随封面）
 * 真因：QQ/网易云封面 CDN 不带 CORS 头，v8 的 crossOrigin 采样
 * 在真机必被拒、永远退回黑金色板；红青色散又是写死的红/青。
 * 修法（只动配色，Chicken love 运镜定版动作原样）：封面图经
 * 原生通道取回（PC 为主进程 IPC data URL，同源可读画布）再采样主色，
 * 浏览器预览回退 crossOrigin 直载；色板加重封面权重（底色带
 * 明显封面色调、accent/light 只留一成古董金），背景氛围光晕/
 * 水印/制图线/线描花/星图/色块/几何框/字色渐变/焦点字与辉光
 * 全走色板；色散分离改封面同色系深/浅两色，不再固定红蓝。
 * 色板仍在帧循环约 900ms 插值，换歌平滑过渡不跳色。
 *
 * v8（2026-12-12 用户看 v7：感觉对了，但不同
 * 封面要不同、不要每首歌都用这一个；另加几套动作每次随机）
 * ①海报层随封面走：coverUrl 进组件，封面图大面积模糊压暗作
 *   背景（双层交叉淡化），取封面主色生成本歌海报色板——底色
 *   近黑带封面色调、光晕/水印描边/制图线/线描花/星图/色块/
 *   字色渐变的金色相随封面偏移（金与封面色混合，黑金高级感
 *   保留、色相随歌），色板 900ms 插值平滑过渡不跳。
 * ②五套动作预设（黑金海报推近定格/横向纵深飞行/竖主轴升降/
 *   对角阶梯穿字/弧线放射环绕）：方向组合、推近节奏、定格
 *   时长、滚转、特效强度各成一套；每首歌随机抽一套且与上一
 *   首不重复（模块级记住上一套，组件重挂也不撞），同歌内一致，
 *   切歌整套切换并清布局/中心缓存。
 *
 * v7（2026-12-12 用户看 v6：文字特效再多一点）
 * 在 v6 基础上加量加强，仍只动文字、不加白带、不堆装饰：
 * 点亮波浪更宽更亮并带辉光扩散；关键词入场弹性缩放+微旋转
 * 落定、重音描边闪烁；已唱字四重拖尾；字色渐变随演唱流动；
 * 当前字簇轻微透视摆动（rotateX/Y）；句尾字散开、下一句
 * 从散开状态重组落位。全是 rel/相位/时间的连续函数，交接
 * C1 连续与六向镜头原样保留，交接窗口内自动简化阴影层数。
 * 追加 Chicken love 参考（背景特效+整体运镜）：黑金编辑风
 * 歌词海报——同句巨字暗金描边水印（视差 .6）、制图版式线
 * 细框/网格/刻度/十字（视差 .8）、暗金线描花+四角星芒+
 * 点簇穿插字前字后、星图连线句中段 draw-on 扫过、米灰
 * 色块滑入错位、换行 glitch 切片+暗场下潜+红青色散随
 * 镜头速度；主字暖白衬线强柔光、海报式散布大小不一整组
 * 微倾斜；运镜推近约 1→1.7 倍后落幅定格/极慢推、滚转
 * 基准 -3°。配色黑 #060606/暖白 #fff8ec/古董金
 * #8a7147/#c4a066/米灰 #b3a58f，无蓝紫霓虹。不要白带子，
 * 米灰小块可以。
 *
 * v6（2026-12-12 用户看 v5：白带子飘过去不要、
 * 特效主要加在文字上、不要只往右边走）
 * ①前景遮挡白色横条整条删除（模板/样式/写入全去）。
 * ②文字特效：逐字点亮波浪（焦点前一字先亮）、未唱描边→当前
 *   实心过渡、字距呼吸（沿阅读方向微胀缩）、关键词字形横拉伸
 *   +过后纵回弹、已唱字逆阅读方向拖尾残影、光泽扫过字面、
 *   大小字层级跳动（当前字 pop + 奇偶微跳）。全是 rel/时间的
 *   连续函数、量化写入，不新增节点。
 * ③镜头方向逐句轮换六向：右行→上行→左行→斜下左→下行→
 *   原地推进（放射簇+缩放隆起）；字簇世界中心沿本句方向累计
 *   拐弯，布局在阅读坐标 (u 沿向 / v 垂向) 里排再旋转到世界，
 *   焦点全局曲线与 C1 交接修法（v5）原样保留，转向在巡航段
 *   平滑完成、速度不归零。
 *
 * v5（2026-12-12 用户看 v4：交接还是有点卡）
 * v4 帧没丢，卡是运动不连续，逐帧速度曲线定位四处：
 * ①缩放目标句尾 0.65、句首 0.40，换句瞬间跳 0.25-0.30，镜头
 *   被迫急拉远再推近（vs 冲到 -0.59/s）；②dispGlobal 弹簧跟踪
 *   斜坡恒滞后约 0.27s，换句后 phase 为负、prog 被钳 0，焦点
 *   冻结约 0.26s 再启动；③焦点句尾只朝下一簇首字对齐 85%，
 *   换句目标再跳 9-14vw；④滚转符号逐句翻转，角速度反向。
 * 修法（C1 连续）：一切目标都是连续相位 dispGlobal 的周期函数，
 * 交接处值与导数都接得上——缩放/滚转改周期正弦（滚转周期两句，
 * 符号自然交替）；焦点走全局采样曲线（字占 u .08-.82、簇间
 * .82-1.08 是巡航段，Catmull-Rom 平滑），换句前后是同一条曲线；
 * dispGlobal 加速度前馈消滞后，phase 不再钳制冻结；rel 改全局
 * 字坐标统一公式。停顿只在关键词（辉光/字距），交接保持巡航
 * 速度穿过，弹簧参数全程不换挡。交接窗口 ±0.3s 临时收小
 * blur/简化辉光/压低框，保帧时间。
 *
 * v4（2026-12-12 用户：特效可以多一点；第一段结束
 * 第二段时会卡一下 → 修句间交接卡顿 + 特效适度加量）
 * 卡因：①progress 句间 1→0 跳变触发 dispProg 硬跳（|Δ|>0.45 直接
 *   赋值），焦点/缩放/滚转/横条/框透明度同一帧全跳；②换句时 Vue
 *   新建下一簇字节点（带 will-change 的新图层批量分配）；③几何框
 *   每帧写 width/height 触发布局。
 * 修法：进度改连续相位 dispGlobal（index+progress 一条弹簧，句间
 *   不跳、只 seek 才硬跳）；字节点固定池（按簇奇偶分槽，当前簇
 *   跨句不换槽、旧簇槽位给新下一句复用，交接零创建零销毁）；
 *   布局结果缓存（下一句在上一句期间已算好）；框/横条固定尺寸
 *   只写 transform scale；字去掉 will-change。
 * 逐帧差分复查又抓到真空拍：换句瞬间旧簇前景大字整簇消失、
 *   新簇还在屏外，画面空一拍（相邻帧差 14.4 vs 中位 1.4）。
 *   修：旧簇保留渲染作前景继续掠过淡出（prevText，phase<0.4）、
 *   簇距 150→118、句尾镜头更早朝下一簇首字推进、下一句透明/
 *   模糊在句尾与换句后公式对齐不跳。
 * 特效加量：微尘更明显、框加轨道圆点列与 orbit 形态、横条加
 *   线稿涂鸦、弧线/放射每四句一句、当前字辉光呼吸更强、框与
 *   预览框停留更久。仍克制，不堆满。
 *
 * v3（用户：再加一点特殊效果和那个视频一样）
 * 在 v2 减法画面上克制加回参考里最有辨识度的三样：
 * ①几何线框（细圆环/菱形/矩形逐句轮换）随字簇出现，下一句先在
 *   右上菱形/矩形框里弱预览；当前框与预览框先后交接、不同时抢戏。
 * ②前景半透明遮挡横条只在句间扫过一次，隔开双句，其余时间不存在。
 * ③每五句一句弧线或放射布局（交替），其余仍是 v2 三种布局。
 * 微尘保持极淡；镜头弹簧轨迹与字状态函数不变。
 *
 * v2（用户：感觉多了、运行还差点 → 做减法+顺镜头）
 * 删：星尘/线稿/几何框/前景光带四层装饰全砍，只留一层极淡微尘视差；
 * 六布局收敛为三种（横向纵深行 / 竖主轴 / 对角阶梯）逐句轮换；
 * 同一时刻只留当前字簇 + 下一句弱预览（旧句不再渲染，掠过前景的
 * 已唱字就是旧句的去向）。封面卡/字幕在宿主样式里同步退后。
 * 运行：镜头状态（位置/缩放/滚转）与进度都走临界阻尼弹簧（带速度，
 * 子步积分），目标点沿 Catmull-Rom 样条穿过字位，速度曲线由
 * smootherstep 分段重映射给出停顿-加速-关键词停顿-掠过-减速；
 * 字的不透明/模糊/辉光全部是 rel 的连续函数，无阈值跳变、无逐字跳目标。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { fetchCoverImage } from '../services/coverColor'
/* 自定义设置（两端文件逐字一致、import 路径不同，故读全局单例；
   customSettings.applyCustomSettings 写入，默认全 1 = 定版原样） */
const cust = (): Record<string, number | boolean> =>
  (globalThis as unknown as { __xmusicCustom?: Record<string, number | boolean> }).__xmusicCustom ?? {}

const props = withDefaults(defineProps<{
  text: string
  prevText?: string
  nextText?: string
  progress: number
  index: number
  coverUrl?: string
  songKey?: string
  /** 非激活（切到别的风格/页面）时停 rAF，不空转 */
  active?: boolean
}>(), { active: true })

interface Node {
  key: string
  ch: string
  offset: number
  i: number
  n: number
  wx: number
  wy: number
  size: number
  rot: number
  depth: number
  dx: number
  dy: number
  kw: boolean
}

/* ===== v9 封面色板 + 动作预设 =====
   色板：封面主色（饱和度加权色相桶）生成 base/accent/light/
   block + 色散分离 splitA/splitB（封面同色系深/浅），只留
   一成古董金压高级感，底色带明显封面色调不再近黑固定。
   当前色板在帧循环里向目标插值（约 900ms），换歌平滑过渡。 */
type RGB = [number, number, number]
interface Palette { base: RGB; accent: RGB; light: RGB; block: RGB; splitA: RGB; splitB: RGB }
const GOLD_PALETTE: Palette = {
  base: [6, 6, 6], accent: [196, 160, 102], light: [242, 220, 180], block: [179, 165, 143],
  splitA: [214, 164, 92], splitB: [246, 226, 188],
}
const palCur: Palette = JSON.parse(JSON.stringify(GOLD_PALETTE)) as Palette
let palTarget: Palette = JSON.parse(JSON.stringify(GOLD_PALETTE)) as Palette
let palCssKey = ''
let palAccentCss = '196,160,102'
let palLightCss = '242,220,180'
let palSplitACss = '214,164,92'
let palSplitBCss = '246,226,188'
function hslToRgb(h: number, s: number, l: number): RGB {
  const c = (1 - Math.abs(2 * l - 1)) * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = l - c / 2
  let r = 0, g = 0, b = 0
  if (h < 60) [r, g] = [c, x]
  else if (h < 120) [r, g] = [x, c]
  else if (h < 180) [g, b] = [c, x]
  else if (h < 240) [g, b] = [x, c]
  else if (h < 300) [r, b] = [x, c]
  else [r, b] = [c, x]
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255]
}
const mixRgb = (a: RGB, b: RGB, t: number): RGB =>
  [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
function paletteFromCover(rgb: RGB): Palette {
  const [r, g, b] = rgb
  const max = Math.max(r, g, b), min = Math.min(r, g, b)
  const d = max - min
  const sat = max === 0 ? 0 : d / max
  if (sat < 0.12) return JSON.parse(JSON.stringify(GOLD_PALETTE)) as Palette // 灰阶封面保留黑金
  let h = 0
  if (max === r) h = ((g - b) / d) % 6
  else if (max === g) h = (b - r) / d + 2
  else h = (r - g) / d + 4
  h = (h * 60 + 360) % 360
  const s = Math.min(0.72, Math.max(0.42, sat))
  return {
    // 底色：深但一眼是封面色（L .045→.105、饱和拉满），背景氛围随歌走
    base: hslToRgb(h, Math.min(0.68, s + 0.08), 0.105),
    // accent/light 只留一成古董金，色相基本就是封面主色
    accent: mixRgb(hslToRgb(h, s, 0.6), GOLD_PALETTE.accent, 0.12),
    light: mixRgb(hslToRgb(h, Math.min(0.58, s), 0.84), GOLD_PALETTE.light, 0.12),
    block: mixRgb(hslToRgb(h, 0.36, 0.6), GOLD_PALETTE.block, 0.2),
    // 色散分离：封面同色系深/浅两色，替代写死的红/青
    splitA: hslToRgb(h, Math.min(0.92, s + 0.24), 0.6),
    splitB: hslToRgb((h + 36) % 360, Math.min(0.85, s + 0.14), 0.8),
  }
}
const paletteCache = new Map<string, Palette>()
/** 已解码图片 → 色板；画布被污染/无可用像素返回 null */
function samplePalette(img: HTMLImageElement): Palette | null {
  try {
    const size = 24
    const canvas = document.createElement('canvas')
    canvas.width = size; canvas.height = size
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return null
    ctx.drawImage(img, 0, 0, size, size)
    const data = ctx.getImageData(0, 0, size, size).data
    const buckets = Array.from({ length: 12 }, () => ({ w: 0, r: 0, g: 0, b: 0 }))
    let grayW = 0, grayR = 0, grayG = 0, grayB = 0
    for (let i = 0; i < data.length; i += 4) {
      const rr = data[i]!, gg = data[i + 1]!, bb = data[i + 2]!, aa = data[i + 3]!
      if (aa < 200) continue
      const mx = Math.max(rr, gg, bb), mn = Math.min(rr, gg, bb)
      const sat = mx === 0 ? 0 : (mx - mn) / mx
      const lum = (mx + mn) / 2 / 255
      if (lum < 0.06 || lum > 0.96) continue
      if (sat < 0.14) { grayW += 0.25; grayR += rr * 0.25; grayG += gg * 0.25; grayB += bb * 0.25; continue }
      let h = 0
      const dd = mx - mn
      if (mx === rr) h = ((gg - bb) / dd) % 6
      else if (mx === gg) h = (bb - rr) / dd + 2
      else h = (rr - gg) / dd + 4
      h = (h * 60 + 360) % 360
      const bk = buckets[Math.floor(h / 30) % 12]!
      const w = sat * sat * 3 + 0.2
      bk.w += w; bk.r += rr * w; bk.g += gg * w; bk.b += bb * w
    }
    const best = buckets.reduce((a, b2) => (b2.w > a.w ? b2 : a))
    if (best.w > 0.5) return paletteFromCover([best.r / best.w, best.g / best.w, best.b / best.w])
    if (grayW > 0) return paletteFromCover([grayR / grayW, grayG / grayW, grayB / grayW])
    return JSON.parse(JSON.stringify(GOLD_PALETTE)) as Palette
  } catch { return null }
}
/* QQ/网易云封面 CDN 不带 CORS 头：crossOrigin 直载必被拒
   （v8 色板永远退回黑金的真因）。PC 同步（2026-12-13）：经
   services/coverColor 主进程 IPC 取图（与雾玻璃/UI 共用缓存），
   画布可读；取不到退回黑金且不进缓存，下次切回来还能重试。 */
async function extractPalette(url: string): Promise<Palette> {
  const hit = paletteCache.get(url)
  if (hit) return hit
  const img = await fetchCoverImage(url)
  const pal = img ? samplePalette(img) : null
  if (!pal) return JSON.parse(JSON.stringify(GOLD_PALETTE)) as Palette
  paletteCache.set(url, pal)
  return pal
}
/* 五套动作预设：dirs=六句方向组合（0右1上2左3斜下左4下5推进），
   pushAmp/pushEnd/holdEnd=推近幅度/推完时刻/定格结束，fx=特效
   强度，rollBase/rollAmp=滚转，shapeOff=几何框轮换偏移 */
interface Preset {
  name: string; dirs: number[]; pushAmp: number; pushEnd: number
  holdEnd: number; fx: number; rollBase: number; rollAmp: number; shapeOff: number
}
const PRESETS: Preset[] = [
  { name: '黑金海报推近定格', dirs: [0, 3, 2, 4, 3, 5], pushAmp: 0.55, pushEnd: 0.45, holdEnd: 0.8, fx: 1, rollBase: -3, rollAmp: 2.2, shapeOff: 0 },
  { name: '横向纵深飞行', dirs: [0, 0, 2, 0, 2, 3], pushAmp: 0.38, pushEnd: 0.62, holdEnd: 0.72, fx: 0.8, rollBase: -1, rollAmp: 1.4, shapeOff: 1 },
  { name: '竖主轴升降', dirs: [1, 4, 1, 4, 5, 1], pushAmp: 0.46, pushEnd: 0.5, holdEnd: 0.78, fx: 0.9, rollBase: 0, rollAmp: 1.8, shapeOff: 2 },
  { name: '对角阶梯穿字', dirs: [3, 0, 3, 2, 3, 5], pushAmp: 0.66, pushEnd: 0.4, holdEnd: 0.74, fx: 1.15, rollBase: -5, rollAmp: 2.8, shapeOff: 3 },
  { name: '弧线放射环绕', dirs: [5, 3, 5, 0, 5, 2], pushAmp: 0.34, pushEnd: 0.55, holdEnd: 0.84, fx: 1.25, rollBase: 2, rollAmp: 3.2, shapeOff: 1 },
]
let lastPresetIdx = -1 // 模块级：组件重挂也不与上一首撞套
function pickPreset(): number {
  let idx = Math.floor(Math.random() * PRESETS.length)
  if (idx === lastPresetIdx) idx = (idx + 1 + Math.floor(Math.random() * (PRESETS.length - 1))) % PRESETS.length
  lastPresetIdx = idx
  return idx
}
const presetIdx = ref(pickPreset())
const preset = computed<Preset>(() => PRESETS[presetIdx.value]!)
/* 封面双层交叉淡化 */
const coverFront = ref('')
const coverBack = ref('')
const coverFrontOn = ref(false)
let coverToken = 0
function rand(seed: number) {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453
  return x - Math.floor(x)
}
/* 六向轮换（v6）：右/上/左/斜下左/下/原地推进。dirOf 给出本句
   阅读方向单位向量；簇中心沿各句方向累计（步长 118，推进句 74），
   镜头路径逐句拐弯，不再只往右。中心缓存，idx 任意正负可算。 */
/* 竖屏连续因子 port：横屏/方屏 0，手机竖屏 ≈1，中间宽高比平滑过渡。
   帧内连续量（unitY/字号/推近/滚转）用连续值；布局与缓存用分桶值，
   避免拖拽改尺寸时每帧重排。 */
const portRef = ref(0)
let portBucket = 0
const portOf = (w: number, h: number) =>
  (w && h ? Math.max(0, Math.min(1, (1 - w / h) * 1.85)) : 0)
const DIRS = [
  { x: 1, y: 0 }, { x: 0, y: -1 }, { x: -1, y: 0 },
  { x: -0.78, y: 0.62 }, { x: 0, y: 1 }, { x: 0.55, y: -0.35 },
]
const dirOf = (idx: number) => DIRS[preset.value.dirs[((idx % 6) + 6) % 6]!]!
const dirKindOf = (idx: number) => preset.value.dirs[((idx % 6) + 6) % 6]!
const centerCache = new Map<number, { x: number; y: number }>([[0, { x: 0, y: 0 }]])
function clusterCenter(idx: number): { x: number; y: number } {
  let c = centerCache.get(idx)
  if (c) return c
  if (idx > 0) {
    const prev = clusterCenter(idx - 1)
    const d = dirOf(idx - 1)
    const step = dirKindOf(idx - 1) === 5 ? 74 - 14 * portBucket : 118 - 22 * portBucket
    c = { x: prev.x + d.x * step, y: prev.y + d.y * step }
  } else {
    const next = clusterCenter(idx + 1)
    const d = dirOf(idx)
    const step = dirKindOf(idx) === 5 ? 74 - 14 * portBucket : 118 - 22 * portBucket
    c = { x: next.x - d.x * step, y: next.y - d.y * step }
  }
  centerCache.set(idx, c)
  return c
}
function layoutNodes(text: string, idx: number, offset: number, port: number): Node[] {
  const chars = Array.from(text).filter((c) => c.trim())
  const n = chars.length
  if (!n) return []
  const c = clusterCenter(idx)
  const dir = dirKindOf(idx)
  const d = dirOf(idx)
  const px = -d.y
  const py = d.x
  return chars.map((ch, i) => {
    const t = n <= 1 ? 0.5 : i / (n - 1)
    // 阅读坐标：u 沿阅读方向，v 垂直方向；最后旋转到世界坐标
    let u = 0
    let v = 0
    let size = 1
    let depth = 0
    let rot = (rand(idx * 91 + i * 17) - 0.5) * 7
    if (dir === 5) {
      // 原地推进：放射簇绕中心，镜头靠缩放隆起穿字，不横移
      const th = t * Math.PI * 2 - Math.PI / 2
      u = Math.cos(th) * (27 - 6 * port); v = Math.sin(th) * (19 - 5 * port)
      size = 0.82 + (0.5 + 0.5 * Math.sin(th * 2)) * 0.3; depth = Math.sin(th) * 0.35
      rot = Math.max(-34, Math.min(34, Math.cos(th) * 30))
    } else if (dir === 1 || dir === 4) {
      // 竖排（上行/下行）：偶数主轴大字，奇数小字贴左右
      const step = 14.5 - 3 * port // 竖排步距 14.5→11.5
      if (i % 2 === 0) { u = (i / 2 - n / 4) * step; v = 0; size = 1.18 }
      else { u = ((i - 1) / 2 - n / 4) * step + 5.5 * step / 14.5; v = (i % 4 === 1 ? -1 : 1) * (12.5 - 3.5 * port); size = 0.6; depth = -0.4 }
    } else if (dir === 3) {
      // 斜下左阶梯：沿斜向排开，垂向波浪，大小中间隆起
      u = (t - 0.5) * (86 - 24 * port); v = Math.sin(t * Math.PI * 2) * 7 // 斜排跨度 86→62
      size = 0.88 + Math.sin(t * Math.PI) * 0.4; depth = (t - 0.5) * 0.7
    } else {
      // 横排（右行/左行）：沿向近大远小，镜头顺阅读方向飞
      u = (t - 0.5) * (88 - 24 * port); v = Math.sin(t * Math.PI) * -6; size = 1.22 - t * 0.45; depth = -t * 0.8 // 横排跨度 88→64
    }
    return {
      key: `${idx}-${i}`, ch, offset, i, n,
      wx: c.x + u * d.x + v * px, wy: c.y + u * d.y + v * py,
      // 海报式散布：大小不一（0.76–1.3 倍随机档），整组靠滚转微倾
      size: size * (0.76 + rand(idx * 53 + i * 29) * 0.54),
      depth, rot: rot + (rand(idx * 71 + i * 11) - 0.5) * 6,
      dx: d.x, dy: d.y, kw: i % 5 === 2,
    }
  })
}
/* 布局缓存：下一句布局在上一句期间就算好并缓存，换句时当前簇
   直接命中缓存，交接帧不做布局计算（FIFO 上限防涨） */
const layoutCache = new Map<string, Node[]>()
function cachedLayout(text: string, idx: number, offset: number): Node[] {
  const bucket = Math.round(portRef.value * 4) / 4
  const key = `${idx}|${offset}|${bucket}|${text}`
  let hit = layoutCache.get(key)
  if (!hit) {
    hit = layoutNodes(text, idx, offset, bucket)
    layoutCache.set(key, hit)
    if (layoutCache.size > 24) layoutCache.delete(layoutCache.keys().next().value as string)
  }
  return hit
}
const prevNodes = computed<Node[]>(() => cachedLayout(props.prevText ?? '', props.index - 1, -1))
const curNodes = computed<Node[]>(() => cachedLayout(props.text, props.index, 0))
const nextNodes = computed<Node[]>(() => cachedLayout(props.nextText ?? '', props.index + 1, 1))
/* 旧簇保留渲染：换句后作前景大字继续掠过淡出，不整簇消失 */
const nodes = computed<Node[]>(() => [...prevNodes.value, ...curNodes.value, ...nextNodes.value])
/** 唯一保留的装饰：一层极淡微尘（26 颗，视差 0.16），只给纵深参照 */
const dust = Array.from({ length: 40 }, (_, i) => ({
  left: rand(i * 13 + 5) * 124 - 12, top: rand(i * 19 + 9) * 124 - 12,
  s: 1 + rand(i * 23) * 2.1, o: 0.13 + rand(i * 29) * 0.27,
}))

const SHAPES = ['ring', 'diamond', 'rect', 'orbit'] as const
const frameShape = computed(() => SHAPES[(((props.index + preset.value.shapeOff) % 4) + 4) % 4])
const nextShape = computed(() => SHAPES[(((props.index + 1 + preset.value.shapeOff) % 4) + 4) % 4])
const nextPreview = computed(() => Array.from(props.nextText ?? '').slice(0, 12).join(''))
const rootRef = ref<HTMLElement | null>(null)
const frameRef = ref<HTMLElement | null>(null)
const nextFrameRef = ref<HTMLElement | null>(null)
const dustRef = ref<HTMLElement | null>(null)
/* 黑金海报层 refs：水印/制图线/线描花(前+后)/星图/米灰块/暗场 */
const wmRef = ref<HTMLElement | null>(null)
const draftRef = ref<HTMLElement | null>(null)
const flowerBackRef = ref<HTMLElement | null>(null)
const flowerFrontRef = ref<HTMLElement | null>(null)
const constelPathRef = ref<SVGPathElement | null>(null)
const constelNodeEls: Array<SVGCircleElement | null> = []
const blockEls: Array<HTMLElement | null> = []
const dipRef = ref<HTMLElement | null>(null)
const CONSTEL_PTS = [
  [110, 640], [300, 525], [475, 590], [655, 435], [840, 505], [1025, 355], [1185, 435],
] as const
const constelLine = CONSTEL_PTS.map((p) => p.join(',')).join(' ')
/* 固定节点池：90 个 span 常驻，按簇 index mod 3 分槽（每簇 30 槽，
   旧/当前/下一簇各占一组）。当前簇跨句不换槽，交接帧零节点
   创建/销毁、零新图层分配。 */
const POOL_PER_CLUSTER = 30
const poolEls: Array<HTMLElement | null> = Array.from({ length: POOL_PER_CLUSTER * 3 }, () => null)
function setPoolEl(slot: number, el: unknown) {
  poolEls[slot] = el instanceof HTMLElement ? el : null
}
const slotOf = (nd: Node) => (((props.index + nd.offset) % 3) + 3) % 3 * POOL_PER_CLUSTER + nd.i
const dotsRef = ref<HTMLElement | null>(null)
let raf = 0
let ro: ResizeObserver | null = null
let viewW = 0
let viewH = 0
let lastBasePx = -1
let lastDustTransform = ''
/* 每字上次写入的 style 值：量化后没变就不写，避免逐字样式失效 */
const lastStyle = new Map<string, Record<string, string>>()
function writeStyle(el: HTMLElement, key: string, prop: string, value: string) {
  let rec = lastStyle.get(key)
  if (!rec) { rec = {}; lastStyle.set(key, rec) }
  if (rec[prop] === value) return
  rec[prop] = value
  ;(el.style as unknown as Record<string, string>)[prop] = value
}
/* 临界阻尼弹簧状态：值 + 速度，目标再怎么拐弯轨迹都连续圆润 */
const cam = { x: 0, y: 0, s: 0.4, r: 0 }
const vel = { x: 0, y: 0, s: 0, r: 0 }
let dispGlobal = 0
let progVel = 0
let prevTarget: number | null = null
let targetVelSmooth = 0
let lastIndex = -999
let lastT = 0
let lastFrameAt = 0
function spring(cur: number, v: number, target: number, omega: number, dt: number): [number, number] {
  // 子步半隐式积分，dt 大也不抖、不超调（临界阻尼）
  let x = cur
  let vv = v
  let remain = dt
  while (remain > 0) {
    const h = Math.min(remain, 1 / 240)
    const a = omega * omega * (target - x) - 2 * omega * vv
    vv += a * h
    x += vv * h
    remain -= h
  }
  return [x, vv]
}
const clamp01 = (v: number) => Math.max(0, Math.min(1, v))
/** smootherstep：两端导数为零，分段拼接速度连续 */
const smoother = (v: number) => { const x = clamp01(v); return x * x * x * (x * (x * 6 - 15) + 10) }
/* 全局焦点曲线（v5）：字在全局坐标 u 中占 offset+.08 ~ offset+.82，
   簇间 .82~1.08 是巡航段（上一簇末字→下一簇首字 smootherstep 滑行）。
   按 u 步长 1/32 采样三簇拼成一条曲线再 Catmull-Rom 平滑——换句
   前后是同一条世界曲线，焦点位置与速度都连续，不再句尾对齐 85%
   后换句再跳。曲线按句号缓存，上一句期间下一句的已可算好。 */
const curveCache = new Map<string, Array<{ x: number; y: number }>>()
function focusCurve(idx: number, prev: Node[], cur: Node[], next: Node[]) {
  const key = `${idx}|${portBucket}|${prev[0]?.key ?? ''}|${cur[0]?.key ?? ''}|${next[0]?.key ?? ''}`
  let pts = curveCache.get(key)
  if (pts) return pts
  const clusters: Record<number, Node[]> = { [-1]: prev, 0: cur, 1: next }
  const firstOf = (off: number) => {
    const nd = clusters[off]?.[0]
    if (nd) return { x: nd.wx, y: nd.wy }
    const c = clusterCenter(idx + off)
    const d = dirOf(idx + off)
    return { x: c.x - d.x * 32, y: c.y - d.y * 32 }
  }
  const lastOf = (off: number) => {
    const arr = clusters[off]
    const nd = arr?.[arr.length - 1]
    if (nd) return { x: nd.wx, y: nd.wy }
    const c = clusterCenter(idx + off)
    const d = dirOf(idx + off)
    return { x: c.x + d.x * 32, y: c.y + d.y * 32 }
  }
  pts = []
  for (let k = 0; k <= 64; k++) {
    const u = -0.5 + k / 32
    const base = Math.floor(u - 0.08)
    const local = u - base
    if (local <= 0.82) {
      const nodes = clusters[base]
      if (nodes?.length) pts.push(splinePoint(nodes, clamp01((local - 0.08) / 0.74)))
      else pts.push(firstOf(base))
    } else {
      const a = lastOf(base)
      const b = firstOf(base + 1)
      const e = smoother((local - 0.82) / 0.26)
      pts.push({ x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e })
    }
  }
  curveCache.set(key, pts)
  if (curveCache.size > 8) curveCache.delete(curveCache.keys().next().value as string)
  return pts
}
function curvePoint(pts: Array<{ x: number; y: number }>, u: number) {
  const f = (Math.max(-0.45, Math.min(1.45, u)) + 0.5) * 32
  const i = Math.max(0, Math.min(pts.length - 2, Math.floor(f)))
  const t = f - i
  const p0 = pts[Math.max(0, i - 1)]!
  const p1 = pts[i]!
  const p2 = pts[i + 1]!
  const p3 = pts[Math.min(pts.length - 1, i + 2)]!
  const cr = (a: number, b: number, c: number, d: number) =>
    0.5 * ((2 * b) + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t * t * t)
  return { x: cr(p0.x, p1.x, p2.x, p3.x), y: cr(p0.y, p1.y, p2.y, p3.y) }
}
/** Catmull-Rom 样条穿过字位：镜头目标沿曲线走，不在字与字之间折线拐弯 */
function splinePoint(pts: Array<{ wx: number; wy: number }>, u: number) {
  const n = pts.length
  if (n === 1) return { x: pts[0]!.wx, y: pts[0]!.wy }
  const f = clamp01(u) * (n - 1)
  const i = Math.min(n - 2, Math.floor(f))
  const t = f - i
  const p0 = pts[Math.max(0, i - 1)]!
  const p1 = pts[i]!
  const p2 = pts[i + 1]!
  const p3 = pts[Math.min(n - 1, i + 2)]!
  const cr = (a: number, b: number, c: number, d: number) =>
    0.5 * ((2 * b) + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t * t * t)
  return { x: cr(p0.wx, p1.wx, p2.wx, p3.wx), y: cr(p0.wy, p1.wy, p2.wy, p3.wy) }
}
function frame(now: number) {
  if (!props.active) { raf = 0; return } // inactive 不续 rAF
  raf = requestAnimationFrame(frame)
  if (now - lastFrameAt < 15.5) return // 60fps 节流：高刷屏隔帧，dt 仍按真实间隔累计
  lastFrameAt = now
  const root = rootRef.value
  if (!root || document.hidden) return
  const dtMs = Math.min(50, now - (lastT || now))
  lastT = now
  const dt = Math.max(dtMs, 0.1) / 1000
  // 尺寸由 ResizeObserver 缓存，帧内不读 clientWidth 触发同步布局
  const W = viewW || root.clientWidth
  const H = viewH || root.clientHeight
  if (!W) return
  const port = portRef.value
  const unitX = W / 100
  const unitY = H / 100 * (1 - 0.42 * port) // 竖屏纵向单位 *0.58，字簇不被高拉散
  if (props.index !== lastIndex) {
    if (lastIndex === -999) {
      const c = clusterCenter(props.index)
      const d0 = dirOf(props.index); cam.x = c.x - d0.x * 26; cam.y = c.y - d0.y * 26; cam.s = 0.68; cam.r = 0
      vel.x = vel.y = vel.s = vel.r = 0
      dispGlobal = props.index + clamp01(props.progress); progVel = 0
      prevTarget = null; targetVelSmooth = 0
    }
    // 换句不瞬移：镜头带着巡航速度穿过交接，弹簧参数不换挡
    lastIndex = props.index
  }
  /* 连续相位 + 速度前馈（v5）：弹簧跟踪斜坡恒滞后 2/ω 秒，v4
     换句后 phase 为负、prog 钳 0，焦点冻结约 0.26s 再启动，就是
     那一下顿。前馈把目标按当前句速提前 2/ω，滞后≈0，phase 在
     交接处连续穿过 0 不冻结；句长变化时句速经平滑过渡，速度
     不跳。只有 seek/切歌的大跳才硬对齐。 */
  const target = props.index + clamp01(props.progress)
  if (Math.abs(target - dispGlobal) > 1.6) {
    dispGlobal = target; progVel = 0; prevTarget = null; targetVelSmooth = 0
  } else {
    if (prevTarget !== null && dt > 0) {
      const tv = Math.max(0, Math.min(2, (target - prevTarget) / dt))
      targetVelSmooth += (tv - targetVelSmooth) * (1 - Math.exp(-dt * 12))
    }
    ;[dispGlobal, progVel] = spring(dispGlobal, progVel, target + 2 * targetVelSmooth / 7.5, 7.5, dt)
  }
  prevTarget = target
  const phase = dispGlobal - props.index
  const prog = clamp01(phase)
  /* 交接近距因子：距最近整数句界越近越接近 1（约 ±0.3s 窗口），
     窗口内临时收小 blur/简化辉光/压低装饰，保交接帧时间 */
  const hDist = Math.abs(dispGlobal - Math.round(dispGlobal))
  const hNear = Math.exp(-((hDist / 0.045) ** 2))
  /* 色板向目标插值（约 900ms），量化后写 CSS 变量 */
  {
    const k = 1 - Math.exp(-dt * 3.6)
    let dirty = false
    for (const key of ['base', 'accent', 'light', 'block', 'splitA', 'splitB'] as const) {
      for (let i = 0; i < 3; i++) {
        const diff = palTarget[key][i]! - palCur[key][i]!
        if (Math.abs(diff) > 0.4) { palCur[key][i]! += diff * k; dirty = true }
        else if (palCur[key][i] !== palTarget[key][i]) { palCur[key][i] = palTarget[key][i]!; dirty = true }
      }
    }
    const cssKey = (['base', 'accent', 'light', 'block', 'splitA', 'splitB'] as const)
      .map((key) => palCur[key].map((v) => Math.round(v)).join(',')).join('|')
    if (dirty && cssKey !== palCssKey) {
      palCssKey = cssKey
      const [bCss, aCss, lCss, kCss, sACss, sBCss] = cssKey.split('|')
      palAccentCss = aCss!; palLightCss = lCss!
      palSplitACss = sACss!; palSplitBCss = sBCss!
      root.style.setProperty('--ct-base', `rgb(${bCss})`)
      root.style.setProperty('--ct-accent', `rgb(${aCss})`)
      root.style.setProperty('--ct-light', `rgb(${lCss})`)
      root.style.setProperty('--ct-block', `rgb(${kCss})`)
    }
  }
  const c = clusterCenter(props.index)
  // 焦点走全局曲线：uf=phase 线性巡航，停顿感来自字距与辉光，
  // 交接不归零、不重置（v4 的 pathProg 两端导数为零=句界骤停）
  const fp = curvePoint(focusCurve(props.index, prevNodes.value, curNodes.value, nextNodes.value), phase)
  const fx = fp.x
  const fy = fp.y
  /* 滚转/缩放改连续相位的周期函数（v5）：滚转周期两句，符号逐句
     自然交替且角速度在句界同向连续（v4 符号翻转=角速度反向）；
     缩放句界处约 0.68 且导数为正，推近动作穿过交接继续（v4 句尾
     0.65→句首 0.40 目标跳变，镜头被迫急拉远再推近） */
  /* 黑金海报运镜：滚转基准 -3° 整组微倾，逐句 ±2.2° 摆动；
     推近包络周期连续——句首 0.78 猛推到 1.33（约 1.7 倍），
     中后段落幅定格/极慢推，句尾平滑收回，句界值与导数都接得上 */
  const camI = Math.pow(Math.max(0, Number(cust().cameraIntensity ?? 1) * Number(cust().animIntensity ?? 1)), 0.65) // 极端预设乘积开方收敛，默认1不变
  const roll = (preset.value.rollBase + preset.value.rollAmp * camI * Math.sin(Math.PI * dispGlobal)) * (1 - 0.4 * port)
  const pushBump = dirKindOf(props.index) === 5 ? 0.18 * Math.sin(Math.PI * prog) ** 2 : 0
  const pFrac = ((phase % 1) + 1) % 1
  const pEnd = preset.value.pushEnd
  const hEnd = preset.value.holdEnd
  const pushEnv = pFrac < pEnd ? smoother((pFrac - 0.04) / (pEnd - 0.04))
    : pFrac < hEnd ? 1 + (pFrac - pEnd) * 0.06
      : (1 + (hEnd - pEnd) * 0.06) * (1 - smoother((pFrac - hEnd) / (1.06 - hEnd)))
  const targetS = 0.78 + (preset.value.pushAmp * pushEnv + pushBump) * camI * (1 - 0.32 * port)
  ;[cam.x, vel.x] = spring(cam.x, vel.x, fx, 4.4, dt)
  ;[cam.y, vel.y] = spring(cam.y, vel.y, fy, 4.4, dt)
  ;[cam.s, vel.s] = spring(cam.s, vel.s, targetS, 3.6, dt)
  ;[cam.r, vel.r] = spring(cam.r, vel.r, roll, 3.0, dt)
  if (dustRef.value) {
    const f = 0.16
    const sc = 1 + (cam.s - 1) * f
    const dustT = `translate3d(${(-(cam.x - c.x) * f * unitX).toFixed(1)}px, ${(-(cam.y - c.y) * f * unitY).toFixed(1)}px, 0) scale(${sc.toFixed(3)}) rotate(${(cam.r * f).toFixed(2)}deg)`
    if (dustT !== lastDustTransform) { lastDustTransform = dustT; dustRef.value.style.transform = dustT }
  }
  /* —— 黑金海报背景层 ——
     视差：水印 .6 / 制图线 .8 / 线描花后 .7 前 1.15，位置都以
     簇中心为锚、随镜头反向漂，层间错速就是纵深。全部只写
     transform/opacity（量化），不触发布局。 */
  const par = (f: number) => ({
    x: W / 2 + (c.x - cam.x) * f * cam.s * unitX,
    y: H / 2 + (c.y - cam.y) * f * cam.s * unitY,
  })
  const setLayer = (el: HTMLElement | null, key: string, x: number, y: number,
    rotDeg: number, scale: number, opacity: number) => {
    if (!el) return
    writeStyle(el, key, 'transform',
      `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%,-50%) rotate(${rotDeg.toFixed(2)}deg) scale(${scale.toFixed(3)})`)
    writeStyle(el, key, 'opacity', (Math.round(opacity * 100) / 100).toFixed(2))
  }
  {
    const wm = par(0.6)
    // 同句巨字水印：句界透明度压到最低，换字不跳；放大被边缘裁切
    setLayer(wmRef.value, '__wm', wm.x, wm.y - H * 0.04, cam.r * 0.6 - 2,
      0.9 + cam.s * 0.35, Math.min(1, 0.62 * Number(cust().atmosphere ?? 1)) * Math.sin(Math.PI * clamp01(phase)) ** 0.7)
    const dr = par(0.8)
    setLayer(draftRef.value, '__draft', dr.x, dr.y, cam.r * 0.8, 0.92 + cam.s * 0.18, Math.min(1, 0.85 * Number(cust().atmosphere ?? 1)))
    const fb = par(0.7)
    setLayer(flowerBackRef.value, '__flowerB', fb.x - W * 0.34, fb.y + H * 0.26,
      cam.r + prog * 9, 0.8 + cam.s * 0.3, Math.min(1, 0.75 * Number(cust().atmosphere ?? 1)))
    const ff = par(1.15)
    setLayer(flowerFrontRef.value, '__flowerF', ff.x + W * 0.38, ff.y - H * 0.3,
      cam.r - prog * 12, 0.55 + cam.s * 0.28, Math.min(1, 0.9 * Number(cust().atmosphere ?? 1)))
    /* 星图连线 draw-on：每句中段（prog .32–.68，约 0.5–0.8s）
       细金线扫过，节点随线头逐个点亮，扫完淡出 */
    const draw = smoother((prog - 0.32) / 0.36)
    const constelOp = Math.sin(Math.PI * clamp01((prog - 0.28) / 0.52)) ** 1.2
    if (constelPathRef.value) {
      const off = (Math.round((1 - draw) * 1000) / 10).toFixed(1)
      if (constelPathRef.value.style.strokeDashoffset !== off) {
        constelPathRef.value.style.strokeDashoffset = off
      }
      const op = (Math.round(constelOp * 85) / 100).toFixed(2)
      if (constelPathRef.value.style.opacity !== op) constelPathRef.value.style.opacity = op
    }
    constelNodeEls.forEach((el, i) => {
      if (!el) return
      const on = clamp01(draw * (CONSTEL_PTS.length - 1) - i + 1)
      const op = (Math.round(on * constelOp * 100) / 100).toFixed(2)
      if (el.style.opacity !== op) el.style.opacity = op
    })
    /* 米灰色块 3 块：句内滑入错位停住，换行 glitch 时横向错切。
       小块不横贯画面，不是白色带子。 */
    const glitch = hNear * (0.6 + 0.4 * Math.sin(now / 47))
    blockEls.forEach((el, i) => {
      if (!el) return
      const dirSign = (props.index + i) % 2 === 0 ? 1 : -1
      const slide = smoother((prog - 0.08 - i * 0.09) / 0.3)
      const bx = W * (0.14 + i * 0.34) + dirSign * (1 - slide) * W * 0.22
        + (i % 2 === 0 ? 1 : -1) * glitch * 16
      const by = H * (i === 1 ? 0.8 : 0.16 + i * 0.05) + (cam.y - c.y) * 0.5 * (1 - 0.42 * port)
      setLayer(el, `__block${i}`, bx, by, cam.r * 0.7 + (i - 1) * 2,
        0.85 + cam.s * 0.25, 0.5 * slide * (1 - smoother((prog - 0.88) / 0.12)))
    })
    // 换行暗场下潜：句界短暂压暗，叠化感
    if (dipRef.value) {
      writeStyle(dipRef.value, '__dip', 'opacity', (Math.round(hNear * 38) / 100).toFixed(2))
    }
  }
  // —— 几何框 / 下一句预览框（白色遮挡横条 v6 已删）——
  /* 框固定 CSS 尺寸，只写 transform（含 scale），不写
     width/height —— 每帧改尺寸会触发布局，是交接长帧来源之一 */
  const setFx = (el: HTMLElement | null, key: string, w: number, h: number,
    x: number, y: number, rotDeg: number, opacity: number, baseW = 420, baseH = 420) => {
    if (!el) return
    const t = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%,-50%) rotate(${rotDeg.toFixed(2)}deg) scale(${(w / baseW).toFixed(3)}, ${(h / baseH).toFixed(3)})`
    writeStyle(el, key, 'transform', t)
    writeStyle(el, key, 'opacity', (Math.round(opacity * 100) / 100).toFixed(2))
  }
  {
    // ①当前字簇几何框：视差 0.7 随镜头漂，句首浮现、句中退场
    const shape = frameShape.value
    const base = Math.min(W, H) * 0.5 * (0.55 + cam.s * 0.5) * (shape === 'diamond' ? 0.85 : 1)
    const fw = shape === 'rect' ? base * 1.25 : base
    const fh = shape === 'rect' ? base * 0.6 : base
    const fx = W / 2 + (c.x - cam.x) * 0.7 * cam.s * unitX
    const fy = H / 2 + (c.y - cam.y) * 0.7 * cam.s * unitY
    const fRot = (shape === 'diamond' ? 45 : shape === 'rect' ? -3 : 0)
      + prog * (shape === 'ring' || shape === 'orbit' ? 16 : 7) + cam.r * 0.5
    const fOp = 0.52 * smoother(phase / 0.18) * (1 - smoother((prog - 0.55) / 0.25)) * (1 - 0.35 * hNear)
    setFx(frameRef.value, '__frame', fw, fh, fx, fy, fRot, fOp)
    // 轨道圆点列：反向慢转，只写 transform；交接窗口内跳过写入省帧
    if (dotsRef.value && hNear < 0.5) {
      const dt2 = `rotate(${(-phase * 46).toFixed(2)}deg)`
      writeStyle(dotsRef.value, '__dots', 'transform', dt2)
      writeStyle(dotsRef.value, '__dots', 'opacity',
        (Math.round((shape === 'orbit' ? 1 : 0.55) * 100) / 100).toFixed(2))
    }
    // 下一句预览框：右上弱浮现，与当前框先后交接
    const nShape = nextShape.value
    const nBase = Math.min(W, H) * 0.22 * (0.85 + 0.15 * smoother((prog - 0.45) / 0.3)) * (1 - 0.15 * port)
    const nOp = nextPreview.value
      ? 0.68 * smoother((prog - 0.4) / 0.3) * (1 - smoother((phase - 0.86) / 0.13)) * (1 - 0.35 * hNear)
      : 0
    setFx(nextFrameRef.value, '__nextframe',
      nShape === 'rect' ? nBase * 1.35 : nBase, nShape === 'rect' ? nBase * 0.62 : nBase,
      W * (0.8 - 0.1 * port), H * (0.3 - 0.05 * port), (nShape === 'diamond' ? 45 : nShape === 'rect' ? -3 : 0) + prog * 5, nOp)
  }
  const basePx = Math.round(Math.min(H * 0.155, W * (0.1 - 0.018 * port)) * Number(cust().fontScale ?? 1) * 2) / 2
  const breathe = 1 + Math.sin(now / 950) * 0.14
  /* 红青色散随镜头速度 + 换行 glitch 切片幅度（句界峰值） */
  const camSpeed = Math.hypot(vel.x, vel.y)
  const aberr = Math.round(Math.min(6, camSpeed * 0.07 + hNear * 4.2) * 2) / 2
  const usedSlots = new Set<number>()
  for (const nd of nodes.value) {
    if (nd.i >= POOL_PER_CLUSTER) continue
    const slot = slotOf(nd)
    usedSlots.add(slot)
    const el = poolEls[slot]
    if (!el) continue
    if (el.textContent !== nd.ch) el.textContent = nd.ch
    const key = `slot${slot}`
    const charT = nd.n <= 1 ? 0 : nd.i / (nd.n - 1)
    /* rel = 全局字坐标 - 焦点相位（v5 统一公式）：字占 offset+.08
       ~offset+.82，与焦点曲线同一坐标系。换句时 offset 与 phase
       同步减 1，rel 严格不变——透视/透明/模糊/辉光全连续，不再
       分段公式在句界对齐拼接。 */
    const rel = nd.offset + 0.08 + charT * 0.74 - phase
    // 透视：已唱平滑进入前景（渐近上限，不跳），未唱平滑退远
    const persp = rel < 0
      ? 1 + 1.35 * (1 - Math.exp(rel * 3.1))
      : Math.max(0.36, Math.exp(-rel * 1.12))
    // 当前字权重：高斯峰，辉光/清晰度随焦点连续涨落
    const glowG = Math.exp(-((rel / 0.085) ** 2))
    /* v6 文字特效（全连续函数）：点亮波浪=焦点前一字先亮起来；
       光泽扫过=亮带沿 rel 周期滑过字面；层级跳动=当前字 pop +
       奇偶微跳；关键词横拉伸（rel≈0）+ 过后纵回弹（rel≈-.09） */
    const rhythmOn = cust().charRhythm !== false
    const wave = (rhythmOn ? Math.exp(-(((rel - 0.18) / 0.17) ** 2)) : 0) * preset.value.fx
    const glossC = 0.55 - ((now / 2100) % 1) * 1.2
    const gloss = Math.exp(-(((rel - glossC) / 0.085) ** 2)) * Math.exp(-((rel / 0.48) ** 2))
    /* v7 关键词弹性入场：临近焦点时缩放带阻尼振荡落定（rel 穿过
       0 时振幅衰减），微旋转同步摆正；重音描边闪烁在入场前峰值 */
    const kwElastic = nd.kw
      ? Math.exp(-Math.abs(rel - 0.04) / 0.13) * Math.sin((rel - 0.04) * 34) * preset.value.fx : 0
    const kwFlash = nd.kw
      ? Math.exp(-(((rel - 0.17) / 0.1) ** 2)) * (0.55 + 0.45 * Math.sin(now / 85 + nd.i * 2.1)) : 0
    const pop = (0.22 * glowG + 0.09 * wave + 0.1 * kwElastic) * Math.pow(Math.max(0, Number(cust().textMomentum ?? 1) * Number(cust().animIntensity ?? 1)), 0.7)
      + 0.045 * Math.sin(now / 170 + nd.i * 1.7) * Math.exp(-((rel / 0.22) ** 2))
    const stretch = nd.kw ? 0.44 * Math.exp(-(((rel - 0.01) / 0.06) ** 2)) : 0
    const rebound = nd.kw ? 0.19 * Math.exp(-(((rel + 0.1) / 0.055) ** 2)) : 0
    const sc = cam.s * nd.size * persp * (1 + nd.depth * 0.2) * (1 + pop)
    // 字距呼吸：近焦点字沿阅读方向微胀缩，整行像在呼吸
    const breatheOff = Math.sin(now / 620 + charT * 5.2) * 3.4 * Math.exp(-((rel / 0.32) ** 2))
    /* v7 句尾散开/句首重组：本簇相位 cp=phase-offset。cp→1 时
       字沿各自确定方向散开（峰值在句界），换句后旧簇继续散着
       淡出；下一簇 cp<0 时从散开状态随 cp→0 重组落位。包络在
       句界两侧连续，不跳。 */
    const cp = phase - nd.offset
    let scatter = 0
    if (cp > 0.78) scatter = Math.sin(Math.PI * clamp01((cp - 0.78) / 0.5))
    else if (cp < 0) scatter = 1 - smoother((cp + 0.28) / 0.28)
    scatter *= nd.offset === 1 ? 0.75 : 1
    const seed = (props.index + nd.offset) * 37 + nd.i * 13
    const sAng = rand(seed) * Math.PI * 2
    const sDist = (14 + rand(seed + 7) * 30) * scatter * preset.value.fx
    // glitch 切片：换行瞬间逐字横向错切（奇偶反向），随 hNear 衰减
    const slice = (nd.i % 2 === 0 ? 1 : -1) * hNear * (4 + rand(seed + 5) * 9)
    const sx = W / 2 + (nd.wx - cam.x) * cam.s * unitX + nd.dx * breatheOff + Math.cos(sAng) * sDist + slice
    const sy = H / 2 + (nd.wy - cam.y) * cam.s * unitY + nd.dy * breatheOff + Math.sin(sAng) * sDist * 0.72
    let opacity: number
    let blur: number
    if (rel < 0) {
      opacity = 0.8 * Math.exp(rel * 2.7)
      blur = Math.min(6, -rel * 9.5)
    } else {
      // 未唱字随距离退远；下一簇在 rel>0.75 后渐隐，句尾自然浮现
      opacity = (0.55 + 0.3 * Math.exp(-rel * 3)) * smoother((1.45 - rel) / 0.7)
      blur = 0.5 + rel * 3.2
    }
    opacity = Math.max(opacity, glowG)
    /* 交接窗口收小 blur 半径（filter 是交接长帧主成本），hNear
       本身连续，收放不跳 */
    blur *= (1 - glowG * 0.94) * (1 - 0.55 * hNear)
    if (sx < -W * 0.45 || sx > W * 1.45 || sy < -H * 0.5 || sy > H * 1.5) opacity = 0
    // 屏外字只写一次 opacity:0，之后整字跳过
    if (opacity <= 0 && lastStyle.get(key)?.opacity === '0') continue
    const mix = Math.round(Math.min(1, glowG + wave * 0.7 + gloss * 0.75) * 20) / 20
    /* 字色渐变流动：封面色板 accent→light 沿字序与演唱相位流动，
       焦点处被 mix 拉向封面色调的近白（light 向白混 55%），
       不再固定暖白——绿封面焦点字泛绿白、红封面泛粉白 */
    const hueT = 0.5 + 0.5 * Math.sin(charT * 5.4 - phase * 6.2 + nd.offset * 1.3)
    const farR = palCur.accent[0] + (palCur.light[0] - palCur.accent[0]) * hueT
    const farG = palCur.accent[1] + (palCur.light[1] - palCur.accent[1]) * hueT
    const farB = palCur.accent[2] + (palCur.light[2] - palCur.accent[2]) * hueT
    const cr = Math.round(farR + (palCur.light[0] + (255 - palCur.light[0]) * 0.55 - farR) * mix)
    const cg = Math.round(farG + (palCur.light[1] + (255 - palCur.light[1]) * 0.55 - farG) * mix)
    const cb = Math.round(farB + (palCur.light[2] + (255 - palCur.light[2]) * 0.55 - farB) * mix)
    // 描边→实心：未唱字半透明填充+细描边，临近焦点填满、描边退去
    const fillA = rel <= 0 ? 1 : Math.round((0.55 + 0.45 * (1 - clamp01(rel / 0.3))) * 20) / 20
    const strokeW = (rel <= 0.02 ? 0 : Math.round(clamp01((rel - 0.02) / 0.18) * 8) / 5)
      + Math.round(kwFlash * 9) / 5
    /* v7 字簇透视摆动：近焦点字带 rotateX/Y 轻摆（父级 perspective），
       散开时附加微旋转；关键词弹性落定同步摆正 */
    const swayAmp = Math.exp(-((rel / 0.45) ** 2))
    const rotX = Math.sin(now / 1050 + nd.offset * 1.7) * 7 * swayAmp
    const rotY = Math.cos(now / 1280 + nd.offset * 1.3) * 9 * swayAmp
    const rotZ = nd.rot + cam.r + kwElastic * 6 + scatter * (rand(seed + 3) - 0.5) * 26
    writeStyle(el, key, 'transform',
      `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%,-50%) rotateX(${rotX.toFixed(2)}deg) rotateY(${rotY.toFixed(2)}deg) rotate(${rotZ.toFixed(2)}deg) scale(${(sc * (1 + stretch)).toFixed(3)}, ${(sc * (1 + rebound - stretch * 0.35)).toFixed(3)})`)
    writeStyle(el, key, 'opacity', (Math.round(opacity * 100) / 100).toFixed(2))
    // blur 量化到 0.5px 档，档位没变不重绘
    const blurQ = Math.round(blur * 2) / 2
    writeStyle(el, key, 'filter', blurQ > 0.12 ? `blur(${blurQ.toFixed(1)}px)` : 'none')
    writeStyle(el, key, 'color', `rgba(${cr},${cg},${cb},${fillA.toFixed(2)})`)
    writeStyle(el, key, 'webkitTextStroke', strokeW > 0.05
      ? `${strokeW.toFixed(1)}px rgba(${palLightCss},${Math.min(0.95, Math.max(0.78, 0.6 * (1 - fillA) + 0.12 + kwFlash * 0.55)).toFixed(2)})` : '0px transparent')
    const glow = Math.round(Math.min(1.9, glowG * breathe * Number(cust().glowIntensity ?? 1)) * 20) / 20
    const waveGlow = Math.round(wave * 20) / 20
    // 交接窗口辉光简化为单层阴影，省大半径重绘
    /* v7 已唱四重拖尾残影：逆阅读方向逐层拉长变淡，随远去衰减；
       交接窗口内只留两层保帧时间（量化防重绘） */
    const trailA = rel < -0.02 && rel > -0.55
      ? Math.round(Math.min(0.6, 0.42 * preset.value.fx) * Math.exp(rel * 3.8) * 20) / 20 : 0
    const trailLayer = (dist: number, blurPx: number, a: number) =>
      `${(-nd.dx * dist).toFixed(0)}px ${(-nd.dy * dist).toFixed(0)}px ${blurPx}px rgba(${palAccentCss},${a.toFixed(2)})`
    const trail = trailA > 0.02
      ? (hNear > 0.45
        ? `${trailLayer(15, 3, trailA)}, ${trailLayer(31, 7, trailA * 0.45)}, `
        : `${trailLayer(14, 3, trailA)}, ${trailLayer(29, 6, trailA * 0.55)}, ${trailLayer(46, 10, trailA * 0.3)}, ${trailLayer(65, 15, trailA * 0.16)}, `)
      : ''
    // v7 点亮波浪辉光扩散：焦点前一字先泛起金色光晕
    const waveShadow = waveGlow > 0.08 && hNear <= 0.45
      ? `0 0 ${(34 * waveGlow).toFixed(1)}px rgba(${palAccentCss},${Math.min(0.75, 0.55 * waveGlow).toFixed(2)}), ` : ''
    // 色散分离：封面同色系 splitA/splitB 深浅两色（不再固定红蓝），
    // 速度越快/越近句界分离越大，静止时消失
    const chroma = aberr > 0.4
      ? `${(-aberr).toFixed(1)}px 0 0 rgba(${palSplitACss},${Math.min(0.6, aberr * 0.13).toFixed(2)}), ${aberr.toFixed(1)}px 0 0 rgba(${palSplitBCss},${Math.min(0.6, aberr * 0.13).toFixed(2)}), `
      : ''
    writeStyle(el, key, 'textShadow', glow > 0.03
      ? hNear > 0.45
        ? `${chroma}${trail}${waveShadow}0 0 ${(26 * glow).toFixed(1)}px rgba(${palLightCss},${(0.9 * glow).toFixed(2)}), 0 4px 26px rgba(0,0,0,.45)`
        : `${chroma}${trail}${waveShadow}0 0 ${(26 * glow).toFixed(1)}px rgba(${palLightCss},${(0.9 * glow).toFixed(2)}), 0 0 ${(78 * glow).toFixed(1)}px rgba(${palAccentCss},${(0.58 * glow).toFixed(2)}), 0 4px 26px rgba(0,0,0,.45)`
      : `${chroma}${trail}${waveShadow}0 3px 20px rgba(0,0,0,.5)`)
    if (basePx !== lastBasePx || !lastStyle.get(key)?.fontSize) writeStyle(el, key, 'fontSize', `${basePx.toFixed(1)}px`)
    writeStyle(el, key, 'zIndex', String(Math.round(persp * 10)))
  }
  for (let slot = 0; slot < poolEls.length; slot++) {
    if (usedSlots.has(slot)) continue
    const el = poolEls[slot]
    if (el && lastStyle.get(`slot${slot}`)?.opacity !== '0') {
      writeStyle(el, `slot${slot}`, 'opacity', '0')
    }
  }
  lastBasePx = basePx
}
/* 切歌：随机抽新动作套（不与上一首重复）+ 封面层交叉淡化 +
   色板目标更新；布局/中心/曲线缓存全清，整套动作一起换 */
watch(
  () => props.songKey ?? props.coverUrl ?? '',
  (key, prev) => {
    if (prev !== undefined && key !== prev) {
      // 切歌新进包络：600ms ease-out 由糊到实、0.96 放大落位
      // （旧字硬切由封面交叉淡化承接重叠，见 .ct-song-enter）
      const root = rootRef.value
      if (root) {
        root.classList.remove('ct-song-enter')
        void root.offsetWidth
        root.classList.add('ct-song-enter')
      }
      presetIdx.value = pickPreset()
      centerCache.clear(); centerCache.set(0, { x: 0, y: 0 })
      layoutCache.clear(); curveCache.clear()
      lastIndex = -999
    }
  },
)
watch(
  () => props.coverUrl ?? '',
  (url) => {
    const my = ++coverToken
    if (!url) { palTarget = JSON.parse(JSON.stringify(GOLD_PALETTE)) as Palette; return }
    if (coverFrontOn.value) { coverBack.value = url; coverFrontOn.value = false }
    else { coverFront.value = url; coverFrontOn.value = true }
    void extractPalette(url).then((p) => { if (my === coverToken) palTarget = p })
  },
  { immediate: true },
)
function syncSize() {
  const root = rootRef.value
  if (!root) return
  viewW = root.clientWidth
  viewH = root.clientHeight
  portRef.value = portOf(viewW, viewH)
  const bucket = Math.round(portRef.value * 4) / 4
  if (bucket !== portBucket) {
    portBucket = bucket
    layoutCache.clear(); curveCache.clear()
    centerCache.clear(); centerCache.set(0, { x: 0, y: 0 })
  }
  /* 装饰短边缩放：横屏恒 1（原样），竖屏按短边/800 收 */
  const u = 1 - portRef.value * (1 - Math.min(1, Math.min(viewW, viewH) / 800))
  root.style.setProperty('--ct-u', u.toFixed(3))
}
watch(() => props.active, (a) => {
  if (a && !raf) { lastT = 0; lastFrameAt = 0; raf = requestAnimationFrame(frame) }
})
onMounted(() => {
  syncSize()
  if (rootRef.value) {
    ro = new ResizeObserver(syncSize)
    ro.observe(rootRef.value)
  }
  if (props.active) raf = requestAnimationFrame(frame)
})
onBeforeUnmount(() => { cancelAnimationFrame(raf); ro?.disconnect() })
</script>

<template>
  <div ref="rootRef" class="camtext" aria-hidden="true"
    :data-preset="presetIdx" :data-preset-name="preset.name">
    <img v-if="coverBack" class="ct-cover" :src="coverBack" alt="" draggable="false"
      :style="{ opacity: coverFrontOn ? 0 : 0.52 }" />
    <img v-if="coverFront" class="ct-cover" :src="coverFront" alt="" draggable="false"
      :style="{ opacity: coverFrontOn ? 0.52 : 0 }" />
    <div class="ct-poster-bg" />
    <div ref="wmRef" class="ct-watermark">{{ text }}</div>
    <div ref="draftRef" class="ct-draft">
      <i class="ct-ticks-x" /><i class="ct-ticks-y" />
      <b class="ct-cross" style="left:12%;top:18%" /><b class="ct-cross" style="left:86%;top:24%" />
      <b class="ct-cross" style="left:20%;top:82%" /><b class="ct-cross" style="left:78%;top:78%" />
      <b class="ct-cross" style="left:50%;top:12%" />
    </div>
    <div ref="flowerBackRef" class="ct-flower ct-flower-back">
      <svg viewBox="0 0 200 200" fill="none" style="stroke:var(--ct-accent,#c4a066)" stroke-width="1.4">
        <g>
          <ellipse v-for="k in 6" :key="k" cx="100" cy="58" rx="21" ry="44"
            :transform="`rotate(${(k - 1) * 60} 100 100)`" />
          <circle cx="100" cy="100" r="13" /><circle cx="100" cy="100" r="4" style="fill:var(--ct-accent,#c4a066)" />
          <path d="M100 113 C 92 148, 108 168, 100 196" />
          <path d="M100 152 C 76 146, 64 128, 62 112 C 82 116, 96 130, 100 152 Z" />
        </g>
      </svg>
      <i class="ct-spark" style="left:calc(-46px * var(--ct-u, 1));top:calc(18px * var(--ct-u, 1))" /><i class="ct-spark small" style="left:calc(196px * var(--ct-u, 1));top:calc(130px * var(--ct-u, 1))" />
      <u class="ct-dotcluster" style="left:calc(170px * var(--ct-u, 1));top:calc(26px * var(--ct-u, 1))"><s v-for="k in 7" :key="k" /></u>
    </div>
    <div v-for="i in 3" :key="`block${i}`" :ref="(el) => { blockEls[i - 1] = el as HTMLElement | null }"
      class="ct-block" :class="`ct-block-${i}`" />
    <svg class="ct-constel" viewBox="0 0 1280 800" preserveAspectRatio="xMidYMid slice">
      <polyline ref="constelPathRef" :points="constelLine" pathLength="100"
        fill="none" style="stroke:var(--ct-accent,#d8ba8a)" stroke-width="1.3" stroke-dasharray="100" stroke-dashoffset="100" opacity="0" />
      <circle v-for="(p, i) in CONSTEL_PTS" :key="i"
        :ref="(el) => { constelNodeEls[i] = el as SVGCircleElement | null }"
        :cx="p[0]" :cy="p[1]" r="4.5" style="fill:var(--ct-light,#fff8ec)" opacity="0" />
    </svg>
    <div ref="dustRef" class="ct-dust">
      <i v-for="(s, i) in dust" :key="i"
        :style="{ left: `${s.left}%`, top: `${s.top}%`, width: `${s.s}px`, height: `${s.s}px`, opacity: s.o }" />
    </div>
    <div ref="frameRef" class="ct-frame" :class="`ct-${frameShape}`">
      <i />
      <u ref="dotsRef" class="ct-dots"><s v-for="k in 6" :key="k" :style="{ transform: `rotate(${k * 60}deg) translateY(-252px)` }" /></u>
    </div>
    <div ref="nextFrameRef" class="ct-frame ct-nextframe" :class="`ct-${nextShape}`">
      <i /><span>{{ nextPreview }}</span>
    </div>
    <span v-for="slot in POOL_PER_CLUSTER * 3" :key="slot" :ref="(el) => setPoolEl(slot - 1, el)" class="ct-char" />
    <div ref="flowerFrontRef" class="ct-flower ct-flower-front">
      <svg viewBox="0 0 200 200" fill="none" style="stroke:var(--ct-light,#c9a86a)" stroke-width="1.5">
        <g>
          <ellipse v-for="k in 6" :key="k" cx="100" cy="58" rx="21" ry="44"
            :transform="`rotate(${(k - 1) * 60 + 24} 100 100)`" />
          <circle cx="100" cy="100" r="13" /><circle cx="100" cy="100" r="4" style="fill:var(--ct-light,#c9a86a)" />
          <path d="M100 113 C 108 148, 92 168, 100 196" />
        </g>
      </svg>
      <i class="ct-spark" style="left:calc(188px * var(--ct-u, 1));top:calc(8px * var(--ct-u, 1))" /><i class="ct-spark small" style="left:calc(-38px * var(--ct-u, 1));top:calc(148px * var(--ct-u, 1))" />
      <u class="ct-dotcluster" style="left:calc(-58px * var(--ct-u, 1));top:calc(44px * var(--ct-u, 1))"><s v-for="k in 7" :key="k" /></u>
    </div>
    <div ref="dipRef" class="ct-dip" />
  </div>
</template>

<style scoped>
.camtext {
  position: absolute; inset: 0; width: 100%; height: 100%; max-width: none; max-height: none;
  overflow: hidden; pointer-events: none; perspective: 900px;
  --ct-base: #060606; --ct-accent: #c4a066; --ct-light: #f2dcb4; --ct-block: #b3a58f; --ct-u: 1;
  background: var(--ct-base);
}
/* 当前歌封面大面积模糊压暗作海报底图，双层交叉淡化换歌 */
.ct-cover {
  /* max-width/height 必须 none：全局 img{max-width:100%} 会把 118% 钳回
     100%，left:-9% 后右边约 9% 没有封面、露出深色海报底竖条 */
  position: absolute; inset: -9%; width: 118%; height: 118%; max-width: none; max-height: none; z-index: 0;
  object-fit: cover; opacity: 0; pointer-events: none;
  filter: blur(min(88px, calc(var(--custom-bg-blur, 28px) * 1.86))) saturate(1.4) brightness(calc(min(var(--custom-bg-bright, .34) * 1.82, .62)));
  transform: scale(1.12);
  transition: opacity .6s cubic-bezier(0.22, 1, 0.36, 1);
}
/* 海报底：封面色氛围——中心一团封面色光晕 + 左下封面色雾，
   底色层压到 46% 让模糊封面本身的色透出来，整屏随歌变色 */
.ct-poster-bg {
  position: absolute; inset: 0; z-index: 0;
  background:
    radial-gradient(58% 46% at 50% 44%, color-mix(in srgb, var(--ct-accent) 38%, transparent), transparent 70%),
    radial-gradient(72% 58% at 16% 88%, color-mix(in srgb, var(--ct-base) 72%, transparent), transparent 72%),
    radial-gradient(120% 100% at 50% 50%, transparent 42%, rgba(0, 0, 0, .74) 100%),
    color-mix(in srgb, var(--ct-base) 46%, transparent);
}
/* 同句巨字暗金描边水印：放大 2–3 倍、被边缘裁切 */
.ct-watermark {
  position: absolute; left: 0; top: 0; z-index: 1; opacity: 0;
  width: max-content; max-width: none; white-space: nowrap;
  font-family: var(--custom-font, "Noto Serif CJK SC", "Songti SC", "SimSun", serif);
  font-size: calc(168px * var(--ct-u) * var(--custom-font-scale, 1)); font-weight: var(--custom-char-weight, 900); letter-spacing: calc(.06em + var(--custom-letter-spacing, .02em)); line-height: 1.05;
  color: transparent; -webkit-text-stroke: calc(1.5px * var(--ct-u)) color-mix(in srgb, var(--ct-accent) 55%, transparent);
  will-change: transform, opacity;
}
/* 制图版式线：细框+网格+刻度+十字标记 */
.ct-draft {
  position: absolute; left: 0; top: 0; z-index: 1; opacity: 0;
  width: 118%; height: 118%;
  border: 1px solid color-mix(in srgb, var(--ct-accent) 38%, transparent);
  background:
    linear-gradient(color-mix(in srgb, var(--ct-accent) 9%, transparent) 1px, transparent 1px),
    linear-gradient(90deg, color-mix(in srgb, var(--ct-accent) 9%, transparent) 1px, transparent 1px);
  background-size: 96px 96px;
  will-change: transform, opacity;
}
.ct-draft::before {
  content: ""; position: absolute; inset: 26px;
  border: 1px solid color-mix(in srgb, var(--ct-accent) 24%, transparent);
}
.ct-ticks-x {
  position: absolute; left: 0; right: 0; top: 0; height: 12px;
  background: repeating-linear-gradient(90deg, color-mix(in srgb, var(--ct-light) 55%, transparent) 0 1px, transparent 1px 48px);
}
.ct-ticks-y {
  position: absolute; top: 0; bottom: 0; left: 0; width: 12px;
  background: repeating-linear-gradient(color-mix(in srgb, var(--ct-light) 55%, transparent) 0 1px, transparent 1px 48px);
}
.ct-cross { position: absolute; width: 17px; height: 17px; margin: -8px; }
.ct-cross::before, .ct-cross::after {
  content: ""; position: absolute; background: color-mix(in srgb, var(--ct-light) 70%, transparent);
}
.ct-cross::before { left: 8px; top: 0; width: 1px; height: 17px; }
.ct-cross::after { top: 8px; left: 0; height: 1px; width: 17px; }
/* 暗金线描花 + 四角星芒 + 点簇 */
.ct-flower { position: absolute; left: 0; top: 0; width: calc(210px * var(--ct-u)); height: calc(210px * var(--ct-u)); opacity: 0; will-change: transform, opacity; }
.ct-flower svg { width: 100%; height: 100%; overflow: visible; }
.ct-flower-back { z-index: 2; }
.ct-flower-front { z-index: 30; }
.ct-spark {
  position: absolute; width: calc(26px * var(--ct-u)); height: calc(26px * var(--ct-u)); background: var(--ct-light);
  clip-path: polygon(50% 0, 61% 39%, 100% 50%, 61% 61%, 50% 100%, 39% 61%, 0 50%, 39% 39%);
  filter: drop-shadow(0 0 7px color-mix(in srgb, var(--ct-light) 80%, transparent));
}
.ct-spark.small { width: calc(15px * var(--ct-u)); height: calc(15px * var(--ct-u)); }
.ct-dotcluster { position: absolute; display: grid; grid-template-columns: repeat(4, calc(9px * var(--ct-u))); gap: calc(5px * var(--ct-u)); }
.ct-dotcluster s { width: calc(3.5px * var(--ct-u)); height: calc(3.5px * var(--ct-u)); border-radius: 50%; background: color-mix(in srgb, var(--ct-light) 85%, transparent); }
/* 米灰色块：小块滑入错位，不是横贯白带 */
.ct-block {
  position: absolute; left: 0; top: 0; z-index: 2; opacity: 0;
  background: linear-gradient(135deg, color-mix(in srgb, var(--ct-block) 85%, transparent), color-mix(in srgb, var(--ct-accent) 55%, transparent));
  will-change: transform, opacity;
}
.ct-block-1 { width: calc(148px * var(--ct-u)); height: calc(54px * var(--ct-u)); }
.ct-block-2 { width: calc(210px * var(--ct-u)); height: calc(40px * var(--ct-u)); }
.ct-block-3 { width: calc(104px * var(--ct-u)); height: calc(76px * var(--ct-u)); }
/* 星图连线 */
.ct-constel { position: absolute; inset: 0; z-index: 3; width: 100%; height: 100%; }
.ct-constel polyline { filter: drop-shadow(0 0 5px color-mix(in srgb, var(--ct-accent) 85%, transparent)); }
.ct-constel circle { filter: drop-shadow(0 0 6px color-mix(in srgb, var(--ct-light) 95%, transparent)); }
/* 换行暗场下潜 */
.ct-dip { position: absolute; inset: 0; z-index: 40; background: var(--ct-base); opacity: 0; }
.ct-dust { position: absolute; inset: 0; z-index: 2; will-change: transform; }
.ct-dust i { position: absolute; border-radius: 50%; background: var(--ct-light); }
.ct-char {
  position: absolute; left: 0; top: 0; font-weight: var(--custom-char-weight, 900); line-height: 1;
  font-family: var(--custom-font, "Noto Serif CJK SC", "Songti SC", "SimSun", serif);
  letter-spacing: var(--custom-letter-spacing, .02em);
  white-space: nowrap; opacity: 0;
}
/* 几何线框：细线、低透明，只作舞台参照不抢字 */
.ct-frame {
  position: absolute; left: 0; top: 0; z-index: 2; opacity: 0;
  width: 420px; height: 420px;
  border: 1px solid color-mix(in srgb, var(--ct-accent) 55%, transparent); pointer-events: none;
  will-change: transform, opacity;
}
.ct-frame i {
  position: absolute; inset: 7px; border: 1px solid color-mix(in srgb, var(--ct-accent) 26%, transparent);
}
.ct-ring, .ct-ring i, .ct-orbit, .ct-orbit i { border-radius: 50%; }
.ct-orbit { border-style: dashed; }
/* 轨道圆点列：绕框慢转的小圆点 */
.ct-dots { position: absolute; inset: 0; }
.ct-dots s {
  position: absolute; left: 50%; top: 50%; width: 7px; height: 7px;
  margin: -3.5px; border-radius: 50%; background: color-mix(in srgb, var(--ct-light) 85%, transparent);
  box-shadow: 0 0 10px color-mix(in srgb, var(--ct-light) 60%, transparent);
}
.ct-rect { border-radius: 2px; }
.ct-nextframe { z-index: 3; display: grid; place-items: center; }
.ct-nextframe span {
  max-width: 72%; text-align: center; color: color-mix(in srgb, var(--ct-light) 88%, transparent);
  /* 框靠 transform scale 缩小，字号按比例放大补偿 */
  font-size: calc(36px * var(--ct-u) * var(--custom-font-scale, 1)); letter-spacing: calc(.18em + var(--custom-letter-spacing, .02em)); line-height: 1.7;
  font-family: var(--custom-font, "Noto Serif CJK SC", "Songti SC", "SimSun", serif);
}
.ct-diamond span { transform: rotate(-45deg); }

/* 切歌新进（2026-12-14）：整层 600ms ease-out 无回弹，由糊到实
   0.96→1 放大落位；装饰错峰 40ms；字簇 opacity/transform 由帧循环逐字写，不叠 CSS 动画免幽灵字闪亮/跳位 */
.camtext.ct-song-enter { animation: ct-song-in 600ms cubic-bezier(0.22, 1, 0.36, 1) both; }
@keyframes ct-song-in {
  from { opacity: 0.55; transform: scale(0.96); filter: blur(3px) brightness(0.95); }
  to { opacity: 1; transform: scale(1); filter: blur(0) brightness(1); }
}
.camtext.ct-song-enter .ct-watermark,
.camtext.ct-song-enter .ct-draft,
.camtext.ct-song-enter .ct-flower { animation: ct-song-fade 560ms cubic-bezier(0.22, 1, 0.36, 1) 40ms backwards; }
@keyframes ct-song-fade { from { opacity: 0; } }
@media (prefers-reduced-motion: reduce) {
  .camtext.ct-song-enter,
  .camtext.ct-song-enter .ct-watermark, .camtext.ct-song-enter .ct-draft,
  .camtext.ct-song-enter .ct-flower { animation: none; }
}
</style>
