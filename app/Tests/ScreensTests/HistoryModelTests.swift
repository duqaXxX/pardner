// What asks for the pages of the channel shown and of the thread open, what the cover and the progress rows read, and what is let go on leaving
// (paged-history design 5.1 to 5.4). The link is a stand-in that answers each page as `AppLink` does: the page's messages as one batch, then its `page` effect.
// Synthetic ids and text. What no test here reaches (the spinner, the cover over the window, the real scroll) is read by hand on the dev relay; the top row is hosted
// in a window for the tests that need SwiftUI's own appearances.
import AppKit
@testable import Conversation
import Foundation
import Observation
import ProtocolHost
@testable import Relay
@testable import Screens
import SwiftUI
import XCTest

@MainActor
private final class FakeHistory: HistorySource {
    let channel = Data(repeating: 1, count: 32)
    let alice = Data(repeating: 2, count: 32)
    // Weak: a task of the model may outlive its test.
    weak var model: ConversationModel?
    /// Each key's floor: the position below which a page asks next. A channel's starts at 100.
    var floors: [HistoryModel.Key: Int] = [:]
    var asked: [HistoryModel.Key] = []
    var drops: [(channel: Data, upTo: Int, keep: [MessageReference])] = []
    var outcome = PageOutcome.asked(page: 1)
    /// The rows a page of a key delivers, and whether nothing older is left after it.
    var script: (HistoryModel.Key) -> (rows: Int, done: Bool) = { _ in (10, false) }
    /// Answers wait in `held` until the test lets them go.
    var holdBack = false
    var held: [() -> Void] = []
    /// Whether an answered page moves the floor: one the relay refused, or a restart cut, does not.
    var moves = true
    /// The bot a channel page's messages are prompts to, each one opening a session; `nil` for plain rows.
    var promptsTo: Data?
    private var pages = 0

    init(_ model: ConversationModel) { self.model = model }

    func key(_ channel: Data, _ root: MessageReference?) -> HistoryModel.Key { HistoryModel.Key(channel: channel, thread: root.map { MessageRef(device: $0.device, name: $0.name).hex }) }

    func floor(channel: Data, root: MessageReference?) async -> Int? { floors[key(channel, root)] ?? 100 }

    func drop(channel: Data, upTo: Int, keep: [MessageReference]) async { drops.append((channel, upTo, keep)) }

    func page(channel: Data, root: MessageReference?) async -> PageOutcome {
        let key = key(channel, root)
        asked.append(key)
        guard case .asked = outcome else { return outcome }
        pages += 1
        let id = pages
        let answer = { [self] in
            let (rows, done) = script(key)
            let floor = floors[key] ?? 100
            let views = key.thread == nil ? (floor - rows..<floor).map { message(at: $0, kind: promptsTo == nil ? 1 : 2, to: promptsTo) } : []
            if moves { floors[key] = floor - max(rows, 1) }
            if !views.isEmpty { model?.apply(.delivered(views)) }
            var effect: [String: HostValue] = ["do": .string("page"), "page": .number(Double(id)), "channel": .bytes(channel), "done": .bool(done)]
            if let root { effect["root"] = .object(["device": .bytes(root.device), "name": .bytes(root.name)]) }
            model?.apply(.page(.object(effect)))
        }
        if holdBack { held.append(answer) } else { answer() }
        return outcome
    }

    func release() {
        let answers = held
        held = []
        for answer in answers { answer() }
    }

    /// A message of `kind` at `position`, named by its place, as `AppLink` delivers it.
    func message(at position: Int, kind: Int = 1, from sender: Data? = nil, to: Data? = nil, re: MessageRef? = nil) -> HostValue {
        .object([
            "do": .string("message"), "position": .number(Double(position)), "channel": .bytes(channel), "sender": .bytes(sender ?? alice),
            "name": .bytes(Data(repeating: UInt8(position), count: 16)), "epoch": .bytes(Data(repeating: 9, count: 32)),
            "time": .number(1_700_000_000_000 + Double(position) * 1000), "kind": .number(Double(kind)), "to": to.map { .bytes($0) } ?? .null, "blobs": .array([]),
            "again": .bool(false), "re": re.map { .object(["device": .bytes($0.device), "name": .bytes($0.name)]) } ?? .null, "files": .array([]),
            "text": .string(kind == 1 ? #"{"text":"row \#(position)"}"# : (kind == 2 ? #"{"text":"prompt"}"# : "{}")),
        ])
    }
}

/// What a closure the model keeps (a deletion's act, an observation's change) counted. A deletion's act runs off the main actor, and two deletions run theirs
/// at once: the list is kept under a lock, or one of two appends made together is lost.
private final class Tally: @unchecked Sendable {
    private let lock = NSLock()
    private var held: [String] = []
    var order: [String] { lock.withLock { held } }
    func append(_ what: String) { lock.withLock { held.append(what) } }
}

@MainActor
final class HistoryModelTests: XCTestCase {
    private let channel = Data(repeating: 1, count: 32)
    private let bot = Data(repeating: 3, count: 32)

    private func rig(loaded: Bool = true) -> (ConversationModel, FakeHistory) {
        let model = ConversationModel()
        let source = FakeHistory(model)
        model.history.source = source
        if loaded { model.apply(.loaded) }
        return (model, source)
    }

