/**
 * UVR-MDX-NET-Voc_FT 本地推理（渲染进程 ONNX Runtime Web）。
 * 模型：UVR 团队（Anjok07/aufr33）训练，MDX-Net 架构（KUIELab），
 * UVR 官方声明其模型可按 MIT 使用、须署名 UVR 及开发者。
 * 参数（UVR model_data）：n_fft=7680, hop=1024, dim_f=3072, chunk=256 帧,
 * compensate=1.021。输入张量 [1,4,3072,256]（L实,R实,L虚,R虚），输出人声谱；
 * 伴奏 = 原曲 - 人声。分块重叠交叉淡化拼接，进度回调。
 * 效果说明：模型分离远好于声道法，但仍可能有残留/伪影；CPU WASM 较慢，
 * WebGPU 可用时自动优先；模型随 App 出厂自带，用户侧不下载。
 */

const N_FFT = 7680
const HOP = 1024
const DIM_F = 3072
const CHUNK_FRAMES = 256
const COMPENSATE = 1.021
const SAMPLE_RATE = 44100

/** 让出主线程一拍：STFT/iSTFT/归一化都是长同步循环，不分片会卡死 UI/动画 */
const yieldToUi = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

/** 分离取消：AbortSignal 贯穿下载/STFT/推理块间/iSTFT/编码，取消后干净退出 */
export function separationAbortError(): Error {
  const e = new Error('已取消分离')
  e.name = 'AbortError'
  return e
}
export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw separationAbortError()
}
export function isAbortError(e: unknown): boolean {
  return e instanceof Error && e.name === 'AbortError'
}

/**
 * 按时间片让出主线程：同步循环每跑满约 12ms 就 yield 一拍，
 * 返回/关闭按钮的点击能在下一拍被处理，不再被分离堵住（歌照常放）。
 * 调用方在内层循环里隔几步调一次即可，开销可忽略。
 */
let lastYieldAt = 0
async function maybeYield(signal?: AbortSignal): Promise<void> {
  throwIfAborted(signal)
  const now = performance.now()
  if (now - lastYieldAt >= 12) {
    await yieldToUi()
    lastYieldAt = performance.now()
    throwIfAborted(signal)
  }
}

/* ---------- Bluestein FFT（任意长度，7680=2^9×15） ---------- */
function fftPow2(re: Float64Array, im: Float64Array, invert: boolean): void {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      ;[re[i], re[j]] = [re[j]!, re[i]!]
      ;[im[i], im[j]] = [im[j]!, im[i]!]
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((invert ? 2 : -2) * Math.PI) / len
    const wr = Math.cos(ang)
    const wi = Math.sin(ang)
    for (let i = 0; i < n; i += len) {
      let cwr = 1
      let cwi = 0
      for (let j = 0; j < len / 2; j++) {
        const ur = re[i + j]!
        const ui = im[i + j]!
        const vr = re[i + j + len / 2]! * cwr - im[i + j + len / 2]! * cwi
        const vi = re[i + j + len / 2]! * cwi + im[i + j + len / 2]! * cwr
        re[i + j] = ur + vr
        im[i + j] = ui + vi
        re[i + j + len / 2] = ur - vr
        im[i + j + len / 2] = ui - vi
        const nwr = cwr * wr - cwi * wi
        cwi = cwr * wi + cwi * wr
        cwr = nwr
      }
    }
  }
  if (invert) {
    for (let i = 0; i < n; i++) {
      re[i]! /= n
      im[i]! /= n
    }
  }
}

