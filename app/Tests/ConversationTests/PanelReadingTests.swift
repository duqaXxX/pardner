// The reading rule of a panel request (files and GitHub panels design, section 4): a kind 2 with a `panel` field, from any sender, is never drawn,
// nor are the kind 3 to 7 that answer it; the answers reach the panel's store only for a prompt of the reader's own devices, from the bot it went to.
// Synthetic content, shaped as `World` delivers it.
import Conversation
import Foundation
import ProtocolHost
import XCTest

final class PanelReadingTests: XCTestCase {
    private let about: [String: Any] = ["channel": String(repeating: "ab", count: 32)]

    /// The reader's own devices are alice's (the device log's), as the screens hand them to the model.
    private func owned() -> World {
        var w = World()
        w.conversation.setOwnDevices([w.alice])
        return w
    }

    private func request(_ w: inout World, from sender: Data? = nil, to: Data? = nil, panel: Any = "files", open: Any = true) -> MessageRef {
        w.deliver(kind: 2, from: sender ?? w.alice, json: ["text": "/files", "open": open, "panel": panel, "about": about], to: to ?? w.bot)
    }

    func testAnOwnDevicesRequestIsHiddenAndKeptInThePanelStoreAlone() {
        var w = owned()
        let ref = request(&w)
        XCTAssertTrue(w.c.threads.isEmpty, "no thread of its own")
        XCTAssertTrue(w.c.timeline.isEmpty, "nothing drawn")
        XCTAssertEqual(w.c.panels[ref]?.answer, .sent)
        XCTAssertEqual(w.c.panels[ref]?.prompt.panel, "files")
        XCTAssertNil(w.c.opens[ref], "though it carries `open`, it is no click: the file window's store never holds it")
    }

    func testAnotherSendersRequestIsHiddenToo() {
        var w = owned()
        let ref = request(&w, from: Data(repeating: 9, count: 32))
        XCTAssertTrue(w.c.threads.isEmpty)
        XCTAssertTrue(w.c.timeline.isEmpty, "unlike a click, which a member's app draws as a prompt")
        XCTAssertNil(w.c.panels[ref], "but it fills no panel")
        XCTAssertNil(w.c.opens[ref])
    }

    func testARequestWithNoOpenFlagIsHiddenAsWell() {
        var w = owned()
        let ref = request(&w, open: false)
        XCTAssertTrue(w.c.timeline.isEmpty)
        XCTAssertNotNil(w.c.panels[ref])
    }

    func testOnlyAStringNamesAPanel() {
        var w = owned()
        for value in [1, true, ["files"]] as [Any] { _ = request(&w, panel: value, open: false) }
        XCTAssertEqual(w.c.timeline.count, 3, "each is a prompt of the channel")
        XCTAssertTrue(w.c.panels.isEmpty)
    }

    func testAnUnknownPanelNameIsHiddenToo() {
        var w = owned()
        let ref = request(&w, panel: "later")
        XCTAssertTrue(w.c.timeline.isEmpty, "a newer app's panel is not drawn by this one")
        XCTAssertEqual(w.c.panels[ref]?.prompt.panel, "later")
    }

    func testTheAnswersOfTheBotTheRequestWentToFillThePanelAndAreHidden() throws {
        var w = owned()
        let ref = request(&w)
        w.deliver(kind: 3, from: w.bot, json: [:], re: ref)
        XCTAssertEqual(w.c.panels[ref]?.answer, .started)
        let blob = HostValue.object(["blob": .bytes(Data(repeating: 7, count: 32)), "size": .number(12), "type": .string("application/json"), "name": .string("files.json")])
        w.deliver(kind: 5, from: w.bot, json: ["markdown": "", "panel": "files"], re: ref, files: [blob])
        guard case .file(let info, _, _, _)? = w.c.panels[ref]?.answer else { return XCTFail("no file") }
        XCTAssertEqual(info.name, "files.json")
        XCTAssertTrue(w.c.timeline.isEmpty)
        XCTAssertTrue(w.c.threads.isEmpty, "no answer opens a thread")
    }

    func testTheRequestKeepsEveryMessageTheBotSentToIt() {
        var w = owned()
        let ref = request(&w)
        let started = w.deliver(kind: 3, from: w.bot, json: [:], re: ref)
        let answered = w.deliver(kind: 5, from: w.bot, json: ["markdown": "This channel has no folder."], re: ref)
        w.deliver(kind: 5, from: Data(repeating: 8, count: 32), json: ["markdown": "x"], re: ref)
        XCTAssertEqual(w.c.panels[ref]?.replies, [started, answered], "what the device that asked deletes once it has read (design, D4); another bot's message is not its to delete")
    }

    func testARefusalWithoutABlobIsTheAnswer() {
        var w = owned()
        let ref = request(&w)
        w.deliver(kind: 5, from: w.bot, json: ["markdown": "This channel has no folder."], re: ref)
        XCTAssertEqual(w.c.panels[ref]?.answer, .refused("This channel has no folder."))
        XCTAssertTrue(w.c.timeline.isEmpty && w.c.threads.isEmpty)
    }

