// What the sidebar's section views decide without drawing (sidebar sections design 7): the entries of a section's menu, the lines under the
// header and the count a folded section carries.
import Conversation
import Foundation
import ProtocolHost
@testable import Relay
@testable import Screens
import XCTest

@MainActor
final class SidebarSectionsTests: XCTestCase {
    private static func id(_ byte: UInt8) -> Data { Data(repeating: byte, count: 32) }
    private static func hex(_ byte: UInt8) -> String { id(byte).map { String(format: "%02x", $0) }.joined() }

    private final class MemoryDefaults: UserDefaults {
        init() { super.init(suiteName: nil)! }
        override func set(_ value: Any?, forKey key: String) {}
        override func stringArray(forKey key: String) -> [String]? { nil }
    }

    /// `parents` gives a section's parent by id byte; the sections are named `s` and their byte, in the content's order.
    private func rig(_ layout: [(UInt8, [UInt8])], parents: [UInt8: UInt8] = [:], current: Bool = true) -> SectionsModel {
        let conversation = ConversationModel()
        let model = SectionsModel(conversation: conversation, channels: ChannelsModel(devices: DevicesModel()), defaults: MemoryDefaults()) { _ in .ended }
        for (position, byte) in Set(layout.flatMap(\.1)).sorted().enumerated() {
            conversation.apply(.delivered([.object([
                "do": .string("message"), "position": .number(Double(position)), "channel": .bytes(Self.id(byte)), "sender": .bytes(Self.id(9)),
                "name": .bytes(Data([byte])), "time": .number(0), "kind": .number(2),
            ])]))
        }
        let sections: [HostValue] = layout.map { .object(["id": .string(Self.hex($0.0)), "name": .string("s\($0.0)"), "channels": .array($0.1.map { .string(Self.hex($0)) }),
                                                                  "parent": parents[$0.0].map { .string(Self.hex($0)) } ?? .null]) }
        conversation.apply(.arrangement(.object(["sections": .array(sections), "current": .bool(current), "behind": .bool(false), "notApplied": .bool(false)])))
        return model
    }

    func testAMiddleSectionOffersBothMovesAndAnEdgeOnlyOne() {
        let model = rig([(0xA1, [1]), (0xA2, []), (0xA3, [])])
        XCTAssertEqual(SectionsMenu.entries(model, channelsReady: true, section: Self.hex(0xA2)), .init(enabled: true, newChannel: true, up: true, down: true))
        XCTAssertEqual(SectionsMenu.entries(model, channelsReady: true, section: Self.hex(0xA1)), .init(enabled: true, newChannel: true, up: false, down: true))
        XCTAssertEqual(SectionsMenu.entries(model, channelsReady: true, section: Self.hex(0xA3)), .init(enabled: true, newChannel: true, up: true, down: false))
    }

    func testEveryCommandIsOffWhileTheDeviceIsNotCurrent() {
        let model = rig([(0xA1, []), (0xA2, [])], current: false)
        XCTAssertEqual(SectionsMenu.entries(model, channelsReady: true, section: Self.hex(0xA1)), .init(enabled: false, newChannel: false, up: false, down: true))
    }

    func testNewChannelWaitsForTheChannelsToBeReady() {
        let model = rig([(0xA1, [])])
        XCTAssertEqual(SectionsMenu.entries(model, channelsReady: false, section: Self.hex(0xA1)), .init(enabled: true, newChannel: false, up: false, down: false))
    }

    func testTheLinesSayWhyTheCommandsAreOff() {
        XCTAssertEqual(SectionsMenu.line(current: false, behind: false, notApplied: false), "Reading your sections…")
        XCTAssertEqual(SectionsMenu.line(current: false, behind: true, notApplied: false), "Your sections from your other devices are still being read.")
        XCTAssertEqual(SectionsMenu.line(current: true, behind: false, notApplied: true), "A change to your sections was not applied: another device changed them first.")
        XCTAssertNil(SectionsMenu.line(current: true, behind: false, notApplied: false))
        // Not current wins: the not-applied line waits until the device has read everything.
        XCTAssertEqual(SectionsMenu.line(current: false, behind: false, notApplied: true), "Reading your sections…")
    }

