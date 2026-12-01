// What the channels model decides (new channel design 5): when New channel and Create are offered, what each outcome does to the sheet, the
// sidebar's `Creating…` and refusal lines, a faulted channel's header, and the bot the channel's panel is about. Over fixed states and the
// outcomes the model's own methods take; no controller runs.
import Conversation
import Foundation
import ProtocolHost
@testable import Relay
@testable import Screens
import XCTest

@MainActor
final class ChannelsModelTests: XCTestCase {
    private static func id(_ byte: UInt8) -> Data { Data(repeating: byte, count: 32) }

    private func devices(bots: [(UInt8, Bool)] = [(2, true)], read: Bool = true) -> DevicesModel {
        var s = DevicesState()
        guard read else { return DevicesModel(state: s) }
        s.rows = bots.enumerated().map { index, bot in
            DeviceRow(id: Self.id(bot.0), kind: .bot, label: nil, shortForm: "", adder: .none, position: index + 1, active: bot.1, isThisMac: false,
                      seenAt: nil, onlyHolderEpochs: 0, addedWhileRemoving: false)
        } + [DeviceRow(id: Self.id(1), kind: .app, label: nil, shortForm: "", adder: .none, position: 0, active: true, isThisMac: true, seenAt: nil,
                       onlyHolderEpochs: 0, addedWhileRemoving: false)]
        return DevicesModel(state: s)
    }

    private let names: [Data: String] = [id(2): "mini", id(3): "studio", id(4): "gone"]

    func testNewChannelIsOfferedOnceTheLogIsRead() {
        XCTAssertFalse(ChannelsModel(devices: devices(read: false)).ready)
        XCTAssertTrue(ChannelsModel(devices: devices()).ready)
    }

    func testCreateNeedsAName() {
        let model = ChannelsModel(devices: devices(bots: []), sheet: .create)
        XCTAssertFalse(model.canSubmit, "no name")
        model.nameText = "docs"
        XCTAssertTrue(model.canSubmit, "no bot and no folder are asked")
        let unread = ChannelsModel(devices: devices(read: false), sheet: .create)
        unread.nameText = "docs"
        XCTAssertFalse(unread.canSubmit, "the log is not read yet")
        let rename = ChannelsModel(devices: devices(), sheet: .rename(.device))
        rename.nameText = "Mac"
        XCTAssertFalse(rename.canSubmit, "Create is the New channel form's")
    }

    func testCreatedClosesTheSheet() {
        let model = ChannelsModel(devices: devices(), sheet: .create)
        model.nameText = "docs"
        model.finishCreate(.created(channel: Self.id(9)))
        XCTAssertNil(model.sheet)
        XCTAssertEqual(model.nameText, "")
        XCTAssertNil(model.problem)
    }

    func testNotSavedKeepsTheSheetAndItsFields() {
        let model = ChannelsModel(devices: devices(), sheet: .create)
        model.nameText = "docs"
        model.finishCreate(.notSaved)
        XCTAssertEqual(model.sheet, .create)
        XCTAssertEqual(model.nameText, "docs")
        XCTAssertEqual(model.problem, "Pardner could not save the new channel. Try again.")
        model.edited()
        XCTAssertNil(model.problem, "typing takes the message back")
    }

    func testTheRefusalsHaveTheirWords() {
        let table: [(String, String)] = [
            ("busy", "Another channel is being created."),
            ("not-ready", "Pardner is still reading your devices. Try again in a moment."),
            ("bad-input", "Use only lowercase letters, digits, - and _, up to 80 characters."),
            ("odd", "The new channel could not be made (odd)."),
        ]
        for (reason, words) in table {
            let model = ChannelsModel(devices: devices(), sheet: .create)
            model.finishCreate(.refused(reason))
            XCTAssertEqual(model.sheet, .create, reason)
            XCTAssertEqual(model.problem, words, reason)
        }
        let ended = ChannelsModel(devices: devices(), sheet: .create)
        ended.finishCreate(.ended)
        XCTAssertEqual(ended.problem, "Pardner is not connected. Try again in a moment.")
    }

