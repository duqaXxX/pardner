// The app's scroll bar: an AppKit view that draws the knob and the track for one axis and takes the mouse itself. It knows nothing of what it scrolls: its owner
// gives it a geometry, says when the pointer is over the scrolling view or the view scrolls, and takes the move it asks for. One class serves a SwiftUI scroll
// view (`AppScrollView`) and an AppKit one (`AppNSScrollView`).
import AppKit
import DesignSystem
import SwiftUI

final class ScrollBarView: NSView {
    /// The bar's width (its height, for a horizontal one): the knob is 6 pt wide at rest, 2 pt from the edge, and 9 pt with the track while the pointer is over this strip.
    static let strip: CGFloat = 12

    struct Geometry: Equatable {
        var offset: CGFloat = 0, content: CGFloat = 0, container: CGFloat = 0
    }

    let axis: Axis
    var geometry = Geometry() {
        didSet {
            guard geometry != oldValue else { return }
            if knob == nil { grab = nil }
            refresh()
        }
    }
    var pointerInView = false { didSet { if pointerInView != oldValue { settle() } } }
    var scrolling = false { didSet { if scrolling != oldValue { settle() } } }
    /// The move a drag or a click asks for, with the travel it was judged on.
    var onMove: ((ScrollMove, CGFloat) -> Void)?
    /// A press on the knob or a click in the track: the owner's interaction, as a wheel is.
    var onGrab: (() -> Void)?
    var fadeDelay = Duration.seconds(0.6)

    private var overStrip = false { didSet { if overStrip != oldValue { settle() } } }
    private var grab: ScrollGrab?
    private var grabbedStart: CGFloat = 0
    private var held = false
    private var shownAlpha: CGFloat = 0
    private var fade: Task<Void, Never>?

    init(axis: Axis) {
        self.axis = axis
        super.init(frame: .zero)
        alphaValue = 0
        setAccessibilityElement(false)
        setAccessibilityHidden(true)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError("ScrollBarView is made in code") }

    override var isFlipped: Bool { true }
    override var mouseDownCanMoveWindow: Bool { false }
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    /// Shown while the pointer is over the scrolling view or the strip, while it scrolls, while a drag is held, and 0.6 s after the last of them; never while the
    /// content fits.
    var isShown: Bool { held && knob != nil }

    /// A scroll the owner made, for a view that reports no phase: the bar is shown and fades after the delay.
    func scrolled() {
        held = true
        settle()
    }

    // MARK: Place

    private var track: CGFloat { axis == .vertical ? bounds.height : bounds.width }
    private var wide: Bool { overStrip || grab != nil }
    private var knob: ScrollKnob? { ScrollKnob(offset: geometry.offset, content: geometry.content, container: geometry.container, track: track) }
    /// The knob as drawn: under the pointer while a drag is held.
    private var drawnKnob: ScrollKnob? {
        guard let knob else { return nil }
        return grab.map { ScrollKnob(length: $0.knob.length, start: grabbedStart) } ?? knob
    }

    private func knobRect(_ knob: ScrollKnob) -> NSRect {
        let thickness: CGFloat = wide ? 9 : 6, across = ScrollBarView.strip - 2 - thickness
        return axis == .vertical ? NSRect(x: across, y: knob.start, width: thickness, height: knob.length) : NSRect(x: knob.start, y: across, width: knob.length, height: thickness)
    }

    private func along(_ point: NSPoint) -> CGFloat { axis == .vertical ? point.y : point.x }

    // MARK: State

    private func settle() {
        fade?.cancel()
        fade = nil
        if pointerInView || scrolling || overStrip || grab != nil {
            held = true
        } else if held {
            fade = Task { [delay = fadeDelay] in
                try? await Task.sleep(for: delay)
                guard !Task.isCancelled else { return }
                held = false
                refresh()
            }
        }
        refresh()
    }

    private func refresh() {
        needsDisplay = true
        let target: CGFloat = isShown ? 1 : 0
        guard target != shownAlpha else { return }
        shownAlpha = target
        NSAnimationContext.runAnimationGroup { context in
            context.duration = 0.2
            animator().alphaValue = target
        }
    }

    // MARK: Drawing

    override func draw(_ dirtyRect: NSRect) {
        guard let knob = drawnKnob else { return }
        if wide {
            NSColor(PardnerColor.scrollbarTrack).setFill()
            bounds.fill()
        }
        NSColor(wide ? PardnerColor.scrollbarKnobHover : PardnerColor.scrollbarKnob).setFill()
        let rect = knobRect(knob), radius = (wide ? 9 : 6) / 2.0
        NSBezierPath(roundedRect: rect, xRadius: radius, yRadius: radius).fill()
    }

