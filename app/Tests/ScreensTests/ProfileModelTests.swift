// The Profile pane's state (person profile design 8.2, 8.4): the fields show the profile the link shows until edited; a name is committed at the triggers (Return, focus loss, leaving
// the pane, the window resigning key or closing), a picture when its encode ends and a removal at once, each commit one `setProfile` carrying the fields it commits; the value of each
// field in flight is held until the `profile-write` effect shows it or its call fails; the picture is imported off the main actor and bound to the window, and the window's closing
// drops the edits and any late answer. No controller runs: the model's own calls are given.
import Conversation
import CoreGraphics
import Foundation
import ImageIO
import ProtocolHost
@testable import Relay
@testable import Screens
import UniformTypeIdentifiers
import XCTest

private let pictureA = png(2), pictureB = png(3)

/// A PNG of `side` pixels square, which `NSImage` decodes.
private func png(_ side: Int) -> Data {
    let image = CGImage(width: side, height: side, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: side * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                        bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue), provider: CGDataProvider(data: Data(repeating: UInt8(side), count: side * side * 4) as CFData)!,
                        decode: nil, shouldInterpolate: false, intent: .defaultIntent)!
    let data = NSMutableData()
    let destination = CGImageDestinationCreateWithData(data, UTType.png.identifier as CFString, 1, nil)!
    CGImageDestinationAddImage(destination, image, nil)
    CGImageDestinationFinalize(destination)
    return data as Data
}

// Conversation has a `ProfileModel` of its own (a bot's agent models): this file means the pane's.
private typealias ProfileModel = Screens.ProfileModel

@MainActor
final class ProfileModelTests: XCTestCase {
    private let queued = SendOutcome.queued(name: Data(repeating: 1, count: 16))

    private func shown(_ name: String? = "Ada", icon: Data? = nil, current: Bool = true, behind: Bool = false, base: Bool = true, notApplied: Bool = false) -> ShownProfile {
        ShownProfile(name: name, icon: icon, current: current, behind: behind, base: base, notApplied: notApplied)
    }

    /// A model whose calls are recorded and answered with `answer`, standing on a current profile (the one a pane hands over when it appears).
    private func model(answer: SendOutcome? = nil, fits: Bool = true, standing: ShownProfile? = nil) -> (ProfileModel, Sent) {
        let model = ProfileModel(controller: nil)
        let sent = Sent()
        model.write = { patch in
            sent.patches.append(patch)
            return answer ?? self.queued
        }
        model.fits = { name in
            sent.checked.append(name)
            return fits
        }
        model.track(standing ?? shown())
        return (model, sent)
    }

    @MainActor final class Sent {
        var patches: [ProfilePatch] = []
        var checked: [String] = []
    }

    /// The Settings model over a Profile model whose calls are recorded and answered `queued`, the pane open on Profile.
    private func settingsOnProfile(standing: ShownProfile? = nil) -> (SettingsModel, ProfileModel, Sent) {
        let settings = SettingsModel(devices: DevicesModel())
        settings.present = {}
        settings.open(.profile)
        let sent = Sent()
        settings.profile.write = { patch in
            sent.patches.append(patch)
            return self.queued
        }
        settings.profile.fits = { name in
            sent.checked.append(name)
            return true
        }
        settings.profile.track(standing ?? shown())
        return (settings, settings.profile, sent)
    }

    /// Yields until `done`: for a test that must see a call begin while another import's encode is still running.
    private func waitUntil(_ done: @autoclosure () -> Bool) async {
        for _ in 0..<5000 where !done() { try? await Task.sleep(for: .milliseconds(1)) }
    }

    // MARK: what the fields show

    func testTheFieldShowsTheShownNameUntilEdited() {
        let model = ProfileModel(controller: nil)
        XCTAssertEqual(model.text(shown(nil)), "")
        XCTAssertEqual(model.text(shown("Ada")), "Ada")
        model.edited = "Ada L"
        XCTAssertEqual(model.text(shown("Grace")), "Ada L", "an edit stays over a name changed on another device")
    }

    func testTheLinesTheDeviceStateGives() {
        XCTAssertEqual(ProfileModel.notice(shown(current: false)), "Reading your profile…")
        XCTAssertEqual(ProfileModel.notice(shown(current: false, behind: true)), "Your profile from your other devices is still being read.")
        XCTAssertEqual(ProfileModel.notice(shown(notApplied: true)), "Your last change to your profile was not applied. Make it again if you still want it.")
        XCTAssertNil(ProfileModel.notice(shown()))
    }