    /// Lets the tasks the model started run until `condition` holds. The model and the stand-in run on the main actor alone, so the tasks advance by turns, not by time.
    private func until(_ what: String, _ condition: () -> Bool) async {
        for _ in 0..<5000 where !condition() { await Task.yield() }
        XCTAssertTrue(condition(), what)
    }

    /// Lets every task the model started run as far as it goes: a count that did not rise in that many turns is final.
    private func settle(_ source: FakeHistory) async {
        for _ in 0..<500 { await Task.yield() }
    }

    // MARK: 5.2, a channel

    func testNothingIsAskedBeforeTheStartIsLoadedAndTheShownChannelAsksAtLoaded() async {
        let (model, source) = rig(loaded: false)
        model.history.show(channel)
        await settle(source)
        XCTAssertTrue(source.asked.isEmpty, "the link refuses a page before `loaded`")
        model.apply(.loaded)
        await until("the first page is asked at `loaded`") { !source.asked.isEmpty }
    }

    func testOpeningAsksPagesUntilTheTimelineHoldsThirtyRows() async {
        let (model, source) = rig()
        model.history.show(channel)
        await until("three pages of ten rows") { model.reading.channels[self.channel]?.timeline.count == 30 }
        await settle(source)
        XCTAssertEqual(source.asked.count, 3, "a fourth page is not asked once the timeline holds 30 rows")
        XCTAssertFalse(model.history.isAsking(.init(channel: channel)))
        XCTAssertFalse(model.history.holdsFirst(.init(channel: channel)), "older messages are left: the channel has no end yet")
    }

    func testOpeningStopsAtTheChannelsFirstMessage() async {
        let (model, source) = rig()
        source.script = { _ in (4, true) }
        model.history.show(channel)
        await settle(source)
        XCTAssertEqual(source.asked.count, 1, "the first page held the first message")
        XCTAssertTrue(model.history.holdsFirst(.init(channel: channel)), "no progress row: nothing older is left")
        model.history.scrolledToTop(of: .init(channel: channel))
        await settle(source)
        XCTAssertEqual(source.asked.count, 1, "nothing is asked once the first message is held")
    }

    func testAGoEndsAfterFivePagesAndTheNextScrollAsksFiveMore() async {
        let (model, source) = rig()
        source.script = { _ in (1, false) }
        model.history.show(channel)
        await settle(source)
        XCTAssertEqual(source.asked.count, 5, "5 pages of one row: neither 30 rows nor the first message were reached")
        model.history.scrolledToTop(of: .init(channel: channel))
        await settle(source)
        XCTAssertEqual(source.asked.count, 10, "scrolling to the top of what is held asks the next go")
    }

    func testAScrollOnlyAsksOnceWhileAGoRuns() async {
        let (model, source) = rig()
        source.holdBack = true
        model.history.show(channel)
        await until("the first page is asked") { source.asked.count == 1 }
        model.history.scrolledToTop(of: .init(channel: channel))
        model.history.scrolledToTop(of: .init(channel: channel))
        await settle(source)
        XCTAssertEqual(source.asked.count, 1, "a page unanswered is waited for, never asked twice")
    }

    func testTheProgressRowShowsWhileAPageIsUnansweredAndGoesWithItsAnswer() async {
        let (model, source) = rig()
        source.holdBack = true
        model.history.show(channel)
        await until("a page is asked") { source.asked.count == 1 }
        XCTAssertTrue(model.history.isAsking(.init(channel: channel)))
        source.script = { _ in (10, true) }
        source.release()
        await until("the row goes with the answer") { !model.history.isAsking(.init(channel: self.channel)) }
        XCTAssertTrue(model.history.holdsFirst(.init(channel: channel)))
    }

    func testAPageTheLinkRefusesEndsTheGoAndShowsNoRowForever() async {
        for refusal in [PageOutcome.refused("not-ready"), .refused("busy"), .refused("bad-input"), .ended] {
            let (model, source) = rig()
            source.outcome = refusal
            model.history.show(channel)
            await settle(source)
            XCTAssertEqual(source.asked.count, 1, "\(refusal): one ask, no loop")
            XCTAssertFalse(model.history.isAsking(.init(channel: channel)), "\(refusal): the row goes")
            XCTAssertTrue(source.held.isEmpty)
        }
    }

    func testAPageThatMovesNoFloorIsNotAskedAgain() async {
        // A page the relay refused, or one a restart cut, ends `done: false` with the floor where it was: the next ask would be the same.
        let (model, source) = rig()
        source.moves = false
        source.script = { _ in (0, false) }
        model.history.show(channel)
        await settle(source)
        XCTAssertEqual(source.asked.count, 1)
    }

    func testLeavingTheChannelBeforeTheGoEndsStopsTheGo() async {
        let (model, source) = rig()
        source.script = { _ in (1, false) }
        source.holdBack = true
        model.history.show(channel)
        await until("a page is asked") { source.asked.count == 1 }
        model.history.show(Data(repeating: 9, count: 32))
        source.holdBack = false
        source.release()
        await settle(source)
        XCTAssertEqual(source.asked.filter { $0.channel == channel }.count, 1, "the rest of the go is not asked for a channel no longer shown")
    }

    // MARK: 5.1, the cover

