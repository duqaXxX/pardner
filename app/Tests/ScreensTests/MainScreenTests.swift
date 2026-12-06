// Where the windows open (windows on the main window's screen design, 3 and 5): the rules are pure on rectangles, with the MacBook's three displays
// (measured 2026-12-06): the primary at the origin, a portrait display at negative x and y, a display to the right.
import AppKit
@testable import Screens
import XCTest

@MainActor
final class MainScreenTests: XCTestCase {
    private let primary = MainScreen.Display(frame: CGRect(x: 0, y: 0, width: 1920, height: 1080), visibleFrame: CGRect(x: 0, y: 62, width: 1920, height: 987))
    private let portrait = MainScreen.Display(frame: CGRect(x: -1200, y: -840, width: 1200, height: 1920), visibleFrame: CGRect(x: -1200, y: -840, width: 1200, height: 1889))
    private let right = MainScreen.Display(frame: CGRect(x: 1920, y: 0, width: 1920, height: 1080), visibleFrame: CGRect(x: 1920, y: 0, width: 1920, height: 1049))

    private func rect(_ main: MainScreen.Display?) -> CGRect {
        MainScreen.visibleRect(main: main, primary: primary.frame, fallback: CGRect(x: 0, y: 31, width: 1920, height: 988))
    }

    // MARK: the rect

    func testTheMainWindowsScreenIsTheRectInPlacementCoordinates() {
        // The primary: the menu bar's 31 points above and the Dock's 62 below the visible frame, y down from the top.
        XCTAssertEqual(rect(primary), CGRect(x: 0, y: 31, width: 1920, height: 987))
    }

    func testADisplayToTheRightKeepsItsXAndTheTopOfThePrimary() {
        XCTAssertEqual(rect(right), CGRect(x: 1920, y: 31, width: 1920, height: 1049))
    }

    func testAPortraitDisplayAtNegativeXAndYIsFlippedAgainstThePrimarysTop() {
        // Its visible frame ends at AppKit y 1049, 31 points under the primary's top (1080), so y is 31 whatever the display's own origin.
        XCTAssertEqual(rect(portrait), CGRect(x: -1200, y: 31, width: 1200, height: 1889))
    }

    func testNoVisibleMainWindowLeavesTheDefaultDisplaysRect() {
        XCTAssertEqual(rect(nil), CGRect(x: 0, y: 31, width: 1920, height: 988))
    }

    // MARK: the rules

    func testCentredOnTheSameScreenAsTheDefaultDisplay() {
        let placed = MainScreen.placement(.centered, content: CGSize(width: 400, height: 301), titleBar: 0, in: rect(primary))
        XCTAssertEqual(placed.position, CGPoint(x: 760, y: 31 + (987 - 301) / 2))
        XCTAssertEqual(placed.size, CGSize(width: 400, height: 301))
    }

    func testCentredOnADisplayToTheRight() {
        let placed = MainScreen.placement(.centered, content: CGSize(width: 400, height: 301), titleBar: 0, in: rect(right))
        XCTAssertEqual(placed.position, CGPoint(x: 1920 + 760, y: 31 + (1049 - 301) / 2))
    }

    func testCentredOnThePortraitDisplayAtNegativeCoordinates() {
        let placed = MainScreen.placement(.centered, content: CGSize(width: 400, height: 301), titleBar: 0, in: rect(portrait))
        XCTAssertEqual(placed.position, CGPoint(x: -800, y: 31 + (1889 - 301) / 2))
    }

    func testAWindowLargerThanTheTargetIsCutToItAndStaysInside() {
        let target = rect(portrait)
        let placed = MainScreen.placement(.centered, content: CGSize(width: 1500, height: 2500), titleBar: 0, in: target)
        XCTAssertEqual(placed.size, CGSize(width: 1200, height: 1889))
        XCTAssertEqual(placed.position, CGPoint(x: -1200, y: 31))
    }

