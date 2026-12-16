/**
 * 窗口活动状态（3.14 资源占用优化，clean-room）：
 * - hidden：页面隐藏/最小化/被完全遮挡（Chromium visibilitychange 原生触发）
 * - focused：窗口失焦（blur/focus）
 * 供频谱与背景动画消费：隐藏即停帧，失焦降帧；窗口回来自动恢复。
 * 模块级单例：首个 import 即安装监听，全局共享同一份状态，不重复挂监听。
 */
import { ref, type Ref } from 'vue'

const hiddenRef = ref(false)
const focusedRef = ref(true)

function sync(): void {
  hiddenRef.value = document.hidden
  focusedRef.value = document.hasFocus()
}

let installed = false
function install(): void {
  if (installed) return
  installed = true
  sync()
  document.addEventListener('visibilitychange', sync)
  window.addEventListener('blur', sync)
  window.addEventListener('focus', sync)
}

install()

/** 只读约定（勿直接赋值）：windowActivity.hidden.value / windowActivity.focused.value */
export const windowActivity: { hidden: Ref<boolean>; focused: Ref<boolean> } = {
  hidden: hiddenRef,
  focused: focusedRef,
}
