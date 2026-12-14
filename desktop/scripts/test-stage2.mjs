/**
 * 阶段 2 入库链路测试（Node 直跑，不经 Electron、不走网络）：
 *   扫码同步勾选 / 搜索入库共用的 confirmImport → SQLite 入库 → 读回，
 *   同 id 覆盖更新、空/坏数据分类报错、自建歌单增删改、设置读写、
 *   关库重开后数据仍在（重启恢复）。
 *
 * 历史：旧版测链接导入 fetchPreview（网易云/QQ 真实歌单链接拉取），
 * 链接导入已按用户要求删除（歌单只走扫码同步勾选），该 API 不复存在，
 * 本脚本随之改测现行入库链路；真实接口拉取由扫码真机验证覆盖，
 * 云端无用户账号不在此凑绿。
 *
 * 前置：先编译主进程（npm run build:electron）；
 * better-sqlite3 需有本机绑定（Linux 无官方预编译 for Node 24，
 * 2026-12-13 轮已源码编译一份放 lib/binding/node-v137-linux-x64/，
 * 不影响 Windows 打包用的 v123 预编译）。
 *   node scripts/test-stage2.mjs
 */
import { createRequire } from 'node:module'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const require = createRequire(import.meta.url)
const results = []
function record(name, ok, detail) {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${name} | ${detail}`)
}

const track = (n) => ({
  id: `qq:${1000 + n}`,
  title: `测试曲${n}`,
  artist: '测试歌手',
  album: '测试专辑',
  durationMs: 200000 + n,
  coverUrl: 'https://example.invalid/cover.jpg',
  audioUrl: null,
})
const playlist = (id, name, count) => ({
  id,
  platform: 'qq',
  name,
  coverUrl: 'https://example.invalid/cover.jpg',
  tracks: Array.from({ length: count }, (_, i) => track(i + 1)),
})

const tmpDir = mkdtempSync(join(tmpdir(), 'pulse-stage2-'))
const dbPath = join(tmpDir, 'test.db')
try {
  const { ImportService } = require('../dist-electron/electron/importService.js')
  const { AppDb } = require('../dist-electron/electron/db.js')

  let db = new AppDb(dbPath)
  let svc = new ImportService(db)

  // ---------- 1. 确认入库 → 读回 ----------
  const pl = playlist('qq:pl1', '扫码同步歌单', 30)
  const conf = svc.confirmImport(pl)
  record('confirmImport 入库', conf.status === 'ok', JSON.stringify(conf.status === 'ok' ? { id: conf.playlist.id, tracks: conf.playlist.tracks.length } : conf))
  const stored = svc.listPlaylists().find((p) => p.id === 'qq:pl1')
  record('读回首数/歌名一致', stored?.tracks.length === 30 && stored?.name === '扫码同步歌单', `stored=${stored?.name}/${stored?.tracks.length}首`)
  record('曲目字段完整读回', stored?.tracks[0]?.title === '测试曲1' && stored?.tracks[0]?.durationMs === 200001, JSON.stringify(stored?.tracks[0]))

  // ---------- 2. 同 id 覆盖更新（重复同步不叠加） ----------
  const conf2 = svc.confirmImport(playlist('qq:pl1', '扫码同步歌单·改名', 12))
  const stored2 = svc.listPlaylists().find((p) => p.id === 'qq:pl1')
  record('重复导入=覆盖更新', conf2.status === 'ok' && stored2?.tracks.length === 12 && stored2?.name === '扫码同步歌单·改名', `覆盖后 ${stored2?.name}/${stored2?.tracks.length}首`)
  record('覆盖不产生重复歌单', svc.listPlaylists().filter((p) => p.id === 'qq:pl1').length === 1, `共 ${svc.listPlaylists().length} 个歌单`)

  // ---------- 3. 空/坏数据分类报错（不写库） ----------
  const empty = svc.confirmImport(playlist('qq:empty', '空歌单', 0))
  record('空歌单 → EMPTY', empty.status === 'error' && empty.code === 'EMPTY', `[${empty.code}] ${empty.message}`)
  const badTrack = playlist('qq:bad', '坏曲目', 2)
  badTrack.tracks[1] = { ...badTrack.tracks[1], title: '' }
  const bad = svc.confirmImport(badTrack)
  record('曲目缺标题 → PARSE', bad.status === 'error' && bad.code === 'PARSE', `[${bad.code}] ${bad.message}`)
  record('报错未写库', !svc.listPlaylists().some((p) => p.id === 'qq:empty' || p.id === 'qq:bad'), `共 ${svc.listPlaylists().length} 个歌单`)

  // ---------- 4. 自建歌单增删改 ----------
  const custom = db.createPlaylist('我的歌单')
  db.addTrackToPlaylist(custom.id, track(501))
  db.addTrackToPlaylist(custom.id, track(502))
  db.addTrackToPlaylist(custom.id, track(501)) // 重复加同一首
  let mine = svc.listPlaylists().find((p) => p.id === custom.id)
  record('新建歌单+加歌（重复不叠加）', mine?.tracks.length === 2, `${mine?.name}/${mine?.tracks.length}首`)
  db.renamePlaylist(custom.id, '改名后的歌单')
  db.removeTrackFromPlaylist(custom.id, 'qq:1501')
  mine = svc.listPlaylists().find((p) => p.id === custom.id)
  record('改名+移出歌曲', mine?.name === '改名后的歌单' && mine?.tracks.length === 1 && mine?.tracks[0]?.id === 'qq:1502', `${mine?.name}/${mine?.tracks.length}首`)
  record('getTrack 读回', db.getTrack('qq:1502')?.title === '测试曲502', JSON.stringify(db.getTrack('qq:1502')?.title))

  // ---------- 5. 设置读写 ----------
  db.setSetting('stage2.probe', 'on')
  record('设置写入读回', db.getSetting('stage2.probe') === 'on', db.getSetting('stage2.probe'))

  // ---------- 6. 关库重开（重启恢复） ----------
  db.close()
  db = new AppDb(dbPath)
  svc = new ImportService(db)
  const after = svc.listPlaylists()
  record(
    '重开后歌单仍在',
    after.some((p) => p.id === 'qq:pl1' && p.tracks.length === 12) &&
      after.some((p) => p.id === custom.id && p.tracks.length === 1),
    after.map((p) => `${p.name}/${p.tracks.length}`).join('，'),
  )
  record('重开后设置仍在', db.getSetting('stage2.probe') === 'on', db.getSetting('stage2.probe'))

  // ---------- 7. 删除歌单 ----------
  db.deletePlaylist(custom.id)
  record('删除歌单', !svc.listPlaylists().some((p) => p.id === custom.id), `剩 ${svc.listPlaylists().length} 个`)

  db.close()
} finally {
  rmSync(tmpDir, { recursive: true, force: true })
}
console.log(`\n[db] 临时数据库已清理；通过 ${results.filter((r) => r.ok).length}/${results.length} 项`)
process.exit(results.some((r) => !r.ok) ? 1 : 0)