    func testAMarkShowsTheChosenImageThenTheProfilesPicture() async {
        let (model, _) = model()
        XCTAssertNil(model.image(shown(icon: nil)))
        XCTAssertNotNil(model.image(shown(icon: pictureA)))
        await model.removePicture(shown(icon: pictureA))?.value
        XCTAssertNil(model.image(shown(icon: pictureA)), "removed: the initial")
        await imported(model, .success(pictureB))
        XCTAssertNotNil(model.image(shown(icon: nil)))
    }

    // MARK: the name's commit (design 8.4)

    func testANameIsCommittedAloneAndCheckedFirst() async {
        let (model, sent) = model()
        model.edited = "Grace"
        await model.commitName(shown("Ada"))?.value
        XCTAssertEqual(sent.checked, ["Grace"])
        XCTAssertEqual(sent.patches, [ProfilePatch(name: "Grace")], "no picture key: the picture is not edited")
        XCTAssertNil(model.problem)
        XCTAssertEqual(model.edited, "Grace", "the edit stays until the effect shows it saved")
    }

    func testTheEndsOfANameAreTrimmed() async {
        let (model, sent) = model()
        model.edited = "  Grace \n"
        await model.commitName(shown("Ada"))?.value
        XCTAssertEqual(sent.patches, [ProfilePatch(name: "Grace")])
    }

    /// Round 1, m2: an edit equal to the standing name goes, so the field follows another device's rename again.
    func testAnEditEqualToTheStandingNameOrEmptyIsDroppedAndTheFieldFollowsAnotherDevice() {
        let (model, sent) = model()
        model.edited = " Ada "
        XCTAssertNil(model.commitName(shown("Ada")), "a trailing space is no change")
        XCTAssertNil(model.edited)
        XCTAssertEqual(model.text(shown("Grace")), "Grace", "a rename from another device shows")
        model.edited = "   "
        XCTAssertNil(model.commitName(shown("Ada")))
        XCTAssertNil(model.edited, "a cleared field shows the standing name again")
        XCTAssertEqual(model.text(shown("Ada")), "Ada")
        XCTAssertEqual(sent.patches, [])
        XCTAssertEqual(sent.checked, [])
    }

    func testNothingIsCommittedWhileTheDeviceIsNotCurrentAndTheEditStays() async {
        let (model, sent) = model()
        model.edited = "Grace"
        XCTAssertNil(model.commitName(shown("Ada", current: false)))
        XCTAssertNil(model.commitName(shown("Ada", current: false, behind: true)))
        XCTAssertEqual(model.edited, "Grace")
        await model.commitName(shown("Ada"))?.value
        XCTAssertEqual(sent.patches, [ProfilePatch(name: "Grace")], "the next trigger on a current device commits it")
    }

    func testNothingEditedCommitsNothing() {
        let (model, sent) = model()
        XCTAssertNil(model.commitName(shown("Ada")))
        XCTAssertEqual(sent.patches, [])
    }

    func testANameThePackageRefusesIsNotSentAndSaysWhyAndCanBeTriedAgain() async {
        let (model, sent) = model(fits: false)
        model.edited = "bad @name"
        await model.commitName(shown("Ada"))?.value
        XCTAssertEqual(model.problem, "Use up to 64 characters, with no hidden characters and no @.")
        XCTAssertEqual(sent.patches, [])
        XCTAssertEqual(model.edited, "bad @name", "the edit stays")
        model.fits = { name in
            sent.checked.append(name)
            return true
        }
        model.edited = "bad name"
        await model.commitName(shown("Ada"))?.value
        XCTAssertEqual(sent.patches, [ProfilePatch(name: "bad name")])
        XCTAssertNil(model.problem)
    }

    /// The same name typed again is sent again after a refusal of the check: the value in flight left its slot at that outcome.
    func testANameTheCheckRefusedCanBeCommittedAgainAtTheNextTrigger() async {
        let (model, sent) = model(fits: false)
        model.edited = "bad @name"
        await model.commitName(shown("Ada"))?.value
        await model.commitName(shown("Ada"))?.value
        XCTAssertEqual(sent.checked, ["bad @name", "bad @name"])
    }

