// What the main window's channel acts read and do (new channel design 5): the controller's channel state as the sidebar and a channel's
// header draw it, and the sheet that makes a channel (New channel) or sets a bot up in one (the setup window, bot setup design 3.4). The
// controller decides; this holds the sheet's fields and what its last act answered.
import AppKit
import Conversation
import Foundation
import Observation
import Relay

@MainActor @Observable
public final class ChannelsModel {
    /// What a name is for (names design 4.1 and 4.3): a channel or this Mac. The person's name is the Settings window's Profile pane.
    public enum NameTarget: Equatable {
        case channel(Data)
        case device
    }

    /// What the open sheet is for: a new channel, a bot's setup in a channel (`setup` holds its model), a name, or a bot's display name and description.
    public enum Sheet: Equatable {
        case create
        case setup(channel: Data, bot: Data, mode: BotSetupModel.Mode)
        case rename(NameTarget)
        /// The channel's panel (channel folder design, 2).
        case settings(channel: Data)
        /// A bot's Edit form (bot display name design 4): `nameText` and `descriptionText` hold its fields, and the avatar row what the owner chose.
        case editBot(bot: Data)
    }

    /// What Save would ask of the controller: the kind of name (14 a channel's, 16 this device's), its channel and the text.
    struct NameRequest: Equatable {
        let kind: Int
        let target: Data?
        let text: String
    }

    /// An active bot as the picker lists it.
    public struct BotChoice: Equatable, Identifiable {
        public let id: Data
        /// What the person types after `@` to name it.
        public let name: String
        /// The name is the label its pairing string gave, a claim: drawn in quotes, as the Devices screen and the sidebar draw it.
        public var isLabel = false
        /// The bot's handle (its profile's name) when its display name hides it: the picker draws it beside the name, and `@` matches it too.
        public var handle: String?
        /// The name as a picker draws it.
        public var shown: String { isLabel ? DevicesModel.quoted(name) : name }
        /// Every word typed after `@` that names this bot: its name and its handle.
        var words: [String] { [name] + (handle.map { [$0] } ?? []) }

        /// Whether a word of this bot starts with what follows the `@`, in any case.
        func startsWith(_ typed: String) -> Bool { words.contains { $0.lowercased().hasPrefix(typed.lowercased()) } }
    }

    /// The deletions the menus ask for: one alert for a message, a thread and a channel (deletion design 3.8).
    public let deletions: DeletionModel
    public private(set) var state = ChannelsState()
    public private(set) var sheet: Sheet?
    /// What the name sheet's field holds.
    public var nameText = ""
    /// What the Edit form's description field holds.
    public var descriptionText = ""
    /// What the Edit form opened with, then what the store last said it kept.
    private var botShown = BotNote()
    /// What the Edit form last asked the store to keep (in flight or kept): a commit of the same fields again is no new write.
    private var botSent = BotNote()
    /// The Edit form's avatar row (bot avatar design 4): what the form did to the avatar the bot had when it opened (each change is asked of the store at once,
    /// issue #304), the chosen image as the mark draws it, the line under the row when a file was refused, and whether an import is running.
    public private(set) var avatar = AvatarChange.keep
    public private(set) var avatarImage: NSImage?
    public private(set) var avatarProblem: String?
    public private(set) var importing = false
    /// Whether the bot had an avatar when the form opened.
    private var avatarShown = false
    /// Which import of this form is the last one asked for (an earlier one that ends later is dropped).
    private var imports = 0
    /// How many `setBotNote` calls the Edit form has made, and the task of the last one: a call waits for it, and a refusal of an earlier call leaves the fields' state to the later.
    private var keeps = 0
    private var lastKeep: Task<Void, Never>?
    /// What reads and cuts a chosen file; the tests give one that ends when they say.
    @ObservationIgnored var makeAvatar: @Sendable (URL) -> Result<Data, AvatarImport.Refusal> = { AvatarImport.make(from: $0) }
    /// What keeps a bot's fields and avatar change in the store (`setBotNote`); the tests give one that answers when they say. Nil with no controller.
    @ObservationIgnored var keepBot: (@MainActor (Data, BotNote, AvatarChange) async -> BotNoteOutcome)?
    /// The name the sheet opened with.
    private var nameShown: String?
    /// What the channel-name field left out or cut, until the next good edit.
    public private(set) var nameNote: String?
    // What the model last wrote into the name field itself (a normalised text): a change it made is no new typing.
    private var written = ""
    /// The setup window's model while the sheet is `.setup`.
    public private(set) var setup: BotSetupModel?
    public private(set) var problem: String?
    public private(set) var working = false
    /// Which opening of the sheet an answer belongs to: a late answer never touches a sheet opened since.
    private(set) var ticket = 0
    /// Which showing of the form window this is: it changes when a form opens over none, not when Change… swaps the form in the open window.
    private(set) var epoch = 0
    /// The section the sheet was opened from (New Channel… in a section's menu); `onCreated` hands it on with the new channel's id.
    private var createSection: String?
    /// A channel was made from a section: its id and that section (sidebar sections design 7).
    @ObservationIgnored var onCreated: ((Data, String) -> Void)?
    /// Shows the form window, set once from the main scene. Every public opener calls it after setting its state, on every request: an open
    /// window comes to the front. While it is nil (the main scene has not appeared) an opener changes nothing.
    @ObservationIgnored public var present: (() -> Void)?

