import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import DesktopLyrics from './components/DesktopLyrics.vue'
import './styles/global.css'
import './styles/perf.css'

// 桌面歌词小窗与主窗共用同一构建产物，靠 hash 区分挂载根组件
const isDesktopLyrics = window.location.hash.includes('desktop-lyrics')
if (isDesktopLyrics) {
  document.body.style.background = 'transparent'
  createApp(DesktopLyrics).mount('#app')
} else {
  createApp(App).use(createPinia()).mount('#app')
}
