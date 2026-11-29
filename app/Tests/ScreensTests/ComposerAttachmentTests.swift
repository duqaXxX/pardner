// The files a composer holds (attachments design 3.1, check 2): an image kept, converted or scaled as Claude reads it, the refusals before anything is
// sent, files alone, the chips' remove button and what a message with files hands the sender. Over a stand-in sender; no controller runs.
import Conversation
import Foundation
import ImageIO
@testable import Relay
@testable import Screens
import UniformTypeIdentifiers
import XCTest

@MainActor
final class ComposerAttachmentTests: XCTestCase {
    private let channel = Data(repeating: 0x3F, count: 32)
    private var sent: [OutboxDraft] = []

    private func composer() -> ComposerModel {
        var state = DevicesState()
        state.rows = [DeviceRow(id: Data(repeating: 1, count: 32), kind: .app, label: nil, shortForm: "", adder: .none, position: 1, active: true, isThisMac: true, seenAt: nil,
                                onlyHolderEpochs: 0, addedWhileRemoving: false)]
        return ComposerModel(channel: channel, thread: nil, conversation: ConversationModel(reading: ReadingModel()), devices: DevicesModel(state: state)) { [self] _, draft in
            sent.append(draft)
            return .queued(name: Data(repeating: 0xE1, count: 16))
        }
    }

    /// A solid-colour image of `width` x `height` written as `type`, or nil where the system cannot write that type.
    private func encoded(_ width: Int, _ height: Int, as type: UTType) -> Data? {
        let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
                                bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
        context.setFillColor(red: 0.8, green: 0.1, blue: 0.1, alpha: 1)
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        let out = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(out, type.identifier as CFString, 1, nil) else { return nil }
        CGImageDestinationAddImage(destination, context.makeImage()!, nil)
        return CGImageDestinationFinalize(destination) ? out as Data : nil
    }

