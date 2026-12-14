<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { usePlayerStore } from '../stores/player'
import { clearStemTracks, getMainAudio, hasStemTracks, setSeparationMix, setStemTracks } from '../audio/engine'
import { encodeWav, separateWithMdx } from '../audio/mdx'

const playerStore = usePlayerStore()
/* 滑杆比例持久化（与手机 stemBalance 同口径）：旧版面板一关一开
   mix 回 0 显示「原曲」，但引擎里 separationMix 还停在旧值继续分离，
   显示与实际声音对不上（像背景音关不掉）。恢复时同步推给引擎。 */
const MIX_KEY = 'xmusic.separationMix'
const savedMix = Number(localStorage.getItem(MIX_KEY) ?? 0)
const mix = ref(Number.isFinite(savedMix) ? Math.min(1, Math.max(-1, savedMix)) : 0)
const status = ref('')
const busy = ref(false)
const progress = ref(0)
const modelReady = ref(false)
const stemsAppliedFor = ref<string | null>(null) // 已套上模型双轨的曲目 id
let offProgress: (() => void) | null = null
/* 切歌竞态 token：分离是长异步（下载/解码/MDX 可达分钟级），期间切歌后
   旧任务的结果绝不能套到新歌上（旧双轨盖新歌、状态回写、拿新歌音频
   存进旧歌缓存）。切歌/恢复原曲/卸载都递增 token，旧任务在每个 await
   后自检，过期只允许把结果存回它自己那首歌的缓存，不再 apply/改 UI。 */
let sepToken = 0

watch(mix, (v) => {
  localStorage.setItem(MIX_KEY, String(v))
  setSeparationMix(v)
  // 默认走模型分离：滑杆一动（非原曲）就自动启动模型管线，
  // 声道法只是模型就绪前的临时预览，不再让用户手动点按钮才干净
  if (v !== 0) void maybeAutoSeparate()
})
setSeparationMix(mix.value) // 挂载即对齐引擎（恢复的比例立刻生效）
watch(() => playerStore.currentTrack?.id, () => {
  sepToken += 1
  status.value = ''
  progress.value = 0
  stemsAppliedFor.value = null
  // 切歌后若比例不在原曲，自动为新歌跑模型分离（有缓存秒载入）
  if (mix.value !== 0) window.setTimeout(() => void maybeAutoSeparate(), 600)
})

async function refreshModel() {
  try {
    modelReady.value = (await window.api.separationModelStatus()).downloaded
  } catch {
    modelReady.value = false
  }
}
void refreshModel()
/* 面板打开即默认模型分离当前歌曲（下载模型/推理/缓存全自动，带进度）；
   比例停在原曲时也预分离，用户一拖滑杆就是干净双轨。 */
window.setTimeout(() => void maybeAutoSeparate(), 300)
async function maybeAutoSeparate() {
  const track = playerStore.currentTrack
  if (!track || busy.value || stemsAppliedFor.value === track.id) return
  if (!getMainAudio()?.currentSrc) return // 还没起播，等切歌/拖滑杆再触发
  await runModelSeparation()
}
onBeforeUnmount(() => {
  sepToken += 1
  offProgress?.()
})

function applyStems(vocals: ArrayBuffer, instrumental: ArrayBuffer): boolean {
  const vUrl = URL.createObjectURL(new Blob([vocals], { type: 'audio/wav' }))
  const iUrl = URL.createObjectURL(new Blob([instrumental], { type: 'audio/wav' }))
  const ok = setStemTracks(vUrl, iUrl)
  if (!ok) { URL.revokeObjectURL(vUrl); URL.revokeObjectURL(iUrl) }
  setSeparationMix(mix.value)
  return ok
}

