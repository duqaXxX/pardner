// What shows as the person's mark (person profile design 8.3): the profile's picture for the person's own apps in the one function that picks a bot's image and in the map
// the conversation draws, and never for a bot. Over fixed states; no controller runs.
import AppKit
import Conversation
import CoreGraphics
import Foundation
import ImageIO
import ProtocolHost
@testable import Screens
import UniformTypeIdentifiers
import XCTest

@MainActor
final class PersonPictureShownTests: XCTestCase {
    private static func id(_ byte: UInt8) -> Data { Data(repeating: byte, count: 32) }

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

    private func reading(picture: Data?, own: Set<Data>) -> ReadingModel {
        var reading = ReadingModel()
        var fields: [String: HostValue] = ["kind": .number(15), "target": .bytes(Self.id(1)), "name": .string("Ada")]
        fields["icon"] = picture.map { .bytes($0) } ?? .null
        reading.take(names: .object(["do": .string("names"), "names": .array([.object(fields)])]))
        reading.setOwnDevices(own)
        reading.take(profile: .object(["do": .string("profile"), "bot": .bytes(Self.id(9)), "profile": .object(["name": .string("bot"), "icon": .bytes(Self.png(24, colour: 7))])]))
        return reading
    }

    func testAnAppOfThePersonShowsTheProfilesPictureAndABotNeverDoes() {
        let model = reading(picture: Self.png(32, colour: 1), own: [Self.id(5), Self.id(6)])
        XCTAssertEqual(pixels(Naming.botIcon(Self.id(5), in: model)), 32, "the file window's sender")
        XCTAssertEqual(pixels(Naming.botIcon(Self.id(9), in: model)), 24, "a bot keeps its own icon")
        XCTAssertNil(Naming.botIcon(Self.id(8), in: model), "a device that is neither an own app nor a bot shows the initial")
        let icons = Naming.botIcons(model)
        XCTAssertEqual(Set(icons.keys), [Self.id(5), Self.id(6), Self.id(9)], "the own apps join the bots in the map the conversation draws")
        XCTAssertEqual(pixels(icons[Self.id(6)]), 32)
        XCTAssertEqual(pixels(icons[Self.id(9)]), 24)
        XCTAssertEqual(pixels(Naming.personIcon(model)), 32, "the sidebar's row and the messages on their way")
    }

    func testAProfileWithNoPictureAndAnUndecodablePictureGiveTheInitial() {
        let none = reading(picture: nil, own: [Self.id(5)])
        XCTAssertNil(Naming.botIcon(Self.id(5), in: none))
        XCTAssertNil(Naming.personIcon(none))
        XCTAssertEqual(Set(Naming.botIcons(none).keys), [Self.id(9)], "an own app with no picture has no mark in the map")
        let broken = reading(picture: Data("not a png".utf8), own: [Self.id(5)])
        XCTAssertNil(Naming.botIcon(Self.id(5), in: broken))
        XCTAssertEqual(Set(Naming.botIcons(broken).keys), [Self.id(9)])
    }

    func testAnAppRemovedFromTheDevicesListShowsTheInitial() {
        let model = reading(picture: Self.png(32, colour: 1), own: [Self.id(5)])
        var gone = model
        gone.setOwnDevices([])
        XCTAssertNil(Naming.botIcon(Self.id(5), in: gone), "a removed app's messages show the initial, as they show its device name (case accepted, design 10)")
        XCTAssertNotNil(Naming.botIcon(Self.id(5), in: model))
    }
}
