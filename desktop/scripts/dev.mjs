/**
 * 开发启动脚本：起 Vite dev server → 等端口就绪 → 带 VITE_DEV_SERVER_URL 启动 Electron。
 * 不依赖 concurrently/wait-on，纯 node:child_process + node:net 实现，跨平台可用。
 */
import { spawn } from 'node:child_process'
import net from 'node:net'

const VITE_PORT = 5173
const NPM = process.platform === 'win32' ? 'npm.cmd' : 'npm'

/** 轮询等待端口可连接 */
function waitPort(port, timeoutMs) {
  const startedAt = Date.now()
  return new Promise((resolve, reject) => {
    const tryOnce = () => {
      const sock = net.connect(port, '127.0.0.1')
      sock.once('connect', () => {
        sock.destroy()
        resolve()
      })
      sock.once('error', () => {
        sock.destroy()
        if (Date.now() - startedAt > timeoutMs) {
          reject(new Error(`Vite dev server 未在 ${timeoutMs}ms 内就绪（端口 ${port}）`))
        } else {
          setTimeout(tryOnce, 300)
        }
      })
    }
    tryOnce()
  })
}

const children = []

function shutdown(exitCode) {
  for (const child of children) {
    if (!child.killed) child.kill()
  }
  process.exit(exitCode)
}

process.on('SIGINT', () => shutdown(0))

const vite = spawn(NPM, ['run', 'dev:vite'], { stdio: 'inherit' })
children.push(vite)

try {
  await waitPort(VITE_PORT, 20000)
} catch (err) {
  console.error(String(err && err.message ? err.message : err))
  shutdown(1)
}

const electron = spawn(NPM, ['run', 'dev:electron'], {
  stdio: 'inherit',
  env: {
    ...process.env,
    VITE_DEV_SERVER_URL: `http://127.0.0.1:${VITE_PORT}`,
  },
})
children.push(electron)

// Electron 退出（窗口全关）→ 结束整个 dev 会话
electron.on('exit', (code) => {
  shutdown(code ?? 0)
})
