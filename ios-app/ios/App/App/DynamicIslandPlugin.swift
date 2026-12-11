import Foundation
import UIKit
import MediaPlayer
import Capacitor
#if canImport(ActivityKit)
import ActivityKit
#endif

/// Xmusic · iOS 灵动岛（Live Activity）+ 原生锁屏卡 Capacitor 插件
/// JS 侧：registerPlugin('DynamicIsland').update({title, artist, album, coverUrl, playing, lyric, progress, position, duration, updatedAt}) / .end()
/// update 同时喂两处：
/// 1) Live Activity（灵动岛 / 锁屏横幅）；
/// 2) MPNowPlayingInfoCenter 原生锁屏卡——大方封面 + 歌名 +「歌手 · 当前歌词行」
///    （系统锁屏卡没有独立歌词字段，歌词行只能并进 artist 行，近似 QQ 音乐锁屏的灰色歌词行）
///    + 专辑 + 时长/已播/速率，锁屏进度条可拖。
/// MPRemoteCommandCenter 的 play/pause/toggle/next/previous/changePlaybackPosition
/// 经 notifyListeners('remote', {action, seekTime}) 回 JS，声音仍由 WebView 的 audio 出，
/// 原生侧只做展示与命令转发，不碰音频本身。
/// 点按灵动岛/锁屏横幅经 widgetURL 深链 xmusic://now 回到 App：
/// AppDelegate 把深链转交本插件，热启动直接 notifyListeners('openNow')，
/// 冷启动先存 pending，JS 挂载后调 consumePendingOpen() 取走落到播放页。
/// 需把本文件与 XmusicActivityAttributes.swift 加入 App target，
/// 并在 Xcode 新建 Widget Extension target 放入 ios/XmusicWidget/ 的源码，
/// App 的 Info.plist 加 NSSupportsLiveActivities = YES、UIBackgroundModes = audio。
/// 详见 docs/mobile-2.0-self-review.md。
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

    // MARK: - 原生锁屏卡状态（以下变量只在主线程读写）

    private struct NowPlayingState {
        let title: String
        let artist: String
        let album: String
        let coverUrl: String
        let playing: Bool
        let lyric: String
        let position: Double
        let duration: Double
    }

    /// 最近一次 update 的状态：封面异步下载完后靠它把 artwork 补进锁屏卡，
    /// end() 后置 nil，迟到的下载完成不会把已清空的锁屏卡又顶回来
    private var lastNowPlaying: NowPlayingState?
    /// 远程命令只注册一次（load 与首次 update 都可能触发注册）
    private var remoteCommandsRegistered = false
    /// 封面 artwork 小缓存：同一 coverUrl 不重复下载；切回听过的歌直接命中。
    /// 上限 8 张，超出按写入顺序淘汰最旧的，避免图片常驻内存涨个不停
    private var artworkCache: [String: MPMediaItemArtwork] = [:]
    private var artworkCacheOrder: [String] = []
    private var artworkInFlight: Set<String> = []
    /// 下载失败的 coverUrl 记时间：60 秒内不重试，免得每 5 秒推送都打一次坏链；
    /// 过了冷却期下一次 update 会再试，瞬时网络抖动不至于整首歌没封面
    private var artworkFailedAt: [String: Date] = [:]

    override public func load() {
        DynamicIslandPlugin.shared = self
        // 远程命令尽早注册：锁屏/耳机按键在第一首歌 update 之前就已就绪
        DispatchQueue.main.async { [weak self] in
            self?.registerRemoteCommandsIfNeeded()
        }
    }

    /// AppDelegate 转交深链：能直接通知 JS 就通知，否则暂存等 JS 来取。
    /// 来源三路：widgetURL/Link 深链 xmusic://now（compact/minimal/
    /// 锁屏走 widgetURL、展开态走 Link）、Live Activity userActivity 兜底。
    public static func handleOpenNow() {
        // 先记 pending 再通知：JS 还没挂监听时事件会丢，pending 兜底；
        // JS 收到事件后会调 consumePendingOpen 清掉，不会重复跳。
        // 通知切主队列：冷启动时 didFinishLaunching 与 openURL 会先后
        // 各调一次，主队列串行后 JS 侧 openNowFromIsland 幂等落播放页。
        pendingOpenNow = true
        DispatchQueue.main.async {
            shared?.notifyListeners("openNow", data: [:])
        }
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

        // 原生锁屏卡：主线程更新。update/end 都经主队列串行派发，
        // 先 update 后 end 时顺序不乱，end 的清空不会被在途 update 覆盖
        let nowPlaying = NowPlayingState(
            title: title, artist: artist, album: album, coverUrl: coverUrl,
            playing: playing, lyric: lyric, position: position, duration: duration)
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            self.registerRemoteCommandsIfNeeded()
            self.lastNowPlaying = nowPlaying
            self.applyNowPlayingInfo(nowPlaying)
            self.fetchArtworkIfNeeded(coverUrl: coverUrl)
        }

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
        call.resolve() // 旧系统灵动岛静默降级；锁屏卡走 MediaPlayer，不受此限
    }

    @objc func end(_ call: CAPPluginCall) {
        // 清空原生锁屏卡（与 update 同走主队列，保证排在在途 update 之后）
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            self.lastNowPlaying = nil
            MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
            MPNowPlayingInfoCenter.default().playbackState = .stopped
        }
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

    // MARK: - MPNowPlayingInfoCenter（主线程调用）

    private func applyNowPlayingInfo(_ state: NowPlayingState) {
        let duration = (state.duration.isFinite && state.duration > 0) ? state.duration : 0
        var position = state.position.isFinite ? max(0, state.position) : 0
        if duration > 0 { position = min(position, duration) }

        // 歌手行并当前歌词行：锁屏卡没有歌词字段，这是离 QQ 音乐锁屏最近的排法
        let lyric = state.lyric.trimmingCharacters(in: .whitespacesAndNewlines)
        let artistLine: String
        if !state.artist.isEmpty && !lyric.isEmpty {
            artistLine = "\(state.artist) · \(lyric)"
        } else {
            artistLine = state.artist.isEmpty ? lyric : state.artist
        }

        var info: [String: Any] = [
            MPMediaItemPropertyTitle: state.title.isEmpty ? "Xmusic" : state.title,
            MPMediaItemPropertyArtist: artistLine,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: position,
            // 速率给系统推算锁屏进度：播放 1、暂停 0，暂停时进度条冻结在 position
            MPNowPlayingInfoPropertyPlaybackRate: state.playing ? 1.0 : 0.0,
            MPNowPlayingInfoPropertyMediaType: NSNumber(value: MPNowPlayingInfoMediaType.audio.rawValue),
            MPNowPlayingInfoPropertyIsLiveStream: false,
        ]
        if !state.album.isEmpty {
            info[MPMediaItemPropertyAlbumTitle] = state.album
        }
        if duration > 0 {
            // 时长未知（解析中）时不给，免得锁屏出现 0:00 的假进度条
            info[MPMediaItemPropertyPlaybackDuration] = duration
        }
        if let artwork = artworkCache[state.coverUrl] {
            info[MPMediaItemPropertyArtwork] = artwork
        }

        let center = MPNowPlayingInfoCenter.default()
        center.nowPlayingInfo = info
        center.playbackState = state.playing ? .playing : .paused
    }

    /// 封面大图异步下载：命中缓存 / 正在下 / 失败冷却期内都直接跳过；
    /// 任何失败（坏链、非图片、超大）只记冷却时间，绝不影响播放与锁屏其余字段
    private func fetchArtworkIfNeeded(coverUrl: String) {
        guard !coverUrl.isEmpty,
              artworkCache[coverUrl] == nil,
              !artworkInFlight.contains(coverUrl) else { return }
        if let failedAt = artworkFailedAt[coverUrl],
           Date().timeIntervalSince(failedAt) < 60 { return }
        guard let url = URL(string: coverUrl),
              let scheme = url.scheme?.lowercased(),
              scheme == "https" || scheme == "http" else { return }

        artworkInFlight.insert(coverUrl)
        var request = URLRequest(url: url)
        request.timeoutInterval = 15
        URLSession.shared.dataTask(with: request) { [weak self] data, response, _ in
            var image: UIImage?
            if let data = data, data.count <= 12 * 1024 * 1024 {
                if let http = response as? HTTPURLResponse,
                   !(200...299).contains(http.statusCode) {
                    image = nil
                } else {
                    image = UIImage(data: data)
                }
            }
            DispatchQueue.main.async {
                guard let self = self else { return }
                self.artworkInFlight.remove(coverUrl)
                guard let image = image, image.size.width > 0, image.size.height > 0 else {
                    self.artworkFailedAt[coverUrl] = Date()
                    return
                }
                self.artworkFailedAt.removeValue(forKey: coverUrl)
                let artwork = MPMediaItemArtwork(boundsSize: image.size) { _ in image }
                self.artworkCache[coverUrl] = artwork
                self.artworkCacheOrder.removeAll { $0 == coverUrl }
                self.artworkCacheOrder.append(coverUrl)
                while self.artworkCacheOrder.count > 8 {
                    let evicted = self.artworkCacheOrder.removeFirst()
                    self.artworkCache.removeValue(forKey: evicted)
                }
                // 下载期间可能已切歌或 end()：只有当前歌还是这张封面才补进锁屏卡，
                // 且用最新状态重刷，歌名/进度/歌词行都不会被下载前的旧值覆盖
                if let current = self.lastNowPlaying, current.coverUrl == coverUrl {
                    self.applyNowPlayingInfo(current)
                }
            }
        }.resume()
    }

    // MARK: - MPRemoteCommandCenter（主线程注册，handler 系统在主线程回调）

    private func registerRemoteCommandsIfNeeded() {
        guard !remoteCommandsRegistered else { return }
        remoteCommandsRegistered = true
        UIApplication.shared.beginReceivingRemoteControlEvents()

        let center = MPRemoteCommandCenter.shared()
        center.playCommand.isEnabled = true
        center.pauseCommand.isEnabled = true
        center.togglePlayPauseCommand.isEnabled = true
        center.nextTrackCommand.isEnabled = true
        center.previousTrackCommand.isEnabled = true
        center.changePlaybackPositionCommand.isEnabled = true
        // 不支持的能力明确关掉，锁屏只留 QQ 音乐式的那一行：上一首 / 播放暂停 / 下一首 + 可拖进度。
        // 尤其 seekForward/seekBackward 一开，锁屏会把切歌键换成快进快退键
        center.stopCommand.isEnabled = false
        center.seekForwardCommand.isEnabled = false
        center.seekBackwardCommand.isEnabled = false
        center.skipForwardCommand.isEnabled = false
        center.skipBackwardCommand.isEnabled = false
        center.ratingCommand.isEnabled = false
        center.likeCommand.isEnabled = false
        center.dislikeCommand.isEnabled = false
        center.bookmarkCommand.isEnabled = false
        center.changeRepeatModeCommand.isEnabled = false
        center.changeShuffleModeCommand.isEnabled = false

        center.playCommand.addTarget { [weak self] _ in
            self?.forwardRemote(action: "play") ?? .commandFailed
        }
        center.pauseCommand.addTarget { [weak self] _ in
            self?.forwardRemote(action: "pause") ?? .commandFailed
        }
        center.togglePlayPauseCommand.addTarget { [weak self] _ in
            self?.forwardRemote(action: "toggle") ?? .commandFailed
        }
        center.nextTrackCommand.addTarget { [weak self] _ in
            self?.forwardRemote(action: "next") ?? .commandFailed
        }
        center.previousTrackCommand.addTarget { [weak self] _ in
            self?.forwardRemote(action: "prev") ?? .commandFailed
        }
        center.changePlaybackPositionCommand.addTarget { [weak self] event in
            guard let self = self,
                  let positionEvent = event as? MPChangePlaybackPositionCommandEvent else {
                return .commandFailed
            }
            // seek 目标合法化：非有限值拒绝，负数钳到 0，超过时长钳到时长
            var target = positionEvent.positionTime
            guard target.isFinite else { return .commandFailed }
            target = max(0, target)
            if let duration = self.lastNowPlaying?.duration,
               duration.isFinite, duration > 0 {
                target = min(target, duration)
            }
            return self.forwardRemote(action: "seek", seekTime: target)
        }
    }

    /// 转发给 JS。没有正在展示的歌曲（从未 update 或已 end）时回 noSuchContent，
    /// 系统据此不把这次按键当作已被消费；seekTime 非 seek 动作恒为 -1，JS 侧只在 seek 时读
    private func forwardRemote(action: String, seekTime: Double = -1) -> MPRemoteCommandHandlerStatus {
        guard lastNowPlaying != nil else { return .noSuchContent }
        notifyListeners("remote", data: ["action": action, "seekTime": seekTime])
        return .success
    }
}
