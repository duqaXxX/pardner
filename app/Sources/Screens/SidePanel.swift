// What the main window's right column shows (files and GitHub panels design, section 5, "App"): a thread's panel, the Files panel or the GitHub panel, with the moves
// between them as plain functions, so that no window is needed to test them.
import Conversation
import DesignSystem
import SwiftUI

/// The column's content; nil in `MainWindow` is a closed column. The thread the owner opened stays open while the Files or the GitHub panel shows, and the panel follows it.
enum SidePanel: Equatable {
    case thread(String)
    case files
    case github

    /// An entry of the selector at the panel's top.
    enum Pick: Hashable {
        case thread, files, github

        /// The entries: the thread's only while one is open, the GitHub panel's only while it is offered (`githubOffered`).
        static func options(openThread: String?, github: Bool = true) -> [Pick] { (openThread == nil ? [] : [.thread]) + [.files] + (github ? [.github] : []) }

        func panel(openThread: String?) -> SidePanel? {
            switch self {
            case .files: .files
            case .github: .github
            case .thread: openThread.map(SidePanel.thread)
            }
        }

        var title: String {
            switch self {
            case .thread: "Thread"
            case .files: "Files"
            case .github: "GitHub"
            }
        }
    }

    var pick: Pick {
        switch self {
        case .thread: .thread
        case .files: .files
        case .github: .github
        }
    }

    /// What the column draws: a thread's panel only while that thread is the open one (a thread that settled as a word or went closes it), the GitHub panel only
    /// while it is offered (`githubOffered`).
    static func shown(_ side: SidePanel?, openThread: String?, github: Bool = true) -> SidePanel? {
        if case .thread(let key)? = side { return key == openThread ? side : nil }
        return side == .github && !github ? nil : side
    }

    /// The column after the thread `key` was opened, or closed (nil): an opened thread shows its panel; a closed one leaves the Files or the GitHub panel.
    static func afterThread(_ key: String?, was side: SidePanel?) -> SidePanel? {
        if let key { return .thread(key) }
        if case .thread? = side { return nil }
        return side
    }

    /// The column after the sessions board was entered: the Files and GitHub panels belong to a channel and close; a thread's panel stays.
    static func afterBoardEntered(_ side: SidePanel?, openThread: String?) -> SidePanel? {
        switch side {
        case .files?, .github?: openThread.map(SidePanel.thread)
        default: side
        }
    }

    /// The column after the header's folder button: the Files panel, or back to the open thread (none: closed) when it was showing.
    static func afterFilesButton(_ side: SidePanel?, openThread: String?) -> SidePanel? { afterButton(.files, side, openThread: openThread) }

    /// The column after the header's GitHub button: the GitHub panel, or back to the open thread (none: closed) when it was showing.
    static func afterGithubButton(_ side: SidePanel?, openThread: String?) -> SidePanel? { afterButton(.github, side, openThread: openThread) }

    /// Whether the channel offers the GitHub panel: its setting is on and the bot the panel would ask (`FilesPanel.bot`) says its folder has a GitHub remote. The result is
    /// the `github` of `options`, `shown` and `headerButtons`; a bot that has told no state, or an older one, says no.
    @MainActor static func githubOffered(setting: Bool, channel: Channel, openThread: MessageThread?, in reading: ReadingModel) -> Bool {
        guard setting else { return false }
        let bot = FilesPanel.bot(thread: openThread?.bot, channel: ChannelPanel.cards(of: channel, in: reading).map(\.bot))
        return bot.flatMap { channel.github[$0] } ?? false
    }

    /// The header's panel buttons: both need a pairing to ask a bot with, and the GitHub one is there only while the panel is offered (`githubOffered`).
    static func headerButtons(paired: Bool, github: Bool) -> (files: Bool, github: Bool) { (paired, paired && github) }

    private static func afterButton(_ panel: SidePanel, _ side: SidePanel?, openThread: String?) -> SidePanel? {
        side == panel ? openThread.map(SidePanel.thread) : panel
    }
}

/// The selector's geometry, which the driver of the tests aims its clicks by: the container's inset round its items, the gap between two items, an item's height and the room on each
/// side of its word.
enum SidePanelSelectorGeometry {
    static let inset: CGFloat = 2, gap: CGFloat = 2, itemHeight: CGFloat = 28, itemPadding: CGFloat = 12
    /// The room between an item's word and its count.
    static let countGap: CGFloat = 6
}

/// A selector of any options: the panel's (Thread, Files, GitHub), the GitHub panel's lists and the issues' filter share it. The prototype draws it as a 2 point inset container on `raised`
/// holding 28 point high items (32 points with the inset); every item is semibold (the prototype's 600), the chosen one on the panel's ground in `text`, the others in `muted`, with no
/// accent colour and no separators. An option with a `count` shows it after its word, in medium at 0.8 opacity as the prototype's tabs do. Each item is a button, so that the keyboard and
/// VoiceOver reach it (the chosen one has the selected trait), and the group is one element that says `label`.
struct SidePanelSelector<Option: Hashable>: View {
    typealias Geometry = SidePanelSelectorGeometry
    let options: [Option]
    @Binding var selection: Option
    var label = "Panel"
    let title: (Option) -> String
    var count: (Option) -> Int? = { _ in nil }

