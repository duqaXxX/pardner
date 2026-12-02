// The avatar row of a bot's Edit form (bot avatar design 3, 4): what a chosen file does to the form, which answers are dropped, what Remove does, and the one
// function that picks the image a bot's mark draws. Over fixed states; no controller runs. The files are synthetic images made here.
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

    /// A model with two active bots (ids 2 and 3), and an avatar for the second when `avatar3`.
    private func model(avatar3: Bool = false) -> ChannelsModel {
        var state = DevicesState()
        state.rows = [row(3, kind: .bot, position: 3), row(2, kind: .bot, position: 2), row(1, kind: .app, position: 0)]
        if avatar3 { state.avatars[Self.id(3)] = Self.png(40, colour: 0) }
        let model = ChannelsModel(devices: DevicesModel(state: state))
        model.present = {}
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
        var make: @Sendable (URL) -> Result<Data, BotAvatarImport.Refusal> { { [self] _ in gate.wait(); return BotAvatarImport.make(from: png) } }
    }

    /// The next import waits on the returned `Slow`.
    private func slow(_ model: ChannelsModel, _ png: Data) -> Slow {
        let slow = Slow(png)
        model.makeAvatar = slow.make
        return slow
    }

    private func unhurried(_ model: ChannelsModel) { model.makeAvatar = { BotAvatarImport.make(from: $0) } }

    private func pixels(_ image: NSImage?) -> Int { image?.representations.first?.pixelsWide ?? 0 }

    // MARK: the form

    func testAChosenImageIsShownAndMakesSaveAvailableWithNothingElseChanged() async throws {
        let model = model()
        model.openEditBot(Self.id(2))
        XCTAssertFalse(model.hasAvatar)
        XCTAssertFalse(model.canSaveBot)
        let task = model.importAvatar(from: try file(Self.png(300, colour: 200)))
        XCTAssertTrue(model.importing)
        XCTAssertFalse(model.canSaveBot, "Save waits for the import to end")
        await task?.value
        XCTAssertFalse(model.importing)
        guard case .set(let kept) = model.avatar else { return XCTFail("no avatar chosen: \(model.avatar)") }
        XCTAssertEqual(pixels(NSImage(data: kept)), 256, "the 300 pixel square is kept at 256")
        XCTAssertNotNil(model.avatarImage)
        XCTAssertTrue(model.hasAvatar, "Remove is offered once one is chosen")
        XCTAssertTrue(model.canSaveBot, "a changed avatar enables Save as a changed name does")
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
        XCTAssertFalse(model.canSaveBot)
    }

    func testRemoveOfTheAvatarTheBotHasIsASaveAndOfAChosenOneIsBackToWhatItWas() async throws {
        let model = model(avatar3: true)
        model.openEditBot(Self.id(3))
        XCTAssertTrue(model.hasAvatar, "an avatar is set: Remove is offered")
        model.removeAvatar()
        XCTAssertEqual(model.avatar, .remove)
        XCTAssertFalse(model.hasAvatar)
        XCTAssertTrue(model.canSaveBot)
        await model.importAvatar(from: try file(Self.png(100, colour: 5)))?.value
        guard case .set = model.avatar else { return XCTFail("not chosen") }
        model.removeAvatar()
        XCTAssertEqual(model.avatar, .remove, "removing a chosen image over a stored avatar removes the stored one")
        model.openEditBot(Self.id(2))
        XCTAssertNotNil(model.sheet, "a second form does not open over the first")
        model.close()
        model.openEditBot(Self.id(2))
        XCTAssertEqual(model.avatar, .keep, "a new form starts with no change")
        XCTAssertFalse(model.hasAvatar, "bot 2 has none")
    }

    /// Round 1 E1: a Save in flight already took the avatar, so a choice or a Remove made meanwhile would be lost; both wait for its answer.
    func testChooseAndRemoveDoNothingWhileSaveRuns() async throws {
        let chosen = AvatarChange.set(Self.png(64, colour: 4))
        let model = ChannelsModel(sheet: .editBot(bot: Self.id(2)), avatar: chosen, avatarImage: NSImage(data: Self.png(64, colour: 4)), working: true)
        XCTAssertNil(model.importAvatar(from: try file(Self.png(100, colour: 1))), "no import starts while Save runs")
        XCTAssertFalse(model.importing)
        model.removeAvatar()
        XCTAssertEqual(model.avatar, chosen, "Remove changes nothing while Save runs")
        XCTAssertNotNil(model.avatarImage)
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
}
