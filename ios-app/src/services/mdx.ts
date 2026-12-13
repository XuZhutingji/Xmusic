/**
 * UVR-MDX-NET-Voc_FT 本地推理（渲染进程 ONNX Runtime Web）。
 * 模型：UVR 团队（Anjok07/aufr33）训练，MDX-Net 架构（KUIELab），
 * UVR 官方声明其模型可按 MIT 使用、须署名 UVR 及开发者。
 * 参数（UVR model_data）：n_fft=7680, hop=1024, dim_f=3072, chunk=256 帧,
 * compensate=1.021。输入张量 [1,4,3072,256]（L实,R实,L虚,R虚），输出人声谱；
 * 伴奏 = 原曲 - 人声。分块重叠交叉淡化拼接，进度回调。
 * 效果说明：模型分离远好于声道法，但仍可能有残留/伪影；CPU WASM 较慢，
 * WebGPU（RTX 3060）可用时自动优先。
 */

const N_FFT = 7680
const HOP = 1024
const DIM_F = 3072
const CHUNK_FRAMES = 256
const COMPENSATE = 1.021
const SAMPLE_RATE = 44100

/** 让出主线程一拍：STFT/iSTFT/归一化都是长同步循环，不分片会卡死 UI/动画 */
const yieldToUi = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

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

/** 单声道 STFT：返回 [DIM_F][frames] 实/虚（截断高频）。每 16 帧 yield 一次防卡死 */
async function stft(samples: Float32Array, frames: number): Promise<{ re: Float32Array; im: Float32Array }> {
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
    if ((f + 1) % 16 === 0 && f + 1 < frames) await yieldToUi()
  }
  return { re, im }
}

/** iSTFT：谱 [DIM_F][frames] → 时域（高频补零，重叠相加归一化）。每 16 帧 yield 一次防卡死 */
async function istft(re: Float32Array, im: Float32Array, frames: number, outLength: number): Promise<Float32Array> {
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
    if ((f + 1) % 16 === 0 && f + 1 < frames) await yieldToUi()
  }
  const result = new Float32Array(outLength)
  for (let i = 0; i < outLength; i++) {
    const idx = i + N_FFT / 2
    result[i] = norm[idx]! > 1e-8 ? out[idx]! / norm[idx]! : 0
    if ((i + 1) % 65536 === 0 && i + 1 < outLength) await yieldToUi()
  }
  return result
}

export interface SeparationResult {
  vocals: [Float32Array, Float32Array]
  instrumental: [Float32Array, Float32Array]
  sampleRate: number
}

/**
 * 对整首歌做 MDX 分离。left/right 为 44100Hz 立体声 PCM。
 * onProgress 0..1。ort 动态导入，避免首屏体积。
 */