    private let devices: DevicesModel
    private let controller: PairingController?
    private var watching: Task<Void, Never>?

    public init(controller: PairingController, devices: DevicesModel) {
        (self.controller, self.devices, deletions) = (controller, devices, DeletionModel(controller: controller))
        keepBot = { await controller.setBotNote(bot: $0, name: $1.name, description: $1.description, avatar: $2) }
    }

    /// A model with a fixed state and no controller: what the screenshot tool and the tests draw.
    public init(state: ChannelsState = ChannelsState(), devices: DevicesModel = DevicesModel(), sheet: Sheet? = nil, problem: String? = nil,
                avatar: AvatarChange = .keep, avatarImage: NSImage? = nil, avatarProblem: String? = nil) {
        (controller, self.devices, self.state, self.sheet, self.problem, deletions) = (nil, devices, state, sheet, problem, DeletionModel())
        (self.avatar, self.avatarImage, self.avatarProblem) = (avatar, avatarImage, avatarProblem)
    }

    /// Follows the controller's channel state; its first value is read at once, as the stream yields changes only.
    func start() {
        guard let controller, watching == nil else { return }
        watching = Task { [weak self] in
            let first = await controller.channels
            self?.apply(first)
            for await next in controller.channelStates { self?.apply(next) }
        }
    }

    /// The composers learn each channel's outbox from the same state (they keep the rows a later state no longer lists).
    @ObservationIgnored weak var composers: Composers? { didSet { composers?.channels = self } }
    /// The file windows learn which clicks the relay refused from the same state.
    @ObservationIgnored weak var files: FileOpener?

    func apply(_ next: ChannelsState) {
        state = next
        composers?.take(next)
        files?.take(undelivered: next.undelivered)
        // The composers hold what was refused now: the controller need not keep it.
        guard let controller else { return }
        for (channel, rows) in next.undelivered { Task { await controller.acknowledgeUndelivered(channel: channel, names: Set(rows.map(\.name))) } }
    }

    /// The pairing ended: the sheet and its fields go.
    func reset() {
        sheet = nil
        clearFields()
    }

    // MARK: what the views draw

    /// The log is read: before that the controller refuses every act as not ready.
    public var ready: Bool { devices.ready }

    /// Create is offered with a name (bot setup design 3.2) and no act in flight.
    public var canSubmit: Bool { ready && !working && sheet == .create && !nameText.isEmpty }

    /// The sidebar's row for the channel being created; nil once the reading holds it (`known`, the ids of the channels read), when it shows by its short id.
    public func creatingRow(known: Set<Data>) -> String? {
        guard let pending = state.creating, !known.contains(pending.channel) else { return nil }
        return "Creating\u{2026}"
    }

