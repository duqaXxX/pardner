// What the bot setup window does, apart from drawing it (bot setup design 3.4): the folder field and the bot's list under it, the three values
// new threads start with, and the flow of `Set up and send` and `Save`, one step after the previous one's answer. The window is the form window's
// `.setup` sheet; `ChannelsModel` makes one model per opening and ends it when the window closes.
import Conversation
import Foundation
import Observation

@MainActor @Observable
public final class BotSetupModel {
    /// The first mention of the bot in the channel, or `Change…` in Channel Settings.
    public enum Mode: Equatable { case first, change }

    /// Where the flow stands: the form is editable, or a step waits for the bot's answer, and the bot has not answered for a while.
    public enum Progress: Equatable { case editing, waiting, silent }

    public let channel: Data
    public let bot: Data
    public let mode: Mode
    /// What the folder field holds; typing takes back what the last try answered, and, when the text changed, sets what the rows filter on (a click does not, nor the field writing back the text it holds).
    public var folder: String { didSet { problem = nil; if !picking, folder != oldValue { filter = folder } } }
    /// What the person typed last: the rows under the field follow it, and a click on a row leaves it as it is.
    private var filter = ""
    private var picking = false
    /// What the last try answered, as the bot wrote it or as Pardner words a failure; nil after the next edit or try.
    public private(set) var problem: String?
    public private(set) var progress = Progress.editing
    /// What the person picked, whole; nil while nothing was (the shown values are then the bot's own).
    private var draft: SessionChoice?
    /// The listed folder the person last clicked: it is sent exactly while the field still reads it.
    private var picked: String?
    /// The message taken out of the composer for the length of the flow (design 3.4 step 1).
    private var held: ComposerModel.Held?
    private var stopped = false
    private var clock: Task<Void, Never>?
    /// The folder the window opened with: Save sends no `/bind` while the field still reads it.
    private let opened: String
    /// Whether the bot had removed the channel's folder when the window opened: Save then sends `/bind` even for the last folder, which the field reads.
    private let openedUnbound: Bool
    private let patience: Duration
    private let composer: ComposerModel
    private weak var channels: ChannelsModel?

    public static let openThreadsLine = "Threads already open keep what they use."
    public static let filterPrompt = "Filter, or type a full path"

    init(channel: Data, bot: Data, mode: Mode, composer: ComposerModel, channels: ChannelsModel?, patience: Duration = .seconds(15)) {
        (self.channel, self.bot, self.mode, self.composer, self.channels, self.patience) = (channel, bot, mode, composer, channels, patience)
        opened = composer.reading.channels[channel]?.bound[bot]?.bind.folder ?? ""
        openedUnbound = composer.reading.channels[channel]?.bound[bot]?.unbound ?? false
        folder = opened
    }

    private var read: Channel? { composer.reading.channels[channel] }
    private var profile: BotProfile? { composer.reading.profiles[bot] }

    public var botName: String { composer.name(of: bot) }

    /// The bot's name without the quotes a pairing label is drawn in: what its initial is taken from.
    public var markName: String { composer.choices().first { $0.id == bot }?.name ?? botName }

    /// Whether a message waits to be sent once the bot is set up.
    public var holdsMessage: Bool { mode == .first && (held != nil || composer.canSend && composer.label == bot) }

    public var buttonTitle: String { mode == .first ? "Set up and send" : "Save" }

    /// The window's heading: the bot and the channel, with `Set up` before them the first time.
    public var title: String {
        let place = "\(botName) in \(Naming.channel(channel, in: composer.reading))"
        return mode == .first ? "Set up \(place)" : place
    }

    /// What the first window explains under its heading, or that the bot's folder was removed; a change needs no explaining.
    public var subtitle: String? {
        guard mode == .first else { return nil }
        let lead = openedUnbound ? "\(botName)'s folder in this channel was removed." : "First time \(botName) is mentioned here."
        return "\(lead) Choose the folder it works in and how its new threads start. You can change this later in Channel Settings."
    }