    func testTheTopRuleLeavesFortyPointsAndIsCentredAcross() {
        let placed = MainScreen.placement(.top, content: CGSize(width: 500, height: 200), titleBar: 0, in: rect(right))
        XCTAssertEqual(placed.position, CGPoint(x: 1920 + 710, y: 31 + 40))
        XCTAssertEqual(placed.size, CGSize(width: 500, height: 200))
    }

    func testTheTopRulesTallWindowEndsInsideTheVisibleArea() {
        let target = rect(primary)
        let placed = MainScreen.placement(.top, content: CGSize(width: 500, height: 5000), titleBar: 0, in: target)
        XCTAssertEqual(placed.size.height, 987 - 40)
        XCTAssertEqual(placed.position.y + placed.size.height, target.maxY)
    }

    func testTheTitleBarCountsInTheFrameThatIsCut() {
        let target = rect(primary)
        let bar = MainScreen.titleBar
        // A content as tall as the visible area has a frame a bar taller: the content is cut by the bar, so the frame ends at the area's foot.
        let placed = MainScreen.placement(.centered, content: CGSize(width: 400, height: 987), titleBar: bar, in: target)
        XCTAssertEqual(placed.size.height, 987 - bar)
        XCTAssertEqual(placed.position.y, target.minY)
        XCTAssertEqual(placed.position.y + placed.size.height + bar, target.maxY)
    }

    func testTheTitleBarCountsInCentringAFrame() {
        let bar = MainScreen.titleBar
        let placed = MainScreen.placement(.centered, content: CGSize(width: 400, height: 301), titleBar: bar, in: rect(primary))
        XCTAssertEqual(placed.position.y, 31 + (987 - (301 + bar)) / 2)
        XCTAssertEqual(placed.size.height, 301)
    }

    func testTheTitleBarCountsInTheTopRulesCut() {
        let target = rect(primary)
        let bar = MainScreen.titleBar
        let placed = MainScreen.placement(.top, content: CGSize(width: 500, height: 5000), titleBar: bar, in: target)
        XCTAssertEqual(placed.position.y + placed.size.height + bar, target.maxY)
    }

    func testAFlexibleRootAsksForTheContentPlusTheBar() {
        let bar = MainScreen.titleBar
        // The frame is the size asked for (the table window's root fills any room), so its content area is the size less the bar: the bar is added.
        let placed = MainScreen.placement(.centered, content: CGSize(width: 400, height: 301), titleBar: bar, barInSize: true, in: rect(primary))
        XCTAssertEqual(placed.size, CGSize(width: 400, height: 301 + bar))
        XCTAssertEqual(placed.position.y, 31 + (987 - (301 + bar)) / 2)
    }

    func testAFlexibleRootsFrameIsCutToTheRect() {
        let target = rect(primary)
        let placed = MainScreen.placement(.centered, content: CGSize(width: 400, height: 987), titleBar: MainScreen.titleBar, barInSize: true, in: target)
        XCTAssertEqual(placed.size.height, 987)
        XCTAssertEqual(placed.position.y, target.minY)
    }

    // MARK: the move at reopening

    /// A titled window that is not on screen, with the scene id AppKit gives a `Window` scene's window.
    private func hidden(_ id: String, at frame: CGRect) -> NSWindow {
        _ = NSApplication.shared
        let window = NSWindow(contentRect: frame, styleMask: [.titled], backing: .buffered, defer: true)
        window.isReleasedWhenClosed = false
        window.identifier = NSUserInterfaceItemIdentifier(id)
        window.setFrame(frame, display: false)
        addTeardownBlock { window.close() }
        return window
    }

