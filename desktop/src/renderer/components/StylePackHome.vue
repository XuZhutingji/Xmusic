<script setup lang="ts">
/**
 * 3.2.0 风格包主界面（clean-room 原创）：斜切舞台 / 雾字跳动 / 律动海报三套
 * 排版骨架不同，点击模型全套一致——单击卡选中展开中间态（不播放），
 * 中间态点播放播放、点展开全屏，双击卡直接播放进舞台。桌面壁纸包已删。
 */
import { computed, ref, watch } from 'vue'
import { usePlaylistsStore } from '../stores/playlists'
import { usePlayerStore } from '../stores/player'
import { useUiStore } from '../stores/ui'
import { useTrackLyrics, activeLineIndex } from '../composables/useLyrics'
import { formatMs } from '../utils/time'
import CoverImg from './CoverImg.vue'
import MidPlayer from './MidPlayer.vue'

const emit = defineEmits<{ 'open-now-playing': [] }>()
const playlistsStore = usePlaylistsStore()
const playerStore = usePlayerStore()
const uiStore = useUiStore()

const tracks = computed(() => playlistsStore.selected?.tracks ?? [])
const focusIndex = ref(0)
const focused = computed(() => tracks.value[focusIndex.value] ?? playerStore.currentTrack ?? null)
const pack = computed(() => uiStore.stylePackId)

watch(() => playerStore.currentTrack?.id, (id) => {
  const at = tracks.value.findIndex(t => t.id === id)
  if (at >= 0) focusIndex.value = at
}, { immediate: true })
watch(() => tracks.value.length, (n) => { if (focusIndex.value >= n) focusIndex.value = Math.max(0, n - 1) })

function playAt(i: number) { if (tracks.value.length) playerStore.playQueue(tracks.value, i) }
function openPlaying() {
  if (focused.value && focused.value.id !== playerStore.currentTrack?.id) playAt(focusIndex.value)
  emit('open-now-playing')
}
/** 3.2 双击卡=直接播放并进入全屏舞台 */
function playStage(i: number) {
  focusIndex.value = i
  midOpen.value = false
  playAt(i)
  emit('open-now-playing')
}
/* 2.7.0 三态中间态：墙格原地膨胀成小播放器，再以其封面为原点扩全屏 */
const midOrigin = ref<{ left: number; top: number; width: number; height: number } | null>(null)
const midOpen = ref(false)
function openMid(index: number, event: MouseEvent) {
  focusIndex.value = index
  const el = event.currentTarget as HTMLElement | null
  const r = el?.getBoundingClientRect()
  midOrigin.value = r ? { left: r.left, top: r.top, width: r.width, height: r.height } : null
  midOpen.value = true
}
function midToggle() {
  if (focused.value && focused.value.id === playerStore.currentTrack?.id) playerStore.togglePlay()
  else playAt(focusIndex.value)
}
function midStep(delta: number) {
  if (playerStore.currentTrack && focused.value?.id === playerStore.currentTrack.id) {
    if (delta > 0) playerStore.next(); else playerStore.prev()
  } else if (tracks.value.length) {
    focusIndex.value = (focusIndex.value + delta + tracks.value.length) % tracks.value.length
  }
}
function midEnter(rect: { left: number; top: number; width: number; height: number } | null) {
  // 2.7.0：把小播放器封面几何交给 App，全屏展开/Esc 收回共享同一原点
  uiStore.stageOrigin = rect ?? midOrigin.value
  midOpen.value = false; openPlaying()
}
const rhythmRail = computed(() => {
  const list = tracks.value
  if (!list.length) return []
  return Array.from({ length: Math.min(5, list.length) }, (_, k) => {
    const index = (focusIndex.value + k) % list.length
    return { track: list[index]!, index, key: `rhythm-${index}-${list[index]!.id}` }
  })
})
const wallCards = computed(() => {
  const list = tracks.value
  if (!list.length) return []
  const out = []
  for (let i = 0; i < Math.min(28, Math.max(12, list.length)); i++) {
    const index = i % list.length
    out.push({ track: list[index]!, index, key: `${i}-${list[index]!.id}` })
  }
  return out
})

