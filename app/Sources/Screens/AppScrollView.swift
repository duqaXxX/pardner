// The one SwiftUI scroll view of the app: the system's bar is hidden for good and the app's own `ScrollBarView` is laid over the view's trailing edge (and its
// bottom edge, when it scrolls sideways). It holds the position it moves with, reads the geometry and the phase into its own state, and never into the body of
// the view that uses it.
import SwiftUI

/// A row a pane asks to bring into view; `count` makes the same row asked twice a new value.
struct ScrollReveal: Equatable {
    var id: String
    var anchor: UnitPoint
    var count: Int
}

/// What a scroll view reports, with the offsets in the coordinates `scrollTo` takes: the geometry's `contentOffset` plus the inset before the content. A scroll view
/// under a title bar rests at a negative offset by its inset (measured on macOS 27.2.1, 2026-12-06: rest (0, -32), and `scrollTo(y: 500)` lands at 468), and carried
/// raw each move of the other axis climbs by it.
struct ScrollSnapshot: Equatable, Sendable {
    var offset = CGPoint.zero
    var content = CGSize.zero
    var container = CGSize.zero

    init() {}

    init(_ geometry: ScrollGeometry) {
        offset = CGPoint(x: geometry.contentOffset.x + geometry.contentInsets.leading, y: geometry.contentOffset.y + geometry.contentInsets.top)
        content = geometry.contentSize
        container = geometry.containerSize
    }

    func offset(of axis: Axis) -> CGFloat { axis == .vertical ? offset.y : offset.x }

    func geometry(_ axis: Axis) -> ScrollBarView.Geometry {
        axis == .vertical ? .init(offset: offset.y, content: content.height, container: container.height) : .init(offset: offset.x, content: content.width, container: container.width)
    }
}

/// All the bar's state lives here: a read in a pane's body would run the pane again on every scroll frame, and only the bar's layer reads it.
@Observable @MainActor private final class ScrollBarState {
    var snapshot = ScrollSnapshot()
    var scrolling = false
    var pointerInView = false
    // PROBE (#397, never merged): what the fixes of `ScrollProbe` keep between reports.
    @ObservationIgnored var born = ContinuousClock.now
    @ObservationIgnored var following = true
    @ObservationIgnored var lastSizes: (content: CGFloat, container: CGFloat)?
    @ObservationIgnored var probed = false
}

/// A `ScrollView` with the app's bar. `end` is the id of the pane's end row, where it has one: the position starts there and follows it. `reveal` is a row the pane
/// asks for. `onBarMove` is told of the start of a knob drag and of a track click, which move the content with no scroll phase of their own. `bars: false` is a plain
/// `ScrollView` with the system bar hidden and no position (the composer's chip rows). The caller applies its own modifiers outside (`.id`,
/// `.defaultScrollAnchor`), and `.scrollTargetLayout()` inside the content.
struct AppScrollView<Content: View>: View {
    private let axes: Axis.Set
    private let bars: Bool
    private let end: String?
    private let reveal: ScrollReveal?
    private let onBarMove: (() -> Void)?
    private let content: Content
    @State private var position: ScrollPosition
    @State private var bar = ScrollBarState()
    // PROBE (#397): the trailing margin the `rewidth` fix puts on the content once the first report is in.
    @State private var probeMargin: CGFloat = 0

    init(_ axes: Axis.Set = .vertical, bars: Bool = true, end: String? = nil, reveal: ScrollReveal? = nil,
         onBarMove: (() -> Void)? = nil, @ViewBuilder content: () -> Content) {
        self.axes = axes
        self.bars = bars
        self.end = end
        self.reveal = reveal
        self.onBarMove = onBarMove
        self.content = content()
        _position = State(initialValue: end.map { ScrollPosition(id: $0, anchor: .bottom) } ?? ScrollPosition())
    }

    var body: some View {
        if bars {
            ScrollView(axes) { content }
                .modifier(ProbeMargin(width: probe == .rewidth ? probeMargin : nil))
                .scrollIndicators(probe == .system ? .automatic : .never)
                .scrollPosition($position, anchor: end == nil ? nil : .bottom)
                .onScrollGeometryChange(for: ScrollSnapshot.self, of: { ScrollSnapshot($0) }) { _, new in
                    bar.snapshot = new
                    probeGeometry(new)
                }
                .onScrollPhaseChange { old, new in
                    bar.scrolling = new != .idle
                    probePhase(old, new)
                }
                .onContinuousHover { phase in
                    if case .active = phase { if !bar.pointerInView { bar.pointerInView = true } } else if bar.pointerInView { bar.pointerInView = false }
                }
                .overlay(alignment: .trailing) { if axes.contains(.vertical) { layer(.vertical) } }
                .overlay(alignment: .bottom) { if axes.contains(.horizontal) { layer(.horizontal) } }
                // A change of the value only: the one the view is made with moves nothing, since a pane outlives the thread it last revealed a row of.
                .onChange(of: reveal) { _, new in
                    // PROBE (#397): a row the pane asks for takes the view off its end, so `repin` stops following until the view rests at the end again.
                    if new != nil, probe == .repin { bar.following = false }
                    if let new { position.scrollTo(id: new.id, anchor: new.anchor) }
                }
        } else {
            ScrollView(axes) { content }.scrollIndicators(.never)
        }
    }

