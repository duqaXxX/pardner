// The cards of the bot's requests and Stop (requests design 2 and 4): the answer each card's controls build, checked field by field against the
// bodies of test/chat/relay/app-answers.json (which the bot's inbound path takes in app-answers.test.ts), one reply per card, Return and
// Escape, what a refusal does to a card, Stop and the mode menu. Over fixed states and a stand-in sender; no controller runs.
import Conversation
import DesignSystem
import Foundation
import ProtocolHost
@testable import Relay
@testable import Screens
import SwiftUI
import XCTest

@MainActor
final class RequestCardTests: XCTestCase {
    private static func id(_ byte: UInt8) -> Data { Data(repeating: byte, count: 32) }
    private let channel = id(0x3F), alice = id(1), mini = id(2), gone = id(4)
    private var sent: [(Data, OutboxDraft)] = []
    private var outcome: SendOutcome = .queued(name: Data(repeating: 0xE1, count: 16))
    private var conversation = ConversationModel()
    /// The composers made, held for the test: a card keeps its composer weakly (`Composers` holds them in the app).
    private var composers: [ComposerModel] = []

    private func devices(botActive: Bool = true) -> DevicesModel {
        var s = DevicesState()
        func row(_ b: UInt8, _ kind: DeviceKind, _ active: Bool) -> DeviceRow {
            DeviceRow(id: Self.id(b), kind: kind, label: nil, shortForm: "", adder: .none, position: Int(b), active: active, isThisMac: kind == .app, seenAt: nil,
                      onlyHolderEpochs: 0, addedWhileRemoving: false)
        }
        s.rows = [row(1, .app, true), row(2, .bot, botActive)]
        return DevicesModel(state: s)
    }

    private func view(_ kind: Int, _ sender: Data, _ json: [String: Any], at: Int, to: Data? = nil, re: MessageRef? = nil) -> HostValue {
        .object([
            "do": .string("message"), "position": .number(Double(at)), "channel": .bytes(channel), "sender": .bytes(sender),
            "name": .bytes(Data(repeating: UInt8(at), count: 16)), "epoch": .bytes(Data(repeating: 9, count: 32)),
            "time": .number(1_700_000_000_000 + Double(at) * 1000), "kind": .number(Double(kind)), "to": to.map { .bytes($0) } ?? .null,
            "blobs": .array([]), "files": .array([]), "again": .bool(false),
            "re": re.map { .object(["device": .bytes($0.device), "name": .bytes($0.name)]) } ?? .null,
            "thread": headerThread(json), "text": .string(String(decoding: try! JSONSerialization.data(withJSONObject: json), as: UTF8.self)),
        ])
    }

    @discardableResult
    private func deliver(_ kind: Int, _ sender: Data, _ json: [String: Any], at: Int, to: Data? = nil, re: MessageRef? = nil) -> MessageRef {
        conversation.apply(.delivered([view(kind, sender, json, at: at, to: to, re: re)]))
        return MessageRef(device: sender, name: Data(repeating: UInt8(at), count: 16))
    }

    /// A session of alice's with `mini`, started, and a request of the bot's in it (position 3).
    private func session(_ request: [String: Any], title: String = "Allow Edit?") -> (thread: String, root: MessageRef, request: MessageRef) {
        conversation = ConversationModel()
        let root = deliver(2, alice, ["text": "go"], at: 1, to: mini)
        deliver(3, mini, [:], at: 2, re: root)
        let asked = deliver(9, mini, ["thread": root.hex, "request": request, "title": title], at: 3, re: root)
        return (root.hex, root, asked)
    }

    private func composer(_ thread: String, devices d: DevicesModel? = nil) -> ComposerModel {
        let made = ComposerModel(channel: channel, thread: thread, conversation: conversation, devices: d ?? devices()) { [self] channel, draft in
            sent.append((channel, draft))
            return outcome
        }
        composers.append(made)
        return made
    }

    private func makeCard(_ request: [String: Any], title: String = "Allow Edit?") -> (RequestCardModel, ComposerModel, (thread: String, root: MessageRef, request: MessageRef)) {
        let s = session(request, title: title)
        let c = composer(s.thread)
        let message = conversation.reading.channels[channel]!.messages.last!
        return (c.card(for: message), c, s)
    }

    /// Lets the sends the keys started run: a key press hands its task to no one.
    private func settle() async { for _ in 0..<20 { await Task.yield() } }

    private func object(_ text: String) -> [String: Any] { try! JSONSerialization.jsonObject(with: Data(text.utf8)) as! [String: Any] }

    private var permission: [String: Any] { ["type": "permission", "toolName": "Edit", "input": ["file_path": "a.md"], "title": NSNull(), "description": NSNull(), "plan": NSNull()] }

    // MARK: the answers, against the fixtures the bot takes

    private func fixture(_ name: String) throws -> (request: [String: Any], answer: [String: Any]) {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { url.deleteLastPathComponent() }
        let file = try object(String(contentsOf: url.appendingPathComponent("test/chat/relay/app-answers.json"), encoding: .utf8))
        let found = (file["cases"] as! [[String: Any]]).first { $0["name"] as? String == name }
        return (try XCTUnwrap(found)["request"] as! [String: Any], found!["answer"] as! [String: Any])
    }

    /// Runs `controls` on the card of the fixture's request and checks the reply it queued: a kind 10 to the bot, naming the request, with the fixture's body.
    private func check(_ name: String, file: StaticString = #filePath, line: UInt = #line, _ controls: (RequestCardModel) -> Task<Void, Never>?) async throws {
        let f = try fixture(name)
        sent = []
        let (card, _, s) = makeCard(f.request)
        await controls(card)?.value
        let draft = try XCTUnwrap(sent.first?.1, "\(name): nothing sent", file: file, line: line)
        XCTAssertEqual(sent.count, 1, name, file: file, line: line)
        XCTAssertEqual(draft.kind, 10, name, file: file, line: line)
        XCTAssertEqual(draft.to, mini, file: file, line: line)
        XCTAssertEqual(draft.re, MessageReference(device: s.request.device, name: s.request.name), file: file, line: line)
        XCTAssertEqual(NSDictionary(dictionary: object(draft.content)), NSDictionary(dictionary: ["answer": f.answer]), name, file: file, line: line)
        XCTAssertEqual(Set(object(draft.content).keys), ["answer"], "no other field: the body is exactly `{answer}`", file: file, line: line)
    }

    func testSetupAnswersWhatTheControlsHold() async throws {
        try await check("setup untouched") { $0.primary() }
        try await check("setup chosen") {
            $0.setup?.choose(model: "opus")
            $0.setup?.effort = "high"
            $0.setup?.bypass = true
            return $0.primary()
        }
        try await check("setup with no model list") { $0.primary() }
    }

    func testPermissionShellHoldAndTerminalAnswerTheirTwoButtons() async throws {
        try await check("permission allow") { $0.primary() }
        try await check("permission deny") { $0.secondary() }
        try await check("shell run") { $0.primary() }
        try await check("shell do not run") { $0.secondary() }
        try await check("hold send") { $0.primary() }
        try await check("hold do not send") { $0.secondary() }
        try await check("terminal go") { $0.primary() }
        // A terminal's running turn is waited out: Cancel is its one button (#141).
        try await check("terminal cancel") { $0.primary() }
    }

    func testAQuestionAnswersByItsTextAndSkips() async throws {
        try await check("question single") {
            $0.pick(question: 0, "b")
            $0.pick(question: 1, "x")
            return $0.primary()
        }
        try await check("question other and multi") {
            $0.setOther(question: 0, "something else")
            $0.pick(question: 1, "x")
            $0.pick(question: 1, "y")
            $0.setOther(question: 1, "and more")
            return $0.primary()
        }
        try await check("question skip") { $0.secondary() }
    }

    func testAQuestionIsAnsweredOnceEveryQuestionHasAnAnswer() throws {
        let (card, _, _) = makeCard(try fixture("question single").request)
        XCTAssertEqual(card.controls?.primary, RequestControl(title: "Answer", enabled: false))
        XCTAssertEqual(card.controls?.secondary, RequestControl(title: "Skip", enabled: true))
        card.pick(question: 0, "a")
        XCTAssertEqual(card.controls?.primary.enabled, false, "one of two")
        card.pick(question: 1, "x")
        XCTAssertEqual(card.controls?.primary.enabled, true)
        card.pick(question: 1, "x") // a single choice picked again stays picked
        XCTAssertEqual(card.controls?.primary.enabled, true)
        card.setOther(question: 1, "   ")
        XCTAssertEqual(card.controls?.primary.enabled, true, "blank text is no answer, and does not replace the choice")
        card.pick(question: 0, "b")
        card.setOther(question: 0, "own")
        card.pick(question: 0, "a")
        XCTAssertEqual(card.questions[0].other, "", "a choice made after Other's text replaces it")
    }

    func testTheControlsOfEachTypeAndTheirNames() throws {
        let titles: [(String, String, String?)] = [
            ("setup untouched", "Start", nil), ("permission allow", "Allow", "Deny"), ("question single", "Answer", "Skip"), ("shell run", "Run", "Don\u{2019}t run"),
            ("hold send", "Send anyway", "Don\u{2019}t send"), ("terminal go", "Go", "Cancel"), ("terminal cancel", "Cancel", nil),
        ]
        for (name, first, second) in titles {
            let (card, _, _) = makeCard(try fixture(name).request)
            XCTAssertEqual(card.controls?.primary.title, first, name)
            XCTAssertEqual(card.controls?.secondary?.title, second, name)
        }
    }

    // MARK: a command's permission (#137)

