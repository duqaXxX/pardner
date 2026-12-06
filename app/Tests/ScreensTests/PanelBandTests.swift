// The side panel's selector under the channel's header in the main window with its hidden title bar (issue #378): the header's host is
// pinned to the top of the window, so its safe area is the title bar's and the pane's `ignoresSafeArea` made the header's background
// taller than the header, which covered the top of the panel and the divider.
import AppKit
import Conversation
import DesignSystem
@testable import Screens
import SwiftUI
import XCTest

@MainActor
final class PanelBandTests: XCTestCase {
    private final class UnconstrainedWindow: NSWindow {
        override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect { frameRect }
    }

    /// `MainWindow` over the samples with the thread's panel open, in a window styled as `.hiddenTitleBar` makes it, in the dark theme: its picture, the picture's pixels
    /// to a point, and the panel's left edge in the content view's points.
    private func picture() throws -> (rep: NSBitmapImageRep, scale: CGFloat, panelMinX: CGFloat) {
        _ = NSApplication.shared
        PardnerFonts.register()
        let sample = Samples.model()
        let controller = NSHostingController(rootView: MainWindow(model: sample.model, channel: sample.channel, thread: sample.thread).environment(\.columnsStore, .own()))
        let window = UnconstrainedWindow(contentViewController: controller)
        window.styleMask = [.titled, .resizable, .fullSizeContentView]
        window.titlebarAppearsTransparent = true
        window.titleVisibility = .hidden
        window.appearance = NSAppearance(named: .darkAqua)
        window.setContentSize(NSSize(width: 1400, height: 800))
        window.makeKeyAndOrderFront(nil)
        addTeardownBlock { window.close() }
        func find(_ view: NSView) -> ColumnSplitView? { (view as? ColumnSplitView) ?? view.subviews.lazy.compactMap(find).first }
        let content = try XCTUnwrap(window.contentView)
        // The panel is where the layout puts it once the columns have their widths: wait for the third column to be open.
        let deadline = Date().addingTimeInterval(10)
        while Date() < deadline {
            RunLoop.main.run(until: Date().addingTimeInterval(0.05))
            content.layoutSubtreeIfNeeded()
            if let split = find(content), split.arrangedSubviews.count == 3, split.arrangedSubviews[2].frame.width >= Columns.panelLeast { break }
        }
        // Every position asserted here assumes the window kept the width asked for: a failure here is the environment's.
        XCTAssertEqual(content.frame.width, 1400, "the test window was resized by its environment")
        let split = try XCTUnwrap(find(content))
        let panel = split.arrangedSubviews[2]
        XCTAssertGreaterThanOrEqual(panel.frame.width, Columns.panelLeast, "the panel is open")
        let rep = try XCTUnwrap(content.bitmapImageRepForCachingDisplay(in: content.bounds))
        content.cacheDisplay(in: content.bounds, to: rep)
        return (rep, CGFloat(rep.pixelsWide) / content.bounds.width, content.convert(panel.frame, from: split).minX)
    }

    /// The colour at a point of the content view, `y` down from its top; a point outside the picture fails the test.
    private func pixel(_ rep: NSBitmapImageRep, scale: CGFloat, x: CGFloat, y: CGFloat) throws -> [Int] {
        let c = try XCTUnwrap(rep.colorAt(x: Int(x * scale), y: Int(y * scale))?.usingColorSpace(.sRGB), "the point (\(x), \(y)) is in the picture")
        return [c.redComponent, c.greenComponent, c.blueComponent].map { Int(round($0 * 255)) }
    }

    /// The selector stands whole under the header line: its container (the item's height and the inset on each side) starts the panel header's top padding under it, its 2 point
    /// inset, the container's ground, is drawn at the top as it is at the foot, apart from the panel's ground; and the divider between the conversation and the panel runs
    /// from the header line down. The picture's own pixels are the reference: the bitmap's colour space moves a token's values (the dark ground #1B1B1B reads 36 in it).
    func testThePanelSelectorStandsWholeUnderTheHeader() throws {
        let (rep, scale, panelMinX) = try picture()
        let selectorTop = PardnerMetrics.channelHeaderHeight + SidePanelHeader.top
        let inset = SidePanelSelectorGeometry.inset
        let selectorHeight = SidePanelSelectorGeometry.itemHeight + 2 * inset
        let topRow = selectorTop + inset / 2 // the middle of the inset over the items
        let footRow = selectorTop + selectorHeight - inset / 2 // and of the inset under them
        let groundRow = selectorTop + selectorHeight + SidePanelHeader.top // under the container, on the panel's ground
        let inside = panelMinX + SidePanelHeader.leading + inset + 40 // over the chosen item, whose inset is the container's alone
        let ground = try pixel(rep, scale: scale, x: panelMinX + 300, y: groundRow)
        let foot = try pixel(rep, scale: scale, x: inside, y: footRow)
        XCTAssertNotEqual(foot, ground, "the container's foot is not the panel's ground")
        XCTAssertEqual(try pixel(rep, scale: scale, x: inside, y: topRow), foot, "the selector's top inset is drawn as its foot is, not covered by the header's ground")
        let divider = panelMinX - 1
        XCTAssertEqual(try pixel(rep, scale: scale, x: divider, y: PardnerMetrics.channelHeaderHeight + SidePanelHeader.top / 2), try pixel(rep, scale: scale, x: divider, y: groundRow + 200),
                       "the divider is drawn from the header line down")
    }
}
