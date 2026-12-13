// 二进制资源以 .b64 文本存仓库（快照推送不支持二进制），构建前还原。
// 大文件（如 ort wasm 的 b64 约 32MB，超过单次快照推送上限）拆成
// .b64.part01/.part02/... 分片存放，这里按序拼回再解码。
//
// 人声分离模型 UVR-MDX-NET-Voc_FT.onnx（约 64MB）出厂随包：
// b64 后约 89MB、按 1.5MB 分片要约 60 片，推送/仓库膨胀都太重，
// 改为构建时（本地/Codemagic 都有网，npm ci 本来就要联网）从官方
// 发布地址下载并 SHA-256 校验后放入 src/assets/models/，再由 Vite
// 打进 dist 随 IPA/APK 出厂——用户侧零下载。若将来放了 .b64 分片，
// 优先用分片还原，不联网。模型文件本身不入仓（见 .gitignore）。
const fs = require('fs')
const path = require('path')
const https = require('https')
const crypto = require('crypto')

const ASSETS_DIR = path.join(__dirname, '..', 'src', 'assets')

function restoreFromB64(name) {
  const file = path.join(ASSETS_DIR, name)
  if (fs.existsSync(file)) return true
  const dir = path.dirname(file)
  const prefix = path.basename(file) + '.b64.part'
  const parts = fs.existsSync(dir)
    ? fs.readdirSync(dir).filter((f) => f.startsWith(prefix)).sort()
    : []
  let text = null
  if (parts.length) {
    text = parts.map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('')
    console.log('joined ' + parts.length + ' b64 parts for ' + name)
  } else if (fs.existsSync(file + '.b64')) {
    text = fs.readFileSync(file + '.b64', 'utf8')
  }
  if (!text) return false
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(file, Buffer.from(text.replace(/\s/g, ''), 'base64'))
  console.log('restored ' + name + ' from .b64')
  return true
}

for (const name of ['bunny-icon.png', 'fonts/MaShanZheng.woff2', 'ort/ort-wasm-simd-threaded.jsep.wasm', 'ort/ort-wasm-simd-threaded.jsep.mjs']) {
  if (!restoreFromB64(name)) {
    console.error('MISSING asset (no file, no .b64, no parts): ' + name)
    process.exitCode = 1
  }
}

// 与 src/services/mdx.ts 的 SEP_MODEL 保持一致
const MODEL = {
  name: 'models/UVR-MDX-NET-Voc_FT.onnx',
  url: 'https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models/UVR-MDX-NET-Voc_FT.onnx',
  sha256: '534b2070fcc7df514b13ef660dc8cbb328679c2374d04354a5c42bb14ecce111',
  sizeBytes: 66762490,
}

function download(url, destPart, redirectsLeft) {
  return new Promise((resolve, reject) => {
    https
      .get(url, { headers: { 'user-agent': 'xmusic-build' } }, (res) => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
          res.resume()
          if (redirectsLeft <= 0) return reject(new Error('too many redirects'))
          return resolve(download(res.headers.location, destPart, redirectsLeft - 1))
        }
        if (res.statusCode !== 200) {
          res.resume()
          return reject(new Error('HTTP ' + res.statusCode + ' for ' + url))
        }
        const hash = crypto.createHash('sha256')
        let received = 0
        const out = fs.createWriteStream(destPart)
        res.on('data', (chunk) => {
          hash.update(chunk)
          received += chunk.length
        })
        res.pipe(out)
        out.on('finish', () => out.close(() => resolve({ received, sha256: hash.digest('hex') })))
        out.on('error', reject)
        res.on('error', reject)
      })
      .on('error', reject)
  })
}

async function ensureModel() {
  const file = path.join(ASSETS_DIR, MODEL.name)
  if (fs.existsSync(file) && fs.statSync(file).size === MODEL.sizeBytes) {
    console.log('bundled model present: ' + MODEL.name + ' (' + MODEL.sizeBytes + ' bytes)')
    return
  }
  // 有 b64 分片就先用分片（离线构建路径），校验不过再联网下载
  if (fs.existsSync(file)) fs.unlinkSync(file) // 尺寸不对的残文件先清掉
  if (restoreFromB64(MODEL.name) && fs.statSync(file).size === MODEL.sizeBytes) return
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const part = file + '.part'
  let lastError = null
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      console.log('downloading bundled model (attempt ' + attempt + '): ' + MODEL.url)
      const { received, sha256 } = await download(MODEL.url, part, 5)
      if (received !== MODEL.sizeBytes) throw new Error('size mismatch: ' + received + ' != ' + MODEL.sizeBytes)
      if (sha256 !== MODEL.sha256) throw new Error('sha256 mismatch: ' + sha256)
      fs.renameSync(part, file)
      console.log('bundled model ready: ' + MODEL.name + ' sha256 verified')
      return
    } catch (e) {
      lastError = e
      console.error('model download attempt ' + attempt + ' failed: ' + e.message)
      try { fs.unlinkSync(part) } catch { /* 无残文件 */ }
    }
  }
  console.error('MISSING bundled model, download failed: ' + (lastError && lastError.message))
  process.exitCode = 1
}

ensureModel()
