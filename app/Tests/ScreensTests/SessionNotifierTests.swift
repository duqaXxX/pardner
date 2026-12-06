// The notifier (menu bar item design 4 and 7): the gate that tells the start set from a live message, adoption of what macOS still shows, the order of a raise and a `gone`, the requests answered whose bot has not
// settled them, the settings and the gate of the paired screen, and a click or a press on a notification. Over a stand-in notification centre: no macOS, no window. The notifier watches the conversation by itself,
// so a test feeds the conversation and waits for what it checks; a thing that must not happen is shown by an event after it that does.
import Conversation
import Foundation
import ProtocolHost
@testable import Relay
@testable import Screens
import UserNotifications
import XCTest

@MainActor
final class FakeCentre: NotificationCentre {
    var level = NotificationAccess.allowed
    private(set) var asked = 0
    private(set) var prepared = 0
    private(set) var added: [AppNotification] = []
    private(set) var removed: [String] = []
    /// What the system shows: an add puts a notification in, a remove takes it out, so a remove that comes before the add it was meant for leaves it standing.
    private(set) var visible: Set<String> = []
    private(set) var deliveredReads = 0
    var shown: [DeliveredNotification] = []
    /// Runs once, in the next `access()`: a change that lands while a raise waits for the system's answer.
    var duringAccess: (() -> Void)?
    /// Runs once, in the next `add`, before the notification is shown.
    var duringAdd: (() -> Void)?

    func prepare() { prepared += 1 }

    func request() async -> Bool {
        asked += 1
        if level == .undecided { level = .allowed }
        return true
    }

    func access() async -> NotificationAccess {
        let run = duringAccess
        duringAccess = nil
        run?()
        await Task.yield()
        return level
    }

    func add(_ note: AppNotification) async throws {
        let run = duringAdd
        duringAdd = nil
        run?()
        await Task.yield()
        added.append(note)
        visible.insert(note.id)
    }

    func remove(_ ids: [String]) {
        removed += ids
        visible.subtract(ids)
    }

    func delivered() async -> [DeliveredNotification] {
        deliveredReads += 1
        return shown
    }
}

/// The notifier over a conversation fed by a `Deck`, composers that can answer, and the stand-in centre.
@MainActor
final class NotifierRig {
    var deck = Deck()
    let conversation = ConversationModel()
    let centre = FakeCentre()
    let navigation = Navigation()
    let defaults = UserDefaults(suiteName: "SessionNotifierTests-" + UUID().uuidString)!
    let notifier: SessionNotifier
    let composers: Composers
    /// What the composers sent and what their sender answers with.
    @MainActor final class Outbox {
        var sent: [OutboxDraft] = []
        var outcome: SendOutcome = .queued(name: Data(repeating: 0xE1, count: 16))
    }

    let outbox = Outbox()
    var sent: [OutboxDraft] { outbox.sent }
    var outcome: SendOutcome {
        get { outbox.outcome }
        set { outbox.outcome = newValue }
    }
    private(set) var shows = 0

    static let one = Data(repeating: 0x11, count: 32)

    init() {
        var state = DevicesState()
        func row(_ id: Data, _ kind: DeviceKind, _ position: Int) -> DeviceRow {
            DeviceRow(id: id, kind: kind, label: nil, shortForm: "", adder: .none, position: position, active: true, isThisMac: kind == .app, seenAt: nil, onlyHolderEpochs: 0, addedWhileRemoving: false)
        }
        state.rows = [row(deck.alice, .app, 1), row(deck.bot, .bot, 2)]
        let outbox = outbox
        composers = Composers(conversation: conversation, devices: DevicesModel(state: state)) { _, draft in
            { outbox.sent.append(draft); return outbox.outcome }
        }
        notifier = SessionNotifier(conversation: conversation, composers: composers, navigation: navigation, centre: centre, defaults: defaults)
        notifier.show = { [weak self] in self?.shows += 1 }
    }

    func feed() { conversation.apply(.delivered(deck.drain())) }
    func load() { conversation.apply(.loaded) }

    func bash(_ command: String) -> [String: Any] { ["type": "permission", "toolName": "Bash", "input": ["command": command]] }

    /// A session that waits on `request`, fed to the conversation.
    @discardableResult
    func waiting(_ request: [String: Any]? = nil, at seconds: Double, in channel: Data? = nil) -> (root: MessageRef, request: MessageRef) {
        let channel = channel ?? Self.one
        let root = deck.prompt("deploy", in: channel, at: seconds)
        deck.start(root, in: channel, at: seconds + 1)
        let ref = deck.request(request ?? bash("npm run deploy"), root: root, in: channel, at: seconds + 2)
        feed()
        return (root, ref)
    }

    static func hex(_ data: Data) -> String { data.map { String(format: "%02x", $0) }.joined() }

    func id(_ request: MessageRef, _ root: MessageRef, in channel: Data? = nil) -> String {
        SessionNotifier.id(of: request, at: ThreadPlace(channel: channel ?? Self.one, key: root.hex))
    }

    func info(_ request: MessageRef, _ root: MessageRef, in channel: Data? = nil) -> [String: String] {
        ["channel": Self.hex(channel ?? Self.one), "thread": root.hex, "request": request.hex]
    }

