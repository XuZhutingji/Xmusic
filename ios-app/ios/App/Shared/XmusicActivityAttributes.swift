import ActivityKit
import Foundation
struct XmusicActivityAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        var title: String
        var artist: String
        var coverUrl: String
        var playing: Bool
    }
}
