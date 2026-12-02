// What becomes of the file chosen as a bot's avatar (bot avatar design 3): any image ImageIO decodes, the centre square scaled down to 256 pixels at most,
// kept as a PNG, and the refusals with their lines. The images are made here, synthetic: a solid colour per band, so that a crop shows in a pixel.
import CoreGraphics
import Foundation
import ImageIO
@testable import Screens
import UniformTypeIdentifiers
import XCTest

final class BotAvatarImportTests: XCTestCase {
    private typealias Colour = (r: UInt8, g: UInt8, b: UInt8)
    private let (red, green, blue): (Colour, Colour, Colour) = ((255, 0, 0), (0, 255, 0), (0, 0, 255))

    /// An opaque image of `width` by `height` pixels, each pixel the colour `band` gives for its column and row.
    private func image(_ width: Int, _ height: Int, band: (Int, Int) -> Colour) throws -> CGImage {
        var pixels = [UInt8](repeating: 255, count: width * height * 4)
        for y in 0..<height {
            for x in 0..<width {
                let c = band(x, y)
                (pixels[(y * width + x) * 4], pixels[(y * width + x) * 4 + 1], pixels[(y * width + x) * 4 + 2]) = (c.r, c.g, c.b)
            }
        }
        let provider = try XCTUnwrap(CGDataProvider(data: Data(pixels) as CFData))
        return try XCTUnwrap(CGImage(width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: width * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                     bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue), provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent))
    }

    private func encode(_ image: CGImage, as type: UTType, orientation: Int? = nil) throws -> Data {
        let data = NSMutableData()
        let destination = try XCTUnwrap(CGImageDestinationCreateWithData(data, type.identifier as CFString, 1, nil), "this Mac cannot write \(type.identifier)")
        CGImageDestinationAddImage(destination, image, orientation.map { [kCGImagePropertyOrientation: $0] as CFDictionary })
        XCTAssertTrue(CGImageDestinationFinalize(destination))
        return data as Data
    }

    private func decoded(_ png: Data) throws -> CGImage {
        let source = try XCTUnwrap(CGImageSourceCreateWithData(png as CFData, nil))
        XCTAssertEqual(CGImageSourceGetType(source) as String?, UTType.png.identifier, "what is kept is a PNG")
        return try XCTUnwrap(CGImageSourceCreateImageAtIndex(source, 0, nil))
    }

    /// The pixel at `x`, `y` of `image` as sRGB.
    private func pixel(_ image: CGImage, _ x: Int, _ y: Int) throws -> Colour {
        var out = [UInt8](repeating: 0, count: 4)
        let context = try XCTUnwrap(CGContext(data: &out, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        context.draw(image, in: CGRect(x: -x, y: -(image.height - 1 - y), width: image.width, height: image.height))
        return (out[0], out[1], out[2])
    }

    private func same(_ a: Colour, _ b: Colour, _ message: String = "", line: UInt = #line) {
        let near = abs(Int(a.r) - Int(b.r)) < 40 && abs(Int(a.g) - Int(b.g)) < 40 && abs(Int(a.b) - Int(b.b)) < 40
        XCTAssertTrue(near, "\(a) is not \(b) \(message)", line: line)
    }

    private func success(_ result: Result<Data, BotAvatarImport.Refusal>, line: UInt = #line) throws -> CGImage {
        try decoded(try result.get())
    }

    private func solid(_ width: Int, _ height: Int) throws -> Data { try encode(try image(width, height) { _, _ in self.green }, as: .png) }

    private func file(_ data: Data, _ name: String = "picture.png") throws -> URL {
        let folder = TestTemp.base.appendingPathComponent("pardner-avatar-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: folder) }
        let url = folder.appendingPathComponent(name)
        try data.write(to: url)
        return url
    }

    // MARK: what is kept

    func testALargeSquareIsScaledDownToTwoHundredFiftySixAndAnySmallerOneIsNotScaledUp() throws {
        let big = try success(BotAvatarImport.make(from: try solid(1000, 1000)))
        XCTAssertEqual([big.width, big.height], [256, 256])
        let small = try success(BotAvatarImport.make(from: try solid(100, 100)))
        XCTAssertEqual([small.width, small.height], [100, 100], "never up")
        let least = try success(BotAvatarImport.make(from: try solid(16, 16)))
        XCTAssertEqual([least.width, least.height], [16, 16], "16 pixels is the floor, and it is allowed")
    }

    /// The centre square of the shorter side: a 600 by 300 image of three bands keeps x 150 to 450, red's tail, green, blue's head.
    func testTheCentreSquareIsKeptWhateverTheOrientationOfTheImage() throws {
        let wide = try image(600, 300) { x, _ in x < 200 ? self.red : x < 400 ? self.green : self.blue }
        let kept = try success(BotAvatarImport.make(from: try encode(wide, as: .png)))
        XCTAssertEqual([kept.width, kept.height], [256, 256])
        same(try pixel(kept, 5, 128), red, "the left edge")
        same(try pixel(kept, 128, 128), green, "the middle")
        same(try pixel(kept, 250, 128), blue, "the right edge")
        let tall = try image(300, 600) { _, y in y < 200 ? self.red : y < 400 ? self.green : self.blue }
        let keptTall = try success(BotAvatarImport.make(from: try encode(tall, as: .png)))
        XCTAssertEqual([keptTall.width, keptTall.height], [256, 256])
        same(try pixel(keptTall, 128, 5), red, "the top")
        same(try pixel(keptTall, 128, 250), blue, "the bottom")
    }

    /// Orientation applied: a 300 by 100 JPEG whose left half is red and whose orientation says "turned a quarter clockwise" is a 100 by 300 picture, red at the top.
    func testTheOrientationOfThePhotoIsApplied() throws {
        let raw = try image(300, 100) { x, _ in x < 150 ? self.red : self.blue }
        let kept = try success(BotAvatarImport.make(from: try encode(raw, as: .jpeg, orientation: 6)))
        XCTAssertEqual([kept.width, kept.height], [100, 100])
        same(try pixel(kept, 50, 5), red, "top")
        same(try pixel(kept, 50, 95), blue, "bottom")
    }

    /// Round 1 M3, round 2: for every shape up to 16:1 the square is the shorter side, at most 256.
    func testTheSquareIsTheShorterSideAtMostTwoHundredFiftySixUpToSixteenToOne() throws {
        for (w, h) in [(17, 20), (255, 300), (256, 257), (257, 258), (300, 1000), (400, 3200), (100, 1600), (1600, 100), (16, 256), (256, 16), (600, 20)] {
            let kept = try success(BotAvatarImport.make(from: try solid(w, h)))
            let expected = min(min(w, h), 256)
            XCTAssertEqual([kept.width, kept.height], [expected, expected], "\(w) by \(h)")
        }
    }

    func testAStripPastSixteenToOneGivesASmallerSquareOrIsRefusedUnderTheFloor() throws {
        let strip = try success(BotAvatarImport.make(from: try solid(5000, 100))) // 50:1: the thumbnail is bounded at 4096 a side
        XCTAssertEqual(strip.width, strip.height)
        XCTAssertTrue((16..<100).contains(strip.width), "a square under what the image's own short side would give: \(strip.width)")
        // Round 2: the kept square, not the image, holds the 16 pixel floor.
        XCTAssertEqual(BotAvatarImport.make(from: try solid(100_000, 16)).failureValue, .tooSmall)
    }

    func testEveryImageTypeThePlatformDecodesIsRead() throws {
        let photo = try image(400, 300) { _, _ in self.red }
        for type in [UTType.png, .jpeg, .tiff, .gif, .bmp] {
            let kept = try success(BotAvatarImport.make(from: try encode(photo, as: type)))
            XCTAssertEqual([kept.width, kept.height], [256, 256], type.identifier)
        }
        // HEIC is what a camera gives, and `Thumbnail.types` refuses it (round 1 S1): this Mac's encoder may not write it.
        if let heic = try? encode(photo, as: .heic) {
            let kept = try success(BotAvatarImport.make(from: heic))
            XCTAssertEqual([kept.width, kept.height], [256, 256], "heic")
        }
    }

    func testATransparentPNGKeepsItsAlpha() throws {
        var pixels = [UInt8](repeating: 0, count: 64 * 64 * 4) // fully transparent
        for i in stride(from: 3, to: pixels.count, by: 4) { pixels[i] = 0 }
        let provider = try XCTUnwrap(CGDataProvider(data: Data(pixels) as CFData))
        let clear = try XCTUnwrap(CGImage(width: 64, height: 64, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: 256, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                          bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue), provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent))
        let kept = try success(BotAvatarImport.make(from: try encode(clear, as: .png)))
        XCTAssertNotEqual(kept.alphaInfo, .none)
        XCTAssertNotEqual(kept.alphaInfo, .noneSkipLast)
    }

    // MARK: what is refused, with its line

    func testBytesThatAreNoImageAreRefusedWhateverTheFileIsNamed() throws {
        XCTAssertEqual(BotAvatarImport.make(from: Data("not an image".utf8)).failureValue, .notAnImage)
        XCTAssertEqual(BotAvatarImport.make(from: Data()).failureValue, .notAnImage)
        XCTAssertEqual(BotAvatarImport.make(from: try file(Data("text in a .png".utf8))).failureValue, .notAnImage)
        let truncated = try solid(300, 300).prefix(40)
        XCTAssertEqual(BotAvatarImport.make(from: Data(truncated)).failureValue, .notAnImage, "a corrupt file")
        XCTAssertEqual(BotAvatarImport.make(from: TestTemp.base.appendingPathComponent("pardner-avatar-missing-\(UUID().uuidString).png")).failureValue, .notAnImage)
        XCTAssertEqual(BotAvatarImport.make(from: TestTemp.base).failureValue, .notAnImage, "a folder")
    }

    func testAnImageUnderSixteenPixelsASideIsRefused() throws {
        XCTAssertEqual(BotAvatarImport.make(from: try solid(15, 15)).failureValue, .tooSmall)
        XCTAssertEqual(BotAvatarImport.make(from: try solid(15, 400)).failureValue, .tooSmall, "the shorter side counts")
        XCTAssertEqual(BotAvatarImport.make(from: try solid(400, 1)).failureValue, .tooSmall)
    }

    /// 32,000,000 bytes (the "32 MB" of the line) is the file bound: one byte more is refused before it is read, and exactly that is read (and found no image).
    func testAFileOverThirtyTwoMegabytesIsRefusedBeforeItIsRead() throws {
        let limit = 32_000_000
        XCTAssertEqual(BotAvatarImport.make(from: try file(Data(count: limit + 1))).failureValue, .tooLarge)
        XCTAssertEqual(BotAvatarImport.make(from: try file(Data(count: limit))).failureValue, .notAnImage)
    }

    func testEachRefusalHasItsLine() {
        XCTAssertEqual(BotAvatarImport.Refusal.tooLarge.line, "The image is larger than 32 MB.")
        XCTAssertEqual(BotAvatarImport.Refusal.notAnImage.line, "Pardner cannot read this file as an image.")
        XCTAssertEqual(BotAvatarImport.Refusal.tooSmall.line, "The image is smaller than 16 pixels a side.")
    }
}

private extension Result {
    var failureValue: Failure? { if case .failure(let error) = self { error } else { nil } }
}
