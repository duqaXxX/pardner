// What the Delete entries offer and the alert says (deletion design 3.8): which message offers what, the four texts, the extra sentence of a turn at work,
// what Delete hands the controller, and where the choice goes when its channel is deleted. Synthetic content.
import AppKit
import Conversation
import Foundation
@testable import Relay
@testable import Screens
import SwiftUI
import XCTest

@MainActor
final class DeletionModelTests: XCTestCase {
    private var fixture = ScrollFixture()
    private var alice: Data { fixture.alice }
    private var bot: Data { fixture.bot }

    /// The fixture's model with alice as the person's own app, as the Devices list names her.
    private var model: ReadingModel {
        var m = fixture.model
        m.setOwnDevices([alice])
        return m
    }

    private func message(_ ref: MessageRef, in model: ReadingModel) throws -> Message {
        try XCTUnwrap(model.channels[fixture.channel]?.messages.first { $0.ref == ref })
    }

    func testAMessageOffersDeleteOnlyWhenOneOfThePersonsDevicesWroteIt() throws {
        let root = fixture.put(2, alice, ["text": "fix it"], to: bot)
        let answer = fixture.put(1, bot, ["markdown": "Done.", "thread": root.hex], re: root)
        let stranger = Data(repeating: 9, count: 32)
        let word = fixture.put(1, stranger, ["markdown": "hi"])
        let removed = Data(repeating: 7, count: 32)
        let old = fixture.put(1, removed, ["markdown": "from an app since removed"])
        let m = model
        XCTAssertEqual(DeletionModel.entry(for: try message(root, in: m), in: m, devices: [alice, bot]), .thread, "the root of a thread offers the thread")
        XCTAssertEqual(DeletionModel.entry(for: try message(answer, in: m), in: m, devices: [alice, bot]), .message, "a bot's message counts as the person's")
        XCTAssertNil(DeletionModel.entry(for: try message(answer, in: m), in: m, devices: [alice]), "no bot the log names")
        XCTAssertNil(DeletionModel.entry(for: try message(word, in: m), in: m, devices: [alice, bot]), "nobody's of the person's")
        XCTAssertEqual(DeletionModel.entry(for: try message(old, in: m), in: m, devices: [alice, bot, removed]), .message, "a device the log names, though it is removed and the reading counts no more apps than the active")
        XCTAssertNil(DeletionModel.entry(for: try message(old, in: m), in: m, devices: [alice, bot]))
    }

    func testATextThatOpenedNoThreadOffersTheMessageAndOneWithRepliesTheThread() throws {
        let alone = fixture.put(1, alice, ["markdown": "just a note"])
        let opened = fixture.put(1, alice, ["markdown": "a question"])
        fixture.put(1, alice, ["markdown": "a reply", "thread": opened.hex])
        let m = model
        XCTAssertEqual(DeletionModel.entry(for: try message(alone, in: m), in: m, devices: [alice]), .message)
        XCTAssertEqual(DeletionModel.entry(for: try message(opened, in: m), in: m, devices: [alice]), .thread)
    }

    func testTheFourTextsAreThoseOfTheDesignAndATurnAtWorkAddsItsSentence() throws {
        let root = fixture.put(2, alice, ["text": "fix it"], to: bot)
        let again = fixture.put(2, alice, ["text": "and more", "thread": root.hex], to: bot)
        let removed = "removed from all your devices and from the relay. This cannot be undone."
        let m = model
        let deletions = DeletionModel()
        deletions.request(try message(again, in: m), as: .message, in: m)
        XCTAssertEqual(deletions.ask?.title, "Delete this message?")
        XCTAssertEqual(deletions.ask?.text, "The bot's answer is deleted with it. Both are \(removed)", "a prompt is the whole exchange")
        deletions.request(try message(root, in: m), as: .thread, in: m)
        XCTAssertEqual(deletions.ask?.title, "Delete this thread?")
        XCTAssertEqual(deletions.ask?.text, "Every message in it, the bot's answers included, is \(removed)")
        deletions.request(try XCTUnwrap(m.channels[fixture.channel]))
        XCTAssertEqual(deletions.ask?.title, "Delete this channel?")
        XCTAssertEqual(deletions.ask?.text, "Every thread and message in it is \(removed)")
        XCTAssertEqual(deletions.ask?.targets, [])
    }

