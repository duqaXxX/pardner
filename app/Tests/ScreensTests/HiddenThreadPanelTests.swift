// The thread panel kept mounted under the Files panel (its scroll position and folds stay) takes no key: its composer is out of the window's responder chain
// and of the key view loop while the Files panel shows, so typing, Return and Tab never reach a thread the owner cannot see.
import AppKit
import Conversation
import ProtocolHost
@testable import Relay
import DesignSystem
@testable import Screens
import SwiftUI
import XCTest

@MainActor
final class HiddenThreadPanelTests: XCTestCase {
    private var composers: Composers?
    private var sent: [String] = []

    private func find<V: NSView>(_ type: V.Type, in view: NSView) -> [V] {
        ((view as? V).map { [$0] } ?? []) + view.subviews.flatMap { find(type, in: $0) }
    }

    private func select(_ index: Int, in hosting: NSView) throws {
        let control = try XCTUnwrap(find(NSSegmentedControl.self, in: hosting).last)
        control.selectedSegment = index
        XCTAssertTrue(control.sendAction(control.action, to: control.target))
        RunLoop.main.run(until: Date().addingTimeInterval(0.5))
        hosting.layoutSubtreeIfNeeded()
    }

    private func key(_ chars: String, code: UInt16, in window: NSWindow) {
        for type in [NSEvent.EventType.keyDown, .keyUp] {
            let e = NSEvent.keyEvent(with: type, location: .zero, modifierFlags: [], timestamp: 0, windowNumber: window.windowNumber, context: nil,
                                     characters: chars, charactersIgnoringModifiers: chars, isARepeat: false, keyCode: code)!
            window.sendEvent(e)
        }
        RunLoop.main.run(until: Date().addingTimeInterval(0.2))
    }

    private func setUp() throws -> (NSWindow, NSHostingView<MainWindow>, ComposerModel, String) {
        _ = NSApplication.shared
        PardnerFonts.register()
        let sample = Samples.model()
        var s = DevicesState()
        s.rows = [DeviceRow(id: Samples.alice, kind: .app, label: nil, shortForm: "", adder: .none, position: 0, active: true, isThisMac: true, seenAt: nil,
                            onlyHolderEpochs: 0, addedWhileRemoving: false),
                  DeviceRow(id: Samples.mini, kind: .bot, label: "mini", shortForm: "", adder: .none, position: 1, active: true, isThisMac: false, seenAt: nil,
                            onlyHolderEpochs: 0, addedWhileRemoving: false)]
        let composers = Composers(conversation: ConversationModel(reading: sample.model), devices: DevicesModel(state: s)) { [self] _, draft in
            sent.append("\(draft)")
            return .queued(name: Data(repeating: 0xE1, count: 16))
        }
        self.composers = composers
        let hosting = NSHostingView(rootView: MainWindow(model: sample.model, composers: composers, channel: sample.channel, thread: sample.thread))
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1400, height: 800), styleMask: [.titled], backing: .buffered, defer: false)
        window.contentView = hosting
        window.isReleasedWhenClosed = false
        window.makeKeyAndOrderFront(nil)
        RunLoop.main.run(until: Date().addingTimeInterval(0.5))
        hosting.layoutSubtreeIfNeeded()
        return (window, hosting, composers.composer(channel: sample.channel, thread: sample.thread), sample.thread)
    }

    private func threadField(_ hosting: NSView) -> NSTextView? {
        find(NSTextView.self, in: hosting).first { $0.isEditable && $0.convert($0.bounds, to: hosting).minX > 800 }
    }

    func testTheHiddenThreadComposerLosesTheKeyboardWhenTheFilesPanelShows() throws {
        let (window, hosting, threadComposer, _) = try setUp()
        defer { window.close() }
        let field = try XCTUnwrap(threadField(hosting), "the thread composer's field is drawn and editable")
        XCTAssertTrue(window.makeFirstResponder(field))
        try select(1, in: hosting) // Files
        XCTAssertTrue(find(NSSegmentedControl.self, in: hosting).last?.selectedSegment == 1, "the Files panel shows")
        XCTAssertFalse(window.firstResponder === field, "the hidden thread composer still has the keyboard")
        key("y", code: 16, in: window)
        XCTAssertEqual(threadComposer.text, "", "typing went into the hidden thread composer: \(threadComposer.text)")
        key("\r", code: 36, in: window)
        XCTAssertEqual(sent, [], "Return sent into the thread the owner cannot see")
    }

    func testTabNeverReachesTheHiddenThreadComposerWhileTheFilesPanelShows() throws {
        let (window, hosting, _, _) = try setUp()
        defer { window.close() }
        let field = try XCTUnwrap(threadField(hosting))
        try select(1, in: hosting) // Files
        window.makeFirstResponder(nil)
        var reached = false
        for _ in 0..<40 {
            window.selectNextKeyView(nil)
            if window.firstResponder === field { reached = true; break }
        }
        XCTAssertFalse(reached, "the key view loop gives the hidden thread composer the keyboard")
    }

    func testTheThreadComposerTakesTheKeyboardAgainWhenTheThreadPanelComesBack() throws {
        let (window, hosting, threadComposer, _) = try setUp()
        defer { window.close() }
        let field = try XCTUnwrap(threadField(hosting))
        try select(1, in: hosting) // Files
        XCTAssertFalse(field.acceptsFirstResponder, "hidden: no keyboard")
        try select(0, in: hosting) // Thread
        XCTAssertTrue(field.acceptsFirstResponder, "back: the same field takes the keyboard")
        XCTAssertTrue(window.makeFirstResponder(field))
        key("y", code: 16, in: window)
        XCTAssertEqual(threadComposer.text, "y")
    }
}
