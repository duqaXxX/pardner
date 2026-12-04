// How a bot is named and edited (bot handle and display name design 3 and 4): the rule of a display name and a description, the one
// function that names a bot, the Devices model's pages that belong to a pane, the notices that show in the pane of their kind, and the
// Edit form's fields. Over fixed states; no controller runs.
import Conversation
import Foundation
@testable import Relay
@testable import Screens
import XCTest

@MainActor
final class BotNamingTests: XCTestCase {
    private static func id(_ byte: UInt8) -> Data { Data(repeating: byte, count: 32) }

    private func row(_ byte: UInt8, kind: DeviceKind, label: String? = nil, active: Bool = true, thisMac: Bool = false, position: Int) -> DeviceRow {
        DeviceRow(id: Self.id(byte), kind: kind, label: label, shortForm: "\(byte)", adder: .none, position: position, active: active, isThisMac: thisMac, seenAt: nil,
                  onlyHolderEpochs: 0, addedWhileRemoving: false)
    }

    private func profile(_ reading: inout ReadingModel, _ byte: UInt8, _ name: String) {
        reading.take(profile: .object(["do": .string("profile"), "bot": .bytes(Self.id(byte)), "profile": .object(["name": .string(name)])]))
    }

    // MARK: the rule

    func testANameFollowsTheHandlesRule() {
        for good in ["Mini", "a", String(repeating: "x", count: 32), "Café", "my bot", "日本語", "Studio-2.0"] { XCTAssertNil(BotNameRule.nameProblem(good), good) }
        XCTAssertNil(BotNameRule.nameProblem(""), "a cleared field goes back to the handle")
        let tooLong = String(repeating: "x", count: 33)
        let bad = [tooLong, "a@b", " mini", "mini ", "e\u{301}", "mi\u{200B}ni", "mi\u{202E}ni", "mi\u{FE0F}ni", "mi\nni", "mi\u{2028}ni", "mi\u{7F}ni", "mi\u{AD}ni"]
        for name in bad { XCTAssertEqual(BotNameRule.nameProblem(name), BotNameRule.nameRule, name.debugDescription) }
        XCTAssertNil(BotNameRule.nameProblem(String(repeating: "\u{1F600}", count: 32)), "32 code points of two UTF-16 units each")
        XCTAssertNotNil(BotNameRule.nameProblem(String(repeating: "\u{1F600}", count: 33)))
    }

    /// The same cases as `test/agent/claude/brand.test.ts`, over the real list (invariant 6).
    func testANameThatHoldsTheBrandIsRefusedAsTheBotsConfigurationRefusesIt() {
        for name in ["Claude Code", "my claude_code", "claude.code-2", "CLAUDECODE", "Claude  Code"] {
            XCTAssertEqual(BotNameRule.nameProblem(name), "A bot's name may not hold \u{201C}Claude Code\u{201D}.", name)
        }
        for name in ["Claude", "Code", "claudette code"] { XCTAssertNil(BotNameRule.nameProblem(name), name) }
        XCTAssertNil(BotNameRule.descriptionProblem("Runs Claude Code on the Mac mini"), "a description is no name: no brand check")
    }

    func testADescriptionIsOneLineOfUpTo120CodePoints() {
        XCTAssertNil(BotNameRule.descriptionProblem(""))
        XCTAssertNil(BotNameRule.descriptionProblem("The Mac mini in the study, @home"), "an @ is no problem in a description")
        XCTAssertNil(BotNameRule.descriptionProblem(String(repeating: "x", count: 120)))
        for bad in [String(repeating: "x", count: 121), "two\nlines", "tab\there", " leading", "trailing ", "e\u{301}", "zero\u{200B}width"] {
            XCTAssertEqual(BotNameRule.descriptionProblem(bad), BotNameRule.descriptionRule, bad.debugDescription)
        }
    }

    // MARK: the one function

    func testABotIsNamedByItsDisplayNameThenItsHandleThenItsLabelThenItsShortId() {
        var reading = ReadingModel()
        let id = Self.id(2)
        XCTAssertEqual(Naming.botName(id, in: reading), Naming.short(id))
        XCTAssertEqual(Naming.botName(id, in: reading, label: "studio-dev"), "studio-dev")
        profile(&reading, 2, "mini")
        XCTAssertEqual(Naming.botName(id, in: reading, label: "studio-dev"), "mini", "the handle beats the pairing label")
        reading.setBotNames([id: "Study"])
        XCTAssertEqual(Naming.botName(id, in: reading, label: "studio-dev"), "Study")
        reading.setBotNames([:])
        XCTAssertEqual(Naming.botName(id, in: reading), "mini", "a display name that went leaves the handle")
    }

