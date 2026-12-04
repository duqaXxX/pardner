// What the pairing model decides between the controller's phases (device pairing design 3.5, 3.10, 4.1): the screen and the one
// action of each phase, a sheet closed when the phase moves on, the cancel's notes and where the first screen starts, and when the
// secrets are dropped. Over fixed-phase models and the outcomes the model's own methods take; no controller runs.
import Foundation
import Platform
@testable import Relay
@testable import Screens
import XCTest

@MainActor
final class PairingModelTests: XCTestCase {
    private func request() -> RecoverySheetRequest {
        let secret = UnsafeMutableRawBufferPointer.allocate(byteCount: 32, alignment: 1)
        secret.initializeMemory(as: UInt8.self, repeating: 7)
        return RecoverySheetRequest(context: "Person: 00", secret: UnsafeRawBufferPointer(secret), gate: SheetGate())
    }

    private func declined(_ request: RecoverySheetRequest) -> Bool { request.withSecret { _ in 0 } == nil }

    // MARK: the screen and the action of each phase

    func testEachPhaseDrawsItsScreenWithTheActionTheControllerAllows() {
        let sheet = request()
        let table: [(PairingPhase, PairingModel.Screen, PairingModel.Exit?)] = [
            (.starting, .starting, nil),
            (.unpaired(nil), .first, nil),
            (.unpaired(.staleSheet), .first, nil),
            (.settingUp, .settingUp, nil),
            (.showingSheet(sheet), .settingUp, nil),
            (.enrolling(asksSecret: false), .enrolling, nil),
            (.enrolling(asksSecret: true), .enrolling, nil),
            (.joining(JoiningInfo(pairingString: "00", shortForm: "0000-0000-0000-0000")), .joining, nil),
            (.paired, .paired, nil),
            (.removed, .removed, .pairAgain),
            (.keysMissing, .keysMissing, .pairAgain),
            (.putBack(PairingPhase.putBackAdvice), .putBack, .pairAgain),
            (.linkFaulted(PairingPhase.linkFaultAdvice), .linkFaulted, .pairAgain),
            (.fault(.malformedStore, PairingPhase.malformedStoreWarning), .malformedStore, .pairAgain),
            (.fault(.newerStore, PairingPhase.newerStoreAdvice), .newerStore, nil),
            (.fault(.keysWithoutStore, "x"), .needsNewPairing, .pairAgain),
            (.fault(.joinMismatch, "x"), .needsNewPairing, .pairAgain),
            (.fault(.joinUnmade, PairingPhase.joinUnmadeAdvice), .joinUnmade, .pairAgain),
            (.fault(.failed, "x"), .failed, .retry),
        ]
        for (phase, screen, exit) in table {
            let model = PairingModel(phase: phase)
            XCTAssertEqual(model.screen, screen, "\(phase)")
            XCTAssertEqual(model.exit, exit, "\(phase)")
        }
        XCTAssertEqual(PairingModel(phase: .unpaired(nil), form: true).screen, .form)
        XCTAssertEqual(PairingModel(phase: .unpaired(nil), join: true).screen, .joinForm)
    }

    // MARK: joining as a new device

    func testTheJoinFormStartsAtTheFirstPageWhenThePhaseMovesOn() {
        let model = PairingModel(phase: .removed, join: true)
        model.apply(.unpaired(nil)) // Pair again
        XCTAssertEqual(model.screen, .first)
        model.showJoin = true
        model.back()
        XCTAssertEqual(model.screen, .first)
        let stopped = PairingModel(phase: .settingUp, join: true)
        stopped.apply(.unpaired(nil)) // a join that was stopped stays on its form, with its message
        stopped.finishJoin(nil, unpaired: true)
        XCTAssertEqual(stopped.screen, .joinForm)
        XCTAssertNotNil(stopped.problem)
    }

