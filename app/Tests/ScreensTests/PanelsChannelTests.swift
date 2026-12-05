// The hidden Panels channel (files and GitHub panels design, section 4, D5 and R3-6): the arrangement's `panels` field as the reading shows it, the
// channel kept out of every list, and the resolution that reuses, checks and makes it. The link's three answers are stand-ins that record their calls.
@testable import Conversation
import Foundation
import ProtocolHost
@testable import Relay
@testable import Screens
import XCTest

/// Holds a creation until the test lets it go, so that two calls can be inside their await together.
private actor PanelGate {
    private var isOpen = false
    private var waiting: [CheckedContinuation<Void, Never>] = []
    func wait() async { if !isOpen { await withCheckedContinuation { waiting.append($0) } } }
    func open() { isOpen = true; waiting.forEach { $0.resume() }; waiting = [] }
}

@MainActor
final class PanelsChannelTests: XCTestCase {
    private static func id(_ byte: UInt8) -> Data { Data(repeating: byte, count: 32) }
    private static func hex(_ byte: UInt8) -> String { id(byte).map { String(format: "%02x", $0) }.joined() }
    private let named = id(0x50), other = id(0x51), made = id(0x52)

    private final class MemoryDefaults: UserDefaults {
        init() { super.init(suiteName: nil)! }
        override func set(_ value: Any?, forKey key: String) {}
        override func stringArray(forKey key: String) -> [String]? { nil }
    }

    /// What the stand-ins of the link did and what they answer.
    private final class Calls {
        var created: [String] = []
        var written: [Data] = []
        var alone: Set<Data> = []
        /// What the link says it holds of the Panels shape (made by the person, alone, named `panels`), in no order; the names asked for.
        var found: [Data] = []
        var asked: [String] = []
        var creations: [CreateOutcome] = []
        var writeOutcome = SendOutcome.queued(name: Data([1]))
        var gate: PanelGate?
        /// Run while the link answers `found`: the reading goes on applying what the link delivers.
        var whileFound: (() -> Void)?
        /// The channels whose history was read, and what each further page of it delivers, newest first: a page is applied only while `enough` has not settled the question.
        var read: [Data] = []
        var pages: [() -> Void] = []
        /// The link could not ask a page (not ready, refused, or cut by a restart).
        var readFails = false
        /// The channels whose history cannot be asked, the others being read.
        var unreadable: Set<Data> = []
    }

    private struct Rig {
        let conversation: ConversationModel
        let panels: PanelsChannel
        let calls: Calls
    }

    private func rig(current: Bool = true, panels field: UInt8? = nil, alone: Set<Data> = [], found: [Data] = []) -> Rig {
        let conversation = ConversationModel(), calls = Calls()
        calls.alone = alone
        calls.found = found
        calls.creations = [.created(channel: made)]
        let panels = PanelsChannel(conversation: conversation, create: { name in
            calls.created.append(name)
            await calls.gate?.wait()
            return calls.creations.isEmpty ? .refused("busy") : calls.creations.removeFirst()
        }, write: { channel in
            calls.written.append(channel)
            return calls.writeOutcome
        }, alone: { calls.alone.contains($0) }, found: { name in
            calls.asked.append(name)
            calls.whileFound?()
            return calls.found
        }, read: { channel, enough in
            calls.read.append(channel)
            if calls.readFails || calls.unreadable.contains(channel) { return false }
            while !calls.pages.isEmpty, !enough() { calls.pages.removeFirst()() }
            return true
        })
        panels.retryAfter = .milliseconds(1)
        let rig = Rig(conversation: conversation, panels: panels, calls: calls)
        tell(rig, panels: field, current: current)
        return rig
    }

    private func tell(_ rig: Rig, panels: UInt8?, current: Bool = true, sections: HostValue = .null) {
        rig.conversation.apply(.arrangement(.object(["sections": sections, "panels": panels.map { .string(Self.hex($0)) } ?? .null,
                                                     "current": .bool(current), "behind": .bool(false), "notApplied": .bool(false)])))
    }

