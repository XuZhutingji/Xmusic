/**
 * 渲染主线程与分离推理 Worker 的唯一通道：
 * - 主线程只发请求/收进度，不等长任务期间不卡 UI；
 * - cancel() 终止 worker，一次只保留一个活动推理；
 * - 切歌/恢复原曲/组件卸载都会调用 cancel，旧结果不可能回写 UI。
 */

export interface SeparationWorkerResult {
  vocals: [Float32Array, Float32Array]
  instrumental: [Float32Array, Float32Array]
  sampleRate: number
}

export class SeparationWorkerError extends Error {
  readonly cancelled: boolean
  constructor(message: string, cancelled = false) {
    super(message)
    this.name = 'SeparationWorkerError'
    this.cancelled = cancelled
  }
}

export class SeparationWorkerClient {
  private worker: Worker | null = null
  private nextId = 1
  private readonly pending = new Map<
    number,
    {
      resolve: (result: SeparationWorkerResult) => void
      reject: (err: Error) => void
      onProgress: (ratio: number) => void
    }
  >()

  private ensureWorker(): Worker {
    if (this.worker) return this.worker
    const worker = new Worker(new URL('./separationWorker.ts', import.meta.url), { type: 'module' })
    worker.addEventListener('message', (event: MessageEvent) => {
      const data = event.data as
        | { type: 'progress'; id: number; ratio: number }
        | { type: 'done'; id: number; vocals: [Float32Array, Float32Array]; instrumental: [Float32Array, Float32Array]; sampleRate: number }
        | { type: 'error'; id: number; message: string }
      const task = this.pending.get(data?.id)
      if (!task) return
      if (data.type === 'progress') {
        task.onProgress(data.ratio)
        return
      }
      this.pending.delete(data.id)
      if (data.type === 'done') {
        task.resolve({ vocals: data.vocals, instrumental: data.instrumental, sampleRate: data.sampleRate })
      } else {
        task.reject(new Error(data.message))
      }
    })
    worker.addEventListener('error', () => {
      const tasks = [...this.pending.values()]
      this.pending.clear()
      this.worker = null
      for (const task of tasks) task.reject(new Error('分离推理 Worker 崩溃'))
    })
    this.worker = worker
    return worker
  }

  separate(
    modelUrl: string,
    left: Float32Array,
    right: Float32Array,
    onProgress: (ratio: number) => void,
  ): Promise<SeparationWorkerResult> {
    if (this.pending.size > 0) {
      return Promise.reject(new SeparationWorkerError('已有一个分离任务在运行', false))
    }
    const worker = this.ensureWorker()
    const id = this.nextId++
    return new Promise<SeparationWorkerResult>((resolve, reject) => {
      this.pending.set(id, { resolve, reject, onProgress })
      // PCM 只发一次；worker 独占数据，不再回传源 PCM
      worker.postMessage({ type: 'separate', id, modelUrl, left, right }, [left.buffer, right.buffer])
    })
  }

  /** 终止 worker 并让所有等待者按取消失败；下一次 separate 会重新建 worker */
  cancel(): void {
    if (!this.worker) return
    const tasks = [...this.pending.values()]
    this.pending.clear()
    this.worker.terminate()
    this.worker = null
    for (const task of tasks) task.reject(new SeparationWorkerError('分离已取消', true))
  }

  dispose(): void {
    this.cancel()
  }
}