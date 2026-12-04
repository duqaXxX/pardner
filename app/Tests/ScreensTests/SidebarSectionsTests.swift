// What the sidebar's section views decide without drawing (sidebar sections design 7): the lines under the header, the count a folded section carries,
// the alert of Remove and what the name field does when it loses the focus.
import Conversation
import DesignSystem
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
        let model = SectionsModel(conversation: conversation, defaults: MemoryDefaults()) { _ in .ended }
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
        XCTAssertNil(SectionsMenu.kept(nil, in: model))
    }

    /// A field hidden under a folded ancestor would keep `edit` set, which hides the sidebar's error line (gated on no edit open).
    func testAFieldOfASectionFoldedUnderItsAncestorCloses() {
        let model = rig([(0xA1, []), (0xA2, []), (0xA3, [])], parents: [0xA2: 0xA1])
        model.toggleFold(Self.hex(0xA1))
        XCTAssertNil(SectionsMenu.kept(.rename(section: Self.hex(0xA2)), in: model), "a rename of a section the fold hides closes")
        XCTAssertEqual(SectionsMenu.kept(.rename(section: Self.hex(0xA1)), in: model), .rename(section: Self.hex(0xA1)), "the folded section itself is shown")
        XCTAssertEqual(SectionsMenu.kept(.rename(section: Self.hex(0xA3)), in: model), .rename(section: Self.hex(0xA3)), "a section outside the fold stays")
        model.toggleFold(Self.hex(0xA1))
        XCTAssertEqual(SectionsMenu.kept(.rename(section: Self.hex(0xA2)), in: model), .rename(section: Self.hex(0xA2)), "unfolded, it is shown again")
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

    /// The alert of Remove names the section and says where its channels and subsections go; the name is shown as it is written.
    func testTheRemovalAlertNamesTheSection() {
        XCTAssertEqual(SectionsMenu.removalTitle("Work"), "Remove section \u{201C}Work\u{201D}?")
        XCTAssertEqual(SectionsMenu.removalTitle("50% \"off\" \\n"), "Remove section \u{201C}50% \"off\" \\n\u{201D}?")
        XCTAssertEqual(SectionsMenu.removalMessage, "Its channels go to Channels, and its sections move up one level.")
    }

    /// The name field commits on a lost focus as Return does, once: Return already sent it, Esc cancelled it, an empty or an unchanged name only closes it.
    private func loss(_ text: String, start: String = "", sent: Bool = false, cancelled: Bool = false, current: Bool = true,
                      live: Bool = true) -> SectionNameField.Loss {
        SectionNameField.loss(text: text, start: start, sent: sent, cancelled: cancelled, current: current, live: live)
    }

    func testALostFocusSendsANameOnceAndClosesAnEmptyOne() {
        XCTAssertEqual(loss("Work"), .send)
        XCTAssertEqual(loss(" Work "), .send, "the model judges the name, as it does for Return")
        XCTAssertEqual(loss("Work", sent: true), .none, "Return sent it: the focus the field loses after is no second act")
        XCTAssertEqual(loss("Work", cancelled: true), .none, "Esc sends nothing, and the closing field's lost focus is not a commit")
        XCTAssertEqual(loss("", cancelled: true), .none)
        XCTAssertEqual(loss(""), .close)
        XCTAssertEqual(loss("  \t\n"), .close, "a blank name is empty")
        XCTAssertEqual(loss("", sent: true), .none, "the act in flight keeps the field")
        XCTAssertEqual(loss("Work", current: false), .none, "Return is refused while the device is not current, and so is the lost focus")
        XCTAssertEqual(loss("", current: false), .close)
    }

    /// R1: a Rename field clicked away with the name as it started writes nothing.
    func testALostFocusWithTheNameUnchangedClosesWithNoAct() {
        XCTAssertEqual(loss("Work", start: "Work"), .close)
        XCTAssertEqual(loss("  Work\n", start: "Work"), .close, "trimmed, as the model trims")
        XCTAssertEqual(loss("Work", start: " Work "), .close)
        XCTAssertEqual(loss("Works", start: "Work"), .send, "a changed name is sent")
        XCTAssertEqual(loss("work", start: "Work"), .send, "a change of case is a change")
        XCTAssertEqual(loss("Work", start: "Work", current: false), .close, "closing writes nothing, so it needs no current device")
        XCTAssertEqual(loss("Work", start: "Work", sent: true), .none)
    }

    /// R2: a field the sidebar has closed or replaced neither sends nor closes: its `done` would close the edit that replaced it.
    func testALostFocusOfAFieldThatIsNoLongerTheLiveEditDoesNothing() {
        XCTAssertEqual(loss("Work", live: false), .none)
        XCTAssertEqual(loss("", live: false), .none, "an empty field's close would shut the new edit")
        XCTAssertEqual(loss("Work", start: "Work", live: false), .none)

        let model = rig([(0xA1, []), (0xA2, [])], parents: [0xA2: 0xA1])
        let rename = SectionEdit.rename(section: Self.hex(0xA1))
        XCTAssertTrue(SectionsMenu.live(rename, edit: rename, in: model))
        XCTAssertFalse(SectionsMenu.live(rename, edit: nil, in: model), "the sidebar closed it")
        XCTAssertFalse(SectionsMenu.live(rename, edit: .new(channel: nil), in: model), "another edit replaced it")
        XCTAssertFalse(SectionsMenu.live(.new(channel: Self.id(1)), edit: .new(channel: Self.id(2)), in: model), "New Section… of another channel replaced it")
        XCTAssertTrue(SectionsMenu.live(.new(channel: nil), edit: .new(channel: nil), in: model))
        XCTAssertFalse(SectionsMenu.live(.new(channel: nil, opening: 1), edit: .new(channel: nil, opening: 2), in: model), "the second New Section… request replaced the first field")
        let inner = SectionEdit.rename(section: Self.hex(0xA2))
        XCTAssertTrue(SectionsMenu.live(inner, edit: inner, in: model))
        model.toggleFold(Self.hex(0xA1))
        XCTAssertFalse(SectionsMenu.live(inner, edit: inner, in: model), "folded away: the sidebar is about to close it, and the field must not send before it does")
        let gone = SectionEdit.rename(section: Self.hex(0xA3))
        XCTAssertFalse(SectionsMenu.live(gone, edit: gone, in: model), "the section was removed")
    }

    /// P4: an act in flight does not hold the name back: the decision has no `working` input, so Return and a press outside queue the name like any act.
    /// A name sent already is never sent again (the press commits, then the focus it takes away asks once more).
    func testAPressThenTheLostFocusItCausesSendsTheNameOnce() {
        XCTAssertEqual(loss("Work"), .send, "the press outside")
        XCTAssertEqual(loss("Work", sent: true), .none, "the lost focus after it")
        XCTAssertEqual(loss("", start: "Work"), .close)
        XCTAssertEqual(loss("Work", live: false), .none, "the field was closed meanwhile")
    }

    /// P1/P5: the field reacts to the end of its own act; a field that is not there to show a refusal gives it to the sidebar's line.
    func testAFieldReactsToItsOwnActsEnd() {
        let rule = "Use up to 64 characters, with no hidden characters."
        func react(_ end: SectionsModel.End, live: Bool = true, cancelled: Bool = false) -> SectionNameField.Reaction {
            SectionNameField.reaction(to: end, live: live, cancelled: cancelled)
        }
        XCTAssertEqual(react(.made), .close)
        XCTAssertEqual(react(.made, live: false), .close, "its `done` leaves an edit that replaced it as it is")
        XCTAssertEqual(react(.made, cancelled: true), .none, "Esc closed it already")
        XCTAssertEqual(react(.notMade(rule)), .stay(rule), "open, with its text and the sentence under it")
        XCTAssertEqual(react(.notMade(nil)), .stay(nil))
        XCTAssertEqual(react(.notMade(rule), live: false), .sidebar(rule), "the field is closed or replaced: not under a new empty field")
        XCTAssertEqual(react(.notMade(rule), cancelled: true), .sidebar(rule))
        XCTAssertEqual(react(.notMade(nil), live: false), .none)
    }

    /// A press (left or right) is outside the field when it lands in the field's own window outside the part of the field that shows; a press inside, or in
    /// another window, is not. The monitor that asks is rendering-only (`ClickOutsideMonitor`): this decision is what a test can see without a window.
    func testAPressOutsideTheFieldInItsWindowIsOutside() {
        let field = CGRect(x: 10, y: 100, width: 200, height: 28)
        func outside(_ x: CGFloat, _ y: CGFloat, sameWindow: Bool = true) -> Bool {
            SectionNameField.pressIsOutside(at: CGPoint(x: x, y: y), field: field, sameWindow: sameWindow)
        }
        XCTAssertFalse(outside(100, 114), "inside the field")
        XCTAssertFalse(outside(10, 100), "the field's own corner")
        XCTAssertFalse(outside(209.5, 127.5), "the far edge, inside")
        XCTAssertTrue(outside(100, 60), "a row below")
        XCTAssertTrue(outside(100, 140), "above it")
        XCTAssertTrue(outside(5, 114), "the gutter left of it")
        XCTAssertTrue(outside(400, 114), "the conversation area")
        XCTAssertTrue(outside(210, 114), "the first point past the width")
        XCTAssertTrue(outside(100, 128), "the first point past the height")
        XCTAssertFalse(outside(400, 114, sameWindow: false), "another window is out of scope")
        XCTAssertFalse(outside(100, 114, sameWindow: false))
    }

    /// `visibleRect` inside SwiftUI's host views came back as the sidebar viewport in the view's coordinates, (-12, -360, 300, 400) for a view of (0, 0, 276, 28):
    /// the field is its bounds clipped by it, and nothing at all when none of it shows.
    func testTheFieldIsItsBoundsClippedByWhatIsVisible() {
        let bounds = CGRect(x: 0, y: 0, width: 276, height: 28)
        XCTAssertEqual(SectionNameField.shown(bounds: bounds, visible: bounds), bounds, "all of it shows")
        XCTAssertEqual(SectionNameField.shown(bounds: bounds, visible: CGRect(x: -12, y: -360, width: 300, height: 400)), bounds, "a viewport larger than the field")
        XCTAssertEqual(SectionNameField.shown(bounds: bounds, visible: CGRect(x: 0, y: 0, width: 276, height: 10)), CGRect(x: 0, y: 0, width: 276, height: 10), "scrolled partly out")
        XCTAssertNil(SectionNameField.shown(bounds: bounds, visible: CGRect(x: 0, y: 40, width: 276, height: 100)), "scrolled out of view")
        XCTAssertNil(SectionNameField.shown(bounds: bounds, visible: .zero), "an empty visible rect")
        XCTAssertNil(SectionNameField.shown(bounds: bounds, visible: .null))
        let field = SectionNameField.shown(bounds: bounds, visible: CGRect(x: -12, y: -360, width: 300, height: 400)) ?? .null
        XCTAssertTrue(SectionNameField.pressIsOutside(at: CGPoint(x: 100, y: 72), field: field, sameWindow: true), "a row below the field, inside the viewport")
        XCTAssertTrue(SectionNameField.pressIsOutside(at: CGPoint(x: 100, y: 5), field: .null, sameWindow: true), "nothing shows: outside")
        XCTAssertFalse(SectionNameField.pressIsOutside(at: CGPoint(x: 100, y: 5), field: .null, sameWindow: false), "another window")
    }

    /// K2: New Section… asked while a New Section field with text is open commits that text (the press on the menu) and opens a fresh field: the first field's
    /// completion closes only its own edit.
    func testEachNewSectionRequestIsAFieldOfItsOwn() {
        let first = SectionEdit.new(channel: nil, opening: 1), second = SectionEdit.new(channel: nil, opening: 2)
        XCTAssertNotEqual(first, second, "the same channel, two requests: two identities for `.id`")
        XCTAssertNotEqual(SectionEdit.new(channel: Self.id(1), opening: 1), SectionEdit.new(channel: Self.id(1), opening: 2))
        XCTAssertNil(SectionsMenu.afterDone(first, edit: first), "a field done closes its own edit")
        XCTAssertEqual(SectionsMenu.afterDone(first, edit: second), second, "the first field's completion leaves the new field open")
        XCTAssertNil(SectionsMenu.afterDone(first, edit: nil))
        XCTAssertEqual(SectionsMenu.afterDone(.rename(section: "a"), edit: second), second)
        XCTAssertNil(SectionsMenu.afterDone(.rename(section: "a"), edit: .rename(section: "a")))
    }

    /// K5: the Channels group takes one more gap above it when a section or the New Section field is drawn above it.
    func testTheChannelsGroupHasMoreSpaceOnlyBelowSections() {
        XCTAssertEqual(Sidebar.channelsTopPadding(sectionsShown: false, newSectionField: false), 0)
        XCTAssertEqual(Sidebar.channelsTopPadding(sectionsShown: true, newSectionField: false), PardnerMetrics.gap * 1.5)
        XCTAssertEqual(Sidebar.channelsTopPadding(sectionsShown: false, newSectionField: true), PardnerMetrics.gap * 1.5, "the top-level field with no section")
        XCTAssertEqual(Sidebar.channelsTopPadding(sectionsShown: true, newSectionField: true), PardnerMetrics.gap * 1.5)
    }

    /// R3: a channel's `…` shows only with an entry behind it: the channel's own, or the sections'.
    func testAChannelRowHasAMenuButtonOnlyWithEntries() {
        XCTAssertTrue(SectionsMenu.hasRowMenu(channelActions: true, sections: true))
        XCTAssertTrue(SectionsMenu.hasRowMenu(channelActions: true, sections: false))
        XCTAssertTrue(SectionsMenu.hasRowMenu(channelActions: false, sections: true))
        XCTAssertFalse(SectionsMenu.hasRowMenu(channelActions: false, sections: false), "a window with no pairing")
    }
}