    private func hold(_ rig: Rig, _ bytes: UInt8...) {
        for (position, byte) in bytes.enumerated() {
            rig.conversation.apply(.delivered([.object([
                "do": .string("message"), "position": .number(Double(position)), "channel": .bytes(Self.id(byte)), "sender": .bytes(Self.id(9)),
                "name": .bytes(Data([byte])), "time": .number(0), "kind": .number(2),
            ])]))
        }
    }

    // MARK: the reading

    func testTheArrangementShowsTheChannelItNamesAndForgetsItOnAReset() {
        let r = rig()
        XCTAssertNil(r.conversation.reading.arrangement.panels)
        tell(r, panels: 0x50)
        XCTAssertEqual(r.conversation.reading.arrangement.panels, named)
        tell(r, panels: nil)
        XCTAssertNil(r.conversation.reading.arrangement.panels, "the field is gone")
        tell(r, panels: 0x50)
        r.conversation.apply(.reset)
        XCTAssertNil(r.conversation.reading.arrangement.panels, "a new connection reads it again")
    }

    func testAFieldThatIsNoIdIsNoChannel() {
        let r = rig()
        r.conversation.apply(.arrangement(.object(["sections": .null, "panels": .string("zz"), "current": .bool(true), "behind": .bool(false), "notApplied": .bool(false)])))
        XCTAssertNil(r.conversation.reading.arrangement.panels)
    }

    // MARK: hidden from every list

    func testThePanelsChannelIsInNoSidebarListAndHasNoNameToCollideWith() {
        let r = rig(panels: 0x50)
        hold(r, 0x50, 3, 4)
        let sections = SectionsModel(conversation: r.conversation, defaults: MemoryDefaults()) { _ in .ended }
        tell(r, panels: 0x50, sections: .array([.object(["id": .string(Self.hex(0xA1)), "name": .string("Work"), "channels": .array([.string(Self.hex(0x50)), .string(Self.hex(3))])])]))
        XCTAssertEqual(sections.tree.sections.first?.channels, [Self.id(3)], "not in a section, should another Mac have put it there")
        XCTAssertEqual(sections.tree.rest, [Self.id(4)])
        XCTAssertEqual(MainWindow.ordered(r.conversation.reading), [Self.id(3), Self.id(4)])
        XCTAssertNotNil(r.conversation.reading.channels[named], "the model still holds it: the panels read their answers there")
        r.conversation.apply(.names(.object(["do": .string("names"), "names": .array([
            .object(["kind": .number(14), "target": .bytes(named), "name": .string("panels")]),
            .object(["kind": .number(14), "target": .bytes(Self.id(3)), "name": .string("docs")]),
        ])])))
        XCTAssertEqual(r.conversation.reading.channelNames, [Self.id(3): "docs"], "a channel the person makes may be called panels")
    }

    // MARK: ensure

    func testTheChannelTheArrangementNamesIsUsedWhileThePersonIsAlone() async {
        let r = rig(panels: 0x50, alone: [named])
        let target = await r.panels.target()
        XCTAssertEqual(target, .channel(named))
        XCTAssertTrue(r.calls.created.isEmpty)
        XCTAssertTrue(r.calls.written.isEmpty, "the field already names it")
    }

    func testAChannelWithAnotherMemberIsLeftAndANewOneIsMadeAndNamed() async {
        let r = rig(panels: 0x50, alone: [])
        let target = await r.panels.target()
        XCTAssertEqual(target, .channel(made))
        XCTAssertEqual(r.calls.created, ["panels"])
        XCTAssertEqual(r.calls.written, [made], "the arrangement's field is rewritten")
    }

    func testNoFieldMakesTheChannelOnceAndNamesIt() async {
        let r = rig()
        let first = await r.panels.target()
        r.calls.alone = [made] // the link tells it alone at once: it is the channel being created
        let second = await r.panels.target()
        XCTAssertEqual([first, second], [.channel(made), .channel(made)])
        XCTAssertEqual(r.calls.created, ["panels"], "made once")
        XCTAssertEqual(r.calls.written, [made, made], "the second call writes the field again: it has not come back from the link yet")
    }