async function runModelSeparation() {
  const track = playerStore.currentTrack
  const audio = getMainAudio()
  if (!track || !audio || busy.value) return
  const token = ++sepToken
  const isCurrent = () =>
    token === sepToken && playerStore.currentTrack?.id === track.id
  // 音源在起跑时就锁定：之后切歌 audio.currentSrc 已是新歌，
  // 若那时才读，会把新歌音频分离后存进旧歌缓存并套到新歌上
  const src = audio.currentSrc || audio.src
  busy.value = true
  progress.value = 0
  try {
    const cached = await window.api.separationCacheGet(track.id)
    if (!isCurrent()) return
    if (cached) {
      const okCached = applyStems(cached.vocals, cached.instrumental)
      if (okCached) stemsAppliedFor.value = track.id
      status.value = okCached
        ? '已载入缓存的模型分离结果，拖动滑杆调人声/伴奏比例'
        : '声道图未启动，模型双轨没载入；先播放歌曲再点一次，或用即时声道法'
      return
    }
    status.value = '准备模型（首次需下载约 64MB，之后本地运行）…'
    offProgress?.()
    offProgress = window.api.onSeparationProgress(({ received, total }) => {
      if (!isCurrent()) return
      progress.value = total > 0 ? received / total : 0
      status.value = `下载分离模型 ${(received / 1048576).toFixed(1)} / ${(total / 1048576).toFixed(1)} MB`
    })
    const dl = await window.api.downloadSeparationModel()
    offProgress?.()
    offProgress = null
    if (!isCurrent()) return
    if (!dl.ok || !dl.modelUrl) {
      status.value = dl.message || '模型下载失败，可先用即时声道法'
      return
    }
    modelReady.value = true
    status.value = '解码音频…'
    const data = await (await fetch(src)).arrayBuffer()
    if (!isCurrent()) return
    const ctx = new OfflineAudioContext(2, 44100, 44100)
    const decoded = await ctx.decodeAudioData(data)
    if (!isCurrent()) return
    const frames = Math.ceil(decoded.duration * 44100)
    const offline = new OfflineAudioContext(2, frames, 44100)
    const source = offline.createBufferSource()
    source.buffer = decoded
    source.connect(offline.destination)
    source.start()
    const rendered = await offline.startRendering()
    if (!isCurrent()) return
    const left = rendered.getChannelData(0).slice()
    const right = (rendered.numberOfChannels > 1 ? rendered.getChannelData(1) : rendered.getChannelData(0)).slice()
    status.value = '本地模型分离中（音频不出本机）…'
    const result = await separateWithMdx(dl.modelUrl, left, right, (ratio) => {
      if (!isCurrent()) return
      progress.value = ratio
      status.value = `本地模型分离中 ${Math.round(ratio * 100)}%`
    })
    const vocals = encodeWav(result.vocals[0], result.vocals[1])
    const instrumental = encodeWav(result.instrumental[0], result.instrumental[1])
    // 结果确属 track 本身（src 起跑锁定）：切歌后也只存回它自己的缓存，
    // 但绝不 apply 到当前新歌、不回写已被切歌清空的状态
    await window.api.separationCachePut(track.id, vocals, instrumental)
    if (!isCurrent()) return
    const applied = applyStems(vocals, instrumental)
    if (applied) stemsAppliedFor.value = track.id
    progress.value = 1
    status.value = applied
      ? '模型分离完成并已缓存，拖动滑杆调人声/伴奏比例'
      : '模型分离完成并已缓存，但声道图未启动没载入；先播放歌曲再点一次'
  } catch (err) {
    if (isCurrent()) {
      status.value = `模型分离失败：${err instanceof Error ? err.message : String(err)}（可先用即时声道法）`
    }
  } finally {
    offProgress?.()
    offProgress = null
    busy.value = false
  }
}

function resetMix() {
  sepToken += 1 // 恢复原曲后，跑到一半的分离结果不再套回来
  mix.value = 0
  stemsAppliedFor.value = null
  clearStemTracks()
  status.value = ''
}
</script>

<template>
  <section class="separation-panel" aria-label="人声分离">
    <header>
      <h3>人声 / 伴奏</h3>
      <span>{{ mix === 0 ? '原曲' : mix > 0 ? `人声 ${Math.round(mix * 100)}%` : `伴奏 ${Math.round(-mix * 100)}%` }}</span>
    </header>
    <div class="sep-slider-row">
      <span>伴奏</span>
      <input v-model.number="mix" type="range" min="-1" max="1" step="0.01" aria-label="人声伴奏混合比例" />
      <span>人声</span>
    </div>
    <p class="sep-note">
      默认模型分离（UVR MDX-Net 本地推理，署名 UVR 团队，MIT）：打开面板即自动
      下载模型（首次约 64MB）并整首分离，完成后滑杆是干净双轨增益、无残留；
      模型就绪前滑杆是声道法临时预览（快，但人声与伴奏会互相残留），
      分离完成会自动切换。结果按歌曲缓存，重复播放免重算。
    </p>
    <div class="sep-actions">
      <button type="button" :disabled="busy || !playerStore.currentTrack" @click="runModelSeparation">
        {{ busy ? '模型分离中…' : stemsAppliedFor === playerStore.currentTrack?.id ? '已模型分离（干净双轨）' : modelReady ? '模型分离当前歌曲' : '下载模型并分离' }}
      </button>
      <button type="button" @click="resetMix">恢复原曲</button>
    </div>
    <div v-if="busy || progress > 0" class="sep-progress"><i :style="{ width: `${progress * 100}%` }"></i></div>
    <p v-if="status" class="sep-status">{{ status }}{{ hasStemTracks() ? '' : '' }}</p>
  </section>
</template>

<style scoped>
.separation-panel{display:flex;flex-direction:column;gap:10px;padding:16px;border-radius:18px;background:var(--ui-card,rgba(255,255,255,.06));border:1px solid var(--ui-line,rgba(255,255,255,.12));color:var(--ui-ink,#fff)}
.separation-panel header{display:flex;justify-content:space-between;align-items:center}
.separation-panel h3{margin:0;font-size:15px}
.separation-panel header span{font-size:12px;color:var(--ui-sub,rgba(255,255,255,.65))}
.sep-slider-row{display:flex;align-items:center;gap:12px;font-size:12px;color:var(--ui-sub,rgba(255,255,255,.7))}
.sep-slider-row input{flex:1;accent-color:var(--cover-accent,#f9a8d4)}
.sep-note{margin:0;font-size:11.5px;line-height:1.6;color:var(--ui-faint,rgba(255,255,255,.58))}
.sep-actions{display:flex;gap:8px;flex-wrap:wrap}
.sep-actions button{border:1px solid var(--ui-line,rgba(255,255,255,.22));background:var(--ui-card,rgba(255,255,255,.08));color:var(--ui-ink,#fff);border-radius:999px;padding:8px 16px;cursor:pointer;font-size:13px}
.sep-actions button:disabled{opacity:.45;cursor:default}
.sep-progress{height:5px;border-radius:99px;background:color-mix(in srgb,var(--ui-ink,#fff) 14%,transparent);overflow:hidden}
.sep-progress i{display:block;height:100%;background:var(--cover-accent,#f9a8d4);transition:opacity .3s ease}
.sep-status{margin:0;font-size:12px;color:var(--cover-accent,#fbcfe8)}
</style>
