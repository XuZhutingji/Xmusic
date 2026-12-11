import ActivityKit
import SwiftUI
import WidgetKit

/// Xmusic 灵动岛 / 锁屏 Live Activity。
///
/// 点按回 App（实测修）：按 Apple 文档分工——锁屏横幅与灵动岛
/// compact/minimal 靠 `.widgetURL(xmusic://now)` 点按回 App；
/// 展开态（expanded，长按 compact 出现）的深链不走 widgetURL，
/// 必须在各区域内容外包 SwiftUI `Link(destination:)`，否则点按
/// 展开态无处可去、回不了 App（此前只有 widgetURL，展开态点按
/// 无效即此因）。App 的 Info.plist 注册了 `xmusic` URL scheme，
/// AppDelegate 收到后经 DynamicIslandPlugin 通知 JS 直接落播放页。
///
/// 锁屏展示：封面雾化溶解为背景（与 App 内播放页同一语言），
/// 左封面、歌名/歌手/专辑、右侧播放状态与声波，底部 XMUSIC 字标
/// + 状态胶囊；深色压暗保证浅封面下白字可读。
@main
struct XmusicWidgetBundle: WidgetBundle {
    var body: some Widget { XmusicLiveActivity() }
}

/// 点按灵动岛/锁屏横幅的回 App 深链（scheme 在 App Info.plist 注册）。
/// 字面量恒合法，故非可选：展开态 Link(destination:) 不接受可选 URL。
private let openNowURL = URL(string: "xmusic://now")!
private let accent = Color(red: 0.94, green: 0.65, blue: 0.85)

