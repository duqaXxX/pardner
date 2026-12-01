// The channel's panel, "Channel Settings…" (bot setup design 3.5): the bots set up in the channel, each with its folder, what its new threads start with,
// and Change…, which opens the setup window. Colours, radii and the gap are the design system's tokens.
import Conversation
import DesignSystem
import SwiftUI

/// What the panel lists, read from the answers of the channel's bots to `/bind`.
enum ChannelPanel {
    static let emptyLine = "No bot is set up here. Mention one in the channel to set it up."
    static let footer = "Mention another bot in the channel to add it. Changes apply to new threads; threads already open keep what they use."

    /// One bot's card.
    struct BotCard: Equatable, Identifiable {
        let bot: Data
        let name: String
        /// The folder as the bot's last answer says it is bound, even when that answer refused a change.
        let folder: String
        /// The model, the effort and the mode its new threads start with, or `not known yet`.
        let starts: String
        /// The folder's state in words, only when the bot cannot use it.
        let state: String?
        var id: Data { bot }
    }

    /// The cards of the bots that answered a `/bind` in `channel`, by name: `bound` is the list, not the bot of the newest prompt, so two bots are two cards.
    @MainActor static func cards(of channel: Channel, in reading: ReadingModel) -> [BotCard] {
        let cards = channel.bound.values.map { (answer: BindAnswer) -> BotCard in
            let bot = answer.bot
            return BotCard(bot: bot, name: Naming.sender(bot, in: reading), folder: answer.bind.folder,
                           starts: starts(channel.defaults[bot], of: reading.profiles[bot]), state: words(answer.bind.state))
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
        let model = choice.model == SessionChoice.defaultWord ? "Default" : name.map(CodeMarks.shownInProse) ?? choice.model
        return "\(model) \u{B7} Effort \(choice.effort) \u{B7} \(choice.mode.title)"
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
        .onChange(of: channels.askableDefaults(in: id), initial: true) { _ = channels.askMissingDefaults(in: id) }
    }

    private func card(_ card: ChannelPanel.BotCard) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 10) {
                Avatar(name: card.name, isBot: true, icon: model.profiles[card.bot]?.icon.flatMap(NSImage.init(data:)), size: 26).accessibilityHidden(true)
                Text(verbatim: card.name).font(PardnerFont.ui(size: 14, weight: .semibold)).lineLimit(1)
                Spacer(minLength: 12)
                Button("Change\u{2026}") { channels.openSetup(channel: id, bot: card.bot, mode: .change) }
                    .buttonStyle(PardnerButton(prominent: false)).disabled(!channels.canChange(channel: id, bot: card.bot)).accessibilityLabel("Change \(card.name)")
            }
            Grid(alignment: .topLeading, horizontalSpacing: 14, verticalSpacing: 10) {
                GridRow {
                    Text("Folder").foregroundStyle(PardnerColor.muted)
                    Text(verbatim: card.folder).font(PardnerFont.mono(size: 12.5, weight: .regular)).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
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

extension ChannelsModel {
    /// The change window being opened on `bot`: a word sent before now that the bot has not answered is no longer waited for (a bot that is offline never answers,
    /// and the window would wait for ever), and the bot is asked as `askDefaults` says.
    @discardableResult
    func openDefaults(in channel: Data, bot: Data) -> Task<Void, Never>? {
        guard canBind(channel), let composer = composers?.composer(channel: channel) else { return nil }
        composer.endDefaultsWaits(of: bot)
        return askDefaults(in: channel, bot: bot)
    }

    /// Whether a word can reach `bot` from the channel now, whatever it waits for: the panel and the change window ask again when this turns true (the devices are
    /// read, the bot is active and lists its models), as one opened before that asked nothing.
    func canAskDefaults(in channel: Data, bot: Data) -> Bool {
        canBind(channel) && composers?.composer(channel: channel).defaultsUnreachable(to: bot) == nil
    }

    /// The bots of the channel's list whose defaults are not known and that a word can reach now, by id: the panel asks when this changes, so a bot that never
    /// answers is asked once, not again on every look.
    func askableDefaults(in channel: Data) -> [Data] {
        guard let read = composers?.composer(channel: channel).reading.channels[channel] else { return [] }
        return read.bound.keys.filter { read.defaults[$0] == nil && canAskDefaults(in: channel, bot: $0) }.sorted { $0.lexicographicallyPrecedes($1) }
    }

    /// Asks each bot of the list that has told no defaults (`askDefaults` sends one at a time per bot, and none to a bot with a word unanswered).
    @discardableResult
    func askMissingDefaults(in channel: Data) -> [Task<Void, Never>] {
        askableDefaults(in: channel).compactMap { askDefaults(in: channel, bot: $0) }
    }

    /// Asks `bot` what the channel's new threads start with, by a bare `/model` at the top as a control prompt, whose answer carries the defaults and is not
    /// drawn. Sent only for a bot that has none of them yet, in a channel whose bind answer is that bot's; nothing is sent where `ComposerModel.defaultsOff` gives a reason, a bot
    /// that lists no models (older than the answer, it would take the word as a prompt and open a thread) and an unanswered word to it included.
    @discardableResult
    func askDefaults(in channel: Data, bot: Data) -> Task<Void, Never>? {
        guard canBind(channel), let composer = composers?.composer(channel: channel) else { return nil }
        guard let read = composer.reading.channels[channel], read.defaults[bot] == nil, read.bound[bot] != nil else { return nil }
        return composer.setDefault(ControlPrompt.asksDefaults, to: bot)
    }
}
