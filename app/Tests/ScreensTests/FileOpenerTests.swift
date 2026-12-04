// The file window's states, the link on a call's line, the click's prompt and how a file's bytes are drawn (file-content design, 3.3 and 3.7).
@testable import Conversation
import Foundation
import ProtocolHost
@testable import Relay
@testable import Screens
import XCTest

/// Holds a send until the test opens it.
@MainActor
private final class Gate {
    private var waiter: CheckedContinuation<Void, Never>?
    private var opened = false
    func wait() async {
        if opened { return }
        await withCheckedContinuation { waiter = $0 }
    }
    func open() {
        opened = true
        waiter?.resume()
        waiter = nil
    }
}

/// What a `@Sendable` fetch stand-in counts and hands out.
private final class Script: @unchecked Sendable {
    private let lock = NSLock()
    private var outcomes: [FetchOutcome]
    private let delay: Duration
    private(set) var calls = 0
    init(_ outcomes: [FetchOutcome], delay: Duration = .zero) { (self.outcomes, self.delay) = (outcomes, delay) }
    private func take() -> FetchOutcome {
        lock.lock(); defer { lock.unlock() }
        calls += 1
        return outcomes.isEmpty ? .gone : outcomes.removeFirst()
    }

    func next() async -> FetchOutcome {
        let outcome = take()
        if delay > .zero { try? await Task.sleep(for: delay) }
        return outcome
    }
}

@MainActor
final class FileOpenerTests: XCTestCase {
    private static func id(_ byte: UInt8) -> Data { Data(repeating: byte, count: 32) }
    private let channel = id(0x3F), app = id(1), mini = id(2), removed = id(4), bobs = id(9)
    private var sent: [(Data, OutboxDraft)] = []

    /// A thread's key: the sender's hex and the name's, as the header's `thread` writes it.
    private let root = MessageRef(device: Data(repeating: 7, count: 32), name: Data(repeating: 8, count: 16))
    private lazy var content = FileWindowContent(channel: Self.id(0x3F), thread: root.hex, bot: Self.id(2), source: .path("/work/notes.md"))
    private let info = FileInfo(blob: Data(repeating: 7, count: 32), size: 2048, type: "application/octet-stream", name: "notes.md")
    private let readAt = Date(timeIntervalSince1970: 1_700_000_000)

    private func devices() -> DevicesModel {
        var s = DevicesState()
        func row(_ b: UInt8, _ kind: DeviceKind, _ active: Bool) -> DeviceRow {
            DeviceRow(id: Self.id(b), kind: kind, label: nil, shortForm: "", adder: .none, position: Int(b), active: active, isThisMac: kind == .app, seenAt: nil,
                      onlyHolderEpochs: 0, addedWhileRemoving: false)
        }
        s.rows = [row(1, .app, true), row(2, .bot, true), row(4, .bot, false)]
        return DevicesModel(state: s)
    }

    /// #298: the window's title is a path's last component or a sent file's name, both text of a bot: monospace, so marked as code.
    func testTheTitleOfAFileWindowWritesTheHiddenCodePointsAndTheMarksAfterThe30th() {
        let stacked = "e" + String(repeating: "\u{0301}", count: 31)
        let written = "e" + String(repeating: "\u{0301}", count: 30) + "[U+0301]"
        XCTAssertEqual(FileWindow.title(content), "notes.md")
        XCTAssertEqual(FileWindow.title(FileWindowContent(channel: channel, thread: "t", bot: mini, source: .path("/work/\(stacked)\u{202E}.md"))), "\(written)[U+202E].md")
        XCTAssertEqual(FileWindow.title(FileWindowContent(channel: channel, thread: "t", bot: mini, source: .sent(blob: info.blob, name: "a\u{200B}b", size: 1, type: "x", at: readAt))), "a[U+200B]b")
    }

    /// #298: the header line under the sender's name draws a sent file's name and a path as code, and the card's and the image row's title the same way; what is opened stays raw.
    func testTheHeaderLineAndTheCardTitleWriteTheHiddenCodePointsAndTheMarksAfterThe30th() {
        let stacked = "e" + String(repeating: "\u{0301}", count: 31)
        let written = "e" + String(repeating: "\u{0301}", count: 30) + "[U+0301]"
        let sent = FileWindowContent.Source.sent(blob: info.blob, name: "a\u{200B}\(stacked).md", size: 1, type: "application/octet-stream", at: readAt)
        XCTAssertEqual(FileWindow.headerLine(sent, channel: "general"),
                       "\(Naming.time(readAt)) in general \u{00B7} a[U+200B]\(written).md \u{00B7} \(FileKind.words(name: "x.md", type: "application/octet-stream"))")
        XCTAssertEqual(FileWindow.headerLine(.path("/work/\(stacked)\u{202E}.md"), channel: "general"), "/work/\(written)[U+202E].md")
        XCTAssertEqual(FileWindow.headerLine(content.source, channel: "general"), "/work/notes.md", "an ordinary path is as it is")
        XCTAssertEqual(FileRow.shownTitle("a\u{200B}\(stacked).png"), "a[U+200B]\(written).png")
        XCTAssertEqual(FileRow.shownTitle("notes.md"), "notes.md")
        let unknown = FileWindowContent.Source.sent(blob: info.blob, name: "x", size: 1, type: "x/\(stacked)\u{202E}", at: readAt)
        XCTAssertEqual(FileWindow.headerLine(unknown, channel: "general"), "\(Naming.time(readAt)) in general \u{00B7} x \u{00B7} x/\(written)[U+202E]")
        XCTAssertEqual(FileKind.shownWords(name: "x", type: "x/\(stacked)\u{202E}"), "x/\(written)[U+202E]", "an unknown type sent is drawn by the prose rule")
    }

