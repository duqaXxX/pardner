// The scroll bar in real windows, with real events from the application's queue: a SwiftUI `AppScrollView` and an AppKit `AppNSScrollView` on fixture
// views. What the owner sees: the knob follows a drag, a click in the track is a page, the wheel over the bar still scrolls, the other axis stays where
// it is, and no bar answers while the content fits or the bar is hidden. The arithmetic is `ScrollBarTests`; the numbers here have a tolerance.
import AppKit
import SwiftUI
import XCTest
@testable import Screens

@MainActor
final class ScrollBarWindowTests: XCTestCase {
    /// The argument domain as the process had it, put back when the class ends.
    private static var earlierDomain: [String: Any] = [:]

    /// "Show scroll bars: Always" for this process alone, before its first scroll view is built (measured 2026-12-06: the preferred style is legacy): the
    /// runners' own setting, whatever this Mac's is. It sits in the argument domain, which no other process reads, added to what the domain holds.
    override class func setUp() {
        earlierDomain = UserDefaults.standard.volatileDomain(forName: UserDefaults.argumentDomain)
        UserDefaults.standard.setVolatileDomain(earlierDomain.merging(["AppleShowScrollBars": "Always"]) { _, new in new }, forName: UserDefaults.argumentDomain)
    }

    override class func tearDown() {
        UserDefaults.standard.setVolatileDomain(earlierDomain, forName: UserDefaults.argumentDomain)
    }

    /// The offset in the coordinates `scrollTo` takes: a scroll view under a title bar rests at a negative offset, by its inset.
    private func offset(_ scroll: NSScrollView) -> CGPoint {
        CGPoint(x: scroll.documentVisibleRect.origin.x + scroll.contentInsets.left, y: scroll.documentVisibleRect.origin.y + scroll.contentInsets.top)
    }

    /// A window whose content runs under its title bar, as a `WindowGroup`'s does: the scroll view in it has an inset above its content.
    private static let underTitleBar: NSWindow.StyleMask = [.titled, .fullSizeContentView]

    private func scrollView(_ hosting: NSView) throws -> NSScrollView { try XCTUnwrap(ScrollHost.scrollView(in: hosting)) }

    /// A tall `AppScrollView` hosted, with its vertical bar shown.
    private func tall<V: View>(_ root: V) throws -> (hosting: NSHostingView<V>, scroll: NSScrollView, bar: ScrollBarView) {
        let hosting = BarHost.host(root)
        let bar = try XCTUnwrap(BarHost.showBar(.vertical, in: hosting))
        return (hosting, try scrollView(hosting), bar)
    }

    /// How far the content moves for a drag of the knob by `distance`: the share of the track the drag covers, of the content's travel.
    private func travel(of bar: ScrollBarView, drag distance: CGFloat) -> CGFloat {
        let g = bar.geometry
        let knob = ScrollKnob(offset: g.offset, content: g.content, container: g.container, track: bar.bounds.height)!
        return distance / (bar.bounds.height - knob.length) * (g.content - g.container)
    }

    // MARK: SwiftUI

    func testADragOfTheKnobMovesTheContent() throws {
        let (hosting, scroll, bar) = try tall(BarTall())
        let window = try XCTUnwrap(hosting.window)
        let middle = BarHost.knobMiddle(of: bar)
        let expected = travel(of: bar, drag: 100)
        BarHost.drag(from: BarHost.place(in: bar, along: middle), through: [50, 100].map { BarHost.place(in: bar, along: middle + $0) }, in: window)
        BarHost.wait("the content to follow the knob", until: { self.offset(scroll).y > expected * 0.9 })
        XCTAssertEqual(offset(scroll).y, expected, accuracy: expected * 0.1, "the content moved by the share of its travel the drag covered")
    }

    func testADragToTheEndsOfTheTrackReachesTheEndsOfTheContent() throws {
        let (hosting, scroll, bar) = try tall(BarTall())
        let window = try XCTUnwrap(hosting.window)
        let middle = BarHost.knobMiddle(of: bar)
        BarHost.drag(from: BarHost.place(in: bar, along: middle), through: [BarHost.place(in: bar, along: bar.bounds.height + 80)], in: window)
        let travel = bar.geometry.content - bar.geometry.container
        BarHost.wait("the end of the content", until: { self.offset(scroll).y > travel - 8 })
        BarHost.drag(from: BarHost.place(in: bar, along: BarHost.knobMiddle(of: bar)), through: [BarHost.place(in: bar, along: -80)], in: window)
        BarHost.wait("the start of the content", until: { self.offset(scroll).y < 8 })
    }

    func testAClickInTheTrackMovesOnePageTowardTheClick() throws {
        let (hosting, scroll, bar) = try tall(BarTall())
        let window = try XCTUnwrap(hosting.window)
        let page = bar.geometry.container
        bar.mouseEntered(with: BarHost.mouse(.mouseMoved, at: BarHost.place(in: bar, along: 10), in: window))
        let below = BarHost.place(in: bar, along: bar.bounds.height - 20)
        BarHost.click(at: below, in: window)
        BarHost.wait("a page down", until: { self.offset(scroll).y > page * 0.9 })
        XCTAssertEqual(offset(scroll).y, page, accuracy: page * 0.1)
        BarHost.click(at: below, in: window)
        BarHost.wait("a second page down", until: { self.offset(scroll).y > page * 1.9 })
        BarHost.click(at: BarHost.place(in: bar, along: 3), in: window)
        BarHost.wait("a page back", until: { self.offset(scroll).y < page * 1.1 })
        XCTAssertEqual(offset(scroll).y, page, accuracy: page * 0.1)
    }