    /// Waits until `condition` holds, at most `seconds`; the notifier's passes and raises are tasks of the main actor.
    @discardableResult
    func until(_ seconds: Double = 5, _ condition: () -> Bool) async -> Bool {
        let end = Date().addingTimeInterval(seconds)
        while !condition() {
            if Date() >= end { return false }
            try? await Task.sleep(for: .milliseconds(2))
        }
        return true
    }

    /// A request in another channel after the gate opened: once it is raised, every pass before it has run.
    func sentinel(at seconds: Double) async -> String {
        let other = Data(repeating: 0x77, count: 32)
        let (root, request) = waiting(at: seconds, in: other)
        let name = id(request, root, in: other)
        await until { centre.added.contains { $0.id == name } }
        return name
    }

    /// Opens the gate over what the conversation holds: the start set, `loaded`, and the adoption's read of the centre.
    func open() async {
        notifier.start()
        load()
        await until { centre.deliveredReads > 0 }
    }
}

@MainActor
final class SessionNotifierTests: XCTestCase {
    private var rig = NotifierRig()
    private var one: Data { NotifierRig.one }

    override func setUp() { rig = NotifierRig() }

    // MARK: the gate

    func testTheStartSetRaisesNothingAndALiveRequestAfterItDoes() async {
        let start = rig.waiting(at: 0)
        await rig.open()
        let (root, request) = rig.waiting(at: 600)
        let live = rig.id(request, root)
        await rig.until { rig.centre.added.contains { $0.id == live } }
        XCTAssertEqual(rig.centre.added.map(\.id), [live], "the request of the start set was judged by position and never raised")
        XCTAssertFalse(rig.notifier.raised.contains(start.request))
        XCTAssertEqual(rig.notifier.raised, [request])
    }

    func testAPassRunsWhenTheStartSetIsAnsweredWithNoMessageAfterIt() async {
        rig.waiting(at: 0)
        rig.notifier.start()
        rig.feed()
        rig.notifier.pass()
        XCTAssertFalse(rig.notifier.gate, "the gate waits for the start set")
        rig.load()
        let ran = await rig.until { rig.notifier.gate }
        XCTAssertTrue(ran, "the closure reads `history.loaded`: a pass runs, and the gate opens, with no message after it")
    }

    func testAFirstDialThatFailsKeepsTheGateClosedUntilTheStartSet() async {
        rig.notifier.start()
        rig.conversation.apply(.unreached)
        rig.waiting(at: 0)
        // The link stopped (`startEnded` would be true): the reading holds a request, and still nothing is live.
        rig.notifier.pass()
        XCTAssertFalse(rig.notifier.gate)
        rig.load()
        await rig.until { rig.centre.deliveredReads == 1 }
        let name = await rig.sentinel(at: 900)
        XCTAssertEqual(rig.centre.added.map(\.id), [name], "the start set that came late raised nothing")
    }

    func testAnIncarnationChangeKeepsTheGateOpen() async {
        await rig.open()
        rig.conversation.apply(.delivered([.object(["do": .string("incarnation"), "changed": .bool(true), "first": .bool(false)])]))
        XCTAssertFalse(rig.conversation.history.loaded)
        let (root, request) = rig.waiting(at: 600)
        let ran = await rig.until { rig.centre.added.contains { $0.id == rig.id(request, root) } }
        XCTAssertTrue(ran, "the reading is kept and only a difference arrives: live by position as before")
    }

    // MARK: a reset

    func testAResetRemovesNothingAndRaisesNothingUntilTheStartSetAgain() async {
        let kept = rig.waiting(at: 0)
        let answered = rig.waiting(at: 10)
        rig.centre.shown = [DeliveredNotification(id: rig.id(kept.request, kept.root), info: rig.info(kept.request, kept.root)),
                            DeliveredNotification(id: rig.id(answered.request, answered.root), info: rig.info(answered.request, answered.root))]
        await rig.open()
        XCTAssertEqual(rig.notifier.raised, [kept.request, answered.request], "adoption: both are open in the reading")
        rig.conversation.apply(.reset)
        // The new connection's messages come before its start set is answered.
        rig.deck = Deck()
        rig.waiting(at: 2000)
        // The pass the reset and the new messages ask for, run before the asserts: a reset that removed the notifications would show here.
        rig.notifier.pass()
        XCTAssertEqual(rig.centre.removed, [], "between a generation change and the next `loaded`, absence is not gone")
        XCTAssertEqual(rig.notifier.raised, [kept.request, answered.request])
    }

    func testAResetDuringAnAddKeepsTheNotificationOfARequestStillOpen() async {
        await rig.open()
        let root = rig.deck.prompt("deploy", in: one, at: 600)
        rig.deck.start(root, in: one, at: 601)
        let ref = rig.deck.request(rig.bash("npm run deploy"), root: root, in: one, at: 602)
        let views = rig.deck.drain()
        let name = rig.id(ref, root)
        // A reset that keeps the Mac paired (Retry, a relay address change) lands while the add is in flight: the reading is empty until the new start set.
        rig.centre.duringAdd = { [rig] in rig.conversation.apply(.reset) }
        rig.conversation.apply(.delivered(views))
        await rig.until { rig.centre.added.contains { $0.id == name } }
        await rig.until { rig.conversation.generation == 1 }
        rig.notifier.pass()
        XCTAssertTrue(rig.notifier.raised.contains(ref), "the empty reading is not the request gone: the ref stays until the new start set decides")
        XCTAssertTrue(rig.centre.visible.contains(name))
        // The new connection's start set holds the request still open.
        rig.conversation.apply(.delivered(views))
        rig.load()
        await rig.until { rig.centre.deliveredReads == 2 }
        XCTAssertEqual(rig.conversation.reading.channels[one]?.threads[root.hex]?.requests[ref], .open)
        XCTAssertTrue(rig.centre.visible.contains(name), "removed: \(rig.centre.removed)")
        XCTAssertTrue(rig.notifier.raised.contains(ref), "below `seen`, a request out of `raised` is never raised again")
    }