    func testEachRefusalSaysSomethingPlainAndKeepsTheNameEdit() async {
        let cases: [(SendOutcome, String)] = [
            (.refused("bad-input"), "Pardner could not save your profile: check your name and try again."),
            (.refused("not-ready"), "Pardner is still reading your devices. Try again in a moment."),
            (.refused("something-new"), "Pardner could not save your profile. Try again in a moment."),
            (.notSaved, "Pardner could not store your profile on this Mac."),
            (.ended, "Pardner is not connected. Try again in a moment."),
        ]
        for (outcome, line) in cases {
            let (model, sent) = model(answer: outcome)
            model.edited = "Grace"
            await model.commitName(shown("Ada"))?.value
            XCTAssertEqual(model.problem, line)
            XCTAssertEqual(model.edited, "Grace", "\(outcome)")
            // Round 1, S1: the value left its slot at this outcome, so the next trigger sends it again.
            await model.commitName(shown("Ada"))?.value
            XCTAssertEqual(sent.patches.count, 2, "\(outcome)")
        }
    }

    func testAThrownErrorTellsItsReasonKeepsTheEditAndFreesTheSlot() async {
        let model = ProfileModel(controller: nil)
        var calls = 0
        model.write = { _ in
            calls += 1
            throw HostError.faulted("the link broke")
        }
        model.fits = { _ in true }
        model.edited = "Grace"
        await model.commitName(shown("Ada"))?.value
        XCTAssertNotNil(model.problem)
        XCTAssertEqual(model.edited, "Grace")
        await model.commitName(shown("Ada"))?.value
        XCTAssertEqual(calls, 2)
    }

    /// Round 1, S1, `not-ready`: the device stopped being current between the commit and the call. The name edit stays and its next trigger commits it again.
    func testNotReadyKeepsTheNameAndTheNextTriggerCommitsItAgain() async {
        let (model, sent) = model(answer: .refused("not-ready"))
        model.edited = "Grace"
        await model.commitName(shown("Ada"))?.value
        XCTAssertEqual(model.edited, "Grace")
        model.write = { patch in
            sent.patches.append(patch)
            return self.queued
        }
        await model.commitName(shown("Ada"))?.value
        XCTAssertEqual(sent.patches, [ProfilePatch(name: "Grace"), ProfilePatch(name: "Grace")])
        XCTAssertNil(model.problem, "the second call was queued")
    }

    // MARK: the value in flight

    /// `queued` ends nothing: the effect does. In between the edit stays, a second commit of the value is skipped, and an effect that is not the commit's changes nothing.
    func testTheAnswerBeforeTheEffectKeepsTheEditAndTheValueInFlightUntilTheEffectComes() async {
        let (model, sent) = model()
        model.edited = "Grace"
        await model.commitName(shown("Ada"))?.value
        XCTAssertEqual(model.text(shown("Ada")), "Grace", "the old profile is not shown in between")
        XCTAssertNil(model.commitName(shown("Ada")), "the same value is not sent twice")
        model.written(shown("Ada", current: false)) // an effect that is not the commit's: the profile shown is not what was sent
        XCTAssertEqual(model.edited, "Grace")
        XCTAssertNil(model.commitName(shown("Ada")))
        model.written(shown("Grace"))
        XCTAssertNil(model.edited, "the pane then stands on the saved profile")
        XCTAssertEqual(model.text(shown("Grace")), "Grace")
        XCTAssertEqual(sent.patches.count, 1)
        // The slot is free again: the name changed to another value is committed.
        model.edited = "Ada"
        XCTAssertNotNil(model.commitName(shown("Grace")))
    }

    func testTheEffectBeforeTheAnswerClearsTheEditAndTheAnswerChangesNothing() async {
        let (model, _) = model()
        model.edited = "Grace"
        let gate = AsyncGate()
        model.write = { _ in
            await gate.wait()
            return self.queued
        }
        let task = model.commitName(shown("Ada"))
        model.written(shown("Grace"))
        XCTAssertNil(model.edited)
        gate.open()
        await task?.value
        XCTAssertNil(model.problem)
        XCTAssertNil(model.edited)
    }

    /// Text typed after the commit stays, and so does a picture chosen after it.
    func testWhatIsTypedAfterACommitStaysWhenTheEffectComes() async {
        let (model, _) = model()
        model.edited = "Grace"
        await model.commitName(shown("Ada"))?.value
        model.edited = "Grace H"
        await choose(model, pictureB)
        model.written(shown("Grace"))
        XCTAssertEqual(model.edited, "Grace H")
        XCTAssertEqual(model.picture, .set(pictureB))
    }

