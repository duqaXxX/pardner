// The Files panel's shell (files and GitHub panels design, section 5, "App"): the selector, the refresh and close controls and the header line over a
// body that the tree fills (the next unit). Spacing, sizes and colours are the prototype's, mapped to the design system's tokens.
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
    /// The clock the age counts from; nil is the real one.
    var now: Date?
    /// What fills the body: the filter, the tree and the composer; nil draws the empty line.
    var content: AnyView?

    static let empty = "No files read yet."

    /// The header's second fact: whose machine the files are on.
    static func machine(bot: String?) -> String { bot.map { "On \($0)'s machine" } ?? "No bot is set up here" }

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
        guard let date else { return nil }
        let age = now.timeIntervalSince(date)
        switch age {
        case ..<60: return "Updated just now"
        case ..<3600: return "Updated \(Int(age / 60)) min ago"
        case ..<86_400: return "Updated \(Int(age / 3600)) h ago"
        default: return "Updated \(Naming.dateTime(date))"
        }
    }

    var body: some View {
        VStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 6) {
                    SidePanelSelector(options: options, selection: $selection)
                    Spacer(minLength: 0)
                    PanelIconButton(symbol: "arrow.clockwise", label: "Refresh") { refresh?() }.disabled(refresh == nil)
                    PanelIconButton(symbol: "xmark", label: "Close the panel", action: close)
                }
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 12) { name; machine.layoutPriority(1); Spacer(minLength: 0); age }
                    VStack(alignment: .leading, spacing: 4) {
                        HStack(spacing: 12) { name; Spacer(minLength: 0); age }
                        machine
                    }
                }
                .font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted).lineLimit(1)
            }
            .padding(EdgeInsets(top: 10, leading: 20, bottom: 12, trailing: 12))
            .overlay(alignment: .bottom) { Rectangle().fill(PardnerColor.line).frame(height: 1) }
            if let content { content } else {
                Text(Self.empty).font(PardnerFont.ui(size: 13, weight: .regular)).foregroundStyle(PardnerColor.muted).frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .background(PardnerColor.panel)
    }

    @ViewBuilder private var name: some View {
        if let name = Self.title(repository: repository, folder: folder) {
            Text(verbatim: name).font(PardnerFont.mono(size: 12, weight: .regular)).foregroundStyle(PardnerColor.text).truncationMode(.middle)
        }
    }

    private var machine: Text {
        let words = Text(Self.machine(bot: bot))
        guard let branch else { return words }
        return words + Text(" \u{00B7} branch ") + Text(verbatim: branch).font(PardnerFont.mono(size: 12, weight: .regular))
    }

    @ViewBuilder private var age: some View {
        // A timeline of its own redraws the age each minute: the panel is not drawn again while nothing else changes.
        TimelineView(.periodic(from: .now, by: 60)) { context in
            if let words = Self.updated(updated, now: now ?? context.date) { Text(words) }
        }
    }
}
