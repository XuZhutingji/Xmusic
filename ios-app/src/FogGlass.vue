<script setup lang="ts">
/**
 * 雾面玻璃 v5（2026-12-12 用户仍说怪，对照参考截图重定氛围）：
 * 参考是深夜紫蓝雾面——深紫底、强背光光晕在雾后透亮、下半云带翻涌、
 * 手写毛笔字大小不一基线起伏、半透明湿痕带亮边。v4 白天灰白+印刷
 * 宋体巨字+雨点水珠全错。v5：夜色紫蓝压深封面、2-3 团强光晕透雾、
 * 下半云雾带、打包马善政手写体（OFL）、字缩小且每字大小/基线/旋转
 * 不规则、湿痕半透明透光晕、水珠改细密凝结小点+极少量大滴。
 * 手指写字 = 把笔画处的雾抹掉：字形作擦除遮罩逐字擦雾，笔画内露
 * 更深更湿的底层；写完旧句雾慢慢凝回、字迹被盖淡。
 * Canvas 合成：底层清晰封面 / 雾层（预渲染）/ 字形擦除遮罩，三层
 * 每帧合成；渲染分辨率封顶（宽 ≤960）保手机不卡，雾面本身柔软，
 * CSS 放大不露馅。
 * v7（2026-12-12 用户：还可以，氛围感再加强）：构图/手写体不动，
 * 只加氛围——雾更浓更不均匀、云雾团缓慢横流、背光光晕更透且
 * 呼吸明暗、水珠凝结更细密+大滴下滑、湿痕上再蒙一层薄雾融合、
 * 暗角压纵深。新增层全部预渲染，帧内只做整幅 drawImage 平移/
 * 透明度，手机帧预算不增重活。
 * v8（2026-12-12 用户：氛围再加强）：三层视差——背景光晕（色散
 * 边缘）/ 中层云带横流 / 前景薄雾飘移（字前掠过）；整体压回
 * 更深的忧郁紫蓝，凝结水珠更密、大滴下滑更多，湿痕更半透融合。
 */
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
/* 自定义设置全局单例（同 CamText 口径，默认全 1 = 定版原样） */
const cust = (): Record<string, number | boolean> =>
  (globalThis as unknown as { __xmusicCustom?: Record<string, number | boolean> }).__xmusicCustom ?? {}

const props = withDefaults(defineProps<{
  coverUrl?: string
  text: string
  prevText?: string
  /** 当前行逐字进度 0..1 */
  progress: number
  seed?: number
  /** 非激活（切到别的风格/页面）时停 rAF，不空转 */
  active?: boolean
}>(), { active: true })

const canvasRef = ref<HTMLCanvasElement | null>(null)
let raf = 0
let ro: ResizeObserver | null = null
let W = 0
let H = 0
let clearLayer: HTMLCanvasElement | null = null
let fogLayer: HTMLCanvasElement | null = null
/** 呼吸光晕层（透明底，只画光斑）：帧内整幅 drawImage 调透明度 */
let glowLayer: HTMLCanvasElement | null = null
/** 流动云雾层（透明底亮云团）：帧内整幅横移平铺，云团缓慢横流 */
let cloudLayer: HTMLCanvasElement | null = null
/** 前景薄雾层（透明底长条雾絮）：帧内反向慢飘，掠过字前做纵深 */
let frontMistLayer: HTMLCanvasElement | null = null
let coverImg: HTMLImageElement | null = null
let dispProgress = 0
let lastText = ''
let lastPrev = ''
let lastNow = 0
let lastDrawAt = 0
let forceDraw = true
const glyphCache = new Map<string, HTMLCanvasElement>()
const featherCache = new Map<string, HTMLCanvasElement>()
const tintCache = new Map<string, HTMLCanvasElement>()
/** 缓存超限时只淘汰最旧 1/4，避免整表清空的周期性重栅格化尖峰 */
function trimCache(m: Map<string, HTMLCanvasElement>, limit: number) {
  if (m.size <= limit) return
  let n = Math.ceil(m.size / 4)
  for (const k of m.keys()) { if (n-- <= 0) break; m.delete(k) }
}
let fogCopyBuf: HTMLCanvasElement | null = null
let maskBuf: HTMLCanvasElement | null = null
let tmpBuf: HTMLCanvasElement | null = null

