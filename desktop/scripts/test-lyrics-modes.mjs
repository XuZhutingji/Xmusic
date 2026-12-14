#!/usr/bin/env node
/**
 * 歌词模式注册表 + 沉浸海报拆词单测（0.8.0）。
 * 用法：node scripts/test-lyrics-modes.mjs（内部用 tsc 把 lyricsModes.ts 编到临时目录）
 */
import assert from 'node:assert/strict'
import { execSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const out = mkdtempSync(join(tmpdir(), 'xmusic-lyrics-'))
execSync(
  `npx tsc src/renderer/lyricsModes.ts --outDir ${out} --module commonjs --target es2022 --skipLibCheck`,
  { cwd: root, stdio: 'pipe' },
)
const require = createRequire(import.meta.url)
const lm = require(join(out, 'lyricsModes.js'))

let passed = 0
function check(name, fn) {
  fn()
  passed++
  console.log(`ok - ${name}`)
}

check('模式池共十八种（凝彩已删）且含五套定版形态', () => {
  assert.equal(lm.LYRICS_MODES.length, 18)
  for (const id of ['immersive', 'ring', 'steps', 'stitch', 'walllist', 'floatjoin', 'giantglow', 'brushdiag', 'camspace']) {
    assert.ok(lm.LYRICS_MODES.some((m) => m.id === id), id)
  }
})
check('随歌哈希确定性且分布到新模式', () => {
  const seen = new Set()
  for (let i = 0; i < 220; i++) seen.add(lm.pickLyricsMode(`qq:${1000 + i}`))
  assert.equal(lm.pickLyricsMode('qq:1001'), lm.pickLyricsMode('qq:1001'))
  assert.ok(!lm.LYRICS_MODES.some(m=>m.id==='stripe'))
  assert.ok(seen.size >= 9, `分布 ${seen.size} 种`)
})
check('手动循环覆盖全部模式回到起点', () => {
  let cur = lm.LYRICS_MODES[0].id
  const seen = new Set([cur])
  for (let i = 0; i < lm.LYRICS_MODES.length; i++) {
    cur = lm.nextLyricsMode(cur)
    seen.add(cur)
  }
  assert.equal(seen.size, lm.LYRICS_MODES.length)
  assert.equal(cur, lm.LYRICS_MODES[0].id)
})
check('沉浸拆词：情感词做关键词放大', () => {
  const tokens = lm.posterTokensOf('如果思念有形状大概是凌晨三点的光', 0.4)
  const kw = tokens.filter((t) => t.keyword)
  assert.ok(kw.length >= 1 && kw.length <= 2)
  assert.ok(kw.some((t) => t.text.includes('思念') || t.text.includes('如果') || t.text.includes('光')))
  assert.ok(kw[0].scale > 3)
  assert.ok(tokens.filter((t) => !t.keyword).every((t) => t.scale < 1.3))
})
check('沉浸拆词：英文按词、情感词命中', () => {
  const tokens = lm.posterTokensOf('I will love you forever in the rain', 0.5)
  assert.ok(tokens.length >= 6)
  assert.ok(tokens.some((t) => t.keyword && ['love', 'forever', 'rain'].includes(t.text)))
})
check('沉浸拆词：逐词三态随进度推进', () => {
  const early = lm.posterTokensOf('雾漫过旧车站的长椅你把晚安留在风里', 0)
  const late = lm.posterTokensOf('雾漫过旧车站的长椅你把晚安留在风里', 1)
  assert.ok(early.every((t) => t.state !== 'sung'))
  assert.ok(late.every((t) => t.state === 'sung'))
})
check('沉浸拆词：空行与短行兜底', () => {
  assert.deepEqual(lm.posterTokensOf('', 0.5), [])
  const one = lm.posterTokensOf('爱', 0.5)
  assert.equal(one.length, 1)
  assert.equal(one[0].keyword, true)
})

console.log(`\n${passed} checks passed`)
