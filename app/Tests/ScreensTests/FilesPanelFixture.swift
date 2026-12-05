// The Files panel's stand-in link, shared by its model's tests and its window's: a reading, a sender, a fetch and a deletion that record what they are given, and
// the bot's answers delivered as the link would.
@testable import Conversation
import Foundation
import ProtocolHost
@testable import Relay
@testable import Screens
import XCTest

/// Holds a send until the test opens it.
@MainActor
final class FilesPanelGate {
    private var waiter: CheckedContinuation<Void, Never>?
    private var opened = false
    var waiting: Bool { waiter != nil }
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

@MainActor
final class FilesPanelFixture {
    static func id(_ byte: UInt8) -> Data { Data(repeating: byte, count: 32) }
    let app = id(1), mini = id(2), channel = id(0x3F), panels = id(0x50)

    final class Log: @unchecked Sendable {
        var sent: [(Data, OutboxDraft)] = []
        var fetched: [(Data, Data)] = []
        var deleted: [(Data, [MessageRef])] = []
        var blobs: [FetchOutcome] = []
        var targets = 0
        /// One for each send that is to wait, in the order of the sends: a send takes the next, and goes through at once when none is left.
        var gates: [FilesPanelGate] = []
    }

    /// The GitHub panel's switch, which a test turns off.
    final class Setting: @unchecked Sendable { var on = true }

    let model: FilesPanelModel
    let github: GithubPanelModel
    let setting = Setting()
    let opener: FileOpener
    let conversation: ConversationModel
    let log = Log()
    var position = 1

    init(panelsServed names: [String]? = ["files"], current: Bool = true, named: Bool = true, alone: Bool = true, outcome: SendOutcome? = nil, profile: Bool = true) {
        let log = log
        var reading = ReadingModel()
        reading.setOwnDevices([app])
        conversation = ConversationModel(reading: reading)
        var state = DevicesState()
        func row(_ b: UInt8, _ kind: DeviceKind) -> DeviceRow {
            DeviceRow(id: Self.id(b), kind: kind, label: nil, shortForm: "", adder: .none, position: Int(b), active: true, isThisMac: kind == .app, seenAt: nil, onlyHolderEpochs: 0,
                      addedWhileRemoving: false)
        }
        state.rows = [row(1, .app), row(2, .bot)]
        opener = FileOpener(conversation: conversation, devices: DevicesModel(state: state), send: { to, draft in
            log.sent.append((to, draft))
            let name = Data(repeating: UInt8(0xE0 + log.sent.count), count: 16)
            if let gate = log.gates.isEmpty ? nil : log.gates.removeFirst() { await gate.wait() }
            if let outcome { return outcome }
            return .queued(name: name)
        }, fetch: { channel, blob in
            await MainActor.run {
                log.fetched.append((channel, blob))
                return log.blobs.isEmpty ? .gone : log.blobs.removeFirst()
            }
        })
        opener.retryAfter = .milliseconds(1)
        let conversation = conversation
        opener.panels = PanelsChannel(conversation: conversation, create: { _ in .ended }, write: { _ in .ended }, alone: { _ in alone }, found: { _ in [] })
        opener.delete = { to, refs in log.deleted.append((to, refs)) }
        conversation.apply(.arrangement(.object(["sections": .null, "panels": named ? .string(String(repeating: "50", count: 32)) : .null, "current": .bool(current), "behind": .bool(false), "notApplied": .bool(false)])))
        model = FilesPanelModel(opener: opener)
        github = GithubPanelModel(opener: opener, setting: { [setting] in setting.on })
        if profile { tell(panels: names) }
    }

    /// A deletion reaches the reading as the relay's `deletion` view does: the channel is read again without the messages, so its `panels` and `panelPrompts` lose the request.
    func deleteForReal() {
        let (log, conversation) = (log, conversation)
        opener.delete = { to, refs in
            log.deleted.append((to, refs))
            conversation.apply(.delivered([.object(["do": .string("deletion"), "channel": .bytes(to), "scope": .string("messages"),
                                                    "covered": .array(refs.map { .object(["device": .bytes($0.device), "name": .bytes($0.name)]) })])]))
        }
    }

    func tell(panels names: [String]?) {
        var profile: [String: HostValue] = ["name": .string("mini")]
        if let names { profile["panels"] = .array(names.map(HostValue.string)) }
        conversation.apply(.profile(.object(["do": .string("profile"), "bot": .bytes(mini), "profile": .object(profile)])))
    }

    func deliver(kind: Int, from sender: Data, json: [String: Any], name: Data, to: Data? = nil, re: MessageRef? = nil, files: [HostValue] = []) {
        conversation.apply(.delivered([.object([
            "do": .string("message"), "position": .number(Double(position)), "channel": .bytes(panels), "sender": .bytes(sender), "name": .bytes(name),
            "epoch": .bytes(Self.id(9)), "time": .number(1_700_000_000_000 + Double(position) * 1000), "kind": .number(Double(kind)), "to": to.map { .bytes($0) } ?? .null,
            "blobs": .array([]), "files": .array(files), "re": re.map { .object(["device": .bytes($0.device), "name": .bytes($0.name)]) } ?? .null,
            "text": .string(String(decoding: try! JSONSerialization.data(withJSONObject: json), as: UTF8.self)), "again": .bool(false),
        ])]))
        position += 1
    }