const FONT = '"Ma Shan Zheng","Zhi Mang Xing","KaiTi","STKaiti","Noto Serif CJK SC",serif'
function rand(seed: number) {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453
  return x - Math.floor(x)
}
function mkCanvas(w: number, h: number) {
  const c = document.createElement('canvas')
  c.width = Math.max(2, Math.round(w))
  c.height = Math.max(2, Math.round(h))
  return c
}
function drawCover(ctx: CanvasRenderingContext2D, img: HTMLImageElement | null, blur: number, bright: number, sat: number) {
  ctx.save()
  ctx.filter = `blur(${blur}px) brightness(${bright}) saturate(${sat})`
  if (img && img.naturalWidth) {
    const s = Math.max(W / img.naturalWidth, H / img.naturalHeight) * 1.12
    const w = img.naturalWidth * s
    const h = img.naturalHeight * s
    ctx.drawImage(img, (W - w) / 2, (H - h) / 2, w, h)
  } else {
    const g = ctx.createLinearGradient(0, 0, 0, H)
    g.addColorStop(0, '#8d9cc4')
    g.addColorStop(0.55, '#5d6b96')
    g.addColorStop(1, '#232b45')
    ctx.fillStyle = g
    ctx.fillRect(-blur * 2, -blur * 2, W + blur * 4, H + blur * 4)
  }
  ctx.restore()
}
/** 柔光晕：雾后透出的亮斑（参考图左上/中部几团白光） */
function glowSpots(ctx: CanvasRenderingContext2D, alpha: number) {
  ctx.save()
  ctx.globalCompositeOperation = 'screen'
  // 2-3 团强背光（参考左上/中上/中右的透雾亮斑）+ 两团弱的垫底
  const spots: Array<[number, number, number, number]> = [
    [0.17, 0.3, 0.34, 0.98], [0.45, 0.17, 0.29, 0.88], [0.6, 0.54, 0.42, 1.02],
    [0.34, 0.47, 0.21, 0.7], [0.84, 0.28, 0.24, 0.55], [0.08, 0.72, 0.2, 0.4],
  ]
  for (const [fx, fy, fr, fa] of spots) {
    const r = fr * (H > W ? W * 1.3 : Math.max(W, H)) // 竖屏光晕半径按宽收，不被高撑满
    // 色散边缘：青/品红光晕错开几像素垫在主光斑下，雾后光更梦幻
    for (const [ox, oy, col] of [[-0.012, 0.006, '120,220,255'], [0.012, -0.006, '255,150,220']] as const) {
      const cg = ctx.createRadialGradient((fx + ox) * W, (fy + oy) * H, r * 0.18, (fx + ox) * W, (fy + oy) * H, r * 0.92)
      cg.addColorStop(0, `rgba(${col},0)`)
      cg.addColorStop(0.62, `rgba(${col},${fa * 0.16 * alpha})`)
      cg.addColorStop(1, `rgba(${col},0)`)
      ctx.fillStyle = cg
      ctx.fillRect((fx + ox) * W - r, (fy + oy) * H - r, r * 2, r * 2)
    }
    const g = ctx.createRadialGradient(fx * W, fy * H, 0, fx * W, fy * H, r)
    g.addColorStop(0, `rgba(250,251,255,${Math.min(1, fa * alpha)})`)
    g.addColorStop(0.16, `rgba(232,238,255,${Math.min(1, fa * 0.82 * alpha)})`)
    g.addColorStop(0.42, `rgba(198,206,255,${fa * 0.5 * alpha})`)
    g.addColorStop(0.74, `rgba(140,150,230,${fa * 0.2 * alpha})`)
    g.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = g
    ctx.fillRect(fx * W - r, fy * H - r, r * 2, r * 2)
  }
  ctx.restore()
}
function prerender() {
  forceDraw = true
  if (!W || !H) return
  // 底层：较清晰、更深更湿的封面 + 光晕 + 下部云带亮部
  clearLayer = mkCanvas(W, H)
  const c = clearLayer.getContext('2d')!
  drawCover(c, coverImg, Math.max(6, W * 0.012), 0.3, 1.15)
  // 薰衣草紫氛围罩（参考的雾色基调，封面再偏色也压回这个氛围）
  const tint = c.createLinearGradient(0, 0, 0, H)
  tint.addColorStop(0, 'rgba(30,30,88,0.72)')
  tint.addColorStop(0.45, 'rgba(26,28,80,0.66)')
  tint.addColorStop(0.75, 'rgba(12,14,50,0.72)')
  tint.addColorStop(1, 'rgba(4,6,24,0.82)')
  c.fillStyle = tint
  c.fillRect(0, 0, W, H)
  glowSpots(c, 1.02)
  // 下半云带：亮白云层横贯（参考图下半那条云）
  c.save()
  c.globalCompositeOperation = 'screen'
  // 云带暗部先行（翻涌的阴影），再叠亮部
  c.globalCompositeOperation = 'source-over'
  for (let i = 0; i < 60; i++) {
    const x = rand(i * 3 + 11) * W
    const y = H * (0.56 + rand(i * 5 + 7) * 0.34)
    const r = W * (0.04 + rand(i * 7 + 3) * 0.12)
    const g = c.createRadialGradient(x, y, 0, x, y, r)
    g.addColorStop(0, `rgba(16,18,48,${0.16 + rand(i) * 0.22})`)
    g.addColorStop(1, 'rgba(16,18,48,0)')
    c.fillStyle = g
    c.beginPath(); c.arc(x, y, r, 0, 7); c.fill()
  }
  c.globalCompositeOperation = 'screen'
  for (let i = 0; i < 120; i++) {
    const x = rand(i * 3 + 211) * W
    const y = H * (0.54 + Math.pow(rand(i * 5 + 7), 1.6) * 0.26)
    const r = W * (0.035 + rand(i * 7 + 3) * 0.11)
    const g = c.createRadialGradient(x, y, 0, x, y, r)
    g.addColorStop(0, `rgba(238,242,255,${0.22 + rand(i) * 0.4})`)
    g.addColorStop(1, 'rgba(232,238,255,0)')
    c.fillStyle = g
    c.beginPath(); c.arc(x, y, r, 0, 7); c.fill()
  }
  c.restore()

  // 雾层：封面被雾压白发灰 + 奶白凝结（不均匀云雾块）+ 细密水珠
  fogLayer = mkCanvas(W, H)
  const f = fogLayer.getContext('2d')!
  drawCover(f, coverImg, Math.max(18, W * 0.045), 0.34, 0.9)
  const milk = f.createLinearGradient(0, 0, 0, H)
  milk.addColorStop(0, 'rgba(52,58,126,0.78)')
  milk.addColorStop(0.45, 'rgba(40,46,110,0.75)')
  milk.addColorStop(0.75, 'rgba(24,28,84,0.76)')
  milk.addColorStop(1, 'rgba(10,13,48,0.74)')
  f.fillStyle = milk
  f.fillRect(0, 0, W, H)
  // 不均匀凝结云块：有的地方雾厚、有的地方薄，光晕从薄处透出
  for (let i = 0; i < 250; i++) {
    const x = rand(i * 13 + 101) * W
    const y = rand(i * 17 + 57) * H
    const r = W * (0.04 + rand(i * 19 + 3) * 0.16)
    const thick = rand(i * 23 + 9) > 0.42
    const g = f.createRadialGradient(x, y, 0, x, y, r)
    g.addColorStop(0, thick ? `rgba(158,166,230,${0.11 + rand(i) * 0.22})` : `rgba(12,14,50,${0.16 + rand(i) * 0.26})`)
    g.addColorStop(1, 'rgba(172,180,236,0)')
    f.fillStyle = g
    f.beginPath(); f.arc(x, y, r, 0, 7); f.fill()
  }
  glowSpots(f, 0.68)
  // 下半云带画在雾层表面（参考：亮云带横贯+暗部翻涌，v5 首录画在
  // 底层被雾盖住看不见）：暗云先行，亮云 screen 叠，底部压暗收尾
  for (let i = 0; i < 70; i++) {
    const x = rand(i * 3 + 311) * W
    const y = H * (0.6 + rand(i * 5 + 7) * 0.36)
    const r = W * (0.04 + rand(i * 7 + 3) * 0.12)
    const g = f.createRadialGradient(x, y, 0, x, y, r)
    g.addColorStop(0, `rgba(13,15,46,${0.26 + rand(i) * 0.3})`)
    g.addColorStop(1, 'rgba(13,15,46,0)')
    f.fillStyle = g
    f.beginPath(); f.arc(x, y, r, 0, 7); f.fill()
  }
  f.save()
  f.globalCompositeOperation = 'screen'
  for (let i = 0; i < 160; i++) {
    const x = rand(i * 3 + 411) * W
    const y = H * (0.55 + Math.pow(rand(i * 5 + 7), 1.7) * 0.27)
    const r = W * (0.02 + rand(i * 7 + 3) * 0.065)
    const g = f.createRadialGradient(x, y, 0, x, y, r)
    g.addColorStop(0, `rgba(216,224,250,${0.11 + rand(i) * 0.24})`)
    g.addColorStop(1, 'rgba(214,222,250,0)')
    f.fillStyle = g
    f.beginPath(); f.arc(x, y, r, 0, 7); f.fill()
  }
  f.restore()
  const shade = f.createLinearGradient(0, H * 0.72, 0, H)
  shade.addColorStop(0, 'rgba(8,10,34,0)')
  shade.addColorStop(1, 'rgba(8,10,34,0.55)')
  f.fillStyle = shade
  f.fillRect(0, H * 0.72, W, H * 0.28)
  // 细密水珠：暗点 + 白高光，大小不一、疏密不均
  // 细密凝结小点：成簇分布、极小极淡，不是均匀雨点
  for (let i = 0; i < 6200; i++) {
    const cl = Math.floor(rand(i * 7 + 3) * 64)
    const cx = rand(cl * 101 + 7) * W
    const cy = rand(cl * 103 + 13) * H
    const x = cx + (rand(i * 29 + 7) - 0.5) * W * 0.16
    const y = cy + (rand(i * 31 + 13) - 0.5) * H * 0.16
    const r = 0.3 + Math.pow(rand(i * 37 + 5), 3.2) * 1.05
    f.fillStyle = `rgba(18,22,56,${0.07 + rand(i * 41) * 0.17})`
    f.beginPath(); f.arc(x, y, r, 0, 7); f.fill()
    if (r > 0.7) {
      f.fillStyle = 'rgba(240,246,255,0.4)'
      f.beginPath(); f.arc(x - r * 0.32, y - r * 0.36, r * 0.3, 0, 7); f.fill()
    }
  }
  // 少量大水滴带下滑尾迹
  for (let i = 0; i < 24; i++) {
    const x = rand(i * 43 + 201) * W
    const y = rand(i * 47 + 99) * H * 0.85
    const r = 2.4 + rand(i * 53) * 3.4
    const len = r * (2.2 + rand(i * 59) * 3.6)
    const g = f.createLinearGradient(x, y - len, x, y)
    g.addColorStop(0, 'rgba(240,246,255,0)')
    g.addColorStop(1, 'rgba(240,246,255,0.28)')
    f.fillStyle = g
    f.fillRect(x - r * 0.4, y - len, r * 0.8, len)
    f.fillStyle = 'rgba(30,40,78,0.34)'
    f.beginPath(); f.arc(x, y, r, 0, 7); f.fill()
    f.fillStyle = 'rgba(255,255,255,0.8)'
    f.beginPath(); f.arc(x - r * 0.3, y - r * 0.34, r * 0.32, 0, 7); f.fill()
  }
  // 暗角压纵深：四角沉下去、中心光晕浮起来（烘焙进雾层，帧内零成本）
  const vig = f.createRadialGradient(W * 0.5, H * 0.44, Math.min(W, H) * 0.34, W * 0.5, H * 0.5, Math.max(W, H) * 0.78)
  vig.addColorStop(0, 'rgba(4,5,22,0)')
  vig.addColorStop(0.68, 'rgba(4,5,22,0.26)')
  vig.addColorStop(1, 'rgba(2,3,16,0.72)')
  f.fillStyle = vig
  f.fillRect(0, 0, W, H)

  // 呼吸光晕层：只画光斑的透明层，帧内调透明度做光影呼吸
  glowLayer = mkCanvas(W, H)
  glowSpots(glowLayer.getContext('2d')!, 0.38)
  // 流动云雾层：透明底亮云团（下半云带+上半薄雾），帧内横移平铺
  cloudLayer = mkCanvas(W, H)
  const cl2 = cloudLayer.getContext('2d')!
  cl2.globalCompositeOperation = 'screen'
  for (let i = 0; i < 130; i++) {
    const x = rand(i * 3 + 911) * W
    const y = H * (0.42 + Math.pow(rand(i * 5 + 7), 1.5) * 0.5)
    const r = W * (0.03 + rand(i * 7 + 3) * 0.1)
    const g = cl2.createRadialGradient(x, y, 0, x, y, r)
    g.addColorStop(0, `rgba(218,226,252,${0.03 + rand(i) * 0.08})`)
    g.addColorStop(1, 'rgba(226,233,255,0)')
    cl2.fillStyle = g
    cl2.beginPath(); cl2.arc(x, y, r, 0, 7); cl2.fill()
  }
  for (let i = 0; i < 50; i++) {
    const x = rand(i * 11 + 1013) * W
    const y = rand(i * 13 + 17) * H * 0.55
    const r = W * (0.05 + rand(i * 7 + 3) * 0.13)
    const g = cl2.createRadialGradient(x, y, 0, x, y, r)
    g.addColorStop(0, `rgba(182,190,238,${0.025 + rand(i) * 0.06})`)
    g.addColorStop(1, 'rgba(190,198,242,0)')
    cl2.fillStyle = g
    cl2.beginPath(); cl2.arc(x, y, r, 0, 7); cl2.fill()
  }
  // 前景薄雾：长条横向雾絮（椭圆拉伸），透明底，帧内反向慢飘
  frontMistLayer = mkCanvas(W, H)
  const fm = frontMistLayer.getContext('2d')!
  fm.globalCompositeOperation = 'screen'
  for (let i = 0; i < 46; i++) {
    const x = rand(i * 3 + 2011) * W
    const y = rand(i * 5 + 3011) * H
    const rx = W * (0.16 + rand(i * 7 + 3) * 0.3)
    const ry = rx * (0.1 + rand(i * 11) * 0.12)
    fm.save()
    fm.translate(x, y)
    fm.rotate((rand(i * 13) - 0.5) * 0.22)
    fm.scale(1, ry / rx)
    const g = fm.createRadialGradient(0, 0, 0, 0, 0, rx)
    const tone = rand(i * 17) > 0.35 ? '206,214,248' : '168,178,232'
    g.addColorStop(0, `rgba(${tone},${0.05 + rand(i) * 0.09})`)
    g.addColorStop(0.55, `rgba(${tone},${0.03 + rand(i) * 0.05})`)
    g.addColorStop(1, `rgba(${tone},0)`)
    fm.fillStyle = g
    fm.beginPath(); fm.arc(0, 0, rx, 0, 7); fm.fill()
    fm.restore()
  }
  // 前景暗雾絮：少量深色雾团压出层次（source-over 低透明）
  fm.globalCompositeOperation = 'source-over'
  for (let i = 0; i < 22; i++) {
    const x = rand(i * 3 + 4011) * W
    const y = rand(i * 5 + 5011) * H
    const rx = W * (0.12 + rand(i * 7 + 3) * 0.24)
    fm.save()
    fm.translate(x, y)
    fm.rotate((rand(i * 13) - 0.5) * 0.3)
    fm.scale(1, 0.14 + rand(i * 11) * 0.1)
    const g = fm.createRadialGradient(0, 0, 0, 0, 0, rx)
    g.addColorStop(0, `rgba(14,16,52,${0.05 + rand(i) * 0.08})`)
    g.addColorStop(1, 'rgba(14,16,52,0)')
    fm.fillStyle = g
    fm.beginPath(); fm.arc(0, 0, rx, 0, 7); fm.fill()
    fm.restore()
  }
}

