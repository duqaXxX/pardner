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
    /// With `promptsTo`: each channel page delivers this many ended sessions (a prompt, the bot's start and its reply) instead of `script`'s plain rows; the script's row count still moves the floor.
    var endedPerPage: Int?
    private var pages = 0

    init(_ model: ConversationModel) { self.model = model }

    func key(_ channel: Data, _ root: MessageReference?) -> HistoryModel.Key { HistoryModel.Key(channel: channel, thread: root.map { MessageRef(device: $0.device, name: $0.name).hex }) }

    /// The floor call of `gateChannel` that `gateCountdown` reaches waits in `floorGate` until the test resumes it.
    var gateChannel: Data?
    var gateCountdown = 0
    var floorGate: CheckedContinuation<Void, Never>?

    func floor(channel: Data, root: MessageReference?) async -> Int? {
        if root == nil, channel == gateChannel {
            gateCountdown -= 1
            if gateCountdown == 0 {
                gateChannel = nil
                await withCheckedContinuation { floorGate = $0 }
            }
        }
        return floors[key(channel, root)] ?? 100
    }

    func drop(channel: Data, upTo: Int, keep: [MessageReference]) async {
        drops.append((channel, upTo, keep))
        // A drop raises the channel's floor to the page it names, as the link's does.
        floors[key(channel, nil)] = max(floors[key(channel, nil)] ?? 100, upTo)
    }

    func page(channel: Data, root: MessageReference?) async -> PageOutcome {
        let key = key(channel, root)
        asked.append(key)
        guard case .asked = outcome else { return outcome }
        pages += 1
        let id = pages
        let answer = { [self] in
            let (rows, done) = script(key)
            let floor = floors[key] ?? 100
            let views: [HostValue]
            if key.thread != nil {
                views = []
            } else if let count = endedPerPage, let bot = promptsTo {
                views = endedSessions(count, below: floor, bot: bot, in: channel)
            } else {
                views = (floor - rows..<floor).map { message(at: $0, kind: promptsTo == nil ? 1 : 2, to: promptsTo, in: channel) }
            }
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

    /// `count` sessions that ended, the newest just below `floor`: each a prompt to `bot`, the bot's start and its reply in the thread, three positions each, as the link delivers a page.
    func endedSessions(_ count: Int, below floor: Int, bot: Data, in room: Data) -> [HostValue] {
        let name = { (position: Int) in Data([UInt8(position / 256), UInt8(position % 256)] + Array(repeating: 7, count: 14)) }
        return (0..<count).flatMap { i -> [HostValue] in
            let at = floor - 3 * (count - i)
            let root = MessageRef(device: alice, name: name(at))
            return [
                message(at: at, kind: 2, to: bot, in: room, name: name(at), text: #"{"text":"session \#(at)"}"#),
                message(at: at + 1, kind: 3, from: bot, re: root, in: room, name: name(at + 1), text: "{}"),
                message(at: at + 2, kind: 5, from: bot, re: root, in: room, name: name(at + 2), thread: root, text: #"{"markdown":"Done."}"#),
            ]
        }
    }

    /// A message of `kind` at `position`, named by its place (or by `name`), as `AppLink` delivers it.
    func message(at position: Int, kind: Int = 1, from sender: Data? = nil, to: Data? = nil, re: MessageRef? = nil, in room: Data? = nil, name: Data? = nil, thread: MessageRef? = nil, text: String? = nil) -> HostValue {
        .object([
            "do": .string("message"), "position": .number(Double(position)), "channel": .bytes(room ?? channel), "sender": .bytes(sender ?? alice),
            "name": .bytes(name ?? Data(repeating: UInt8(position), count: 16)), "epoch": .bytes(Data(repeating: 9, count: 32)),
            "time": .number(1_700_000_000_000 + Double(position) * 1000), "kind": .number(Double(kind)), "to": to.map { .bytes($0) } ?? .null, "blobs": .array([]),
            "again": .bool(false), "re": re.map { .object(["device": .bytes($0.device), "name": .bytes($0.name)]) } ?? .null, "files": .array([]),
            "thread": thread.map { .object(["device": .bytes($0.device), "name": .bytes($0.name)]) } ?? .null,
            "text": .string(text ?? (kind == 1 ? #"{"text":"row \#(position)"}"# : (kind == 2 ? #"{"text":"prompt"}"# : "{}"))),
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

    /// Lets the tasks the model started run until `condition` holds, for at most 5 seconds. Most of them advance by main-actor turns, which the yields give; a
    /// deletion's act runs on another thread, whose turn comes by time, so after the first yields each turn waits a millisecond.
    private func until(_ what: String, _ condition: () -> Bool) async {
        let end = ContinuousClock.now + .seconds(5)
        var turns = 0
        while !condition(), ContinuousClock.now < end {
            turns += 1
            if turns < 1000 { await Task.yield() } else { try? await Task.sleep(for: .milliseconds(1)) }
        }
        XCTAssertTrue(condition(), "\(what): not after 5 seconds")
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
        model.history.open(thread: .init(channel: channel, thread: root.hex))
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
        model.history.open(thread: .init(channel: channel, thread: running.hex))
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
        model.history.open(thread: .init(channel: channel, thread: root.hex))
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
        model.history.open(thread: .init(channel: channel, thread: first.hex))
        await until("the first thread's page") { source.asked.contains(.init(channel: channel, thread: first.hex)) }
        model.history.open(thread: .init(channel: channel, thread: second.hex)) // the person clicks another thread: the first closes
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
        model.history.open(thread: .init(channel: channel, thread: root.hex))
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

    // MARK: the board (sessions board design, 4.3)

    private let second = Data(repeating: 4, count: 32)
    private let third = Data(repeating: 5, count: 32)

    private func key(_ channel: Data) -> HistoryModel.Key { .init(channel: channel) }

    /// The board's inputs as the window would build them: the shown ended rows are the held rows over `perEnded` (a page of 10 rows adds 10 / `perEnded`; with 4, the eight pages of a go bring the opening goal's 20), and the horizon is the
    /// channel whose first message is not held and whose floor stands highest (the first of them on a tie), the stand-in's times growing with position.
    private func provide(_ model: ConversationModel, _ source: FakeHistory, _ channels: [Data], perEnded: Int = 2, minus: Int = 0) {
        model.history.board = { [weak model, weak source] in
            guard let model, let source else { return HistoryModel.BoardInputs(channels: [], shownEnded: 0, recent: 0, recentComplete: true, horizonChannel: nil) }
            let rows = channels.reduce(0) { $0 + (model.reading.channels[$1]?.timeline.count ?? 0) }
            var horizon: Data?
            for channel in channels where !model.history.holdsFirst(HistoryModel.Key(channel: channel)) {
                if horizon == nil || (source.floors[HistoryModel.Key(channel: channel)] ?? 100) > (source.floors[HistoryModel.Key(channel: horizon!)] ?? 100) { horizon = channel }
            }
            return HistoryModel.BoardInputs(channels: channels, shownEnded: max(rows - minus, 0) / perEnded, recent: 0, recentComplete: true, horizonChannel: horizon)
        }
    }

    func testTheBoardGoReadsOnePageOfEveryChannelThenPagesTheHorizonChannelUpToTheGoal() async {
        let (model, source) = rig()
        provide(model, source, [channel, second, third])
        model.history.showBoard()
        XCTAssertTrue(model.history.isBoardAsking, "the end row shows its spinner while the go runs")
        await settle(source)
        // Three first pages of 10 rows make 15 shown ended rows for a goal of 20: one page of the horizon channel (the first one, on a tie) reaches it.
        XCTAssertEqual(source.asked, [channel, second, third, channel].map(key))
        XCTAssertFalse(model.history.isBoardAsking)
    }

    func testTheBoardGoAsksAtMostFivePagesPastTheFirstPages() async {
        let (model, source) = rig()
        provideGoalReached(model, [channel, second, third]) // the opening goal is shown already: no go chains after this one
        model.history.showBoard()
        await settle(source)
        XCTAssertEqual(source.asked, [channel, second, third, channel, channel, channel, channel, channel].map(key), "the three first pages, then the cap of five pages of the horizon channel")
        XCTAssertFalse(model.history.isBoardAsking)
    }

    /// Hand test 2 of 2026-12-06: the board opened on 13 ended rows and `Show 8 more`, since a go stops at its five pages below the goal and the next started only with the end row on
    /// screen, which the folded group never mounts (`boardAtEnd` stays 0 here). At opening the goes go on until the goal's 20 ended rows are shown, and no further.
    func testTheOpeningBoardGoesOnWhileEndedIsFoldedUntilItShowsTheGoalsEndedRows() async {
        let (model, source) = rig()
        provide(model, source, [channel, second, third], perEnded: 5) // 2 ended rows a page: the first go ends at 16
        model.history.showBoard()
        await settle(source)
        XCTAssertEqual(model.history.boardAtEnd, 0, "the end row is not mounted: Ended is folded")
        XCTAssertEqual(source.asked.count, 10, "the go of eight pages, then one of two that reaches the goal's 20 ended rows and stops there")
        XCTAssertGreaterThanOrEqual(model.history.board?().shownEnded ?? 0, HistoryModel.endedRows)
        XCTAssertFalse(model.history.isBoardAsking)
        // Past the goal the end row alone asks: nothing follows on its own.
        await settle(source)
        XCTAssertEqual(source.asked.count, 10, "20 ended rows are shown: no third go without the end row")
    }

    /// A history of fewer ended sessions than the goal: the goes go on until the history has no more, and then stop.
    func testTheOpeningBoardGoesOnUntilTheHistoryHasNoMoreWhenItHoldsFewerEndedRowsThanTheGoal() async {
        let (model, source) = rig()
        source.script = { _ in (10, source.asked.count >= 12) } // the first messages are held by the twelfth page
        provide(model, source, [channel, second, third], perEnded: 100)
        model.history.showBoard()
        await until("every channel holds its first message") { [self.channel, self.second, self.third].allSatisfy { model.history.holdsFirst(self.key($0)) } }
        await settle(source)
        XCTAssertFalse(model.history.isBoardAsking)
        XCTAssertLessThan(model.history.board?().shownEnded ?? 99, HistoryModel.endedRows, "precondition: the goal is not reached")
        let asked = source.asked.count
        XCTAssertGreaterThan(asked, 8, "more than the one go of eight pages")
        await settle(source)
        XCTAssertEqual(source.asked.count, asked, "the history ended: nothing more is asked")
    }

    /// A page nothing answered ends the chain: the go does not ask again at once.
    func testTheOpeningBoardDoesNotGoOnAfterAPageNothingAnswered() async {
        let (model, source) = rig()
        source.moves = false
        provide(model, source, [channel, second, third], perEnded: 4)
        model.history.showBoard()
        await settle(source)
        XCTAssertEqual(source.asked.count, 1, "the first page moved no floor: the go ended on it and no other follows")
        XCTAssertFalse(model.history.isBoardAsking)
    }

    /// Leaving the board ends the chain: the go that runs ends on its page, and no other follows.
    func testLeavingTheBoardEndsTheOpeningGoes() async {
        let (model, source) = rig()
        provide(model, source, [channel, second, third], perEnded: 4)
        source.holdBack = true
        model.history.showBoard()
        await until("page 1") { source.asked.count == 1 }
        model.history.show(second)
        source.holdBack = false
        source.release()
        await settle(source)
        XCTAssertFalse(model.history.isBoardAsking)
        XCTAssertLessThan(source.asked.count, 8, "the board was left: the go ended and no second one started (\(source.asked.count) pages)")
        let asked = source.asked.count
        await settle(source)
        XCTAssertEqual(source.asked.count, asked)
    }

    /// A restart ends the chain of the old connection: the go it cut chains nothing, and the new connection's own go asks the first pages again.
    func testARestartEndsTheOpeningGoesOfTheOldConnection() async {
        let (model, source) = rig()
        provide(model, source, [channel, second, third], perEnded: 4)
        source.holdBack = true
        model.history.showBoard()
        await until("page 1") { source.asked.count == 1 }
        model.apply(.reset)
        source.held = []
        source.holdBack = false
        await settle(source)
        XCTAssertEqual(source.asked.count, 1, "the go the restart cut asks nothing more, and the link is not loaded")
        model.apply(.loaded)
        await settle(source)
        XCTAssertTrue(source.asked.contains(key(second)), "the new connection reads the first pages again")
    }

    /// `boardHasMore(horizon:channels:)` is what the board's words ask: true while a listed channel does not hold its first message or a horizon channel has its next page, false once every listed channel holds
    /// its first message, and observable, so that the words change when the last page lands.
    func testBoardHasMoreChangesWhenTheLastPageLandsAndTellsItsObserver() async {
        let (model, source) = rig()
        // The first messages of `channel` and `third` are held by their first pages, the second's by the sixth page asked: the last page of the board.
        source.script = { [self] key in (10, key != self.key(second) || source.asked.count >= 6) }
        provide(model, source, [channel, second, third], perEnded: 100)
        XCTAssertTrue(model.history.boardHasMore(horizon: nil, channels: [channel]), "a listed channel with no first page read has pages to ask")
        XCTAssertTrue(model.history.boardHasMore(horizon: channel, channels: []), "a horizon channel has its next page")
        source.holdBack = true
        model.history.showBoard()
        for page in 1...5 {
            await until("page \(page) is asked") { source.held.count == 1 }
            source.release()
        }
        await until("the last page is asked") { source.held.count == 1 && source.asked.count == 6 }
        XCTAssertTrue(model.history.boardHasMore(horizon: nil, channels: [channel, second, third]), "the second channel does not hold its first message yet")
        let changed = Tally()
        withObservationTracking { _ = model.history.boardHasMore(horizon: nil, channels: [channel, second, third]) } onChange: { changed.append("changed") }
        XCTAssertTrue(changed.order.isEmpty, "nothing changed before the last page")
        source.holdBack = false
        source.release()
        await settle(source)
        XCTAssertEqual(changed.order.count, 1, "the last page landing told the observer")
        XCTAssertFalse(model.history.boardHasMore(horizon: nil, channels: [channel, second, third]), "every first message is held: nothing is left")
    }

    /// A listed channel that is not done with a floor and a home, and no message at or above its floor, leaves the board with no horizon channel (`SessionsBoard.init`: `lacking`). The history still has more: the words
    /// stay without a count, and the goes that follow ask nothing, which ends them (a go that asks nothing leaves `.stuck`), the end row on screen or not.
    func testALackingChannelLeavesTheBoardWithMoreAndTheGoesThatFollowAskNothingAndEnd() async {
        for endRowOnScreen in [false, true] {
            let (model, source) = rig()
            let channels = [channel, second]
            model.history.board = { HistoryModel.BoardInputs(channels: channels, shownEnded: 0, recent: 0, recentComplete: true, horizonChannel: nil) }
            model.history.showBoard()
            if endRowOnScreen { model.history.reachedBoardEnd() }
            await settle(source)
            XCTAssertEqual(source.asked, channels.map(key), "\(endRowOnScreen): the first pages, then the goes ask nothing")
            XCTAssertFalse(model.history.isBoardAsking, "\(endRowOnScreen): the goes ended")
            XCTAssertTrue(model.history.boardHasMore(horizon: nil, channels: channels), "\(endRowOnScreen): no first message is held: the words claim no total")
            await settle(source)
            XCTAssertEqual(source.asked.count, 2, "\(endRowOnScreen): no endless goes")
        }
    }

    func testTheBoardGoSkipsTheChannelsThatHaveAHomeAndDoesNothingWithoutInputs() async {
        let (model, source) = rig()
        model.history.showBoard()
        await settle(source)
        XCTAssertTrue(source.asked.isEmpty, "no provider, no go")
        XCTAssertFalse(model.history.isBoardAsking)
        model.history.show(channel)
        await settle(source)
        provide(model, source, [channel, second, third], perEnded: 1)
        let before = source.asked.count
        model.history.showBoard()
        await settle(source)
        XCTAssertEqual(Array(source.asked.dropFirst(before).prefix(2)), [second, third].map(key), "the channel shown before has its home: its first page is not asked again")
    }

    func testTheFloorsAreReadWhenTheBoardIsShownAfterPagesAndAfterDrops() async {
        let (model, source) = rig()
        provide(model, source, [channel, second], perEnded: 1)
        source.floors[key(second)] = 55
        source.holdBack = true
        model.history.showBoard()
        await until("the floors are read") { model.history.floors[self.second] == 55 }
        XCTAssertEqual(model.history.floors[channel], 100, "read when the board is shown, before any page")
        source.holdBack = false
        source.release()
        await settle(source)
        XCTAssertEqual(model.history.floors[channel], source.floors[key(channel)], "after the pages")
        XCTAssertEqual(model.history.floors[second], source.floors[key(second)])
        model.history.show(channel)
        await settle(source)
        XCTAssertEqual(model.history.floors[channel], 70)
        source.holdBack = true // the board's own pages wait: only the drop moves the floor now
        model.history.showBoard()
        await until("the drop") { source.drops.contains { $0.channel == self.channel } }
        await until("the floor is read again") { model.history.floors[self.channel] == 90 }
    }

    func testTheEndRowsAppearanceAsksTheNextGoOnlyWhileAnotherPageExists() async {
        let (model, source) = rig()
        provide(model, source, [channel, second, third], perEnded: 4)
        model.history.showBoard()
        await settle(source)
        XCTAssertEqual(source.asked.count, 8)
        model.history.reachedBoardEnd()
        await settle(source)
        XCTAssertEqual(source.asked.count, 13, "the next go: five more pages")

        let (other, link) = rig()
        link.script = { _ in (10, true) }
        provide(other, link, [channel, second, third])
        other.history.showBoard()
        await settle(link)
        XCTAssertEqual(link.asked.count, 3, "every channel holds its first message")
        other.history.reachedBoardEnd()
        await settle(link)
        XCTAssertEqual(link.asked.count, 3, "nothing older is left: the row asks nothing")
    }

    func testTheEndRowReachedDuringAGoStartsOneMoreWhenItEnds() async {
        let (model, source) = rig()
        provide(model, source, [channel, second, third], perEnded: 4)
        source.holdBack = true
        model.history.showBoard()
        await until("page 1") { source.asked.count == 1 }
        model.history.reachedBoardEnd()
        model.history.reachedBoardEnd() // asks nothing twice while a go runs
        source.holdBack = false
        source.release()
        await settle(source)
        XCTAssertEqual(source.asked.count, 13, "the go of eight pages, then one of five")
    }

    /// The end row on screen was made for a list shorter than the one the go leaves (the window has not drawn the last page's rows yet): the go takes its place for the old list's and asks no
    /// go of its own. A row made for the list the go leaves is the end of that list, and the go asks one more.
    func testTheEndRowReachedDuringAGoForAShorterListThanTheGoLeavesAsksNoMoreAndOneForTheSameListDoes() async {
        let (model, source) = rig()
        provide(model, source, [channel, second, third], perEnded: 4)
        model.history.showBoard()
        await settle(source)
        let left = model.history.board?().shownEnded ?? 0
        XCTAssertGreaterThan(left, 0, "the go left ended rows")

        let (shorter, link) = rig()
        provide(shorter, link, [channel, second, third], perEnded: 4)
        link.holdBack = true
        shorter.history.showBoard()
        await until("page 1") { link.asked.count == 1 }
        shorter.history.reachedBoardEnd(shown: 0)
        link.holdBack = false
        link.release()
        await settle(link)
        XCTAssertEqual(link.asked.count, 8, "the row was made for the board as it was before the go: it is not the end of the list the go left")

        let (same, other) = rig()
        provide(same, other, [channel, second, third], perEnded: 4)
        other.holdBack = true
        same.history.showBoard()
        await until("page 1") { other.asked.count == 1 }
        same.history.reachedBoardEnd(shown: left)
        other.holdBack = false
        other.release()
        await settle(other)
        XCTAssertEqual(other.asked.count, 13, "the row was made for the list the go left: the go of eight pages, then one of five")
    }

    func testTheEndRowLeftBeforeTheGoEndsAsksNothing() async {
        let (model, source) = rig()
        provide(model, source, [channel, second, third], perEnded: 4)
        source.holdBack = true
        model.history.showBoard()
        await until("page 1") { source.asked.count == 1 }
        model.history.reachedBoardEnd()
        model.history.leftBoardEnd()
        source.holdBack = false
        source.release()
        await settle(source)
        XCTAssertEqual(source.asked.count, 8)
    }

    // MARK: the opening goal (Recent and Ended)

    private func openingInputs(recent: Int, ended: Int, complete: Bool) -> HistoryModel.BoardInputs {
        HistoryModel.BoardInputs(channels: [channel], shownEnded: recent + ended, recent: recent, recentComplete: complete, horizonChannel: channel)
    }

    /// The opening goal is a function of the board's inputs: Recent complete, 20 ended sessions in all (Recent and Ended), at least 10 of them in Ended.
    func testTheOpeningGoalNeedsRecentCompleteTwentyRowsAndTenInEnded() {
        func lacks(_ recent: Int, _ ended: Int, complete: Bool = true) -> Bool { openingInputs(recent: recent, ended: ended, complete: complete).lacksOpeningGoal }
        XCTAssertEqual(HistoryModel.openingEnded, SessionsBoard.endedFirst, "Ended's fold is the least it holds")
        XCTAssertTrue(lacks(10, 10, complete: false), "Recent is not complete: 20 rows are not enough")
        XCTAssertTrue(lacks(0, 25, complete: false))
        XCTAssertFalse(lacks(10, 10), "complete, 20 rows, 10 in Ended")
        XCTAssertFalse(lacks(0, 20))
        XCTAssertFalse(lacks(40, 10), "any number of Recent rows, once complete")
        XCTAssertTrue(lacks(11, 9), "20 rows but 9 in Ended")
        XCTAssertTrue(lacks(25, 9), "Recent holds the rows, Ended is short")
        XCTAssertTrue(lacks(10, 9), "19 rows")
        XCTAssertTrue(lacks(0, 19))
        XCTAssertTrue(lacks(0, 0), "nothing loaded")
        XCTAssertTrue(lacks(0, 0, complete: false))
    }

    /// The board's inputs for the opening chain: `recent` Recent rows and one more Ended row for each page asked, complete once `pages` were asked; the horizon is the first channel whose first message is not held.
    private func provideOpening(_ model: ConversationModel, _ source: FakeHistory, _ channels: [Data], recent: Int, completeAfter pages: Int) {
        model.history.board = { [weak model, weak source] in
            guard let model, let source else { return HistoryModel.BoardInputs(channels: [], shownEnded: 0, recent: 0, recentComplete: true, horizonChannel: nil) }
            var horizon: Data?
            for channel in channels where !model.history.holdsFirst(HistoryModel.Key(channel: channel)) {
                if horizon == nil || (source.floors[HistoryModel.Key(channel: channel)] ?? 100) > (source.floors[HistoryModel.Key(channel: horizon!)] ?? 100) { horizon = channel }
            }
            return HistoryModel.BoardInputs(channels: channels, shownEnded: recent + source.asked.count, recent: recent, recentComplete: source.asked.count >= pages, horizonChannel: horizon)
        }
    }

    /// Recent incomplete with 20 rows loaded: the chain goes on, past the 20 rows, until the pages reach back past six hours, and not a page further.
    func testTheOpeningBoardGoesOnWhileRecentIsIncompleteAndStopsOnItsLastPage() async {
        let (model, source) = rig()
        provideOpening(model, source, [channel, second, third], recent: 20, completeAfter: 14)
        model.history.showBoard()
        await settle(source)
        XCTAssertGreaterThanOrEqual(model.history.board?().shownEnded ?? 0, HistoryModel.endedRows, "precondition: 20 rows were loaded from the start")
        XCTAssertEqual(source.asked.count, 14, "goes of eight, five and one page: the one that makes Recent complete is the last")
        XCTAssertFalse(model.history.isBoardAsking)
        await settle(source)
        XCTAssertEqual(source.asked.count, 14, "Recent is complete and Ended holds 11: nothing follows on its own")
    }

    /// Recent complete, 20 rows and 10 in Ended from the start: the board go is the one of the first pages and its five, and no go follows.
    func testTheOpeningBoardStopsWhenRecentIsCompleteAndEndedHoldsTen() async {
        let (model, source) = rig()
        model.history.board = { [weak model] in
            guard let model else { return HistoryModel.BoardInputs(channels: [], shownEnded: 0, recent: 0, recentComplete: true, horizonChannel: nil) }
            let open = [self.channel, self.second, self.third].first { !model.history.holdsFirst(HistoryModel.Key(channel: $0)) }
            return HistoryModel.BoardInputs(channels: [self.channel, self.second, self.third], shownEnded: 20, recent: 10, recentComplete: true, horizonChannel: open)
        }
        model.history.showBoard()
        await settle(source)
        XCTAssertEqual(source.asked.count, 8, "the three first pages and the cap of five: no chain")
        XCTAssertFalse(model.history.isBoardAsking)
    }

    /// Recent complete and the 20 rows loaded, but fewer than 10 in Ended: the chain goes on until Ended holds 10.
    func testTheOpeningBoardGoesOnWhileEndedHoldsFewerThanTenRowsWhateverRecentHolds() async {
        let (model, source) = rig()
        provideOpening(model, source, [channel, second, third], recent: 15, completeAfter: 0)
        model.history.showBoard()
        await settle(source)
        XCTAssertEqual(source.asked.count, 10, "one Ended row for each page asked: the tenth page is the last, though 25 rows were shown from the fifth")
        XCTAssertEqual(model.history.board?().shownEnded, 25)
        XCTAssertFalse(model.history.isBoardAsking)
    }

    /// A history that ends before Recent is complete ends the chain: the last page lands, and nothing is asked after it.
    func testTheOpeningBoardStopsWhenTheHistoryEndsWithRecentIncomplete() async {
        let (model, source) = rig()
        source.script = { _ in (10, source.asked.count >= 12) }
        provideOpening(model, source, [channel, second, third], recent: 20, completeAfter: 1000)
        model.history.showBoard()
        await until("every channel holds its first message") { [self.channel, self.second, self.third].allSatisfy { model.history.holdsFirst(self.key($0)) } }
        await settle(source)
        XCTAssertFalse(model.history.isBoardAsking)
        let asked = source.asked.count
        await settle(source)
        XCTAssertEqual(source.asked.count, asked, "nothing more is asked once every channel holds its first message")
        XCTAssertLessThan(asked, 40, "the chain ended with the history, not by a cap")
    }

    /// A page nothing answered ends the chain even while Recent is incomplete.
    func testTheOpeningBoardDoesNotGoOnAfterAStuckPageWhileRecentIsIncomplete() async {
        let (model, source) = rig()
        source.moves = false
        provideOpening(model, source, [channel, second, third], recent: 20, completeAfter: 1000)
        model.history.showBoard()
        await settle(source)
        XCTAssertEqual(source.asked.count, 1)
        XCTAssertFalse(model.history.isBoardAsking)
    }

    /// Leaving the board mid-chain ends it, with Recent incomplete.
    func testLeavingTheBoardEndsTheOpeningGoesWhileRecentIsIncomplete() async {
        let (model, source) = rig()
        provideOpening(model, source, [channel, second, third], recent: 20, completeAfter: 1000)
        source.holdBack = true
        model.history.showBoard()
        await until("page 1") { source.asked.count == 1 }
        model.history.show(second)
        source.holdBack = false
        source.release()
        await settle(source)
        XCTAssertFalse(model.history.isBoardAsking)
        let asked = source.asked.count
        XCTAssertLessThan(asked, 8)
        await settle(source)
        XCTAssertEqual(source.asked.count, asked)
    }

    /// The board's inputs with the opening goal reached (20 ended rows shown) and kept: only the end row asks the goes now, whatever the pages add.
    private func provideGoalReached(_ model: ConversationModel, _ channels: [Data]) {
        model.history.board = { [weak model] in
            guard let model else { return HistoryModel.BoardInputs(channels: [], shownEnded: 0, recent: 0, recentComplete: true, horizonChannel: nil) }
            let open = channels.first { !model.history.holdsFirst(HistoryModel.Key(channel: $0)) }
            return HistoryModel.BoardInputs(channels: channels, shownEnded: HistoryModel.endedRows, recent: 0, recentComplete: true, horizonChannel: open)
        }
    }

    /// The row stays on screen from the first draw (no new appearance), and a go ends on its cap with a page that moved a floor and added no ended row: another follows. Past the opening goal only the row asks.
    func testABoardGoThatEndsOnItsCapAddingNoRowIsFollowedByAnotherWhileTheEndRowIsOnScreen() async {
        let (model, source) = rig(loaded: false)
        source.script = { _ in (0, source.asked.count >= 14) }
        provideGoalReached(model, [channel, second, third])
        model.history.reachedBoardEnd()
        model.history.showBoard()
        model.apply(.loaded)
        await until("every channel holds its first message") { [self.channel, self.second, self.third].allSatisfy { model.history.holdsFirst(self.key($0)) } }
        await settle(source)
        XCTAssertEqual(source.asked.count, 16, "goes of eight and five pages, then one that ends on the first messages")

        let (off, link) = rig(loaded: false)
        link.script = { _ in (0, link.asked.count >= 14) }
        provideGoalReached(off, [channel, second, third])
        off.history.showBoard()
        off.apply(.loaded)
        await settle(link)
        XCTAssertEqual(link.asked.count, 8, "with the row off screen the go is the one")
    }

    func testLeavingTheBoardDropsEveryChannelItPagedBackToItsHomeAndNeverTheChannelShownNext() async {
        let (model, source) = rig()
        provide(model, source, [channel, second, third], perEnded: 4)
        model.history.showBoard()
        await settle(source)
        XCTAssertEqual(source.asked.count, 8)
        XCTAssertTrue(source.drops.isEmpty, "nothing is dropped while the board shows")
        model.history.show(second)
        await until("two drops") { source.drops.count == 2 }
        await settle(source)
        XCTAssertEqual(Set(source.drops.map(\.channel)), [channel, third])
        XCTAssertEqual(source.drops.map(\.upTo), [90, 90], "back to each channel's first page")
    }

    func testLeavingTheBoardLetsGoOnlyOfTheChannelsPastTheirFirstPage() async {
        let (model, source) = rig()
        provide(model, source, [channel, second, third]) // one page past the first ones, of `channel`
        model.history.showBoard()
        await settle(source)
        model.history.show(second)
        await until("a drop") { !source.drops.isEmpty }
        await settle(source)
        XCTAssertEqual(source.drops.map(\.channel), [channel], "the first pages stay: leaving the board and coming back reads nothing new")
    }

    func testThePanelsThreadOfAChannelPagedByTheBoardIsKeptByItsDrop() async {
        let (model, source) = rig()
        provide(model, source, [channel, second, third], perEnded: 4)
        model.history.showBoard()
        await settle(source)
        let root = MessageRef(device: source.alice, name: Data(repeating: 50, count: 16))
        model.history.open(thread: .init(channel: channel, thread: root.hex))
        await settle(source)
        model.history.show(second)
        await until("two drops") { source.drops.count == 2 }
        await settle(source)
        let kept = MessageReference(device: root.device, name: root.name)
        XCTAssertEqual(source.drops.first { $0.channel == channel }?.keep, [kept], "the thread open on the board is kept in its own channel")
        XCTAssertEqual(source.drops.first { $0.channel == third }?.keep, [], "and in no other")
    }

    func testAChannelShownInTheMiddleOfABoardGoStopsIt() async {
        let (model, source) = rig()
        provide(model, source, [channel, second, third], perEnded: 4)
        let elsewhere = Data(repeating: 9, count: 32)
        source.holdBack = true
        model.history.showBoard()
        await until("page 1") { source.asked.count == 1 }
        model.history.show(elsewhere)
        source.holdBack = false
        source.release()
        await settle(source)
        XCTAssertEqual(source.asked.filter { $0.channel != elsewhere }, [key(channel)], "the page in flight ends and the go asks no more")
        XCTAssertFalse(model.history.isBoardAsking)
    }

    func testAChannelShownWhileTheBoardPagesItIsNeverDropped() async {
        let (model, source) = rig()
        provide(model, source, [channel], perEnded: 1000)
        source.holdBack = true
        model.history.showBoard()
        await until("page 1") { source.asked.count == 1 }
        source.release() // the first page lands, and the board asks a page past it
        await until("page 2") { source.asked.count == 2 }
        model.history.show(channel)
        source.holdBack = false
        source.release()
        await settle(source)
        XCTAssertTrue(source.drops.isEmpty, "the board's pages of a channel now on screen are not let go: \(source.drops.map(\.upTo))")
    }

    func testADropNeverRunsOnAChannelTheBoardIsPaging() async {
        let (model, source) = rig()
        provide(model, source, [channel], perEnded: 1000)
        source.holdBack = true
        model.history.showBoard()
        await until("page 1") { source.asked.count == 1 }
        // A thread closes while the board's page is in flight: its channel's drop waits.
        let root = MessageRef(device: source.alice, name: Data(repeating: 50, count: 16))
        source.holdBack = false
        model.history.open(thread: .init(channel: channel, thread: root.hex))
        await until("the thread's page") { source.asked.contains(.init(channel: self.channel, thread: root.hex)) }
        model.history.open(thread: nil)
        source.holdBack = true
        source.release() // page 1 lands: no page of the channel is in flight for an instant, and the board asks page 2
        await until("page 2") { source.asked.filter { $0 == self.key(self.channel) }.count == 2 }
        await settle(source)
        XCTAssertTrue(source.drops.isEmpty, "a drop ran on the channel the board is paging")
        source.holdBack = false
        source.release()
        await until("the drop runs once the board go ends") { !source.drops.isEmpty }
    }

    func testAPageInFlightIsAwaitedByTheBoardNotAskedTwice() async {
        let (model, source) = rig()
        provide(model, source, [channel, second, third], perEnded: 1)
        source.holdBack = true
        model.history.show(channel)
        await until("page 1") { source.asked.count == 1 }
        model.history.showBoard()
        await settle(source)
        XCTAssertEqual(source.asked, [key(channel)], "the board waits for the page asked")
        source.holdBack = false
        source.release()
        await settle(source)
        XCTAssertEqual(source.asked, [channel, second, third].map(key), "then goes on with the next channels: none is skipped")
    }

    func testEnteringTheBoardWithAnOpenThreadBelowTheHomeKeepsItAndItsPlace() async {
        let (model, source) = rig()
        provide(model, source, [channel], perEnded: 1000)
        model.history.show(channel)
        await settle(source)
        let root = MessageRef(device: source.alice, name: Data(repeating: 50, count: 16))
        let key = HistoryModel.Key(channel: channel, thread: root.hex)
        model.history.open(thread: key)
        await settle(source)
        model.history.showBoard()
        await until("the drop") { !source.drops.isEmpty }
        XCTAssertEqual(model.history.thread, key, "the board does not touch the panel's thread")
        XCTAssertEqual(source.drops[0].keep, [MessageReference(device: root.device, name: root.name)])
    }

    func testShowingAChannelKeepsThePanelsThreadAndClosingItDropsItsOwnChannel() async {
        let (model, source) = rig()
        model.history.show(channel)
        await settle(source)
        let root = MessageRef(device: source.alice, name: Data(repeating: 50, count: 16))
        let key = HistoryModel.Key(channel: channel, thread: root.hex)
        model.history.open(thread: key)
        await settle(source)
        model.history.show(second)
        XCTAssertEqual(model.history.thread, key, "only `open(thread:)` changes it")
        await until("the drop on leaving") { source.drops.count == 1 }
        XCTAssertEqual(source.drops[0].keep, [MessageReference(device: root.device, name: root.name)], "kept while its channel is not the one shown")
        model.history.open(thread: nil)
        await until("the drop on closing") { source.drops.count == 2 }
        XCTAssertEqual(source.drops[1].channel, channel)
        XCTAssertEqual(source.drops[1].keep, [], "closing a thread of another channel than the shown one drops that channel")
    }

    func testARestartCutsTheBoardGoAndItIsAskedAgainAtLoaded() async {
        let (model, source) = rig()
        provide(model, source, [channel, second], perEnded: 1)
        source.holdBack = true
        model.history.showBoard()
        await until("page 1") { source.asked.count == 1 }
        model.apply(.reset)
        XCTAssertFalse(model.history.isBoardAsking)
        source.held = []
        source.holdBack = false
        await settle(source)
        XCTAssertEqual(source.asked, [key(channel)], "the cut go asks nothing more")
        model.apply(.loaded)
        await settle(source)
        XCTAssertEqual(source.asked, [channel, channel, second].map(key), "homes were reset: every channel's first page again")
    }

    /// A channel listed after the board's first go (made, joined or shown again in the sidebar) has no floor: the board shows no ended row and has no horizon channel,
    /// and its first page is asked by the end row all the same.
    func testAChannelListedWhileTheBoardShowsGetsItsFirstPage() async {
        let (model, source) = rig()
        final class Box: @unchecked Sendable { var list: [Data] = [] }
        let box = Box()
        box.list = [channel, second]
        source.script = { key in (10, (source.floors[key] ?? 100) <= 30) } // each channel's first message is 70 positions down
        model.history.board = { [weak model] in
            guard let model else { return HistoryModel.BoardInputs(channels: [], shownEnded: 0, recent: 0, recentComplete: true, horizonChannel: nil) }
            let done = Set(box.list.filter { model.history.holdsFirst(HistoryModel.Key(channel: $0)) })
            let board = SessionsBoard(model: model.reading, channels: box.list, done: done, floors: model.history.floors, now: Date())
            return HistoryModel.BoardInputs(channels: box.list, shownEnded: board.endedLoaded, recent: board.recent.count, recentComplete: board.recentComplete, horizonChannel: board.horizonChannel)
        }
        model.history.reachedBoardEnd() // the end row is on screen from the first draw
        model.history.showBoard()
        await settle(source)
        XCTAssertTrue(source.asked.contains(key(second)))
        // A third channel appears in the sidebar while the board shows: one message of it arrives.
        model.apply(.delivered([source.message(at: 250, in: third)]))
        box.list.append(third)
        XCTAssertNotNil(model.reading.channels[third])
        let board = SessionsBoard(model: model.reading, channels: box.list, done: [], floors: model.history.floors, now: Date())
        XCTAssertNil(board.horizonChannel, "the new channel has no floor: no horizon")
        // The end row is made again (the ended count changed) and appears.
        model.history.leftBoardEnd()
        model.history.reachedBoardEnd()
        await settle(source)
        XCTAssertTrue(source.asked.contains(key(third)), "the end row asks the new channel's first page")
    }

    /// A relay restart while the board go waits for a channel's floor, after its first page: the go must not write that channel's home after `reset()`, or the go at
    /// `loaded` skips its first page.
    func testARestartWhileTheBoardReadsAHomeAsksThatChannelsFirstPageAgain() async {
        let (model, source) = rig()
        model.history.board = { HistoryModel.BoardInputs(channels: [self.channel, self.second], shownEnded: 0, recent: 0, recentComplete: true, horizonChannel: nil) }
        source.holdBack = true
        model.history.showBoard()
        await until("page 1") { source.asked.count == 1 }
        await settle(source)
        // The next floor reads of `channel`: older()'s after the page (1), then the board's home (2), which waits.
        source.gateChannel = channel
        source.gateCountdown = 2
        source.release()
        await until("the board reads the home") { source.floorGate != nil }
        model.apply(.reset)
        source.held = []
        source.holdBack = false
        source.floorGate?.resume()
        source.floorGate = nil
        await settle(source)
        model.apply(.loaded)
        await settle(source)
        XCTAssertEqual(source.asked, [channel, channel, second].map(key), "every channel's first page again after a restart")
    }

    /// A go that ends on its cap with a `done` page of the horizon channel and no row added, while another channel becomes the horizon: the end row is on screen and
    /// nothing else asks, so another go follows.
    func testABoardGoEndingOnADonePageOfTheHorizonChannelIsFollowedByAnotherWhenAnotherChannelBecomesTheHorizon() async {
        let (model, source) = rig()
        source.script = { key in (10, source.asked.filter { $0 == key }.count >= 6) } // a channel's first message is held by its sixth page
        let listed = [channel, second]
        model.history.board = { [weak model] in
            guard let model else { return HistoryModel.BoardInputs(channels: [], shownEnded: 0, recent: 0, recentComplete: true, horizonChannel: nil) }
            let open = listed.first { !model.history.holdsFirst(HistoryModel.Key(channel: $0)) }
            return HistoryModel.BoardInputs(channels: listed, shownEnded: HistoryModel.endedRows, recent: 0, recentComplete: true, horizonChannel: open)
        }
        model.history.reachedBoardEnd()
        model.history.showBoard()
        await settle(source)
        XCTAssertEqual(source.asked.filter { $0 == key(channel) }.count, 6, "the first go: the first pages, then five of the horizon channel, the last one the first message")
        XCTAssertEqual(source.asked.filter { $0 == key(second) }.count, 6, "the next go pages the channel that became the horizon")
        XCTAssertFalse(model.history.isBoardAsking)
    }

    /// A drop held back since `showBoard()` (the channel left had a page in flight) is taken back by the board's page of that channel: it does not run while the board shows.
    func testAChannelTheBoardPagesTakesBackTheDropHeldSinceTheBoardWasShown() async {
        let (model, source) = rig()
        provide(model, source, [channel], perEnded: 1000)
        source.script = { _ in (10, source.asked.count >= 8) } // the opening goes on until the history ends
        source.holdBack = true
        model.history.show(channel)
        await until("page 1") { source.asked.count == 1 }
        source.release()
        await until("page 2, after the home") { source.asked.count == 2 }
        model.history.showBoard() // the drop of `channel` is held back: its go runs
        source.holdBack = false
        source.release()
        await settle(source)
        XCTAssertGreaterThan(source.asked.count, 3, "the board paged the channel past its home")
        XCTAssertTrue(source.drops.isEmpty, "the board's pages are not dropped while it shows: \(source.drops.map(\.upTo))")
        model.history.show(second)
        await until("the drop on leaving the board") { !source.drops.isEmpty }
        await settle(source)
        XCTAssertEqual(source.drops.map(\.channel), [channel])
        XCTAssertEqual(source.drops.map(\.upTo), [90], "back to the channel's first page")
    }

    /// The left channel's go writes its leave in its defer after the board took it back (the real link answers its floor read after the board's page): the board go
    /// ending on its goal must not drop the pages the board shows.
    func testTheLeftChannelsGoEndingAfterTheBoardPagedItLeavesNoDropWhenTheBoardGoEnds() async {
        let (model, source) = rig()
        provide(model, source, [channel], perEnded: 1, minus: 10) // 20 ended rows from the third page
        source.holdBack = true
        model.history.show(channel)
        await until("page 1") { source.asked.count == 1 }
        source.release()
        await until("page 2, after the home") { source.asked.count == 2 }
        model.history.showBoard() // the go of `channel` has page 2 in flight: its leave is held back
        await settle(source)
        // The link answers a floor read through its own task: the go's read after page 2 comes back after the board, the page's other waiter, asked page 3.
        source.gateChannel = channel
        source.gateCountdown = 1
        source.release() // page 2: the board asks page 3; the go's floor read waits
        await until("page 3, the board's") { source.asked.count == 3 }
        await until("the go reads the floor") { source.floorGate != nil }
        source.floorGate?.resume() // the go ends: its defer must not write the leave again
        source.floorGate = nil
        await settle(source)
        source.release() // page 3: 30 rows, the goal; the board go ends
        await settle(source)
        XCTAssertTrue(model.history.onBoard)
        XCTAssertFalse(model.history.isBoardAsking, "the board go ended on its goal: asked \(source.asked.count), ended \(model.history.board!().shownEnded)")
        XCTAssertTrue(source.drops.isEmpty, "the board's pages are not dropped while it shows: \(source.drops.map(\.upTo))")
        model.history.show(second)
        await until("the drop on leaving the board") { !source.drops.isEmpty }
        await settle(source)
        XCTAssertEqual(source.drops.map(\.channel), [channel], "leaving the board drops the channel back once")
    }

    /// A page the link answers `done` does not need the floor read again after it, but for the board, which shows the horizon the floor gives.
    func testAPageReadsTheFloorAfterItOnlyWhileTheBoardShows() async {
        let (model, source) = rig()
        source.script = { _ in (10, true) }
        model.history.show(channel)
        await settle(source)
        XCTAssertNil(model.history.floors[channel], "a channel shown keeps no floor: the board reads them all when it shows")

        let (other, link) = rig()
        link.script = { _ in (10, true) }
        provide(other, link, [channel])
        link.holdBack = true
        other.history.showBoard()
        await until("the floors are read") { other.history.floors[self.channel] == 100 }
        link.holdBack = false
        link.release()
        await settle(link)
        XCTAssertEqual(other.history.floors[channel], 90, "after a page of the board go")
    }

    func testARestartWithAThreadOpenOnAnotherChannelThanShownAsksItsPageAgain() async {
        let (model, source) = rig()
        model.history.show(channel)
        await settle(source)
        let root = MessageRef(device: source.alice, name: Data(repeating: 50, count: 16))
        let thread = HistoryModel.Key(channel: second, thread: root.hex)
        model.history.open(thread: thread)
        await until("the thread's page") { source.asked.contains(thread) }
        model.apply(.reset)
        model.apply(.loaded)
        await until("asked again") { source.asked.filter { $0 == thread }.count == 2 }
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

    /// Hosts the real `SessionsBoardView` in a window `height` points tall, off screen, over a channel that holds one message already (the board lists the channels the model holds).
    private func hostBoard(_ model: ConversationModel, source: FakeHistory, height: CGFloat) -> NSWindow {
        model.apply(.delivered([source.message(at: 100)]))
        let window = NSWindow(contentRect: NSRect(x: -3000, y: -3000, width: 900, height: height), styleMask: [.titled], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.contentView = NSHostingView(rootView: HostedBoard(model: model))
        window.orderFront(nil)
        return window
    }

    /// The board's end row in a window tall enough for the whole list: reaching it asks the older pages, as the conversation's top does, and the sessions they bring join the
    /// board, until the first message is held. Without the row only the first go runs (the first page and the five after it).
    func testHostedTheBoardsEndRowAsksOlderPagesAtItsEnd() {
        let (model, source) = rigSync()
        source.promptsTo = Data(repeating: 7, count: 32)
        source.script = { _ in (10, source.asked.count >= 9) }
        source.holdBack = true
        let window = hostBoard(model, source: source, height: 20000)
        defer { window.close() }
        for _ in 0..<80 { spinFor(0.05); source.release() }
        XCTAssertEqual(source.asked.count, 9, "the end of the board was on screen, yet asking stopped after \(source.asked.count) pages")
        XCTAssertTrue(model.history.holdsFirst(.init(channel: channel)))
        XCTAssertEqual(model.reading.channels[channel]?.sessions.count, 90, "the sessions of the older pages joined the board")
    }

    /// The opening goes on by itself while fewer than the goal's 20 ended rows are shown, with Ended folded and the end row off screen (a list taller than the window): two goes (five pages and two) of two
    /// ended sessions each, until the history holds its first message, and nothing after it.
    func testHostedTheOpeningBoardGoesOnWhileItsEndIsOffScreenUntilTheHistoryEnds() {
        let (model, source) = rigSync()
        source.promptsTo = Data(repeating: 7, count: 32)
        source.endedPerPage = 2
        source.floors[.init(channel: channel)] = 10000
        source.script = { _ in (6, source.asked.count >= 7) }
        source.holdBack = true
        let window = hostBoard(model, source: source, height: 300)
        defer { window.close() }
        XCTAssertTrue(runBoard(source) { model.history.holdsFirst(.init(channel: self.channel)) && !model.history.isBoardAsking }, "the history was read to its first message: \(source.asked.count) pages")
        XCTAssertEqual(model.history.boardAtEnd, 0, "with no end row on screen")
        runBoard(source, seconds: 0.5) { false }
        XCTAssertEqual(source.asked.count, 7, "the go of five pages and the one of two that holds the first message, and no more")
        XCTAssertLessThan(SessionsBoard.inputs(history: model.history, now: Date()).shownEnded, HistoryModel.endedRows, "precondition: the goal was never reached")
    }

    /// Turns the run loop, drawing the windows and letting the held pages go, until `done` holds, at most `seconds`; false when it did not.
    @discardableResult
    private func runBoard(_ source: FakeHistory, seconds: Double = 10, until done: () -> Bool) -> Bool {
        let end = Date().addingTimeInterval(seconds)
        while !done() {
            if Date() >= end { return false }
            spinFor(0.02)
            source.release()
        }
        return true
    }

    /// Hosts the board in a window 900 points tall over pages of `perPage` ended sessions each and lets it settle on `shown` ended rows with no go running, which is what the go leaves; returns the
    /// model, the stand-in, the window and the ended rows it shows.
    private func endedBoard(perPage: Int, shown expected: Int) -> (model: ConversationModel, source: FakeHistory, window: NSWindow, shown: Int) {
        let (model, source) = rigSync()
        source.promptsTo = Data(repeating: 7, count: 32)
        source.endedPerPage = perPage
        source.floors[.init(channel: channel)] = 10000
        source.script = { _ in (3 * perPage, false) }
        source.holdBack = true
        let window = hostBoard(model, source: source, height: 900)
        let shown = { SessionsBoard.inputs(history: model.history, now: Date()).shownEnded }
        runBoard(source) { shown() == expected && !model.history.isBoardAsking }
        XCTAssertEqual(shown(), expected, "the go ended on \(expected) ended rows, with no page held: \(source.asked.count) pages asked")
        return (model, source, window, shown())
    }

    /// A page that brings more ended sessions than the go's goal ends the go in the turn it is answered, before the window draws the rows: the end row of the short list that the go started
    /// with has not left yet, and the go must not take it for the end of the list it now holds. One page of 30 is the go; the end row asks nothing while the list below it is taller than the window.
    func testHostedOneGoPastTheGoalStopsWhileTheEndRowIsOffScreen() {
        let (_, source, window, shown) = endedBoard(perPage: 30, shown: 30)
        defer { window.close() }
        XCTAssertEqual(shown, 30, "one page of 30 ended sessions is on the board")
        // A second go would be asked by the window's own turns after the first ended, so the board is let run on: nothing more is asked is the check, which no condition can end early.
        runBoard(source, seconds: 0.5) { false }
        XCTAssertEqual(source.asked.count, 1, "the first page passed the goal of \(HistoryModel.endedRows) and the end row is off screen: \(source.asked.count) pages were asked")
    }

    /// Clicks `Show N more` of the board in `window`: the link is the control under the last row, found by its frame, and the click goes through the window's event path. The end row is mounted by it.
    private func clickShowMore(_ window: NSWindow, _ source: FakeHistory) throws {
        let view = try XCTUnwrap(window.contentView)
        window.makeKey()
        var link: CGRect?
        XCTAssertTrue(runBoard(source) {
            let controls = FocusProxies.controls(in: view)
            guard let last = controls.filter({ abs($0.height - 48) < 1 }).map(\.maxY).max() else { return false }
            link = controls.first { $0.minY >= last && $0.height < 24 }
            return link != nil
        }, "the board shows `Show N more`")
        let frame = try XCTUnwrap(link)
        let location = view.convert(NSPoint(x: frame.midX, y: view.isFlipped ? frame.midY : view.bounds.height - frame.midY), to: nil)
        for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
            window.sendEvent(try XCTUnwrap(NSEvent.mouseEvent(with: type, location: location, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                                                              windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1)))
        }
        XCTAssertTrue(runBoard(source) { FocusProxies.controls(in: view).filter { abs($0.height - 48) < 1 }.count > 5 }, "the click showed the rest of the ended rows")
    }

    /// `Show N more` mounts the end row, and scrolling to it asks the next go, which brings one more page of 30. Before the click the 25 rows beyond the five are not drawn and no end row asks.
    func testHostedScrollingToTheEndRowAsksTheNextGo() throws {
        let (model, source, window, _) = endedBoard(perPage: 30, shown: 30)
        defer { window.close() }
        XCTAssertEqual(source.asked.count, 1, "precondition: the first go stopped")
        try clickShowMore(window, source)
        let scroll = try XCTUnwrap(findScrollViews(in: try XCTUnwrap(window.contentView)).first, "the board scrolls")
        // The owner scrolls on until the end: a lazy list's height is an estimate that its rows correct as they are drawn, so one jump to the estimated bottom may stop short of the end row.
        func scrollToTheEnd() {
            let bottom = (scroll.documentView?.frame.height ?? 0) - scroll.contentView.bounds.height
            scroll.contentView.scroll(to: NSPoint(x: 0, y: bottom))
            scroll.reflectScrolledClipView(scroll.contentView)
        }
        scrollToTheEnd()
        let more = runBoard(source) {
            // On until the end row asks, and no further: the next pages are the go's, not the owner's.
            if source.asked.count < 2 { scrollToTheEnd() }
            return SessionsBoard.inputs(history: model.history, now: Date()).shownEnded == 60 && !model.history.isBoardAsking
        }
        XCTAssertTrue(more, "the end row came on screen: the next go brought no second page of 30 (\(source.asked.count) pages asked)")
        // One go, not a chain: a third page would be asked by the turns after the second ended.
        runBoard(source, seconds: 0.5) { false }
        XCTAssertEqual(source.asked.count, 2, "the end row came on screen: one more go, which the page of 30 ends")
        XCTAssertEqual(SessionsBoard.inputs(history: model.history, now: Date()).shownEnded, 60)
    }

    private func findScrollViews(in view: NSView) -> [NSScrollView] {
        ((view as? NSScrollView).map { [$0] } ?? []) + view.subviews.flatMap { findScrollViews(in: $0) }
    }

    /// The same with pages the window draws between (8 ended sessions each): the go stops at the page that passes the goal, the third.
    func testHostedAGoOfSmallPagesStopsAtTheGoalWhileTheEndRowIsOffScreen() {
        let (_, source, window, shown) = endedBoard(perPage: 8, shown: 24)
        defer { window.close() }
        XCTAssertEqual(shown, 24)
        // Nothing more is asked: no condition ends that wait early, so the board runs a short while on.
        runBoard(source, seconds: 0.5) { false }
        XCTAssertEqual(source.asked.count, 3, "three pages of 8 pass the goal of \(HistoryModel.endedRows): \(source.asked.count) pages were asked")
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

/// The real board over the model's channels, shown to the history as the window shows it.
private struct HostedBoard: View {
    let model: ConversationModel

    var body: some View {
        let reading = model.reading
        SessionsBoardView(board: SessionsBoard(reading: reading, history: model.history, now: Date()), look: SessionRowLook(model: reading, icons: [:]), composers: nil, history: model.history,
                          channels: MainWindow.ordered(reading), firstChannel: nil, chosen: nil, compact: false, open: { _ in }, show: { _ in })
            .onAppear {
                model.history.board = { [weak model] in
                    model.map { SessionsBoard.inputs(history: $0.history, now: Date()) } ?? HistoryModel.BoardInputs(channels: [], shownEnded: 0, recent: 0, recentComplete: true, horizonChannel: nil)
                }
                model.history.showBoard()
            }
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
