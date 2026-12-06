// What the scroll bar's window tests share: scrolling views to host, an offscreen window, and real events through the application's queue.
import AppKit
import SwiftUI
import XCTest
@testable import Screens

/// A tall vertical `AppScrollView`: `rows` rows of 40 pt, an end row when `end` is given, and what a pane passes in.
struct BarTall: View {
    var rows = 100
    var end: String?
    var reveal: ScrollReveal?
    var bars = true
    var onBarMove: (() -> Void)?

    var body: some View {
        AppScrollView(.vertical, bars: bars, end: end, reveal: reveal, onBarMove: onBarMove) {
            LazyVStack(spacing: 0) {
                ForEach(0..<rows, id: \.self) { i in
                    Text(verbatim: "row \(i)").frame(maxWidth: .infinity, minHeight: 40, maxHeight: 40, alignment: .leading).id("row \(i)")
                }
                if let end { Color.clear.frame(height: 1).id(end) }
            }
            .scrollTargetLayout()
        }
    }
}

/// A view that scrolls both ways: 100 rows of 40 pt, each 2,400 pt wide.
struct BarBothWays: View {
    var body: some View {
        AppScrollView([.horizontal, .vertical]) {
            VStack(alignment: .leading, spacing: 0) {
                ForEach(0..<100, id: \.self) { i in Text(verbatim: "wide row \(i)").frame(width: 2400, height: 40, alignment: .leading) }
            }
        }
    }
}

/// What a test changes while a `BarTall` is hosted: the row a pane asks for, and how many times the bar reported an interaction.
@Observable @MainActor final class BarPane {
    var reveal: ScrollReveal?
    var barMoves = 0
}

struct BarPaneHost: View {
    let pane: BarPane
    var body: some View { BarTall(reveal: pane.reveal, onBarMove: { pane.barMoves += 1 }) }
}

/// A document taller than its scroll view, in the coordinates an `NSTextView` has.
final class FlippedDocument: NSView {
    override var isFlipped: Bool { true }
}

/// A document with a tracking area of its own, whose owner is itself: the enter and exit events of any `NSView` that adds one and does not override them go up
/// the responder chain to the scroll view.
final class TrackedDocument: NSView {
    override var isFlipped: Bool { true }

    override init(frame: NSRect) {
        super.init(frame: frame)
        addTrackingArea(NSTrackingArea(rect: NSRect(x: 0, y: 0, width: 50, height: 50), options: [.mouseEnteredAndExited, .activeAlways], owner: self))
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError("TrackedDocument is made in code") }
}

/// How many times the body of `BarCounted`, a caller of `AppScrollView`, and the bodies of its rows ran.
@MainActor
enum BarCounter {
    static var bodies = 0
    static var rows = 0
}

/// A row that counts its own body.
struct BarCountedRow: View {
    let index: Int

    var body: some View {
        let _ = BarCounter.rows += 1
        Text(verbatim: "row \(index)").frame(maxWidth: .infinity, minHeight: 40, maxHeight: 40, alignment: .leading)
    }
}

/// A caller of `AppScrollView` that counts its own body and its rows' (all built at once, so that a row's body runs again only if something re-evaluates the
/// content): a scroll must run neither (design, 5.7).
struct BarCounted: View {
    var body: some View {
        let _ = BarCounter.bodies += 1
        AppScrollView {
            VStack(spacing: 0) {
                ForEach(0..<100, id: \.self) { i in BarCountedRow(index: i) }
            }
        }
    }
}

/// A flag a task sets, for a test that waits on it.
@MainActor
final class BarFlag {
    var raised = false
}

@MainActor
enum BarHost {
    static let size = NSSize(width: 600, height: 700)

