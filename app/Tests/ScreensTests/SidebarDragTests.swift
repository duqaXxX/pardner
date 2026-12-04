// Where a drop lands (sidebar sections design 7, "The drag"; nested sections design 5): the act each dragged item and hovered place make, from the shown
// order alone.
import Foundation
@testable import Relay
@testable import Screens
import XCTest

final class SidebarDragTests: XCTestCase {
    private static func id(_ byte: UInt8) -> Data { Data([byte]) }
    private let a = id(1), b = id(2), c = id(3), d = id(4)
    /// Section "s1" holds a, b; "s2" holds c; "Channels" holds d.
    private var tree: SectionsModel.Tree {
        SectionsModel.Tree(sections: [.init(id: "s1", name: "One", channels: [a, b]), .init(id: "s2", name: "Two", channels: [c])], rest: [d])
    }

    private func act(_ item: SidebarDrag.Item, _ place: SidebarDrag.Place, current: Bool = true) -> SectionAct? {
        SidebarDrag.act(dragging: item, onto: place, in: tree, current: current)
    }

    func testChannelOnAHeaderGoesLastInTheSection() {
        XCTAssertEqual(act(.channel(d), .header("s1", .before)), .moveChannel(channel: d, section: "s1", before: nil))
        XCTAssertEqual(act(.channel(a), .header("s1", .after)), .moveChannel(channel: a, section: "s1", before: nil))
        XCTAssertNil(act(.channel(b), .header("s1", .inside)), "already last")
    }

    func testChannelBetweenRowsLandsBeforeTheRowBelow() {
        XCTAssertEqual(act(.channel(c), .row(a, below: false)), .moveChannel(channel: c, section: "s1", before: a))
        XCTAssertEqual(act(.channel(c), .row(a, below: true)), .moveChannel(channel: c, section: "s1", before: b))
        XCTAssertEqual(act(.channel(c), .row(b, below: true)), .moveChannel(channel: c, section: "s1", before: nil), "below the last row: last")
        XCTAssertEqual(act(.channel(b), .row(a, below: false)), .moveChannel(channel: b, section: "s1", before: a))
    }

    func testAChannelWhereItAlreadyIsDoesNothing() {
        XCTAssertNil(act(.channel(a), .row(a, below: false)))
        XCTAssertNil(act(.channel(a), .row(a, below: true)))
        XCTAssertNil(act(.channel(a), .row(b, below: false)), "directly above b already")
        XCTAssertNil(act(.channel(b), .row(b, below: true)))
        XCTAssertNil(act(.channel(d), .channels), "already under Channels")
    }

    func testAChannelLeavesItsSectionOnChannelsHeaderOrRows() {
        XCTAssertEqual(act(.channel(a), .channels), .moveChannel(channel: a, section: nil, before: nil))
    }

    func testAChannelFromChannelsGoesIntoASection() {
        XCTAssertEqual(act(.channel(d), .row(c, below: false)), .moveChannel(channel: d, section: "s2", before: c))
    }

    func testSectionsReorderOnHeaders() {
        XCTAssertEqual(act(.section("s2"), .header("s1", .before)), .moveSection(section: "s2", parent: nil, before: "s1"))
        XCTAssertEqual(act(.section("s1"), .header("s2", .after)), .moveSection(section: "s1", parent: nil, before: nil))
        XCTAssertEqual(act(.section("s1"), .channels), .moveSection(section: "s1", parent: nil, before: nil))
        XCTAssertNil(act(.section("s2"), .channels), "already last")
    }

    func testASectionOnItselfOrWhereItIsDoesNothing() {
        for band in [SidebarDrag.Band.before, .inside, .after] { XCTAssertNil(act(.section("s1"), .header("s1", band))) }
        XCTAssertNil(act(.section("s1"), .header("s2", .before)), "directly above s2 already")
    }

    func testASectionIsRefusedOnARow() {
        XCTAssertNil(act(.section("s1"), .row(c, below: false)))
    }

    func testNothingWhileNotCurrentOrForAnUnknownItem() {
        XCTAssertNil(act(.channel(d), .header("s1", .inside), current: false))
        XCTAssertNil(act(.section("s2"), .header("s1", .before), current: false))
        XCTAssertNil(act(.channel(Self.id(9)), .channels))
        XCTAssertNil(act(.section("gone"), .channels))
    }