    /// Return and the window closing in one turn: the value is in flight from the commit, before the name's check is awaited.
    func testReturnThenTheWindowClosingInOneTurnSendsOnce() async {
        let (settings, profile, sent) = settingsOnProfile()
        profile.edited = "Grace"
        let gate = AsyncGate()
        profile.fits = { name in
            await gate.wait()
            sent.checked.append(name)
            return true
        }
        let first = profile.commitName(shown("Ada")) // Return
        settings.close() // Escape, in the same turn
        XCTAssertNil(profile.edited)
        gate.open()
        await first?.value
        await profile.lastCall?.value
        XCTAssertEqual(sent.checked, ["Grace"])
        XCTAssertEqual(sent.patches, [ProfilePatch(name: "Grace")])
    }

    /// Round 2, m1: an earlier call's outcome clears the slot only while it holds that call's value, so a later commit's value is not sent a third time.
    func testAnEarlierCallsOutcomeDoesNotClearALaterCommitsValue() async {
        let (model, sent) = model()
        let gate = AsyncGate()
        model.write = { patch in
            sent.patches.append(patch)
            if patch.name == "Grace" {
                await gate.wait()
                return .refused("not-ready")
            }
            return self.queued
        }
        model.edited = "Grace"
        let first = model.commitName(shown("Ada"))
        await waitUntil(sent.patches.count == 1)
        model.edited = "Linus"
        await model.commitName(shown("Ada"))?.value
        gate.open()
        await first?.value
        XCTAssertEqual(model.problem, "Pardner is still reading your devices. Try again in a moment.")
        XCTAssertNil(model.commitName(shown("Ada")), "Linus is still in flight")
        XCTAssertEqual(sent.patches.map(\.name), ["Grace", "Linus"])
    }

    /// Round 1, S1 on revision 5: Mac B's picture was placed first, Mac A's rename over the same base was read back with no part. The pane shows the standing name with the line of 3.2,
    /// and the rename typed again is sent. Both orders of the answer and the effect.
    func testACommitThatTookNoPartShowsTheStandingProfileAndTheNameTypedAgainIsSent() async {
        for answerFirst in [true, false] {
            let (model, sent) = model()
            let standing = shown("Margaret", icon: pictureB)
            model.edited = "Mags"
            let gate = AsyncGate()
            model.write = { patch in
                sent.patches.append(patch)
                if !answerFirst { await gate.wait() }
                return self.queued
            }
            let task = model.commitName(standing)
            if answerFirst { await task?.value }
            model.written(shown("Mags", icon: pictureB)) // pending {Mags, B's picture}: the entry is stored
            if !answerFirst {
                gate.open()
                await task?.value
            }
            XCTAssertEqual(model.text(shown("Mags", icon: pictureB)), "Mags", "answerFirst: \(answerFirst)")
            // Read back with no part: the entry is dropped, the standing profile shows, the line says so.
            let lost = shown("Margaret", icon: pictureB, notApplied: true)
            model.written(lost)
            XCTAssertEqual(model.text(lost), "Margaret", "the standing name, not the lost one")
            XCTAssertEqual(ProfileModel.notice(lost), "Your last change to your profile was not applied. Make it again if you still want it.")
            XCTAssertNil(model.edited)
            model.edited = "Mags"
            await model.commitName(lost)?.value
            XCTAssertEqual(sent.patches.map(\.name), ["Mags", "Mags"], "the rename typed again is sent (answerFirst: \(answerFirst))")
        }
    }

    // MARK: the triggers of the window (design 8.4, 3, 4, 5)

    func testLeavingTheProfilePaneCommitsTheName() async {
        let (settings, profile, sent) = settingsOnProfile()
        profile.edited = "Grace"
        settings.open(.profile)
        XCTAssertEqual(sent.patches, [], "the same pane is no trigger")
        settings.open(.devices)
        await profile.lastCall?.value
        XCTAssertEqual(sent.patches, [ProfilePatch(name: "Grace")])
        XCTAssertEqual(profile.edited, "Grace", "another pane keeps the edit until the effect")
    }

