// The files a composer holds until Send (attachments design 3.1): read, typed, and for an image made one Claude reads, with the refusals the composer
// owes before anything is sent. Nothing is stored: the bytes live in the composer until Send hands them to the link.
import Conversation
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// Where an attachment comes from: a file the person chose, dropped or copied in the Finder, an image on the pasteboard, or a file a text view's copy holds.
public enum AttachmentSource: Sendable, Equatable {
    case file(URL)
    case image(Data)
    case named(Data, String)

    /// Whether the source reads as an image, which the field takes inline at the caret: a board's image, or a file or a named one whose extension is an image's. A source that
    /// then does not decode is refused as any file is, with the notice.
    var isImage: Bool {
        switch self {
        case .image: true
        case .file(let url): Self.isImage(name: url.lastPathComponent)
        case .named(_, let name): Self.isImage(name: name)
        }
    }

    private static func isImage(name: String) -> Bool { UTType(filenameExtension: (name as NSString).pathExtension)?.conforms(to: .image) == true }
}

/// The figures of the composer's refusals and of the images' limits, copied with their source: the bot judges the same figures again.
enum AttachmentLimits {
    /// The bot's allaboard rules (design 3.4, from `src/chat/slack/attachments.ts` at allaboard `0dc0f47^`): Claude's vision limits (10 MB base64 per
    /// image, 8000 px), ten images and 15 MiB of them per message.
    static let imageBytes = 7_500_000
    static let imageSide = 8000
    static let images = 10
    static let imagesBytes = 15 << 20
    /// The relay's: its largest blob and the unnamed blobs it keeps per device (`maxBlob`, `unnamedDevice` in `src/relay/blobs.ts`), compared sealed.
    static let file = 100 << 20
    static let message = 256 << 20
    /// The seal's tag added to each file (`SEAL_OVERHEAD`, `src/protocol/files.ts`).
    static let seal = 16
}

/// A file ready to send.
public struct Attachment: Identifiable, Sendable, Equatable {
    public let id = UUID()
    public let name: String
    public let type: String
    public let data: Data
    /// What the chip draws for an image; nil for any other file.
    let thumbnail: Thumbnail?
    /// The id of the marker in the field's text that stands for this image; nil for a file held as a chip above the field.
    var marker: UUID?

    public static func == (a: Attachment, b: Attachment) -> Bool { a.id == b.id }

    var isImage: Bool { Attachment.imageTypes.contains(type) }
    private var sealed: Int { data.count + AttachmentLimits.seal }
    /// The types that go as images; the thread draws a file of one as a thumbnail.
    static let imageTypes = FileInfo.imageTypes

    private static func tooLarge(_ name: String) -> String { "\u{201C}\(name)\u{201D} is over 100 MiB, the most one file can be." }

    /// Why `new` may not join `held`, in the words of the notice; nil when it may.
    static func refusal(adding new: Attachment, to held: [Attachment]) -> String? {
        if new.sealed > AttachmentLimits.file { return tooLarge(new.name) }
        if new.isImage {
            if held.filter(\.isImage).count >= AttachmentLimits.images { return "A message can hold 10 images at most." }
            if held.filter(\.isImage).reduce(0, { $0 + $1.data.count }) + new.data.count > AttachmentLimits.imagesBytes {
                return "The images of a message can add up to 15 MiB at most."
            }
        }
        if held.reduce(0, { $0 + $1.sealed }) + new.sealed > AttachmentLimits.message { return "The files of a message can add up to 256 MiB at most." }
        return nil
    }

    /// The notice for an image that cannot be read, also said by the field for a board it can take no image from.
    static let unreadableImage = "Pardner could not read this image."

