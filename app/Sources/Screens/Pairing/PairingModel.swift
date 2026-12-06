// What the pairing screens read and do (device pairing design 3.5, 3.10, 4.1): the controller's phase as the views draw it, the
// form, and one method for each action the controller allows. The controller decides; this holds only what a view needs between two
// phases (the form's text and its errors, the cancel's second question, the recovery sheet's model).
import Conversation
import Foundation
import Observation
import Platform
import Relay

@MainActor @Observable
public final class PairingModel {
    public private(set) var phase: PairingPhase = .starting
    /// The recovery sheet while the controller shows one.
    public private(set) var sheet: RecoverySheetModel?
    /// The form's page, which is the view's own choice (the first screen has one action).
    public var showForm = false
    /// The first screen's third page: the form of a Mac that joins devices already paired (design 3.7); `openJoin()` opens it.
    public var showJoin = false
    public var address = ""
    public var relayKey = ""
    public var enrolmentSecret = ""
    /// The person's name, asked at a first device's setup (names design 4.2).
    public var setupName = ""
    public static let setupNameHint = "Your name, the same on all your devices."
    /// The join form: the three values the approving device gives, and this Mac's name.
    public var joinAddress = ""
    public var joinKey = ""
    public var joinPerson = ""
    public var joinName = ""
    /// The recovery form (recovery design 2.2): the first screen's fourth page, and the three public values of the recovery key.
    public var showRecover = false
    public var recoverPerson = ""
    public var recoverAddress = ""
    public var recoverKey = ""
    /// The recovery key's field while the controller waits for it, and the earlier key the person is asked to confirm giving up.
    public private(set) var entry: RecoveryEntryModel?
    var givingUp: Data?
    private var inRecovery = false
    /// The recovery got as far as opening the past, so a key asked for now is an earlier one (recovery design 2.6).
    private var lastOpening: RecoveryProgress?
    var typingEarlier: Bool { lastOpening?.asksEarlierKey ?? false }
    /// The field the controller's check refused.
    public internal(set) var refused: PairingInputError?
    /// A failure that belongs to no field.
    public internal(set) var problem: String?
    public internal(set) var working = false
    public var retypedSecret = ""
    public private(set) var retypeProblem: String?
    public private(set) var cancelNote: CancelNote?
    /// The second question of a cancel while the relay answers nothing, and the notes of the other outcomes.
    public enum CancelNote: Equatable {
        case waitForAnswer, confirmUnreachable, failed(String)
    }

    let controller: PairingController?
    /// False when the data folders could not be opened at launch: no controller exists, so Retry would do nothing and is not offered.
    private let storesOpen: Bool
    private var watching: Task<Void, Never>?
    /// The Devices screen's model, over the same controller; it follows the phase (closed unless paired).
    public let devices: DevicesModel
    /// The Settings panel's model, over the Devices model; it follows the phase (closed unless paired).
    public let settings: SettingsModel
    /// The pairing left `.paired`: the shell shows the main window, which may be closed, so the person is never left with no window.
    @ObservationIgnored public var onLeftPaired: (() -> Void)?
    /// The main window's channel acts (New channel, the bot setup window), over the same controller and the devices' list.
    public let channels: ChannelsModel
    /// What the main window draws, over the same controller: it is emptied by an erase, not by a phase, since a new connection after a
    /// fault reads the sequence again from its start and replaces what it drew.
    public let conversation: ConversationModel
    /// The sidebar's sections: the shown tree, the acts, the folds, over the same conversation and channel acts.
    public let sections: SectionsModel
    /// What the owner has read of each session on this Mac: the board's unread dot.
    public let readMarks: ReadMarks
    /// An opening asked from outside the main window (the menu bar panel's row, a notification's click): the window applies it.
    public let navigation = Navigation()
    /// The notifications of the app (menu bar item design 4): it belongs to the model, not to the menu bar scene, so they go on with the item off.
    public let notifier: SessionNotifier
    /// The composers of the main window, beside the channel acts: they learn each outbox from the same state.
    public let composers: Composers
    /// The file windows' model: a click on a call's path, a file row, and the fetch.
    public let files: FileOpener
    /// Where the panels' requests go: the hidden channel of the person's alone, and the check before each request.
    public let panels: PanelsChannel
    /// The Files panel's model, over the file windows' opener: the request, the list and the tree.
    public let filesPanel: FilesPanelModel
    /// The state of the link to the relay, which the sidebar's light draws.
    public let link: LinkModel
    /// The GitHub panel's model, over the same opener: the request, the lists and the New issue form.
    public let githubPanel: GithubPanelModel

