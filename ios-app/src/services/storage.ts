import { toRaw } from 'vue'
import type { Playlist } from './types'

/* 歌单持久化：IndexedDB 为主，localStorage 只作迁移来源与兜底。
   旧版歌单全量 JSON 塞 localStorage（安卓 WebView 配额约 5MB 级），
   扫码同步很多歌单后 setItem 抛 QuotaExceededError 被 save() 吞掉，
   表面导入成功、重启歌单全丢；且 deep watch 每次变更都全量
   JSON.stringify，大歌单时主线程卡顿（导入白屏/动画卡的帮凶）。
   IndexedDB 结构化克隆存对象、配额大得多，不走字符串化。 */

const DB_NAME = 'xmusic'
const STORE = 'kv'
const KEY = 'playlists'

export interface PlaylistsEnvelope {
  savedAt: number
  playlists: Playlist[]
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('no-indexeddb')); return }
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE)
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('idb-open-failed'))
  })
}

export async function loadPlaylistsFromIdb(): Promise<PlaylistsEnvelope | null> {
  try {
    const db = await openDb()
    return await new Promise<PlaylistsEnvelope | null>((resolve) => {
      const tx = db.transaction(STORE, 'readonly')
      const req = tx.objectStore(STORE).get(KEY)
      req.onsuccess = () => {
        const v = req.result as PlaylistsEnvelope | undefined
        resolve(v && Array.isArray(v.playlists) ? v : null)
      }
      req.onerror = () => resolve(null)
      tx.oncomplete = () => db.close()
      tx.onerror = () => { db.close(); resolve(null) }
    })
  } catch { return null }
}

/**
 * 脱掉 Vue 响应式代理并深拷贝成纯数据，供 IndexedDB 结构化克隆落盘。
 * 旧版 JSON.parse(JSON.stringify(...)) 全量往返：大歌单时字符串化+解析
 * 双倍开销堵主线程。改 toRaw 取原始对象后 structuredClone（原生深拷贝，
 * 快得多）；toRaw 只脱顶层，嵌套里若混有显式 reactive() 的代理，
 * structuredClone 会抛 DataCloneError，此时走手动逐层 toRaw 深拷贝兜底
 * （歌单为纯数据，数组/普通对象递归、其余原样，WeakMap 防循环引用）。
 * 与 JSON 往返的等价性：undefined 字段 JSON 会丢弃、克隆会保留，读回后
 * 取值同为 undefined，语义一致。
 */
function toPlainPlaylists(playlists: Playlist[]): Playlist[] {
  const raw = toRaw(playlists)
  if (typeof structuredClone === 'function') {
    try { return structuredClone(raw) } catch { /* 嵌套代理等不可克隆内容，走手动兜底 */ }
  }
  const seen = new WeakMap<object, unknown>()
  const clone = (value: unknown): unknown => {
    if (value === null || typeof value !== 'object') return value
    const unwrapped = toRaw(value)
    if (seen.has(unwrapped)) return seen.get(unwrapped)
    if (Array.isArray(unwrapped)) {
      const arr: unknown[] = []
      seen.set(unwrapped, arr)
      for (const item of unwrapped) arr.push(clone(item))
      return arr
    }
    const proto = Object.getPrototypeOf(unwrapped) as unknown
    if (proto !== Object.prototype && proto !== null) return unwrapped
    const obj: Record<string, unknown> = {}
    seen.set(unwrapped, obj)
    for (const [k, v] of Object.entries(unwrapped)) obj[k] = clone(v)
    return obj
  }
  return clone(raw) as Playlist[]
}

export async function savePlaylistsToIdb(playlists: Playlist[], savedAt: number): Promise<boolean> {
  try {
    // 先同步快照再 await 开库：避免等待期间调用方改动歌单串进这份 savedAt
    const plain = toPlainPlaylists(playlists)
    const db = await openDb()
    return await new Promise<boolean>((resolve) => {
      const tx = db.transaction(STORE, 'readwrite')
      tx.objectStore(STORE).put({ savedAt, playlists: plain } satisfies PlaylistsEnvelope, KEY)
      tx.oncomplete = () => { db.close(); resolve(true) }
      tx.onerror = () => { db.close(); resolve(false) }
      tx.onabort = () => { db.close(); resolve(false) }
    })
  } catch { return false }
}