    func testAResetBeforeTheAddKeepsTheRequestAndTheNewStartSetDecides() async {
        await rig.open()
        let root = rig.deck.prompt("deploy", in: one, at: 600)
        rig.deck.start(root, in: one, at: 601)
        let ref = rig.deck.request(rig.bash("npm run deploy"), root: root, in: one, at: 602)
        let views = rig.deck.drain()
        let name = rig.id(ref, root)
        rig.centre.duringAccess = { [rig] in rig.conversation.apply(.reset) }
        rig.conversation.apply(.delivered(views))
        await rig.until { rig.centre.added.contains { $0.id == name } }
        // The new start set no longer holds the request (it was answered meanwhile): the opening pass takes it away.
        rig.conversation.apply(.delivered([]))
        rig.load()
        await rig.until { rig.centre.removed.contains(name) }
        XCTAssertFalse(rig.centre.visible.contains(name))
        XCTAssertTrue(rig.notifier.raised.isEmpty)
    }

    func testAfterAResetTheNextStartSetAdoptsAgainAndAbsenceIsGone() async {
        let first = rig.waiting(at: 0)
        await rig.open()
        rig.conversation.apply(.reset)
        // The start set no longer holds the request (it was answered while Pardner was not connected).
        rig.deck = Deck()
        let other = rig.waiting(at: 50, in: Data(repeating: 0x22, count: 32))
        rig.centre.shown = [DeliveredNotification(id: rig.id(first.request, first.root), info: rig.info(first.request, first.root))]
        rig.load()
        let gone = await rig.until { rig.centre.removed.contains(rig.id(first.request, first.root)) }
        XCTAssertTrue(gone, "adopted again: absent from the reading, so removed")
        XCTAssertFalse(rig.notifier.raised.contains(first.request))
        XCTAssertTrue(rig.centre.added.isEmpty, "the start set raised nothing: \(other.request)")
    }

    func testARequestRefusedAfterAResetWaitsAgainWithANotification() async {
        await rig.open()
        let root = rig.deck.prompt("deploy", in: one, at: 600)
        rig.deck.start(root, in: one, at: 601)
        let ref = rig.deck.request(rig.bash("npm run deploy"), root: root, in: one, at: 602)
        let asked = rig.deck.drain()
        rig.conversation.apply(.delivered(asked))
        await rig.until { rig.centre.added.count == 1 }
        let reply = rig.deck.send(10, in: one, from: rig.deck.alice, ["thread": root.hex, "answer": ["type": "permission", "allow": true]], at: 700, to: rig.deck.bot, re: ref)
        let replied = rig.deck.drain()
        rig.conversation.apply(.delivered(replied))
        await rig.until { rig.notifier.settling[ref] == .replied }
        // The bot refuses the reply, and the connection restarts: its start set already holds the request open again.
        rig.deck.send(5, in: one, from: rig.deck.bot, ["thread": root.hex, "markdown": "Not here."], at: 710, re: reply)
        let refused = rig.deck.drain()
        rig.conversation.apply(.reset)
        rig.conversation.apply(.delivered(asked + replied + refused))
        rig.load()
        let again = await rig.until { rig.centre.added.count == 2 }
        XCTAssertTrue(again, "the opening pass settles and passes `again`: the request waits again with a notification")
        XCTAssertEqual(rig.notifier.raised, [ref])
        XCTAssertNil(rig.notifier.settling[ref])
    }

    // MARK: leaving the paired screen

    func testLeavingThePairedScreenRemovesTheRequestNotificationsAndForgetsThem() async {
        // A request notification macOS shows that the notifier did not adopt (it came after the start set), and a Work done, which stays.
        let two = Data(repeating: 0x22, count: 32)
        let stale = rig.waiting(at: 10, in: two)
        let done = DeliveredNotification(id: "done/\(NotifierRig.hex(one))/x/1", info: ["channel": NotifierRig.hex(one), "thread": "x"])
        await rig.open()
        let live = rig.waiting(at: 600)
        await rig.until { rig.centre.added.count == 1 }
        rig.centre.shown = [DeliveredNotification(id: rig.id(stale.request, stale.root, in: two), info: rig.info(stale.request, stale.root, in: two)), done]
        rig.notifier.isPaired = { false }
        rig.notifier.pass()
        XCTAssertEqual(rig.centre.removed, [rig.id(live.request, live.root)], "the raised one goes at once, pending ones too (`remove` takes both)")
        XCTAssertTrue(rig.notifier.raised.isEmpty)
        XCTAssertTrue(rig.notifier.settling.isEmpty)
        await rig.until { rig.centre.removed.count == 2 }
        XCTAssertEqual(rig.centre.removed.last, rig.id(stale.request, stale.root, in: two), "a delivered request notification the notifier did not hold goes too")
        XCTAssertFalse(rig.centre.removed.contains(done.id), "a Work done states a past fact and has no command: it stays, as adoption leaves it")
    }

