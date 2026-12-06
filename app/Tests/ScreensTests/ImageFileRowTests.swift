// An image file row in the thread and a file's name and type (file-viewer design, 3.5 and 3.6; #162, #169): a file row whose bytes are an image is the image
// under a name line that folds it, a name that is no image's is the icon row with no fetch, a tool image is titled by its call's path, and the header names a
// file's type in words. Fixtures are synthetic.
@testable import Conversation
import DesignSystem
import Foundation
import ImageIO
import Observation
import ProtocolHost
@testable import Relay
@testable import Screens
import SwiftUI
import UniformTypeIdentifiers
import XCTest

/// The 64x32 PNG of `test/fixtures/sdk/read-image.jsonl` (113 bytes, synthetic).
private let flag = Data(base64Encoded: "iVBORw0KGgoAAAANSUhEUgAAAEAAAAAgCAIAAAAt/+nTAAAAOElEQVR4nO3PsQkAAAzDsPz/dHpFliLwbFCaTBvvu94DAAAAAAAAAAAAAAAAAAAAAAAAAAAAPAQcOkv4asq/aw0AAAAASUVORK5CYII=")!

/// A solid-colour PNG of `width` x `height`.
private func png(_ width: Int, _ height: Int) -> Data {
    let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
                            bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
    context.setFillColor(red: 0.8, green: 0.1, blue: 0.1, alpha: 1)
    context.fill(CGRect(x: 0, y: 0, width: width, height: height))
    let out = NSMutableData()
    let destination = CGImageDestinationCreateWithData(out, UTType.png.identifier as CFString, 1, nil)!
    CGImageDestinationAddImage(destination, context.makeImage()!, nil)
    precondition(CGImageDestinationFinalize(destination))
    return out as Data
}

/// The blobs the fetch stand-in was asked for.
private final class Asked: @unchecked Sendable {
    private let lock = NSLock()
    private var list: [Data] = []
    var blobs: [Data] { lock.lock(); defer { lock.unlock() }; return list }
    func add(_ blob: Data) { lock.lock(); list.append(blob); lock.unlock() }
}

/// The file a `CurrentRow` shows, which a test changes under the one row.
@MainActor @Observable
private final class Current {
    var file: FileInfo
    init(file: FileInfo) { self.file = file }
}

@MainActor
private struct CurrentRow: View {
    let current: Current
    let bot: Data
    let at: Date
    let place: FilePlace
    let opener: FileOpener

    var body: some View {
        ImageFileRow(title: current.file.name, file: current.file, bot: bot, at: at, place: place, opener: opener, blocks: OpenBlocks())
    }
}

@MainActor
final class ImageFileRowTests: XCTestCase {
    private let channel = Data(repeating: 0x3F, count: 32)
    private let person = Data(repeating: 0x11, count: 32)
    private let bot = Data(repeating: 0x22, count: 32)
    private let at = Date(timeIntervalSince1970: 1_700_000_000)
    private var windows: [NSWindow] = []

    override func tearDown() {
        windows.forEach { $0.close() }
        windows = []
    }

    private var place: FilePlace { FilePlace(channel: channel, thread: "t") }

    private func info(_ byte: UInt8, _ name: String, type: String = "application/octet-stream") -> FileInfo {
        FileInfo(blob: Data(repeating: byte, count: 32), size: 113, type: type, name: name)
    }

    private func opener(_ asked: Asked = Asked(), answer: FetchOutcome = .file(flag)) -> FileOpener {
        FileOpener(conversation: ConversationModel(), devices: DevicesModel(state: DevicesState()), send: { _, _ in .ended }, fetch: { _, blob in asked.add(blob); return answer })
    }

