import SwiftUI
import WidgetKit
#if canImport(ActivityKit)
import ActivityKit

/// Xmusic 灵动岛：紧凑态左封面右波形，展开态封面+歌名+歌手+波形，
/// 锁屏态一条玻璃胶囊。封面走网络图（AsyncImage），失败时退化为音符占位。
@main
struct XmusicWidgetBundle: WidgetBundle {
    var body: some Widget { XmusicLiveActivityWidget() }
}

struct XmusicLiveActivityWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: XmusicActivityAttributes.self) { context in
            // 锁屏 / 横幅
            HStack(spacing: 12) {
                cover(context.state.coverUrl, size: 46, radius: 10)
                VStack(alignment: .leading, spacing: 2) {
                    Text(context.state.title).font(.headline).lineLimit(1)
                    Text(context.state.artist).font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
                }
                Spacer()
                wave(playing: context.state.playing)
            }
            .padding(14)
            .activityBackgroundTint(Color.black.opacity(0.72))
            .activitySystemActionForegroundColor(.white)
        } dynamicIsland: { context in
            DynamicIsland {
                // 展开态：封面 + 歌名 + 波形
                DynamicIslandExpandedRegion(.leading) {
                    cover(context.state.coverUrl, size: 52, radius: 12)
                }
                DynamicIslandExpandedRegion(.center) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(context.state.title).font(.headline).lineLimit(1)
                        Text(context.state.artist).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                    }
                }
                DynamicIslandExpandedRegion(.trailing) {
                    wave(playing: context.state.playing)
                }
            } compactLeading: {
                cover(context.state.coverUrl, size: 24, radius: 7)
            } compactTrailing: {
                wave(playing: context.state.playing)
            } minimal: {
                wave(playing: context.state.playing)
            }
            .keylineTint(Color(red: 0.94, green: 0.65, blue: 0.85))
        }
    }

    @ViewBuilder
    private func cover(_ urlString: String, size: CGFloat, radius: CGFloat) -> some View {
        if let url = URL(string: urlString) {
            AsyncImage(url: url) { image in
                image.resizable().scaledToFill()
            } placeholder: {
                placeholder(size: size)
            }
            .frame(width: size, height: size)
            .clipShape(RoundedRectangle(cornerRadius: radius))
        } else {
            placeholder(size: size).clipShape(RoundedRectangle(cornerRadius: radius))
        }
    }

    private func placeholder(size: CGFloat) -> some View {
        ZStack {
            Color(white: 0.16)
            Image(systemName: "music.note").foregroundStyle(.pink)
        }
        .frame(width: size, height: size)
    }

    private func wave(playing: Bool) -> some View {
        HStack(spacing: 2.5) {
            ForEach([0.45, 0.85, 0.6, 1.0, 0.5], id: \.self) { h in
                Capsule()
                    .fill(Color(red: 0.94, green: 0.65, blue: 0.85))
                    .frame(width: 3, height: playing ? 16 * h : 5)
            }
        }
        .frame(height: 16)
    }
}
#endif