    /// The note beside the button: the held message's promise in a first setup while one waits, the fixed line about open threads in a change.
    public var footerNote: String? {
        switch mode {
        case .first: holdsMessage ? "Your message to \(botName) is sent once it is set up." : nil
        case .change: Self.openThreadsLine
        }
    }

    /// The line under the button and the bot's name while a step waits; nil while the form is editable.
    public var waitingLine: String? {
        guard progress != .editing else { return nil }
        // An offline bot is said at once, without the patience; `unknown` and `online` keep today's lines (D5).
        let keep = holdsMessage ? " Close this window to keep your message in the composer." : ""
        if channels?.link?.botLight(bot) == .offline { return "\(botName) is offline." + keep }
        return progress == .waiting ? "Waiting for \(botName)\u{2026}" : "\(botName) has not answered yet. It may be offline." + keep
    }

    // MARK: the folder

    /// The allowed root the bot lists its folders under; nil from a bot that has told none or is older than the field.
    public var root: String? { profile?.folders == nil ? nil : profile?.root }

    /// `root` as the window draws it: monospace text, so a hidden code point is written as its number and a Character holds at most 30 marks after its first scalar (#298).
    public var shownRoot: String? { root.map(CodeMarks.shown) }

    /// The root with the one slash that joins it to a relative path.
    private var prefix: String? { root.map { $0.hasSuffix("/") ? $0 : $0 + "/" } }

    /// The bot's folders as full paths, in its order; nil with no list or no root to join them to.
    public var folders: [String]? { prefix.flatMap { prefix in profile?.folders?.map { prefix + $0 } } }

    private var trimmedFolder: String { folder.trimmingCharacters(in: .whitespacesAndNewlines) }

    /// The field holds a listed folder: one the person clicked, or text equal to a path of the bot's list.
    private var holdsListedFolder: Bool { picked == folder || folders?.contains(folder) == true }

    /// What `/bind` is sent: a typed folder trimmed, a listed one exactly as listed (`bindForm`).
    private var folderToSend: String { holdsListedFolder ? Self.bindForm(folder) : trimmedFolder }

    /// The rows under the field: the listed paths whose part under the root holds the text last typed (a typed path's root is left out), case ignored, in the
    /// bot's order. A listed folder typed as it is filters as it is, any other text trimmed, so a pasted newline hides no row. A click leaves the rows as they are.
    public var rows: [String] {
        guard let all = folders, let prefix else { return [] }
        var text = all.contains(filter) ? filter : filter.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.hasPrefix(prefix) { text.removeFirst(prefix.count) } else if text + "/" == prefix { text = "" }
        return text.isEmpty ? all : all.filter { String($0.dropFirst(prefix.count)).range(of: text, options: .caseInsensitive) != nil }
    }

    /// The line under the field when no row shows: no list known, an empty one, or no row holding the text; nil while rows show.
    public var folderLine: String? {
        guard let all = folders else { return "The bot has not sent its folders yet. Type the folder as /bind takes it." }
        if all.isEmpty { return "The bot lists no folder under its root. Type the folder as /bind takes it." }
        return rows.isEmpty ? "No listed folder matches. The path you typed is sent as it is; the bot accepts or refuses it." : nil
    }

    /// Where the folders are: the bot's Mac, which `root` completes when the bot has told it.
    public var place: String { "on \(botName)'s Mac" }

    /// The folder the field names, for the line `Selected:` and for the button: what `/bind` is sent, a listed path in the form `/bind` takes or a path typed that
    /// no row holds; nil while the text only filters rows. The folder a change window opened with is one too, listed or not, shown in the form `/bind` takes.
    public var selected: String? {
        if holdsListedFolder || !opened.isEmpty && folder == opened { return Self.bindForm(folder) }
        return rows.isEmpty && !trimmedFolder.isEmpty ? trimmedFolder : nil
    }

    /// `selected` as the window draws it, marked as `shownRoot` is; the folder sent is `selected` itself.
    public var shownSelected: String? { selected.map(CodeMarks.shown) }

    /// The row the field holds, as it is listed, for the list to highlight.
    public var highlighted: String? { holdsListedFolder ? folder : nil }