    func testTheCoverGoesWhenTheFirstPageIsAnswered() async {
        let (model, source) = rig(loaded: false)
        model.apply(.delivered([source.message(at: 99)]))
        model.history.show(channel)
        XCTAssertFalse(model.history.startEnded, "nothing is read")
        model.apply(.loaded)
        XCTAssertFalse(model.history.startEnded, "the start set is read, and the channel shown has a page to ask")
        source.holdBack = true
        await until("the page is asked") { source.asked.count == 1 }
        XCTAssertFalse(model.history.startEnded, "a page asked is not an answer")
        source.release()
        await until("the cover may go") { model.history.startEnded }
    }

    func testTheCoverGoesAtLoadedWhenThereIsNoChannelToShow() {
        let (model, _) = rig(loaded: false)
        model.history.show(nil)
        XCTAssertFalse(model.history.startEnded)
        model.apply(.loaded)
        XCTAssertTrue(model.history.startEnded)
    }

    func testTheCoverGoesWhenNoReadWillEnd() {
        for ending in ["refused", "put-back", "fault"] {
            let (model, _) = rig(loaded: false)
            model.apply(.delivered([.object(["do": .string(ending)])]))
            XCTAssertTrue(model.history.startEnded, ending)
        }
        let (model, _) = rig(loaded: false)
        model.apply(.unreached)
        XCTAssertTrue(model.history.startEnded, "the first connection failed")
    }

    func testTheCoverWaitsForAChannelNotYetShownAtLoaded() {
        let (model, source) = rig(loaded: false)
        model.apply(.delivered([source.message(at: 99)]))
        model.apply(.loaded)
        XCTAssertFalse(model.history.startEnded, "a channel is held and the window has not chosen it yet: it asks its page first")
    }

    func testAFirstPageTheLinkRefusedStillEndsTheCover() async {
        let (model, source) = rig(loaded: false)
        model.apply(.delivered([source.message(at: 99)]))
        model.apply(.loaded)
        source.outcome = .refused("bad-input")
        model.history.show(channel)
        await until("the cover may go") { model.history.startEnded }
    }

    // MARK: 5.5, a relay restart

    func testARestartCutsAPageAndTheFirstPageIsAskedAgainAtLoaded() async {
        let (model, source) = rig()
        source.holdBack = true
        model.history.show(channel)
        await until("a page is asked") { source.asked.count == 1 }
        // The link tells the page ended with no floor moved, then the restart: loaded is off until the start set is answered again.
        model.apply(.delivered([.object(["do": .string("incarnation"), "changed": .bool(true)])]))
        XCTAssertFalse(model.history.loaded)
        source.held = []
        source.holdBack = false
        model.apply(.page(.object(["do": .string("page"), "page": .number(1), "channel": .bytes(channel), "done": .bool(false)])))
        await settle(source)
        XCTAssertEqual(source.asked.count, 1, "nothing is asked while the link is not loaded")
        XCTAssertFalse(model.history.startEnded, "the first page was cut, not answered")
        model.apply(.loaded)
        await until("the page is asked again") { source.asked.count == 2 }
    }

    func testARestartAfterTheFirstPageAsksNothingAndRedrawsNothing() async {
        let (model, source) = rig()
        model.history.show(channel)
        await until("the channel is open") { model.history.startEnded }
        await settle(source)
        let asked = source.asked.count
        let before = model.reading
        let redraws = Tally()
        withObservationTracking { _ = model.reading } onChange: { redraws.append("changed") }
        model.apply(.delivered([.object(["do": .string("incarnation"), "changed": .bool(true), "first": .bool(false)]), .object(["do": .string("rest")])]))
        model.apply(.loaded)
        await settle(source)
        XCTAssertEqual(source.asked.count, asked, "the page was answered under the first incarnation: it is held")
        XCTAssertEqual(model.reading, before)
        XCTAssertEqual(redraws.order, [], "what the window reads was not touched: nothing is drawn again")
    }

    // MARK: 5.4, memory

    /// A prompt to the bot above the head, and (`running`) the bot's start of it: a thread the model shows running, or idle.
    private func thread(in model: ConversationModel, source: FakeHistory, running: Bool) -> MessageRef {
        model.apply(.delivered([source.message(at: 120, kind: 2, to: bot)]))
        let root = MessageRef(device: source.alice, name: Data(repeating: 120, count: 16))
        if running { model.apply(.delivered([source.message(at: 121, kind: 3, from: bot, re: root)])) }
        return root
    }

    func testLeavingAChannelDropsBelowItsLastPageSparingTheThreadsThatRunOrWait() async {
        let (model, source) = rig()
        source.script = { _ in (10, false) }
        let running = thread(in: model, source: source, running: true)
        XCTAssertEqual(model.reading.channels[channel]?.threads[running.hex]?.state, .running, "the fixture's thread runs")
        model.history.show(channel)
        await until("three pages") { source.asked.count == 3 }
        await settle(source)
        XCTAssertEqual(source.floors[.init(channel: channel)], 70)
        model.history.show(nil)
        await until("the drop") { !source.drops.isEmpty }
        XCTAssertEqual(source.drops.count, 1)
        // Its last page: the first page's floor (90), not the 70 the person scrolled to.
        XCTAssertEqual(source.drops[0].upTo, 90, "the floor moves up to the first page, whatever was scrolled to")
        XCTAssertEqual(source.drops[0].keep, [MessageReference(device: running.device, name: running.name)], "the thread the model shows running stays")
    }