    func testARenameOfASectionThatIsGoneCloses() {
        let model = rig([(0xA1, [])])
        XCTAssertEqual(SectionsMenu.kept(.rename(section: Self.hex(0xA1)), in: model), .rename(section: Self.hex(0xA1)))
        XCTAssertNil(SectionsMenu.kept(.rename(section: Self.hex(0xA2)), in: model))
        XCTAssertEqual(SectionsMenu.kept(.new(channel: nil), in: model), .new(channel: nil))
        XCTAssertEqual(SectionsMenu.kept(.new(channel: nil, parent: Self.hex(0xA1)), in: model), .new(channel: nil, parent: Self.hex(0xA1)))
        XCTAssertNil(SectionsMenu.kept(.new(channel: nil, parent: Self.hex(0xA2)), in: model), "the field of a new section inside a section that is gone closes")
        XCTAssertNil(SectionsMenu.kept(nil, in: model))
    }

    /// A field hidden under a folded ancestor would keep `edit` set, which hides the sidebar's error line (gated on no edit open).
    func testAFieldOfASectionFoldedUnderItsAncestorCloses() {
        let model = rig([(0xA1, []), (0xA2, []), (0xA3, [])], parents: [0xA2: 0xA1])
        model.toggleFold(Self.hex(0xA1))
        XCTAssertNil(SectionsMenu.kept(.rename(section: Self.hex(0xA2)), in: model), "a rename of a section the fold hides closes")
        XCTAssertNil(SectionsMenu.kept(.new(channel: nil, parent: Self.hex(0xA2)), in: model), "so does a new section inside it")
        XCTAssertEqual(SectionsMenu.kept(.rename(section: Self.hex(0xA1)), in: model), .rename(section: Self.hex(0xA1)), "the folded section itself is shown")
        XCTAssertEqual(SectionsMenu.kept(.new(channel: nil, parent: Self.hex(0xA1)), in: model), .new(channel: nil, parent: Self.hex(0xA1)))
        XCTAssertEqual(SectionsMenu.kept(.rename(section: Self.hex(0xA3)), in: model), .rename(section: Self.hex(0xA3)), "a section outside the fold stays")
        model.toggleFold(Self.hex(0xA1))
        XCTAssertEqual(SectionsMenu.kept(.rename(section: Self.hex(0xA2)), in: model), .rename(section: Self.hex(0xA2)), "unfolded, it is shown again")
    }

    func testTheFieldOfANewSectionInsideSitsAfterTheLastSubsectionShown() {
        // A1 holds A2 (which holds A3) and A4; A5 is a second top-level section.
        let model = rig([(0xA1, []), (0xA2, []), (0xA3, []), (0xA4, []), (0xA5, [])], parents: [0xA2: 0xA1, 0xA3: 0xA2, 0xA4: 0xA1])
        XCTAssertEqual(SectionsMenu.lastShown(under: Self.hex(0xA1), in: model.visible), Self.hex(0xA4), "after the subsections, the deepest last line included")
        XCTAssertEqual(SectionsMenu.lastShown(under: Self.hex(0xA2), in: model.visible), Self.hex(0xA3))
        XCTAssertEqual(SectionsMenu.lastShown(under: Self.hex(0xA4), in: model.visible), Self.hex(0xA4), "a section with no subsection: its own lines")
        XCTAssertEqual(SectionsMenu.lastShown(under: Self.hex(0xA5), in: model.visible), Self.hex(0xA5), "the last section of the list")
        model.toggleFold(Self.hex(0xA2))
        XCTAssertEqual(SectionsMenu.lastShown(under: Self.hex(0xA2), in: model.visible), Self.hex(0xA2), "folded, its subsections are not shown")
        XCTAssertEqual(SectionsMenu.lastShown(under: Self.hex(0xA1), in: model.visible), Self.hex(0xA4))
        XCTAssertNil(SectionsMenu.lastShown(under: Self.hex(0xA3), in: model.visible), "a parent that is not shown has no place")
    }

