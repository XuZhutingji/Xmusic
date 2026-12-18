import Database from 'better-sqlite3'
import { join } from 'node:path'
import type { Playlist, Track } from '../src/shared/ipc'

/**
 * SQLite 持久层（better-sqlite3）。
 * 打包后数据库文件位于 userData 目录（main.ts 传 app.getPath('userData')），
 * 本模块不 import electron —— 可在纯 Node 环境下单测（scripts/test-stage2.mjs 就这样做）。
 *
 * 表结构：
 *   playlists        歌单（id = `${platform}:${源ID}`，重复导入 = 覆盖更新）
 *   tracks           歌曲元数据（阶段 3 起本地库歌曲也入这张表）
 *   playlist_tracks  歌单-歌曲关联（position 维持网页端排序）
 *   api_cache        第三方接口 24h 响应缓存（任务约束四）
 */

export interface CacheEntry<T> {
  payload: T
  fetchedAt: number
}

/** 接口缓存有效期：24 小时 */
export const CACHE_TTL_MS = 24 * 60 * 60 * 1000

export class AppDb {
  private readonly db: Database.Database

  constructor(dbPath: string) {
    this.db = new Database(dbPath)
    this.db.pragma('journal_mode = WAL')
    this.initSchema()
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS playlists (
        id           TEXT PRIMARY KEY,
        platform     TEXT NOT NULL,
        name         TEXT NOT NULL,
        cover_url    TEXT NOT NULL DEFAULT '',
        created_at   INTEGER NOT NULL,
        updated_at   INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS tracks (
        id           TEXT PRIMARY KEY,
        platform     TEXT NOT NULL,
        title        TEXT NOT NULL,
        artist       TEXT NOT NULL DEFAULT '',
        album        TEXT NOT NULL DEFAULT '',
        duration_ms  INTEGER NOT NULL DEFAULT 0,
        cover_url    TEXT NOT NULL DEFAULT '',
        audio_url    TEXT
      );
      CREATE TABLE IF NOT EXISTS playlist_tracks (
        playlist_id  TEXT NOT NULL,
        track_id     TEXT NOT NULL,
        position     INTEGER NOT NULL,
        PRIMARY KEY (playlist_id, track_id)
      );
      CREATE TABLE IF NOT EXISTS api_cache (
        key          TEXT PRIMARY KEY,
        payload      TEXT NOT NULL,
        fetched_at   INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_playlist_tracks_pos ON playlist_tracks(playlist_id, position);
      CREATE TABLE IF NOT EXISTS settings (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `)
  }

  // ============================== 设置（会员 Cookie 等） ==============================

  getSetting(key: string): string {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
      | { value: string }
      | undefined
    return row?.value ?? ''
  }

  setSetting(key: string, value: string): void {
    this.db
      .prepare(
        'INSERT INTO settings (key, value) VALUES (?, ?) ' +
          'ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      )
      .run(key, value)
  }

  close(): void {
    this.db.close()
  }

  // ============================== 接口缓存 ==============================

  cacheGet<T>(key: string, ttlMs: number = CACHE_TTL_MS): CacheEntry<T> | null {
    const row = this.db
      .prepare('SELECT payload, fetched_at FROM api_cache WHERE key = ?')
      .get(key) as { payload: string; fetched_at: number } | undefined
    if (!row) return null
    if (Date.now() - row.fetched_at > ttlMs) {
      this.db.prepare('DELETE FROM api_cache WHERE key = ?').run(key)
      return null
    }
    return { payload: JSON.parse(row.payload) as T, fetchedAt: row.fetched_at }
  }

  cacheSet<T>(key: string, payload: T): void {
    this.db
      .prepare(
        'INSERT INTO api_cache (key, payload, fetched_at) VALUES (?, ?, ?) ' +
          'ON CONFLICT(key) DO UPDATE SET payload = excluded.payload, fetched_at = excluded.fetched_at',
      )
      .run(key, JSON.stringify(payload), Date.now())
  }

  // ============================== 歌单读写 ==============================

  /** 写入/覆盖一个歌单（导入确认的落库点） */
  upsertPlaylist(playlist: Playlist): void {
    // better-sqlite3 只接受 null/string/number/Buffer，undefined 会直接抛
    const nn = (v: unknown): string | null => (v === undefined ? null : (v as string | null))
    const tx = this.db.transaction(() => {
      const now = Date.now()
      this.db
        .prepare(
          'INSERT INTO playlists (id, platform, name, cover_url, created_at, updated_at) ' +
            'VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET ' +
            'platform = excluded.platform, name = excluded.name, cover_url = excluded.cover_url, updated_at = excluded.updated_at',
        )
        .run(playlist.id, playlist.platform, playlist.name, nn(playlist.coverUrl), now, now)

      // 歌单歌曲先整表清掉再按确认顺序写回（重复导入 = 按本次勾选覆盖）
      this.db.prepare('DELETE FROM playlist_tracks WHERE playlist_id = ?').run(playlist.id)

      const insertTrack = this.db.prepare(
        'INSERT OR REPLACE INTO tracks (id, platform, title, artist, album, duration_ms, cover_url, audio_url) ' +
          'VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      const insertLink = this.db.prepare(
        'INSERT OR REPLACE INTO playlist_tracks (playlist_id, track_id, position) VALUES (?, ?, ?)',
      )
      playlist.tracks.forEach((track, position) => {
        insertTrack.run(
          track.id,
          playlist.platform,
          track.title,
          nn(track.artist),
          nn(track.album),
          track.durationMs ?? 0,
          nn(track.coverUrl),
          nn(track.audioUrl),
        )
        insertLink.run(playlist.id, track.id, position)
      })
    })
    tx()
  }

  createPlaylist(name: string, fixedId?: string): Playlist {
    if (fixedId) {
      const exist = this.listPlaylists().find((p) => p.id === fixedId)
      if (exist) return exist
    }
    const id = fixedId ?? `local:custom-${Date.now()}`
    const now = Date.now()
    this.db.prepare('INSERT INTO playlists (id, platform, name, cover_url, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, 'local', name, '', now, now)
    return { id, platform: 'local', name, coverUrl: '', tracks: [] }
  }
  renamePlaylist(id: string, name: string): void {
    this.db.prepare('UPDATE playlists SET name = ?, updated_at = ? WHERE id = ?').run(name, Date.now(), id)
  }
  deletePlaylist(id: string): void {
    const tx = this.db.transaction(() => {
      this.db.prepare('DELETE FROM playlist_tracks WHERE playlist_id = ?').run(id)
      this.db.prepare('DELETE FROM playlists WHERE id = ?').run(id)
    })
    tx()
  }
  addTrackToPlaylist(playlistId: string, track: Track): void {
    const platform = track.id.split(':')[0] || 'local'
    const tx = this.db.transaction(() => {
      this.db.prepare('INSERT OR REPLACE INTO tracks (id, platform, title, artist, album, duration_ms, cover_url, audio_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(track.id, platform, track.title, track.artist ?? '', track.album ?? '', track.durationMs ?? 0, track.coverUrl ?? '', track.audioUrl ?? null)
      const row = this.db.prepare('SELECT COALESCE(MAX(position), -1) AS m FROM playlist_tracks WHERE playlist_id = ?').get(playlistId) as { m: number }
      this.db.prepare('INSERT OR IGNORE INTO playlist_tracks (playlist_id, track_id, position) VALUES (?, ?, ?)')
        .run(playlistId, track.id, row.m + 1)
      if (track.coverUrl) {
        this.db.prepare("UPDATE playlists SET cover_url = ? WHERE id = ? AND (cover_url IS NULL OR cover_url = '')").run(track.coverUrl, playlistId)
      }
    })
    tx()
  }
  removeTrackFromPlaylist(playlistId: string, trackId: string): void {
    this.db.prepare('DELETE FROM playlist_tracks WHERE playlist_id = ? AND track_id = ?').run(playlistId, trackId)
  }

  /** 取单曲元数据（多源兜底解析需要歌名+歌手去外部源搜同名曲） */
  getTrack(id: string): Track | null {
    const row = this.db
      .prepare('SELECT id, title, artist, album, duration_ms, cover_url, audio_url FROM tracks WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined
    if (!row) return null
    return {
      id: String(row.id),
      title: String(row.title),
      artist: String(row.artist),
      album: String(row.album),
      durationMs: Number(row.duration_ms),
      coverUrl: String(row.cover_url),
      audioUrl: (row.audio_url as string | null) ?? null,
    }
  }

  /** 读出全部歌单（含歌曲，按 position 排序）——应用启动与导入确认后刷新用 */
  listPlaylists(): Playlist[] {
    const playlistRows = this.db
      .prepare('SELECT id, platform, name, cover_url FROM playlists ORDER BY created_at ASC')
      .all() as Array<{ id: string; platform: string; name: string; cover_url: string }>

    const stmt = this.db.prepare(`
      SELECT t.id, t.title, t.artist, t.album, t.duration_ms, t.cover_url, t.audio_url
      FROM playlist_tracks pt JOIN tracks t ON t.id = pt.track_id
      WHERE pt.playlist_id = ? ORDER BY pt.position ASC
    `)

    return playlistRows.map((row) => ({
      id: row.id,
      // DB 里只可能有已导入平台；异常值收敛为 local 兜底由类型收窄保证
      platform: (['netease', 'qq', 'local'].includes(row.platform) ? row.platform : 'local') as Playlist['platform'],
      name: row.name,
      coverUrl: row.cover_url,
      tracks: (stmt.all(row.id) as Array<Record<string, unknown>>).map((t) => ({
        id: String(t.id),
        title: String(t.title),
        artist: String(t.artist),
        album: String(t.album),
        durationMs: Number(t.duration_ms),
        coverUrl: String(t.cover_url),
        audioUrl: (t.audio_url as string | null) ?? null,
      })) as Track[],
    }))
  }
}

/** 供 main.ts 使用的便捷构造：userData 目录下 pulse-player.db */
export function openDefaultDb(userDataPath: string): AppDb {
  return new AppDb(join(userDataPath, 'pulse-player.db'))
}
