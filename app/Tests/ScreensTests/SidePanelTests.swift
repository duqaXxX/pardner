// What the window's right column shows (files and GitHub panels design, section 5, "App"): the thread's panel or the Files panel, and how the
// header's folder button, the selector, a thread opened and a close move between them. Plain values: no window.
import AppKit
import DesignSystem
@testable import Screens
import SwiftUI
import XCTest

final class SidePanelTests: XCTestCase {
    func testAThreadsPanelShowsOnlyWhileThatThreadIsOpen() {
        XCTAssertEqual(SidePanel.shown(.thread("a"), openThread: "a"), .thread("a"))
        XCTAssertNil(SidePanel.shown(.thread("a"), openThread: nil), "a thread that settled as a word or went")
        XCTAssertNil(SidePanel.shown(.thread("a"), openThread: "b"))
        XCTAssertNil(SidePanel.shown(nil, openThread: "a"), "an open thread alone opens no column")
    }

    func testTheFilesPanelShowsWithOrWithoutAThread() {
        XCTAssertEqual(SidePanel.shown(.files, openThread: nil), .files)
        XCTAssertEqual(SidePanel.shown(.files, openThread: "a"), .files)
    }

    func testOpeningAThreadShowsItsPanelWhateverShowed() {
        XCTAssertEqual(SidePanel.afterThread("a", was: nil), .thread("a"))
        XCTAssertEqual(SidePanel.afterThread("a", was: .files), .thread("a"), "also a thread that is already the open one")
        XCTAssertEqual(SidePanel.afterThread("b", was: .thread("a")), .thread("b"))
    }

    func testClosingTheThreadLeavesTheFilesPanelAlone() {
        XCTAssertNil(SidePanel.afterThread(nil, was: .thread("a")))
        XCTAssertEqual(SidePanel.afterThread(nil, was: .files), .files)
        XCTAssertNil(SidePanel.afterThread(nil, was: nil))
    }

    func testTheFoldersButtonTogglesTheFilesPanel() {
        XCTAssertEqual(SidePanel.afterFilesButton(nil, openThread: nil), .files)
        XCTAssertNil(SidePanel.afterFilesButton(.files, openThread: nil), "pressed again, the column closes")
        XCTAssertEqual(SidePanel.afterFilesButton(.files, openThread: "a"), .thread("a"), "with a thread open it goes back to the thread")
        XCTAssertEqual(SidePanel.afterFilesButton(.thread("a"), openThread: "a"), .files)
    }

    func testTheSelectorListsTheThreadOnlyWhileOneIsOpen() {
        XCTAssertEqual(SidePanel.Pick.options(openThread: nil), [.files])
        XCTAssertEqual(SidePanel.Pick.options(openThread: "a"), [.thread, .files])
    }

    func testThePickOfTheSelectorIsThePanelItNames() {
        XCTAssertEqual(SidePanel.Pick.files.panel(openThread: "a"), .files)
        XCTAssertEqual(SidePanel.Pick.thread.panel(openThread: "a"), .thread("a"))
        XCTAssertNil(SidePanel.Pick.thread.panel(openThread: nil), "the segment is not there without a thread")
        XCTAssertEqual(SidePanel.files.pick, .files)
        XCTAssertEqual(SidePanel.thread("a").pick, .thread)
    }

    func testTheWindowsLeastWidthCountsThePanelWhateverItShows() {
        XCTAssertEqual(MainWindow.leastWidth(panelOpen: true), 942)
        XCTAssertEqual(MainWindow.leastWidth(panelOpen: false), 621)
    }

    // MARK: the window's column

    private func find<V: NSView>(_ type: V.Type, in view: NSView) -> [V] {
        ((view as? V).map { [$0] } ?? []) + view.subviews.flatMap { find(type, in: $0) }
    }

    /// The panel's own scroll view, the tall one at the window's right.
    private func threadScrolls(_ hosting: NSView) -> [NSScrollView] {
        find(NSScrollView.self, in: hosting).filter { let frame = $0.convert($0.bounds, to: hosting); return frame.minX > 800 && frame.height > 300 }
    }

    /// The selector's segment `index` pressed, as a click on it does.
    private func select(_ index: Int, in hosting: NSView) throws {
        let control = try XCTUnwrap(find(NSSegmentedControl.self, in: hosting).last, "the selector is drawn")
        control.selectedSegment = index
        XCTAssertTrue(control.sendAction(control.action, to: control.target))
        RunLoop.main.run(until: Date().addingTimeInterval(0.5))
        hosting.layoutSubtreeIfNeeded()
    }

    @MainActor
    func testTheThreadsPanelKeepsItsViewsWhileTheFilesPanelShowsAndWhenItComesBack() throws {
        _ = NSApplication.shared
        PardnerFonts.register()
        let sample = Samples.model()
        let hosting = NSHostingView(rootView: MainWindow(model: sample.model, channel: sample.channel, thread: sample.thread))
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1400, height: 800), styleMask: [.titled], backing: .buffered, defer: false)
        window.contentView = hosting
        window.isReleasedWhenClosed = false
        window.orderFront(nil)
        defer { window.close() }
        RunLoop.main.run(until: Date().addingTimeInterval(0.5))
        hosting.layoutSubtreeIfNeeded()
        let before = threadScrolls(hosting)
        XCTAssertEqual(before.count, 1, "the thread panel's scroll view is drawn")
        try select(1, in: hosting) // Files
        let hidden = threadScrolls(hosting)
        XCTAssertEqual(hidden.map(ObjectIdentifier.init), before.map(ObjectIdentifier.init), "still in the hierarchy under the Files panel")
        XCTAssertEqual(find(NSSegmentedControl.self, in: hosting).last?.selectedSegment, 1, "while the Files panel, drawn over it, has its own selector on Files")
        try select(0, in: hosting) // Thread
        let after = threadScrolls(hosting)
        XCTAssertEqual(after.map(ObjectIdentifier.init), before.map(ObjectIdentifier.init), "the same views: its scroll position and folds are kept")
        XCTAssertEqual(find(NSSegmentedControl.self, in: hosting).map(\.selectedSegment), [0], "and the Files panel is gone")
    }
}
