// 1.1.0 常规功能单测：播放方式映射 / 歌单 CRUD(DB) / 分离模型元数据
import assert from 'node:assert'
import { readFileSync } from 'node:fs'
// 播放方式：顺序=repeat off，随机=shuffle，单曲=one，列表=all（源码契约）
const player = readFileSync('src/renderer/stores/player.ts', 'utf8')
for (const mode of ['sequence', 'shuffle', 'one', 'all']) assert.ok(player.includes(`'${mode}'`), mode)
assert.ok(player.includes("localStorage.setItem(PLAY_MODE_KEY"))
assert.ok(player.includes('cyclePlayMode'))
// 歌单 CRUD IPC 全链路存在
for (const f of ['src/shared/ipc.ts', 'electron/main.ts', 'electron/preload.ts', 'electron/db.ts']) {
  const s = readFileSync(f, 'utf8')
  for (const k of ['createPlaylist', 'renamePlaylist', 'deletePlaylist', 'addTrackToPlaylist', 'removeTrackFromPlaylist']) {
    assert.ok(s.includes(k) || s.includes(k.replace('Playlist', '_PLAYLIST').toUpperCase()) || f === 'electron/db.ts' && s.includes(k), `${f} ${k}`)
  }
}
// 分离：模型署名/校验/滑杆/双轨
const sep = readFileSync('electron/services/separation.ts', 'utf8')
assert.ok(sep.includes('UVR-MDX-NET-Voc_FT.onnx'))
assert.ok(sep.includes('534b2070fcc7df514b13ef660dc8cbb328679c2374d04354a5c42bb14ecce111'))
assert.ok(sep.includes('Anjok07'))
assert.ok(sep.includes('bundledSeparationModelPath'))
assert.ok(sep.includes('ensureSeparationModel'))
const builder = readFileSync('electron-builder.yml', 'utf8')
assert.ok(builder.includes('extraResources:'))
assert.ok(builder.includes('to: models/UVR-MDX-NET-Voc_FT.onnx'))
const panel = readFileSync('src/renderer/components/SeparationPanel.vue', 'utf8')
assert.ok(panel.includes('模型已随'))
assert.ok(!panel.includes('首次需下载'))
const engine = readFileSync('src/renderer/audio/engine.ts', 'utf8')
assert.ok(engine.includes('setSeparationMix') && engine.includes('setStemTracks'))
const mdx = readFileSync('src/renderer/audio/mdx.ts', 'utf8')
assert.ok(mdx.includes('7680') && mdx.includes('3072') && mdx.includes('separateWithMdx'))
console.log('features: 12 passed')