    func testAFieldThatLostToAnotherMacsSectionEditIsWrittenAgain() async {
        let r = rig(alone: [made])
        _ = await r.panels.target() // makes it
        tell(r, panels: nil) // the arrangement comes back without the field
        r.calls.written = []
        let target = await r.panels.target()
        XCTAssertEqual(target, .channel(made))
        XCTAssertEqual(r.calls.created, ["panels"])
        XCTAssertEqual(r.calls.written, [made])
        tell(r, panels: 0x52)
        r.calls.written = []
        _ = await r.panels.target()
        XCTAssertTrue(r.calls.written.isEmpty, "named: nothing to write")
    }

    func testTheArrangementsChannelWinsOverTheOneThisMacMade() async {
        let r = rig(alone: [made, named])
        _ = await r.panels.target() // makes `made`
        tell(r, panels: 0x50) // another Mac's field won
        let target = await r.panels.target()
        XCTAssertEqual(target, .channel(named), "two Macs creating at once keep the one the arrangement names")
        XCTAssertEqual(r.calls.created, ["panels"])
    }

    func testNothingIsMadeBeforeEveryKind17IsRead() async {
        let r = rig(current: false)
        let target = await r.panels.target()
        XCTAssertEqual(target, .unavailable(PanelsChannel.Words.notRead))
        XCTAssertTrue(r.calls.created.isEmpty, "a field still to come would be made twice")
    }

    func testAKnownChannelIsUsedBeforeEveryKind17IsRead() async {
        let r = rig(current: false, panels: 0x50, alone: [named])
        let target = await r.panels.target()
        XCTAssertEqual(target, .channel(named))
        XCTAssertTrue(r.calls.written.isEmpty, "no act while the device is not current")
    }

    func testABusyCreationIsAskedAgain() async {
        let r = rig()
        r.calls.creations = [.refused("busy"), .refused("busy"), .created(channel: made)]
        let target = await r.panels.target()
        XCTAssertEqual(target, .channel(made))
        XCTAssertEqual(r.calls.created.count, 3)
    }

    func testACreationThatStaysBusyOrFailsGivesTheSentence() async {
        let r = rig()
        r.panels.attempts = 3
        r.calls.creations = []
        let busy = await r.panels.target()
        XCTAssertEqual(busy, .unavailable(PanelsChannel.Words.notMade))
        XCTAssertEqual(r.calls.created.count, 3, "it asks the number of times and no more")
        for outcome in [CreateOutcome.refused("not-ready"), .ended] {
            r.calls.created = []
            r.calls.creations = [outcome]
            let target = await r.panels.target()
            XCTAssertEqual(target, .unavailable(PanelsChannel.Words.notMade), "\(outcome)")
            XCTAssertEqual(r.calls.created.count, 1, "no other refusal is asked again")
        }
    }

    func testCallsThatOverlapMakeOneChannel() async {
        let r = rig()
        let gate = PanelGate()
        r.calls.gate = gate
        let first = Task { await r.panels.target() }
        let second = Task { await r.panels.target() }
        while r.calls.created.isEmpty { await Task.yield() }
        await gate.open()
        let both = await [first.value, second.value]
        XCTAssertEqual(both, [.channel(made), .channel(made)])
        XCTAssertEqual(r.calls.created, ["panels"])
    }

    func testAnActThatFailsLeavesTheChannelUsableAndTheFieldToBeWrittenAgain() async {
        let r = rig()
        r.calls.writeOutcome = .refused("not-ready")
        let target = await r.panels.target()
        XCTAssertEqual(target, .channel(made))
        r.calls.alone = [made]
        r.calls.writeOutcome = .queued(name: Data([1]))
        r.calls.written = []
        _ = await r.panels.target()
        XCTAssertEqual(r.calls.written, [made], "the next opening writes it")
        XCTAssertEqual(r.calls.created, ["panels"])
    }

    // MARK: reuse