    func testEveryKindFromThreeToSevenIsHiddenAndAnotherBotFillsNothing() {
        var w = owned()
        let ref = request(&w)
        let stranger = Data(repeating: 8, count: 32)
        for kind in 3...7 { w.deliver(kind: kind, from: stranger, json: ["markdown": "x"], re: ref) }
        XCTAssertEqual(w.c.panels[ref]?.answer, .sent, "another bot of the channel cannot fill the owner's panel")
        XCTAssertTrue(w.c.timeline.isEmpty && w.c.threads.isEmpty, "and none of them is drawn")
        w.deliver(kind: 3, from: w.bot, json: [:], re: ref)
        XCTAssertEqual(w.c.panels[ref]?.answer, .started)
    }

    func testAnAnswerReadBeforeItsPromptFillsThePanelWhenThePromptArrives() {
        var w = owned()
        let name = Data(repeating: 5, count: 16)
        let ref = MessageRef(device: w.alice, name: name)
        // Paged history: the newer page is read first, the prompt comes later from an older page and a lower position.
        w.deliver(kind: 5, from: w.bot, json: ["markdown": "This channel has no folder."], re: ref, at: 20)
        XCTAssertTrue(w.c.timeline.isEmpty && w.c.threads.isEmpty, "the answer alone draws nothing")
        w.deliver(kind: 2, from: w.alice, json: ["text": "/files", "open": true, "panel": "files", "about": about], to: w.bot, at: 5, name: name)
        XCTAssertEqual(w.c.panels[ref]?.answer, .refused("This channel has no folder."))
        XCTAssertTrue(w.c.timeline.isEmpty && w.c.threads.isEmpty)
    }

    func testEveryKindFromThreeToSevenCarryingAThreadIsHiddenToo() {
        var w = owned()
        let ref = request(&w)
        // A message with a `thread` field opens that thread when it is read (kind 4, a part, is the one the rule once left out).
        for kind in 3...7 { w.deliver(kind: kind, from: w.bot, json: ["markdown": "x", "thread": String(repeating: "cd", count: 48)], re: ref) }
        XCTAssertTrue(w.c.threads.isEmpty, "none of them opens or fills a thread")
        XCTAssertTrue(w.c.timeline.isEmpty)
    }

    func testARequestOfAMemberWhoseThreadPromptTheBotStartedFillsNoPanel() {
        var w = owned()
        let member = Data(repeating: 9, count: 32)
        let root = w.deliver(kind: 2, from: member, json: ["text": "hello"], to: w.bot)
        w.deliver(kind: 3, from: w.bot, json: [:], re: root)
        let ref = w.deliver(kind: 2, from: member, json: ["text": "/files", "open": true, "panel": "files", "about": about, "thread": root.hex], to: w.bot)
        XCTAssertNil(w.c.panels[ref], "a thread owner is no own device")
        w.deliver(kind: 5, from: w.bot, json: ["markdown": "x"], re: ref)
        XCTAssertNil(w.c.panels[ref])
        XCTAssertEqual(w.c.timeline.count, 1, "the member's root alone; the request and its answer are hidden")
    }

    func testTheAnswersToAnotherSendersRequestAreHiddenAndKeptNowhere() {
        var w = owned()
        let ref = request(&w, from: Data(repeating: 9, count: 32))
        w.deliver(kind: 5, from: w.bot, json: ["markdown": "This channel has no folder."], re: ref)
        XCTAssertTrue(w.c.timeline.isEmpty && w.c.threads.isEmpty)
        XCTAssertNil(w.c.panels[ref])
    }

    func testARequestLeavesAnOpenThreadAndItsConversationAsTheyAre() {
        var w = owned()
        let session = w.deliver(kind: 2, from: w.alice, json: ["text": "read it"], to: w.bot)
        w.deliver(kind: 3, from: w.bot, json: [:], re: session)
        let ref = request(&w)
        w.deliver(kind: 5, from: w.bot, json: ["markdown": "x"], re: ref)
        XCTAssertEqual(w.c.threads.count, 1)
        XCTAssertEqual(w.c.timeline.count, 1, "the conversation holds its own prompt alone")
    }

    func testTheFieldReadsOnAKindTwoAlone() throws {
        func message(kind: Int) throws -> Message {
            let view: HostValue = .object(["do": .string("message"), "position": .number(1), "channel": .bytes(Data(repeating: 1, count: 32)),
                                           "sender": .bytes(Data(repeating: 3, count: 32)), "name": .bytes(Data(repeating: 4, count: 16)), "time": .number(1_700_000_000_000),
                                           "kind": .number(Double(kind)), "text": .string(#"{"text":"/files","panel":"files","markdown":""}"#)])
            return try XCTUnwrap(Message(view: view))
        }
        XCTAssertEqual(try message(kind: 2).panel, "files")
        XCTAssertNil(try message(kind: 5).panel, "an answer carries the name too, and is no request")
    }
}
