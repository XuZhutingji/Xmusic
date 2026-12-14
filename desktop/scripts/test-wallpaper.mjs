// 壁纸库分类/解析单测
import assert from 'node:assert'
import { execSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const out = mkdtempSync(join(tmpdir(), 'xmusic-wp-'))
execSync(`npx tsc electron/services/wallpaperLibrary.ts --outDir ${out} --module commonjs --target es2022 --skipLibCheck --esModuleInterop`, { cwd: root, stdio: 'pipe' })
const require = createRequire(import.meta.url)
const wl = require(join(out, 'electron/services/wallpaperLibrary.js'))
assert.equal(wl.classifyWallpaper('video', 'a.mp4'), 'video')
assert.equal(wl.classifyWallpaper('scene', 'scene.pkg'), 'scene')
assert.equal(wl.classifyWallpaper('', 'x.gif'), 'gif')
assert.equal(wl.classifyWallpaper('', 'x.jpg'), 'image')
const dir = mkdtempSync(join(tmpdir(), 'we-'))
mkdirSync(join(dir, '123')); writeFileSync(join(dir, '123', 'v.mp4'), 'x'); writeFileSync(join(dir, '123', 'preview.jpg'), 'x')
writeFileSync(join(dir, '123', 'project.json'), JSON.stringify({ title: '雨夜', type: 'video', file: 'v.mp4', preview: 'preview.jpg' }))
mkdirSync(join(dir, '456')); writeFileSync(join(dir, '456', 'preview.png'), 'x')
writeFileSync(join(dir, '456', 'project.json'), JSON.stringify({ title: '星云', type: 'scene', file: 'scene.pkg', preview: 'preview.png' }))
const res = wl.scanWallpaperLibrary(dir)
assert.equal(res.items.length, 2)
assert.equal(res.items.find(i => i.title === '雨夜').kind, 'video')
assert.equal(res.items.find(i => i.title === '星云').needsEngine, true)
console.log('wallpaper: 7 passed')
