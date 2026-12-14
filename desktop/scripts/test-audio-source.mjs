/**
 * 音源匹配与直链校验的回归测试。
 *
 * 用法：
 *   npm run build:electron && node scripts/test-audio-source.mjs
 *   node scripts/test-audio-source.mjs --live   # 额外跑少量真实接口（Range 校验，不下载整首）
 */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const ms = require('../dist-electron/electron/services/musicSource.js')
const { probeAudioUrl } = require('../dist-electron/electron/api/sources/validate.js')

let passed = 0
function check(name, fn) {
  fn()
  passed++
  console.log(`ok - ${name}`)
}
const song = (over) => ({
  src: 'qq',
  key: '1',
  title: '海阔天空',
  artist: 'Beyond',
  album: '乐与怒',
  durationSec: 326,
  coverUrl: 'https://example.com/cover.jpg',
  ...over,
})

// --- 版本标记：目标与候选必须同版 ---
check('录音室原版匹配录音室候选', () => {
  assert.equal(ms.isOriginalMatch(song({}), '海阔天空', 326_000, 'Beyond', '乐与怒'), true)
})
check('录音室目标拒绝 Live 候选', () => {
  assert.equal(
    ms.isOriginalMatch(song({ title: '海阔天空 (Live)', durationSec: 329 }), '海阔天空', 326_000, 'Beyond', '乐与怒'),
    false,
  )
})
check('Live 目标拒绝录音室候选（不拿录音室版顶替现场版）', () => {
  assert.equal(
    ms.isOriginalMatch(song({}), '海阔天空 (Live)', 326_000, 'Beyond', 'Beyond The Story Live 2005'),
    false,
  )
})
check('Live 目标匹配 Live 候选', () => {
  assert.equal(
    ms.isOriginalMatch(
      song({ title: '海阔天空 (Live)', album: 'Beyond The Story Live 2005', durationSec: 369 }),
      '海阔天空 (Live)',
      369_000,
      'Beyond',
      'Beyond The Story Live 2005',
    ),
    true,
  )
})
check('拒绝 DJ/伴奏版（版本标记）', () => {
  assert.equal(
    ms.isOriginalMatch(
      song({ title: '海阔天空 (伴奏|DJ Yuslee版)', artist: 'BEYOND / DJ Yuslee', durationSec: 343 }),
      '海阔天空',
      343_000,
      'Beyond',
      '',
    ),
    false,
  )
})
check('拒绝翻唱与钢琴版', () => {
  assert.equal(ms.isOriginalMatch(song({ title: '海阔天空 (cover: BEYOND)', artist: '阿生' }), '海阔天空', 326_000, 'Beyond'), false)
  assert.equal(ms.isOriginalMatch(song({ title: '说好不哭 (钢琴版)', artist: '贵族钢琴轻音乐', durationSec: 214 }), '说好不哭', 220_000, '周杰伦'), false)
})
check('歌名本身含 Live 的录音室曲不误伤', () => {
  assert.equal(ms.isVersiony('Live Forever'), false)
  assert.equal(
    ms.isOriginalMatch(
      { src: 'netease', key: '2', title: 'Live Forever', artist: 'Oasis', album: 'Definitely Maybe', durationSec: 276, coverUrl: '' },
      'Live Forever',
      276_000,
      'Oasis',
      'Definitely Maybe',
    ),
    true,
  )
})

// --- 主唱口径 ---
check('只蹭 feat. 原唱名字的候选不通过', () => {
  assert.equal(ms.artistMatches('周杰伦', '某翻唱歌手 / 周杰伦'), false)
  assert.equal(
    ms.isOriginalMatch(song({ title: '说好不哭', artist: '某翻唱歌手 / 周杰伦', durationSec: 220 }), '说好不哭', 220_000, '周杰伦'),
    false,
  )
})
check('原唱带 feat. 候选通过', () => {
  assert.equal(ms.artistMatches('周杰伦', '周杰伦 / 五月天阿信'), true)
})
check('双人原唱顺序互换通过', () => {
  assert.equal(ms.artistMatches('周杰伦 / 五月天阿信', '五月天阿信 / 周杰伦'), true)
})

// --- 时长闸门 ---
check('时长差 12s 不再放行', () => {
  assert.equal(ms.isOriginalMatch(song({ durationSec: 338, album: '' }), '海阔天空', 326_000, 'Beyond', ''), false)
})
check('时长差 7s 且专辑对上才放行', () => {
  assert.equal(ms.isOriginalMatch(song({ durationSec: 333 }), '海阔天空', 326_000, 'Beyond', '乐与怒'), true)
  assert.equal(ms.isOriginalMatch(song({ durationSec: 333, album: '精选集' }), '海阔天空', 326_000, 'Beyond', '乐与怒'), false)
})
check('试听时长与未知时长候选拒绝', () => {
  assert.equal(ms.isOriginalMatch(song({ durationSec: 30 }), '海阔天空', 326_000, 'Beyond'), false)
  assert.equal(ms.isOriginalMatch(song({ durationSec: 0 }), '海阔天空', 326_000, 'Beyond'), false)
})
check('目标时长未知且无专辑佐证时拒绝兜底', () => {
  assert.equal(ms.isOriginalMatch(song({ album: '' }), '海阔天空', 0, 'Beyond', ''), false)
})

