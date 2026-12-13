import { createApp } from 'vue'
import { Capacitor } from '@capacitor/core'
import App from './App.vue'
import './style.css'
import './perf.css'

/* 安卓性能降级标记（style.css 的 html.is-android 覆盖层）：
   原生安卓 WebView 或安卓浏览器都算，挂载前打标避免首帧先上重特效再撤。 */
if (Capacitor.getPlatform() === 'android' || /Android/i.test(navigator.userAgent)) {
  document.documentElement.classList.add('is-android')
}

createApp(App).mount('#app')