    func testASenderThatIsABotUsesIt() {
        var reading = ReadingModel()
        profile(&reading, 2, "mini")
        reading.setBotNames([Self.id(2): "Study", Self.id(3): "Only a name"])
        XCTAssertEqual(Naming.sender(Self.id(2), in: reading), "Study")
        XCTAssertEqual(Naming.sender(Self.id(3), in: reading), "Only a name", "a display name alone makes a bot of it")
        XCTAssertEqual(Naming.sender(Self.id(4), in: reading), Naming.short(Self.id(4)), "a device with neither is named as before")
    }

    func testTheModelNamesRowsAndNoticesAsTheScreensDo() {
        var state = DevicesState()
        state.rows = [row(2, kind: .bot, label: "paired-name", position: 2), row(1, kind: .app, label: "Studio", thisMac: true, position: 0)]
        let model = DevicesModel(state: state)
        XCTAssertEqual(model.shownName(state.rows[0]), "paired-name", "no reading: the pairing label")
        var reading = ReadingModel()
        profile(&reading, 2, "mini")
        reading.setBotNames([Self.id(2): "Study"])
        model.reading = { reading }
        XCTAssertEqual(model.shownName(state.rows[0]), "Study")
        XCTAssertEqual(model.shownName(state.rows[1]), "Studio", "a Mac keeps its label")
        XCTAssertEqual(model.title(of: state.rows[0]), "\u{201C}Study\u{201D}")
        XCTAssertEqual(model.subjectName(.label("paired-name", .bot, id: Self.id(2))), "Study", "a notice about a bot uses the shown name")
        XCTAssertEqual(model.subjectName(.label("Studio", .app, id: Self.id(1))), "Studio")
        XCTAssertNil(model.subjectName(.unknown))
        let bare = DevicesModel(state: { var s = DevicesState(); s.rows = [row(5, kind: .bot, position: 5)]; return s }())
        XCTAssertNil(bare.shownName(bare.rows[0]), "nothing but the id names it: the row says Bot")
        XCTAssertEqual(bare.title(of: bare.rows[0]), "Bot")
    }

    /// Review round 1: only a name that fell through to the pairing label is a claim drawn in quotes; `names.devices` comes ahead of the label.
    func testOnlyAPairingLabelIsDrawnAsAClaim() {
        var state = DevicesState()
        state.rows = [row(2, kind: .bot, label: "paired", position: 2), row(3, kind: .bot, label: "paired", position: 3), row(4, kind: .bot, label: "paired", position: 4),
                      row(5, kind: .bot, label: "paired", position: 5), row(6, kind: .bot, position: 6), row(1, kind: .app, label: "Studio", thisMac: true, position: 0)]
        let model = DevicesModel(state: state)
        var reading = ReadingModel()
        profile(&reading, 3, "mini")
        reading.setBotNames([Self.id(4): "Study"])
        reading.take(names: .object(["do": .string("names"), "names": .array([.object(["kind": .number(16), "target": .bytes(Self.id(5)), "name": .string("Shelf")])])]))
        model.reading = { reading }
        let claims = state.rows.map { model.isClaim($0) }
        XCTAssertEqual(claims, [true, false, false, false, false, true], "the label alone, then the handle, the display name, the device's shown name, no name; a Mac keeps its label")
        XCTAssertTrue(model.isClaim(.label("paired", .bot, id: Self.id(2))))
        XCTAssertFalse(model.isClaim(.label("paired", .bot, id: Self.id(3))), "a notice about a bot with a handle names the handle")
        XCTAssertFalse(model.isClaim(.label("paired", .bot, id: Self.id(4))))
        XCTAssertTrue(model.isClaim(.label("Studio", .app, id: Self.id(1))))
        XCTAssertTrue(model.isClaim(.unknown), "no name is drawn then; the default stays the claim")
        let bots = model.activeBots(reading: reading)
        XCTAssertEqual(bots.first { $0.id == Self.id(5) }?.isLabel, false, "the Bots pickers read the same rule: a shown device name is no label")
        XCTAssertEqual(bots.first { $0.id == Self.id(5) }?.name, "Shelf")
        XCTAssertEqual(model.listedBots(reading: reading).first { $0.id == Self.id(5) }?.isLabel, false)
        XCTAssertEqual(bots.first { $0.id == Self.id(2) }?.isLabel, true)
    }