    func testTheWheelOverTheKnobAndOverTheShownTrackScrollsTheView() throws {
        let (hosting, scroll, bar) = try tall(BarTall())
        let window = try XCTUnwrap(hosting.window)
        let content = bar.convert(NSPoint(x: -300, y: 300), to: nil)
        BarHost.click(at: content, in: window)
        var last = offset(scroll).y
        BarHost.wheel(at: content, dy: -300, in: window)
        BarHost.wait("the wheel over the content (the control)", until: { self.offset(scroll).y > last + 1 })
        last = offset(scroll).y
        BarHost.click(at: content, in: window)
        BarHost.wheel(at: BarHost.place(in: bar, along: BarHost.knobMiddle(of: bar)), dy: -300, in: window)
        BarHost.wait("the wheel over the knob", until: { self.offset(scroll).y > last + 1 })
        last = offset(scroll).y
        bar.mouseEntered(with: BarHost.mouse(.mouseMoved, at: content, in: window))
        BarHost.click(at: content, in: window)
        BarHost.wheel(at: BarHost.place(in: bar, along: bar.bounds.height - 30), dy: -300, in: window)
        BarHost.wait("the wheel over the shown track", until: { self.offset(scroll).y > last + 1 })
    }

    /// The bar says it takes the first click, as the system's bar does, and a drag of the knob works in a window that is not key. The events here do not go through
    /// AppKit's first-click route: with `acceptsFirstMouse` answering false the drag still moves the content (measured 2026-12-06), so the direct assertion is the
    /// one that guards the answer.
    func testTheBarTakesTheFirstMouseAndItsKnobDragsInAWindowThatIsNotKey() throws {
        let (hosting, scroll, bar) = try tall(BarTall())
        let window = try XCTUnwrap(hosting.window)
        XCTAssertFalse(window.isKeyWindow)
        XCTAssertTrue(bar.acceptsFirstMouse(for: nil))
        let middle = BarHost.knobMiddle(of: bar)
        let expected = travel(of: bar, drag: 60)
        BarHost.drag(from: BarHost.place(in: bar, along: middle), through: [BarHost.place(in: bar, along: middle + 60)], in: window)
        BarHost.wait("the drag to move the content", until: { self.offset(scroll).y > expected * 0.9 })
    }

    func testNoBarAnswersAHitWhileNotShownNorWhileTheContentFits() throws {
        let hosting = BarHost.host(BarTall())
        let window = try XCTUnwrap(hosting.window)
        BarHost.wait("the geometry", until: { (BarHost.bar(.vertical, in: hosting)?.geometry.content ?? 0) > 700 })
        let bar = try XCTUnwrap(BarHost.bar(.vertical, in: hosting))
        BarHost.click(at: BarHost.place(in: bar, along: 300, across: 0), in: window)
        let knob = BarHost.place(in: bar, along: bar.geometry.container * 0.1)
        XCTAssertFalse(bar.isShown)
        XCTAssertFalse(BarHost.hit(knob, in: window) is ScrollBarView, "a bar that is not shown answers nothing")
        bar.scrolled()
        BarHost.wait("the bar shown", until: { bar.isShown })
        BarHost.click(at: BarHost.place(in: bar, along: 300, across: 0), in: window)
        XCTAssertTrue(BarHost.hit(knob, in: window) is ScrollBarView, "the bar shown answers on its knob (the control)")

        let fits = BarHost.host(BarTall(rows: 3))
        BarHost.wait("the bar of the short view", until: { BarHost.bar(.vertical, in: fits) != nil && BarHost.bar(.vertical, in: fits)!.geometry.container > 0 })
        let short = try XCTUnwrap(BarHost.bar(.vertical, in: fits))
        short.scrolled()
        short.pointerInView = true
        XCTAssertFalse(short.isShown, "never when the content fits")
        let fitsWindow = try XCTUnwrap(fits.window)
        BarHost.click(at: BarHost.place(in: short, along: 300, across: 0), in: fitsWindow)
        XCTAssertFalse(BarHost.hit(BarHost.place(in: short, along: 20), in: fitsWindow) is ScrollBarView)
    }

    func testTheBarNeverTakesTheContentsWidthWithLegacyScrollBars() throws {
        // The runners' own setting is legacy. On a Mac whose setting is overlay the class's forcing works only while no scroll view was built in the process before
        // it (measured 2026-12-06 on macOS 27.2.1), so a run after other window tests skips here and says why.
        try XCTSkipUnless(NSScroller.preferredScrollerStyle == .legacy, "legacy scrollers are not in force: the process built a scroll view before `AppleShowScrollBars` was forced")
        // The control: the system's own bar takes its width from the content, so that the checks below can fail.
        let plain = BarHost.host(ScrollView { Color.clear.frame(height: 4000) })
        let control = try scrollView(plain)
        BarHost.wait("the control's layout", until: { control.documentView?.frame.height ?? 0 > 700 })
        XCTAssertLessThan(control.contentView.frame.width, control.frame.width - 5, "legacy scrollers are in force: the system bar takes its width")
        for bars in [true, false] {
            let hosting = BarHost.host(BarTall(bars: bars))
            let scroll = try scrollView(hosting)
            BarHost.wait("the content's layout", until: { scroll.documentView?.frame.height ?? 0 > 700 })
            XCTAssertEqual(scroll.contentView.frame.width, scroll.frame.width, accuracy: 0.5, "no system bar takes width from the content (bars: \(bars))")
            if bars, let bar = BarHost.bar(.vertical, in: hosting) {
                bar.scrolled()
                BarHost.wait("the app's bar shown", until: { bar.isShown })
                hosting.layoutSubtreeIfNeeded()
                scroll.layoutSubtreeIfNeeded()
                XCTAssertEqual(scroll.contentView.frame.width, scroll.frame.width, accuracy: 0.5, "nor while the app's bar shows")
            }
        }
    }