    func testAMessageThatIsNoPromptHasTheShortText() throws {
        let note = fixture.put(1, alice, ["markdown": "just a note"])
        let m = model
        let deletions = DeletionModel()
        deletions.request(try message(note, in: m), as: .message, in: m)
        XCTAssertEqual(deletions.ask?.text, "It is removed from all your devices and from the relay. This cannot be undone.")
        XCTAssertEqual(deletions.ask?.targets, [note])
        deletions.cancel()
        XCTAssertNil(deletions.ask, "Cancel, or Esc, deletes nothing")
    }

    func testARunningPromptAThreadAtWorkAndAnAnswerBeingWrittenSayTheSessionIsWorking() throws {
        let root = fixture.put(2, alice, ["text": "fix it"], to: bot)
        let tail = " A session is working here. Deleting stops it."
        let idle = model
        let deletions = DeletionModel()
        deletions.request(try message(root, in: idle), as: .thread, in: idle)
        XCTAssertFalse(deletions.ask?.text.hasSuffix(tail) ?? true, "nothing runs yet")
        fixture.put(3, bot, [:], re: root)
        let running = model
        deletions.request(try message(root, in: running), as: .thread, in: running)
        XCTAssertTrue(deletions.ask?.text.hasSuffix(tail) ?? false, "a thread at work")
        deletions.request(try XCTUnwrap(running.channels[fixture.channel]))
        XCTAssertTrue(deletions.ask?.text.hasSuffix(tail) ?? false, "a channel with a thread at work")
        let parts = MessageRef(device: bot, name: root.answerName)
        fixture.put(4, bot, ["markdown": "Run", "thread": root.hex], re: parts)
        let writing = model
        guard case .answer(let group)? = writing.channels[fixture.channel]?.threads[root.hex]?.items.last else { return XCTFail("no answer being written") }
        deletions.request(group, in: fixture.channel, working: true)
        XCTAssertEqual(deletions.ask?.targets, [parts], "the answer's own name, which its parts name")
        XCTAssertTrue(deletions.ask?.text.hasSuffix(tail) ?? false, "an answer not yet whole, in a thread at work")
        deletions.request(group, in: fixture.channel, working: false)
        XCTAssertFalse(deletions.ask?.text.hasSuffix(tail) ?? true, "an answer whose turn was cut is no work: nothing is stopped")
    }

    func testAThreadListsItsRootAlone() throws {
        let root = fixture.put(2, alice, ["text": "fix it"], to: bot)
        fixture.put(3, bot, [:], re: root)
        fixture.put(2, alice, ["text": "more", "thread": root.hex], to: bot)
        let m = model
        let deletions = DeletionModel()
        deletions.request(try message(root, in: m), as: .thread, in: m)
        XCTAssertEqual(deletions.ask?.targets, [root], "the relay erases the members, a device drops the ones it holds")
    }

    // MARK: a piece of the bot's reply deletes the exchange (D8)

    private func task(_ title: String, in root: MessageRef, re prompt: MessageRef) -> MessageRef {
        fixture.put(1, bot, ["thread": root.hex, "say": "task", "task": ["title": title, "status": "complete", "details": NSNull(), "output": NSNull(), "task": false,
                                                                          "message": false, "calls": 0, "preview": NSNull(), "startedAt": NSNull()] as [String: Any]], re: prompt)
    }

    private func answerGroup(_ m: ReadingModel, _ root: MessageRef) throws -> AnswerGroup {
        let items = try XCTUnwrap(m.channels[fixture.channel]?.threads[root.hex]?.items)
        return try XCTUnwrap(items.compactMap { if case .answer(let a) = $0 { a } else { nil } }.last)
    }

    func testAPieceOfAReplyToTheRootPromptDeletesTheThread() throws {
        let root = fixture.put(2, alice, ["text": "fix it"], to: bot)
        fixture.put(3, bot, [:], re: root)
        _ = task("Edit(a.swift)", in: root, re: root)
        fixture.put(5, bot, ["thread": root.hex, "markdown": "Done."], re: root)
        let m = model
        let thread = try XCTUnwrap(m.channels[fixture.channel]?.threads[root.hex])
        let deletions = DeletionModel()
        guard case .line(let work)? = thread.items.first(where: { if case .line = $0 { true } else { false } }) else { return XCTFail("no line") }
        let lineEntry = try XCTUnwrap(deletions.menuEntry(replyTo: thread.prompt(named: work.prompt), in: thread, of: m, devices: [alice, bot]))
        XCTAssertEqual(lineEntry.title, "Delete…")
        lineEntry.run()
        XCTAssertEqual(deletions.ask?.title, "Delete this thread?", "the root's exchange is the whole thread, whatever it holds")
        XCTAssertEqual(deletions.ask?.text, "Every message in it, the bot's answers included, is removed from all your devices and from the relay. This cannot be undone.")
        XCTAssertEqual(deletions.ask?.targets, [root], "the root alone: the relay erases the thread's members")
        let group = try answerGroup(m, root)
        XCTAssertEqual(thread.prompt(of: group), root, "a whole answer names its prompt")
        try XCTUnwrap(deletions.menuEntry(for: group, in: thread, of: m, devices: [alice, bot])).run()
        XCTAssertEqual(deletions.ask?.title, "Delete this thread?")
        XCTAssertNil(deletions.menuEntry(replyTo: root, in: thread, of: m, devices: [bot]), "the prompt is none of the person's devices'")
        XCTAssertNil(deletions.menuEntry(replyTo: nil, in: thread, of: m, devices: [alice, bot]), "a piece tied to no prompt")
    }