    /// `alone`: whether the person is the one member of the Panels channel the arrangement names (id 0x50); nil sets no guard at all. `panels`: what the bot's profile says
    /// it serves (nil: a profile with no field, as an older bot's).
    private func opener(outcome: SendOutcome = .queued(name: Data(repeating: 0xE1, count: 16)), reading: ReadingModel = ReadingModel(), alone: Bool? = true,
                        panels names: [String]? = ["files"]) -> FileOpener {
        var reading = reading
        var profile: [String: HostValue] = ["name": .string("mini")]
        if let names { profile["panels"] = .array(names.map(HostValue.string)) }
        reading.take(profile: .object(["do": .string("profile"), "bot": .bytes(mini), "profile": .object(profile)]))
        let conversation = ConversationModel(reading: reading)
        let o = FileOpener(conversation: conversation, devices: devices(), send: { [self] channel, draft in
            sent.append((channel, draft))
            return outcome
        }, fetch: { _, _ in .gone })
        if let alone {
            let hex = String(repeating: "50", count: 32)
            conversation.apply(.arrangement(.object(["sections": .null, "panels": .string(hex), "current": .bool(true), "behind": .bool(false), "notApplied": .bool(false)])))
            o.panels = PanelsChannel(conversation: conversation, create: { _ in .ended }, write: { _ in .ended }, alone: { _ in alone }, found: { _ in [] })
        }
        return o
    }

    private func line(_ status: LineStatus, path: String? = "/work/notes.md") throws -> WorkLine {
        var t: [String: Any] = ["title": "Read(notes.md)", "status": status.rawValue]
        if let path { t["path"] = path }
        let fields = try XCTUnwrap(LineFields(t))
        return WorkLine(ref: MessageRef(device: mini, name: Data(repeating: 5, count: 16)), position: 5, time: readAt, prompt: nil, fields: fields)
    }

    func testTheLinkIsOnACompleteLineOfTheViewersOwnBotAlone() throws {
        XCTAssertEqual(FileStates.path(of: try line(.complete), ownBot: true), "/work/notes.md")
        XCTAssertNil(FileStates.path(of: try line(.complete), ownBot: false), "another person's bot: text")
        for status in [LineStatus.inProgress, .pending, .error] { XCTAssertNil(FileStates.path(of: try line(status), ownBot: true), "\(status)") }
        XCTAssertNil(FileStates.path(of: try line(.complete, path: nil), ownBot: true), "no file")
        let o = opener()
        XCTAssertEqual(o.link(for: try line(.complete)), "/work/notes.md", "the line's bot is one of the person's devices")
        XCTAssertTrue(o.isOwnBot(mini))
        XCTAssertFalse(o.isOwnBot(removed), "a removed bot cannot answer")
        XCTAssertFalse(o.isOwnBot(bobs))
    }

