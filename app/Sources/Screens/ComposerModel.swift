// What a composer decides (composer design 2): what each of the five cases sends and with which body, the label and its bot list, the keys, the
// rows of the messages on their way, and the drafts. One model per composer: the channel's under the Conversation tab and each thread's under
// its panel, kept by `Composers` for the app's life. The controller sends; this holds the field, the rows and what the last act answered.
import Conversation
import Foundation
import Observation
import Relay

/// How a file window sends a request: `PairingController.send(channel:draft:)`, or a stand-in.
public typealias ComposerSender = @MainActor (Data, OutboxDraft) async throws -> SendOutcome

/// What a composer awaits after it handed a message over: the outcome `ComposerSender` gives.
public typealias ComposerAnswer = @MainActor () async throws -> SendOutcome

/// How a composer queues a message: `PairingController.lane.post(channel:draft:)`, or a stand-in. The call hands the draft over before it returns, on the
/// thread that pressed Send, so a main thread that stays busy afterwards no longer holds the message back (#320); the answer comes when it is awaited.
public typealias ComposerPost = @MainActor (Data, OutboxDraft) -> ComposerAnswer

@MainActor @Observable
public final class ComposerModel {
    /// Whether the composer takes text, and if not why.
    public enum Availability: Equatable {
        case ready
        /// The device list has not been read since the start: a session could be taken for someone else's.
        case readingDevices
        /// The thread's opening message is not read yet, so what its composer sends is not known.
        case readingThread
        /// The session's bot is no longer one of the person's devices.
        case botRemoved
    }

    /// Where a message on its way stands, as its row says it.
    public enum Status: Equatable {
        case sending
        /// The relay holds it and this device has not read it back: nothing more to say.
        case sent
        /// The call did not queue it; the line says why.
        case notSent(String)
        /// The relay refused it: the outbox told it so.
        case notDelivered

        /// A row that stays until the owner closes it.
        public var canDismiss: Bool {
            switch self {
            case .notSent, .notDelivered: true
            case .sending, .sent: false
            }
        }
    }

    /// A message of this composer that the reading does not hold yet.
    public struct Row: Equatable, Identifiable {
        public let id: Int
        public let text: String
        /// The bot a prompt goes to; nil for a text.
        public let to: Data?
        /// The files it carries, to draw it while it is on its way.
        public let files: [OutboxFile]
        public let status: Status
        /// The share of its files sent, from 0 to 1, while it is `sending` and its outbox item carries files; nil for any other row.
        public let progress: Double?

        /// `progress` as a whole percent, rounded down. The nudge keeps a share that is exact (29 of 100 is 28.999999999999996 in a Double) from losing a point; a share one byte short of the end stays under 100.
        public var percent: Int? { progress.map { Int(($0 * 100 + 1e-9).rounded(.down)) } }
    }

    private enum Phase: Equatable {
        case calling
        case failed(String)
        /// The outbox item `name`; `seen` once an `outbox` effect has listed it.
        case bound(name: Data, seen: Bool)
        case refused
    }

    private struct Entry {
        let id: Int
        let kind: Int
        let to: Data?
        let text: String
        let content: String
        /// The request a reply (kind 10) answers; nil for a prompt or a text.
        let re: MessageRef?
        /// Whether the field takes the text back when the call fails: a prompt or a text typed in the field, not a command or a reply.
        let restores: Bool
        /// Made from an outbox item that no call of this composer queued (a restart, or a word of the setup window).
        let fromOutbox: Bool
        /// The outbox item's name, once it is known.
        var name: Data?
        var files: [OutboxFile] = []
        var phase: Phase
    }

    public let channel: Data
    /// The key of the thread this composer answers in; nil for the channel's.
    public let thread: String?
    public private(set) var text = ""
    /// Whether `text` is Markdown the field shows with its formatting when it reads back as the same text: one that came back from a failed send, or the rest
    /// after a mention. Any other text the model sets (the bot's suggestion) goes in as typed, so that the bot gets exactly what the person sees.
    public private(set) var textRestored = false
    /// The bot the channel composer's message is a prompt to; nil sends a text.
    public private(set) var label: Data?
    /// Escape closed the bot list: it stays closed until the `@` that opened it goes, or the field is a lone `@` again.
    private var pickerClosed = false
    public private(set) var pickIndex = 0
    /// What the last key or send refused to do, until the next edit, pick, send or `closeNotice`.
    public private(set) var notice: String? { didSet { if notice != nil { noticeCount += 1 } } }
    /// Counts the notices set, the same text again included, so that the view announces each one.
    public private(set) var noticeCount = 0

    /// The files the field holds, sent with the text.
    public private(set) var attachments: [Attachment] = []
    /// What the Files panel's ticks add to the message: written into its text when it is sent (files and GitHub panels design, section 7).
    public private(set) var references: [Reference] = []
    /// Where `references` were ticked: a bot's machine and the folder of its list. Ticks of another source do not go along (a path means nothing on another machine).
    private var source: Reference.Source?
    /// Whether this is the Files panel's own composer (design, D3): it draws the outbox items its own calls queued and no other.
    private let panel: Bool
    /// The images that had no name, counted for the names they are given.
    private var unnamed = 0
    /// The calls of `attach` that have not ended: Send is off while a file may still join the message.
    private var attaching = 0
    private var entries: [Entry] = []
    private var cards: [MessageRef: RequestCardModel] = [:]
    private var nextID = 0
    /// The state of each item of this place that the last `outbox` effect listed.
    private var known: [Data: OutboxItemState] = [:]
    /// The share of the files sent of each item of this place that waits with files, by name, from the last `outbox` effect.
    private var shares: [Data: Double] = [:]
    /// Refused items not yet bound to a row: one can be told inside the very call that queues it, before the name is known (design 2.7).
    private var refusedPending: [OutboxItemRow] = []
    /// The names of rows the owner closed: the controller and the registry still hand their items over, and they stay gone.
    private var dismissed: Set<Data> = []
    private let conversation: ConversationModel
    private let devices: DevicesModel
    private let post: ComposerPost