    func testAPieceOfAReplyToALaterPromptDeletesThatPromptAndItsClosure() throws {
        let root = fixture.put(2, alice, ["text": "fix it"], to: bot)
        fixture.put(3, bot, [:], re: root)
        fixture.put(5, bot, ["thread": root.hex, "markdown": "Done."], re: root)
        let again = fixture.put(2, alice, ["text": "and more", "thread": root.hex], to: bot)
        fixture.put(3, bot, [:], re: again)
        let m = model
        let thread = try XCTUnwrap(m.channels[fixture.channel]?.threads[root.hex])
        let deletions = DeletionModel()
        try XCTUnwrap(deletions.menuEntry(replyTo: again, in: thread, of: m, devices: [alice, bot])).run()
        XCTAssertEqual(deletions.ask?.title, "Delete this exchange?")
        XCTAssertEqual(deletions.ask?.targets, [again], "the prompt alone, as its own Delete… lists; the closure takes the rest")
        XCTAssertTrue(deletions.ask?.text.hasSuffix(" A session is working here. Deleting stops it.") ?? false, "its turn is at work")
        try XCTUnwrap(deletions.menuEntry(replyTo: root, in: thread, of: m, devices: [alice, bot])).run()
        XCTAssertEqual(deletions.ask?.title, "Delete this thread?", "the root takes the thread")
        XCTAssertEqual(deletions.ask?.targets, [root], "the root alone: the relay erases the thread's members")
    }

    /// The answer's parts, which name the answer (`answerName` of the prompt) and not the prompt, as the bot writes them before the answer is placed.
    @discardableResult
    private func write(_ text: String, answering prompt: MessageRef, in root: MessageRef) -> MessageRef {
        let answer = MessageRef(device: bot, name: prompt.answerName)
        fixture.put(4, bot, ["markdown": text, "thread": root.hex], re: answer)
        return answer
    }

    private func threadOf(_ m: ReadingModel, _ root: MessageRef) throws -> MessageThread {
        try XCTUnwrap(m.channels[fixture.channel]?.threads[root.hex])
    }

    func testAnAnswerBeingWrittenIsTiedToItsPromptByItsName() throws {
        let root = fixture.put(2, alice, ["text": "fix it"], to: bot)
        fixture.put(3, bot, [:], re: root)
        let parts = write("Run", answering: root, in: root)
        let m = model
        let group = try answerGroup(m, root)
        XCTAssertFalse(group.done)
        XCTAssertEqual(group.ref, parts)
        XCTAssertEqual(try threadOf(m, root).prompt(of: group), root, "its parts name the answer, which is named after the prompt")
        let deletions = DeletionModel()
        try XCTUnwrap(deletions.menuEntry(for: group, in: try threadOf(m, root), of: m, devices: [alice, bot])).run()
        XCTAssertEqual(deletions.ask?.title, "Delete this thread?")
        XCTAssertTrue(deletions.ask?.text.hasSuffix(" A session is working here. Deleting stops it.") ?? false)
    }

