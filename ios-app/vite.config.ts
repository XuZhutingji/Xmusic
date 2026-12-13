import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
// 与桌面一致：onnxruntime 走 extern wasm（mdx.ts 用 wasmPaths 指定 jsep），
// 否则会额外打进一份 28MB asyncify wasm，IPA/APK 白白变大。
export default defineConfig({
  plugins: [vue()],
  base: './',
  resolve: { conditions: ['onnxruntime-web-use-extern-wasm'] },
})
