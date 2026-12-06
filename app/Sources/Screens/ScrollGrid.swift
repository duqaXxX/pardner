// PROBE for issue #397, never merged. A test picks how the thread's panel holds its scroll position and which of the scroll bar's modifiers
// sit on its scroll view, so that one CI run says which combinations show the thread's end on macOS 15. The bar is the one of 2026-11-27
// (commit c5bd87bc, `ScrollIndicator.swift`), with its modifiers in the same order; only its colours differ.
import Combine
import DesignSystem
import SwiftUI

@MainActor
enum ScrollGrid {
    /// How the thread's panel holds its position.
    enum Position: String {
        /// `main`: a row id in the panel's state, bound with `scrollPosition(id:anchor:)` after `.id`.
        case today
        /// 442f0488: a `ScrollPosition` in the panel's state, bound before `.id`, set to the end row when the thread changes.
        case panelFirst
        /// 1e82f30c: the same, the binding answering a new end position while the state is another thread's.
        case keyed
        /// 841ba678: the state in the panel, bound after `.id`.
        case panelAfter
        /// c5bd87bc: bound after `.id`, emptied when the thread changes and set to the end row on the next main actor turn.
        case emptied
        /// Not tried in November: the state inside the thread's identity, so made anew for each thread, starting at the end row.
        case anewEnd
        /// The same, starting empty: the end comes from `defaultScrollAnchor`.
        case anewEmpty
        /// The same, starting at the bottom edge.
        case anewEdge
        /// `anewEnd` taking the moves a test sends through `moves`.
        case anewMoved
        /// `anewMoved`, where a move to the end assigns a new position at the end row in place of `scrollTo(id:anchor:)` on the held one.
        case anewFresh
    }

    /// What sits on the scroll view beside the position.
    enum Bar: String {
        case none
        /// `.scrollIndicators(.never)` alone.
        case never
        /// The geometry and the phase read into state, nothing drawn.
        case observers
        /// November's whole modifier: the system bar hidden, the observers, the overlay, the hover and the fade.
        case november
    }

    struct Cell: Equatable {
        var position = Position.today
        var bar = Bar.none
    }

    static var cell = Cell()
    static let moves = PassthroughSubject<ScrollMove, Never>()
}

/// The knob for a scroll view's geometry: its length and the distance of its top from the top of the pane.
struct ScrollKnob: Equatable {
    static let minLength: CGFloat = 24
    let length: CGFloat
    let top: CGFloat

    init?(offset: CGFloat, content: CGFloat, container: CGFloat) {
        guard container > 0, content > container else { return nil }
        length = min(container, max(ScrollKnob.minLength, container * container / content))
        top = (container - length) * min(1, max(0, offset / (content - container)))
    }

    static func offset(forTop top: CGFloat, content: CGFloat, container: CGFloat) -> CGFloat {
        let length = min(container, max(minLength, container * container / content))
        let room = container - length
        return room > 0 ? min(1, max(0, top / room)) * (content - container) : 0
    }
}

/// Where a drag or a page click asks the content to go. An end of the travel is an edge or the end row, never a computed offset.
enum ScrollMove: Equatable {
    case top, end, offset(CGFloat)

    init(offset: CGFloat, travel: CGFloat) {
        self = offset <= 0 ? .top : offset >= travel ? .end : .offset(offset)
    }

    func apply(to position: inout ScrollPosition, endID: String?) {
        switch self {
        case .top: position.scrollTo(edge: .top)
        case .end:
            if let endID { position.scrollTo(id: endID, anchor: .bottom) } else { position.scrollTo(edge: .bottom) }
        case .offset(let y):
            position.scrollTo(y: y)
        }
    }
}

extension View {
    /// The cell's bar on a scroll view, with `position` bound where November's modifier bound it (after the system bar is hidden, before
    /// the observers); nil where the panel binds a row id itself.
    @ViewBuilder func gridBar(_ position: Binding<ScrollPosition>?, end: String) -> some View {
        switch ScrollGrid.cell.bar {
        case .none: modifier(GridBound(position: position))
        case .never: scrollIndicators(.never, axes: .vertical).modifier(GridBound(position: position))
        case .observers: modifier(GridBound(position: position)).modifier(GridObservers())
        case .november: modifier(GridNovember(position: position, endID: end))
        }
    }
}

private struct GridBound: ViewModifier {
    let position: Binding<ScrollPosition>?

    func body(content: Content) -> some View {
        if let position { content.scrollPosition(position, anchor: .bottom) } else { content }
    }
}

private struct GridGeometry: Equatable {
    var offset: CGFloat = 0, content: CGFloat = 0, container: CGFloat = 0, width: CGFloat = 0
    init() {}
    init(_ g: ScrollGeometry) { (offset, content, container, width) = (g.contentOffset.y, g.contentSize.height, g.containerSize.height, g.containerSize.width) }
}

private struct GridObservers: ViewModifier {
    @State private var geometry = GridGeometry()
    @State private var scrolling = false