    // MARK: Devices for the Macs, Bots for the bots

    private func twoKinds() -> DevicesState {
        var s = DevicesState()
        s.rows = [row(3, kind: .app, label: "Studio", position: 3), row(2, kind: .bot, position: 2), row(1, kind: .app, thisMac: true, position: 0)]
        return s
    }

    func testDevicesListsTheMacsAndTheRemovePageListsEveryDevice() {
        let model = DevicesModel(state: twoKinds())
        XCTAssertEqual(model.macs.map(\.position), [3, 0])
        model.askRemoval(clicked: Self.id(2), from: .bots)
        XCTAssertEqual(Set(model.choices.map(\.id)), [Self.id(3), Self.id(2)], "a removal is one act: the Mac and the bot, wherever Remove was clicked")
        model.back()
        model.askRemoval(clicked: Self.id(3), from: .devices)
        XCTAssertEqual(Set(model.choices.map(\.id)), [Self.id(3), Self.id(2)])
    }

    func testAPageBelongsToThePaneThatOpenedItAndEscapeStepsBackOnlyThere() {
        let devices = DevicesModel(state: twoKinds())
        let settings = SettingsModel(devices: devices)
        settings.present = {}
        settings.open(.bots)
        devices.showAdd(from: .bots)
        XCTAssertEqual(devices.page(in: .bots), .add)
        XCTAssertEqual(devices.page(in: .devices), .list, "Devices does not draw the page Bots opened")
        settings.open(.devices)
        settings.escape()
        XCTAssertNil(settings.pane, "the open pane is not the page's owner: Escape closes the window")
        XCTAssertEqual(devices.page, .list, "and the window takes the page with it")
        settings.open(.bots)
        devices.askRemoval(clicked: Self.id(2), from: .bots)
        settings.escape()
        XCTAssertEqual(settings.pane, .bots, "on its own page Escape steps back and keeps the window")
        XCTAssertEqual(devices.page, .list)
    }

    func testAnAddOnOnePaneStartsCleanOverTheOthersHalfMadePage() {
        let devices = DevicesModel(state: twoKinds())
        devices.showAdd(from: .devices)
        devices.pasted = "0a1b"
        devices.showAdd(from: .bots)
        XCTAssertEqual(devices.owner, .bots)
        XCTAssertEqual(devices.pasted, "", "the other pane's pasted string is not carried over")
    }

    /// Review round 1: an act that waits answers on the page it was asked on, so the other pane cannot open a page over it.
    func testNoPageOpensWhileAnActWaitsForTheController() {
        let adding = DevicesModel(state: twoKinds(), page: .add, owner: .devices, pasted: "0a1b", working: true)
        adding.showAdd(from: .bots)
        adding.askRemoval(clicked: Self.id(2), from: .bots)
        XCTAssertEqual(adding.page, .add)
        XCTAssertEqual(adding.owner, .devices)
        XCTAssertEqual(adding.pasted, "0a1b", "the form and its answer are kept")
        XCTAssertTrue(adding.working)
        let removing = DevicesModel(state: twoKinds(), page: .remove, owner: .devices, clicked: Self.id(3), working: true)
        removing.askRemoval(clicked: Self.id(2), from: .bots)
        removing.showAdd(from: .bots)
        XCTAssertEqual(removing.page, .remove)
        XCTAssertEqual(removing.owner, .devices)
        XCTAssertEqual(removing.chosen, [Self.id(3)])
        removing.finishRemoval(nil, for: Self.id(3))
        XCTAssertEqual(removing.page, .list, "and the answer still lands")
        removing.showAdd(from: .bots)
        XCTAssertEqual(removing.page, .add, "once it is answered the page opens")
    }

