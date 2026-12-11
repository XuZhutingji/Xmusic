import ActivityKit
import Foundation

/// Live Activity 数据模型：App target 与 Widget Extension target 共享本文件
/// （ios/XmusicWidget/ 下有一份同名副本供手动建 target 时用，须同步修改）。
struct XmusicActivityAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        var title: String
        var artist: String
        var album: String
        var coverUrl: String
        var playing: Bool
        var lyric: String
        var progress: Double
        // 锁屏进度自走：位置+时长+推送时刻，Widget 用 ProgressView(timerInterval:)
        // 本地推算，不靠 JS 每 5 秒推一次（旧版进度条一格一格跳）
        var position: Double
        var duration: Double
        var updatedAt: Double

        init(title: String, artist: String, album: String = "", coverUrl: String, playing: Bool, lyric: String = "", progress: Double = 0, position: Double = 0, duration: Double = 0, updatedAt: Double = 0) {
            self.title = title
            self.artist = artist
            self.album = album
            self.coverUrl = coverUrl
            self.playing = playing
            self.lyric = lyric
            self.progress = progress
            self.position = position
            self.duration = duration
            self.updatedAt = updatedAt
        }

        // 容错解码：旧版本已启动的 Activity 没有 album 字段，
        // 合成解码会整包失败导致灵动岛卡死/消失，缺字段一律给默认值
        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            title = try c.decodeIfPresent(String.self, forKey: .title) ?? ""
            artist = try c.decodeIfPresent(String.self, forKey: .artist) ?? ""
            album = try c.decodeIfPresent(String.self, forKey: .album) ?? ""
            coverUrl = try c.decodeIfPresent(String.self, forKey: .coverUrl) ?? ""
            playing = try c.decodeIfPresent(Bool.self, forKey: .playing) ?? false
            lyric = try c.decodeIfPresent(String.self, forKey: .lyric) ?? ""
            progress = try c.decodeIfPresent(Double.self, forKey: .progress) ?? 0
            position = try c.decodeIfPresent(Double.self, forKey: .position) ?? 0
            duration = try c.decodeIfPresent(Double.self, forKey: .duration) ?? 0
            updatedAt = try c.decodeIfPresent(Double.self, forKey: .updatedAt) ?? 0
        }
    }
}