    func testAnIdleThreadIsNotKept() async {
        let (model, source) = rig()
        let idle = thread(in: model, source: source, running: false)
        XCTAssertEqual(model.reading.channels[channel]?.threads[idle.hex]?.state, .idle)
        source.script = { _ in (10, true) }
        model.history.show(channel)
        await settle(source)
        model.history.show(nil)
        await until("the drop") { !source.drops.isEmpty }
        XCTAssertEqual(source.drops[0].keep, [])
    }

    func testTheDropWaitsForAPageInFlightAndNothingIsDroppedWhenNoPageWasAnswered() async {
        let (model, source) = rig()
        source.script = { _ in (10, true) }
        source.outcome = .refused("bad-input")
        model.history.show(channel)
        await settle(source)
        model.history.show(nil)
        await settle(source)
        XCTAssertTrue(source.drops.isEmpty, "no page was answered: nothing below a last page")

        let (second, other) = rig()
        other.script = { _ in (40, false) }
        second.history.show(channel)
        await until("a page is answered") { second.history.answered.contains(self.channel) }
        await settle(other)
        other.holdBack = true
        second.history.scrolledToTop(of: .init(channel: channel))
        await until("a page waits") { !other.held.isEmpty }
        second.history.show(nil)
        await settle(other)
        XCTAssertTrue(other.drops.isEmpty, "a drop asked while a page is in flight is the screens' to avoid")
        other.holdBack = false
        other.release()
        await until("the drop runs once the page is answered") { !other.drops.isEmpty }
    }

    func testOpeningAChannelAgainAsksItsPagesAgain() async {
        let (model, source) = rig()
        source.script = { _ in (30, false) }
        model.history.show(channel)
        await until("the first page") { source.asked.count == 1 }
        await settle(source)
        model.history.show(nil)
        await until("the drop") { !source.drops.isEmpty }
        model.history.show(channel)
        await until("asked again") { source.asked.count == 2 }
        XCTAssertFalse(model.history.holdsFirst(.init(channel: channel)))
    }

    func testTheDropClearsTheFirstMessageFlagOfWhatLiesBelowTheNewFloor() async {
        let (model, source) = rig()
        source.script = { _ in (10, true) }
        model.history.show(channel)
        await settle(source)
        XCTAssertTrue(model.history.holdsFirst(.init(channel: channel)))
        source.floors[.init(channel: channel)] = 50 // scrolled further up than the first page: leaving drops up to 90
        model.history.show(nil)
        await until("the drop") { !source.drops.isEmpty }
        await until("the flag goes") { !model.history.holdsFirst(.init(channel: self.channel)) }
    }

    func testADroppedEventTakesTheMessagesOutOfTheModel() {
        let (model, source) = rig()
        model.apply(.delivered([source.message(at: 10), source.message(at: 11)]))
        let gone = MessageRef(device: source.alice, name: Data(repeating: 10, count: 16))
        model.apply(.dropped(.object(["channel": .bytes(channel), "gone": .array([.object(["device": .bytes(gone.device), "name": .bytes(gone.name)])])])))
        XCTAssertEqual(model.reading.channels[channel]?.messages.map(\.position), [11])
    }

    /// U4 review row 1 (Swift side): the model takes out what a `dropped` effect names and nothing else, so the root the link keeps under its held members keeps its row.
    /// The package's drop no longer names such a root (`test/protocol/app-link-paged.test.ts`); this one holds that the screens do not remove it on their own.
    func testARootTheDropDoesNotNameKeepsItsRowUnderItsHeldMembers() {
        let (model, source) = rig()
        let root = MessageRef(device: source.alice, name: Data(repeating: 10, count: 16))
        var member = source.message(at: 200)
        if case .object(var o) = member { o["thread"] = .object(["device": .bytes(root.device), "name": .bytes(root.name)]); member = .object(o) }
        model.apply(.delivered([source.message(at: 10), source.message(at: 150), member]))
        XCTAssertEqual(model.reading.channels[channel]?.timeline, [10, 150])
        let other = MessageRef(device: source.alice, name: Data(repeating: 150, count: 16))
        model.apply(.dropped(.object(["channel": .bytes(channel), "gone": .array([.object(["device": .bytes(other.device), "name": .bytes(other.name)])])])))
        XCTAssertEqual(model.reading.channels[channel]?.timeline, [10], "the row of the thread whose member is held stays; the unnamed row goes")
    }

    // MARK: 5.3, a thread

    func testOpeningAThreadAsksItsFirstPageAndScrollingAsksTheNext() async {
        let (model, source) = rig()
        source.script = { _ in (10, true) }
        model.history.show(channel)
        await settle(source)
        let root = MessageRef(device: source.alice, name: Data(repeating: 50, count: 16))
        let key = HistoryModel.Key(channel: channel, thread: root.hex)
        source.script = { _ in (10, false) }
        model.history.open(thread: root.hex)
        await until("the first page of the thread") { source.asked.contains(key) }
        XCTAssertEqual(source.asked.filter { $0 == key }.count, 1)
        await settle(source)
        model.history.scrolledToTop(of: key)
        await until("the next page") { source.asked.filter { $0 == key }.count == 2 }
        source.script = { _ in (10, true) }
        model.history.scrolledToTop(of: key)
        await until("the last page") { source.asked.filter { $0 == key }.count == 3 }
        await settle(source)
        XCTAssertTrue(model.history.holdsFirst(key), "no progress row once the thread's first message is held")
        model.history.scrolledToTop(of: key)
        await settle(source)
        XCTAssertEqual(source.asked.filter { $0 == key }.count, 3)
    }