    func testAJoinRefusedForAFieldNamesTheFieldAndKeepsTheForm() {
        let model = PairingModel(phase: .unpaired(nil), join: true)
        model.joinPerson = "ab"
        model.finishJoin(PairingInputError.person, unpaired: true)
        XCTAssertEqual(model.refused, .person)
        XCTAssertEqual(model.joinPerson, "ab")
        XCTAssertFalse(model.working)
        model.finishJoin(PairingInputError.notReady, unpaired: true)
        XCTAssertNotNil(model.problem)
        model.finishJoin(CocoaError(.fileWriteUnknown), unpaired: true)
        XCTAssertTrue(model.problem?.hasPrefix("Joining could not finish: ") == true)
        XCTAssertTrue(model.problem?.hasSuffix(". Check the three values and try again.") == true, "the reason, then the next step")
        model.edited()
        XCTAssertNil(model.refused)
    }

    func testLeavingThePairingResetsTheDevicesSheet() {
        let devices = DevicesModel(state: DevicesState(), page: .add, pasted: "00")
        devices.isOpen = true
        let model = PairingModel(phase: .paired, devices: devices)
        model.settings.present = {}
        model.settings.open(.general)
        model.apply(.removed)
        XCTAssertFalse(devices.isOpen)
        XCTAssertEqual(devices.pasted, "")
        XCTAssertNil(model.settings.pane, "the Settings panel goes with it")
    }

    func testLeavingPairedTellsTheShellOnceAndOtherChangesDoNot() {
        let model = PairingModel(phase: .paired)
        var told = 0
        model.onLeftPaired = { told += 1 }
        model.apply(.paired)
        XCTAssertEqual(told, 0)
        model.apply(.removed)
        XCTAssertEqual(told, 1, "the main window may be closed: the shell shows it")
        model.apply(.keysMissing)
        XCTAssertEqual(told, 1, "only the step out of paired")
    }

    func testTheSetupNameHintSaysTheNameIsTheSameOnEveryDevice() {
        XCTAssertEqual(PairingModel.setupNameHint, "Your name, the same on all your devices.")
    }

    func testTheMessageIsTheControllersText() {
        XCTAssertEqual(PairingModel(phase: .linkFaulted(PairingPhase.linkFaultAdvice)).message, PairingPhase.linkFaultAdvice)
        XCTAssertEqual(PairingModel(phase: .fault(.newerStore, PairingPhase.newerStoreAdvice)).message, PairingPhase.newerStoreAdvice)
        XCTAssertNil(PairingModel(phase: .removed).message)
    }

    func testAJoiningStringThatCannotBeMadeOffersRetryToo() {
        XCTAssertTrue(PairingModel(phase: .fault(.joinUnmade, "x")).offersRetryToo)
        XCTAssertFalse(PairingModel(phase: .fault(.joinUnmade, "x"), storesOpen: false).offersRetryToo)
        XCTAssertFalse(PairingModel(phase: .fault(.joinMismatch, "x")).offersRetryToo)
    }

    func testNoRetryWhereNoControllerExists() {
        XCTAssertEqual(PairingModel(phase: .fault(.failed, "x"), storesOpen: false).exit, nil)
    }

    // MARK: the sheet follows the phase

    func testASheetIsClosedWhenThePhaseMovesOn() {
        let first = request()
        let model = PairingModel(phase: .settingUp)
        model.apply(.showingSheet(first))
        let sheet = try! XCTUnwrap(model.sheet)
        model.apply(.enrolling(asksSecret: false))
        XCTAssertTrue(sheet.isClosed)
        XCTAssertTrue(declined(first))
        XCTAssertNil(model.sheet)
    }

    func testANewSheetClosesTheOneItReplaces() {
        let (first, second) = (request(), request())
        let model = PairingModel(phase: .settingUp)
        model.apply(.showingSheet(first))
        let old = try! XCTUnwrap(model.sheet)
        model.apply(.showingSheet(second))
        XCTAssertTrue(old.isClosed)
        XCTAssertTrue(declined(first))
        XCTAssertFalse(model.sheet!.isClosed)
        XCTAssertFalse(declined(second))
    }