    func testAnAnswerForAClosedSheetChangesNothing() {
        let model = ChannelsModel(devices: devices(), sheet: .create)
        let asked = model.ticket
        model.close()
        model.present = {}
        model.openNew()
        model.finishCreate(.notSaved, for: asked)
        XCTAssertNil(model.problem)
    }

    func testTheSidebarShowsTheChannelBeingCreatedAtOnce() {
        var state = ChannelsState()
        let model = ChannelsModel(state: state, devices: devices())
        XCTAssertNil(model.creatingRow(known: []))
        state.creating = PendingChannel(channel: Self.id(9))
        model.apply(state)
        XCTAssertEqual(model.creatingRow(known: []), "Creating\u{2026}")
        XCTAssertEqual(model.creatingRow(known: [Self.id(8)]), "Creating\u{2026}")
        XCTAssertNil(model.creatingRow(known: [Self.id(9)]), "once the reading holds the channel its short id shows instead")
        state.creating = nil
        model.apply(state)
        XCTAssertNil(model.creatingRow(known: []))
    }

    func testARefusedCreationIsToldUntilTheNextOne() {
        var state = ChannelsState()
        state.refusal = CreationRefusal(channel: Self.id(9), code: 7)
        let model = ChannelsModel(state: state, devices: devices())
        XCTAssertEqual(model.refusalLine, "The relay refused the new channel (code 7).")
        state.refusal = nil
        state.creating = PendingChannel(channel: Self.id(8))
        model.apply(state)
        XCTAssertNil(model.refusalLine)
    }

    func testAFaultedChannelSaysSoAndCannotBeBound() {
        var state = ChannelsState()
        state.faulted = [Self.id(9)]
        let model = ChannelsModel(state: state, devices: devices())
        XCTAssertEqual(model.faultLine(Self.id(9)), "Pardner stopped sending in this channel: the relay answered what it should not.")
        XCTAssertNil(model.faultLine(Self.id(8)))
        XCTAssertFalse(model.canBind(Self.id(9)))
        XCTAssertTrue(model.canBind(Self.id(8)))
        XCTAssertFalse(ChannelsModel(devices: devices(read: false)).canBind(Self.id(8)), "not before the log is read")
    }

    func testResetClosesTheSheetAndTheFields() {
        let model = ChannelsModel(devices: devices(), sheet: .create, problem: "x")
        model.nameText = "docs"
        model.reset()
        XCTAssertNil(model.sheet)
        XCTAssertEqual(model.nameText, "")
        XCTAssertNil(model.problem)
    }

    func testAThrownErrorHasItsOwnWords() {
        struct Boom: LocalizedError { var errorDescription: String? { "the link broke" } }
        let model = ChannelsModel(devices: devices(), sheet: .create)
        model.finishFailure(Boom())
        XCTAssertEqual(model.sheet, .create)
        XCTAssertEqual(model.problem, "Pardner could not do this: the link broke. Try again.")
    }

    // MARK: the panel's bot