    /// The relay's echo of the `n`th request, then the bot's start and its answer: a list (the blob) or a sentence.
    @discardableResult
    func answer(request n: Int = 1, list: Bool = true, sentence: String? = nil, panel: String = "files", started: Bool = true) -> MessageRef {
        let name = Data(repeating: UInt8(0xE0 + n), count: 16)
        let prompt = MessageRef(device: app, name: name)
        deliver(kind: 2, from: app, json: ["text": "/" + panel, "open": true, "panel": panel], name: name, to: mini)
        guard started else { return prompt }
        botAnswers(request: n, to: prompt, list: list, sentence: sentence, panel: panel)
        return prompt
    }

    /// The bot's start and its answer to the `n`th request, whose echo is read already: what a bot that is slow gives after the request was replaced. Their names.
    @discardableResult
    func botAnswers(request n: Int, to prompt: MessageRef, list: Bool = true, sentence: String? = nil, panel: String = "files") -> [Data] {
        let (start, answer) = (Data(repeating: UInt8(0x10 + n), count: 16), Data(repeating: UInt8(0x20 + n), count: 16))
        deliver(kind: 3, from: mini, json: [:], name: start, re: prompt)
        let blob: [HostValue] = list ? [.object(["blob": .bytes(Data(repeating: UInt8(0x70 + n), count: 32)), "size": .number(100), "type": .string("application/json"), "name": .string(panel + ".json")])] : []
        deliver(kind: 5, from: mini, json: ["markdown": sentence ?? "", "panel": panel], name: answer, re: prompt, files: blob)
        return [start, answer]
    }

    /// The bot restarted before it answered the `n`th request: the echo of the request, then the cut.
    @discardableResult
    func cut(request n: Int = 1, panel: String) -> MessageRef {
        let prompt = answer(request: n, panel: panel, started: false)
        deliver(kind: 6, from: mini, json: [:], name: Data(repeating: UInt8(0x30 + n), count: 16), re: prompt)
        return prompt
    }

    static func blob(_ entries: String = #"{"path":"README.md","size":412,"changed":true},{"path":"src/a.ts","size":9,"changed":false}"#, scope: String = "thread") -> FetchOutcome {
        .file(Data(#"{"folder":"/work/demo","repository":"o/demo","branch":"main","partial":false,"scope":"\#(scope)","entries":[\#(entries)]}"#.utf8))
    }

    func place(thread: String? = "ab12") -> FilesPanelModel.Place { .init(channel: channel, thread: thread, bot: mini) }

    /// What the GitHub panel is about: the channel, whatever thread is open.
    var githubPlace: GithubPanelModel.Place { .init(channel: channel, thread: nil, bot: mini) }

    /// The bot's lists as its blob carries them (`GithubPanel`, `src/chat/seam.ts`): a pull request that fails two checks and waits for review, an open issue and a closed one, a commit.
    static func githubBlob(errors: String = "[]", prs: String? = nil, issues: String? = nil, commits: String? = nil, openIssues: Int? = nil) -> FetchOutcome {
        let pull = #"{"number":18,"title":"Add a --version flag to the CLI","author":"ada","updatedAt":"2026-12-02T08:00:00Z","isDraft":false,"headRefName":"feat/version","baseRefName":"main","reviewDecision":"REVIEW_REQUIRED","checks":"failing 2","url":"https://github.com/o/demo/pull/18"}"#
        let issue = #"{"number":4,"title":"Crash on an empty file","state":"OPEN","labels":[{"name":"bug","color":"d73a4a"}],"author":"bob","comments":3,"updatedAt":"2026-12-01T09:00:00Z","body":"Steps:\n\n1. Open it","url":"https://github.com/o/demo/issues/4"}"#
        let closed = #"{"number":3,"title":"Old one","state":"CLOSED","labels":[],"author":"bob","comments":0,"updatedAt":"2026-11-01T09:00:00Z","body":"","url":"https://github.com/o/demo/issues/3"}"#
        let commit = #"{"sha":"0123456789abcdef0123456789abcdef01234567","author":"Ada","date":"2026-12-03T11:00:00+01:00","subject":"Fix the thing"}"#
        return .file(Data(#"{"repository":"o/demo","defaultBranch":"main","readAt":1700000000000,"prs":[\#(prs ?? pull)],"issues":[\#(issues ?? issue),\#(closed)],"commits":[\#(commits ?? commit)],"errors":\#(errors)\#(openIssues.map { #","openIssues":\#($0)"# } ?? "")}"#.utf8))
    }

    /// Waits until `reached` holds, for a test whose effect runs on a task of its own.
    func until(_ what: String, line: UInt = #line, _ reached: () -> Bool) async {
        for _ in 0..<400 where !reached() { try? await Task.sleep(for: .milliseconds(5)) }
        XCTAssertTrue(reached(), what, line: line)
    }

    /// The panel's list read: asked, answered with `blob` and settled.
    func read(_ blob: FetchOutcome = FilesPanelFixture.blob(), thread: String? = "ab12") async {
        await model.follow(place(thread: thread)).value
        log.blobs = [blob]
        answer()
        await model.settleAnswered()
    }
}
