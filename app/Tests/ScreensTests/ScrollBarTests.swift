// The scroll bar's arithmetic: the knob's length and place, the page, the mapping a drag holds, and the moves for one axis and for both.
// No window: what the bar draws and what a real mouse does to it is `ScrollBarWindowTests`.
import SwiftUI
import XCTest
@testable import Screens

final class ScrollKnobTests: XCTestCase {
    func testTheLengthIsTheShareOfTheContentTheViewShows() {
        let knob = ScrollKnob(offset: 0, content: 2000, container: 500)
        XCTAssertEqual(knob?.length ?? 0, 125, accuracy: 0.001)
        XCTAssertEqual(knob?.start ?? -1, 0, accuracy: 0.001)
    }

    func testTheLengthNeverFallsUnderTheFloorNorTheStartPastTheEnd() throws {
        let long = try XCTUnwrap(ScrollKnob(offset: 80_000 - 500, content: 80_000, container: 500))
        XCTAssertEqual(long.length, ScrollKnob.minLength)
        XCTAssertEqual(long.start, 500 - ScrollKnob.minLength, accuracy: 0.001)
        let middle = try XCTUnwrap(ScrollKnob(offset: 750, content: 2000, container: 500))
        XCTAssertEqual(middle.start, (500 - 125) / 2, accuracy: 0.001)
    }

    func testAnOffsetOutsideTheTravelKeepsTheKnobInsideTheTrack() throws {
        let before = try XCTUnwrap(ScrollKnob(offset: -60, content: 2000, container: 500))
        let after = try XCTUnwrap(ScrollKnob(offset: 1700, content: 2000, container: 500))
        XCTAssertEqual(before.start, 0)
        XCTAssertEqual(after.start, 500 - after.length, accuracy: 0.001)
    }

    /// A fitted image's clip view is the image's size less a floating-point remainder (1599.9999999999998 for 1600): that is nothing to scroll.
    func testThereIsNoKnobForATravelUnderHalfAPoint() {
        XCTAssertNil(ScrollKnob(offset: 0, content: 1600, container: 1599.9999999999998))
        XCTAssertNil(ScrollKnob(offset: 0, content: 1600, container: 1599.6))
        XCTAssertNotNil(ScrollKnob(offset: 0, content: 1600, container: 1599.4))
        XCTAssertEqual(ScrollKnob.offset(forStart: 10, content: 1600, container: 1599.9999999999998), 0)
    }

    func testThereIsNoKnobWhileTheContentFits() {
        XCTAssertNil(ScrollKnob(offset: 0, content: 400, container: 500))
        XCTAssertNil(ScrollKnob(offset: 0, content: 500, container: 500))
        XCTAssertNil(ScrollKnob(offset: 0, content: 0, container: 0))
    }

    func testATrackShorterThanTheViewScalesTheKnobToIt() throws {
        let knob = try XCTUnwrap(ScrollKnob(offset: 750, content: 2000, container: 500, track: 400))
        XCTAssertEqual(knob.length, 100, accuracy: 0.001, "a quarter of the track, as the view shows a quarter of the content")
        XCTAssertEqual(knob.start, (400 - 100) / 2, accuracy: 0.001)
        XCTAssertEqual(ScrollKnob.offset(forStart: knob.start, content: 2000, container: 500, track: 400), 750, accuracy: 0.001)
    }

    func testTheOffsetOfAKnobPlaceIsTheInverse() throws {
        for offset in [0.0, 100, 750, 1234, 1500] {
            let knob = try XCTUnwrap(ScrollKnob(offset: offset, content: 2000, container: 500))
            XCTAssertEqual(ScrollKnob.offset(forStart: knob.start, content: 2000, container: 500), offset, accuracy: 0.001)
        }
        XCTAssertEqual(ScrollKnob.offset(forStart: -30, content: 2000, container: 500), 0)
        XCTAssertEqual(ScrollKnob.offset(forStart: 900, content: 2000, container: 500), 1500)
    }

    /// A click before the knob goes back one page, after it forward one: a page is the view's own length, and the offset is not clamped here.
    func testAPageIsTheViewsLengthTowardTheClick() throws {
        let knob = try XCTUnwrap(ScrollKnob(offset: 750, content: 2000, container: 500))
        XCTAssertEqual(knob.page(toward: knob.start - 1, offset: 750, container: 500), 250)
        XCTAssertEqual(knob.page(toward: knob.start + knob.length + 1, offset: 750, container: 500), 1250)
        XCTAssertNil(knob.page(toward: knob.start + 1, offset: 750, container: 500), "a press on the knob is a drag, not a page")
    }
}

