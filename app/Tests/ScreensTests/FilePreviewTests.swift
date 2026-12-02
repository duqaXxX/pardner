// The type icons and previews on a thread's file cards (file-viewer V4 design, 3 and 4; #216): every card draws its type's icon, a file the owner's own devices sent
// and whose type has a preview draws it above the name line, drawn in memory from the fetched bytes with no Quick Look, and the store keeps an image's result apart
// from a preview's. Fixtures are synthetic.
@testable import Conversation
import DesignSystem
import Foundation
import ImageIO
@testable import Relay
@testable import Screens
import SwiftUI
import UniformTypeIdentifiers
import XCTest

/// A PDF of one or more pages made by CoreGraphics' own writer, a black square on each (the whole page when `full`), and `title` in its information.
private func pdf(width: CGFloat = 300, height: CGFloat = 400, pages: Int = 1, userPassword: String? = nil, full: Bool = false, title: String? = nil) -> Data {
    let data = NSMutableData()
    var box = CGRect(x: 0, y: 0, width: width, height: height)
    var info: [CFString: Any] = [:]
    if let title { info[kCGPDFContextTitle] = title }
    if let userPassword { info[kCGPDFContextUserPassword] = userPassword; info[kCGPDFContextOwnerPassword] = "owner" }
    let context = CGContext(consumer: CGDataConsumer(data: data as CFMutableData)!, mediaBox: &box, info as CFDictionary)!
    for _ in 0..<pages {
        context.beginPDFPage(nil)
        context.setFillColor(gray: 0, alpha: 1)
        context.fill(full ? box : CGRect(x: width / 4, y: height / 4, width: width / 2, height: height / 2))
        context.endPDFPage()
    }
    context.closePDF()
    return data as Data
}

/// A PDF written by hand, with the page box as given: what CoreGraphics' writer would not make (the V4 reviewer's generator, in Swift).
private func rawPDF(mediaBox: String, extra: String = "", pages: Int = 1, content: String? = nil) -> Data {
    var objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [\((0..<pages).map { "\(3 + $0) 0 R" }.joined(separator: " "))] /Count \(pages) >>"]
    // The one content stream every page draws sits after the pages.
    let contents = content == nil ? "" : "/Contents \(3 + pages) 0 R"
    for _ in 0..<pages { objects.append("<< /Type /Page /Parent 2 0 R /MediaBox \(mediaBox) \(extra) \(contents) >>") }
    if let content { objects.append("<< /Length \(content.utf8.count) >>\nstream\n\(content)\nendstream") }
    var body = "%PDF-1.4\n"
    var offsets: [Int] = []
    for (n, object) in objects.enumerated() {
        offsets.append(body.utf8.count)
        body += "\(n + 1) 0 obj\n\(object)\nendobj\n"
    }
    let xref = body.utf8.count
    body += "xref\n0 \(objects.count + 1)\n0000000000 65535 f \n" + offsets.map { String(format: "%010d 00000 n \n", $0) }.joined()
    body += "trailer\n<< /Size \(objects.count + 1) /Root 1 0 R >>\nstartxref\n\(xref)\n%%EOF\n"
    return Data(body.utf8)
}

/// What the writer of `type` makes of two styled lines, and a third line `extra` when given.
private func word(_ type: NSAttributedString.DocumentType, extra: String = "") throws -> Data {
    let text = NSMutableAttributedString(string: "Hello preview line one\nSecond line bold\n" + extra)
    text.addAttribute(.font, value: NSFont.boldSystemFont(ofSize: 14), range: NSRange(location: 23, length: 16))
    return try text.data(from: NSRange(location: 0, length: text.length), documentAttributes: [.documentType: type])
}

/// The file a card shows, which the test changes.
@MainActor @Observable
private final class Current {
    var file: FileInfo
    init(file: FileInfo) { self.file = file }
}

/// A file row whose file is `current`'s, so that the same card is reused for another file.
private struct CurrentCard: View {
    let current: Current
    let bot: Data
    let at: Date
    let place: FilePlace
    let opener: FileOpener
    var body: some View { FileRow(title: current.file.name, file: current.file, bot: bot, at: at, place: place, opener: opener, asImage: false) }
}

/// The bytes the fetch stand-in was asked for.
private final class Asked: @unchecked Sendable {
    private let lock = NSLock()
    private var list: [Data] = []
    var blobs: [Data] { lock.lock(); defer { lock.unlock() }; return list }
    func add(_ blob: Data) { lock.lock(); list.append(blob); lock.unlock() }
}

@MainActor
final class FilePreviewTests: XCTestCase {
    private let channel = Data(repeating: 0x3F, count: 32)
    private let person = Data(repeating: 0x11, count: 32)
    private let bot = Data(repeating: 0x22, count: 32)
    private let removedBot = Data(repeating: 0x44, count: 32)
    private let membersBot = Data(repeating: 0x55, count: 32)
    private let at = Date(timeIntervalSince1970: 1_700_000_000)
    private var windows: [NSWindow] = []

