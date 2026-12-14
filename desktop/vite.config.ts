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
  build: {
    outDir: 'dist',
    target: 'chrome120',
    emptyOutDir: true,
  },
})