    func testClosingAThreadDropsItsPagesBelowTheChannelsFloorAndSparesWhatRunsOrWaits() async {
        let (model, source) = rig()
        source.script = { _ in (10, true) }
        let running = thread(in: model, source: source, running: true)
        model.history.show(channel)
        await settle(source)
        model.history.open(thread: running.hex)
        await settle(source)
        XCTAssertTrue(source.drops.isEmpty)
        XCTAssertTrue(model.history.holdsFirst(.init(channel: channel, thread: running.hex)))
        model.history.open(thread: nil)
        await until("the drop") { !source.drops.isEmpty }
        XCTAssertEqual(source.drops[0].upTo, 90, "the channel's own floor: only what lies below it goes")
        XCTAssertEqual(source.drops[0].keep, [MessageReference(device: running.device, name: running.name)])
        XCTAssertTrue(model.history.holdsFirst(.init(channel: channel)), "the channel's floor did not move: its first message is still held")
        XCTAssertFalse(model.history.holdsFirst(.init(channel: channel, thread: running.hex)), "the thread's pages are dropped with it")
    }

    func testAThreadOpenedBeforeLoadedAsksAtLoaded() async {
        let (model, source) = rig(loaded: false)
        let root = MessageRef(device: source.alice, name: Data(repeating: 50, count: 16))
        model.history.show(channel)
        model.history.open(thread: root.hex)
        model.apply(.loaded)
        await until("the thread's page is asked") { source.asked.contains(.init(channel: self.channel, thread: root.hex)) }
    }

    // MARK: 5.3, deleting a thread

    func testDeletingAThreadLoadsItDownToItsRootFirst() async {
        let (model, source) = rig()
        let root = MessageRef(device: source.alice, name: Data(repeating: 50, count: 16))
        var pages = 0
        source.script = { _ in pages += 1; return (10, pages == 3) }
        let log = Tally()
        let deletions = DeletionModel { _, _ in log.append("deleted"); return .queued(name: Data(repeating: 1, count: 16)) }
        deletions.loadThread = { channel, root in
            let loaded = await model.history.load(thread: root, in: channel)
            log.append("loaded \(source.asked.count)")
            return loaded
        }
        deletions.confirm(.init(subject: .thread, channel: channel, targets: [root], working: false))
        await until("the deletion is sent") { log.order.count == 2 }
        XCTAssertEqual(log.order, ["loaded 3", "deleted"], "three pages of the thread, then the deletion")
    }

    func testAThreadThatCannotBeLoadedIsNotDeletedAndTheDeletionFails() async {
        let (model, source) = rig()
        source.outcome = .refused("not-ready")
        let root = MessageRef(device: source.alice, name: Data(repeating: 50, count: 16))
        let log = Tally()
        let deletions = DeletionModel { _, _ in log.append("deleted"); return .queued(name: Data(repeating: 1, count: 16)) }
        deletions.loadThread = { channel, root in await model.history.load(thread: root, in: channel) }
        deletions.confirm(.init(subject: .thread, channel: channel, targets: [root], working: false))
        await until("the failure is told") { deletions.failure != nil }
        XCTAssertEqual(deletions.failure, .later)
        XCTAssertEqual(log.order, [], "a deletion that would list only the members held is not sent")
    }

    func testDeletingAMessageOrAChannelLoadsNothing() async {
        let (model, source) = rig()
        let log = Tally()
        let deletions = DeletionModel { _, _ in log.append("deleted"); return .queued(name: Data(repeating: 1, count: 16)) }
        deletions.loadThread = { channel, root in await model.history.load(thread: root, in: channel) }
        let target = MessageRef(device: source.alice, name: Data(repeating: 50, count: 16))
        deletions.confirm(.init(subject: .message, channel: channel, targets: [target], working: false))
        deletions.confirm(.init(subject: .channel, channel: channel, targets: [], working: false))
        await until("both are sent") { log.order.count == 2 }
        XCTAssertTrue(source.asked.isEmpty)
    }

    // MARK: the model's events

    func testAResetStartsFromNothing() async {
        let (model, source) = rig()
        model.history.show(channel)
        await settle(source)
        model.apply(.reset)
        XCTAssertFalse(model.history.loaded)
        XCTAssertTrue(model.history.answered.isEmpty)
        XCTAssertTrue(model.history.done.isEmpty)
        XCTAssertTrue(model.history.asking.isEmpty)
    }

    func testAResetEndsAPageAWaiterIsStillWaitingFor() async {
        let (model, source) = rig()
        source.holdBack = true
        let root = MessageRef(device: source.alice, name: Data(repeating: 50, count: 16))
        let loading = Task { await model.history.load(thread: root, in: channel) }
        await until("the page is asked") { source.asked.count == 1 }
        model.apply(.reset)
        let loaded = await loading.value
        XCTAssertFalse(loaded, "a connection that went away answers no page")
    }