    /// The relay's refusal of the last new channel, until the next creation.
    public var refusalLine: String? { state.refusal.map { "The relay refused the new channel (code \($0.code))." } }

    /// The header's line for a channel the link stopped sending in; nil for any other.
    public func faultLine(_ channel: Data) -> String? {
        state.faulted.contains(channel) ? "Pardner stopped sending in this channel: the relay answered what it should not." : nil
    }

    /// A faulted channel takes no new prompt: the link refuses it.
    public func canBind(_ channel: Data) -> Bool { ready && !state.faulted.contains(channel) }

    // MARK: the sheet

    /// Opens the sheet for a new channel with empty fields, from a section's menu when `section` is given; nothing opens before the log is read.
    public func openNew(in section: String? = nil) {
        guard admitsRequest(), ready else { return }
        open(.create)
        createSection = section
        present?()
    }

    /// Opens the setup window of `bot` in `channel`, from the composer's first mention (`first`, over the composer that asked: the Files panel's has its own message)
    /// or the channel's panel (`change`, in its window); false where nothing opens: another form is open (it comes forward), the channel is faulted or the log is not read.
    @discardableResult
    public func openSetup(channel: Data, bot: Data, mode: BotSetupModel.Mode, composer asking: ComposerModel? = nil) -> Bool {
        let fromPanel: Bool = if case .settings(let shown)? = sheet { shown == channel } else { false }
        guard fromPanel ? present != nil : admitsRequest(), canBind(channel), let composer = asking ?? composers?.composer(channel: channel) else { return false }
        open(.setup(channel: channel, bot: bot, mode: mode))
        setup = BotSetupModel(channel: channel, bot: bot, mode: mode, composer: composer, channels: self)
        present?()
        return true
    }

    /// Whether Change… offers `bot` in `channel`: the channel takes a send and the bot is still one of the person's active devices (a removed bot's card stays).
    func canChange(channel: Data, bot: Data) -> Bool {
        canBind(channel) && composers?.composer(channel: channel).choices().contains(where: { $0.id == bot }) == true
    }

    /// Whether the first-setup window of `bot` in `channel` is open.
    func isSettingUp(channel: Data, bot: Data) -> Bool {
        if case .setup(let shown, let by, .first)? = sheet { shown == channel && by == bot } else { false }
    }

    /// A composer's mention of a bot that needs its setup: opens the window, or brings forward the one showing, and gives the composer's notice when
    /// nothing new opened. A faulted channel gives none: its header says why.
    func setupAsked(channel: Data, bot: Data, composer: ComposerModel? = nil) -> String? {
        guard let name = (composer ?? composers?.composer(channel: channel))?.name(of: bot) else { return nil }
        if isSettingUp(channel: channel, bot: bot) {
            present?()
            return "\(name) is being set up in this channel."
        }
        if openSetup(channel: channel, bot: bot, mode: .first, composer: composer) || sheet == nil { return nil }
        return "Close the open window to set up \(name)."
    }

    /// The flow of `model` ended well: its window closes, if it is still the one showing.
    func finished(_ model: BotSetupModel) {
        if setup === model { close() }
    }

    /// The first line of each public opener, before any write: nothing opens while there is no window to show it, and a form already open
    /// comes to the front unchanged (the new request is dropped).
    private func admitsRequest() -> Bool {
        guard let present else { return false }
        guard sheet == nil else { present(); return false }
        return true
    }

    private func open(_ next: Sheet) {
        if sheet == nil { epoch += 1 }
        ticket += 1
        clearFields()
        sheet = next
    }

    /// Closes the sheet and drops its fields; an answer still to come for it is ignored. The Edit form's fields are committed first (issue #304, as person profile
    /// design 8.4's trigger 5): a field that breaks its rule is dropped.
    public func close() {
        commitBot()
        ticket += 1
        sheet = nil
        clearFields()
    }

    /// The window closed: ends the form it showed, and not a newer one opened since.
    func close(ifEpoch shown: Int) {
        if shown == epoch { close() }
    }

