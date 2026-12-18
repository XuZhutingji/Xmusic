import { watch } from 'vue'
import type { usePlayerStore } from '../stores/player'

/**
 * 播放内核（阶段 3）：单例 <audio> 元素接到 player store。
 *
 * 职责：
 * - currentTrack 变化 → resolveAudio（QQ vkey / 网易云 song/url，每次起播重新解析）→ 主进程本地代理直链 → 起播
 * - isPlaying / volume / muted / seekToken 单向同步到 <audio>
 * - timeupdate → store.onTimeUpdate（positionMs 唯一写入方）
 * - ended → store.next(false)（自动切歌受循环模式约束）
 * - 媒体错误 / 解析失败 → playbackError 提示 + 连续失败 5 次熔断停播（VIP 曲目成串时不会无限跳）
 * - WebAudio AnalyserNode（fftSize 2048）就绪，getSpectrum() 供阶段 4 粒子可视化取 FFT 数据
 *
 * 注意：media 走本地代理 http://127.0.0.1:<port>/audio，代理带 Access-Control-Allow-Origin: *，
 * 因此 crossOrigin='anonymous' 可满足 AnalyserNode 的跨域要求（否则 WebAudio 输出为静音）。
 */

type PlayerStore = ReturnType<typeof usePlayerStore>

const MAX_CONSECUTIVE_FAILURES = 5

let audio: HTMLAudioElement | null = null
let audioCtx: AudioContext | null = null
let sourceNode: MediaElementAudioSourceNode | null = null
let analyser: AnalyserNode | null = null
/* 人声分离：默认模型双轨混音；保留中/侧节点仅作兼容，不再当临时分离用 */
let originalGain: GainNode | null = null
let midGain: GainNode | null = null
let sideGain: GainNode | null = null
let separationMix = 0
let stemVocals: HTMLAudioElement | null = null
let stemInst: HTMLAudioElement | null = null
let stemVocalsGain: GainNode | null = null
let stemInstGain: GainNode | null = null
let stemSyncTimer: ReturnType<typeof setInterval> | null = null

/** 后台节流放行：分离双轨依赖 250ms 定时器，主窗最小化时也必须保持精确节奏。
 *  preload 不可用（单测/非 Electron 环境）时静默跳过，不影响播放核心。 */
function setPreciseBackgroundWork(active: boolean): void {
  void window.api?.setPreciseBackgroundWork(active).catch(() => undefined)
}
/* 主元素音量/静音镜像：模型双轨是独立 <audio> 元素，不吃主元素 volume，
   旧版用户调小音量/静音后双轨仍满音量出声——听感就是「背景音关不掉」。
   双轨增益统一乘这个系数（声道法走主元素输入，已被 volume 缩放）。 */
let stemVolumeScale = 1
/** AudioContext 被系统挂起（切后台/设备切换/手势外创建）时唤醒：
 *  图接在主元素上，不 resume 就是整首静音或分离拖了没变化 */
export function resumeAudioContext(): void {
  if (audioCtx && audioCtx.state !== 'running') void audioCtx.resume().catch(() => undefined)
}
export function getMainAudio(): HTMLAudioElement | null { return audio }
export function getAudioContext(): AudioContext | null { return audioCtx }