    func testAChangedRevealBringsItsRowIntoViewAndTheValueTheViewIsMadeWithMovesNothing() throws {
        let pane = BarPane()
        pane.reveal = ScrollReveal(id: "row 50", anchor: .top, count: 1)
        let hosting = BarHost.host(BarPaneHost(pane: pane))
        let scroll = try scrollView(hosting)
        BarHost.wait("the layout", until: { scroll.documentView?.frame.height ?? 0 > 3000 })
        // The geometry reaching the bar is the view's first report: a reveal applied at appearance would have moved the content before it.
        let bar = try XCTUnwrap(BarHost.bar(.vertical, in: hosting))
        BarHost.wait("the geometry", until: { bar.geometry.content > bar.geometry.container })
        BarHost.rest("the content", of: { self.offset(scroll).y })
        XCTAssertEqual(offset(scroll).y, 0, accuracy: 8, "the reveal the view is made with is not applied")
        pane.reveal = ScrollReveal(id: "row 50", anchor: .top, count: 2)
        BarHost.wait("row 50 in view", until: { abs(self.offset(scroll).y - 2000) < 100 })
        let window = try XCTUnwrap(hosting.window)
        BarHost.wheel(at: NSPoint(x: 100, y: 300), dy: 400, in: window)
        BarHost.wait("a wheel away from row 50", until: { self.offset(scroll).y < 1900 })
        BarHost.rest("the content after the wheel", of: { self.offset(scroll).y })
        let away = offset(scroll).y
        // An equal value notifies no observer, so no event is to be waited for: the content must stay at rest, as it does after a reveal that moves it.
        pane.reveal = ScrollReveal(id: "row 50", anchor: .top, count: 2)
        hosting.layoutSubtreeIfNeeded()
        BarHost.rest("the content after the same value", of: { self.offset(scroll).y })
        XCTAssertEqual(offset(scroll).y, away, accuracy: 8, "the same value again moves nothing")
        pane.reveal = ScrollReveal(id: "row 50", anchor: .top, count: 3)
        BarHost.wait("the same row asked again", until: { abs(self.offset(scroll).y - 2000) < 100 })
    }

    func testTheBarReportsADragAtItsStartAndAClickInTheTrack() throws {
        let pane = BarPane()
        let hosting = BarHost.host(BarPaneHost(pane: pane))
        let bar = try XCTUnwrap(BarHost.showBar(.vertical, in: hosting))
        let window = try XCTUnwrap(hosting.window)
        let middle = BarHost.knobMiddle(of: bar)
        BarHost.send(BarHost.mouse(.leftMouseDown, at: BarHost.place(in: bar, along: middle), in: window), to: window)
        XCTAssertEqual(pane.barMoves, 1, "at the press on the knob, before any move")
        BarHost.send(BarHost.mouse(.leftMouseDragged, at: BarHost.place(in: bar, along: middle + 40), in: window), to: window)
        BarHost.send(BarHost.mouse(.leftMouseDragged, at: BarHost.place(in: bar, along: middle + 80), in: window), to: window)
        BarHost.send(BarHost.mouse(.leftMouseUp, at: BarHost.place(in: bar, along: middle + 80), in: window), to: window)
        XCTAssertEqual(pane.barMoves, 1, "once for the drag")
        bar.mouseEntered(with: BarHost.mouse(.mouseMoved, at: BarHost.place(in: bar, along: 10), in: window))
        BarHost.click(at: BarHost.place(in: bar, along: bar.bounds.height - 20), in: window)
        XCTAssertEqual(pane.barMoves, 2, "a click in the track")
    }

    /// A pane with an end row starts at it, and the end of a drag is that row, which the pane then follows.
    func testAPaneWithAnEndRowStartsAtItAndADragToTheEndReturnsToIt() throws {
        let hosting = BarHost.host(BarTall(end: "end"))
        let scroll = try scrollView(hosting)
        let window = try XCTUnwrap(hosting.window)
        BarHost.wait("the view at the end", until: { scroll.documentView?.frame.height ?? 0 > 3000 && self.offset(scroll).y > (scroll.documentView?.frame.height ?? 0) - scroll.contentView.bounds.height - 8 })
        let measure = try XCTUnwrap(ScrollHost.measure(hosting))
        XCTAssertGreaterThan(measure.drawn, 100, "the view at its end draws rows, it is not blank")
        let bar = try XCTUnwrap(BarHost.showBar(.vertical, in: hosting))
        BarHost.drag(from: BarHost.place(in: bar, along: BarHost.knobMiddle(of: bar)), through: [BarHost.place(in: bar, along: -80)], in: window)
        BarHost.wait("the start", until: { self.offset(scroll).y < 8 })
        BarHost.drag(from: BarHost.place(in: bar, along: BarHost.knobMiddle(of: bar)), through: [BarHost.place(in: bar, along: bar.bounds.height + 80)], in: window)
        BarHost.wait("the end row", until: { self.offset(scroll).y > (scroll.documentView?.frame.height ?? 0) - scroll.contentView.bounds.height - 8 })
    }

    func testAVerticalDragAfterASidewaysScrollKeepsTheHorizontalOffsetAndTheReverse() throws {
        try verticalAndSidewaysDrags(style: [.borderless])
    }

    /// The same under a title bar: the raw offset the geometry reports is 32 less than the point `scrollTo` takes, and carried raw each move climbs by it.
    func testTheTwoAxisDragsKeepTheOtherAxisUnderATopInset() throws {
        try verticalAndSidewaysDrags(style: Self.underTitleBar)
    }

    /// A knob drag that starts where an earlier one left the content moves it by the share the drag covers, with no jump at its first step.
    func testAKnobDragUnderATopInsetStartsWhereTheContentIs() throws {
        let hosting = BarHost.host(BarTall(), style: Self.underTitleBar)
        let scroll = try scrollView(hosting)
        XCTAssertGreaterThan(scroll.contentInsets.top, 0, "the window gives the scroll view an inset: without it this test proves nothing")
        let window = try XCTUnwrap(hosting.window)
        let bar = try XCTUnwrap(BarHost.showBar(.vertical, in: hosting))
        let first = BarHost.knobMiddle(of: bar)
        BarHost.drag(from: BarHost.place(in: bar, along: first), through: [BarHost.place(in: bar, along: first + 100)], in: window)
        BarHost.wait("the first drag", until: { self.offset(scroll).y > 300 })
        BarHost.rest("the content after the first drag", of: { self.offset(scroll).y })
        let rest = offset(scroll).y
        let again = BarHost.knobMiddle(of: bar)
        let expected = rest + travel(of: bar, drag: 3)
        BarHost.drag(from: BarHost.place(in: bar, along: again), through: [BarHost.place(in: bar, along: again + 3)], in: window)
        BarHost.wait("the second drag", until: { self.offset(scroll).y > rest + 5 })
        XCTAssertEqual(offset(scroll).y, expected, accuracy: 12, "a 32 pt jump at the first step would be the inset carried raw")
    }

