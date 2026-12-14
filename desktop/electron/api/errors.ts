import type { ImportErrorCode } from '../../src/shared/ipc'

/**
 * 业务层导入错误：携带任务 P0-1 要求的失败分类码，
 * 由网易云/QQ 适配层在语义明确的场景抛出，编排层直接透传给渲染进程。
 */
export class ImportError extends Error {
  constructor(
    message: string,
    public readonly code: ImportErrorCode,
  ) {
    super(message)
    this.name = 'ImportError'
  }
}