    func testTheWindowResigningKeyCommitsTheName() async {
        let (settings, profile, sent) = settingsOnProfile()
        profile.edited = "Grace"
        settings.windowResignedKey()
        await profile.lastCall?.value
        XCTAssertEqual(sent.patches, [ProfilePatch(name: "Grace")])
    }

    func testTheWindowClosingCommitsTheNameBeforeTheEditsGo() async {
        let (settings, profile, sent) = settingsOnProfile()
        profile.edited = "Grace"
        settings.close()
        XCTAssertNil(profile.edited)
        await profile.lastCall?.value
        XCTAssertEqual(sent.patches, [ProfilePatch(name: "Grace")])
        XCTAssertNil(profile.problem)
    }

    func testClosingTheWindowDropsALateAnswersSentenceButNotTheValueInFlight() async {
        let (settings, profile, _) = settingsOnProfile()
        let gate = AsyncGate()
        profile.write = { _ in
            await gate.wait()
            return .refused("bad-input")
        }
        profile.edited = "Ada"
        let task = profile.commitName(shown("Grace"))
        let asked = profile.ticket
        settings.open(.devices)
        XCTAssertEqual(profile.edited, "Ada", "another pane keeps the edit")
        settings.close()
        XCTAssertNil(profile.edited)
        profile.edited = "Ada"
        XCTAssertNil(profile.commitName(shown("Grace")), "the value in flight outlives the window: a reopened pane cannot send it twice")
        gate.open()
        await task?.value
        XCTAssertNil(profile.problem, "the answer belongs to a closed window")
        XCTAssertNotEqual(asked, profile.ticket)
        XCTAssertNotNil(profile.commitName(shown("Grace")), "the call ended, so its value left the slot")
    }

    /// Round 2, r2-c1: the pairing ended, `reset()` cleared the edits, and the window's `onDisappear` then calls `close()`: nothing is committed into the ended pairing.
    func testTheCloseOfAnEndedPairingCommitsNothing() async {
        let (settings, profile, sent) = settingsOnProfile()
        profile.edited = "Grace"
        settings.reset()
        XCTAssertNil(profile.edited, "the edits go first")
        settings.close(ifEpoch: settings.epoch) // what `onDisappear` runs
        await profile.lastCall?.value
        XCTAssertEqual(sent.patches, [])
        XCTAssertEqual(sent.checked, [])
    }

    func testAResetDropsEverythingAndIgnoresAnAnswerOfTheOldPairing() async {
        let (settings, profile, _) = settingsOnProfile()
        let gate = AsyncGate()
        profile.write = { _ in
            await gate.wait()
            return .refused("bad-input")
        }
        profile.edited = "Ada"
        let old = profile.commitName(shown("Grace"))
        settings.reset()
        XCTAssertNil(profile.edited, "a phase change drops it")
        let second = AsyncGate()
        profile.write = { _ in
            await second.wait()
            return .ended
        }
        profile.track(shown("Grace"))
        profile.edited = "Ada"
        let new = profile.commitName(shown("Grace"))
        XCTAssertNotNil(new, "the value of the old pairing's call is not in flight any more")
        gate.open()
        await old?.value
        XCTAssertNil(profile.problem, "the old answer is no concern of the new pairing")
        XCTAssertEqual(profile.edited, "Ada")
        second.open()
        await new?.value
        XCTAssertEqual(profile.problem, "Pardner is not connected. Try again in a moment.")
    }

    /// A reset while the name's check is awaited ends the call there: nothing is written into the ended pairing, and it says nothing.
    func testAResetDuringTheNameCheckWritesNothing() async {
        let (settings, profile, sent) = settingsOnProfile()
        let gate = AsyncGate()
        profile.fits = { name in
            sent.checked.append(name)
            await gate.wait()
            return true
        }
        profile.edited = "Grace"
        let call = profile.commitName(shown("Ada"))
        XCTAssertNotNil(call)
        settings.reset()
        gate.open()
        await call?.value
        XCTAssertEqual(sent.checked, ["Grace"], "the check was awaited")
        XCTAssertEqual(sent.patches, [], "no write into the ended pairing")
        XCTAssertNil(profile.problem)
    }

    func testThePersonIdIsReadWhenThePaneOpensAndGoesWithThePairing() async {
        let settings = SettingsModel(devices: DevicesModel())
        settings.present = {}
        settings.profile.loadPerson = { String(repeating: "ab", count: 32) }
        XCTAssertNil(settings.profile.person)
        settings.open(.profile)
        await settings.profile.pendingPerson?.value
        XCTAssertEqual(settings.profile.person, String(repeating: "ab", count: 32))
        settings.reset()
        XCTAssertNil(settings.profile.person)
    }