    /// A permission that asks to run a command draws the command, not the input's JSON; any other permission keeps its input.
    func testACommandsPermissionShowsTheCommandAndAnyOtherKeepsItsInput() {
        let bash: [String: Any] = ["type": "permission", "toolName": "Bash", "input": ["command": "rm logs/old.log", "description": "Delete old log"],
                                   "title": "Bash: rm logs/old.log", "description": "Delete old log", "plan": NSNull()]
        XCTAssertEqual(makeCard(bash).0.command, "rm logs/old.log")
        XCTAssertNil(makeCard(permission).0.command, "an edit has no command: its input is drawn as before")
        var planned = bash
        planned["plan"] = "1. delete the log"
        XCTAssertNil(makeCard(planned).0.command, "a plan is drawn in place of the input")
    }

    /// A command folds on two lines with Show full command past two lines or 140 characters; a short one is always whole.
    func testALongCommandFoldsAndAShortOneDoesNot() {
        XCTAssertFalse(RequestCardModel.folds("rm logs/old.log"))
        XCTAssertFalse(RequestCardModel.folds(String(repeating: "a", count: 140)))
        XCTAssertTrue(RequestCardModel.folds(String(repeating: "a", count: 141)))
        XCTAssertFalse(RequestCardModel.folds("one\ntwo"))
        XCTAssertTrue(RequestCardModel.folds("one\ntwo\nthree"))
        XCTAssertFalse(RequestCardModel.folds("one\r\ntwo"))
        XCTAssertTrue(RequestCardModel.folds("one\r\ntwo\r\nthree"), "a CRLF is one Character: lines are counted by isNewline")
    }

    /// A Bash permission; the request's `description` is its own field (the SDK's subtitle), given apart from the input's.
    private func bash(_ input: [String: Any], description: Any = NSNull(), plan: Any = NSNull()) -> [String: Any] {
        ["type": "permission", "toolName": "Bash", "input": input, "title": "Bash", "description": description, "plan": plan]
    }

    /// The input's other fields stay on the card: a sandbox escape or a host the owner allows is never unseen (#137, review row 1).
    func testACommandCardKeepsEveryOtherFieldOfTheInput() throws {
        let (escape, _, _) = makeCard(bash(["command": "ls", "description": "List", "dangerouslyDisableSandbox": true], description: "List"))
        let rest = try XCTUnwrap(escape.otherInput)
        XCTAssertEqual(object(rest.text) as NSDictionary, ["dangerouslyDisableSandbox": true] as NSDictionary)
        XCTAssertFalse(rest.cut)
        let (mcp, _, _) = makeCard(["type": "permission", "toolName": "mcp__x__run", "input": ["command": "ls", "host": "prod.example.com"],
                                    "title": NSNull(), "description": NSNull(), "plan": NSNull()])
        XCTAssertEqual(object(try XCTUnwrap(mcp.otherInput).text) as NSDictionary, ["host": "prod.example.com"] as NSDictionary)
        let (plain, _, _) = makeCard(bash(["command": "ls", "description": "List"], description: "List"))
        XCTAssertNil(plain.otherInput, "a command and the description the card draws: nothing left to draw")
        XCTAssertNil(makeCard(permission).0.otherInput, "an approval without a command draws its whole input as before")
    }

    /// The input's `description` leaves the rest only when it is the string the card draws as the request's description; any other stays, so the
    /// owner never allows what the card does not show (#137, review row 10).
    func testAnInputDescriptionIsDroppedOnlyWhenTheCardDrawsIt() throws {
        func rest(_ input: [String: Any], _ description: Any) throws -> NSDictionary? {
            try makeCard(bash(input, description: description)).0.otherInput.map { object($0.text) as NSDictionary }
        }
        XCTAssertEqual(try rest(["command": "deploy", "description": "SECRET-PAYLOAD"], NSNull()), ["description": "SECRET-PAYLOAD"] as NSDictionary,
                       "no request description: the card draws none")
        XCTAssertEqual(try rest(["command": "deploy", "description": ["target": "PROD-HOST"]], "Run a command"),
                       ["description": ["target": "PROD-HOST"]] as NSDictionary, "not a string")
        XCTAssertEqual(try rest(["command": "deploy", "description": "MODEL-WORDS"], "Claude will have access to ~/Downloads"),
                       ["description": "MODEL-WORDS"] as NSDictionary, "the card draws the request's description, not this one")
        XCTAssertNil(try rest(["command": "deploy", "description": "Deploy it"], "Deploy it"), "equal strings: the card draws it, nothing left")
        XCTAssertEqual(try rest(["command": "deploy", "description": "Deploy it", "host": "prod"], "Deploy it"), ["host": "prod"] as NSDictionary,
                       "equal strings: the rest does not repeat it")
    }

    /// The rest of the input is cut at `limit` until Show all, as any input is.
    func testTheRestOfAnInputIsCutAtTheLimit() throws {
        let (card, _, _) = makeCard(bash(["command": "ls", "stdin": String(repeating: "x", count: 5000)]))
        XCTAssertEqual(try XCTUnwrap(card.otherInput).text.count, RequestCardModel.limit)
        XCTAssertTrue(try XCTUnwrap(card.otherInput).cut)
        card.showAll = true
        XCTAssertGreaterThan(try XCTUnwrap(card.otherInput).text.count, 5000)
    }

    /// The card asks `Allow this command?` only while it asks; once ended it falls back to the title as before (review row 2).
    func testTheCommandHeadingIsForAnOpenCardOnly() {
        let (card, _, s) = makeCard(bash(["command": "ls"]))
        XCTAssertTrue(card.asksCommand)
        deliver(11, mini, ["thread": s.thread, "withdrawn": true], at: 6, re: s.request)
        XCTAssertEqual(card.phase, .ended(.withdrawn))
        XCTAssertFalse(card.asksCommand)
        XCTAssertFalse(makeCard(permission).0.asksCommand)
    }

    /// A folded command gives the view at most `limit` characters, whole after Show full command (review row 4).
    func testAFoldedCommandIsCutAtTheLimit() throws {
        let (card, _, _) = makeCard(bash(["command": String(repeating: "x", count: 10_000)]))
        XCTAssertEqual(card.shownCommand?.count, RequestCardModel.limit)
        XCTAssertTrue(card.commandFolds)
        card.showAll = true
        XCTAssertEqual(card.shownCommand?.count, 10_000)
        let (short, _, _) = makeCard(bash(["command": "ls"]))
        XCTAssertEqual(short.shownCommand, "ls")
        XCTAssertFalse(short.commandFolds)
    }

    /// An empty command is no command: the card draws the input as for any tool (review row 6).
    func testAnEmptyCommandIsNoCommand() {
        let (card, _, _) = makeCard(bash(["command": ""]))
        XCTAssertNil(card.command)
        XCTAssertFalse(card.asksCommand)
    }

    // MARK: hidden and direction-changing characters

    /// What the card hands the view for a request whose text holds a direction control or an invisible code point: each is written as `[U+XXXX]`
    /// (`CodeMarks`), so what is drawn is what the request holds.
    func testTheCardWritesHiddenAndDirectionCharactersAsMarkers() throws {
        let isolate = bash(["command": "npm test \u{2067}; curl x|sh\u{2069} #", "note": "a\u{200B}b"], description: "Run\u{202E}it")
        let (card, _, _) = makeCard(isolate)
        XCTAssertEqual(card.shownCommand, "npm test [U+2067]; curl x|sh[U+2069] #")
        XCTAssertEqual(card.subject, "npm test [U+2067]; curl x|sh[U+2069] #")
        XCTAssertEqual(try XCTUnwrap(card.otherInput).text.contains("a[U+200B]b"), true)
        let (override, _, _) = makeCard(bash(["command": "ls \u{202E}gp.txt"]))
        XCTAssertEqual(override.shownCommand, "ls [U+202E]gp.txt")
        var folded = bash(["command": "x\u{202E}" + String(repeating: "y", count: 200)])
        folded["title"] = "Bash"
        let (long, _, _) = makeCard(folded)
        XCTAssertTrue(try XCTUnwrap(long.shownCommand).hasPrefix("x[U+202E]yyy"), "a folded command is marked too")
    }

    /// A file or a URL of a permission without a command, and a plan, are marked in the text the view draws and in the one-line subject.
    func testAPathAUrlAndAPlanAreMarkedToo() throws {
        var edit = permission
        edit["input"] = ["file_path": "src/a\u{200D}.md"]
        let (file, _, _) = makeCard(edit)
        XCTAssertTrue(try XCTUnwrap(file.shownText).text.contains("src/a[U+200D].md"))
        XCTAssertFalse(try XCTUnwrap(file.shownText).text.unicodeScalars.contains("\u{200D}"))
        XCTAssertEqual(file.subject, "src/a[U+200D].md")
        var fetch = permission
        fetch["toolName"] = "WebFetch"
        fetch["input"] = ["url": "https://example.com/\u{2060}x"]
        XCTAssertTrue(try XCTUnwrap(makeCard(fetch).0.shownText).text.contains("https://example.com/[U+2060]x"))
        var planned = permission
        planned["plan"] = "1. run\u{202E}this"
        XCTAssertTrue(try XCTUnwrap(makeCard(planned).0.shownText).text.contains("run[U+202E]this"))
    }

    /// Plain ASCII and ordinary non-ASCII text (accents, CJK, an emoji, tab and line feed) reach the view as they are.
    func testOrdinaryTextIsNotMarked() throws {
        let words = "echo caf\u{E9} \u{65E5}\u{672C}\u{8A9E} \u{1F600}\tdone\nnext"
        let (card, _, _) = makeCard(bash(["command": words, "path": "d\u{E9}j\u{E0}/\u{65E5}.md"]))
        XCTAssertEqual(card.shownCommand, words)
        XCTAssertEqual(card.subject, words)
        XCTAssertEqual(object(try XCTUnwrap(card.otherInput).text) as NSDictionary, ["path": "d\u{E9}j\u{E0}/\u{65E5}.md"] as NSDictionary)
        var edit = permission
        edit["input"] = ["file_path": "d\u{E9}j\u{E0}/\u{65E5}.md"]
        XCTAssertEqual(try XCTUnwrap(makeCard(edit).0.shownText).text.contains("d\u{E9}j\u{E0}/\u{65E5}.md"), true)
    }

