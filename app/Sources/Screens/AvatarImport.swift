// What the app does with the file the owner chose as a picture (bot avatar design 3, person profile design 7): any image ImageIO decodes, cut to the centre square and
// scaled down to 256 pixels. The bot's avatar is kept as a PNG; the person's picture travels, so it is encoded to fit 65,536 bytes. Every decode is ImageIO's own,
// the platform's; nothing here is a decoder.
import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

enum AvatarImport {
    /// The side the app keeps, at most: a PNG of this size is a few hundred KB, under the store's 1 MiB read bound.
    static let side = 256
    /// The shortest side an image, and the square kept from it, may have.
    static let floor = 16
    /// The largest file read, 32 MB as the refusal's line says: a larger one is refused before its bytes are.
    static let fileLimit = 32_000_000
    /// The longest side a thumbnail is asked for: the bound the file window decodes to (`FileContent.imageSide`).
    static let thumbnailLimit = 4096
    /// The most bytes a person's picture may have: the profile's icon limit (PD 6.8).
    static let pictureLimit = 65_536

    /// Why a file is no avatar; `line` is what the owner reads under the field.
    enum Refusal: Error, Sendable, Equatable {
        case tooLarge, notAnImage, tooSmall, unfit

        var line: String {
            switch self {
            case .tooLarge: "The image is larger than 32 MB."
            case .notAnImage: "Pardner cannot read this file as an image."
            case .tooSmall: "The image is smaller than 16 pixels a side."
            case .unfit: "Pardner could not make this picture small enough. Try another one."
            }
        }
    }

    /// The bot's PNG the file at `url` becomes. Runs off the main actor: a very large image takes seconds to decode.
    static func make(from url: URL) -> Result<Data, Refusal> { bytes(of: url).flatMap(make(from:)) }

    /// The person's picture the file at `url` becomes: a PNG or a JPEG of at most 256 pixels and `limit` bytes.
    static func picture(from url: URL, limit: Int = pictureLimit) -> Result<Data, Refusal> { bytes(of: url).flatMap { picture(from: $0, limit: limit) } }

    /// The file's bytes, read only up to the bound.
    private static func bytes(of url: URL) -> Result<Data, Refusal> {
        guard let size = (try? url.resourceValues(forKeys: [.fileSizeKey]))?.fileSize else { return .failure(.notAnImage) }
        guard size <= fileLimit else { return .failure(.tooLarge) }
        // One byte past the limit: a file that grew since the size was read is refused, not cut.
        guard let handle = try? FileHandle(forReadingFrom: url), let data = try? handle.read(upToCount: fileLimit + 1) else { return .failure(.notAnImage) }
        try? handle.close()
        guard data.count <= fileLimit else { return .failure(.tooLarge) }
        return .success(data)
    }

    /// The PNG of `data`: its type read from the bytes, whatever the file was named, must be an image; its shorter side at least 16 pixels.
    static func make(from data: Data) -> Result<Data, Refusal> {
        square(from: data).flatMap { square in encoded(square, as: .png).map { .success($0) } ?? .failure(.notAnImage) }
    }

    /// The person's picture of `data`: the square of `make`, encoded to fit `limit` bytes (design 7, step 3), by whether it is transparent anywhere. The new image carries
    /// none of the source's metadata (EXIF, GPS).
    static func picture(from data: Data, limit: Int = pictureLimit) -> Result<Data, Refusal> {
        square(from: data).flatMap { square in fitted(square, limit: limit).map { .success($0) } ?? .failure(.unfit) }
    }

    /// The decode front both imports share: the centre square of the image, orientation applied, at most 256 pixels a side.
    private static func square(from data: Data) -> Result<CGImage, Refusal> {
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
        guard let square = thumbnail.cropping(to: crop), let image = scaled(square, to: min(kept, side)) else { return .failure(.notAnImage) }
        return .success(image)
    }

    /// The JPEG qualities tried, 0.85 down to 0.15 inclusive: in whole percents, since a stride in doubles can stop short of its end.
    static let jpegQualities = stride(from: 85, through: 15, by: -10).map { Double($0) / 100 }

    /// Step 3. Opaque: a PNG if it fits, else a JPEG at falling qualities. With transparency anywhere: a PNG at its side and then at 192, 128, 96 and 64, the first that
    /// fits, and only then a JPEG on white, which has no alpha. Nil when nothing fits.
    private static func fitted(_ image: CGImage, limit: Int) -> Data? {
        if transparent(image) {
            for side in ([image.width] + [192, 128, 96, 64]).filter({ $0 <= image.width }) {
                if let sized = scaled(image, to: side), let png = encoded(sized, as: .png), png.count <= limit { return png }
            }
        } else if let png = encoded(image, as: .png), png.count <= limit {
            return png
        }
        guard let flat = onWhite(image) else { return nil }
        for quality in jpegQualities {
            if let jpeg = encoded(flat, as: .jpeg, quality: quality), jpeg.count <= limit { return jpeg }
        }
        return nil
    }

    /// Whether any pixel has an alpha below 255, read from the pixels, not from the image's format: an opaque PNG saved as RGBA has an alpha channel.
    private static func transparent(_ image: CGImage) -> Bool {
        guard let space = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(data: nil, width: image.width, height: image.height, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue),
              let base = context.data?.assumingMemoryBound(to: UInt8.self) else { return false }
        context.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
        for y in 0..<image.height {
            let row = base + y * context.bytesPerRow
            for x in 0..<image.width where row[x * 4 + 3] < 255 { return true }
        }
        return false
    }

    /// `image` drawn on opaque white, which a JPEG needs.
    private static func onWhite(_ image: CGImage) -> CGImage? {
        guard let space = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(data: nil, width: image.width, height: image.height, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return nil }
        context.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
        context.fill(CGRect(x: 0, y: 0, width: image.width, height: image.height))
        context.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
        return context.makeImage()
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

    private static func encoded(_ image: CGImage, as type: UTType, quality: Double? = nil) -> Data? {
        let data = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(data, type.identifier as CFString, 1, nil) else { return nil }
        let options = quality.map { [kCGImageDestinationLossyCompressionQuality: $0] as CFDictionary }
        CGImageDestinationAddImage(destination, image, options)
        return CGImageDestinationFinalize(destination) ? data as Data : nil
    }
}