    /// A state of the bot in `channel`: the channel then has a folder and a bot bound (kind 8 of one of the person's own bots).
    private func bind(_ rig: Rig, in channel: Data, bot: Data = id(0x0B)) {
        rig.conversation.setOwnBots([bot])
        let content = ["folder": "/srv/code/demo", "state": "usable", "defaults": ["model": "m", "effort": "e", "mode": "normal"], "working": []] as [String: Any]
        rig.conversation.apply(.delivered([.object([
            "do": .string("message"), "position": .number(0), "channel": .bytes(channel), "sender": .bytes(bot), "name": .bytes(Data(repeating: 1, count: 16)),
            "epoch": .bytes(Self.id(9)), "time": .number(1_700_000_000_000), "kind": .number(8), "to": .null, "blobs": .array([]), "again": .bool(false), "re": .null,
            "files": .array([]), "text": .string(String(decoding: try! JSONSerialization.data(withJSONObject: content), as: UTF8.self)),
        ])]))
    }

    /// A message of `channel` as the link delivers it, `text` being the opened body (nil: delivered and not opened yet).
    @discardableResult
    private func put(_ rig: Rig, in channel: Data, at position: Int, kind: Int, from sender: Data = id(9), json: [String: Any]? = nil, re: MessageRef? = nil) -> MessageRef {
        let name = Data(repeating: UInt8(position), count: 16)
        var view: [String: HostValue] = [
            "do": .string("message"), "position": .number(Double(position)), "channel": .bytes(channel), "sender": .bytes(sender), "name": .bytes(name),
            "epoch": .bytes(Self.id(9)), "time": .number(1_700_000_000_000), "kind": .number(Double(kind)), "to": .null, "blobs": .array([]), "files": .array([]),
            "again": .bool(false), "re": re.map { .object(["device": .bytes($0.device), "name": .bytes($0.name)]) } ?? .null,
        ]
        if let json { view["text"] = .string(String(decoding: try! JSONSerialization.data(withJSONObject: json), as: UTF8.self)) }
        rig.conversation.apply(.delivered([.object(view)]))
        return MessageRef(device: sender, name: name)
    }

    /// A panel's request and its bot's answer, the whole traffic of a Panels channel.
    private func panelTraffic(_ rig: Rig, in channel: Data) {
        let request = put(rig, in: channel, at: 1, kind: 2, json: ["text": "/files", "open": true, "panel": "files"])
        put(rig, in: channel, at: 2, kind: 5, from: Self.id(0x0B), json: ["markdown": "", "panel": "files"], re: request)
        put(rig, in: channel, at: 3, kind: 2, from: Self.id(0x0C), json: ["text": "/open", "panel": "open"]) // hidden from any sender
    }

    /// The kind 14 that names a channel, as a light start delivers it: the only message of a channel not shown.
    private func name(_ rig: Rig, in channel: Data, at position: Int = 0) {
        put(rig, in: channel, at: position, kind: 14, json: ["name": "panels"])
    }

    func testAChannelAppsOwnNameIsTheOnlyMessageTheStartDeliversAndTheChannelIsReused() async {
        // The app lost its record of the channel it made: its name (kind 14) is all the light start brought of it, and its history holds panel traffic alone.
        let r = rig(alone: [other], found: [other])
        name(r, in: other)
        r.calls.pages = [{ [self] in panelTraffic(r, in: other) }]
        let target = await r.panels.target()
        XCTAssertEqual(target, .channel(other), "the channel is reused")
        XCTAssertTrue(r.calls.created.isEmpty, "no second hidden channel")
        XCTAssertEqual(r.calls.written, [other])
        XCTAssertEqual(r.calls.read, [other], "its history was read before it was chosen")
    }

    func testOnlyAKind14NameIsNoOrdinaryMessageAndAnyOtherKindIs() {
        // A light start delivers a channel not shown its name (kind 14) alone; kinds 15 to 17 never reach a channel not shown, so they are not taken for panel traffic.
        let r = rig()
        let named = Self.id(0x7E)
        put(r, in: named, at: 0, kind: 14, json: [:])
        XCTAssertEqual(r.conversation.reading.channels[named]?.holdsOnlyPanelMessages(), true, "kind 14")
        let unopened = Self.id(0x7D)
        put(r, in: unopened, at: 0, kind: 14)
        XCTAssertEqual(r.conversation.reading.channels[unopened]?.holdsOnlyPanelMessages(), true, "a name counts whether its body is opened or not")
        for kind in [13, 15, 16, 17] {
            let channel = Self.id(UInt8(0x70 + kind))
            put(r, in: channel, at: 0, kind: kind, json: [:])
            XCTAssertEqual(r.conversation.reading.channels[channel]?.holdsOnlyPanelMessages(), false, "kind \(kind)")
        }
    }

