// The AppKit scroll view of the app: the system's scrollers are off and the same `ScrollBarView` is placed in `tile()`, one for each axis the view scrolls, fed from
// the clip view in the document's own coordinates (so that magnification holds) and moving it with `scroll(to:)`.
import AppKit
import SwiftUI

class AppNSScrollView: NSScrollView {
    private let bars: [ScrollBarView]
    private var pointerArea: NSTrackingArea?

    init(axes: Axis.Set = .vertical) {
        bars = (axes.contains(.vertical) ? [ScrollBarView(axis: .vertical)] : []) + (axes.contains(.horizontal) ? [ScrollBarView(axis: .horizontal)] : [])
        super.init(frame: .zero)
        hasVerticalScroller = false
        hasHorizontalScroller = false
        for bar in bars {
            let axis = bar.axis
            bar.onMove = { [weak self] move, _ in self?.move(axis, move) }
            addSubview(bar)
        }
        watch(contentView)
        NotificationCenter.default.addObserver(self, selector: #selector(ownerScrolled), name: NSScrollView.didLiveScrollNotification, object: self)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError("AppNSScrollView is made in code") }

    /// A clip view set after init (the image viewer's centring one) is the one the bars follow: a magnification changes its bounds and nothing else, so only its
    /// own notification tells the bars.
    override var contentView: NSClipView {
        didSet {
            NotificationCenter.default.removeObserver(self, name: NSView.boundsDidChangeNotification, object: oldValue)
            watch(contentView)
            geometryChanged()
        }
    }

    private func watch(_ clip: NSClipView) {
        clip.postsBoundsChangedNotifications = true
        NotificationCenter.default.addObserver(self, selector: #selector(geometryChanged), name: NSView.boundsDidChangeNotification, object: clip)
    }

    override var documentView: NSView? {
        didSet {
            if let oldValue { NotificationCenter.default.removeObserver(self, name: NSView.frameDidChangeNotification, object: oldValue) }
            // A nil object would observe the frame of every view in the app.
            if let documentView {
                documentView.postsFrameChangedNotifications = true
                NotificationCenter.default.addObserver(self, selector: #selector(geometryChanged), name: NSView.frameDidChangeNotification, object: documentView)
            }
            geometryChanged()
        }
    }

    /// The bars sit over the view's trailing and bottom edges; the vertical one leaves the corner to the horizontal one.
    override func tile() {
        super.tile()
        let strip = ScrollBarView.strip, corner = bars.count == 2 ? strip : 0
        for bar in bars {
            if bar.axis == .vertical {
                let length = bounds.height - corner
                bar.frame = NSRect(x: bounds.maxX - strip, y: isFlipped ? bounds.minY : bounds.maxY - length, width: strip, height: length)
            } else {
                bar.frame = NSRect(x: bounds.minX, y: isFlipped ? bounds.maxY - strip : bounds.minY, width: bounds.width - corner, height: strip)
            }
        }
        geometryChanged()
    }

    /// The lengths are the clip view's bounds and the document's frame, both in document coordinates; with no document the bars have none, so no knob.
    @objc private func geometryChanged() {
        guard let document = documentView else { return bars.forEach { $0.geometry = .init() } }
        let clip = contentView.bounds, frame = document.frame
        for bar in bars {
            bar.geometry = bar.axis == .vertical
                ? .init(offset: document.isFlipped ? clip.minY - frame.minY : frame.maxY - clip.maxY, content: frame.height, container: clip.height)
                : .init(offset: clip.minX - frame.minX, content: frame.width, container: clip.width)
        }
    }

    /// An end of the travel is the end of the document as it is now, not as it was when the drag began: the text system's height estimate changes meanwhile.
    private func move(_ axis: Axis, _ move: ScrollMove) {
        guard let document = documentView else { return }
        let clip = contentView.bounds, frame = document.frame
        let target = move.offset(travel: max(0, axis == .horizontal ? frame.width - clip.width : frame.height - clip.height))
        var origin = clip.origin
        if axis == .horizontal {
            origin.x = frame.minX + target
        } else {
            origin.y = document.isFlipped ? frame.minY + target : frame.maxY - clip.height - target
        }
        contentView.scroll(to: contentView.constrainBoundsRect(NSRect(origin: origin, size: clip.size)).origin)
        reflectScrolledClipView(contentView)
    }

    /// The owner's own scrolling shows the bars. `NSScrollView.h`: `NSScrollViewDidLiveScrollNotification` is "sent on the main thread after changing the clipview bounds
    /// origin due to a user initiated event", so a move the text system makes while the owner types does not come here. It is read, and `scrollWheel` is not
    /// overridden, since a scroll view whose class overrides it loses AppKit's responsive scrolling (`NSView.h`, `compatibleWithResponsiveScrolling`).
    @objc private func ownerScrolled() { bars.forEach { $0.scrolled() } }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let pointerArea { removeTrackingArea(pointerArea) }
        pointerArea = NSTrackingArea(rect: .zero, options: [.mouseEnteredAndExited, .activeAlways, .inVisibleRect], owner: self)
        addTrackingArea(pointerArea!)
        // A view made under the pointer gets no `mouseEntered`: the area's installation is the moment to read where the pointer is.
        let read = window?.mouseLocationOutsideOfEventStream
        let over = isPointerOver(read)
        bars.forEach { $0.pointerInView = over }
        ScrollProbe.log("probe scroll updateTrackingAreas point=\(read.map { "\($0)" } ?? "nil") isPointerOver=\(over) windowKey=\(window?.isKeyWindow ?? false) pointerInView=\(bars.map { "\($0.pointerInView)" }.joined(separator: ","))")
    }

    /// Whether `point`, in window coordinates (nil with no window), is over the part of the view that shows.
    func isPointerOver(_ point: NSPoint?) -> Bool {
        guard let point else { return false }
        return visibleRect.contains(convert(point, from: nil))
    }

    /// Only the view's own area counts: the enter and exit of a subview's area go up the responder chain to here while the pointer is still over the view.
    override func mouseEntered(with event: NSEvent) {
        ScrollProbe.log("probe scroll mouseEntered own=\(event.trackingArea === pointerArea)")
        if event.trackingArea === pointerArea { bars.forEach { $0.pointerInView = true } } else { super.mouseEntered(with: event) }
    }

    override func mouseExited(with event: NSEvent) {
        ScrollProbe.log("probe scroll mouseExited own=\(event.trackingArea === pointerArea)")
        if event.trackingArea === pointerArea { bars.forEach { $0.pointerInView = false } } else { super.mouseExited(with: event) }
    }
}