    // MARK: the first screen and the notes

    func testAnyReturnToTheFirstScreenStartsAtItsFirstPage() {
        let model = PairingModel(phase: .removed, form: true)
        model.apply(.unpaired(nil))
        XCTAssertFalse(model.showForm)
        XCTAssertEqual(model.screen, .first)
        model.showForm = true
        model.apply(.unpaired(.staleSheet)) // the same kind of phase: the form stays
        XCTAssertTrue(model.showForm)
    }

    func testASetupThatEndsUnpairedStaysOnTheFormWithItsProblem() {
        let model = PairingModel(phase: .settingUp, form: true)
        model.apply(.unpaired(nil))
        model.finishSetUp(nil, unpaired: true)
        XCTAssertEqual(model.screen, .form)
        XCTAssertNotNil(model.problem)
        let sheet = PairingModel(phase: .showingSheet(request()), form: true)
        sheet.apply(.unpaired(nil)) // the sheet declined
        XCTAssertEqual(sheet.screen, .form)
        let removed = PairingModel(phase: .removed, form: true)
        removed.apply(.unpaired(nil)) // Pair again
        XCTAssertEqual(removed.screen, .first)
    }

    func testANoteDoesNotSurviveAPhaseChange() {
        let model = PairingModel(phase: .enrolling(asksSecret: false), note: .waitForAnswer)
        model.apply(.enrolling(asksSecret: false))
        XCTAssertEqual(model.cancelNote, .waitForAnswer)
        model.apply(.enrolling(asksSecret: true)) // a refusal moved the screen on
        XCTAssertNil(model.cancelNote)
    }

    func testACancelOutcomeIsNotedOnlyInThePhaseItWasAskedIn() {
        let model = PairingModel(phase: .enrolling(asksSecret: true))
        model.finishCancel(.waitForAnswer, calledIn: .enrolling(asksSecret: false))
        XCTAssertNil(model.cancelNote)
        model.finishCancel(.failed("disk"), calledIn: .enrolling(asksSecret: true))
        XCTAssertEqual(model.cancelNote, .failed("disk"))
        model.apply(.unpaired(nil))
        model.apply(.enrolling(asksSecret: false))
        XCTAssertNil(model.cancelNote, "a failed erase does not reappear on a later enrolling screen")
    }

    // MARK: the first pairing while the relay does not answer (#310)

    private let relay = PairingRelay(host: "relay.example", port: 8443, key: Data((0..<65).map { UInt8($0) }))

    func testTheEnrollingBodyNamesTheAddressWhileNoDialReachedTheRelay() {
        let none = PairingModel(phase: .enrolling(asksSecret: false), link: LinkModel(light: .unreached, reachable: false, relay: relay))
        XCTAssertEqual(none.unreachedText, "Nothing answers at relay.example:8443. Check the address and that the relay is running, then Cancel to type it again.")
        let other = PairingModel(phase: .enrolling(asksSecret: false), link: LinkModel(light: .otherKey, reachable: false, relay: relay))
        XCTAssertEqual(other.unreachedText, "The relay at relay.example:8443 answered with another key. Check the relay key, then Cancel to type it again.")
        let v6 = PairingModel(phase: .enrolling(asksSecret: false), link: LinkModel(light: .unreached, reachable: false, relay: PairingRelay(host: "::1", port: 8443, key: relay.key)))
        XCTAssertEqual(v6.unreachedText?.contains("[::1]:8443"), true, "an IPv6 address in brackets, as the form takes it")
    }

