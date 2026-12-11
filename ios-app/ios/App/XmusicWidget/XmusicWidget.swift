import ActivityKit
import SwiftUI
import WidgetKit

@main
struct XmusicWidgetBundle: WidgetBundle {
    var body: some Widget { XmusicLiveActivity() }
}

struct XmusicLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: XmusicActivityAttributes.self) { context in
            HStack(spacing: 10) {
                cover(context.state.coverUrl, size: 44)
                VStack(alignment: .leading, spacing: 2) {
                    Text(context.state.title).font(.headline).lineLimit(1)
                    Text(context.state.artist).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
                Spacer()
                wave(context.state.playing)
            }
            .padding(14)
            .activityBackgroundTint(Color.black.opacity(0.85))
            .activitySystemActionForegroundColor(.white)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) { cover(context.state.coverUrl, size: 52) }
                DynamicIslandExpandedRegion(.center) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(context.state.title).font(.headline).lineLimit(1)
                        Text(context.state.artist).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                    }
                }
                DynamicIslandExpandedRegion(.trailing) { wave(context.state.playing) }
                DynamicIslandExpandedRegion(.bottom) {
                    Text(context.state.playing ? "正在播放" : "已暂停").font(.caption2).foregroundStyle(.secondary)
                }
            } compactLeading: {
                cover(context.state.coverUrl, size: 24)
            } compactTrailing: {
                wave(context.state.playing)
            } minimal: {
                cover(context.state.coverUrl, size: 24)
            }
        }
    }
    @ViewBuilder func cover(_ url: String, size: CGFloat) -> some View {
        if let u = URL(string: url), !url.isEmpty {
            AsyncImage(url: u) { img in img.resizable().scaledToFill() } placeholder: { Color.gray.opacity(0.4) }
                .frame(width: size, height: size).clipShape(RoundedRectangle(cornerRadius: size * 0.28))
        } else {
            RoundedRectangle(cornerRadius: size * 0.28).fill(Color.gray.opacity(0.4)).frame(width: size, height: size)
        }
    }
    func wave(_ playing: Bool) -> some View {
        HStack(spacing: 2.5) {
            ForEach([8, 14, 10, 16, 9], id: \.self) { h in
                Capsule().fill(playing ? Color.pink : Color.gray).frame(width: 3, height: CGFloat(playing ? h : 5))
            }
        }
    }
}