    func testLeavingThePairedScreenForgetsTheRequestsWaitingForTheBot() async {
        await rig.open()
        let (root, ref) = rig.waiting(at: 600)
        await rig.until { rig.centre.added.count == 1 }
        rig.notifier.receive(.primary, info: rig.info(ref, root))
        XCTAssertEqual(rig.notifier.settling[ref], .pressed)
        rig.notifier.isPaired = { false }
        rig.notifier.pass()
        XCTAssertTrue(rig.notifier.settling.isEmpty)
    }

    func testAnAddInFlightWhenThePairedScreenIsLeftIsRemovedOnceItReturns() async {
        await rig.open()
        rig.centre.duringAdd = { [rig] in
            rig.notifier.isPaired = { false }
            rig.notifier.pass()
        }
        let (root, ref) = rig.waiting(at: 600)
        let name = rig.id(ref, root)
        await rig.until { rig.centre.added.contains { $0.id == name } && rig.centre.removed.contains(name) }
        XCTAssertTrue(rig.centre.visible.isEmpty, "the notification added after the leave is removed: \(rig.centre.removed)")
        XCTAssertTrue(rig.notifier.raised.isEmpty)
    }

    // MARK: the Waiting for you setting

    func testARequestThatWaitsAgainWhileWaitingForYouIsOffIsNotRaisedWhenItComesBack() async {
        await rig.open()
        let (root, ref) = rig.waiting(at: 600)
        await rig.until { rig.centre.added.count == 1 }
        let reply = rig.deck.send(10, in: one, from: rig.deck.alice, ["thread": root.hex, "answer": ["type": "permission", "allow": true]], at: 700, to: rig.deck.bot, re: ref)
        rig.feed()
        await rig.until { rig.notifier.settling[ref] == .replied }
        rig.defaults.set(false, forKey: NotificationSetting.waiting.storageKey)
        rig.deck.send(5, in: one, from: rig.deck.bot, ["thread": root.hex, "markdown": "Not here."], at: 710, re: reply)
        rig.feed()
        await rig.until { rig.notifier.settling[ref] == nil }
        XCTAssertNil(rig.notifier.settling[ref], "the refused request waits again with the setting off: nothing is left to raise late")
        rig.defaults.set(true, forKey: NotificationSetting.waiting.storageKey)
        let name = await rig.sentinel(at: 900)
        XCTAssertEqual(rig.centre.added.map(\.id), [rig.id(ref, root), name])
    }

    // MARK: the hex of a click

    func testANonAsciiChannelInAClickIsRefusedAndDoesNotTrap() {
        XCTAssertNil(SessionNotifier.place(of: ["channel": "00\u{00E9}", "thread": "t"]), "four bytes, three characters")
        XCTAssertNil(SessionNotifier.place(of: ["channel": "\u{00E9}\u{00E9}", "thread": "t"]))
        XCTAssertNil(SessionNotifier.place(of: ["channel": "0g", "thread": "t"]))
        XCTAssertEqual(SessionNotifier.place(of: ["channel": "0aFf", "thread": "t"])?.channel, Data([0x0a, 0xff]))
    }

    // MARK: adoption

    func testAdoptionKeepsAnOpenRequestsNotificationAndRemovesAnAnsweredOneAndLeavesWorkDone() async {
        let open = rig.waiting(at: 0)
        let answered = rig.waiting(at: 10)
        rig.deck.send(11, in: one, from: rig.deck.bot, ["thread": answered.root.hex, "withdrawn": true], at: 20, re: answered.request)
        rig.feed()
        let done = DeliveredNotification(id: "done/\(NotifierRig.hex(one))/x/1", info: ["channel": NotifierRig.hex(one), "thread": "x"])
        let foreign = DeliveredNotification(id: "other/2", info: ["channel": "99", "thread": "t", "request": answered.request.hex])
        rig.centre.shown = [DeliveredNotification(id: rig.id(open.request, open.root), info: rig.info(open.request, open.root)),
                            DeliveredNotification(id: rig.id(answered.request, answered.root), info: rig.info(answered.request, answered.root)), done, foreign]
        await rig.open()
        await rig.until { rig.centre.removed.count == 2 }
        XCTAssertEqual(Set(rig.centre.removed), [rig.id(answered.request, answered.root), "other/2"], "an answered request's and one of another pairing's are removed; a Work done stays")
        XCTAssertEqual(rig.notifier.raised, [open.request])
        // `gone` covers the adopted one later.
        rig.deck.send(11, in: one, from: rig.deck.bot, ["thread": open.root.hex, "withdrawn": true], at: 30, re: open.request)
        rig.feed()
        await rig.until { rig.centre.removed.contains(rig.id(open.request, open.root)) }
        XCTAssertTrue(rig.notifier.raised.isEmpty)
    }

    // MARK: what a notification says

    func testAPermissionRequestsNotificationHasItsSessionChipBotChannelCommandAndButtons() async {
        await rig.open()
        let (root, request) = rig.waiting(at: 600)
        await rig.until { !rig.centre.added.isEmpty }
        let note = rig.centre.added.first
        XCTAssertEqual(note?.title, "deploy", "the session's title")
        XCTAssertEqual(note?.subtitle, "Needs approval \u{00B7} 03030303 \u{00B7} #11111111")
        XCTAssertEqual(note?.body, "Bash npm run deploy")
        XCTAssertEqual(note?.category, "permission")
        XCTAssertEqual(note?.group, "\(NotifierRig.hex(one))/\(root.hex)")
        XCTAssertEqual(note?.info, rig.info(request, root), "the three that a press needs: channel, thread, request")
        XCTAssertEqual(note?.id, "\(NotifierRig.hex(one))/\(root.hex)/\(request.hex)")
    }