    func testAHiddenWindowOnAnotherScreenMovesToTheMainWindowsScreen() throws {
        let window = hidden("settings", at: CGRect(x: 100, y: 300, width: 600, height: 401))
        XCTAssertFalse(window.isVisible)
        let moved = try XCTUnwrap(MainScreen.moveKept(id: "settings", in: [window], to: portrait, primary: primary.frame, rule: .centered, placedSize: nil))
        // Centred in the portrait display's visible rect: placement y 31 + (1889 - 401) / 2, AppKit y = 1080 - (y + 401).
        let expected = CGRect(x: -1200 + 300, y: 1080 - (31 + (1889 - 401) / 2 + 401), width: 600, height: 401)
        XCTAssertEqual(moved.to, expected)
        XCTAssertEqual(moved.from, CGRect(x: 100, y: 300, width: 600, height: 401))
        XCTAssertEqual(window.frame, expected)
        XCTAssertTrue(portrait.frame.contains(CGPoint(x: window.frame.midX, y: window.frame.midY)))
    }

    func testTheTopRuleMovesTheNewIssueWindowFortyPointsUnderTheTop() throws {
        let window = hidden("issue", at: CGRect(x: 100, y: 300, width: 500, height: 300))
        let moved = try XCTUnwrap(MainScreen.moveKept(id: "issue", in: [window], to: right, primary: primary.frame, rule: .top, placedSize: nil))
        XCTAssertEqual(moved.to, CGRect(x: 1920 + 710, y: 1080 - (31 + 40 + 300), width: 500, height: 300))
    }

    func testAVisibleWindowStaysWhereItIs() {
        let window = hidden("settings", at: CGRect(x: 100, y: 300, width: 600, height: 401))
        window.orderFront(nil)
        XCTAssertTrue(window.isVisible, "the test needs a window that is on screen")
        XCTAssertNil(MainScreen.moveKept(id: "settings", in: [window], to: portrait, primary: primary.frame, rule: .centered, placedSize: nil))
        XCTAssertEqual(window.frame.origin, CGPoint(x: 100, y: 300))
    }

    func testAHiddenWindowAlreadyOnTheMainWindowsScreenStays() {
        let window = hidden("settings", at: CGRect(x: 1000, y: 300, width: 600, height: 401))
        XCTAssertNil(MainScreen.moveKept(id: "settings", in: [window], to: primary, primary: primary.frame, rule: .centered, placedSize: nil))
        XCTAssertEqual(window.frame, CGRect(x: 1000, y: 300, width: 600, height: 401))
    }

    func testNoVisibleMainWindowMovesNothing() {
        let window = hidden("settings", at: CGRect(x: 100, y: 300, width: 600, height: 401))
        XCTAssertNil(MainScreen.moveKept(id: "settings", in: [window], to: nil, primary: primary.frame, rule: .centered, placedSize: nil))
        XCTAssertEqual(window.frame.origin, CGPoint(x: 100, y: 300))
    }

    func testOnlyTheWindowWithTheSceneIdMoves() {
        let other = hidden("form", at: CGRect(x: 100, y: 300, width: 600, height: 401))
        XCTAssertNil(MainScreen.moveKept(id: "settings", in: [other], to: portrait, primary: primary.frame, rule: .centered, placedSize: nil), "no window has the id")
        XCTAssertNil(MainScreen.moveKept(id: "settings", in: [], to: portrait, primary: primary.frame, rule: .centered, placedSize: nil), "a first opening has no kept window")
        XCTAssertEqual(other.frame.origin, CGPoint(x: 100, y: 300))
    }

    func testAKeptWindowTallerThanTheTargetIsCutToItsVisibleFrame() throws {
        let window = hidden("form", at: CGRect(x: -900, y: -800, width: 600, height: 1500))
        let moved = try XCTUnwrap(MainScreen.moveKept(id: "form", in: [window], to: primary, primary: primary.frame, rule: .centered, placedSize: nil))
        // The primary's visible frame, AppKit y 62 to 1049: the whole of it.
        XCTAssertEqual(moved.to, CGRect(x: 660, y: 62, width: 600, height: 987))
    }

