/**
 * 分离推理 Worker：MDX-Net 全部块循环、FFT/ISTFT 和 ONNX run 都在本文件里跑，
 * 渲染主线程只负责解码、播放与 UI。worker 被终止即取消推理，不留结果。
 */
import { separateWithMdx } from './mdx'

interface SeparateRequest {
  type: 'separate'
  id: number
  modelUrl: string
  left: Float32Array
  right: Float32Array
}

type WorkerLike = {
  addEventListener(
    type: 'message',
    listener: (event: MessageEvent<SeparateRequest>) => void,
    options?: { once?: boolean },
  ): void
  postMessage(message: unknown, transfer?: Transferable[]): void
}

const worker = self as unknown as WorkerLike

worker.addEventListener('message', (event) => {
  const req = event.data
  if (req?.type !== 'separate') return
  void (async () => {
    try {
      const result = await separateWithMdx(req.modelUrl, req.left, req.right, (ratio) => {
        worker.postMessage({ type: 'progress', id: req.id, ratio })
      })
      const vocalsL = result.vocals[0]
      const vocalsR = result.vocals[1]
      const instL = result.instrumental[0]
      const instR = result.instrumental[1]
      worker.postMessage(
        {
          type: 'done',
          id: req.id,
          vocals: [vocalsL, vocalsR],
          instrumental: [instL, instR],
          sampleRate: result.sampleRate,
        },
        [vocalsL.buffer, vocalsR.buffer, instL.buffer, instR.buffer],
      )
    } catch (err) {
      worker.postMessage({
        type: 'error',
        id: req.id,
        message: err instanceof Error ? err.message : String(err),
      })
    }
  })()
})