    func testAShellCommandAndAHeldReplyHaveTheirOwnCategoryAndAQuestionHasNone() async throws {
        await rig.open()
        rig.waiting(["type": "shell", "command": "make test", "folder": "/work"], at: 600)
        rig.waiting(["type": "question", "questions": [["header": "Pick", "text": "Which?", "multiSelect": false, "options": [["label": "A"]]]]], at: 700)
        // The session at work in the same folder, which the held reply names by its thread.
        let busy = rig.deck.prompt("build the app", in: one, at: 750)
        rig.deck.start(busy, in: one, at: 751)
        rig.waiting(["type": "hold", "other": ["channel": NotifierRig.hex(one), "thread": busy.hex], "link": "thread `\(busy.hex)`"], at: 800)
        await rig.until { rig.centre.added.count == 3 }
        XCTAssertEqual(rig.centre.added.map(\.category), ["shell", nil, "hold"])
        XCTAssertEqual(rig.centre.added.map(\.subtitle), ["Needs approval", "Asked you", "Asks to send"].map { $0 + " \u{00B7} 03030303 \u{00B7} #11111111" })
        XCTAssertEqual(rig.centre.added.last?.body, "Another session is working in this folder: build the app", "the busy session by its title, not the relay's thread id")
        XCTAssertEqual(rig.centre.added.first?.body, "make test")
        let held = try XCTUnwrap(rig.conversation.reading.channels[one]?.threads.values.first { thread in
            thread.items.contains { if case .message(let m) = $0, case .hold? = m.ownerRequest { true } else { false } }
        })
        let request = try XCTUnwrap(held.items.lazy.compactMap { item -> Message? in if case .message(let m) = item, case .hold? = m.ownerRequest { m } else { nil } }.first)
        XCTAssertEqual(rig.composers.composer(channel: one, thread: held.key).card(for: request).busy, "Another session is working in this folder: build the app", "the card names it as the notification does")
        XCTAssertEqual(Naming.busy(nil, in: rig.conversation.reading), "Another session is working in this folder.", "an `other` this Mac cannot read")
        XCTAssertEqual(Naming.busy(BusyThread(channel: one, key: "abcd"), in: rig.conversation.reading), "Another session is working in this folder.", "a thread this Mac does not hold")
    }

    func testASessionWithNoTitleIsHeadedByItsBotAndChannelOnce() async {
        await rig.open()
        let root = rig.deck.prompt("", in: one, at: 600)
        rig.deck.start(root, in: one, at: 601)
        rig.deck.request(rig.bash("npm run deploy"), root: root, in: one, at: 602)
        rig.feed()
        await rig.until { !rig.centre.added.isEmpty }
        XCTAssertEqual(rig.centre.added.first?.title, "03030303 \u{00B7} #11111111")
        XCTAssertEqual(rig.centre.added.first?.subtitle, "Needs approval", "the bot and the channel are the title: not written again under it")
    }

    func testWorkDoneNamesTheSessionAndHowLongTheTurnTook() async {
        let root = rig.deck.prompt("fix the login", in: one, at: 0)
        rig.deck.start(root, in: one, at: 1)
        rig.feed()
        await rig.open()
        rig.deck.answer(root, root: root, in: one, at: 30)
        rig.feed()
        await rig.until { !rig.centre.added.isEmpty }
        XCTAssertEqual(rig.centre.added.first?.title, "fix the login")
        XCTAssertEqual(rig.centre.added.first?.subtitle, "03030303 \u{00B7} #11111111")
        XCTAssertEqual(rig.centre.added.first?.body, "Done \u{00B7} 29s")
        XCTAssertNil(rig.centre.added.first?.category)
    }

    // MARK: the settings, the gate of the paired screen, the system's answer

    func testTheSettingsAreReadAtEachRaise() async {
        await rig.open()
        /// A session that starts, is seen running by a pass, then ends: the end of its work.
        func work(at seconds: Double) {
            let root = rig.deck.prompt("work", in: one, at: seconds)
            rig.deck.start(root, in: one, at: seconds + 1)
            rig.feed()
            rig.notifier.pass()
            rig.deck.answer(root, root: root, in: one, at: seconds + 50)
            rig.feed()
            rig.notifier.pass()
        }
        rig.defaults.set(false, forKey: NotificationSetting.waiting.storageKey)
        rig.waiting(at: 600)
        rig.notifier.pass()
        work(at: 700)
        await rig.until { rig.centre.added.count == 1 }
        XCTAssertEqual(rig.centre.added.map(\.body).first?.hasPrefix("Done"), true, "Waiting for you is off, Work done is on")
        rig.defaults.set(false, forKey: NotificationSetting.all.storageKey)
        rig.defaults.set(true, forKey: NotificationSetting.waiting.storageKey)
        rig.waiting(at: 800)
        rig.notifier.pass()
        work(at: 900)
        rig.defaults.set(true, forKey: NotificationSetting.all.storageKey)
        let name = await rig.sentinel(at: 1000)
        XCTAssertEqual(rig.centre.added.count, 2, "with Notifications off, neither kind is raised: \(rig.centre.added.map(\.id)) \(name)")
    }

