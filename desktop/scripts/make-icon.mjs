#!/usr/bin/env node
/**
 * 纯 Node 版图标生成器（无需 Pillow）：按 scripts/make-icon.py 的同一视觉规格
 * 生成 build/icon.ico，含 256/128/64/48/32/16 六档尺寸。
 * 视觉：深空圆角底 + 青蓝(#6c8cff)渐变脉冲波纹 + 中心亮点。
 * 256 档用 PNG 压缩条目，其余档用 32 位 BMP 条目（兼容 rcedit/Windows 资源）。
 */
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'

const SIZE = 256
const SS = 4
const HERE = path.dirname(fileURLToPath(import.meta.url))
const OUT_DIR = path.resolve(HERE, '..', 'build')
const OUT_ICO = path.join(OUT_DIR, 'icon.ico')

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v)

/** 按 make-icon.py 规格绘制一张 size x size 的 RGBA 图（内部 4x 超采样）。 */
function render(size) {
  const s = size * SS
  const hi = new Uint8Array(s * s * 4)
  const cx = s * 0.5
  const cy = s * 0.5
  const radius = s * 0.22
  const hw = s * 0.5
  const wArc = s * 0.022
  const arcs = [
    { r: s * 0.40, color: [169, 189, 255] },
    { r: s * 0.40 * (0.56 / 0.78), color: [108, 140, 255] },
    { r: s * 0.40 * (0.36 / 0.78), color: [74, 95, 216] },
  ]
  const startDeg = 100
  const endDeg = 340
  const glowCx = s * 0.5
  const glowCy = s * 0.42
  const glowR = s * 0.55
  const haloC = s * 0.10
  const coreR = s * 0.055

  const over = (i, r, g, b, a) => {
    if (a <= 0) return
    const o = i * 4
    const da = hi[o + 3] / 255
    const oa = a + da * (1 - a)
    if (oa <= 0) return
    hi[o] = (r * a + hi[o] * da * (1 - a)) / oa
    hi[o + 1] = (g * a + hi[o + 1] * da * (1 - a)) / oa
    hi[o + 2] = (b * a + hi[o + 2] * da * (1 - a)) / oa
    hi[o + 3] = oa * 255
  }

  for (let y = 0; y < s; y++) {
    const ty = y / s
    const bgR = 13 + (9 - 13) * ty
    const bgG = 18 + (12 - 18) * ty
    const bgB = 28 + (19 - 28) * ty
    for (let x = 0; x < s; x++) {
      const i = y * s + x
      // 圆角蒙版（SDF）
      const px = Math.abs(x + 0.5 - cx) - (hw - radius)
      const py = Math.abs(y + 0.5 - cy) - (hw - radius)
      const ox = Math.max(px, 0)
      const oy = Math.max(py, 0)
      const dist = Math.sqrt(ox * ox + oy * oy + Math.min(Math.max(px, py), 0) ** 2)
      if (dist > radius) continue
      const a = clamp01(radius - dist + 0.5)
      over(i, bgR, bgG, bgB, a)

      // 内辉光（中心偏上）
      const gd = Math.hypot(x + 0.5 - glowCx, y + 0.5 - glowCy)
      if (gd < glowR) {
        const ga = (38 * (1 - gd / glowR)) / 255
        over(i, 108, 140, 255, ga * a)
      }

      // 三条脉冲圆弧（100°→340°，顺时针，原图方向）
      const dx = x + 0.5 - cx
      const dy = y + 0.5 - cy
      const rr = Math.hypot(dx, dy)
      let deg = (Math.atan2(dy, dx) * 180) / Math.PI
      if (deg < 0) deg += 360
      if (deg >= startDeg && deg <= endDeg) {
        for (const arc of arcs) {
          if (rr >= arc.r - wArc && rr <= arc.r) {
            const [r, g, b] = arc.color
            over(i, r, g, b, a)
          }
        }
      }

      // 中心脉冲点：光晕 + 白色亮核
      if (rr <= haloC) over(i, 108, 140, 255, (110 / 255) * a)
      if (rr <= coreR) over(i, 244, 248, 255, a)
    }
  }

  // 预乘 alpha 做 SSxSS 盒式降采样
  const out = new Uint8Array(size * size * 4)
  const n = SS * SS
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const o = ((y * SS + sy) * s + (x * SS + sx)) * 4
          const pa = hi[o + 3] / 255
          r += hi[o] * pa
          g += hi[o + 1] * pa
          b += hi[o + 2] * pa
          a += pa
        }
      }
      const o = (y * size + x) * 4
      if (a > 0) {
        out[o] = Math.round(r / a)
        out[o + 1] = Math.round(g / a)
        out[o + 2] = Math.round(b / a)
        out[o + 3] = Math.round((a / n) * 255)
      }
    }
  }
  return out
}