    // MARK: the picture

    private func imported(_ model: ProfileModel, _ result: Result<Data, AvatarImport.Refusal>) async {
        model.makePicture = { _ in result }
        await model.importPicture(from: URL(fileURLWithPath: "/nonexistent/picture.png"))?.value
    }

    /// A picture chosen, through the import with a stand-in for the file's reading.
    private func choose(_ model: ProfileModel, _ bytes: Data) async { await imported(model, .success(bytes)) }

    func testAPictureIsCommittedAloneWhenItsEncodeEndsAndTheNameIsNeverSent() async {
        let (model, sent) = model()
        await choose(model, pictureA)
        XCTAssertEqual(sent.patches, [ProfilePatch(picture: .set(pictureA))], "no name key: the name is not edited")
        XCTAssertEqual(sent.checked, [])
        XCTAssertEqual(model.picture, .set(pictureA), "the chosen picture shows until the effect")
        XCTAssertNotNil(model.pictureImage)
        // The same bytes again while in flight are no second call.
        await choose(model, pictureA)
        XCTAssertEqual(sent.patches.count, 1)
        model.written(shown("Ada", icon: pictureA))
        XCTAssertNil(model.picture)
        XCTAssertNil(model.pictureImage)
        // The picture the profile has is no edit.
        await choose(model, pictureA)
        XCTAssertEqual(sent.patches.count, 1)
        XCTAssertNil(model.picture)
    }

    func testAChosenFileRefusedKeepsTheLastChoiceAndSaysWhy() async {
        let (model, sent) = model()
        await imported(model, .success(pictureA))
        XCTAssertEqual(model.picture, .set(pictureA))
        XCTAssertNotNil(model.pictureImage)
        XCTAssertFalse(model.importing)
        await imported(model, .failure(.tooSmall))
        XCTAssertEqual(model.pictureProblem, "The image is smaller than 16 pixels a side.")
        XCTAssertEqual(model.picture, .set(pictureA), "the last choice stays")
        await imported(model, .failure(.unfit))
        XCTAssertEqual(model.pictureProblem, "Pardner could not make this picture small enough. Try another one.")
        await imported(model, .success(Data("not a png".utf8)))
        XCTAssertEqual(model.pictureProblem, "Pardner cannot read this file as an image.", "bytes the platform cannot draw are no picture")
        XCTAssertEqual(sent.patches.count, 1, "a refused file is no call")
    }

    func testRemovingThePictureTheProfileHasIsCommittedAtOnce() async {
        let (model, sent) = model()
        XCTAssertTrue(model.hasPicture(shown(icon: pictureA)))
        await model.removePicture(shown(icon: pictureA))?.value
        XCTAssertEqual(sent.patches, [ProfilePatch(picture: .remove)])
        XCTAssertFalse(model.hasPicture(shown(icon: pictureA)), "Remove picture is offered only while there is one")
        XCTAssertNil(model.removePicture(shown(icon: pictureA)), "the removal is in flight")
        model.written(shown(icon: nil))
        XCTAssertNil(model.picture)
    }

    func testRemovingAChosenPictureWithNoneStandingIsNoCall() async {
        let (model, sent) = model()
        await choose(model, pictureB)
        XCTAssertTrue(model.hasPicture(shown(icon: nil)))
        XCTAssertNil(model.removePicture(shown(icon: nil)))
        XCTAssertFalse(model.hasPicture(shown(icon: nil)))
        XCTAssertEqual(sent.patches.count, 1, "only the choice")
    }

    func testRemoveDropsAnImportStillRunning() async {
        let (model, sent) = model()
        let gate = AsyncGate()
        model.makePicture = { _ in
            gate.blockUntilOpen()
            return .success(pictureA)
        }
        let task = model.importPicture(from: URL(fileURLWithPath: "/x"))
        model.removePicture(shown(icon: nil))
        XCTAssertFalse(model.importing)
        gate.open()
        await task?.value
        XCTAssertNil(model.picture)
        XCTAssertEqual(sent.patches, [])
    }