interface Glyph {
  ch: string; x: number; y: number; size: number; rot: number; write: number; idx: number
  /** 实测字宽（px，按 size 计），拉丁整词比单字宽得多 */
  w: number
  latin: boolean
}
/* 全角判定：汉字 + 假名 + 谚文（音节/兼容字母/字母）+ 全角标点，
   这些逐字成槽；其余（拉丁/数字/半角标点）整词成一个 token */
const FULLWIDTH_RE = /[\u1100-\u115f\u2e80-\u303e\u3040-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua000-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]/
let measureCtx: CanvasRenderingContext2D | null = null
/** 实测宽度（em）：不按 0.55 猜，拉丁词宽/全角字宽都以字体实测为准 */
function emWidth(text: string, latin: boolean): number {
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d')
  if (!measureCtx) return text.length * (latin ? 0.55 : 1)
  measureCtx.font = `400 100px ${FONT}`
  const w = measureCtx.measureText(text).width / 100
  return w > 0 ? w : text.length * (latin ? 0.55 : 1)
}
interface Token { text: string; latin: boolean; spaceBefore: number }
function tokenize(text: string): Token[] {
  const out: Token[] = []
  let space = 0
  let word = ''
  const flushWord = () => {
    if (word) { out.push({ text: word, latin: true, spaceBefore: space }); word = ''; space = 0 }
  }
  for (const ch of Array.from(text)) {
    if (/\s/.test(ch)) {
      flushWord()
      space = Math.min(0.9, space + (ch === '\t' ? 0.9 : 0.3)) // 空格只留间距、不占书写槽
    } else if (FULLWIDTH_RE.test(ch)) {
      flushWord()
      out.push({ text: ch, latin: false, spaceBefore: space })
      space = 0
    } else {
      word += ch // 拉丁整词不拆：连同词内撇号/连字符/标点一并成 token
    }
  }
  flushWord()
  return out
}
/* 整词不拆，超宽才拆：单个拉丁词宽于整行（留 8% 容差，避免 fit-bound
   时整句恰好塞满被误拆）才按字切成能塞进行宽的片段，片段间不加空格；
   普通词哪怕行尾放不下也整词折到下一行，绝不出现 its 断成 i/ts。 */