    func testNothingIsRaisedOutsideThePairedScreen() async {
        var asked = 0
        rig.notifier.isPaired = {
            asked += 1
            return false
        }
        await rig.open()
        rig.waiting(at: 600)
        // The pass that reads the request runs here, outside the paired screen (a wait on `asked` would end at the tracking closure's own read).
        rig.notifier.pass()
        XCTAssertGreaterThan(asked, 0)
        rig.notifier.isPaired = { true }
        let name = await rig.sentinel(at: 700)
        XCTAssertEqual(rig.centre.added.map(\.id), [name], "the window does not show the conversation: the panel lists no row and the notifier raises none")
    }

    func testARefusalRaisesNothingAndIsReadByThePane() async {
        rig.centre.level = .refused
        await rig.open()
        rig.waiting(at: 600)
        await rig.until { rig.notifier.access == .refused }
        XCTAssertEqual(rig.notifier.access, .refused)
        XCTAssertTrue(rig.centre.added.isEmpty)
        XCTAssertTrue(rig.notifier.raised.isEmpty, "nothing is on screen for a `gone` to remove")
    }

    func testTheSystemIsAskedOnceAtLaunchAndAtTheFirstNeedWhenItWasOffThen() async {
        rig.centre.level = .undecided
        rig.notifier.start()
        await rig.until { rig.centre.asked == 1 }
        XCTAssertEqual(rig.centre.asked, 1, "at launch, with Notifications on")
        XCTAssertEqual(rig.centre.prepared, 1, "the categories are registered at launch")
        let off = NotifierRig()
        off.defaults.set(false, forKey: NotificationSetting.all.storageKey)
        off.centre.level = .undecided
        off.notifier.start()
        off.load()
        await off.until { off.centre.deliveredReads > 0 }
        XCTAssertEqual(off.centre.asked, 0, "Notifications No at launch: the person is not asked")
        off.defaults.set(true, forKey: NotificationSetting.all.storageKey)
        off.waiting(at: 600)
        await off.until { !off.centre.added.isEmpty }
        XCTAssertEqual(off.centre.asked, 1, "asked when the first notification is due")
    }

    // MARK: a raise and a gone in flight together

    func testARequestWithdrawnBeforeTheAddIsNotAdded() async {
        await rig.open()
        var target: (MessageRef, MessageRef)?
        rig.centre.duringAccess = { [rig] in
            if let (root, ref) = target {
                rig.deck.send(11, in: NotifierRig.one, from: rig.deck.bot, ["thread": root.hex, "withdrawn": true], at: 20, re: ref)
                rig.feed()
            }
        }
        // The hook needs the request's refs, which exist once it is fed: feed first, then arm the hook for the second `access`.
        let (root, ref) = rig.waiting(at: 600)
        target = (root, ref)
        await rig.until { rig.notifier.raised.isEmpty }
        let name = await rig.sentinel(at: 900)
        XCTAssertEqual(rig.centre.added.map(\.id), [name], "the request was withdrawn while the raise waited: nothing was added")
    }

    func testARequestWithdrawnDuringTheAddIsRemovedOnceItReturns() async {
        await rig.open()
        var target: (MessageRef, MessageRef)?
        rig.centre.duringAdd = { [rig] in
            guard let (root, ref) = target else { return }
            rig.deck.send(11, in: NotifierRig.one, from: rig.deck.bot, ["thread": root.hex, "withdrawn": true], at: 20, re: ref)
            rig.feed()
        }
        let (root, ref) = rig.waiting(at: 600)
        target = (root, ref)
        let name = rig.id(ref, root)
        await rig.until { rig.centre.removed.contains(name) && rig.centre.added.contains { $0.id == name } }
        XCTAssertTrue(rig.centre.added.contains { $0.id == name }, "the add landed")
        XCTAssertTrue(rig.centre.removed.contains(name), "and the status read after it removed it")
        XCTAssertTrue(rig.centre.visible.isEmpty, "the add landed after the gone's remove: the notification would stand with no one to remove it")
        XCTAssertTrue(rig.notifier.raised.isEmpty)
    }

    func testARequestAnsweredOnAnotherDeviceIsRemoved() async {
        await rig.open()
        let (root, ref) = rig.waiting(at: 600)
        let name = rig.id(ref, root)
        await rig.until { rig.centre.added.contains { $0.id == name } }
        rig.deck.send(11, in: one, from: rig.deck.bot, ["thread": root.hex, "answered": true], at: 700, re: ref)
        rig.feed()
        await rig.until { rig.centre.removed.contains(name) }
        XCTAssertEqual(rig.centre.removed, [name])
        XCTAssertTrue(rig.notifier.raised.isEmpty)
        XCTAssertTrue(rig.notifier.settling.isEmpty, "answered by the bot: nothing left to settle")
    }

    // MARK: settling

    func testAReplyTheBotRefusedRaisesTheRequestAgain() async {
        await rig.open()
        let (root, ref) = rig.waiting(at: 600)
        let name = rig.id(ref, root)
        await rig.until { rig.centre.added.count == 1 }
        // The owner answered in the thread: replied, so the notification goes.
        let reply = rig.deck.send(10, in: one, from: rig.deck.alice, ["thread": root.hex, "answer": ["type": "permission", "allow": true]], at: 700, to: rig.deck.bot, re: ref)
        rig.feed()
        await rig.until { rig.centre.removed.contains(name) }
        XCTAssertEqual(rig.notifier.settling[ref], .replied)
        // The bot refuses it: the request waits again.
        rig.deck.send(5, in: one, from: rig.deck.bot, ["thread": root.hex, "markdown": "Not here."], at: 710, re: reply)
        rig.feed()
        await rig.until { rig.centre.added.count == 2 }
        XCTAssertEqual(rig.centre.added.map(\.id), [name, name])
        XCTAssertNil(rig.notifier.settling[ref], "raised again: no longer settling")
        XCTAssertEqual(rig.notifier.raised, [ref])
    }

