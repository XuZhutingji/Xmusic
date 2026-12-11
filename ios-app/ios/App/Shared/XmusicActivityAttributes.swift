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

        init(title: String, artist: String, album: String = "", coverUrl: String, playing: Bool) {
            self.title = title
            self.artist = artist
            self.album = album
            self.coverUrl = coverUrl
            self.playing = playing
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
        }
    }
}
