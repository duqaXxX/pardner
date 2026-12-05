// A request card that had the keyboard when the thread panel was hidden under the Files panel (MainWindow keeps the thread mounted, disabled, at opacity 0) must take no key:
// Return and Escape never answer a card the owner cannot see. The host mirrors the modifiers MainWindow puts on the hidden branch.
import AppKit
import Conversation
import DesignSystem
import Foundation
import ProtocolHost
@testable import Relay
@testable import Screens
import SwiftUI
import XCTest

/// `focused` and `drawn` are what the host last saw: the tests wait on them, since SwiftUI's focus and a later draw are not visible in AppKit.
final class HiddenCardBox: ObservableObject { @Published var hide = false; @Published var bump = 0; var focused: MessageRef?; var drawn = 0 }

private struct HiddenCardHost: View {
    let card: RequestCardModel
    @ObservedObject var box: HiddenCardBox
    @FocusState var focus: MessageRef?
    var body: some View {
        ZStack {
            VStack { RequestCardView(card: card, focus: $focus) }
                .opacity(box.hide ? 0 : 1).allowsHitTesting(!box.hide).accessibilityHidden(box.hide).disabled(box.hide)
            if box.hide { Text("Files") }
            Text("bump \(box.bump)").frame(maxHeight: .infinity, alignment: .bottom)
        }
        .onChange(of: focus, initial: true) { _, now in box.focused = now }
        .onChange(of: box.bump, initial: true) { _, now in box.drawn = now }
    }
}

@MainActor
final class HiddenRequestCardTests: XCTestCase {
    private static func id(_ byte: UInt8) -> Data { Data(repeating: byte, count: 32) }
    private let channel = id(0x3F), alice = id(1), mini = id(2)
    private var sent: [(Data, OutboxDraft)] = []
    private var conversation = ConversationModel()
    private var composers: [ComposerModel] = []

    private func devices() -> DevicesModel {
        var s = DevicesState()
        func row(_ b: UInt8, _ kind: DeviceKind) -> DeviceRow {
            DeviceRow(id: Self.id(b), kind: kind, label: nil, shortForm: "", adder: .none, position: Int(b), active: true, isThisMac: kind == .app, seenAt: nil,
                      onlyHolderEpochs: 0, addedWhileRemoving: false)
        }
        s.rows = [row(1, .app), row(2, .bot)]
        return DevicesModel(state: s)
    }

    private func view(_ kind: Int, _ sender: Data, _ json: [String: Any], at: Int, to: Data? = nil, re: MessageRef? = nil) -> HostValue {
        .object([
            "do": .string("message"), "position": .number(Double(at)), "channel": .bytes(channel), "sender": .bytes(sender),
            "name": .bytes(Data(repeating: UInt8(at), count: 16)), "epoch": .bytes(Data(repeating: 9, count: 32)),
            "time": .number(1_700_000_000_000 + Double(at) * 1000), "kind": .number(Double(kind)), "to": to.map { .bytes($0) } ?? .null,
            "blobs": .array([]), "files": .array([]), "again": .bool(false),
            "re": re.map { .object(["device": .bytes($0.device), "name": .bytes($0.name)]) } ?? .null,
            "text": .string(String(decoding: try! JSONSerialization.data(withJSONObject: json), as: UTF8.self)),
        ])
    }

    @discardableResult
    private func deliver(_ kind: Int, _ sender: Data, _ json: [String: Any], at: Int, to: Data? = nil, re: MessageRef? = nil) -> MessageRef {
        conversation.apply(.delivered([view(kind, sender, json, at: at, to: to, re: re)]))
        return MessageRef(device: sender, name: Data(repeating: UInt8(at), count: 16))
    }

    private static let bash: [String: Any] = ["type": "permission", "toolName": "Bash", "input": ["command": "mkdir x"], "title": NSNull(), "description": NSNull(), "plan": NSNull()]
    /// The shape of the `question single` case of `test/chat/relay/app-answers.json`.
    private static let asked: [String: Any] = [
        "type": "question", "title": NSNull(),
        "questions": [["header": "Scope", "text": "Which?", "multiSelect": false,
                       "options": [["label": "a", "description": "The first", "preview": NSNull()], ["label": "b", "description": NSNull(), "preview": NSNull()]]]],
    ]

    private func makeCard(_ request: [String: Any] = bash) -> RequestCardModel {
        conversation = ConversationModel()
        let root = deliver(2, alice, ["text": "go"], at: 1, to: mini)
        deliver(3, mini, [:], at: 2, re: root)
        deliver(9, mini, ["thread": root.hex, "request": request, "title": "Allow Bash?"], at: 3, re: root)
        let c = ComposerModel(channel: channel, thread: root.hex, conversation: conversation, devices: devices()) { [self] channel, draft in
            sent.append((channel, draft))
            return .queued(name: Data(repeating: 0xE1, count: 16))
        }
        composers.append(c)
        return c.card(for: conversation.reading.channels[channel]!.messages.last!)
    }

