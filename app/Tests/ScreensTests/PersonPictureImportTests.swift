// What becomes of the file chosen as the person's picture (person profile design 7, step 3): the shared decode front of the bot's avatar, then an encode that fits the
// profile's 65,536 bytes, by whether the square is transparent anywhere. The images are made here, synthetic: noise stands for a photo, a disc for a logo.
import CoreGraphics
import Foundation
import ImageIO
@testable import Screens
import UniformTypeIdentifiers
import XCTest

final class PersonPictureImportTests: XCTestCase {
    private let limit = 65_536

    /// An image of `width` by `height` pixels from `pixel(x, y)` as straight RGBA; stored premultiplied, as an RGBA bitmap holds it.
    private func image(_ width: Int, _ height: Int, opaqueFormat: Bool = false, pixel: (Int, Int) -> (UInt8, UInt8, UInt8, UInt8)) throws -> CGImage {
        let space = CGColorSpace(name: CGColorSpace.sRGB)!
        let alpha: CGImageAlphaInfo = opaqueFormat ? .noneSkipLast : .premultipliedLast
        let context = try XCTUnwrap(CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: alpha.rawValue))
        let base = try XCTUnwrap(context.data).assumingMemoryBound(to: UInt8.self)
        for y in 0..<height {
            for x in 0..<width {
                let (r, g, b, a) = pixel(x, y)
                let at = y * context.bytesPerRow + x * 4
                (base[at], base[at + 1], base[at + 2], base[at + 3]) = (UInt8(Int(r) * Int(a) / 255), UInt8(Int(g) * Int(a) / 255), UInt8(Int(b) * Int(a) / 255), a)
            }
        }
        return try XCTUnwrap(context.makeImage())
    }

    /// Deterministic noise: no encoder can shrink it, as a photo's grain.
    private func noise(_ width: Int, _ height: Int, alpha: UInt8 = 255, opaqueFormat: Bool = false) throws -> CGImage {
        var state: UInt64 = 0x9E37_79B9_7F4A_7C15
        func next() -> UInt8 {
            state = state &* 6_364_136_223_846_793_005 &+ 1_442_695_040_888_963_407
            return UInt8(truncatingIfNeeded: state >> 33)
        }
        return try image(width, height, opaqueFormat: opaqueFormat) { _, _ in (next(), next(), next(), alpha) }
    }

    /// A round mark on a clear ground: red inside, alpha 0 outside.
    private func logo(_ side: Int) throws -> CGImage {
        let c = Double(side) / 2
        return try image(side, side) { x, y in
            let inside = (Double(x) - c) * (Double(x) - c) + (Double(y) - c) * (Double(y) - c) < c * c * 0.64
            return inside ? (255, 0, 0, 255) : (0, 0, 0, 0)
        }
    }

    private func encode(_ image: CGImage, as type: UTType, properties: [CFString: Any]? = nil) throws -> Data {
        let data = NSMutableData()
        let destination = try XCTUnwrap(CGImageDestinationCreateWithData(data, type.identifier as CFString, 1, nil))
        CGImageDestinationAddImage(destination, image, properties as CFDictionary?)
        XCTAssertTrue(CGImageDestinationFinalize(destination))
        return data as Data
    }

    private struct Made { let type: String; let side: Int; let hasAlpha: Bool; let bytes: Int; let image: CGImage }

    private func made(_ result: Result<Data, AvatarImport.Refusal>, line: UInt = #line) throws -> Made {
        let data = try result.get()
        let source = try XCTUnwrap(CGImageSourceCreateWithData(data as CFData, nil), line: line)
        let image = try XCTUnwrap(CGImageSourceCreateImageAtIndex(source, 0, nil), line: line)
        XCTAssertEqual(image.width, image.height, "a square", line: line)
        XCTAssertLessThanOrEqual(image.width, 256, line: line)
        let alpha = image.alphaInfo
        return Made(type: CGImageSourceGetType(source) as String? ?? "", side: image.width, hasAlpha: ![.none, .noneSkipLast, .noneSkipFirst].contains(alpha), bytes: data.count, image: image)
    }

    private func pixel(_ image: CGImage, _ x: Int, _ y: Int) throws -> (r: UInt8, g: UInt8, b: UInt8, a: UInt8) {
        var out = [UInt8](repeating: 0, count: 4)
        let context = try XCTUnwrap(CGContext(data: &out, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        context.draw(image, in: CGRect(x: -x, y: -(image.height - 1 - y), width: image.width, height: image.height))
        return (out[0], out[1], out[2], out[3])
    }

    // MARK: opaque pictures

    func testAnOpaquePhotoThatDoesNotFitAsAPNGIsAJPEGAtFullSizeUnderTheLimit() throws {
        let photo = try noise(400, 300, opaqueFormat: true)
        XCTAssertGreaterThan(try encode(photo, as: .png).count, limit, "the premise: a 256 pixel PNG of grain passes the limit")
        let kept = try made(AvatarImport.picture(from: try encode(photo, as: .jpeg)))
        XCTAssertEqual(kept.type, UTType.jpeg.identifier)
        XCTAssertEqual(kept.side, 256)
        XCTAssertLessThanOrEqual(kept.bytes, limit)
        XCTAssertFalse(kept.hasAlpha)
    }

    func testASimpleOpaquePictureStaysAPNG() throws {
        let flat = try image(300, 300, opaqueFormat: true) { _, _ in (0, 255, 0, 255) }
        let kept = try made(AvatarImport.picture(from: try encode(flat, as: .png)))
        XCTAssertEqual(kept.type, UTType.png.identifier)
        XCTAssertEqual(kept.side, 256)
        XCTAssertLessThan(kept.bytes, limit)
    }

    /// The scan looks at pixels, not at the format: an opaque photo saved as RGBA has an alpha channel and must still be a full-size JPEG, not a small PNG.
    func testAnOpaquePhotoSavedWithAnAlphaChannelTakesTheOpaquePath() throws {
        let rgba = try noise(300, 300, alpha: 255)
        let source = try encode(rgba, as: .png)
        XCTAssertNotEqual(try XCTUnwrap(CGImageSourceCreateImageAtIndex(try XCTUnwrap(CGImageSourceCreateWithData(source as CFData, nil)), 0, nil)).alphaInfo, .none, "the premise: the file has an alpha channel")
        let kept = try made(AvatarImport.picture(from: source))
        XCTAssertEqual(kept.type, UTType.jpeg.identifier)
        XCTAssertEqual(kept.side, 256, "not a blurry small PNG")
    }

    func testASmallPictureIsNotScaledUpAndTheFloorIsAllowed() throws {
        let kept = try made(AvatarImport.picture(from: try encode(try image(100, 100, opaqueFormat: true) { _, _ in (0, 0, 255, 255) }, as: .png)))
        XCTAssertEqual(kept.side, 100)
        let least = try made(AvatarImport.picture(from: try encode(try image(16, 16, opaqueFormat: true) { _, _ in (0, 0, 255, 255) }, as: .png)))
        XCTAssertEqual(least.side, 16)
    }

    // MARK: pictures with transparency

    func testATransparentLogoIsAPNGWithItsAlphaKept() throws {
        let kept = try made(AvatarImport.picture(from: try encode(try logo(300), as: .png)))
        XCTAssertEqual(kept.type, UTType.png.identifier)
        XCTAssertEqual(kept.side, 256)
        XCTAssertTrue(kept.hasAlpha)
        XCTAssertEqual(try pixel(kept.image, 2, 2).a, 0, "the corner is still clear")
        XCTAssertEqual(try pixel(kept.image, 128, 128).a, 255)
    }

    /// A single clear pixel is transparency: the picture is not a JPEG of the opaque path.
    func testOneClearPixelMakesThePictureTransparent() throws {
        let nearly = try image(256, 256) { x, y in x == 0 && y == 0 ? (0, 0, 0, 0) : (UInt8(x), UInt8(y), 40, 255) }
        let kept = try made(AvatarImport.picture(from: try encode(nearly, as: .png)))
        XCTAssertEqual(kept.type, UTType.png.identifier)
        XCTAssertTrue(kept.hasAlpha)
    }

    /// Grain at half alpha: its 256 pixel PNG passes the limit, so the side goes down (192, 128, 96 or 64) and the alpha stays, before any JPEG; a picture read as opaque would
    /// have gone straight to a JPEG.
    func testATransparentPictureThatDoesNotFitGoesDownInSideBeforeAJPEG() throws {
        let grain = try noise(300, 300, alpha: 128)
        let kept = try made(AvatarImport.picture(from: try encode(grain, as: .png)))
        XCTAssertEqual(kept.type, UTType.png.identifier)
        XCTAssertTrue(kept.hasAlpha)
        XCTAssertTrue([192, 128, 96, 64].contains(kept.side), "a smaller side, not the full one that did not fit: \(kept.side)")
        XCTAssertLessThanOrEqual(kept.bytes, limit)
    }

    /// The JPEG fallback has no alpha: the clear corner shows white, not black. A smooth gradient with a little grain and a clear corner is what a PNG fits badly (a 64 pixel
    /// PNG is about 9 KB) and a JPEG well (4 KB at its lowest quality), so a limit between them reaches the fallback.
    func testTheJPEGOfATransparentPictureShowsItsClearPartsAsWhite() throws {
        var state: UInt64 = 1
        func grain() -> UInt8 {
            state = state &* 6_364_136_223_846_793_005 &+ 1_442_695_040_888_963_407
            return UInt8(truncatingIfNeeded: state >> 33) % 16
        }
        let source = try image(256, 256) { x, y in x < 40 && y < 40 ? (0, 0, 0, 0) : (UInt8(x) &+ grain(), UInt8(y) &+ grain(), 100 &+ grain(), 255) }
        let kept = try made(AvatarImport.picture(from: try encode(source, as: .png), limit: 6_500))
        XCTAssertEqual(kept.type, UTType.jpeg.identifier)
        XCTAssertFalse(kept.hasAlpha)
        XCTAssertLessThanOrEqual(kept.bytes, 6_500)
        let corner = try pixel(kept.image, 10, 10)
        XCTAssertGreaterThan(Int(corner.r) + Int(corner.g) + Int(corner.b), 3 * 240, "white, not black")
    }

    func testAPictureThatNeverFitsIsRefusedWithItsLine() throws {
        let photo = try encode(try noise(300, 300, opaqueFormat: true), as: .jpeg)
        XCTAssertEqual(AvatarImport.picture(from: photo, limit: 200).failureValue, .unfit)
        XCTAssertEqual(AvatarImport.picture(from: try encode(try logo(300), as: .png), limit: 200).failureValue, .unfit)
        XCTAssertEqual(AvatarImport.Refusal.unfit.line, "Pardner could not make this picture small enough. Try another one.")
    }

    /// A stride in doubles from 0.85 by -0.1 stops at 0.25 (0.15 comes out as 0.1499...): the qualities are whole percents, so the last step is reached.
    func testTheJPEGQualitiesGoFrom85DownTo15InclusiveByTen() {
        XCTAssertEqual(AvatarImport.jpegQualities, [0.85, 0.75, 0.65, 0.55, 0.45, 0.35, 0.25, 0.15])
    }

    // MARK: the shared front

    func testTheRefusalsOfTheBotsImportHoldForThePicture() throws {
        XCTAssertEqual(AvatarImport.picture(from: Data("not an image".utf8)).failureValue, .notAnImage)
        XCTAssertEqual(AvatarImport.picture(from: Data()).failureValue, .notAnImage)
        let small = try encode(try image(15, 15, opaqueFormat: true) { _, _ in (1, 2, 3, 255) }, as: .png)
        XCTAssertEqual(AvatarImport.picture(from: small).failureValue, .tooSmall)
        let folder = TestTemp.base.appendingPathComponent("pardner-picture-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: folder) }
        let big = folder.appendingPathComponent("big.bin")
        try Data(count: 32_000_001).write(to: big)
        XCTAssertEqual(AvatarImport.picture(from: big).failureValue, .tooLarge)
        XCTAssertEqual(AvatarImport.picture(from: folder.appendingPathComponent("missing.png")).failureValue, .notAnImage)
        let ok = folder.appendingPathComponent("ok.png")
        try encode(try image(64, 64, opaqueFormat: true) { _, _ in (9, 9, 9, 255) }, as: .png).write(to: ok)
        XCTAssertEqual(try made(AvatarImport.picture(from: ok)).side, 64)
    }

    // MARK: what the picture leaves out

    /// Design 7: the pipeline draws a new image, so the source's EXIF and GPS blocks are not carried; kept as a regression test on both outputs.
    func testALocationInTheSourceIsNotInThePicture() throws {
        let gps: [CFString: Any] = [kCGImagePropertyGPSDictionary: [kCGImagePropertyGPSLatitude: 45.5, kCGImagePropertyGPSLatitudeRef: "N", kCGImagePropertyGPSLongitude: 9.2, kCGImagePropertyGPSLongitudeRef: "E"],
                                    kCGImagePropertyExifDictionary: [kCGImagePropertyExifUserComment: "a private note"]]
        for source in [try image(300, 300, opaqueFormat: true) { x, y in (UInt8(x % 256), UInt8(y % 256), 0, 255) }, try noise(300, 300, opaqueFormat: true)] {
            let jpeg = try encode(source, as: .jpeg, properties: gps)
            let before = try XCTUnwrap(CGImageSourceCopyPropertiesAtIndex(try XCTUnwrap(CGImageSourceCreateWithData(jpeg as CFData, nil)), 0, nil) as? [CFString: Any])
            XCTAssertNotNil(before[kCGImagePropertyGPSDictionary], "the premise: the source carries a location")
            let out = try XCTUnwrap(AvatarImport.picture(from: jpeg).get() as Data?)
            let after = try XCTUnwrap(CGImageSourceCopyPropertiesAtIndex(try XCTUnwrap(CGImageSourceCreateWithData(out as CFData, nil)), 0, nil) as? [CFString: Any])
            XCTAssertNil(after[kCGImagePropertyGPSDictionary])
            XCTAssertNil((after[kCGImagePropertyExifDictionary] as? [CFString: Any])?[kCGImagePropertyExifUserComment])
        }
    }
}

private extension Result {
    var failureValue: Failure? { if case .failure(let error) = self { error } else { nil } }
}