    func testWithTwoPromptsOneAtWorkAndOneQueuedTheFirstsAnswerBeingWrittenOffersTheFirstsExchange() throws {
        let root = fixture.put(2, alice, ["text": "fix it"], to: bot)
        fixture.put(3, bot, [:], re: root)
        let first = write("Run", answering: root, in: root)
        let again = fixture.put(2, alice, ["text": "and more", "thread": root.hex], to: bot)
        fixture.put(3, bot, [:], re: again) // the bot starts every prompt it reads: this one runs in the app's reading, and is queued in the bot
        let m = model
        let thread = try threadOf(m, root)
        XCTAssertEqual(thread.prompts[again], .running)
        XCTAssertEqual(thread.queued, [again])
        let group = try answerGroup(m, root)
        XCTAssertEqual(group.ref, first)
        let deletions = DeletionModel()
        try XCTUnwrap(deletions.menuEntry(for: group, in: thread, of: m, devices: [alice, bot])).run()
        XCTAssertEqual(deletions.ask?.title, "Delete this thread?", "the first prompt is the root")
        XCTAssertEqual(deletions.ask?.targets, [root], "the root alone: the relay erases the thread's members")
        XCTAssertTrue(deletions.ask?.text.hasSuffix(" A session is working here. Deleting stops it.") ?? false)
        deletions.request(try message(again, in: m), as: .message, in: m)
        XCTAssertTrue(deletions.ask?.text.hasSuffix(" A session is working here. Deleting stops it.") ?? false, "deleting a queued prompt stops its thread's turn at work")
        deletions.request(exchange: again, in: thread, of: m)
        XCTAssertEqual(deletions.ask?.targets, [again])
        XCTAssertTrue(deletions.ask?.text.hasSuffix(" A session is working here. Deleting stops it.") ?? false, "the same for the exchange of a queued prompt")
    }

    func testAnAnswerBeingWrittenOfALaterPromptTakesThatPromptNotTheOneQueuedAfterIt() throws {
        let root = fixture.put(2, alice, ["text": "fix it"], to: bot)
        fixture.put(3, bot, [:], re: root)
        fixture.put(5, bot, ["thread": root.hex, "markdown": "Done."], re: root)
        let second = fixture.put(2, alice, ["text": "and more", "thread": root.hex], to: bot)
        fixture.put(3, bot, [:], re: second)
        write("Run", answering: second, in: root)
        let third = fixture.put(2, alice, ["text": "and again", "thread": root.hex], to: bot)
        fixture.put(3, bot, [:], re: third)
        let m = model
        let thread = try threadOf(m, root)
        let group = try XCTUnwrap(thread.items.compactMap { if case .answer(let a) = $0, !a.done { a } else { nil } }.last)
        XCTAssertEqual(thread.prompt(of: group), second)
        let deletions = DeletionModel()
        try XCTUnwrap(deletions.menuEntry(for: group, in: thread, of: m, devices: [alice, bot])).run()
        XCTAssertEqual(deletions.ask?.title, "Delete this exchange?")
        XCTAssertEqual(deletions.ask?.targets, [second])
        XCTAssertTrue(deletions.ask?.text.hasSuffix(" A session is working here. Deleting stops it.") ?? false)
    }

    func testACutAnswerIsTiedToItsOwnPromptWhileALaterOneIsAtWork() throws {
        let root = fixture.put(2, alice, ["text": "fix it"], to: bot)
        fixture.put(3, bot, [:], re: root)
        fixture.put(5, bot, ["thread": root.hex, "markdown": "Done."], re: root)
        let second = fixture.put(2, alice, ["text": "and more", "thread": root.hex], to: bot)
        fixture.put(3, bot, [:], re: second)
        write("Run", answering: second, in: root)
        fixture.put(6, bot, [:], re: second)
        let third = fixture.put(2, alice, ["text": "and again", "thread": root.hex], to: bot)
        fixture.put(3, bot, [:], re: third)
        let m = model
        let thread = try threadOf(m, root)
        XCTAssertEqual(thread.prompts[second], .cut)
        XCTAssertEqual(thread.prompts[third], .running)
        let group = try XCTUnwrap(thread.items.compactMap { if case .answer(let a) = $0, !a.done { a } else { nil } }.last)
        XCTAssertEqual(thread.prompt(of: group), second, "by its name, not by the prompt that runs")
        let deletions = DeletionModel()
        try XCTUnwrap(deletions.menuEntry(for: group, in: thread, of: m, devices: [alice, bot])).run()
        XCTAssertEqual(deletions.ask?.title, "Delete this exchange?")
        XCTAssertEqual(deletions.ask?.targets, [second])
        XCTAssertFalse(deletions.ask?.text.hasSuffix(" A session is working here. Deleting stops it.") ?? true, "a cut prompt is no work")
    }

    func testAnAnswerWhoseNameNoPromptOfTheThreadGivesIsDeletedAlone() throws {
        let root = fixture.put(2, alice, ["text": "fix it"], to: bot)
        fixture.put(3, bot, [:], re: root)
        let parts = MessageRef(device: bot, name: Data(repeating: 0xAA, count: 16))
        fixture.put(4, bot, ["markdown": "Run", "thread": root.hex], re: parts)
        let m = model
        let thread = try threadOf(m, root)
        let group = try answerGroup(m, root)
        XCTAssertNil(thread.prompt(of: group))
        let deletions = DeletionModel()
        try XCTUnwrap(deletions.menuEntry(for: group, in: thread, of: m, devices: [alice, bot])).run()
        XCTAssertEqual(deletions.ask?.title, "Delete this message?")
        XCTAssertEqual(deletions.ask?.targets, [parts])
    }