/** mix: -1 纯伴奏(侧边) / 0 原曲 / 1 纯人声(中置)；模型双轨就绪时改为双轨增益 */
export function setSeparationMix(mix: number): void {
  separationMix = Math.min(1, Math.max(-1, mix))
  resumeAudioContext() // 滑杆手势里顺手唤醒被挂起的声道图，即时可听
  applySeparationGains()
}
function applySeparationGains(): void {
  if (!audioCtx) return
  const t = audioCtx.currentTime
  const stemsActive = Boolean(stemVocals && stemInst)
  // 3.14 分离只认模型双轨；模型未就绪时保持原曲，不用中/侧声道法凑合。
  const orig = stemsActive ? 0 : 1
  originalGain?.gain.setTargetAtTime(orig, t, 0.03)
  midGain?.gain.setTargetAtTime(0, t, 0.03)
  sideGain?.gain.setTargetAtTime(0, t, 0.03)
  if (stemsActive) {
    stemVocalsGain?.gain.setTargetAtTime((separationMix >= 0 ? 1 : 1 + separationMix) * stemVolumeScale, t, 0.03)
    stemInstGain?.gain.setTargetAtTime((separationMix <= 0 ? 1 : 1 - separationMix) * stemVolumeScale, t, 0.03)
  }
}
function buildChannelSeparation(): void {
  if (!audioCtx || !sourceNode || midGain) return
  const ctx = audioCtx
  originalGain = ctx.createGain()
  const splitter = ctx.createChannelSplitter(2)
  sourceNode.connect(splitter)
  const mk = (lSign: number, rSign: number) => {
    const merger = ctx.createChannelMerger(2)
    const out = ctx.createGain(); out.gain.value = 0
    for (const [ch, sign] of [[0, lSign], [1, rSign]] as const) {
      const g = ctx.createGain(); g.gain.value = sign * 0.5
      splitter.connect(g, ch)
      g.connect(merger, 0, 0); g.connect(merger, 0, 1)
    }
    merger.connect(out); out.connect(ctx.destination)
    return out
  }
  midGain = mk(1, 1)   // (L+R)/2 中置 ≈ 人声
  sideGain = mk(1, -1) // (L-R)/2 侧边 ≈ 伴奏
  applySeparationGains()
}
/** 双轨与主元素对齐：暂停/播放/seek 立即跟随（事件驱动），漂移超
 *  150ms 拉回。旧版只靠 500ms 定时器 + 300ms 阈值：暂停后背景轨
 *  还响半秒、seek 后旧位置声音残留、两轨互差可达 600ms 成双声重叠 */
function syncStemTracksNow(): void {
  if (!audio || !stemVocals || !stemInst) return
  for (const el of [stemVocals, stemInst]) {
    if (Math.abs(el.currentTime - audio.currentTime) > 0.15) {
      try { el.currentTime = audio.currentTime } catch { /* 元数据未就绪 */ }
    }
    if (audio.paused && !el.paused) el.pause()
    if (!audio.paused && el.paused) { resumeAudioContext(); void el.play().catch(() => undefined) }
  }
}

/** 模型分离双轨：与主音频同步播放，滑杆控制两轨比例。
 *  返回 false = 声道图没建起来，上层须如实提示而非假报已载入 */
export function setStemTracks(vocalsUrl: string, instUrl: string): boolean {
  clearStemTracks()
  if (!audioCtx || !audio) return false
  resumeAudioContext()
  const ctx = audioCtx
  const mkStem = (url: string) => {
    const el = new Audio(url)
    el.crossOrigin = 'anonymous'
    el.preload = 'auto'
    const src = ctx.createMediaElementSource(el)
    const gain = ctx.createGain()
    src.connect(gain); gain.connect(ctx.destination)
    return { el, gain }
  }
  const v = mkStem(vocalsUrl); const i = mkStem(instUrl)
  stemVocals = v.el; stemInst = i.el
  stemVocalsGain = v.gain; stemInstGain = i.gain
  syncStemTracksNow()
  stemSyncTimer = setInterval(syncStemTracksNow, 250)
  setPreciseBackgroundWork(true)
  applySeparationGains()
  return true
}
export function clearStemTracks(): void {
  if (stemSyncTimer) clearInterval(stemSyncTimer)
  stemSyncTimer = null
  setPreciseBackgroundWork(false)
  const els = [stemVocals, stemInst]
  const canFade = Boolean(audioCtx && originalGain && stemVocalsGain && stemInstGain)
  if (canFade) {
    // 先把双轨淡到 0、原轨淡回 1，再卸载元素，避免恢复原曲瞬间爆音
    const t = audioCtx!.currentTime
    stemVocalsGain!.gain.setTargetAtTime(0, t, 0.015)
    stemInstGain!.gain.setTargetAtTime(0, t, 0.015)
    originalGain!.gain.setTargetAtTime(1, t, 0.015)
  }
  stemVocals = null; stemInst = null
  stemVocalsGain = null; stemInstGain = null
  window.setTimeout(() => {
    for (const el of els) {
      if (!el) continue
      el.pause()
      const src = el.src
      el.removeAttribute('src'); el.load()
      if (src.startsWith('blob:')) URL.revokeObjectURL(src) // 整首 WAV blob 不回收会越积越大
    }
  }, canFade ? 50 : 0)
  applySeparationGains()
}
export function hasStemTracks(): boolean { return Boolean(stemVocals && stemInst) }
let failureStreak = 0
let lastLoadedTrackId: string | null = null

/** 阶段 4 粒子可视化入口：返回就绪的 AnalyserNode（未起播前为 null） */
export function getAnalyser(): AnalyserNode | null {
  return analyser
}

