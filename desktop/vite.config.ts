import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

// Electron 30 ≈ Chromium 124，构建目标取 chrome120 已足够
export default defineConfig({
  base: './',
  plugins: [vue()],
  resolve: { conditions: ['onnxruntime-web-use-extern-wasm'] },
  server: {
    port: 5173,
    strictPort: true,
  },
  // 分离 worker 内有动态 import（onnxruntime），默认 iife 格式不支持
  // code-splitting 构建会直接失败；es 格式与此前 Windows 出包口径一致
  worker: { format: 'es' },
  build: {
    outDir: 'dist',
    target: 'chrome120',
    emptyOutDir: true,
  },
})