    func testABotPieceWhosePromptIsNoneOfThePersonsDevicesKeepsItsOwnDeleteAndANonBotMessageHasNoExchange() throws {
        let root = fixture.put(2, alice, ["text": "fix it"], to: bot)
        fixture.put(3, bot, [:], re: root)
        let notice = fixture.put(1, bot, ["markdown": "Stopped.", "say": "notice", "thread": root.hex], re: root)
        let parts = write("Run", answering: root, in: root)
        let aside = fixture.put(1, alice, ["markdown": "a thought", "thread": root.hex], re: root)
        let m = model
        let thread = try threadOf(m, root)
        let deletions = DeletionModel()
        try XCTUnwrap(deletions.menuEntry(for: try message(notice, in: m), in: m, devices: [bot])).run()
        XCTAssertEqual(deletions.ask?.title, "Delete this message?", "the prompt is alice's, whose device is not the person's here")
        XCTAssertEqual(deletions.ask?.targets, [notice])
        try XCTUnwrap(deletions.menuEntry(for: try answerGroup(m, root), in: thread, of: m, devices: [bot])).run()
        XCTAssertEqual(deletions.ask?.title, "Delete this message?")
        XCTAssertEqual(deletions.ask?.targets, [parts])
        try XCTUnwrap(deletions.menuEntry(for: try message(aside, in: m), in: m, devices: [alice, bot])).run()
        XCTAssertEqual(deletions.ask?.title, "Delete this message?", "a person's own text is not a piece of the bot's reply")
        XCTAssertEqual(deletions.ask?.targets, [aside])
    }

    func testAClosedFoldOfFinishedCallsTakesTheExchangeOfItsLinesPrompt() throws {
        let root = fixture.put(2, alice, ["text": "fix it"], to: bot)
        fixture.put(3, bot, [:], re: root)
        let again = fixture.put(2, alice, ["text": "and more", "thread": root.hex], to: bot)
        fixture.put(3, bot, [:], re: again)
        for n in 0..<2 {
            fixture.put(1, bot, ["thread": root.hex, "say": "task", "task": ["title": "Bash: ls \(n)", "status": "complete", "details": NSNull(), "output": NSNull(), "task": false,
                                                                             "message": false, "calls": 0, "preview": NSNull(), "startedAt": NSNull(), "fold": ["Ran {n} shell command", "Ran {n} shell commands"]] as [String: Any]], re: again)
        }
        let m = model
        let thread = try threadOf(m, root)
        let rows = ThreadRows.build(thread, isSystem: { _ in false }, isOpen: { _ in false })
        guard let fold = rows.compactMap({ if case .fold(let f) = $0.content { f } else { nil } }).first else { return XCTFail("no fold") }
        XCTAssertEqual(fold.lines.count, 2)
        let deletions = DeletionModel()
        try XCTUnwrap(deletions.menuEntry(replyTo: fold.lines.first?.prompt, in: thread, of: m, devices: [alice, bot])).run()
        XCTAssertEqual(deletions.ask?.title, "Delete this exchange?")
        XCTAssertEqual(deletions.ask?.targets, [again])
    }

    func testABotsMessageThatNamesItsPromptOffersTheExchangeAndOneThatNamesNoneItself() throws {
        let root = fixture.put(2, alice, ["text": "fix it"], to: bot)
        fixture.put(3, bot, [:], re: root)
        let line = task("Edit(a.swift)", in: root, re: root)
        let notice = fixture.put(1, bot, ["markdown": "Stopped.", "say": "notice", "thread": root.hex])
        let m = model
        let deletions = DeletionModel()
        try XCTUnwrap(deletions.menuEntry(for: try message(line, in: m), in: m, devices: [alice, bot])).run()
        XCTAssertEqual(deletions.ask?.title, "Delete this thread?", "the line answers the root")
        try XCTUnwrap(deletions.menuEntry(for: try message(notice, in: m), in: m, devices: [alice, bot])).run()
        XCTAssertEqual(deletions.ask?.title, "Delete this message?", "no `re`, so no prompt to tie it to")
        XCTAssertEqual(deletions.ask?.targets, [notice])
    }