    private func verticalAndSidewaysDrags(style: NSWindow.StyleMask) throws {
        let hosting = BarHost.host(BarBothWays(), style: style)
        let scroll = try scrollView(hosting)
        if style.contains(.fullSizeContentView) { XCTAssertGreaterThan(scroll.contentInsets.top, 0, "the window gives the scroll view an inset: without it this test proves nothing") }
        let window = try XCTUnwrap(hosting.window)
        let vertical = try XCTUnwrap(BarHost.showBar(.vertical, in: hosting))
        let horizontal = try XCTUnwrap(BarHost.showBar(.horizontal, in: hosting))
        let content = NSPoint(x: 200, y: 300)
        let at = hosting.convert(content, to: nil)
        BarHost.click(at: at, in: window)
        BarHost.wheel(at: at, dx: -400, dy: 0, in: window)
        BarHost.wait("a sideways scroll", until: { self.offset(scroll).x > 50 })
        let sideways = offset(scroll).x
        let middle = BarHost.knobMiddle(of: vertical)
        BarHost.drag(from: BarHost.place(in: vertical, along: middle), through: [BarHost.place(in: vertical, along: middle + 100)], in: window)
        BarHost.wait("the vertical drag", until: { self.offset(scroll).y > 100 })
        XCTAssertEqual(offset(scroll).x, sideways, accuracy: 8, "the horizontal offset is the one the sideways scroll left")
        let down = offset(scroll).y
        let across = BarHost.knobMiddle(of: horizontal)
        BarHost.drag(from: BarHost.place(in: horizontal, along: across), through: [BarHost.place(in: horizontal, along: across + 40)], in: window)
        BarHost.wait("the horizontal drag", until: { self.offset(scroll).x > sideways + 50 })
        XCTAssertEqual(offset(scroll).y, down, accuracy: 8, "the vertical offset stays where the vertical drag left it")
        BarHost.drag(from: BarHost.place(in: horizontal, along: BarHost.knobMiddle(of: horizontal)), through: [BarHost.place(in: horizontal, along: -60)], in: window)
        BarHost.wait("the horizontal start", until: { self.offset(scroll).x < 8 })
        XCTAssertEqual(offset(scroll).y, down, accuracy: 8, "the end of the travel keeps the other axis too")
    }

    /// Rule 5 in a SwiftUI view: the view's own scrolling shows the bar through the scroll phase, with no call to `scrolled()`, and the bar fades after.
    func testAWheelInAnAppScrollViewShowsTheBarAndItFadesAfter() throws {
        let hosting = BarHost.host(BarTall())
        let window = try XCTUnwrap(hosting.window)
        BarHost.wait("the geometry", until: { (BarHost.bar(.vertical, in: hosting)?.geometry.content ?? 0) > 700 })
        let bar = try XCTUnwrap(BarHost.bar(.vertical, in: hosting))
        bar.fadeDelay = .milliseconds(300)
        XCTAssertFalse(bar.isShown)
        let at = hosting.convert(NSPoint(x: 100, y: 300), to: nil)
        BarHost.click(at: at, in: window)
        var seen = false
        for _ in 0..<5 {
            BarHost.wheel(at: at, dy: -60, in: window)
            // Pacing between posted wheel events, so that the bar is sampled while the view scrolls; the result is awaited on its condition below.
            RunLoop.main.run(until: Date().addingTimeInterval(0.01))
            seen = seen || bar.isShown
        }
        BarHost.wait("the bar shown while the view scrolls", timeout: 2, until: { seen || bar.isShown })
        BarHost.wait("the bar faded after", until: { !bar.isShown })
    }

    /// A scroll runs the caller's body and its rows no more than the first layout did: the bar's state is read by the bar's own layer alone (design, 5.7).
    func testAScrollDoesNotRunTheBodyOfTheCallerNorOfItsRows() throws {
        BarCounter.bodies = 0
        BarCounter.rows = 0
        let hosting = BarHost.host(BarCounted())
        let window = try XCTUnwrap(hosting.window)
        let scroll = try scrollView(hosting)
        BarHost.wait("the layout", until: { scroll.documentView?.frame.height ?? 0 > 3000 })
        let bar = try XCTUnwrap(BarHost.bar(.vertical, in: hosting))
        BarHost.wait("the geometry", until: { bar.geometry.content > bar.geometry.container })
        BarHost.rest("the first layout", of: { CGFloat(BarCounter.bodies + BarCounter.rows) })
        let (first, rows) = (BarCounter.bodies, BarCounter.rows)
        XCTAssertGreaterThan(first, 0, "the counter counts: the caller's body ran for the first layout")
        XCTAssertGreaterThan(rows, 0, "and so did the rows'")
        let at = hosting.convert(NSPoint(x: 100, y: 300), to: nil)
        BarHost.click(at: at, in: window)
        var shown = false
        for _ in 0..<8 {
            BarHost.wheel(at: at, dy: -40, in: window)
            // Pacing between posted wheel events, so that the bar is sampled while the view scrolls; the result is awaited on its condition below.
            RunLoop.main.run(until: Date().addingTimeInterval(0.01))
            shown = shown || bar.isShown
        }
        BarHost.wait("the content to scroll", until: { self.offset(scroll).y > 100 })
        BarHost.rest("the content after the wheel", of: { self.offset(scroll).y })
        XCTAssertTrue(shown || bar.isShown, "the bar's state changed while the view scrolled: a read in the caller's body would have run it")
        XCTAssertEqual(BarCounter.bodies, first, "the scroll ran the caller's body again")
        XCTAssertEqual(BarCounter.rows, rows, "the scroll ran the rows' bodies again")
    }

