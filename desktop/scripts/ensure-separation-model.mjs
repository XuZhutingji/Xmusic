// 打包前确保人声分离模型已在 resources/models，electron-builder 会把它
// 作为 extraResources 打进安装包。用户装完即可用，运行时不再下载。
// 模型缺失或校验不符时才在构建机上补齐，并强制 SHA-256 校验。
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const MODEL = {
  fileName: 'UVR-MDX-NET-Voc_FT.onnx',
  url: 'https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models/UVR-MDX-NET-Voc_FT.onnx',
  sha256: '534b2070fcc7df514b13ef660dc8cbb328679c2374d04354a5c42bb14ecce111',
  sizeBytes: 66762490,
}

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const target = join(root, 'resources', 'models', MODEL.fileName)

function isValid(path) {
  if (!existsSync(path)) return false
  const data = readFileSync(path)
  return data.length === MODEL.sizeBytes
    && createHash('sha256').update(data).digest('hex') === MODEL.sha256
}

if (isValid(target)) {
  console.log(`separation model ready: ${target}`)
  process.exit(0)
}

mkdirSync(dirname(target), { recursive: true })
const sources = [
  `https://ghproxy.net/${MODEL.url}`,
  `https://gh-proxy.com/${MODEL.url}`,
  MODEL.url,
]

let lastError = null
for (const source of sources) {
  try {
    console.log(`downloading separation model for installer: ${source}`)
    const response = await fetch(source, { signal: AbortSignal.timeout(120000) })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const data = Buffer.from(await response.arrayBuffer())
    const hash = createHash('sha256').update(data).digest('hex')
    if (data.length !== MODEL.sizeBytes || hash !== MODEL.sha256) {
      throw new Error(`model verification failed: ${data.length} bytes, sha256 ${hash}`)
    }
    const temporary = `${target}.part`
    writeFileSync(temporary, data)
    renameSync(temporary, target)
    console.log(`separation model ready: ${target}`)
    process.exit(0)
  } catch (error) {
    lastError = error
    console.warn(`separation model source failed: ${error instanceof Error ? error.message : String(error)}`)
  }
}

throw lastError ?? new Error('separation model download failed')
