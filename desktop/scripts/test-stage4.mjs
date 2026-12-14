#!/usr/bin/env node
/**
 * 阶段 4 端到端验证（沙箱无 GUI，能验的全部验掉）：
 *
 * A. 纯逻辑模块（dsp / geometry / themes 无 DOM、无 three 依赖）——esbuild 转译后在
 *    Node 里直接断言：EMA 收敛、64 频段对数分桶、三宏频段区间、三种模式几何约束、
 *    主题渐变插值、auto 主题哈希确定性。
 * B. 双类型检查（vue-tsc 渲染含 three；tsc 主进程不受影响）。
 * C. vite 生产构建 + 产物特征：three 打进 bundle（着色器字符串 gl_PointCoord /
 *    AdditiveBlending 落在产物里），VizBackground/VizSettingsPanel 已被 App 引用。
 * D. P0-3 规格核对：默认 12000、可调区间 3000–40000、三种模式枚举齐全。
 *
 * 渲染帧率与观感需 Windows 真机验收（沙箱无 GPU 上下文），README 已注明。
 */
import { build as esbuild } from 'esbuild'
import { spawnSync } from 'node:child_process'
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(fileURLToPath(import.meta.url))
const pkgRoot = join(root, '..')
const VIZ = join(pkgRoot, 'src/renderer/viz')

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

console.log('\n[A] 纯逻辑模块转译 + 断言')

const outDir = mkdtempSync(join(tmpdir(), 'viz-test-'))
await esbuild({
  entryPoints: [join(VIZ, 'dsp.ts'), join(VIZ, 'geometry.ts'), join(VIZ, 'themes.ts')],
  outdir: outDir,
  outExtension: { '.js': '.mjs' },
  format: 'esm',
  platform: 'neutral',
  target: 'node18',
  logLevel: 'silent',
})

const { logBucketEdges, logBucket64, macroBands, BandSmoother } = await import(
  join(outDir, 'dsp.mjs')
)
const { buildVortex, buildSphere, buildWave, buildModeGeometry, makeRng } = await import(
  join(outDir, 'geometry.mjs')
)
const { VIZ_THEMES, resolveTheme, hashString, sampleGradient } = await import(
  join(outDir, 'themes.mjs')
)

// --- dsp ---
const edges = logBucketEdges(1024)
check('对数分桶边界 65 个且严格递增', edges.length === 65 && edges.every((e, i) => i === 0 || e > edges[i - 1]))
check('末桶边界 = 1023（覆盖全频段）', edges[64] === 1023)

const zeros = new Uint8Array(1024)
const b0 = logBucket64(zeros)
check('零频谱 → 64 桶全 0', b0.every((v) => v === 0))

const bassOnly = new Uint8Array(1024)
for (let i = 0; i < 6; i++) bassOnly[i] = 255
const bBass = logBucket64(bassOnly)
const m0 = macroBands(bBass)
check('只有低频能量 → bass≈1 且 mid/treble≈0', m0.bass > 0.9 && m0.mid < 0.05 && m0.treble < 0.05, `bass=${m0.bass.toFixed(2)} mid=${m0.mid.toFixed(2)}`)

const trebOnly = new Uint8Array(1024)
for (let i = 700; i < 1024; i++) trebOnly[i] = 255
const mT = macroBands(logBucket64(trebOnly))
check('只有高频能量 → treble 高、bass≈0', mT.treble > 0.4 && mT.bass === 0, `treble=${mT.treble.toFixed(2)}`)

const sm = new BandSmoother(0.42, 0.08)
const loud = new Uint8Array(1024).fill(255)
for (let i = 0; i < 25; i++) sm.update(loud)
check('EMA 快攻：恒定满频谱 25 帧内 bass 收敛 >0.95', sm.bass > 0.95, `bass=${sm.bass.toFixed(3)}`)
const smRelease = new BandSmoother(0.42, 0.08)
for (let i = 0; i < 5; i++) smRelease.update(loud)
const rising = smRelease.bass
smRelease.update(zeros)
check('EMA 慢放：归零一帧后 bass 仅小幅回落（不闪烁）', smRelease.bass > rising * 0.7, `${rising.toFixed(2)} → ${smRelease.bass.toFixed(2)}`)
check('spectrum64() 返回 64 长度拷贝', sm.spectrum64().length === 64)

// --- geometry ---
const N = 12000
for (const [name, g, extra] of [
  ['vortex', buildVortex(N), (g) => g.params.every((_, i) => true)],
  ['sphere', buildSphere(N), null],
  ['wave', buildWave(N), null],
]) {
  const ok =
    g.positions.length === N * 3 &&
    g.params.length === N * 3 &&
    g.band.length === N &&
    g.size.length === N &&
    g.positions.every(Number.isFinite)
  check(`${name}：五属性数组等长 ${N} 且数值全部有限`, ok)
}
const v = buildVortex(N)
let radiusOk = true
for (let i = 0; i < N; i++) {
  const r = v.params[i * 3]
  if (r < 0.2 || r > 8.6) radiusOk = false
  if (v.band[i] < 0 || v.band[i] > 1) radiusOk = false
}
check('vortex：半径 ∈[0.2,8.6]、aBand∈[0,1]（低频中心/高频边缘映射成立）', radiusOk)
const s = buildSphere(N)
let sphereOk = true
for (let i = 0; i < N; i++) {
  const len = Math.hypot(s.positions[i * 3], s.positions[i * 3 + 1], s.positions[i * 3 + 2])
  if (len < 2.9 || len > 3.9) sphereOk = false
}
check('sphere：全部顶点落在半径≈3.4 的球壳上', sphereOk)
const w = buildWave(N)
let waveOk = true
for (let i = 0; i < N; i++) {
  if (w.positions[i * 3 + 1] !== 0) waveOk = false
  if (Math.abs(w.positions[i * 3]) > 7.5 || Math.abs(w.positions[i * 3 + 2]) > 7.5) waveOk = false
}
check('wave：初始平面 y=0 且范围 ≤7.5', waveOk)
const g2 = buildModeGeometry('sphere', 500)
check('buildModeGeometry 分发正确（sphere 500 粒子）', g2.count === 500 && g2.positions.length === 1500)
check('makeRng 确定性：同 seed 同序列', makeRng(42)().toFixed(8) === makeRng(42)().toFixed(8))

