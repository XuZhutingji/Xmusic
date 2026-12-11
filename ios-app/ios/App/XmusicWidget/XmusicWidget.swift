import ActivityKit
import SwiftUI
import WidgetKit

/// Xmusic 灵动岛 / 锁屏 Live Activity。
///
/// 点按回 App（实测修）：锁屏横幅与灵动岛展开态都挂
/// `.widgetURL(xmusic://now)`，App 的 Info.plist 注册了 `xmusic`
/// URL scheme，AppDelegate 收到后经 DynamicIslandPlugin 通知 JS
/// 直接落到播放页。旧版两处都没有：点开灵动岛无处可去，回不了 App。
///
/// 锁屏展示：封面雾化溶解为背景（与 App 内播放页同一语言），
/// 左封面、歌名/歌手/专辑、右侧播放状态与声波，底部 XMUSIC 字标
/// + 状态胶囊；深色压暗保证浅封面下白字可读。
@main
struct XmusicWidgetBundle: WidgetBundle {
    var body: some Widget { XmusicLiveActivity() }
}

/// 点按灵动岛/锁屏横幅的回 App 深链（scheme 在 App Info.plist 注册）
private let openNowURL = URL(string: "xmusic://now")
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
                DynamicIslandExpandedRegion(.leading) {
                    cover(context.state.coverUrl, size: 54, radius: 13)
                        .padding(.leading, 4)
                }
                DynamicIslandExpandedRegion(.center) {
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
                DynamicIslandExpandedRegion(.trailing) {
                    wave(context.state.playing)
                        .padding(.trailing, 6)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    HStack(spacing: 8) {
                        statusPill(context.state.playing)
                        Spacer()
                        Text("点按回到 Xmusic")
                            .font(.system(size: 11))
                            .foregroundStyle(.white.opacity(0.45))
                    }
                    .padding(.horizontal, 6)
                    .padding(.top, 2)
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
        ZStack {
            // 封面雾化背景：与播放页「封面溶解为氛围」同一语言
            if let url = URL(string: state.coverUrl), !state.coverUrl.isEmpty {
                AsyncImage(url: url) { image in
                    image.resizable().scaledToFill()
                } placeholder: {
                    Color.clear
                }
                .blur(radius: 34)
                .opacity(0.55)
                .clipped()
            }
            LinearGradient(
                colors: [.black.opacity(0.42), .black.opacity(0.78)],
                startPoint: .topLeading, endPoint: .bottomTrailing)

            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 13) {
                    cover(state.coverUrl, size: 58, radius: 14)
                        .overlay(
                            RoundedRectangle(cornerRadius: 14)
                                .strokeBorder(.white.opacity(0.22), lineWidth: 1))
                        .shadow(color: .black.opacity(0.45), radius: 10, y: 4)
                    VStack(alignment: .leading, spacing: 4) {
                        Text(state.title.isEmpty ? "Xmusic" : state.title)
                            .font(.system(size: 17.5, weight: .semibold))
                            .foregroundStyle(.white)
                            .lineLimit(1)
                        Text(subtitle(state))
                            .font(.system(size: 13))
                            .foregroundStyle(.white.opacity(0.68))
                            .lineLimit(1)
                    }
                    Spacer(minLength: 8)
                    VStack(spacing: 7) {
                        Image(systemName: state.playing ? "pause.fill" : "play.fill")
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(.white)
                            .frame(width: 38, height: 38)
                            .background(.white.opacity(0.16), in: Circle())
                            .overlay(Circle().strokeBorder(.white.opacity(0.2), lineWidth: 1))
                        wave(state.playing, compact: true)
                    }
                }
                HStack(spacing: 8) {
                    Text("XMUSIC")
                        .font(.system(size: 10, weight: .semibold))
                        .tracking(3.2)
                        .foregroundStyle(.white.opacity(0.55))
                    statusPill(state.playing)
                    Spacer()
                    Text("点按打开播放页")
                        .font(.system(size: 11))
                        .foregroundStyle(.white.opacity(0.45))
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 14)
        }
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
