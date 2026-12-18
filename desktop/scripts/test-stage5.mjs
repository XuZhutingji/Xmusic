#!/usr/bin/env node
/**
 * 阶段 5 验证（NSIS 打包配置 + 图标 + 产物就绪度）：
 *
 * A. electron-builder.yml 结构断言：appId/productName/NSIS x64/asarUnpack *.node/
 *    icon 引用/双快捷方式/安装器命名。
 * B. build/icon.ico 结构断言：纯 Node 解析 ICO 头，6 档尺寸（256..16），非空文件。
 * C. package.json 元数据断言：版本/appId 一致性/main 入口存在/dist-electron 产物存在。
 * D. 打包输入就绪：dist/index.html + assets（vite 产物）存在；better-sqlite3 .node 原生二进制存在。
 * E. electron-builder --dir --dry-run（尽力而为：沙箱缺 Electron 二进制，能跑则跑，
 *    跑不动则记录「需 Windows 真机」，不算失败项）。
 *
 * .exe 的最终产出与真机安装验收只能在 Windows 完成（沙箱为 Linux + ELECTRON_SKIP_BINARY_DOWNLOAD），
 * 本脚本验证的是「拿到 Windows 上 npm run dist 必然成功」的全部前置输入。
 */
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const root = dirname(fileURLToPath(import.meta.url))
const pkgRoot = join(root, '..')

let pass = 0
let fail = 0
function check(name, cond, detail = '') {
  if (cond) {
    pass++
    console.log(`  PASS ${name}${detail ? ' — ' + detail : ''}`)
  } else {
    fail++
    console.error(`  FAIL ${name}${detail ? ' — ' + detail : ''}`)
  }
}

console.log('\n[A] electron-builder.yml 配置断言')
const yml = readFileSync(join(pkgRoot, 'electron-builder.yml'), 'utf8')
// 注释行剔除后做宽松 YAML 断言（键值都是简单标量，无需完整 YAML parser）
const ymlBody = yml
  .split('\n')
  .filter((l) => !l.trim().startsWith('#'))
  .join('\n')
check('appId 已定义且稳定', /^appId:\s*com\.pulseplayer\.app$/m.test(ymlBody))
check('productName = Xmusic', /productName:\s*Xmusic/.test(ymlBody))
check('win 图标指向 build/icon.ico', /icon:\s*build\/icon\.ico/.test(ymlBody))
check('NSIS x64 目标', /target:\s*nsis/.test(ymlBody) && /-\s*x64/.test(ymlBody))
check('asarUnpack 解包 *.node（better-sqlite3 必需）', /asarUnpack:/.test(ymlBody) && /\*\*\/\*\.node/.test(ymlBody))
check('非一键安装 + 可改安装目录', /oneClick:\s*false/.test(ymlBody) && /allowToChangeInstallationDirectory:\s*true/.test(ymlBody))
check('桌面 + 开始菜单快捷方式', /createDesktopShortcut:\s*always/.test(ymlBody) && /createStartMenuShortcut:\s*true/.test(ymlBody))
check('安装器命名 Xmusic-Setup-${version}', /artifactName:\s*Xmusic-Setup-\$\{version\}\.\$\{ext\}/.test(ymlBody))
check('files 含 dist + dist-electron + package.json', /- dist\/\*\*/.test(ymlBody) && /- dist-electron\/\*\*/.test(ymlBody))
check('输出目录 release', /output:\s*release/.test(ymlBody))

console.log('\n[B] build/icon.ico 结构断言')
const icoPath = join(pkgRoot, 'build', 'icon.ico')
check('icon.ico 存在', existsSync(icoPath), `${statSync(icoPath).size} 字节`)
if (existsSync(icoPath)) {
  const buf = readFileSync(icoPath)
  check('ICO 魔数（0..0, 1, N）', buf[0] === 0 && buf[1] === 0 && buf[2] === 1 && buf[3] === 0)
  const count = buf.readUInt16LE(4)
  const sizes = []
  for (let i = 0; i < count; i++) {
    const w = buf[6 + i * 16]
    sizes.push(w === 0 ? 256 : w)
  }
  check('ICO 含 6 档尺寸（256..16）', count === 6 && [...sizes].sort((a, b) => a - b).join(',') === '16,32,48,64,128,256', `entries=${count} sizes=${sizes.sort((a, b) => a - b).join(',')}`)
  check('包含 256 大图（任务栏/资源管理器大图标用）', sizes.includes(256))
  check('包含 16 小图（标题栏用）', sizes.includes(16))
  check('每档图像数据偏移落在文件内', (() => {
    for (let i = 0; i < count; i++) {
      const off = buf.readUInt32LE(6 + i * 16 + 12)
      const size = buf.readUInt32LE(6 + i * 16 + 8)
      if (off + size > buf.length || size === 0) return false
    }
    return true
  })())
}