    private func keyViews(in view: NSView) -> [NSView] {
        (view.acceptsFirstResponder && !(view is NSTextView) ? [view] : []) + view.subviews.flatMap(keyViews)
    }

    /// Turns the run loop until `done` holds, for at most `seconds`: a step waits on what it needs, never for a fixed time (`.claude/rules/testing.md`, "The app's view tests", 9).
    private func wait(_ message: String, seconds: Double = 5, until done: () throws -> Bool, file: StaticString = #filePath, line: UInt = #line) rethrows {
        let end = Date().addingTimeInterval(seconds)
        while try !done() {
            if Date() >= end { return XCTFail("gave up after \(seconds) s: \(message)", file: file, line: line) }
            RunLoop.main.run(until: Date().addingTimeInterval(0.01))
        }
    }

    /// The one fixed wait: what must not happen cannot be awaited, so it is given this long to show (a key handled, an answer queued).
    private func settle() { RunLoop.main.run(until: Date().addingTimeInterval(0.3)) }

    private func key(_ chars: String, code: UInt16, in window: NSWindow) {
        for type in [NSEvent.EventType.keyDown, .keyUp] {
            let e = NSEvent.keyEvent(with: type, location: .zero, modifierFlags: [], timestamp: 0, windowNumber: window.windowNumber, context: nil,
                                     characters: chars, charactersIgnoringModifiers: chars, isARepeat: false, keyCode: code)!
            window.sendEvent(e)
        }
    }

    private func fields(in view: NSView) -> [NSTextField] {
        ((view as? NSTextField).map { $0.isEditable ? [$0] : [] } ?? []) + view.subviews.flatMap(fields)
    }