    func testAChannelWithOnlyItsNameAndNothingOlderIsReused() async {
        let r = rig(alone: [other], found: [other])
        name(r, in: other)
        let target = await r.panels.target()
        XCTAssertEqual(target, .channel(other))
        XCTAssertEqual(r.calls.read, [other], "the name alone does not say the channel holds nothing else")
    }

    func testAHandMadeChannelCalledPanelsIsNotTakenOverWhenItsOrdinaryMessageIsInTheHistory() async {
        // C-hand: the light start delivers a channel not shown its name and nothing of what a person wrote there; the name alone must not make it look empty.
        let r = rig(alone: [other], found: [other])
        name(r, in: other, at: 5)
        r.calls.pages = [{ [self] in put(r, in: other, at: 1, kind: 2, json: ["text": "my notes"]) }]
        let target = await r.panels.target()
        XCTAssertEqual(target, .channel(made), "a channel with a message of the person is left as it is")
        XCTAssertEqual(r.calls.created, ["panels"])
        XCTAssertEqual(r.calls.written, [made], "the channel with messages is not named")
    }

    func testTheHistoryIsReadNoFurtherOnceAnOrdinaryMessageIsSeen() async {
        let r = rig(alone: [other], found: [other])
        name(r, in: other, at: 9)
        r.calls.pages = [{ [self] in put(r, in: other, at: 5, kind: 2, json: ["text": "my notes"]) }, { XCTFail("an older page is asked for a channel already known to be an ordinary one") }]
        _ = await r.panels.target()
        XCTAssertEqual(r.calls.pages.count, 1, "the older page is left unread")
    }

    func testAnOrdinaryMessageOnAnOlderPageStillCountsAfterPanelTrafficOnANewerOne() async {
        let r = rig(alone: [other], found: [other])
        name(r, in: other, at: 9)
        r.calls.pages = [{ [self] in panelTraffic(r, in: other) }, { [self] in put(r, in: other, at: 0, kind: 2, json: ["text": "my notes"]) }]
        let target = await r.panels.target()
        XCTAssertEqual(target, .channel(made))
        XCTAssertTrue(r.calls.pages.isEmpty, "both pages were read")
    }

    func testAChannelWhoseHistoryCouldNotBeReadIsNeitherTakenNorReplacedByANewOne() async {
        // Unknown is not empty, and a new channel made for every failed read would pile up hidden channels.
        let r = rig(alone: [other], found: [other])
        name(r, in: other)
        r.calls.readFails = true
        let target = await r.panels.target()
        XCTAssertEqual(target, .unavailable(PanelsChannel.Words.notRead))
        XCTAssertTrue(r.calls.created.isEmpty)
        XCTAssertTrue(r.calls.written.isEmpty)
        r.calls.readFails = false
        let again = await r.panels.target()
        XCTAssertEqual(again, .channel(other), "the next request reads it again")
    }

    func testAChannelWhoseHistoryCouldNotBeReadDoesNotEndTheSearchOfTheNextOne() async {
        let (first, second) = (Self.id(0x61), Self.id(0x62))
        let r = rig(alone: [first, second], found: [second, first])
        name(r, in: first)
        name(r, in: second)
        r.calls.unreadable = [first]
        let target = await r.panels.target()
        XCTAssertEqual(target, .channel(second), "the next candidate is tried")
        XCTAssertEqual(r.calls.read, [first, second])
        XCTAssertTrue(r.calls.created.isEmpty)
    }

    func testAnUnreadableCandidateWithNoOtherTakenGivesTheSentenceAndMakesNoChannel() async {
        let (first, second) = (Self.id(0x61), Self.id(0x62))
        let r = rig(alone: [first, second], found: [first, second])
        name(r, in: first)
        put(r, in: second, at: 1, kind: 2, json: ["text": "notes for later"])
        r.calls.unreadable = [first]
        let target = await r.panels.target()
        XCTAssertEqual(target, .unavailable(PanelsChannel.Words.notRead), "one could not be read, so unknown is not empty")
        XCTAssertTrue(r.calls.created.isEmpty)
    }