    public init(channel: Data, thread: String?, panel: Bool = false, conversation: ConversationModel, devices: DevicesModel, post: @escaping ComposerPost) {
        (self.channel, self.thread, self.panel, self.conversation, self.devices, self.post) = (channel, thread, panel, conversation, devices, post)
    }

    /// The relay's frame is 1,048,576 bytes with its header, its seal and the files' list: a body past this is not sent.
    static let sizeLimit = 1_000_000

    // MARK: where it sends

    private var threadRoot: Message? { thread.flatMap { conversation.reading.channels[channel]?.threads[$0]?.root } }

    /// The bot a thread's prompts go to: the root's `to` while it is a prompt to one of the person's bots.
    private var sessionBot: DeviceRow? {
        guard let root = threadRoot, root.kind == 2, let to = root.to else { return nil }
        return devices.state.rows.first { $0.id == to && $0.kind == .bot }
    }

    public var availability: Availability {
        guard devices.ready else { return .readingDevices }
        guard thread != nil else { return .ready }
        guard threadRoot != nil else { return .readingThread }
        if let bot = sessionBot, !bot.active { return .botRemoved }
        return .ready
    }

    /// The words under a composer that takes no text.
    public var disabledLine: String? {
        switch availability {
        case .ready: nil
        case .readingDevices: "Reading your devices\u{2026}"
        case .readingThread: "Reading this thread\u{2026}"
        case .botRemoved: "This bot was removed from your devices."
        }
    }

    /// The bot a message goes to as a prompt, or nil when it is a text.
    private var promptBot: Data? { thread == nil ? label : sessionBot?.id }

    /// The bots the label offers: the person's active ones, by the name `Naming.botName` gives.
    public func choices() -> [ChannelsModel.BotChoice] { devices.activeBots(reading: conversation.reading) }

    /// The name a label or a row's chip shows for a bot: as the `@` list draws it while the bot is active.
    public func name(of bot: Data) -> String { choices().first { $0.id == bot }?.shown ?? Naming.botName(bot, in: conversation.reading) }

    // MARK: the field and its keys

    /// What follows a leading `@` in a channel composer with no label, while it can still become a bot's name: one word, or the start of a
    /// name with a space in it. Nil in a thread, where `@` is plain text.
    private var query: String? {
        guard thread == nil, label == nil, text.first == "@", !text.contains(where: \.isNewline) else { return nil }
        let typed = String(text.dropFirst())
        guard typed.contains(where: \.isWhitespace) else { return typed }
        return choices().contains { $0.startsWith(typed) } ? typed : nil
    }

    /// The bot list, open while a leading `@` is typed and some bot's name matches it, until Escape.
    public var picking: Bool { !pickerClosed && query != nil && !matches().isEmpty }

    /// The bots the list shows for what follows the `@`, case-insensitive: the names it starts first, then the names it is inside.
    public func matches() -> [ChannelsModel.BotChoice] {
        let all = choices()
        guard let typed = query?.lowercased(), !typed.isEmpty else { return all }
        let starts = all.filter { $0.startsWith(typed) }
        return starts + all.filter { !$0.startsWith(typed) && $0.words.contains { $0.lowercased().contains(typed) } }
    }

    /// The field's text changed. A leading `@` in a channel composer opens the bot list and filters it as the person types; a bot's whole
    /// name after the `@`, followed by a space, becomes the label and the rest stays as the text, once what was typed starts no bot's
    /// name (`@mini ` waits while a bot is named `mini dev`). A name that is no bot's stays text, and so does any after Escape.
    public func edited(_ new: String) {
        // A lone `@` that was not one before is a new one: the `@` the list was closed for went, by Backspace or a whole text typed over.
        let freshAt = new == "@" && text != "@"
        (text, textRestored) = (new, false)
        notice = nil
        pickIndex = 0
        if text.first != "@" || freshAt { pickerClosed = false }
        let typed = text.dropFirst().lowercased()
        let startsAName = choices().contains { $0.startsWith(typed) }
        if thread == nil, label == nil, !pickerClosed, !startsAName, let named = Self.mention(in: text, bots: choices()) {
            (label, text, textRestored, pickerClosed) = (named.bot, named.rest, true, false)
        }
    }

    /// The bot whose whole name or handle follows the leading `@` and a whitespace, with the text after that whitespace; nil when no bot has that
    /// word or two bots share it (two display names, or one's display name and another's handle: the list shows both and no label is made). The
    /// longest word wins: `@mini dev` is not `@mini` followed by `dev`.
    static func mention(in text: String, bots: [ChannelsModel.BotChoice]) -> (bot: Data, rest: String)? {
        guard text.first == "@" else { return nil }
        let typed = text.dropFirst()
        for name in Set(bots.flatMap { $0.words.map { $0.lowercased() } }).sorted(by: { $0.count > $1.count }) {
            guard typed.count > name.count, typed.prefix(name.count).lowercased() == name, typed.dropFirst(name.count).first?.isWhitespace == true else { continue }
            let named = bots.filter { $0.words.contains { $0.lowercased() == name } }
            return named.count == 1 ? (named[0].id, String(typed.dropFirst(name.count + 1))) : nil
        }
        return nil
    }

    /// The pick becomes the label in front of the text, and the `@` and the name typed after it go.
    public func pick(_ bot: Data) {
        guard picking else { return }
        (label, text, notice, pickerClosed) = (bot, "", nil, false)
    }

    /// Arrow keys move through the list, without wrapping.
    public func movePick(_ step: Int) {
        guard picking else { return }
        pickIndex = min(max(pickIndex + step, 0), max(matches().count - 1, 0))
    }

    /// Return or Tab while the list is open: the highlighted bot becomes the label. True when the key was taken.
    public func pickHighlighted() -> Bool {
        guard picking else { return false }
        let all = matches()
        if all.indices.contains(pickIndex) { pick(all[pickIndex].id) }
        return true
    }