    private func run(hide: Bool, chars: String?, code: UInt16, clickFocus: Bool = false, reshow: Bool = false, initialFocus: Bool = true, clicksAgain: Int = 1, answers: Bool = false) throws -> (sent: Int, responder: String) {
        _ = NSApplication.shared
        _ = PardnerFonts.register()
        sent = []
        let box = HiddenCardBox()
        let card = makeCard()
        let host = NSHostingView(rootView: HiddenCardHost(card: card, box: box).frame(width: 400, height: 300))
        host.frame = NSRect(x: 0, y: 0, width: 400, height: 300)
        let window = NSWindow(contentRect: host.frame, styleMask: [.titled], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.contentView = host
        window.makeKeyAndOrderFront(nil)
        defer { window.close() }
        func hasTheKeyboard() -> Bool { box.focused == card.request.ref && keyViews(in: host).contains { $0 === window.firstResponder } }
        wait("the card is laid out and takes the keyboard while it asks") { host.layoutSubtreeIfNeeded(); return hasTheKeyboard() }
        let own = try XCTUnwrap(keyViews(in: host).first, "the card takes the keyboard while it asks")
        if !initialFocus {
        } else if clickFocus {
            let at = own.convert(NSPoint(x: 12, y: own.isFlipped ? 8 : own.bounds.height - 8), to: nil)
            for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
                window.sendEvent(NSEvent.mouseEvent(with: type, location: at, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
                                                    context: nil, eventNumber: 0, clickCount: 1, pressure: 1)!)
            }
        } else {
            XCTAssertTrue(window.makeFirstResponder(own))
        }
        wait("the card has the keyboard after the focus step") { hasTheKeyboard() }
        if hide {
            let shown = keyViews(in: host).count
            box.hide = true
            wait("the card is hidden: it gives up its key view") { host.layoutSubtreeIfNeeded(); return keyViews(in: host).count < shown }
            if reshow {
                box.hide = false
                wait("the card is shown again: its key view is back") { host.layoutSubtreeIfNeeded(); return keyViews(in: host).count == shown }
                for _ in 0..<clicksAgain {
                    let again = try XCTUnwrap(keyViews(in: host).first, "the shown card takes the keyboard again")
                    let at = again.convert(NSPoint(x: 12, y: again.isFlipped ? 8 : again.bounds.height - 8), to: nil)
                    for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
                        window.sendEvent(NSEvent.mouseEvent(with: type, location: at, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
                                                            context: nil, eventNumber: 0, clickCount: 1, pressure: 1)!)
                    }
                    wait("the click gives the card the keyboard") { hasTheKeyboard() }
                }
            }
        } else {
            box.bump += 1
            wait("the host drew the new state") { host.layoutSubtreeIfNeeded(); return box.drawn == box.bump }
        }
        if let chars { key(chars, code: code, in: window) }
        if answers { wait("the key answered the card") { !sent.isEmpty } } else { settle() }
        return (sent.count, String(describing: window.firstResponder))
    }

    func testControlReturnOnAVisibleFocusedCardAnswersIt() throws {
        let r = try run(hide: false, chars: "\r", code: 36, answers: true)
        XCTAssertEqual(r.sent, 1, "control: Return on the focused card answers it (responder \(r.responder))")
    }

    func testReturnOnAHiddenCardThatHadTheFocusAnswersNothing() throws {
        let r = try run(hide: true, chars: "\r", code: 36)
        XCTAssertEqual(r.sent, 0, "Return answered a card nobody sees (responder \(r.responder))")
    }

    func testEscapeOnAHiddenCardThatHadTheFocusAnswersNothing() throws {
        let r = try run(hide: true, chars: "\u{1b}", code: 53)
        XCTAssertEqual(r.sent, 0, "Escape answered a card nobody sees (responder \(r.responder))")
    }

    func testClickControlReturnOnAVisibleCardAnswersIt() throws {
        let r = try run(hide: false, chars: "\r", code: 36, clickFocus: true, answers: true)
        XCTAssertEqual(r.sent, 1, "control: Return on the clicked card answers it (responder \(r.responder))")
    }

    func testClickReturnOnAHiddenCardAnswersNothing() throws {
        let r = try run(hide: true, chars: "\r", code: 36, clickFocus: true)
        XCTAssertEqual(r.sent, 0, "Return answered a clicked card nobody sees (responder \(r.responder))")
    }

    func testHidingAloneAnswersNothing() throws {
        let r = try run(hide: true, chars: nil, code: 0)
        XCTAssertEqual(r.sent, 0, "hiding alone sent (responder \(r.responder))")
    }

    func testControlEscapeOnAVisibleFocusedCardAnswersIt() throws {
        let r = try run(hide: false, chars: "\u{1b}", code: 53, answers: true)
        XCTAssertEqual(r.sent, 1, "control: Escape on the focused card denies (responder \(r.responder))")
    }

    /// The panel comes back: a click on the card gives it the keyboard again, once or twice, whether or not it had the keyboard before it was hidden (#170 follow-up).
    func testReturnOnACardShownAgainAndClickedAnswersIt() throws {
        let r = try run(hide: true, chars: "\r", code: 36, clickFocus: true, reshow: true, answers: true)
        XCTAssertEqual(r.sent, 1, "Return on a card shown again and clicked (responder \(r.responder))")
    }

    func testEscapeOnACardShownAgainAndClickedDeniesIt() throws {
        let r = try run(hide: true, chars: "\u{1b}", code: 53, clickFocus: true, reshow: true, answers: true)
        XCTAssertEqual(r.sent, 1, "Escape on a card shown again and clicked (responder \(r.responder))")
    }

    func testReturnOnACardNeverFocusedThenShownAgainAndClickedAnswersIt() throws {
        let r = try run(hide: true, chars: "\r", code: 36, clickFocus: true, reshow: true, initialFocus: false, answers: true)
        XCTAssertEqual(r.sent, 1, "Return on a card first clicked after the panel came back (responder \(r.responder))")
    }

    func testReturnAfterTwoClicksOnACardShownAgainAnswersIt() throws {
        let r = try run(hide: true, chars: "\r", code: 36, clickFocus: true, reshow: true, clicksAgain: 2, answers: true)
        XCTAssertEqual(r.sent, 1, "Return after two clicks on a card shown again (responder \(r.responder))")
    }

    /// The question card's Other field has the keyboard when the panel is hidden: what is typed, Return and Escape reach neither the field nor the card.
    func testTheOtherFieldOfAHiddenQuestionCardTakesNoKey() throws {
        for (hide, typed) in [(false, "q"), (true, "")] {
            _ = NSApplication.shared
            _ = PardnerFonts.register()
            sent = []
            let box = HiddenCardBox()
            let card = makeCard(Self.asked)
            let host = NSHostingView(rootView: HiddenCardHost(card: card, box: box).frame(width: 400, height: 400))
            host.frame = NSRect(x: 0, y: 0, width: 400, height: 400)
            let window = NSWindow(contentRect: host.frame, styleMask: [.titled], backing: .buffered, defer: false)
            window.isReleasedWhenClosed = false
            window.contentView = host
            window.makeKeyAndOrderFront(nil)
            defer { window.close() }
            wait("the question card draws its Other field") { host.layoutSubtreeIfNeeded(); return !fields(in: host).isEmpty }
            let field = try XCTUnwrap(fields(in: host).first, "the question card draws its Other field")
            XCTAssertTrue(window.makeFirstResponder(field))
            wait("the Other field has the keyboard") { (window.firstResponder as? NSTextView)?.delegate === field }
            host.layoutSubtreeIfNeeded()
            box.hide = hide
            if hide { wait("the card is hidden: its field is disabled") { host.layoutSubtreeIfNeeded(); return !field.isEnabled } }
            key("q", code: 12, in: window)
            if hide { settle() } else { wait("the typed letter reaches the field") { card.questions[0].other == typed } }
            XCTAssertEqual(card.questions[0].other, typed, "hidden: \(hide)")
            key("\r", code: 36, in: window)
            settle()
            key("\u{1b}", code: 53, in: window)
            settle()
            XCTAssertEqual(sent.count, 0, "Return or Escape answered a question nobody sees (hidden: \(hide))")
        }
    }
}