    func testACandidateThePersonIsNoLongerAloneInAfterItsReadIsNotTaken() async {
        let r = rig(alone: [other], found: [other])
        name(r, in: other)
        r.calls.pages = [{ [self] in panelTraffic(r, in: other); r.calls.alone = [] }] // a member joined while the pages were asked
        let target = await r.panels.target()
        XCTAssertEqual(target, .channel(made), "the channel is checked again after the read")
        XCTAssertEqual(r.calls.created, ["panels"])
        XCTAssertEqual(r.calls.written, [made])
    }

    func testACandidateWhoseEntryLeftTheReadingDuringItsReadIsNotTaken() async {
        let r = rig(alone: [other], found: [other])
        name(r, in: other)
        r.calls.pages = [{ [self] in
            panelTraffic(r, in: other)
            r.conversation.apply(.delivered([.object(["do": .string("deletion"), "channel": .bytes(other), "scope": .string("channel")])]))
        }]
        let target = await r.panels.target()
        XCTAssertNil(r.conversation.reading.channels[other])
        XCTAssertEqual(target, .channel(made), "a channel the reading no longer holds is not the one that was read")
        XCTAssertEqual(r.calls.created, ["panels"])
    }

    func testTheHistoryOfAChannelTheReadingAlreadyKnowsToBeOrdinaryIsNotRead() async {
        let (talked, empty) = (Self.id(0x61), Self.id(0x62))
        let r = rig(alone: [talked, empty], found: [talked, empty])
        name(r, in: talked)
        put(r, in: talked, at: 1, kind: 2, json: ["text": "notes for later"])
        let target = await r.panels.target()
        XCTAssertEqual(target, .channel(empty))
        XCTAssertTrue(r.calls.read.isEmpty, "no request to the relay for a channel the reading has already ruled out; and none for one the reading holds no message of")
    }

    func testAChannelWithABotBoundIsNotReadEither() async {
        let r = rig(alone: [other], found: [other])
        bind(r, in: other)
        _ = await r.panels.target()
        XCTAssertTrue(r.calls.read.isEmpty)
    }

    func testAChannelOfThePanelsShapeIsReusedAndNamedBeforeAnotherIsMade() async {
        // A name lost (another Mac's sections edit won, a write refused), and this Mac never used the channel: a relaunch, or a second Mac.
        let r = rig(alone: [other], found: [other])
        let target = await r.panels.target()
        XCTAssertEqual(target, .channel(other))
        XCTAssertTrue(r.calls.created.isEmpty, "no second channel")
        XCTAssertEqual(r.calls.written, [other], "the name is written back")
        XCTAssertEqual(r.calls.asked, [PanelsChannel.name])
        let allowed = await r.panels.allows(other)
        XCTAssertTrue(allowed, "a request may go to it")
    }

    func testTheLowestIdOfTwoIsTheOneEveryMacChooses() async {
        for found in [[Self.id(0x62), Self.id(0x61)], [Self.id(0x61), Self.id(0x62)]] {
            let r = rig(alone: Set(found), found: found)
            let target = await r.panels.target()
            XCTAssertEqual(target, .channel(Self.id(0x61)), "\(found.map(\.first!))")
            XCTAssertEqual(r.calls.written, [Self.id(0x61)])
        }
    }

    func testAChannelAnotherPersonJoinedIsNotReusedAndANewOneIsMade() async {
        let r = rig(alone: [], found: [other])
        let target = await r.panels.target()
        XCTAssertEqual(target, .channel(made))
        XCTAssertEqual(r.calls.created, ["panels"])
    }

    func testAChannelWithABotBoundIsNotReusedButAnotherOneOfTheShapeIs() async {
        let (bound, free) = (Self.id(0x61), Self.id(0x62))
        let r = rig(alone: [bound, free], found: [bound, free])
        bind(r, in: bound)
        XCTAssertNotNil(r.conversation.reading.channels[bound]?.bound.first, "the stand-in state binds the channel")
        let target = await r.panels.target()
        XCTAssertEqual(target, .channel(free), "the lower id has a folder: the next one is taken")
        XCTAssertTrue(r.calls.created.isEmpty)
        let alone = rig(alone: [bound], found: [bound])
        bind(alone, in: bound)
        let made = await alone.panels.target()
        XCTAssertEqual(made, .channel(self.made), "the only candidate has a folder: a new channel is made")
        XCTAssertEqual(alone.calls.created, ["panels"])
    }