    /// A view that scrolls both ways: the vertical bar stops where the horizontal one starts, so the two knobs never overlap.
    func testTheTwoBarsOfASwiftUIViewThatScrollsBothWaysShareACornerTheVerticalOneLeavesFree() throws {
        let hosting = BarHost.host(BarBothWays())
        let vertical = try XCTUnwrap(BarHost.showBar(.vertical, in: hosting))
        let horizontal = try XCTUnwrap(BarHost.showBar(.horizontal, in: hosting))
        let v = vertical.convert(vertical.bounds, to: nil), h = horizontal.convert(horizontal.bounds, to: nil)
        XCTAssertGreaterThan(h.width, 100, "the horizontal bar has its length")
        XCTAssertGreaterThan(v.height, 100, "the vertical bar has its length")
        // Window coordinates run upward: the vertical bar's bottom is above the horizontal bar's top.
        XCTAssertGreaterThanOrEqual(v.minY, h.maxY - 0.5, "the vertical bar leaves the corner free")
        XCTAssertLessThanOrEqual(h.maxX, v.minX + 0.5, "the horizontal bar leaves it too")
    }

    /// Under a title bar the geometry's container is already less the inset: a drag to the end of the track reaches the content's real end.
    func testADragToTheEndOfTheTrackUnderATopInsetReachesTheRealEnd() throws {
        let hosting = BarHost.host(BarTall(), style: Self.underTitleBar)
        let scroll = try scrollView(hosting)
        XCTAssertGreaterThan(scroll.contentInsets.top, 0, "the window gives the scroll view an inset: without it this test proves nothing")
        let window = try XCTUnwrap(hosting.window)
        let bar = try XCTUnwrap(BarHost.showBar(.vertical, in: hosting))
        BarHost.drag(from: BarHost.place(in: bar, along: BarHost.knobMiddle(of: bar)), through: [BarHost.place(in: bar, along: bar.bounds.height + 80)], in: window)
        BarHost.wait("the real end of the content", until: { self.reachesEnd(scroll) })
    }

    /// The last points of the document are in view: the real end, whatever the document's height has become.
    private func reachesEnd(_ scroll: NSScrollView) -> Bool { scroll.documentVisibleRect.maxY >= (scroll.documentView?.frame.height ?? .infinity) - 8 }

    // MARK: AppKit

    private func appScroll(axes: Axis.Set = .vertical, document: NSSize, size: NSSize = NSSize(width: 400, height: 300), style: NSWindow.StyleMask = [.borderless])
        -> (window: NSWindow, scroll: AppNSScrollView) {
        let scroll = AppNSScrollView(axes: axes)
        scroll.documentView = FlippedDocument(frame: NSRect(origin: .zero, size: document))
        let window = BarHost.window(scroll, size: size, style: style)
        scroll.layoutSubtreeIfNeeded()
        return (window, scroll)
    }

    func testTheAppKitScrollViewShowsNoSystemScrollerAndItsKnobFollowsADrag() throws {
        let (window, scroll) = appScroll(document: NSSize(width: 400, height: 3000))
        XCTAssertFalse(scroll.hasVerticalScroller)
        XCTAssertFalse(scroll.hasHorizontalScroller)
        XCTAssertEqual(scroll.contentView.frame.width, scroll.frame.width, "no system scroller takes width")
        let bar = try XCTUnwrap(BarHost.showBar(.vertical, in: scroll))
        let middle = BarHost.knobMiddle(of: bar)
        let expected = travel(of: bar, drag: 60)
        BarHost.drag(from: BarHost.place(in: bar, along: middle), through: [BarHost.place(in: bar, along: middle + 60)], in: window)
        BarHost.wait("the document to follow the knob", until: { self.offset(scroll).y > expected * 0.9 })
        XCTAssertEqual(offset(scroll).y, expected, accuracy: expected * 0.1)
    }

    func testAClickInTheTrackOfTheAppKitViewMovesOnePage() throws {
        let (window, scroll) = appScroll(document: NSSize(width: 400, height: 3000))
        let bar = try XCTUnwrap(BarHost.showBar(.vertical, in: scroll))
        bar.mouseEntered(with: BarHost.mouse(.mouseMoved, at: BarHost.place(in: bar, along: 10), in: window))
        BarHost.click(at: BarHost.place(in: bar, along: bar.bounds.height - 10), in: window)
        BarHost.wait("a page", until: { self.offset(scroll).y > 270 })
        XCTAssertEqual(offset(scroll).y, 300, accuracy: 30, "a page is the view's height")
    }

    func testTheWheelOverTheKnobOfTheAppKitViewScrollsIt() throws {
        let (window, scroll) = appScroll(document: NSSize(width: 400, height: 3000))
        let bar = try XCTUnwrap(BarHost.showBar(.vertical, in: scroll))
        BarHost.click(at: scroll.convert(NSPoint(x: 100, y: 100), to: nil), in: window)
        BarHost.wheel(at: BarHost.place(in: bar, along: BarHost.knobMiddle(of: bar)), dy: -200, in: window)
        BarHost.wait("the wheel over the knob", until: { self.offset(scroll).y > 1 })
    }

    func testTheOwnersScrollingShowsTheBarAndTheTextSystemsMoveDoesNot() throws {
        let (window, scroll) = appScroll(document: NSSize(width: 400, height: 3000))
        let bar = try XCTUnwrap(BarHost.bar(.vertical, in: scroll))
        bar.fadeDelay = .milliseconds(80)
        BarHost.wait("the geometry", until: { bar.geometry.content > bar.geometry.container })
        scroll.contentView.scroll(to: NSPoint(x: 0, y: 500))
        scroll.reflectScrolledClipView(scroll.contentView)
        BarHost.wait("the bar to read the move", until: { bar.geometry.offset == 500 })
        XCTAssertFalse(bar.isShown, "a move the owner did not make (the text system following the caret) shows no bar")
        BarHost.click(at: scroll.convert(NSPoint(x: 100, y: 100), to: nil), in: window)
        BarHost.wheel(at: scroll.convert(NSPoint(x: 100, y: 100), to: nil), dy: -100, in: window)
        BarHost.wait("the bar shown by the wheel", until: { bar.isShown })
        BarHost.wait("the bar to fade", until: { !bar.isShown })
    }

    /// A class that overrides `scrollWheel` loses AppKit's responsive scrolling (`NSView.h`): the views that adopt the class keep it.
    func testTheAppKitScrollViewKeepsResponsiveScrolling() {
        XCTAssertTrue(AppNSScrollView.isCompatibleWithResponsiveScrolling)
    }