    /// The place a zone makes of the pointer's height: the path where a row's lower half once landed before the row.
    func testARowsHalvesPickBeforeItOrBeforeTheRowBelow() {
        let zone = SidebarDrag.Zone.row(a)
        XCTAssertEqual(zone.place(.channel(c), y: 5, height: 30), .row(a, below: false))
        XCTAssertEqual(zone.place(.channel(c), y: 25, height: 30), .row(a, below: true))
        XCTAssertEqual(act(.channel(c), zone.place(.channel(c), y: 25, height: 30)), .moveChannel(channel: c, section: "s1", before: b))
        XCTAssertEqual(act(.channel(c), SidebarDrag.Zone.row(b).place(.channel(c), y: 25, height: 30)), .moveChannel(channel: c, section: "s1", before: nil))
    }

    /// An open section's header has two bands (before it, inside it), a folded one three (the middle is inside, the lower one after); a channel meets
    /// one, which is inside. The thirds and the halves are of the zone's height, and the edges are where the insertion line shows (nil: an outline).
    func testAHeadersBandsCountForASectionOnly() {
        let open = SidebarDrag.Zone.header("s1", folded: false), folded = SidebarDrag.Zone.header("s1", folded: true)
        XCTAssertEqual([5, 14, 16, 25].map { open.place(.section("s2"), y: $0, height: 30) }, [.header("s1", .before), .header("s1", .before), .header("s1", .inside), .header("s1", .inside)])
        XCTAssertEqual([5, 9, 11, 19, 21, 29].map { folded.place(.section("s2"), y: $0, height: 30) },
                       [.header("s1", .before), .header("s1", .before), .header("s1", .inside), .header("s1", .inside), .header("s1", .after), .header("s1", .after)])
        for zone in [open, folded] { XCTAssertEqual(zone.place(.channel(c), y: 25, height: 30), .header("s1", .inside)) }
        XCTAssertEqual(SidebarDrag.Zone.row(a).place(.channel(c), y: 5, height: 30), .row(a, below: false))
        XCTAssertEqual(SidebarDrag.Zone.channels.place(.channel(a), y: 25, height: 30), .channels)
        XCTAssertEqual([SidebarDrag.Place.header("s1", .before), .header("s1", .after), .header("s1", .inside), .row(a, below: true), .row(a, below: false), .channels, .empty("s1")].map(\.edge),
                       [false, true, nil, true, false, nil, nil])
    }

    // MARK: nested sections

    /// s1 (a) holds s1a (b) and s1b (); then s2 (c) and s3 (); "Channels" holds d. The sections are in the order they are drawn.
    private let nested = SectionsModel.Tree(sections: [
        .init(id: "s1", name: "One", channels: [Id.a]), .init(id: "s1a", name: "One A", channels: [Id.b], parent: "s1", depth: 1), .init(id: "s1b", name: "One B", channels: [], parent: "s1", depth: 1),
        .init(id: "s2", name: "Two", channels: [Id.c]), .init(id: "s3", name: "Three", channels: []),
    ], rest: [Id.d])

    private enum Id { static let a = Data([1]), b = Data([2]), c = Data([3]), d = Data([4]) }

    private func nestedAct(_ item: SidebarDrag.Item, _ place: SidebarDrag.Place) -> SectionAct? {
        SidebarDrag.act(dragging: item, onto: place, in: nested, current: true)
    }

    func testASectionDroppedInsideAnotherIsItsLastSubsection() {
        XCTAssertEqual(nestedAct(.section("s2"), .header("s1", .inside)), .moveSection(section: "s2", parent: "s1", before: nil))
        XCTAssertEqual(nestedAct(.section("s2"), .header("s3", .inside)), .moveSection(section: "s2", parent: "s3", before: nil), "a section with no subsection yet")
        XCTAssertEqual(nestedAct(.section("s1a"), .header("s1", .inside)), .moveSection(section: "s1a", parent: "s1", before: nil), "last among its own siblings")
        XCTAssertNil(nestedAct(.section("s1b"), .header("s1", .inside)), "already last in s1")
    }

    func testASectionDroppedBeforeOrAfterANestedOneTakesItsParent() {
        XCTAssertEqual(nestedAct(.section("s2"), .header("s1b", .before)), .moveSection(section: "s2", parent: "s1", before: "s1b"))
        XCTAssertEqual(nestedAct(.section("s2"), .header("s1a", .after)), .moveSection(section: "s2", parent: "s1", before: "s1b"), "before the next sibling")
        XCTAssertEqual(nestedAct(.section("s2"), .header("s1b", .after)), .moveSection(section: "s2", parent: "s1", before: nil), "after the last sibling: last")
        XCTAssertEqual(nestedAct(.section("s1b"), .header("s1a", .before)), .moveSection(section: "s1b", parent: "s1", before: "s1a"))
        XCTAssertNil(nestedAct(.section("s1a"), .header("s1b", .before)), "directly above s1b already")
        XCTAssertNil(nestedAct(.section("s1b"), .header("s1a", .after)), "directly after s1a already")
    }

