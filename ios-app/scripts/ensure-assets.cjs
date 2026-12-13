// 二进制资源以 .b64 文本存仓库（快照推送不支持二进制），构建前还原。
// 大文件（如 ort wasm 的 b64 约 32MB，超过单次快照推送上限）拆成
// .b64.part01/.part02/... 分片存放，这里按序拼回再解码。
const fs = require('fs')
const path = require('path')
for (const name of ['bunny-icon.png', 'fonts/MaShanZheng.woff2', 'ort/ort-wasm-simd-threaded.jsep.wasm', 'ort/ort-wasm-simd-threaded.jsep.mjs']) {
  const file = path.join(__dirname, '..', 'src', 'assets', name)
  if (fs.existsSync(file)) continue
  const b64 = file + '.b64'
  let text = null
  const dir0 = path.dirname(file)
  const prefix0 = path.basename(file) + '.b64.part'
  const parts0 = fs.existsSync(dir0) ? fs.readdirSync(dir0).filter((f) => f.startsWith(prefix0)).sort() : []
  if (parts0.length) {
    text = parts0.map((f) => fs.readFileSync(path.join(dir0, f), 'utf8')).join('')
    console.log('joined ' + parts0.length + ' b64 parts for ' + name)
  } else if (fs.existsSync(b64)) {
    text = fs.readFileSync(b64, 'utf8')
  } else {
    const dir = path.dirname(file)
    const prefix = path.basename(file) + '.b64.part'
    const parts = fs.existsSync(dir)
      ? fs.readdirSync(dir).filter((f) => f.startsWith(prefix)).sort()
      : []
    if (parts.length) {
      text = parts.map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('')
      console.log('joined ' + parts.length + ' b64 parts for ' + name)
    }
  }
  if (text) {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, Buffer.from(text.replace(/\s/g, ''), 'base64'))
    console.log('restored ' + name + ' from .b64')
  } else {
    console.error('MISSING asset (no file, no .b64, no parts): ' + name)
    process.exitCode = 1
  }
}