    func testAnImportThatEndsAfterTheWindowClosedOrALaterChoiceIsDropped() async {
        let (model, sent) = model()
        let gate = AsyncGate()
        model.makePicture = { _ in
            gate.blockUntilOpen()
            return .success(pictureA)
        }
        let task = model.importPicture(from: URL(fileURLWithPath: "/x"))
        XCTAssertTrue(model.importing)
        model.clear()
        XCTAssertFalse(model.importing)
        gate.open()
        await task?.value
        XCTAssertNil(model.picture, "the window closed first")
        XCTAssertEqual(sent.patches, [])
        XCTAssertNil(model.importPicture(from: URL(fileURLWithPath: "/x"), for: model.ticket - 1), "a panel of a closed window answers nothing")

        let slow = AsyncGate(), fast = AsyncGate()
        model.makePicture = { url in
            let older = url.lastPathComponent == "a"
            (older ? slow : fast).blockUntilOpen()
            return .success(older ? pictureB : pictureA)
        }
        let first = model.importPicture(from: URL(fileURLWithPath: "/a"))
        let second = model.importPicture(from: URL(fileURLWithPath: "/b"))
        fast.open()
        await second?.value
        slow.open()
        await first?.value
        XCTAssertEqual(model.picture, .set(pictureA), "the newer choice stands over an older one that ended later")
        XCTAssertEqual(sent.patches, [ProfilePatch(picture: .set(pictureA))], "and the older one was never committed")
    }

    /// A picture whose encode ends after the device stopped being current is dropped.
    func testAPictureThatEndsWhileTheDeviceIsNotCurrentIsDropped() async {
        let (model, sent) = model()
        let gate = AsyncGate()
        model.makePicture = { _ in
            gate.blockUntilOpen()
            return .success(pictureA)
        }
        let task = model.importPicture(from: URL(fileURLWithPath: "/x"))
        model.track(shown(current: false))
        gate.open()
        await task?.value
        XCTAssertNil(model.picture)
        XCTAssertNil(model.pictureImage)
        XCTAssertFalse(model.importing)
        XCTAssertEqual(sent.patches, [])
    }

    /// With no profile to build over a picture alone cannot be saved (`setProfile` refuses a patch with no name): it is kept, and the name's commit sends both.
    func testWithNoProfileToBuildOverThePictureIsKeptAndTheNamesCommitSendsBoth() async {
        let noBase = shown(nil, base: false)
        let (model, sent) = model(standing: noBase)
        await choose(model, pictureA)
        XCTAssertEqual(sent.patches, [], "no name, no call")
        XCTAssertEqual(model.picture, .set(pictureA))
        XCTAssertTrue(model.hasPicture(noBase))
        XCTAssertNil(model.commitName(noBase), "no name typed")
        model.edited = "Ada"
        await model.commitName(noBase)?.value
        XCTAssertEqual(sent.checked, ["Ada"])
        XCTAssertEqual(sent.patches, [ProfilePatch(name: "Ada", picture: .set(pictureA))], "one call with both fields")
        XCTAssertNil(model.commitName(noBase), "both are in flight")
        model.written(shown("Ada", icon: pictureA))
        XCTAssertNil(model.edited)
        XCTAssertNil(model.picture)
    }

    /// The name was committed alone, and the encode of the picture ended after it, before the effect: the picture is kept and committed at the effect that makes `base` true.
    func testAPictureWhoseEncodeEndsAfterTheNamesLoneCommitIsCommittedAtTheEffect() async {
        let noBase = shown(nil, base: false)
        let (model, sent) = model(standing: noBase)
        model.edited = "Ada"
        await model.commitName(noBase)?.value
        XCTAssertEqual(sent.patches, [ProfilePatch(name: "Ada")])
        await choose(model, pictureA)
        XCTAssertEqual(sent.patches.count, 1, "no base yet: kept")
        let now = shown("Ada", base: true)
        await model.written(now)?.value
        XCTAssertEqual(sent.patches, [ProfilePatch(name: "Ada"), ProfilePatch(picture: .set(pictureA))])
        XCTAssertNil(model.written(now), "committed once")
        XCTAssertNil(model.edited)
    }

    func testANameCommitDoesNotSendAPictureAlreadyInFlight() async {
        let (model, sent) = model()
        await choose(model, pictureA)
        model.edited = "Grace"
        await model.commitName(shown("Ada"))?.value
        XCTAssertEqual(sent.patches, [ProfilePatch(picture: .set(pictureA)), ProfilePatch(name: "Grace")])
    }