check('歌名+歌手+专辑全对上时时长差 10s 放行、11s 拒绝', () => {
  assert.equal(ms.isOriginalMatch(song({ durationSec: 336 }), '海阔天空', 326_000, 'Beyond', '乐与怒'), true)
  assert.equal(ms.isOriginalMatch(song({ durationSec: 337 }), '海阔天空', 326_000, 'Beyond', '乐与怒'), false)
})
check('歌手名带后缀差异仍算主唱对上', () => {
  assert.equal(ms.artistMatches('周杰伦', '周杰伦Jay Chou'), true)
  assert.equal(ms.artistMatches('周杰伦', '林俊杰'), false)
})

check('同名搜索只保留原唱，翻唱哪怕可播也过滤', () => {
  const cands = [
    song({ src: 'qq', key: 'q1', title: 'Come Back To Me', artist: 'Utada', album: 'This Is The One', durationSec: 237 }),
    song({ src: 'netease', key: 'n1', title: 'Come Back To Me', artist: '宇多田ヒカル', album: 'This Is The One', durationSec: 238, unavailable: true }),
    song({ src: 'netease', key: 'n2', title: 'Come Back To Me', artist: '宇多田ヒカル', album: 'This Is The One', durationSec: 238, unavailable: true }),
    song({ src: 'netease', key: 'n3', title: 'Come back to me', artist: '圈圈菌', album: '', durationSec: 230 }),
    song({ src: 'qq', key: 'q2', title: 'Come Back to Me', artist: 'Anaa Castillo', album: 'Lie to Me Gently', durationSec: 229 }),
  ]
  const kept = ms.filterOriginalArtists(cands)
  assert.ok(kept.every((x) => ['Utada', '宇多田ヒカル'].includes(x.artist)), JSON.stringify(kept))
  assert.ok(kept.length >= 2)
})
check('说好不哭：QQ smartbox 第1名周杰伦原唱不被网易云无版权翻唱挤掉', () => {
  // 复刻 0.3.0 真机池子：网易云先入池（黑胶放映厅/苏丹丹 st=-100 无版权），
  // QQ desktop 搜索恒空、smartbox 第 1 名是周杰伦原唱
  const cands = [
    song({ src: 'netease', key: 'n1', title: '说好不哭', artist: '黑胶放映厅', album: '说好不哭', durationSec: 220, rank: 0, unavailable: true }),
    song({ src: 'netease', key: 'n2', title: '说好不哭', artist: '苏丹丹', album: '做个好梦', durationSec: 224, rank: 2, unavailable: true }),
    song({ src: 'qq', key: 'q1', title: '说好不哭 (with 五月天阿信)', artist: '周杰伦', album: '说好不哭（with 五月天阿信）', durationSec: 222, rank: 0, isPaid: true }),
    song({ src: 'qq', key: 'q2', title: '说好不哭', artist: 'K.D', album: '说好不哭', durationSec: 217, rank: 1 }),
    song({ src: 'qq', key: 'q3', title: '说好不哭', artist: '辛辛', album: '说好不哭', durationSec: 220, rank: 2 }),
  ]
  const kept = ms.filterOriginalArtists(cands, ['周杰伦'])
  assert.deepEqual(kept.map((x) => x.artist), ['周杰伦'], JSON.stringify(kept))
  // 无「原唱：」提示时靠平台名次+无版权惩罚也应只留周杰伦
  const kept2 = ms.filterOriginalArtists(cands)
  assert.deepEqual(kept2.map((x) => x.artist), ['周杰伦'], JSON.stringify(kept2))
})
check('氛围版/倍速版算非原版', () => {
  assert.equal(ms.isVersiony('Come back to me (氛围版)'), true)
  assert.equal(ms.isVersiony('Come Back To Me (0.9x)'), true)
})

// --- 封面映射 ---
const { qqCoverUrl } = require('../dist-electron/electron/api/sources/qq.js')
const { mapCloudSong } = require('../dist-electron/electron/api/sources/netease.js')
check('QQ 搜索封面由 albummid 拼图', () => {
  assert.equal(
    qqCoverUrl('000MkMni19ClKG'),
    'https://y.gtimg.cn/music/photo_new/T002R300x300M000000MkMni19ClKG.jpg',
  )
  assert.equal(qqCoverUrl(undefined), '')
})
check('网易云 cloudsearch 带封面且下架判定不误杀可播曲', () => {
  const ok = mapCloudSong({
    id: 1, name: '晴天', dt: 269000, fee: 1,
    ar: [{ name: '周杰伦' }], al: { name: '叶惠美', picUrl: 'https://p1.music.126.net/x.jpg' },
    privilege: { st: 0, pl: 0 },
  })
  assert.equal(ok.coverUrl, 'https://p1.music.126.net/x.jpg')
  assert.equal(ok.isPaid, true)
  assert.equal(ok.unavailable, false)
  const down = mapCloudSong({ id: 2, name: 'x', dt: 200000, ar: [], al: {}, privilege: { st: -100, pl: 0 } })
  assert.equal(down.unavailable, true)
  // 网易云 picUrl 是 http，CSP 只放行 https，必须升级否则封面破图
  const httpCover = mapCloudSong({
    id: 3, name: '说好不哭', dt: 220000, fee: 8,
    ar: [{ name: '黑胶放映厅' }], al: { name: '说好不哭', picUrl: 'http://p2.music.126.net/x.jpg' },
    privilege: { st: -100, pl: 0 },
  })
  assert.equal(httpCover.coverUrl, 'https://p2.music.126.net/x.jpg')
})

