// The Profile pane's state (person profile design 8.2): the fields show the profile the link shows until edited, Save is offered for a field that differs once the device is
// current, a Save sends the edited fields alone and ends at the `profile-write` effect, the picture is imported off the main actor and bound to the window, and the window's
// closing drops the edits and any late answer. No controller runs: the model's own calls are given.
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

    /// A model whose calls are recorded and answered with `answer`.
    private func model(answer: SendOutcome? = nil, fits: Bool = true) -> (ProfileModel, Sent) {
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
        return (model, sent)
    }

    @MainActor final class Sent {
        var patches: [ProfilePatch] = []
        var checked: [String] = []
    }

    // MARK: what the fields show, and when Save is offered

    func testTheFieldShowsTheShownNameUntilEdited() {
        let model = ProfileModel(controller: nil)
        XCTAssertEqual(model.text(shown(nil)), "")
        XCTAssertEqual(model.text(shown("Ada")), "Ada")
        model.edited = "Ada L"
        XCTAssertEqual(model.text(shown("Grace")), "Ada L", "an edit stays over a name changed on another device")
    }

    func testSaveIsOfferedForAFieldThatDiffersOnceTheDeviceIsCurrent() {
        let model = ProfileModel(controller: nil)
        XCTAssertFalse(model.canSave(shown()), "nothing edited")
        model.edited = " Ada "
        XCTAssertFalse(model.canSave(shown("Ada")), "the ends are trimmed before the comparison")
        model.edited = "   "
        XCTAssertFalse(model.canSave(shown("Ada")), "a cleared name is not saved")
        XCTAssertFalse(model.canSave(shown(nil, base: false)))
        model.edited = "Ada Lovelace"
        XCTAssertTrue(model.canSave(shown("Ada")))
        XCTAssertTrue(model.canSave(shown(nil, base: false)), "the name is what a first profile is built from")
        XCTAssertFalse(model.canSave(shown("Ada", current: false)), "not before the device has read the profile")
        XCTAssertFalse(model.canSave(shown("Ada", current: false, behind: true)))
    }

    func testAPictureAloneIsSavedOverAProfileAndNeverWithoutOne() async {
        let model = ProfileModel(controller: nil)
        await choose(model, pictureA)
        XCTAssertTrue(model.canSave(shown("Ada")))
        XCTAssertFalse(model.canSave(shown(nil, base: false)), "with no profile to build over the name is required")
        XCTAssertFalse(model.canSave(shown("Ada", icon: pictureA)), "the picture shown is not an edit")
        model.edited = "Ada"
        XCTAssertTrue(model.canSave(shown(nil, base: false)))
        model.edited = ""
        XCTAssertFalse(model.canSave(shown("Ada")), "a cleared field is not a name, whatever else was edited")
    }

    func testRemovingThePictureTheProfileHasIsAnEditAndRemovingAChosenOneIsNot() async {
        let model = ProfileModel(controller: nil)
        XCTAssertTrue(model.hasPicture(shown(icon: pictureA)))
        model.removePicture(shown(icon: pictureA))
        XCTAssertFalse(model.hasPicture(shown(icon: pictureA)), "Remove picture is offered only while there is one")
        XCTAssertTrue(model.canSave(shown(icon: pictureA)))
        XCTAssertFalse(model.canSave(shown(icon: nil)), "nothing to remove")
        await choose(model, pictureB)
        XCTAssertTrue(model.hasPicture(shown(icon: nil)))
        model.removePicture(shown(icon: nil))
        XCTAssertFalse(model.hasPicture(shown(icon: nil)))
        XCTAssertFalse(model.canSave(shown(icon: nil)), "a chosen picture removed is back to what the profile has")
    }

    func testTheLinesTheDeviceStateGives() {
        XCTAssertEqual(ProfileModel.notice(shown(current: false)), "Reading your profile…")
        XCTAssertEqual(ProfileModel.notice(shown(current: false, behind: true)), "Your profile from your other devices is still being read.")
        XCTAssertEqual(ProfileModel.notice(shown(notApplied: true)), "Your last change to your profile was not applied. Make it again if you still want it.")
        XCTAssertNil(ProfileModel.notice(shown()))
    }

    // MARK: Save

    func testASaveSendsTheEditedFieldsAloneAndChecksTheNameFirst() async throws {
        let (model, sent) = model()
        model.edited = "Grace"
        await model.save(shown("Ada"))?.value
        XCTAssertEqual(sent.checked, ["Grace"])
        XCTAssertEqual(sent.patches, [ProfilePatch(name: "Grace")], "no picture key: the picture is not edited")
        model.written(shown("Grace"))
        await choose(model, pictureA)
        await model.save(shown("Ada"))?.value
        XCTAssertEqual(sent.patches.last, ProfilePatch(picture: .set(pictureA)), "a name not edited is never sent back")
        XCTAssertEqual(sent.checked, ["Grace"], "no name, no check")
        model.written(shown("Ada", icon: pictureA))
        model.edited = "Ada"
        model.removePicture(shown("Ada", icon: pictureA))
        await model.save(shown("Ada", icon: pictureA))?.value
        XCTAssertEqual(sent.patches.last, ProfilePatch(picture: .remove), "a name equal to the shown one is not sent")
    }

    func testANameThePackageRefusesIsNotSentAndSaysWhy() async {
        let (model, sent) = model(fits: false)
        model.edited = "bad @name"
        await model.save(shown("Ada"))?.value
        XCTAssertEqual(model.problem, "Use up to 64 characters, with no hidden characters and no @.")
        XCTAssertEqual(sent.patches, [])
        XCTAssertFalse(model.working)
        XCTAssertEqual(model.edited, "bad @name", "the edit stays")
    }

    func testEachRefusalSaysSomethingPlainAndKeepsTheEdits() async {
        let cases: [(SendOutcome, String)] = [
            (.refused("bad-input"), "This file is not a picture Pardner can use."),
            (.refused("not-ready"), "Pardner is still reading your devices. Try again in a moment."),
            (.refused("something-new"), "Pardner could not save your profile. Try again in a moment."),
            (.notSaved, "Pardner could not store your profile on this Mac."),
            (.ended, "Pardner is not connected. Try again in a moment."),
        ]
        for (outcome, line) in cases {
            let (model, _) = model(answer: outcome)
            model.edited = "Grace"
            await choose(model, pictureA)
            await model.save(shown("Ada"))?.value
            XCTAssertEqual(model.problem, line)
            XCTAssertFalse(model.working, "a refusal ends the Save")
            XCTAssertEqual(model.edited, "Grace")
            XCTAssertEqual(model.picture, .set(pictureA))
        }
    }

    /// A `bad-input` names the picture only when the patch sent carried one: a name alone has no file to blame.
    func testABadInputBlamesThePictureOnlyWhenOneWasSent() async {
        let (named, _) = model(answer: .refused("bad-input"))
        named.edited = "Grace"
        await named.save(shown("Ada"))?.value
        XCTAssertEqual(named.problem, "Pardner could not save your profile: check your name and try again.")
        XCTAssertFalse(named.working)
        XCTAssertEqual(named.edited, "Grace")
        let (removed, _) = model(answer: .refused("bad-input"))
        removed.removePicture(shown("Ada", icon: pictureA))
        await removed.save(shown("Ada", icon: pictureA))?.value
        XCTAssertEqual(removed.problem, "Pardner could not save your profile: check your name and try again.", "a removal has no file either")
        let (both, _) = model(answer: .refused("bad-input"))
        both.edited = "Grace"
        await choose(both, pictureA)
        await both.save(shown("Ada"))?.value
        XCTAssertEqual(both.problem, "This file is not a picture Pardner can use.")
    }

    func testAThrownErrorEndsTheSaveAndTellsItsReason() async {
        let model = ProfileModel(controller: nil)
        model.write = { _ in throw HostError.faulted("the link broke") }
        model.edited = "Grace"
        await model.save(shown("Ada"))?.value
        XCTAssertFalse(model.working)
        XCTAssertNotNil(model.problem)
        XCTAssertEqual(model.edited, "Grace")
    }

    // MARK: the effect ends a Save, in either order (design 8.2, round 2 N1)

    /// The answer reaches the main actor before the effect: the pane still stands on the edit, Save stays off, and the effect clears the edit and ends the Save.
    func testTheAnswerBeforeTheEffectKeepsTheEditsAndSaveOffUntilTheEffectComes() async {
        let (model, sent) = model()
        model.edited = "Grace"
        await model.save(shown("Ada"))?.value
        XCTAssertTrue(model.working, "queued does not end the Save")
        XCTAssertEqual(model.text(shown("Ada")), "Grace", "the old profile is not shown in between")
        XCTAssertFalse(model.canSave(shown("Ada")), "the same values cannot be saved twice")
        model.written(shown("Ada", current: false)) // an effect that is not the Save's: the profile shown is not what was sent
        XCTAssertTrue(model.working)
        XCTAssertEqual(model.edited, "Grace")
        model.written(shown("Grace"))
        XCTAssertNil(model.edited, "the pane then stands on the saved profile")
        XCTAssertFalse(model.working)
        XCTAssertEqual(model.text(shown("Grace")), "Grace")
        XCTAssertEqual(sent.patches.count, 1)
    }

    func testTheEffectBeforeTheAnswerEndsTheSaveAtTheAnswer() async {
        let (model, _) = model()
        model.edited = "Grace"
        await choose(model, pictureA)
        // The save's call is suspended until the effect has been folded in.
        let gate = AsyncGate()
        model.write = { _ in
            await gate.wait()
            return self.queued
        }
        let task = model.save(shown("Ada"))
        model.written(shown("Grace", icon: pictureA))
        XCTAssertNil(model.edited)
        XCTAssertNil(model.picture)
        XCTAssertTrue(model.working, "no answer yet")
        gate.open()
        await task?.value
        XCTAssertFalse(model.working)
        XCTAssertNil(model.problem)
    }

    /// Text typed after Save stays, and so does a picture chosen after it.
    func testWhatIsTypedAfterSaveStaysWhenTheEffectComes() async {
        let (model, _) = model()
        model.edited = "Grace"
        await model.save(shown("Ada"))?.value
        model.edited = "Grace H"
        await choose(model, pictureB)
        model.written(shown("Grace"))
        XCTAssertEqual(model.edited, "Grace H")
        XCTAssertEqual(model.picture, .set(pictureB))
        XCTAssertFalse(model.working)
        XCTAssertTrue(model.canSave(shown("Grace")))
    }

    /// S1 (round 1): Mac B's picture was placed first, Mac A's rename over the same base was read back with no part. The pane shows the standing name with the line of 3.2, and the
    /// rename typed again can be saved. Both orders of the answer and the effect.
    func testASaveThatTookNoPartShowsTheStandingProfileAndCanBeMadeAgain() async {
        for answerFirst in [true, false] {
            let (model, _) = model()
            let standing = shown("Margaret", icon: pictureB)
            model.edited = "Mags"
            let gate = AsyncGate()
            model.write = { _ in
                if !answerFirst { await gate.wait() }
                return self.queued
            }
            let task = model.save(standing)
            if answerFirst { await task?.value }
            model.written(shown("Mags", icon: pictureB)) // pending {Mags, B's picture}: the entry is stored
            if !answerFirst {
                gate.open()
                await task?.value
            }
            XCTAssertFalse(model.working, "answerFirst: \(answerFirst)")
            XCTAssertEqual(model.text(shown("Mags", icon: pictureB)), "Mags")
            // Read back with no part: the entry is dropped, the standing profile shows, the line says so.
            let lost = shown("Margaret", icon: pictureB, notApplied: true)
            model.written(lost)
            XCTAssertEqual(model.text(lost), "Margaret", "the standing name, not the lost one")
            XCTAssertEqual(ProfileModel.notice(lost), "Your last change to your profile was not applied. Make it again if you still want it.")
            XCTAssertNil(model.edited)
            model.edited = "Mags"
            XCTAssertTrue(model.canSave(lost), "the rename typed again can be saved")
        }
    }

    // MARK: the window and the pairing

    func testClosingTheWindowDropsTheEditsAndALateAnswersSentenceButNotTheSave() async {
        let settings = SettingsModel(devices: DevicesModel())
        settings.present = {}
        settings.open(.profile)
        let profile = settings.profile
        let gate = AsyncGate()
        profile.write = { _ in
            await gate.wait()
            return .refused("bad-input")
        }
        profile.edited = "Ada"
        let task = profile.save(shown("Grace"))
        let asked = profile.ticket
        settings.open(.devices)
        XCTAssertEqual(profile.edited, "Ada", "another pane keeps the edit")
        settings.close()
        XCTAssertNil(profile.edited)
        XCTAssertTrue(profile.working, "a Save outlives the window")
        gate.open()
        await task?.value
        XCTAssertNil(profile.problem, "the answer belongs to a closed window")
        XCTAssertFalse(profile.working)
        XCTAssertNotEqual(asked, profile.ticket)
    }

    func testAResetDropsEverythingEndsTheSaveAndIgnoresAnAnswerOfTheOldPairing() async {
        let settings = SettingsModel(devices: DevicesModel())
        let profile = settings.profile
        let gate = AsyncGate()
        profile.write = { _ in
            await gate.wait()
            return self.queued
        }
        profile.edited = "Ada"
        let old = profile.save(shown("Grace"))
        settings.reset()
        XCTAssertNil(profile.edited, "a phase change drops it")
        XCTAssertFalse(profile.working, "the effect of the old pairing never comes")
        let second = AsyncGate()
        profile.write = { _ in
            await second.wait()
            return .ended
        }
        profile.edited = "Linus"
        let new = profile.save(shown("Grace"))
        gate.open()
        await old?.value
        XCTAssertTrue(profile.working, "the old answer does not end the new Save")
        XCTAssertEqual(profile.edited, "Linus")
        second.open()
        await new?.value
        XCTAssertFalse(profile.working)
        XCTAssertEqual(profile.problem, "Pardner is not connected. Try again in a moment.")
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

    func testAChosenFileBecomesTheEditedPictureAndARefusalSaysWhyAndKeepsTheLastChoice() async {
        let model = ProfileModel(controller: nil)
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
    }

    func testAnImportThatEndsAfterTheWindowClosedOrALaterChoiceIsDropped() async {
        let model = ProfileModel(controller: nil)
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
    }

    func testRemoveDropsAnImportStillRunning() async {
        let model = ProfileModel(controller: nil)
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
    }

    func testAMarkShowsTheChosenImageThenTheProfilesPicture() async {
        let model = ProfileModel(controller: nil)
        XCTAssertNil(model.image(shown(icon: nil)))
        XCTAssertNotNil(model.image(shown(icon: pictureA)))
        model.removePicture(shown(icon: pictureA))
        XCTAssertNil(model.image(shown(icon: pictureA)), "removed: the initial")
        await imported(model, .success(pictureA))
        XCTAssertNotNil(model.image(shown(icon: nil)))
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
