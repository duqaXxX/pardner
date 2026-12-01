// What the Edit form does with the file the owner chose as a bot's avatar (bot avatar design 3): any image ImageIO decodes, cut to the centre square and
// scaled down to 256 pixels, kept as a PNG. Every decode is ImageIO's own, the platform's; nothing here is a decoder.
import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

enum BotAvatarImport {
    /// The side the app keeps, at most: a PNG of this size is a few hundred KB, under the store's 1 MiB read bound.
    static let side = 256
    /// The shortest side an image, and the square kept from it, may have.
    static let floor = 16
    /// The largest file read, 32 MB as the refusal's line says: a larger one is refused before its bytes are.
    static let fileLimit = 32_000_000
    /// The longest side a thumbnail is asked for: the bound the file window decodes to (`FileContent.imageSide`).
    static let thumbnailLimit = 4096

    /// Why a file is no avatar; `line` is what the owner reads under the field.
    enum Refusal: Error, Sendable, Equatable {
        case tooLarge, notAnImage, tooSmall

        var line: String {
            switch self {
            case .tooLarge: "The image is larger than 32 MB."
            case .notAnImage: "Pardner cannot read this file as an image."
            case .tooSmall: "The image is smaller than 16 pixels a side."
            }
        }
    }

    /// The PNG the file at `url` becomes. Runs off the main actor: a very large image takes seconds to decode.
    static func make(from url: URL) -> Result<Data, Refusal> {
        guard let size = (try? url.resourceValues(forKeys: [.fileSizeKey]))?.fileSize else { return .failure(.notAnImage) }
        guard size <= fileLimit else { return .failure(.tooLarge) }
        // One byte past the limit: a file that grew since the size was read is refused, not cut.
        guard let handle = try? FileHandle(forReadingFrom: url), let data = try? handle.read(upToCount: fileLimit + 1) else { return .failure(.notAnImage) }
        try? handle.close()
        guard data.count <= fileLimit else { return .failure(.tooLarge) }
        return make(from: data)
    }

    /// The PNG of `data`: its type read from the bytes, whatever the file was named, must be an image; its shorter side at least 16 pixels.
    static func make(from data: Data) -> Result<Data, Refusal> {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil), let type = CGImageSourceGetType(source), UTType(type as String)?.conforms(to: .image) == true,
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = properties[kCGImagePropertyPixelWidth] as? Int, let height = properties[kCGImagePropertyPixelHeight] as? Int, width > 0, height > 0 else { return .failure(.notAnImage) }
        let (short, long) = (min(width, height), max(width, height))
        guard short >= floor else { return .failure(.tooSmall) }
        // The thumbnail bounds the longer side: asked for the size at which the shorter one is `side`, so that a centre square of `side` is left, and never past
        // the image itself or the bound a decode is held to. A large image is never decoded whole.
        let bound = min(long, Int((Double(side * long) / Double(short)).rounded(.up)), thumbnailLimit)
        let options: [CFString: Any] = [kCGImageSourceThumbnailMaxPixelSize: bound, kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true]
        guard let thumbnail = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return .failure(.notAnImage) }
        let kept = min(thumbnail.width, thumbnail.height)
        // The floor holds for the square kept: a 100,000 by 16 strip gives one pixel.
        guard kept >= floor else { return .failure(.tooSmall) }
        let crop = CGRect(x: (thumbnail.width - kept) / 2, y: (thumbnail.height - kept) / 2, width: kept, height: kept)
        guard let square = thumbnail.cropping(to: crop), let image = scaled(square, to: min(kept, side)), let png = png(image) else { return .failure(.notAnImage) }
        return .success(png)
    }

    /// `image` at `side` pixels square, as it is when it already is.
    private static func scaled(_ image: CGImage, to side: Int) -> CGImage? {
        guard image.width != side else { return image }
        guard let space = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(data: nil, width: side, height: side, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
        context.interpolationQuality = .high
        context.draw(image, in: CGRect(x: 0, y: 0, width: side, height: side))
        return context.makeImage()
    }

    private static func png(_ image: CGImage) -> Data? {
        let data = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(data, UTType.png.identifier as CFString, 1, nil) else { return nil }
        CGImageDestinationAddImage(destination, image, nil)
        return CGImageDestinationFinalize(destination) ? data as Data : nil
    }
}
