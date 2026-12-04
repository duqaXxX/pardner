// The section name field in a real window: a name typed and a press elsewhere in the window (a button standing for a channel row) must send the act, as Return does.
import AppKit
import Conversation
import Foundation
import ProtocolHost
@testable import Relay
@testable import Screens
import SwiftUI
import XCTest

@MainActor
final class SectionNameClickTests: XCTestCase {
    private final class Calls {
        var acts: [SectionAct] = []
        var pressed = 0
    }

    private struct Host: View {
        let sections: SectionsModel
        let calls: Calls
        @State private var edit: SectionEdit? = .new(channel: nil)
        var body: some View {
            HStack(spacing: 0) {
                VStack(spacing: 0) {
                    ScrollView {
                        VStack(alignment: .leading, spacing: 0) {
                            if let shown = edit {
                                SectionNameField(sections: sections, edit: shown, live: { edit == shown }) { edit = nil }
                            }
                            Button("Row") { calls.pressed += 1 }.frame(width: 200, height: 40)
                        }
                        .padding(12)
                    }
                }
                .frame(width: 300, height: 400)
                Button("Conversation") { calls.pressed += 1 }.frame(width: 300, height: 400)
                TextViewStandIn().frame(width: 300, height: 400)
            }
        }
    }

    /// A real `NSTextView` beside the sidebar: it takes the first responder on a press, as the conversation's selectable text does.
    private struct TextViewStandIn: NSViewRepresentable {
        func makeNSView(context: Context) -> NSTextView {
            let view = NSTextView(frame: NSRect(x: 0, y: 0, width: 300, height: 400))
            view.string = "A conversation"
            return view
        }
        func updateNSView(_ view: NSTextView, context: Context) {}
    }

    private var events = 0

    @discardableResult
    private func wait(_ seconds: Double = 3, until done: () -> Bool) -> Bool {
        let end = Date().addingTimeInterval(seconds)
        while !done() {
            if Date() >= end { return false }
            RunLoop.main.run(until: Date().addingTimeInterval(0.02))
        }
        return true
    }

    /// The press through `NSApp.sendEvent`, which local monitors see (`NSWindow.sendEvent` bypasses them). The release is queued first: a view
    /// that tracks the mouse in its own loop (a text view, a button, in a key window as on the CI runner) waits inside `sendEvent` for the
    /// release, and with none queued the test hung there until the job's alarm.
    private func press(_ window: NSWindow, at location: NSPoint, right: Bool = false) throws {
        func event(_ type: NSEvent.EventType) throws -> NSEvent {
            events += 1
            return try XCTUnwrap(NSEvent.mouseEvent(with: type, location: location, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                                                    windowNumber: window.windowNumber, context: nil, eventNumber: events, clickCount: 1, pressure: 1))
        }
        let down = try event(right ? .rightMouseDown : .leftMouseDown), up = try event(right ? .rightMouseUp : .leftMouseUp)
        NSApp.postEvent(up, atStart: false)
        NSApp.sendEvent(down)
    }

    func testAPressOnARowAfterTypingSendsTheName() throws { try scenario(at: CGPoint(x: 100, y: 72), "the row's button") }
    func testAPressOnTheConversationAfterTypingSendsTheName() throws { try scenario(at: CGPoint(x: 450, y: 200), "the conversation's button") }
    func testAPressOnAnEmptyPlaceOfTheSidebarAfterTypingSendsTheName() throws { try scenario(at: CGPoint(x: 100, y: 300), "an empty place") }
    func testAPressOnATextViewBesideTheSidebarAfterTypingSendsTheName() throws { try scenario(at: CGPoint(x: 750, y: 200), "a text view beside the sidebar") }
    func testARightPressOnARowAfterTypingSendsTheName() throws { try scenario(at: CGPoint(x: 100, y: 72), "the row, right press", right: true) }

    /// A press inside the field is the field's own: no act, the editor keeps the focus and the field stays open.
    func testAPressInsideTheFieldSendsNothingAndKeepsItOpen() throws {
        try scenario(at: CGPoint(x: 100, y: 26), "the field itself", expectedActs: 0) { window, calls, sections in
            // `NSApp.sendEvent` ran the monitor before it returned, and a commit queues its act in the same call (`working`): nothing to wait for.
            XCTAssertFalse(sections.working, "no act was queued by the press")
            XCTAssertTrue(Self.isFieldEditor(window.firstResponder), "the editor keeps the focus: \(String(describing: window.firstResponder))")
            XCTAssertEqual(calls.pressed, 0, "no control below took the press")
        }
    }

    /// The field editor of a text field, not a plain `NSTextView` such as the conversation's.
    private static func isFieldEditor(_ responder: NSResponder?) -> Bool {
        guard let editor = responder as? NSTextView else { return false }
        return editor.isFieldEditor && editor.delegate is NSTextField
    }

    /// `at`: the press, in the content's own coordinates (y down).
    private func scenario(at point: CGPoint, _ what: String, right: Bool = false, expectedActs: Int = 1, after: ((NSWindow, Calls, SectionsModel) -> Void)? = nil) throws {
        _ = NSApplication.shared
        let conversation = ConversationModel()
        let calls = Calls()
        let sections = SectionsModel(conversation: conversation, defaults: UserDefaults(suiteName: "SectionNameClickTests")!) { act in
            calls.acts.append(act)
            return .queued(name: Data([1]))
        }
        conversation.apply(.arrangement(.object(["sections": .null, "panels": .null, "current": .bool(true), "behind": .bool(false), "notApplied": .bool(false)])))
        XCTAssertTrue(sections.current)

        let hosting = NSHostingView(rootView: Host(sections: sections, calls: calls))
        let window = NSWindow(contentRect: NSRect(x: 200, y: 200, width: 900, height: 400), styleMask: [.titled], backing: .buffered, defer: false)
        window.contentView = hosting
        window.isReleasedWhenClosed = false
        window.makeKeyAndOrderFront(nil)
        // The press goes through `NSApp.sendEvent`, so the window need not be key, and the test changes no state of the app the machine shares.
        addTeardownBlock { window.close() }
        hosting.layoutSubtreeIfNeeded()

        // The field focuses itself in onAppear.
        XCTAssertTrue(wait { Self.isFieldEditor(window.firstResponder) }, "the field's editor is first responder: \(String(describing: window.firstResponder))")
        let editor = try XCTUnwrap(window.firstResponder as? NSTextView)
        editor.insertText("Work", replacementRange: NSRange(location: NSNotFound, length: 0))

        let location = hosting.convert(NSPoint(x: point.x, y: hosting.isFlipped ? point.y : 400 - point.y), to: nil)
        try press(window, at: location, right: right)
        // The act is queued in the press and sent on a later turn: awaited on its condition. A press that sends nothing has nothing to await (`after`).
        if expectedActs > 0 { wait { calls.acts.count >= expectedActs } }
        XCTAssertEqual(calls.acts.count, expectedActs, "the typed name is sent by a press on \(what)")
        after?(window, calls, sections)
    }
}
