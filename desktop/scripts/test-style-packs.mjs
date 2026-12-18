// 3.2.0 风格包+统一点击模型测试：五套同 id/同名、桌面壁纸包已删并迁移 slant、
// 无组合/随机入口、模糊封顶、双端同版本。
import assert from 'node:assert'
import { readFileSync, existsSync } from 'node:fs'
const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8')
const packs = read('../src/renderer/stylePacks.ts')
const iosPacks = read('../../ios-app/src/stylePacks.ts')
for (const [id, name] of [['slant', '斜切舞台'], ['misthand', '雾字跳动'], ['rhythm', '律动海报'], ['free', '雾中展柜'], ['bravais', '无界拼贴']]) {
  assert.ok(packs.includes(`id: '${id}'`) && packs.includes(`name: '${name}'`), `desktop ${id}`)
  assert.ok(iosPacks.includes(`id: '${id}'`) && iosPacks.includes(`name: '${name}'`), `ios ${id}`)
}
assert.ok(!packs.includes("id: 'desktop'") && !iosPacks.includes("id: 'desktop'"), '壁纸包已删')
assert.ok(packs.includes("v === 'desktop' || v === 'wallpaper') return 'slant'"), '桌面迁移 slant')
assert.ok(iosPacks.includes("v === 'desktop' || v === 'wallpaper') return 'slant'"), '手机迁移 slant')
const home = read('../src/renderer/components/StylePackHome.vue')
assert.ok(!home.includes('desk-') && !home.includes('pack-desktop'), '壁纸主页已删')
assert.ok(!existsSync(new URL('../src/renderer/components/WallpaperView.vue', import.meta.url)), '壁纸窗入口已删')
const ui = read('../src/renderer/stores/ui.ts')
assert.ok(!ui.includes('fusionCombo') && !ui.includes('randomStylePack') && !ui.includes('wallpaperWindowOn'), '组合/随机/壁纸状态已删')
const iosApp = read('../../ios-app/src/App.vue')
assert.ok(!iosApp.includes('randomStylePack') && !iosApp.includes('随机换一套'), '手机随机已删')
const np = read('../src/renderer/components/NowPlayingView.vue')
assert.ok(!np.includes('np-side-panel"') && !np.includes('播放形态随歌曲'), '右抽屉重复控件已删')
assert.ok(np.includes('is-idle'), '播放页静止隐退')
const cp = read('../src/renderer/components/ControlPanel.vue')
assert.ok(cp.includes('SeparationPanel'), '人声分离入口在控制面板')
const hs = read('../src/renderer/components/HomeStage.vue')
assert.ok(!hs.includes('drawer-scrim') && !hs.includes('toggleDrawer'), '左抽屉已删（顶部精简）')
const mid = read('../src/renderer/components/MidPlayer.vue')
assert.ok(mid.includes('mid-scrim') && mid.includes('@click="close"'), '展开层点遮罩收回')
for (const [label, src] of [['desktop np', np], ['home', hs], ['packhome', home], ['ios', iosApp]]) {
  // 五套定版的静态封面氛围底（np-backdrop-img）与极光层不计入面板封顶，
  // 其余 UI blur 仍封顶 28px 控资源。
  for (const line of src.split('\n')) {
    if (line.includes('np-backdrop-img') || line.includes('np-aurora') || line.includes('now-glow')) continue
    for (const m of line.matchAll(/blur\((\d+(?:\.\d+)?)px\)/g)) {
      assert.ok(Number(m[1]) <= 28, `${label} blur 封顶 ${m[0]}`)
    }
  }
}
const pkg = JSON.parse(read('../package.json'))
const iosPkg = JSON.parse(read('../../ios-app/package.json'))
assert.equal(pkg.version, '3.14a'); assert.equal(iosPkg.version, pkg.version)
console.log('style-packs 3.14a: all passed')