    func testTheEnrollingBodyIsTodaysOnesWhenADialReachedTheRelayOrARefusalOwnsTheScreen() {
        let reached = PairingModel(phase: .enrolling(asksSecret: false), link: LinkModel(light: .otherKey, reachable: true, relay: relay))
        XCTAssertNil(reached.unreachedText, "back to today's text as soon as a dial reached the relay, though the light stays red until a rest")
        let refused = PairingModel(phase: .enrolling(asksSecret: true), link: LinkModel(light: .unreached, reachable: false, relay: relay))
        XCTAssertNil(refused.unreachedText, "a refusal keeps its own title and text")
        let unknown = PairingModel(phase: .enrolling(asksSecret: false), link: LinkModel(light: .unreached, reachable: false))
        XCTAssertNil(unknown.unreachedText, "no relay known: nothing to name")
        let paired = PairingModel(phase: .paired, link: LinkModel(light: .unreached, reachable: false, relay: relay))
        XCTAssertNil(paired.unreachedText)
    }

    func testTheCancelQuestionNamesTheKeyThatAnswered() {
        let none = PairingModel(phase: .enrolling(asksSecret: false), link: LinkModel(light: .unreached, reachable: false, relay: relay))
        XCTAssertEqual(none.unreachableTitle, "The relay does not answer.")
        let other = PairingModel(phase: .enrolling(asksSecret: false), link: LinkModel(light: .otherKey, reachable: false, relay: relay))
        XCTAssertEqual(other.unreachableTitle, "Another key answered at relay.example:8443.")
    }

    func testCancelFromEnrollingReopensTheFormFilledFromTheStoredRelay() {
        let model = PairingModel(phase: .enrolling(asksSecret: false), link: LinkModel(light: .unreached, reachable: false, relay: relay))
        model.enrolmentSecret = "ab"
        model.apply(.unpaired(nil)) // the controller erased the setup; its stored relay is gone, the model's copy is not
        XCTAssertEqual(model.screen, .form)
        XCTAssertEqual(model.address, "relay.example:8443")
        XCTAssertEqual(model.relayKey, relay.keyHex)
        XCTAssertEqual(model.relayKey.count, 130)
    }

    func testCancelFromEnrollingAfterARefusalReopensTheFormToo() {
        let model = PairingModel(phase: .enrolling(asksSecret: true), link: LinkModel(light: .connected, reachable: true, relay: relay))
        model.apply(.unpaired(nil))
        XCTAssertEqual(model.screen, .form, "the wait is left by Cancel in every case, a refusal's too")
        XCTAssertEqual(model.address, "relay.example:8443")
        XCTAssertEqual(model.relayKey, relay.keyHex)
    }

    func testTheFormIsNotReopenedFromAJoinOrWithNoRelayKnown() {
        let info = JoiningInfo(pairingString: "00", shortForm: "0000-0000-0000-0000")
        let join = PairingModel(phase: .joining(info), link: LinkModel(light: .unreached, reachable: false, relay: relay))
        join.apply(.unpaired(nil))
        XCTAssertEqual(join.screen, .first, "a join's Cancel lands on the first screen as before")
        let none = PairingModel(phase: .enrolling(asksSecret: false), link: LinkModel(light: .unreached, reachable: false))
        none.apply(.unpaired(nil))
        XCTAssertEqual(none.screen, .first)
        let removed = PairingModel(phase: .removed, link: LinkModel(relay: relay))
        removed.apply(.unpaired(nil))
        XCTAssertEqual(removed.screen, .first, "Pair again from a dead end starts at the first screen")
    }

    // MARK: the secrets

    func testBackDropsTheSecret() {
        let model = PairingModel(phase: .unpaired(nil), form: true)
        model.enrolmentSecret = "ab"
        model.back()
        XCTAssertEqual(model.enrolmentSecret, "")
        XCTAssertFalse(model.showForm)
    }