final class ScrollGrabTests: XCTestCase {
    /// The knob follows the pointer by the distance the press held from the knob's start, and stops at the ends of the track.
    func testTheKnobIsDrawnAtThePointer() throws {
        let knob = try XCTUnwrap(ScrollKnob(offset: 750, content: 2000, container: 500))
        let grab = ScrollGrab(knob: knob, content: 2000, container: 500, track: 500, pointer: knob.start + 10)
        XCTAssertEqual(grab.start(at: knob.start + 10), knob.start, accuracy: 0.001)
        XCTAssertEqual(grab.start(at: knob.start + 60), knob.start + 50, accuracy: 0.001)
        XCTAssertEqual(grab.start(at: -500), 0)
        XCTAssertEqual(grab.start(at: 9000), 500 - knob.length, accuracy: 0.001)
    }

    /// The lazy stack's estimate changes while a drag is held: the grab maps on the lengths it began with, whatever the geometry is by then.
    func testTheMappingHoldsTheLengthsTheDragBeganWith() throws {
        let knob = try XCTUnwrap(ScrollKnob(offset: 0, content: 2000, container: 500))
        let grab = ScrollGrab(knob: knob, content: 2000, container: 500, track: 500, pointer: 5)
        let (move, travel) = grab.move(at: 5 + (500 - knob.length) / 2)
        XCTAssertEqual(travel, 1500)
        guard case .offset(let offset) = move else { return XCTFail("a drag to the middle is an offset, not \(move)") }
        XCTAssertEqual(offset, 750, accuracy: 0.001)
    }

    func testTheEndsOfTheTrackAreTheEndsOfTheTravel() throws {
        let knob = try XCTUnwrap(ScrollKnob(offset: 750, content: 2000, container: 500))
        let grab = ScrollGrab(knob: knob, content: 2000, container: 500, track: 500, pointer: knob.start)
        XCTAssertEqual(grab.move(at: -50).0, .start)
        XCTAssertEqual(grab.move(at: 900).0, .end)
    }
}

final class ScrollMoveTests: XCTestCase {
    func testTheEndsOfTheTravelAreEndsAndTheMiddleAnOffset() {
        XCTAssertEqual(ScrollMove(offset: 0, travel: 1500), .start)
        XCTAssertEqual(ScrollMove(offset: -4, travel: 1500), .start)
        XCTAssertEqual(ScrollMove(offset: 1500, travel: 1500), .end)
        XCTAssertEqual(ScrollMove(offset: 1600, travel: 1500), .end)
        XCTAssertEqual(ScrollMove(offset: 700, travel: 1500), .offset(700))
    }

    func testTheOffsetOfAMoveOnTheTravelItWasMadeWith() {
        XCTAssertEqual(ScrollMove.start.offset(travel: 1500), 0)
        XCTAssertEqual(ScrollMove.end.offset(travel: 1500), 1500)
        XCTAssertEqual(ScrollMove.offset(700).offset(travel: 1500), 700)
    }

    func testAVerticalViewMovesByEdgeEndRowOrOffset() {
        var thread = ScrollPosition(id: "end", anchor: .bottom)
        ScrollMove.end.apply(to: &thread, axis: .vertical, travel: 1500, other: nil, endID: "end")
        XCTAssertEqual(thread.viewID(type: String.self), "end")
        var dragged = ScrollPosition(id: "end", anchor: .bottom)
        ScrollMove.offset(300).apply(to: &dragged, axis: .vertical, travel: 1500, other: nil, endID: "end")
        ScrollMove.end.apply(to: &dragged, axis: .vertical, travel: 1500, other: nil, endID: "end")
        XCTAssertEqual(dragged, ScrollPosition(id: "end", anchor: .bottom), "back at the end row the position is the one a pane starts with, not the dragged one moved")
        var channel = ScrollPosition()
        ScrollMove.end.apply(to: &channel, axis: .vertical, travel: 1500, other: nil, endID: nil)
        XCTAssertEqual(channel.edge, .bottom)
        ScrollMove.start.apply(to: &channel, axis: .vertical, travel: 1500, other: nil, endID: "end")
        XCTAssertEqual(channel.edge, .top, "the start of the travel is the edge, also in a view that has an end row")
        var middle = ScrollPosition()
        ScrollMove.offset(300).apply(to: &middle, axis: .vertical, travel: 1500, other: nil, endID: nil)
        var target = ScrollPosition()
        target.scrollTo(y: 300)
        var other = ScrollPosition()
        other.scrollTo(y: 301)
        XCTAssertEqual(middle, target, "the y target survives the move, with nothing else set")
        XCTAssertNotEqual(middle, other)
    }

