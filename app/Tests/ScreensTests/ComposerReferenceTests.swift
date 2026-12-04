// What the Files panel's ticks add to a composer (files and GitHub panels design, section 7): references held beside the text and written into the message when
// it is sent, with the absolute paths; the panel's own composers; the bot a new thread is addressed to. Over a stand-in sender; no controller runs.
import Conversation
import Foundation
@testable import Relay
@testable import Screens
import XCTest

@MainActor
final class ComposerReferenceTests: XCTestCase {
    private static func id(_ byte: UInt8) -> Data { Data(repeating: byte, count: 32) }
    private let channel = id(0x3F), mini = id(2), gone = id(4), pico = id(5)
    private var sent: [(Data, OutboxDraft)] = []
    private var outcome: SendOutcome = .queued(name: Data(repeating: 0xE1, count: 16))

    private func devices() -> DevicesModel {
        var s = DevicesState()
        func row(_ b: UInt8, _ kind: DeviceKind, _ active: Bool) -> DeviceRow {
            DeviceRow(id: Self.id(b), kind: kind, label: nil, shortForm: "", adder: .none, position: Int(b), active: active, isThisMac: kind == .app, seenAt: nil,
                      onlyHolderEpochs: 0, addedWhileRemoving: false)
        }
        s.rows = [row(1, .app, true), row(2, .bot, true), row(4, .bot, false), row(5, .bot, true)]
        return DevicesModel(state: s)
    }

    private func composer(thread: String? = nil, panel: Bool = false) -> ComposerModel {
        ComposerModel(channel: channel, thread: thread, panel: panel, conversation: ConversationModel(reading: ReadingModel()), devices: devices()) { [self] channel, draft in
            sent.append((channel, draft))
            return outcome
        }
    }