    /// Opens the channel's panel.
    public func openSettings(channel: Data) {
        guard admitsRequest() else { return }
        open(.settings(channel: channel))
        present?()
    }

    private func clearFields() {
        setup?.stop()
        (setup, nameText, descriptionText, nameNote, written, problem, working) = (nil, "", "", nil, "", nil, false)
        (avatar, avatarImage, avatarProblem, importing, avatarShown) = (.keep, nil, nil, false, false)
        imports += 1
        createSection = nil
    }

    /// Typing takes back what the last act answered.
    public func edited() { problem = nil }

    /// The channel-name field changed: the text becomes what the rule makes of it, and the line says what was left out. A change the model made
    /// itself is no new typing, so it keeps the line.
    public func channelNameEdited() {
        edited()
        let result = ChannelNameRule.normalise(nameText)
        let theirs = nameText != written // typed or pasted by the person, whether or not the rule then rewrites it
        if result.text != nameText {
            nameText = result.text
            nameNote = result.note
            written = result.text
        } else if theirs {
            nameNote = nil
        }
    }

    /// The line for a name another of the person's channels already has (the relay cannot tell: names are encrypted); nil for none.
    public func duplicateWarning(channels: [Data: String]) -> String? {
        let own: Data? = if case .rename(.channel(let channel))? = sheet { channel } else { nil }
        guard !nameText.isEmpty, channels.contains(where: { $0.key != own && $0.value == nameText }) else { return nil }
        return "Another of your channels is already called \(nameText)."
    }

    // MARK: names

    /// Opens the name sheet for `target`, filled with the name now shown; nothing opens before the log is read.
    public func openRename(_ target: NameTarget, current: String?) {
        guard admitsRequest(), ready else { return }
        if case .channel(let channel) = target, !canRename(channel) { return }
        open(.rename(target))
        nameText = current ?? ""
        nameShown = current
        present?()
    }

    /// A faulted channel takes no name: the link would never write it.
    public func canRename(_ channel: Data) -> Bool { ready && !state.faulted.contains(channel) }