    // MARK: a drop held back, a connection that ends, a first page answered late

    /// The person leaves a channel while its go runs and comes back before the go ends: the drop the leaving deferred is taken back.
    func testADropDeferredByAGoDoesNotRunOnceTheChannelIsShownAgain() async {
        let (model, source) = rig()
        source.script = { _ in (10, false) }
        source.holdBack = true
        model.history.show(channel)
        await until("page 1") { source.asked.count == 1 }
        source.release()
        await until("page 2 asked: the home is set") { source.asked.count == 2 }
        model.history.show(Data(repeating: 9, count: 32)) // a peek at another channel
        model.history.show(channel) // and back, while page 2 is on its way
        source.holdBack = false
        source.release()
        await settle(source)
        XCTAssertTrue(source.drops.filter { $0.channel == channel }.isEmpty,
                      "the channel is on screen again, yet a drop below its first page ran: \(source.drops.map(\.upTo))")
    }

    /// A thread closed while a go runs defers the channel's drop; it runs once the go ends, with the next thread open in the panel, and keeps that one.
    func testTheThreadOpenInThePanelIsKeptByADeferredDrop() async {
        let (model, source) = rig()
        source.script = { _ in (10, false) }
        source.holdBack = true
        model.history.show(channel)
        await until("page 1 of the channel") { source.asked.count == 1 }
        let first = MessageRef(device: source.alice, name: Data(repeating: 50, count: 16))
        let second = MessageRef(device: source.alice, name: Data(repeating: 51, count: 16))
        model.history.open(thread: first.hex)
        await until("the first thread's page") { source.asked.contains(.init(channel: channel, thread: first.hex)) }
        model.history.open(thread: second.hex) // the person clicks another thread: the first closes
        await until("the second thread's page") { source.asked.contains(.init(channel: channel, thread: second.hex)) }
        source.holdBack = false
        source.release()
        await settle(source)
        XCTAssertFalse(source.drops.isEmpty, "the deferred drop ran")
        let b = MessageReference(device: second.device, name: second.name)
        XCTAssertTrue(source.drops.allSatisfy { $0.keep.contains(b) },
                      "the thread open in the panel is not in keep: its pages below the channel's floor are dropped while it is shown")
    }

    /// A thread closed with none open after it is dropped with nothing to keep for the panel.
    func testAClosedThreadWithNoneOpenAfterItKeepsNothingForThePanel() async {
        let (model, source) = rig()
        model.history.show(channel)
        await settle(source)
        let root = MessageRef(device: source.alice, name: Data(repeating: 50, count: 16))
        model.history.open(thread: root.hex)
        await settle(source)
        model.history.open(thread: nil)
        await settle(source)
        XCTAssertEqual(source.drops.count, 1)
        XCTAssertTrue(source.drops[0].keep.isEmpty)
    }

    /// A connection that ends for good (a fault) with a page in flight: the progress row goes and a deletion waiting for the thread's load goes on.
    func testAFinalConnectionReleasesThePagesInFlight() async {
        let (model, source) = rig()
        source.holdBack = true
        let root = MessageRef(device: source.alice, name: Data(repeating: 50, count: 16))
        var loaded: Bool?
        Task { loaded = await model.history.load(thread: root, in: channel) }
        await until("the thread's page") { !source.asked.isEmpty }
        model.apply(.delivered([.object(["do": .string("fault")])]))
        await settle(source)
        XCTAssertFalse(model.history.isAsking(.init(channel: channel, thread: root.hex)), "the progress row stays on a connection that ended")
        XCTAssertEqual(loaded, false, "the deletion waits for ever, and says nothing")
    }

    /// A channel left before its first page is answered is let go once that page lands.
    func testAFirstPageAnsweredAfterLeavingIsLetGo() async {
        let (model, source) = rig()
        source.script = { _ in (10, false) }
        source.holdBack = true
        model.history.show(channel)
        await until("page 1") { source.asked.count == 1 }
        model.history.show(Data(repeating: 9, count: 32))
        source.holdBack = false
        source.release()
        await settle(source)
        XCTAssertFalse(source.drops.filter { $0.channel == channel }.isEmpty, "the page of a channel no longer shown is never let go")
    }

    // MARK: a scroll to the top during a go

    /// The top row appears while a go runs (the list grew, so the row was made again, and it stays on screen): one more go starts when the go ends.
    func testAScrollToTheTopDuringAGoStartsOneMoreGoWhenItEnds() async {
        let (model, source) = rig()
        source.holdBack = true
        model.history.show(channel)
        await until("page 1") { source.asked.count == 1 }
        model.history.scrolledToTop(of: .init(channel: channel))
        source.holdBack = false
        source.release()
        await settle(source)
        XCTAssertEqual(source.asked.count, 6, "three pages open the channel at 30 rows, then one go asks three more for 30 rows above, and no more")
    }

    /// A row that went off screen before the go ended asks nothing.
    func testAScrollToTheTopDuringAGoIsForgottenWhenTheRowLeft() async {
        let (model, source) = rig()
        source.holdBack = true
        model.history.show(channel)
        await until("page 1") { source.asked.count == 1 }
        model.history.scrolledToTop(of: .init(channel: channel))
        model.history.leftTop(of: .init(channel: channel))
        source.holdBack = false
        source.release()
        await settle(source)
        XCTAssertEqual(source.asked.count, 3)
    }

