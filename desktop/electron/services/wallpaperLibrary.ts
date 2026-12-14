/**
 * Wallpaper Engine 壁纸库索引（1.1.0，clean-room 原创）：
 * 只索引本机 Steam 创意工坊项目（431960），不复制大文件；
 * Video/图片/GIF 由 Xmusic 直接 cover 铺满播放，Scene/PKGV 需本机
 * WE 原生引擎渲染，无引擎时降级预览图 + 粒子并标注「安全预览」。
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { extname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { WallpaperItem, WallpaperKind, WallpaperLibraryResult } from '../../src/shared/ipc'

export function classifyWallpaper(type: string, file: string): WallpaperKind {
  const t = type.toLowerCase()
  const ext = extname(file).toLowerCase()
  if (t === 'video' || ['.mp4', '.webm', '.mov', '.mkv'].includes(ext)) return 'video'
  if (ext === '.gif') return 'gif'
  if (t === 'scene' || ext === '.pkg' || ext === '.json') return 'scene'
  if (t === 'web' || ext === '.html') return 'web'
  if (['.jpg', '.jpeg', '.png', '.webp', '.bmp'].includes(ext)) return 'image'
  return 'other'
}

export function parseProjectJson(raw: string, dir: string, id: string): WallpaperItem | null {
  try {
    const p = JSON.parse(raw) as Record<string, unknown>
    const file = String(p.file ?? '')
    const preview = String(p.preview ?? '')
    const kind = classifyWallpaper(String(p.type ?? ''), file)
    const filePath = file ? join(dir, file) : ''
    const previewPath = preview ? join(dir, preview) : ''
    return {
      id,
      title: String(p.title ?? id),
      kind,
      fileUrl: filePath && existsSync(filePath) ? pathToFileURL(filePath).href : '',
      previewUrl: previewPath && existsSync(previewPath) ? pathToFileURL(previewPath).href : '',
      needsEngine: kind === 'scene' || kind === 'web' || kind === 'other',
    }
  } catch {
    return null
  }
}

function steamRoots(): string[] {
  const roots: string[] = []
  for (const drive of ['C:', 'D:', 'E:', 'F:', 'G:']) {
    roots.push(join(`${drive}\\`, 'Program Files (x86)', 'Steam'))
    roots.push(join(`${drive}\\`, 'Steam'))
    roots.push(join(`${drive}\\`, 'SteamLibrary'))
  }
  if (process.env.HOME) roots.push(join(process.env.HOME, '.steam', 'steam'))
  return roots
}

export function scanWallpaperLibrary(customDir?: string): WallpaperLibraryResult {
  const candidates = customDir
    ? [customDir]
    : steamRoots().map((r) => join(r, 'steamapps', 'workshop', 'content', '431960'))
  const engineCandidates = steamRoots().flatMap((r) => [
    join(r, 'steamapps', 'common', 'wallpaper_engine', 'wallpaper64.exe'),
    join(r, 'steamapps', 'common', 'wallpaper_engine', 'wallpaper32.exe'),
  ])
  const engineInstalled = engineCandidates.some((p) => existsSync(p))
  const items: WallpaperItem[] = []
  let scannedDir = ''
  for (const dir of candidates) {
    if (!existsSync(dir)) continue
    scannedDir = dir
    let entries: string[] = []
    try { entries = readdirSync(dir) } catch { continue }
    for (const entry of entries.slice(0, 600)) {
      const sub = join(dir, entry)
      try {
        if (!statSync(sub).isDirectory()) continue
        const projectPath = join(sub, 'project.json')
        if (!existsSync(projectPath)) continue
        const item = parseProjectJson(readFileSync(projectPath, 'utf8'), sub, entry)
        if (item && (item.fileUrl || item.previewUrl)) items.push(item)
      } catch { /* 单个项目损坏跳过 */ }
    }
    if (items.length) break
  }
  return { items, engineInstalled, scannedDir }
}