struct XmusicLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: XmusicActivityAttributes.self) { context in
            lockScreen(context.state)
                .widgetURL(openNowURL)
                .activityBackgroundTint(Color(red: 0.05, green: 0.04, blue: 0.07))
                .activitySystemActionForegroundColor(.white)
        } dynamicIsland: { context in
            DynamicIsland {
                // 展开态每个区域都包 Link：widgetURL 只管 compact/minimal
                // 与锁屏，展开态点按回 App 靠 Link（见文件头注释）。
                // 四个区域全包，点封面/歌名/声波/底部任意处都回播放页。
                DynamicIslandExpandedRegion(.leading) {
                    Link(destination: openNowURL) {
                        cover(context.state.coverUrl, size: 54, radius: 13)
                            .padding(.leading, 4)
                    }
                }
                DynamicIslandExpandedRegion(.center) {
                    Link(destination: openNowURL) {
                        VStack(alignment: .leading, spacing: 3) {
                            Text(context.state.title)
                                .font(.system(size: 16, weight: .semibold))
                                .foregroundStyle(.white)
                                .lineLimit(1)
                            Text(subtitle(context.state))
                                .font(.system(size: 12.5))
                                .foregroundStyle(.white.opacity(0.62))
                                .lineLimit(1)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
                DynamicIslandExpandedRegion(.trailing) {
                    Link(destination: openNowURL) {
                        wave(context.state.playing)
                            .padding(.trailing, 6)
                    }
                }
                DynamicIslandExpandedRegion(.bottom) {
                    Link(destination: openNowURL) {
                        HStack(spacing: 8) {
                            statusPill(context.state.playing)
                            if !context.state.lyric.isEmpty {
                                Text(context.state.lyric)
                                    .font(.system(size: 12.5, weight: .medium))
                                    .foregroundStyle(.white.opacity(0.55))
                                    .lineLimit(1)
                            }
                            Spacer()
                            Text("点按回到 Xmusic")
                                .font(.system(size: 11))
                                .foregroundStyle(.white.opacity(0.45))
                        }
                        .padding(.horizontal, 6)
                        .padding(.top, 2)
                    }
                }
            } compactLeading: {
                cover(context.state.coverUrl, size: 24, radius: 7)
            } compactTrailing: {
                wave(context.state.playing, compact: true)
            } minimal: {
                cover(context.state.coverUrl, size: 24, radius: 12)
            }
            .widgetURL(openNowURL)
            .keylineTint(accent)
        }
    }

    // MARK: - 锁屏 / 横幅

    @ViewBuilder
    private func lockScreen(_ state: XmusicActivityAttributes.ContentState) -> some View {
        // 锁屏排版（高度收敛版）：大封面卡 → 歌词行（灰字）→ 进度 → 控制行。
        // 上一版封面卡 108 + 独立歌名块 + 歌词 + 控制行总高约 282pt，
        // 远超锁屏 Live Activity 可用高度会被系统截断；现把歌名/歌手叠进
        // 封面卡底部渐变、封面卡收至 74、间距/字号整体收一档，总高约
        // 167pt（无歌词行约 145pt），大卡观感保留且不截断。
        // 点按任意处经 widgetURL 回 App 播放页（Live Activity 内按钮需
        // AppIntent 桥接 WebView 音频，未接入前控制行只呈现状态）。
        VStack(alignment: .leading, spacing: 7) {
            // 大封面卡：全宽裁切 + 顶部状态行 + 底部歌名/歌手叠渐变
            ZStack {
                if let url = URL(string: state.coverUrl), !state.coverUrl.isEmpty {
                    AsyncImage(url: url) { image in
                        image.resizable().scaledToFill()
                    } placeholder: {
                        coverPlaceholder
                    }
                } else {
                    coverPlaceholder
                }
                LinearGradient(
                    colors: [.black.opacity(0.28), .clear, .black.opacity(0.72)],
                    startPoint: .top, endPoint: .bottom)
                VStack(alignment: .leading, spacing: 1) {
                    HStack(spacing: 8) {
                        Text("XMUSIC")
                            .font(.system(size: 10, weight: .semibold))
                            .tracking(3.2)
                            .foregroundStyle(.white.opacity(0.85))
                        statusPill(state.playing)
                        Spacer()
                        wave(state.playing, compact: true)
                    }
                    Spacer(minLength: 0)
                    Text(state.title.isEmpty ? "Xmusic" : state.title)
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundStyle(.white)
                        .lineLimit(1)
                    Text(subtitle(state))
                        .font(.system(size: 12.5))
                        .foregroundStyle(.white.opacity(0.68))
                        .lineLimit(1)
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 9)
            }
            .frame(height: 74)
            .frame(maxWidth: .infinity)
            .clipShape(RoundedRectangle(cornerRadius: 18))
            .overlay(
                RoundedRectangle(cornerRadius: 18)
                    .strokeBorder(.white.opacity(0.18), lineWidth: 1))
            .shadow(color: .black.opacity(0.4), radius: 8, y: 4)

            // 当前歌词行：灰字次级，不与歌名抢层级
            if !state.lyric.isEmpty {
                Text(state.lyric)
                    .font(.system(size: 12.5, weight: .medium))
                    .foregroundStyle(.white.opacity(0.48))
                    .lineLimit(1)
            }

            // 进度：播放中 timerInterval 本地自走，暂停退静态比例
            if state.playing, state.duration > 0, state.updatedAt > 0 {
                let start = Date(timeIntervalSince1970: state.updatedAt - state.position)
                ProgressView(timerInterval: start...start.addingTimeInterval(state.duration),
                             countsDown: false) { EmptyView() } currentValueLabel: { EmptyView() }
                    .progressViewStyle(.linear)
                    .tint(accent)
                    .frame(height: 4)
            } else {
                GeometryReader { geo in
                    ZStack(alignment: .leading) {
                        Capsule().fill(.white.opacity(0.18))
                        Capsule().fill(LinearGradient(
                            colors: [accent, Color(red: 0.91, green: 0.47, blue: 0.78)],
                            startPoint: .leading, endPoint: .trailing))
                            .frame(width: geo.size.width * CGFloat(min(1, max(0, state.progress))))
                    }
                }
                .frame(height: 4)
            }

            // 控制行：上一首 / 播放暂停（状态）/ 下一首
            HStack(spacing: 0) {
                Image(systemName: "backward.fill")
                    .font(.system(size: 18, weight: .semibold))
                    .foregroundStyle(.white.opacity(0.85))
                    .frame(maxWidth: .infinity)
                Image(systemName: state.playing ? "pause.fill" : "play.fill")
                    .font(.system(size: 26, weight: .semibold))
                    .foregroundStyle(.white)
                    .frame(maxWidth: .infinity)
                Image(systemName: "forward.fill")
                    .font(.system(size: 18, weight: .semibold))
                    .foregroundStyle(.white.opacity(0.85))
                    .frame(maxWidth: .infinity)
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 11)
        .background(
            LinearGradient(
                colors: [Color(red: 0.10, green: 0.09, blue: 0.14),
                         Color(red: 0.04, green: 0.04, blue: 0.07)],
                startPoint: .top, endPoint: .bottom))
    }

    private var coverPlaceholder: some View {
        ZStack {
            LinearGradient(
                colors: [Color(red: 0.32, green: 0.38, blue: 0.58),
                         Color(red: 0.10, green: 0.13, blue: 0.28)],
                startPoint: .topLeading, endPoint: .bottomTrailing)
            Image(systemName: "music.note")
                .font(.system(size: 30, weight: .medium))
                .foregroundStyle(.white.opacity(0.85))
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func subtitle(_ state: XmusicActivityAttributes.ContentState) -> String {
        if !state.album.isEmpty && !state.artist.isEmpty {
            return "\(state.artist) · \(state.album)"
        }
        return state.artist.isEmpty ? "雾中展柜" : state.artist
    }

    private func statusPill(_ playing: Bool) -> some View {
        HStack(spacing: 5) {
            Circle()
                .fill(playing ? accent : Color.white.opacity(0.4))
                .frame(width: 6, height: 6)
            Text(playing ? "正在播放" : "已暂停")
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(.white.opacity(0.85))
        }
        .padding(.horizontal, 9)
        .padding(.vertical, 4)
        .background(.white.opacity(0.13), in: Capsule())
    }

    // MARK: - 封面与声波

    @ViewBuilder
    private func cover(_ urlString: String, size: CGFloat, radius: CGFloat) -> some View {
        if let url = URL(string: urlString), !urlString.isEmpty {
            AsyncImage(url: url) { image in
                image.resizable().scaledToFill()
            } placeholder: {
                placeholder(size: size)
            }
            .frame(width: size, height: size)
            .clipShape(RoundedRectangle(cornerRadius: radius))
        } else {
            placeholder(size: size)
                .clipShape(RoundedRectangle(cornerRadius: radius))
        }
    }

    private func placeholder(size: CGFloat) -> some View {
        ZStack {
            LinearGradient(
                colors: [Color(red: 0.32, green: 0.38, blue: 0.58),
                         Color(red: 0.10, green: 0.13, blue: 0.28)],
                startPoint: .topLeading, endPoint: .bottomTrailing)
            Image(systemName: "music.note")
                .font(.system(size: size * 0.42, weight: .medium))
                .foregroundStyle(.white.opacity(0.85))
        }
        .frame(width: size, height: size)
    }

    private func wave(_ playing: Bool, compact: Bool = false) -> some View {
        let heights: [CGFloat] = compact ? [6, 12, 8, 14, 7] : [8, 15, 10, 17, 9]
        return HStack(alignment: .center, spacing: 2.5) {
            ForEach(Array(heights.enumerated()), id: \.offset) { _, h in
                Capsule()
                    .fill(playing
                        ? AnyShapeStyle(LinearGradient(
                            colors: [accent, Color(red: 0.91, green: 0.47, blue: 0.78)],
                            startPoint: .bottom, endPoint: .top))
                        : AnyShapeStyle(Color.white.opacity(0.35)))
                    .frame(width: 3, height: playing ? h : 5)
            }
        }
        .frame(height: compact ? 14 : 17)
    }
}