    func testANoticeShowsInThePaneOfItsKindAndAnUnknownOneInDevices() {
        XCTAssertEqual(DevicesNotice.addRefused(.label("x", .bot, id: Self.id(2))).pane, .bots)
        XCTAssertEqual(DevicesNotice.removeRefused(.shortForm(.bot, "2b2b")).pane, .bots)
        XCTAssertEqual(DevicesNotice.addRefused(.label("x", .app, id: Self.id(2))).pane, .devices)
        XCTAssertEqual(DevicesNotice.entryInvalid(.unknown).pane, .devices)
    }

    // MARK: the Edit form

    /// What the form asked the store to keep, in order.
    private var kept: [(bot: Data, note: BotNote, avatar: AvatarChange)] = []
    /// What the store answers, and what it does on each call.
    private var answer = BotNoteOutcome.saved
    private var onKeep: () -> Void = {}

    /// A model whose store keeps every call and answers `answer`.
    private func channels(_ notes: [Data: BotNote] = [:]) -> ChannelsModel {
        var s = twoKinds()
        s.notes = notes
        let model = ChannelsModel(devices: DevicesModel(state: s))
        model.present = {}
        model.keepBot = { [weak self] bot, note, avatar in
            self?.kept.append((bot, note, avatar))
            self?.onKeep()
            return self?.answer ?? .saved
        }
        return model
    }

    func testEditOpensFilledWithWhatWasSetAndOnlyForAnActiveBot() {
        let model = channels([Self.id(2): BotNote(name: "Study", description: "In the study")])
        model.openEditBot(Self.id(1))
        XCTAssertNil(model.sheet, "a Mac is no bot")
        model.openEditBot(Self.id(2))
        XCTAssertEqual(model.sheet, .editBot(bot: Self.id(2)))
        XCTAssertEqual([model.nameText, model.descriptionText], ["Study", "In the study"])
        XCTAssertNil(model.commitBot(), "nothing changed: nothing is written")
        let unread = ChannelsModel(devices: DevicesModel(state: DevicesState()))
        unread.present = {}
        unread.openEditBot(Self.id(2))
        XCTAssertNil(unread.sheet)
    }

    func testACommitKeepsAGoodChangeOnceAndAClearedFieldIsNone() async throws {
        let model = channels([Self.id(2): BotNote(name: "Study", description: "In the study")])
        model.openEditBot(Self.id(2))
        model.nameText = "  Den \n"
        await model.commitBot()?.value
        XCTAssertEqual(kept.map(\.note), [BotNote(name: "Den", description: "In the study")], "the ends are trimmed")
        XCTAssertEqual(kept.first?.avatar, .keep, "a commit of the fields leaves the avatar")
        XCTAssertNil(model.commitBot(), "the same fields again write nothing")
        model.nameText = ""
        model.descriptionText = "  "
        await model.commitBot()?.value
        XCTAssertEqual(kept.last?.note, BotNote(), "cleared fields go back to the handle and to no description")
        model.nameText = "Claude Code"
        XCTAssertNotNil(model.botNameProblem)
        XCTAssertNil(model.commitBot(), "a name that breaks the rule is not saved")
        model.nameText = "Study"
        model.descriptionText = "two\nlines"
        XCTAssertNotNil(model.botDescriptionProblem)
        XCTAssertNil(model.commitBot())
        XCTAssertEqual(kept.count, 2)
    }

    /// Issue #304: closing the window commits the fields; one that breaks its rule is dropped with the window.
    func testClosingCommitsGoodFieldsAndDropsABrokenOne() async throws {
        let model = channels([Self.id(2): BotNote(name: "Study")])
        let reached = expectation(description: "the store is asked")
        reached.expectedFulfillmentCount = 2
        onKeep = { reached.fulfill() }
        model.openEditBot(Self.id(2))
        model.nameText = "Den"
        model.close() // the commit's task, started by close, has no handle: the store's call is awaited
        XCTAssertNil(model.sheet)
        model.openEditBot(Self.id(2))
        model.nameText = "Claude Code"
        model.close()
        model.openEditBot(Self.id(2))
        model.nameText = "Hall"
        model.close()
        await fulfillment(of: [reached], timeout: 10)
        XCTAssertEqual(kept.map(\.note), [BotNote(name: "Den"), BotNote(name: "Hall")], "a broken name writes nothing")
    }

