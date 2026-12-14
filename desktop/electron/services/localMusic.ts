import { createHash } from 'node:crypto'
import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import type { Playlist, Track } from '../../src/shared/ipc'

/**
 * 本地音乐导入（0.7.0）：扫描用户选定文件夹（递归，限深/限量），
 * 手写最小标签解析（无新依赖）：ID3v2.3/v2.4（TIT2/TPE1/TALB/TLEN/APIC）、
 * ID3v1、FLAC Vorbis Comment + PICTURE；其余格式按「歌手 - 歌名」文件名兜底。
 * 曲目 id = local:<路径哈希>，audioUrl 存本地绝对路径，播放经本地代理
 * /local 通道流式输出（Range 支持，见 audioProxy.registerLocalFile）。
 * 同名 .lrc 歌词由 lyrics 服务读取。解析函数导出供单测。
 */

export const LOCAL_AUDIO_EXTS = new Set(['.mp3', '.flac', '.m4a', '.wav', '.ogg', '.aac', '.opus'])
const MAX_FILES = 3000
const MAX_DEPTH = 6
const MAX_COVER_BYTES = 512 * 1024
const TAG_READ_BYTES = 2 * 1024 * 1024

export interface LocalTags {
  title: string
  artist: string
  album: string
  durationMs: number
  coverDataUrl: string
}

export function localTrackId(filePath: string): string {
  return `local:${createHash('sha1').update(filePath).digest('hex').slice(0, 16)}`
}

/** 文件名兜底：「歌手 - 歌名」拆分，无分隔符则整名作歌名（导出供测试） */
export function tagsFromFilename(filePath: string): LocalTags {
  const name = basename(filePath, extname(filePath)).trim()
  const m = name.match(/^(.+?)\s*[-–—]\s*(.+)$/)
  return {
    title: (m ? m[2]! : name) || '未知歌曲',
    artist: m ? m[1]!.trim() : '',
    album: '',
    durationMs: 0,
    coverDataUrl: '',
  }
}

function decodeId3Text(buf: Buffer): string {
  if (buf.length === 0) return ''
  const enc = buf[0]
  const body = buf.subarray(1)
  try {
    if (enc === 3) return body.toString('utf8').replace(/\0.*$/s, '').trim()
    if (enc === 1) {
      // UTF-16 with BOM
      if (body.length >= 2 && body[0] === 0xff && body[1] === 0xfe) {
        return body.subarray(2).toString('utf16le').replace(/\0.*$/s, '').trim()
      }
      if (body.length >= 2 && body[0] === 0xfe && body[1] === 0xff) {
        const swapped = Buffer.alloc(body.length - 2)
        for (let i = 2; i + 1 < body.length; i += 2) {
          swapped[i - 2] = body[i + 1]!
          swapped[i - 1] = body[i]!
        }
        return swapped.toString('utf16le').replace(/\0.*$/s, '').trim()
      }
      return body.toString('utf16le').replace(/\0.*$/s, '').trim()
    }
    if (enc === 2) {
      const swapped = Buffer.alloc(body.length - (body.length % 2))
      for (let i = 0; i + 1 < body.length; i += 2) {
        swapped[i] = body[i + 1]!
        swapped[i + 1] = body[i]!
      }
      return swapped.toString('utf16le').replace(/\0.*$/s, '').trim()
    }
    return body.toString('latin1').replace(/\0.*$/s, '').trim()
  } catch {
    return ''
  }
}