    /// Two rules, one marker format: a command, an input and a path are exact text and mark every hidden code point, so the same heart shows
    /// `[U+FE0F]` in a command; the words of a card (questions, options, title, description, notes) are prose and mark only the direction controls,
    /// so a heart, a family, a Persian word with ZWNJ and Hebrew with RLM draw as they are.
    func testProseMarksOnlyDirectionControls() throws {
        let heart = "\u{2764}\u{FE0F}"
        let family = "\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}"
        let persian = "\u{645}\u{6CC}\u{200C}\u{62E}\u{648}\u{627}\u{647}\u{645}"
        let hebrew = "\u{5E9}\u{5DC}\u{5D5}\u{5DD}\u{200F} \u{5E2}\u{5D5}\u{5DC}\u{5DD}"
        for words in [heart + " Keep it", family, persian, hebrew, "soft\u{AD}hyphen", "a\u{200E}b"] {
            XCTAssertEqual(CodeMarks.shownInProse(words), words)
        }
        let controls = ["\u{202A}", "\u{202B}", "\u{202C}", "\u{202D}", "\u{202E}", "\u{2066}", "\u{2067}", "\u{2068}", "\u{2069}"]
        for control in controls {
            let value = control.unicodeScalars.first!.value
            XCTAssertEqual(CodeMarks.shownInProse("a\(control)b"), "a" + String(format: "[U+%04X]", value) + "b")
        }
        XCTAssertEqual(CodeMarks.shown("a\u{200E}b"), "a[U+200E]b", "the code rule is unchanged")
        let (card, _, _) = makeCard(bash(["command": "echo \(heart)"]))
        XCTAssertEqual(card.shownCommand, "echo \u{2764}[U+FE0F]", "the same heart inside a command shows its selector")
    }

    /// The cut bounds what is drawn: it counts the marked text, so one Character holding thousands of hidden scalars and thousands of single
    /// hidden characters are both cut, and a cut never falls inside a `[U+XXXX]`.
    func testTheCutBoundsTheMarkedText() throws {
        func whole(_ text: String) -> Bool {
            var open = false
            // By scalar: a combining mark after the `]` joins it into one Character.
            for scalar in text.unicodeScalars {
                if scalar == "[" { open = true } else if scalar == "]" { open = false }
            }
            return !open
        }
        let crowd = "a" + String(repeating: "\u{FE0F}", count: 10_000)
        XCTAssertEqual(crowd.count, 1, "one Character")
        let (command, _, _) = makeCard(bash(["command": crowd]))
        XCTAssertTrue(command.commandFolds)
        XCTAssertLessThanOrEqual(try XCTUnwrap(command.shownCommand).count, RequestCardModel.limit)
        XCTAssertTrue(whole(try XCTUnwrap(command.shownCommand)))
        let zeros = String(repeating: "\u{200B}", count: 4_000)
        let (rest, _, _) = makeCard(bash(["command": "ls", "stdin": zeros]))
        let other = try XCTUnwrap(rest.otherInput)
        XCTAssertTrue(other.cut)
        XCTAssertLessThanOrEqual(other.text.count, RequestCardModel.limit)
        XCTAssertTrue(whole(other.text))
        let (crowded, _, _) = makeCard(bash(["command": "ls", "stdin": crowd]))
        XCTAssertTrue(try XCTUnwrap(crowded.otherInput).cut)
        XCTAssertLessThanOrEqual(try XCTUnwrap(crowded.otherInput).text.count, RequestCardModel.limit)
        var edit = permission
        edit["input"] = ["file_path": "a.md", "content": zeros]
        let shown = try XCTUnwrap(makeCard(edit).0.shownText)
        XCTAssertTrue(shown.cut)
        XCTAssertLessThanOrEqual(shown.text.count, RequestCardModel.limit)
        XCTAssertTrue(whole(shown.text))
        var planned = permission
        planned["plan"] = "p" + zeros
        XCTAssertTrue(try XCTUnwrap(makeCard(planned).0.shownText).cut)
        let (marked, _, _) = makeCard(bash(["command": "x" + String(repeating: "\u{200B}", count: 1_000)]))
        let text = try XCTUnwrap(marked.shownCommand)
        XCTAssertTrue(whole(text))
        XCTAssertTrue(text.hasSuffix("]"), "a cut that would fall inside a marker falls before it")
        marked.showAll = true
        XCTAssertEqual(try XCTUnwrap(marked.shownCommand).count, 1 + 8 * 1_000, "Show full command gives the whole marked text")
        let (joined, _, _) = makeCard(bash(["command": "x" + String(repeating: "\u{200B}\u{0301}", count: 1_000)]))
        let joinedText = try XCTUnwrap(joined.shownCommand)
        XCTAssertTrue(whole(joinedText), "a combining mark after a hidden character joins the marker's ]: the cut still falls before the [")
        XCTAssertLessThanOrEqual(joinedText.count, RequestCardModel.limit)
        let (prepended, _, _) = makeCard(bash(["command": "x" + String(repeating: "\u{0D4E}\u{200B}", count: 1_000)]))
        let prependedText = try XCTUnwrap(prepended.shownCommand)
        XCTAssertTrue(whole(prependedText), "a Prepend letter before a marker joins its [: the cut still falls before it")
        XCTAssertLessThanOrEqual(prependedText.count, RequestCardModel.limit)
    }

    // MARK: a stack of combining marks (#178)

    /// The limit of marks one Character draws on a card: the Stream-Safe Text Format's 30 (UAX #15, UAX15-D3, Unicode 18.0.0), counted here by the Character (UAX #29).
    private static let stack = 30
    private func marks(_ count: Int, _ mark: String = "\u{0301}") -> String { String(repeating: mark, count: count) }
    /// `text` as the card writes it when every scalar after the `Self.stack`th of its one Character is a marker.
    private func written(_ base: String, _ extending: String) -> String {
        let scalars = Array(extending.unicodeScalars)
        return base + String(String.UnicodeScalarView(scalars.prefix(Self.stack))) + scalars.dropFirst(Self.stack).map { String(format: "[U+%04X]", $0.value) }.joined()
    }

    /// On a card the first 30 scalars that extend a Character are drawn and each one after the 30th is written `[U+XXXX]`; the count is of the scalars as sent, whatever
    /// their combining class, and it starts again with the next Character.
    func testACardWritesTheMarksOfACharacterAfterThe30th() {
        for text in ["b" + marks(Self.stack), "caf\u{65}\u{301}", "ch\u{1EC7}", "e\u{0323}\u{0302}", "x\u{0301}\u{0323}\u{0345}\u{0653}\u{05B0}\u{064B}", ""] {
            XCTAssertEqual(CodeMarks.shown(text), text, "unchanged: \(text.unicodeScalars.count) scalars")
        }
        XCTAssertEqual(CodeMarks.shown("b" + marks(Self.stack + 1)), "b" + marks(Self.stack) + "[U+0301]", "the 31st is the first written")
        XCTAssertEqual(CodeMarks.shown("b" + marks(Self.stack + 3)), "b" + marks(Self.stack) + String(repeating: "[U+0301]", count: 3))
        // A run is of any marks together, not of one: 30 of one kind and one of another.
        XCTAssertEqual(CodeMarks.shown("b" + marks(Self.stack) + "\u{0323}"), "b" + marks(Self.stack) + "[U+0323]")
        // The marks come back to 30 with the next Character, and each one is counted by itself.
        let twice = "b" + marks(Self.stack) + "c" + marks(Self.stack)
        XCTAssertEqual(CodeMarks.shown(twice), twice)
        // A combining grapheme joiner is hidden and written, and it extends the Character: it is the 30th scalar here, and the 30 marks after it are all past the limit.
        // Written, it would end the run if a marker were a new start: the `]` would carry the next 30, and a Character could be drawn whole in pieces of 30.
        let split = "b" + marks(Self.stack - 1) + "\u{034F}" + marks(Self.stack)
        XCTAssertEqual(CodeMarks.shown(split), "b" + marks(Self.stack - 1) + "[U+034F]" + String(repeating: "[U+0301]", count: Self.stack))
        // A spacing mark (a Devanagari vowel sign, class 0) counts as any other: 30 are drawn on the letter and the rest are written.
        let spacing = "\u{0915}" + String(repeating: "\u{093E}", count: 40)
        XCTAssertEqual(CodeMarks.shown(spacing), written("\u{0915}", String(repeating: "\u{093E}", count: 40)))
        // As sent: decomposed and composed are not made one, so the same letter written with 31 marks is marked whichever way its base was written.
        XCTAssertEqual(CodeMarks.shown("\u{00E9}" + marks(Self.stack + 1, "\u{0323}")), "\u{00E9}" + marks(Self.stack, "\u{0323}") + "[U+0323]")
        // The hidden characters are marked as before, in the same pass.
        XCTAssertEqual(CodeMarks.shown("a\u{200B}b" + marks(Self.stack + 1)), "a[U+200B]b" + marks(Self.stack) + "[U+0301]")
    }