    /// A commit the store refused is asked again by the next trigger.
    func testAFailedCommitSaysSoAndIsAskedAgain() async throws {
        let model = channels()
        model.openEditBot(Self.id(2))
        answer = .notSaved
        model.nameText = "Den"
        await model.commitBot()?.value
        XCTAssertEqual(model.problem, "Pardner could not save the changes. Try again.")
        XCTAssertNotNil(model.sheet, "the form stays")
        answer = .saved
        await model.commitBot()?.value
        XCTAssertNil(model.problem)
        XCTAssertEqual(kept.count, 2, "the same fields are asked again after a failure")
        XCTAssertNil(model.commitBot(), "and not a third time once kept")
    }

    /// Issue #304 review: a refused commit that a later one overtook must not make the model forget what the later one kept; the owner typing the
    /// first name back is a change, and it is written.
    func testARefusedCommitThatALaterOneOvertookLeavesTheLaterOnesState() async throws {
        let model = channels([Self.id(2): BotNote(name: "Study")])
        model.openEditBot(Self.id(2))
        onKeep = { [unowned self] in answer = kept.count == 1 ? .notSaved : .saved }
        model.nameText = "Den"
        let first = model.commitBot() // Return
        model.nameText = "Hall"
        let second = model.commitBot() // focus loss
        await first?.value
        await second?.value
        XCTAssertNil(model.problem, "the later call was kept: the earlier refusal is not told")
        model.nameText = "Study"
        let revert = model.commitBot()
        XCTAssertNotNil(revert, "the store holds Hall: Study is a change")
        await revert?.value
        XCTAssertEqual(kept.map(\.note), [BotNote(name: "Den"), BotNote(name: "Hall"), BotNote(name: "Study")])
    }

    /// Issue #304 review: the store sees the calls in the order they were asked, each after the one before was answered.
    func testTheCallsReachTheStoreOneAfterTheOtherInTheOrderAsked() async throws {
        let model = channels([Self.id(2): BotNote(name: "Study")])
        model.openEditBot(Self.id(2))
        var events: [String] = []
        var gate: CheckedContinuation<Void, Never>?
        let entered = expectation(description: "the first call is in the store")
        model.keepBot = { _, note, _ in
            events.append("enter \(note.name ?? "-")")
            if note.name == "Den" {
                await withCheckedContinuation { continuation in
                    gate = continuation
                    entered.fulfill()
                }
            }
            events.append("leave \(note.name ?? "-")")
            return .saved
        }
        model.nameText = "Den"
        let first = model.commitBot()
        await fulfillment(of: [entered], timeout: 10)
        model.nameText = "Hall"
        let second = model.commitBot()
        gate?.resume()
        await first?.value
        await second?.value
        XCTAssertEqual(events, ["enter Den", "leave Den", "enter Hall", "leave Hall"])
    }

    /// Review round 1: a name pasted as "e" and a combining accent is the name it looks like; it is composed before the check and before it is kept.
    func testADecomposedNameIsComposedBeforeItIsCheckedAndKept() throws {
        let model = channels()
        model.openEditBot(Self.id(2))
        (model.nameText, model.descriptionText) = ("Cafe\u{301}", "Cafe\u{301} au lait")
        XCTAssertNil(model.botNameProblem)
        XCTAssertNil(model.botDescriptionProblem)
        let note = try XCTUnwrap(model.botRequest()).note
        // Swift's == treats the two forms as equal, so the scalars are compared.
        XCTAssertEqual(Array(try XCTUnwrap(note.name).unicodeScalars), Array("Caf\u{E9}".unicodeScalars))
        XCTAssertEqual(Array(try XCTUnwrap(note.description).unicodeScalars), Array("Caf\u{E9} au lait".unicodeScalars))
    }

    func testTheEditOutcomesKeepTheFormOrSaySomethingPlain() {
        let model = channels()
        model.openEditBot(Self.id(2))
        model.finishBot(.notSaved)
        XCTAssertEqual(model.problem, "Pardner could not save the changes. Try again.")
        model.finishBot(.notABot)
        XCTAssertEqual(model.problem, "This bot is no longer in your devices.")
        model.finishBot(.saved)
        XCTAssertNotNil(model.sheet, "a saved change leaves the form open: there is no Save to close it")
        let asked = 0
        model.finishBot(.notReady, for: asked)
        XCTAssertEqual(model.problem, "This bot is no longer in your devices.", "an answer for an older opening leaves the form alone")
    }
}
