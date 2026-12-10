import Foundation
#if canImport(ActivityKit)
import ActivityKit

/// Live Activity 数据模型：App target 与 Widget Extension target 共享本文件。
public struct XmusicActivityAttributes: ActivityAttributes {
    public struct ContentState: Codable, Hashable {
        public var title: String
        public var artist: String
        public var coverUrl: String
        public var playing: Bool
        public init(title: String, artist: String, coverUrl: String, playing: Bool) {
            self.title = title
            self.artist = artist
            self.coverUrl = coverUrl
            self.playing = playing
        }
    }
    public init() {}
}
#endif