    func testAFoldedSectionCountsTheSessionsWaitingInItsChannels() throws {
        let sample = Samples.model()
        let quiet = Data(repeating: 0x55, count: 32)
        var model = sample.model
        model.take(view: .object([
            "do": .string("message"), "position": .number(500), "channel": .bytes(quiet), "sender": .bytes(Samples.bob),
            "name": .bytes(Data(repeating: 7, count: 16)), "epoch": .bytes(Data(repeating: 9, count: 32)), "time": .number(1_763_600_000_000),
            "kind": .number(1), "to": .null, "blobs": .array([]), "files": .array([]), "re": .null, "again": .bool(false), "text": .string(#"{"markdown":"Hi."}"#),
        ]))
        let waiting = try XCTUnwrap(Sidebar.waitingCount(try XCTUnwrap(model.channels[sample.channel])))
        let both = SectionsModel.Group(id: "a", name: "Work", channels: [sample.channel, quiet])
        let quiets = SectionsModel.Group(id: "b", name: "Quiet", channels: [quiet]), empty = SectionsModel.Group(id: "c", name: "Empty", channels: [])
        let tree = SectionsModel.Tree(sections: [both, quiets, empty], rest: [])
        XCTAssertEqual(SectionsMenu.waiting(both, in: tree, model: model), waiting)
        XCTAssertNil(SectionsMenu.waiting(quiets, in: tree, model: model))
        XCTAssertNil(SectionsMenu.waiting(empty, in: tree, model: model))
        // A folded section hides its subsections too: their sessions count in its pill, and a sibling's or a parent's do not.
        let nested = SectionsModel.Tree(sections: [quiets, SectionsModel.Group(id: "d", name: "Inside", channels: [sample.channel], parent: "b", depth: 1), empty], rest: [])
        XCTAssertEqual(SectionsMenu.waiting(quiets, in: nested, model: model), waiting, "the subsection's session")
        XCTAssertEqual(SectionsMenu.waiting(nested.sections[1], in: nested, model: model), waiting)
        XCTAssertNil(SectionsMenu.waiting(empty, in: nested, model: model), "the next top-level section is no subsection")
    }

    func testASectionMenuAmongSiblings() {
        // 0xA1 holds 0xA2 and 0xA3; 0xA4 is a top-level sibling.
        let model = rig([(0xA1, []), (0xA2, []), (0xA3, []), (0xA4, [])], parents: [0xA2: 0xA1, 0xA3: 0xA1])
        XCTAssertEqual(SectionsMenu.entries(model, channelsReady: true, section: Self.hex(0xA2)), .init(enabled: true, newChannel: true, up: false, down: true))
        XCTAssertEqual(SectionsMenu.entries(model, channelsReady: true, section: Self.hex(0xA3)), .init(enabled: true, newChannel: true, up: true, down: false))
        XCTAssertEqual(SectionsMenu.entries(model, channelsReady: true, section: Self.hex(0xA1)), .init(enabled: true, newChannel: true, up: false, down: true), "the sections inside it are no siblings")
    }

    /// Move to Section lists every section but the one moved and those inside it, indented as the sidebar draws them, then Top Level; the place the section
    /// already sits in is off.
    func testMoveToSectionListsNoSectionInsideTheOneMoved() {
        // Drawn: 0xA1, its 0xA2 (with 0xA3 inside) and 0xA4, then 0xA5.
        let model = rig([(0xA1, []), (0xA2, []), (0xA3, []), (0xA4, []), (0xA5, [])], parents: [0xA2: 0xA1, 0xA3: 0xA2, 0xA4: 0xA1])
        let tree = model.tree
        func target(_ id: UInt8?, _ label: String, _ enabled: Bool = true) -> SectionsMenu.Target { .init(id: id.map(Self.hex), label: label, enabled: enabled) }
        XCTAssertEqual(SectionsMenu.targets(tree, moving: Self.hex(0xA2)),
                       [target(0xA1, "s161", false), target(0xA4, "\u{2003}s164"), target(0xA5, "s165"), target(nil, "Top Level")], "A2 and A3 are out; A1 is its own parent")
        XCTAssertEqual(SectionsMenu.targets(tree, moving: Self.hex(0xA5)).map(\.label), ["s161", "\u{2003}s162", "\u{2003}\u{2003}s163", "\u{2003}s164", "Top Level"])
        XCTAssertEqual(SectionsMenu.targets(tree, moving: Self.hex(0xA5)).last, target(nil, "Top Level", false), "already at the top level")
        XCTAssertEqual(SectionsMenu.targets(tree, moving: Self.hex(0xA1)), [target(0xA5, "s165"), target(nil, "Top Level", false)], "everything under A1 is out")
        XCTAssertEqual(SectionsMenu.targets(tree, moving: Self.hex(0xA3)).first(where: { $0.id == Self.hex(0xA2) })?.enabled, false, "A3's own parent")
    }
}
