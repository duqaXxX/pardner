// The Files panel's shell (files and GitHub panels design, section 5, "App"), which the GitHub panel uses too: `SidePanelFrame` with the refresh button, the header line
// and the body and foot the host gives.
import Conversation
import DesignSystem
import SwiftUI

struct FilesPanel: View {
    /// The bot's name; nil while the channel has no bot.
    let bot: String?
    /// The bound folder: it names the repository until the bot's answer does.
    let folder: String?
    /// `owner/name`, which the bot's answer gives and which names the header in place of the folder.
    var repository: String?
    var branch: String?
    var updated: Date?
    let options: [SidePanel.Pick]
    @Binding var selection: SidePanel.Pick
    /// Asks the bot again; nil while there is nothing to ask.
    var refresh: (() -> Void)?
    let close: () -> Void
    /// The GitHub panel's: the header's second fact is whose credentials read the lists, and the repository's page opens from a link.
    var credentials = false
    var page: URL?
    /// The clock the age counts from; nil is the real one.
    var now: Date?
    /// What fills the body: the filter and the tree; nil draws the empty line.
    var content: AnyView?
    /// The composer at the panel's foot.
    var foot: AnyView?

    static let empty = "No files read yet."

    /// The header's second fact: whose machine the files are on.
    static func machine(bot: String?, credentials: Bool = false) -> String {
        guard let bot else { return "No bot is set up here" }
        return credentials ? GithubWords.credentials(bot: bot) : "On \(bot)'s machine"
    }

    /// The folder's own name, the last component of its path; nil for none.
    static func folderName(_ folder: String?) -> String? {
        guard let folder, !folder.isEmpty else { return nil }
        let name = (folder as NSString).lastPathComponent
        return name.isEmpty ? folder : name
    }

    /// A thread the composer's picker offers.
    struct Target: Identifiable, Equatable {
        let key: String
        let title: String
        var id: String { key }
    }

    /// The threads of `channel` a message can go to: the sessions of the panel's `bot` (the bot whose files it lists) when it is the person's own, newest first.
    static func targets(in channel: Channel, ownBots: Set<Data>, bot: Data?) -> [Target] {
        guard let bot, ownBots.contains(bot) else { return [] }
        return channel.sessions.filter { $0.bot == bot }.map { Target(key: $0.key, title: $0.title.isEmpty ? "Thread" : $0.title) }
    }

    /// The picked thread when the picker offers it, else a new thread (nil): a thread that went is never sent to.
    static func target(_ key: String?, in targets: [Target]) -> String? { targets.contains { $0.key == key } ? key : nil }

    /// What the header names: the repository the bot says, else the folder's own name.
    static func title(repository: String?, folder: String?) -> String? { repository.flatMap { $0.isEmpty ? nil : $0 } ?? folderName(folder) }

    /// The bot the panel is about: the open thread's, else the channel's first (the cards list them by name).
    static func bot(thread: Data?, channel: [Data]) -> Data? { thread ?? channel.first }

    /// How long ago the list was read, in the words of the prototype; nil before the first read.
    static func updated(_ date: Date?, now: Date) -> String? {
        date.map { "Updated " + PanelAge.words($0, now: now) }
    }

    var body: some View {
        SidePanelFrame(options: options, selection: $selection, close: close, actions: {
            PanelIconButton(symbol: "arrow.clockwise", label: "Refresh") { refresh?() }.disabled(refresh == nil)
        }, meta: {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 12) { name; machine.layoutPriority(1); Spacer(minLength: 0); link; age }.panelMetaLine()
                VStack(alignment: .leading, spacing: SidePanelMeta.gap) {
                    HStack(spacing: 12) { name; Spacer(minLength: 0); age }.panelMetaLine()
                    HStack(spacing: 12) { machine; Spacer(minLength: 0); link }.panelMetaLine()
                }
            }
            .font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted).lineLimit(1)
        }, content: {
            if let content { content } else {
                Text(Self.empty).font(PardnerFont.ui(size: 13, weight: .regular)).foregroundStyle(PardnerColor.muted).frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }, foot: {
            if let foot { foot }
        })
    }

    @ViewBuilder private var name: some View {
        if let name = Self.title(repository: repository, folder: folder) {
            Text(verbatim: name).font(PardnerFont.mono(size: 12, weight: .regular)).foregroundStyle(PardnerColor.text).truncationMode(.middle)
        }
    }

    private var machine: Text {
        let words = Text(Self.machine(bot: bot, credentials: credentials))
        guard let branch else { return words }
        return words + Text(" \u{00B7} branch ") + Text(verbatim: branch).font(PardnerFont.mono(size: 12, weight: .regular))
    }

    @ViewBuilder private var link: some View {
        if let page { Link("Open on GitHub", destination: page).foregroundStyle(PardnerColor.brandText).clickable() }
    }

    @ViewBuilder private var age: some View {
        // A timeline of its own redraws the age each minute: the panel is not drawn again while nothing else changes.
        TimelineView(.periodic(from: .now, by: 60)) { context in
            if let words = Self.updated(updated, now: now ?? context.date) { Text(words) }
        }
    }
}