    // MARK: reuse only a channel with no ordinary message

    func testAChannelHoldingOnlyPanelRequestsAndAnswersIsReused() async {
        let r = rig(alone: [other], found: [other])
        panelTraffic(r, in: other)
        XCTAssertNotNil(r.conversation.reading.channels[other], "the model holds its messages")
        let target = await r.panels.target()
        XCTAssertEqual(target, .channel(other))
        XCTAssertTrue(r.calls.created.isEmpty)
        XCTAssertEqual(r.calls.written, [other])
    }

    func testAChannelWithAnOrdinaryMessageIsNotReusedAndANewOneIsMade() async {
        // Kind 2 of the person, a kind 1 line of a bot and a state (kind 8) are each a message the person or a bot wrote there by hand.
        let ordinary: [(Int, Data, [String: Any])] = [(2, Self.id(9), ["text": "hello"]), (1, Self.id(0x0B), ["text": "hi", "say": "text"]),
                                                       (8, Self.id(0x0B), ["folder": "/srv"])]
        for (kind, sender, json) in ordinary {
            let r = rig(alone: [other], found: [other])
            panelTraffic(r, in: other)
            put(r, in: other, at: 9, kind: kind, from: sender, json: json)
            let target = await r.panels.target()
            XCTAssertEqual(target, .channel(made), "kind \(kind)")
            XCTAssertEqual(r.calls.created, ["panels"], "kind \(kind)")
            XCTAssertEqual(r.calls.written, [made], "kind \(kind): the channel with messages is not named")
        }
    }

    func testTheNextCandidateWithNoOrdinaryMessageIsTakenWhenTheLowerOneHasOne() async {
        let (talked, empty) = (Self.id(0x61), Self.id(0x62))
        let r = rig(alone: [talked, empty], found: [empty, talked])
        put(r, in: talked, at: 1, kind: 2, json: ["text": "notes for later"])
        let target = await r.panels.target()
        XCTAssertEqual(target, .channel(empty))
        XCTAssertTrue(r.calls.created.isEmpty)
    }

    func testAChannelWhoseMessagesAreNotReadIsNotReused() async {
        // Delivered and not opened (no body yet): it may be anything, so it counts as an ordinary message. So does an answer of a panel request this reading has not got.
        let unopened = rig(alone: [other], found: [other])
        put(unopened, in: other, at: 1, kind: 2)
        let first = await unopened.panels.target()
        XCTAssertEqual(first, .channel(made), "unopened")
        let stray = rig(alone: [other], found: [other])
        put(stray, in: other, at: 1, kind: 5, from: Self.id(0x0B), json: ["markdown": "", "panel": "files"], re: MessageRef(device: Self.id(9), name: Data(repeating: 7, count: 16)))
        let second = await stray.panels.target()
        XCTAssertEqual(second, .channel(made), "an answer to a request not held")
        let late = rig(alone: [other], found: [other])
        late.conversation.apply(.delivered([.object(["do": .string("message"), "position": .number(1), "channel": .bytes(other), "sender": .bytes(Self.id(9)),
                                                     "name": .bytes(Data([1])), "time": .number(0), "kind": .number(2)])]))
        let third = await late.panels.target()
        XCTAssertEqual(third, .channel(made), "a message with no text at all")
    }

    func testAnAnswerToARequestTheDeviceDeletedIsPanelTrafficAndTheChannelIsReused() async {
        // The request went with a deletion and its bot answered late: the reading no longer holds the request, and the opener names it as one it deleted.
        let r = rig(alone: [other], found: [other])
        let deleted = MessageRef(device: Self.id(9), name: Data(repeating: 7, count: 16))
        put(r, in: other, at: 1, kind: 3, from: Self.id(0x0B), re: deleted)
        put(r, in: other, at: 2, kind: 5, from: Self.id(0x0B), json: [:], re: deleted)
        r.panels.lateReplyPrompts = { [deleted] }
        let target = await r.panels.target()
        XCTAssertEqual(target, .channel(other))
        XCTAssertTrue(r.calls.created.isEmpty)
        // An answer to a request nobody named stays an ordinary message.
        let stray = rig(alone: [other], found: [other])
        put(stray, in: other, at: 1, kind: 5, from: Self.id(0x0B), json: [:], re: deleted)
        stray.panels.lateReplyPrompts = { [] }
        let second = await stray.panels.target()
        XCTAssertEqual(second, .channel(made))
    }