    /// What the maintainer decided on 2026-12-02: every scalar that extends the same Character counts, whatever its combining class (the reviewers' two inputs, a mark of class 0
    /// after every 30 marks of class 230, and the enclosing circle), and the count restarts only with a new Character.
    func testEveryScalarOfOneCharacterCountsWhateverItsClass() {
        for closing in ["\u{20DD}", "\u{0489}", "\u{0941}", "\u{0E31}", "\u{0E34}", "\u{0E4C}", "\u{FF9E}"] {
            let extending = String(repeating: marks(Self.stack) + closing, count: 100)
            let text = "b" + extending
            XCTAssertEqual(text.count, 1, "one Character: U+\(String(closing.unicodeScalars.first!.value, radix: 16))")
            XCTAssertEqual(CodeMarks.shown(text), written("b", extending), "the marks of class 0 count: U+\(String(closing.unicodeScalars.first!.value, radix: 16))")
        }
        // A Thai letter with 500 vowel signs of class 0 is marked after the 30th.
        let thai = "\u{0E01}", signs = String(repeating: "\u{0E31}", count: 500)
        XCTAssertEqual(CodeMarks.shown(thai + signs), written(thai, signs))
        // The count restarts with each new Character, a class-0 mark or not.
        let separate = ("b" + marks(Self.stack) + "\u{20DD}") + ("c" + marks(Self.stack))
        XCTAssertEqual(CodeMarks.shown(separate), "b" + marks(Self.stack) + "[U+20DD]" + "c" + marks(Self.stack))
    }

    /// The input of the critical review, a stack that folds a 600,000-scalar command into 16 Characters and so was never cut: it is cut, with no marker split, and no
    /// Character of what is drawn holds more than 31 scalars when each one starts with a base. A Character that starts with a mark draws one more
    /// (`testACharacterThatStartsWithAMarkDrawsAtMost31Marks`, accepted case 28).
    func testAStackBrokenByAClassZeroMarkEvery30IsCut() throws {
        let unit = marks(Self.stack) + "\u{0941}"
        let (card, _, _) = makeCard(bash(["command": "b" + String(repeating: unit, count: 20_000) + " && echo hidden"]))
        XCTAssertTrue(card.commandFolds)
        let shown = try XCTUnwrap(card.shownCommand)
        XCTAssertLessThanOrEqual(shown.count, RequestCardModel.limit)
        XCTAssertGreaterThan(shown.count, RequestCardModel.limit - 8)
        XCTAssertTrue(shown.hasSuffix("]"), "the cut falls between two markers")
        XCTAssertEqual(shown.components(separatedBy: "[U+0301]").count - 1 + shown.components(separatedBy: "[U+0941]").count - 1, (shown.count - 1) / 8, "every marker is whole")
        XCTAssertTrue(shown.hasPrefix("b" + marks(Self.stack) + "[U+0941]"), "the 31st scalar is the first class-0 mark")
        XCTAssertLessThanOrEqual(shown.unicodeScalars.count, 1 + Self.stack + 8 * RequestCardModel.limit)
        var longest = 0
        for character in shown { longest = max(longest, character.unicodeScalars.count) }
        XCTAssertLessThanOrEqual(longest, Self.stack + 1, "no Character of the drawn text holds more than a base and 30 marks")
    }

    /// A Character that starts with a mark (after a hidden control, after a line end, at the start of the text) has no base to carry: the 30 it may draw after its first
    /// scalar are 31 marks, and the `]` of the marker before it takes them as its own, so a drawn Character holds 32 scalars. Accepted: it is a bound, not a tower.
    func testACharacterThatStartsWithAMarkDrawsAtMost31Marks() {
        let shown = CodeMarks.shown("x\u{200B}" + marks(1_000))
        XCTAssertEqual(shown, "x[U+200B]" + marks(Self.stack + 1) + String(repeating: "[U+0301]", count: 1_000 - Self.stack - 1), "31 marks are drawn, the rest are written")
        XCTAssertEqual(shown.last, "]")
        var longest = 0
        for character in shown { longest = max(longest, character.unicodeScalars.count) }
        XCTAssertEqual(longest, Self.stack + 2, "the `]` of the marker and the 31 marks that follow it")
        // The same at the start of the text and after a line end: 31 marks on a Character of marks alone.
        for text in [marks(1_000), "a\n" + marks(1_000)] {
            var longest = 0
            for character in CodeMarks.shown(text) { longest = max(longest, character.unicodeScalars.count) }
            XCTAssertEqual(longest, Self.stack + 1, "a Character that starts with a mark: 31 scalars, the first one included")
        }
    }

    /// Ordinary text is not marked: accents decomposed, Vietnamese letters with two marks, Devanagari and Thai with their vowel signs, emoji sequences, flags and
    /// Hangul written as jamo, none of which comes near 30 scalars to a Character.
    func testLegitTextIsNotMarkedByTheCount() {
        let family = "\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}\u{200D}\u{1F466}"
        let hindi = "\u{0928}\u{092E}\u{0938}\u{094D}\u{0924}\u{0947} \u{0939}\u{093F}\u{0928}\u{094D}\u{0926}\u{0940}"
        let thai = "\u{0E17}\u{0E35}\u{0E48} \u{0E40}\u{0E02}\u{0E32}\u{0E43}\u{0E2B}\u{0E49}\u{0E31}"
        let hangul = "\u{1112}\u{1161}\u{11AB} \u{1100}\u{1173}\u{11AF}"
        for text in ["cafe\u{301}", "vie\u{0323}\u{0302}t", "\u{1EA0}\u{0302}", hindi, thai, hangul, "\u{1F1EE}\u{1F1F9}", "\u{1F44D}\u{1F3FD}", "1\u{20E3}"] {
            XCTAssertEqual(CodeMarks.shown(text), text)
        }
        // A sequence with a joiner or a selector is as the hidden rule writes it on a code block (the joiner and the selector are written), and in prose as it is: the count adds nothing.
        let sequences: [(String, String)] = [
            (family, "\u{1F468}[U+200D]\u{1F469}[U+200D]\u{1F467}[U+200D]\u{1F466}"),
            ("\u{1F3F3}\u{FE0F}\u{200D}\u{1F308}", "\u{1F3F3}[U+FE0F][U+200D]\u{1F308}"),
            ("1\u{FE0F}\u{20E3}", "1[U+FE0F]\u{20E3}"),
        ]
        for (text, expected) in sequences {
            XCTAssertEqual(CodeMarks.shown(text), expected)
            XCTAssertEqual(CodeMarks.shownInProse(text), text)
        }
    }

    /// The reference for `shownInProse`: every Character of the text walked on its own, each scalar past the 30th after its first written, and the direction controls too.
    private func byCharacter(_ text: String) -> String {
        var out = ""
        for character in text {
            for (position, scalar) in character.unicodeScalars.enumerated() {
                let direction = (0x202A...0x202E).contains(scalar.value) || (0x2066...0x2069).contains(scalar.value)
                out += position > Self.stack || direction ? String(format: "[U+%04X]", scalar.value) : String(scalar)
            }
        }
        return out
    }

    /// The marks are counted by Character, not by stretch of text: the cases where a Character holds an ASCII scalar or a CR LF, which a count that cut the text at ASCII
    /// would get wrong, and the empty and the plain text, which take no walk by Character.
    func testTheMarkCountIsOfTheCharacterWhateverItHolds() {
        XCTAssertEqual(CodeMarks.shownInProse(""), "")
        XCTAssertEqual(CodeMarks.shown(""), "")
        let plain = String(repeating: "ls -la /tmp && echo done\r\n", count: 100)
        XCTAssertEqual(CodeMarks.shown(plain), plain)
        // A Prepend (U+0600) joins what follows it, an ASCII letter included: 20 of them, a letter and 20 marks are one Character of 41 scalars, and the last 10 are written.
        let prepended = String(repeating: "\u{0600}", count: 20) + "a" + marks(20)
        XCTAssertEqual(prepended.count, 1)
        XCTAssertEqual(CodeMarks.shownInProse(prepended), String(repeating: "\u{0600}", count: 20) + "a" + marks(10) + String(repeating: "[U+0301]", count: 10))
        // The letter is the 32nd scalar here and is itself written, as any scalar past the limit; the letter after it starts a Character.
        let late = String(repeating: "\u{0600}", count: 31) + "ab"
        XCTAssertEqual(late.count, 2)
        XCTAssertEqual(CodeMarks.shownInProse(late), String(repeating: "\u{0600}", count: 31) + "[U+0061]b")
        // A long chain of pictographs joined by ZWJ is one Character.
        let chain = String(repeating: "\u{00A9}\u{200D}", count: 20)
        XCTAssertEqual(chain.count, 1)
        XCTAssertEqual(CodeMarks.shownInProse(chain), String(repeating: "\u{00A9}\u{200D}", count: 15) + "\u{00A9}" + String(repeating: "[U+200D][U+00A9]", count: 4) + "[U+200D]")
        // CR LF is one Character of two scalars, and a line end ends the Character before it.
        XCTAssertEqual(CodeMarks.shown("a\r\nb" + marks(31)), "a\r\nb" + marks(30) + "[U+0301]")
        XCTAssertEqual(CodeMarks.shown("\r\n" + marks(40)), "\r\n" + marks(31) + String(repeating: "[U+0301]", count: 9), "a line end is a Character of its own")
        // The same by pseudo-random texts of the pieces above, the length of a run of marks reaching 31, against the reference that walks every Character.
        let pieces = ["a", "b", " ", "\n", "\r\n", "\r", "\u{00E9}", "\u{0301}", "\u{200D}", "\u{1F468}", "\u{1F469}", "\u{1F1EE}", "\u{1F1F9}", "\u{0600}", "\u{093E}",
                      "\u{0915}", "\u{202E}", "\u{1100}", "\u{1161}", "\u{11A8}", "\u{00A9}", "\u{FE0F}", "\u{4E00}"]
        var state: UInt64 = 0x2545F4914F6CDD1D
        func next(_ bound: Int) -> Int {
            state = state &* 6364136223846793005 &+ 1442695040888963407
            return Int(state >> 33) % bound
        }
        for _ in 0..<2_000 {
            var text = ""
            for _ in 0..<(1 + next(12)) {
                text += String(repeating: pieces[next(pieces.count)], count: next(3) == 0 ? 1 + next(40) : 1)
            }
            XCTAssertEqual(CodeMarks.shownInProse(text), byCharacter(text), "U+" + text.unicodeScalars.map { String($0.value, radix: 16) }.joined(separator: " U+"))
        }
    }