    func testARefusalOfTheAddressKeepsTheSecretAndOfTheSecretDropsIt() {
        let model = PairingModel(phase: .unpaired(nil), form: true)
        model.enrolmentSecret = "ab"
        model.finishSetUp(PairingInputError.address, unpaired: true)
        XCTAssertEqual(model.enrolmentSecret, "ab")
        XCTAssertEqual(model.refused, .address)
        model.finishSetUp(PairingInputError.enrolmentSecret, unpaired: true)
        XCTAssertEqual(model.enrolmentSecret, "")
        XCTAssertEqual(model.refused, .enrolmentSecret)
    }

    func testTheSecretIsDroppedOnceSetUpHasConsumedIt() {
        let model = PairingModel(phase: .unpaired(nil), form: true)
        model.enrolmentSecret = "ab"
        model.finishSetUp(nil, unpaired: false)
        XCTAssertEqual(model.enrolmentSecret, "")
        model.enrolmentSecret = "cd"
        model.finishSetUp(CocoaError(.fileWriteUnknown), unpaired: true)
        XCTAssertEqual(model.enrolmentSecret, "")
        XCTAssertNotNil(model.problem)
    }

    func testTheRetypedSecretIsDroppedWhenTheScreenLeavesEnrolling() {
        let model = PairingModel(phase: .enrolling(asksSecret: true))
        model.retypedSecret = "ab"
        model.apply(.enrolling(asksSecret: false))
        XCTAssertEqual(model.retypedSecret, "ab", "still enrolling")
        model.apply(.unpaired(nil))
        XCTAssertEqual(model.retypedSecret, "")
    }

    func testRetypeSaysWhenNothingIsWaitingForTheSecret() {
        let model = PairingModel(phase: .enrolling(asksSecret: true))
        model.finishRetype(.failure(PairingInputError.notReady))
        XCTAssertEqual(model.retypeProblem, "Pardner is not waiting for the secret now.")
        model.finishRetype(.failure(PairingInputError.enrolmentSecret))
        XCTAssertEqual(model.retypeProblem, "The enrolment secret is 64 hexadecimal characters.")
    }

    // MARK: the Devices screen follows the pairing

    func testTheDevicesSurviveAFaultAndRetryBecauseTheControllerPublishesOnlyAChange() {
        var list = DevicesState()
        list.rows = [DeviceRow(id: Data(repeating: 1, count: 32), kind: .app, label: nil, shortForm: "0101-0101-0101-0101", adder: .none, position: 0, active: true,
                               isThisMac: true, seenAt: nil, onlyHolderEpochs: 0, addedWhileRemoving: false),
                     DeviceRow(id: Data(repeating: 2, count: 32), kind: .bot, label: nil, shortForm: "0202-0202-0202-0202", adder: .device(Data(repeating: 1, count: 32)), position: 2,
                               active: true, isThisMac: false, seenAt: nil, onlyHolderEpochs: 0, addedWhileRemoving: false)]
        let model = PairingModel(phase: .paired, devices: DevicesModel(state: list))
        model.devices.isOpen = true
        model.apply(.fault(.failed, "the relay's address did not resolve"))
        XCTAssertFalse(model.devices.isOpen, "the sheet does not outlive the pairing")
        model.apply(.paired) // Retry: the same list, so the controller publishes nothing
        XCTAssertEqual(model.devices.rows.count, 2)
        XCTAssertTrue(model.devices.canAdd)
        XCTAssertTrue(model.devices.canRemove(list.rows[1]))
    }