    private func host(_ view: some View, opener: FileOpener) -> NSHostingView<AnyView> {
        _ = NSApplication.shared
        PardnerFonts.register()
        let hosting = NSHostingView(rootView: AnyView(view.frame(width: 600, alignment: .topLeading).environment(\.colorScheme, .light).environment(opener)))
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 600, height: 600), styleMask: [.titled], backing: .buffered, defer: false)
        window.contentView = hosting
        window.isReleasedWhenClosed = false // ARC owns it
        window.orderFront(nil)
        windows.append(window)
        settle(hosting, 0.1)
        return hosting
    }

    private func settle(_ hosting: NSView, _ seconds: Double) {
        RunLoop.main.run(until: Date().addingTimeInterval(seconds))
        hosting.layoutSubtreeIfNeeded()
    }

    /// The window is as high as the row, so that the row's corner is the window's, where the clicks are.
    private func fit(_ hosting: NSView) {
        hosting.layoutSubtreeIfNeeded()
        hosting.window?.setContentSize(NSSize(width: 600, height: hosting.fittingSize.height))
        hosting.layoutSubtreeIfNeeded()
    }

    /// Waits until the row is `tall` (the image is drawn) or not; false when it never was.
    private func until(_ hosting: NSView, timeout: Double = 5, _ condition: (CGFloat) -> Bool) async throws -> Bool {
        let end = ContinuousClock.now + .seconds(timeout)
        while ContinuousClock.now < end {
            fit(hosting)
            if condition(hosting.fittingSize.height) { return true }
            try await Task.sleep(for: .milliseconds(10))
        }
        return condition(hosting.fittingSize.height)
    }

    /// A real click at `point` (y down) through the window's event path.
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

    /// Clicks over the name line's corner until `done`: the line's controls are found by where they are.
    private func clickNameLine(_ hosting: NSView, until done: () -> Bool) throws {
        for y in stride(from: CGFloat(2), to: 14, by: 4) {
            for x in stride(from: CGFloat(2), to: 60, by: 6) {
                try click(hosting, at: CGPoint(x: x, y: y))
                if done() { return }
            }
        }
    }

    /// Clicks over the 64 x 32 image, which stands under the name line.
    private func clickImage(_ hosting: NSView, until done: () -> Bool) throws {
        for y in stride(from: CGFloat(26), to: 48, by: 6) {
            for x in stride(from: CGFloat(6), to: 60, by: 8) {
                try click(hosting, at: CGPoint(x: x, y: y))
                if done() { return }
            }
        }
    }

    // MARK: which file row is the image

    func testTheFileRowOfAPngNamedPngDrawsTheImageUnderItsNameLine() async throws {
        let asked = Asked()
        let o = opener(asked)
        let file = info(7, "shot.png")
        let hosting = host(FileRow(title: "shot.png", file: file, bot: bot, at: at, place: place, opener: o), opener: o)
        let drawn = try await until(hosting) { (45..<100).contains($0) }
        XCTAssertTrue(drawn, "the 32 pt image stands under the name line")
        XCTAssertEqual(asked.blobs, [file.blob])
        try clickImage(hosting) { o.shown != nil }
        XCTAssertEqual(o.shown, ThumbnailRow.content(of: file, place: place, bot: bot, at: at), "a click on the image shows the viewer")
    }

    func testTheFileRowOfAFileNamedBinIsTheIconRowAtOnceWithNoFetch() async throws {
        let asked = Asked()
        let o = opener(asked)
        let hosting = host(FileRow(title: "shot.bin", file: info(7, "shot.bin"), bot: bot, at: at, place: place, opener: o), opener: o)
        _ = try await until(hosting, timeout: 0.5) { _ in false }
        XCTAssertLessThan(hosting.fittingSize.height, 30, "the icon row, no grey box")
        XCTAssertEqual(asked.blobs, [], "nothing is fetched for a name that is no image's")
    }

    func testABytesThatAreNoImageLeaveTheIconRow() async throws {
        let o = opener(answer: .file(Data("plain text".utf8)))
        let hosting = host(FileRow(title: "shot.png", file: info(7, "shot.png"), bot: bot, at: at, place: place, opener: o), opener: o)
        _ = try await until(hosting, timeout: 0.5) { _ in false }
        let settled = try await until(hosting) { $0 < 30 }
        XCTAssertTrue(settled, "the grey box becomes the icon row")
    }

    func testTheGreyBoxIsAsHighAsTheRowAtMostWhileTheBytesLoad() async throws {
        let o = FileOpener(conversation: ConversationModel(), devices: DevicesModel(state: DevicesState()), send: { _, _ in .ended }, fetch: { _, _ in
            try? await Task.sleep(for: .seconds(30))
            return .gone
        })
        let hosting = host(FileRow(title: "shot.png", file: info(7, "shot.png"), bot: bot, at: at, place: place, opener: o), opener: o)
        XCTAssertGreaterThanOrEqual(hosting.fittingSize.height, ImageFileRow.maxHeight)
    }

    func testTheImageKeepsItsRatioWithinTheWidthAndTheMostHeight() async throws {
        // The row is 600 points wide here: a wide image fills it and a tall one stops at the most height; the name line is about 21 points with its gap.
        for (width, height, expected) in [(3000, 600, 120.0), (400, 1500, ImageFileRow.maxHeight)] {
            let o = opener(answer: .file(png(width, height)))
            let hosting = host(FileRow(title: "big.png", file: info(7, "big.png"), bot: bot, at: at, place: place, opener: o), opener: o)
            _ = await o.thumbnail(channel: channel, blob: info(7, "big.png").blob) // the grey box is as high as the tallest image: wait for the image itself
            try await Task.sleep(for: .milliseconds(300))
            let drawn = try await until(hosting) { abs($0 - (expected + 21)) < 8 }
            XCTAssertTrue(drawn, "\(width) x \(height) is \(expected) points high, now \(hosting.fittingSize.height) with its name line")
            XCTAssertLessThanOrEqual(hosting.fittingSize.width, 600)
        }
    }

    // MARK: the fold

    func testTheNameLineFoldsTheImageAndTheFoldIsKeptForTheMessage() async throws {
        let o = opener()
        let file = info(7, "shot.png"), other = info(8, "other.png")
        let blocks = OpenBlocks()
        func row(_ file: FileInfo) -> some View { ImageFileRow(title: file.name, file: file, bot: bot, at: at, place: place, opener: o, blocks: blocks) }
        let first = host(row(file), opener: o)
        let open = try await until(first) { (45..<100).contains($0) }
        XCTAssertTrue(open, "every image is drawn open")
        try clickNameLine(first) { blocks.isOpen(LongBlock.key(of: file)) }
        let folded = try await until(first) { $0 < 30 }
        XCTAssertTrue(folded, "the image is folded away, the name line stays")
        XCTAssertNil(o.shown, "the fold is no click on the image")
        // The row scrolls away and comes back: a new view of the same message is folded, another message's is not.
        let back = host(row(file), opener: o)
        let stillFolded = try await until(back) { $0 < 30 }
        XCTAssertTrue(stillFolded)
        let neighbour = host(row(other), opener: o)
        let neighbourOpen = try await until(neighbour) { (45..<100).contains($0) }
        XCTAssertTrue(neighbourOpen)
        try clickNameLine(back) { !blocks.isOpen(LongBlock.key(of: file)) }
        let unfolded = try await until(back) { (45..<100).contains($0) }
        XCTAssertTrue(unfolded, "a second click opens it again")
        // A restart draws every image open: a new store holds no fold.
        let restarted = host(ImageFileRow(title: file.name, file: file, bot: bot, at: at, place: place, opener: o, blocks: OpenBlocks()), opener: o)
        let open2 = try await until(restarted) { (45..<100).contains($0) }
        XCTAssertTrue(open2)
    }

    func testAFoldedRowThatStartsToLoadIsTheNameLineAlone() async throws {
        let o = FileOpener(conversation: ConversationModel(), devices: DevicesModel(state: DevicesState()), send: { _, _ in .ended }, fetch: { _, _ in
            try? await Task.sleep(for: .seconds(30))
            return .gone
        })
        let file = info(7, "shot.png"), other = info(8, "other.png")
        let blocks = OpenBlocks()
        blocks.toggle(LongBlock.key(of: file))
        func row(_ file: FileInfo) -> some View { ImageFileRow(title: file.name, file: file, bot: bot, at: at, place: place, opener: o, blocks: blocks) }
        let folded = host(row(file), opener: o)
        XCTAssertLessThan(folded.fittingSize.height, 30, "a folded row loading is the name line's height")
        let open = host(row(other), opener: o)
        XCTAssertGreaterThanOrEqual(open.fittingSize.height, ImageFileRow.maxHeight, "an open row loading keeps its grey box")
    }

    func testARowReusedForAnotherFileDrawsItsGreyBoxWhileTheNewFetchRuns() async throws {
        let first = info(7, "first.png"), second = info(8, "second.png")
        let o = FileOpener(conversation: ConversationModel(), devices: DevicesModel(state: DevicesState()), send: { _, _ in .ended }, fetch: { [first] _, blob in
            if blob == first.blob { return .file(flag) }
            try? await Task.sleep(for: .seconds(30))
            return .gone
        })
        let current = Current(file: first)
        let hosting = host(CurrentRow(current: current, bot: bot, at: at, place: place, opener: o), opener: o)
        let drawn = try await until(hosting) { (45..<100).contains($0) }
        XCTAssertTrue(drawn, "the first file's image is drawn")
        current.file = second
        let waiting = try await until(hosting) { $0 >= ImageFileRow.maxHeight }
        XCTAssertTrue(waiting, "the second file shows its grey box, not the first file's image, until its bytes come")
    }

    func testALateImageOfTheOldFileIsNotDrawnUnderTheNewName() async throws {
        let first = info(7, "first.png"), second = info(8, "second.png")
        let big = png(400, 300)
        let o = FileOpener(conversation: ConversationModel(), devices: DevicesModel(state: DevicesState()), send: { _, _ in .ended }, fetch: { [first] _, blob in
            if blob == first.blob { try? await Task.sleep(for: .seconds(1)); return .file(big) }
            return .file(flag)
        })
        let current = Current(file: first)
        let hosting = host(CurrentRow(current: current, bot: bot, at: at, place: place, opener: o), opener: o)
        current.file = second
        let drawn = try await until(hosting) { (45..<100).contains($0) }
        XCTAssertTrue(drawn, "the second file's image is drawn")
        try await Task.sleep(for: .seconds(1.5))
        let stale = try await until(hosting, timeout: 0.5) { $0 >= 200 }
        XCTAssertFalse(stale, "the first file's late image is drawn under the second file's name, height \(hosting.fittingSize.height)")
    }

    // MARK: the owner's own attachment

    func testTheOwnersImageAttachmentIsDrawnWithTheSameView() async throws {
        let o = opener()
        let picture = info(9, "shot.png", type: "image/png")
        // The shared store is the app's: its cleanup stands before anything that can throw.
        defer { if OpenBlocks.shared.isOpen(LongBlock.key(of: picture)) { OpenBlocks.shared.toggle(LongBlock.key(of: picture)) } }
        let hosting = host(MessageFiles(files: [picture], bot: person, at: at, place: place, opener: o), opener: o)
        // The 160 pt thumbnail of today is the image's own 32 pt; the name line makes the row taller than that.
        let drawn = try await until(hosting) { (45..<100).contains($0) }
        XCTAssertTrue(drawn)
        try clickNameLine(hosting) { OpenBlocks.shared.isOpen(LongBlock.key(of: picture)) }
        XCTAssertTrue(OpenBlocks.shared.isOpen(LongBlock.key(of: picture)), "its name line folds it")
    }

    // MARK: a tool image's title

    private func line(_ path: String?) throws -> WorkLine {
        var task: [String: Any] = ["title": "Read(notes)", "status": "complete"]
        if let path { task["path"] = path }
        return WorkLine(ref: MessageRef(device: bot, name: Data(repeating: 5, count: 16)), position: 5, time: at, prompt: nil, fields: try XCTUnwrap(LineFields(task)))
    }

    func testAReadImageIsTitledWithItsPathsLastPart() throws {
        let image = info(1, "image-1.png", type: "image/png")
        let titled = ThumbnailRow.titled([image], of: try line("/work/assets/Logo.PNG"))
        XCTAssertEqual(titled.map(\.name), ["Logo.PNG"])
        XCTAssertEqual(titled.map(\.blob), [image.blob], "the blob and the rest are the file's")
    }

    func testATitleNeedsOneImageAndAPathEndingInAnImageType() throws {
        let one = info(1, "image-1.png", type: "image/png"), two = info(2, "image-2.png", type: "image/png")
        XCTAssertEqual(ThumbnailRow.titled([one], of: try line("/work/analysis.ipynb")).map(\.name), ["image-1.png"], "a notebook's image")
        XCTAssertEqual(ThumbnailRow.titled([one], of: try line(nil)).map(\.name), ["image-1.png"], "a screenshot has no path")
        XCTAssertEqual(ThumbnailRow.titled([one, two], of: try line("/work/a.png")).map(\.name), ["image-1.png", "image-2.png"], "several images")
        XCTAssertEqual(ThumbnailRow.titled([one], of: try line("/work/")).map(\.name), ["image-1.png"], "a folder has no last part to name an image by")
        XCTAssertEqual(ThumbnailRow.titled([one], of: try line("/work/report\u{202E}gnp.exe.png")).map(\.name), ["image-1.png"], "a direction override in the name")
        XCTAssertEqual(ThumbnailRow.titled([one], of: try line("/work/re\u{200B}port.png")).map(\.name), ["image-1.png"], "a zero width space in the name")
    }

    func testTheSequenceCarriesTheTitleTheClickOpens() throws {
        var model = ReadingModel()
        model.setOwnDevices([person])
        let root = MessageRef(device: person, name: Data(repeating: 1, count: 16))
        func put(_ kind: Int, _ sender: Data, _ body: [String: Any], at n: Int, to: Data? = nil, re: MessageRef? = nil, files: [FileInfo] = [], name: UInt8? = nil) {
            model.take(view: .object([
                "do": .string("message"), "position": .number(Double(n)), "channel": .bytes(channel), "sender": .bytes(sender), "name": .bytes(Data(repeating: name ?? UInt8(n), count: 16)),
                "epoch": .bytes(Data(repeating: 9, count: 32)), "time": .number((1_700_000_000 + Double(n)) * 1000), "kind": .number(Double(kind)),
                "to": to.map { .bytes($0) } ?? .null, "blobs": .array([]), "again": .bool(false),
                "files": .array(files.map { .object(["blob": .bytes($0.blob), "size": .number(Double($0.size)), "type": .string($0.type), "name": .string($0.name)]) }),
                "re": re.map { .object(["device": .bytes($0.device), "name": .bytes($0.name)]) } ?? .null,
                "thread": headerThread(body), "text": .string(String(decoding: try! JSONSerialization.data(withJSONObject: body), as: UTF8.self)),
            ]))
        }
        let image = info(0x12, "image-1.png", type: "image/png")
        put(2, person, ["text": "go"], at: 1, to: bot, name: 1)
        put(3, bot, [:], at: 2, re: root)
        put(1, bot, ["say": "task", "task": ["title": "Read(shot.png)", "status": "complete", "path": "/work/shot.png"], "thread": root.hex], at: 4, re: root)
        put(1, bot, ["say": "image", "line": Data(repeating: 4, count: 16).hexString, "thread": root.hex], at: 5, files: [image])
        let o = FileOpener(conversation: ConversationModel(reading: model), devices: DevicesModel(state: DevicesState()), send: { _, _ in .ended }, fetch: { _, _ in .gone })
        let sequence = o.sequence(of: FileWindowContent(channel: channel, thread: root.hex, bot: bot, source: .sent(blob: image.blob, name: "shot.png", size: 113, type: "image/png", at: at)))
        guard case .sent(_, let name, _, _, _)? = sequence.first?.source else { return XCTFail("the call's image is in the sequence") }
        XCTAssertEqual(name, "shot.png", "an arrow onto the image opens the content a click on it opens")
    }

    /// The names of the files the viewer's arrows pass in the thread of an owner's prompt whose body holds `files` in blob order and whose content is `content`.
    private func arrowOrder(_ content: [String: Any], files: [FileInfo]) throws -> [String] {
        var model = ReadingModel()
        model.setOwnDevices([person])
        let root = MessageRef(device: person, name: Data(repeating: 1, count: 16))
        model.take(view: .object([
            "do": .string("message"), "position": .number(1), "channel": .bytes(channel), "sender": .bytes(person), "name": .bytes(Data(repeating: 1, count: 16)),
            "epoch": .bytes(Data(repeating: 9, count: 32)), "time": .number(1_700_000_001_000), "kind": .number(2), "to": .bytes(bot), "blobs": .array([]), "again": .bool(false),
            "files": .array(files.map { .object(["blob": .bytes($0.blob), "size": .number(Double($0.size)), "type": .string($0.type), "name": .string($0.name)]) }),
            "re": .null, "thread": .null, "text": .string(String(decoding: try JSONSerialization.data(withJSONObject: content), as: UTF8.self)),
        ]))
        let o = FileOpener(conversation: ConversationModel(reading: model), devices: DevicesModel(state: DevicesState()), send: { _, _ in .ended }, fetch: { _, _ in .gone })
        let first = try XCTUnwrap(files.first)
        let sequence = o.sequence(of: FileWindowContent(channel: channel, thread: root.hex, bot: person, source: .sent(blob: first.blob, name: first.name, size: first.size, type: first.type, at: at)))
        return sequence.compactMap { if case .sent(_, let name, _, _, _) = $0.source { name } else { nil } }
    }

    func testTheViewersArrowsFollowTheOrderOfTheMarkersOfAnOwnersPrompt() throws {
        // Images in place design, 4.4 (D7): the body holds the files by blob id, which the markers' order replaces for the arrows as it does for the thread.
        let files = [info(0x31, "b.png", type: "image/png"), info(0x32, "a.png", type: "image/png"), info(0x33, "notes.txt", type: "text/plain")]
        let hash = String(repeating: "a", count: 64)
        let entries: [[String: Any]] = [["at": 9, "sha256": hash, "name": "a.png"], ["at": 18, "sha256": hash, "name": "b.png"]]
        XCTAssertEqual(try arrowOrder(["text": "[Image 1][Image 2]", "images": entries], files: files), ["a.png", "b.png", "notes.txt"])
        // Any malformed entry (here an offset past the text) leaves the order the body has, said nowhere.
        let bad: [[String: Any]] = [["at": 9, "sha256": hash, "name": "a.png"], ["at": 40, "sha256": hash, "name": "b.png"]]
        XCTAssertEqual(try arrowOrder(["text": "[Image 1][Image 2]", "images": bad], files: files), ["b.png", "a.png", "notes.txt"])
        XCTAssertEqual(try arrowOrder(["text": "[Image 1][Image 2]"], files: files), ["b.png", "a.png", "notes.txt"], "an older app's prompt")
    }

    // MARK: a file's type in words

    func testAnOctetStreamFileIsNamedByItsNamesExtensionAndATypedFileByItsType() {
        XCTAssertEqual(FileKind.words(name: "report.docx", type: "application/octet-stream"), UTType(filenameExtension: "docx")?.localizedDescription)
        XCTAssertEqual(FileKind.words(name: "shot.png", type: "application/octet-stream"), UTType.png.localizedDescription)
        XCTAssertEqual(FileKind.words(name: "whatever", type: "application/pdf"), UTType.pdf.localizedDescription)
        XCTAssertNotEqual(FileKind.words(name: "report.docx", type: "application/octet-stream"), "application/octet-stream")
    }

    func testATypeNoTableKnowsIsShownAsSent() {
        XCTAssertEqual(FileKind.words(name: "noextension", type: "application/octet-stream"), "application/octet-stream")
        XCTAssertEqual(FileKind.words(name: "a.zzzzunknown", type: "application/octet-stream"), "application/octet-stream")
        XCTAssertEqual(FileKind.words(name: "a.bin", type: "application/x-no-such-type"), "application/x-no-such-type")
    }
}