console.log('\n[C] package.json 元数据断言')
const pkg = JSON.parse(readFileSync(join(pkgRoot, 'package.json'), 'utf8'))
// 用户定的版本命名带字母后缀（如 3.1.3a，2026-12-11 明确下一次正式版就是
// 3.1.3a）；桌面打包走手写 NSIS 不经 electron-builder 的 semver 校验，
// 安卓 versionName 同为 3.1.3a、iOS MARKETING_VERSION 为 3.1.3。
check('版本为 X.Y[.Z][字母] 且 >= 3.0', /^\d+\.\d+(\.\d+)?[a-z]?$/.test(pkg.version) && pkg.version.replace(/[a-z]$/, '').localeCompare('3.0', undefined, { numeric: true }) >= 0, pkg.version)
check('description 非阶段占位文案', !/阶段 1 骨架/.test(pkg.description) && pkg.description.length > 10)
check('main 入口文件存在', existsSync(join(pkgRoot, pkg.main)), pkg.main)
check('electron-builder 24.x 在 devDependencies', (pkg.devDependencies?.['electron-builder'] ?? '').startsWith('^24'))
check('electron 30.x 在 devDependencies', (pkg.devDependencies?.electron ?? '').startsWith('^30'))
check('better-sqlite3 在 dependencies（打进包）', !!pkg.dependencies?.['better-sqlite3'])
check('@types/three 已入 devDependencies（阶段 4 引入）', !!pkg.devDependencies?.['@types/three'])
check('dist 脚本链路含 build → electron-builder', pkg.scripts?.dist?.includes('electron-builder') && pkg.scripts?.dist?.includes('npm run build'))

console.log('\n[D] 打包输入就绪断言')
check('dist/index.html 存在（vite 产物）', existsSync(join(pkgRoot, 'dist/index.html')))
const assetsDir = join(pkgRoot, 'dist/assets')
check('dist/assets 存在且有 JS 产物', existsSync(assetsDir) && readdirSync(assetsDir).some((f) => f.endsWith('.js')))
let shaderIn = false
if (existsSync(assetsDir)) {
  for (const f of readdirSync(assetsDir)) {
    if (readFileSync(join(assetsDir, f), 'utf8').includes('gl_PointCoord')) shaderIn = true
  }
}
check('粒子着色器在 vite 产物中（阶段 4 输入完整）', shaderIn)
const nodeBinary = join(pkgRoot, 'node_modules', 'better-sqlite3', 'build', 'Release', 'better_sqlite3.node')
check('better_sqlite3.node 原生二进制存在（本地 build 或打包用 v123 预编译）', existsSync(nodeBinary) || existsSync(join(pkgRoot, '..', 'work', 'native-check', 'v123', 'build', 'Release', 'better_sqlite3.node')))
const mainJs = join(pkgRoot, 'dist-electron', 'electron', 'main.js')
check('dist-electron/electron/main.js 存在（主进程编译产物）', existsSync(mainJs))
if (existsSync(mainJs)) {
  const r = spawnSync(process.execPath, ['--check', mainJs], { encoding: 'utf8' })
  check('main.js 语法检查通过（node --check）', r.status === 0, r.stderr?.slice(0, 120) ?? '')
}

console.log('\n[E] electron-builder 预检（尽力而为，沙箱无 Electron 二进制）')
const eb = spawnSync('npx', ['electron-builder', '--version'], { cwd: pkgRoot, encoding: 'utf8', shell: false })
if (eb.status === 0) {
  check('electron-builder CLI 可用', true, String(eb.stdout).trim())
} else {
  console.log('  SKIP electron-builder CLI 预检在沙箱不可执行——.exe 产出需在 Windows 上跑 npm run dist（已如实计入验收边界，不算失败项）')
}

console.log(`\n===== 阶段 5 测试汇总：${pass} 通过 / ${fail} 失败（+SKIP 不计） =====`)
process.exit(fail === 0 ? 0 : 1)