    func testAClickSendsAnOpenPromptToTheBotInTheThread() async throws {
        let o = opener()
        await o.open(content).value
        let (to, draft) = try XCTUnwrap(sent.first)
        XCTAssertEqual(to, channel)
        XCTAssertEqual(draft.kind, 2)
        XCTAssertEqual(draft.to, mini)
        let fields = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(draft.content.utf8)) as? [String: Any])
        XCTAssertEqual(fields["text"] as? String, "/open /work/notes.md")
        XCTAssertNil(fields["thread"], "the thread is the header's, not the body's")
        XCTAssertEqual(rootHex(draft), root.hex)
        XCTAssertEqual(fields["open"] as? Bool, true)
        XCTAssertTrue(o.hasSession(content), "open starts the session and adds no token")
        o.show(content)
        o.overlayAppeared(content)
        XCTAssertTrue(o.hasSession(content))
        o.overlayGone(content)
        XCTAssertFalse(o.hasSession(content), "the last token given back ends it")
    }

    // The panel's open (files and GitHub panels design, section 5): the request goes through the Panels channel, about the channel the file is in.
    private var panels: Data { Self.id(0x50) }
    private var about: PanelAbout { PanelAbout(channel: channel, thread: "ab12") }
    private func panelContent(_ about: PanelAbout?) -> FileWindowContent {
        FileWindowContent(channel: panels, thread: "", bot: mini, source: .path("/work/notes.md"), about: about)
    }

    func testAPanelsOpenIsATopLevelPromptOfThePanelsChannelAboutTheThread() async throws {
        let o = opener()
        await o.open(panelContent(about)).value
        let (to, draft) = try XCTUnwrap(sent.first)
        XCTAssertEqual(to, panels, "the bytes never travel in the channel they are about")
        XCTAssertEqual(draft.kind, 2)
        XCTAssertEqual(draft.to, mini)
        let fields = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(draft.content.utf8)) as? [String: Any])
        XCTAssertEqual(fields["text"] as? String, "/open /work/notes.md")
        XCTAssertEqual(fields["open"] as? Bool, true)
        XCTAssertEqual(fields["panel"] as? String, "open")
        XCTAssertNil(fields["thread"], "no thread in the header: the Panels channel has none")
        let about = try XCTUnwrap(fields["about"] as? [String: String])
        XCTAssertEqual(about, ["channel": String(repeating: "3f", count: 32), "thread": "ab12"])
    }

    func testAPanelsOpenOfAChannelNamesNoThread() async throws {
        let o = opener()
        await o.open(panelContent(PanelAbout(channel: channel, thread: nil))).value
        let fields = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(try XCTUnwrap(sent.first).1.content.utf8)) as? [String: Any])
        XCTAssertEqual(fields["about"] as? [String: String], ["channel": String(repeating: "3f", count: 32)])
    }

    // R3-6: nothing goes to the Panels channel unless the person is still its one member, and the channel is the one the arrangement names.
    func testAPanelsOpenIsNotSentWhenAnotherPersonIsInTheChannel() async {
        let o = opener(alone: false)
        let panel = panelContent(about)
        await o.open(panel).value
        XCTAssertTrue(sent.isEmpty, "the request would be readable by that member")
        guard case .message(let words) = o.state(of: panel) else { return XCTFail("no sentence") }
        XCTAssertEqual(words, FileWords.notSent)
    }

    func testAPanelsOpenIsNotSentToAChannelTheArrangementDoesNotName() async {
        let o = opener()
        await o.open(FileWindowContent(channel: Self.id(0x51), thread: "", bot: mini, source: .path("/work/notes.md"), about: about)).value
        XCTAssertTrue(sent.isEmpty, "the thread's own channel is no Panels channel")
    }

    func testAPanelsOpenWithNoGuardIsNotSent() async {
        let o = opener(alone: nil)
        await o.open(panelContent(about)).value
        XCTAssertTrue(sent.isEmpty)
    }

    // CR2: a bot's panels are asked for only when its profile lists them.
    func testAPanelsOpenIsNotSentToABotWhoseProfileDoesNotServeFiles() async {
        for names in [nil, [], ["github"]] as [[String]?] {
            sent = []
            let o = opener(panels: names)
            let panel = panelContent(about)
            await o.open(panel).value
            XCTAssertTrue(sent.isEmpty, "\(String(describing: names)): an older bot would refuse it or take it for a prompt")
            guard case .message(let words) = o.state(of: panel) else { return XCTFail("no sentence") }
            XCTAssertEqual(words, FileWords.notSent)
        }
    }

    func testAPanelsOpenToABotWithNoProfileYetIsNotSent() async {
        var reading = ReadingModel()
        reading.take(profile: .object(["do": .string("profile"), "bot": .bytes(mini), "profile": .null]))
        let conversation = ConversationModel(reading: reading)
        let o = FileOpener(conversation: conversation, devices: devices(), send: { [self] channel, draft in sent.append((channel, draft)); return .queued(name: Data(repeating: 1, count: 16)) }, fetch: { _, _ in .gone })
        o.panels = PanelsChannel(conversation: conversation, create: { _ in .ended }, write: { _ in .ended }, alone: { _ in true }, found: { _ in [] })
        await o.open(panelContent(about)).value
        XCTAssertTrue(sent.isEmpty)
    }

    func testAThreadsOwnOpenNeedsNeitherAGuardNorAProfile() async {
        let o = opener(alone: nil, panels: nil)
        await o.open(content).value
        XCTAssertEqual(sent.count, 1, "a thread's own click is the bot's own; only the panel's request needs the field")
    }

    func testAThreadsOwnOpenNeedsNoGuard() async {
        let o = opener(alone: nil)
        await o.open(content).value
        XCTAssertEqual(sent.count, 1)
    }

    func testAThreadsOwnOpenIsUnchanged() async throws {
        let o = opener()
        await o.open(content).value
        let fields = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(try XCTUnwrap(sent.first).1.content.utf8)) as? [String: Any])
        XCTAssertNil(fields["panel"])
        XCTAssertNil(fields["about"])
        XCTAssertNil(fields["thread"], "the thread is the header's, not the body's")
    }

    func testAPanelsOpenReadsItsAnswerFromThePanelStore() async throws {
        let name = Data(repeating: 0xE1, count: 16)
        var reading = ReadingModel()
        reading.setOwnDevices([app])
        var position = 1
        func put(kind: Int, from sender: Data, json: [String: Any], to: Data? = nil, re: MessageRef? = nil, files: [HostValue] = []) {
            reading.take(view: .object([
                "do": .string("message"), "position": .number(Double(position)), "channel": .bytes(panels), "sender": .bytes(sender),
                "name": .bytes(kind == 2 ? name : Data(repeating: UInt8(position), count: 16)), "epoch": .bytes(Data(repeating: 9, count: 32)),
                "time": .number(1_700_000_000_000), "kind": .number(Double(kind)), "to": to.map { .bytes($0) } ?? .null, "blobs": .array([]),
                "files": .array(files), "re": re.map { .object(["device": .bytes($0.device), "name": .bytes($0.name)]) } ?? .null,
                "text": .string(String(decoding: try! JSONSerialization.data(withJSONObject: json), as: UTF8.self)), "again": .bool(false),
            ]))
            position += 1
        }
        let prompt = MessageRef(device: app, name: name)
        put(kind: 2, from: app, json: ["text": "/open /work/notes.md", "open": true, "panel": "open"], to: mini)
        put(kind: 5, from: mini, json: ["markdown": "", "panel": "open"], re: prompt, files: [.object(["blob": .bytes(info.blob), "size": .number(2048), "type": .string(info.type), "name": .string("notes.md")])])
        let o = opener(reading: reading)
        let panel = panelContent(about)
        await o.open(panel).value
        XCTAssertEqual(o.promptName(of: panel), name)
        guard case .opening("notes.md") = o.state(of: panel) else { return XCTFail("the answer in the panel store is read: \(o.state(of: panel))") }
        XCTAssertEqual(o.wanted(panel)?.blob, info.blob)
    }

    func testTheContentKeepsTheOldFormAndTheNewOne() throws {
        let old = try JSONEncoder().encode(content)
        XCTAssertFalse(String(decoding: old, as: UTF8.self).contains("about"), "a thread's content is as it was: a restored window decodes")
        XCTAssertEqual(try JSONDecoder().decode(FileWindowContent.self, from: old), content)
        let panel = panelContent(about)
        XCTAssertEqual(try JSONDecoder().decode(FileWindowContent.self, from: JSONEncoder().encode(panel)), panel)
        XCTAssertNotEqual(panel, panelContent(PanelAbout(channel: channel, thread: nil)), "two threads' files are two windows")
    }

    func testAClickThatCouldNotBeSentSaysSo() async {
        let o = opener(outcome: .refused("fault"))
        await o.open(content).value
        guard case .message(let words) = o.state(of: content) else { return XCTFail("no message") }
        XCTAssertEqual(words, FileWords.notSent)
    }

    func testEachStateOfTheTableReadsAsItsWords() {
        func state(_ answer: OpenAnswer?, fetch: FileFetch = .idle, lineEnd: Date? = nil) -> FileState {
            FileStates.state(content, answer: answer, fetch: fetch, bot: "Mini", lineEnd: lineEnd, notSent: false)
        }
        guard case .waiting("Mini") = state(nil), case .waiting = state(.sent), case .waiting = state(.started) else { return XCTFail("waiting") }
        guard case .message("Mini restarted before sending the file. Click the path again.") = state(.cut) else { return XCTFail("cut") }
        guard case .message("That file is empty.") = state(.refused("That file is empty.")) else { return XCTFail("refusal") }
        let file = OpenAnswer.file(info, modified: readAt, at: readAt, position: 9)
        guard case .opening("notes.md") = state(file), case .opening = state(file, fetch: .loading(stamp: 9)) else { return XCTFail("opening") }
        guard case .opening = state(file, fetch: .done(stamp: 4, .other)) else { return XCTFail("an older answer's bytes are not this one's") }
        guard case .unreadable = state(file, fetch: .failed(stamp: 9)) else { return XCTFail("failed") }
        guard case .file(let shown) = state(file, fetch: .done(stamp: 9, .text("A"))) else { return XCTFail("file") }
        XCTAssertEqual([shown.title, shown.name, shown.type], ["/work/notes.md", "notes.md", "application/octet-stream"])
        XCTAssertEqual(shown.size, 2048)
        XCTAssertEqual(shown.readAt, readAt)
        XCTAssertNil(shown.changed, "no line end known")
    }

    func testTheChangeNoteComesOnlyWhenTheFileChangedAfterTheLineEnded() {
        func changed(modified: Date, lineEnd: Date?) -> Date? {
            let answer = OpenAnswer.file(info, modified: modified, at: readAt, position: 9)
            guard case .file(let shown) = FileStates.state(content, answer: answer, fetch: .done(stamp: 9, .other), bot: "Mini", lineEnd: lineEnd, notSent: false) else { return nil }
            return shown.changed
        }
        let end = Date(timeIntervalSince1970: 1_700_000_100)
        XCTAssertEqual(changed(modified: end.addingTimeInterval(60), lineEnd: end), end.addingTimeInterval(60))
        XCTAssertNil(changed(modified: end.addingTimeInterval(-60), lineEnd: end))
        XCTAssertNil(changed(modified: end, lineEnd: end))
    }

    func testAFileRowOpensOnItsOwnBlobWithNoPrompt() async {
        let row = FileWindowContent(channel: channel, thread: "t", bot: mini, source: .sent(blob: info.blob, name: "notes.md", size: 2048, type: "x", at: readAt))
        let o = opener()
        await o.open(row).value
        XCTAssertTrue(sent.isEmpty)
        guard case .opening("notes.md") = o.state(of: row) else { return XCTFail("opening") }
        await o.fetchWanted(row)
        guard case .unreadable = o.state(of: row) else { return XCTFail("a blob the relay lacks") }
    }

    func testAReClickOfAPathKeepsTheTokensOfTheViewsThatDrawIt() async throws {
        let o = opener()
        await o.open(content).value
        o.overlayAppeared(content)
        await o.open(content).value // the session starts again, the overlay still draws it
        XCTAssertTrue(o.hasSession(content))
        o.overlayGone(content)
        XCTAssertFalse(o.hasSession(content), "the re-click added no token: the overlay's is the last")
    }

    func testAFileRowReClickedWhileItLoadsStartsNoSecondDownload() async {
        let row = FileWindowContent(channel: channel, thread: "t", bot: mini, source: .sent(blob: info.blob, name: "a.md", size: 1, type: "x", at: readAt))
        let script = Script([.file(Data("x".utf8))], delay: .milliseconds(300))
        let o = FileOpener(conversation: ConversationModel(), devices: devices(), send: { _, _ in .ended }, fetch: { _, _ in await script.next() })
        await o.open(row).value
        let first = Task { await o.fetchWanted(row) }
        try? await Task.sleep(for: .milliseconds(50))
        await o.open(row).value
        let second = Task { await o.fetchWanted(row) }
        await first.value
        await second.value
        XCTAssertEqual(script.calls, 1)
        guard case .file = o.state(of: row) else { return XCTFail("the first download lands") }
    }

    func testTheLatestClicksSendIsTheOneThatCounts() async throws {
        let first = Data(repeating: 0xA1, count: 16), second = Data(repeating: 0xB2, count: 16)
        let gate = Gate()
        let started = expectation(description: "the first send is in flight")
        var calls = 0
        let o = FileOpener(conversation: ConversationModel(), devices: devices(), send: { _, _ in
            calls += 1
            guard calls == 1 else { return .queued(name: second) }
            started.fulfill()
            await gate.wait() // the first click's send answers only when the test says so
            return .queued(name: first)
        }, fetch: { _, _ in .gone })
        let slow = o.open(content)
        await fulfillment(of: [started], timeout: 5)
        await o.open(content).value
        XCTAssertEqual(o.promptName(of: content), second)
        gate.open()
        await slow.value
        XCTAssertEqual(o.promptName(of: content), second, "the first click's late answer does not replace the second's")
    }

    func testTheRefusedNamesAreKeptOnlyWhileASendIsInFlight() async {
        let row = OutboxItemRow(name: Data(repeating: 0xE9, count: 16), kind: 1, to: nil, re: nil, content: "{}", state: .refused)
        let gate = Gate()
        let started = expectation(description: "a send is in flight")
        let o = FileOpener(conversation: ConversationModel(), devices: devices(), send: { _, _ in
            started.fulfill()
            await gate.wait()
            return .queued(name: Data(repeating: 0xE1, count: 16))
        }, fetch: { _, _ in .gone })
        o.take(undelivered: [channel: [row]])
        XCTAssertEqual(o.refusedKept, 0, "no send in flight: nothing to match it with")
        let click = o.open(content)
        await fulfillment(of: [started], timeout: 5)
        o.take(undelivered: [channel: [row]])
        XCTAssertEqual(o.refusedKept, 1)
        gate.open()
        await click.value
        XCTAssertEqual(o.refusedKept, 0, "dropped once its send has checked it")
    }

    func testAnAnswerReadAtANewPositionStartsOneMoreFetchAtMostAndTheOldOneIsNeverWrittenOver() async throws {
        var m = ReadingModel()
        m.setOwnDevices([app])
        let root = MessageRef(device: app, name: Data(repeating: 1, count: 16)), click = MessageRef(device: app, name: Data(repeating: 3, count: 16))
        let file: HostValue = .object(["blob": .bytes(info.blob), "size": .number(3), "type": .string("x"), "name": .string("notes.txt")])
        func view(_ kind: Int, _ sender: Data, _ json: [String: Any], at: Int, to: Data? = nil, re: MessageRef? = nil, files: [HostValue] = []) -> HostValue {
            .object([
                "do": .string("message"), "position": .number(Double(at)), "channel": .bytes(channel), "sender": .bytes(sender),
                "name": .bytes(Data(repeating: UInt8(at), count: 16)), "epoch": .bytes(Data(repeating: 9, count: 32)),
                "time": .number(1_700_000_000_000 + Double(at) * 1000), "kind": .number(Double(kind)), "to": to.map { .bytes($0) } ?? .null,
                "blobs": .array([]), "files": .array(files), "again": .bool(false),
                "re": re.map { .object(["device": .bytes($0.device), "name": .bytes($0.name)]) } ?? .null,
                "thread": headerThread(json), "text": .string(String(decoding: try! JSONSerialization.data(withJSONObject: json), as: UTF8.self)),
            ])
        }
        m.take(views: [view(2, app, ["text": "go"], at: 1, to: mini), view(3, mini, [:], at: 2, re: root),
                       view(2, app, ["thread": root.hex, "text": "/open /a.txt", "open": true], at: 3, to: mini),
                       view(5, mini, ["thread": root.hex, "markdown": ""], at: 4, re: click, files: [file])])
        let model = ConversationModel(reading: m)
        let script = Script([.file(Data("old".utf8)), .file(Data("new".utf8))], delay: .milliseconds(120))
        let o = FileOpener(conversation: model, devices: devices(), send: { _, _ in .queued(name: click.name) }, fetch: { _, _ in await script.next() })
        let content = FileWindowContent(channel: channel, thread: root.hex, bot: mini, source: .path("/a.txt"))
        await o.open(content).value
        let first = Task { await o.fetchWanted(content) }
        try await Task.sleep(for: .milliseconds(30))
        model.apply(.delivered([view(5, mini, ["thread": root.hex, "markdown": ""], at: 6, re: click, files: [file])])) // the history read again: the answer at a new place
        let second = Task { await o.fetchWanted(content) }
        await first.value
        await second.value
        XCTAssertEqual(script.calls, 2, "one more fetch, not a third")
        guard case .file(let shown) = o.state(of: content) else { return XCTFail("file") }
        XCTAssertEqual(shown.content, .text("new"), "the older download did not write over the newer")
    }

    func testAClickTheRelayRefusedSaysSoWhetherItIsToldBeforeOrAfterItsName() async throws {
        let name = Data(repeating: 0xE1, count: 16)
        let row = OutboxItemRow(name: name, kind: 2, to: mini, re: nil, content: "{}", state: .refused)
        let after = opener()
        await after.open(content).value
        after.take(undelivered: [channel: [row]])
        guard case .message(let words) = after.state(of: content) else { return XCTFail("after") }
        XCTAssertEqual(words, FileWords.notSent)
        let gate = Gate()
        let started = expectation(description: "the send is in flight")
        let before = FileOpener(conversation: ConversationModel(), devices: devices(), send: { _, _ in
            started.fulfill()
            await gate.wait()
            return .queued(name: name)
        }, fetch: { _, _ in .gone })
        let click = before.open(content)
        await fulfillment(of: [started], timeout: 5)
        before.take(undelivered: [channel: [row]]) // told before the send returns its name
        gate.open()
        await click.value
        guard case .message = before.state(of: content) else { return XCTFail("before") }
    }

    func testAFetchTheConnectionCouldNotMakeIsAskedAgainAndOnlyGoneIsUnreadable() async {
        let row = FileWindowContent(channel: channel, thread: "t", bot: mini, source: .sent(blob: info.blob, name: "notes.md", size: 3, type: "x", at: readAt))
        let script = Script([.ended, .ended, .file(Data("# hi".utf8))])
        let o = FileOpener(conversation: ConversationModel(), devices: devices(), send: { _, _ in .ended }, fetch: { _, _ in await script.next() })
        o.retryAfter = .milliseconds(1)
        await o.open(row).value
        await o.fetchWanted(row)
        guard case .file(let shown) = o.state(of: row) else { return XCTFail("after two ended fetches") }
        XCTAssertEqual(shown.content, .markdown("# hi"))
        let lost = FileOpener(conversation: ConversationModel(), devices: devices(), send: { _, _ in .ended }, fetch: { _, _ in .gone })
        await lost.open(row).value
        await lost.fetchWanted(row)
        guard case .unreadable = lost.state(of: row) else { return XCTFail("gone") }
        await lost.open(row).value // a re-click asks again
        guard case .opening = lost.state(of: row) else { return XCTFail("a failed file row is asked again on a re-click") }
    }

    func testNothingIsFetchedForASessionThatNoLongerExists() async {
        let script = Script([])
        let o = FileOpener(conversation: ConversationModel(), devices: devices(), send: { _, _ in .ended }, fetch: { _, _ in await script.next() })
        let row = FileWindowContent(channel: channel, thread: "t", bot: mini, source: .sent(blob: info.blob, name: "a", size: 1, type: "x", at: readAt))
        await o.fetchWanted(row)
        XCTAssertEqual(script.calls, 0)
    }

    func testTheClicksLineEndComparesWithTheFilesChangeTime() async throws {
        // A thread of the person's session (the app is one of her devices), a click on a call, and the bot's answer with the file.
        var m = ReadingModel()
        m.setOwnDevices([app])
        func put(_ kind: Int, _ sender: Data, _ json: [String: Any], at: Int, to: Data? = nil, re: MessageRef? = nil, files: [HostValue] = []) -> MessageRef {
            let n = Data(repeating: UInt8(at), count: 16)
            m.take(view: .object([
                "do": .string("message"), "position": .number(Double(at)), "channel": .bytes(channel), "sender": .bytes(sender), "name": .bytes(n),
                "epoch": .bytes(Data(repeating: 9, count: 32)), "time": .number(1_700_000_000_000 + Double(at) * 1000), "kind": .number(Double(kind)),
                "to": to.map { .bytes($0) } ?? .null, "blobs": .array([]), "files": .array(files), "again": .bool(false),
                "re": re.map { .object(["device": .bytes($0.device), "name": .bytes($0.name)]) } ?? .null,
                "thread": headerThread(json), "text": .string(String(decoding: try! JSONSerialization.data(withJSONObject: json), as: UTF8.self)),
            ]))
            return MessageRef(device: sender, name: n)
        }
        let root = put(2, app, ["text": "go"], at: 1, to: mini)
        put(3, mini, [:], at: 2, re: root)
        let click = put(2, app, ["thread": root.hex, "text": "/open /work/notes.md", "open": true], at: 3, to: mini)
        let file: HostValue = .object(["blob": .bytes(info.blob), "size": .number(3), "type": .string("x"), "name": .string("notes.md")])
        put(5, mini, ["thread": root.hex, "markdown": "", "modified": 1_700_000_200_000], at: 4, re: click, files: [file])
        let content = FileWindowContent(channel: channel, thread: root.hex, bot: mini, source: .path("/work/notes.md"))
        let o = FileOpener(conversation: ConversationModel(reading: m), devices: devices(), send: { _, _ in .queued(name: click.name) }, fetch: { _, _ in .file(Data("x".utf8)) })
        await o.open(content, lineEnd: Date(timeIntervalSince1970: 1_700_000_100)).value
        await o.fetchWanted(content)
        guard case .file(let shown) = o.state(of: content) else { return XCTFail("file") }
        XCTAssertEqual(shown.changed, Date(timeIntervalSince1970: 1_700_000_200), "changed after the clicked line ended")
        XCTAssertEqual(shown.content, .markdown("x"))
        await o.open(content, lineEnd: Date(timeIntervalSince1970: 1_700_000_300)).value
        await o.fetchWanted(content)
        guard case .file(let again) = o.state(of: content) else { return XCTFail("file again") }
        XCTAssertNil(again.changed, "the latest click's line ended after the change")
    }

    func testTheContentIsMarkdownTextOrQuickLookByNameAndBytes() throws {
        let scratch = TestTemp.base.appending(path: "pardner-content-\(UUID().uuidString)", directoryHint: .isDirectory)
        defer { try? FileManager.default.removeItem(at: scratch) }
        XCTAssertEqual(FileContent(name: "README.md", data: Data("# hi".utf8)), .markdown("# hi"))
        XCTAssertEqual(FileContent(name: "a.MARKDOWN", data: Data("x".utf8)), .markdown("x"))
        let long = String(repeating: "a ", count: CodeSpans.most)
        XCTAssertEqual(FileContent(name: "long.md", data: Data(long.utf8)), .text(long), "over what MarkdownView reads: drawn as text")
        XCTAssertEqual(FileContent(name: "main.swift", data: Data("let x = 1".utf8)), .text("let x = 1"))
        XCTAssertEqual(FileContent(name: "notes", data: Data("é".utf8)), .text("é"))
        // Bytes that are neither an image nor text go to Quick Look, whatever the name says (the rows of the viewer are in FileViewerTests).
        for (name, bytes) in [("a.bin", [0xFF, 0xFE, 0x41]), ("a.md", [0x41, 0x00, 0x42]), ("a.png", [0x89, 0x50, 0x4E, 0x47])] as [(String, [UInt8])] {
            guard case .quickLook = FileContent(name: name, data: Data(bytes), viewer: scratch) else { return XCTFail(name) }
        }
    }
}