    var body: some View {
        HStack(spacing: Geometry.gap) {
            ForEach(options, id: \.self) { option in
                let chosen = option == selection
                Button { selection = option } label: {
                    HStack(spacing: Geometry.countGap) {
                        Text(verbatim: title(option)).font(PardnerFont.ui(size: 13, weight: .semibold))
                        if let number = count(option) { Text(verbatim: "\(number)").font(PardnerFont.ui(size: 13, weight: .medium)).opacity(0.8) }
                    }
                    .foregroundStyle(chosen ? PardnerColor.text : PardnerColor.muted)
                    .padding(.horizontal, Geometry.itemPadding).frame(height: Geometry.itemHeight)
                    .background(chosen ? PardnerColor.panel : .clear, in: RoundedRectangle(cornerRadius: PardnerMetrics.controlRadius))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.clickable).accessibilityAddTraits(chosen ? .isSelected : [])
            }
        }
        // The container's radius is the items' plus its inset, so that the two curves are concentric.
        .padding(Geometry.inset).background(PardnerColor.raised, in: RoundedRectangle(cornerRadius: PardnerMetrics.controlRadius + Geometry.inset))
        .fixedSize().accessibilityElement(children: .contain).accessibilityLabel(label)
    }
}

/// The header's padding, the prototype's: where the selector starts and where the header row stands under the top of the panel.
enum SidePanelHeader {
    static let leading: CGFloat = 20, top: CGFloat = 10, bottom: CGFloat = 12, trailing: CGFloat = 12
}

/// The header's muted lines: 16 points high, with 8 points between two of them. The Thread panel's data row was 28 points high before the panels shared a frame, which is the
/// reference for the space round a single line: `inset` more over the first and under the last (the 10 points under the header row and the 12 over the 1 point line are the frame's).
enum SidePanelMeta {
    static let line: CGFloat = 16
    static let gap: CGFloat = 8
    static let inset: CGFloat = 6
}

extension View {
    /// One muted line of a panel's header, 16 points high whatever its font, so that the line under it stands in the same place in every panel.
    func panelMetaLine() -> some View { frame(height: SidePanelMeta.line) }
}

/// The frame of the three side panels (Thread, Files, GitHub), so that a change to it shows in all of them: the header row (the selector on the left; on the right the panel's own
/// buttons, then the close button), the muted lines under it (`SidePanelMeta`), the 1 point line, the content over the rest of the height, and the foot (the composer) pinned at the bottom.
/// Spacing, sizes and colours are the prototype's, mapped to the design system's tokens.
struct SidePanelFrame<Actions: View, Meta: View, Content: View, Foot: View>: View {
    let options: [SidePanel.Pick]
    @Binding var selection: SidePanel.Pick
    let close: () -> Void
    var closeLabel = "Close the panel"
    /// The panel's own buttons, left of the close button.
    @ViewBuilder let actions: Actions
    /// The lines under the header row, in the prototype's muted words: each one a `panelMetaLine()`; the frame puts `SidePanelMeta.gap` between two and `SidePanelMeta.inset` round them.
    @ViewBuilder let meta: Meta
    /// What fills the height between the header and the foot; whatever it is, it takes all of it.
    @ViewBuilder let content: Content
    @ViewBuilder let foot: Foot

    var body: some View {
        VStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 6) {
                    SidePanelSelector(options: options, selection: $selection, title: \.title)
                    Spacer(minLength: 0)
                    actions
                    PanelIconButton(symbol: "xmark", label: closeLabel, action: close)
                }
                .movesWindow()
                VStack(alignment: .leading, spacing: SidePanelMeta.gap) { meta }.padding(.vertical, SidePanelMeta.inset)
            }
            .padding(EdgeInsets(top: SidePanelHeader.top, leading: SidePanelHeader.leading, bottom: SidePanelHeader.bottom, trailing: SidePanelHeader.trailing))
            // Under the padding, as the prototype's border is: 6 and 12 points between the last muted line and the line.
            Rectangle().fill(PardnerColor.line).frame(height: 1)
            content.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            foot
        }
        .background(PardnerColor.panel)
    }
}

/// A 30 point square icon button of the panel's header and of the channel's, in `muted`. It looks the same while the panel it opens shows; `selected` is VoiceOver's
/// state alone (the `isSelected` trait).
struct PanelIconButton: View {
    let symbol: String
    let label: String
    var selected = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: symbol).font(.system(size: 13, weight: .semibold)).frame(width: 30, height: 30)
                .contentShape(Rectangle())
        }
        .buttonStyle(.clickable).foregroundStyle(PardnerColor.muted)
        .help(label).accessibilityLabel(label).accessibilityAddTraits(selected ? .isSelected : [])
    }
}
