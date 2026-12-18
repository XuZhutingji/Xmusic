/**
 * 人声分离模型管线（桌面端）：
 * 模型 UVR-MDX-NET-Voc_FT.onnx（UVR 团队 Anjok07/aufr33 训练，MDX-Net 架构
 * KUIELab；UVR 官方声明其模型可按 MIT 使用并须署名 UVR 及开发者）。
 * 模型随安装包内置在 resources/models，装完即可用；只有内置文件缺失
 * 或损坏时才回退下载到 userData/models 修复，SHA-256 校验后原子改名。
 * 修复下载支持主进程级取消，断开的响应不会落成半个模型文件。
 * 分离结果 WAV 缓存到 userData/separations/<trackId 哈希>/，重复播放免重算。
 * 推理在渲染层 Web Worker 里用 ONNX Runtime Web（WebGPU 优先，WASM 兜底）
 * 本地完成，主线程不被推理卡住，音频不出本机。
 * Demucs 权重作者声明仅供科研，未采用。
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { unlinkSync } from 'node:fs'
import { join } from 'node:path'

export const SEPARATION_MODEL = {
  fileName: 'UVR-MDX-NET-Voc_FT.onnx',
  url: 'https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models/UVR-MDX-NET-Voc_FT.onnx',
  sha256: '534b2070fcc7df514b13ef660dc8cbb328679c2374d04354a5c42bb14ecce111',
  sizeBytes: 66762490,
  credit: 'Ultimate Vocal Remover (Anjok07, aufr33) · MDX-Net (KUIELab) · MIT with credit',
}

export function separationModelPath(userData: string): string {
  return join(userData, 'models', SEPARATION_MODEL.fileName)
}

export function bundledSeparationModelPath(
  isPackaged: boolean,
  resourcesPath: string,
  appPath: string,
): string {
  return isPackaged
    ? join(resourcesPath, 'models', SEPARATION_MODEL.fileName)
    : join(appPath, 'resources', 'models', SEPARATION_MODEL.fileName)
}

function modelFileReady(path: string): boolean {
  return existsSync(path) && statSync(path).size === SEPARATION_MODEL.sizeBytes
}

export function resolveSeparationModelPath(userData: string, bundledPath: string): string | null {
  if (modelFileReady(bundledPath)) return bundledPath
  const downloadedPath = separationModelPath(userData)
  return modelFileReady(downloadedPath) ? downloadedPath : null
}

export function separationModelStatus(
  userData: string,
  bundledPath: string,
): { ready: boolean; bundled: boolean; downloaded: boolean; sizeBytes: number } {
  const bundled = modelFileReady(bundledPath)
  const downloaded = modelFileReady(separationModelPath(userData))
  return {
    ready: bundled || downloaded,
    bundled,
    // 兼容旧渲染层字段名：现在表示模型已就绪，不再表示运行时下载过。
    downloaded: bundled || downloaded,
    sizeBytes: bundled || downloaded ? SEPARATION_MODEL.sizeBytes : 0,
  }
}

/** 主进程当前模型下载的取消源；同一时刻只允许一个下载，防止并发写坏文件 */
let activeModelDownload: AbortController | null = null

export function cancelSeparationModelDownload(): boolean {
  const active = activeModelDownload
  if (!active) return false
  active.abort()
  return true
}

async function downloadSeparationModel(
  userData: string,
  onProgress: (received: number, total: number) => void,
  signal?: AbortSignal,
): Promise<{ ok: boolean; message: string; path: string }> {
  const target = separationModelPath(userData)
  if (modelFileReady(target)) return { ok: true, message: '模型已就绪', path: target }
  if (activeModelDownload) return { ok: false, message: '模型正在修复下载，请稍候或取消', path: '' }

  const dir = join(userData, 'models')
  mkdirSync(dir, { recursive: true })
  const tmp = `${target}.part`
  const controller = new AbortController()
  activeModelDownload = controller
  if (signal) {
    if (signal.aborted) controller.abort()
    else signal.addEventListener('abort', () => controller.abort(), { once: true })
  }

  try {
    const res = await fetch(SEPARATION_MODEL.url, { signal: controller.signal })
    if (!res.ok || !res.body) return { ok: false, message: `模型修复下载失败：HTTP ${res.status}`, path: '' }
    const total = Number(res.headers.get('content-length') ?? SEPARATION_MODEL.sizeBytes)
    const hash = createHash('sha256')
    let received = 0
    // 流式写 .part：64MB 不再整块占内存；取消后直接丢弃半包
    const stream = res.body.getReader()
    for (;;) {
      const { done, value } = await stream.read()
      if (done) break
      const chunk = Buffer.from(value)
      hash.update(chunk)
      received += chunk.length
      writeFileSync(tmp, chunk, { flag: received === chunk.length ? 'w' : 'a' })
      onProgress(received, total)
    }
    const digest = hash.digest('hex')
    if (digest !== SEPARATION_MODEL.sha256) {
      try { if (existsSync(tmp)) unlinkSync(tmp) } catch { /* 清理失败留给下次覆盖 */ }
      return { ok: false, message: '模型校验失败（SHA-256 不匹配），已丢弃，请重试', path: '' }
    }
    renameSync(tmp, target)
    return { ok: true, message: '模型修复完成', path: target }
  } catch (err) {
    try { if (existsSync(tmp)) unlinkSync(tmp) } catch { /* 清理失败留给下次覆盖 */ }
    if (controller.signal.aborted) return { ok: false, message: '模型修复下载已取消', path: '' }
    return { ok: false, message: `模型修复下载失败：${err instanceof Error ? err.message : String(err)}`, path: '' }
  } finally {
    activeModelDownload = null
  }
}

export async function ensureSeparationModel(
  userData: string,
  bundledPath: string,
  onProgress: (received: number, total: number) => void,
): Promise<{ ok: boolean; message: string; path: string }> {
  const existing = resolveSeparationModelPath(userData, bundledPath)
  if (existing) {
    return {
      ok: true,
      message: existing === bundledPath ? '模型已随安装包就绪' : '模型已就绪',
      path: existing,
    }
  }
  // 正常安装不会走到这里；仅在内置模型被删或损坏时修复。
  return downloadSeparationModel(userData, onProgress)
}

function cacheDir(userData: string, trackId: string): string {
  const key = createHash('sha256').update(trackId).digest('hex').slice(0, 24)
  return join(userData, 'separations', key)
}

export function separationCacheGet(
  userData: string,
  trackId: string,
): { vocals: ArrayBuffer; instrumental: ArrayBuffer } | null {
  const dir = cacheDir(userData, trackId)
  const v = join(dir, 'vocals.wav')
  const i = join(dir, 'instrumental.wav')
  if (!existsSync(v) || !existsSync(i)) return null
  const toAb = (p: string) => {
    const buf = readFileSync(p)
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
  }
  return { vocals: toAb(v), instrumental: toAb(i) }
}

export function separationCachePut(
  userData: string,
  trackId: string,
  vocals: ArrayBuffer,
  instrumental: ArrayBuffer,
): void {
  const dir = cacheDir(userData, trackId)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'vocals.wav'), Buffer.from(vocals))
  writeFileSync(join(dir, 'instrumental.wav'), Buffer.from(instrumental))
}
