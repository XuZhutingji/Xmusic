/**
 * 导入歌曲可播性审计：30 首代表曲 × QQ导入 / 网易云导入 两条路径，
 * 走与 AudioService.resolve 相同的管线（原平台直链 → 跨平台同版原唱兜底），
 * 只差 DB/代理登记。用法：npm run build:electron && node scripts/audit-import-playability.mjs
 * 输出 JSON 到 stdout 末尾（AUDIT_JSON=...），过程日志走 stderr。
 * 注意：云端出口地区受限，QQ vkey 与部分网易云曲会因地区失败，
 * 分类时与逻辑问题分开，不要把地区限制当 bug。
 */
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const ms = require('../dist-electron/electron/services/musicSource.js')
const { searchQq, qqPlayUrl } = require('../dist-electron/electron/api/sources/qq.js')
const { searchNetease, neteasePlayUrl } = require('../dist-electron/electron/api/sources/netease.js')

// [歌名, 歌手, 备注] 备注: vip=已知多为VIP / free=多为免费
const SONGS = [
  ['晴天', '周杰伦', 'vip'], ['说好不哭', '周杰伦', 'vip'], ['海阔天空', 'Beyond', 'free'],
  ['成都', '赵雷', 'free'], ['光年之外', '邓紫棋', 'vip'], ['平凡之路', '朴树', 'free'],
  ['起风了', '买辣椒也用券', 'free'], ['孤勇者', '陈奕迅', 'free'], ['如愿', '王菲', 'vip'],
  ['晚风心里吹', '阿梨粤', 'free'], ['富士山下', '陈奕迅', 'vip'], ['单车', '陈奕迅', 'vip'],
  ['后来', '刘若英', 'free'], ['小幸运', '田馥甄', 'vip'], ['告白气球', '周杰伦', 'vip'],
  ['演员', '薛之谦', 'free'], ['消愁', '毛不易', 'free'], ['年少有为', '李荣浩', 'vip'],
  ['世间美好与你环环相扣', '柏松', 'free'], ['大鱼', '周深', 'free'],
  ['Lemon', '米津玄師', 'vip'], ['打上花火', 'DAOKO', 'vip'], ['Come Back To Me', '宇多田光', 'vip'],
  ['Shape of You', 'Ed Sheeran', 'vip'], ['Stay', 'The Kid LAROI', 'free'],
  ['Blinding Lights', 'The Weeknd', 'vip'], ['Someone Like You', 'Adele', 'vip'],
  ['Love Story', 'Taylor Swift', 'vip'], ['稻香', '周杰伦', 'vip'], ['夜曲', '周杰伦', 'vip'],
  ['Guts', 'LAUV', 'free'], // 用户实际播过的歌
]

async function findImported(platform, title, artist) {
  const search = platform === 'qq' ? searchQq : searchNetease
  const pool = await search(`${title} ${artist}`, 30, '').catch(() => [])
  // 模拟导入曲：平台搜索里与目标同版原唱的第一条（导入歌单里就是这一条）
  // 导入曲在库里与权益标记无关，选候选时忽略 unavailable
  const exact = pool.filter((c) => ms.isOriginalMatch({ ...c, unavailable: false }, title, c.durationSec * 1000, artist, c.album))
  exact.sort((a, b) => ms.scoreCandidate(b, title, artist, b.durationSec * 1000, b.album) - ms.scoreCandidate(a, title, artist, a.durationSec * 1000, a.album))
  return { pool, track: exact[0] ?? null }
}

async function auditOne(platform, title, artist, note) {
  const t0 = Date.now()
  const { pool, track } = await findImported(platform, title, artist)
  if (!track) {
    return { title, artist, note, platform, result: 'no-candidate', poolSize: pool.length,
      poolTop: pool.slice(0, 3).map((s) => `${s.title}/${s.artist}/${s.durationSec}s${s.unavailable ? '/unavail' : ''}${s.isPaid ? '/paid' : ''}`),
      ms: Date.now() - t0 }
  }
  const own = platform === 'qq'
    ? (await qqPlayUrl(track.key, '', track.durationSec).catch(() => ({ url: null }))).url
    : await neteasePlayUrl(track.key, '', track.durationSec).catch(() => null)
  if (own) return { title, artist, note, platform, result: 'ok-own', matched: `${track.title}/${track.artist}`, album: track.album, durationSec: track.durationSec, isPaid: !!track.isPaid, ms: Date.now() - t0 }
  const fb = await ms.resolveForTrack(track.title, track.artist, track.durationSec * 1000, track.album, { excludeId: `${platform}:${track.key}` }).catch(() => null)
  if (fb) return { title, artist, note, platform, result: 'ok-fallback', matched: `${fb.matched.src}:${fb.matched.title}/${fb.matched.artist}`, album: track.album, durationSec: track.durationSec, isPaid: !!track.isPaid, ms: Date.now() - t0 }
  // 失败分类：原平台与另一平台是否存在同版原唱候选（有候选但拿不到直链=地区/VIP；无候选=匹配问题）
  const other = platform === 'qq' ? 'netease' : 'qq'
  const { track: otherTrack, pool: otherPool } = await findImported(other, title, artist)
  return { title, artist, note, platform, result: otherTrack ? 'candidate-but-no-url' : 'no-cross-candidate',
    matched: `${track.title}/${track.artist}`, album: track.album, durationSec: track.durationSec, isPaid: !!track.isPaid,
    otherCandidate: otherTrack ? `${otherTrack.title}/${otherTrack.artist}${otherTrack.isPaid ? '/paid' : ''}${otherTrack.unavailable ? '/unavail' : ''}` : null,
    otherPoolTop: otherPool.slice(0, 3).map((s) => `${s.title}/${s.artist}/${s.durationSec}s${s.unavailable ? '/unavail' : ''}${s.isPaid ? '/paid' : ''}`),
    ms: Date.now() - t0 }
}

const jobs = []
for (const [title, artist, note] of SONGS) for (const platform of ['qq', 'netease']) jobs.push([platform, title, artist, note])
const results = []
let idx = 0
async function worker() {
  while (idx < jobs.length) {
    const [platform, title, artist, note] = jobs[idx++]
    try {
      const r = await auditOne(platform, title, artist, note)
      results.push(r)
      console.error(`[${results.length}/${jobs.length}] ${platform} ${title} -> ${r.result} (${r.ms}ms)`)
    } catch (e) {
      results.push({ title, artist, note, platform, result: 'exception', error: String(e) })
      console.error(`[${results.length}/${jobs.length}] ${platform} ${title} -> exception ${e}`)
    }
  }
}
await Promise.all([worker(), worker(), worker()])
results.sort((a, b) => SONGS.findIndex((s) => s[0] === a.title) - SONGS.findIndex((s) => s[0] === b.title) || a.platform.localeCompare(b.platform))
console.log('AUDIT_JSON=' + JSON.stringify(results, null, 1))
