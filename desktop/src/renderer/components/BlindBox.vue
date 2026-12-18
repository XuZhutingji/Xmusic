<script setup lang="ts">
/**
 * 每日音乐盲盒（桌面/手机共用同一份）。
 * 每次打开 app 自动弹一次，入口在主页左下小胶囊（不在设置里）；
 * 当天已开过再弹直接显示已开揭晓态。无取消按钮，
 * 打开后无缝浮在当前画面中间——没有面板框，
 * 背景只轻轻压暗、边缘毛玻璃，中心透出当前封面氛围光晕，
 * 点盲盒外任意地方（或 Esc）就取消关闭。
 * 撕锡条 → 盒子柔和转动开盖 → 翻卡揭晓（自动播放）→
 * 可切水晶立方体形态（封面嵌在玻璃立方里，拖拽旋转、松手缓缓自转）→
 * 分享卡 canvas 生成图片保存。无歌单时演示数据兜底并标注。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { fetchCoverImage } from '../services/coverColor'

export interface BlindTrack { id: string; title: string; artist: string; coverUrl: string; album?: string; lyric?: string }
const props = withDefaults(defineProps<{ tracks: BlindTrack[]; ambientCover?: string; lyricLine?: string; demo?: boolean }>(), { ambientCover: '', lyricLine: '', demo: undefined })
const emit = defineEmits<{ (e: 'play', track: BlindTrack): void; (e: 'close'): void }>()

/* 演示曲带真封面（公开 CDN，揭晓照常 emit play 由上层按歌名+歌手搜播）；
   醒时梦暂无稳定公开封面图源，coverUrl 留空走首字渐变兜底 */
const DEMO: BlindTrack[] = [
  { id: 'demo:1', title: '海屿你', artist: '马也_Crabbit', album: '海屿你', coverUrl: 'https://p1.music.126.net/RfguLkQJ8aMVkiIaxdy70Q==/109951170483263672.jpg?imageView&thumbnail=360y360&quality=75&tostatic=0' },
  { id: 'demo:2', title: '如果呢', artist: '郑润泽', album: '如果呢', coverUrl: 'https://p3.music.126.net/-xMsNLpquZTmMZlIztTgHg==/109951165953469081.jpg' },
  { id: 'demo:3', title: '忘不掉的你', artist: 'h3R3', album: '忘不掉的你', coverUrl: 'https://p1.music.126.net/4BCskpY6Rmm-QReHnY8W6Q==/109951166071009318.jpg' },
  { id: 'demo:4', title: '醒时梦', artist: '世界之外', album: '《世界之外》此情久长主题专辑', coverUrl: '' },
]
const pool = computed(() => (props.tracks.length ? props.tracks : DEMO))
/* demo 由上层明示（池空拉真曲兜底也算演示）；未传时按旧口径：无曲=内置演示 */
const isDemo = computed(() => props.demo ?? !props.tracks.length)