// M1 and D4 of the Files panel (files and GitHub panels design, section 5 and decision D4): the window of a file the panel opens belongs to the channel and the
// thread it is about, and what the request left in the Panels channel is deleted once the answer is read.
@MainActor
extension FileOpenerTests {
    private var home: PanelAbout { PanelAbout(channel: Self.id(0x3F), thread: "ab12") }

    func testAPanelsFileBelongsToTheChannelAndThreadItIsAboutNotToThePanelsChannel() {
        let panel = FileWindowContent(channel: Self.id(0x50), thread: "", bot: Self.id(2), source: .path("/work/notes.md"), about: home)
        XCTAssertEqual(panel.home.channel, Self.id(0x3F))
        XCTAssertEqual(panel.home.thread, "ab12")
        let channelOnly = FileWindowContent(channel: Self.id(0x50), thread: "", bot: Self.id(2), source: .path("/work/notes.md"), about: PanelAbout(channel: Self.id(0x3F), thread: nil))
        XCTAssertEqual(channelOnly.home.thread, "", "no thread: the thread panel has nothing to show")
        let own = FileWindowContent(channel: Self.id(0x3F), thread: "t", bot: Self.id(2), source: .path("/work/notes.md"))
        XCTAssertEqual(own.home.channel, Self.id(0x3F))
        XCTAssertEqual(own.home.thread, "t", "a thread's own content is its own place")
    }

