/// <reference types="vite/client" />
import type { PulseApi } from '../shared/ipc'

declare global {
  interface Window {
    /** preload 暴露的主进程能力入口（签名见 src/shared/ipc.ts 的 PulseApi） */
    api: PulseApi
  }
}

export {}