    private var both: Bool { axes.contains(.horizontal) && axes.contains(.vertical) }

    private func layer(_ axis: Axis) -> some View {
        // The vertical bar leaves the corner to the horizontal one in a view that scrolls both ways.
        ScrollBarLayer(state: bar, axis: axis, corner: both ? ScrollBarView.strip : 0, move: { move, travel in
            probeBarMove(move)
            move.apply(to: &position, axis: axis, travel: travel, other: both ? bar.snapshot.offset(of: axis == .vertical ? .horizontal : .vertical) : nil, endID: end)
        }, grab: onBarMove)
    }
}

// PROBE (#397, never merged): the candidate fixes of `ScrollProbe` and their log. Each acts on a scroll view made with an `end` and only when selected.
extension AppScrollView {
    private var probe: ScrollProbe.Fix { end == nil ? .none : ScrollProbe.fix }

    private static func f(_ v: CGFloat) -> String { String(format: "%.1f", Double(v)) }

    private func probeGeometry(_ new: ScrollSnapshot) {
        guard let end else { return }
        let t = ScrollProbe.ms(since: bar.born)
        ScrollProbe.log("probe geom fix=\(probe.rawValue) t=\(t) offset=\(Self.f(new.offset.y)) content=\(Self.f(new.content.height)) container=\(Self.f(new.container.height)) width=\(Self.f(new.container.width))")
        switch probe {
        case .repin:
            // A rest within 1 pt of the end of the travel puts the pane back to following; a changed pair of sizes while it follows assigns the end position, once for the pair.
            if !bar.scrolling, new.offset.y >= new.content.height - new.container.height - 1 { bar.following = true }
            let changed = bar.lastSizes?.content != new.content.height || bar.lastSizes?.container != new.container.height
            if changed {
                bar.lastSizes = (new.content.height, new.container.height)
                if bar.following {
                    ScrollProbe.log("probe repin fix=repin t=\(t) content=\(Self.f(new.content.height)) container=\(Self.f(new.container.height))")
                    position = ScrollPosition(id: end, anchor: .bottom)
                }
            }
        case .kick:
            if !bar.probed {
                bar.probed = true
                ScrollProbe.log("probe kick fix=kick t=\(t)")
                Task { @MainActor in position = ScrollPosition(id: end, anchor: .bottom) }
            }
        case .rewidth:
            if !bar.probed {
                bar.probed = true
                ScrollProbe.log("probe rewidth fix=rewidth t=\(t) margin=15")
                probeMargin = 15
            }
        case .none, .system, .eager: break
        }
    }

    private func probePhase(_ old: ScrollPhase, _ new: ScrollPhase) {
        guard end != nil else { return }
        ScrollProbe.log("probe phase fix=\(probe.rawValue) t=\(ScrollProbe.ms(since: bar.born)) \(old) -> \(new)")
        guard probe == .repin else { return }
        let snapshot = bar.snapshot
        if new != .idle { bar.following = false } else if snapshot.offset.y >= snapshot.content.height - snapshot.container.height - 1 { bar.following = true }
    }

    private func probeBarMove(_ move: ScrollMove) {
        guard end != nil, probe == .repin else { return }
        bar.following = move == .end
        ScrollProbe.log("probe bar-move fix=repin t=\(ScrollProbe.ms(since: bar.born)) following=\(bar.following)")
    }
}

/// PROBE (#397): the `rewidth` fix's margin; no modifier at all for any other fix.
private struct ProbeMargin: ViewModifier {
    let width: CGFloat?

    func body(content: Content) -> some View {
        if let width { content.contentMargins(.trailing, width, for: .scrollContent) } else { content }
    }
}

private struct ScrollBarLayer: View {
    let state: ScrollBarState
    let axis: Axis
    let corner: CGFloat
    let move: (ScrollMove, CGFloat) -> Void
    let grab: (() -> Void)?

    var body: some View {
        ScrollBarRepresentable(axis: axis, geometry: state.snapshot.geometry(axis), pointerInView: state.pointerInView, scrolling: state.scrolling, onMove: move, onGrab: grab)
            .frame(width: axis == .vertical ? ScrollBarView.strip : nil, height: axis == .vertical ? nil : ScrollBarView.strip)
            .padding(axis == .vertical ? .bottom : .trailing, corner)
            .accessibilityHidden(true)
    }
}

private struct ScrollBarRepresentable: NSViewRepresentable {
    let axis: Axis
    let geometry: ScrollBarView.Geometry
    let pointerInView: Bool
    let scrolling: Bool
    let onMove: (ScrollMove, CGFloat) -> Void
    let onGrab: (() -> Void)?

    func makeNSView(context: Context) -> ScrollBarView { ScrollBarView(axis: axis) }

    func updateNSView(_ bar: ScrollBarView, context: Context) {
        bar.onMove = onMove
        bar.onGrab = onGrab
        bar.geometry = geometry
        bar.pointerInView = pointerInView
        bar.scrolling = scrolling
    }
}