    /// Whether the field holds uncommitted text of an input method, as the field tells it: set from the live view on each edit and cleared when a field is
    /// made, dismantled or loses the keyboard. Only the send button reads it.
    public var hasMarkedText = false

    /// The send button is off when Return would send nothing and while the field holds uncommitted text, which the button must not send.
    public var sendOff: Bool { !canSend || hasMarkedText }

    /// Set by the mention button, so that the field takes the keyboard (arrows, Return, Escape reach the list); cleared by `focusTaken` once honoured.
    public private(set) var focusRequested = false

    /// Set with `focusRequested` by the emoji button: once the field has the keyboard, the system's emoji palette opens on it.
    public private(set) var paletteRequested = false

    /// The field took the keyboard the mention or the emoji button asked for.
    public func focusTaken() { (focusRequested, paletteRequested) = (false, false) }

    /// The emoji button: the field takes the keyboard, then the system's emoji palette opens and types into it.
    public func startEmoji() {
        guard availability == .ready else { return }
        (focusRequested, paletteRequested) = (true, true)
    }

    /// Whether this composer shows the formatting row; one per channel and thread, as the composer is.
    public var formatting = false

    /// What the row's tools do, set by the field that is made for this composer: a tool and, for a link, its address (nil takes the link away).
    @ObservationIgnored var format: (ComposerFormat, URL?) -> Void = { _, _ in }

    /// The tools that are on at the field's caret or selection, which the field keeps.
    var active: Set<ComposerFormat> = []

    /// What the empty field says: in a channel, its name, and how to reach a bot while no bot is named and one can be; in a session's thread,
    /// the bot a reply goes to, named as the bot list names it, while a reply can go.
    public var placeholder: String {
        if !references.isEmpty { return "Write your request about the selected items" }
        guard thread != nil else {
            let message = "Message \(Naming.channel(channel, in: reading))"
            return label == nil && !choices().isEmpty ? message + ", or type @ to hand a task to a bot" : message
        }
        guard availability == .ready, let bot = sessionBot?.id else { return "Reply in the thread" }
        return "Reply to \(name(of: bot))"
    }

    /// The bot's guess at the next prompt, drawn in the empty field's place (step E1 design 3.2): the thread's bot is one of the person's own, the field
    /// is empty, nothing came after the guess in the thread, and this device holds no prompt of the thread that the relay did not echo yet. A guess with a
    /// Character past the mark limit is none: the view draws it raw, which blocks the main thread as a paste of it did (#307).
    public var suggestion: String? {
        guard let thread, availability == .ready, sessionBot != nil, text.isEmpty,
              let hint = reading.channels[channel]?.threads[thread]?.hint, !CodeMarks.exceedsLimit(hint) else { return nil }
        let onItsWay = rows().contains { $0.to != nil && ($0.status == .sending || $0.status == .sent) }
        return onItsWay ? nil : hint
    }

    /// Tab, or the right arrow in the empty field: the guess becomes the field's text, which Return then sends as any text. False when there is none.
    public func takeSuggestion() -> Bool {
        guard let suggestion else { return false }
        edited(suggestion)
        return true
    }

    /// The mention button is on in a channel's composer that is ready, with a bot to choose, no bot named and nothing typed: the list opens from an `@` at the start.
    public var canMention: Bool { thread == nil && availability == .ready && label == nil && text.isEmpty && !choices().isEmpty }

    /// The mention button: types the leading `@`, which opens the bot list, and asks for the field's focus.
    public func startMention() {
        guard canMention else { return }
        edited("@")
        focusRequested = true
    }

    /// Escape closes the list and leaves what was typed as text.
    public func closePicker() { pickerClosed = true }

    /// Backspace with the caret at the start of the text removes the label; false when there is none to remove.
    public func backspaceAtStart() -> Bool {
        guard label != nil else { return false }
        label = nil
        return true
    }

    /// Return: the list picks, else the text is sent. Shift-Return and a Return that commits an input method's marked text are the field's own.
    /// True when the key was taken here.
    public func returnPressed(shift: Bool, marked: Bool) -> Bool {
        if shift || marked { return false }
        if pickHighlighted() { return true }
        submit()
        return true
    }

    /// Reads `sources` and adds them in order to the files of the message. One that cannot be read, or that would pass a limit of a message, is refused with
    /// the notice's line and the others stay. The task ends when the last is added.
    @discardableResult
    public func attach(_ sources: [AttachmentSource]) -> Task<Void, Never> {
        // Counted before the task starts, so that a Return pressed at once finds the read.
        attaching += 1
        return Task { [weak self] in
            defer { self?.attaching -= 1 }
            for source in sources {
                guard let self, availability == .ready else { return }
                if case .image = source { unnamed += 1 }
                let number = unnamed
                let made = await Task.detached(priority: .userInitiated) { Attachment.read(source, number: number) }.value
                switch made {
                case .failure(let failure): notice = failure.message
                case .success(let file):
                    if let why = Attachment.refusal(adding: file, to: attachments) { notice = why } else { attachments.append(file) }
                }
            }
        }
    }

    /// A line in the notice, for what the field itself could not do.
    public func tell(_ line: String) { notice = line }

    /// Whether a text brought into the field whole (a paste, a drop, a Service) is refused, with the notice that says so (#307): one of its Characters has more
    /// than `CodeMarks.stackLimit` scalars after its first, which the field would lay out raw, for a minute or more at 100,000. Typed input is not asked: the
    /// Character Viewer or an input method can insert such a Character one keystroke at a time, and the field then lays it out as it is.
    func refuses(_ text: String) -> Bool {
        guard CodeMarks.exceedsLimit(text) else { return false }
        tell("That text was not added: one of its characters carries more than \(CodeMarks.stackLimit) combining marks.")
        return true
    }