    func testTheViewersHeaderNamesTheRealChannel() {
        let o = FileOpener(conversation: ConversationModel(), devices: DevicesModel(), send: { _, _ in .ended }, fetch: { _, _ in .gone })
        let panel = FileWindowContent(channel: Self.id(0x50), thread: "", bot: Self.id(2), source: .path("/work/notes.md"), about: home)
        XCTAssertEqual(o.sender(of: panel).channel, Naming.channel(Self.id(0x3F), in: o.conversation.reading))
        XCTAssertNotEqual(o.sender(of: panel).channel, Naming.channel(Self.id(0x50), in: o.conversation.reading))
    }

    /// An opener whose reading holds a panel's open of `/work/notes.md`, answered with a file when `file` and with a sentence otherwise; `deleted` collects what it deletes.
    private func answeredOpen(file: Bool, fetch: FetchOutcome = .file(Data("hello".utf8)), deleted: Box<[(Data, [MessageRef])]>) -> (FileOpener, FileWindowContent, ConversationModel) {
        let (app, mini, panels) = (Self.id(1), Self.id(2), Self.id(0x50))
        var reading = ReadingModel()
        reading.setOwnDevices([app])
        reading.take(profile: .object(["do": .string("profile"), "bot": .bytes(mini), "profile": .object(["name": .string("mini"), "panels": .array([.string("files")])])]))
        let conversation = ConversationModel(reading: reading)
        let name = Data(repeating: 0xE1, count: 16)
        var position = 1
        func put(kind: Int, from sender: Data, json: [String: Any], to: Data? = nil, re: MessageRef? = nil, files: [HostValue] = []) {
            conversation.apply(.delivered([.object([
                "do": .string("message"), "position": .number(Double(position)), "channel": .bytes(panels), "sender": .bytes(sender),
                "name": .bytes(kind == 2 ? name : Data(repeating: UInt8(position), count: 16)), "epoch": .bytes(Data(repeating: 9, count: 32)),
                "time": .number(1_700_000_000_000), "kind": .number(Double(kind)), "to": to.map { .bytes($0) } ?? .null, "blobs": .array([]),
                "files": .array(files), "re": re.map { .object(["device": .bytes($0.device), "name": .bytes($0.name)]) } ?? .null,
                "text": .string(String(decoding: try! JSONSerialization.data(withJSONObject: json), as: UTF8.self)), "again": .bool(false),
            ])]))
            position += 1
        }
        let prompt = MessageRef(device: app, name: name)
        put(kind: 2, from: app, json: ["text": "/open /work/notes.md", "open": true, "panel": "open"], to: mini)
        put(kind: 3, from: mini, json: [:], re: prompt)
        let blob: [HostValue] = file ? [.object(["blob": .bytes(Data(repeating: 7, count: 32)), "size": .number(5), "type": .string("text/plain"), "name": .string("notes.md")])] : []
        put(kind: 5, from: mini, json: file ? ["markdown": "", "panel": "open"] : ["markdown": "That file is empty."], re: prompt, files: blob)
        let o = FileOpener(conversation: conversation, devices: DevicesModel(state: {
            var s = DevicesState()
            s.rows = [DeviceRow(id: app, kind: .app, label: nil, shortForm: "", adder: .none, position: 1, active: true, isThisMac: true, seenAt: nil, onlyHolderEpochs: 0, addedWhileRemoving: false),
                      DeviceRow(id: mini, kind: .bot, label: nil, shortForm: "", adder: .none, position: 2, active: true, isThisMac: false, seenAt: nil, onlyHolderEpochs: 0, addedWhileRemoving: false)]
            return s
        }()), send: { _, _ in .queued(name: name) }, fetch: { _, _ in fetch })
        o.panels = PanelsChannel(conversation: conversation, create: { _ in .ended }, write: { _ in .ended }, alone: { _ in true }, found: { _ in [] })
        conversation.apply(.arrangement(.object(["sections": .null, "panels": .string(String(repeating: "50", count: 32)), "current": .bool(true), "behind": .bool(false), "notApplied": .bool(false)])))
        o.delete = { channel, refs in deleted.value.append((channel, refs)) }
        return (o, FileWindowContent(channel: panels, thread: "", bot: mini, source: .path("/work/notes.md"), about: home), conversation)
    }

