import type { ImportResult, Playlist } from '../src/shared/ipc'
import { AppDb } from './db'

/**
 * 歌单入库编排：扫码同步勾选 / 搜索入库 / 每日推荐 / 本地导入共用 confirmImport 写库。
 * （链接导入已删除：歌单只走扫码登录同步本人歌单并勾选。）
 * IPC handler 见 main.ts；本模块不 import electron，可在纯 Node 环境下测试。
 */
export class ImportService {
  constructor(private readonly db: AppDb) {}

  /** 确认导入（完整歌单写入 SQLite，同 id 覆盖更新） */
  confirmImport(playlist: Playlist): ImportResult {
    if (!playlist.id || !playlist.name || playlist.tracks.length === 0) {
      return { status: 'error', code: 'EMPTY', message: '导入数据不完整（歌单名为空或没有勾选任何歌曲）' }
    }
    const invalid = playlist.tracks.find((t) => !t.id || !t.title)
    if (invalid) {
      return { status: 'error', code: 'PARSE', message: `歌曲数据不完整：${invalid.title || invalid.id}` }
    }
    this.db.upsertPlaylist(playlist)
    const stored = this.db.listPlaylists().find((p) => p.id === playlist.id)
    if (!stored) {
      return { status: 'error', code: 'UNKNOWN', message: '入库后读回失败（数据库异常）' }
    }
    return { status: 'ok', playlist: stored }
  }

  listPlaylists(): Playlist[] {
    return this.db.listPlaylists()
  }
}
