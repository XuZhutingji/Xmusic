import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import DesktopLyrics from './components/DesktopLyrics.vue'
import WallpaperProto from './components/WallpaperProto.vue'
import './styles/global.css'
import './styles/perf.css'

// 桌面歌词小窗 / 壁纸播放器样机窗与主窗共用同一构建产物，靠 hash 区分挂载根组件
const isDesktopLyrics = window.location.hash.includes('desktop-lyrics')
const isWallpaperProto = window.location.hash.includes('wallpaper-proto')
if (isDesktopLyrics) {
  document.body.style.background = 'transparent'
  createApp(DesktopLyrics).mount('#app')
} else if (isWallpaperProto) {
  // 样机窗必须真正透明（global.css 给 body 铺了 --bg-0 实底）
  document.documentElement.style.background = 'transparent'
  document.body.style.background = 'transparent'
  createApp(WallpaperProto).mount('#app')
} else {
  createApp(App).use(createPinia()).mount('#app')
}
