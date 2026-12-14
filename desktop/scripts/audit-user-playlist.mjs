/**
 * 用户真实 QQ 歌单逐首可播性审计：用 app 现有导入代码拉歌单，
 * 逐首走 AudioService.resolve 同等管线（QQ 原平台直链 → 跨平台同版原唱兜底）。
 * 用法：npm run build:electron && node scripts/audit-user-playlist.mjs [disstid]
 * 云端出口地区受限：QQ vkey 大概率全灭、部分网易云曲 unavailable，
 * 失败分类区分「有同版候选但拿不到直链（地区/VIP）」与「无候选（匹配逻辑）」。
 */
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const ms = require('../dist-electron/electron/services/musicSource.js')
const { fetchQqPlaylist } = require('../dist-electron/electron/api/qq.js')
const { qqPlayUrl } = require('../dist-electron/electron/api/sources/qq.js')
const { searchNetease } = require('../dist-electron/electron/api/sources/netease.js')

const disstid = process.argv[2] ?? '1234567890'
const pl = await fetchQqPlaylist(disstid)
console.error(`playlist ${pl.name} tracks=${pl.tracks.length}`)

/** 忽略 unavailable 标记看网易云有没有同版原唱候选（区分匹配逻辑 vs 地区/VIP） */
async function diagnose(track) {
  const pool = await searchNetease(`${track.title} ${track.artist}`, 30, '').catch(() => [])
  const sec = track.durationMs / 1000
  const cands = pool.filter((c) => ms.isOriginalMatch({ ...c, unavailable: false }, track.title, track.durationMs, track.artist, track.album))
  return {
    poolSize: pool.length,
    candidates: cands.slice(0, 3).map((c) => `${c.title}/${c.artist}/${c.durationSec}s${c.unavailable ? '/unavail' : ''}${c.isPaid ? '/paid' : ''}`),
    poolTop: pool.slice(0, 3).map((c) => `${c.title}/${c.artist}/${c.durationSec}s${c.unavailable ? '/unavail' : ''}${c.isPaid ? '/paid' : ''}`),
    targetSec: Math.round(sec),
  }
}

async function auditTrack(track, i) {
  const t0 = Date.now()
  const songmid = track.id.slice(3)
  const own = await qqPlayUrl(songmid, '', track.durationMs / 1000).catch(() => ({ url: null }))
  if (own.url) return { i, title: track.title, artist: track.artist, result: 'ok-own', ms: Date.now() - t0 }
  const fb = await ms.resolveForTrack(track.title, track.artist, track.durationMs, track.album, { excludeId: track.id }).catch(() => null)
  if (fb) return { i, title: track.title, artist: track.artist, result: 'ok-fallback', matched: `${fb.matched.src}:${fb.matched.title}/${fb.matched.artist}`, ms: Date.now() - t0 }
  const d = await diagnose(track)
  return { i, title: track.title, artist: track.artist, album: track.album, result: d.candidates.length ? 'candidate-but-no-url' : 'no-candidate', ...d, ms: Date.now() - t0 }
}

const results = []
let idx = 0
async function worker() {
  while (idx < pl.tracks.length) {
    const i = idx++
    try {
      const r = await auditTrack(pl.tracks[i], i + 1)
      results.push(r)
      console.error(`[${results.length}/${pl.tracks.length}] #${r.i} ${r.title} -> ${r.result}`)
    } catch (e) {
      results.push({ i: i + 1, title: pl.tracks[i].title, artist: pl.tracks[i].artist, result: 'exception', error: String(e) })
      console.error(`[${results.length}/${pl.tracks.length}] #${i + 1} exception ${e}`)
    }
  }
}
await Promise.all([worker(), worker(), worker(), worker()])
results.sort((a, b) => a.i - b.i)
console.log('AUDIT_JSON=' + JSON.stringify({ playlist: pl.name, total: pl.tracks.length, results }, null, 1))