check('搜 Guts 歌名不被误判为歌手 token（艺人 GuTs 干扰）', () => {
  const pool = [
    song({ src: 'qq', key: 'q1', title: 'Guts', artist: 'LAUV', album: 'Guts (Explicit)', durationSec: 172 }),
    song({ src: 'netease', key: 'n1', title: 'No Cap ( Phonk口水）', artist: 'GuTs', album: 'No Cap（Phonk）', durationSec: 137 }),
  ]
  assert.deepEqual(ms.detectArtistTokens(pool, ['Guts'], 'guts', true), [])
  // 「晴天 周杰伦」歌手 token 仍要识别
  const pool2 = [song({ title: '晴天', artist: '周杰伦', durationSec: 269 })]
  assert.deepEqual(ms.detectArtistTokens(pool2, ['晴天', '周杰伦'], '晴天周杰伦', false), ['周杰伦'])
})
check('翻唱靠专辑名=歌名冒充原唱被拒，跨语种真原唱仍放行', () => {
  // 用户歌单审计实测：网易云翻唱专辑填歌名、时长照抄
  assert.equal(
    ms.isOriginalMatch(
      song({ src: 'netease', title: '麦恩莉', artist: '短腿柯基', album: '麦恩莉', durationSec: 288 }),
      '麦恩莉', 288_000, '方大同', '回到未来',
    ),
    false,
  )
  assert.equal(
    ms.isOriginalMatch(
      song({ src: 'netease', title: 'Come Back To Me', artist: '宇多田ヒカル', album: 'This Is The One', durationSec: 238 }),
      'Come Back To Me', 237_000, 'Utada', 'This Is The One',
    ),
    true,
  )
  // 两边都是中文名对不上 = 翻唱，哪怕专辑/时长全对上
  assert.equal(
    ms.isOriginalMatch(
      song({ src: 'netease', title: '成都', artist: '半盒利群', album: '无法长大', durationSec: 328 }),
      '成都', 328_000, '赵雷', '无法长大',
    ),
    false,
  )
  // 蹭名上传：田馥甄的小迷妹 / HF薛之谦 不是原唱；G.E.M.邓紫棋 是
  assert.equal(ms.artistMatches('田馥甄', '田馥甄的小迷妹'), false)
  assert.equal(ms.artistMatches('薛之谦', 'HF薛之谦'), false)
  assert.equal(ms.artistMatches('邓紫棋', 'G.E.M.邓紫棋'), true)
  assert.equal(ms.artistMatches('米津玄師', '米津玄师'), true)
})
check('unavailable 候选默认拒绝、兜底最后尝试时放行', () => {
  const c = song({ src: 'netease', unavailable: true })
  assert.equal(ms.isOriginalMatch(c, '海阔天空', 326_000, 'Beyond', '乐与怒'), false)
  assert.equal(ms.isOriginalMatch(c, '海阔天空', 326_000, 'Beyond', '乐与怒', true), true)
})
const { mapDirectSong } = require('../dist-electron/electron/api/netease.js')
check('网易云官方直连 song/detail 字段映射完整', () => {
  const t = mapDirectSong({
    id: 123, name: '晴天', duration: 269000,
    artists: [{ name: '周杰伦' }], album: { name: '叶惠美', picUrl: 'http://p1.music.126.net/x.jpg' },
  })
  assert.deepEqual(t, {
    id: 'netease:123', title: '晴天', artist: '周杰伦', album: '叶惠美',
    durationMs: 269000, coverUrl: 'https://p1.music.126.net/x.jpg', audioUrl: null,
  })
  assert.equal(mapDirectSong({ name: 'x' }), null)
})

// --- 歌词解析 ---
const { parseLrc, mergeTranslation } = require('../dist-electron/electron/services/lyrics.js')
check('LRC 解析：多时间标签、元数据行跳过、排序', () => {
  const lines = parseLrc('[ti:晴天]\n[00:28.950]故事的小黄花\n[00:32.38][01:32.38]从出生那年就飘着\n[00:10.00]前奏')
  assert.equal(lines.length, 4)
  assert.equal(lines[0].timeMs, 10000)
  assert.equal(lines[1].text, '故事的小黄花')
  assert.equal(lines[1].timeMs, 28950)
})
check('翻译行按时间就近对齐', () => {
  const lines = mergeTranslation(parseLrc('[00:10.00]hello\n[00:20.00]world'), '[00:10.20]你好')
  assert.equal(lines[0].translation, '你好')
  assert.equal(lines[1].translation, undefined)
})

