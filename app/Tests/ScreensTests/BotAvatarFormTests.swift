// The avatar row of a bot's Edit form (bot avatar design 3, 4; issue #304): what a chosen file does to the form and asks of the store, which answers are
// dropped, what Remove picture does. Over fixed states; no controller runs: the store is a recorder. The files are synthetic images made here.
import AppKit
import Conversation
import CoreGraphics
import Foundation
import ImageIO
@testable import Relay
@testable import Screens
import UniformTypeIdentifiers
import XCTest

@MainActor
final class BotAvatarFormTests: XCTestCase {
    private static func id(_ byte: UInt8) -> Data { Data(repeating: byte, count: 32) }

    private func row(_ byte: UInt8, kind: DeviceKind, position: Int) -> DeviceRow {
        DeviceRow(id: Self.id(byte), kind: kind, label: nil, shortForm: "\(byte)", adder: .none, position: position, active: true, isThisMac: false, seenAt: nil,
                  onlyHolderEpochs: 0, addedWhileRemoving: false)
    }

    /// What the form asked the store to keep, in order.
    private var kept: [(bot: Data, note: BotNote, avatar: AvatarChange)] = []
    /// What the store answers to each call in turn (`.saved` once they are used), and the next call's wait when `hold` is set: the test ends it with `gate?.resume()`.
    private var answers: [BotNoteOutcome] = []
    private var hold: XCTestExpectation?
    private var gate: CheckedContinuation<Void, Never>?

    /// A model with two active bots (ids 2 and 3), and an avatar for the second when `avatar3`; its store keeps every call.
    private func model(avatar3: Bool = false) -> ChannelsModel {
        var state = DevicesState()
        state.rows = [row(3, kind: .bot, position: 3), row(2, kind: .bot, position: 2), row(1, kind: .app, position: 0)]
        if avatar3 { state.avatars[Self.id(3)] = Self.png(40, colour: 0) }
        let model = ChannelsModel(devices: DevicesModel(state: state))
        model.present = {}
        model.keepBot = { [weak self] bot, note, avatar in
            guard let self else { return .saved }
            kept.append((bot, note, avatar))
            if let waiting = hold {
                hold = nil
                await withCheckedContinuation { continuation in
                    gate = continuation
                    waiting.fulfill()
                }
            }
            return answers.isEmpty ? .saved : answers.removeFirst()
        }
        return model
    }