    func testACollapsedHiddenWindowIsCentredAtTheFrameTheSceneLastPlaced() throws {
        // The hand test of 2026-12-06: the closed New issue window of a `.contentSize` scene kept a frame 0 wide and 64 high.
        let window = hidden("form", at: CGRect(x: 2500, y: 945, width: 0, height: 64))
        let moved = try XCTUnwrap(MainScreen.moveKept(id: "form", in: [window], to: portrait, primary: primary.frame, rule: .centered, placedSize: CGSize(width: 520, height: 163)))
        let expected = CGRect(x: -1200 + (1200 - 520) / 2, y: 1080 - (31 + (1889 - 163) / 2 + 163), width: 520, height: 163)
        XCTAssertEqual(moved.to, expected)
        XCTAssertEqual(window.frame, expected)
        XCTAssertEqual(moved.from.size, CGSize(width: 0, height: 64))
    }

    func testTheTopRuleUsesTheRecordedSizeToo() throws {
        let window = hidden("issue", at: CGRect(x: 100, y: 300, width: 0, height: 64))
        let moved = try XCTUnwrap(MainScreen.moveKept(id: "issue", in: [window], to: right, primary: primary.frame, rule: .top, placedSize: CGSize(width: 520, height: 163)))
        XCTAssertEqual(moved.to, CGRect(x: 1920 + 700, y: 1080 - (31 + 40 + 163), width: 520, height: 163))
    }

    func testWithNoRecordTheWindowsOwnFrameIsUsed() throws {
        let window = hidden("settings", at: CGRect(x: 100, y: 300, width: 600, height: 401))
        let moved = try XCTUnwrap(MainScreen.moveKept(id: "settings", in: [window], to: portrait, primary: primary.frame, rule: .centered, placedSize: nil))
        XCTAssertEqual(moved.to.size, CGSize(width: 600, height: 401))
    }

    func testTheFrameASceneTakesIsItsPlacementSizeAndTheBar() {
        XCTAssertEqual(MainScreen.frameSize(CGSize(width: 520, height: 131), bar: .aboveSize, titleBar: 32), CGSize(width: 520, height: 163))
        XCTAssertEqual(MainScreen.frameSize(CGSize(width: 640, height: 520), bar: .frame, titleBar: 32), CGSize(width: 640, height: 520))
        XCTAssertEqual(MainScreen.frameSize(CGSize(width: 400, height: 301), bar: .inSize, titleBar: 32), CGSize(width: 400, height: 301))
    }

    // MARK: the composer's window (expanded composer design, 3)

    func testTheComposersWindowIsSixtyPercentOfTheMainWindowCentredOverIt() {
        // The main window's AppKit frame on the primary: 1280 by 800, its top 100 points under the top of the display.
        let main = CGRect(x: 200, y: 1080 - 100 - 800, width: 1280, height: 800)
        let frame = MainScreen.centred(share: 0.6, over: MainScreen.placementRect(main, primary: primary.frame), in: rect(primary))
        XCTAssertEqual(frame.size, CGSize(width: 768, height: 480))
        XCTAssertEqual(frame.midX, 200 + 640, accuracy: 0.001)
        XCTAssertEqual(frame.midY, 100 + 400, accuracy: 0.001)
    }

    func testTheComposersWindowIsCutToTheVisibleRectAndStaysInside() {
        let target = rect(primary)
        // A main window larger than the display and past its bottom edge: 60% of it is cut to the rect, and the frame slides back inside.
        let main = CGRect(x: -100, y: 1080 - 500 - 2000, width: 4000, height: 2000)
        let frame = MainScreen.centred(share: 0.6, over: MainScreen.placementRect(main, primary: primary.frame), in: target)
        XCTAssertEqual(frame.size, target.size, "2400 by 1200 is cut to the visible rect")
        XCTAssertTrue(target.contains(frame), "\(frame) is not inside \(target)")
    }

    func testTheComposersWindowOfAMainWindowPartlyOffTheDisplayStaysInsideIt() {
        let target = rect(primary)
        let main = CGRect(x: 1500, y: 700, width: 1000, height: 700)
        let frame = MainScreen.centred(share: 0.6, over: MainScreen.placementRect(main, primary: primary.frame), in: target)
        XCTAssertEqual(frame.size, CGSize(width: 600, height: 420))
        XCTAssertTrue(target.contains(frame), "\(frame) is not inside \(target)")
    }