// --- 直链校验（本地假服务器，不依赖外网） ---
import http from 'node:http'
const server = http.createServer((req, res) => {
  const total = req.url.includes('preview') ? 400_114 : 5_493_440
  if (req.url.includes('html')) {
    res.writeHead(200, { 'Content-Type': 'text/html;charset=utf8' })
    res.end('<html>404</html>')
    return
  }
  const m = /bytes=(\d+)-(\d+)/.exec(req.headers.range ?? '')
  const start = m ? Number(m[1]) : 0
  const end = m ? Math.min(Number(m[2]), total - 1) : total - 1
  const body = Buffer.alloc(end - start + 1)
  body.write('ID3', 0, 'latin1')
  res.writeHead(m ? 206 : 200, {
    'Content-Type': 'audio/mpeg',
    'Content-Length': body.length,
    ...(m ? { 'Content-Range': `bytes ${start}-${end}/${total}` } : {}),
  })
  res.end(body)
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const port = server.address().port
try {
  const full = await probeAudioUrl(`http://127.0.0.1:${port}/full.mp3`, { expectedDurationSec: 326 })
  assert.equal(full.ok, true, full.reason)
  assert.equal(full.totalBytes, 5_493_440)
  passed++
  console.log('ok - 完整音轨直链通过校验')

  const preview = await probeAudioUrl(`http://127.0.0.1:${port}/preview.mp3`, { expectedDurationSec: 220 })
  assert.equal(preview.ok, false)
  passed++
  console.log('ok - 试听片段直链被拦截')

  const html = await probeAudioUrl(`http://127.0.0.1:${port}/html`, { expectedDurationSec: 240 })
  assert.equal(html.ok, false)
  passed++
  console.log('ok - HTML 错误页被拦截')
} finally {
  server.close()
}

// --- 0.6.0 扫码登录状态机与解析 ---
{
  const qr = require('../dist-electron/electron/services/qrLogin.js')
  check('网易云扫码状态码映射 800/801/802/803', () => {
    assert.equal(qr.mapNeteaseQrCode(800), 'expired')
    assert.equal(qr.mapNeteaseQrCode(801), 'waiting')
    assert.equal(qr.mapNeteaseQrCode(802), 'scanned')
    assert.equal(qr.mapNeteaseQrCode(803), 'success')
    assert.equal(qr.mapNeteaseQrCode(-462), 'error')
  })
  check('QQ 扫码状态码映射 65/66/67/0', () => {
    assert.equal(qr.mapQqQrCode('65'), 'expired')
    assert.equal(qr.mapQqQrCode('66'), 'waiting')
    assert.equal(qr.mapQqQrCode('67'), 'scanned')
    assert.equal(qr.mapQqQrCode('0'), 'success')
  })
  check('ptuiCB 解析（等待/成功带昵称）', () => {
    const waiting = qr.parsePtuiCb("ptuiCB('66','0','','0','二维码未失效。', '')")
    assert.equal(waiting.code, '66')
    const ok = qr.parsePtuiCb(
      "ptuiCB('0','0','https://ssl.ptlogin2.graph.qq.com/check_sig?pttype=1&uin=123456&ptsigx=abc','0','登录成功！', '小明')",
    )
    assert.equal(ok.code, '0')
    assert.equal(ok.nickname, '小明')
    assert.ok(ok.redirect.includes('check_sig'))
    assert.equal(qr.parsePtuiCb('garbage'), null)
  })
  check('QQ ptqrtoken hash33 与 Cookie jar 合并', () => {
    assert.equal(qr.qqQrToken(''), 0)
    assert.ok(qr.qqQrToken('abc123') > 0)
    const jar = new Map()
    qr.mergeSetCookies(jar, ['qrsig=xyz; Path=/; HttpOnly', 'uin=o123; Domain=qq.com'])
    qr.mergeCookieString(jar, 'MUSIC_U=token; __csrf=abc')
    assert.equal(jar.get('qrsig'), 'xyz')
    assert.equal(jar.get('uin'), 'o123')
    assert.equal(jar.get('MUSIC_U'), 'token')
  })
}


// --- 0.7.0 每日推荐解析 ---
{
  const daily = require('../dist-electron/electron/services/daily.js')
  check('网易云日推 v3 dailySongs 解析（ar/al/dt + https 封面）', () => {
    const tracks = daily.parseNeteaseDaily({
      code: 200,
      data: { dailySongs: [
        { id: 303365, name: '爱我不要丢下我', ar: [{ name: '王思思' }], al: { name: '花心思', picUrl: 'http://p1.music.126.net/x.jpg' }, dt: 330626 },
        { id: 303365, name: '重复', ar: [], al: {}, dt: 1 },
        { name: '无 id' },
      ] },
    })
    assert.equal(tracks.length, 1)
    assert.equal(tracks[0].id, 'netease:303365')
    assert.equal(tracks[0].artist, '王思思')
    assert.equal(tracks[0].durationMs, 330626)
    assert.ok(tracks[0].coverUrl.startsWith('https://'))
  })
  check('网易云日推 v1 recommend 解析', () => {
    const tracks = daily.parseNeteaseDaily({ recommend: [
      { id: 1, name: '歌', artists: [{ name: 'A' }, { name: 'B' }], album: { name: '专', picUrl: 'https://x/y.jpg' }, duration: 200000 },
    ] })
    assert.equal(tracks[0].artist, 'A / B')
    assert.equal(tracks[0].album, '专')
  })
  check('QQ 每日深挖歌曲对象 + 每日卡片 dissid', () => {
    const body = { req: { data: { v_shelf: [{ v_niche: [{ v_card: [
      { id: 7110294730, title: '每日30首', type: 500 },
      { mid: '0039MnYb0qxYhV', name: '晴天', interval: 269, singer: [{ name: '周杰伦' }], album: { name: '叶惠美', mid: '000MkMni19ClKG' } },
      { songmid: 'abc', songname: '旧形态', interval: 100, singer: [{ name: 'X' }], albumname: 'Y', albummid: 'zzz' },
    ] }] }] } } }
    assert.equal(daily.findDailyDissid(body), '7110294730')
    const tracks = daily.extractQqSongsDeep(body, 30)
    assert.equal(tracks.length, 2)
    assert.equal(tracks[0].id, 'qq:0039MnYb0qxYhV')
    assert.ok(tracks[0].coverUrl.includes('000MkMni19ClKG'))
    assert.equal(tracks[1].title, '旧形态')
  })
}

// --- 0.7.0 本地音乐解析 ---
{
  const local = require('../dist-electron/electron/services/localMusic.js')
  const fs = require('node:fs')
  const os = require('node:os')
  const path = require('node:path')
  check('本地文件名兜底「歌手 - 歌名」', () => {
    const t = local.tagsFromFilename('/music/周杰伦 - 晴天.mp3')
    assert.equal(t.artist, '周杰伦')
    assert.equal(t.title, '晴天')
    assert.equal(local.tagsFromFilename('/music/无歌手.flac').title, '无歌手')
  })
  check('ID3v2.3 TIT2/TPE1/TALB/TLEN 解析', () => {
    const frame = (id, text) => {
      const body = Buffer.concat([Buffer.from([3]), Buffer.from(text, 'utf8')])
      const head = Buffer.alloc(10)
      head.write(id, 0, 'latin1')
      head.writeUInt32BE(body.length, 4)
      return Buffer.concat([head, body])
    }
    const frames = Buffer.concat([frame('TIT2', '晴天'), frame('TPE1', '周杰伦'), frame('TALB', '叶惠美'), frame('TLEN', '269000')])
    const size = frames.length
    const header = Buffer.from([0x49, 0x44, 0x33, 3, 0, 0, (size >> 21) & 0x7f, (size >> 14) & 0x7f, (size >> 7) & 0x7f, size & 0x7f])
    const tags = local.parseId3v2(Buffer.concat([header, frames]))
    assert.equal(tags.title, '晴天')
    assert.equal(tags.artist, '周杰伦')
    assert.equal(tags.album, '叶惠美')
    assert.equal(tags.durationMs, 269000)
  })
  check('FLAC Vorbis Comment + 时长解析', () => {
    const comment = (items) => {
      const parts = []
      const vendor = Buffer.from('xmusic-test')
      const vlen = Buffer.alloc(4); vlen.writeUInt32LE(vendor.length)
      const count = Buffer.alloc(4); count.writeUInt32LE(items.length)
      parts.push(vlen, vendor, count)
      for (const item of items) {
        const b = Buffer.from(item, 'utf8')
        const l = Buffer.alloc(4); l.writeUInt32LE(b.length)
        parts.push(l, b)
      }
      return Buffer.concat(parts)
    }
    const streamInfo = Buffer.alloc(34)
    // 44100Hz: 20bit 打包于偏移 10；总采样 44100*200 于偏移 13 低 4bit + 14..17
    streamInfo[10] = (44100 >> 12) & 0xff
    streamInfo[11] = (44100 >> 4) & 0xff
    streamInfo[12] = ((44100 & 0xf) << 4)
    const total = 44100 * 200
    streamInfo[13] = Math.floor(total / 2 ** 32) & 0x0f
    streamInfo.writeUInt32BE(total >>> 0, 14)
    const block = (type, data, last) => Buffer.concat([
      Buffer.from([(last ? 0x80 : 0) | type, (data.length >> 16) & 0xff, (data.length >> 8) & 0xff, data.length & 0xff]),
      data,
    ])
    const flac = Buffer.concat([
      Buffer.from('fLaC', 'latin1'),
      block(0, streamInfo, false),
      block(4, comment(['TITLE=成都', 'ARTIST=赵雷', 'ALBUM=无法长大']), true),
    ])
    const tags = local.parseFlac(flac)
    assert.equal(tags.title, '成都')
    assert.equal(tags.artist, '赵雷')
    assert.equal(tags.durationMs, 200000)
  })
  // 扫描真实临时目录（异步，单独跑）
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xmusic-local-'))
  fs.mkdirSync(path.join(dir, 'sub'))
  fs.writeFileSync(path.join(dir, '周杰伦 - 晴天.mp3'), Buffer.from([0xff, 0xfb]))
  fs.writeFileSync(path.join(dir, 'sub', '赵雷 - 成都.flac'), Buffer.from('fLaC'))
  fs.writeFileSync(path.join(dir, '周杰伦 - 晴天.lrc'), '[00:01.00]故事的小黄花')
  fs.writeFileSync(path.join(dir, 'readme.txt'), 'x')
  const scanned = await local.scanLocalFolder(dir)
  check('本地文件夹递归扫描入库形态', () => {
    assert.equal(scanned.playlist.platform, 'local')
    assert.equal(scanned.playlist.tracks.length, 2)
    assert.ok(scanned.playlist.tracks.every((t) => t.id.startsWith('local:') && t.audioUrl.startsWith(dir)))
    assert.equal(local.siblingLrcPath(scanned.playlist.tracks[0].audioUrl).endsWith('.lrc'), true)
  })
  fs.rmSync(dir, { recursive: true, force: true })
}


// --- QQ 扫码链修复：ptuiCB 容错 / g_tk / uin 派生 / authorize / musickey ---
{
  const qr = require('../dist-electron/electron/services/qrLogin.js')
  check('ptuiCB 容忍空格/双引号/转义昵称', () => {
    const a = qr.parsePtuiCb(`ptuiCB( '66' , '0' , '' , '0' , '二维码未失效。' , '' )`)
    assert.equal(a.code, '66')
    const b = qr.parsePtuiCb(`ptuiCB("0","0","https://ssl.ptlogin2.graph.qq.com/check_sig?uin=123456","0","登录成功！","小\\'明")`)
    assert.equal(b.code, '0')
    assert.ok(b.redirect.includes('check_sig'))
    assert.equal(qr.parsePtuiCb('ptuiCB()'), null)
  })
  check('qqGtk hash5381 与 authorize 表单不带凭据值', () => {
    assert.equal(qr.qqGtk(''), 5381)
    assert.equal(qr.qqGtk('a'), 5381 * 33 + 97)
    const jar = new Map([['p_skey', 'secret-pskey-value']])
    const form = qr.buildQqAuthorizeForm(jar, 1700000000000, 'ui-test')
    assert.equal(form.client_id, '100497308')
    assert.equal(form.from_ptlogin, '1')
    assert.equal(form.g_tk, String(qr.qqGtk('secret-pskey-value')))
    assert.ok(!JSON.stringify(form).includes('secret-pskey-value'))
  })
  check('authorize 前从 p_uin/pt2gguin/跳转 URL 派生 uin', () => {
    const jar = new Map([['p_uin', 'o12345678'], ['p_skey', 'x']])
    assert.equal(qr.deriveQqUin(jar), '12345678')
    assert.equal(jar.get('uin'), 'o12345678')
    const jar2 = new Map([['pt2gguin', 'o87654321']])
    assert.equal(qr.deriveQqUin(jar2), '87654321')
    assert.equal(qr.deriveQqUin(new Map(), 'https://x/check_sig?uin=11122233&ptsigx=abc'), '11122233')
    assert.equal(qr.deriveQqUin(new Map([['p_uin', 'oabc']])), '')
  })
  check('authorize code/错误码提取（URL 与 HTML）', () => {
    assert.equal(qr.extractAuthorizeCode('https://y.qq.com/portal/wx_redirect.html?code=ABC123xyz_-'), 'ABC123xyz_-')
    assert.equal(qr.extractAuthorizeCode('https://graph.qq.com/oauth2.0/authorize', '<script>location="https://y.qq.com/?code=CODE98765"</script>'), 'CODE98765')
    assert.equal(qr.extractAuthorizeCode('https://graph.qq.com/oauth2.0/authorize', '<html>授权页</html>'), '')
    assert.equal(qr.extractQqErrorCode('', '{"error":100035}'), '100035')
    assert.ok(qr.qqAuthorizeErrorMessage('100035').includes('100035'))
  })
  check('QQLogin musickey 容错提取（req/嵌套/缺失）', () => {
    assert.deepEqual(
      qr.parseMusickeyResponse({ req: { code: 0, data: { musickey: 'MK1', musicid: 123 } } }),
      { musickey: 'MK1', musicid: '123' },
    )
    assert.equal(qr.parseMusickeyResponse({ req_0: { data: { str_musicid: '456', musickey: 'MK2' } } }).musickey, 'MK2')
    assert.deepEqual(qr.parseMusickeyResponse({ req: { code: 1000, data: {} } }), { musickey: '', musicid: '' })
  })
  check('Cookie jar 删除语义与合并 set-cookie 头切分', () => {
    const jar = new Map([['qrsig', 'old'], ['uin', 'o1']])
    qr.mergeSetCookies(jar, ['qrsig=; Path=/', 'p_skey=abc=def; HttpOnly'])
    assert.equal(jar.has('qrsig'), false)
    assert.equal(jar.get('p_skey'), 'abc=def')
    // 模拟无 getSetCookie 的旧运行时：合并头按 token= 切分、Expires 逗号不误切
    const headers = { get: () => 'a=1; Expires=Wed, 21 Oct 2099 07:28:00 GMT; Path=/, b=2; Path=/' }
    const parts = qr.getSetCookies(headers)
    assert.equal(parts.length, 2, JSON.stringify(parts))
    // 票据保护：后续跳同名空值清理/异值覆盖不得删改已收集的 p_skey
    const jar2 = new Map()
    qr.mergeSetCookies(jar2, ['p_skey=first; Domain=graph.qq.com; Path=/'])
    qr.mergeSetCookies(jar2, ['p_skey=; Domain=y.qq.com; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT'])
    assert.equal(jar2.get('p_skey'), 'first')
    qr.mergeSetCookies(jar2, ['p_skey=other-domain-value; Domain=y.qq.com; Path=/'])
    assert.equal(jar2.get('p_skey'), 'first')
  })
  check('authorize 回调与注册值逐字一致（surl 不编码）', () => {
    const jar = new Map([['p_skey', 'x']])
    const form = qr.buildQqAuthorizeForm(jar, 1700000000000, 'ui-test')
    assert.equal(form.redirect_uri, 'https://y.qq.com/portal/wx_redirect.html?login_type=1&surl=https://y.qq.com/')
    assert.equal(qr.QQ_REDIRECT_URI, form.redirect_uri)
  })
  check('check_sig 单跳参数重组与跳转解析', () => {
    const url = qr.buildQqCheckSigUrl('12345678', 'SIGX')
    const u = new URL(url)
    assert.equal(u.hostname, 'ssl.ptlogin2.graph.qq.com')
    assert.equal(u.searchParams.get('uin'), '12345678')
    assert.equal(u.searchParams.get('ptsigx'), 'SIGX')
    assert.equal(u.searchParams.get('service'), 'ptqrlogin')
    assert.equal(u.searchParams.get('pt_3rd_aid'), '100497308')
    assert.deepEqual(
      qr.parseQqCheckSigParams('https://ssl.ptlogin2.graph.qq.com/check_sig?uin=12345678&service=ptqrlogin&ptsigx=ABC&s_url=x'),
      { uin: '12345678', ptsigx: 'ABC' },
    )
    assert.deepEqual(qr.parseQqCheckSigParams('not-a-url'), { uin: '', ptsigx: '' })
  })
  check('ptqrlogin 轮询超时不小于慢响应量级（防 8s 掐断饿死）', () => {
    assert.ok(qr.QQ_POLL_TIMEOUT_MS >= 20000, String(qr.QQ_POLL_TIMEOUT_MS))
  })
  check('诊断串脱敏：只含阶段/状态码/Cookie 名，清洗特殊字符', () => {
    const d = qr.formatQrDiagnostic('authorize-post', {
      status: 200, errorCode: '100035', cookies: 'p_skey,uin', note: 'a b;c=d<e>',
    })
    assert.ok(d.startsWith('stage=authorize-post '))
    assert.ok(d.includes('errorCode=100035'))
    assert.ok(d.includes('cookies=p_skey,uin'))
    assert.ok(!/[ ;=<>]/.test(d.split('note=')[1]), d)
  })
}

// --- 搜索部分关键词：never 前缀召回不被同名歌误杀 ---
{
  check('shouldNarrowToExactTitle：never 不收窄、完整歌名收窄', () => {
    assert.equal(ms.shouldNarrowToExactTitle('never', true), false)
    assert.equal(ms.shouldNarrowToExactTitle('never see', true), false)
    assert.equal(ms.shouldNarrowToExactTitle('Come Back To Me', true), true)
    assert.equal(ms.shouldNarrowToExactTitle('晴天', true), true)
    assert.equal(ms.shouldNarrowToExactTitle('never', false), false)
  })
  check('relevanceScore：精确 > 前缀 > 包含，平台名次加权', () => {
    const target = song({ src: 'qq', key: 'q-never', title: 'Never See Me Again', artist: 'Goostavo', album: 'Never See Me Again', durationSec: 200, rank: 1 })
    const exact = song({ src: 'netease', key: 'n-never', title: 'Never', artist: 'SimorE', album: 'Never', durationSec: 200, rank: 4 })
    const contains = song({ src: 'netease', key: 'n-now', title: 'Now or Never', artist: 'X', album: 'A', durationSec: 200, rank: 0 })
    const artistOnly = song({ src: 'netease', key: 'n-life', title: 'Life Letters', artist: 'Never Get Used To People', album: 'A', durationSec: 200, rank: 0 })
    assert.ok(ms.relevanceScore(exact, 'never') > ms.relevanceScore(target, 'never'))
    assert.ok(ms.relevanceScore(target, 'never') > ms.relevanceScore(contains, 'never'))
    assert.ok(ms.relevanceScore(target, 'never') > ms.relevanceScore(artistOnly, 'never'))
    // 多词部分关键词分词覆盖
    assert.ok(ms.relevanceScore(target, 'never see') > ms.relevanceScore(contains, 'never see'))
    // 原唱过滤保留：同名组只留原唱，前缀标题独立成组不被误杀
    const kept = ms.filterOriginalArtists([target, song({ title: 'Never See Me Again', artist: '翻唱者', album: '', durationSec: 201, rank: 9 })])
    assert.ok(kept.some((x) => x.artist === 'Goostavo'))
  })
  check('collectOriginals relaxed：部分歌名/部分歌手召回，原唱闸门不变', () => {
    const pool = [
      song({ src: 'qq', key: 'q1', title: '修炼爱情', artist: '林俊杰', album: '因你而在', durationSec: 281, rank: 0 }),
      song({ src: 'netease', key: 'n1', title: '修炼爱情', artist: '翻唱者', album: '', durationSec: 280, rank: 5 }),
      song({ src: 'qq', key: 'q2', title: '晴天', artist: '周杰伦', album: '叶惠美', durationSec: 269, rank: 1 }),
      song({ src: 'netease', key: 'n2', title: '晴天', artist: '周杰伦', album: '叶惠美', durationSec: 269, rank: 0 }),
    ]
    // 漏字部分歌名「修炼情」：池里另有标题恰含该 token 的歌时，strict 的
    // titleToken 过滤会把「修炼爱情」丢掉；relaxed 靠 bigram 重叠
    // （修炼/炼情 对 修炼爱情 = 1/2）召回，且只留原唱
    pool.push(song({ src: 'qq', key: 'q3', title: '修炼情歌', artist: '某歌手', album: '某专辑', durationSec: 240, rank: 2 }))
    const strict = ms.collectOriginals(pool, '修炼情', 12, false)
    const relaxed = ms.collectOriginals(pool, '修炼情', 12, true)
    assert.ok(relaxed.some((x) => x.title === '修炼爱情' && x.artist === '林俊杰'))
    assert.ok(!relaxed.some((x) => x.artist === '翻唱者'))
    assert.ok(!strict.some((x) => x.title === '修炼爱情'))
    assert.ok(relaxed.length > strict.length)
    // 部分歌手名「周杰」：relaxed 按包含补认歌手 token
    const byArtist = ms.collectOriginals(pool, '周杰', 12, true)
    assert.ok(byArtist.some((x) => x.title === '晴天' && x.artist === '周杰伦'))
    // 单字中文片段「晴」也能召回
    const single = ms.collectOriginals(pool, '晴', 12, true)
    assert.ok(single.some((x) => x.title === '晴天'))
    // 变体：截断词拆首尾双字/去首去尾
    assert.deepEqual(ms.recallVariants('修炼爱'), ['修炼', '炼爱', '修炼', '炼爱'].filter((v, i, a) => a.indexOf(v) === i))
    assert.ok(ms.partialOverlap('修炼情', '修炼爱情') >= 0.5)
    // 相关性：部分歌手名给分，漏字歌名靠 bigram 排在无关歌前面
    assert.ok(ms.relevanceScore(pool[2], '周杰') > ms.relevanceScore(pool[0], '周杰'))
    assert.ok(ms.relevanceScore(pool[0], '修炼情') > ms.relevanceScore(pool[2], '修炼情'))
  })
}


// --- 本人歌单列表解析（勾选导入） ---
{
  const sync = require('../dist-electron/electron/services/syncPlaylists.js')
  check('网易云本人歌单解析：自建/收藏/我喜欢/私有/封面 https', () => {
    const list = sync.parseNeteaseUserPlaylists({
      playlist: [
        { id: 111, name: '序喜欢的音乐', coverImgUrl: 'http://p1.music.126.net/a.jpg', trackCount: 42, creator: { userId: 999 }, specialType: 5 },
        { id: 222, name: '我的歌单', coverImgUrl: 'https://p1.music.126.net/b.jpg', trackCount: 7, creator: { userId: 999 }, privacy: 10 },
        { id: 333, name: '收藏的歌单', coverImgUrl: '', trackCount: 9, creator: { userId: 555 } },
        { id: 222, name: '重复', creator: { userId: 999 } },
        { name: '无 id' },
      ],
    }, '999')
    assert.equal(list.length, 3)
    assert.deepEqual(list.map((x) => x.kind), ['liked', 'created', 'subscribed'])
    assert.equal(list[0].id, 'netease:111')
    assert.ok(list[0].coverUrl.startsWith('https://'))
    assert.equal(list[1].isPrivate, true)
    assert.equal(list[0].trackCount, 42)
  })
  check('QQ 本人歌单解析：disslist/封面/曲数/dirid 不误当 dissid', () => {
    const list = sync.parseQqUserPlaylists({
      code: 0,
      data: { disslist: [
        { dissid: 1234567890, dissname: '新建歌单1', diss_cover: 'http://y.gtimg.cn/a.jpg', song_cnt: 88, dirid: 0 },
        { dissid: '1234567890', dissname: '我喜欢', logo: 'https://y.gtimg.cn/b.jpg', songnum: 12, dirid: 201 },
        { dirid: 202, dissname: '只有目录号不是歌单' },
        { dissid: 1234567890, dissname: '重复' },
      ] },
    }, 'created')
    assert.equal(list.length, 2)
    assert.equal(list[0].id, 'qq:1234567890')
    assert.equal(list[0].trackCount, 88)
    assert.ok(list[0].coverUrl.startsWith('https://'))
    assert.equal(list[1].kind, 'liked')
    assert.deepEqual(sync.parseQqUserPlaylists(null, 'created'), [])
    assert.deepEqual(sync.parseNeteaseUserPlaylists({}, '1'), [])
  })
  await assert.rejects(() => sync.listUserPlaylists('qq', ''), /未登录/)
  await assert.rejects(() => sync.fetchUserPlaylistById('qq', 'uin=o12345678', 'not-a-number'), /不合法/)
  passed++
  console.log('ok - 本人歌单列表未登录/id 不合法报错')
}

if (process.argv.includes('--live')) {
  const hits = await ms.aggregateSearch('晴天 周杰伦', 5)
  console.log('live aggregateSearch 晴天 周杰伦 ->', hits)
  assert.ok(hits.every((h) => h.src === 'qq' || h.src === 'netease'), '只应有 QQ/网易云')
  assert.ok(hits.every((h) => !ms.isVersiony(h.title)), '搜索结果不应含非原版版本')
  const neverHits = await ms.aggregateSearch('never', 15)
  console.log('live aggregateSearch never ->', neverHits.map((h) => `${h.src}:${h.title}/${h.artist}`))
  assert.ok(neverHits.some((h) => /never see me again/i.test(h.title)), '搜 never 应能搜出 Never See Me Again')
  const matched = await ms.findMatchedSong('晴天', '周杰伦', 269_000, '叶惠美', {})
  console.log('live findMatchedSong 晴天 ->', matched)
  const { qqLyrics } = require('../dist-electron/electron/api/sources/qq.js')
  const { lyric } = await qqLyrics('0039MnYb0qxYhV')
  console.log('live qqLyrics lines ->', parseLrc(lyric).length)
}

console.log(`\n${passed} checks passed`)