/** 拉一份当前 FFT 频谱（0..255，按调用方需求取前 N 个 bin）。
 *  资源占用 R2：复用同一块 Uint8Array 与 subarray 视图，每帧零分配。
 *  返回的是共享只读视图：调用方必须立即消费，不得跨帧持有或修改。 */
let spectrumBuffer: Uint8Array | null = null
const EMPTY_SPECTRUM = new Uint8Array(1024)
export function getSpectrum(bins: number): Uint8Array {
  const want = Math.max(0, Math.floor(Number(bins) || 0))
  if (!analyser) return EMPTY_SPECTRUM.subarray(0, Math.min(want, EMPTY_SPECTRUM.length))
  const binCount = analyser.frequencyBinCount
  if (!spectrumBuffer || spectrumBuffer.length !== binCount) spectrumBuffer = new Uint8Array(binCount)
  analyser.getByteFrequencyData(spectrumBuffer)
  return spectrumBuffer.subarray(0, Math.min(want, binCount))
}

/** 应用启动时调用一次（App.vue onMounted） */
export function initAudioEngine(store: PlayerStore): void {
  if (audio) return
  audio = new Audio()
  audio.preload = 'auto'
  audio.crossOrigin = 'anonymous'
  audio.volume = store.muted ? 0 : store.volume
  stemVolumeScale = audio.volume

  audio.addEventListener('loadedmetadata', () => {
    const track = store.currentTrack
    if (track && track.durationMs <= 0 && Number.isFinite(audio!.duration) && audio!.duration > 0) {
      track.durationMs = Math.round(audio!.duration * 1000)
    }
  })
  audio.addEventListener('timeupdate', () => {
    store.onTimeUpdate(Math.floor(audio!.currentTime * 1000))
  })
  audio.addEventListener('playing', () => {
    failureStreak = 0
    store.clearPlaybackError()
    resumeAudioContext()
    syncStemTracksNow()
  })
  // 双轨跟随主元素：暂停/seek/变速立刻对齐，不等定时器（背景残留声）
  for (const ev of ['pause', 'seeking', 'seeked', 'ratechange'] as const) {
    audio.addEventListener(ev, syncStemTracksNow)
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) { resumeAudioContext(); syncStemTracksNow() }
  })
  audio.addEventListener('ended', () => {
    if (store.repeatMode === 'one' && store.currentTrack) {
      // 单曲循环：ended 后元素处于 paused，只 seek 回 0 不会续播（手机端
      // 早已显式 play()，桌面此前只靠 store seek、界面显示播放中却无声）。
      store.next(false)
      try { audio!.currentTime = 0 } catch { /* 元数据未就绪 */ }
      resumeAudioContext()
      void audio!.play().catch(() => {
        store.isPlaying = false
        store.setPlaybackError('单曲循环续播失败，请点击播放按钮')
      })
      syncStemTracksNow()
      return
    }
    store.next(false)
  })
  audio.addEventListener('error', () => {
    stopAudio()
    handleUnplayable(store, '媒体加载失败（直链过期或网络中断）')
  })

  // 起播（换源后自动播放；isPlaying 恢复时续播）
  watch(
    () => store.currentTrack?.id ?? null,
    (id) => {
      if (id) void loadAndPlay(store)
    },
  )
  watch(
    () => store.isPlaying,
    (playing) => {
      void syncPlayState(store, playing)
    },
  )
  watch(
    () => [store.volume, store.muted],
    () => {
      if (audio) audio.volume = store.muted ? 0 : store.volume
      stemVolumeScale = store.muted ? 0 : store.volume
      applySeparationGains() // 双轨增益同步音量/静音
    },
  )
  watch(
    () => store.seekToken,
    () => {
      if (audio && store.currentTrack) {
        audio.currentTime = store.positionMs / 1000
        // seek 落在 ended 状态（如单曲循环回曲首）时元素仍 paused，显式续播
        if (audio.ended && store.isPlaying) {
          resumeAudioContext()
          void audio.play().catch(() => undefined)
        }
        syncStemTracksNow()
      }
    },
  )
  // 同曲重载（队列只有一首时跳歌绕回自身 / 重复点同一首）：id 不变，
  // 换源 watch 不触发，靠 reloadToken 强制重新解析起播
  watch(
    () => store.reloadToken,
    () => {
      if (store.currentTrack) void loadAndPlay(store)
    },
  )
}

