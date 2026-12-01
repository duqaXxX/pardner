// What shows as a bot's mark (bot avatar design 4): the one function that picks the image (the avatar, else the profile's icon), the Devices row's mark, and
// the conversation model that learns the avatars from the pairing store and keeps them across a reset. Over fixed states; no controller runs.
import AppKit
import Conversation
import CoreGraphics
import Foundation
import ImageIO
import ProtocolHost
@testable import Relay
@testable import Screens
import UniformTypeIdentifiers
import XCTest

@MainActor
final class BotAvatarShownTests: XCTestCase {
    private static func id(_ byte: UInt8) -> Data { Data(repeating: byte, count: 32) }

    private func row(_ byte: UInt8, kind: DeviceKind, position: Int) -> DeviceRow {
        DeviceRow(id: Self.id(byte), kind: kind, label: nil, shortForm: "\(byte)", adder: .none, position: position, active: true, isThisMac: false, seenAt: nil,
                  onlyHolderEpochs: 0, addedWhileRemoving: false)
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

    private func pixels(_ image: NSImage?) -> Int { image?.representations.first?.pixelsWide ?? 0 }

    // MARK: the one function

    private func profile(_ reading: inout ReadingModel, _ byte: UInt8, icon: Data?) {
        var fields: [String: HostValue] = ["name": .string("bot\(byte)")]
        if let icon { fields["icon"] = .bytes(icon) }
        reading.take(profile: .object(["do": .string("profile"), "bot": .bytes(Self.id(byte)), "profile": .object(fields)]))
    }

    func testABotsImageIsItsAvatarThenItsProfilesIconThenNothing() throws {
        var reading = ReadingModel()
        profile(&reading, 2, icon: Self.png(32, colour: 1))
        profile(&reading, 3, icon: nil)
        XCTAssertEqual(pixels(Naming.botIcon(Self.id(2), in: reading)), 32, "the icon of the profile")
        XCTAssertNil(Naming.botIcon(Self.id(3), in: reading), "the initial")
        reading.setBotAvatars([Self.id(2): Self.png(48, colour: 2), Self.id(3): Self.png(64, colour: 3), Self.id(4): Self.png(20, colour: 4)])
        XCTAssertEqual(pixels(Naming.botIcon(Self.id(2), in: reading)), 48, "the avatar wins over the icon")
        XCTAssertEqual(pixels(Naming.botIcon(Self.id(2), in: reading, avatar: false)), 32, "without it, the icon the form shows after Remove")
        let icons = Naming.botIcons(reading)
        XCTAssertEqual(Set(icons.keys), [Self.id(2), Self.id(3), Self.id(4)], "a bot with an avatar and no profile yet has its mark")
        reading.setBotAvatars([Self.id(2): Data("not a png".utf8)])
        XCTAssertEqual(pixels(Naming.botIcon(Self.id(2), in: reading)), 32, "an avatar that does not decode gives way to the icon")
        XCTAssertNil(Naming.botIcon(Self.id(3), in: reading))
        XCTAssertEqual(Set(Naming.botIcons(reading).keys), [Self.id(2)])
    }

    func testTheModelAndTheDevicesRowShowTheSameImage() throws {
        var reading = ReadingModel()
        reading.setBotAvatars([Self.id(2): Self.png(48, colour: 2)])
        var state = DevicesState()
        state.rows = [row(2, kind: .bot, position: 2), row(1, kind: .app, position: 0)]
        let devices = DevicesModel(state: state)
        devices.reading = { reading }
        XCTAssertEqual(pixels(devices.shownIcon(state.rows[0])), 48, "Devices' bot mark and the remove page's")
        XCTAssertNil(devices.shownIcon(state.rows[1]), "a Mac has no bot mark")
    }

    func testTheConversationModelLearnsTheAvatarsAndKeepsThemAcrossAReset() {
        let model = ConversationModel()
        var state = DevicesState()
        state.avatars = [Self.id(2): Data([1])]
        model.learn(state)
        XCTAssertEqual(model.reading.botAvatars, state.avatars)
        model.apply(.reset)
        XCTAssertEqual(model.reading.botAvatars, state.avatars, "kept across a reset as the names are")
        model.learn(DevicesState())
        XCTAssertTrue(model.reading.botAvatars.isEmpty)
    }
}
