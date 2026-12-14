/**
 * 热替换 app.asar：把最新的 dist / dist-electron 塞进已安装版本的 resources/app.asar。
 *
 * 为什么不直接用 electron-builder 重新打包：
 *   当前网络环境下 electron-builder 需要重新下载 electron 包，会卡在 zip 写入权限上。
 *   这个脚本直接解包已安装的 asar、覆盖前端产物、再打回去，秒级完成。
 *
 * 运行：node scripts/repack-asar.cjs
 * 前提：
 *   1) 已执行 npm run build:renderer 与 npm run build:electron（产出 dist/ 与 dist-electron/）
 *   2) 机器上已安装 PulsePlayer（默认在 %LOCALAPPDATA%\Programs\PulsePlayer）
 *      若装到别处，用环境变量覆盖：PULSE_INSTALL_DIR=D:\Some\Path
 */
const path = require('path')
const fs = require('fs')

const ROOT = path.resolve(__dirname, '..')
const asar = require(path.join(ROOT, 'node_modules', '@electron', 'asar', 'lib', 'asar.js'))

const INSTALL_DIR =
  process.env.PULSE_INSTALL_DIR ||
  path.join(process.env.LOCALAPPDATA, 'Programs', 'PulsePlayer')
const INSTALLED = path.join(INSTALL_DIR, 'resources', 'app.asar')

const CACHE = path.join(ROOT, '.cache')
const WORK = path.join(CACHE, 'asar-work')
const OUT = path.join(CACHE, 'app-new.asar')
const OUT_UNPACKED = OUT + '.unpacked'

function rm(p) {
  fs.rmSync(p, { recursive: true, force: true })
}

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true })
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name)
    const d = path.join(dst, e.name)
    if (e.isDirectory()) copyDir(s, d)
    else fs.copyFileSync(s, d)
  }
}

// —— 前置检查 ——
console.log('项目根  :', ROOT)
console.log('已装版本:', INSTALLED)
if (!fs.existsSync(INSTALLED)) {
  throw new Error(
    '找不到已安装的 app.asar：' + INSTALLED + '\n' +
      '请先安装 PulsePlayer，或用 PULSE_INSTALL_DIR 指向安装目录。'
  )
}
for (const need of ['dist', 'dist-electron']) {
  if (!fs.existsSync(path.join(ROOT, need))) {
    throw new Error('缺少 ' + need + '/，请先跑 npm run build:renderer / build:electron')
  }
}
if (!fs.existsSync(path.join(ROOT, 'node_modules', '@electron', 'asar'))) {
  throw new Error('缺少 @electron/asar，请先 npm install')
}

fs.mkdirSync(CACHE, { recursive: true })
rm(WORK)
rm(OUT)
rm(OUT_UNPACKED)

;(async () => {
  console.log('\n[1/4] 解包已安装的 app.asar …')
  asar.extractAll(INSTALLED, WORK)
  console.log('      顶层:', fs.readdirSync(WORK).join(', '))

  console.log('[2/4] 用最新产物覆盖 dist 与 dist-electron …')
  rm(path.join(WORK, 'dist'))
  rm(path.join(WORK, 'dist-electron'))
  copyDir(path.join(ROOT, 'dist'), path.join(WORK, 'dist'))
  copyDir(path.join(ROOT, 'dist-electron'), path.join(WORK, 'dist-electron'))

  console.log('[3/4] 重新打包（.node 原生模块解包到 .unpacked）…')
  // 注意：这里必须用 '*.node'。'**/*.node' 在 Windows 反斜杠绝对路径下匹配不到文件，
  // 结果是 better-sqlite3.node 被压进 asar 内部，运行时加载失败。
  await asar.createPackageWithOptions(WORK, OUT, { unpack: '*.node' })
  console.log('      产物:', OUT, '=>', Math.round(fs.statSync(OUT).size / 1024 / 1024), 'MB')

  console.log('[4/4] 校验')
  const listing = asar.listPackage(OUT)
  const hasBundle = listing.some((f) => /dist[\\/]assets[\\/]index-.*\.js$/.test(f))
  // 主进程入口在 asar 内的真实路径是 \dist-electron\electron\main.js（tsc 保留了源码层级）
  const hasMain = listing.some((f) => /dist-electron[\\/].*main\.js$/.test(f))
  console.log('      含渲染 bundle :', hasBundle)
  console.log('      含主进程入口   :', hasMain)
  if (fs.existsSync(OUT_UNPACKED)) {
    const nodes = []
    const walk = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name)
        if (e.isDirectory()) walk(p)
        else if (e.name.endsWith('.node')) nodes.push(path.relative(OUT_UNPACKED, p))
      }
    }
    walk(OUT_UNPACKED)
    console.log('      unpacked 原生模块:', nodes.join(', ') || '(无)')
    if (!nodes.length) console.warn('      !! 没有解出 .node，运行时会加载失败')
  } else {
    console.log('      (无 .unpacked 目录)')
  }

  console.log('\n完成。下一步部署（PowerShell）：')
  console.log('  Get-Process PulsePlayer -EA SilentlyContinue | Stop-Process -Force')
  console.log('  Start-Sleep 3')
  console.log('  $dst = "' + path.join(INSTALL_DIR, 'resources') + '"')
  console.log('  Copy-Item "' + OUT + '" "$dst\\app.asar" -Force')
  console.log('  Remove-Item "$dst\\app.asar.unpacked" -Recurse -Force -EA SilentlyContinue')
  console.log('  Copy-Item "' + OUT_UNPACKED + '" "$dst\\app.asar.unpacked" -Recurse -Force')
})().catch((e) => {
  console.error('\nFAILED:', e && e.message ? e.message : e)
  process.exit(1)
})