    private func channel(_ build: ((Int, Data, String, Data?) -> Void) -> Void) -> Channel {
        var m = ReadingModel()
        var position = 1
        let channel = Self.id(0x3F)
        build { kind, sender, text, to in
            m.take(view: .object([
                "do": .string("message"), "position": .number(Double(position)), "channel": .bytes(channel), "sender": .bytes(sender),
                "name": .bytes(Data(repeating: UInt8(position), count: 16)), "epoch": .bytes(Data(repeating: 9, count: 32)),
                "time": .number(1_763_600_000_000.0 + Double(position) * 60_000), "kind": .number(Double(kind)), "to": to.map { .bytes($0) } ?? .null,
                "blobs": .array([]), "files": .array([]), "re": .null, "text": .string(#"{"text":"\#(text)"}"#), "again": .bool(false),
            ]))
            position += 1
        }
        return m.channels[channel]!
    }

    func testThePanelIsAboutTheBotOfTheLatestBindPrompt() {
        let (alice, mini, studio) = (Self.id(1), Self.id(2), Self.id(3))
        let found = channel { put in
            put(2, alice, "/bind /work/app", studio)
            put(2, alice, "fix the test", mini) // a later session of another bot
        }
        XCTAssertEqual(ChannelsModel.bot(of: found), studio, "the bind goes to studio, which sorts after mini")
        let rebound = channel { put in
            put(2, alice, "/bind /work/app", studio)
            put(2, alice, "/bind /work/other", mini)
        }
        XCTAssertEqual(ChannelsModel.bot(of: rebound), mini, "the latest bind")
    }

    func testThePanelFallsBackToTheNewestSessionsBotThenToNothing() {
        let (alice, mini, studio) = (Self.id(1), Self.id(2), Self.id(3))
        let sessions = channel { put in
            put(2, alice, "first", mini)
            put(2, alice, "second", studio)
        }
        XCTAssertEqual(ChannelsModel.bot(of: sessions), studio, "the newest session's bot, not the oldest")
        let none = channel { put in put(1, alice, "hello", nil) }
        XCTAssertNil(ChannelsModel.bot(of: none))
    }

    func testThePanelFallsBackToTheNewestPromptsBotWhateverItWasSettledAs() {
        let (alice, mini, studio) = (Self.id(1), Self.id(2), Self.id(3))
        var m = ReadingModel()
        let channel = Self.id(0x3F)
        func put(_ position: Int, kind: Int, sender: Data, text: String, to: Data?, re: Data? = nil) {
            m.take(view: .object([
                "do": .string("message"), "position": .number(Double(position)), "channel": .bytes(channel), "sender": .bytes(sender),
                "name": .bytes(Data(repeating: UInt8(position), count: 16)), "epoch": .bytes(Data(repeating: 9, count: 32)),
                "time": .number(1_763_600_000_000.0 + Double(position) * 60_000), "kind": .number(Double(kind)), "to": to.map { .bytes($0) } ?? .null,
                "blobs": .array([]), "files": .array([]),
                "re": re.map { .object(["device": .bytes(alice), "name": .bytes($0)]) } ?? .null, "text": .string(text), "again": .bool(false),
            ]))
        }
        put(1, kind: 2, sender: alice, text: #"{"text":"first"}"#, to: mini)
        put(2, kind: 2, sender: alice, text: #"{"text":"/stop"}"#, to: studio)
        // The newest prompt is answered as a word: no session of its own, and no session of studio's to read the bot from.
        put(3, kind: 5, sender: studio, text: "{\"thread\":\"\(MessageRef(device: alice, name: Data(repeating: 2, count: 16)).hex)\",\"markdown\":\"\",\"session\":false}", to: nil, re: Data(repeating: 2, count: 16))
        put(4, kind: 5, sender: mini, text: "{\"thread\":\"\(MessageRef(device: alice, name: Data(repeating: 1, count: 16)).hex)\",\"markdown\":\"done\"}", to: nil, re: Data(repeating: 1, count: 16)) // the session replies last
        XCTAssertEqual(ChannelsModel.bot(of: m.channels[channel]!), studio)
    }
    // MARK: names (names design 4.1 to 4.3)

    func testARenameOpensFilledWithTheNameShownAndAsksForTheKindOfItsTarget() throws {
        let channel = Self.id(9)
        let model = ChannelsModel(devices: devices())
        model.present = {}
        model.openRename(.channel(channel), current: "docs")
        XCTAssertEqual(model.sheet, .rename(.channel(channel)))
        XCTAssertEqual(model.nameText, "docs")
        XCTAssertTrue(try XCTUnwrap(model.nameRequest()) == .init(kind: 14, target: channel, text: "docs"))
        model.close() // a second request while a form is open is dropped
        model.present = {}
        model.openRename(.device, current: "Mac one")
        XCTAssertTrue(try XCTUnwrap(model.nameRequest()) == .init(kind: 16, target: nil, text: "Mac one"))
        model.nameText = "  Mac two \n"
        XCTAssertTrue(try XCTUnwrap(model.nameRequest()) == .init(kind: 16, target: nil, text: "Mac two"), "the ends are trimmed: a name has no space at either end")
        model.nameText = "  "
        XCTAssertNil(model.nameRequest(), "an empty name is not saved")
    }

    func testNothingOpensBeforeTheLogIsRead() {
        let model = ChannelsModel(devices: devices(read: false))
        model.present = {}
        model.openRename(.device, current: nil)
        XCTAssertNil(model.sheet)
    }

    func testRenameOutcomesSaySomethingPlainPerTarget() {
        let model = ChannelsModel(devices: devices())
        model.present = {}
        model.openRename(.channel(Self.id(9)), current: "docs")
        model.finishName(.refused("bad-input"))
        XCTAssertEqual(model.problem, "Use only lowercase letters, digits, - and _, up to 80 characters.")
        model.finishName(.notSaved)
        XCTAssertEqual(model.problem, "Pardner could not save the name. Try again.")
        model.close() // a second request while a form is open is dropped
        model.present = {}
        model.openRename(.device, current: nil)
        model.finishName(.refused("bad-input"))
        XCTAssertEqual(model.problem, "Use up to 64 characters, with no hidden characters.")
        model.finishName(.queued(name: Data(repeating: 1, count: 16)))
        XCTAssertNil(model.sheet, "a name set closes the sheet")
    }

    func testAFaultedChannelCannotBeRenamed() {
        let channel = Self.id(9)
        var state = ChannelsState()
        state.faulted = [channel]
        let model = ChannelsModel(state: state, devices: devices())
        XCTAssertFalse(model.canRename(channel))
        model.present = {}
        model.openRename(.channel(channel), current: "docs")
        XCTAssertNil(model.sheet, "the name would never be written")
        XCTAssertTrue(ChannelsModel(devices: devices()).canRename(channel))
    }

    func testSavingTheNameAlreadyShownIsNotOffered() {
        let model = ChannelsModel(devices: devices())
        model.present = {}
        model.openRename(.device, current: "Mac one")
        XCTAssertFalse(model.canSaveName, "nothing would change")
        model.nameText = "Mac two"
        XCTAssertTrue(model.canSaveName)
        model.nameText = " Mac one "
        XCTAssertFalse(model.canSaveName, "the ends are trimmed before the comparison")
    }

    func testAnUnexpectedRefusalIsAPlainSentenceWithNoCode() {
        let model = ChannelsModel(devices: devices())
        model.close() // a second request while a form is open is dropped
        model.present = {}
        model.openRename(.device, current: nil)
        model.finishName(.refused("something-new"))
        XCTAssertEqual(model.problem, "Pardner could not set the name. Try again in a moment.")
    }

    // MARK: the channel name's typing rule (decided 2026-11-22)

    func testTheChannelNameRuleChangesWhatIsTypedAsDecided() {
        let note = "Only a to z, 0 to 9, - and _ are allowed in a channel name."
        let rows: [(String, String, String?)] = [
            ("Docs", "docs", nil), // uppercase to lowercase
            ("my docs", "my-docs", nil), // a space to one -
            ("my   docs", "my-docs", nil), // a run of spaces to one -
            ("Caf\u{E9} \u{C0}la", "cafe-ala", nil), // an accented letter to its base letter
            ("a_b-c9", "a_b-c9", nil), // what is allowed stays
            ("docs & notes", "docs-notes", note), // any other character is not inserted, with the line saying what is allowed
            ("docs!", "docs", note),
            ("\u{4E2D}\u{6587}", "", note),
        ]
        for (typed, shown, line) in rows {
            let result = ChannelNameRule.normalise(typed)
            XCTAssertEqual(result.text, shown, typed)
            XCTAssertEqual(result.note, line, typed)
        }
        let long = ChannelNameRule.normalise(String(repeating: "a", count: 95))
        XCTAssertEqual(long.text.count, 80, "a paste is cut at 80")
        XCTAssertEqual(long.note, "A channel name has at most 80 characters: the rest was cut.")
    }

    func testTypingAnIllegalCharacterKeepsTheLineUntilTheNextGoodEdit() {
        let model = ChannelsModel(devices: devices())
        model.present = {}
        model.openRename(.channel(Self.id(9)), current: nil)
        model.nameText = "docs!"
        model.channelNameEdited()
        XCTAssertEqual(model.nameText, "docs")
        XCTAssertEqual(model.nameNote, "Only a to z, 0 to 9, - and _ are allowed in a channel name.")
        model.channelNameEdited() // the change of the field to "docs" is told again: nothing new was typed
        XCTAssertNotNil(model.nameNote)
        model.nameText = "docs2"
        model.channelNameEdited()
        XCTAssertNil(model.nameNote, "a good edit takes the line back")
    }

    func testTwoChannelsWithOneNameAreWarnedAbout() {
        let (mine, other) = (Self.id(9), Self.id(8))
        let model = ChannelsModel(devices: devices())
        model.present = {}
        model.openRename(.channel(mine), current: "docs")
        XCTAssertNil(model.duplicateWarning(channels: [mine: "docs", other: "web"]), "its own name is no duplicate")
        model.nameText = "web"
        XCTAssertEqual(model.duplicateWarning(channels: [mine: "docs", other: "web"]), "Another of your channels is already called web.")
        model.nameText = ""
        XCTAssertNil(model.duplicateWarning(channels: [other: "web"]))
    }

    func testAPastedNameTheRuleRewroteKeepsItsLineWhenTheFieldsOwnChangeComesBack() {
        let model = ChannelsModel(devices: devices())
        model.present = {}
        model.openNew()
        model.nameText = "Web!"
        model.channelNameEdited() // pasted: the rule makes it "web" and says what it left out
        XCTAssertEqual(model.nameText, "web")
        let line = model.nameNote
        XCTAssertNotNil(line)
        model.channelNameEdited() // the field's own change comes back
        XCTAssertEqual(model.nameNote, line, "a change the model made is no new typing")
        model.nameText = "web2"
        model.channelNameEdited()
        XCTAssertNil(model.nameNote, "the next good edit takes the line back")
    }

    func testASecondRequestWithAFormOpenChangesNothingAndBringsTheFormForward() {
        let model = ChannelsModel(devices: devices())
        var shown = 0
        model.present = { shown += 1 }
        model.openNew(in: "first")
        model.nameText = "typed"
        XCTAssertEqual(shown, 1)
        model.openRename(.channel(Self.id(9)), current: "docs")
        model.openSettings(channel: Self.id(9))
        model.openNew(in: "second")
        XCTAssertEqual(shown, 4, "each request brings the open form forward")
        XCTAssertEqual(model.sheet, .create)
        XCTAssertEqual(model.nameText, "typed")
        model.close()
        model.present = { shown += 1 }
        model.openNew()
        XCTAssertEqual(model.sheet, .create, "once closed, a request opens again")
    }

    func testAnOpenerChangesNothingWhilePresentIsNil() {
        let model = ChannelsModel(devices: devices())
        model.openNew()
        model.openRename(.device, current: "Mac one")
        model.openSettings(channel: Self.id(9))
        XCTAssertNil(model.sheet)
        XCTAssertEqual(model.nameText, "")
    }

    func testResetLeavesNoFormAndEveryOpenerCallsPresent() {
        let model = ChannelsModel(devices: devices())
        var shown = 0
        model.present = { shown += 1 }
        model.openNew()
        model.reset()
        XCTAssertNil(model.sheet)
        model.openRename(.device, current: nil)
        model.close()
        model.openSettings(channel: Self.id(9))
        XCTAssertEqual(shown, 3)
    }
}