    /// Waits for the deletion, which runs on its own task, to be made.
    private func until(_ what: String, line: UInt = #line, _ reached: () -> Bool) async {
        for _ in 0..<400 where !reached() { try? await Task.sleep(for: .milliseconds(5)) }
        XCTAssertTrue(reached(), what, line: line)
    }

    private func deleteView(_ refs: [MessageRef]) -> HostValue {
        .object(["do": .string("deletion"), "channel": .bytes(Self.id(0x50)), "scope": .string("messages"),
                 "covered": .array(refs.map { .object(["device": .bytes($0.device), "name": .bytes($0.name)]) })])
    }

    func testAnOpenedFilesRequestAndAnswersAreDeletedOnceItsBytesAreRead() async throws {
        let deleted = Box<[(Data, [MessageRef])]>([])
        let (o, content, conversation) = answeredOpen(file: true, deleted: deleted)
        await o.open(content).value
        XCTAssertTrue(deleted.value.isEmpty, "nothing is deleted before the bytes are read")
        await o.fetchWanted(content)
        await until("the request is deleted") { !deleted.value.isEmpty }
        let (channel, refs) = try XCTUnwrap(deleted.value.first)
        XCTAssertEqual(channel, Self.id(0x50), "the Panels channel")
        XCTAssertEqual(refs.count, 3, "the request, the bot's start and its answer")
        XCTAssertEqual(refs.first, MessageRef(device: Self.id(1), name: Data(repeating: 0xE1, count: 16)), "the request first")
        // The reading drops them: the window still shows the file it read.
        conversation.apply(.delivered([deleteView(refs)]))
        guard case .file(let shown) = o.state(of: content) else { return XCTFail("the window lost its file: \(o.state(of: content))") }
        XCTAssertEqual(shown.content, .markdown("hello"))
        for _ in 0..<20 { await Task.yield() }
        XCTAssertEqual(deleted.value.count, 1, "once")
    }