    func testAnOrdinaryMessageTheReadingAppliesWhileTheLinkAnswersIsSeen() async {
        // The link is ahead of the model after rest: the message lands during the awaits of `found` and `alone`, after a check made before them.
        let r = rig(alone: [other, made], found: [other])
        r.calls.whileFound = { [self] in
            put(r, in: other, at: 1, kind: 2, json: ["text": "my notes"])
            r.calls.whileFound = nil
        }
        let target = await r.panels.target()
        XCTAssertNotNil(r.conversation.reading.channels[other], "the model holds the message when the choice is made")
        XCTAssertEqual(target, .channel(made), "a channel holding an ordinary message is not taken over")
        XCTAssertEqual(r.calls.created, ["panels"])
        XCTAssertEqual(r.calls.written, [made])
    }

    func testAnEmptyChannelIsReusedAndNamed() async {
        let r = rig(alone: [other], found: [other])
        XCTAssertNil(r.conversation.reading.channels[other], "no message read: the creation's own entries are no message")
        let target = await r.panels.target()
        XCTAssertEqual(target, .channel(other))
        XCTAssertEqual(r.calls.written, [other])
    }

    func testNothingIsReusedBeforeEveryKind17IsRead() async {
        let r = rig(current: false, alone: [other], found: [other])
        let target = await r.panels.target()
        XCTAssertEqual(target, .unavailable(PanelsChannel.Words.notRead), "a field still to come may name another channel")
        XCTAssertTrue(r.calls.asked.isEmpty)
        XCTAssertTrue(r.calls.written.isEmpty)
    }

    func testTheChannelTheArrangementNamesWinsOverACandidate() async {
        let r = rig(panels: 0x50, alone: [named, other], found: [other])
        let target = await r.panels.target()
        XCTAssertEqual(target, .channel(named))
        XCTAssertTrue(r.calls.asked.isEmpty, "no search while the named channel serves")
    }

    // MARK: a creation the store did not keep

    func testACreationAnsweredNotSavedGivesTheSentenceAndIsNeverUsed() async {
        // A store failure stops the connection and the pending entry 0 is lost: the channel it named is not one to go on with.
        let r = rig()
        r.calls.creations = [.notSaved(channel: made)]
        let first = await r.panels.target()
        XCTAssertEqual(first, .unavailable(PanelsChannel.Words.notMade), "nothing was kept: the request does not go")
        r.calls.alone = [made] // were the link to tell it alone, a request still does not go to it
        let allowed = await r.panels.allows(made)
        XCTAssertFalse(allowed)
        r.calls.creations = [.created(channel: other)]
        let second = await r.panels.target()
        XCTAssertEqual(second, .channel(other), "a new channel is made, not the one that was not saved")
        XCTAssertEqual(r.calls.created, ["panels", "panels"])
        XCTAssertEqual(r.calls.written, [other])
    }

    // MARK: the check before a request

    func testARequestIsAllowedOnlyToTheNamedChannelWhileTheyAreAlone() async {
        let r = rig(panels: 0x50, alone: [named, other])
        let toNamed = await r.panels.allows(named)
        let toOther = await r.panels.allows(other)
        XCTAssertTrue(toNamed)
        XCTAssertFalse(toOther, "a channel that is no Panels channel")
        r.calls.alone = [other]
        let notAlone = await r.panels.allows(named)
        XCTAssertFalse(notAlone, "a member joined")
    }

    func testTheChannelThisMacMadeIsAllowedBeforeTheArrangementNamesIt() async {
        let r = rig(alone: [made])
        _ = await r.panels.target()
        let allowed = await r.panels.allows(made)
        XCTAssertTrue(allowed)
    }
}