    public init(controller: PairingController) {
        let devices = DevicesModel(controller: controller)
        let (channels, conversation, link) = (ChannelsModel(controller: controller, devices: devices), ConversationModel(controller: controller), LinkModel(controller: controller))
        channels.link = link
        devices.onState = { [weak conversation] in conversation?.learn($0) }
        devices.reading = { [weak conversation] in conversation?.reading ?? ReadingModel() }
        channels.deletions.loadThread = { [weak conversation] channel, root in await conversation?.history.load(thread: root, in: channel) ?? false }
        // The lane takes the draft in this call, with no await before it: the press hands the message over (#320).
        let composers = Composers(conversation: conversation, devices: devices) { channel, draft in
            let reply = controller.lane.post(channel: channel, draft: draft)
            return { try await reply.outcome() }
        }
        channels.composers = composers
        sections = SectionsModel(conversation: conversation) { try await controller.arrange($0) }
        readMarks = ReadMarks(store: .standard)
        files = FileOpener(conversation: conversation, devices: devices, send: { channel, draft in try await controller.send(channel: channel, draft: draft) }) { await controller.fetchFile(channel: $0, blob: $1) }
        channels.files = files
        panels = PanelsChannel(conversation: conversation, create: { try await controller.createChannel(name: $0, quiet: true) }, write: { try await controller.arrange(.panels(channel: $0)) },
                               alone: { await controller.aloneIn(channel: $0) }, found: { await controller.ownAloneNamed(name: $0) },
                               read: { [weak conversation] channel, settled in await conversation?.history.load(channel: channel, until: settled) ?? false })
        files.panels = panels
        // The device that made a panel's request deletes it and the bot's answers once it has read them (design, D4); a failed deletion leaves them to the relay's own pruning.
        files.delete = { channel, refs in _ = try? await controller.deleteMessages(channel: channel, targets: refs.map { MessageReference(device: $0.device, name: $0.name) }) }
        filesPanel = FilesPanelModel(opener: files)
        githubPanel = GithubPanelModel(opener: files)
        let settings = SettingsModel(devices: devices, controller: controller)
        // The Profile pane clears the edits and the values in flight that a `profile-write` effect shows saved (person profile design 8.2, 8.4).
        conversation.onProfileWrite = { [weak settings] in settings?.profile.written($0) }
        (self.controller, storesOpen, self.devices, self.settings, self.channels, self.conversation, self.composers, self.link) = (controller, true, devices, settings, channels, conversation, composers, link)
        notifier = SessionNotifier(conversation: conversation, composers: composers, navigation: navigation, centre: SystemNotificationCentre())
        wireNotifier()
    }

    /// This Mac's name as System Settings shows it. Read when the join form opens: the lookup can wait on the network, so it is not made at launch.
    @ObservationIgnored var computerName: () -> String = { Host.current().localizedName ?? "" }

    /// The Mac user's full name, read when the first device's form opens.
    @ObservationIgnored var fullName: () -> String = { NSFullUserName() }

    /// The first screen's This is my first device: the form opens with the user's full name, unless the person has typed one.
    public func openFirst() {
        showForm = true
        if setupName.isEmpty { setupName = Self.fitName(fullName()) }
    }