    func testWithNoMainWindowTheComposersWindowIsSixtyPercentOfTheRectCentred() {
        let target = rect(nil)
        let frame = MainScreen.centred(share: 0.6, over: nil, in: target)
        XCTAssertEqual(frame, CGRect(x: 384, y: 31 + 988 * 0.2, width: 1152, height: 988 * 0.6))
    }

    func testTheComposersWindowOnAnotherDisplayFollowsTheMainWindowThere() {
        // The main window on the display to the right: the window is centred over it, in that display's coordinates.
        let main = CGRect(x: 2200, y: 200, width: 1000, height: 600)
        let frame = MainScreen.centred(share: 0.6, over: MainScreen.placementRect(main, primary: primary.frame), in: rect(right))
        XCTAssertEqual(frame.size, CGSize(width: 600, height: 360))
        XCTAssertEqual(frame.midX, 2700, accuracy: 0.001)
        XCTAssertEqual(frame.midY, 1080 - 500, accuracy: 0.001)
    }

    /// A visible titled window on the first screen of this machine, `frame` in AppKit coordinates.
    private func shown(at frame: CGRect) throws -> NSWindow {
        _ = NSApplication.shared
        try XCTSkipIf(NSScreen.screens.isEmpty, "no display to place a window on")
        let window = NSWindow(contentRect: frame, styleMask: [.titled, .resizable], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.setFrame(frame, display: false)
        window.orderFront(nil)
        addTeardownBlock { window.close() }
        return window
    }

    func testTheRealMainWindowsFrameGivesTheComposersWindowAtEveryOpening() throws {
        let screen = try XCTUnwrap(NSScreen.screens.first)
        let visible = screen.visibleFrame
        let main = try shown(at: CGRect(x: visible.minX + 50, y: visible.minY + 50, width: visible.width * 0.5, height: visible.height * 0.5))
        let fallback = MainScreen.placementRect(visible, primary: screen.frame)
        let first = MainScreen.composerFrame(over: main, fallback: fallback)
        XCTAssertEqual(first.width, main.frame.width * 0.6, accuracy: 0.5)
        XCTAssertEqual(first.height, main.frame.height * 0.6, accuracy: 0.5)
        // Centred over the main window, in placement coordinates (y down from the primary's top).
        XCTAssertEqual(first.midX, main.frame.midX, accuracy: 0.5)
        XCTAssertEqual(first.midY, screen.frame.maxY - main.frame.midY, accuracy: 0.5)
        // The owner moved and resized the main window, and the window the first opening made is gone: the next opening follows the main window as it is now.
        main.setFrame(CGRect(x: visible.minX + 100, y: visible.minY + 20, width: visible.width * 0.4, height: visible.height * 0.4), display: false)
        let second = MainScreen.composerFrame(over: main, fallback: fallback)
        XCTAssertEqual(second.width, main.frame.width * 0.6, accuracy: 0.5)
        XCTAssertEqual(second.height, main.frame.height * 0.6, accuracy: 0.5)
        XCTAssertEqual(second.midX, main.frame.midX, accuracy: 0.5)
        XCTAssertNotEqual(first, second)
        // Asked again with nothing changed, it gives the same frame.
        XCTAssertEqual(MainScreen.composerFrame(over: main, fallback: fallback), second)
    }

    func testAMainWindowThatIsNotVisibleLeavesTheComposersWindowSixtyPercentOfTheFallbackRect() throws {
        _ = NSApplication.shared
        let closed = hidden("main", at: CGRect(x: 100, y: 300, width: 900, height: 500))
        let fallback = CGRect(x: 0, y: 31, width: 1920, height: 988)
        XCTAssertEqual(MainScreen.composerFrame(over: closed, fallback: fallback), MainScreen.centred(share: 0.6, over: nil, in: fallback))
        XCTAssertEqual(MainScreen.composerFrame(over: nil, fallback: fallback), MainScreen.centred(share: 0.6, over: nil, in: fallback))
    }
}