    func testAReplyTheBotTookLeavesSettling() async {
        await rig.open()
        let (root, ref) = rig.waiting(at: 600)
        await rig.until { rig.centre.added.count == 1 }
        let reply = rig.deck.send(10, in: one, from: rig.deck.alice, ["thread": root.hex, "answer": ["type": "permission", "allow": true]], at: 700, to: rig.deck.bot, re: ref)
        rig.feed()
        await rig.until { rig.notifier.settling[ref] == .replied }
        rig.deck.send(5, in: one, from: rig.deck.bot, ["thread": root.hex, "markdown": ""], at: 710, re: reply)
        rig.feed()
        await rig.until { rig.notifier.settling.isEmpty }
        XCTAssertTrue(rig.notifier.settling.isEmpty, ".answered takes the ref out")
        XCTAssertEqual(rig.centre.added.count, 1)
    }

    // MARK: a click or a press

    func testAClickOnTheBodyBringsTheWindowForwardAndOpensTheThread() async {
        await rig.open()
        let (root, ref) = rig.waiting(at: 600)
        rig.notifier.receive(.open, info: rig.info(ref, root))
        XCTAssertEqual(rig.shows, 1)
        XCTAssertEqual(rig.navigation.pending, Navigation.Opening(place: ThreadPlace(channel: one, key: root.hex)))
        XCTAssertTrue(rig.sent.isEmpty)
    }

    func testAllowAnswersThroughTheCardAndTheRequestWaitsForTheBot() async {
        await rig.open()
        let (root, ref) = rig.waiting(at: 600)
        await rig.until { rig.centre.added.count == 1 }
        rig.notifier.receive(.primary, info: rig.info(ref, root))
        await rig.until { !rig.sent.isEmpty }
        XCTAssertEqual(rig.sent.count, 1)
        XCTAssertEqual(rig.sent.first?.kind, 10)
        XCTAssertEqual(rig.sent.first?.re, MessageReference(device: ref.device, name: ref.name))
        XCTAssertTrue(rig.sent.first?.content.contains("\"allow\":true") == true, rig.sent.first?.content ?? "")
        XCTAssertNil(rig.navigation.pending, "an answer opens nothing")
        XCTAssertEqual(rig.shows, 0)
        XCTAssertEqual(rig.notifier.settling[ref], .pressed)
        XCTAssertFalse(rig.notifier.raised.contains(ref), "macOS dismissed it")
    }

    func testDenyAnswersNo() async {
        await rig.open()
        let (root, ref) = rig.waiting(at: 600)
        await rig.until { rig.centre.added.count == 1 }
        rig.notifier.receive(.secondary, info: rig.info(ref, root))
        await rig.until { !rig.sent.isEmpty }
        XCTAssertTrue(rig.sent.first?.content.contains("\"allow\":false") == true, rig.sent.first?.content ?? "")
    }

    func testRunAndDontRunAnswerAShellCommand() async {
        await rig.open()
        let (root, ref) = rig.waiting(["type": "shell", "command": "make test", "folder": "/work"], at: 600)
        await rig.until { rig.centre.added.count == 1 }
        rig.notifier.receive(.secondary, info: rig.info(ref, root))
        await rig.until { !rig.sent.isEmpty }
        XCTAssertTrue(rig.sent.first?.content.contains("\"run\":false") == true, rig.sent.first?.content ?? "")
    }

    func testAPressOnARequestAnsweredMeanwhileSendsNothingAndOpensTheThread() async {
        await rig.open()
        let (root, ref) = rig.waiting(at: 600)
        await rig.until { rig.centre.added.count == 1 }
        rig.deck.send(11, in: one, from: rig.deck.bot, ["thread": root.hex, "answered": true], at: 700, re: ref)
        rig.feed()
        rig.notifier.receive(.primary, info: rig.info(ref, root))
        XCTAssertTrue(rig.sent.isEmpty, "the card's guards: the request is no longer open")
        XCTAssertEqual(rig.navigation.pending?.place, ThreadPlace(channel: one, key: root.hex))
        XCTAssertEqual(rig.shows, 1)
    }

    func testAPressOnARequestTheReadingDoesNotHoldSendsNothingAndOpensTheThread() async {
        // Pardner launched by the press: the reading is empty.
        let ref = MessageRef(device: rig.deck.bot, name: Data(repeating: 9, count: 16))
        rig.notifier.receive(.primary, info: ["channel": NotifierRig.hex(one), "thread": "abcd", "request": ref.hex])
        XCTAssertTrue(rig.sent.isEmpty)
        XCTAssertEqual(rig.navigation.pending?.place, ThreadPlace(channel: one, key: "abcd"))
        XCTAssertTrue(rig.notifier.settling.isEmpty)
    }