class Bluestein {
  private readonly m: number
  private readonly chirpRe: Float64Array
  private readonly chirpIm: Float64Array
  private readonly bRe: Float64Array
  private readonly bIm: Float64Array
  constructor(private readonly n: number) {
    this.m = 1
    while (this.m < 2 * n - 1) this.m <<= 1
    this.chirpRe = new Float64Array(n)
    this.chirpIm = new Float64Array(n)
    const bRe = new Float64Array(this.m)
    const bIm = new Float64Array(this.m)
    for (let i = 0; i < n; i++) {
      const angle = (Math.PI * ((i * i) % (2 * n))) / n
      this.chirpRe[i] = Math.cos(angle)
      this.chirpIm[i] = -Math.sin(angle)
      bRe[i] = Math.cos(angle)
      bIm[i] = Math.sin(angle)
      if (i > 0) {
        bRe[this.m - i] = bRe[i]!
        bIm[this.m - i] = bIm[i]!
      }
    }
    fftPow2(bRe, bIm, false)
    this.bRe = bRe
    this.bIm = bIm
  }
  transform(reIn: Float64Array, imIn: Float64Array, invert: boolean): [Float64Array, Float64Array] {
    const n = this.n
    if (invert) {
      const [r, i] = this.transform(reIn, imIn.map((v) => -v), false)
      return [r.map((v) => v / n), i.map((v) => -v / n)]
    }
    const aRe = new Float64Array(this.m)
    const aIm = new Float64Array(this.m)
    for (let i = 0; i < n; i++) {
      aRe[i] = reIn[i]! * this.chirpRe[i]! - imIn[i]! * this.chirpIm[i]!
      aIm[i] = reIn[i]! * this.chirpIm[i]! + imIn[i]! * this.chirpRe[i]!
    }
    fftPow2(aRe, aIm, false)
    for (let i = 0; i < this.m; i++) {
      const r = aRe[i]! * this.bRe[i]! - aIm[i]! * this.bIm[i]!
      aIm[i] = aRe[i]! * this.bIm[i]! + aIm[i]! * this.bRe[i]!
      aRe[i] = r
    }
    fftPow2(aRe, aIm, true)
    const outRe = new Float64Array(n)
    const outIm = new Float64Array(n)
    for (let i = 0; i < n; i++) {
      outRe[i] = aRe[i]! * this.chirpRe[i]! - aIm[i]! * this.chirpIm[i]!
      outIm[i] = aRe[i]! * this.chirpIm[i]! + aIm[i]! * this.chirpRe[i]!
    }
    return [outRe, outIm]
  }
}

const bluestein = new Bluestein(N_FFT)
const WINDOW = new Float64Array(N_FFT)
for (let i = 0; i < N_FFT; i++) WINDOW[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N_FFT)

/** 单声道 STFT：返回 [DIM_F][frames] 实/虚（截断高频）。按时间片 yield 防卡死 */
async function stft(samples: Float32Array, frames: number, signal?: AbortSignal): Promise<{ re: Float32Array; im: Float32Array }> {
  const re = new Float32Array(DIM_F * frames)
  const im = new Float32Array(DIM_F * frames)
  const frameRe = new Float64Array(N_FFT)
  const frameIm = new Float64Array(N_FFT)
  for (let f = 0; f < frames; f++) {
    const start = f * HOP - N_FFT / 2
    for (let i = 0; i < N_FFT; i++) {
      const idx = start + i
      const v = idx >= 0 && idx < samples.length ? samples[idx]! : 0
      frameRe[i] = v * WINDOW[i]!
      frameIm[i] = 0
    }
    const [fr, fi] = bluestein.transform(frameRe, frameIm, false)
    for (let k = 0; k < DIM_F; k++) {
      re[k * frames + f] = fr[k]!
      im[k * frames + f] = fi[k]!
    }
    if ((f + 1) % 4 === 0 && f + 1 < frames) await maybeYield(signal)
  }
  return { re, im }
}

/** iSTFT：谱 [DIM_F][frames] → 时域（高频补零，重叠相加归一化）。按时间片 yield 防卡死 */
async function istft(re: Float32Array, im: Float32Array, frames: number, outLength: number, signal?: AbortSignal): Promise<Float32Array> {
  const out = new Float32Array(outLength + N_FFT)
  const norm = new Float32Array(outLength + N_FFT)
  const specRe = new Float64Array(N_FFT)
  const specIm = new Float64Array(N_FFT)
  for (let f = 0; f < frames; f++) {
    specRe.fill(0)
    specIm.fill(0)
    for (let k = 0; k < DIM_F; k++) {
      specRe[k] = re[k * frames + f]!
      specIm[k] = im[k * frames + f]!
      if (k > 0 && k < N_FFT / 2) {
        specRe[N_FFT - k] = specRe[k]!
        specIm[N_FFT - k] = -specIm[k]!
      }
    }
    const [tr] = bluestein.transform(specRe, specIm, true)
    const start = f * HOP - N_FFT / 2 + N_FFT / 2
    for (let i = 0; i < N_FFT; i++) {
      const idx = start - N_FFT / 2 + i + N_FFT / 2
      if (idx < 0 || idx >= out.length) continue
      out[idx]! += tr[i]! * WINDOW[i]!
      norm[idx]! += WINDOW[i]! * WINDOW[i]!
    }
    if ((f + 1) % 4 === 0 && f + 1 < frames) await maybeYield(signal)
  }
  const result = new Float32Array(outLength)
  for (let i = 0; i < outLength; i++) {
    const idx = i + N_FFT / 2
    result[i] = norm[idx]! > 1e-8 ? out[idx]! / norm[idx]! : 0
    if ((i + 1) % 16384 === 0 && i + 1 < outLength) await maybeYield(signal)
  }
  return result
}

