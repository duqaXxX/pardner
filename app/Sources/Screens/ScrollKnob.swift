// The arithmetic of the app's scroll bar, for either axis: the knob's length and place, the page a click moves, the drag that holds the lengths it began with,
// and the moves a drag or a click asks of a scroll position.
import SwiftUI

/// The knob for a scroll view's geometry along one axis: its length and the distance of its start from the start of the track.
struct ScrollKnob: Equatable {
    static let minLength: CGFloat = 24
    let length: CGFloat
    let start: CGFloat

    init(length: CGFloat, start: CGFloat) {
        self.length = length
        self.start = start
    }

    /// A travel under this is nothing to scroll: a fitted image's clip view is the image's size less a floating-point remainder (1599.9999999999998 for 1600).
    static let leastTravel: CGFloat = 0.5

    /// nil while the content fits the container. The length is the share of the content the container shows, never under `minLength`. `track` is the bar's length
    /// where it is not the container's (a corner left to the other axis's bar).
    init?(offset: CGFloat, content: CGFloat, container: CGFloat, track: CGFloat? = nil) {
        let track = track ?? container
        guard container > 0, track > 0, content - container >= ScrollKnob.leastTravel else { return nil }
        length = min(track, max(ScrollKnob.minLength, track * container / content))
        start = (track - length) * min(1, max(0, offset / (content - container)))
    }

    /// The offset of the content that puts the knob's start at `start`, between the start and the end of the travel.
    static func offset(forStart start: CGFloat, content: CGFloat, container: CGFloat, track: CGFloat? = nil) -> CGFloat {
        let track = track ?? container
        guard content - container >= leastTravel, container > 0 else { return 0 }
        let room = track - min(track, max(minLength, track * container / content))
        return room > 0 ? min(1, max(0, start / room)) * (content - container) : 0
    }

    /// The offset one page (the container's length) toward a click at `point` on the track; nil when the click is on the knob.
    func page(toward point: CGFloat, offset: CGFloat, container: CGFloat) -> CGFloat? {
        if point < start { return offset - container }
        return point > start + length ? offset + container : nil
    }
}

/// A knob drag. It maps the pointer on the lengths the drag began with: the lazy stack's height estimate changes while rows are built (24,361 to 83,008 pt in
/// a long channel), and a pointer mapped with the live height gave a target that went back and forth under a pointer moving one way.
struct ScrollGrab: Equatable {
    let knob: ScrollKnob
    let content: CGFloat
    let container: CGFloat
    let track: CGFloat
    /// The distance from the knob's start to the pointer at the press.
    let anchor: CGFloat

    init(knob: ScrollKnob, content: CGFloat, container: CGFloat, track: CGFloat, pointer: CGFloat) {
        (self.knob, self.content, self.container, self.track, anchor) = (knob, content, container, track, pointer - knob.start)
    }

    /// Where the knob is drawn for a pointer at `pointer`: under it, inside the track.
    func start(at pointer: CGFloat) -> CGFloat { min(track - knob.length, max(0, pointer - anchor)) }

    /// The move the pointer asks for and the travel it was judged on.
    func move(at pointer: CGFloat) -> (ScrollMove, CGFloat) {
        let travel = content - container
        return (ScrollMove(offset: ScrollKnob.offset(forStart: start(at: pointer), content: content, container: container, track: track), travel: travel), travel)
    }
}

/// Where a drag or a page click asks the content to go. An end of the travel is an edge or the end row, never a computed offset: an offset lands short in the
/// channel (its height estimate changes after the move) and at the end of the thread it stops the following.
enum ScrollMove: Equatable {
    case start, end, offset(CGFloat)

    init(offset: CGFloat, travel: CGFloat) {
        self = offset <= 0 ? .start : offset >= travel ? .end : .offset(offset)
    }

    func offset(travel: CGFloat) -> CGFloat {
        switch self {
        case .start: 0
        case .end: travel
        case .offset(let offset): offset
        }
    }

    /// `endID` is the end row of a vertical pane that has one. `other` is the other axis's offset in a view that scrolls both ways, where every move is a point
    /// carrying it: `scrollTo(y:)`, `scrollTo(x:)` and `scrollTo(edge:)` reset the other axis. An offset is a plain `scrollTo`: marking the position as the owner's
    /// in the same change drops the target, and rows appended later leave the view where it is without the mark. The end row is a new position, the one a pane
    /// starts with: on macOS 15 `scrollTo(id:anchor:)` on a position moved by offset left a later row unfollowed in two runs of three, and a new position did not
    /// (the `macos-15` runner, 2026-12-06).
    func apply(to position: inout ScrollPosition, axis: Axis, travel: CGFloat, other: CGFloat?, endID: String?) {
        if let other {
            let along = offset(travel: travel)
            position.scrollTo(point: axis == .vertical ? CGPoint(x: other, y: along) : CGPoint(x: along, y: other))
            return
        }
        switch (axis, self) {
        case (.vertical, .start): position.scrollTo(edge: .top)
        case (.vertical, .end):
            if let endID { position = ScrollPosition(id: endID, anchor: .bottom) } else { position.scrollTo(edge: .bottom) }
        case (.vertical, .offset(let y)): position.scrollTo(y: y)
        case (.horizontal, .start): position.scrollTo(edge: .leading)
        case (.horizontal, .end): position.scrollTo(edge: .trailing)
        case (.horizontal, .offset(let x)): position.scrollTo(x: x)
        }
    }
}