    /// A borderless window on the side of the main screen the real pointer is not on, so that the real pointer never counts as the owner's hover.
    static func window(_ view: NSView, size: NSSize = size, style: NSWindow.StyleMask = [.borderless]) -> NSWindow {
        _ = NSApplication.shared
        NSApplication.shared.setActivationPolicy(.accessory)
        NSApplication.shared.finishLaunching()
        let screen = NSScreen.screens.first?.frame ?? .zero
        let x = NSEvent.mouseLocation.x < size.width + 40 ? screen.maxX - size.width : screen.minX
        let window = NSWindow(contentRect: NSRect(origin: NSPoint(x: x, y: screen.minY + 40), size: size), styleMask: style, backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.ignoresMouseEvents = true
        window.contentView = view
        view.frame = NSRect(origin: .zero, size: size)
        window.orderFront(nil)
        return window
    }

    static func host<V: View>(_ root: V, size: NSSize = size, style: NSWindow.StyleMask = [.borderless]) -> NSHostingView<V> {
        let hosting = NSHostingView(rootView: root)
        _ = window(hosting, size: size, style: style)
        hosting.layoutSubtreeIfNeeded()
        return hosting
    }

    static func bars(in view: NSView) -> [ScrollBarView] {
        (view as? ScrollBarView).map { [$0] } ?? view.subviews.flatMap { bars(in: $0) }
    }

    static func bar(_ axis: Axis, in view: NSView) -> ScrollBarView? { bars(in: view).first { $0.axis == axis } }

    /// Turns the run loop until `condition` holds, for at most `timeout` seconds.
    @discardableResult
    static func wait(_ what: String, timeout: TimeInterval = 5, file: StaticString = #filePath, line: UInt = #line, until condition: () -> Bool) -> Bool {
        let end = Date().addingTimeInterval(timeout)
        while !condition() {
            if Date() > end {
                XCTFail("timed out waiting for \(what)", file: file, line: line)
                return false
            }
            RunLoop.main.run(until: Date().addingTimeInterval(0.01))
        }
        return true
    }

    /// Turns the run loop until `value` holds across `turns` turns in a row (the content is at rest), for at most `timeout` seconds.
    static func rest(_ what: String, timeout: TimeInterval = 5, turns: Int = 5, file: StaticString = #filePath, line: UInt = #line, of value: () -> CGFloat) {
        var last = value(), steady = 0
        let end = Date().addingTimeInterval(timeout)
        while steady < turns {
            guard Date() < end else { return XCTFail("timed out waiting for \(what) to rest", file: file, line: line) }
            RunLoop.main.run(until: Date().addingTimeInterval(0.01))
            let now = value()
            steady = now == last ? steady + 1 : 0
            last = now
        }
    }

    /// Turns the run loop until the fade the bar may have scheduled would have run: a task sleeping the same delay, started after it, resumes after it. For a test
    /// that the bar stays shown, where the only event that could hide it is that timer.
    static func pastFadeDelay(of bar: ScrollBarView, file: StaticString = #filePath, line: UInt = #line) {
        let flag = BarFlag()
        let delay = bar.fadeDelay
        Task { @MainActor in
            try? await Task.sleep(for: delay)
            flag.raised = true
        }
        wait("the bar's fade delay to pass", file: file, line: line, until: { flag.raised })
    }

    /// The bar has its geometry from a tall scroll view and is shown, as it is while the view scrolls.
    static func showBar(_ axis: Axis, in view: NSView, file: StaticString = #filePath, line: UInt = #line) -> ScrollBarView? {
        guard wait("the \(axis) bar and its geometry", file: file, line: line, until: { (bar(axis, in: view)?.geometry.content ?? 0) > (bar(axis, in: view)?.geometry.container ?? 0) }),
              let bar = bar(axis, in: view) else { return nil }
        bar.scrolled()
        return wait("the \(axis) bar shown", file: file, line: line, until: { bar.isShown }) ? bar : nil
    }

    // MARK: Events through the application's queue

    static func mouse(_ type: NSEvent.EventType, at point: NSPoint, in window: NSWindow) -> NSEvent {
        NSEvent.mouseEvent(with: type, location: point, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
                           context: nil, eventNumber: 0, clickCount: 1, pressure: 1)!
    }

    /// The enter or exit of the tracking area `area`, as AppKit sends it: `event.trackingArea` is the area. An event made here finds its area by the tracking
    /// number, which is the area's address (measured on macOS 27.2.1, 2026-12-06: with a number of 1 or 0 and the area as `userData`, `trackingArea` is nil); the
    /// assertion fails where a release reads it otherwise.
    static func pointer(_ type: NSEvent.EventType, area: NSTrackingArea, in window: NSWindow, file: StaticString = #filePath, line: UInt = #line) -> NSEvent {
        let number = Int(bitPattern: Unmanaged.passUnretained(area).toOpaque())
        let event = NSEvent.enterExitEvent(with: type, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
                                           context: nil, eventNumber: 0, trackingNumber: number, userData: nil)!
        XCTAssertTrue(event.trackingArea === area, "the event carries the area it was made for", file: file, line: line)
        logEvent("pointer", event, in: window)
        return event
    }

    /// The tracking area an `AppNSScrollView` keeps for the pointer over itself. AppKit makes it when it next updates the tracking areas, which an offscreen window
    /// may not have done yet.
    static func pointerArea(of scroll: AppNSScrollView) -> NSTrackingArea? {
        if scroll.trackingAreas.isEmpty {
            ScrollProbe.log("probe scroll updateTrackingAreas by hand")
            scroll.updateTrackingAreas()
        }
        return scroll.trackingAreas.first { $0.owner === scroll }
    }

    /// The event comes out of the application's queue, so `NSApp.currentEvent` is the event the window is handed: a hit test reads it. `window.sendEvent` alone
    /// leaves it at the event before (measured 2026-12-06, `probe-bar-hittest.swift`).
    static func send(_ event: NSEvent, to window: NSWindow) {
        NSApp.postEvent(event, atStart: true)
        guard let next = NSApp.nextEvent(matching: .any, until: Date().addingTimeInterval(1), inMode: .default, dequeue: true) else { return XCTFail("the event did not come out of the queue") }
        logEvent("send", next, in: window)
        window.sendEvent(next)
    }

    /// PROBE (#397, never merged): one line for an event the helpers hand to a window, with the state of the window and of the application that decides whether the
    /// event reaches a view; before a mouse-down or a scroll wheel event, the class of the view the window's own hit test gives for its place. Written only where `PARDNER_SCROLL_GRID` is set.
    static func logEvent(_ how: String, _ event: NSEvent, in window: NSWindow) {
        ScrollProbe.log({
            let at = event.locationInWindow
            var line = "probe event how=\(how) type=\(event.type.rawValue) at=\(at) style=\(window.styleMask.rawValue) key=\(window.isKeyWindow) visible=\(window.isVisible) onScreen=\(window.screen != nil) appActive=\(NSApp.isActive)"
            if event.type == .leftMouseDown || event.type == .scrollWheel { line += " hit=\(hit(at, in: window).map { String(describing: type(of: $0)) } ?? "nil")" }
            return line
        }())
    }

    /// A scroll wheel event that an earlier test took out of the queue stays `NSApp.currentEvent` until another comes: the bar's hit test reads it and answers
    /// nothing for a wheel, so a test that hit-tests a bar with no event of its own starts from a current event that is none.
    static func forgetTheWheel() {
        _ = NSApplication.shared
        NSApp.postEvent(NSEvent.mouseEvent(with: .mouseMoved, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: 0, context: nil,
                                           eventNumber: 0, clickCount: 0, pressure: 0)!, atStart: true)
        _ = NSApp.nextEvent(matching: .any, until: Date().addingTimeInterval(1), inMode: .default, dequeue: true)
    }

    /// A press, `moves` and a release, each point in the window's coordinates.
    static func drag(from start: NSPoint, through moves: [NSPoint], in window: NSWindow) {
        send(mouse(.leftMouseDown, at: start, in: window), to: window)
        for point in moves {
            send(mouse(.leftMouseDragged, at: point, in: window), to: window)
            RunLoop.main.run(until: Date().addingTimeInterval(0.02))
        }
        send(mouse(.leftMouseUp, at: moves.last ?? start, in: window), to: window)
    }

    static func click(at point: NSPoint, in window: NSWindow) { drag(from: point, through: [], in: window) }

    /// A scroll wheel event whose place in the window is `point`: a window-less event reports the place it was posted at as its place in the window.
    static func wheel(at point: NSPoint, dx: Int32 = 0, dy: Int32, in window: NSWindow) {
        let cg = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 2, wheel1: dy, wheel2: dx, wheel3: 0)!
        cg.location = CGPoint(x: point.x, y: (NSScreen.screens.first?.frame.height ?? 0) - point.y)
        cg.setIntegerValueField(.mouseEventWindowUnderMousePointer, value: Int64(window.windowNumber))
        cg.setIntegerValueField(.mouseEventWindowUnderMousePointerThatCanHandleThisEvent, value: Int64(window.windowNumber))
        let event = NSEvent(cgEvent: cg)!
        XCTAssertEqual(event.locationInWindow.x, point.x, accuracy: 1, "the wheel event is where the test put it")
        XCTAssertEqual(event.locationInWindow.y, point.y, accuracy: 1)
        send(event, to: window)
    }

    /// The view a click at `point` (window coordinates) would reach, by the window's own hit test; the content view's `hitTest` takes its superview's coordinates.
    static func hit(_ point: NSPoint, in window: NSWindow) -> NSView? {
        guard let content = window.contentView, let frame = content.superview else { return nil }
        return content.hitTest(frame.convert(point, from: nil))
    }

    /// The window coordinates of a place in `bar`: `along` its length from its start, `across` its width from its leading side.
    static func place(in bar: ScrollBarView, along: CGFloat, across: CGFloat? = nil) -> NSPoint {
        let across = across ?? ScrollBarView.strip - 5
        return bar.convert(bar.axis == .vertical ? NSPoint(x: across, y: along) : NSPoint(x: along, y: across), to: nil)
    }

    /// The middle of the knob the bar's geometry asks for, along the bar.
    static func knobMiddle(of bar: ScrollBarView) -> CGFloat {
        let along = bar.axis == .vertical ? bar.bounds.height : bar.bounds.width
        let g = bar.geometry
        guard let knob = ScrollKnob(offset: g.offset, content: g.content, container: g.container, track: along) else { return 0 }
        return knob.start + knob.length / 2
    }
}