    /// The person left the channel before the go ended: the remembered scroll asks nothing for a channel not shown.
    func testAScrollToTheTopDuringAGoIsForgottenWhenTheChannelWasLeft() async {
        let (model, source) = rig()
        source.holdBack = true
        model.history.show(channel)
        await until("page 1") { source.asked.count == 1 }
        model.history.scrolledToTop(of: .init(channel: channel))
        model.history.show(nil)
        source.holdBack = false
        source.release()
        await settle(source)
        XCTAssertEqual(source.asked.filter { $0.channel == channel }.count, 1, "a channel no longer shown asks no more")
    }

    // MARK: a go that adds no row

    /// The state of the model with the top row of the channel on screen before the start is answered (as `OlderRow` appears at the first draw).
    private func rigAtTop(pages: Int) -> (ConversationModel, FakeHistory) {
        let (model, source) = rig(loaded: false)
        // The pages move the floor and add no row (a channel of a few long sessions), until `pages` were asked.
        source.script = { _ in (0, source.asked.count >= pages) }
        model.history.scrolledToTop(of: .init(channel: channel))
        model.history.show(channel)
        model.apply(.loaded)
        return (model, source)
    }

    /// A go that ended by its page cap on a page that moved the floor and added no row, with the top row on screen, is followed by another: no new appearance comes.
    func testAGoThatAddsNoRowIsFollowedByAnotherWhileTheTopRowIsOnScreen() async {
        let (model, source) = rigAtTop(pages: 12)
        await until("the first message is held") { model.history.holdsFirst(.init(channel: self.channel)) }
        XCTAssertEqual(source.asked.count, 12, "two goes of five pages and one of two")
    }

    /// The same go with the top row off screen is the one go.
    func testAGoThatAddsNoRowIsTheOneGoWhenTheTopRowIsNotOnScreen() async {
        let (model, source) = rig(loaded: false)
        source.script = { _ in (0, source.asked.count >= 12) }
        model.history.show(channel)
        model.apply(.loaded)
        await settle(source)
        XCTAssertEqual(source.asked.count, 5)
    }

    /// A page that moves no floor ends the asking for good, whatever is on screen.
    func testAPageThatMovesNoFloorWithTheTopRowOnScreenIsAskedOnce() async {
        let (model, source) = rig(loaded: false)
        source.moves = false
        model.history.scrolledToTop(of: .init(channel: channel))
        model.history.show(channel)
        model.apply(.loaded)
        await settle(source)
        XCTAssertEqual(source.asked.count, 1)
    }

    /// A go that gained rows and reached its goal asks no other when the row appeared before it started and made no new appearance: the list grew, `OlderRow` asks.
    func testAGoThatReachedItsGoalOnNewRowsIsNotFollowedByAnotherOnItsOwn() async {
        let (model, source) = rig(loaded: false)
        model.history.scrolledToTop(of: .init(channel: channel))
        model.history.show(channel)
        model.apply(.loaded)
        await settle(source)
        XCTAssertEqual(source.asked.count, 3, "30 rows, and no appearance asks more")
    }

    /// The new row of a grown list appears before the old one disappears: the key stays on screen, and a go ending then goes on.
    func testTheTopRowStaysOnScreenWhenTheNewInstanceAppearsBeforeTheOldOneDisappears() async {
        let (model, source) = rig(loaded: false)
        source.script = { _ in (0, source.asked.count >= 7) }
        model.history.scrolledToTop(of: .init(channel: channel))
        model.history.scrolledToTop(of: .init(channel: channel))
        model.history.leftTop(of: .init(channel: channel))
        model.history.show(channel)
        model.apply(.loaded)
        await until("the first message is held") { model.history.holdsFirst(.init(channel: self.channel)) }
        XCTAssertEqual(source.asked.count, 7)
    }

    /// A thread's top row on screen says nothing of the channel's: the channel's go that adds no row ends.
    func testATopRowOfAThreadIsNotTheChannelsTopRow() async {
        let (model, source) = rig(loaded: false)
        source.script = { key in (0, key.thread == nil ? source.asked.count >= 12 : true) }
        model.history.scrolledToTop(of: .init(channel: channel, thread: "ab"))
        model.history.show(channel)
        model.apply(.loaded)
        await settle(source)
        XCTAssertEqual(source.asked.count, 5)
    }

    // MARK: the top row hosted in a window

    private func spinFor(_ seconds: Double) {
        let end = Date().addingTimeInterval(seconds)
        repeat {
            RunLoop.main.run(until: Date().addingTimeInterval(0.01))
            for window in NSApplication.shared.windows { window.contentView?.layoutSubtreeIfNeeded(); window.displayIfNeeded() }
        } while Date() < end
    }