export interface SeparationResult {
  vocals: [Float32Array, Float32Array]
  instrumental: [Float32Array, Float32Array]
  sampleRate: number
}

export interface SeparateOptions {
  /** 取消信号：块与块之间、STFT/iSTFT 时间片内检查，取消后释放 session 干净退出 */
  signal?: AbortSignal
  /**
   * 自带模型载入失败时的兜底（旧版下载+IDB 缓存路径）。
   * 正常出厂包模型随 App 自带、永不触发；仅包内资源损坏/缺失时才下载。
   */
  fallbackModelUrl?: () => Promise<string>
}

/**
 * 对整首歌做 MDX 分离。left/right 为 44100Hz 立体声 PCM。
 * onProgress 0..1。ort 动态导入，避免首屏体积。
 * 不阻塞 UI：无 WebGPU 时推理走 ORT proxy Worker（主线程只做分片
 * STFT/iSTFT 且按 12ms 时间片 yield）；proxy 起不来自动退回主线程
 * 推理（仍可取消、面板可关，只是块内会顿）。返回/关闭面板不等待本函数。
 */
export async function separateWithMdx(
  modelUrl: string,
  left: Float32Array,
  right: Float32Array,
  onProgress: (ratio: number) => void,
  opts: SeparateOptions = {},
): Promise<SeparationResult> {
  const { signal } = opts
  throwIfAborted(signal)
  const ort = await import('onnxruntime-web/webgpu')
  const wasmUrl = (await import('../assets/ort/ort-wasm-simd-threaded.jsep.wasm?url')).default
  const mjsUrl = (await import('../assets/ort/ort-wasm-simd-threaded.jsep.mjs?url')).default
  ort.env.wasm.wasmPaths = { wasm: wasmUrl, mjs: mjsUrl }
  ort.env.wasm.numThreads = typeof SharedArrayBuffer !== 'undefined' ? Math.min(4, navigator.hardwareConcurrency || 2) : 1
  // 不能只看 navigator.gpu 存在：不少 WebView 暴露了 gpu 却拿不到 adapter，
  // 那样会静默退回主线程 wasm 推理、一块堵 UI 数秒（返回卡住的元凶之一）。
  // 真拿到 adapter 才走 WebGPU，否则走 proxy Worker。
  let hasGpu = false
  if ('gpu' in navigator) {
    try {
      hasGpu = Boolean(await (navigator as { gpu: { requestAdapter(): Promise<unknown> } }).gpu.requestAdapter())
    } catch { hasGpu = false }
  }
  throwIfAborted(signal)
  const createSession = async (url: string, proxy: boolean) => {
    ort.env.wasm.proxy = proxy
    const creating = ort.InferenceSession.create(url, {
      // proxy Worker 里没有 WebGPU：走 proxy 时只用 wasm；有 GPU 时主线程
      // 异步调度 GPU 本身不堵 UI，保持 webgpu 优先。
      executionProviders: (proxy || !hasGpu ? ['wasm'] : ['webgpu', 'wasm']) as never,
      graphOptimizationLevel: 'all',
    })
    if (!proxy) return creating
    // proxy Worker 在个别 WebView 里可能既不成功也不报错地挂住：
    // 60 秒没建好就放弃走主线程；只有真超时后迟到的 session 才释放，
    // 已正常建好的绝不能被定时器误杀。
    let settled = false
    let timedOut = false
    creating.then(
      (late) => { settled = true; if (timedOut) void late.release().catch(() => undefined) },
      () => { settled = true },
    )
    return Promise.race([
      creating,
      new Promise<never>((_, reject) => setTimeout(() => {
        if (!settled) { timedOut = true; reject(new Error('proxy worker timeout')) }
      }, 60000)),
    ])
  }
  let session: Awaited<ReturnType<typeof createSession>> | null = null
  let lastError: unknown = null
  // 尝试顺序：自带模型(proxy→主线程) → 兜底下载模型(proxy→主线程)。
  // 任一步成功即用；取消则立即停，不再尝试兜底下载。
  const urls: Array<string | (() => Promise<string>)> = [modelUrl]
  if (opts.fallbackModelUrl) urls.push(opts.fallbackModelUrl)
  outer: for (const candidate of urls) {
    let url: string
    try {
      url = typeof candidate === 'string' ? candidate : await candidate()
    } catch (e) {
      lastError = e
      if (isAbortError(e) || signal?.aborted) throw separationAbortError()
      continue
    }
    for (const proxy of hasGpu ? [false] : [true, false]) {
      throwIfAborted(signal)
      try {
        session = await createSession(url, proxy)
        break outer
      } catch (e) {
        lastError = e
        if (signal?.aborted) throw separationAbortError()
        // proxy 起不来（WKWebView Worker/模块限制等）→ 同模型退主线程再试
      }
    }
  }
  if (!session) {
    throw lastError instanceof Error ? lastError : new Error('分离模型载入失败')
  }
  try {
    const total = left.length
    const chunkSamples = CHUNK_FRAMES * HOP
    // 手机 WASM 推理慢，1/2 块重叠保速度；边缘伪影靠重叠交叉淡化压掉。
    const step = Math.floor(chunkSamples / 2)
    const vocalsL = new Float32Array(total)
    const vocalsR = new Float32Array(total)
    const weights = new Float32Array(total)
    const inputName = session.inputNames[0]!
    let chunks = 0
    for (let start = 0; start < total; start += step) {
      chunks++
      if (start + step >= total && start > 0) break
    }
    let done = 0
    for (let start = 0; start < total; start += step) {
      throwIfAborted(signal)
      const segL = new Float32Array(chunkSamples)
      const segR = new Float32Array(chunkSamples)
      const len = Math.min(chunkSamples, total - start)
      segL.set(left.subarray(start, start + len))
      segR.set(right.subarray(start, start + len))
      const specL = await stft(segL, CHUNK_FRAMES, signal)
      const specR = await stft(segR, CHUNK_FRAMES, signal)
      const input = new Float32Array(4 * DIM_F * CHUNK_FRAMES)
      input.set(specL.re, 0)
      input.set(specR.re, DIM_F * CHUNK_FRAMES)
      input.set(specL.im, 2 * DIM_F * CHUNK_FRAMES)
      input.set(specR.im, 3 * DIM_F * CHUNK_FRAMES)
      const tensor = new ort.Tensor('float32', input, [1, 4, DIM_F, CHUNK_FRAMES])
      // proxy 模式下 run 在 Worker 里跑，主线程可正常响应返回/取消；
      // 取消在当前块 run 结束后、下一块开始前生效（不强杀 Worker）。
      const output = await session.run({ [inputName]: tensor })
      throwIfAborted(signal)
      const out = output[session.outputNames[0]!]!.data as Float32Array
      const plane = DIM_F * CHUNK_FRAMES
      const vL = await istft(out.subarray(0, plane), out.subarray(2 * plane, 3 * plane), CHUNK_FRAMES, chunkSamples, signal)
      const vR = await istft(out.subarray(plane, 2 * plane), out.subarray(3 * plane, 4 * plane), CHUNK_FRAMES, chunkSamples, signal)
      for (let i = 0; i < len; i++) {
        const pos = start + i
        // 块边缘三角窗交叉淡化
        const edge = Math.min(i, len - i, step) / step
        const w = Math.min(1, edge + 0.001)
        vocalsL[pos]! += vL[i]! * COMPENSATE * w
        vocalsR[pos]! += vR[i]! * COMPENSATE * w
        weights[pos]! += w
        if ((i + 1) % 16384 === 0 && i + 1 < len) await maybeYield(signal)
      }
      done++
      onProgress(Math.min(1, done / Math.max(1, chunks)))
      if (start + step >= total) break
      await yieldToUi()
    }
    const instL = new Float32Array(total)
    const instR = new Float32Array(total)
    // 整首归一化：数百万采样点的同步循环，按时间片 yield 防收尾时卡死
    for (let i = 0; i < total; i++) {
      const w = weights[i]! > 0 ? weights[i]! : 1
      vocalsL[i]! /= w
      vocalsR[i]! /= w
      instL[i] = left[i]! - vocalsL[i]!
      instR[i] = right[i]! - vocalsR[i]!
      if ((i + 1) % 65536 === 0 && i + 1 < total) await maybeYield(signal)
    }
    throwIfAborted(signal)
    return { vocals: [vocalsL, vocalsR], instrumental: [instL, instR], sampleRate: SAMPLE_RATE }
  } finally {
    // 成功/失败/取消都释放：proxy 模式连带回收 Worker，不留后台吃 CPU
    try { await session.release() } catch { /* 已释放 */ }
  }
}