    private func text(of draft: OutboxDraft) throws -> String {
        let fields = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(draft.content.utf8)) as? [String: Any])
        return try XCTUnwrap((fields["text"] ?? fields["markdown"]) as? String)
    }

    // MARK: the text

    func testReferencesBecomeOneLineOfAbsolutePathsAfterTheText() {
        XCTAssertEqual(Reference.lines(of: [.path("/work/demo/README.md"), .path("/work/demo/src/cli.js")]), "Files: /work/demo/README.md, /work/demo/src/cli.js")
        XCTAssertNil(Reference.lines(of: []))
        XCTAssertEqual(ComposerModel.composed("Fix these", [.path("/w/a")]), "Fix these\n\nFiles: /w/a")
        XCTAssertEqual(ComposerModel.composed("  \n", [.path("/w/a")]), "Files: /w/a", "blanks alone leave the line alone")
        XCTAssertEqual(ComposerModel.composed("Fix these", []), "Fix these", "no reference, no change")
    }

    func testAMessageWithReferencesIsSentAsAPromptWithTheFilesLineAndTheChipsGo() async throws {
        let c = composer()
        c.address(to: mini)
        c.edited("Review these")
        c.add(reference: .path("/work/my project/README.md"))
        c.add(reference: .path("/work/caf\u{E9}/cli.js"))
        XCTAssertEqual(c.references.count, 2)
        await c.submit()?.value
        let (to, draft) = try XCTUnwrap(sent.first)
        XCTAssertEqual(to, channel)
        XCTAssertEqual(draft.kind, 2, "a prompt: the thread starts with the bot")
        XCTAssertEqual(draft.to, mini)
        XCTAssertEqual(try text(of: draft), "Review these\n\nFiles: /work/my project/README.md, /work/caf\u{E9}/cli.js")
        XCTAssertTrue(c.references.isEmpty, "sent: the chips are gone with the text")
        XCTAssertEqual(c.text, "")
    }

    func testReferencesAloneAreAMessage() async throws {
        let c = composer()
        c.address(to: mini)
        XCTAssertFalse(c.canSend)
        c.add(reference: .path("/w/a.ts"))
        XCTAssertTrue(c.canSend, "a ticked file is enough to ask about")
        await c.submit()?.value
        XCTAssertEqual(try text(of: try XCTUnwrap(sent.first).1), "Files: /w/a.ts")
    }

    func testAReferenceIsHeldOnceAndRemoved() {
        let c = composer()
        c.add(reference: .path("/w/a.ts"))
        c.add(reference: .path("/w/a.ts"))
        XCTAssertEqual(c.references, [.path("/w/a.ts")], "the same file twice is one chip")
        c.remove(reference: .path("/w/b.ts"))
        XCTAssertEqual(c.references.count, 1, "removing what is not held changes nothing")
        c.remove(reference: .path("/w/a.ts"))
        XCTAssertTrue(c.references.isEmpty)
        XCTAssertFalse(c.canSend)
    }

    func testAMessageTooLongWithItsReferencesIsNotSentAndKeepsThem() async {
        let c = composer()
        c.address(to: mini)
        c.add(reference: .path("/w/" + String(repeating: "a", count: ComposerModel.sizeLimit)))
        XCTAssertNil(c.submit(), "the line counts toward the frame")
        XCTAssertEqual(c.references.count, 1, "the ticks stay for the owner to untick")
        XCTAssertTrue(sent.isEmpty)
    }

    func testAFailedSendGivesBackTheTextWithItsFilesLine() async throws {
        outcome = .refused("fault")
        let c = composer()
        c.address(to: mini)
        c.edited("Review")
        c.add(reference: .path("/w/a.ts"))
        await c.submit()?.value
        XCTAssertTrue(c.references.isEmpty)
        XCTAssertEqual(c.text, "Review\n\nFiles: /w/a.ts", "the field takes back what was sent, so nothing is lost")
    }

    func testTheSetupWindowHoldsTheMessageWithItsFilesLine() throws {
        let c = composer()
        c.address(to: mini)
        c.edited("Review")
        c.add(reference: .path("/w/a.ts"))
        let held = try XCTUnwrap(c.hold(for: mini))
        XCTAssertEqual(held.text, "Review\n\nFiles: /w/a.ts")
        XCTAssertTrue(c.references.isEmpty, "they went with the message, so the next one does not carry them again")
    }

    func testThePlaceholderAsksForARequestAboutTheSelectedItems() {
        let c = composer()
        c.add(reference: .path("/w/a.ts"))
        XCTAssertEqual(c.placeholder, "Write your request about the selected items")
    }

    // MARK: the panel's composer

    func testANewThreadIsAddressedToTheBotWhenNoOneIsNamed() {
        let c = composer()
        c.address(to: mini)
        XCTAssertEqual(c.label, mini)
        c.address(to: gone)
        XCTAssertEqual(c.label, mini, "a label the owner chose stays")
    }

    func testAnInactiveBotIsNotAddressedAndAThreadsComposerTakesNoLabel() {
        let c = composer()
        c.address(to: gone)
        XCTAssertNil(c.label, "a removed bot is no one to ask")
        let t = composer(thread: "ab12")
        t.address(to: mini)
        XCTAssertNil(t.label, "a thread's prompts go to its own bot")
    }

    func testReferencesMoveToAnotherComposerWhenTheTargetChanges() {
        let (a, b) = (composer(), composer(thread: "ab12"))
        a.add(reference: .path("/w/a.ts"))
        a.hand(over: b)
        XCTAssertTrue(a.references.isEmpty)
        XCTAssertEqual(b.references, [.path("/w/a.ts")])
        b.add(reference: .path("/w/a.ts"))
        XCTAssertEqual(b.references.count, 1)
    }

    func testThePanelsComposerIsNotTheChannelsOrTheThreads() throws {
        let conversation = ConversationModel(reading: ReadingModel())
        let composers = Composers(conversation: conversation, devices: devices()) { _, _ in .ended }
        let channelsOwn = composers.composer(channel: channel)
        let panelsOwn = composers.composer(channel: channel, panel: true)
        XCTAssertFalse(channelsOwn === panelsOwn, "the channel's composer stays as it is today (D3)")
        XCTAssertTrue(panelsOwn === composers.composer(channel: channel, panel: true), "and the panel's is kept as the others are")
        XCTAssertFalse(composers.composer(channel: channel, thread: "ab12") === composers.composer(channel: channel, thread: "ab12", panel: true))
    }

    // MARK: a failed send from the panel

    /// The panel's view re-addresses its composer as soon as `submit` empties the label (`FilesContent`), before the send answers.
    func testAFailedPanelSendGivesTheTextBackAfterTheViewReaddressed() async {
        outcome = .ended
        let c = composer(panel: true)
        c.address(to: mini)
        c.edited("Review")
        c.add(reference: .path("/w/a.ts"))
        let task = c.submit()
        c.address(to: mini)
        await task?.value
        XCTAssertEqual(c.text, "Review\n\nFiles: /w/a.ts", "the failed send gives the field its text back")
        XCTAssertEqual(c.label, mini)
    }

    func testAFailedSendDoesNotWriteOverWhatWasTypedMeanwhile() async {
        outcome = .ended
        let c = composer(panel: true)
        c.address(to: mini)
        c.edited("Review")
        let task = c.submit()
        c.address(to: mini)
        c.edited("another thing")
        await task?.value
        XCTAssertEqual(c.text, "another thing")
    }

    // MARK: a command with ticks

    func testACommandWithTicksIsNotSentAndKeepsTheChipsAndTheText() async {
        let ticks: [Reference] = [.path("/w/a.ts"), .pullRequest(number: 18, title: "T", url: "https://github.com/o/d/pull/18"), .issue(number: 4, title: "T", url: "https://github.com/o/d/issues/4"),
                                  .commit(sha: String(repeating: "a", count: 40), subject: "S")]
        for tick in ticks {
            for command in ["/stop", "!ls"] {
                let c = composer()
                c.address(to: mini)
                c.edited(command)
                c.add(reference: tick)
                XCTAssertNil(c.submit(), command)
                XCTAssertTrue(sent.isEmpty, "the command would reach the bot with the tick's line in it: \(command)")
                XCTAssertEqual(c.notice, "A command takes no ticked items. Untick them to send it.", "whatever kind of item is ticked")
                XCTAssertEqual(c.references, [tick])
                XCTAssertEqual(c.text, command)
            }
        }
    }

    func testACommandWithNoTicksIsSentAsTyped() async throws {
        let c = composer()
        c.address(to: mini)
        c.edited("/stop")
        await c.submit()?.value
        XCTAssertEqual(try text(of: try XCTUnwrap(sent.first).1), "/stop")
    }

    // MARK: the panel's bot changes

    func testTheLabelOfAnEarlierBotIsReplacedByThePanelsBot() {
        let c = composer()
        c.address(to: mini)
        c.address(to: pico)
        XCTAssertEqual(c.label, pico, "the panel is about pico now")
        c.address(to: gone)
        XCTAssertEqual(c.label, pico, "a removed bot is no one to ask")
    }

    func testTicksFromAnotherBotOrFolderDoNotGoAlong() {
        let here = Reference.Source(bot: mini, folder: "/w")
        let c = composer()
        c.add(reference: .path("/w/a.ts"), source: here)
        c.address(to: mini, folder: "/w")
        XCTAssertEqual(c.references.count, 1, "the same bot and folder keep them")
        c.address(to: mini)
        XCTAssertEqual(c.references.count, 1, "a list not read yet says no folder: the bot alone judges")
        c.address(to: mini, folder: "/other")
        XCTAssertTrue(c.references.isEmpty, "another folder of the same bot")
        c.add(reference: .path("/w/a.ts"), source: here)
        c.address(to: pico, folder: "/w")
        XCTAssertTrue(c.references.isEmpty, "another bot, though its folder is spelled the same")
    }

    func testATickFromAnotherPlaceReplacesTheChipsOfTheOldOne() {
        let c = composer()
        c.add(reference: .path("/w/a.ts"), source: .init(bot: mini, folder: "/w"))
        c.add(reference: .path("/p/b.ts"), source: .init(bot: pico, folder: "/p"))
        XCTAssertEqual(c.references, [.path("/p/b.ts")])
    }

    func testAThreadsComposerDropsTicksOfAnotherBotToo() {
        let t = composer(thread: "ab12")
        t.add(reference: .path("/w/a.ts"), source: .init(bot: mini, folder: "/w"))
        t.address(to: pico, folder: "/w")
        XCTAssertTrue(t.references.isEmpty)
    }

    func testTheSourceGoesWithTheTicksToAnotherComposer() {
        let (a, b) = (composer(), composer(thread: "ab12"))
        a.add(reference: .path("/w/a.ts"), source: .init(bot: mini, folder: "/w"))
        a.hand(over: b)
        b.address(to: mini, folder: "/other")
        XCTAssertTrue(b.references.isEmpty)
    }

    func testHandingOverToTheSameComposerKeepsTheChips() {
        let a = composer()
        a.add(reference: .path("/w/a.ts"))
        a.hand(over: a)
        XCTAssertEqual(a.references, [.path("/w/a.ts")], "choosing the selected target again changes nothing")
    }

    // MARK: whose messages a composer draws

    /// A holder for a call that answers when the test says.
    @MainActor private final class Hold {
        var waiter: CheckedContinuation<Void, Never>?
        func wait() async { await withCheckedContinuation { waiter = $0 } }
        func release() { waiter?.resume(); waiter = nil }
    }

    private func outbox(_ name: Data, text: String) -> ChannelsState {
        var state = ChannelsState()
        state.outboxes[channel] = [OutboxItemRow(name: name, kind: 2, to: mini, re: nil, content: ComposerModel.body(prompt: true, text: text), state: .waiting)]
        return state
    }

    func testThePanelsMessageIsNotDrawnInTheChannelsComposer() async {
        let name = Data(repeating: 0xE1, count: 16)
        let composers = Composers(conversation: ConversationModel(reading: ReadingModel()), devices: devices()) { _, _ in .queued(name: name) }
        let channelsOwn = composers.composer(channel: channel)
        let panelsOwn = composers.composer(channel: channel, panel: true)
        panelsOwn.address(to: mini)
        panelsOwn.edited("Review")
        await panelsOwn.submit()?.value
        composers.take(outbox(name, text: "Review"))
        XCTAssertEqual(panelsOwn.rows().count, 1)
        XCTAssertEqual(channelsOwn.rows().count, 0, "the channel's composer draws a message it did not send: \(channelsOwn.rows().map(\.text))")
    }

    func testTheChannelsMessageIsNotDrawnInThePanelsComposer() async {
        let name = Data(repeating: 0xE1, count: 16)
        let composers = Composers(conversation: ConversationModel(reading: ReadingModel()), devices: devices()) { _, _ in .queued(name: name) }
        let channelsOwn = composers.composer(channel: channel)
        let panelsOwn = composers.composer(channel: channel, panel: true)
        channelsOwn.edited("@")
        channelsOwn.pick(mini)
        channelsOwn.edited("Review")
        await channelsOwn.submit()?.value
        composers.take(outbox(name, text: "Review"))
        XCTAssertEqual(channelsOwn.rows().count, 1)
        XCTAssertEqual(panelsOwn.rows().count, 0, "the panel's composer draws a message it did not send: \(panelsOwn.rows().map(\.text))")
    }

    func testAnItemToldWhileThePanelsCallIsInFlightIsNotTheChannelsEither() async {
        let name = Data(repeating: 0xE1, count: 16)
        let hold = Hold()
        let composers = Composers(conversation: ConversationModel(reading: ReadingModel()), devices: devices()) { _, _ in
            await hold.wait()
            return .queued(name: name)
        }
        let channelsOwn = composers.composer(channel: channel)
        let panelsOwn = composers.composer(channel: channel, panel: true)
        panelsOwn.address(to: mini)
        panelsOwn.edited("Review")
        let task = panelsOwn.submit()
        composers.take(outbox(name, text: "Review")) // the outbox effect came before the call's answer
        XCTAssertEqual(channelsOwn.rows().count, 0)
        for _ in 0..<400 where hold.waiter == nil { try? await Task.sleep(for: .milliseconds(5)) }
        hold.release()
        await task?.value
        composers.take(outbox(name, text: "Review"))
        XCTAssertEqual(panelsOwn.rows().map(\.status), [.sending], "the panel's row takes over the item once the call answered")
        XCTAssertEqual(channelsOwn.rows().count, 0)
    }

    func testAComposerMadeAfterThePanelsSendLeavesItsMessageToThePanel() async {
        let name = Data(repeating: 0xE1, count: 16)
        let composers = Composers(conversation: ConversationModel(reading: ReadingModel()), devices: devices()) { _, _ in .queued(name: name) }
        let panelsOwn = composers.composer(channel: channel, panel: true)
        panelsOwn.address(to: mini)
        panelsOwn.edited("Review")
        await panelsOwn.submit()?.value
        composers.take(outbox(name, text: "Review"))
        XCTAssertEqual(composers.composer(channel: channel).rows().count, 0, "a channel's composer opened later")
    }

    func testARefusedPanelMessageDismissedInThePanelShowsInNoComposer() async throws {
        let name = Data(repeating: 0xE1, count: 16)
        let composers = Composers(conversation: ConversationModel(reading: ReadingModel()), devices: devices()) { _, _ in .queued(name: name) }
        let panelsOwn = composers.composer(channel: channel, panel: true)
        panelsOwn.address(to: mini)
        panelsOwn.edited("Review")
        await panelsOwn.submit()?.value
        var state = ChannelsState()
        let item = OutboxItemRow(name: name, kind: 2, to: mini, re: nil, content: ComposerModel.body(prompt: true, text: "Review"), state: .refused)
        (state.outboxes[channel], state.undelivered[channel]) = ([item], [item])
        composers.take(state)
        XCTAssertEqual(panelsOwn.rows().map(\.status), [.notDelivered])
        panelsOwn.dismiss(try XCTUnwrap(panelsOwn.rows().first).id)
        XCTAssertTrue(panelsOwn.rows().isEmpty, "dismissed in the panel")
        composers.take(state) // the refused item stays in `Composers` until the pairing ends
        XCTAssertTrue(composers.composer(channel: channel).rows().isEmpty, "the channel's composer does not claim it")
        XCTAssertTrue(composers.composer(channel: channel).rows().isEmpty)
        XCTAssertTrue(panelsOwn.rows().isEmpty, "nor does the panel's draw it again")
        let thread = composers.composer(channel: channel, thread: "ab12")
        XCTAssertTrue(thread.rows().isEmpty)
    }

    // MARK: a panel call in flight and the channel's own messages (R2b)

    private func item(_ name: Data, _ text: String, _ state: OutboxItemState) -> OutboxItemRow {
        OutboxItemRow(name: name, kind: 2, to: mini, re: nil, content: ComposerModel.body(prompt: true, text: text), state: state)
    }

    private func state(_ items: [OutboxItemRow]) -> ChannelsState {
        var state = ChannelsState()
        state.outboxes[channel] = items
        let refused = items.filter { $0.state == .refused }
        if !refused.isEmpty { state.undelivered[channel] = refused }
        return state
    }

    private let nameA = Data(repeating: 0xA1, count: 16), nameB = Data(repeating: 0xB2, count: 16)

    /// The channel composer's call answers at once with `nameA`; the panel composer's call, the second, waits for `hold`, then answers `nameB`.
    private func rig(_ hold: Hold) -> Composers {
        var calls = 0
        return Composers(conversation: ConversationModel(reading: ReadingModel()), devices: devices()) { [nameA, nameB] _, _ in
            calls += 1
            if calls == 1 { return .queued(name: nameA) }
            await hold.wait()
            return .queued(name: nameB)
        }
    }

    func testAChannelMessageWithTheSameBodyStaysInTheChannelWhileThePanelsCallIsInFlight() async {
        let hold = Hold()
        let composers = rig(hold)
        let main = composers.composer(channel: channel)
        let panel = composers.composer(channel: channel, panel: true)
        main.edited("@")
        main.pick(mini)
        main.edited("continue")
        await main.submit()?.value
        composers.take(state([item(nameA, "continue", .waiting)]))
        XCTAssertEqual(main.rows().map(\.status), [.sending], "the channel draws its pending message")

        panel.address(to: mini)
        panel.edited("continue")
        let task = panel.submit()
        composers.take(state([item(nameA, "continue", .waiting), item(nameB, "continue", .waiting)]))
        XCTAssertEqual(main.rows().count, 1, "during the panel's call the channel's row stays: \(main.rows())")
        for _ in 0..<400 where hold.waiter == nil { try? await Task.sleep(for: .milliseconds(5)) }
        hold.release()
        await task?.value
        XCTAssertEqual(panel.rows().count, 1, "the panel draws its own message once the call answered: \(panel.rows().map(\.text))")
        XCTAssertEqual(main.rows().count, 1, "and the channel keeps its own, before the next outbox effect: \(main.rows().map(\.status))")
        composers.take(state([item(nameA, "continue", .waiting), item(nameB, "continue", .waiting)]))
        XCTAssertEqual(panel.rows().count, 1, "\(panel.rows().map(\.text))")
        XCTAssertEqual(main.rows().count, 1, "\(main.rows().map(\.status))")
    }

    func testAChannelRefusalWithTheSameBodyIsNotDrawnAsThePanelsOwn() async {
        let hold = Hold()
        let composers = rig(hold)
        let main = composers.composer(channel: channel)
        let panel = composers.composer(channel: channel, panel: true)
        main.edited("@")
        main.pick(mini)
        main.edited("continue")
        await main.submit()?.value
        composers.take(state([item(nameA, "continue", .waiting)]))

        panel.address(to: mini)
        panel.edited("continue")
        let task = panel.submit()
        composers.take(state([item(nameA, "continue", .refused), item(nameB, "continue", .waiting)]))
        XCTAssertEqual(main.rows().map(\.status), [.notDelivered], "the channel's refusal during the panel's call: \(main.rows().map(\.status))")
        for _ in 0..<400 where hold.waiter == nil { try? await Task.sleep(for: .milliseconds(5)) }
        hold.release()
        await task?.value
        composers.take(state([item(nameA, "continue", .refused), item(nameB, "continue", .waiting)]))
        XCTAssertEqual(panel.rows().map(\.status), [.sending], "the panel does not draw the channel's refusal as its own: \(panel.rows().map(\.status))")
        XCTAssertEqual(main.rows().map(\.status), [.notDelivered])
    }

    /// R2a, kept as a guard: a refused New thread message of the panel is drawn when New thread is picked again, and nowhere else.
    func testARefusedNewThreadRowIsKeptForWhenNewThreadIsPickedAgain() async {
        let hold = Hold()
        var calls = 0
        let composers = Composers(conversation: ConversationModel(reading: ReadingModel()), devices: devices()) { [nameB] _, _ in
            calls += 1
            await hold.wait()
            return .queued(name: nameB)
        }
        let newThread = composers.composer(channel: channel, panel: true)
        newThread.address(to: mini)
        newThread.edited("Review")
        let task = newThread.submit()
        newThread.address(to: mini) // the view addresses it again at once
        let other = composers.composer(channel: channel, thread: "ab12", panel: true) // the picker moved to thread ab12
        newThread.hand(over: other)
        for _ in 0..<400 where hold.waiter == nil { try? await Task.sleep(for: .milliseconds(5)) }
        hold.release()
        await task?.value
        composers.take(state([item(nameB, "Review", .refused)]))
        XCTAssertTrue(other.rows().isEmpty)
        XCTAssertTrue(composers.composer(channel: channel).rows().isEmpty, "the channel's composer")
        XCTAssertTrue(composers.composer(channel: channel, thread: "ab12").rows().isEmpty, "the thread's composer")
        XCTAssertTrue(composers.composer(channel: channel, panel: true) === newThread)
        XCTAssertEqual(newThread.rows().map(\.status), [.notDelivered], "the refused row is there when New thread is picked again")
        XCTAssertEqual(newThread.rows().map(\.text), ["Review"])
        XCTAssertEqual(calls, 1)
    }

    // MARK: a failed send restores only the panel's own text (R2e)

    func testAFailedChannelSendDoesNotWriteOverAFreshLabelOfTheSameBot() async {
        outcome = .ended
        let c = composer()
        c.edited("@")
        c.pick(mini)
        c.edited("Review")
        let task = c.submit()
        c.edited("@")
        c.pick(mini) // the owner chose the same bot again while the send was in flight
        await task?.value
        XCTAssertEqual(c.text, "", "the channel's composer gives nothing back over what the owner is writing")
        XCTAssertEqual(c.label, mini)
    }

    // MARK: the picker hands the text and the files over with the ticks (R2f)

    func testHandingOverMovesTheTypedTextAndTheFilesToAnEmptyComposer() async {
        let (a, b) = (composer(), composer(thread: "ab12"))
        a.address(to: mini)
        a.edited("Look at this")
        await a.attach([.named(Data("x".utf8), "x.txt")]).value
        XCTAssertEqual(a.attachments.count, 1)
        a.add(reference: .path("/w/a.ts"))
        a.hand(over: b)
        XCTAssertEqual(b.text, "Look at this")
        XCTAssertEqual(b.attachments.map(\.name), ["x.txt"])
        XCTAssertEqual(b.references, [.path("/w/a.ts")])
        XCTAssertEqual(a.text, "", "the hidden composer holds nothing the owner cannot see")
        XCTAssertTrue(a.attachments.isEmpty)
        XCTAssertTrue(a.references.isEmpty)
    }

    func testHandingOverLeavesWhatTheTargetHoldsAndKeepsWhatCouldNotMove() async {
        let (a, b) = (composer(), composer())
        b.edited("already here")
        await b.attach([.named(Data("y".utf8), "y.txt")]).value
        a.address(to: mini)
        a.edited("Look at this")
        await a.attach([.named(Data("x".utf8), "x.txt")]).value
        a.hand(over: b)
        XCTAssertEqual(b.text, "already here", "never written over")
        XCTAssertEqual(b.attachments.map(\.name), ["y.txt"])
        XCTAssertEqual(a.text, "Look at this", "what the target would lose stays where it is")
        XCTAssertEqual(a.attachments.map(\.name), ["x.txt"])
    }
}
