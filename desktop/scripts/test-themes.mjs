// 1.0.0 主题系统测试：五主题注册表完整性（与 themes.ts 同步断言）
import assert from 'node:assert'
import { readFileSync } from 'node:fs'
const src = readFileSync(new URL('../src/renderer/themes.ts', import.meta.url), 'utf8')
for (const [id, name] of [['liuguang','流光'],['fuming','浮名'],['xinxiang','心象'],['qunchang','群唱'],['qianwu','浅雾']]) {
  assert.ok(src.includes(`id: '${id}'`), id)
  assert.ok(src.includes(`name: '${name}'`), name)
}
assert.ok(src.includes('nextTheme'))
const ui = readFileSync(new URL('../src/renderer/stores/ui.ts', import.meta.url), 'utf8')
assert.ok(ui.includes('homeView:'), 'homeView state')
assert.ok(ui.includes('particleTerrainOn'))
const home = readFileSync(new URL('../src/renderer/components/HomeStage.vue', import.meta.url), 'utf8')
assert.ok(home.includes('home-cards') && home.includes('bravais-wall') && home.includes('rhythm-wall'))
const np = readFileSync(new URL('../src/renderer/components/NowPlayingView.vue', import.meta.url), 'utf8')
assert.ok(np.includes('ParticleTerrain') && np.includes('np-capsule-bar')) // 3.2 海报死代码已删
console.log('themes: 8 passed')