// ---- PNG 编码（RGBA8） ----
const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()
function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(td), 0)
  return Buffer.concat([len, td, crc])
}
function encodePng(size, rgba) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  const raw = Buffer.alloc(size * (1 + size * 4))
  for (let y = 0; y < size; y++) {
    raw[y * (1 + size * 4)] = 0
    Buffer.from(rgba.buffer, rgba.byteOffset + y * size * 4, size * 4).copy(raw, y * (1 + size * 4) + 1)
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

// ---- BMP(ICO 内 32bpp BGRA + AND mask) 编码 ----
function encodeBmpEntry(size, rgba) {
  const header = Buffer.alloc(40)
  header.writeUInt32LE(40, 0)
  header.writeInt32LE(size, 4)
  header.writeInt32LE(size * 2, 8) // XOR + AND
  header.writeUInt16LE(1, 12)
  header.writeUInt16LE(32, 14)
  header.writeUInt32LE(0, 16)
  header.writeUInt32LE(size * size * 4, 20)
  const xor = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++) {
    const sy = size - 1 - y // bottom-up
    for (let x = 0; x < size; x++) {
      const src = (sy * size + x) * 4
      const dst = (y * size + x) * 4
      xor[dst] = rgba[src + 2]
      xor[dst + 1] = rgba[src + 1]
      xor[dst + 2] = rgba[src]
      xor[dst + 3] = rgba[src + 3]
    }
  }
  const maskRow = Math.ceil(size / 32) * 4
  const and = Buffer.alloc(maskRow * size) // 全 0：由 alpha 通道决定透明
  return Buffer.concat([header, xor, and])
}

function buildIco(entries) {
  const head = Buffer.alloc(6)
  head.writeUInt16LE(0, 0)
  head.writeUInt16LE(1, 2)
  head.writeUInt16LE(entries.length, 4)
  const dir = Buffer.alloc(entries.length * 16)
  let offset = 6 + dir.length
  entries.forEach((e, i) => {
    const o = i * 16
    dir[o] = e.size === 256 ? 0 : e.size
    dir[o + 1] = e.size === 256 ? 0 : e.size
    dir[o + 2] = 0
    dir[o + 3] = 0
    dir.writeUInt16LE(1, o + 4)
    dir.writeUInt16LE(32, o + 6)
    dir.writeUInt32LE(e.data.length, o + 8)
    dir.writeUInt32LE(offset, o + 12)
    offset += e.data.length
  })
  return Buffer.concat([head, dir, ...entries.map((e) => e.data)])
}

function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true })
  const sizes = [256, 128, 64, 48, 32, 16]
  const entries = sizes.map((size) => {
    const rgba = render(size)
    const data = size === 256 ? encodePng(size, rgba) : encodeBmpEntry(size, rgba)
    return { size, data }
  })
  const ico = buildIco(entries)
  fs.writeFileSync(OUT_ICO, ico)
  console.log('written:', OUT_ICO, ico.length, 'bytes')

  // 回读校验
  const count = ico.readUInt16LE(4)
  const got = []
  for (let i = 0; i < count; i++) {
    const w = ico[6 + i * 16]
    got.push(w === 0 ? 256 : w)
    const off = ico.readUInt32LE(6 + i * 16 + 12)
    const len = ico.readUInt32LE(6 + i * 16 + 8)
    if (len === 0 || off + len > ico.length) throw new Error('ICO 条目偏移越界')
  }
  got.sort((a, b) => a - b)
  console.log('ico entries:', count, 'sizes:', got.join(','))
  if (count !== 6 || got.join(',') !== '16,32,48,64,128,256') throw new Error('尺寸档不完整')
  console.log('icon check OK')
}

main()
