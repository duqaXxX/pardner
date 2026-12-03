// The channel's panel, "Channel Settings…" (bot setup design 3.5): the bots set up in the channel, each with its folder, what its new threads start with,
// and Change…, which opens the setup window. Colours, radii and the gap are the design system's tokens.
import Conversation
import DesignSystem
import SwiftUI

/// What the panel lists, read from the channel's bots: their state and their answers to `/bind`.
enum ChannelPanel {
    static let emptyLine = "No bot is set up here. Mention one in the channel to set it up."
    static let footer = "Mention another bot in the channel to add it. Changes apply to new threads; threads already open keep what they use."

    /// One bot's card.
    struct BotCard: Equatable, Identifiable {
        let bot: Data
        let name: String
        /// The folder as the bot's state or its last answer to `/bind` says it is bound, whichever is placed later, even when that answer refused a change.
        let folder: String
        /// The model, the effort and the mode its new threads start with, or `not known yet`.
        let starts: String
        /// The folder's state in words, only when the bot cannot use it; `No folder` for a bot whose folder was removed.
        let state: String?
        var id: Data { bot }

        /// `folder` as the card draws it: monospace text, so a hidden code point is its number and a Character holds at most 30 marks after its first scalar (#298).
        var shownFolder: String { CodeMarks.shown(folder) }
    }

    /// The cards of the bots that set a folder in `channel` (a state, or an answer to a `/bind`), by name: `bound` is the list, not the bot of the newest prompt, so two bots are two cards.
    @MainActor static func cards(of channel: Channel, in reading: ReadingModel) -> [BotCard] {
        let cards = channel.bound.values.map { (answer: BindAnswer) -> BotCard in
            let bot = answer.bot
            return BotCard(bot: bot, name: Naming.sender(bot, in: reading), folder: answer.bind.folder,
                           starts: starts(channel.defaults[bot], of: reading.profiles[bot]), state: answer.unbound ? "No folder" : words(answer.bind.state))
        }
        return cards.sorted { (x: BotCard, y: BotCard) -> Bool in
            let (a, b) = (x.name.lowercased(), y.name.lowercased())
            return a == b ? x.bot.lexicographicallyPrecedes(y.bot) : a < b
        }
    }

    /// `Opus 5.5 · Effort high · Normal`; a model the bot's list no longer holds shows as its value.
    private static func starts(_ choice: SessionChoice?, of profile: BotProfile?) -> String {
        guard let choice else { return "not known yet" }
        let name = profile?.models.first { $0.value == choice.model }?.name
        let model = choice.model == SessionChoice.defaultWord ? "Default" : CodeMarks.shownInProse(name ?? choice.model)
        return "\(model) \u{B7} Effort \(CodeMarks.shownInProse(choice.effort)) \u{B7} \(choice.mode.title)"
    }

    /// The state in words; nil for a usable folder.
    static func words(_ state: Bind.State) -> String? {
        switch state {
        case .usable: nil
        case .untrusted: "Not trusted in Claude Code: open the folder in Claude Code once and accept the trust prompt"
        case .missing: "The folder is missing"
        case .unreadable: "The folder cannot be read"
        }
    }
}

/// The panel's form for the channel `id`.
public struct ChannelPanelView: View {
    let model: ReadingModel
    let channels: ChannelsModel
    let id: Data

    /// The panel of channel `id` over `model`.
    public init(model: ReadingModel, channels: ChannelsModel, id: Data) { (self.model, self.channels, self.id) = (model, channels, id) }

    public var body: some View {
        let cards = model.channels[id].map { ChannelPanel.cards(of: $0, in: model) } ?? []
        VStack(alignment: .leading, spacing: PardnerMetrics.gap * 2.75) {
            VStack(alignment: .leading, spacing: 4) {
                Text("Channel Settings").font(PardnerFont.display(size: 22, weight: .bold)).accessibilityAddTraits(.isHeader)
                Text(Naming.channel(id, in: model)).font(PardnerFont.ui(size: 13, weight: .regular)).foregroundStyle(PardnerColor.muted)
            }
            VStack(alignment: .leading, spacing: 10) {
                Text("Bots in this channel").font(PardnerFont.ui(size: 13, weight: .semibold))
                ForEach(cards) { card in self.card(card) }
                Text(cards.isEmpty ? ChannelPanel.emptyLine : ChannelPanel.footer)
                    .font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted).fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(PardnerMetrics.gap * 3.5)
        .frame(width: 540)
        .background(PardnerColor.bg)
        .foregroundStyle(PardnerColor.text)
        .font(PardnerFont.ui(size: 14, weight: .regular))
    }

    private func card(_ card: ChannelPanel.BotCard) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 10) {
                Avatar(name: card.name, isBot: true, icon: Naming.botIcon(card.bot, in: model), size: 26).accessibilityHidden(true)
                Text(verbatim: card.name).font(PardnerFont.ui(size: 14, weight: .semibold)).lineLimit(1)
                Spacer(minLength: 12)
                Button("Change\u{2026}") { channels.openSetup(channel: id, bot: card.bot, mode: .change) }
                    .buttonStyle(PardnerButton(prominent: false)).disabled(!channels.canChange(channel: id, bot: card.bot)).accessibilityLabel("Change \(card.name)")
            }
            Grid(alignment: .topLeading, horizontalSpacing: 14, verticalSpacing: 10) {
                GridRow {
                    Text("Folder").foregroundStyle(PardnerColor.muted)
                    Text(verbatim: card.shownFolder).font(PardnerFont.mono(size: 12.5, weight: .regular)).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                }
                GridRow {
                    Text("Starts").foregroundStyle(PardnerColor.muted)
                    Text(verbatim: card.starts).textSelection(.enabled)
                }
                if let state = card.state {
                    GridRow {
                        Color.clear.frame(width: 0, height: 0)
                        Text(state).font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.delText).fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
            .font(PardnerFont.ui(size: 13, weight: .regular))
        }
        .padding(PardnerMetrics.gap * 2)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(PardnerColor.surface, in: RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).stroke(PardnerColor.line))
        .accessibilityElement(children: .contain)
    }
}