    func testAPressOutsideThePairedScreenSendsNothingAndOpensTheThread() async {
        await rig.open()
        let (root, ref) = rig.waiting(at: 600)
        await rig.until { rig.centre.added.count == 1 }
        rig.notifier.isPaired = { false }
        rig.notifier.receive(.primary, info: rig.info(ref, root))
        XCTAssertTrue(rig.sent.isEmpty)
        XCTAssertEqual(rig.navigation.pending?.place, ThreadPlace(channel: one, key: root.hex))
    }

    func testAnAnswerThatCouldNotBeSentRaisesTheRequestAgain() async {
        await rig.open()
        rig.outcome = .refused("not-ready")
        let (root, ref) = rig.waiting(at: 600)
        await rig.until { rig.centre.added.count == 1 }
        rig.notifier.receive(.primary, info: rig.info(ref, root))
        let again = await rig.until { rig.centre.added.count == 2 }
        XCTAssertTrue(again, "the composer's reply state turned notSent: the closure reads it for a ref in settling")
        XCTAssertEqual(rig.notifier.raised, [ref])
        XCTAssertNil(rig.notifier.settling[ref])
    }

    func testAnAnswerStillOnItsWayDoesNotRaiseTheRequestAgain() async {
        await rig.open()
        // The send never ends within the test: the request stays open and the reply is sending.
        let (root, ref) = rig.waiting(at: 600)
        await rig.until { rig.centre.added.count == 1 }
        rig.notifier.receive(.primary, info: rig.info(ref, root))
        let name = await rig.sentinel(at: 900)
        XCTAssertEqual(rig.centre.added.map(\.id), [rig.id(ref, root), name], "the pass run after the press found the reply sending, not failed")
        XCTAssertEqual(rig.notifier.settling[ref], .pressed)
    }
}

/// The notification centre's side: the categories, the delegate's words (menu bar item design 4.4 and 7).
@MainActor
final class SystemNotificationsTests: XCTestCase {
    func testEveryNotificationIsShownAlsoForTheThreadInView() {
        XCTAssertEqual(NotificationResponder.presentation, [.banner, .list, .sound], "D13")
    }

    func testAClickAndTheTwoButtonsAreRepliesAndADismissalIsNone() {
        XCTAssertEqual(NotificationResponder.reply(for: "com.apple.UNNotificationDefaultActionIdentifier"), .open)
        XCTAssertEqual(NotificationResponder.reply(for: NotificationCategories.primary), .primary)
        XCTAssertEqual(NotificationResponder.reply(for: NotificationCategories.secondary), .secondary)
        XCTAssertNil(NotificationResponder.reply(for: "com.apple.UNNotificationDismissActionIdentifier"))
    }

    func testTheCategoriesHoldTheCardsOwnWordsAndNeedTheMacUnlocked() throws {
        let rig = NotifierRig()
        let permission = rig.waiting(at: 0), shell = rig.waiting(["type": "shell", "command": "make", "folder": "/w"], at: 10)
        let hold = rig.waiting(["type": "hold", "link": "https://example.com"], at: 20)
        func controls(_ ref: (root: MessageRef, request: MessageRef)) throws -> (primary: String, secondary: String) {
            let thread = try XCTUnwrap(rig.conversation.reading.channels[NotifierRig.one]?.threads[ref.root.hex])
            let request = try XCTUnwrap(thread.items.compactMap { item -> Message? in if case .message(let m) = item, m.ref == ref.request { m } else { nil } }.first)
            let card = rig.composers.composer(channel: NotifierRig.one, thread: ref.root.hex).card(for: request)
            let shown = try XCTUnwrap(card.controls)
            return (shown.primary.title, try XCTUnwrap(shown.secondary).title)
        }
        let allow = try controls(permission), run = try controls(shell), send = try controls(hold)
        XCTAssertEqual(NotificationCategories.titles[NotificationCategories.permission]?.primary, allow.primary)
        XCTAssertEqual(NotificationCategories.titles[NotificationCategories.permission]?.secondary, allow.secondary)
        XCTAssertEqual(NotificationCategories.titles[NotificationCategories.shell]?.primary, run.primary)
        XCTAssertEqual(NotificationCategories.titles[NotificationCategories.shell]?.secondary, run.secondary)
        XCTAssertEqual(NotificationCategories.titles[NotificationCategories.hold]?.primary, send.primary)
        XCTAssertEqual(NotificationCategories.titles[NotificationCategories.hold]?.secondary, send.secondary)
        let categories = NotificationCategories.all()
        XCTAssertEqual(Set(categories.map(\.identifier)), ["permission", "shell", "hold"])
        for category in categories {
            XCTAssertEqual(category.actions.map(\.identifier), ["primary", "secondary"])
            XCTAssertTrue(category.actions.allSatisfy { $0.options.contains(.authenticationRequired) }, "every button needs the unlock")
            XCTAssertEqual(category.actions.map { $0.options.contains(.destructive) }, [false, true], "the second of each is destructive")
        }
    }

    func testOnlyADenialIsRefusedAndAStyleOfNoneKeepsTheNotificationCentre() {
        XCTAssertEqual(SystemNotificationCentre.access(of: .denied), .refused)
        XCTAssertEqual(SystemNotificationCentre.access(of: .notDetermined), .undecided)
        for status: UNAuthorizationStatus in [.authorized, .provisional] { XCTAssertEqual(SystemNotificationCentre.access(of: status), .allowed) }
    }

    func testTheUserInfoKeepsTheStringsAndDropsTheRest() {
        XCTAssertEqual(NotificationResponder.info(["a": "b", "n": 1, 2: "x"]), ["a": "b"])
    }
}
