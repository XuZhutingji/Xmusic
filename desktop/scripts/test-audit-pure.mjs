/**
 * 3.14 审计修复回归断言（不联网，走 dist-electron 与 stage 脚本同口径）：
 *   1. 扫码诊断串脱敏，不透出票据值
 *   2. QQ / 网易云轮询过期码映射
 *   3. 过期会员时间戳不判会员、有效时间戳/会员值判会员
 *   4. 部分关键词变体召回
 *   5. 原唱闸门：只保留同版原唱，排除翻唱/Live 等变体
 * 用法：npm run build:electron && npm run test:audit-pure
 */
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const results = []
function record(name, ok, detail = '') {
  results.push({ name, ok })
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${name} | ${detail}`)
}
function assertEqual(name, actual, expected) {
  record(name, actual === expected, `${JSON.stringify(actual)} === ${JSON.stringify(expected)}`)
}

try {
  const { formatQrDiagnostic, mapQqQrCode, mapNeteaseQrCode, qqVipValueFromInfo } = require('../dist-electron/electron/services/qrLogin.js')
  const { collectOriginals, recallVariants } = require('../dist-electron/electron/services/musicSource.js')

  // 1. 诊断脱敏
  const secret = 'QmKeystSECRET_TICKET_9F2A7C'
  const diag = formatQrDiagnostic('poll', { ticket: secret, ok: true })
  record('诊断串脱敏票据值', !diag.includes(secret), diag)

  // 2. 过期/错误码映射
  assertEqual('QQ 65 → expired', mapQqQrCode('65'), 'expired')
  assertEqual('QQ 未知码 → error', mapQqQrCode('99999'), 'error')
  assertEqual('网易云 800 → expired', mapNeteaseQrCode(800), 'expired')
  assertEqual('网易云 801 → waiting', mapNeteaseQrCode(801), 'waiting')

  // 3. 过期会员判定
  const nowSec = Math.floor(Date.now() / 1000)
  assertEqual('过期 vip_end_time 不判会员', qqVipValueFromInfo({ vip_end_time: nowSec - 3600 }), 0)
  assertEqual('有效 vip_end_time 判会员', qqVipValueFromInfo({ vip_end_time: nowSec + 3600 }), 1)
  assertEqual('有效 vip_valid 判会员', qqVipValueFromInfo({ vip_valid: 1 }), 1)

  // 4. 部分关键词变体召回
  const variants = recallVariants('修炼爱 周杰')
  record(
    '变体召回拆词/双字变体',
    variants.includes('修炼爱') && variants.includes('周杰') && variants.includes('修炼') && !variants.includes('修炼爱 周杰'),
    variants.join(','),
  )

  // 5. 原唱闸门
  const pool = [
    { src: 'qq', key: 'orig', title: '晴天', artist: '周杰伦', album: '叶惠美', durationSec: 269, coverUrl: 'https://example.com/a.jpg', rank: 0 },
    { src: 'netease', key: 'cover', title: '晴天 (Cover)', artist: '周杰伦', album: '翻唱集', durationSec: 270, coverUrl: 'https://example.com/b.jpg', rank: 1 },
    { src: 'netease', key: 'live', title: '晴天 (Live)', artist: '周杰伦', album: '现场', durationSec: 300, coverUrl: 'https://example.com/c.jpg', rank: 2 },
  ]
  const originals = collectOriginals(pool, '晴天 周杰伦', 5, false)
  record('原唱闸门保留原唱', originals.some((s) => s.key === 'orig'), originals.map((s) => s.key).join(','))
  record('原唱闸门排除翻唱/Live', !originals.some((s) => s.key === 'cover' || s.key === 'live'), originals.map((s) => s.key).join(','))
} catch (err) {
  record('加载 dist-electron 断言目标', false, String(err))
}

const failed = results.filter((r) => !r.ok).length
console.log(`\n通过 ${results.length - failed}/${results.length} 项`)
process.exit(failed ? 1 : 0)
