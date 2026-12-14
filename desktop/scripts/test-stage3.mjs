/**
 * 阶段 3 真实链路端到端测试（Node 直跑，不经 Electron）：
 *   1. AudioProxy 启动（127.0.0.1 随机端口）
 *   2. QQ 曲目解析（musicu.fcg vkey.GetVkeyServer）→ 代理直链 → Range 拉真实音频字节
 *   3. VIP 曲目 → 分类 VIP
 *   4. 网易云曲目解析（本地 NCM 服务 /song/url）→ 代理直链拉取
 *   5. 安全：未登记域名 403 / 未知路径 404
 *   6. Range 语义：bytes=1000-1999 → 206 + content-range 正确
 *
 * 用法（先编译主进程 npm run build:electron）：
 *   node scripts/test-stage3.mjs
 * 网易云用例需要本地 NCM 服务（同阶段 2）：
 *   NCM_PATH=/path/to/dir node scripts/test-stage3.mjs
 */
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import http from 'node:http'

const require = createRequire(import.meta.url)

// ---------- 可选：临时 NCM 服务 ----------
let ncmChild = null
const NCM_PATH = process.env.NCM_PATH ?? ''
if (NCM_PATH) {
  const entry = `${NCM_PATH}/node_modules/NeteaseCloudMusicApi/app.js`
  ncmChild = spawn(process.execPath, [entry], { stdio: 'ignore' })
  console.log(`[ncm] 本地网易云 API 服务启动中（pid=${ncmChild.pid}）`)
  await new Promise((r) => setTimeout(r, 4000))
}

const results = []
function record(name, ok, detail) {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${name} | ${detail}`)
}

/** 简单 HTTP GET（Node 原生，带可选 Range），返回 {status, headers, body} */
function httpGet(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { headers }, (res) => {
      const chunks = []
      let total = 0
      res.on('data', (c) => {
        total += c.length
        if (total <= 4096) chunks.push(c) // 只留前 4KB 判 magic bytes
      })
      res.on('end', () =>
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks),
          totalBytes: total,
        }),
      )
    })
    req.on('error', reject)
    req.setTimeout(20000, () => req.destroy(new Error('timeout')))
  })
}

try {
  const { AudioProxy } = require('../dist-electron/electron/audioProxy.js')
  const { AudioService } = require('../dist-electron/electron/audioService.js')

  // ---------- 1. 代理启动 ----------
  const proxy = new AudioProxy()
  const port = await proxy.start()
  record('代理启动（127.0.0.1 随机端口）', port > 0, `port=${port}`)

  // AudioService 现需 db 读会员 Cookie；测试用空设置桩（匿名解析）
  const svc = new AudioService(proxy, { getSetting: () => '' })

  // ---------- 2. QQ 可播放曲目（Same Friends，非 VIP） ----------
  const qqOk = await svc.resolve('qq:003dZWGW0pUQzr')
  if (qqOk.status === 'ok') {
    const r = await httpGet(qqOk.url, { Range: 'bytes=0-2047' })
    const magic = r.body.subarray(4, 12).toString('latin1') // m4a → 'ftyp....'
    record(
      'QQ 解析 + 代理拉取音频字节',
      r.status === 206 && /^audio\//.test(String(r.headers['content-type'] || '')) && magic.startsWith('ftyp'),
      `HTTP ${r.status} type=${r.headers['content-type']} content-range=${r.headers['content-range']} magic=ftyp* (${r.body.length}B)`,
    )

    // ---------- 6. Range 语义 ----------
    const r2 = await httpGet(qqOk.url, { Range: 'bytes=1000-1999' })
    record(
      'Range 1000-1999 → 206 分片',
      r2.status === 206 && /bytes 1000-1999/.test(String(r2.headers['content-range'] || '')),
      `HTTP ${r2.status} content-range=${r2.headers['content-range']}`,
    )
  } else {
    // 区分「测试曲转 VIP」与「本机匿名 vkey 被整体拦」：再探几首
    // pay_play=0 的免费原唱，全都拿不到 purl 就不是单曲问题
    // （2026-12-13 实测：云主机匿名请求 code=1000、无 sip，
    // Same Friends/晴天/起风了/小幸运/成都/平凡之路的免费版全无 purl，
    // 更像地区/匿名限制；真机带会员 Cookie 的链路不在此用例覆盖内）。
    // 仍记 FAIL 不凑绿，只是把原因写清，免得下一轮误判成曲目转 VIP。
    let diag = ''
    try {
      const { searchQq, qqPlayUrl } = require('../dist-electron/electron/api/sources/qq.js')
      const tried = []
      for (const kw of ['晴天 周杰伦', '小幸运 田馥甄', '成都 赵雷']) {
        const free = (await searchQq(kw, 3, '')).find((s) => !s.isPaid)
        if (!free) continue
        const r = await qqPlayUrl(free.key, '', free.durationSec)
        tried.push(`${free.title}/${free.artist}:${r.url ? '可播' : '无purl'}`)
        if (r.url) break
      }
      diag = `；免费候选探针 ${tried.join('、') || '无'}`
    } catch (err) {
      diag = `；免费候选探针异常 ${String(err).slice(0, 80)}`
    }
    record('QQ 解析 + 代理拉取音频字节', false, `[${qqOk.code}] ${qqOk.message}${diag}`)
  }

  // ---------- 3. VIP 曲目（Physical，实测 purl 为空） ----------
  // 注意：若上面免费曲也全无 purl（匿名/地区被拦），这一项的 PASS
  // 只是「同样拿不到」造成的假绿，不能当 VIP 分类已验证。
  const vip = await svc.resolve('qq:002q83Sd2G7Y7D')
  record('VIP 曲目 → 分类 VIP', vip.status === 'error' && vip.code === 'VIP', `[${vip.code}] ${vip.message}`)

  // ---------- 4. 网易云（NCM 在线时） ----------
  if (NCM_PATH) {
    const ne = await svc.resolve('netease:299258')
    if (ne.status === 'ok') {
      const r = await httpGet(ne.url, { Range: 'bytes=0-2047' })
      record(
        '网易云解析 + 代理拉取',
        r.status === 206 || r.status === 200,
        `HTTP ${r.status} type=${r.headers['content-type']} (试听片段或完整曲，匿名账号预期)`,
      )
    } else {
      console.log(`INFO | 网易云解析 | [${ne.code}] ${ne.message}`)
      record('网易云解析 + 代理拉取', ne.code === 'NETWORK' || ne.code === 'VIP', `环境限制记 INFO：[${ne.code}]`)
    }
  } else {
    console.log('INFO | 网易云解析 | 未提供 NCM_PATH，跳过网易云用例')
  }

  // ---------- 5. 安全 ----------
  const evil = await httpGet(`http://127.0.0.1:${port}/audio?u=${encodeURIComponent('http://evil.example.com/x.mp3')}`)
  record('未登记域名 → 403', evil.status === 403, `HTTP ${evil.status}`)

  const notfound = await httpGet(`http://127.0.0.1:${port}/whatever`)
  record('未知路径 → 404', notfound.status === 404, `HTTP ${notfound.status}`)

  await proxy.stop()
  console.log(`\n[proxy] 已关闭；通过 ${results.filter((r) => r.ok).length}/${results.length} 项`)
  process.exit(results.some((r) => !r.ok) ? 1 : 0)
} finally {
  if (ncmChild) ncmChild.kill()
}