    func testTheNewChannelSheetSurvivesAFaultedWriteAndRetryButNotAnUnpairing() {
        var list = DevicesState()
        list.rows = [DeviceRow(id: Data(repeating: 2, count: 32), kind: .bot, label: nil, shortForm: "0202-0202-0202-0202", adder: .none, position: 2,
                               active: true, isThisMac: false, seenAt: nil, onlyHolderEpochs: 0, addedWhileRemoving: false)]
        let model = PairingModel(phase: .paired, devices: DevicesModel(state: list))
        model.channels.present = {}
        model.channels.openNew()
        model.channels.nameText = "docs"
        // A failed write ends the connection with this fault: the sheet and the typed name wait for Retry and the answer.
        model.apply(.fault(.failed, "Pardner could not save what it is sending"))
        model.apply(.paired)
        model.channels.finishCreate(.notSaved(channel: Data(repeating: 1, count: 32)))
        XCTAssertEqual(model.channels.sheet, .create)
        XCTAssertEqual(model.channels.nameText, "docs")
        XCTAssertEqual(model.channels.problem, "Pardner could not save the new channel. Try again.")
        for phase: PairingPhase in [.removed, .unpaired(nil)] {
            model.apply(.paired)
            model.apply(phase)
            XCTAssertNil(model.channels.sheet, "\(phase)")
            XCTAssertEqual(model.channels.nameText, "")
            model.apply(.paired)
            model.channels.present = {}
            model.channels.openNew()
            model.channels.nameText = "docs"
        }
    }

    // MARK: the join form

    func testTheComputersNameIsCutThenTrimmedAndAnEmptyOneLeavesTheField() {
        XCTAssertEqual(PairingModel.fitName("  Studio Mac \n"), "Studio Mac")
        XCTAssertEqual(PairingModel.fitName(String(repeating: "a", count: 63) + " b"), String(repeating: "a", count: 63), "cut at 64 bytes, then the space at the end goes")
        XCTAssertEqual(PairingModel.fitName(String(repeating: "a", count: 63) + "\u{E9}"), String(repeating: "a", count: 63), "a letter of two bytes is not cut in half")
        XCTAssertEqual(PairingModel.fitName(String(repeating: "a", count: 64)).utf8.count, 64)
        XCTAssertEqual(PairingModel.fitName("   "), "")
    }

    func testTheComputersNameIsReadWhenTheJoinFormOpensAndKeepsWhatWasTyped() {
        let model = PairingModel(phase: .unpaired(nil))
        XCTAssertEqual(model.joinName, "", "nothing is read at launch")
        model.computerName = { "  Mac A " }
        model.openJoin()
        XCTAssertTrue(model.showJoin)
        XCTAssertEqual(model.joinName, "Mac A")
        model.joinName = "My Mac"
        model.back()
        model.computerName = { "Mac B" }
        model.openJoin()
        XCTAssertEqual(model.joinName, "My Mac", "a name the person typed stays")
        model.joinName = ""
        model.back()
        model.openJoin()
        XCTAssertEqual(model.joinName, "Mac B")
        model.joinName = ""
        model.back()
        model.computerName = { "   " }
        model.openJoin()
        XCTAssertEqual(model.joinName, "", "the placeholder shows")
    }

    /// The first device's form asks the person's name, filled with the Mac user's full name (names design 4.2).
    func testTheFirstDeviceFormOpensWithTheUsersFullNameAndKeepsWhatWasTyped() {
        let model = PairingModel(phase: .unpaired(nil))
        XCTAssertEqual(model.setupName, "", "nothing is read at launch")
        model.fullName = { "  Ada Lovelace " }
        model.openFirst()
        XCTAssertTrue(model.showForm)
        XCTAssertEqual(model.setupName, "Ada Lovelace")
        model.setupName = "Ada"
        model.back()
        model.openFirst()
        XCTAssertEqual(model.setupName, "Ada", "a name the person typed stays")
    }

    func testTheSetupOfAJoinIsToldApartFromTheSetupOfAFirstDevice() {
        XCTAssertTrue(PairingModel(phase: .settingUp, join: true).isJoinSetUp)
        XCTAssertFalse(PairingModel(phase: .settingUp, form: true).isJoinSetUp)
        XCTAssertFalse(PairingModel(phase: .showingSheet(request())).isJoinSetUp)
        XCTAssertFalse(PairingModel(phase: .unpaired(nil), join: true).isJoinSetUp, "the form is not the setup")
    }
}