    /// A picture the call of a name-and-picture commit could not send because the check refused the name stays kept.
    func testARefusedNameKeepsThePictureKept() async {
        let noBase = shown(nil, base: false)
        let (model, sent) = model(fits: false, standing: noBase)
        await choose(model, pictureA)
        model.edited = "bad @name"
        await model.commitName(noBase)?.value
        XCTAssertEqual(model.picture, .set(pictureA))
        XCTAssertEqual(sent.patches, [])
    }

    /// A `bad-input` names the picture only when the patch sent carried a file: a name alone, and a removal, have none to blame.
    func testABadInputBlamesThePictureOnlyWhenOneWasSent() async {
        let (named, _) = model(answer: .refused("bad-input"))
        named.edited = "Grace"
        await named.commitName(shown("Ada"))?.value
        XCTAssertEqual(named.problem, "Pardner could not save your profile: check your name and try again.")
        let (removed, _) = model(answer: .refused("bad-input"))
        await removed.removePicture(shown("Ada", icon: pictureA))?.value
        XCTAssertEqual(removed.problem, "Pardner could not save your profile: check your name and try again.", "a removal has no file either")
        let (file, _) = model(answer: .refused("bad-input"))
        await choose(file, pictureA)
        XCTAssertEqual(file.problem, "This file is not a picture Pardner can use.")
    }

    /// Round 1, m3: a refusal drops the picture edit when it is still what the call sent, so the pane shows the standing picture; a newer choice stays, and the newer value stays in flight.
    func testARefusedPictureIsDroppedFromTheEditsUnlessANewerChoiceCameAfter() async {
        let (model, sent) = model()
        let gate = AsyncGate()
        model.write = { patch in
            sent.patches.append(patch)
            if patch.picture == .set(pictureA) {
                await gate.wait()
                return .refused("bad-input")
            }
            return self.queued
        }
        // The refused picture alone: dropped.
        let (alone, _) = self.model(answer: .refused("bad-input"))
        await choose(alone, pictureA)
        XCTAssertNil(alone.picture)
        XCTAssertNil(alone.pictureImage)
        XCTAssertEqual(alone.problem, "This file is not a picture Pardner can use.")
        // A newer choice stays over the older call's refusal.
        model.makePicture = { _ in .success(pictureA) }
        let first = model.importPicture(from: URL(fileURLWithPath: "/a"))
        await waitUntil(sent.patches.count == 1)
        model.makePicture = { _ in .success(pictureB) }
        await model.importPicture(from: URL(fileURLWithPath: "/b"))?.value
        gate.open()
        await first?.value
        XCTAssertEqual(model.picture, .set(pictureB), "the newer choice stays")
        await choose(model, pictureB)
        XCTAssertEqual(sent.patches.count, 2, "and its value is still in flight")
    }

    /// Round 1, c2: `not-ready` drops the picture edit, so the pane shows the standing picture, and leaves the name in the field for its next trigger.
    func testNotReadyDropsThePictureAndKeepsTheName() async {
        let noBase = shown(nil, base: false)
        let (model, sent) = model(answer: .refused("not-ready"), standing: noBase)
        await choose(model, pictureA)
        model.edited = "Ada"
        await model.commitName(noBase)?.value
        XCTAssertEqual(sent.patches, [ProfilePatch(name: "Ada", picture: .set(pictureA))])
        XCTAssertNil(model.picture)
        XCTAssertNil(model.pictureImage)
        XCTAssertEqual(model.edited, "Ada")
        XCTAssertEqual(model.problem, "Pardner is still reading your devices. Try again in a moment.")
    }
}

/// A latch a test opens: an async wait for the model's calls, and a blocking one for the import that runs off the main actor.
private final class AsyncGate: @unchecked Sendable {
    private let semaphore = DispatchSemaphore(value: 0)
    private let lock = NSLock()
    private var opened = false
    private var waiters: [CheckedContinuation<Void, Never>] = []

    func open() {
        lock.lock()
        opened = true
        let all = waiters
        waiters = []
        lock.unlock()
        all.forEach { $0.resume() }
        semaphore.signal()
    }

    func wait() async {
        await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
            lock.lock()
            if opened { lock.unlock(); continuation.resume() } else { waiters.append(continuation); lock.unlock() }
        }
    }

    func blockUntilOpen() {
        semaphore.wait()
        semaphore.signal()
    }
}