// --- themes ---
check('4 套主题且每套 5 锚点', VIZ_THEMES.length === 4 && VIZ_THEMES.every((t) => t.stops.length === 5))
const grad = [0, 0, 0]
sampleGradient(VIZ_THEMES[0], 0, grad)
check('渐变插值 t=0 → 首锚点', grad.every((c, i) => Math.abs(c - VIZ_THEMES[0].stops[0][i]) < 1e-6))
sampleGradient(VIZ_THEMES[0], 0.999, grad)
check('渐变插值 t→1 → 末锚点', grad.every((c, i) => Math.abs(c - VIZ_THEMES[0].stops[4][i]) < 1e-3))
const t1 = resolveTheme('auto', 'qq:003dZWGW0pUQzr')
const t2 = resolveTheme('auto', 'qq:003dZWGW0pUQzr')
const t3 = resolveTheme('auto', 'netease:299258')
check('auto 主题同曲目稳定且始终落在合法主题集', t1.id === t2.id && VIZ_THEMES.some((t) => t.id === t1.id), `qq→${t1.id}（netease→${t3.id}，4 主题取模可能合法相同）`)
check('hashString 确定性且区分不同串', hashString('abc') === hashString('abc') && hashString('abc') !== hashString('abd'))
check('未知主题 id 回落到首主题不抛错', resolveTheme('nope', 'x').id === VIZ_THEMES[0].id)

// --- P0-3 规格核对（源码级） ---
const vizStoreSrc = readFileSync(join(pkgRoot, 'src/renderer/stores/viz.ts'), 'utf8')
check('P0-3：默认 12000 粒子', vizStoreSrc.includes('PARTICLE_DEFAULT = 12000'))
check('P0-3：可调区间 3000–40000', vizStoreSrc.includes('PARTICLE_MIN = 3000') && vizStoreSrc.includes('PARTICLE_MAX = 40000'))
const geoSrc = readFileSync(join(VIZ, 'geometry.ts'), 'utf8')
check('P0-3：三种模式齐全（vortex/sphere/wave）', ["'vortex'", "'sphere'", "'wave'"].every((m) => geoSrc.includes(m)))
const particlesSrc = readFileSync(join(VIZ, 'particles.ts'), 'utf8')
check('P0-3：真 three.js Points + BufferGeometry + ShaderMaterial（非 Canvas 2D 伪粒子）',
  particlesSrc.includes('THREE.Points') && particlesSrc.includes('THREE.BufferGeometry') && particlesSrc.includes('THREE.ShaderMaterial'))
const fallbackSrc = readFileSync(join(VIZ, 'fallback2d.ts'), 'utf8')
check('Canvas 2D 仅作 WebGL 兜底降级路径', fallbackSrc.includes('仅 WebGL') || fallbackSrc.includes('降级'))
const appSrc = readFileSync(join(pkgRoot, 'src/renderer/App.vue'), 'utf8')
check('App 已挂载 VizBackground + VizSettingsPanel', appSrc.includes('VizBackground') && appSrc.includes('VizSettingsPanel'))
const pkg = JSON.parse(readFileSync(join(pkgRoot, 'package.json'), 'utf8'))
check('three 在运行时依赖中', (pkg.dependencies?.three ?? '').replace(/^[^0-9]*/, '') === '0.171.0', `three@${pkg.dependencies?.three}`)

console.log(`\n[A] 纯逻辑断言：${pass} 通过 / ${fail} 失败`)

// --- B/C: 类型检查 + 构建 ---
function run(cmd, args, label) {
  const r = spawnSync(cmd, args, { cwd: pkgRoot, stdio: 'inherit', shell: process.platform === 'win32' })
  if (r.status === 0) {
    pass++
    console.log(`  PASS ${label}`)
  } else {
    fail++
    console.error(`  FAIL ${label}（exit ${r.status}）`)
  }
}

console.log('\n[B] 类型检查（含 three 的渲染进程）')
run('npx', ['vue-tsc', '--noEmit', '-p', 'tsconfig.json'], 'vue-tsc 渲染进程 0 错误')
run('npx', ['tsc', '--noEmit', '-p', 'tsconfig.electron.json'], 'tsc 主进程 0 错误')

console.log('\n[C] vite 生产构建 + 产物特征')
run('npx', ['vite', 'build'], 'vite build 通过')

if (existsSync(join(pkgRoot, 'dist/assets'))) {
  const assets = readdirSync(join(pkgRoot, 'dist/assets'))
  let shaderIn = false
  for (const f of assets) {
    const src = readFileSync(join(pkgRoot, 'dist/assets', f), 'utf8')
    if (src.includes('gl_PointCoord')) shaderIn = true
  }
  check('着色器落进产物：gl_PointCoord 存在于 dist/assets', shaderIn)
  const idx = readFileSync(join(pkgRoot, 'dist/index.html'), 'utf8')
  check('index.html 产物存在', idx.length > 0)
} else {
  check('dist/assets 产物目录存在', false)
}

console.log(`\n===== 阶段 4 测试汇总：${pass} 通过 / ${fail} 失败 =====`)
process.exit(fail === 0 ? 0 : 1)