function splitWideTokens(tokens: Token[], size: number, maxW: number): { tokens: Token[]; measured: number[] } {
  const out: Token[] = []
  const meas: number[] = []
  for (const t of tokens) {
    const m = emWidth(t.text, t.latin)
    if (!t.latin || m * 1.45 * size <= maxW * 1.08 || Array.from(t.text).length < 2) {
      out.push(t); meas.push(m); continue
    }
    let chunk = ''
    let first = true
    const flush = () => {
      if (!chunk) return
      out.push({ text: chunk, latin: true, spaceBefore: first ? t.spaceBefore : 0 })
      meas.push(emWidth(chunk, true))
      chunk = ''; first = false
    }
    for (const ch of Array.from(t.text)) {
      if (chunk && emWidth(chunk + ch, true) * 1.45 * size > maxW) flush()
      chunk += ch
    }
    flush()
  }
  return { tokens: out, measured: meas }
}
function layoutLine(text: string, prog: number, seedBase: number, maxW: number, x0: number, yTop: number, sizeCap: number): Glyph[] {
  const rawTokens = tokenize(text)
  if (!rawTokens.length) return []
  /* 拉丁字号倍率 1.45：手写体拉丁 x 高太小，同字号显小一截；
     不引新字体文件（避免打包问题），只放大字号，宽度实测折算 */
  const scaleOf = (t: Token) => (t.latin ? 1.45 : 1)
  const rawMeasured = rawTokens.map((t) => emWidth(t.text, t.latin))
  const units = rawTokens.reduce((a, t, i) => a + (i ? t.spaceBefore * scaleOf(t) : 0) + rawMeasured[i]! * scaleOf(t), 0)
  /* 含拉丁的句子 fit-bound 时不乘 1.04：整句按实测宽恰好塞满一行，
     不把尾词挤到下一行（中文行保持原 1.04 手感） */
  const size = Math.min(sizeCap, maxW / Math.max(units, 1) * (rawTokens.some((t) => t.latin) ? 1 : 1.04))
  const { tokens, measured } = splitWideTokens(rawTokens, size, maxW)
  const hasLatin = tokens.some((t) => t.latin)
  const lineH = size * 1.24 * (hasLatin ? 1.3 : 1)
  const lit = prog * tokens.length
  const out: Glyph[] = []
  let x = x0
  let y = yTop + size
  tokens.forEach((t, i) => {
    const tokenW = measured[i]! * scaleOf(t) * size
    let gap = x > x0 ? t.spaceBefore * scaleOf(t) * size : 0
    // 折行按 token：整词搬到下一行，绝不拆词（+0.5px 容差防 fit-bound 浮点误差误折尾词）
    if (x + gap + tokenW > x0 + maxW + 0.5 && x > x0) { x = x0 + size * 0.4; y += lineH; gap = 0 }
    x += gap
    const s = rand(seedBase + i * 29)
    const s2 = rand(seedBase + i * 47 + 9)
    const s3 = rand(seedBase + i * 67 + 21)
    /* 手写不规则：全角字大小 0.78-1.22、基线起伏 ±0.17 字高、微旋转；
       拉丁整词共享同一份抖动且幅度收小（词内不散、整词不歪） */
    const sizeJ = t.latin ? 0.94 + s2 * 0.12 : 0.78 + s2 * 0.44
    const gSize = size * scaleOf(t) * sizeJ
    out.push({
      ch: t.text, idx: i, latin: t.latin,
      x: x + tokenW / 2,
      y: y + (t.latin
        ? (s - 0.5) * size * 0.12 + Math.sin(i * 1.7 + seedBase) * size * 0.02
        : (s - 0.5) * size * 0.34 + Math.sin(i * 1.7 + seedBase) * size * 0.05),
      size: gSize,
      w: measured[i]! * gSize,
      rot: (s3 - 0.5) * (t.latin ? 0.06 : 0.15),
      write: Math.max(0, Math.min(1, lit - i)),
    })
    /* 拉丁推进严格等于实测词宽（抖动只进字号/旋转）：累计误差不再把
       整词挤出右界或挤折行；全角字保持原字距不均手感 */
    x += tokenW * (t.latin ? 1 : 0.9 + s3 * 0.24)
  })
  return out
}
/* 布局缓存：句/种子/尺寸不变时只更新每字 write，不每帧新建数组对象 */
interface LayoutSlot { key: string; glyphs: Glyph[] }
let curLayout: LayoutSlot = { key: '', glyphs: [] }
let oldLayout: LayoutSlot = { key: '', glyphs: [] }
function cachedLayout(slot: LayoutSlot, text: string, prog: number, seedBase: number, maxW: number, x0: number, yTop: number, sizeCap: number): Glyph[] {
  const key = `${text}|${seedBase}|${W}x${H}|${maxW.toFixed(1)}|${x0.toFixed(1)}|${yTop.toFixed(1)}|${sizeCap.toFixed(2)}`
  if (slot.key !== key) { slot.key = key; slot.glyphs = layoutLine(text, prog, seedBase, maxW, x0, yTop, sizeCap) }
  const lit = prog * slot.glyphs.length
  for (const g of slot.glyphs) g.write = Math.max(0, Math.min(1, lit - g.idx))
  return slot.glyphs
}
/** 单字字形 alpha 图（缓存），擦除时按书写进度做对角渐进揭示 */
function glyphCanvas(g: Glyph): HTMLCanvasElement {
  const key = `${g.ch}|${Math.round(g.size)}`
  let c = glyphCache.get(key)
  if (c) return c
  const pad = g.size * 0.34
  c = mkCanvas(g.w + pad * 2, g.size * 1.24 + pad * 2)
  const ctx = c.getContext('2d')!
  ctx.font = `400 ${g.size}px ${FONT}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = '#fff'
  ctx.transform(1, 0, 0, 1.02, 0, 0)
  ctx.fillText(g.ch, c.width / 2, c.height / 2)
  trimCache(glyphCache, 240)
  glyphCache.set(key, c)
  return c
}
/** 羽化字形（锐核+柔晕，烘焙一次）：擦雾时替代整幅 mask 的 blur 合成 */
function featherGlyph(g: Glyph): HTMLCanvasElement {
  const key = `${g.ch}|${Math.round(g.size)}`
  let c = featherCache.get(key)
  if (c) return c
  const src = glyphCanvas(g)
  c = mkCanvas(src.width, src.height)
  const ctx = c.getContext('2d')!
  ctx.globalAlpha = 0.55
  ctx.filter = `blur(${Math.max(1.5, W * 0.0022).toFixed(1)}px)`
  ctx.drawImage(src, 0, 0)
  ctx.filter = 'none'
  ctx.globalAlpha = 0.9
  ctx.drawImage(src, 0, 0)
  trimCache(featherCache, 240)
  featherCache.set(key, c)
  return c
}
function drawGlyphMask(ctx: CanvasRenderingContext2D, g: Glyph, alpha: number) {
  if (alpha <= 0.01 || g.write <= 0) return
  const src = featherGlyph(g)
  if (g.write >= 1) {
    ctx.save()
    ctx.globalAlpha = alpha
    ctx.translate(g.x, g.y - g.size * 0.36)
    ctx.rotate(g.rot)
    ctx.drawImage(src, -src.width / 2, -src.height / 2)
    ctx.restore()
    return
  }
  // 书写揭示：对角柔边前锋扫过字形（像手指一笔笔抹开，不是整字淡入）
  if (!tmpBuf || tmpBuf.width < src.width || tmpBuf.height < src.height) tmpBuf = mkCanvas(src.width, src.height)
  const tmp = tmpBuf
  const t = tmp.getContext('2d')!
  t.clearRect(0, 0, tmp.width, tmp.height)
  t.drawImage(src, 0, 0)
  if (g.write < 1) {
    const grad = t.createLinearGradient(0, 0, src.width, src.height * 0.7)
    const p = g.write * 1.24
    grad.addColorStop(Math.max(0, p - 0.3), 'rgba(0,0,0,1)')
    grad.addColorStop(Math.min(1, p), 'rgba(0,0,0,0)')
    t.globalCompositeOperation = 'destination-in'
    t.fillStyle = grad
    t.fillRect(0, 0, src.width, src.height)
    t.globalCompositeOperation = 'source-over'
  }
  ctx.save()
  ctx.globalAlpha = alpha
  ctx.translate(g.x, g.y - g.size * 0.36)
  ctx.rotate(g.rot)
  ctx.drawImage(tmp, 0, 0, src.width, src.height, -src.width / 2, -src.height / 2, src.width, src.height)
  ctx.restore()
}

function tintedGlyph(g: Glyph, color: string, blurPx = 0): HTMLCanvasElement {
  const key = `${g.ch}|${Math.round(g.size)}|${color}|${blurPx}`
  let c = tintCache.get(key)
  if (c) return c
  const src = glyphCanvas(g)
  c = mkCanvas(src.width, src.height)
  const ctx = c.getContext('2d')!
  // 湿边/内透光的模糊在烘焙时做一次，帧内不再逐字切 ctx.filter
  if (blurPx) ctx.filter = `blur(${blurPx}px)`
  ctx.drawImage(src, 0, 0)
  ctx.filter = 'none'
  ctx.globalCompositeOperation = 'source-in'
  ctx.fillStyle = color
  ctx.fillRect(0, 0, src.width, src.height)
  trimCache(tintCache, 480)
  tintCache.set(key, c)
  return c
}
function frame(now: number) {
  if (!props.active) { raf = 0; return } // inactive 不续 rAF
  raf = requestAnimationFrame(frame)
  const canvas = canvasRef.value
  if (!canvas || !W || document.hidden) return
  const ctx = canvas.getContext('2d')
  if (!ctx || !clearLayer || !fogLayer) return
  const dt = lastNow ? Math.min(0.1, Math.max(0.001, (now - lastNow) / 1000)) : 1 / 60
  lastNow = now
  if (props.text !== lastText) { lastText = props.text; dispProgress = Math.min(dispProgress, props.progress); forceDraw = true }
  if ((props.prevText ?? '') !== lastPrev) { lastPrev = props.prevText ?? ''; forceDraw = true }
  const target = Math.max(0, Math.min(1, props.progress))
  if (Math.abs(target - dispProgress) > 0.35) dispProgress = target
  // 时间常数平滑（原 0.16/帧在 60fps 的等效 tau），高刷屏手感一致
  else dispProgress += (target - dispProgress) * (1 - Math.exp(-dt / 0.095))
  // 进度已收敛且无新内容：雾漂移降到约 20fps 重绘，不抢转场帧预算
  if (!forceDraw && Math.abs(target - dispProgress) < 0.0006 && now - lastDrawAt < 50) return
  forceDraw = false
  lastDrawAt = now
  const prog = dispProgress
  const seedBase = (props.seed ?? 0) * 131 + 17

  ctx.clearRect(0, 0, W, H)
  ctx.drawImage(clearLayer, 0, 0)
  { const bd = Number(cust().bgDarken ?? 0.34)
    if (bd < 0.33) { ctx.fillStyle = `rgba(2,3,14,${Math.min(0.82, (0.34 - bd) * 2.4)})`; ctx.fillRect(0, 0, W, H) }
    else if (bd > 0.35) { ctx.fillStyle = `rgba(235,240,255,${Math.min(0.35, (bd - 0.34) * 0.95)})`; ctx.fillRect(0, 0, W, H) } }
  // 当前句横贯上半、旧句左下锚点（对角构图）
  const port = H > W
  const cur = cachedLayout(curLayout, props.text, prog, seedBase, W * 0.86, W * 0.06,
    port ? H * 0.15 : H * 0.13,
    (port ? Math.min(W * 0.145, H * 0.105) : Math.min(H * 0.175, W * 0.098)) * Number(cust().fontScale ?? 1))
  const old = props.prevText
    ? cachedLayout(oldLayout, props.prevText, 1, seedBase - 131,
      port ? W * 0.62 : W * 0.4, W * 0.08, H * 0.62,
      port ? W * 0.062 : Math.min(H * 0.085, W * 0.047))
    : []
  // 雾层副本：字形处擦除（羽化两遍），雾面极慢漂移
  if (!fogCopyBuf || fogCopyBuf.width !== W || fogCopyBuf.height !== H) fogCopyBuf = mkCanvas(W, H)
  if (!maskBuf || maskBuf.width !== W || maskBuf.height !== H) maskBuf = mkCanvas(W, H)
  const fogCopy = fogCopyBuf
  const fc = fogCopy.getContext('2d')!
  fc.clearRect(0, 0, W, H)
  const driftX = Math.sin(now * Number(cust().animSpeed ?? 1) / 5200) * W * 0.006
  const driftY = Math.cos(now / 6800) * H * 0.005
  fc.drawImage(fogLayer, driftX - 6, driftY - 6, W + 12, H + 12)
  const mask = maskBuf
  const mc = mask.getContext('2d')!
  mc.clearRect(0, 0, W, H)
  // 旧句：雾重新凝结，擦除量随当前句推进衰减
  const oldAlpha = 0.68 * Math.max(0, 1 - prog * 1.15)
  for (const g of old) drawGlyphMask(mc, g, oldAlpha)
  for (const g of cur) drawGlyphMask(mc, g, 0.97)
  // 羽化已烘焙进字形遮罩，整幅合成不再带 blur filter
  fc.save()
  fc.globalCompositeOperation = 'destination-out'
  fc.drawImage(mask, 0, 0)
  fc.restore()
  ctx.drawImage(fogCopy, 0, 0)
  // 云雾团缓慢横流：预渲染云层整幅横移平铺（两遍 drawImage，无逐团计算）
  if (cloudLayer) {
    const flow = (now * 0.006 * Number(cust().animSpeed ?? 1)) % W
    ctx.save()
    ctx.globalCompositeOperation = 'screen'
    ctx.globalAlpha = Math.min(0.55, 0.52 * Number(cust().atmosphere ?? 1))
    ctx.drawImage(cloudLayer, flow - W, Math.sin(now / 9000) * H * 0.008)
    ctx.drawImage(cloudLayer, flow, Math.sin(now / 9000) * H * 0.008)
    ctx.restore()
  }
  // 笔画湿痕加深 + 湿边亮线 + 水珠沿笔画聚集
  for (const g of [...old.map((g) => ({ g, a: oldAlpha })), ...cur.map((g) => ({ g, a: 1 }))]) {
    if (g.g.write <= 0 || g.a <= 0.02) continue
    const src = glyphCanvas(g.g)
    ctx.save()
    ctx.translate(g.g.x, g.g.y - g.g.size * 0.36)
    ctx.rotate(g.g.rot)
    // 湿边：字形偏移一线的高光（被推开的雾水边缘）
    ctx.globalAlpha = 0.55 * g.a * Math.min(1, g.g.write * 1.6)
    ctx.globalCompositeOperation = 'screen'
    const edge = tintedGlyph(g.g, 'rgba(245,250,255,1)', 2)
    ctx.drawImage(edge, -src.width / 2 + 1.6, -src.height / 2 + 2.2)
    // 笔画内湿痕：半透明深蓝紫，透出底层光晕，不是实色印刷
    ctx.globalCompositeOperation = 'multiply'
    ctx.globalAlpha = 0.8 * g.a * Math.min(1, g.g.write * 1.8)
    const wet = tintedGlyph(g.g, 'rgb(20,24,70)')
    ctx.drawImage(wet, -src.width / 2, -src.height / 2)
    // 内部透光：笔画里透出雾后光晕的薰衣草亮
    ctx.globalCompositeOperation = 'screen'
    ctx.globalAlpha = 0.3 * g.a * Math.min(1, g.g.write * 1.8)
    const inner = tintedGlyph(g.g, 'rgba(196,206,255,1)', 1)
    ctx.drawImage(inner, -src.width / 2, -src.height / 2)
    ctx.restore()
    // 水珠沿笔画聚集：字框内确定性小点，写到才显
    ctx.globalCompositeOperation = 'screen'
    for (let k = 0; k < 10; k++) {
      const px = g.g.x + (rand(g.g.idx * 61 + k * 17 + seedBase) - 0.5) * Math.max(g.g.size, g.g.w) * 0.92
      const py = g.g.y - g.g.size * 0.36 + (rand(g.g.idx * 71 + k * 23 + seedBase) - 0.5) * g.g.size * 0.92
      const r = 0.8 + rand(k * 31 + g.g.idx) * 1.9
      ctx.fillStyle = `rgba(255,255,255,${0.5 * g.a * Math.min(1, g.g.write * 2)})`
      ctx.beginPath(); ctx.arc(px, py, r, 0, 7); ctx.fill()
    }
    ctx.globalCompositeOperation = 'source-over'
    ctx.globalAlpha = 1
  }
  // 薄雾回罩：湿痕字迹上再蒙一层极薄的雾，字与雾融合得更深
  ctx.save()
  ctx.globalAlpha = Math.min(0.6, (0.1 + 0.025 * Math.sin(now / 7000)) * Number(cust().atmosphere ?? 1))
  ctx.drawImage(fogLayer, -driftX * 1.6 - 8, -driftY * 1.6 - 8, W + 16, H + 16)
  ctx.restore()
  // 前景薄雾飘移：与中层云带反向、更慢，掠过字前形成三层视差
  if (frontMistLayer) {
    const flowF = W - ((now * 0.0035) % W)
    ctx.save()
    ctx.globalAlpha = Math.min(0.65, 0.62 * Number(cust().atmosphere ?? 1))
    const fy = Math.cos(now / 11000) * H * 0.012
    ctx.drawImage(frontMistLayer, flowF - W, fy)
    ctx.drawImage(frontMistLayer, flowF, fy)
    ctx.restore()
  }
  // 光影呼吸：背光光晕缓慢明暗（预渲染层只调透明度）
  if (glowLayer) {
    ctx.save()
    ctx.globalCompositeOperation = 'screen'
    ctx.globalAlpha = Math.min(1, (0.2 + 0.16 * (0.5 + 0.5 * Math.sin(now / 3400))) * Number(cust().glowIntensity ?? 1) * Number(cust().atmosphere ?? 1))
    ctx.drawImage(glowLayer, 0, 0)
    ctx.restore()
  }
  // 大水滴缓慢下滑：确定性轨迹（位置由时间推导，零状态），带湿尾迹
  ctx.save()
  ctx.globalCompositeOperation = 'screen'
  for (let i = 0; i < 20; i++) {
    const speed = 0.008 + rand(i * 61 + 7) * 0.014
    const cyc = (now / 1000 * speed + rand(i * 67 + 13)) % 1
    const x = (0.04 + rand(i * 71 + 3) * 0.92) * W + Math.sin(cyc * 22 + i) * 1.6
    const y = cyc * H * 1.04
    const r = 1.8 + rand(i * 73) * 2.6
    const fade = Math.sin(cyc * Math.PI)
    const tail = r * (3 + rand(i * 79) * 3)
    const tg = ctx.createLinearGradient(x, y - tail, x, y)
    tg.addColorStop(0, 'rgba(240,246,255,0)')
    tg.addColorStop(1, `rgba(240,246,255,${0.22 * fade})`)
    ctx.fillStyle = tg
    ctx.fillRect(x - r * 0.36, y - tail, r * 0.72, tail)
    ctx.fillStyle = `rgba(235,242,255,${0.5 * fade})`
    ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill()
    ctx.fillStyle = `rgba(255,255,255,${0.85 * fade})`
    ctx.beginPath(); ctx.arc(x - r * 0.3, y - r * 0.34, r * 0.34, 0, 7); ctx.fill()
  }
  ctx.restore()
}

function resize() {
  const canvas = canvasRef.value
  const parent = canvas?.parentElement
  if (!canvas || !parent) return
  const rect = parent.getBoundingClientRect()
  const scale = Math.min(1, 960 / Math.max(rect.width, 1))
  const w = Math.max(2, Math.round(rect.width * scale))
  const h = Math.max(2, Math.round(rect.height * scale))
  if (w === W && h === H && clearLayer) return
  W = w
  H = h
  canvas.width = W
  canvas.height = H
  glyphCache.clear()
  featherCache.clear()
  tintCache.clear()
  curLayout.key = ''
  oldLayout.key = ''
  prerender()
}
function loadCover(url?: string) {
  coverImg = null
  prerender()
  if (!url) return
  const img = new Image()
  img.crossOrigin = 'anonymous'
  img.referrerPolicy = 'no-referrer'
  img.onload = () => { coverImg = img; prerender() }
  img.onerror = () => {
    // CORS 失败退回无 CORS 加载（画布可能污染但只画不读，无碍）
    const img2 = new Image()
    img2.referrerPolicy = 'no-referrer'
    img2.onload = () => { coverImg = img2; prerender() }
    img2.src = url.replace(/^http:\/\//i, 'https://')
  }
  img.src = url.replace(/^http:\/\//i, 'https://')
}
onMounted(() => {
  // 打包手写体加载完清字形缓存，避免首帧衬线字形被缓存住
  document.fonts?.load('100px "Ma Shan Zheng"').then(() => { glyphCache.clear(); featherCache.clear(); tintCache.clear(); curLayout.key = ''; oldLayout.key = ''; forceDraw = true }).catch(() => {})
  resize()
  loadCover(props.coverUrl)
  let resizeTimer = 0
  ro = new ResizeObserver((entries) => {
    window.clearTimeout(resizeTimer)
    // 横竖屏翻转立即重栅格：等 120ms 防抖会让旧宽高比的雾面被 CSS
    // 拉伸、构图怪一截；同方向的小幅尺寸变化才防抖省重渲染
    const r = entries[0]?.contentRect
    if (r && W && H && (r.width > r.height) !== (W > H)) resize()
    else resizeTimer = window.setTimeout(resize, 120)
  })
  if (canvasRef.value?.parentElement) ro.observe(canvasRef.value.parentElement)
  if (props.active) raf = requestAnimationFrame(frame)
})
watch(() => props.active, (a) => {
  if (a && !raf) { lastNow = 0; forceDraw = true; raf = requestAnimationFrame(frame) }
})
onBeforeUnmount(() => {
  cancelAnimationFrame(raf)
  ro?.disconnect()
})
watch(() => props.coverUrl, (u) => loadCover(u))
</script>

<template>
  <canvas ref="canvasRef" class="fog-glass" aria-hidden="true" />
</template>

<style scoped>
.fog-glass {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  max-width: none;
  max-height: none;
  display: block;
  pointer-events: none;
}
</style>