    func testASectionDroppedBesideATopLevelOneLeavesItsParent() {
        XCTAssertEqual(nestedAct(.section("s1b"), .header("s2", .before)), .moveSection(section: "s1b", parent: nil, before: "s2"))
        XCTAssertEqual(nestedAct(.section("s1a"), .header("s3", .after)), .moveSection(section: "s1a", parent: nil, before: nil))
        XCTAssertEqual(nestedAct(.section("s3"), .header("s1", .after)), .moveSection(section: "s3", parent: nil, before: "s2"))
        XCTAssertEqual(nestedAct(.section("s1a"), .channels), .moveSection(section: "s1a", parent: nil, before: nil), "Channels is the top level, last")
        XCTAssertNil(nestedAct(.section("s3"), .channels), "already last at the top level")
    }

    /// A drop onto the section itself or any section under it is no drop: no act, so nothing highlights (design 5).
    func testASectionOnItselfOrADescendantIsNoDrop() {
        for band in [SidebarDrag.Band.before, .inside, .after] {
            for target in ["s1", "s1a", "s1b"] { XCTAssertNil(nestedAct(.section("s1"), .header(target, band)), "s1 on \(target) \(band)") }
        }
        XCTAssertNil(nestedAct(.section("s1a"), .header("s1a", .inside)))
        XCTAssertNotNil(nestedAct(.section("s1a"), .header("s1", .before)), "its parent is no descendant")
        XCTAssertNotNil(nestedAct(.section("s1a"), .header("s1b", .inside)), "nor is a sibling")
    }

    func testAChannelOnANestedHeaderGoesIntoThatSection() {
        XCTAssertEqual(nestedAct(.channel(Id.d), .header("s1b", .before)), .moveChannel(channel: Id.d, section: "s1b", before: nil))
        XCTAssertEqual(nestedAct(.channel(Id.a), .header("s1a", .inside)), .moveChannel(channel: Id.a, section: "s1a", before: nil))
        XCTAssertEqual(nestedAct(.channel(Id.d), .row(Id.b, below: false)), .moveChannel(channel: Id.d, section: "s1a", before: Id.b))
    }

    /// An empty section's `No channels` row takes a channel into the section, on either half, and a section as its last subsection, as the header's
    /// inside band does.
    func testAnEmptySectionsRowTakesAChannelAndASection() {
        let empty = SectionsModel.Tree(sections: [.init(id: "s1", name: "One", channels: [a]), .init(id: "s3", name: "Empty", channels: [])], rest: [d])
        let zone = SidebarDrag.Zone.empty("s3")
        XCTAssertEqual(zone.place(.channel(d), y: 25, height: 30), .empty("s3"))
        XCTAssertEqual(SidebarDrag.act(dragging: .channel(d), onto: zone.place(.channel(d), y: 5, height: 30), in: empty, current: true),
                       .moveChannel(channel: d, section: "s3", before: nil))
        XCTAssertEqual(SidebarDrag.act(dragging: .channel(a), onto: .empty("s3"), in: empty, current: true), .moveChannel(channel: a, section: "s3", before: nil))
        XCTAssertEqual(SidebarDrag.act(dragging: .section("s1"), onto: zone.place(.section("s1"), y: 5, height: 30), in: empty, current: true),
                       .moveSection(section: "s1", parent: "s3", before: nil))
        XCTAssertNil(SidebarDrag.act(dragging: .channel(d), onto: .empty("s3"), in: empty, current: false))
        XCTAssertNil(SidebarDrag.act(dragging: .section("s1"), onto: .empty("s3"), in: empty, current: false), "not current: no act")
    }

    /// A section on its own `No channels` row would sit in itself, which the refusal of the header bands already covers; a descendant's row cannot exist
    /// (a section with a subsection shows no such row) but is refused all the same, and so is the row of a section that is gone.
    func testASectionOnItsOwnOrADescendantsEmptyRowIsNoDrop() {
        XCTAssertNil(nestedAct(.section("s3"), .empty("s3")), "onto itself")
        XCTAssertNil(nestedAct(.section("s1"), .empty("s1a")), "onto a descendant")
        XCTAssertNil(nestedAct(.section("s1"), .empty("gone")), "onto a section that is not shown")
        XCTAssertEqual(nestedAct(.section("s1a"), .empty("s3")), .moveSection(section: "s1a", parent: "s3", before: nil), "a subsection moves out to another empty section")
    }

    func testTheItemSurvivesItsProvider() throws {
        for item in [SidebarDrag.Item.channel(a), .section("s1")] { XCTAssertEqual(try SidebarDrag.Item(data: item.data), item) }
        XCTAssertThrowsError(try SidebarDrag.Item(data: Data("x".utf8)))
    }
}