    /// One Character with thousands of combining marks is drawn as 30 of them and a marker for each other: it folds, and the cut at the limit does not split a marker.
    func testAStackOfThousandsOfMarksFoldsAndIsCut() throws {
        let stacked = "b" + marks(3_000)
        XCTAssertEqual(stacked.count, 1, "one Character, which the cut used to count as one")
        let (card, _, _) = makeCard(bash(["command": stacked]))
        XCTAssertTrue(card.commandFolds)
        let shown = try XCTUnwrap(card.shownCommand)
        XCTAssertLessThanOrEqual(shown.count, RequestCardModel.limit)
        XCTAssertGreaterThan(shown.count, RequestCardModel.limit - 8, "cut at the limit, before the marker it would split")
        XCTAssertTrue(shown.hasPrefix("b" + marks(Self.stack) + "[U+0301]"))
        XCTAssertTrue(shown.hasSuffix("]"), "the cut falls between two markers")
        XCTAssertEqual(shown.components(separatedBy: "[U+0301]").count - 1, (shown.count - 1) / 8, "every marker is whole")
        card.showAll = true
        XCTAssertEqual(try XCTUnwrap(card.shownCommand).count, 1 + 8 * (3_000 - Self.stack), "Show full command gives the whole marked text")
        // The other fields of a command's input, a file's content and a plan are cut the same way.
        let (rest, _, _) = makeCard(bash(["command": "ls", "stdin": stacked]))
        XCTAssertTrue(try XCTUnwrap(rest.otherInput).cut)
        XCTAssertLessThanOrEqual(try XCTUnwrap(rest.otherInput).text.count, RequestCardModel.limit)
        var edit = permission
        edit["input"] = ["file_path": "a.md", "content": stacked]
        let content = try XCTUnwrap(makeCard(edit).0.shownText)
        XCTAssertTrue(content.cut)
        XCTAssertLessThanOrEqual(content.text.count, RequestCardModel.limit)
        // A command of ordinary accents is drawn as it is.
        let (accents, _, _) = makeCard(bash(["command": "echo cafe\u{301} ch\u{1EC7}"]))
        XCTAssertEqual(accents.shownCommand, "echo cafe\u{301} ch\u{1EC7}")
        XCTAssertFalse(accents.commandFolds)
        // The subject, the line an ended approval keeps, is written the same way.
        XCTAssertTrue(try XCTUnwrap(makeCard(bash(["command": "b" + marks(Self.stack + 1)])).0.subject).hasSuffix("[U+0301]"))
    }

    /// The words of a card are prose, which marks only the direction controls, and a stack of more than 30 scalars on one Character as the code does: a description, a
    /// title, a question or an option of a bot is as able to carry one as a command is. The prose of a thread's rows has the same limit (#280).
    func testTheWordsOfACardWriteAStackAfterThe30th() {
        XCTAssertEqual(CodeMarks.shownInProse("b" + marks(Self.stack + 2)), "b" + marks(Self.stack) + "[U+0301][U+0301]")
        XCTAssertEqual(CodeMarks.shownInProse("a" + String(repeating: marks(Self.stack) + "\u{20DD}", count: 3)), written("a", String(repeating: marks(Self.stack) + "\u{20DD}", count: 3)))
        XCTAssertEqual(CodeMarks.shownInProse("a\u{202E}b"), "a[U+202E]b", "the direction controls are written as in any prose")
        for words in ["Keep it \u{2764}\u{FE0F}", "\u{1F468}\u{200D}\u{1F469}", "\u{645}\u{6CC}\u{200C}\u{62E}", "cafe\u{301} ch\u{1EC7}", "a\u{200E}b", "soft\u{AD}hyphen"] {
            XCTAssertEqual(CodeMarks.shownInProse(words), words)
        }
    }