/** ID3v2 解析（v2.3 帧长普通整数 / v2.4 syncsafe，导出供测试） */
export function parseId3v2(buf: Buffer): Partial<LocalTags> {
  const out: Partial<LocalTags> = {}
  if (buf.length < 10 || buf.toString('latin1', 0, 3) !== 'ID3') return out
  const major = buf[3]!
  const tagSize =
    ((buf[6]! & 0x7f) << 21) | ((buf[7]! & 0x7f) << 14) | ((buf[8]! & 0x7f) << 7) | (buf[9]! & 0x7f)
  const end = Math.min(buf.length, 10 + tagSize)
  let pos = 10
  // 扩展头（v2.3 flag 0x40 / v2.4 同）粗略跳过
  if (buf[5]! & 0x40) {
    const extSize = major >= 4 ? ((buf[10]! & 0x7f) << 21) | ((buf[11]! & 0x7f) << 14) | ((buf[12]! & 0x7f) << 7) | (buf[13]! & 0x7f) : buf.readUInt32BE(10) + 4
    pos += Math.max(0, extSize)
  }
  while (pos + 10 <= end) {
    const frameId = buf.toString('latin1', pos, pos + 4)
    if (!/^[A-Z0-9]{4}$/.test(frameId)) break
    let frameSize: number
    if (major >= 4) {
      frameSize =
        ((buf[pos + 4]! & 0x7f) << 21) | ((buf[pos + 5]! & 0x7f) << 14) | ((buf[pos + 6]! & 0x7f) << 7) | (buf[pos + 7]! & 0x7f)
    } else {
      frameSize = buf.readUInt32BE(pos + 4)
    }
    const frameStart = pos + 10
    const frameEnd = Math.min(end, frameStart + frameSize)
    if (frameSize <= 0 || frameStart >= end) break
    const frame = buf.subarray(frameStart, frameEnd)
    if (frameId === 'TIT2') out.title = decodeId3Text(frame)
    else if (frameId === 'TPE1') out.artist = decodeId3Text(frame)
    else if (frameId === 'TALB') out.album = decodeId3Text(frame)
    else if (frameId === 'TLEN') {
      const ms = Number(decodeId3Text(frame))
      if (Number.isFinite(ms) && ms > 0) out.durationMs = Math.round(ms)
    } else if (frameId === 'APIC' && frame.length > 4) {
      const enc = frame[0]!
      let i = 1
      while (i < frame.length && frame[i] !== 0) i++ // mime
      const mime = frame.toString('latin1', 1, i) || 'image/jpeg'
      i += 1 // mime 终止符
      i += 1 // picture type
      // description（UTF-16 双字节终止 / 其余单字节）
      if (enc === 1 || enc === 2) {
        while (i + 1 < frame.length && !(frame[i] === 0 && frame[i + 1] === 0)) i += 2
        i += 2
      } else {
        while (i < frame.length && frame[i] !== 0) i++
        i += 1
      }
      const img = frame.subarray(i)
      if (img.length > 0 && img.length <= MAX_COVER_BYTES) {
        out.coverDataUrl = `data:${mime};base64,${img.toString('base64')}`
      }
    }
    pos = frameStart + frameSize
  }
  return out
}

/** ID3v1（文件尾 128 字节 TAG，导出供测试） */
export function parseId3v1(tail: Buffer): Partial<LocalTags> {
  if (tail.length < 128) return {}
  const tag = tail.subarray(tail.length - 128)
  if (tag.toString('latin1', 0, 3) !== 'TAG') return {}
  const field = (a: number, b: number) =>
    tag.toString('latin1', a, b).replace(/\0+$/g, '').trim()
  return { title: field(3, 33), artist: field(33, 63), album: field(63, 93) }
}

/** FLAC：STREAMINFO 时长 + Vorbis Comment + PICTURE（导出供测试） */
export function parseFlac(buf: Buffer): Partial<LocalTags> {
  const out: Partial<LocalTags> = {}
  if (buf.length < 8 || buf.toString('latin1', 0, 4) !== 'fLaC') return out
  let pos = 4
  while (pos + 4 <= buf.length) {
    const header = buf[pos]!
    const last = (header & 0x80) !== 0
    const type = header & 0x7f
    const len = (buf[pos + 1]! << 16) | (buf[pos + 2]! << 8) | buf[pos + 3]!
    const start = pos + 4
    const end = Math.min(buf.length, start + len)
    if (type === 0 && len >= 34) {
      // STREAMINFO：采样率 20bit + 总采样数 36bit（偏移 10 起打包）
      const sampleRate = (buf[start + 10]! << 12) | (buf[start + 11]! << 4) | (buf[start + 12]! >> 4)
      const totalSamples =
        ((buf[start + 13]! & 0x0f) * 2 ** 32) + buf.readUInt32BE(start + 14)
      if (sampleRate > 0 && totalSamples > 0) {
        out.durationMs = Math.round((totalSamples / sampleRate) * 1000)
      }
    } else if (type === 4) {
      let p = start
      const readU32le = () => {
        const v = p + 4 <= end ? buf.readUInt32LE(p) : 0
        p += 4
        return v
      }
      const vendorLen = readU32le()
      p += vendorLen
      const count = readU32le()
      for (let i = 0; i < count && p + 4 <= end; i++) {
        const itemLen = readU32le()
        const item = buf.toString('utf8', p, Math.min(end, p + itemLen))
        p += itemLen
        const eq = item.indexOf('=')
        if (eq <= 0) continue
        const key = item.slice(0, eq).toUpperCase()
        const value = item.slice(eq + 1).trim()
        if (key === 'TITLE') out.title = value
        else if (key === 'ARTIST') out.artist = value
        else if (key === 'ALBUM') out.album = value
      }
    } else if (type === 6) {
      let p = start + 4 // picture type
      const mimeLen = p + 4 <= end ? buf.readUInt32BE(p) : 0
      p += 4
      const mime = buf.toString('latin1', p, Math.min(end, p + mimeLen)) || 'image/jpeg'
      p += mimeLen
      const descLen = p + 4 <= end ? buf.readUInt32BE(p) : 0
      p += 4 + descLen + 16 // desc + 宽高深色数
      const dataLen = p + 4 <= end ? buf.readUInt32BE(p) : 0
      p += 4
      const img = buf.subarray(p, Math.min(end, p + dataLen))
      if (img.length > 0 && img.length <= MAX_COVER_BYTES) {
        out.coverDataUrl = `data:${mime};base64,${img.toString('base64')}`
      }
    }
    pos = start + len
    if (last) break
  }
  return out
}