    /// A click on a row: the path goes into the field, which stays editable, and the rows stay as they were.
    public func pick(folder path: String) {
        guard progress == .editing else { return }
        picking = true
        folder = path
        (picking, picked) = (false, path)
    }

    /// `/bind` strips the spaces around its argument and reads `~` as the home directory: a listed folder that either would change is sent
    /// with `./` before and `/` after, which name the same folder under the root.
    static func bindForm(_ path: String) -> String {
        guard let first = path.unicodeScalars.first, let last = path.unicodeScalars.last else { return path }
        let lead = isBindSpace(first) || path == "~" || path.hasPrefix("~/")
        return (lead ? "./" : "") + path + (isBindSpace(last) ? "/" : "")
    }

    /// The whitespace the daemon's `strip` takes (`src/text.ts`); a folder name never holds U+001C to U+001F, which the profile's codec refuses.
    private static func isBindSpace(_ scalar: Unicode.Scalar) -> Bool { scalar.properties.isWhitespace }

    public var options: SessionOptions { SessionOptions(models: profile?.models ?? []) }

    /// Why the pickers are off, or nil while they work: the bot has told no models, so only `/bind` is sent (a later profile turns them on); or, in a change,
    /// the bot has not said what its new threads start with, and a pick would send all three words over its real values.
    public var pickersOff: String? {
        if profile?.models.isEmpty != false { return "\(botName) has not reported its models yet." }
        return mode == .change && known == nil ? "Waiting for \(botName)'s settings." : nil
    }

    /// What new threads start with as the bot says it, in its state or in an answer to a word of the owner's; nil until it did.
    private var known: SessionChoice? { read?.defaults[bot] }

    /// What the mode shown means, under the three.
    public var modeHelp: String {
        switch shown.mode {
        case .normal: "Normal: the bot asks before actions that need your approval."
        case .plan: "Plan: new threads start by writing a plan and wait for your go."
        case .bypass: "Bypass: the bot acts without asking. Use only in folders you trust."
        }
    }

    /// The values the pickers show: the person's pick, else the bot's own, Default and Normal while it has said none.
    public var shown: SessionChoice { draft ?? known ?? .initial }

    public func choose(model value: String) { change { options.settled(SessionChoice(model: value, effort: $0.effort, mode: $0.mode)) } }
    public func choose(effort value: String) { change { SessionChoice(model: $0.model, effort: value, mode: $0.mode) } }
    public func choose(mode value: SessionMode) { change { SessionChoice(model: $0.model, effort: $0.effort, mode: value) } }

    private func change(_ make: (SessionChoice) -> SessionChoice) {
        guard progress == .editing, pickersOff == nil else { return }
        draft = make(shown)
    }

    /// The words that bring the bot's defaults to the shown values, in the order the bot checks them (a level belongs to a model): those that differ
    /// from what the bot said, all three while it said none; none for unknown models, nor for a change that picked nothing.
    private var words: [String] {
        guard pickersOff == nil, mode == .first || draft != nil else { return [] }
        let now = shown
        guard let known else { return [SessionWord.model(now.model), SessionWord.effort(now.effort), SessionWord.mode(to: now.mode)] }
        return [now.model == known.model ? nil : SessionWord.model(now.model), now.effort == known.effort ? nil : SessionWord.effort(now.effort),
                SessionWord.mode(to: now.mode, from: known.mode, bypassStored: false)].compactMap { $0 }
    }

    /// Whether a change asks for a folder `/bind`: the field no longer reads the folder the window opened with (a typed one trimmed, as `/bind` takes it).
    /// A bot with no folder (`/unbind`) is bound again to the one the field reads, the last one included.
    private var folderChanged: Bool { !trimmedFolder.isEmpty && ((holdsListedFolder ? folder : trimmedFolder) != opened || openedUnbound) }

    // MARK: the flow

    /// On while the form is editable, the channel takes a send, the bot is active and there is something to do: a folder in a first setup, a change in a change.
    /// A folder is sent only when `selected` names one: text that only filters the rows is no folder, so Return sends nothing for it.
    public var canSubmit: Bool {
        guard progress == .editing, composer.availability == .ready, channels?.canBind(channel) ?? true,
              composer.choices().contains(where: { $0.id == bot }) else { return false }
        return mode == .first || folderChanged ? selected != nil : !words.isEmpty
    }

