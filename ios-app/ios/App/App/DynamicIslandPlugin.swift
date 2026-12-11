import Foundation
import Capacitor
#if canImport(ActivityKit)
import ActivityKit
#endif

/// Xmusic · iOS 灵动岛（Live Activity）Capacitor 插件
/// JS 侧：registerPlugin('DynamicIsland').update({title, artist, album, coverUrl, playing}) / .end()
/// 点按灵动岛/锁屏横幅经 widgetURL 深链 xmusic://now 回到 App：
/// AppDelegate 把深链转交本插件，热启动直接 notifyListeners('openNow')，
/// 冷启动先存 pending，JS 挂载后调 consumePendingOpen() 取走落到播放页。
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
        CAPPluginMethod(name: "consumePendingOpen", returnType: CAPPluginReturnPromise),
    ]

    /// 冷启动深链暂存：AppDelegate 收到 xmusic://now 时 JS 可能还没挂载，
    /// 先记在这里，JS 就绪后 consumePendingOpen 取走（取走即清，不重复跳）
    private static var pendingOpenNow = false
    private static weak var shared: DynamicIslandPlugin?
    /// update/end 串行链：并发 update 时两个 Task 都查不到现有 Activity
    /// 会各 request 一个，灵动岛出现双份；串行后后到者只 update
    private var activityTask: Task<Void, Never>?

    override public func load() {
        DynamicIslandPlugin.shared = self
    }

    /// AppDelegate 转交深链：能直接通知 JS 就通知，否则暂存等 JS 来取
    public static func handleOpenNow() {
        // 先记 pending 再通知：JS 还没挂监听时事件会丢，pending 兜底；
        // JS 收到事件后会调 consumePendingOpen 清掉，不会重复跳
        pendingOpenNow = true
        shared?.notifyListeners("openNow", data: [:])
    }

    @objc func consumePendingOpen(_ call: CAPPluginCall) {
        let pending = DynamicIslandPlugin.pendingOpenNow
        DynamicIslandPlugin.pendingOpenNow = false
        call.resolve(["pending": pending])
    }

    @objc func update(_ call: CAPPluginCall) {
        let title = call.getString("title") ?? ""
        let artist = call.getString("artist") ?? ""
        let album = call.getString("album") ?? ""
        let coverUrl = call.getString("coverUrl") ?? ""
        let playing = call.getBool("playing") ?? false
        let lyric = call.getString("lyric") ?? ""
        let progress = call.getDouble("progress") ?? 0
        let position = call.getDouble("position") ?? 0
        let duration = call.getDouble("duration") ?? 0
        let updatedAt = call.getDouble("updatedAt") ?? 0
        #if canImport(ActivityKit)
        if #available(iOS 16.2, *) {
            let state = XmusicActivityAttributes.ContentState(
                title: title, artist: artist, album: album, coverUrl: coverUrl, playing: playing, lyric: lyric, progress: progress,
                position: position, duration: duration, updatedAt: updatedAt)
            let previous = activityTask
            activityTask = Task {
                await previous?.value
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
            let previous = activityTask
            activityTask = Task {
                await previous?.value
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
