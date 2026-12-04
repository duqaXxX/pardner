// The channel's header, one block across the centre column and the thread panel (one-header design, 2): the title row over the tab row.
// `PaneSplit` hosts it above the split, so it is as wide as the two columns together whatever the sidebar's width.
import Conversation
import DesignSystem
import SwiftUI

struct ChannelHeader: View {
    let model: ReadingModel
    let channel: Channel
    /// The channel acts; nil where the window has no pairing.
    var channels: ChannelsModel?
    @Binding var tab: MainWindow.Tab
    /// The panel the column shows; the buttons look the same whatever it is, and tell VoiceOver which one is selected.
    var shown: SidePanel?
    /// Opens or closes the Files panel; nil where the window has no pairing, which has no bot to ask.
    var toggleFiles: (() -> Void)?
    /// The button that opens or closes the GitHub panel; nil where the window has no pairing or the setting is off.
    var toggleGithub: (() -> Void)?

    var body: some View {
        VStack(spacing: 0) {
            // The row is 44 high with 10 of it above, so the content is centred in the 34 below.
            HStack(spacing: 10) {
                Text(Naming.channel(channel.id, in: model)).font(PardnerFont.title).lineLimit(1).layoutPriority(1)
                Spacer(minLength: 0)
                if let toggleFiles { PanelIconButton(symbol: "folder", label: "Files on the bot machine", selected: shown == .files, action: toggleFiles) }
                if let toggleGithub { PanelIconButton(symbol: "arrow.triangle.pull", label: "GitHub pull requests, issues and commits", selected: shown == .github, action: toggleGithub) }
                if let channels {
                    Menu { ChannelActions(model: model, channels: channels, channel: channel) } label: { Image(systemName: "ellipsis").frame(width: 30, height: 30) }
                    .menuStyle(.borderlessButton).menuIndicator(.hidden).clickable().fixedSize().accessibilityLabel("Channel actions")
                }
            }
            .padding(.horizontal, PardnerMetrics.margin).padding(.top, PardnerMetrics.channelTitleInset).frame(height: PardnerMetrics.channelTitleRow)
            HStack(spacing: 4) {
                ForEach(MainWindow.Tab.allCases, id: \.self) { item in tabButton(item, count: item == .sessions ? Self.sessionsCount(channel) : nil) }
                Spacer()
            }
            .padding(.horizontal, 10).frame(height: PardnerMetrics.tabRowHeight, alignment: .top)
        }
        .frame(height: PardnerMetrics.channelHeaderHeight)
        .background(PardnerColor.frame)
        .movesWindow()
        .overlay(alignment: .bottom) { Rectangle().fill(PardnerColor.line).frame(height: 1) }
    }

    /// The Sessions tab's count: the channel's sessions, nil while it has none. Counted, not sorted as `sessions` does.
    static func sessionsCount(_ channel: Channel) -> Int? {
        let count = channel.threads.values.filter(\.isSession).count
        return count == 0 ? nil : count
    }

    /// A tab of the row under the title: the chosen one in `text` over a rule in `brand`, the other in `muted`; the count of sessions in a pill.
    /// The label and the rule are `tabRowHeight - 1` high, from the row's top, so that the rule ends just above the header's 1 point line.
    private func tabButton(_ item: MainWindow.Tab, count: Int?) -> some View {
        let chosen = tab == item
        return Button { tab = item } label: {
            VStack(spacing: 0) {
                HStack(spacing: 6) {
                    Text(item.rawValue).font(PardnerFont.ui(size: 13, weight: .semibold))
                    if let count {
                        Text("\(count)").font(PardnerFont.ui(size: 11, weight: .semibold)).foregroundStyle(PardnerColor.text)
                            .padding(.horizontal, 5).frame(minWidth: 18, minHeight: 18).background(PardnerColor.raised, in: Capsule())
                    }
                }
                .foregroundStyle(chosen ? PardnerColor.text : PardnerColor.muted)
                .padding(.horizontal, 10).frame(height: PardnerMetrics.tabRowHeight - 3)
                Rectangle().fill(chosen ? PardnerColor.brand : .clear).frame(height: 2)
            }
            .fixedSize().contentShape(Rectangle())
        }
        .buttonStyle(.clickable)
        .accessibilityAddTraits(chosen ? .isSelected : [])
    }
}