    /// The attachment of `source`, or the notice for a source that cannot be read. `number` names an image that has no name.
    static func read(_ source: AttachmentSource, number: Int) -> Result<Attachment, ReadFailure> {
        switch source {
        case .image(let data):
            guard let image = ImageFile.make(data, name: "image-\(number).png") else { return .failure(ReadFailure(unreadableImage)) }
            return .success(Attachment(image))
        case .file(let url):
            let name = url.lastPathComponent
            let values = try? url.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey])
            guard values?.isRegularFile == true, let size = values?.fileSize else { return .failure(ReadFailure("Pardner could not read \u{201C}\(name)\u{201D}.")) }
            // A file over the limit is refused by its size, before its bytes are read.
            if size + AttachmentLimits.seal > AttachmentLimits.file { return .failure(ReadFailure(tooLarge(name))) }
            guard let data = try? Data(contentsOf: url) else { return .failure(ReadFailure("Pardner could not read \u{201C}\(name)\u{201D}.")) }
            return typed(data, name: name)
        case .named(let data, let name):
            return typed(data, name: name)
        }
    }

    /// A file's bytes as they go: typed by the name's extension, and made one Claude reads when that is an image, which must then decode.
    private static func typed(_ data: Data, name: String) -> Result<Attachment, ReadFailure> {
        let kind = UTType(filenameExtension: (name as NSString).pathExtension)
        if kind?.conforms(to: .image) == true {
            guard let image = ImageFile.make(data, name: name) else { return .failure(ReadFailure("Pardner could not read \u{201C}\(name)\u{201D}.")) }
            return .success(Attachment(image))
        }
        return .success(Attachment(name: name, type: kind?.preferredMIMEType ?? "application/octet-stream", data: data, thumbnail: nil))
    }

    private init(_ image: ImageFile) { self.init(name: image.name, type: image.type, data: image.data, thumbnail: Thumbnail.make(from: image.data)) }

    init(name: String, type: String, data: Data, thumbnail: Thumbnail?, marker: UUID? = nil) {
        (self.name, self.type, self.data, self.thumbnail, self.marker) = (name, type, data, thumbnail, marker)
    }
}

/// A source that could not be read, in the words of the notice.
struct ReadFailure: Error, Sendable {
    let message: String
    init(_ message: String) { self.message = message }
}

/// An image made one Claude reads (JPEG, PNG, GIF, WebP) within the bot's limits, with ImageIO as `Thumbnails.swift` reads images.
struct ImageFile {
    let name: String
    let type: String
    let data: Data

    /// A PNG, JPEG, GIF or WebP within the limits is kept as it is. A TIFF is written as PNG, any other type ImageIO reads (HEIC) as JPEG; an image over
    /// the limits is written again as JPEG, scaled to fit both. Nil for bytes that are no image.
    static func make(_ data: Data, name: String) -> ImageFile? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil), CGImageSourceGetCount(source) > 0,
              let identifier = CGImageSourceGetType(source) as String?, let kind = UTType(identifier), kind.conforms(to: .image) else { return nil }
        let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any]
        let longest = max(properties?[kCGImagePropertyPixelWidth] as? Int ?? 0, properties?[kCGImagePropertyPixelHeight] as? Int ?? 0)
        guard longest > 0 else { return nil }
        let fits = { (bytes: Int, side: Int) in bytes <= AttachmentLimits.imageBytes && side <= AttachmentLimits.imageSide }
        let readable = [UTType.png, .jpeg, .gif, .webP].contains { kind.conforms(to: $0) }
        if readable, fits(data.count, longest) { return named(name, data, kind) }
        if kind == .tiff, longest <= AttachmentLimits.imageSide, let png = write(source, as: .png, side: longest, quality: 1), fits(png.count, longest) { return named(name, png, .png) }
        // The longest side steps down by a quarter until the JPEG fits; at 256 px nothing smaller is worth sending.
        var side = min(longest, AttachmentLimits.imageSide)
        while true {
            if let jpeg = write(source, as: .jpeg, side: side, quality: 0.85), jpeg.count <= AttachmentLimits.imageBytes { return named(name, jpeg, .jpeg) }
            guard side > 256 else { return nil }
            side = max(256, side * 3 / 4)
        }
    }

    /// `data` as the file `name`, its extension changed to the type's unless it already is one of it.
    private static func named(_ name: String, _ data: Data, _ kind: UTType) -> ImageFile {
        let base = (name as NSString).deletingPathExtension
        let current = UTType(filenameExtension: (name as NSString).pathExtension)
        let extensionOfKind = kind == .jpeg ? "jpg" : kind.preferredFilenameExtension ?? "img"
        return ImageFile(name: current?.conforms(to: kind) == true ? name : "\(base).\(extensionOfKind)", type: kind.preferredMIMEType ?? "", data: data)
    }

    /// The first image of `source` written as `kind`, its longest side at most `side` pixels and its orientation applied.
    private static func write(_ source: CGImageSource, as kind: UTType, side: Int, quality: Double) -> Data? {
        let options: [CFString: Any] = [kCGImageSourceThumbnailMaxPixelSize: side, kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
        let out = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(out, kind.identifier as CFString, 1, nil) else { return nil }
        CGImageDestinationAddImage(destination, image, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
        return CGImageDestinationFinalize(destination) ? out as Data : nil
    }
}