async function readTags(filePath: string): Promise<LocalTags> {
  const base = tagsFromFilename(filePath)
  try {
    const ext = extname(filePath).toLowerCase()
    const info = await stat(filePath)
    const headLen = Math.min(info.size, TAG_READ_BYTES)
    const fh = await import('node:fs/promises').then((m) => m.open(filePath, 'r'))
    try {
      const head = Buffer.alloc(headLen)
      await fh.read(head, 0, headLen, 0)
      let tags: Partial<LocalTags> = {}
      if (ext === '.mp3' || ext === '.aac') tags = parseId3v2(head)
      else if (ext === '.flac') tags = parseFlac(head)
      if (ext === '.mp3' && !tags.title && info.size >= 128) {
        const tail = Buffer.alloc(128)
        await fh.read(tail, 0, 128, info.size - 128)
        tags = { ...parseId3v1(tail), ...tags }
      }
      return {
        title: tags.title || base.title,
        artist: tags.artist || base.artist,
        album: tags.album || base.album,
        durationMs: tags.durationMs || 0,
        coverDataUrl: tags.coverDataUrl || '',
      }
    } finally {
      await fh.close()
    }
  } catch {
    return base
  }
}

/** 递归收集音频文件（限深 6 / 限量 3000，跳过隐藏目录） */
export async function collectAudioFiles(root: string): Promise<string[]> {
  const out: string[] = []
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > MAX_DEPTH || out.length >= MAX_FILES) return
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    entries.sort((a, b) => a.name.localeCompare(b.name, 'zh'))
    for (const entry of entries) {
      if (out.length >= MAX_FILES) return
      if (entry.name.startsWith('.')) continue
      const full = join(dir, entry.name)
      if (entry.isDirectory()) await walk(full, depth + 1)
      else if (entry.isFile() && LOCAL_AUDIO_EXTS.has(extname(entry.name).toLowerCase())) out.push(full)
    }
  }
  await walk(root, 0)
  return out
}

/** 扫描文件夹 → 本地歌单（封面取首首有内嵌图者） */
export async function scanLocalFolder(root: string): Promise<{ playlist: Playlist; skipped: number }> {
  const files = await collectAudioFiles(root)
  const tracks: Track[] = []
  let skipped = 0
  for (const file of files) {
    try {
      const tags = await readTags(file)
      tracks.push({
        id: localTrackId(file),
        title: tags.title,
        artist: tags.artist,
        album: tags.album,
        durationMs: tags.durationMs,
        coverUrl: tags.coverDataUrl,
        audioUrl: file,
      })
    } catch {
      skipped++
    }
  }
  const folderName = basename(root) || '本地音乐'
  return {
    playlist: {
      id: `local:folder:${createHash('sha1').update(root).digest('hex').slice(0, 12)}`,
      platform: 'local',
      name: `本地 · ${folderName}`,
      coverUrl: tracks.find((t) => t.coverUrl)?.coverUrl ?? '',
      tracks,
    },
    skipped,
  }
}

/** 同名 .lrc 路径（歌词服务用） */
export function siblingLrcPath(audioPath: string): string {
  return audioPath.slice(0, audioPath.length - extname(audioPath).length) + '.lrc'
}

export async function readSiblingLrc(audioPath: string): Promise<string> {
  try {
    return await readFile(siblingLrcPath(audioPath), 'utf8')
  } catch {
    return ''
  }
}