const lyrics = useTrackLyrics(() => playerStore.currentTrack?.id)
const lyricIdx = computed(() => activeLineIndex(lyrics.displayLines.value, playerStore.positionMs))
const lyricAt = (off: number) => lyrics.displayLines.value[lyricIdx.value + off]?.text ?? ''

</script>

<template>
  <section v-if="pack !== 'free' && focused" class="pack-home" :class="`pack-${pack}`" :key="pack">

    <!-- A 斜切墙 -->
    <template v-if="pack === 'slant'">
      <div class="slant-bg" aria-hidden="true"><CoverImg :src="focused.coverUrl" :initial="focused.title" /></div>
      <aside class="slant-panel">
        <div class="slant-cover"><CoverImg :src="focused.coverUrl" :initial="focused.title" /></div>
        <h1 class="slant-title">{{ focused.title }}</h1>
        <p class="slant-artist">{{ focused.artist }} · {{ focused.album || playlistsStore.selected?.name }}</p>
        <div class="slant-tracks">
          <button v-for="(t, i) in tracks.slice(0, 5)" :key="t.id" type="button" class="slant-row"
            :class="{ 'is-focus': i === focusIndex, 'is-current': t.id === playerStore.currentTrack?.id }"
            @click="focusIndex = i" @dblclick="playStage(i)">
            <span>{{ String(i + 1).padStart(2, '0') }}</span><b>{{ t.title }}</b><i>{{ formatMs(t.durationMs) }}</i>
          </button>
        </div>
        <p v-if="lyricAt(0)" class="slant-lyric" :key="lyricIdx">{{ lyricAt(0) }}</p>
      </aside>
      <p class="slant-vertical" aria-hidden="true">{{ focused.title }}</p>
      <div class="slant-wall" aria-label="专辑墙">
        <button v-for="c in wallCards" :key="c.key" type="button" class="slant-card"
          :class="{ 'is-focus': c.index === focusIndex }" @click="openMid(c.index, $event)" @dblclick="playStage(c.index)">
          <CoverImg :src="c.track.coverUrl" :initial="c.track.title" lazy />
          <span v-if="c.index === focusIndex" class="slant-frame" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
        </button>
      </div>
    </template>

    <!-- B 雾面手写 -->
    <template v-else-if="pack === 'misthand'">
      <div class="mist-bg" aria-hidden="true"><CoverImg :src="focused.coverUrl" :initial="focused.title" /></div>
      <p class="mist-vertical" aria-hidden="true">{{ focused.artist || 'Xmusic' }}</p>
      <div class="mist-center">
        <button type="button" class="mist-cover" @click="openMid(focusIndex, $event)" @dblclick="playStage(focusIndex)" title="小播放器">
          <CoverImg :src="focused.coverUrl" :initial="focused.title" />
        </button>
        <h1 class="mist-title">{{ focused.title }}</h1>
        <p class="mist-hand" :key="lyricIdx" aria-label="当前歌词"><span v-for="(ch, i) in Array.from(lyricAt(0) || '雾里写字，歌在慢慢散开')" :key="i" class="mist-char" :style="{ animationDelay: `${i * 70}ms` }">{{ ch === ' ' ? '\u00a0' : ch }}</span></p>
      </div>
    </template>

    <!-- C 律动海报：大封面海报 + 右侧曲目轨 + 描边歌词横贯 -->
    <template v-else-if="pack === 'rhythm'">
      <div class="rhythm-bg" aria-hidden="true"><CoverImg :src="focused.coverUrl" :initial="focused.title" /></div>
      <button type="button" class="rhythm-poster" @click="openMid(focusIndex, $event)" @dblclick="playStage(focusIndex)" title="小播放器">
        <CoverImg class="rhythm-poster-cover" :src="focused.coverUrl" :initial="focused.title" />
        <span class="rhythm-poster-meta"><b>{{ focused.title }}</b><i>{{ focused.artist }}</i></span>
      </button>
      <p class="rhythm-outline" :key="lyricIdx" aria-hidden="true">{{ lyricAt(0) || focused.title }}</p>
      <nav class="rhythm-rail" aria-label="曲目轨">
        <button v-for="c in rhythmRail" :key="c.key" type="button" class="rhythm-cell"
          :class="{ 'is-focus': c.index === focusIndex }" :title="`${c.track.title} · ${c.track.artist}`"
          @click="openMid(c.index, $event)" @dblclick="playStage(c.index)">
          <CoverImg :src="c.track.coverUrl" :initial="c.track.title" lazy />
          <span>{{ c.track.title }}</span>
        </button>
      </nav>
    </template>

    <MidPlayer v-if="midOpen && focused" :track="focused" :origin="midOrigin"
      @close="midOpen = false" @enter="midEnter" @toggle="midToggle"
      @prev="midStep(-1)" @next="midStep(1)" />
  </section>