    /// Hosts the real `OlderRow` of the channel above its rows in a scroll view, in a window off screen, its `rows` read from the model as `ChannelView` passes them.
    private func hostTop(_ model: ConversationModel) -> NSWindow {
        let window = NSWindow(contentRect: NSRect(x: -3000, y: -3000, width: 400, height: 300), styleMask: [.titled], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.contentView = NSHostingView(rootView: HostedTop(model: model, channel: channel))
        window.orderFront(nil)
        return window
    }

    private func rigSync() -> (ConversationModel, FakeHistory) {
        let model = ConversationModel()
        let source = FakeHistory(model)
        model.history.source = source
        model.apply(.loaded)
        return (model, source)
    }

    /// Pages that move the floor and add no row: `OlderRow` fires `onAppear` once, when it is made, so the go's end is what asks on while the top row is on screen.
    func testHostedPagesThatAddNoRowGoOnWhileTheTopRowIsOnScreen() {
        let (model, source) = rigSync()
        source.script = { _ in (0, false) }
        source.holdBack = true
        let window = hostTop(model)
        defer { window.close() }
        for _ in 0..<60 { spinFor(0.05); source.release() }
        XCTAssertGreaterThan(source.asked.count, 10, "older history is unreachable: asking stopped after \(source.asked.count) pages with the top row on screen")
    }

    /// Pages that gain rows with the top row on screen (the content scrolls from the top): a list that grew makes the row again, and its appearance asks the next go.
    func testHostedAGrownListAsksAgainWhileTheTopRowIsOnScreen() {
        let (model, source) = rigSync()
        source.script = { _ in (10, source.asked.count >= 9) }
        source.holdBack = true
        let window = hostTop(model)
        defer { window.close() }
        for _ in 0..<80 { spinFor(0.05); source.release() }
        XCTAssertEqual(source.asked.count, 9, "the list grew and its top row stayed on screen, yet asking stopped (6 pages are the two goes the first appearance gives)")
        XCTAssertTrue(model.history.holdsFirst(.init(channel: channel)))
    }

    /// Hosts the real `ChannelView` on its Sessions tab in a window `height` points tall, off screen.
    private func hostSessions(_ model: ConversationModel, height: CGFloat) -> NSWindow {
        let window = NSWindow(contentRect: NSRect(x: -3000, y: -3000, width: 400, height: height), styleMask: [.titled], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.contentView = NSHostingView(rootView: HostedSessions(model: model, channel: channel))
        window.orderFront(nil)
        return window
    }

    /// The Sessions tab of the real `ChannelView`, its whole list in view: reaching its end asks the older pages, as the conversation's top does, and the sessions they
    /// bring join the list, until the first message is held. Without a row of its own only the first go runs (3 pages of 10 rows for its goal of 30).
    func testHostedTheSessionsTabAsksOlderPagesAtItsEnd() {
        let (model, source) = rigSync()
        source.promptsTo = Data(repeating: 7, count: 32)
        source.script = { _ in (10, source.asked.count >= 9) }
        source.holdBack = true
        let window = hostSessions(model, height: 20000)
        defer { window.close() }
        for _ in 0..<80 { spinFor(0.05); source.release() }
        XCTAssertEqual(source.asked.count, 9, "the end of the Sessions tab was on screen, yet asking stopped after \(source.asked.count) pages")
        XCTAssertTrue(model.history.holdsFirst(.init(channel: channel)))
        XCTAssertEqual(model.reading.channels[channel]?.sessions.count, 90, "the sessions of the older pages joined the list")
    }

    /// The row stands at the end of the Sessions tab: a list taller than the window keeps it off screen, so nothing past the first go is asked.
    func testHostedTheSessionsTabAsksNothingWhileItsEndIsOffScreen() {
        let (model, source) = rigSync()
        source.promptsTo = Data(repeating: 7, count: 32)
        source.script = { _ in (10, false) }
        source.holdBack = true
        let window = hostSessions(model, height: 300)
        defer { window.close() }
        for _ in 0..<40 { spinFor(0.05); source.release() }
        XCTAssertEqual(model.reading.channels[channel]?.sessions.count, 30, "the first go fills the list")
        XCTAssertEqual(source.asked.count, 3, "pages were asked with the end of the Sessions tab off screen")
    }

    /// A page that moves no floor is not asked again and again with the top row on screen.
    func testHostedAStuckPageWithTheTopRowOnScreenIsNotAskedForEver() {
        let (model, source) = rigSync()
        source.moves = false
        source.holdBack = true
        let window = hostTop(model)
        defer { window.close() }
        for _ in 0..<40 { spinFor(0.05); source.release() }
        XCTAssertLessThanOrEqual(source.asked.count, 3, "a page that moves no floor is asked again and again: \(source.asked.count) pages in two seconds")
    }
}

/// The real `ChannelView` on its Sessions tab, once the channel's first page made it.
private struct HostedSessions: View {
    let model: ConversationModel
    let channel: Data
    @State private var tab = MainWindow.Tab.sessions
    @State private var thread: String?

    var body: some View {
        Group {
            if let c = model.reading.channels[channel] {
                ChannelView(model: model.reading, icons: [:], channel: c, history: model.history, tab: $tab, thread: $thread)
            } else {
                Color.clear
            }
        }
        .onChange(of: channel, initial: true) { model.history.show($1) }
    }
}

private struct HostedTop: View {
    let model: ConversationModel
    let channel: Data

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 4) {
                OlderRow(history: model.history, key: HistoryModel.Key(channel: channel), rows: model.reading.channels[channel]?.timeline.count ?? 0)
                ForEach(model.reading.channels[channel]?.timeline ?? [], id: \.self) { position in Text("row \(position)") }
            }
        }
        .onChange(of: channel, initial: true) { model.history.show($1) }
    }
}