/** 换源起播：解析（不持久缓存，直链有时效）→ 设置 src → play */
async function loadAndPlay(store: PlayerStore): Promise<void> {
  const track = store.currentTrack
  const a = audio
  if (!track || !a) return

  // 切歌先掐掉上一首：解析是异步的（几百毫秒到数秒），
  // 不先停会出现在“新歌已选中、旧歌还在响”的错位。
  stopAudio()

  // 直连地址（http/blob）直接用；本地曲 audioUrl 是文件路径，必须走
  // resolveAudio 换代理 /local 通道（file:// 会被 CSP 与跨域 Analyser 挡）
  let src: string | null =
    track.audioUrl && /^(https?|blob):/.test(track.audioUrl) ? track.audioUrl : null
  if (!src) {
    const resolved = await window.api.resolveAudio(track.id)
    // 解析期间用户已切歌：丢弃本次结果
    if (store.currentTrack?.id !== track.id) return
    if (resolved.status === 'ok') {
      src = resolved.url
    } else {
      // 解析不出直链（VIP / 无版权）：停住当前曲目并明确报错，
      // 不静默跳下一首——否则用户以为在放这首，实际已经在放别的歌。
      stopAudio()
      store.isPlaying = false
      store.setPlaybackError(`无法播放《${track.title}》：${resolved.message}`)
      return
    }
  }

  a.src = src
  lastLoadedTrackId = track.id
  ensureAnalyser()
  if (store.isPlaying) {
    try {
      await a.play()
    } catch {
      // 自动播放被拦（罕见）：不熔断，等用户手动点播放
      store.setPlaybackError('自动播放被系统拦截，请点击播放按钮')
    }
  }
}

/** 停止并卸载当前音频（切歌 / 解析失败 / 媒体错误时调用，避免上一首继续出声） */
function stopAudio(): void {
  clearStemTracks()
  const a = audio
  if (!a) return
  try {
    a.pause()
    a.removeAttribute('src')
    a.load()
  } catch {
    // 忽略：媒体元素已处于不可操作状态
  }
  lastLoadedTrackId = null
}

/** 播放/暂停状态同步（同一曲目下 togglePlay 不换源） */
async function syncPlayState(store: PlayerStore, playing: boolean): Promise<void> {
  const a = audio
  if (!a) return
  if (playing) {
    const track = store.currentTrack
    if (!track) return
    if (lastLoadedTrackId !== track.id) {
      await loadAndPlay(store)
    } else if (a.paused) {
      resumeAudioContext()
      try {
        await a.play()
      } catch {
        store.setPlaybackError('播放失败，请重试')
      }
    }
  } else if (!a.paused) {
    a.pause()
  }
}

/**
 * 不可播放处理：连续失败 < 5 → 提示 + 自动跳下一首；≥ 5 → 熔断停播。
 * 适用于解析失败（VIP 曲目）与媒体错误两类场景。
 */
function handleUnplayable(store: PlayerStore, message: string): void {
  store.setPlaybackError(message)
  failureStreak++
  if (failureStreak >= MAX_CONSECUTIVE_FAILURES) {
    store.setPlaybackError(`${message}——连续 ${MAX_CONSECUTIVE_FAILURES} 首无法播放，已停止自动切歌`)
    store.isPlaying = false
    return
  }
  // 不可播跳歌必须绕过单曲循环：manual 语义强制前进（单曲队列绕回
  // 自身时靠 reloadToken 重载），否则 src 已卸载还停在无声「播放中」，
  // 熔断计数也永远走不到。连续失败上限仍由上面的 failureStreak 守。
  store.next(true)
}

/** WebAudio 链路：audio → MediaElementSource → Analyser → destination（只建一次） */
function ensureAnalyser(): void {
  if (analyser || !audio) return
  try {
    const Ctx: typeof AudioContext =
      window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    audioCtx = new Ctx()
    audioCtx.addEventListener?.('statechange', () => {
      if (audio && !audio.paused) resumeAudioContext()
    })
    sourceNode = audioCtx.createMediaElementSource(audio)
    analyser = audioCtx.createAnalyser()
    analyser.fftSize = 2048
    analyser.smoothingTimeConstant = 0.8
    sourceNode.connect(analyser)
    buildChannelSeparation()
    analyser.connect(originalGain!)
    originalGain!.connect(audioCtx.destination)
    void audioCtx.resume()
  } catch {
    // WebAudio 不可用时静默降级：音频照常播放，仅可视化不可用
    analyser = null
  }
}