    func testAFileTheBotLostIsDeletedToo() async {
        let deleted = Box<[(Data, [MessageRef])]>([])
        let (o, content, _) = answeredOpen(file: true, fetch: .gone, deleted: deleted)
        await o.open(content).value
        await o.fetchWanted(content)
        await until("the request is deleted") { !deleted.value.isEmpty }
        XCTAssertEqual(deleted.value.count, 1, "the answer is read whatever the blob came to")
        guard case .unreadable = o.state(of: content) else { return XCTFail("\(o.state(of: content))") }
    }

    func testARefusedOpenIsDeletedOnceReadAndTheWindowKeepsTheSentence() async throws {
        let deleted = Box<[(Data, [MessageRef])]>([])
        let (o, content, conversation) = answeredOpen(file: false, deleted: deleted)
        await o.open(content).value
        XCTAssertTrue(o.closed(content))
        o.settleClosed(content)
        await until("the request is deleted") { !deleted.value.isEmpty }
        let refs = try XCTUnwrap(deleted.value.first).1
        XCTAssertEqual(refs.count, 3)
        conversation.apply(.delivered([deleteView(refs)]))
        guard case .message("That file is empty.") = o.state(of: content) else { return XCTFail("\(o.state(of: content))") }
        o.settleClosed(content)
        for _ in 0..<20 { await Task.yield() }
        XCTAssertEqual(deleted.value.count, 1, "asked twice, deleted once")
    }

    func testAThreadsOwnClickDeletesNothing() async {
        let deleted = Box<[(Data, [MessageRef])]>([])
        let (o, _, _) = answeredOpen(file: true, deleted: deleted)
        let own = FileWindowContent(channel: Self.id(0x3F), thread: "t", bot: Self.id(2), source: .path("/work/notes.md"))
        await o.open(own).value
        XCTAssertFalse(o.closed(own))
        o.settleClosed(own)
        for _ in 0..<20 { await Task.yield() }
        XCTAssertTrue(deleted.value.isEmpty, "design D4: the thread's own /open is unchanged")
    }
}

/// A value a `@MainActor` closure of a test writes and the test reads.
@MainActor final class Box<Value> {
    var value: Value
    init(_ value: Value) { self.value = value }
}