const IS_LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1

/**
 * 立体声 Float32 → 16bit WAV ArrayBuffer（缓存/播放用）。
 * 同步版保留兼容；整首编码请用 encodeWavAsync（分片 yield 不堵 UI）。
 * 改用 Int16Array 视图直写替代逐采样 DataView.setInt16，整首编码快数倍，
 * 输出字节与旧版一致（小端平台；iOS/安卓/桌面均为小端，大端走旧路径兜底）。
 */
function wavBuffer(n: number, sampleRate: number): { buffer: ArrayBuffer; view: DataView } {
  const buffer = new ArrayBuffer(44 + n * 4)
  const view = new DataView(buffer)
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i))
  }
  writeStr(0, 'RIFF')
  view.setUint32(4, 36 + n * 4, true)
  writeStr(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 2, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 4, true)
  view.setUint16(32, 4, true)
  view.setUint16(34, 16, true)
  writeStr(36, 'data')
  view.setUint32(40, n * 4, true)
  return { buffer, view }
}

export function encodeWav(left: Float32Array, right: Float32Array, sampleRate = SAMPLE_RATE): ArrayBuffer {
  const n = left.length
  const { buffer, view } = wavBuffer(n, sampleRate)
  if (IS_LITTLE_ENDIAN) {
    const pcm = new Int16Array(buffer, 44, n * 2)
    for (let i = 0; i < n; i++) {
      pcm[i * 2] = Math.max(-1, Math.min(1, left[i]!)) * 32767
      pcm[i * 2 + 1] = Math.max(-1, Math.min(1, right[i]!)) * 32767
    }
  } else {
    for (let i = 0; i < n; i++) {
      const l = Math.max(-1, Math.min(1, left[i]!))
      const r = Math.max(-1, Math.min(1, right[i]!))
      view.setInt16(44 + i * 4, l * 32767, true)
      view.setInt16(46 + i * 4, r * 32767, true)
    }
  }
  return buffer
}