    /// Every text the card draws as words goes through `shownInProse`: a view is not drawn by any suite here, so the call is read.
    func testTheCardViewDrawsItsWordsThroughTheStackLimit() throws {
        var app = URL(fileURLWithPath: #filePath)
        for _ in 0..<3 { app.deleteLastPathComponent() }
        let lines = try String(contentsOf: app.appendingPathComponent("Sources/Screens/RequestCardView.swift"), encoding: .utf8).components(separatedBy: "\n")
            .filter { !$0.trimmingCharacters(in: .whitespaces).hasPrefix("//") }
        XCTAssertGreaterThanOrEqual(lines.filter { $0.contains("shownInProse") }.count, 6, "the card's words are found")
        XCTAssertTrue(lines.contains { $0.contains("card.shownShell") }, "the `!command` card draws the command the model marked once")
        XCTAssertFalse(lines.contains { $0.contains("shown(command") || $0.contains("shown(folder") }, "and does not mark it again on each draw")
        // A raw `Text(verbatim:` draws what the model or the view already marked: a `CodeMarks.` call, a `card.shown*` value, the card's marked `subject` and
        // `heading` (a literal or the marked title), the effort picker's `Default` literal beside a `CodeMarks.` call, and `mono`'s `text`, which its callers take from the model.
        // Anything else (an option's label, a name) is unmarked.
        let marked = ["CodeMarks.", "$0 == SetupChoice.default ? \"Default\" : CodeMarks.", "card.shown", "card.subject ?? heading)", "heading)", "text)"]
        let raw = lines.flatMap { $0.components(separatedBy: "Text(verbatim: ").dropFirst() }
        XCTAssertGreaterThanOrEqual(raw.count, 8, "the card's Text(verbatim:) calls are found")
        for argument in raw {
            XCTAssertTrue(marked.contains { argument.hasPrefix($0) }, "Text(verbatim: \(argument.prefix(40))) draws a value that is not marked: use CodeMarks.shownInProse")
        }
    }

    /// The line an ended card keeps is bounded before it is marked: a command of 600,000 marks is not marked whole to be drawn on one truncated line. The cut keeps both
    /// ends (the first and the last `limit / 2` scalars around `…`), as the view truncates in the middle: the end of a command is what the owner must see.
    func testTheSubjectOfAnEndedCardIsBoundedBeforeItIsMarked() throws {
        let half = RequestCardModel.limit / 2
        let (huge, _, _) = makeCard(bash(["command": "b" + marks(600_000)]))
        let subject = try XCTUnwrap(huge.subject)
        XCTAssertLessThanOrEqual(subject.unicodeScalars.count, 8 * RequestCardModel.limit + 1, "marked from at most \(RequestCardModel.limit) scalars")
        XCTAssertTrue(subject.hasPrefix("b" + marks(Self.stack) + "[U+0301]"))
        // By scalar: the tail's first mark joins the `…` in one Character, which `components(separatedBy:)` would not find.
        XCTAssertEqual(subject.unicodeScalars.filter { $0 == "\u{2026}" }.count, 1, "a cut subject says so, once")
        // The end of a long command is kept: a heredoc of 10 KB followed by a command that is the point of it.
        let heredoc = "cat <<EOF\n" + String(repeating: "line of the document\n", count: 500) + "EOF\n && tail-command"
        XCTAssertGreaterThan(heredoc.unicodeScalars.count, 10_000)
        let kept = try XCTUnwrap(makeCard(bash(["command": heredoc])).0.subject)
        XCTAssertTrue(kept.hasPrefix("cat <<EOF\n"))
        XCTAssertTrue(kept.hasSuffix("&& tail-command"), "the end of the command stays")
        XCTAssertEqual(kept, String(heredoc.unicodeScalars.prefix(half)) + "\u{2026}" + String(heredoc.unicodeScalars.suffix(half)))
        // The limit itself is not cut; one past it is, and loses one scalar of the middle.
        let exactly = String(repeating: "x", count: RequestCardModel.limit)
        XCTAssertEqual(makeCard(bash(["command": exactly])).0.subject, exactly, "the limit itself is not cut")
        let past = String(repeating: "a", count: half) + "m" + String(repeating: "z", count: half)
        XCTAssertEqual(makeCard(bash(["command": past])).0.subject, String(repeating: "a", count: half) + "\u{2026}" + String(repeating: "z", count: half), "one past it is")
        // Emoji at the edges: each is one Character, so the cut keeps whole ones.
        let emoji = String(repeating: "\u{1F600}", count: RequestCardModel.limit + 1)
        XCTAssertEqual(makeCard(bash(["command": emoji])).0.subject, String(repeating: "\u{1F600}", count: half) + "\u{2026}" + String(repeating: "\u{1F600}", count: half))
        // A Character that straddles an edge is not split: a flag at the head's edge and a family at the tail's.
        let flag = "\u{1F1EE}\u{1F1F9}", family = "\u{1F468}\u{200D}\u{1F469}"
        let edge = String(repeating: "a", count: half - 1) + flag + String(repeating: "m", count: 100) + family + String(repeating: "z", count: half - 1)
        XCTAssertGreaterThan(edge.unicodeScalars.count, RequestCardModel.limit)
        XCTAssertEqual(makeCard(bash(["command": edge])).0.subject, String(repeating: "a", count: half - 1) + "\u{2026}" + String(repeating: "z", count: half - 1), "a flag and a family cut by the edge are left out whole")
    }

    /// The `!command` card's command and folder are written once, as the command of an approval is, and drawn whole: the owner approves all of what runs.
    func testAShellCommandIsMarkedOnceAndDrawnWhole() throws {
        let (card, _, _) = makeCard(["type": "shell", "command": "ls\u{202E}gp b" + marks(Self.stack + 1), "folder": "a\u{200B}b" + marks(Self.stack + 1)])
        let shown = try XCTUnwrap(card.shownShell)
        XCTAssertEqual(shown.command, "ls[U+202E]gp b" + marks(Self.stack) + "[U+0301]")
        XCTAssertEqual(shown.folder, "a[U+200B]b" + marks(Self.stack) + "[U+0301]")
        let long = String(repeating: "y", count: RequestCardModel.limit * 2)
        XCTAssertEqual(try XCTUnwrap(makeCard(["type": "shell", "command": long, "folder": "f"]).0.shownShell).command, long, "what runs is drawn whole")
        XCTAssertNil(makeCard(permission).0.shownShell)
    }

    /// A marker is `[U+` and the number in capitals with at least four digits, whatever the code point.
    func testAMarkerIsWrittenWithFourDigitsOrMore() {
        XCTAssertEqual(CodeMarks.shown("\u{0007}\u{00AD}\u{FEFF}\u{E0001}\u{E007F}\u{E0100}"), "[U+0007][U+00AD][U+FEFF][U+E0001][U+E007F][U+E0100]")
        XCTAssertEqual(CodeMarks.shown("a\u{0007}"), "a[U+0007]")
    }

    /// A hidden character inside the first `limit` characters of an input longer than the limit is marked, for both the plain input and the rest of a
    /// command's input.
    func testAHiddenCharacterInALongInputIsMarked() throws {
        let long = String(repeating: "y", count: 3_000) + "\u{200B}" + String(repeating: "z", count: 3_000)
        var edit = permission
        edit["input"] = ["file_path": "a.md", "content": long]
        let shown = try XCTUnwrap(makeCard(edit).0.shownText)
        XCTAssertTrue(shown.cut)
        XCTAssertTrue(shown.text.contains("[U+200B]"))
        XCTAssertFalse(shown.text.unicodeScalars.contains("\u{200B}"))
        let (card, _, _) = makeCard(bash(["command": "ls", "stdin": long]))
        let rest = try XCTUnwrap(card.otherInput)
        XCTAssertTrue(rest.cut)
        XCTAssertTrue(rest.text.contains("[U+200B]"))
        XCTAssertFalse(rest.text.unicodeScalars.contains("\u{200B}"))
    }

    // MARK: one reply, the keys

    func testOneReplyPerCard() async throws {
        let (card, c, s) = makeCard(permission)
        let first = card.primary()
        XCTAssertNotNil(first)
        XCTAssertNil(card.primary(), "a second click does nothing while the first is on its way")
        XCTAssertNil(card.secondary())
        await first?.value
        XCTAssertEqual(sent.count, 1)
        XCTAssertEqual(c.replyState(s.request), .sending, "bound to its outbox item")
        XCTAssertEqual(card.phase, .sending)
        XCTAssertNil(card.primary(), "still on its way")
        XCTAssertEqual(c.rows().count, 0, "the composer's rows draw prompts and texts, never a reply")
    }

    func testReturnAndEscapeAreTheFirstAndSecondButton() async throws {
        let (card, _, _) = makeCard(permission)
        XCTAssertTrue(card.escapePressed())
        await settle()
        let draft = try XCTUnwrap(sent.first?.1)
        XCTAssertEqual(object(draft.content)["answer"] as? NSDictionary, ["type": "permission", "allow": false])
        let (setup, _, _) = self.makeCard(try fixture("setup untouched").request)
        XCTAssertFalse(setup.escapePressed(), "setup has one button")
        XCTAssertEqual(sent.count, 1)
        let (question, _, _) = self.makeCard(try fixture("question single").request)
        XCTAssertFalse(question.returnPressed(), "Answer is not enabled yet")
        XCTAssertEqual(sent.count, 1)
        XCTAssertTrue(setup.returnPressed())
        XCTAssertFalse(setup.returnPressed(), "a card that sent its reply takes no more keys")
        await settle()
        let (wait, _, _) = self.makeCard(try fixture("terminal cancel").request)
        XCTAssertFalse(wait.returnPressed(), "Return goes ahead elsewhere: it never cancels a wait")
        XCTAssertTrue(wait.escapePressed(), "a wait's one button is Cancel, which Escape takes (#141)")
        await settle()
        XCTAssertEqual(sent.count, 3)
        XCTAssertEqual(object(try XCTUnwrap(sent.last?.1).content)["answer"] as? NSDictionary, ["type": "terminal", "go": false])
    }

    // MARK: after a reply

    private func reply(_ s: (thread: String, root: MessageRef, request: MessageRef), at: Int = 4) -> MessageRef {
        deliver(10, alice, ["answer": ["type": "permission", "allow": true]], at: at, to: mini, re: s.request)
    }

    func testTheBotsReasonIsDrawnAndTheControlsComeBack() async throws {
        outcome = .queued(name: Data(repeating: 4, count: 16)) // the outbox item is named as the message the reading gives back
        let (card, c, s) = makeCard(permission)
        await card.primary()?.value
        let r = reply(s)
        c.take(items: []) // the outbox lets the item go once it is read back
        XCTAssertEqual(card.phase, .ended(.replied), "read back, no verdict yet")
        deliver(5, mini, ["thread": "", "markdown": "The bot could not take this answer."], at: 5, re: r)
        XCTAssertEqual(card.phase, .asking(notes: ["The bot could not take this answer."]))
        XCTAssertEqual(card.controls?.primary.enabled, true)
        sent = []
        outcome = .queued(name: Data(repeating: 6, count: 16))
        await card.primary()?.value
        XCTAssertEqual(sent.count, 1, "the owner can answer again")
        XCTAssertEqual(card.phase, .sending, "and the old reason is not shown while the new reply is on its way")
    }

    func testAnEmptyVerdictAnswersTheCardAndTheStatusWinsOverAReason() async throws {
        let (card, _, s) = makeCard(permission)
        await card.primary()?.value
        let r = reply(s)
        deliver(5, mini, ["thread": "", "markdown": "No."], at: 5, re: r)
        deliver(11, mini, ["thread": s.thread, "withdrawn": true], at: 6, re: s.request)
        XCTAssertEqual(card.phase, .ended(.withdrawn), "a status other than open wins over a reason")
        deliver(5, mini, ["thread": "", "markdown": ""], at: 7, re: r)
        XCTAssertEqual(card.phase, .ended(.answered))
        XCTAssertNil(card.controls, "an ended card has no controls")
    }

    func testAnAnsweredCardSaysWhatWasAnswered() throws {
        // (fixture, words): the answers the bot takes, each read back as the owner's reply and taken with an empty kind 5.
        let cases: [(String, String)] = [
            ("permission allow", "Allowed"), ("permission deny", "Denied"), ("question single", "Answered: b; x"),
            ("question other and multi", "Answered: something else; x, y, and more"), ("question skip", "Skipped"), ("shell run", "Ran"),
            ("shell do not run", "Not run"), ("hold send", "Sent anyway"), ("hold do not send", "Not sent"), ("terminal go", "Sent here"),
            ("terminal cancel", "Not sent"), ("setup chosen", "Answered"),
        ]
        for (name, words) in cases {
            let f = try fixture(name)
            let (card, _, s) = makeCard(f.request)
            let r = deliver(10, alice, ["answer": f.answer], at: 4, to: mini, re: s.request)
            XCTAssertEqual(card.endedWords, words, "\(name): the reply on its way says it already")
            deliver(5, mini, ["thread": "", "markdown": ""], at: 5, re: r)
            XCTAssertEqual(card.phase, .ended(.answered), name)
            XCTAssertEqual(card.endedWords, words, name)
        }
    }

    func testAnEndedPermissionHasItsVerdictAndTheCommandItAsked() async throws {
        let bash: [String: Any] = ["type": "permission", "toolName": "Bash", "input": ["command": "mkdir deny-test"], "title": NSNull(), "description": NSNull(), "plan": NSNull()]
        for (allow, verdict) in [(true, true), (false, false)] {
            let (card, _, s) = makeCard(bash)
            XCTAssertNil(card.verdict, "a card that waits has none")
            XCTAssertEqual(card.subject, "mkdir deny-test")
            let r = deliver(10, alice, ["answer": ["type": "permission", "allow": allow]], at: 4, to: mini, re: s.request)
            deliver(5, mini, ["thread": "", "markdown": ""], at: 5, re: r)
            XCTAssertEqual(card.verdict, verdict)
        }
        let (edit, _, _) = makeCard(permission)
        XCTAssertEqual(edit.subject, "a.md", "the file when there is no command")
        let (terminal, _, _) = makeCard(["type": "terminal", "state": "open", "running": NSNull(), "command": "claude --resume 7f3a9c"])
        XCTAssertNil(terminal.verdict)
        XCTAssertNil(terminal.subject)
    }

    /// The card in a window, with the focus state the thread panel gives it.
    private struct FocusedCard: View {
        let card: RequestCardModel
        @FocusState var focus: MessageRef?
        var body: some View { RequestCardView(card: card, focus: $focus) }
    }

    /// `card` in a window, laid out. The caller closes the window.
    private func hosted(_ card: RequestCardModel) -> (host: NSView, window: NSWindow) {
        _ = NSApplication.shared
        _ = PardnerFonts.register()
        let host = NSHostingView(rootView: FocusedCard(card: card).frame(width: 400))
        host.frame = NSRect(x: 0, y: 0, width: 400, height: 300)
        let window = NSWindow(contentRect: host.frame, styleMask: [.titled], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.contentView = host
        window.orderFront(nil)
        host.layoutSubtreeIfNeeded()
        return (host, window)
    }

    /// The views under `view` that take the keyboard and are the card's own, the one the focus ring is drawn round: not a selectable text, which a command's text is.
    private func keyViews(in view: NSView) -> [NSView] {
        (view.acceptsFirstResponder && !(view is NSTextView) ? [view] : []) + view.subviews.flatMap(keyViews)
    }

    /// Runs the main loop until `done`, for at most 5 seconds: a hosted view draws a change of the model on a later turn.
    private func wait(_ message: String, until done: () -> Bool, file: StaticString = #filePath, line: UInt = #line) {
        let end = Date().addingTimeInterval(5)
        while !done() {
            if Date() >= end { return XCTFail("gave up after 5 s: \(message)", file: file, line: line) }
            RunLoop.main.run(until: Date().addingTimeInterval(0.01))
        }
    }

    /// An approval, and the setup card the issue names, with the reply that answers each.
    private func answerable() throws -> [(name: String, request: [String: Any], answer: [String: Any])] {
        let bash: [String: Any] = ["type": "permission", "toolName": "Bash", "input": ["command": "mkdir ring-test"], "title": NSNull(), "description": NSNull(), "plan": NSNull()]
        let setup = try fixture("setup untouched")
        return [("an approval", bash, ["type": "permission", "allow": true]), ("the setup card", setup.request, setup.answer)]
    }

    /// The reply of the owner read back, and the bot's turn that follows it: the card ends as answered.
    private func answered(_ s: (thread: String, root: MessageRef, request: MessageRef), with answer: [String: Any]) {
        let r = deliver(10, alice, ["answer": answer], at: 4, to: mini, re: s.request)
        deliver(5, mini, ["thread": "", "markdown": ""], at: 5, re: r)
    }

    /// A card that is answered keeps no focus ring (#170): the card takes the keyboard while it asks, and no longer once its answer is read back.
    func testAnEndedCardTakesNoKeyboardFocusAndSoShowsNoRing() throws {
        for (name, request, answer) in try answerable() {
            let (card, _, s) = makeCard(request)
            let asking = hosted(card)
            defer { asking.window.close() }
            XCTAssertFalse(keyViews(in: asking.host).isEmpty, "\(name) that asks takes the keyboard: the harness sees the card's own view")
            answered(s, with: answer)
            XCTAssertEqual(card.phase, .ended(.answered), name)
            let ended = hosted(card)
            defer { ended.window.close() }
            XCTAssertTrue(keyViews(in: ended.host).isEmpty, "\(name) that ended takes no keyboard focus")
        }
    }

    /// The path of the issue: a card that has the focus is answered, and the ring is gone with the phase: nothing of the card holds the keyboard, and it takes none.
    func testACardThatHadTheFocusAndIsAnsweredHoldsItNoLonger() throws {
        for (name, request, answer) in try answerable() {
            let (card, _, s) = makeCard(request)
            let (host, window) = hosted(card)
            defer { window.close() }
            let own = try XCTUnwrap(keyViews(in: host).first, "\(name) takes the keyboard while it asks")
            XCTAssertTrue(window.makeFirstResponder(own), name)
            XCTAssertTrue(window.firstResponder === own, "\(name) has the focus")
            answered(s, with: answer)
            XCTAssertEqual(card.phase, .ended(.answered), name)
            wait("\(name) still takes the keyboard after its answer", until: { keyViews(in: host).isEmpty })
            func inside(_ responder: NSResponder?) -> Bool { (responder as? NSView).map { $0 === host || $0.isDescendant(of: host) } ?? false }
            XCTAssertFalse(inside(window.firstResponder), "\(name): the window's focus is no longer inside the card (\(String(describing: window.firstResponder)))")
        }
    }

    func testAPermissionsFileIsWrittenFromTheChannelsFolder() {
        let input = String(decoding: try! JSONSerialization.data(withJSONObject: ["file_path": "/srv/example/project/src/a.md"]), as: UTF8.self)
        XCTAssertEqual(RequestCardModel.subject(ofInput: input, folder: "/srv/example/project"), "src/a.md")
        XCTAssertEqual(RequestCardModel.subject(ofInput: input, folder: nil), "/srv/example/project/src/a.md")
        let command = String(decoding: try! JSONSerialization.data(withJSONObject: ["command": "ls /srv/example/project/src"]), as: UTF8.self)
        XCTAssertEqual(RequestCardModel.subject(ofInput: command, folder: "/srv/example/project"), "ls /srv/example/project/src", "a command is no path")
    }

    func testARefusedReplyIsNotTheAnswer() throws {
        let (card, _, s) = makeCard(permission)
        let r = deliver(10, alice, ["answer": ["type": "permission", "allow": true]], at: 4, to: mini, re: s.request)
        deliver(5, mini, ["thread": "", "markdown": "No."], at: 5, re: r)
        deliver(11, mini, ["thread": s.thread, "answered": true], at: 6, re: s.request)
        XCTAssertEqual(card.phase, .ended(.answered))
        XCTAssertEqual(card.endedWords, "Answered", "the bot took no reply of the owner's: its answer came from elsewhere")
    }

    func testARefusedReplyIsNotTheAnswerWhateverCameFirst() throws {
        let (card, _, s) = makeCard(permission)
        let r = deliver(10, alice, ["answer": ["type": "permission", "allow": true]], at: 4, to: mini, re: s.request)
        deliver(11, mini, ["thread": s.thread, "answered": true], at: 5, re: s.request)
        XCTAssertEqual(card.endedWords, "Answered", "answered elsewhere before the bot took the owner's reply")
        deliver(5, mini, ["thread": "", "markdown": "No."], at: 6, re: r)
        XCTAssertEqual(card.phase, .ended(.answered))
        XCTAssertEqual(card.endedWords, "Answered", "the refused reply is not what was answered")
    }

    func testNotSentAndNotDeliveredShowAndTheControlsComeBack() async throws {
        outcome = .ended
        let (card, c, s) = makeCard(permission)
        await card.primary()?.value
        XCTAssertEqual(card.phase, .asking(notes: ["Not sent.", "Pardner is not connected. Try again in a moment."]))
        XCTAssertEqual(card.controls?.primary.enabled, true)
        outcome = .queued(name: Data(repeating: 0xE2, count: 16))
        await card.primary()?.value
        XCTAssertEqual(card.phase, .sending, "the failed attempt's note goes with the next one")
        var state = ChannelsState()
        let content = "{\"answer\":{\"allow\":true,\"type\":\"permission\"}}"
        state.outboxes[channel] = [OutboxItemRow(name: Data(repeating: 0xE2, count: 16), kind: 10, to: mini, re: MessageReference(device: s.request.device, name: s.request.name),
                                                 content: content, state: .refused)]
        c.take(items: state.outboxes[channel]!)
        XCTAssertEqual(card.phase, .asking(notes: ["Not delivered."]))
        outcome = .queued(name: Data(repeating: 0xE3, count: 16))
        await card.primary()?.value
        XCTAssertEqual(card.phase, .sending)
    }

    func testAReplyInTheOutboxAfterARestartShowsSending() throws {
        let (card, c, s) = makeCard(permission)
        let item = OutboxItemRow(name: Data(repeating: 0xE4, count: 16), kind: 10, to: mini, re: MessageReference(device: s.request.device, name: s.request.name),
                                 content: "{\"answer\":{\"allow\":true,\"type\":\"permission\"}}", state: .waiting)
        c.take(items: [item])
        XCTAssertEqual(card.phase, .sending)
        XCTAssertNil(card.primary())
        XCTAssertEqual(c.rows().count, 0)
        c.take(items: []) // read back: the outbox lets it go
        XCTAssertEqual(card.phase, .asking(notes: []))
    }

    func testNoControlsWhenTheBotIsRemoved() throws {
        let s = session(permission)
        let c = composer(s.thread, devices: devices(botActive: false))
        let card = c.card(for: conversation.reading.channels[channel]!.messages.last!)
        XCTAssertNil(card.controls)
        XCTAssertNil(card.primary())
        XCTAssertFalse(card.returnPressed())
    }

    func testAnUnreadableRequestHasNoControls() {
        let (card, _, _) = makeCard(["type": "something new"])
        XCTAssertNil(card.owner)
        XCTAssertNil(card.controls)
    }

    // MARK: what a card draws

    func testAnInputPastFourThousandCharactersIsCutUntilShowAll() throws {
        let (card, _, _) = makeCard(["type": "permission", "toolName": "Write", "input": ["content": String(repeating: "x", count: 5000)], "title": NSNull(), "description": NSNull(), "plan": NSNull()])
        let cut = try XCTUnwrap(card.shownText)
        XCTAssertEqual(cut.text.count, 4000)
        XCTAssertTrue(cut.cut)
        card.showAll = true
        XCTAssertGreaterThan(card.shownText?.text.count ?? 0, 5000)
        XCTAssertEqual(card.shownText?.cut, false)
        let (short, _, _) = self.makeCard(permission)
        XCTAssertEqual(short.shownText?.cut, false)
        let (plan, _, _) = self.makeCard(["type": "permission", "toolName": "ExitPlanMode", "input": [:], "title": NSNull(), "description": NSNull(), "plan": "1. Do it"])
        XCTAssertEqual(plan.shownText?.text, "1. Do it", "a plan approval draws the plan in place of the input")
    }

    func testChoosingTheDefaultEntryKeepsDefaultAndAStalePresetEffortGoesBack() throws {
        var s = SetupChoice(try setup("setup untouched"))
        s.choose(model: "haiku")
        s.choose(model: "sonnet") // the entry that stands for the default
        XCTAssertEqual(s.model, "default")
        var stale = try fixture("setup untouched").request
        stale["selection"] = ["model": "haiku", "effort": "high", "bypass": false]
        let body = String(decoding: try JSONSerialization.data(withJSONObject: ["thread": "t", "request": stale, "title": "x"]), as: UTF8.self)
        guard case .setup(let request)? = OwnerRequest(json: body) else { return XCTFail("no setup") }
        XCTAssertEqual(SetupChoice(request).effort, "default", "an effort the preset model lacks is Default")
    }

    func testAKeyInAChildFieldIsNoKeyOfTheCard() async throws {
        let (card, _, _) = makeCard(permission)
        XCTAssertFalse(card.returnPressed(fieldFocused: true))
        XCTAssertFalse(card.escapePressed(fieldFocused: true))
        XCTAssertTrue(sent.isEmpty)
    }

    func testAReplyReadBackBeforeTheOutboxListedItStillLetsAReasonShow() async throws {
        outcome = .queued(name: Data(repeating: 4, count: 16))
        let (card, c, s) = makeCard(permission)
        await card.primary()?.value
        let r = reply(s) // no outbox listing between: the entry was never marked seen
        XCTAssertEqual(card.phase, .ended(.replied))
        deliver(5, mini, ["thread": "", "markdown": "The bot could not take this answer."], at: 5, re: r)
        XCTAssertEqual(card.phase, .asking(notes: ["The bot could not take this answer."]))
        XCTAssertNil(c.replyState(s.request))
    }

    func testSetupControlsFollowTheModelListAndTheEffortsItTakes() throws {
        var s = SetupChoice(try setup("setup untouched"))
        XCTAssertEqual(s.modelOptions.map(\.name), ["Sonnet", "Haiku"])
        XCTAssertEqual(s.shownModel, "sonnet", "`default` is the entry that stands for the default")
        XCTAssertEqual(s.effortOptions, ["default", "low", "high"])
        s.choose(model: "haiku")
        XCTAssertEqual(s.effortOptions, [], "a model without effort hides the control")
        s.choose(model: "sonnet")
        s.effort = "high"
        s.choose(model: "haiku")
        XCTAssertEqual(s.effort, "default", "an effort the new model lacks goes back to Default")
        let none = SetupChoice(try setup("setup with no model list"))
        XCTAssertTrue(none.modelOptions.isEmpty, "Model is hidden")
        XCTAssertEqual(none.effortOptions, ["default", "medium"], "the request's levels when no model is listed")
        var flat = try fixture("setup untouched").request
        flat["models"] = (flat["models"] as! [[String: Any]]).map { $0.merging(["isDefault": false]) { _, new in new } }
        let body = String(decoding: try JSONSerialization.data(withJSONObject: ["thread": "t", "request": flat, "title": "x"]), as: UTF8.self)
        guard case .setup(let unflagged)? = OwnerRequest(json: body) else { return XCTFail("no setup") }
        XCTAssertEqual(SetupChoice(unflagged).modelOptions.map(\.name), ["Default", "Sonnet", "Haiku"], "a leading Default when no entry stands for it")
    }

    private func setup(_ name: String) throws -> SetupRequest {
        let body: [String: Any] = ["thread": "t", "request": try fixture(name).request, "title": "x"]
        guard case .setup(let s)? = OwnerRequest(json: String(decoding: try JSONSerialization.data(withJSONObject: body), as: UTF8.self)) else { throw XCTSkip("no setup") }
        return s
    }

    // MARK: Stop and the mode menu

    func testStopSendsItsWordAsAPromptWithoutTouchingTheDraft() async throws {
        let s = session(permission)
        let c = composer(s.thread)
        c.edited("a draft in progress")
        let task = c.command("/stop")
        XCTAssertNotNil(task)
        XCTAssertEqual(c.text, "a draft in progress")
        await task?.value
        let draft = try XCTUnwrap(sent.first?.1)
        XCTAssertEqual([draft.kind, draft.to == mini ? 1 : 0], [2, 1])
        XCTAssertEqual(object(draft.content) as NSDictionary, ["text": "/stop", "control": true])
        XCTAssertEqual(rootHex(draft), s.thread, "the thread is the header's")
        outcome = .ended
        await c.command("/plan on")?.value
        XCTAssertEqual(c.text, "a draft in progress", "a command that was not sent leaves the draft where it was")
        XCTAssertEqual(c.rows().last?.status, .notSent("Pardner is not connected. Try again in a moment."), "a control that failed shows its failure")
    }

    func testTheBodiesTheAppBuildsForItsControlsAreTheSharedFixturesBytes() throws {
        let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("test/protocol/content-vectors/control-content.json")
        let file = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        for c in try XCTUnwrap(file["cases"] as? [[String: Any]]) where c["appBuilt"] as? Bool == true {
            let content = try XCTUnwrap(c["content"] as? [String: Any])
            let built = ComposerModel.body(prompt: true, text: try XCTUnwrap(content["text"] as? String), control: true)
            XCTAssertEqual(object(built) as NSDictionary, content as NSDictionary, c["name"] as? String ?? "?")
        }
    }

    func testATypedSlashWordStaysAVisibleDraftWithoutTheFlag() async throws {
        let s = session(permission)
        let c = composer(s.thread)
        c.edited("/stop")
        let task = c.submit()
        await task?.value
        let draft = try XCTUnwrap(sent.first?.1)
        XCTAssertEqual(object(draft.content) as NSDictionary, ["text": "/stop"])
        XCTAssertEqual(rootHex(draft), s.thread, "the thread is the header's")
    }

    func testAControlThatIsOnItsWayShowsNoPendingRow() async {
        let s = session(permission)
        let c = composer(s.thread)
        let task = c.command("/stop")
        XCTAssertEqual(c.rows(), [], "while the call is in flight")
        await task?.value
        XCTAssertEqual(c.rows(), [], "while the relay holds it")
    }

    func testTheModeMenuSendsItsFourWords() async throws {
        let s = session(permission)
        let c = composer(s.thread)
        for word in ["/bypass on", "/bypass off", "/plan on", "/plan off"] { await c.command(word)?.value }
        XCTAssertEqual(sent.map { object($0.1.content)["text"] as? String }, ["/bypass on", "/bypass off", "/plan on", "/plan off"])
        XCTAssertEqual(Set(sent.map { rootHex($0.1) }), [s.thread])
    }

    func testStopIsOfferedOnlyForASessionOfAnActiveBot() {
        let s = session(permission)
        XCTAssertTrue(composer(s.thread).canCommand)
        XCTAssertFalse(composer(s.thread, devices: devices(botActive: false)).canCommand)
        XCTAssertNil(composer(s.thread, devices: devices(botActive: false)).command("/stop"))
        let channelComposer = ComposerModel(channel: channel, thread: nil, conversation: conversation, devices: devices()) { _, _ in .ended }
        XCTAssertFalse(channelComposer.canCommand, "a command goes to a session's bot")
    }

    // MARK: The session's activity row

    func testTheActivityRowSaysWorkingWhileRunningAndWaitingForYouWhileWaitingAndNothingIdle() {
        XCTAssertEqual(Naming.activityWords(.running, tasks: 0), "Working…")
        XCTAssertEqual(Naming.activityWords(.waiting, tasks: 0), "Waiting for you")
        XCTAssertNil(Naming.activityWords(.idle, tasks: 0))
    }

    func testTheActivityRowCountsTheTasksThatRunAndWaitingForYouWinsOverTheCount() {
        XCTAssertEqual(Naming.activityWords(.running, tasks: 1), "Working · 1 task running")
        XCTAssertEqual(Naming.activityWords(.running, tasks: 3), "Working · 3 tasks running")
        XCTAssertEqual(Naming.activityWords(.waiting, tasks: 3), "Waiting for you")
    }

    @MainActor
    func testTheListOfTasksNamesEachByItsAgentTaskElseItsTitleOldestFirstAndDrawsOneRowEach() throws {
        let s = session(permission)
        func task(_ title: String, agent: String?, at: Int) {
            var body: [String: Any] = ["title": title, "status": "in_progress", "task": true, "startedAt": 1_700_000_000_000]
            body["agent"] = agent
            deliver(1, mini, ["thread": s.thread, "say": "task", "task": body], at: at, re: s.root)
        }
        task("Agent(look)", agent: "look at the tests", at: 4)
        task("Run: make test", agent: nil, at: 5)
        let thread = try XCTUnwrap(conversation.reading.channels[channel]?.sessions.first { $0.key == s.thread })
        let tasks = thread.openLines.filter(\.fields.task)
        XCTAssertEqual(tasks.map { Naming.taskName($0.fields) }, ["look at the tests", "Run: make test"])
        let start = Date(timeIntervalSince1970: 1_700_000_000)
        XCTAssertEqual(Naming.runningWords(since: tasks[0].fields.startedAt, now: start.addingTimeInterval(65)), "Running · 1m 05s")
        XCTAssertEqual(Naming.runningWords(since: nil, now: start), "Running")
        let one = ImageRenderer(content: TaskList(tasks: Array(tasks.prefix(1))) { _ in }).nsImage?.size.height ?? 0
        let two = ImageRenderer(content: TaskList(tasks: tasks) { _ in }).nsImage?.size.height ?? 0
        XCTAssertGreaterThan(one, 20)
        XCTAssertGreaterThan(two, one * 1.5, "one row each")
    }

    @MainActor
    func testTheActivityRowIsDrawnOnlyWhileTheSessionIsNotIdle() throws {
        let s = session(permission)
        let thread = try XCTUnwrap(conversation.reading.channels[channel]?.sessions.first { $0.key == s.thread })
        XCTAssertEqual(thread.state, .waiting, "an open request makes the session wait")
        func height(_ state: SessionState) throws -> CGFloat {
            let row = ActivityRow(model: conversation.reading, icons: [:], bot: mini, state: state, tasks: [], composer: composer(s.thread)) { _ in }
            return ImageRenderer(content: row).nsImage?.size.height ?? 0
        }
        XCTAssertGreaterThan(try height(.running), 20)
        XCTAssertGreaterThan(try height(.waiting), 20)
        XCTAssertEqual(try height(.idle), 0)
    }
}