    override func tearDown() {
        windows.forEach { $0.close() }
        windows = []
    }

    private var place: FilePlace { FilePlace(channel: channel, thread: "t") }

    /// The owner's account: this Mac (an app), its bot, and a bot that was removed; `membersBot` is on no list.
    private var devices: DevicesState { devices(botActive: true) }

    private func devices(botActive: Bool) -> DevicesState {
        func row(_ id: Data, _ kind: DeviceKind, _ active: Bool) -> DeviceRow {
            DeviceRow(id: id, kind: kind, label: nil, shortForm: "", adder: .none, position: 0, active: active, isThisMac: kind == .app, seenAt: nil, onlyHolderEpochs: 0, addedWhileRemoving: false)
        }
        var state = DevicesState()
        state.rows = [row(person, .app, true), row(bot, .bot, botActive), row(removedBot, .bot, false)]
        return state
    }

    private func info(_ byte: UInt8, _ name: String, size: Int = 1000, type: String = "application/octet-stream") -> FileInfo {
        FileInfo(blob: Data(repeating: byte, count: 32), size: size, type: type, name: name)
    }

    private func opener(_ asked: Asked = Asked(), model: DevicesModel? = nil, answer: FetchOutcome) -> FileOpener {
        FileOpener(conversation: ConversationModel(), devices: model ?? DevicesModel(state: devices), send: { _, _ in .ended }, fetch: { _, blob in asked.add(blob); return answer })
    }

