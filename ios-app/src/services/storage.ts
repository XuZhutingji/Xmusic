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

export async function savePlaylistsToIdb(playlists: Playlist[], savedAt: number): Promise<boolean> {
  try {
    const db = await openDb()
    // 结构化克隆前先脱掉 Vue 响应式代理：JSON 往返最稳（歌单对象纯数据）
    const plain = JSON.parse(JSON.stringify(playlists)) as Playlist[]
    return await new Promise<boolean>((resolve) => {
      const tx = db.transaction(STORE, 'readwrite')
      tx.objectStore(STORE).put({ savedAt, playlists: plain } satisfies PlaylistsEnvelope, KEY)
      tx.oncomplete = () => { db.close(); resolve(true) }
      tx.onerror = () => { db.close(); resolve(false) }
      tx.onabort = () => { db.close(); resolve(false) }
    })
  } catch { return false }
}
