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

    func testTheSelectorListsTheThreadOnlyWhileOneIsOpenAndGithubOnlyWhileItsSettingIsOn() {
        XCTAssertEqual(SidePanel.Pick.options(openThread: nil), [.files, .github])
        XCTAssertEqual(SidePanel.Pick.options(openThread: "a"), [.thread, .files, .github])
        XCTAssertEqual(SidePanel.Pick.options(openThread: nil, github: false), [.files], "off: no selector entry")
        XCTAssertEqual(SidePanel.Pick.options(openThread: "a", github: false), [.thread, .files])
        XCTAssertEqual(SidePanel.Pick.github.title, "GitHub")
    }

    func testTheGithubPanelShowsOnlyWhileItsSettingIsOn() {
        XCTAssertEqual(SidePanel.shown(.github, openThread: nil), .github)
        XCTAssertEqual(SidePanel.shown(.github, openThread: "a"), .github)
        XCTAssertNil(SidePanel.shown(.github, openThread: "a", github: false), "turned off while it shows: the column closes")
        XCTAssertEqual(SidePanel.shown(.files, openThread: nil, github: false), .files)
        XCTAssertEqual(SidePanel.shown(.thread("a"), openThread: "a", github: false), .thread("a"))
    }

    /// What `MainWindow` passes for `github:` once the folder's remote counts (`githubOffered`): off, the panel falls back as it does when the setting turns off.
    func testAGithubPanelOpenWhenTheFolderHasNoRemoteAnymoreClosesTheColumnAndTheTabAndButtonGo() {
        XCTAssertNil(SidePanel.shown(.github, openThread: "a", github: false))
        XCTAssertEqual(SidePanel.Pick.options(openThread: "a", github: false), [.thread, .files])
        XCTAssertFalse(SidePanel.headerButtons(paired: true, github: false).github)
        XCTAssertEqual(SidePanel.shown(.github, openThread: "a", github: true), .github, "and back again when the flag returns")
    }

    func testTheHeaderShowsTheGithubButtonOnlyWithAPairingAndTheSettingOn() {
        XCTAssertTrue(SidePanel.headerButtons(paired: true, github: true).github)
        XCTAssertFalse(SidePanel.headerButtons(paired: true, github: false).github, "the setting is off: no icon")
        XCTAssertTrue(SidePanel.headerButtons(paired: true, github: false).files, "the Files button stays")
        XCTAssertEqual(SidePanel.headerButtons(paired: false, github: true).files, false, "no pairing, no bot to ask")
        XCTAssertEqual(SidePanel.headerButtons(paired: false, github: true).github, false)
    }

    func testTheGithubButtonTogglesTheGithubPanelAndTheFilesButtonStillSwitchesToFiles() {
        XCTAssertEqual(SidePanel.afterGithubButton(nil, openThread: nil), .github)
        XCTAssertNil(SidePanel.afterGithubButton(.github, openThread: nil), "pressed again, the column closes")
        XCTAssertEqual(SidePanel.afterGithubButton(.github, openThread: "a"), .thread("a"))
        XCTAssertEqual(SidePanel.afterGithubButton(.files, openThread: "a"), .github, "from the Files panel it switches")
        XCTAssertEqual(SidePanel.afterFilesButton(.github, openThread: "a"), .files)
        XCTAssertEqual(SidePanel.afterThread("a", was: .github), .thread("a"))
        XCTAssertEqual(SidePanel.afterThread(nil, was: .github), .github, "a closed thread leaves the GitHub panel")
    }

    func testThePickOfTheSelectorIsThePanelItNames() {
        XCTAssertEqual(SidePanel.Pick.files.panel(openThread: "a"), .files)
        XCTAssertEqual(SidePanel.Pick.github.panel(openThread: nil), .github)
        XCTAssertEqual(SidePanel.github.pick, .github)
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

    /// The picture of the window's right column, the thread panel's scroll view at its left edge: the Files panel, drawn over the thread's, changes it while it shows. The views are
    /// no measure of it: the selector and the panel's content are SwiftUI drawing, which has no view of its own.
    @MainActor private func columnPicture(_ hosting: NSView) throws -> Data {
        let scroll = try XCTUnwrap(threadScrolls(hosting).first, "the thread panel's scroll view is drawn")
        let column = NSRect(x: scroll.convert(scroll.bounds, to: hosting).minX, y: 0, width: hosting.bounds.maxX - scroll.convert(scroll.bounds, to: hosting).minX, height: hosting.bounds.height)
        let rep = try XCTUnwrap(hosting.bitmapImageRepForCachingDisplay(in: column))
        hosting.cacheDisplay(in: column, to: rep)
        return try XCTUnwrap(rep.representation(using: .png, properties: [:]))
    }

    @MainActor
    func testTheThreadsPanelKeepsItsViewsWhileTheFilesPanelShowsAndWhenItComesBack() throws {
        _ = NSApplication.shared
        PardnerFonts.register()
        let sample = Samples.model()
        let hosting = NSHostingView(rootView: MainWindow(model: sample.model, channel: sample.channel, thread: sample.thread).environment(\.columnsStore, .own()))
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1400, height: 800), styleMask: [.titled], backing: .buffered, defer: false)
        window.contentView = hosting
        window.isReleasedWhenClosed = false
        window.orderFront(nil)
        defer { window.close() }
        RunLoop.main.run(until: Date().addingTimeInterval(0.5))
        hosting.layoutSubtreeIfNeeded()
        let before = threadScrolls(hosting)
        XCTAssertEqual(before.count, 1, "the thread panel's scroll view is drawn")
        let threadOnly = try columnPicture(hosting)
        let selector = PanelSelectorDriver(hosting: hosting, options: [.thread, .files])
        XCTAssertEqual(try selector.chosen(), .thread, "the selector is drawn, on Thread")
        try selector.click(.files)
        let hidden = threadScrolls(hosting)
        XCTAssertEqual(hidden.map(ObjectIdentifier.init), before.map(ObjectIdentifier.init), "still in the hierarchy under the Files panel")
        XCTAssertEqual(try selector.chosen(), .files, "while the Files panel, drawn over it, has its own selector on Files")
        XCTAssertNotEqual(try columnPicture(hosting), threadOnly, "and it is drawn over the thread panel")
        try selector.click(.thread)
        let after = threadScrolls(hosting)
        XCTAssertEqual(after.map(ObjectIdentifier.init), before.map(ObjectIdentifier.init), "the same views: its scroll position and folds are kept")
        XCTAssertEqual(try selector.chosen(), .thread, "the selector is on Thread again")
        XCTAssertEqual(try columnPicture(hosting), threadOnly, "and the Files panel is gone: the column is drawn as it was")
    }
}