    /// The ends are trimmed: a name has no space at either end.
    func nameRequest() -> NameRequest? {
        guard case .rename(let target)? = sheet else { return nil }
        let text = nameText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return nil }
        switch target {
        case .channel(let channel): return NameRequest(kind: 14, target: channel, text: text)
        case .device: return NameRequest(kind: 16, target: nil, text: text)
        }
    }

    /// Save is offered with a name that differs from the one shown, and no act in flight.
    public var canSaveName: Bool { ready && !working && nameRequest().map { $0.text != nameShown } ?? false }

    /// Asks the controller to set the name the sheet holds; the answer lands in `finishName`.
    public func saveName() {
        guard let controller, canSaveName, let request = nameRequest() else { return }
        (working, problem) = (true, nil)
        let asked = ticket
        Task {
            do { finishName(try await controller.setName(kind: request.kind, target: request.target, text: request.text), for: asked) } catch { finishFailure(error, for: asked) }
        }
    }

    func finishName(_ outcome: SendOutcome, for asked: Int? = nil) {
        guard asked ?? ticket == ticket, case .rename(let target)? = sheet else { return }
        working = false
        switch outcome {
        case .queued: close()
        case .notSaved: problem = "Pardner could not save the name. Try again."
        case .ended: problem = Self.notConnected
        case .refused(let reason):
            problem = switch (reason, target) {
            case ("bad-input", .channel): Self.channelNameRule
            case ("bad-input", .device): Self.deviceNameRule
            case ("not-ready", _): Self.notReady
            case ("not-member", _): "This Mac is not a member of this channel."
            default: "Pardner could not set the name. Try again in a moment."
            }
        }
    }

    // MARK: a bot's display name and description (bot display name design 3, 4)

    /// Opens the Edit form of an active bot, filled with what the owner set; nothing opens before the log is read.
    public func openEditBot(_ bot: Data) {
        guard admitsRequest(), ready, devices.state.rows.contains(where: { $0.id == bot && $0.kind == .bot && $0.active }) else { return }
        open(.editBot(bot: bot))
        botShown = devices.state.notes[bot] ?? BotNote()
        botSent = botShown
        (nameText, descriptionText) = (botShown.name ?? "", botShown.description ?? "")
        avatarShown = devices.state.avatars[bot] != nil
        present?()
    }

    /// Whether Remove picture is offered: an avatar is set, or chosen.
    public var hasAvatar: Bool {
        switch avatar {
        case .set: true
        case .remove: false
        case .keep: avatarShown
        }
    }

    /// The file the owner chose in the open panel, or dropped on the row, becomes the bot's avatar, once ImageIO has cut and scaled it (off the main actor: a very
    /// large image takes seconds), and is asked of the store at once. `asked` is the ticket the form had when the picture was clicked (the open panel is modeless
    /// and may answer after the form is gone): the answer is dropped when it is not the form's now, or a later choice or Remove came after it (`imports`). A
    /// refusal keeps the last choice and says why under the row. The task it returns, which ends with the store's answer, is for the tests to await.
    @discardableResult
    public func importAvatar(from url: URL, for asked: Int? = nil) -> Task<Void, Never>? {
        guard case .editBot? = sheet, asked ?? ticket == ticket else { return nil }
        imports += 1
        (importing, avatarProblem) = (true, nil)
        let (asked, mine, make) = (ticket, imports, makeAvatar)
        return Task {
            let result = await Task.detached { make(url) }.value
            guard asked == ticket, mine == imports, case .editBot? = sheet else { return }
            importing = false
            switch result {
            case .success(let png):
                guard let image = NSImage(data: png) else { return avatarProblem = AvatarImport.Refusal.notAnImage.line }
                (avatar, avatarImage) = (.set(png), image)
                await keep(avatar: avatar)?.value
            case .failure(let refusal): avatarProblem = refusal.line
            }
        }
    }

    /// Remove picture: the chosen image and the avatar the bot had go, asked of the store at once. An import still running is dropped. The task it returns is for
    /// the tests to await.
    @discardableResult
    public func removeAvatar() -> Task<Void, Never>? {
        guard case .editBot? = sheet else { return nil }
        imports += 1
        (importing, avatarProblem, avatarImage) = (false, nil, nil)
        guard hasAvatar else { return nil }
        avatar = .remove
        return keep(avatar: .remove)
    }

    /// The line the name field breaks, nil when it holds a good name or none (a cleared field goes back to the handle).
    public var botNameProblem: String? { BotNameRule.nameProblem(Self.trimmed(nameText)) }
    /// The line the description field breaks, nil when it holds a good line or none.
    public var botDescriptionProblem: String? { BotNameRule.descriptionProblem(Self.trimmed(descriptionText)) }

    /// A field as the rule and the store read it: composed (NFC), so a name pasted in decomposed form is the name it looks like, then trimmed.
    private static func trimmed(_ text: String) -> String { text.precomposedStringWithCanonicalMapping.trimmingCharacters(in: .whitespacesAndNewlines) }

    /// What a commit would keep: composed and the ends trimmed, a cleared field as none; nil while a field breaks its rule.
    func botRequest() -> (bot: Data, note: BotNote)? {
        guard case .editBot(let bot)? = sheet, botNameProblem == nil, botDescriptionProblem == nil else { return nil }
        let (name, description) = (Self.trimmed(nameText), Self.trimmed(descriptionText))
        return (bot, BotNote(name: name.isEmpty ? nil : name, description: description.isEmpty ? nil : description))
    }

    /// A trigger of the fields' commit (issue #304, person profile design 8.4's triggers: Return, a field losing focus, a click on the form's empty area, the
    /// window resigning key or closing). Fields that follow their rules and differ from what was last asked are kept; a field that breaks its rule keeps its line
    /// and writes nothing. The task it returns is for the tests to await.
    @discardableResult
    public func commitBot() -> Task<Void, Never>? {
        guard ready, let request = botRequest(), request.note != botSent else { return nil }
        return keep(note: request.note, avatar: .keep)
    }

    /// One `setBotNote` call: the fields last asked, so an avatar change never takes back a name in flight, and `change`. Each call waits for the one before it to
    /// be answered (separate Tasks calling an actor have no promise of order), so the store sees them in the order asked, and each handles its own answer.
    @discardableResult
    private func keep(note: BotNote? = nil, avatar change: AvatarChange) -> Task<Void, Never>? {
        guard let keepBot, case .editBot(let bot)? = sheet else { return nil }
        let note = note ?? botSent
        (botSent, problem) = (note, nil)
        let (asked, before) = (ticket, lastKeep)
        keeps += 1
        let call = keeps
        let task = Task {
            await before?.value
            finishBot(await keepBot(bot, note, change), note: note, avatar: change, call: call, for: asked)
        }
        lastKeep = task
        return task
    }

    /// The store's answer to call number `call` (nil: the latest) of `note` and `change`. A failed one puts the avatar row back while it still shows what the call
    /// sent, and forgets what the fields asked, so the next trigger asks again, but only when no later call was made: that one speaks for the fields, and its own
    /// answer is the one to show.
    func finishBot(_ outcome: BotNoteOutcome, note: BotNote? = nil, avatar change: AvatarChange = .keep, call: Int? = nil, for asked: Int? = nil) {
        guard asked ?? ticket == ticket, case .editBot? = sheet else { return }
        if case .saved = outcome {
            if let note { botShown = note }
            switch change {
            case .set: avatarShown = true
            case .remove: avatarShown = false
            case .keep: break
            }
            return
        }
        // A row put back is said, even when a later call overtook this one: the owner sees the picture change back.
        if change != .keep, avatar == change { (avatar, avatarImage, problem) = (.keep, nil, Self.notSavedBot) }
        guard call ?? keeps == keeps else { return }
        botSent = botShown
        switch outcome {
        case .saved: break
        case .notSaved: problem = Self.notSavedBot
        case .notReady: problem = Self.notReady
        case .notABot: problem = "This bot is no longer in your devices."
        }
    }

    // MARK: the acts

    /// Asks the controller to create the channel the sheet names; the answer lands in `finishCreate`.
    public func submit() {
        guard let controller, canSubmit else { return }
        (working, problem) = (true, nil)
        let (asked, name) = (ticket, nameText)
        Task {
            do { finishCreate(try await controller.createChannel(name: name), for: asked) } catch { finishFailure(error, for: asked) }
        }
    }

    /// The controller threw: the sheet stays with its fields, and the reason is told as it is (the connection's own faults come through the phase).
    func finishFailure(_ error: Error, for asked: Int? = nil) {
        guard asked ?? ticket == ticket, sheet != nil else { return }
        (working, problem) = (false, Problem.sentence("Pardner could not do this", error, next: "Try again."))
    }

    func finishCreate(_ outcome: CreateOutcome, for asked: Int? = nil) {
        guard asked ?? ticket == ticket, sheet != nil else { return }
        working = false
        switch outcome {
        case .created(let channel):
            let section = createSection
            close()
            if let section { onCreated?(channel, section) }
        case .notSaved: problem = "Pardner could not save the new channel. Try again."
        case .ended: problem = Self.notConnected
        case .refused(let reason):
            problem = switch reason {
            case "busy": "Another channel is being created."
            case "not-ready": Self.notReady
            case "bad-input": Self.channelNameRule
            default: "The new channel could not be made (\(reason))."
            }
        }
    }

    static let channelNameRule = "Use only lowercase letters, digits, - and _, up to 80 characters."
    /// What a device's name must be; a section's name is under the same rule.
    static let deviceNameRule = "Use up to 64 characters, with no hidden characters."
    private static let notSavedBot = "Pardner could not save the changes. Try again."
    private static let notReady = "Pardner is still reading your devices. Try again in a moment."
    private static let notConnected = "Pardner is not connected. Try again in a moment."
}
