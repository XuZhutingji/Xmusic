import Foundation
import Capacitor
#if canImport(ActivityKit)
import ActivityKit
#endif

/// Xmusic 2.0 · iOS 灵动岛（Live Activity）Capacitor 插件
/// JS 侧：registerPlugin('DynamicIsland').update({title, artist, coverUrl, playing}) / .end()
/// 需把本文件与 XmusicActivityAttributes.swift 加入 App target，
/// 并在 Xcode 新建 Widget Extension target 放入 ios/XmusicWidget/ 的源码，
/// App 的 Info.plist 加 NSSupportsLiveActivities = YES。详见 docs/mobile-2.0-self-review.md。
@objc(DynamicIslandPlugin)
public class DynamicIslandPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "DynamicIslandPlugin"
    public let jsName = "DynamicIsland"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "update", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "end", returnType: CAPPluginReturnPromise),
    ]

    @objc func update(_ call: CAPPluginCall) {
        let title = call.getString("title") ?? ""
        let artist = call.getString("artist") ?? ""
        let coverUrl = call.getString("coverUrl") ?? ""
        let playing = call.getBool("playing") ?? false
        #if canImport(ActivityKit)
        if #available(iOS 16.2, *) {
            let state = XmusicActivityAttributes.ContentState(
                title: title, artist: artist, coverUrl: coverUrl, playing: playing)
            Task {
                if let activity = Activity<XmusicActivityAttributes>.activities.first {
                    await activity.update(ActivityContent(state: state, staleDate: nil))
                } else if ActivityAuthorizationInfo().areActivitiesEnabled {
                    _ = try? Activity.request(
                        attributes: XmusicActivityAttributes(),
                        content: ActivityContent(state: state, staleDate: nil))
                }
                call.resolve()
            }
            return
        }
        #endif
        call.resolve() // 旧系统静默降级，App 内灵动岛形态照常
    }

    @objc func end(_ call: CAPPluginCall) {
        #if canImport(ActivityKit)
        if #available(iOS 16.2, *) {
            Task {
                for activity in Activity<XmusicActivityAttributes>.activities {
                    await activity.end(nil, dismissalPolicy: .immediate)
                }
                call.resolve()
            }
            return
        }
        #endif
        call.resolve()
    }
}