    /// A device name is 1 to 64 bytes with no space at either end: cut to 64 bytes, then trimmed; nothing left is an empty field with its placeholder.
    static func fitName(_ raw: String) -> String {
        var name = raw
        while name.utf8.count > 64 { name.removeLast() }
        return name.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// The first screen's I already use Pardner on another device: the form opens with this Mac's name, unless the person has typed one.
    public func openJoin() {
        showJoin = true
        if joinName.isEmpty { joinName = Self.fitName(computerName()) }
    }

    /// The setup is a join's, which makes keys and no recovery sheet; a first device's is the one with the sheet.
    public var isJoinSetUp: Bool {
        if case .settingUp = phase { showJoin } else { false }
    }

    /// A model with a fixed phase and no controller: what the screenshot tool and the previews draw.
    public init(phase: PairingPhase, form: Bool = false, join: Bool = false, refused: PairingInputError? = nil, note: CancelNote? = nil, storesOpen: Bool = true,
                devices: DevicesModel = DevicesModel(), conversation: ConversationModel = ConversationModel(), link: LinkModel = LinkModel(light: .connected)) {
        let channels = ChannelsModel(devices: devices)
        let composers = Composers(conversation: conversation, devices: devices) { _, _ in { .ended } }
        channels.composers = composers
        sections = SectionsModel(conversation: conversation) { _ in .ended }
        readMarks = ReadMarks(store: nil)
        files = FileOpener(conversation: conversation, devices: devices, send: { _, _ in .ended }) { _, _ in .ended }
        channels.files = files
        panels = PanelsChannel(conversation: conversation, create: { _ in .ended }, write: { _ in .ended }, alone: { _ in false }, found: { _ in [] })
        files.panels = panels
        filesPanel = FilesPanelModel(opener: files)
        githubPanel = GithubPanelModel(opener: files)
        (controller, self.phase, showForm, showJoin, self.refused, cancelNote, self.storesOpen, self.devices, self.settings, self.channels, self.conversation, self.composers) =
            (nil, phase, form, join, refused, note, storesOpen, devices, SettingsModel(devices: devices), channels, conversation, composers)
        self.link = link
        notifier = SessionNotifier(conversation: conversation, composers: composers, navigation: navigation, centre: SystemNotificationCentre())
        wireNotifier()
        if case .recovering(.typeKey(let request)) = phase { entry = RecoveryEntryModel(request: request) } // a fixed phase has no controller to apply it
    }

    /// The notifier follows the main window's gate (`screen == .paired`), and the Notifications pane reads its access.
    private func wireNotifier() {
        notifier.isPaired = { [weak self] in self?.screen == .paired }
        settings.notifier = notifier
    }

    /// The model over this Mac's own stores. A folder that cannot be opened (another Pardner holds it, a link where a folder
    /// should be) is shown as a fault and the app is quit and opened again: no controller exists to retry.
    public static func live() -> PairingModel {
        do {
            let controller = PairingController(
                keys: try SecureEnclaveKeyStore(), pairing: try PairingStore(folder: PairingStore.defaultFolder()), linkFolder: try LinkStore.defaultFolder())
            return PairingModel(controller: controller)
        } catch {
            return PairingModel(phase: .fault(.failed, Problem.sentence("Pardner's data folders cannot be opened", error, next: "Quit Pardner and open it again.")), storesOpen: false)
        }
    }

    /// The screen a phase draws (the form is the first screen's second page).
    public enum Screen: Equatable {
        case starting, first, form, joinForm, recoverForm, recovery, settingUp, enrolling, joining, paired, removed, keysMissing, putBack, linkFaulted, malformedStore, newerStore, needsNewPairing, joinUnmade, failed
    }

    public var screen: Screen {
        switch phase {
        case .starting: .starting
        case .unpaired: showJoin ? .joinForm : showRecover ? .recoverForm : showForm ? .form : .first
        case .recovering: .recovery
        case .showingSheet: inRecovery ? .recovery : .settingUp
        case .settingUp: .settingUp
        case .enrolling: .enrolling
        case .joining: .joining
        case .paired: .paired
        case .removed: showRecover ? .recoverForm : .removed
        case .keysMissing: showRecover ? .recoverForm : .keysMissing
        case .putBack: .putBack
        case .linkFaulted: .linkFaulted
        case .fault(.malformedStore, _): .malformedStore
        case .fault(.newerStore, _): .newerStore
        case .fault(.keysWithoutStore, _), .fault(.joinMismatch, _): .needsNewPairing
        case .fault(.joinUnmade, _): .joinUnmade
        case .fault(.failed, _): .failed
        }
    }

    /// The text the controller gives a phase to show.
    public var message: String? {
        switch phase {
        case .putBack(let text), .linkFaulted(let text), .fault(_, let text): text
        default: nil
        }
    }

    /// The one action a notice offers. Each is one the controller allows in that phase (`pairAgain()` in removed, keysMissing, putBack,
    /// linkFaulted and the faults of a pairing file that does not read, keys with no store and a join that did not hold this Mac; `retry()` in `fault(.failed)`).
    public enum Exit: Equatable { case pairAgain, retry }

    public var exit: Exit? {
        switch screen {
        case .removed, .keysMissing, .putBack, .linkFaulted, .malformedStore, .needsNewPairing, .joinUnmade: .pairAgain
        case .failed: storesOpen ? .retry : nil
        default: nil
        }
    }

    /// What the Enrolling body says while no dial has reached the relay (#310), naming the stored relay; nil while one has, while a refusal owns the screen, and with no relay known.
    public var unreachedText: String? {
        guard case .enrolling(asksSecret: false) = phase, !link.reachable, let relay = link.relay else { return nil }
        if link.light == .otherKey { return "The relay at \(relay.address) answered with another key. Check the relay key, then Cancel to type it again." }
        return "Nothing answers at \(relay.address). Check the address and that the relay is running, then Cancel to type it again."
    }

    /// The heading of Cancel's second question while no relay answers: it says when another key answered.
    public var unreachableTitle: String {
        guard link.light == .otherKey, let relay = link.relay else { return "The relay does not answer." }
        return "Another key answered at \(relay.address)."
    }

    /// A pairing string that could not be made also allows Retry, beside Pair again (the controller's `retry()` accepts `fault(.joinUnmade)`).
    public var offersRetryToo: Bool { screen == .joinUnmade && storesOpen }

    /// Follows the controller's phases and runs its launch.
    public func start() {
        guard let controller, watching == nil else { return }
        watching = Task { [weak self] in
            for await phase in controller.phases { self?.apply(phase) }
        }
        devices.start()
        channels.start()
        link.start()
        conversation.start()
        Task { await controller.launch() }
    }

    func apply(_ next: PairingPhase) {
        if case .recovering(.typeKey(let request)) = next {
            if entry?.request !== request {
                entry?.decline()
                entry = RecoveryEntryModel(request: request)
            }
        } else {
            entry?.decline() // whichever way the controller moved on, a key field still open is declined and wiped
            entry = nil
        }
        switch next {
        case .recovering(.opening(let progress)): (inRecovery, lastOpening) = (true, progress)
        case .recovering(.placed), .recovering(.starting), .recovering(.typeKey): inRecovery = true
        case .recovering: (inRecovery, lastOpening) = (true, nil)
        case .showingSheet: break
        default: (inRecovery, lastOpening, givingUp) = (false, nil, nil)
        }
        // The recovery form and what was typed in it belong to the first screen and the dead ends, and to the recovery itself.
        switch next {
        case .unpaired, .removed, .keysMissing, .recovering, .showingSheet: break
        default: (showRecover, recoverPerson, recoverAddress, recoverKey) = (false, "", "", "")
        }
        // A confirmation belongs to the key it names while that key is waiting; a problem belongs to the step it was made in.
        if let key = givingUp {
            if case .recovering(.opening(let progress)) = next, progress.waiting.contains(where: { $0.key == key && !$0.isCurrent }) {} else { givingUp = nil }
        }
        // The opening step is one step while it asks for the same keys and only what it lists changes (a count or a date at a rest): its problem and note stay.
        var sameStep = false
        if case .recovering(.opening(let now)) = next, case .recovering(.opening(let before)) = phase { sameStep = Set(now.waiting.map(\.key)) == Set(before.waiting.map(\.key)) }
        if case .recovering = next, next != phase, !sameStep { problem = nil }
        if case .showingSheet(let request) = next {
            if sheet?.source !== request {
                sheet?.close()
                sheet = RecoverySheetModel(source: request)
                sheet?.isRecovery = inRecovery
            }
        } else {
            sheet?.close() // whichever way the controller moved on, a sheet still open is declined and wiped
            sheet = nil
        }
        if next != phase {
            // A note belongs to the phase it was made in; a return to the first screen starts at its first page (design 3.10), except
            // from a setup that ended unpaired (a declined sheet, a failure): it stays on the form, where its message is drawn.
            if !sameStep { cancelNote = nil }
            if case .unpaired = next, !phase.isUnpaired, !phase.isSettingUp, !phase.isRecovering { (showForm, showJoin, showRecover) = (false, false, false) }
            // A setup cancelled from its wait (the relay silent, or a refusal on the screen) reopens the form with that relay, to type it again (#310). The controller erased its stored copy
            // before this phase came; the link model keeps the last one. A join's Cancel, and any dead end's Pair again, land on the first screen.
            if case .unpaired = next, case .enrolling = phase, let relay = link.relay { (showForm, address, relayKey) = (true, relay.address, relay.keyHex) }
            if case .paired = next {} else {
                settings.reset() // the Settings window, its Devices pane and its half-made acts do not outlive the pairing
                if case .paired = phase { onLeftPaired?() }
            }
            // A failed write ends the connection with `fault(.failed)` and Retry brings the pairing back: the new-channel sheet and its folder wait for
            // the answer (`notSaved`) there, and go only when the pairing ends.
            switch next {
            case .paired, .fault(.failed, _): break
            default:
                channels.reset()
                composers.reset()
            }
            if case .enrolling = next {} else { (retypedSecret, retypeProblem) = ("", nil) }
            phase = next
        }
    }

    /// The app is quitting: the view's sheet is closed and its buffers wiped. Called once the controller has shut down (or at the quit
    /// deadline), so the controller, not this decline, decides what a stopped setup leaves behind.
    public func closeSheetForQuit() {
        sheet?.close()
        entry?.decline()
    }

    /// The app is quitting: the connection ends and the link store is given back (`PairingController.shutdown()`). Off the main
    /// actor, so a quit that waits in a nested loop can run it; it reads no state of the model.
    public nonisolated func endConnectionForQuit() async { await controller?.shutdown() }

    // MARK: the first device

    public func setUp() {
        guard let controller, !working else { return }
        (working, refused, problem) = (true, nil, nil)
        let (address, key, secret, name) = (address, relayKey, enrolmentSecret, setupName.trimmingCharacters(in: .whitespacesAndNewlines))
        Task {
            var failure: Error?
            do {
                try await controller.setUp(address: address, relayKey: key, enrolmentSecret: secret, name: name.isEmpty ? nil : name)
            } catch {
                failure = error
            }
            finishSetUp(failure, unpaired: await controller.phase.isUnpaired)
        }
    }

    /// The secret is dropped once the controller has had it, or when it is the secret that was refused; a refusal of another field
    /// keeps a correctly typed secret for the next try.
    func finishSetUp(_ failure: Error?, unpaired: Bool) {
        switch failure {
        case nil:
            if unpaired { problem = "Setup was stopped before it finished. Nothing was kept; start again." }
            enrolmentSecret = ""
        case let error as PairingInputError:
            refused = error
            if error == .notReady { problem = "Setup cannot start now." }
            if error == .enrolmentSecret { enrolmentSecret = "" }
        case let error?:
            problem = Problem.sentence("Setup could not finish", error, next: "Check the relay's values and try again.")
            enrolmentSecret = ""
        }
        working = false
    }

    // MARK: joining as a new device (design 3.7)

    public func join() {
        guard let controller, !working else { return }
        (working, refused, problem) = (true, nil, nil)
        let (address, key, person, name) = (joinAddress, joinKey, joinPerson, joinName)
        Task {
            var failure: Error?
            do {
                try await controller.join(address: address, relayKey: key, person: person, name: name)
            } catch {
                failure = error
            }
            finishJoin(failure, unpaired: await controller.phase.isUnpaired)
        }
    }

    func finishJoin(_ failure: Error?, unpaired: Bool) {
        switch failure {
        case nil:
            if unpaired { problem = "Joining was stopped before it finished. Nothing was kept; start again." }
        case let error as PairingInputError:
            refused = error
            if error == .notReady { problem = "Joining cannot start now." }
        case let error?:
            problem = Problem.sentence("Joining could not finish", error, next: "Check the three values and try again.")
        }
        working = false
    }

    /// The form's Back: the first screen again, with no secret kept.
    public func back() {
        (showForm, showJoin, showRecover) = (false, false, false)
        enrolmentSecret = ""
        edited()
    }

    /// Typing in a field takes back its error.
    public func edited() { (refused, problem) = (nil, nil) }

    public func retypeEdited() { retypeProblem = nil }

    public func retype() {
        guard let controller, !working else { return }
        working = true
        retypeProblem = nil
        let text = retypedSecret
        Task {
            var outcome: Result<Bool, Error>
            do { outcome = .success(try await controller.retypeSecret(text)) } catch { outcome = .failure(error) }
            finishRetype(outcome)
        }
    }

    func finishRetype(_ outcome: Result<Bool, Error>) {
        switch outcome {
        case .success(true): retypedSecret = ""
        case .success(false): retypeProblem = "The connection could not take it just now. Try again."
        case .failure(PairingInputError.notReady): retypeProblem = "Pardner is not waiting for the secret now."
        case .failure(is PairingInputError): retypeProblem = "The enrolment secret is 64 hexadecimal characters."
        case .failure(let error): retypeProblem = Problem.sentence("The secret could not be checked", error, next: "Try again.")
        }
        working = false
    }

    public func cancel(confirmedUnreachable: Bool = false) {
        guard let controller else { return }
        let calledIn = phase
        Task { finishCancel(await controller.cancel(confirmedUnreachable: confirmedUnreachable), calledIn: calledIn) }
    }

    /// The outcome's note shows only while the phase is still the one the cancel was asked in: a refusal that moved on must not
    /// leave a note about a screen that is gone.
    func finishCancel(_ outcome: CancelOutcome, calledIn: PairingPhase) {
        guard phase == calledIn else { return }
        switch outcome {
        case .waitForAnswer: cancelNote = .waitForAnswer
        case .confirmUnreachable: cancelNote = .confirmUnreachable
        case .failed(let message): cancelNote = .failed(message)
        case .erased, .abandoning, .notCancellable: cancelNote = nil
        }
    }

    public func keepWaiting() { cancelNote = nil }

    // MARK: the other exits

    public func pairAgain() {
        guard let controller else { return }
        Task { await controller.pairAgain() }
    }

    /// Offered only while the controller exists (`exit`).
    public func retry() {
        guard let controller else { return }
        Task { await controller.retry() }
    }
}

extension PairingPhase {
    var isUnpaired: Bool { if case .unpaired = self { true } else { false } }
    /// The setup is running: the keys are being made or the recovery sheet is on screen.
    var isSettingUp: Bool { switch self { case .settingUp, .showingSheet: true; default: false } }
    var isRecovering: Bool { if case .recovering = self { true } else { false } }
}