    /// A chip's remove button.
    public func removeAttachment(_ id: Attachment.ID) { attachments.removeAll { $0.id == id } }

    /// The notice's close button.
    public func closeNotice() { notice = nil }

    // MARK: references

    /// A tick of the Files panel: the reference joins the message once. A tick from another `source` than the chips held takes their place.
    public func add(reference: Reference) { add(reference: reference, source: nil) }

    func add(reference: Reference, source: Reference.Source?) {
        if let source, self.source != source { (references, self.source) = ([], source) }
        if !references.contains(reference) { references.append(reference) }
    }

    /// An untick, or a chip's remove button.
    public func remove(reference: Reference) { references.removeAll { $0 == reference } }

    /// The references move to `other`, which the panel's picker chose: the ticks follow the owner to the composer the message will go from.
    func hand(over other: ComposerModel) {
        guard other !== self else { return }
        references.forEach { other.add(reference: $0, source: source) }
        (references, source) = ([], nil)
        // The typed text and the files follow too, so that none stays in a composer the owner no longer sees; what the other holds is never written over.
        if other.text.isEmpty, !text.isEmpty {
            other.edited(text)
            edited("")
        }
        if other.attachments.isEmpty, !attachments.isEmpty { (other.attachments, attachments) = (attachments, []) }
    }

    /// The panel's composer is about `bot`, and its list is of `folder` (nil: not read yet): the ticks of another bot or folder go, and a new thread's message is a
    /// prompt to `bot`, not a text to the channel's people. A label of an earlier bot is replaced, since the panel sends to its own.
    func address(to bot: Data, folder: String? = nil) {
        if let source, source.bot != bot || (folder != nil && source.folder != folder) { (references, self.source) = ([], nil) }
        guard thread == nil, label != bot, choices().contains(where: { $0.id == bot }) else { return }
        label = bot
    }

    /// The message as it is sent: the text, then the references' lines after a blank line.
    static func composed(_ text: String, _ references: [Reference]) -> String {
        guard let lines = Reference.lines(of: references) else { return text }
        return text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? lines : text + "\n\n" + lines
    }

    // MARK: sending