    /// A PNG of `side` pixels square.
    private static func png(_ side: Int, colour: UInt8) -> Data {
        let pixels = Data([UInt8](repeating: colour, count: side * side * 4))
        let image = CGImage(width: side, height: side, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: side * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                            bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue), provider: CGDataProvider(data: pixels as CFData)!, decode: nil, shouldInterpolate: false, intent: .defaultIntent)!
        let data = NSMutableData()
        let destination = CGImageDestinationCreateWithData(data, UTType.png.identifier as CFString, 1, nil)!
        CGImageDestinationAddImage(destination, image, nil)
        CGImageDestinationFinalize(destination)
        return data as Data
    }

    private func file(_ data: Data) throws -> URL {
        let folder = TestTemp.base.appendingPathComponent("pardner-avatar-form-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: folder) }
        let url = folder.appendingPathComponent("picture.png")
        try data.write(to: url)
        return url
    }

    /// A reader that ends when `open()` says, with the PNG it was given: an import whose end the test orders against the others.
    private final class Slow: @unchecked Sendable {
        private let gate = DispatchSemaphore(value: 0)
        let png: Data
        init(_ png: Data) { self.png = png }
        func open() { gate.signal() }
        var make: @Sendable (URL) -> Result<Data, AvatarImport.Refusal> { { [self] _ in gate.wait(); return AvatarImport.make(from: png) } }
    }

    /// The next import waits on the returned `Slow`.
    private func slow(_ model: ChannelsModel, _ png: Data) -> Slow {
        let slow = Slow(png)
        model.makeAvatar = slow.make
        return slow
    }

    private func unhurried(_ model: ChannelsModel) { model.makeAvatar = { AvatarImport.make(from: $0) } }

    private func pixels(_ image: NSImage?) -> Int { image?.representations.first?.pixelsWide ?? 0 }

    // MARK: the form

    func testAChosenImageIsShownAndSavedAtOnceWithTheFieldsAsTheyWere() async throws {
        let model = model()
        model.openEditBot(Self.id(2))
        XCTAssertFalse(model.hasAvatar)
        model.nameText = "Typed, not committed"
        let task = model.importAvatar(from: try file(Self.png(300, colour: 200)))
        XCTAssertTrue(model.importing)
        XCTAssertTrue(kept.isEmpty, "nothing is asked before the import ends")
        await task?.value
        XCTAssertFalse(model.importing)
        guard case .set(let png) = model.avatar else { return XCTFail("no avatar chosen: \(model.avatar)") }
        XCTAssertEqual(pixels(NSImage(data: png)), 256, "the 300 pixel square is kept at 256")
        XCTAssertNotNil(model.avatarImage)
        XCTAssertTrue(model.hasAvatar, "Remove picture is offered once one is chosen")
        XCTAssertEqual(kept.count, 1)
        XCTAssertEqual(kept.first?.bot, Self.id(2))
        XCTAssertEqual(kept.first?.avatar, .set(png))
        XCTAssertEqual(kept.first?.note, BotNote(), "the avatar carries the fields last committed, not the ones being typed")
    }

    /// An avatar chosen while a name is in flight carries that name, so its later call never takes the name back; a name being typed is not carried.
    func testAnAvatarCarriesTheFieldsLastAsked() async throws {
        let model = model()
        model.openEditBot(Self.id(2))
        model.nameText = "Den"
        let name = model.commitBot()
        model.nameText = "Typing"
        await model.importAvatar(from: try file(Self.png(64, colour: 3)))?.value
        await name?.value
        XCTAssertEqual(kept.map(\.note), [BotNote(name: "Den"), BotNote(name: "Den")])
    }

    func testARefusedFileSaysWhyAndKeepsTheLastChoice() async throws {
        let model = model()
        model.openEditBot(Self.id(2))
        await model.importAvatar(from: try file(Self.png(100, colour: 9)))?.value
        let chosen = model.avatar
        await model.importAvatar(from: try file(Data("not an image".utf8)))?.value
        XCTAssertEqual(model.avatarProblem, "Pardner cannot read this file as an image.")
        XCTAssertEqual(model.avatar, chosen, "the form keeps the last choice")
        XCTAssertFalse(model.importing)
        await model.importAvatar(from: try file(Self.png(10, colour: 9)))?.value
        XCTAssertEqual(model.avatarProblem, "The image is smaller than 16 pixels a side.")
        await model.importAvatar(from: try file(Self.png(64, colour: 9)))?.value
        XCTAssertNil(model.avatarProblem, "a good choice takes the line back")
    }

    /// Round 2: one that ends after the form closed, after Edit… opened another bot, never gives a bot another's image.
    func testAnImportThatEndsAfterTheFormClosedOrAnotherBotOpenedIsDropped() async throws {
        let model = model()
        model.openEditBot(Self.id(2))
        let held = slow(model, Self.png(100, colour: 1))
        let late = model.importAvatar(from: URL(fileURLWithPath: "/unused"))
        model.close()
        model.openEditBot(Self.id(3))
        held.open() // the first form's import ends now
        await late?.value
        XCTAssertEqual(model.sheet, .editBot(bot: Self.id(3)))
        XCTAssertEqual(model.avatar, .keep, "the bot of the new form has no image of the old one")
        XCTAssertNil(model.avatarImage)
        XCTAssertFalse(model.importing)
        let heldAgain = slow(model, Self.png(100, colour: 1))
        let afterClose = model.importAvatar(from: URL(fileURLWithPath: "/unused"))
        model.close()
        heldAgain.open()
        await afterClose?.value
        XCTAssertNil(model.sheet)
        XCTAssertEqual(model.avatar, .keep)
    }

    func testAnEarlierImportThatEndsLaterIsDropped() async throws {
        let model = model()
        model.openEditBot(Self.id(2))
        let held = slow(model, Self.png(100, colour: 1))
        let first = model.importAvatar(from: URL(fileURLWithPath: "/unused"))
        unhurried(model)
        let second = model.importAvatar(from: try file(Self.png(50, colour: 2)))
        await second?.value
        held.open() // the first ends after the second
        await first?.value
        guard case .set(let kept) = model.avatar else { return XCTFail("the second was dropped") }
        XCTAssertEqual(pixels(NSImage(data: kept)), 50, "the later choice stands")
        XCTAssertEqual(pixels(model.avatarImage), 50)
    }

    func testRemoveDropsTheChosenImageAndAnImportStillRunning() async throws {
        let model = model()
        model.openEditBot(Self.id(2))
        let held = slow(model, Self.png(100, colour: 1))
        let running = model.importAvatar(from: URL(fileURLWithPath: "/unused"))
        model.removeAvatar()
        held.open()
        await running?.value
        XCTAssertEqual(model.avatar, .keep, "no avatar before, none chosen: nothing to remove")
        XCTAssertNil(model.avatarImage)
        XCTAssertFalse(model.hasAvatar)
        XCTAssertTrue(kept.isEmpty, "nothing to remove asks nothing of the store")
    }

    func testRemoveTakesAwayTheAvatarTheBotHasOrTheOneJustChosenAtOnce() async throws {
        let model = model(avatar3: true)
        model.openEditBot(Self.id(3))
        XCTAssertTrue(model.hasAvatar, "an avatar is set: Remove picture is offered")
        await model.removeAvatar()?.value
        XCTAssertEqual(model.avatar, .remove)
        XCTAssertFalse(model.hasAvatar)
        XCTAssertEqual(kept.map(\.avatar), [.remove])
        await model.importAvatar(from: try file(Self.png(100, colour: 5)))?.value
        guard case .set(let png) = model.avatar else { return XCTFail("not chosen") }
        await model.removeAvatar()?.value
        XCTAssertEqual(model.avatar, .remove, "removing a chosen image removes the stored one")
        XCTAssertEqual(kept.map(\.avatar), [.remove, .set(png), .remove])
        model.close()
        model.openEditBot(Self.id(2))
        await model.importAvatar(from: try file(Self.png(100, colour: 6)))?.value
        await model.removeAvatar()?.value
        XCTAssertEqual(kept.last?.avatar, .remove, "a bot with no avatar before loses the one just saved")
        XCTAssertEqual(kept.last?.bot, Self.id(2))
        kept.removeAll()
        model.openEditBot(Self.id(2))
        XCTAssertNotNil(model.sheet, "a second form does not open over the first")
        model.close()
        model.openEditBot(Self.id(2))
        XCTAssertEqual(model.avatar, .keep, "a new form starts with no change")
        XCTAssertFalse(model.hasAvatar, "bot 2 has none")
    }

    /// Round 1 E2: the ticket is taken when Choose… is clicked, so a panel opened by a form that is gone gives its file to no other form.
    func testAFileChosenInAPanelOfAClosedFormIsDropped() async throws {
        let model = model()
        model.openEditBot(Self.id(2))
        let asked = model.ticket // Choose… clicked here
        model.close()
        model.openEditBot(Self.id(3))
        let task = model.importAvatar(from: try file(Self.png(100, colour: 1)), for: asked) // the panel answers now
        XCTAssertNil(task, "the answer of a panel of another form starts nothing")
        XCTAssertFalse(model.importing)
        XCTAssertEqual(model.avatar, .keep)
        XCTAssertNil(model.avatarImage)
        let current = model.importAvatar(from: try file(Self.png(100, colour: 1)), for: model.ticket)
        await current?.value
        guard case .set = model.avatar else { return XCTFail("the form's own panel is not dropped") }
    }

    func testImportingNeedsTheEditForm() async throws {
        let model = model()
        XCTAssertNil(model.importAvatar(from: try file(Self.png(100, colour: 1))))
        model.removeAvatar()
        XCTAssertEqual(model.avatar, .keep)
    }

    // MARK: a refused write puts the row back (issue #304 review, as Profile drops its picture)

    func testARefusedChosenImageIsDroppedAndTheStoreIsNotToldTwice() async throws {
        let model = model()
        model.openEditBot(Self.id(2))
        answers = [.notSaved]
        await model.importAvatar(from: try file(Self.png(100, colour: 4)))?.value
        XCTAssertEqual(model.avatar, .keep)
        XCTAssertNil(model.avatarImage)
        XCTAssertFalse(model.hasAvatar, "the bot has no picture: none is offered for removal")
        XCTAssertEqual(model.problem, "Pardner could not save the changes. Try again.")
    }

    func testARefusedRemoveOfAStoredPictureOffersRemoveAgain() async throws {
        let model = model(avatar3: true)
        model.openEditBot(Self.id(3))
        answers = [.notSaved]
        await model.removeAvatar()?.value
        XCTAssertEqual(model.avatar, .keep)
        XCTAssertTrue(model.hasAvatar, "the file is still stored: Remove picture is offered again")
        XCTAssertEqual(model.problem, "Pardner could not save the changes. Try again.")
        await model.removeAvatar()?.value
        XCTAssertEqual(kept.map(\.avatar), [.remove, .remove], "and asks the store again")
        XCTAssertEqual(model.avatar, .remove)
    }

    /// A refused call puts back only what it sent: a Remove made while it was in flight stands.
    func testARefusedChoiceDoesNotUndoALaterRemove() async throws {
        let model = model()
        model.openEditBot(Self.id(2))
        let inStore = expectation(description: "the choice is in the store")
        hold = inStore
        answers = [.notSaved, .saved]
        let choice = model.importAvatar(from: try file(Self.png(100, colour: 4)))
        await fulfillment(of: [inStore], timeout: 10)
        let removal = model.removeAvatar()
        XCTAssertEqual(model.avatar, .remove)
        gate?.resume()
        await choice?.value
        await removal?.value
        XCTAssertEqual(model.avatar, .remove, "the later Remove is not undone by the refusal of the choice")
        XCTAssertNil(model.avatarImage)
        XCTAssertEqual(kept.map(\.avatar).count, 2)
    }

    /// Review round 2 M1: a refused Remove that a name commit overtook still says why the picture came back.
    func testARefusedRemoveOvertakenByANameCommitSaysSo() async throws {
        let model = model(avatar3: true)
        model.openEditBot(Self.id(3))
        let inStore = expectation(description: "the removal is in the store")
        hold = inStore
        answers = [.notSaved, .saved]
        let removal = model.removeAvatar()
        await fulfillment(of: [inStore], timeout: 10)
        model.nameText = "Hall"
        let name = model.commitBot()
        gate?.resume()
        await removal?.value
        await name?.value
        XCTAssertEqual(model.avatar, .keep, "the row is put back")
        XCTAssertTrue(model.hasAvatar, "Remove picture shows again")
        XCTAssertEqual(model.problem, "Pardner could not save the changes. Try again.", "the owner is told why the picture came back")
    }
}