</template>

<style scoped>
.pack-home{position:absolute;inset:0;z-index:5;overflow:hidden;color:#fff;animation:pack-in 560ms var(--ease-soft)}
@keyframes pack-in{from{opacity:0;transform:scale(1.02)}to{opacity:1;transform:none}}
.pack-switcher{position:absolute;top:18px;right:18px;z-index:9;display:flex;gap:6px;padding:6px;border-radius:999px;background:rgba(8,11,16,.55);border:1px solid rgba(255,255,255,.14);backdrop-filter:blur(20px)}
.pack-chip{border:0;border-radius:999px;padding:7px 13px;background:transparent;color:rgba(255,255,255,.72);cursor:pointer;font-size:12px;letter-spacing:.08em;transition:color var(--dur-press) var(--ease-soft),background var(--dur-press) var(--ease-soft),transform var(--dur-press) var(--ease-soft)}
.pack-chip:active{transform:scale(.95)}
.pack-chip:hover{color:#fff}.pack-chip.is-on{background:#fff;color:#111;font-weight:700}
.pack-caption{position:absolute;left:22px;bottom:158px;z-index:9;margin:0;font-size:11px;letter-spacing:.22em;color:rgba(255,255,255,.62);text-shadow:0 2px 12px #000}
.slant-pill{border:1px solid rgba(255,255,255,.35);background:rgba(255,255,255,.08);color:#fff;border-radius:999px;padding:9px 18px;cursor:pointer;backdrop-filter:blur(12px);transition:background var(--dur-press) var(--ease-soft),transform var(--dur-press) var(--ease-soft),border-color var(--dur-press) var(--ease-soft)}
.slant-pill:hover{background:rgba(255,255,255,.16)}
.slant-pill:active{transform:scale(.96)}
.slant-pill.is-main:hover{background:#fff;filter:brightness(.94)}
.slant-pill.is-main{background:#fff;color:#111;font-weight:700;border-color:#fff}
.slant-actions{display:flex;gap:10px;flex-wrap:wrap}
/* A */
.pack-slant{background:#0a0c10}.slant-bg{position:absolute;inset:0;opacity:.5;filter:blur(28px) saturate(1.25) brightness(.75);transform:scale(1.2)}
.slant-bg :deep(img),.mist-bg :deep(img){width:100%;height:100%;object-fit:cover;display:block}
.slant-panel{position:absolute;left:0;top:0;bottom:0;width:37%;z-index:3;padding:64px 9% 170px 44px;background:linear-gradient(105deg,rgba(5,7,11,.92),rgba(5,7,11,.72));clip-path:polygon(0 0,100% 0,84% 100%,0 100%);backdrop-filter:blur(18px);overflow:hidden}
.slant-cover{width:min(240px,24vw);aspect-ratio:1;clip-path:polygon(0 0,100% 0,88% 100%,0 100%);box-shadow:0 30px 70px rgba(0,0,0,.6)}
.slant-title{font-size:clamp(38px,4.6vw,68px);line-height:1.02;font-style:italic;font-weight:900;letter-spacing:-.03em;margin:24px 0 8px;transform:skewX(-6deg)}
.slant-artist{color:rgba(255,255,255,.68);letter-spacing:.14em;margin:0 0 20px}
.slant-tracks{margin-top:24px;display:flex;flex-direction:column}
.slant-row{display:grid;grid-template-columns:34px 1fr auto;gap:10px;padding:9px 4px;border:0;border-bottom:1px solid rgba(255,255,255,.1);background:none;color:rgba(255,255,255,.78);text-align:left;cursor:pointer;font-family:ui-monospace,monospace}
.slant-row b{font-family:var(--font-ui);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.slant-row.is-focus{color:#fff;background:rgba(255,255,255,.08)}
.slant-wall{position:absolute;right:-6%;top:8%;width:68%;height:84%;display:grid;grid-template-columns:repeat(5,1fr);gap:10px;transform:perspective(1100px) rotateY(-19deg) rotateX(3deg);transform-origin:left center}
.slant-card{position:relative;border:0;padding:0;background:#111;cursor:pointer;overflow:hidden;aspect-ratio:1;opacity:.82;transition:transform 360ms var(--ease-soft),opacity var(--dur) var(--ease-soft)}
.slant-card:hover{opacity:1;transform:scale(1.04)}
.slant-card:active{transform:scale(.98);transition-duration:var(--dur-press)}.slant-card.is-focus{opacity:1;outline:2px solid #fff;transform:scale(1.1);z-index:2;box-shadow:0 30px 80px rgba(0,0,0,.7)}
.slant-frame i{position:absolute;width:16px;height:16px;border:2px solid #fff}.slant-frame i:nth-child(1){left:5px;top:5px;border-right:0;border-bottom:0}.slant-frame i:nth-child(2){right:5px;top:5px;border-left:0;border-bottom:0}.slant-frame i:nth-child(3){left:5px;bottom:5px;border-right:0;border-top:0}.slant-frame i:nth-child(4){right:5px;bottom:5px;border-left:0;border-top:0}
/* B */
.pack-misthand{background:#15171a}.mist-bg{position:absolute;inset:0;opacity:.6;filter:grayscale(.55) blur(28px) brightness(.72);transform:scale(1.18)}
.mist-vertical{position:absolute;left:44px;top:110px;writing-mode:vertical-rl;font-family:var(--font-serif);font-size:clamp(34px,4vw,58px);letter-spacing:.35em;color:rgba(255,255,255,.82);margin:0}
.mist-center{position:absolute;left:50%;top:47%;transform:translate(-50%,-50%);text-align:center;width:min(520px,52vw)}
.mist-cover{width:min(300px,34vh);aspect-ratio:1;border:10px solid #050607;padding:0;cursor:pointer;box-shadow:0 50px 110px rgba(0,0,0,.75);filter:grayscale(.85)}
.mist-title{font-family:var(--font-serif);font-size:clamp(34px,4vw,56px);margin:22px 0 6px}
.mist-hand{font-family:var(--font-serif);font-style:italic;font-size:20px;color:rgba(255,255,255,.78)}
.mist-actions{justify-content:center}.mist-list{position:absolute;right:34px;top:120px;width:250px;display:flex;flex-direction:column}
.mist-row{display:grid;grid-template-columns:30px 1fr;gap:8px;padding:8px;border:0;border-bottom:1px solid rgba(255,255,255,.12);background:none;color:rgba(255,255,255,.7);text-align:left;cursor:pointer}.mist-row i{display:none}.mist-row.is-focus{color:#fff}
/* C */
@media (prefers-reduced-motion:reduce){.pack-home{animation:none}}


/* ===== 2.0 减法留白 ===== */
.slant-panel{width:34%;padding:9vh 8% 15vh 4.5vw}
.slant-cover{width:min(210px,20vw)}
.slant-wall{right:-9%;top:13%;width:64%;height:72%;gap:14px;opacity:.94}
.slant-row{padding:11px 4px}
.mist-center{top:46%}
.mist-cover{width:min(330px,38vh);border-width:6px;filter:grayscale(.25) contrast(1.02)}
.mist-vertical{left:4.5vw;top:16vh;opacity:.8}

/* 2.0 第二轮 */
.slant-wall{top:9%;height:78%;grid-auto-rows:1fr}
.slant-card{aspect-ratio:auto;height:100%}
.mist-vertical{font-size:clamp(26px,2.6vw,38px);top:19vh;opacity:.5;max-height:56vh;overflow:hidden}
.mist-center{top:44%}


.mist-cover{background:linear-gradient(160deg,#1a1d22,#0c0e11);padding:16px}
.mist-cover :deep(img){object-fit:contain}

/* ===== 2.3 反馈修复 ===== */
.mist-cover{padding:0;background:#20242a;filter:none;border:1px solid rgba(255,255,255,.28);box-shadow:0 40px 100px rgba(0,0,0,.65),0 0 0 10px rgba(5,6,7,.85)}
.mist-cover :deep(img){object-fit:cover;filter:grayscale(.18) brightness(1.1) contrast(1.03)}
.mist-cover :deep(span){display:grid;place-items:center;width:100%;height:100%;font-family:var(--font-serif);font-size:120px;color:rgba(255,255,255,.85);background:radial-gradient(120% 120% at 30% 20%,#4a5058,#171a1f 70%)}
.mist-bg{opacity:.5;filter:grayscale(.35) blur(28px) brightness(.85)}


/* ===== 2.5 逐条对照参考：斜切歌词带 / 雾字跳动 / 律动海报 ===== */
.slant-lyric{margin:22px 18% 0 2px;padding:10px 14px;transform:skewX(-6deg);background:rgba(255,255,255,.92);color:#0a0c10;font-weight:800;font-size:clamp(15px,1.5vw,21px);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;animation:slant-lyric-in 520ms var(--ease-soft)}
@keyframes slant-lyric-in{from{opacity:0;transform:skewX(-6deg) translateX(-18px)}to{opacity:1;transform:skewX(-6deg)}}
.mist-char{display:inline-block;animation:mist-hop 880ms cubic-bezier(.34,1.56,.64,1) both}
@keyframes mist-hop{0%{transform:translateY(8px) rotate(-2deg);opacity:.35}45%{transform:translateY(-11px) rotate(1.5deg);opacity:1}100%{transform:translateY(0)}}
.pack-rhythm{background:#120d0a}
.rhythm-bg{position:absolute;inset:0;opacity:.55;filter:blur(28px) saturate(1.3) brightness(.62);transform:scale(1.18)}
.rhythm-bg :deep(img){width:100%;height:100%;object-fit:cover;display:block}
.rhythm-poster{position:absolute;left:7vw;top:13vh;width:min(56vh,34vw);aspect-ratio:1;padding:0;border:0;cursor:pointer;overflow:hidden;background:#1a130e;box-shadow:0 60px 130px rgba(0,0,0,.75);animation:rhythm-in 720ms var(--ease-soft)}
.rhythm-poster-cover{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block}
span.rhythm-poster-cover{display:grid;place-items:center;font-family:var(--font-serif);font-size:120px;color:rgba(255,255,255,.85);background:radial-gradient(120% 120% at 30% 20%,#5a4030,#171008 72%)}
.rhythm-poster-meta{position:absolute;left:0;right:0;bottom:0;display:flex;flex-direction:column;gap:2px;padding:44px 22px 18px;text-align:left;background:linear-gradient(180deg,transparent,rgba(5,3,2,.88));color:#fff}
.rhythm-poster-meta b{font-size:clamp(24px,2.6vw,38px);line-height:1.1}.rhythm-poster-meta i{font-style:normal;letter-spacing:.24em;font-size:11px;color:rgba(255,255,255,.72)}
.rhythm-outline{position:absolute;left:6vw;right:16vw;bottom:13.5vh;margin:0;font-size:clamp(34px,4.6vw,68px);font-weight:900;line-height:1.15;color:transparent;-webkit-text-stroke:1.5px rgba(255,255,255,.82);text-shadow:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;animation:rhythm-in 720ms var(--ease-soft)}
.rhythm-rail{position:absolute;right:4.5vw;top:16vh;display:flex;flex-direction:column;gap:12px;width:104px}
.rhythm-cell{position:relative;border:0;padding:0;background:#1a130e;cursor:pointer;overflow:hidden;aspect-ratio:1;opacity:.62;transition:transform 360ms var(--ease-soft),opacity var(--dur) var(--ease-soft)}
.rhythm-cell :deep(img){width:100%;height:100%;object-fit:cover;display:block}
.rhythm-cell span{position:absolute;left:0;right:0;bottom:0;padding:16px 8px 6px;font-size:10px;color:#fff;text-align:left;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;background:linear-gradient(180deg,transparent,rgba(0,0,0,.85))}
.rhythm-cell:hover{opacity:1;transform:scale(1.05)}
.rhythm-cell:active{transform:scale(.97);transition-duration:var(--dur-press)}.rhythm-cell.is-focus{opacity:1;transform:scale(1.14);outline:2px solid #fff;box-shadow:0 24px 60px rgba(0,0,0,.7);z-index:2}
@keyframes rhythm-in{from{opacity:0;transform:translateY(22px) scale(.985)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){.mist-char,.slant-lyric,.rhythm-poster,.rhythm-outline{animation:none}}

.slant-panel{padding-top:7vh}
.slant-cover{position:relative;width:min(178px,17vw);height:min(178px,17vw);overflow:hidden}
.slant-cover :deep(img){position:absolute;inset:0}
.slant-title{margin:16px 0 6px;font-size:clamp(32px,3.8vw,54px)}
.slant-artist{margin-bottom:12px}
.slant-tracks{margin-top:14px}.slant-row{padding:7px 4px}
.slant-lyric{margin-top:14px}

/* ===== 2.6.0 忧郁雾感重做 + 雾面黑屏修复 =====
   借鉴（clean-room，只借结构/节奏）：Folia 歌词舞台为中心、控件隐藏、大留白；
   Mineradio 结构分层（舞台/氛围/控件分离）；MIMI/SPlayer 封面取色氛围。
   雾面黑屏根因：CoverImg 根 img 此前无宽高约束（见 CoverImg.vue），
   这里再给每套的封面容器定尺寸 + overflow hidden 双保险。 */
.pack-home{animation:pack-in-260 640ms var(--ease-soft)}
@keyframes pack-in-260{from{opacity:0}to{opacity:1}}
/* --- 雾字跳动：封面溶解进雾里，中央一件事，大留白 --- */
.pack-misthand{background:radial-gradient(110% 90% at 50% 38%,#232a31 0%,#14181d 55%,#0b0e12 100%)}
.mist-bg{opacity:.82;filter:grayscale(.32) blur(28px) brightness(.58) saturate(.82);transform:scale(1.22)}
.mist-bg :deep(img),.mist-bg :deep(span){width:100%;height:100%;object-fit:cover;display:block}
.pack-misthand::after{content:'';position:absolute;inset:0;pointer-events:none;
  background:radial-gradient(78% 66% at 50% 44%,transparent 34%,rgba(5,7,10,.66) 100%),
             linear-gradient(180deg,rgba(5,7,10,.42),transparent 30%,transparent 58%,rgba(5,7,10,.78))}
.mist-center{top:50%;z-index:2;display:flex;flex-direction:column;align-items:center;
  width:min(560px,64vw);max-height:calc(100vh - 196px);padding-bottom:6px}
.mist-cover{flex:none;width:min(296px,34vh,40vw);height:min(296px,34vh,40vw);aspect-ratio:1;
  overflow:hidden;border:1px solid rgba(255,255,255,.22);border-radius:4px;background:#20242a;
  box-shadow:0 44px 110px rgba(0,0,0,.72),0 0 90px rgba(160,175,190,.14)}
.mist-cover :deep(img),.mist-cover :deep(span){width:100%;height:100%;object-fit:cover;display:block;
  filter:grayscale(.22) brightness(1.04) contrast(1.02)}
.mist-title{margin:26px 0 4px;font-size:clamp(30px,3.4vw,46px);font-weight:600;letter-spacing:.1em;
  line-height:1.18;text-shadow:0 3px 18px rgba(0,0,0,.75);max-width:100%}
.mist-hand{margin:10px 0 0;font-size:17px;letter-spacing:.14em;color:rgba(240,244,246,.72);
  text-shadow:0 2px 14px rgba(0,0,0,.8);max-width:100%}
.mist-vertical{z-index:2;font-size:clamp(22px,2.2vw,32px);letter-spacing:.42em;opacity:.42;top:20vh;max-height:52vh}
/* --- 斜切舞台：降饱和雾化透视墙，面板更透气 --- */
.slant-bg{opacity:.42;filter:blur(28px) saturate(.82) brightness(.62)}
.slant-bg :deep(span),.rhythm-bg :deep(span){width:100%;height:100%;display:block}
.slant-cover :deep(img),.slant-cover :deep(span){width:100%;height:100%;object-fit:cover;display:block}
.slant-card :deep(img),.slant-card :deep(span){width:100%;height:100%;object-fit:cover;display:block;filter:saturate(.78) brightness(.92)}
.slant-card.is-focus :deep(img){filter:saturate(.95) brightness(1.02)}
.slant-panel{background:linear-gradient(105deg,rgba(6,8,12,.9),rgba(6,8,12,.58))}
/* --- 律动海报：海报降饱和、描边歌词更细更雾 --- */
.rhythm-bg{opacity:.58;filter:blur(28px) saturate(.9) brightness(.64)}
.rhythm-poster{top:12vh;width:min(52vh,32vw);box-shadow:0 54px 130px rgba(0,0,0,.78)}
.rhythm-poster-cover{filter:saturate(.86) brightness(.98)}
.rhythm-outline{-webkit-text-stroke:1px rgba(255,255,255,.66);bottom:15vh}
.rhythm-cell :deep(img),.rhythm-cell :deep(span){width:100%;height:100%;object-fit:cover;display:block;filter:saturate(.8)}
@media (prefers-reduced-motion:reduce){.pack-home{animation:none}.mist-char{animation:none}}

/* ===== 3.1.0 第二轮打磨：四套真差异再拉开 + 不遮挡 =====
   斜切=斜面+透视墙（保留）；雾字=居中雾封面（封面更小、留白更大、竖排歌手）；
   律动=海报+轨（描边歌词抬到胶囊上方不被遮）；三套背景 blur 58→44 降合成成本；
   按钮统一按压反馈与焦点环。 */
.slant-bg{filter:blur(28px) saturate(.82) brightness(.62)}
.mist-bg{filter:grayscale(.32) blur(28px) brightness(.58) saturate(.82)}
.rhythm-bg{filter:blur(28px) saturate(.9) brightness(.64)}
.mist-cover{width:min(268px,31vh,38vw);height:min(268px,31vh,38vw)}
.rhythm-outline{bottom:17vh}
.rhythm-rail{top:13vh}
.slant-panel{padding-bottom:19vh}
.slant-row:active,.mist-cover:active,.rhythm-poster:active{transform:scale(.985);transition:transform var(--dur-press) var(--ease-soft)}
.slant-card:focus-visible,.slant-row:focus-visible,.mist-cover:focus-visible,
.rhythm-poster:focus-visible,.rhythm-cell:focus-visible{outline:1.5px solid rgba(255,255,255,.8);outline-offset:2px}
/* ===== 3.1.0 第二轮·视频母题融入（clean-room 只借气质）=====
   斜切=紫色单色封面溶解+竖排巨字标题+散点词带；雾字=云雾手写+暗绿流体；
   律动=夜景光柱+海报卡。壁纸融合不复活（用户已删），只借光感。 */
.pack-slant{background:radial-gradient(100% 90% at 78% 30%,#2a2140 0%,#14101f 55%,#0a0812 100%)}
.slant-bg{filter:blur(28px) saturate(.7) brightness(.6) hue-rotate(18deg);opacity:.55}
.slant-vertical{position:absolute;right:2.2vw;top:12vh;z-index:4;margin:0;writing-mode:vertical-rl;
  font-family:var(--font-serif);font-weight:800;font-size:clamp(34px,4.6vh,54px);letter-spacing:.3em;
  color:rgba(226,214,255,.5);text-shadow:0 0 34px rgba(150,120,255,.45);max-height:64vh;overflow:hidden;pointer-events:none}
.slant-lyric{transform:skewX(-6deg) rotate(-1.2deg)}
.pack-misthand{background:radial-gradient(110% 90% at 50% 36%,#1d2b26 0%,#121a17 55%,#090d0b 100%)}
.pack-misthand::before{content:'';position:absolute;inset:-10% -6%;pointer-events:none;opacity:.5;
  background:radial-gradient(38% 30% at 24% 78%,rgba(190,220,205,.16),transparent 70%),
             radial-gradient(44% 34% at 78% 70%,rgba(160,200,190,.13),transparent 70%),
             radial-gradient(30% 24% at 55% 88%,rgba(220,235,228,.12),transparent 70%);
  animation:mist-cloud-drift 26s ease-in-out infinite alternate}
@keyframes mist-cloud-drift{from{transform:translateX(-1.2%)}to{transform:translateX(1.2%) translateY(-.8%)}}
.mist-hand{font-style:italic;text-shadow:0 0 22px rgba(190,230,210,.35),0 2px 14px rgba(0,0,0,.8)}
.pack-rhythm{background:radial-gradient(90% 80% at 30% 18%,#1c2438 0%,#0e1220 55%,#070a12 100%)}
.pack-rhythm::before{content:'';position:absolute;inset:0;pointer-events:none;opacity:.55;
  background:linear-gradient(104deg,transparent 42%,rgba(190,215,255,.13) 50%,transparent 58%),
             linear-gradient(96deg,transparent 62%,rgba(255,225,180,.09) 69%,transparent 76%)}
.rhythm-poster{left:9vw;top:11vh;width:min(58vh,36vw);transform:perspective(1200px) rotateY(4deg) rotateX(1deg)}
.rhythm-outline{left:9vw}
@media (prefers-reduced-motion:reduce){.pack-misthand::before{animation:none}}
/* ===== 3.1.0 第三轮·斜切氛围动效（此前斜切主页除切歌外全静止，演示唯一帧
   明显低于其他套）：透视墙极慢呼吸推拉、斜切光带周期横扫墙面、左封面慢推、
   竖排巨字缓漂、焦点格描边框呼吸。全部 transform/opacity、周期 9–16s、
   幅度克制不抖；光带在墙上、面板下（z2<面板 z3），不遮挡按钮。 */
.pack-slant::after{content:'';position:absolute;top:-18%;bottom:-18%;left:0;width:34%;z-index:2;pointer-events:none;
  background:linear-gradient(102deg,transparent 0%,rgba(206,190,255,.1) 46%,rgba(255,255,255,.16) 52%,transparent 100%);
  transform:translateX(-130%) skewX(-12deg);animation:slant-sweep 9s ease-in-out infinite}
@keyframes slant-sweep{0%,18%{transform:translateX(-130%) skewX(-12deg);opacity:0}32%{opacity:1}58%,100%{transform:translateX(340%) skewX(-12deg);opacity:0}}
.slant-wall{animation:slant-wall-breathe 16s ease-in-out infinite alternate}
@keyframes slant-wall-breathe{from{transform:perspective(1100px) rotateY(-19deg) rotateX(3deg) translateY(0)}
  to{transform:perspective(1100px) rotateY(-17.4deg) rotateX(2.2deg) translateY(-9px)}}
.slant-cover :deep(img),.slant-cover :deep(span){animation:slant-cover-push 13s ease-in-out infinite alternate}
@keyframes slant-cover-push{from{transform:scale(1.02)}to{transform:scale(1.1) translate(-1.2%,1%)}}
.slant-vertical{animation:slant-vertical-drift 12s ease-in-out infinite alternate}
@keyframes slant-vertical-drift{from{transform:translateY(0);opacity:.86}to{transform:translateY(16px);opacity:1}}
.slant-card.is-focus .slant-frame{animation:slant-frame-breathe 3.2s ease-in-out infinite alternate}
@keyframes slant-frame-breathe{from{opacity:.55}to{opacity:1}}
@media (prefers-reduced-motion:reduce){.pack-slant::after,.slant-wall,.slant-cover :deep(img),.slant-cover :deep(span),.slant-vertical,.slant-card.is-focus .slant-frame{animation:none}}


/* 3.2 中间态/舞台打开时暂停主页氛围动画，合成预算留给转场本身 */
body:has(.mid-layer) .slant-wall,body:has(.mid-layer) .pack-slant::after,
body:has(.mid-layer) .slant-vertical,body:has(.mid-layer) .pack-misthand::before,
body:has(.now-playing) .slant-wall,body:has(.now-playing) .pack-slant::after{animation-play-state:paused}
</style>