    func testThePointerOverTheAppKitViewShowsItsBarsUntilItLeaves() throws {
        let (window, scroll) = appScroll(document: NSSize(width: 400, height: 3000))
        let bar = try XCTUnwrap(BarHost.bar(.vertical, in: scroll))
        bar.fadeDelay = .milliseconds(80)
        BarHost.wait("the geometry", until: { bar.geometry.content > bar.geometry.container })
        let area = try XCTUnwrap(BarHost.pointerArea(of: scroll))
        scroll.mouseEntered(with: BarHost.pointer(.mouseEntered, area: area, in: window))
        BarHost.wait("the bar shown", until: { bar.isShown })
        BarHost.pastFadeDelay(of: bar)
        XCTAssertTrue(bar.isShown, "the bar stays while the pointer is over the view")
        scroll.mouseExited(with: BarHost.pointer(.mouseExited, area: area, in: window))
        BarHost.wait("the bar to fade", until: { !bar.isShown })
    }

    /// The menu bar panel is used while another app is in front, and a window of the app behind another app's shows its bar under the pointer too: the two pointer
    /// areas answer whatever app is active. No test moves the real pointer over a view of an app that is not active: this reads the areas' options.
    func testTheBarsPointerAreasAnswerWhateverAppIsActive() throws {
        let (_, scroll) = appScroll(document: NSSize(width: 400, height: 3000))
        let bar = try XCTUnwrap(BarHost.bar(.vertical, in: scroll))
        XCTAssertTrue(try XCTUnwrap(BarHost.pointerArea(of: scroll)).options.contains(.activeAlways), "the view's area")
        bar.updateTrackingAreas()
        XCTAssertTrue(try XCTUnwrap(bar.trackingAreas.first).options.contains(.activeAlways), "the strip's area")
    }

    /// A view made under the pointer gets no `mouseEntered`, so `updateTrackingAreas` reads where the pointer is: this is the reading, which takes the point (the window's
    /// `mouseLocationOutsideOfEventStream`, nil with no window). No test places the real pointer: that the area's update calls it is for the hand trial.
    func testAPointOverTheViewIsTheViewsPointerAndNoPointOrOneOutsideIsNot() throws {
        let (window, scroll) = appScroll(document: NSSize(width: 400, height: 3000))
        func inView(_ x: CGFloat, _ y: CGFloat) -> Bool { scroll.isPointerOver(scroll.convert(NSPoint(x: x, y: y), to: nil)) }
        XCTAssertTrue(inView(100, 100), "a point inside the view")
        XCTAssertTrue(inView(scroll.bounds.maxX - 1, 1), "the corner of the view, under its bar")
        XCTAssertFalse(inView(-1, 100), "left of the view")
        XCTAssertFalse(inView(scroll.bounds.maxX + 1, 100), "right of the view")
        XCTAssertFalse(inView(100, scroll.bounds.maxY + 1), "below the view")
        XCTAssertFalse(scroll.isPointerOver(nil), "a view with no window has no pointer")
        XCTAssertNotNil(window.contentView)
    }

    func testAViewThatScrollsBothWaysHasABarForEachAxisAndMagnificationKeepsTheLengthsInDocumentCoordinates() throws {
        let (window, scroll) = appScroll(axes: [.horizontal, .vertical], document: NSSize(width: 1600, height: 3000))
        scroll.allowsMagnification = true
        let vertical = try XCTUnwrap(BarHost.showBar(.vertical, in: scroll))
        let horizontal = try XCTUnwrap(BarHost.showBar(.horizontal, in: scroll))
        XCTAssertEqual(vertical.geometry.container, 300, accuracy: 1)
        XCTAssertEqual(horizontal.geometry.content, 1600, accuracy: 1)
        scroll.magnification = 2
        BarHost.wait("the lengths under magnification", until: { abs(vertical.geometry.container - 150) < 1 })
        XCTAssertEqual(vertical.geometry.content, 3000, accuracy: 1, "the document's frame does not change with the magnification")
        XCTAssertEqual(horizontal.geometry.container, 200, accuracy: 1)
        scroll.magnification = 1
        BarHost.wait("the lengths back", until: { abs(vertical.geometry.container - 300) < 1 })
        let middle = BarHost.knobMiddle(of: horizontal)
        BarHost.drag(from: BarHost.place(in: horizontal, along: middle), through: [BarHost.place(in: horizontal, along: middle + 40)], in: window)
        BarHost.wait("the sideways drag", until: { self.offset(scroll).x > 50 })
        let x = offset(scroll).x
        let down = BarHost.knobMiddle(of: vertical)
        BarHost.drag(from: BarHost.place(in: vertical, along: down), through: [BarHost.place(in: vertical, along: down + 40)], in: window)
        BarHost.wait("the vertical drag", until: { self.offset(scroll).y > 50 })
        XCTAssertEqual(offset(scroll).x, x, accuracy: 8, "the other axis stays")
        XCTAssertTrue(scroll.isFlipped, "the corner assertion below reads the frames in a flipped scroll view")
        XCTAssertLessThanOrEqual(vertical.frame.maxY, horizontal.frame.minY + 0.5, "the two bars share a corner, which the vertical one leaves free")
    }