    func testAfterTheExchangeIsDeletedNoThreadIsLeftRunning() throws {
        let root = fixture.put(2, alice, ["text": "fix it"], to: bot)
        let start = fixture.put(3, bot, [:], re: root)
        let line = task("Edit(a.swift)", in: root, re: root)
        let parts = MessageRef(device: bot, name: root.answerName)
        let part = fixture.put(4, bot, ["markdown": "Run", "thread": root.hex], re: parts)
        var m = model
        XCTAssertEqual(m.channels[fixture.channel]?.threads[root.hex]?.state, .running)
        let thread = try XCTUnwrap(m.channels[fixture.channel]?.threads[root.hex])
        let deletions = DeletionModel()
        try XCTUnwrap(deletions.menuEntry(replyTo: thread.prompt(named: root), in: thread, of: m, devices: [alice, bot])).run()
        XCTAssertEqual(deletions.ask?.targets, [root], "the root alone: the link tells the screens what the deletion's closure covers")
        m.take(view: .object(["do": .string("deletion"), "channel": .bytes(fixture.channel), "scope": .string("messages"),
                              "covered": .array([root, start, line, part, parts].map { .object(["device": .bytes($0.device), "name": .bytes($0.name)]) })]))
        XCTAssertTrue(m.channels[fixture.channel]?.threads.values.allSatisfy { $0.state == .idle } ?? true, "the prompt is gone with its exchange, so nothing is held running")
        XCTAssertNil(m.channels[fixture.channel]?.threads[root.hex])
    }

    func testTheThreadPanelsMenuOffersDeleteThreadWhereThePersonsDevicesWroteTheRoot() throws {
        let root = fixture.put(2, alice, ["text": "fix it"], to: bot)
        let m = model
        let thread = try XCTUnwrap(m.channels[fixture.channel]?.threads[root.hex])
        let deletions = DeletionModel()
        let entry = try XCTUnwrap(deletions.menuEntry(forThread: thread, in: m, devices: [alice]))
        XCTAssertEqual(entry.title, "Delete Thread…")
        entry.run()
        XCTAssertEqual(deletions.ask?.title, "Delete this thread?")
        XCTAssertEqual(deletions.ask?.targets, [root])
        XCTAssertNil(deletions.menuEntry(forThread: thread, in: m, devices: [bot]), "a root none of the person's devices wrote")
    }

    private final class Box: @unchecked Sendable {
        private let lock = NSLock()
        private var seen: [(Data, [MessageReference]?)] = []
        var calls: [(Data, [MessageReference]?)] { lock.withLock { seen } }
        func add(_ channel: Data, _ targets: [MessageReference]?) { lock.withLock { seen.append((channel, targets)) } }
    }

