// D2's alert (connection notices design 4.2): measured in a hosted window, as the deletion alert is, since SwiftUI's own rules for the default button and Escape are the platform's.
import AppKit
import SwiftUI
@testable import Screens
import XCTest

@MainActor
final class PairAgainAlertTests: XCTestCase {
    private final class Confirmed { var count = 0 }

    private struct Host: View {
        let confirmed: Confirmed
        @State private var asking = true
        var body: some View {
            Text("x").frame(width: 300, height: 200).pairAgainAlert(isPresented: $asking) { confirmed.count += 1 }
        }
    }

    private func buttons(in view: NSView) -> [NSButton] { ((view as? NSButton).map { [$0] } ?? []) + view.subviews.flatMap(buttons) }

    /// The owner's decision (2026-12-04, D2): Return is Cancel, so a keystroke made in haste erases nothing; Escape does nothing in this alert, since
    /// `.keyboardShortcut(.defaultAction)` on the `.cancel` button takes Escape's place (proven in the review's `alert-default` probe). Measured on macOS 27.2.
    func testTheAlertsDefaultButtonIsCancelAndEscapeDoesNothing() throws {
        let confirmed = Confirmed()
        NSApplication.shared.setActivationPolicy(.accessory)
        NSApplication.shared.finishLaunching()
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 300, height: 200), styleMask: [.titled], backing: .buffered, defer: false)
        window.contentView = NSHostingView(rootView: Host(confirmed: confirmed))
        window.isReleasedWhenClosed = false
        window.orderFront(nil)
        defer { withExtendedLifetime(window) {} }
        for _ in 0..<50 where window.attachedSheet == nil { RunLoop.main.run(until: Date().addingTimeInterval(0.1)) }
        let sheet = try XCTUnwrap(window.attachedSheet, "the alert is presented")
        let found = buttons(in: try XCTUnwrap(sheet.contentView))
        XCTAssertEqual(found.map(\.title), ["Cancel", "Pair Again"])
        XCTAssertEqual(found.first { $0.keyEquivalent == "\r" }?.title, "Cancel", "Return is Cancel")
        XCTAssertEqual(sheet.defaultButtonCell?.title, "Cancel")
        XCTAssertFalse(found.contains { $0.keyEquivalent == "\u{1b}" }, "no button answers Escape: it does nothing in this alert")
        try XCTUnwrap(found.first { $0.title == "Cancel" }).performClick(nil)
        for _ in 0..<50 where window.attachedSheet != nil { RunLoop.main.run(until: Date().addingTimeInterval(0.02)) }
        XCTAssertNil(window.attachedSheet, "Cancel closes the alert")
        XCTAssertEqual(confirmed.count, 0, "and erases nothing")
    }
}