    /// Set up and send, or Save: the steps of design 3.4 in order. The task ends with the flow.
    @discardableResult
    public func submit() -> Task<Void, Never>? {
        guard canSubmit else { return nil }
        problem = nil
        let (path, words, bind) = (folderToSend, words, mode == .first || folderChanged)
        if mode == .first { held = composer.hold(for: bot) }
        progress = .waiting
        return Task { await run(path: path, words: words, bind: bind) }
    }

    private func run(path: String, words: [String], bind: Bool) async {
        if bind {
            guard let answer = await ask("/bind \(path)", answered: { self.answer(to: $0) != nil }), applied(answer) else { return }
        }
        for word in words {
            guard let answer = await ask(word, answered: { self.read?.defaultsAnswered.contains($0) == true }), took(answer) else { return }
        }
        finish()
    }

    /// Sends `word` as a control prompt and waits for the bot's answer while the window is open; nil when the call queued nothing (the window says why) or it closed.
    private func ask(_ word: String, answered: @escaping (Data) -> Bool) async -> Message? {
        switch await composer.sendControl(word, to: bot) {
        case .failure(let failure):
            if !stopped { fail(failure.line) }
            return nil
        case .success(let name):
            progress = .waiting
            clock?.cancel()
            clock = Task { [patience] in
                try? await Task.sleep(for: patience)
                if !Task.isCancelled, progress == .waiting { progress = .silent }
            }
            await until { self.stopped || answered(name) }
            clock?.cancel()
            return stopped ? nil : answer(to: name)
        }
    }

    /// Suspends until `ready` holds, looking again whenever something it read changes.
    private func until(_ ready: @escaping () -> Bool) async {
        while !ready() {
            await withCheckedContinuation { (resume: CheckedContinuation<Void, Never>) in
                withObservationTracking { _ = ready() } onChange: { resume.resume() }
            }
        }
    }

    /// The first line of the bot that answers the word queued as `name` (a text over 64 KiB comes in several, the fields on the first; a "not read"
    /// or a cut comes with no text). The start the bot writes for every prompt it acts on names the word too, and is no answer.
    private func answer(to name: Data) -> Message? {
        var first: Message?
        for message in (read?.messages ?? []).reversed() {
            if message.name == name { break }
            if message.re?.name == name, message.sender == bot, message.body != .start { first = message }
        }
        return first
    }

    /// Whether the answer to `/bind` says the folder took effect and is usable; if not the flow stops. No `bind` is a refusal, no `applied` an older bot.
    private func applied(_ answer: Message) -> Bool {
        guard let bind = answer.bind else { return refused(answer) }
        guard let applied = bind.applied else { return fail("\(botName) is too old to be set up from the app. Update it.") }
        return applied && bind.state == .usable ? true : refused(answer)
    }

    /// Whether the answer to a word confirms it (it carries the `defaults`); a refusal is shown as the bot wrote it.
    private func took(_ answer: Message) -> Bool { answer.defaults != nil ? true : refused(answer) }

    private func refused(_ answer: Message) -> Bool {
        if case .text(let markdown, _) = answer.body, !markdown.isEmpty { return fail(markdown) }
        return fail("\(botName) did not accept it.")
    }

    /// Stops the flow with `line` in the window and the message back in the composer. Always false.
    @discardableResult
    private func fail(_ line: String) -> Bool {
        clock?.cancel()
        (problem, progress) = (line, .editing)
        if let held { self.held = nil; composer.putBack(held) }
        return false
    }

    /// Every step answered: the held message goes to the bot as one prompt, and the window closes.
    private func finish() {
        clock?.cancel()
        progress = .editing
        if let held { self.held = nil; composer.sendHeld(held) }
        channels?.finished(self)
    }

    /// The window closed: the flow ends where it is and a held message goes back; what was sent stays in force.
    func stop() {
        stopped = true
        clock?.cancel()
        if let held { self.held = nil; composer.putBack(held) }
    }
}