    func testDeleteHandsTheControllerTheMessagesOrTheChannelAndAFailureIsToldOnce() async throws {
        let note = fixture.put(1, alice, ["markdown": "just a note"])
        let refused = fixture.put(1, alice, ["markdown": "one the controller cannot take"])
        let m = model
        let box = Box()
        let done = expectation(description: "three deletions")
        done.expectedFulfillmentCount = 3
        let deletions = DeletionModel { channel, targets in
            box.add(channel, targets)
            defer { done.fulfill() }
            return targets?.contains { $0.name == refused.name } == true ? .refused("not-ready") : .queued(name: Data(count: 16))
        }
        deletions.request(try message(note, in: m), as: .message, in: m)
        let ask = try XCTUnwrap(deletions.ask)
        deletions.cancel() // the alert's dismissal may come before its button's action: the ask it showed is what is deleted
        deletions.confirm(ask)
        deletions.request(try XCTUnwrap(m.channels[fixture.channel]))
        deletions.confirm(try XCTUnwrap(deletions.ask))
        deletions.request(try message(refused, in: m), as: .message, in: m)
        deletions.confirm(try XCTUnwrap(deletions.ask))
        await fulfillment(of: [done], timeout: 5)
        XCTAssertEqual(box.calls.count, 3)
        XCTAssertEqual(box.calls.map(\.0), [fixture.channel, fixture.channel, fixture.channel])
        XCTAssertTrue(box.calls.contains { $0.1 == [MessageReference(device: note.device, name: note.name)] })
        XCTAssertTrue(box.calls.contains { $0.1 == nil }, "a whole channel names no message")
        for _ in 0..<50 where deletions.failure == nil { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(deletions.failure, .later, "the controller refused the last one, which can pass")
        deletions.acknowledge()
        XCTAssertNil(deletions.failure)
        XCTAssertNil(deletions.ask)
    }

    /// The words of the second alert follow why the deletion was not taken (ledger, unit 4, row 13).
    func testAFailureSaysWhetherItCanPassAndANotSavedSaysWhatHappened() async throws {
        let note = fixture.put(1, alice, ["markdown": "just a note"])
        let m = model
        let cases: [(SendOutcome, DeletionModel.Failure?, String, String)] = [
            (.refused("not-ready"), .later, "Could not delete", "Pardner could not delete it. Try again in a moment."),
            (.ended, .later, "Could not delete", "Pardner could not delete it. Try again in a moment."),
            (.refused("bad-input"), .never, "Could not delete", "Pardner cannot delete it."),
            (.refused("not-member"), .never, "Could not delete", "Pardner cannot delete it."),
            (.refused("fault"), .never, "Could not delete", "Pardner cannot delete it."),
            (.notSaved, .notSaved, "Deletion not saved", "It is gone from this Mac for now, but may come back after Pardner restarts."),
            (.queued(name: Data(count: 16)), nil, "", ""),
        ]
        for (outcome, failure, title, text) in cases {
            let deletions = DeletionModel { _, _ in outcome }
            deletions.request(try message(note, in: m), as: .message, in: m)
            deletions.confirm(try XCTUnwrap(deletions.ask))
            for _ in 0..<(failure == nil ? 5 : 50) where failure == nil || deletions.failure == nil { try await Task.sleep(for: .milliseconds(20)) }
            XCTAssertEqual(deletions.failure, failure, "\(outcome)")
            if let failure {
                XCTAssertEqual(failure.title, title)
                XCTAssertEqual(failure.text, text)
            }
        }
    }

    /// A deletion that is queued says nothing: the failure another deletion left on screen stays until it is answered (ledger, unit 4, row 16).
    func testAQueuedDeletionLeavesAnotherOnesFailureOnScreen() async throws {
        let note = fixture.put(1, alice, ["markdown": "just a note"])
        let m = model
        let box = Box()
        let deletions = DeletionModel { channel, targets in
            box.add(channel, targets)
            return box.calls.count == 1 ? .refused("not-ready") : .queued(name: Data(count: 16))
        }
        deletions.request(try message(note, in: m), as: .message, in: m)
        deletions.confirm(try XCTUnwrap(deletions.ask))
        for _ in 0..<50 where deletions.failure == nil { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(deletions.failure, .later)
        deletions.request(try message(note, in: m), as: .message, in: m)
        deletions.confirm(try XCTUnwrap(deletions.ask))
        for _ in 0..<50 where box.calls.count < 2 { try await Task.sleep(for: .milliseconds(20)) }
        try await Task.sleep(for: .milliseconds(100))
        XCTAssertEqual(box.calls.count, 2)
        XCTAssertEqual(deletions.failure, .later, "the queued one does not clear the alert of the first")
    }

    private func buttons(in view: NSView) -> [NSButton] { ((view as? NSButton).map { [$0] } ?? []) + view.subviews.flatMap(buttons) }

    /// Measured on macOS 27.2 (2026-11-28, `Cancel` with the cancel role and `Delete` with the destructive one): SwiftUI draws no default button, Escape is Cancel's
    /// and Return does nothing. This holds the platform to it, as the design asks (3.8).
    func testTheAlertHasCancelAndDeleteAndNoDefaultButton() throws {
        let note = fixture.put(1, alice, ["markdown": "just a note"])
        let m = model
        let deletions = DeletionModel()
        NSApplication.shared.setActivationPolicy(.accessory)
        NSApplication.shared.finishLaunching()
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 300, height: 200), styleMask: [.titled], backing: .buffered, defer: false)
        window.contentView = NSHostingView(rootView: Text("x").frame(width: 300, height: 200).modifier(DeletionAlerts(deletions: deletions)))
        window.isReleasedWhenClosed = false
        window.orderFront(nil)
        defer { withExtendedLifetime(window) {} }
        deletions.request(try message(note, in: m), as: .message, in: m)
        for _ in 0..<50 where window.attachedSheet == nil { RunLoop.main.run(until: Date().addingTimeInterval(0.1)) }
        let sheet = try XCTUnwrap(window.attachedSheet, "the alert is presented")
        let found = buttons(in: try XCTUnwrap(sheet.contentView))
        XCTAssertEqual(found.map(\.title), ["Cancel", "Delete"])
        XCTAssertEqual(found.first { $0.keyEquivalent == "\u{1b}" }?.title, "Cancel", "Escape cancels")
        XCTAssertNil(sheet.defaultButtonCell, "no button answers Return")
        XCTAssertFalse(found.contains { $0.keyEquivalent == "\r" })
        try XCTUnwrap(found.first { $0.title == "Cancel" }).performClick(nil)
        for _ in 0..<50 where deletions.ask != nil { RunLoop.main.run(until: Date().addingTimeInterval(0.02)) }
        XCTAssertNil(deletions.ask, "Cancel deletes nothing")
    }