    private func sizeAndType(_ data: Data) throws -> (side: Int, type: String) {
        let source = try XCTUnwrap(CGImageSourceCreateWithData(data as CFData, nil))
        let properties = try XCTUnwrap(CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any])
        let side = max(properties[kCGImagePropertyPixelWidth] as? Int ?? 0, properties[kCGImagePropertyPixelHeight] as? Int ?? 0)
        return (side, CGImageSourceGetType(source) as String? ?? "")
    }

    /// A file of `size` bytes with `name`, sparse: its bytes are not written.
    private func file(_ name: String, size: Int) throws -> URL {
        let folder = TestTemp.base.appendingPathComponent("pardner-attach-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: folder) }
        let url = folder.appendingPathComponent(name)
        FileManager.default.createFile(atPath: url.path, contents: nil)
        let handle = try FileHandle(forWritingTo: url)
        try handle.truncate(atOffset: UInt64(size))
        try handle.close()
        return url
    }

    private func attachment(_ name: String, _ type: String, size: Int) -> Attachment {
        Attachment(name: name, type: type, data: Data(count: size), thumbnail: nil)
    }

    // MARK: images

    func testAPastedPNGStaysThePNGItWas() async throws {
        let png = try XCTUnwrap(encoded(40, 20, as: .png))
        let c = composer()
        await c.attach([.image(png)]).value
        let made = try XCTUnwrap(c.attachments.first)
        XCTAssertEqual(made.data, png, "the bytes are the board's own")
        XCTAssertEqual(made.type, "image/png")
        XCTAssertEqual(made.name, "image-1.png")
        XCTAssertNotNil(made.thumbnail, "the chip draws it")
    }

    func testATIFFIsWrittenAsPNG() async throws {
        let tiff = try XCTUnwrap(encoded(40, 20, as: .tiff))
        let c = composer()
        await c.attach([.image(tiff)]).value
        let made = try XCTUnwrap(c.attachments.first)
        XCTAssertEqual(made.type, "image/png")
        XCTAssertEqual(try sizeAndType(made.data).type, UTType.png.identifier)
    }

    func testAHEICIsWrittenAsJPEG() async throws {
        guard let heic = encoded(40, 20, as: .heic) else { throw XCTSkip("this system writes no HEIC") }
        let c = composer()
        await c.attach([.image(heic)]).value
        let made = try XCTUnwrap(c.attachments.first)
        XCTAssertEqual(made.type, "image/jpeg")
        XCTAssertEqual(try sizeAndType(made.data).type, UTType.jpeg.identifier)
    }

    func testAPastedJPEGOrGIFIsNamedForItsOwnType() async throws {
        let c = composer()
        await c.attach([.image(try XCTUnwrap(encoded(40, 20, as: .jpeg))), .image(try XCTUnwrap(encoded(40, 20, as: .gif)))]).value
        XCTAssertEqual(c.attachments.map(\.name), ["image-1.jpg", "image-2.gif"])
        XCTAssertEqual(c.attachments.map(\.type), ["image/jpeg", "image/gif"])
    }

    func testAnImageFileOfTheRightTypeKeepsItsNameAsItIs() async throws {
        let url = try file("Holiday.JPEG", size: 0)
        try XCTUnwrap(encoded(30, 30, as: .jpeg)).write(to: url)
        let c = composer()
        await c.attach([.file(url)]).value
        XCTAssertEqual(c.attachments.map(\.name), ["Holiday.JPEG"])
    }

    func testAnImageFileThatCannotBeDecodedIsRefusedInPlaceOfSentAsAnImage() async throws {
        let url = try file("broken.png", size: 0)
        try Data("not an image".utf8).write(to: url)
        let c = composer()
        await c.attach([.file(url)]).value
        XCTAssertTrue(c.attachments.isEmpty)
        XCTAssertEqual(c.notice, "Pardner could not read \u{201C}broken.png\u{201D}.")
    }

    func testAnImageFileKeepsItsNameAndTakesTheNewTypesExtension() async throws {
        let url = try file("Screenshot.tiff", size: 0)
        try XCTUnwrap(encoded(30, 30, as: .tiff)).write(to: url)
        let c = composer()
        await c.attach([.file(url)]).value
        XCTAssertEqual(c.attachments.map(\.name), ["Screenshot.png"])
    }

    func testAnImageOf9000PixelsIsScaledToFitAsJPEG() async throws {
        let wide = try XCTUnwrap(encoded(9000, 100, as: .png))
        let c = composer()
        await c.attach([.image(wide)]).value
        let made = try XCTUnwrap(c.attachments.first)
        let (side, type) = try sizeAndType(made.data)
        XCTAssertEqual(type, UTType.jpeg.identifier)
        XCTAssertEqual(side, 8000, "scaled to the side the bot accepts, and no further")
        XCTAssertEqual(made.name, "image-1.jpg")
    }

    // MARK: refusals

    func testAFileOver100MiBIsRefusedBeforeItIsRead() async throws {
        let c = composer()
        let big = try file("big.bin", size: (100 << 20) - 15)
        // Unreadable: only a refusal made from the size alone, before the bytes are asked for, says why.
        try FileManager.default.setAttributes([.posixPermissions: 0], ofItemAtPath: big.path)
        await c.attach([.file(big)]).value
        XCTAssertTrue(c.attachments.isEmpty, "bytes + 16 are over what the relay holds")
        XCTAssertEqual(c.notice, "\u{201C}big.bin\u{201D} is over 100 MiB, the most one file can be.")
    }

    func testAFileOfTheLargestSizeIsTaken() async throws {
        let c = composer()
        await c.attach([.file(try file("fits", size: (100 << 20) - 16))]).value
        XCTAssertEqual(c.attachments.map(\.name), ["fits"])
        XCTAssertEqual(c.attachments.first?.type, "application/octet-stream", "no extension the system knows")
    }

    func testAnEleventhImageIsRefusedAndTheTenFirstStay() async throws {
        let png = try XCTUnwrap(encoded(8, 8, as: .png))
        let c = composer()
        await c.attach(Array(repeating: .image(png), count: 11)).value
        XCTAssertEqual(c.attachments.count, 10)
        XCTAssertEqual(c.notice, "A message can hold 10 images at most.")
    }

    func testImagesPast15MiBAreRefusedAndOtherFilesDoNotCountAsImages() {
        let held = (0..<3).map { attachment("a\($0).png", "image/png", size: 5 << 20) }
        XCTAssertEqual(Attachment.refusal(adding: attachment("b.png", "image/png", size: 1), to: held), "The images of a message can add up to 15 MiB at most.")
        XCTAssertNil(Attachment.refusal(adding: attachment("b.pdf", "application/pdf", size: 5 << 20), to: held))
        XCTAssertNil(Attachment.refusal(adding: attachment("b.png", "image/png", size: 1), to: Array(held.dropLast())))
    }

    func testFilesPast256MiBSealedAreRefused() {
        let held = [attachment("a.bin", "application/octet-stream", size: 100 << 20), attachment("b.bin", "application/octet-stream", size: 100 << 20)]
        // Two held at 100 MiB + 16 sealed each leave 56 MiB - 32; a third of 56 MiB - 48 bytes (sealed 56 MiB - 32) is the last that fits.
        XCTAssertNil(Attachment.refusal(adding: attachment("c.bin", "application/octet-stream", size: (56 << 20) - 32 - 16), to: held))
        XCTAssertEqual(Attachment.refusal(adding: attachment("c.bin", "application/octet-stream", size: (56 << 20) - 32 - 15), to: held),
                       "The files of a message can add up to 256 MiB at most.")
    }

    func testAFileThatCannotBeReadSaysSo() async throws {
        let c = composer()
        await c.attach([.file(URL(fileURLWithPath: "/nonexistent/none.txt")), .image(Data("no image".utf8))]).value
        XCTAssertTrue(c.attachments.isEmpty)
        XCTAssertEqual(c.notice, "Pardner could not read this image.")
    }

    // MARK: sending

    func testFilesAloneAreSentWithTheirBytesTypeAndName() async throws {
        let url = try file("notes.txt", size: 0)
        try Data("hello".utf8).write(to: url)
        let c = composer()
        XCTAssertFalse(c.canSend)
        await c.attach([.file(url)]).value
        XCTAssertTrue(c.canSend, "files alone are a message")
        await c.submit()?.value
        let draft = try XCTUnwrap(sent.first)
        XCTAssertEqual(draft.kind, 1)
        XCTAssertEqual(draft.files, [DraftFile(bytes: Data("hello".utf8), type: "text/plain", name: "notes.txt")])
        XCTAssertEqual(draft.content, #"{"markdown":""}"#)
        XCTAssertTrue(c.attachments.isEmpty, "the chips go at Send")
        XCTAssertEqual(c.rows().map(\.files), [[OutboxFile(name: "notes.txt", type: "text/plain")]], "the row draws the file while the message is on its way")
    }

    func testSendIsOffWhileAFileIsBeingRead() async throws {
        let url = try file("notes.txt", size: 0)
        try Data("hello".utf8).write(to: url)
        let c = composer()
        c.edited("look")
        XCTAssertTrue(c.canSend)
        let reading = c.attach([.file(url)])
        XCTAssertFalse(c.canSend, "the file is not in yet: a message sent now would go without it")
        XCTAssertTrue(c.sendOff)
        XCTAssertNil(c.submit())
        XCTAssertTrue(sent.isEmpty)
        await reading.value
        XCTAssertTrue(c.canSend)
        await c.submit()?.value
        XCTAssertEqual(sent.first?.files.map(\.name), ["notes.txt"])
    }

    func testTheTextAndTheFilesGoAsOneMessage() async throws {
        let png = try XCTUnwrap(encoded(8, 8, as: .png))
        let c = composer()
        await c.attach([.image(png)]).value
        c.edited("look at this")
        await c.submit()?.value
        XCTAssertEqual(sent.count, 1)
        XCTAssertEqual(sent.first?.content, #"{"markdown":"look at this"}"#)
        XCTAssertEqual(sent.first?.files.map(\.name), ["image-1.png"])
    }

    func testTheRemoveButtonTakesAChipAway() async throws {
        let c = composer()
        await c.attach([.image(try XCTUnwrap(encoded(8, 8, as: .png))), .image(try XCTUnwrap(encoded(9, 9, as: .png)))]).value
        let first = try XCTUnwrap(c.attachments.first)
        c.removeAttachment(first.id)
        XCTAssertEqual(c.attachments.map(\.name), ["image-2.png"])
        c.removeAttachment(try XCTUnwrap(c.attachments.first).id)
        XCTAssertFalse(c.canSend)
    }
}