    func body(content: Content) -> some View {
        content
            .onScrollGeometryChange(for: GridGeometry.self, of: { GridGeometry($0) }) { _, new in geometry = new }
            .onScrollPhaseChange { _, new in scrolling = new != .idle }
    }
}

/// November's `PaneScrollIndicator`. With no position it binds none (the panel's row id is the one binding) and its knob moves nothing.
private struct GridNovember: ViewModifier {
    let position: Binding<ScrollPosition>?
    let endID: String

    private struct Grab {
        let knob: ScrollKnob
        let content: CGFloat
        let container: CGFloat
        var shift: CGFloat = 0
        var top: CGFloat { min(container - knob.length, max(0, knob.top + shift)) }
    }

    private static let strip: CGFloat = 12
    @State private var geometry = GridGeometry()
    @State private var scrolling = false
    @State private var overPane = false
    @State private var overStrip = false
    @GestureState private var grabbed: Grab?
    @State private var visible = false

    private var wide: Bool { overStrip || grabbed != nil }
    private var active: Bool { overPane || scrolling || grabbed != nil }

    func body(content: Content) -> some View {
        if let position {
            bar(content.scrollIndicators(.never, axes: .vertical).scrollPosition(position, anchor: .bottom))
        } else {
            bar(content.scrollIndicators(.never, axes: .vertical))
        }
    }

    private func bar<V: View>(_ view: V) -> some View {
        view
            .onScrollGeometryChange(for: GridGeometry.self, of: { GridGeometry($0) }) { _, new in geometry = new }
            .onScrollPhaseChange { _, new in scrolling = new != .idle }
            .overlay(alignment: .trailing) { indicator }
            .onContinuousHover { phase in
                switch phase {
                case .active(let point):
                    if !overPane { overPane = true }
                    let inStrip = point.x >= geometry.width - GridNovember.strip
                    if inStrip != overStrip { overStrip = inStrip }
                case .ended:
                    overPane = false
                    overStrip = false
                }
            }
            .task(id: active) {
                if active { visible = true; return }
                try? await Task.sleep(for: .seconds(0.6))
                if !Task.isCancelled { visible = false }
            }
    }

    @ViewBuilder private var indicator: some View {
        let g = geometry
        if let knob = ScrollKnob(offset: g.offset, content: g.content, container: g.container) {
            ZStack(alignment: .topTrailing) {
                if wide {
                    Rectangle().fill(PardnerColor.line).frame(width: GridNovember.strip)
                        .contentShape(Rectangle())
                        .gesture(SpatialTapGesture().onEnded { tap in
                            let page = tap.location.y < knob.top ? -g.container : g.container
                            if tap.location.y < knob.top || tap.location.y > knob.top + knob.length { move(to: g.offset + page, travel: g.content - g.container) }
                        })
                }
                Capsule().fill(PardnerColor.muted)
                    .frame(width: wide ? 9 : 6, height: grabbed?.knob.length ?? knob.length)
                    .padding(.trailing, 2).padding(.top, grabbed?.top ?? knob.top)
                    .gesture(DragGesture(minimumDistance: 1, coordinateSpace: .global)
                        .updating($grabbed) { drag, grab, _ in
                            if grab == nil { grab = Grab(knob: knob, content: g.content, container: g.container) }
                            grab?.shift = drag.translation.height
                        }
                        .onChanged { drag in
                            let grab = grabbed ?? Grab(knob: knob, content: g.content, container: g.container)
                            let offset = ScrollKnob.offset(forTop: grab.knob.top + drag.translation.height, content: grab.content, container: grab.container)
                            move(to: offset, travel: grab.content - grab.container)
                        })
            }
            .frame(width: GridNovember.strip).frame(maxHeight: .infinity, alignment: .top)
            .opacity(visible ? 1 : 0).allowsHitTesting(visible)
            .animation(.easeOut(duration: 0.2), value: visible)
            .animation(.easeOut(duration: 0.12), value: wide)
            .accessibilityHidden(true)
        }
    }

    private func move(to offset: CGFloat, travel: CGFloat) {
        guard let position else { return }
        var next = position.wrappedValue
        ScrollMove(offset: offset, travel: travel).apply(to: &next, endID: endID)
        position.wrappedValue = next
    }
}

/// The thread's scroll view with its position in this view's own state: under the thread's `.id`, the state is made anew for each thread.
struct GridAnewList<Content: View>: View {
    let end: String
    let moved: Bool
    let fresh: Bool
    let content: Content
    @State private var position: ScrollPosition

    init(first: ScrollPosition, end: String, moved: Bool, fresh: Bool = false, content: Content) {
        self.end = end
        self.moved = moved
        self.fresh = fresh
        self.content = content
        _position = State(initialValue: first)
    }

    var body: some View {
        if moved {
            content.gridBar($position, end: end).onReceive(ScrollGrid.moves) { move in
                if fresh, move == .end { position = ScrollPosition(id: end, anchor: .bottom) } else { move.apply(to: &position, endID: end) }
            }
        } else {
            content.gridBar($position, end: end)
        }
    }
}