    /// Ledger, unit 4, rows 10 and 11: the choice moves when a deletion took the channel on screen, not when the channel left the order for any other reason, and a window
    /// that never chose one (it shows the model's first) moves too.
    func testTheChoiceMovesOnlyForADeletionAndAlsoWhenNoneWasChosen() {
        let (a, b, c) = (Data([1]), Data([2]), Data([3]))
        XCTAssertEqual(MainWindow.afterDeletion(chosen: b, before: [a, b, c], after: [a, c], erased: [b]), a)
        XCTAssertNil(MainWindow.afterDeletion(chosen: b, before: [a, b, c], after: [a, c], erased: []), "a reset or a reconnection drops it from the order: the choice stays")
        XCTAssertNil(MainWindow.afterDeletion(chosen: b, before: [a, b, c], after: [], erased: []), "the whole order emptied by a reset")
        XCTAssertNil(MainWindow.afterDeletion(chosen: b, before: [a, b, c], after: [a, c], erased: [c]), "another channel was deleted")
        XCTAssertEqual(MainWindow.afterDeletion(chosen: nil, before: [b, c], after: [c], erased: [b]), c, "none chosen: the window shows the first, and that one went")
        XCTAssertEqual(MainWindow.afterDeletion(chosen: Data([9]), before: [b, c], after: [c], erased: [b]), c, "the choice is not in the list: the window shows the first")
    }

    /// A chosen channel the arrangement then names as the Panels channel leaves the sidebar's order as an erased one does: the choice moves the same way.
    func testTheChoiceMovesWhenTheChosenChannelBecomesThePanelsChannel() {
        let (a, b, c) = (Data([1]), Data([2]), Data([3]))
        XCTAssertEqual(MainWindow.afterDeletion(chosen: b, before: [a, b, c], after: [a, c], erased: [], hidden: b), a)
        XCTAssertNil(MainWindow.afterDeletion(chosen: b, before: [a, b, c], after: [a, c], erased: [], hidden: c), "another channel became the Panels channel")
        XCTAssertNil(MainWindow.afterDeletion(chosen: b, before: [a, b, c], after: [a, c], erased: [], hidden: nil), "no Panels channel: the choice stays")
    }

    /// The Panels channel was the only channel the model held and it is chosen: the window must not stay on it, so the choice goes (`shown` falls back to the sidebar's first).
    func testTheChoiceClearsWhenThePanelsChannelWasTheLastOne() {
        let (a, b) = (Data([1]), Data([2]))
        XCTAssertTrue(MainWindow.leavesHidden(chosen: a, hidden: a, after: []))
        XCTAssertFalse(MainWindow.leavesHidden(chosen: a, hidden: a, after: [b]), "another channel is left: `afterDeletion` moves the choice to it")
        XCTAssertFalse(MainWindow.leavesHidden(chosen: b, hidden: a, after: []), "another channel is chosen: it is gone by a reset, and the choice stays")
        XCTAssertFalse(MainWindow.leavesHidden(chosen: nil, hidden: a, after: []), "nothing is chosen")
        XCTAssertFalse(MainWindow.leavesHidden(chosen: a, hidden: nil, after: []), "no Panels channel")
    }

    func testTheChoiceMovesToTheChannelAboveTheOneDeleted() {
        let (a, b, c) = (Data([1]), Data([2]), Data([3]))
        XCTAssertEqual(MainWindow.above(b, before: [a, b, c], after: [a, c]), a, "the one above")
        XCTAssertEqual(MainWindow.above(a, before: [a, b, c], after: [b, c]), b, "the top one: the first left")
        XCTAssertEqual(MainWindow.above(c, before: [a, b, c], after: [a, b]), b)
        XCTAssertNil(MainWindow.above(b, before: [a, b, c], after: [a, b, c]), "the chosen one stays")
        XCTAssertNil(MainWindow.above(nil, before: [a, b], after: [a]), "nothing was chosen")
        XCTAssertNil(MainWindow.above(Data([9]), before: [a, b], after: [a]), "it was never in the list")
        XCTAssertEqual(MainWindow.above(b, before: [a, b, c], after: [c]), c, "the one above went too: the first left")
        XCTAssertNil(MainWindow.above(a, before: [a], after: []), "the last channel: no choice")
    }
}
