export type SourceId = 'qq' | 'netease'

export interface Song {
  /** `${src}:${key}` */
  id: string
  src: SourceId
  key: string
  title: string
  artist: string
  album: string
  durationSec: number
  coverUrl: string
  isPaid?: boolean
  unavailable?: boolean
  previewOnly?: boolean
  rank?: number
}

export interface Playlist {
  id: string
  platform: SourceId | 'local'
  name: string
  coverUrl: string
  tracks: Song[]
}

export interface Cookies {
  qq: string
  netease: string
}

export interface LyricsLine {
  timeMs: number
  text: string
  translation?: string
}