export async function separateWithMdx(
  modelUrl: string,
  left: Float32Array,
  right: Float32Array,
  onProgress: (ratio: number) => void,
): Promise<SeparationResult> {
  const ort = await import('onnxruntime-web/webgpu')
  const wasmUrl = (await import('../assets/ort/ort-wasm-simd-threaded.jsep.wasm?url')).default
  const mjsUrl = (await import('../assets/ort/ort-wasm-simd-threaded.jsep.mjs?url')).default
  ort.env.wasm.wasmPaths = { wasm: wasmUrl, mjs: mjsUrl }
  ort.env.wasm.numThreads = typeof SharedArrayBuffer !== 'undefined' ? Math.min(4, navigator.hardwareConcurrency || 2) : 1
  const providers: string[] = []
  if ('gpu' in navigator) providers.push('webgpu')
  providers.push('wasm')
  const session = await ort.InferenceSession.create(modelUrl, {
    executionProviders: providers as never,
    graphOptimizationLevel: 'all',
  })
  const total = left.length
  const chunkSamples = CHUNK_FRAMES * HOP
  // 重叠越密拼接越干净：WebGPU 可用时步长 1/4 块（4 路重叠），
  // 纯 WASM 时 1/2 块保速度。边缘伪影靠重叠交叉淡化压掉。
  const step = Math.floor(chunkSamples / 2) // 手机 WASM 推理慢，1/2 块重叠保速度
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
    const segL = new Float32Array(chunkSamples)
    const segR = new Float32Array(chunkSamples)
    const len = Math.min(chunkSamples, total - start)
    segL.set(left.subarray(start, start + len))
    segR.set(right.subarray(start, start + len))
    const specL = await stft(segL, CHUNK_FRAMES)
    const specR = await stft(segR, CHUNK_FRAMES)
    const input = new Float32Array(4 * DIM_F * CHUNK_FRAMES)
    input.set(specL.re, 0)
    input.set(specR.re, DIM_F * CHUNK_FRAMES)
    input.set(specL.im, 2 * DIM_F * CHUNK_FRAMES)
    input.set(specR.im, 3 * DIM_F * CHUNK_FRAMES)
    const tensor = new ort.Tensor('float32', input, [1, 4, DIM_F, CHUNK_FRAMES])
    const output = await session.run({ [inputName]: tensor })
    const out = output[session.outputNames[0]!]!.data as Float32Array
    const plane = DIM_F * CHUNK_FRAMES
    const vL = await istft(out.subarray(0, plane), out.subarray(2 * plane, 3 * plane), CHUNK_FRAMES, chunkSamples)
    const vR = await istft(out.subarray(plane, 2 * plane), out.subarray(3 * plane, 4 * plane), CHUNK_FRAMES, chunkSamples)
    for (let i = 0; i < len; i++) {
      const pos = start + i
      // 块边缘三角窗交叉淡化
      const edge = Math.min(i, len - i, step) / step
      const w = Math.min(1, edge + 0.001)
      vocalsL[pos]! += vL[i]! * COMPENSATE * w
      vocalsR[pos]! += vR[i]! * COMPENSATE * w
      weights[pos]! += w
      if ((i + 1) % 65536 === 0 && i + 1 < len) await yieldToUi()
    }
    done++
    onProgress(Math.min(1, done / Math.max(1, chunks)))
    if (start + step >= total) break
    // 让 UI 喘口气
    await yieldToUi()
  }
  const instL = new Float32Array(total)
  const instR = new Float32Array(total)
  // 整首归一化：数百万采样点的同步循环，分片 yield 防收尾时卡死
  for (let i = 0; i < total; i++) {
    const w = weights[i]! > 0 ? weights[i]! : 1
    vocalsL[i]! /= w
    vocalsR[i]! /= w
    instL[i] = left[i]! - vocalsL[i]!
    instR[i] = right[i]! - vocalsR[i]!
    if ((i + 1) % 262144 === 0 && i + 1 < total) await yieldToUi()
  }
  await session.release()
  return { vocals: [vocalsL, vocalsR], instrumental: [instL, instR], sampleRate: SAMPLE_RATE }
}

const IS_LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1

/**
 * 立体声 Float32 → 16bit WAV ArrayBuffer（缓存/播放用）。
 * 同步 API（调用方直接取返回值），无法分片 yield——改 async 会破 API；
 * 改用 Int16Array 视图直写替代逐采样 DataView.setInt16，整首编码快数倍，
 * 输出字节与旧版一致（小端平台；iOS/安卓/桌面均为小端，大端走旧路径兜底）。
 */
export function encodeWav(left: Float32Array, right: Float32Array, sampleRate = SAMPLE_RATE): ArrayBuffer {
  const n = left.length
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

/* ---------- 模型下载/缓存（手机端：IndexedDB 存模型与双轨） ---------- */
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
/** 模型 Blob URL：IDB 有就直接用，没有就下载（进度回调）+SHA 校验后存 IDB */
export async function ensureModelUrl(onProgress: (received: number, total: number) => void): Promise<string> {
  try {
    const cached = await idbGet('model') as ArrayBuffer | undefined
    if (cached && cached.byteLength === SEP_MODEL.sizeBytes) {
      return URL.createObjectURL(new Blob([cached], { type: 'application/octet-stream' }))
    }
  } catch { /* 继续下载 */ }
  const res = await fetch(SEP_MODEL.url)
  if (!res.ok || !res.body) throw new Error(`模型下载失败 HTTP ${res.status}`)
  const total = Number(res.headers.get('content-length') ?? SEP_MODEL.sizeBytes)
  const chunks: Uint8Array[] = []; let received = 0
  const reader = res.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value); received += value.length; onProgress(received, total)
  }
  const buf = new Uint8Array(received); let off = 0
  for (const c of chunks) { buf.set(c, off); off += c.length }
  const digest = await crypto.subtle.digest('SHA-256', buf)
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
  if (hex !== SEP_MODEL.sha256) throw new Error('模型校验失败，请重试')
  try { await idbPut('model', buf.buffer) } catch { /* 存不下就每次下载 */ }
  return URL.createObjectURL(new Blob([buf.buffer], { type: 'application/octet-stream' }))
}