    /// A move the owner did not make is the text system's, so the view's own pointer area is the one that counts: an enter or exit of a subview's area goes up
    /// the responder chain to the scroll view, and the pointer is still over it.
    func testAPointerEventOfASubviewsAreaDoesNotChangeWhereThePointerIs() throws {
        let scroll = AppNSScrollView(axes: .vertical)
        let document = TrackedDocument(frame: NSRect(x: 0, y: 0, width: 400, height: 3000))
        scroll.documentView = document
        let window = BarHost.window(scroll, size: NSSize(width: 400, height: 300))
        scroll.layoutSubtreeIfNeeded()
        let bar = try XCTUnwrap(BarHost.bar(.vertical, in: scroll))
        bar.fadeDelay = .milliseconds(50)
        BarHost.wait("the geometry", until: { bar.geometry.content > bar.geometry.container })
        let own = try XCTUnwrap(BarHost.pointerArea(of: scroll))
        let inner = try XCTUnwrap(document.trackingAreas.first)
        XCTAssertFalse(own === inner)
        document.mouseEntered(with: BarHost.pointer(.mouseEntered, area: inner, in: window))
        XCTAssertFalse(bar.isShown, "the enter of the document's area is not the pointer entering the scroll view")
        scroll.mouseEntered(with: BarHost.pointer(.mouseEntered, area: own, in: window))
        BarHost.wait("the bar shown", until: { bar.isShown })
        document.mouseExited(with: BarHost.pointer(.mouseExited, area: inner, in: window))
        BarHost.pastFadeDelay(of: bar)
        XCTAssertTrue(bar.isShown, "the pointer is still over the scroll view: the exit of the document's area does not hide the bar")
        scroll.mouseExited(with: BarHost.pointer(.mouseExited, area: own, in: window))
        BarHost.wait("the bar to fade", until: { !bar.isShown })
    }

    /// An end of the travel is the end of the document as it is when the pointer gets there: a document that grows during the drag (TextKit 2 estimates) is
    /// reached at its new end.
    func testADragToTheEndReachesTheEndOfADocumentThatGrewDuringIt() throws {
        let (window, scroll) = appScroll(document: NSSize(width: 400, height: 3000))
        let bar = try XCTUnwrap(BarHost.showBar(.vertical, in: scroll))
        let document = try XCTUnwrap(scroll.documentView)
        BarHost.send(BarHost.mouse(.leftMouseDown, at: BarHost.place(in: bar, along: BarHost.knobMiddle(of: bar)), in: window), to: window)
        document.setFrameSize(NSSize(width: 400, height: 6000))
        BarHost.wait("the bar to read the new height", until: { bar.geometry.content == 6000 })
        let end = BarHost.place(in: bar, along: bar.bounds.height + 80)
        BarHost.send(BarHost.mouse(.leftMouseDragged, at: end, in: window), to: window)
        BarHost.send(BarHost.mouse(.leftMouseUp, at: end, in: window), to: window)
        BarHost.wait("the new end of the document", until: { scroll.documentVisibleRect.maxY >= 6000 - 8 })
    }

    /// With no document the bars have no geometry, so none is shown or answers a hit; a document set after works as the first did.
    func testAScrollViewWithNoDocumentHasNoBarToShowAndAnotherDocumentWorks() throws {
        let (window, scroll) = appScroll(document: NSSize(width: 400, height: 3000))
        let bar = try XCTUnwrap(BarHost.showBar(.vertical, in: scroll))
        let knob = BarHost.place(in: bar, along: BarHost.knobMiddle(of: bar))
        BarHost.click(at: scroll.convert(NSPoint(x: 100, y: 100), to: nil), in: window)
        XCTAssertTrue(BarHost.hit(knob, in: window) is ScrollBarView, "the bar shown answers on its knob (the control)")
        scroll.documentView = nil
        BarHost.wait("the bar to lose its geometry", until: { bar.geometry == ScrollBarView.Geometry() })
        XCTAssertFalse(bar.isShown, "no document, no knob")
        XCTAssertFalse(BarHost.hit(knob, in: window) is ScrollBarView, "a bar with no knob answers nothing")
        let other = FlippedDocument(frame: NSRect(x: 0, y: 0, width: 400, height: 2000))
        scroll.documentView = other
        BarHost.wait("the new document's geometry", until: { bar.geometry.content == 2000 && bar.geometry.container > 0 })
        other.setFrameSize(NSSize(width: 400, height: 2400))
        BarHost.wait("the new document followed", until: { bar.geometry.content == 2400 })
    }

    /// The same under a title bar: the clip view's length is already less the inset, and a drag to the end of the track reaches the document's last points.
    func testADragToTheEndOfTheTrackUnderATopInsetReachesTheEndOfTheAppKitDocument() throws {
        let (window, scroll) = appScroll(document: NSSize(width: 400, height: 3000), size: NSSize(width: 400, height: 600), style: Self.underTitleBar)
        XCTAssertGreaterThan(scroll.contentInsets.top, 0, "the window gives the scroll view an inset: without it this test proves nothing")
        let bar = try XCTUnwrap(BarHost.showBar(.vertical, in: scroll))
        BarHost.drag(from: BarHost.place(in: bar, along: BarHost.knobMiddle(of: bar)), through: [BarHost.place(in: bar, along: bar.bounds.height + 80)], in: window)
        BarHost.wait("the real end of the document", until: { self.reachesEnd(scroll) })
    }

    func testNoBarOfTheAppKitViewAnswersWhileTheContentFits() throws {
        let (window, scroll) = appScroll(document: NSSize(width: 400, height: 200))
        let bar = try XCTUnwrap(BarHost.bar(.vertical, in: scroll))
        BarHost.wait("the geometry", until: { bar.geometry.container > 0 })
        bar.scrolled()
        bar.pointerInView = true
        XCTAssertFalse(bar.isShown)
        BarHost.click(at: BarHost.place(in: bar, along: 100, across: 0), in: window)
        XCTAssertFalse(BarHost.hit(BarHost.place(in: bar, along: 20), in: window) is ScrollBarView)
    }
}

/// The bar alone: what it draws, when it is shown, what it answers to a hit.
@MainActor
final class ScrollBarViewTests: XCTestCase {
    private var parent: NSView?

    override func setUp() { BarHost.forgetTheWheel() }

    private func bar(_ axis: Axis = .vertical, offset: CGFloat = 0, content: CGFloat = 2000, container: CGFloat = 500) -> (ScrollBarView, NSView) {
        let bar = ScrollBarView(axis: axis)
        let parent = FlippedDocument(frame: NSRect(x: 0, y: 0, width: 600, height: 600))
        self.parent = parent
        parent.addSubview(bar)
        bar.frame = axis == .vertical ? NSRect(x: 588, y: 0, width: 12, height: container) : NSRect(x: 0, y: 588, width: container, height: 12)
        bar.geometry = ScrollBarView.Geometry(offset: offset, content: content, container: container)
        return (bar, parent)
    }