    /// Whether Return sends: the composer is ready, no file is being read, the field holds text beyond blanks (a label alone has none) or a file, and the bot list is closed (Return picks there). Return gets the
    /// field's live marked state itself (`returnPressed`), so `submit` never reads `hasMarkedText`.
    public var canSend: Bool {
        availability == .ready && attaching == 0 && !picking && (!attachments.isEmpty || !references.isEmpty || !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
    }

    /// Sends the field as one message and leaves the field empty. Nothing is sent for an empty text, a composer that is not ready, a command with no
    /// bot to read it, or a body past the frame; the last two say why. The task ends when the call has answered.
    @discardableResult
    public func submit() -> Task<Void, Never>? {
        guard canSend else { return nil }
        let bot = promptBot
        if thread == nil, let label, !choices().contains(where: { $0.id == label }) {
            notice = "This bot was removed from your devices."
            return nil
        }
        if bot == nil, let first = text.first, first == "/" || first == "!" {
            notice = thread == nil
                ? "Mention a bot to send it a command. To send people text that starts with / or !, begin it with a space."
                : "Commands go to a bot: use a session's thread."
            return nil
        }
        if !references.isEmpty, let first = text.first, first == "/" || first == "!" {
            notice = "A command takes no ticked items. Untick them to send it."
            return nil
        }
        let message = Self.composed(text, references)
        let content = Self.body(prompt: bot != nil, text: message)
        if content.utf8.count > Self.sizeLimit {
            notice = "This message is too long to send."
            return nil
        }
        // A bot not set up in this channel is sent nothing: the setup window opens, and the text and the label stay for it (bot setup design 3.3). While
        // its window is open a later mention gets the notice, set up or not: the held message goes first.
        // A text that starts with `/` goes through to a bot whose folder was removed: it answers `/status`, `/bind` and the others itself, and
        // `UNBOUND` to a word it does not take (issue #118). While its first-setup window is open the notice comes first, as for any bot.
        if thread == nil, let label, settingUp?(channel, label) == true || (needsSetup(label) && !(text.first == "/" && removedFolder(label))) {
            if let line = setup?(self, label) { notice = line }
            return nil
        }
        let task = queue(text: message, to: bot, attachments: attachments)
        (text, label, notice, pickerClosed, attachments, references) = ("", nil, nil, false, [], [])
        return task
    }

    /// Queues `text` as a prompt to `bot`, or a text when it is nil, with the files the field held.
    private func queue(text: String, to bot: Data?, attachments: [Attachment]) -> Task<Void, Never> {
        let files = attachments.map { DraftFile(bytes: $0.data, type: $0.type, name: $0.name) }
        return queue(OutboxDraft(kind: bot == nil ? 1 : 2, to: bot, thread: root, content: Self.body(prompt: bot != nil, text: text), files: files), text: text, restores: true)
    }

    /// Whether `bot`'s state or its answer to a `/bind` in this channel, whichever is placed later, says a folder it can work in (bot setup design 3.3): not one
    /// the bot removed (`/unbind`), whose last folder its state still carries.
    func isSetUp(_ bot: Data) -> Bool { reading.channels[channel]?.bound[bot].map { $0.bind.state == .usable && !$0.unbound } ?? false }

    /// Whether `bot` removed this channel's folder, by its state or a later answer: a word still reaches it (design of `/unbind`, issue #118).
    private func removedFolder(_ bot: Data) -> Bool { reading.channels[channel]?.bound[bot]?.unbound == true }

    /// Whether a prompt to `bot` waits for the setup window: a bot of this release (its profile carries `root`) not set up here. An older bot is sent
    /// to as before (design 1, "A bot older than this release").
    func needsSetup(_ bot: Data) -> Bool { reading.profiles[bot]?.root != nil && !isSetUp(bot) }

    /// Opens the setup window of a bot in this channel, over this composer, whose message it holds (set by `Composers`); the notice to show when it did not open or
    /// is already showing.
    @ObservationIgnored var setup: ((ComposerModel, Data) -> String?)?

    /// Whether the first-setup window of a bot in this channel is open (set by `Composers`).
    @ObservationIgnored var settingUp: ((Data, Data) -> Bool)?

    /// A message taken out of the field while the setup window works (design 3.4 step 1).
    struct Held: Equatable {
        let text: String
        let label: Data
        let attachments: [Attachment]
    }

    /// Takes the message out of the field when it is labelled for `bot` and `submit` would send it (a removed bot or a body past the frame keep it in
    /// the field with the notice); nil otherwise.
    func hold(for bot: Data) -> Held? {
        guard label == bot, canSend else { return nil }
        if !choices().contains(where: { $0.id == bot }) {
            notice = "This bot was removed from your devices."
            return nil
        }
        let message = Self.composed(text, references)
        if Self.body(prompt: true, text: message).utf8.count > Self.sizeLimit {
            notice = "This message is too long to send."
            return nil
        }
        let held = Held(text: message, label: bot, attachments: attachments)
        (text, label, notice, pickerClosed, attachments, references) = ("", nil, nil, false, [], [])
        return held
    }

    /// Gives a held message back: as it was into an empty field, else in front of the new draft with a blank line between and the files joined;
    /// the held label wins.
    func putBack(_ held: Held) {
        if text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            text = held.text
        } else if !held.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            text = held.text + "\n\n" + text
        }
        (label, textRestored, pickerClosed, attachments) = (held.label, true, false, held.attachments + attachments)
    }

    /// Queues a held message as the prompt it was; a bot that is not set up gets nothing and the message goes back to the field, as a failed call
    /// gives the text back.
    @discardableResult
    func sendHeld(_ held: Held) -> Task<Void, Never>? {
        guard isSetUp(held.label) else {
            putBack(held)
            return nil
        }
        return queue(text: held.text, to: held.label, attachments: held.attachments)
    }

    /// Why a word was not queued, as the composer's rows say it.
    struct NotQueued: Error, Equatable { let line: String }

    /// Queues `word` at the top of the channel to `bot` as a control prompt and gives its outbox item's name, which its answer names with `re`, or why
    /// it was not queued. The setup window sends `/bind` and the settings words so.
    func sendControl(_ word: String, to bot: Data) async -> Result<Data, NotQueued> {
        let draft = OutboxDraft(kind: 2, to: bot, content: Self.body(prompt: true, text: word, control: true))
        do {
            let outcome = try await post(channel, draft)()
            if case .queued(let name) = outcome { return .success(name) }
            return .failure(NotQueued(line: Self.line(of: outcome)))
        } catch {
            return .failure(NotQueued(line: Problem.sentence("Pardner could not send the message", error, next: "Try again.")))
        }
    }

    /// Sends `text` as a prompt in the thread to the session's bot (a word of the daemon's: `/stop`, `/bypass on`), leaving the field as it is.
    /// The prompt carries `"control": true`, which the bot ignores: no device draws it, nor the bot's answer to it.
    /// Nothing is sent from a channel's composer, one that is not ready, or a session whose bot was removed.
    @discardableResult
    public func command(_ text: String) -> Task<Void, Never>? {
        guard canCommand, let bot = promptBot else { return nil }
        return queue(OutboxDraft(kind: 2, to: bot, thread: root, content: Self.body(prompt: true, text: text, control: true)), text: text, restores: false)
    }

    /// Whether `command` sends: a thread of a session whose bot is one of the person's active devices.
    public var canCommand: Bool { thread != nil && availability == .ready && promptBot != nil }

    /// Hands a message to the connection and draws its row until the reading holds it. The task ends when the call has answered.
    private func queue(_ draft: OutboxDraft, text: String, restores: Bool) -> Task<Void, Never> {
        // The draft is handed over before the row exists: nothing the main thread does from here on can hold it back.
        let answer = post(channel, draft)
        entries.append(Entry(id: nextID, kind: Int(draft.kind), to: draft.to, text: text, content: draft.content, re: draft.re.map(Self.ref),
                             restores: restores, fromOutbox: false, name: nil, files: draft.files.map { OutboxFile(name: $0.name, type: $0.type) }, phase: .calling))
        let id = nextID
        nextID += 1
        return Task { [weak self] in
            do { self?.finish(id, try await answer()) } catch {
                self?.fail(id, Problem.sentence("Pardner could not send the message", error, next: "Try again."))
            }
        }
    }

    // MARK: session settings

    /// What the thread's bot last said the session runs with (its lines and footers); nil until it did.
    private var threadSettings: ThreadSettings? { thread.flatMap { reading.channels[channel]?.threads[$0]?.settings } }

    /// The model list of the session's bot.
    public var settingsOptions: SessionOptions { SessionOptions(models: promptBot.flatMap { reading.profiles[$0]?.models } ?? []) }

    /// What the thread's session runs with.
    public var settingsShown: SessionChoice? { threadSettings?.choice }

    /// Why the settings cannot be opened, or nil when they can; an empty reason is a composer that is not ready. A thread's mode words need no report from the
    /// bot, as the thread menu's did not (`valuesOff` holds what they do).
    public var settingsOff: String? { canCommand ? nil : "" }

    /// Why Model and Effort are off while the settings are open: a thread's words need the settings its bot reported, which come with its first reply.
    public var valuesOff: String? {
        thread != nil && threadSettings == nil ? "Available once the bot has reported this thread's settings, with its first reply" : nil
    }

    /// A choice in a thread's settings sends its word to the session's bot, which answers with the new values; the task ends when the word's call has
    /// answered. The model's.
    @discardableResult
    public func choose(model value: String) -> Task<Void, Never>? {
        guard let now = settingsShown, value != now.model, settingsOff == nil, valuesOff == nil else { return nil }
        return command(SessionWord.model(value))
    }

    /// The effort's, as `choose(model:)` does.
    @discardableResult
    public func choose(effort value: String) -> Task<Void, Never>? {
        guard let now = settingsShown, value != now.effort, settingsOff == nil, valuesOff == nil else { return nil }
        return command(SessionWord.effort(value))
    }

    /// The mode's, as `choose(model:)` does; a thread that has reported nothing gets the word that reaches the mode whatever it runs.
    @discardableResult
    public func choose(mode value: SessionMode) -> Task<Void, Never>? {
        guard settingsOff == nil else { return nil }
        guard let reported = threadSettings else { return command(SessionWord.mode(to: value)) }
        return SessionWord.mode(to: value, from: reported.choice.mode, bypassStored: reported.bypass).flatMap { command($0) }
    }

    // MARK: replies to requests

    /// How the reply to a request stands on its card.
    public enum ReplyState: Equatable {
        /// Queued or on its way, or held by the relay and not read back.
        case sending
        /// The call did not queue it; the line says why.
        case notSent(String)
        /// The relay refused it.
        case notDelivered
    }

    /// What the reading holds now.
    var reading: ReadingModel { conversation.reading }

    /// The bot of this thread's session, while it is one of the person's active devices.
    var sessionBotID: Data? { sessionBot?.id }

    /// The device this composer sends from: the one whose replies a card draws the bot's reason for.
    var thisDevice: Data? { devices.state.rows.first { $0.isThisMac }?.id }

    /// The card of a request of this thread, kept so that what the owner chose in it stays while the panel is closed.
    public func card(for request: Message) -> RequestCardModel {
        if let made = cards[request.ref] { return made }
        let made = RequestCardModel(request: request, composer: self)
        cards[request.ref] = made
        return made
    }

    /// How the last reply this composer holds to `request` stands; nil when there is none (or the reading has read it back).
    public func replyState(_ request: MessageRef) -> ReplyState? {
        let held = heldNames
        // A bound item whose name the reading holds was read back, as `rows()` takes it, though no outbox listing marked it seen.
        guard let entry = entries.last(where: { entry in
            if entry.re != request { return false }
            if case .bound(let name, _) = entry.phase, held.contains(name) { return false }
            return true
        }) else { return nil }
        switch entry.phase {
        case .calling, .bound: return .sending
        case .failed(let line): return .notSent(line)
        case .refused: return .notDelivered
        }
    }

    /// Sends `answer` as the owner's reply to `request`: a kind 10 to the request's bot, naming it, with the body `{"answer": ...}`. One reply is on its
    /// way at a time; the note of an earlier attempt that failed goes with the next. Nothing is sent where `command` would not send, or to a bot that
    /// is not the session's.
    @discardableResult
    func answer(_ request: Message, _ answer: [String: Any]) -> Task<Void, Never>? {
        guard canCommand, request.kind == 9, sessionBot?.id == request.sender, replyState(request.ref) != .sending else { return nil }
        entries.removeAll { entry in
            guard entry.re == request.ref else { return false }
            if let name = entry.name { dismissed.insert(name) }
            return true
        }
        let json = try? JSONSerialization.data(withJSONObject: ["answer": answer], options: [.withoutEscapingSlashes, .sortedKeys])
        let draft = OutboxDraft(kind: 10, to: request.sender, re: MessageReference(device: request.sender, name: request.name), thread: root, content: String(decoding: json ?? Data(), as: UTF8.self))
        return queue(draft, text: "", restores: false)
    }

    /// The root the header of what this composer writes names: its thread's, nil at the top level (paged-history design 4.7).
    private var root: MessageReference? { thread.flatMap(MessageRef.init(id:)).map { MessageReference(device: $0.device, name: $0.name) } }

    /// The body's JSON as the relay chat module reads it: a prompt is `{text}`, a text `{markdown}` (its design 3.7 and 3.8); the thread is the header's.
    /// A panel's request adds its `panel` word, the `about` it asks of and its own `extra` fields (a new issue's title and text, its template and its answers).
    static func body(prompt: Bool, text: String, control: Bool = false, open: Bool = false, panel: String? = nil, about: PanelAbout? = nil, extra: [String: Any] = [:]) -> String {
        var fields: [String: Any] = extra
        fields[prompt ? "text" : "markdown"] = text
        if control { fields["control"] = true }
        if open { fields["open"] = true }
        if let panel { fields["panel"] = panel }
        if let about { fields["about"] = about.fields }
        // `extra` holds any value: a number JSON cannot write (NaN) makes `data(withJSONObject:)` raise, which `try?` does not catch.
        guard JSONSerialization.isValidJSONObject(fields) else { return "" }
        let json = try? JSONSerialization.data(withJSONObject: fields, options: [.withoutEscapingSlashes, .sortedKeys])
        return String(decoding: json ?? Data(), as: UTF8.self)
    }

    private func finish(_ id: Int, _ outcome: SendOutcome) {
        guard var entry = entries.first(where: { $0.id == id }) else { return }
        switch outcome {
        case .queued(let name):
            guard entry.phase == .calling else { return }
            entry.name = name
            if let duplicate = entries.first(where: { $0.fromOutbox && $0.name == name }) {
                // The outbox effect came before this answer and made a row of its own: this row takes over its state.
                entries.removeAll { $0.id == duplicate.id }
                entry.phase = duplicate.phase
            } else if let pending = refusedPending.firstIndex(where: { $0.name == name }) {
                refusedPending.remove(at: pending)
                entry.phase = .refused
            } else {
                entry.phase = .bound(name: name, seen: false)
            }
            replace(entry)
        case .notSaved, .ended: failed(entry, Self.line(of: outcome))
        case .refused: failed(entry, Self.line(of: outcome))
        }
        flushRefused()
    }

    /// The line a call that queued nothing gives.
    private static func line(of outcome: SendOutcome) -> String {
        switch outcome {
        case .queued: ""
        case .notSaved: "Pardner could not save the message. Try again."
        case .ended: "Pardner is not connected. Try again in a moment."
        case .refused(let reason):
            switch reason {
            case "fault": "Pardner stopped sending in this channel."
            case "not-member": "This Mac is not a member of this channel."
            case "not-ready": "Pardner could not save the message. Try again."
            case "bad-input": "This message cannot be sent."
            default: "The message could not be sent (\(reason))."
            }
        }
    }

    private func fail(_ id: Int, _ line: String) {
        if let entry = entries.first(where: { $0.id == id }) { failed(entry, line) }
        flushRefused()
    }

    private func replace(_ entry: Entry) {
        if let i = entries.firstIndex(where: { $0.id == entry.id }) { entries[i] = entry }
    }

    /// The call did not queue it: its row says why, and an empty field takes the text back to send again.
    private func failed(_ entry: Entry, _ line: String) {
        var entry = entry
        entry.phase = .failed(line)
        replace(entry)
        // The panel's view addresses its composer again as soon as a send empties the label, so a label that is the entry's bot is no later choice of the owner.
        if entry.restores, text.isEmpty, label == nil || (panel && thread == nil && label == entry.to) {
            // A text that starts with `@` comes back as the text it was, the bot list closed; any other leaves the list free, so that an
            // `@` typed over it opens the list as in an empty field (#107).
            (text, textRestored, pickerClosed) = (entry.text, true, entry.text.first == "@")
            if thread == nil { label = entry.to }
        }
    }

    /// A failed or refused row goes when the owner closes it.
    public func dismiss(_ id: Int) {
        entries.removeAll { entry in
            guard entry.id == id else { return false }
            switch entry.phase {
            case .failed, .refused:
                if let name = entry.name { dismissed.insert(name) }
                return true
            case .calling, .bound: return false
            }
        }
    }

    // MARK: the outbox

    private static func ref(_ re: MessageReference) -> MessageRef { MessageRef(device: re.device, name: re.name) }

    /// Whether a prompt's content is a click on a call's path (`"open": true`, a JSON boolean): the file window answers for it, so it is never a row.
    private static func isOpenClick(_ content: String) -> Bool {
        guard let flag = (try? JSONSerialization.jsonObject(with: Data(content.utf8)) as? [String: Any])?["open"] as? NSNumber else { return false }
        return CFGetTypeID(flag) == CFBooleanGetTypeID() && flag.boolValue
    }

    private static func isControl(_ content: String, inThread: Bool) -> Bool {
        ControlPrompt.holds((try? JSONSerialization.jsonObject(with: Data(content.utf8))) as? [String: Any], inThread: inThread)
    }

    private static func shownText(_ content: String) -> String {
        let fields = (try? JSONSerialization.jsonObject(with: Data(content.utf8))) as? [String: Any]
        return (fields?["text"] as? String) ?? (fields?["markdown"] as? String) ?? ""
    }

    /// Whether another composer of the channel holds the item `name` in a row of its own (set by `Composers`).
    @ObservationIgnored var heldElsewhere: ((Data) -> Bool)?

    /// Whether a row of this composer, a dismissed one included, holds the item `name`.
    func holds(_ name: Data) -> Bool {
        dismissed.contains(name) || entries.contains { $0.name == name } || refusedPending.contains { $0.name == name }
    }

    /// Whether a call of this composer queued `item`: its name once the call answered, its content while the call is in flight (the outbox effect may come first),
    /// and then only an item no other composer of the channel holds by name: one that has the same body is that composer's. A row dismissed keeps its name here:
    /// the refused item stays in `Composers` until the pairing ends, and no other composer takes it over.
    func queued(_ item: OutboxItemRow) -> Bool {
        dismissed.contains(item.name) || entries.contains { !$0.fromOutbox && ($0.name == item.name || $0.phase == .calling && $0.content == item.content && heldElsewhere?(item.name) != true) }
    }

    /// Whether an outbox item is this composer's: a prompt or a text with its thread's key, or a reply to a request of this thread. A reply to a request
    /// the reading has not read yet (a restart) is claimed too: the one that reads it back drops it, and only a card of its thread draws it. The Files panel's composer claims only what `queued` says its own calls made.
    private func isMine(_ item: OutboxItemRow) -> Bool {
        guard !dismissed.contains(item.name), !panel || queued(item) else { return false }
        if item.kind == 2, Self.isOpenClick(item.content) { return false }
        if item.kind == 10, let re = item.re, let thread {
            let ref = MessageRef(device: re.device, name: re.name)
            let threads = conversation.reading.channels[channel]?.threads
            return threads?[thread]?.requests[ref] != nil || !(threads?.values.contains { $0.requests[ref] != nil } ?? false)
        }
        return item.re == nil && (item.kind == 1 || item.kind == 2) && item.thread.map(Self.ref)?.hex == thread
    }

    /// A channel's outbox as the link tells it now, with the items it dropped as refused. An item no row holds by name is drawn from its content
    /// (a restart, or a word of the setup window); a call's own row takes it over when the call answers. A bound item that the list stops naming
    /// was read back (the outbox drops an item only then, or as refused, which is told): it is hidden, never `Not delivered.`
    func take(items all: [OutboxItemRow]) {
        let mine = all.filter(isMine)
        known = Dictionary(mine.filter { $0.state != .refused }.map { ($0.name, $0.state) }, uniquingKeysWith: { first, _ in first })
        shares = Dictionary(mine.compactMap { item in
            guard item.state == .waiting, let sent = item.sent, let size = item.size, size > 0 else { return nil }
            return (item.name, min(1, max(0, Double(sent) / Double(size))))
        }, uniquingKeysWith: { first, _ in first })
        for item in mine {
            let index = entries.firstIndex { $0.name == item.name }
            if item.state == .refused {
                if let index {
                    entries[index].phase = .refused
                } else if !refusedPending.contains(where: { $0.name == item.name }) {
                    refusedPending.append(item)
                    flushRefused() // in the order told, unless a call in flight may own it
                }
            } else if let index {
                if case .bound = entries[index].phase { entries[index].phase = .bound(name: item.name, seen: true) }
            } else {
                entries.append(Entry(id: nextID, kind: item.kind, to: item.to, text: Self.shownText(item.content), content: item.content, re: item.re.map(Self.ref),
                                     restores: false, fromOutbox: true, name: item.name, files: item.files, phase: .bound(name: item.name, seen: true)))
                nextID += 1
            }
        }
        flushRefused()
        let held = heldNames
        entries.removeAll { if case .bound(let name, let seen) = $0.phase { held.contains(name) || (seen && known[name] == nil) } else { false } }
    }

    /// With no call in flight a refused item no row will claim is drawn from its content.
    private func flushRefused() {
        guard !entries.contains(where: { $0.phase == .calling }) else { return }
        for item in refusedPending {
            entries.append(Entry(id: nextID, kind: item.kind, to: item.to, text: Self.shownText(item.content), content: item.content, re: item.re.map(Self.ref),
                                 restores: false, fromOutbox: true, name: item.name, files: item.files, phase: .refused))
            nextID += 1
        }
        refusedPending = []
    }

    /// The names of the messages the reading holds in this channel.
    private var heldNames: Set<Data> { Set(conversation.reading.channels[channel]?.messages.map(\.name) ?? []) }

    /// The rows to draw in place: each message not yet read back, in the order it was sent.
    public func rows() -> [Row] {
        let held = heldNames
        let calling = Set(entries.filter { $0.phase == .calling }.map(\.content))
        return entries.compactMap { entry in
            // A control's prompt is not drawn while it is on its way, or held by the relay; one that failed shows its failure like any prompt.
            if Self.isControl(entry.content, inThread: thread != nil) {
                switch entry.phase {
                case .calling, .bound: return nil
                case .failed, .refused: break
                }
            }
            if entry.re != nil { return nil } // a reply is drawn on its request's card
            if entry.fromOutbox, case .bound = entry.phase, calling.contains(entry.content) { return nil } // the call that queued it is still to answer
            let status: Status
            var progress: Double?
            switch entry.phase {
            case .calling: status = .sending
            case .failed(let line): status = .notSent(line)
            case .refused: status = .notDelivered
            case .bound(let name, _):
                if held.contains(name) { return nil }
                if let state = known[name] { status = state == .waiting ? .sending : .sent } else { status = .sending }
                if status == .sending { progress = shares[name] }
            }
            return Row(id: entry.id, text: entry.text, to: entry.to, files: entry.files, status: status, progress: progress)
        }
    }
}