/**
 * encodeWav 的分片版：整首数百万采样点同步编码会堵住返回按钮一两秒，
 * 这里每 65536 采样点按时间片 yield，可取消。输出与 encodeWav 一致。
 */
export async function encodeWavAsync(
  left: Float32Array,
  right: Float32Array,
  sampleRate = SAMPLE_RATE,
  signal?: AbortSignal,
): Promise<ArrayBuffer> {
  const n = left.length
  const { buffer, view } = wavBuffer(n, sampleRate)
  if (IS_LITTLE_ENDIAN) {
    const pcm = new Int16Array(buffer, 44, n * 2)
    for (let i = 0; i < n; i++) {
      pcm[i * 2] = Math.max(-1, Math.min(1, left[i]!)) * 32767
      pcm[i * 2 + 1] = Math.max(-1, Math.min(1, right[i]!)) * 32767
      if ((i + 1) % 65536 === 0 && i + 1 < n) await maybeYield(signal)
    }
  } else {
    for (let i = 0; i < n; i++) {
      const l = Math.max(-1, Math.min(1, left[i]!))
      const r = Math.max(-1, Math.min(1, right[i]!))
      view.setInt16(44 + i * 4, l * 32767, true)
      view.setInt16(46 + i * 4, r * 32767, true)
      if ((i + 1) % 65536 === 0 && i + 1 < n) await maybeYield(signal)
    }
  }
  throwIfAborted(signal)
  return buffer
}