    /// The alpha of the bar's pixel at a place of its own, drawn in the given appearance.
    private func alpha(_ bar: ScrollBarView, _ appearance: NSAppearance.Name, x: Int, y: Int) throws -> CGFloat {
        bar.appearance = NSAppearance(named: appearance)
        bar.alphaValue = 1
        let rep = try XCTUnwrap(bar.bitmapImageRepForCachingDisplay(in: bar.bounds))
        bar.cacheDisplay(in: bar.bounds, to: rep)
        return try XCTUnwrap(rep.colorAt(x: x * rep.pixelsWide / Int(bar.bounds.width), y: y * rep.pixelsHigh / Int(bar.bounds.height))).alphaComponent
    }

    func testTheBarIsHiddenFromAccessibilityAndTakesTheFirstClick() {
        let (bar, _) = bar()
        XCTAssertTrue(bar.isAccessibilityHidden())
        XCTAssertFalse(bar.isAccessibilityElement())
        XCTAssertTrue(bar.acceptsFirstMouse(for: nil))
    }

    func testTheKnobAndTheTrackAreDrawnInTheTokensOfBothAppearances() throws {
        let (bar, _) = bar()
        bar.scrolled()
        // At rest: a 6 pt knob 2 pt from the edge, the first 125 pt of the track, and nothing else.
        for (name, knob) in [(NSAppearance.Name.aqua, 0.4), (.darkAqua, 0.35)] {
            XCTAssertEqual(try alpha(bar, name, x: 7, y: 60), knob, accuracy: 0.03, "the knob at rest (\(name.rawValue))")
            XCTAssertEqual(try alpha(bar, name, x: 7, y: 300), 0, accuracy: 0.001, "no track at rest (\(name.rawValue))")
            XCTAssertEqual(try alpha(bar, name, x: 1, y: 60), 0, accuracy: 0.001, "the knob is 6 pt wide at rest (\(name.rawValue))")
        }
        bar.mouseEntered(with: NSEvent.mouseEvent(with: .mouseMoved, location: .zero, modifierFlags: [], timestamp: 0, windowNumber: 0, context: nil, eventNumber: 0, clickCount: 0, pressure: 0)!)
        for (name, knob, track) in [(NSAppearance.Name.aqua, 0.65, 0.1), (.darkAqua, 0.6, 0.08)] {
            // The knob is drawn over the track: its alpha and the track's compose.
            let over = 1 - (1 - knob) * (1 - track)
            XCTAssertEqual(try alpha(bar, name, x: 7, y: 60), over, accuracy: 0.03, "the knob over the strip (\(name.rawValue))")
            XCTAssertEqual(try alpha(bar, name, x: 7, y: 300), track, accuracy: 0.03, "the track over the strip (\(name.rawValue))")
            XCTAssertEqual(try alpha(bar, name, x: 1, y: 60), over, accuracy: 0.03, "the knob is 9 pt wide over the strip (\(name.rawValue))")
            XCTAssertEqual(try alpha(bar, name, x: 0, y: 60), track, accuracy: 0.03, "and not wider (\(name.rawValue))")
        }
    }

    func testItIsShownWhileThePointerIsOverTheViewWhileItScrollsAndWhileADragIsHeldAndFadesAfter() throws {
        let (bar, _) = bar()
        bar.fadeDelay = .milliseconds(60)
        XCTAssertFalse(bar.isShown)
        bar.pointerInView = true
        XCTAssertTrue(bar.isShown)
        bar.scrolling = true
        bar.pointerInView = false
        BarHost.pastFadeDelay(of: bar)
        XCTAssertTrue(bar.isShown, "scrolling keeps it")
        bar.scrolling = false
        XCTAssertTrue(bar.isShown, "it stays through the fade's delay")
        BarHost.wait("the fade", until: { !bar.isShown })
        bar.scrolled()
        XCTAssertTrue(bar.isShown)
        BarHost.wait("the fade after a scroll", until: { !bar.isShown })
    }

    func testItIsNeverShownWhileTheContentFitsAndAGeometryThatFitsEndsADrag() throws {
        let (bar, _) = bar(content: 400, container: 500)
        bar.pointerInView = true
        bar.scrolled()
        XCTAssertFalse(bar.isShown)
        XCTAssertNil(bar.hitTest(NSPoint(x: 594, y: 20)))
        bar.geometry = ScrollBarView.Geometry(offset: 0, content: 2000, container: 500)
        XCTAssertTrue(bar.isShown, "the pointer is still over the view")
        XCTAssertNotNil(bar.hitTest(NSPoint(x: 594, y: 20)))
        bar.geometry = ScrollBarView.Geometry(offset: 0, content: 400, container: 500)
        XCTAssertFalse(bar.isShown)
        XCTAssertNil(bar.hitTest(NSPoint(x: 594, y: 20)))
    }

    /// The hit test answers on the drawn knob alone at rest and on the whole strip while the track is drawn: content next to them keeps its clicks.
    func testItAnswersOnlyOnWhatItDraws() throws {
        let (bar, parent) = bar()
        bar.scrolled()
        func hit(_ x: CGFloat, _ y: CGFloat) -> Bool { bar.hitTest(NSPoint(x: 588 + x, y: y)) === bar }
        XCTAssertTrue(hit(7, 60), "on the knob")
        XCTAssertFalse(hit(7, 300), "no track is drawn at rest")
        XCTAssertFalse(hit(1, 60), "beside the knob")
        XCTAssertFalse(bar.hitTest(NSPoint(x: 300, y: 60)) === bar, "outside the strip")
        bar.mouseEntered(with: NSEvent.mouseEvent(with: .mouseMoved, location: .zero, modifierFlags: [], timestamp: 0, windowNumber: 0, context: nil, eventNumber: 0, clickCount: 0, pressure: 0)!)
        XCTAssertTrue(hit(7, 300), "the track is drawn over the strip")
        XCTAssertTrue(hit(1, 300))
        XCTAssertFalse(hit(7, 560), "below the view's own length")
        _ = parent
    }
}