function hash(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) }
  return h >>> 0
}
const todayKey = (() => { const d = new Date(); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}` })()
const dateLabel = (() => { const d = new Date(); return `${d.getFullYear()} · ${String(d.getMonth() + 1).padStart(2, '0')} · ${String(d.getDate()).padStart(2, '0')}` })()

interface PlayLog { total: Record<string, number>; todayDate: string; today: Record<string, number> }
function loadLog(): PlayLog {
  try {
    const raw = JSON.parse(localStorage.getItem('xmusic-blindbox-plays') || 'null') as PlayLog | null
    if (raw && raw.total) return raw.todayDate === todayKey ? raw : { total: raw.total, todayDate: todayKey, today: {} }
  } catch { /* 忽略 */ }
  return { total: {}, todayDate: todayKey, today: {} }
}
const log = ref<PlayLog>(loadLog())
function saveLog() { try { localStorage.setItem('xmusic-blindbox-plays', JSON.stringify(log.value)) } catch { /* 忽略 */ } }

/** 累计收听只认真实记录，没记录过就是 0，不拿哈希冒充次数展示或落盘 */
function playCount(t: BlindTrack): number {
  return log.value.total[t.id] ?? 0
}
/**
 * 内部亲和分（不展示、不落盘）：真实收听 + id 哈希的稳定分量，
 * 只用来给抽盒权重和稀有度一个分布，不以「收听次数」名义出现。
 */
function affinity(t: BlindTrack): number {
  return playCount(t) + (hash(t.id) % 26)
}
function draw(list: BlindTrack[]): BlindTrack {
  const weights = list.map((t) => 1 + Math.min(24, affinity(t)))
  const sum = weights.reduce((a, b) => a + b, 0)
  let r = hash(`blindbox:${todayKey}`) % sum
  for (let i = 0; i < list.length; i++) { if (r < weights[i]!) return list[i]!; r -= weights[i]! }
  return list[0]!
}
/* 当日抽取结果冻结并落盘：揭晓后收听计数变化会改权重，
   已开态再打开必须还是同一首，不能重抽跳变 */
const savedPickedId = (() => {
  try {
    const raw = localStorage.getItem('xmusic-blindbox-picked') || ''
    return raw.startsWith(`${todayKey}:`) ? raw.slice(todayKey.length + 1) : ''
  } catch { return '' }
})()
function pickFrom(list: BlindTrack[]): BlindTrack {
  return list.find((t) => t.id === savedPickedId) ?? draw(list)
}
const frozen = ref<BlindTrack>(pickFrom(pool.value))
const picked = computed<BlindTrack>(() => frozen.value)
type Stage = 'sealed' | 'opening' | 'revealed'
/* 当天已开过：启动自动弹/入口再开都直接显示已开揭晓态，不重复撕条、不自动播放 */
const openedToday = (() => {
  try { return localStorage.getItem('xmusic-blindbox-opened') === todayKey } catch { return false }
})()
const stage = ref<Stage>(openedToday ? 'revealed' : 'sealed')
/* 歌单异步加载完成后，未亲手开盒前按真实歌单重抽一次（已开态同样对齐当日抽取） */
watch(pool, (list) => {
  if (list.length && (stage.value === 'sealed' || openedToday)) frozen.value = pickFrom(list)
})
const rarity = computed(() => {
  const n = affinity(picked.value)
  if (n >= 20) return { code: 'SSR', name: '传说', color: '#ffd76a' }
  if (n >= 11) return { code: 'SR', name: '史诗', color: '#c792ff' }
  if (n >= 5) return { code: 'R', name: '稀有', color: '#6ab8ff' }
  return { code: 'N', name: '普通', color: '#9fb4c8' }
})
const todayLoops = computed(() => log.value.today[picked.value.id] ?? 0)
/* 封面缺失/加载失败统一兜底：按歌名+歌手哈希出稳定双色渐变 + 歌名首字，
   卡片/立方体/光晕/分享卡都不露空框（真歌单封面挂了也一样） */
const coverBroken = ref(false)
watch(() => `${picked.value.id}|${picked.value.coverUrl}`, () => { coverBroken.value = false })
const effectiveCover = computed(() => (picked.value.coverUrl && !coverBroken.value ? picked.value.coverUrl : ''))
const fallbackHue = computed(() => hash(`${picked.value.title}|${picked.value.artist}`) % 360)
const fallbackChar = computed(() => picked.value.title.trim().charAt(0) || '♪')
const fallbackStyle = computed(() => {
  const h = fallbackHue.value
  return {
    background:
      `radial-gradient(circle at 32% 26%, hsla(${h}, 72%, 74%, .85), transparent 58%),` +
      `radial-gradient(circle at 78% 88%, hsla(${(h + 72) % 360}, 68%, 52%, .55), transparent 62%),` +
      `linear-gradient(152deg, hsl(${h}, 46%, 34%), hsl(${(h + 58) % 360}, 52%, 16%))`,
  }
})
const haloBroken = ref(false)
watch(() => props.ambientCover, () => { haloBroken.value = false })
const haloCover = computed(() => (props.ambientCover && !haloBroken.value ? props.ambientCover : effectiveCover.value))
function onHaloError() {
  /* 分清是环境封面还是歌曲封面挂了，别误杀另一张 */
  if (haloCover.value && haloCover.value === effectiveCover.value) coverBroken.value = true
  else haloBroken.value = true
}
/* 立方体每面真内容：背面歌词句（当前播放行优先，其次曲目自带，无则专辑名）、顶面日期+编号 */
const lyricFace = computed(() => props.lyricLine?.trim() || picked.value.lyric?.trim() || picked.value.album?.trim() || picked.value.title)
const boxNo = computed(() => `NO.${String(hash(`blindbox:${todayKey}:${picked.value.id}`) % 9000 + 1000)}`)

const tear = ref(0)
const form = ref<'card' | 'crystal'>('card')
const shareUrl = ref('')
let openTimer: ReturnType<typeof setTimeout> | null = null

function onTear() { if (stage.value === 'sealed' && tear.value >= 92) openBox() }
function openBox() {
  if (stage.value !== 'sealed') return
  tear.value = 100
  stage.value = 'opening'
  openTimer = setTimeout(() => {
    /* 撕条动画期间真实歌单刚加载完：揭晓前按真实池重抽，别把演示曲冻成当日盲盒 */
    if (props.tracks.length && picked.value.id.startsWith('demo:')) frozen.value = pickFrom(props.tracks)
    stage.value = 'revealed'
    const t = picked.value
    /* 揭晓一律 emit play（演示曲也播，上层按歌名+歌手搜播原唱）；
       演示池只是不写已开/当日抽取/收听计数，关掉重开还能按真实歌单正式开 */
    if (!t.id.startsWith('demo:')) {
      log.value.total[t.id] = playCount(t) + 1
      log.value.today[t.id] = (log.value.today[t.id] ?? 0) + 1
      saveLog()
      try {
        localStorage.setItem('xmusic-blindbox-opened', todayKey)
        localStorage.setItem('xmusic-blindbox-picked', `${todayKey}:${t.id}`)
      } catch { /* 忽略 */ }
    }
    emit('play', t)
  }, 1700)
}
function reseal() { stage.value = 'sealed'; tear.value = 0; form.value = 'card'; shareUrl.value = '' }

/* 点外面取消 / Esc 取消 */
function onKey(e: KeyboardEvent) { if (e.key === 'Escape') emit('close') }
onMounted(() => window.addEventListener('keydown', onKey, true))
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey, true)
  if (openTimer) clearTimeout(openTimer)
  stopSpin()
})

/* 水晶立方体：拖拽旋转带惯性，松手后缓缓自转 */
const cubeRot = ref({ x: -14, y: -28 })
let drag: { px: number; py: number; x: number; y: number; vx: number; lastT: number } | null = null
let velY = 0.22
let spinRaf = 0
function spinLoop() {
  if (!drag) {
    cubeRot.value = { x: cubeRot.value.x + (-14 - cubeRot.value.x) * 0.012, y: cubeRot.value.y + velY }
    velY += (0.22 - velY) * 0.02
  }
  spinRaf = requestAnimationFrame(spinLoop)
}
function startSpin() { if (!spinRaf) spinRaf = requestAnimationFrame(spinLoop) }
function stopSpin() { if (spinRaf) cancelAnimationFrame(spinRaf); spinRaf = 0 }
watch(form, (f) => { if (f === 'crystal') startSpin(); else stopSpin() })
function cubeDown(e: PointerEvent) {
  drag = { px: e.clientX, py: e.clientY, ...cubeRot.value, vx: 0, lastT: performance.now() }
  ;(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId)
}
function cubeMove(e: PointerEvent) {
  if (!drag) return
  const now = performance.now()
  const y = drag.y + (e.clientX - drag.px) * 0.45
  if (now > drag.lastT) drag.vx = (y - cubeRot.value.y) / Math.max(1, now - drag.lastT) * 16
  drag.lastT = now
  cubeRot.value = { y, x: Math.max(-62, Math.min(38, drag.x - (e.clientY - drag.py) * 0.35)) }
}
function cubeUp() { if (drag) velY = Math.max(-6, Math.min(6, drag.vx || 0.22)); drag = null }

/* 分享卡：canvas 生成图片（日期/歌曲/稀有度/统计），可保存 */
async function makeShare() {
  const t = picked.value
  const cv = document.createElement('canvas'); cv.width = 720; cv.height = 960
  const g = cv.getContext('2d'); if (!g) return
  const grad = g.createLinearGradient(0, 0, 720, 960)
  grad.addColorStop(0, '#16233d'); grad.addColorStop(0.55, '#1d2f52'); grad.addColorStop(1, '#0a1220')
  g.fillStyle = grad; g.fillRect(0, 0, 720, 960)
  const halo = g.createRadialGradient(360, 380, 40, 360, 380, 420)
  halo.addColorStop(0, 'rgba(150,190,255,.34)'); halo.addColorStop(1, 'rgba(150,190,255,0)')
  g.fillStyle = halo; g.fillRect(0, 0, 720, 960)
  const drawTexts = () => {
    g.textAlign = 'center'; g.fillStyle = 'rgba(220,235,255,.75)'
    g.font = '28px sans-serif'; g.fillText('Xmusic 每日音乐盲盒', 360, 92)
    g.font = '24px sans-serif'; g.fillText(dateLabel, 360, 132)
    g.fillStyle = rarity.value.color; g.font = 'bold 44px sans-serif'
    g.fillText(`${rarity.value.code} · ${rarity.value.name}`, 360, 712)
    g.fillStyle = '#fff'; g.font = 'bold 54px sans-serif'; g.fillText(t.title, 360, 786, 640)
    g.fillStyle = 'rgba(220,235,255,.8)'; g.font = '32px sans-serif'; g.fillText(t.artist, 360, 838, 640)
    g.font = '26px sans-serif'
    g.fillText(`今日循环 ${todayLoops.value} 次 · 累计收听 ${playCount(t)} 次`, 360, 896)
  }
  const finish = () => { shareUrl.value = cv.toDataURL('image/png') }
  /* 无封面/封面挂了：同款首字渐变画进分享卡，不留空位 */
  const drawFallbackCover = () => {
    const h = fallbackHue.value
    g.save(); g.beginPath(); g.roundRect(180, 190, 360, 360, 28); g.clip()
    const cg = g.createLinearGradient(180, 190, 540, 550)
    cg.addColorStop(0, `hsl(${h}, 46%, 34%)`); cg.addColorStop(1, `hsl(${(h + 58) % 360}, 52%, 16%)`)
    g.fillStyle = cg; g.fillRect(180, 190, 360, 360)
    const glow = g.createRadialGradient(295, 285, 10, 295, 285, 260)
    glow.addColorStop(0, `hsla(${h}, 72%, 74%, .8)`); glow.addColorStop(1, 'hsla(0, 0%, 0%, 0)')
    g.fillStyle = glow; g.fillRect(180, 190, 360, 360)
    g.fillStyle = 'rgba(255,255,255,.94)'; g.textAlign = 'center'
    g.font = '200px Georgia, "Songti SC", serif'
    g.fillText(fallbackChar.value, 360, 442)
    g.restore()
  }
  if (effectiveCover.value) {
    // 主进程取图（CDN 无 CORS，crossOrigin 直载必拒、分享图会没封面）
    const img = await fetchCoverImage(effectiveCover.value)
    if (img) {
      g.save(); g.beginPath(); g.roundRect(180, 190, 360, 360, 28); g.clip()
      g.drawImage(img, 180, 190, 360, 360); g.restore()
    } else { drawFallbackCover() }
    drawTexts(); finish()
  } else { drawFallbackCover(); drawTexts(); finish() }
}
function saveShare() {
  if (!shareUrl.value) return
  const a = document.createElement('a')
  a.href = shareUrl.value; a.download = `xmusic-blindbox-${todayKey}.png`; a.click()
}
</script>

<template>
  <!-- 无缝浮层：点盲盒外任意地方取消 -->
  <div class="bb-overlay" role="dialog" aria-label="每日音乐盲盒" @pointerdown.self="emit('close')">
    <div class="bb-veil" aria-hidden="true" />
    <img v-if="haloCover" class="bb-halo" :src="haloCover" alt="" aria-hidden="true" referrerpolicy="no-referrer" @error="onHaloError" />
    <div v-else class="bb-halo bb-halo-fallback" :style="fallbackStyle" aria-hidden="true" />
    <div class="bb-center" :class="{ 'has-share': !!shareUrl }">
      <header class="bb-head">
        <b>每日音乐盲盒</b>
        <span>{{ dateLabel }}{{ openedToday && stage === 'revealed' ? ' · 今日已开' : isDemo ? ' · 演示数据（同步歌单后按你的歌单生成）' : ' · 按你的歌单与今日收听生成' }}</span>
      </header>

      <div class="bb-stage">
        <!-- 3D 盒子 -->
        <div v-if="stage !== 'revealed'" class="bb-scene" :class="{ opening: stage === 'opening' }"
          :style="{ '--tear': tear / 100 }">
          <div class="bb-cube">
            <div class="bb-face bb-front"><span>?</span><small>Xmusic</small></div>
            <div class="bb-face bb-back"><span>♪</span></div>
            <div class="bb-face bb-left" /><div class="bb-face bb-right" />
            <div class="bb-face bb-bottom" />
            <div class="bb-lid"><i class="bb-foil" /></div>
          </div>
          <div class="bb-glow" />
        </div>

        <!-- 揭晓：卡片形态（毛玻璃，无硬面板） -->
        <div v-else-if="form === 'card'" class="bb-card" :style="{ '--rar': rarity.color }">
          <img v-if="effectiveCover" :src="effectiveCover" alt="" class="bb-cover" referrerpolicy="no-referrer" @error="coverBroken = true" />
          <div v-else class="bb-cover bb-cover-fallback" :style="fallbackStyle"><span>{{ fallbackChar }}</span><i aria-hidden="true">♪</i></div>
          <div class="bb-rarity">{{ rarity.code }} · {{ rarity.name }}</div>
          <h3>{{ picked.title }}</h3>
          <p>{{ picked.artist }}</p>
          <small>今日 {{ todayLoops }} · 累计 {{ playCount(picked) }} 次</small>
        </div>

        <!-- 揭晓：水晶立方体形态（封面嵌在玻璃立方里） -->
        <div v-else class="bb-crystal-scene" :style="{ '--rar': rarity.color }"
          @pointerdown="cubeDown" @pointermove="cubeMove" @pointerup="cubeUp" @pointercancel="cubeUp">
          <div class="bb-crystal-float">
            <div class="bb-crystal" :style="{ transform: `rotateX(${cubeRot.x}deg) rotateY(${cubeRot.y}deg)` }">
              <div class="bb-cface bb-cfront">
                <img v-if="effectiveCover" :src="effectiveCover" alt="" referrerpolicy="no-referrer" @error="coverBroken = true" />
                <span v-else class="bb-cnote" :style="fallbackStyle">{{ fallbackChar }}</span>
                <span class="bb-cfront-strip"><b>{{ picked.title }}</b><small>{{ rarity.code }} · {{ rarity.name }}</small></span>
              </div>
              <div class="bb-cface bb-cback">
                <span class="bb-face-tag">歌词</span>
                <b class="bb-lyric-face">{{ lyricFace }}</b>
                <small>{{ picked.title }} · {{ picked.artist }}</small>
              </div>
              <div class="bb-cface bb-cleft">
                <img v-if="effectiveCover" class="bb-face-cover" :src="effectiveCover" alt="" referrerpolicy="no-referrer" @error="coverBroken = true" />
                <div v-else class="bb-face-cover bb-face-fallback" :style="fallbackStyle" aria-hidden="true" />
                <div class="bb-face-body">
                  <span class="bb-face-tag">{{ rarity.code }} · {{ rarity.name }}</span>
                  <b>{{ picked.title }}</b><small>{{ picked.artist }}</small>
                  <em v-if="picked.album">{{ picked.album }}</em>
                </div>
              </div>
              <div class="bb-cface bb-cright">
                <img v-if="effectiveCover" class="bb-face-cover" :src="effectiveCover" alt="" referrerpolicy="no-referrer" @error="coverBroken = true" />
                <div v-else class="bb-face-cover bb-face-fallback" :style="fallbackStyle" aria-hidden="true" />
                <div class="bb-face-body">
                  <span class="bb-face-tag">收听数据</span>
                  <b>今日循环 {{ todayLoops }} 次</b>
                  <small>累计收听 {{ playCount(picked) }} 次</small>
                  <em>{{ rarity.code }} · {{ rarity.name }}</em>
                </div>
              </div>
              <div class="bb-cface bb-ctop">
                <span class="bb-face-tag">每日音乐盲盒</span>
                <b>{{ dateLabel }}</b><small>{{ boxNo }} · Xmusic</small>
              </div>
              <div class="bb-cface bb-cbottom">
                <b>{{ picked.title }}</b><small>{{ boxNo }}</small>
              </div>
              <div class="bb-core"><img v-if="effectiveCover" :src="effectiveCover" alt="" referrerpolicy="no-referrer" @error="coverBroken = true" /><span v-else class="bb-core-char">{{ fallbackChar }}</span></div>
            </div>
          </div>
          <i v-for="n in 5" :key="n" class="bb-spark" :style="{ '--n': n }" aria-hidden="true" />
          <div class="bb-crystal-shadow" aria-hidden="true" />
          <p class="bb-crystal-hint">拖拽旋转 · {{ picked.title }} — {{ picked.artist }}</p>
        </div>
      </div>

      <!-- 撕锡条：玻璃胶囊 -->
      <div v-if="stage === 'sealed'" class="bb-tear-wrap">
        <div class="bb-tear-capsule">
          <div class="bb-tear-track"><i :style="{ width: tear + '%' }" /></div>
          <input class="bb-tear" type="range" min="0" max="100" step="1" v-model.number="tear"
            aria-label="撕开锡条" @input="onTear" />
        </div>
        <p>拖动撕开锡条 · 点外面取消</p>
      </div>
      <p v-else-if="stage === 'opening'" class="bb-status">开盒中…</p>

      <div v-if="stage === 'revealed'" class="bb-actions">
        <button @click="form = form === 'card' ? 'crystal' : 'card'">{{ form === 'card' ? '切立方' : '切卡片' }}</button>
        <button @click="emit('play', picked)">再播</button>
        <button class="primary" @click="makeShare">分享</button>
        <button class="ghost" @click="reseal">封盒</button>
      </div>

      <div v-if="shareUrl" class="bb-share">
        <img :src="shareUrl" alt="盲盒分享卡" />
        <button @click="saveShare">保存分享卡</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* ===== 无缝浮层：不遮死当前画面，中心透、边缘柔 ===== */
.bb-overlay { position: fixed; inset: 0; z-index: 90; display: grid; place-items: center;
  /* 顶部避开主页胶囊、底部避开播放胶囊，浮层完整收进画面 */
  padding: calc(env(safe-area-inset-top, 0px) + 66px) 14px calc(env(safe-area-inset-bottom, 0px) + 72px);
  box-sizing: border-box; color: #f2f6ff; text-align: center; }
.bb-veil { position: absolute; inset: 0; pointer-events: none;
  /* 背景压暗模糊更多：主页元素只剩氛围，不透杂字 */
  background: radial-gradient(ellipse 46% 42% at 50% 46%, rgba(10,14,19,.58) 0%, rgba(9,12,17,.68) 58%, rgba(7,10,14,.82) 100%);
  backdrop-filter: blur(5px) saturate(1.04) brightness(.93);
  -webkit-backdrop-filter: blur(5px) saturate(1.04) brightness(.93); }
.bb-halo { position: absolute; left: 50%; top: 44%; width: min(290px, 64vw); aspect-ratio: 1;
  transform: translate(-50%, -50%); object-fit: cover; border-radius: 50%; pointer-events: none;
  filter: blur(56px) saturate(1.18); opacity: .15;
  -webkit-mask-image: radial-gradient(closest-side, #000 40%, transparent 100%);
  mask-image: radial-gradient(closest-side, #000 40%, transparent 100%);
  animation: bb-halo-in 1.1s cubic-bezier(.22,1,.36,1) both; }
@keyframes bb-halo-in { from { opacity: 0; scale: .82; } to { opacity: .15; scale: 1; } }
.bb-center { position: relative; width: min(288px, 86vw); max-height: 100%; overflow-y: auto;
  scrollbar-width: none; padding: 4px 10px 10px; box-sizing: border-box;
  animation: bb-rise .72s cubic-bezier(.22,1,.36,1) both; }
.bb-center::-webkit-scrollbar { display: none; }
@keyframes bb-rise { from { opacity: 0; transform: translateY(26px) scale(.965); filter: blur(10px); }
  to { opacity: 1; transform: none; filter: blur(0); } }
/* 父层 Transition：整层柔和淡入淡出 */
.bb-fade-enter-active, .bb-fade-leave-active { transition: opacity .55s cubic-bezier(.22,1,.36,1); }
.bb-fade-enter-from, .bb-fade-leave-to { opacity: 0; }
.bb-fade-leave-active .bb-center { transition: transform .45s cubic-bezier(.4,0,.2,1), filter .45s; }
.bb-fade-leave-to .bb-center { transform: translateY(14px) scale(.975); filter: blur(8px); }

.bb-head { margin-bottom: 0; }
.bb-head b { font-size: 11px; font-weight: 500; letter-spacing: .38em; text-indent: .38em; text-shadow: 0 2px 18px rgba(0,0,0,.55); }
.bb-head span { display: block; margin-top: 5px; font-size: 10.5px; letter-spacing: .1em; font-weight: 300;
  color: rgba(232,240,255,.78); text-shadow: 0 1px 10px rgba(0,0,0,.6); }
.bb-stage { height: min(234px, 44dvh); display: grid; place-items: center; perspective: 1000px; }

/* ===== 盒子：玻璃质感，融入氛围 ===== */
.bb-scene { position: relative; width: 88px; height: 88px; transform-style: preserve-3d;
  transform: rotateX(-15deg) rotateY(calc(-26deg + var(--tear) * 40deg));
  transition: transform .45s cubic-bezier(.22,1,.36,1);
  animation: bb-float 5.2s cubic-bezier(.45,0,.55,1) infinite; }
.bb-scene.opening { animation: bb-open-spin 1.7s cubic-bezier(.3,.7,.25,1) forwards; }
@keyframes bb-float { 0%,100% { translate: 0 -7px; } 50% { translate: 0 9px; } }
@keyframes bb-open-spin {
  0% { transform: rotateX(-15deg) rotateY(14deg) scale(1); opacity: 1; filter: blur(0); }
  52% { transform: rotateX(-22deg) rotateY(196deg) scale(1.1); opacity: 1; }
  100% { transform: rotateX(-8deg) rotateY(356deg) scale(.55); opacity: 0; filter: blur(9px); } }
.bb-cube { position: absolute; inset: 0; transform-style: preserve-3d; }
.bb-face { position: absolute; inset: 0; display: grid; place-items: center; border-radius: 15px;
  background: linear-gradient(150deg, rgba(255,255,255,.13), color-mix(in srgb, var(--cover-accent, #e879c6) 13%, transparent) 48%, rgba(16,20,27,.34));
  border: 1px solid rgba(255,255,255,.34);
  box-shadow: inset 0 1px 0 rgba(255,255,255,.34), inset 0 0 24px var(--cover-soft, rgba(232,121,198,.16));
  backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px); }
.bb-front { transform: translateZ(44px); }
.bb-front span { font-size: 34px; font-weight: 200; color: rgba(255,255,255,.94);
  text-shadow: 0 0 18px var(--cover-glow, rgba(232,121,198,.42)), 0 4px 22px rgba(0,0,0,.35); }
.bb-front small { position: absolute; bottom: 10px; letter-spacing: .34em; font-size: 8px; color: rgba(238,246,255,.8); }
.bb-back { transform: rotateY(180deg) translateZ(44px); font-size: 26px; color: rgba(238,246,255,.85); }
.bb-left { transform: rotateY(-90deg) translateZ(44px); }
.bb-right { transform: rotateY(90deg) translateZ(44px); }
.bb-bottom { transform: rotateX(-90deg) translateZ(44px); }
.bb-lid { position: absolute; inset: 0; transform-style: preserve-3d;
  transform: rotateX(90deg) translateZ(44px);
  transition: transform 1.15s cubic-bezier(.22,1,.36,1), opacity 1.15s; }
.bb-scene.opening .bb-lid { transform: rotateX(90deg) translateZ(44px) translateY(-112px) rotateX(-64deg); opacity: 0; }
.bb-foil { position: absolute; inset: 0; border-radius: 15px;
  background: repeating-linear-gradient(115deg, rgba(196,202,208,.82) 0 8px, rgba(240,242,244,.9) 8px 16px, rgba(158,166,174,.82) 16px 24px);
  border: 1px solid rgba(255,255,255,.65); box-shadow: inset 0 0 30px rgba(255,255,255,.35); }
.bb-glow { position: absolute; inset: 22% 4% -16%; border-radius: 50%; z-index: -1;
  background: radial-gradient(closest-side, var(--cover-glow, rgba(232,121,198,.42)), transparent); filter: blur(18px); opacity:.55; }

/* ===== 揭晓卡片：毛玻璃浮卡 ===== */
.bb-card { width: 132px; padding: 11px 11px 12px; border-radius: 16px;
  background: linear-gradient(165deg, rgba(26,31,42,.90), rgba(15,18,26,.93) 55%, rgba(8,11,17,.95));
  border: 1px solid color-mix(in srgb, var(--rar) 62%, rgba(255,255,255,.35));
  box-shadow: 0 14px 34px rgba(0,0,0,.30), 0 0 18px color-mix(in srgb, var(--rar) 20%, transparent),
    inset 0 1px 0 rgba(255,255,255,.4);
  backdrop-filter: blur(12px) saturate(1.12); -webkit-backdrop-filter: blur(12px) saturate(1.12);
  animation: bb-flip 1.05s cubic-bezier(.22,1,.36,1) both; transform-style: preserve-3d; }
@keyframes bb-flip { from { transform: rotateY(88deg) translateY(16px) scale(.86); opacity: 0; filter: blur(8px); }
  58% { filter: blur(0); } to { transform: none; opacity: 1; } }
.bb-cover { width: 84px; height: 84px; object-fit: cover; border-radius: 10px; display: block; margin: 0 auto;
  box-shadow: 0 10px 26px rgba(0,0,0,.36); }
.bb-cover-fallback { position: relative; display: grid; place-items: center; overflow: hidden;
  box-shadow: 0 10px 26px rgba(0,0,0,.36), inset 0 1px 0 rgba(255,255,255,.45); }
.bb-cover-fallback::after { content: ''; position: absolute; inset: 0;
  background: linear-gradient(155deg, rgba(255,255,255,.34), transparent 44%); }
.bb-cover-fallback span { font-family: Georgia, 'Songti SC', 'STSong', serif; font-size: 44px; font-weight: 500;
  color: rgba(255,255,255,.95); text-shadow: 0 4px 22px rgba(0,0,0,.4); }
.bb-cover-fallback i { position: absolute; right: 9px; bottom: 6px; font-style: normal; font-size: 13px;
  color: rgba(255,255,255,.72); text-shadow: 0 2px 10px rgba(0,0,0,.45); }
.bb-halo-fallback { border-radius: 50%; }
.bb-rarity { margin-top: 8px; font-size: 10px; font-weight: 700; letter-spacing: .22em; color: var(--rar);
  text-shadow: 0 0 18px color-mix(in srgb, var(--rar) 70%, transparent); }
.bb-card h3 { margin: 5px 0 2px; font-size: 15px; font-weight: 550; letter-spacing: .04em; }
.bb-card p { margin: 0; font-size: 10.5px; font-weight: 300; letter-spacing: .05em; font-weight: 300; color: rgba(236,244,255,.86); }
.bb-card small { display: block; white-space: nowrap; margin-top: 6px; color: rgba(222,234,252,.68); font-size: 10px; }

/* ===== 水晶立方体 ===== */
.bb-crystal-scene { position: relative; width: 100%; height: 100%; display: grid; place-items: center;
  touch-action: none; cursor: grab; perspective: 1000px;
  animation: bb-flip 1s cubic-bezier(.22,1,.36,1) both; }
.bb-crystal-scene:active { cursor: grabbing; }
.bb-crystal-float { transform-style: preserve-3d; animation: bb-float 5.6s cubic-bezier(.45,0,.55,1) infinite; }
.bb-crystal { position: relative; width: 104px; height: 104px; transform-style: preserve-3d; will-change: transform; }
.bb-cface { position: absolute; inset: 0; border-radius: 16px; overflow: hidden; backface-visibility: hidden; -webkit-backface-visibility: hidden;
  border: 1px solid color-mix(in srgb, var(--rar) 55%, rgba(255,255,255,.5));
  background: linear-gradient(150deg, rgba(255,255,255,.22), rgba(255,255,255,.04) 42%,
    color-mix(in srgb, var(--rar) 18%, transparent));
  box-shadow: inset 0 1px 0 rgba(255,255,255,.5), inset 0 0 30px rgba(200,226,255,.15); }
.bb-cfront { transform: translateZ(52px); }
.bb-cfront img { width: 100%; height: 100%; object-fit: cover; display: block; }
.bb-cfront::after { content: ''; position: absolute; inset: 0;
  background: linear-gradient(155deg, rgba(255,255,255,.38), transparent 42%); }
.bb-cnote { display: grid; place-items: center; height: 100%;
  font-family: Georgia, 'Songti SC', 'STSong', serif; font-size: 46px; font-weight: 500;
  color: rgba(255,255,255,.95); text-shadow: 0 4px 22px rgba(0,0,0,.4); }
.bb-face-fallback { opacity: .5; }
.bb-core-char { display: grid; place-items: center; height: 100%;
  font-family: Georgia, 'Songti SC', 'STSong', serif; font-size: 22px; font-weight: 500;
  color: rgba(255,255,255,.95); text-shadow: 0 2px 12px rgba(0,0,0,.45); }
.bb-cback { transform: rotateY(180deg) translateZ(52px); display: flex; flex-direction: column;
  align-items: center; justify-content: center; gap: 4px; padding: 14px;
  background: linear-gradient(165deg, rgba(24,29,37,.70), rgba(12,15,20,.80)); }
.bb-cback b { font-size: 15px; font-weight: 600; }
.bb-cback small { color: rgba(232,242,255,.78); font-size: 10.5px; }
.bb-cback em { font-style: normal; margin-top: 5px; font-size: 11px; font-weight: 700; letter-spacing: .2em; color: var(--rar); }
.bb-cleft { transform: rotateY(-90deg) translateZ(52px); }
.bb-cright { transform: rotateY(90deg) translateZ(52px); }
.bb-ctop { transform: rotateX(90deg) translateZ(52px); }
.bb-cbottom { transform: rotateX(-90deg) translateZ(52px); }
.bb-cleft, .bb-cright, .bb-ctop, .bb-cbottom, .bb-cback {
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px;
  padding: 13px; box-sizing: border-box; text-align: center;
  background: linear-gradient(165deg, rgba(24,29,37,.86), rgba(12,15,20,.92));
  box-shadow: inset 0 0 0 999px rgba(6,9,15,.30), inset 0 -46px 46px rgba(4,7,12,.42), inset 0 1px 0 rgba(255,255,255,.5); }
.bb-face-cover { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; opacity: .34;
  filter: blur(1px) saturate(1.1); }
.bb-face-body { position: relative; display: flex; flex-direction: column; align-items: center; gap: 4px;
  text-shadow: 0 2px 14px rgba(0,0,0,.65); }
.bb-face-tag { font-size: 8.5px; letter-spacing: .3em; color: var(--rar); font-weight: 700; }
.bb-cleft b, .bb-cright b, .bb-ctop b, .bb-cbottom b { font-size: 12px; font-weight: 550; line-height: 1.4; letter-spacing: .03em; }
.bb-cleft small, .bb-cright small, .bb-ctop small, .bb-cbottom small { color: rgba(232,242,255,.8); font-size: 10.5px; font-weight: 300; }
.bb-cleft em, .bb-cright em { font-style: normal; font-size: 10px; color: rgba(232,242,255,.66);
  max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bb-lyric-face { font-size: 12.5px !important; line-height: 1.6 !important; font-weight: 500 !important;
  display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden; }
.bb-cfront-strip { position: absolute; left: 0; right: 0; bottom: 0; z-index: 2;
  display: flex; align-items: baseline; justify-content: space-between; gap: 8px;
  padding: 18px 11px 9px; text-align: left;
  background: linear-gradient(transparent, rgba(6,10,18,.90)); }
.bb-cfront-strip b { font-size: 12.5px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bb-cfront-strip small { font-size: 10px; color: var(--rar); font-weight: 700; letter-spacing: .12em; white-space: nowrap; }
.bb-core { position: absolute; inset: 27%; border-radius: 24%; transform: translateZ(0); overflow: hidden;
  background: radial-gradient(circle at 38% 32%, rgba(255,255,255,.95),
    color-mix(in srgb, var(--rar) 72%, transparent) 58%, transparent 78%);
  filter: blur(1.5px); opacity: .92; box-shadow: 0 0 32px color-mix(in srgb, var(--rar) 65%, transparent); animation: bb-core-pulse 3.4s cubic-bezier(.45,0,.55,1) infinite; }
@keyframes bb-core-pulse { 0%,100% { scale: .9; opacity: .7; } 50% { scale: 1.12; opacity: .95; } }
.bb-spark { position: absolute; width: 5px; height: 5px; border-radius: 50%; pointer-events: none;
  background: #fff; box-shadow: 0 0 12px 3px color-mix(in srgb, var(--rar) 75%, transparent);
  left: calc(50% + (var(--n) - 3) * 30px); top: calc(50% + ((var(--n) * 37) % 5 - 2) * 30px);
  animation: bb-spark 3.8s cubic-bezier(.45,0,.55,1) infinite; animation-delay: calc(var(--n) * -.53s); }
@keyframes bb-spark { 0%,100% { opacity: .12; translate: 0 9px; scale: .7; }
  50% { opacity: .95; translate: 0 -13px; scale: 1.15; } }
.bb-crystal-shadow { position: absolute; left: 50%; bottom: 20px; width: 96px; height: 24px;
  transform: translateX(-50%); border-radius: 50%; pointer-events: none;
  background: radial-gradient(closest-side, rgba(0,0,0,.5), transparent); filter: blur(10px); }
.bb-core img { width: 100%; height: 100%; object-fit: cover; display: block; opacity: .9; }
.bb-crystal-hint { position: absolute; bottom: 2px; left: 0; right: 0; margin: 0; font-size: 10.5px; font-weight: 300; letter-spacing: .05em;
  color: rgba(232,242,255,.8); text-shadow: 0 1px 10px rgba(0,0,0,.6); }

/* ===== 撕条胶囊 / 动作 ===== */
.bb-tear-wrap { max-width: 208px; margin: 0 auto; animation: bb-rise .8s .12s cubic-bezier(.22,1,.36,1) both; }
.bb-tear-capsule { position: relative; padding: 6px 10px; border-radius: 999px;
  background: rgba(255,255,255,.035); border: 1px solid rgba(255,255,255,.15);
  box-shadow: inset 0 1px 0 rgba(255,255,255,.3), 0 14px 36px rgba(0,0,0,.32);
  backdrop-filter: blur(10px) saturate(1.08); -webkit-backdrop-filter: blur(10px) saturate(1.08); }
.bb-tear-track { height: 7px; border-radius: 6px; overflow: hidden; margin-bottom: -13px;
  background: repeating-linear-gradient(115deg, rgba(190,206,226,.75) 0 8px, rgba(240,247,255,.9) 8px 16px, rgba(155,178,205,.75) 16px 24px); }
.bb-tear-track i { display: block; height: 100%; border-radius: 6px;
  background: linear-gradient(90deg, var(--cover-accent, #e879c6), rgba(244,246,245,.92)); opacity:.75;
  transition: width .16s cubic-bezier(.22,1,.36,1); }
.bb-tear { width: 100%; height: 19px; appearance: none; -webkit-appearance: none; background: transparent; cursor: ew-resize; }
.bb-tear::-webkit-slider-thumb { -webkit-appearance: none; width: 28px; height: 18px; border-radius: 999px;
  background: linear-gradient(160deg, #fff, #c4d9f2); border: 1px solid rgba(255,255,255,.85);
  box-shadow: 0 5px 16px rgba(0,0,0,.4); }
.bb-tear::-moz-range-thumb { width: 28px; height: 18px; border-radius: 999px; background: #e6f0fc; border: 1px solid #fff; }
.bb-tear-wrap p, .bb-status { font-size: 11px; font-weight: 300; letter-spacing: .05em; color: rgba(232,242,255,.82); margin: 9px 0 0;
  text-shadow: 0 1px 10px rgba(0,0,0,.6); }
.bb-actions { display: flex; gap: 5px; justify-content: center; flex-wrap: nowrap; max-width: 300px; margin: 16px auto 0;
  animation: bb-rise .8s .1s cubic-bezier(.22,1,.36,1) both; }
.bb-actions button, .bb-share button { border: 1px solid rgba(255,255,255,.16); color: rgba(244,246,245,.88);
  background: rgba(255,255,255,.025); border-radius: 999px; height: 26px; padding: 0 12px; font-size: 11px; font-weight: 400; letter-spacing: .03em; cursor: pointer; white-space: nowrap;
  transition: background .35s cubic-bezier(.22,1,.36,1), transform .35s cubic-bezier(.22,1,.36,1); }
.bb-actions button:hover, .bb-share button:hover { background: rgba(255,255,255,.06); border-color: rgba(255,255,255,.34); transform: translateY(-1px); }
.bb-actions button.primary { background: var(--cover-soft, rgba(232,121,198,.14)); border-color: color-mix(in srgb, var(--cover-accent, #e879c6) 62%, transparent); color: color-mix(in srgb, var(--pink-strong, #f0a6d8) 42%, #fff); font-weight: 600; box-shadow: 0 0 12px var(--cover-soft, rgba(232,121,198,.14)); }
.bb-actions button:active { transform: scale(.96); }
.bb-actions .ghost { background: transparent; border-color: rgba(255,255,255,.10); color: rgba(244,246,245,.82); }
.bb-share { margin-top: 10px; display: flex; align-items: center; justify-content: center; gap: 11px; }
.bb-share img { width: auto; max-width: min(86px, 34vw); max-height: 19dvh; height: auto; object-fit: contain;
  border-radius: 11px; display: block; margin: 0;
  box-shadow: 0 18px 48px rgba(0,0,0,.5); animation: bb-flip .9s cubic-bezier(.22,1,.36,1) both; }
.bb-center.has-share .bb-stage { height: min(138px, 24dvh); transition: height .55s cubic-bezier(.22,1,.36,1); }
.bb-stage { transition: height .55s cubic-bezier(.22,1,.36,1); }
.bb-center.has-share .bb-crystal, .bb-center.has-share .bb-card { scale: .8; }
.bb-crystal, .bb-card { transition: scale .55s cubic-bezier(.22,1,.36,1); }
@media (max-width: 400px) { .bb-actions { flex-wrap: wrap; } }
@media (max-height: 640px) {
  .bb-overlay { padding-top: calc(env(safe-area-inset-top, 0px) + 64px); padding-bottom: calc(env(safe-area-inset-bottom, 0px) + 72px); }
  .bb-stage { height: min(186px, 36dvh); }
  .bb-crystal { width: 94px; height: 94px; }
  .bb-cfront { transform: translateZ(47px); } .bb-cback { transform: rotateY(180deg) translateZ(47px); }
  .bb-cleft { transform: rotateY(-90deg) translateZ(47px); } .bb-cright { transform: rotateY(90deg) translateZ(47px); }
  .bb-ctop { transform: rotateX(90deg) translateZ(47px); } .bb-cbottom { transform: rotateX(-90deg) translateZ(47px); }
  .bb-share img { max-height: 22dvh; }
}
@media (prefers-reduced-motion: reduce) {
  .bb-scene, .bb-crystal-float, .bb-core, .bb-spark { animation: none; }
  .bb-center, .bb-card, .bb-crystal-scene, .bb-share img, .bb-tear-wrap, .bb-actions { animation-duration: .01s; }
}
</style>
