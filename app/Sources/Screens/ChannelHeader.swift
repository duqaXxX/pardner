// The channel's header, one block across the centre column and the thread panel (one-header design, 2): the title row, with the panel buttons.
// `PaneSplit` hosts it above the split, so it is as wide as the two columns together whatever the sidebar's width.
import Conversation
import DesignSystem
import SwiftUI

struct ChannelHeader: View {
    let model: ReadingModel
    let channel: Channel
    /// The channel acts; nil where the window has no pairing.
    var channels: ChannelsModel?
    /// The panel the column shows; the buttons look the same whatever it is, and tell VoiceOver which one is selected.
    var shown: SidePanel?
    /// Opens or closes the Files panel; nil where the window has no pairing, which has no bot to ask.
    var toggleFiles: (() -> Void)?
    /// The button that opens or closes the GitHub panel; nil where the window has no pairing or the setting is off.
    var toggleGithub: (() -> Void)?

    var body: some View {
        // The row is 44 high with 10 of it above, so the content is centred in the 34 below: 27 points from the top, as the board's header centres its title.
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
        .frame(height: PardnerMetrics.channelHeaderHeight, alignment: .top)
        .background(PardnerColor.frame)
        .movesWindow()
        .overlay(alignment: .bottom) { Rectangle().fill(PardnerColor.line).frame(height: 1) }
    }
}