    // MARK: Mouse

    /// Answers only on the drawn knob and track, so that the content under the strip keeps its clicks; nothing while it is not shown, and nothing for a scroll wheel
    /// event, so that the wheel over the knob or the track still scrolls the view behind.
    override func hitTest(_ point: NSPoint) -> NSView? {
        let hit = probedHitTest(point)
        ScrollProbe.log(probeHitLine(point, hit: hit))
        return hit
    }

    private func probedHitTest(_ point: NSPoint) -> NSView? {
        guard isShown, NSApplication.shared.currentEvent?.type != .scrollWheel, let knob = drawnKnob else { return nil }
        let local = convert(point, from: superview)
        guard bounds.contains(local) else { return nil }
        return wide || knobRect(knob).contains(local) ? self : nil
    }

    /// PROBE (#397, never merged): the line of the log for a hit test, with the guard that refused it read again from the state the guards read, the point in the bar's
    /// own coordinates, the bar's geometry and the knob's rect as the hit test uses it.
    private func probeHitLine(_ point: NSPoint, hit: NSView?) -> String {
        let event = NSApplication.shared.currentEvent?.type
        let local = convert(point, from: superview)
        let rect = drawnKnob.map { "\(knobRect($0))" } ?? "nil"
        var line = "probe bar hitTest axis=\(axis) point=\(point) local=\(local) bounds=\(bounds) frame=\(frame) knobRect=\(rect) alpha=\(alphaValue) hidden=\(isHidden) window=\(window == nil ? "nil" : "set") "
        line += "result=\(hit == nil ? "nil" : "bar") event=\(event?.rawValue.description ?? "nil") isShown=\(isShown) wide=\(wide) knob=\(knob != nil)"
        if hit == nil {
            let reason: String
            if !isShown { reason = "not shown" } else if event == .scrollWheel { reason = "wheel" } else if !bounds.contains(local) { reason = "outside the bounds" } else { reason = "outside the knob or track" }
            line += " refused=\(reason)"
        }
        return line
    }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        trackingAreas.forEach(removeTrackingArea)
        addTrackingArea(NSTrackingArea(rect: .zero, options: [.mouseEnteredAndExited, .activeAlways, .inVisibleRect], owner: self))
    }

    override func mouseEntered(with event: NSEvent) {
        ScrollProbe.log("probe bar mouseEntered axis=\(axis) isShown=\(isShown) wide=\(wide)")
        overStrip = true
    }

    override func mouseExited(with event: NSEvent) {
        ScrollProbe.log("probe bar mouseExited axis=\(axis) isShown=\(isShown) wide=\(wide)")
        overStrip = false
    }

    override func mouseDown(with event: NSEvent) {
        ScrollProbe.log("probe bar mouseDown axis=\(axis) at=\(event.locationInWindow) isShown=\(isShown) wide=\(wide) knob=\(knob != nil) geometry=\(geometry)")
        guard let knob else { return }
        let pointer = along(convert(event.locationInWindow, from: nil))
        if let target = knob.page(toward: pointer, offset: geometry.offset, container: geometry.container) {
            ScrollProbe.log("probe bar mouseDown branch=page axis=\(axis) pointer=\(pointer) target=\(target) onMove=\(onMove != nil) onGrab=\(onGrab != nil)")
            let travel = geometry.content - geometry.container
            onMove?(ScrollMove(offset: target, travel: travel), travel)
        } else {
            ScrollProbe.log("probe bar mouseDown branch=grab axis=\(axis) pointer=\(pointer) onMove=\(onMove != nil) onGrab=\(onGrab != nil)")
            grab = ScrollGrab(knob: knob, content: geometry.content, container: geometry.container, track: track, pointer: pointer)
            grabbedStart = knob.start
            settle()
        }
        onGrab?()
    }

    override func mouseDragged(with event: NSEvent) {
        let pointer = along(convert(event.locationInWindow, from: nil))
        guard let grab else { return ScrollProbe.log("probe bar mouseDragged axis=\(axis) grab=false pointer=\(pointer) onMove=\(onMove != nil)") }
        grabbedStart = grab.start(at: pointer)
        let (move, travel) = grab.move(at: pointer)
        ScrollProbe.log("probe bar mouseDragged axis=\(axis) grab=true pointer=\(pointer) move=\(move) travel=\(travel) onMove=\(onMove != nil)")
        onMove?(move, travel)
        needsDisplay = true
    }

    override func mouseUp(with event: NSEvent) {
        ScrollProbe.log("probe bar mouseUp axis=\(axis) grab=\(grab != nil) at=\(event.locationInWindow)")
        grab = nil
        settle()
    }
}
