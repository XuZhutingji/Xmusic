<script setup lang="ts">
/**
 * 2.7.0 三态同一空间 · 中间态打磨（clean-room 原创）：几何/圆角连续、内容错峰淡入、
 * 展开时把小播放器封面 rect 交给 App 做共享元素溶解，Esc 逆向收回原格。
 * 拼图封面墙 → 选中格原地膨胀成小播放器 → 格扩全屏歌词舞台。
 * 此前只有墙与全屏两态、缺中间态，衔接像换页；本组件补中间态：
 * 从被点格子的 rect 原地膨胀（容器形变 520ms 弹簧），格内含封面、
 * 歌名/歌手、当前歌词句与播放控制，邻居在暗雾 backdrop 后变暗让位；
 * 点「展开」或封面进入全屏（封面溶解同色氛围+巨字歌词+底部小药丸锚），
 * Esc / 点暗处收回墙面。MIMI 式 CoverFlow 是展柜轮播单独一套，不混入本态。
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import type { Track } from '../../shared/ipc'
import { usePlayerStore } from '../stores/player'
import { useTrackLyrics, activeLineIndex, lineProgressAt } from '../composables/useLyrics'
import { stageCharsOf } from '../lyricsModes'
import { formatMs } from '../utils/time'
import AppIcon from './AppIcon.vue'
import CoverImg from './CoverImg.vue'

const props = defineProps<{
  track: Track
  /** 被点格子的视口 rect，膨胀起点；null 时居中淡入 */
  origin: { left: number; top: number; width: number; height: number } | null
}>()
const emit = defineEmits<{
  close: []
  /** 携带小播放器封面 rect，App 以此为原点扩全屏（共享元素连续） */
  enter: [rect: { left: number; top: number; width: number; height: number } | null]
  toggle: []
  prev: []
  next: []
}>()

const playerStore = usePlayerStore()
const cardRef = ref<HTMLElement | null>(null)
const closing = ref(false)
const isCurrent = computed(() => playerStore.currentTrack?.id === props.track.id)
const isPlaying = computed(() => isCurrent.value && playerStore.isPlaying)
const lyrics = useTrackLyrics(() => props.track.id)
const lyricText = computed(() => {
  const lines = lyrics.displayLines.value
  if (!lines.length) return ''
  if (isCurrent.value) {
    const i = activeLineIndex(lines, playerStore.positionMs)
    return lines[Math.max(0, i)]?.text ?? ''
  }
  return lines[0]?.text ?? ''
})
const nextLyricText = computed(() => {
  const lines = lyrics.displayLines.value
  if (!lines.length || !isCurrent.value) return ''
  const i = activeLineIndex(lines, playerStore.positionMs)
  return lines[i + 1]?.text ?? ''
})
const progressPct = computed(() => (isCurrent.value ? playerStore.progress * 100 : 0))
/* 3.1.0 中间态逐字歌词：与全屏同一套错峰入场+RGB重影，换句重播 */
const lyricChars = computed(() => {
  const lines = lyrics.displayLines.value
  const prog = isCurrent.value
    ? lineProgressAt(lines, activeLineIndex(lines, playerStore.positionMs), playerStore.positionMs, props.track.durationMs)
    : 0
  return stageCharsOf(lyricText.value || '雾里写字，歌在慢慢散开', prog)
})
const entering = ref(false)