/* ---------- 模型（出厂自带优先，下载仅兜底）与双轨缓存 ---------- */
// 与 scripts/ensure-assets.cjs 里的模型常量保持一致（构建时随包/校验）。
export const SEP_MODEL = {
  url: 'https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models/UVR-MDX-NET-Voc_FT.onnx',
  sha256: '534b2070fcc7df514b13ef660dc8cbb328679c2374d04354a5c42bb14ecce111',
  sizeBytes: 66762490,
}
function idb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('xmusic-separation', 1)
    req.onupgradeneeded = () => { req.result.createObjectStore('kv') }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}
async function idbGet(key: string): Promise<unknown> {
  const db = await idb()
  return new Promise((resolve, reject) => {
    const r = db.transaction('kv').objectStore('kv').get(key)
    r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error)
  })
}
async function idbPut(key: string, value: unknown): Promise<void> {
  const db = await idb()
  return new Promise((resolve, reject) => {
    const r = db.transaction('kv', 'readwrite').objectStore('kv').put(value, key)
    r.onsuccess = () => resolve(); r.onerror = () => reject(r.error)
  })
}
export async function getCachedStems(trackId: string): Promise<{ vocals: ArrayBuffer; instrumental: ArrayBuffer } | null> {
  try {
    const v = await idbGet('stems:' + trackId) as { vocals: ArrayBuffer; instrumental: ArrayBuffer } | undefined
    return v?.vocals && v?.instrumental ? v : null
  } catch { return null }
}
export async function putCachedStems(trackId: string, vocals: ArrayBuffer, instrumental: ArrayBuffer): Promise<void> {
  try { await idbPut('stems:' + trackId, { vocals, instrumental }) } catch { /* 缓存失败不影响播放 */ }
}
/**
 * 模型 URL：优先 App 自带模型（src/assets/models/，构建时随包，
 * 见 scripts/ensure-assets.cjs）——用户侧零下载、离线可用。
 * onProgress 直接报满。包内资源若损坏，separateWithMdx 会经
 * fallbackModelUrl 走下面的下载兜底。
 */
export async function ensureModelUrl(
  onProgress?: (received: number, total: number) => void,
  signal?: AbortSignal,
): Promise<string> {
  throwIfAborted(signal)
  const bundled = (await import('../assets/models/UVR-MDX-NET-Voc_FT.onnx?url')).default
  throwIfAborted(signal)
  onProgress?.(SEP_MODEL.sizeBytes, SEP_MODEL.sizeBytes)
  return bundled
}

/** 兜底：IDB 有就直接用，没有就下载（进度回调）+SHA 校验后存 IDB。可取消。 */
export async function ensureDownloadedModelUrl(
  onProgress: (received: number, total: number) => void,
  signal?: AbortSignal,
): Promise<string> {
  try {
    const cached = await idbGet('model') as ArrayBuffer | undefined
    if (cached && cached.byteLength === SEP_MODEL.sizeBytes) {
      return URL.createObjectURL(new Blob([cached], { type: 'application/octet-stream' }))
    }
  } catch { /* 继续下载 */ }
  throwIfAborted(signal)
  const res = await fetch(SEP_MODEL.url, { signal })
  if (!res.ok || !res.body) throw new Error(`模型下载失败 HTTP ${res.status}`)
  const total = Number(res.headers.get('content-length') ?? SEP_MODEL.sizeBytes)
  const chunks: Uint8Array[] = []; let received = 0
  const reader = res.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value); received += value.length; onProgress(received, total); throwIfAborted(signal)
  }
  const buf = new Uint8Array(received); let off = 0
  for (const c of chunks) { buf.set(c, off); off += c.length }
  const digest = await crypto.subtle.digest('SHA-256', buf)
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
  if (hex !== SEP_MODEL.sha256) throw new Error('模型校验失败，请重试')
  try { await idbPut('model', buf.buffer) } catch { /* 存不下就每次下载 */ }
  return URL.createObjectURL(new Blob([buf.buffer], { type: 'application/octet-stream' }))
}