/// The composers of the main window, one per channel and per thread, kept while the app runs so that switching channel or closing a panel loses
/// no draft and no row. Nothing is stored: a draft not sent is not necessary to keep past a quit (invariant 3).
@MainActor
public final class Composers {
    private struct Place: Hashable {
        let channel: Data
        let thread: String?
        /// The Files panel's own composer: a draft apart from the channel's and the thread's (design, D3).
        let panel: Bool
    }

    private let conversation: ConversationModel
    private let devices: DevicesModel
    private let post: ComposerPost
    private var made: [Place: ComposerModel] = [:]
    /// The last outbox of each channel: a composer made after a restart's effect still draws what waits.
    private var outboxes: [Data: [OutboxItemRow]] = [:]
    /// The refused items the controller told, kept for the app's life: a composer made later still draws them.
    private var refused: [Data: [OutboxItemRow]] = [:]
    /// The channel acts, which open the setup window for a composer (set by `ChannelsModel.composers`).
    @ObservationIgnored weak var channels: ChannelsModel?

    public init(conversation: ConversationModel, devices: DevicesModel, post: @escaping ComposerPost) {
        (self.conversation, self.devices, self.post) = (conversation, devices, post)
    }

    /// The composer of a channel, or of one of its threads; with `panel`, the Files panel's own for that place.
    public func composer(channel: Data, thread: String? = nil, panel: Bool = false) -> ComposerModel {
        let place = Place(channel: channel, thread: thread, panel: panel)
        if let existing = made[place] { return existing }
        let model = ComposerModel(channel: channel, thread: thread, panel: panel, conversation: conversation, devices: devices, post: post)
        made[place] = model
        model.take(items: items(for: place))
        model.heldElsewhere = { [weak self, weak model] name in
            self?.made.values.contains { $0 !== model && $0.channel == channel && $0.holds(name) } ?? false
        }
        model.setup = { [weak self] composer, bot in self?.channels?.setupAsked(channel: composer.channel, bot: bot, composer: composer) }
        model.settingUp = { [weak self] channel, bot in self?.channels?.isSettingUp(channel: channel, bot: bot) ?? false }
        return model
    }

    private func items(of channel: Data) -> [OutboxItemRow] { (refused[channel] ?? []) + (outboxes[channel] ?? []) }

    /// What a composer is given to draw: the channel's items, less what a panel's composer of the channel queued, which only that composer draws.
    private func items(for place: Place) -> [OutboxItemRow] {
        let all = items(of: place.channel)
        if place.panel { return all }
        let panels = made.filter { $0.key.panel && $0.key.channel == place.channel }.values
        return all.filter { item in !panels.contains { $0.queued(item) } }
    }

    /// Each channel's outbox as the controller holds it, with its refused items, which are kept here; a channel it no longer lists has none.
    public func take(_ state: ChannelsState) {
        outboxes = state.outboxes
        for (channel, rows) in state.undelivered {
            let have = Set((refused[channel] ?? []).map(\.name))
            refused[channel, default: []] += rows.filter { !have.contains($0.name) }
        }
        for (place, model) in made { model.take(items: items(for: place)) }
    }

    /// The pairing ended: drafts and rows go.
    func reset() {
        made = [:]
        outboxes = [:]
        refused = [:]
    }
}