    func testAHorizontalViewMovesByEdgeOrOffset() {
        var position = ScrollPosition()
        ScrollMove.end.apply(to: &position, axis: .horizontal, travel: 900, other: nil, endID: "end")
        XCTAssertEqual(position.edge, .trailing, "the end row is a vertical pane's: a sideways end is the edge")
        ScrollMove.start.apply(to: &position, axis: .horizontal, travel: 900, other: nil, endID: nil)
        XCTAssertEqual(position.edge, .leading)
        var moved = ScrollPosition()
        ScrollMove.offset(300).apply(to: &moved, axis: .horizontal, travel: 900, other: nil, endID: nil)
        var target = ScrollPosition()
        target.scrollTo(x: 300)
        XCTAssertEqual(moved, target)
    }

    /// In a view that scrolls both ways every move is a point with the other axis's offset: `scrollTo(y:)`, `scrollTo(x:)` and `scrollTo(edge:)` reset it.
    func testAViewThatScrollsBothWaysMovesByPointCarryingTheOtherAxis() {
        var position = ScrollPosition()
        ScrollMove.offset(300).apply(to: &position, axis: .vertical, travel: 1500, other: 640, endID: nil)
        XCTAssertEqual(position.point, CGPoint(x: 640, y: 300))
        ScrollMove.end.apply(to: &position, axis: .vertical, travel: 1500, other: 640, endID: "end")
        XCTAssertEqual(position.point, CGPoint(x: 640, y: 1500), "the end of the travel is a point too, and never the end row")
        ScrollMove.start.apply(to: &position, axis: .vertical, travel: 1500, other: 640, endID: nil)
        XCTAssertEqual(position.point, CGPoint(x: 640, y: 0))
        ScrollMove.offset(200).apply(to: &position, axis: .horizontal, travel: 900, other: 75, endID: nil)
        XCTAssertEqual(position.point, CGPoint(x: 200, y: 75))
        ScrollMove.end.apply(to: &position, axis: .horizontal, travel: 900, other: 75, endID: nil)
        XCTAssertEqual(position.point, CGPoint(x: 900, y: 75))
        ScrollMove.start.apply(to: &position, axis: .horizontal, travel: 900, other: 0, endID: nil)
        XCTAssertEqual(position.point, CGPoint(x: 0, y: 0))
    }
}

final class ScrollSnapshotTests: XCTestCase {
    /// A scroll view under a title bar rests at a negative offset by its inset; `scrollTo` takes the offset with the inset added (measured on macOS 27.2.1,
    /// 2026-12-06: rest (0, -32) with an inset of 32, and `scrollTo(y: 500)` lands at 468).
    func testTheOffsetsAreInTheCoordinatesScrollToTakes() {
        let geometry = ScrollGeometry(contentOffset: CGPoint(x: -5, y: -32), contentSize: CGSize(width: 2400, height: 4000),
                                      contentInsets: EdgeInsets(top: 32, leading: 5, bottom: 0, trailing: 0), containerSize: CGSize(width: 600, height: 700))
        let snapshot = ScrollSnapshot(geometry)
        XCTAssertEqual(snapshot.geometry(.vertical), ScrollBarView.Geometry(offset: 0, content: 4000, container: 700))
        XCTAssertEqual(snapshot.geometry(.horizontal), ScrollBarView.Geometry(offset: 0, content: 2400, container: 600))
        XCTAssertEqual(snapshot.offset(of: .vertical), 0)
    }

    func testAViewWithNoInsetKeepsItsOffset() {
        let geometry = ScrollGeometry(contentOffset: CGPoint(x: 120, y: 900), contentSize: CGSize(width: 2400, height: 4000),
                                      contentInsets: EdgeInsets(), containerSize: CGSize(width: 600, height: 700))
        let snapshot = ScrollSnapshot(geometry)
        XCTAssertEqual(snapshot.geometry(.vertical).offset, 900)
        XCTAssertEqual(snapshot.geometry(.horizontal).offset, 120)
    }
}
