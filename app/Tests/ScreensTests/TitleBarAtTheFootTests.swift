// The room at the foot of the windows with a hidden title bar (issues #378, #395): New issue and the form window (New Channel, Bot Setup, Rename, Edit Bot)
// leave under their content the room the title bar takes above it. The New issue window's own test is in GithubIssueTemplateWindowTests.
import AppKit
@testable import Conversation
import DesignSystem
@testable import Screens
import SwiftUI
import XCTest

@MainActor
final class TitleBarAtTheFootTests: XCTestCase {
    private func host(_ view: some View) -> NSHostingView<AnyView> {
        _ = NSApplication.shared
        PardnerFonts.register()
        let hosting = NSHostingView(rootView: AnyView(view))
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 300, height: 300), styleMask: [.titled], backing: .buffered, defer: false)
        window.contentView = hosting
        window.isReleasedWhenClosed = false
        window.orderFront(nil)
        addTeardownBlock { window.close() }
        return hosting
    }

    /// Reads `value` until `done` holds of it, for what lands a layout later (the safe area read after the first layout); the last reading when 5 s pass first.
    private func until(_ value: () -> CGFloat, _ done: (CGFloat) -> Bool) async throws -> CGFloat {
        let end = ContinuousClock.now + .seconds(5)
        var read = value()
        while !done(read), ContinuousClock.now < end {
            try await Task.sleep(for: .milliseconds(10))
            read = value()
        }
        return read
    }

    private func height(_ hosting: NSView) -> CGFloat {
        hosting.layoutSubtreeIfNeeded()
        return hosting.fittingSize.height
    }

    func testTheRoomStartsAtATitledWindowsBar() {
        XCTAssertEqual(TitleBarAtTheFoot.titleBar, 28, accuracy: 6, "a titled window's bar, as AppKit frames it")
    }

    /// Under a top safe area of 28 points (the hidden title bar's) the content gets 28 points at its foot too: 156 points for a 100 point view, against 100 with no bar.
    func testTheTopSafeAreaIsLeftAgainAtTheFoot() async throws {
        let content = Color.clear.frame(width: 100, height: 100).modifier(TitleBarAtTheFoot())
        let (plain, under) = (host(content), host(content.safeAreaPadding(.top, 28)))
        let bare = try await until({ height(plain) }, { abs($0 - 100) < 0.5 })
        let barred = try await until({ height(under) }, { abs($0 - 156) < 0.5 })
        XCTAssertEqual(bare, 100, accuracy: 0.5, "no bar, no room at the foot")
        XCTAssertEqual(barred, 156, accuracy: 0.5, "28 points above and the same at the foot")
    }

    /// The form window applies it: its content under a 28 point bar is 56 points taller than with none, whatever form it shows.
    func testTheFormWindowLeavesTheBarsRoomAtItsFoot() async throws {
        let r = FilesPanelFixture(panelsServed: ["files", "github"])
        addTeardownBlock { _ = r }
        let channels = ChannelsModel(sheet: .create)
        let (plain, under) = (host(LiveFormWindow(conversation: r.conversation, channels: channels)), host(LiveFormWindow(conversation: r.conversation, channels: channels).safeAreaPadding(.top, 28)))
        _ = try await until({ height(under) - height(plain) }, { abs($0 - 56) < 2 })
        let (bare, barred) = (height(plain), height(under))
        XCTAssertGreaterThan(bare, 100, "the New Channel form is drawn")
        XCTAssertEqual(barred - bare, 56, accuracy: 2, "28 points above the form and the same at its foot")
    }
}