    private func host(_ view: some View, opener: FileOpener, scale: CGFloat? = nil) -> NSHostingView<AnyView> {
        _ = NSApplication.shared
        PardnerFonts.register()
        let base = AnyView(view.frame(width: 600, alignment: .topLeading).environment(\.colorScheme, .light).environment(opener))
        let hosting = NSHostingView(rootView: scale.map { AnyView(base.environment(\.displayScale, $0)) } ?? base)
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 600, height: 600), styleMask: [.titled], backing: .buffered, defer: false)
        window.contentView = hosting
        window.isReleasedWhenClosed = false // ARC owns it
        window.orderFront(nil)
        windows.append(window)
        RunLoop.main.run(until: Date().addingTimeInterval(0.1))
        hosting.layoutSubtreeIfNeeded()
        return hosting
    }

    private func fit(_ hosting: NSView) {
        hosting.layoutSubtreeIfNeeded()
        hosting.window?.setContentSize(NSSize(width: 600, height: hosting.fittingSize.height))
        hosting.layoutSubtreeIfNeeded()
    }

    /// Waits until the row's height satisfies `condition`; false when it never does.
    private func until(_ hosting: NSView, timeout: Double = 5, _ condition: (CGFloat) -> Bool) async throws -> Bool {
        let end = ContinuousClock.now + .seconds(timeout)
        while ContinuousClock.now < end {
            fit(hosting)
            if condition(hosting.fittingSize.height) { return true }
            try await Task.sleep(for: .milliseconds(10))
        }
        return condition(hosting.fittingSize.height)
    }

    private func click(_ hosting: NSView, at point: CGPoint) throws {
        fit(hosting)
        let window = try XCTUnwrap(hosting.window)
        let location = hosting.convert(NSPoint(x: point.x, y: hosting.isFlipped ? point.y : hosting.bounds.height - point.y), to: nil)
        for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
            let event = try XCTUnwrap(NSEvent.mouseEvent(with: type, location: location, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                                                         windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1))
            window.sendEvent(event)
        }
        RunLoop.main.run(until: Date().addingTimeInterval(0.05))
    }

    private func card(_ file: FileInfo, sender: Data, opener: FileOpener) -> NSHostingView<AnyView> {
        host(FileRow(title: file.name, file: file, bot: sender, at: at, place: place, opener: opener), opener: opener)
    }

    /// The row with a preview is about this high (the page at 200 pt, the name line and the gap under it); one without is the name line.
    private func hasPreview(_ height: CGFloat) -> Bool { height > 150 }

    // MARK: the icon of the type

    func testEveryCardsIconIsTheSystemsIconForItsTypeFromTheNamesExtension() throws {
        func tiff(_ image: NSImage) -> Data? { image.tiffRepresentation }
        for (name, type) in [("a.docx", UTType(filenameExtension: "docx")), ("sheet.XLSX", UTType(filenameExtension: "xlsx")), ("report.pdf", .pdf), ("mystery.zzqx9", nil), ("noextension", nil), ("", nil)] {
            XCTAssertEqual(tiff(FileKind.icon(for: name)), tiff(NSWorkspace.shared.icon(for: type ?? .data)), name)
        }
        XCTAssertNotEqual(tiff(FileKind.icon(for: "report.pdf")), tiff(FileKind.icon(for: "mystery.zzqx9")), "a PDF has an icon of its own")
        XCTAssertNotEqual(tiff(FileKind.icon(for: "a.docx")), tiff(FileKind.icon(for: "report.pdf")))
    }

    // MARK: which card gets a preview

    func testTheOwnersBotsPdfGetsItsFirstPage() async throws {
        let asked = Asked()
        let o = opener(asked, answer: .file(pdf()))
        let file = info(1, "report.pdf")
        let hosting = card(file, sender: bot, opener: o)
        let drawn = try await until(hosting) { self.hasPreview($0) }
        XCTAssertTrue(drawn, "the page stands above the name line")
        XCTAssertEqual(asked.blobs, [file.blob])
        try click(hosting, at: CGPoint(x: 20, y: 20))
        XCTAssertEqual(o.shown, ThumbnailRow.content(of: file, place: place, bot: bot, at: at), "a click on the preview shows the viewer, as the card's click does")
    }

    func testTheOwnersOwnDevicesFileGetsAPreviewToo() async throws {
        let o = opener(answer: .file(Data("one\ntwo\nthree\nfour\nfive\nsix\n".utf8)))
        let hosting = card(info(1, "notes.txt"), sender: person, opener: o)
        let drawn = try await until(hosting) { $0 > 80 }
        XCTAssertTrue(drawn, "the first lines of the text")
    }

    func testAnotherMembersBotsFileHasItsIconAndNoFetch() async throws {
        let asked = Asked()
        let o = opener(asked, answer: .file(pdf()))
        let hosting = card(info(1, "report.pdf"), sender: membersBot, opener: o)
        _ = try await until(hosting, timeout: 0.5) { _ in false }
        XCTAssertEqual(asked.blobs, [], "nothing is fetched for a sender that is no device of the account")
        XCTAssertLessThan(hosting.fittingSize.height, 40, "the icon row")
    }

    func testARemovedDevicesFileLosesItsPreview() async throws {
        let asked = Asked()
        let o = opener(asked, answer: .file(pdf()))
        let hosting = card(info(1, "report.pdf"), sender: removedBot, opener: o)
        _ = try await until(hosting, timeout: 0.5) { _ in false }
        XCTAssertEqual(asked.blobs, [])
        XCTAssertLessThan(hosting.fittingSize.height, 40)
    }

    func testATypeWithNoPreviewAndAFileOver20MiBGetNoFetch() async throws {
        let asked = Asked()
        let o = opener(asked, answer: .file(pdf()))
        for file in [info(1, "page.html"), info(2, "sheet.xlsx"), info(3, "big.pdf", size: 21 << 20), info(4, "archive.zip")] {
            let hosting = card(file, sender: bot, opener: o)
            _ = try await until(hosting, timeout: 0.3) { _ in false }
            XCTAssertLessThan(hosting.fittingSize.height, 40, file.name)
        }
        XCTAssertEqual(asked.blobs, [], "an HTML file, a spreadsheet, a file over 20 MiB and a zip: the icon, no fetch")
        let exactly = card(info(5, "limit.pdf", size: 20 << 20), sender: bot, opener: o)
        let drawn = try await until(exactly) { self.hasPreview($0) }
        XCTAssertTrue(drawn, "20 MiB is the most")
    }

    func testACardDrawnBeforeTheDeviceListArrivesGetsItsPreviewAfter() async throws {
        let asked = Asked()
        let model = DevicesModel(state: DevicesState())
        let o = opener(asked, model: model, answer: .file(pdf()))
        let hosting = card(info(1, "report.pdf"), sender: bot, opener: o)
        _ = try await until(hosting, timeout: 0.4) { _ in false }
        XCTAssertEqual(asked.blobs, [], "the list is empty: the icon")
        model.apply(devices)
        let drawn = try await until(hosting) { self.hasPreview($0) }
        XCTAssertTrue(drawn, "the list came: the page")
        XCTAssertEqual(asked.blobs.count, 1)
    }

    func testAMembersFileDeclaredAnImageReachesNoPdfParser() async throws {
        let asked = Asked()
        let o = opener(asked, answer: .file(pdf()))
        let file = info(1, "x.pdf", type: "image/png")
        // The store: asked as an image row asks, the PDF's bytes are no image.
        let asImage = await o.thumbnail(channel: channel, blob: file.blob)
        XCTAssertNil(asImage, "ImageIO alone reads a blob asked with no preview kind")
        // The thread: the member's message routes it to the image row, which falls back to the card, which is no preview for a member.
        let hosting = host(MessageFiles(files: [info(2, "x.pdf", type: "image/png")], bot: membersBot, at: at, place: place, opener: o), opener: o)
        _ = try await until(hosting, timeout: 1) { _ in false }
        XCTAssertLessThan(hosting.fittingSize.height, 40, "the icon row")
        XCTAssertEqual(asked.blobs.count, 2, "one fetch for each of the two files, each as an image: no second fetch for a preview")
    }

    // MARK: the store keeps an image's result apart from a preview's

    func testAnImageVerdictForABlobDoesNotStandForAPreviewOfIt() async throws {
        let asked = Asked()
        let o = opener(asked, answer: .file(pdf()))
        let blob = Data(repeating: 9, count: 32)
        let asImage = await o.thumbnail(channel: channel, blob: blob)
        XCTAssertNil(asImage)
        let again = await o.thumbnail(channel: channel, blob: blob)
        XCTAssertNil(again)
        XCTAssertEqual(asked.blobs.count, 1, "the verdict `unreadable` is kept for the image")
        let preview = await o.thumbnail(channel: channel, blob: blob, kind: .pdf)
        XCTAssertNotNil(preview, "a preview of the same blob is asked for on its own")
        XCTAssertEqual(asked.blobs.count, 2)
        let image = await o.thumbnail(channel: channel, blob: blob)
        XCTAssertNil(image, "and the preview the cache holds is no answer to an image ask")
    }

    func testTwoFetchesOfOneBlobRunWhenOneIsAnImageAndOneAPreview() async throws {
        let asked = Asked()
        let o = FileOpener(conversation: ConversationModel(), devices: DevicesModel(state: devices), send: { _, _ in .ended }, fetch: { _, blob in
            asked.add(blob)
            try? await Task.sleep(for: .milliseconds(200))
            return .file(pdf())
        })
        let blob = Data(repeating: 9, count: 32)
        let channel = channel
        let image = Task { await o.thumbnail(channel: channel, blob: blob) }
        let preview = Task { await o.thumbnail(channel: channel, blob: blob, kind: .pdf) }
        let (i, p) = await (image.value, preview.value)
        XCTAssertNil(i)
        XCTAssertNotNil(p)
        XCTAssertEqual(asked.blobs.count, 2, "a running fetch is the kind's own")
    }


    // MARK: a card is reused, or its sender changes, while a preview is made

    func testACardChangedToAnotherFileNeverShowsTheOldFilesPage() async throws {
        let first = info(7, "first.pdf"), second = info(8, "second.xlsx")
        let o = FileOpener(conversation: ConversationModel(), devices: DevicesModel(state: devices), send: { _, _ in .ended }, fetch: { [first] _, blob in
            if blob == first.blob { try? await Task.sleep(for: .seconds(1)) }
            return .file(pdf())
        })
        let current = Current(file: first)
        let hosting = host(CurrentCard(current: current, bot: bot, at: at, place: place, opener: o), opener: o)
        try await Task.sleep(for: .milliseconds(100))
        current.file = second
        // The old file's fetch ends at about 1.1 s; the card waits well past it.
        _ = try await until(hosting, timeout: 1.6) { _ in false }
        XCTAssertLessThan(hosting.fittingSize.height, 40, "second.xlsx has no preview and shows no page of first.pdf")
    }

    func testABotRemovedWhileItsPdfIsFetchedKeepsTheIconCard() async throws {
        let model = DevicesModel(state: devices)
        let o = FileOpener(conversation: ConversationModel(), devices: model, send: { _, _ in .ended }, fetch: { _, _ in
            try? await Task.sleep(for: .seconds(1))
            return .file(pdf())
        })
        let hosting = card(info(7, "first.pdf"), sender: bot, opener: o)
        try await Task.sleep(for: .milliseconds(100))
        model.apply(devices(botActive: false))
        _ = try await until(hosting, timeout: 1.6) { _ in false }
        XCTAssertLessThan(hosting.fittingSize.height, 40, "a device that is no longer the owner's shows no page")
    }

    // MARK: the size a preview is drawn at

    func testAPreviewIsAtMost200PointsHighAtEveryDisplayScale() async throws {
        for scale in [CGFloat(0.5), 1, 2] {
            let o = opener(answer: .file(pdf(width: 300, height: 400)))
            let hosting = host(FileRow(title: "r.pdf", file: info(UInt8(10 + Int(scale * 2)), "r.pdf"), bot: bot, at: at, place: place, opener: o, asImage: false), opener: o, scale: scale)
            let drawn = try await until(hosting) { self.hasPreview($0) }
            XCTAssertTrue(drawn, "displayScale \(scale)")
            _ = try await until(hosting, timeout: 0.3) { _ in false }
            // The page and the name line (about 20 points) under it with the gap.
            XCTAssertLessThan(hosting.fittingSize.height, 200 + 30, "displayScale \(scale)")
        }
    }

    func testImageBytesBehindAPdfNameAreDrawnAtMost200PointsHigh() async throws {
        let context = try XCTUnwrap(CGContext(data: nil, width: 1200, height: 1200, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue))
        context.setFillColor(red: 0.8, green: 0.1, blue: 0.1, alpha: 1)
        context.fill(CGRect(x: 0, y: 0, width: 1200, height: 1200))
        let out = NSMutableData()
        let destination = try XCTUnwrap(CGImageDestinationCreateWithData(out, UTType.png.identifier as CFString, 1, nil))
        CGImageDestinationAddImage(destination, try XCTUnwrap(context.makeImage()), nil)
        XCTAssertTrue(CGImageDestinationFinalize(destination))
        let o = opener(answer: .file(out as Data))
        let hosting = card(info(30, "p.pdf"), sender: bot, opener: o)
        let drawn = try await until(hosting) { self.hasPreview($0) }
        XCTAssertTrue(drawn, "ImageIO reads the bytes first and the card draws them")
        _ = try await until(hosting, timeout: 0.3) { _ in false }
        XCTAssertLessThan(hosting.fittingSize.height, 200 + 30)
    }

    /// The colour of the pixel at `x`, `y` (from the top left) of `image`, as red, green and blue bytes.
    private func pixel(_ image: CGImage, _ x: Int, _ y: Int) throws -> [UInt8] {
        var bytes = [UInt8](repeating: 0, count: 4)
        let context = try XCTUnwrap(CGContext(data: &bytes, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        context.draw(image, in: CGRect(x: -x, y: -(image.height - 1 - y), width: image.width, height: image.height))
        return Array(bytes[0..<3])
    }

    /// Every corner region of the bitmap holds the page's fill, not the white the bitmap starts as.
    private func assertFilled(_ made: Thumbnail?, _ name: String, file: StaticString = #filePath, line: UInt = #line) throws {
        let image = try XCTUnwrap(made, name, file: file, line: line).image
        for (x, y) in [(2, 2), (image.width - 3, 2), (2, image.height - 3), (image.width - 3, image.height - 3), (image.width / 2, image.height / 2)] {
            XCTAssertNotEqual(try pixel(image, x, y), [255, 255, 255], "\(name) at \(x), \(y) of \(image.width) x \(image.height)", file: file, line: line)
        }
    }

    func testAPageIsScaledUpToItsBitmapAndNeverLeftSmallInIt() throws {
        try assertFilled(Thumbnail.preview(pdf(width: 100, height: 50, full: true), kind: .pdf, scale: 1), "100 x 50 pt")
        try assertFilled(Thumbnail.preview(pdf(width: 600, height: 300, full: true), kind: .pdf, scale: 1), "600 x 300 pt")
        let fill = "1 0 0 rg 0 0 300 400 re f"
        for angle in [0, 90, 180, 270] {
            try assertFilled(Thumbnail.preview(rawPDF(mediaBox: "[0 0 300 400]", extra: "/Rotate \(angle)", content: fill), kind: .pdf, scale: 1), "/Rotate \(angle)")
        }
        try assertFilled(Thumbnail.preview(rawPDF(mediaBox: "[0 0 300 400]", extra: "/CropBox [50 100 150 150]", content: fill), kind: .pdf, scale: 1), "a crop box off the origin")
    }

    func testARotatedPageShowsTheSideOfItsContentThatTheRotationPutsThere() throws {
        // Red in the lower left quarter of an upright page; turned 90 degrees clockwise it is in the upper left.
        let content = "1 0 0 rg 0 0 150 200 re f"
        func corners(_ angle: Int) throws -> [Bool] {
            let image = try XCTUnwrap(Thumbnail.preview(rawPDF(mediaBox: "[0 0 300 400]", extra: "/Rotate \(angle)", content: content), kind: .pdf, scale: 1)).image
            return try [(2, 2), (image.width - 3, 2), (2, image.height - 3), (image.width - 3, image.height - 3)].map { try pixel(image, $0.0, $0.1) != [255, 255, 255] }
        }
        // Top left, top right, bottom left, bottom right.
        XCTAssertEqual(try corners(0), [false, false, true, false], "upright: lower left")
        XCTAssertEqual(try corners(90), [true, false, false, false], "clockwise: upper left")
        XCTAssertEqual(try corners(180), [false, true, false, false], "upside down: upper right")
        XCTAssertEqual(try corners(270), [false, false, false, true], "counterclockwise: lower right")
    }

    // MARK: the pdf

    func testAPdfsFirstPageIsABitmapAtMost200PointsHighWithItsRatio() throws {
        let tall = try XCTUnwrap(Thumbnail.preview(pdf(width: 300, height: 400), kind: .pdf, scale: 2))
        XCTAssertEqual([tall.image.width, tall.image.height], [300, 400], "150 x 200 points at 2x")
        let wide = try XCTUnwrap(Thumbnail.preview(pdf(width: 600, height: 300), kind: .pdf, scale: 2))
        XCTAssertEqual([wide.image.width, wide.image.height], [800, 400])
        let turned = try XCTUnwrap(Thumbnail.preview(rawPDF(mediaBox: "[0 0 300 400]", extra: "/Rotate 90"), kind: .pdf, scale: 2))
        XCTAssertEqual([turned.image.width, turned.image.height], [533, 400], "a page turned a quarter is drawn turned")
        let many = try XCTUnwrap(Thumbnail.preview(pdf(pages: 3), kind: .pdf, scale: 1))
        XCTAssertEqual(many.image.height, 200)
    }

    func testAPageThatHasNoUsableBoxGivesNoPreviewAndNoTrap() throws {
        for (name, data) in [
            ("zero media box", rawPDF(mediaBox: "[0 0 0 0]")), ("zero crop box", rawPDF(mediaBox: "[0 0 612 792]", extra: "/CropBox [0 0 0 0]")),
            ("half a point", rawPDF(mediaBox: "[0 0 0.5 0.5]")), ("no pages", rawPDF(mediaBox: "[0 0 612 792]", pages: 0)),
            ("locked", pdf(userPassword: "secret")), ("not a pdf", Data("hello".utf8)),
        ] {
            XCTAssertNil(Thumbnail.preview(data, kind: .pdf, scale: 2), name)
        }
        // Huge, thin and odd boxes (CoreGraphics reads some as another box) either give a bounded bitmap or none, and never trap.
        for (name, data) in [("huge", rawPDF(mediaBox: "[0 0 1e30 1e30]")), ("thin", rawPDF(mediaBox: "[0 0 1 1000000]")), ("inverted", rawPDF(mediaBox: "[612 792 0 0]")),
                             ("not numbers", rawPDF(mediaBox: "[0 0 /Foo 100]")), ("negative", rawPDF(mediaBox: "[0 0 -500 -800]")), ("big", rawPDF(mediaBox: "[0 0 9999999999 9999999999]"))] {
            if let made = Thumbnail.preview(data, kind: .pdf, scale: 2) {
                XCTAssertTrue((1...1400).contains(made.image.width) && (1...400).contains(made.image.height), "\(name): \(made.image.width) x \(made.image.height)")
            }
        }
    }

    func testAPdfWithAnEmptyUserPasswordOpensAsPreviewOpensIt() throws {
        XCTAssertNotNil(Thumbnail.preview(pdf(userPassword: ""), kind: .pdf, scale: 2))
    }

    // MARK: the text

    func testALongTextOfCrlfOrCrOnlyLinesGivesTwelveShortLines() throws {
        for separator in ["\r\n", "\r", "\n"] {
            let data = Data((0..<110_000).map { "row \($0)" }.joined(separator: separator).utf8)
            XCTAssertGreaterThan(data.count, 1 << 20)
            let lines = try XCTUnwrap(Thumbnail.firstLines(of: data), "\(separator.debugDescription)")
            XCTAssertEqual(lines, (0..<12).map { "row \($0)" }, "\(separator.debugDescription)")
            XCTAssertNotNil(Thumbnail.preview(data, kind: .text, scale: 2))
        }
        let wide = Data(String(repeating: "x", count: 5000).utf8)
        XCTAssertEqual(try XCTUnwrap(Thumbnail.firstLines(of: wide)), [String(repeating: "x", count: Thumbnail.columns)], "a line is cut to the card's columns")
    }

    func testTheColumnsAreWhatTheMonospaceFontFitsInTheInnerWidth() throws {
        let line = try XCTUnwrap(Thumbnail.firstLines(of: Data(String(repeating: "M", count: 200).utf8))?.first)
        XCTAssertEqual(line.count, Thumbnail.columns, "a line of 200 characters is cut to the columns")
        let font = NSFont.monospacedSystemFont(ofSize: 10, weight: .regular)
        let drawn = NSAttributedString(string: line, attributes: [.font: font]).size().width
        XCTAssertLessThanOrEqual(drawn, Thumbnail.pageWidth - 2 * 8, "the cut line fits the page inside its insets")
        let one = NSAttributedString(string: "M", attributes: [.font: font]).size().width
        XCTAssertGreaterThan(drawn + one, Thumbnail.pageWidth - 2 * 8, "and one more character would not")
    }

    func testTextThatDoesNotFitIsNotDrawnIntoTheBottomInset() async throws {
        // One line taller than the page, so that its glyphs run past the bottom of the text's rectangle.
        let text = NSAttributedString(string: "WWWW", attributes: [.font: NSFont.boldSystemFont(ofSize: 400)])
        let data = try text.data(from: NSRange(location: 0, length: text.length), documentAttributes: [.documentType: NSAttributedString.DocumentType.officeOpenXML])
        let image = try XCTUnwrap(Thumbnail.preview(data, kind: .docx, scale: 1)).image
        XCTAssertGreaterThan(image.height, 190, "the text is taller than the page")
        for y in (image.height - 8)..<image.height {
            for x in stride(from: 0, to: image.width, by: 3) {
                XCTAssertEqual(try pixel(image, x, y), [255, 255, 255], "bottom inset at \(x), \(y)")
            }
        }
    }

    func testTheTextPrefixIsCutAtAScalarBoundary() throws {
        let data = Data(String(repeating: "\u{00E9}", count: 5000).utf8) // two bytes each: 4096 falls between scalars of a long first line
        let line = try XCTUnwrap(Thumbnail.firstLines(of: data)?.first)
        XCTAssertFalse(line.contains("\u{FFFD}"))
        XCTAssertEqual(line.count, Thumbnail.columns)
    }

    func testBytesThatAreNoUtf8TextGiveNoPreview() {
        XCTAssertNil(Thumbnail.preview("caf\u{00E9}\n".data(using: .isoLatin1)!, kind: .text, scale: 2), "Latin-1")
        XCTAssertNil(Thumbnail.preview(Data("a\u{0}b\n".utf8), kind: .text, scale: 2), "a NUL")
        XCTAssertNil(Thumbnail.preview(Data(), kind: .text, scale: 2), "nothing")
        XCTAssertNil(Thumbnail.preview(Data(" \n\n".utf8), kind: .text, scale: 2), "blank")
        XCTAssertNotNil(Thumbnail.preview(Data("caf\u{00E9}\n".utf8), kind: .text, scale: 2))
    }

    func testAFileOver20MiBGivesNoPreview() {
        XCTAssertNil(Thumbnail.preview(Data(repeating: 0x61, count: (20 << 20) + 1), kind: .text, scale: 1))
        XCTAssertNotNil(Thumbnail.preview(Data(repeating: 0x61, count: 20 << 20), kind: .text, scale: 1))
    }

    // MARK: Word and OpenDocument

    func testADocumentWrittenByTheTextSystemGivesAPreviewOffTheMainThread() async throws {
        for (type, kind) in [(NSAttributedString.DocumentType.officeOpenXML, PreviewKind.docx), (.docFormat, .doc), (.openDocument, .odt)] {
            let data = try word(type)
            let made = await Task.detached { Thumbnail.preview(data, kind: kind, scale: 2) }.value
            let preview = try XCTUnwrap(made, "\(kind)")
            XCTAssertEqual(preview.image.width, Int(Thumbnail.pageWidth) * 2)
            XCTAssertTrue((1...400).contains(preview.image.height))
        }
    }

    func testHtmlBytesNamedAsAWordFileGiveNoPreviewAndNeverReachTheHtmlImporter() async throws {
        let html = Data("<html><body><b>hello</b> <img src=\"http://127.0.0.1:9/x.png\"></body></html>".utf8)
        for kind in [PreviewKind.docx, .doc, .odt] {
            // The HTML importer would give the text "hello"; a document type set to Word, OpenDocument gives an error for these bytes.
            let made = await Task.detached { Thumbnail.preview(html, kind: kind, scale: 2) }.value
            XCTAssertNil(made, "\(kind)")
        }
    }

    /// Every file that holds bytes under `folders`: what a preview could leave of a file it read is bytes. An entry another process removes while it is read
    /// is skipped, not an error, and folders and empty files are left out, as the empty `TemporaryDirectory.*/.keep-directory` an atomic write of another
    /// Swift process leaves in the user's temporary folder (the app's other suites run beside this one in `npm run check`).
    private func filesWithBytes(under folders: [String]) -> Set<String> {
        var paths: Set<String> = []
        for folder in folders {
            let keys: [URLResourceKey] = [.isRegularFileKey, .fileSizeKey]
            let entries = FileManager.default.enumerator(at: URL(fileURLWithPath: folder), includingPropertiesForKeys: keys, errorHandler: { _, _ in true })
            while let url = entries?.nextObject() as? URL {
                guard let values = try? url.resourceValues(forKeys: Set(keys)), values.isRegularFile == true, (values.fileSize ?? 0) > 0 else { continue }
                paths.insert(url.path)
            }
        }
        return paths
    }

    /// Of `paths`, the files that hold a preview's input: a whole sample (a copy of the file read, whatever its compression) or a sample's marker, as UTF-8 or
    /// as UTF-16 of either order (the text a Word or OpenDocument importer unpacks from a zip is no longer compressed). A file another process wrote in the same
    /// folder holds neither, so a preview is not blamed for it (`pairing.json.tmp` of the app's own suites, 2026-12-01). A file removed meanwhile is skipped.
    private func holding(_ paths: Set<String>, samples: [Data], markers: [String]) -> [String] {
        let needles = samples + markers.flatMap { marker in
            [Data(marker.utf8), Data(marker.utf16.flatMap { [UInt8($0 & 0xFF), UInt8($0 >> 8)] }), Data(marker.utf16.flatMap { [UInt8($0 >> 8), UInt8($0 & 0xFF)] })]
        }
        return paths.sorted().filter { path in
            guard let held = try? Data(contentsOf: URL(fileURLWithPath: path), options: .mappedIfSafe) else { return false }
            return needles.contains { held.range(of: $0) != nil }
        }
    }

    func testTheFilesOfAPreviewAreToldFromAnotherProcessesByTheirContent() throws {
        let folder = TestTemp.base.appending(path: "pardner-holding-\(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let sample = Data((0..<64).map { UInt8(($0 * 7 + 3) % 251) }), marker = UUID().uuidString
        func write(_ name: String, _ bytes: Data) -> String {
            let url = folder.appending(path: name)
            try? bytes.write(to: url)
            return url.path
        }
        let copy = write("copy", Data("head".utf8) + sample + Data("tail".utf8))
        let text = write("text", Data("before \(marker) after".utf8))
        let little = write("wide", Data("x \(marker)".utf16.flatMap { [UInt8($0 & 0xFF), UInt8($0 >> 8)] }))
        let bigEndian = write("big", Data("x \(marker)".utf16.flatMap { [UInt8($0 >> 8), UInt8($0 & 0xFF)] }))
        let foreign = write("pairing.json.tmp", Data((0..<256).map { _ in UInt8.random(in: 0...255) } + Array(sample.prefix(63))))
        XCTAssertEqual(holding([copy, text, little, bigEndian, foreign], samples: [sample], markers: [marker]), [bigEndian, copy, text, little].sorted())
        XCTAssertEqual(holding([foreign, folder.appending(path: "gone").path], samples: [sample], markers: [marker]), [])
    }

    /// Two places a preview could write: the user's temporary folder, read from the system (where Foundation's own calls look; they ignore `TMPDIR` on
    /// macOS), and `TMPDIR`, which code of its own reads, pointed for the test at a new empty folder of its own. The runner's `TMPDIR` is shared with
    /// every test of the run, the relay's journals included (seen on CI, 2026-11-30), so it is not the folder read. The user's temporary folder is every process's
    /// of the Mac: another process's file that appears in it while the previews run is not a preview's (`pairing.json.tmp`, 2026-12-01), so the files counted
    /// are the new ones that hold a sample's bytes or its marker, a unique string put into each sample's text. Apple's importers may write on their own, and
    /// what they write of a sample holds one of the two.
    func testNoPreviewWritesUnderTheTemporaryFolder() async throws {
        var buffer = [CChar](repeating: 0, count: Int(PATH_MAX))
        XCTAssertGreaterThan(confstr(_CS_DARWIN_USER_TEMP_DIR, &buffer, buffer.count), 0)
        let own = TestTemp.base.appending(path: "pardner-preview-\(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: own, withIntermediateDirectories: true)
        let runner = getenv("TMPDIR").map { String(cString: $0) }
        setenv("TMPDIR", own.path, 1)
        defer {
            if let runner { setenv("TMPDIR", runner, 1) } else { unsetenv("TMPDIR") }
            try? FileManager.default.removeItem(at: own)
        }
        let folders = [String(cString: buffer), own.path]
        let before = filesWithBytes(under: folders)
        let markers = (0..<5).map { _ in UUID().uuidString }
        let samples: [(Data, PreviewKind)] = [
            (pdf(title: markers[0]), .pdf), (Data("one\ntwo \(markers[1])".utf8), .text), (try word(.officeOpenXML, extra: markers[2]), .docx),
            (try word(.docFormat, extra: markers[3]), .doc), (try word(.openDocument, extra: markers[4]), .odt),
        ]
        for (data, kind) in samples {
            let made = await Task.detached { Thumbnail.preview(data, kind: kind, scale: 2) }.value
            XCTAssertNotNil(made, "\(kind)")
        }
        XCTAssertEqual(holding(filesWithBytes(under: folders).subtracting(before), samples: samples.map(\.0), markers: markers), [], "no file of a preview was written")
    }

    func testAnImageStillDrawsAsAnImageWhateverTheCardAsksFor() async throws {
        let png: Data = {
            let context = CGContext(data: nil, width: 8, height: 4, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
            let out = NSMutableData()
            let destination = CGImageDestinationCreateWithData(out, UTType.png.identifier as CFString, 1, nil)!
            CGImageDestinationAddImage(destination, context.makeImage()!, nil)
            precondition(CGImageDestinationFinalize(destination))
            return out as Data
        }()
        let o = opener(answer: .file(png))
        let made = await o.thumbnail(channel: channel, blob: Data(repeating: 3, count: 32), kind: .pdf)
        XCTAssertEqual([made?.image.width, made?.image.height], [8, 4], "ImageIO first, as for an image row")
    }
}
