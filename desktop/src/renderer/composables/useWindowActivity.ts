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
/** 外部挂起（如主窗被壁纸样机覆盖）：R4 临时关闭后台节流时 Chromium
 *  可能仍把 document.hidden 报成 false，装饰动画仍需按隐藏停帧。 */
const suspendedRef = ref(false)

function sync(): void {
  hiddenRef.value = document.hidden || suspendedRef.value
  focusedRef.value = document.hasFocus() && !suspendedRef.value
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

/** 主窗被壁纸样机等前台窗覆盖/最小化时由 App 调用；关闭后恢复真实可见性 */
export function setWindowActivitySuspended(on: boolean): void {
  if (suspendedRef.value === on) return
  suspendedRef.value = on
  sync()
}