function flipIn() {
  const el = cardRef.value
  if (!el || !props.origin) return
  const target = el.getBoundingClientRect()
  const o = props.origin
  const sx = Math.max(0.05, o.width / target.width)
  const sy = Math.max(0.05, o.height / target.height)
  const dx = o.left - target.left
  const dy = o.top - target.top
  el.animate(
    [
      { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`, opacity: 0.9, borderRadius: '8px', offset: 0 },
      { transform: 'translate(0, 0) scale(1.012, 1.012)', opacity: 1, borderRadius: '20px', offset: 0.78 },
      { transform: 'translate(0, 0) scale(1, 1)', opacity: 1, borderRadius: '18px', offset: 1 },
    ],
    { duration: 560, easing: 'cubic-bezier(.22,1.12,.36,1)', fill: 'backwards' },
  )
}
let closeEmitted = false
let enterEmitted = false
function emitCloseOnce() { if (!closeEmitted) { closeEmitted = true; emit('close') } }
function enterStage() {
  if (enterEmitted || closing.value) return
  enterEmitted = true
  // 展开预备 170ms：卡微放大、文字逐项散出，随后以放大后的封面 rect
  // 交给 App 共享元素溶解全屏，三态同一条运动曲线不断点
  entering.value = true
  setTimeout(() => {
    const cover = cardRef.value?.querySelector<HTMLElement>('.mid-cover')
    const r = cover?.getBoundingClientRect()
    emit('enter', r ? { left: r.left, top: r.top, width: r.width, height: r.height } : props.origin)
  }, 170)
}
function close() {
  if (closing.value) return
  closing.value = true
  const el = cardRef.value
  const o = props.origin
  if (el && o) {
    const target = el.getBoundingClientRect()
    const anim = el.animate(
      [
        { transform: 'translate(0,0) scale(1,1)', opacity: 1 },
        {
          transform: `translate(${o.left - target.left}px, ${o.top - target.top}px) scale(${Math.max(0.05, o.width / target.width)}, ${Math.max(0.05, o.height / target.height)})`,
          opacity: 0.85,
        },
      ],
      { duration: 420, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' },
    )
    anim.onfinish = emitCloseOnce
    setTimeout(emitCloseOnce, 500)
  } else {
    setTimeout(emitCloseOnce, 160)
  }
}
function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') { e.stopPropagation(); close() }
  if (e.key === 'Enter') enterStage()
}
onMounted(() => {
  flipIn()
  window.addEventListener('keydown', onKey, true)
})
onBeforeUnmount(() => window.removeEventListener('keydown', onKey, true))
</script>

<template>
  <div class="mid-layer" :class="{ 'is-closing': closing, 'is-entering': entering }" role="dialog" aria-label="小播放器">
    <button type="button" class="mid-scrim" aria-label="收回封面墙" @click="close" />
    <article ref="cardRef" class="mid-card">
      <!-- 3.2：展开只有一个入口（下方「展开歌词舞台」钮），封面本身不可点，避免重复入口 -->
      <div class="mid-cover" :key="track.id" aria-hidden="true">
        <CoverImg :src="track.coverUrl" :initial="track.title" />
        <span class="mid-cover-veil" />
      </div>
      <div class="mid-meta" :key="`meta-${track.id}`">
        <p class="mid-kicker">{{ isCurrent ? (isPlaying ? '正在播放' : '已暂停') : '预览' }} · {{ formatMs(track.durationMs) }}</p>
        <h2 class="mid-title">{{ track.title }}</h2>
        <p class="mid-artist">{{ track.artist }}<template v-if="track.album"> · {{ track.album }}</template></p>
        <div class="mid-lyrics" aria-label="歌词">
          <p class="mid-lyric" :key="`${track.id}-${lyricText}`"><span v-for="c in lyricChars" :key="c.index" class="mid-cine-in" :style="{ '--i': String(c.index) }"><span class="mid-char" :class="`is-${c.state}`" :data-ch="c.ch">{{ c.ch }}</span></span></p>
          <p v-if="nextLyricText" class="mid-lyric-next">{{ nextLyricText }}</p>
        </div>
        <div class="mid-progress" aria-hidden="true"><i :style="{ transform: `scaleX(${progressPct / 100})` }" /></div>
        <div class="mid-times" aria-hidden="true"><span>{{ isCurrent ? formatMs(playerStore.positionMs) : '0:00' }}</span><span>{{ formatMs(track.durationMs) }}</span></div>
        <div class="mid-controls">
          <button type="button" class="mid-btn" title="上一首" @click="emit('prev')"><AppIcon name="prev" /></button>
          <button type="button" class="mid-btn is-play" :title="isPlaying ? '暂停' : '播放'" @click="emit('toggle')">
            <AppIcon :name="isPlaying ? 'pause' : 'play'" />
          </button>
          <button type="button" class="mid-btn" title="下一首" @click="emit('next')"><AppIcon name="next" /></button>
          <button type="button" class="mid-enter" @click="enterStage">展开歌词舞台</button>
        </div>
      </div>
      <button type="button" class="mid-close" title="收回（Esc）" @click="close"><AppIcon name="close" /></button>
    </article>
  </div>
</template>

<style scoped>
.mid-layer{position:fixed;inset:0;z-index:45;display:grid;place-items:center}
.mid-scrim{position:absolute;inset:0;border:0;cursor:pointer;
  backdrop-filter:blur(7px) saturate(.78) brightness(.72);
  animation:mid-scrim-in 420ms var(--ease-soft)}
@keyframes mid-scrim-in{from{opacity:0}to{opacity:1}}
.mid-card{position:relative;display:grid;
  overflow:hidden;border-radius:18px;
  background:linear-gradient(155deg,rgba(24,30,38,.94),rgba(11,14,19,.96));
  border:1px solid rgba(255,255,255,.16);
  box-shadow:0 60px 140px rgba(0,0,0,.78),0 0 90px rgba(160,175,190,.12);
  transform-origin:top left;color:#fff}
.mid-cover{position:relative;min-height:300px;background:#20242a;overflow:hidden}
.mid-cover :deep(img),.mid-cover :deep(.cover-img-empty){width:100%;height:100%;object-fit:cover;display:block;
  filter:saturate(.88) brightness(.98)}
.mid-cover-veil{position:absolute;inset:0;background:linear-gradient(90deg,transparent 55%,rgba(11,14,19,.55)),
  linear-gradient(180deg,transparent 62%,rgba(5,7,10,.5))}

.mid-btn :deep(svg),.mid-close :deep(svg){width:17px;height:17px;display:block}

.mid-meta{display:flex;flex-direction:column;justify-content:center;gap:6px;padding:30px 32px 26px;min-width:0}
.mid-kicker{margin:0;font-size:10.5px;letter-spacing:.34em;color:rgba(255,255,255,.52)}
.mid-title{margin:2px 0 0;font-family:var(--font-serif);font-size:clamp(28px,3.2vw,42px);
  font-weight:600;letter-spacing:.06em;line-height:1.16}
.mid-artist{margin:0;color:rgba(255,255,255,.62);letter-spacing:.14em;font-size:12.5px;
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis}

.mid-lyric{margin:0;font-family:var(--font-serif);line-height:1.5;
  color:rgba(246,248,250,.94);animation:mid-lyric-in 460ms var(--ease-soft)}
.mid-lyric-next{margin:6px 0 0;font-size:13px;color:rgba(255,255,255,.42)}
@keyframes mid-lyric-in{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
.mid-progress{height:2px;border-radius:99px;background:rgba(255,255,255,.16);overflow:hidden;}
.mid-progress i{display:block;height:100%;background:rgba(255,255,255,.88);transform-origin:left;transition:transform 240ms linear}
.mid-times{display:flex;justify-content:space-between;font-size:10.5px;letter-spacing:.14em;color:rgba(255,255,255,.45);font-variant-numeric:tabular-nums}
.mid-controls{display:flex;align-items:center;}
.mid-btn{width:40px;height:40px;border-radius:50%;border:1px solid rgba(255,255,255,.2);
  background:rgba(255,255,255,.06);color:#fff;cursor:pointer;display:grid;place-items:center}
.mid-btn.is-play{width:50px;height:50px;background:#fff;color:#111;border-color:#fff}
.mid-enter{margin-left:auto;border:1px solid rgba(255,255,255,.3);background:transparent;color:#fff;
  border-radius:999px;cursor:pointer;letter-spacing:.14em;}
.mid-enter:hover{background:rgba(255,255,255,.1)}
.mid-close{position:absolute;top:12px;right:12px;width:34px;height:34px;border-radius:50%;
  border:1px solid rgba(255,255,255,.18);background:rgba(8,11,16,.5);color:#fff;cursor:pointer;
  display:grid;place-items:center;backdrop-filter:blur(10px)}
.mid-cover{animation:mid-cover-in 520ms var(--ease-soft);transition:opacity .3s ease}
.mid-cover:hover{filter:brightness(1.06)}
.mid-cover:active{filter:brightness(.94)}
@keyframes mid-cover-in{from{opacity:.55}to{opacity:1}}
.mid-meta>*{animation:mid-meta-in 560ms var(--ease-soft) both}
.mid-meta>*:nth-child(2){animation-delay:60ms}.mid-meta>*:nth-child(3){animation-delay:110ms}
.mid-meta>*:nth-child(4){animation-delay:170ms}.mid-meta>*:nth-child(5){animation-delay:230ms}
.mid-meta>*:nth-child(6){animation-delay:260ms}.mid-meta>*:nth-child(7){animation-delay:300ms}
@keyframes mid-meta-in{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}
.mid-btn,.mid-enter,.mid-close{transition:transform var(--dur-press) var(--ease-soft),background var(--dur-press) var(--ease-soft),border-color var(--dur-press) var(--ease-soft)}
.mid-btn:hover,.mid-enter:hover,.mid-close:hover{transform:translateY(-1px);background:rgba(255,255,255,.14)}
.mid-btn.is-play:hover{background:#fff}
.mid-btn:active,.mid-enter:active,.mid-close:active{transform:scale(.94)}
.mid-scrim{transition:opacity 340ms ease}
.is-closing .mid-scrim{opacity:0}
@media (max-width:760px){.mid-card{grid-template-columns:1fr;width:min(430px,88vw)}
  .mid-cover{min-height:220px;max-height:36vh}.mid-meta{padding:20px 22px}}
@media (prefers-reduced-motion:reduce){.mid-scrim,.mid-lyric,.mid-cover,.mid-meta>*{animation:none}}

/* ===== 3.1.0 中间态运镜化：封面慢推、逐字错峰+RGB重影、控件胶囊、展开预备 ===== */
.mid-scrim{backdrop-filter:blur(14px) saturate(.72) brightness(.66)}
.mid-cover :deep(img){animation:mid-cover-push 14s ease-in-out infinite alternate;}
@keyframes mid-cover-push{from{transform:scale(1.02) translate(0,0)}to{transform:scale(1.13) translate(-1.6%,1.2%)}}
.mid-card{transition:transform 340ms cubic-bezier(.22,1.12,.36,1),opacity 340ms var(--ease-soft)}
.is-entering .mid-card{transform:scale(1.045);opacity:.96}
.is-entering .mid-meta>*,.is-closing .mid-meta>*{opacity:0;transform:translateY(-10px);transition:opacity 200ms var(--ease-soft),transform 200ms var(--ease-soft)}
.mid-lyric{font-size:clamp(21px,2.2vw,27px);font-weight:700;font-style:normal;letter-spacing:.03em}
.mid-cine-in{display:inline-block;animation:mid-char-in 560ms cubic-bezier(.22,1,.36,1) both;animation-delay:min(calc(var(--i,0)*24ms),480ms)}
@keyframes mid-char-in{from{opacity:0;transform:translateY(.4em) scale(.92) rotate(1.5deg)}to{opacity:1;transform:none}}
.mid-char{position:relative;display:inline-block;color:rgba(240,244,242,.58);transition:color 240ms var(--ease-soft),transform 300ms cubic-bezier(.34,1.56,.64,1)}
.mid-char::before,.mid-char::after{content:attr(data-ch);position:absolute;left:0;top:0;pointer-events:none}
.mid-char::before{color:rgba(255,64,96,.85);transform:translate(-.03em,.012em)}
.mid-char::after{color:rgba(64,196,255,.85);transform:translate(.03em,-.012em)}
.mid-char.is-sung{color:#fff;text-shadow:0 0 18px rgba(255,255,255,.55)}
.mid-char.is-current{color:#fff;transform:scale(1.14);text-shadow:0 0 16px rgba(255,255,255,.85),0 0 36px rgba(190,224,238,.5)}
.mid-enter{white-space:nowrap;flex:none}
.mid-controls{padding:7px 10px;border-radius:999px;border:1px solid rgba(255,255,255,.1);background:rgba(6,10,13,.5);backdrop-filter:blur(18px)}
@media (prefers-reduced-motion:reduce){.mid-cover :deep(img),.mid-cine-in{animation:none!important}}
/* ===== 3.1.0 第二轮打磨 =====
   全屏 backdrop blur(14) 叠在动画主页上是掉帧源 → blur(8)；
   卡片上移避开底部胶囊（此前与胶囊双控制排同屏）；歌词 balance 防孤字行；
   封面慢推去掉 will-change、幅度收小；窄宽控制排可换行不挤压。 */
.mid-layer{padding:24px 24px 92px}
/* 3.2 全屏 backdrop blur 是中间态首帧卡顿源，遮罩只压暗不模糊 */
.mid-scrim{backdrop-filter:none;-webkit-backdrop-filter:none;background:rgba(4,6,9,.68)}
.mid-card{width:min(660px,76vw);max-height:calc(100vh - 150px)}
.mid-cover :deep(img){will-change:auto}
@keyframes mid-cover-push{from{transform:scale(1.01) translate(0,0)}to{transform:scale(1.08) translate(-1%,.8%)}}
.mid-lyric{text-wrap:balance}
.mid-lyrics{min-height:76px}
.mid-controls{flex-wrap:nowrap;gap:8px}
.mid-enter{padding:9px 13px;font-size:11.5px}
.mid-char::before,.mid-char::after{mix-blend-mode:normal;opacity:.18}
.mid-btn:focus-visible,.mid-enter:focus-visible,.mid-close:focus-visible,.mid-cover:focus-visible{outline:1.5px solid rgba(255,255,255,.8);outline-offset:2px}
/* ===== 3.1.0 第二轮·锁屏母题：大封面卡+歌名下当前歌词行+进度控制 =====
   中间态即桌面锁屏卡：封面占比加大、歌词行紧贴歌名下、进度/控制成组钉底。 */
.mid-card{grid-template-columns:minmax(0,50%) minmax(0,1fr)}
.mid-lyrics{margin-top:10px}
.mid-progress{margin-top:auto;padding-top:0}
.mid-controls{margin-top:12px}
/* ===== 3.1.0 第三轮·mid 按钮遮挡修 =====
   根因：封面是 <button>，默认文字色为黑，「全屏」提示 pill 又是暗底，
   黑字压暗底等于被遮挡（演示帧/截图均不可读）；无封面占位首字还会与
   提示同区叠字。修：封面按钮强制白字、veil/hint 明确层级（veil 1 <
   hint 2）、hint 底加深+不吃点击；占位首字居中收小不压 hint；
   关闭钮层级高于 meta 且标题区留避让位；矮窗压缩纵向间距，
   控制排永不被卡片 overflow:hidden 裁掉。 */
.mid-cover{color:#fff}
.mid-cover-veil{z-index:1;pointer-events:none}

.mid-cover :deep(.cover-img-empty){display:grid;place-items:center;font-size:64px;padding-bottom:34px}
.mid-close{z-index:3}
.mid-kicker,.mid-title{padding-right:40px}
.mid-meta{min-height:0}
@media (max-height:640px){
  .mid-layer{padding:16px 16px 76px}
  .mid-card{max-height:calc(100vh - 96px)}
  .mid-meta{padding:20px 26px 18px;gap:4px}
  .mid-title{font-size:clamp(24px,2.6vw,34px)}
  .mid-lyrics{min-height:52px;margin-top:6px}
  .mid-lyric{font-size:clamp(18px,1.9vw,23px)}
  .mid-controls{margin-top:8px}
}
</style>
