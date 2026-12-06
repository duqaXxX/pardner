// How a file's bytes are drawn and what the viewer keeps of them (file-viewer design, 3.1 to 3.3): the row each kind of bytes goes to, the temporary
// file Quick Look draws and every way it goes, and Save. Fixtures are synthetic images encoded by ImageIO (WebP has no encoder: a 1x1 file as a real
// encoder writes it).
import AppKit
import SwiftUI
@testable import Conversation
import CoreServices
import DesignSystem
import Foundation
import ProtocolHost
@testable import Relay
@testable import Screens
import UniformTypeIdentifiers
import XCTest

private let webp = Data(base64Encoded: "UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==")!

/// A solid-colour image of `width` x `height` written as `type`, with `frames` frames.
private func encoded(_ width: Int, _ height: Int, as type: UTType, frames: Int = 1) -> Data {
    let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
                            bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
    let out = NSMutableData()
    let destination = CGImageDestinationCreateWithData(out, type.identifier as CFString, frames, nil)!
    for frame in 0..<frames {
        context.setFillColor(red: 0.8, green: CGFloat(frame) * 0.5, blue: 0.1, alpha: 1)
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        CGImageDestinationAddImage(destination, context.makeImage()!, nil)
    }
    precondition(CGImageDestinationFinalize(destination))
    return out as Data
}

private let zip = Data([0x50, 0x4B, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x08, 0x00])
private let random = Data([0x9F, 0x00, 0xC3, 0x28, 0xFF, 0x7A, 0x00, 0x00, 0xE2, 0x82])

@MainActor
final class FileViewerTests: XCTestCase {
    private static func id(_ byte: UInt8) -> Data { Data(repeating: byte, count: 32) }
    private let channel = id(0x3F), app = id(1), mini = id(2)
    private var scratch = URL(fileURLWithPath: "/")
    private var root: URL { ViewerFile.root(bundleID: "io.test.app", in: scratch) }

    override func setUp() {
        scratch = TestTemp.base.appending(path: "pardner-viewer-\(UUID().uuidString)", directoryHint: .isDirectory)
        try? FileManager.default.createDirectory(at: scratch, withIntermediateDirectories: true)
    }

    override func tearDown() { try? FileManager.default.removeItem(at: scratch) }

    private func content(_ name: String, _ data: Data) -> FileContent { FileContent(name: name, data: data, viewer: root) }

    private func quickLookURL(_ content: FileContent) -> URL? {
        if case .quickLook(let file) = content { file.url } else { nil }
    }

    private var entries: [String] { (try? FileManager.default.contentsOfDirectory(atPath: root.path)) ?? [] }

    private func mode(_ url: URL) throws -> Int { try XCTUnwrap(FileManager.default.attributesOfItem(atPath: url.path)[.posixPermissions] as? Int) }

    // MARK: which view draws a file

    func testEachKindOfBytesGoesToItsRow() throws {
        guard case .image(let png) = content("a.png", encoded(8, 4, as: .png)) else { return XCTFail("png") }
        XCTAssertEqual(png.size, NSSize(width: 8, height: 4))
        guard case .image(let gif) = content("a.gif", encoded(8, 4, as: .gif, frames: 2)) else { return XCTFail("gif") }
        XCTAssertEqual((gif.representations.first as? NSBitmapImageRep)?.value(forProperty: .frameCount) as? Int, 2, "the frames are kept")
        guard case .image = content("a.webp", webp) else { return XCTFail("webp") }
        guard case .image = content("notes.txt", encoded(8, 4, as: .jpeg)) else { return XCTFail("a JPEG named .txt: the bytes decide") }
        XCTAssertEqual(entries, [], "an image writes no file")
        XCTAssertEqual(content("config.yaml", Data("key: value\n".utf8)), .text("key: value\n"))
        XCTAssertEqual(content("page.html", Data("<p>hi</p>".utf8)), .text("<p>hi</p>"), "UTF-8 HTML is drawn as its source")
        XCTAssertEqual(content("README.md", Data("# hi".utf8)), .markdown("# hi"))
        XCTAssertEqual(content("page.html", Data([0xFF, 0xFE]) + Data("<p>hi</p>".utf16.flatMap { [UInt8($0 & 0xFF), UInt8($0 >> 8)] })), .other, "UTF-16 HTML: the name card")
        XCTAssertEqual(content("site.webarchive", random), .other)
        XCTAssertEqual(content("pic.svg", random), .other)
        XCTAssertEqual(entries, [], "none of these writes a file")
        XCTAssertNotNil(quickLookURL(content("a.zip", zip)), "a zip: Quick Look")
        XCTAssertNotNil(quickLookURL(content("data.bin", random)), "random bytes: Quick Look")
        XCTAssertEqual(entries.count, 0, "each value above was dropped, and its folder with it")
    }

    func testAWebTypeThatIsNotUTF8GivesTheNameCardWhateverWayItsNameIsWritten() {
        let utf16 = Data([0xFF, 0xFE]) + Data("<p>hi</p>".utf16.flatMap { [UInt8($0 & 0xFF), UInt8($0 >> 8)] })
        for name in ["page.html/.", "a/page.svg/.", "x.webarchive/.", "page.xhtml", "page.xht", "page.html/./."] {
            XCTAssertEqual(content(name, utf16), .other, name)
        }
        XCTAssertEqual(entries, [], "none of these writes a file")
    }

    func testAnImageIsDecodedToAtMost4096PixelsASideAndASmallOneIsNotEnlarged() throws {
        guard case .image(let wide) = content("wide.png", encoded(5000, 10, as: .png)) else { return XCTFail("png") }
        XCTAssertEqual(wide.size.width, 4096)
        guard case .image(let small) = content("small.png", encoded(2, 2, as: .png)) else { return XCTFail("small") }
        XCTAssertEqual(small.size, NSSize(width: 2, height: 2))
        guard case .image(let still) = content("wide.gif", encoded(5000, 10, as: .gif, frames: 2)) else { return XCTFail("gif") }
        XCTAssertEqual(still.size.width, 4096, "a GIF over the bound is drawn as its first frame, decoded down")
        XCTAssertNotNil(quickLookURL(content("broken.png", Data(encoded(8, 4, as: .png).prefix(20)))), "a PNG that does not decode goes on to Quick Look")
    }

    func testAFileOverMarkdownsBoundIsText() {
        let long = String(repeating: "a ", count: CodeSpans.most)
        XCTAssertEqual(content("long.md", Data(long.utf8)), .text(long))
    }

    func testTheImageViewFitsALargeImageAndMagnifiesBetweenTenthAndEightTimes() throws {
        guard case .image(let big) = content("big.png", encoded(1000, 500, as: .png)), case .image(let small) = content("small.png", encoded(50, 50, as: .png)) else { return XCTFail("png") }
        func scroll(_ image: NSImage) throws -> NSScrollView {
            let host = NSHostingView(rootView: ImageFileView(image: image, magnification: .constant(1)))
            let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 400, height: 300), styleMask: [.titled], backing: .buffered, defer: false)
            window.contentView = host
            host.layoutSubtreeIfNeeded()
            func find(_ view: NSView) -> NSScrollView? { (view as? NSScrollView) ?? view.subviews.lazy.compactMap(find).first }
            let found = try XCTUnwrap(find(host))
            found.layoutSubtreeIfNeeded()
            return found
        }
        let large = try scroll(big)
        XCTAssertEqual(large.magnification, 0.4, accuracy: 0.01, "fitted to the view")
        XCTAssertEqual([large.minMagnification, large.maxMagnification], [0.1, 8])
        XCTAssertTrue(large.allowsMagnification)
        XCTAssertEqual(try scroll(small).magnification, 1, "a small image is not enlarged")
    }

    /// The image viewer hosted in a real window of the size of the maintainer's screenshot, with the system's bars set to show always: the setting that took room
    /// beside a fitted image.
    private func hostedImage(_ width: Int, _ height: Int, magnification: Binding<CGFloat> = .constant(1)) throws -> (window: NSWindow, scroll: ImageFileView.Scroll) {
        guard case .image(let image) = content("photo.png", encoded(width, height, as: .png)) else { throw XCTSkip("the fixture is no image") }
        let host = BarHost.host(ImageFileView(image: image, magnification: magnification), size: NSSize(width: 677, height: 391))
        let window = try XCTUnwrap(host.window)
        addTeardownBlock { window.contentView = nil; window.close() }
        let scroll = try XCTUnwrap(ScrollHost.scrollView(in: host) as? ImageFileView.Scroll)
        scroll.scrollerStyle = .legacy
        scroll.tile()
        scroll.layoutSubtreeIfNeeded()
        return (window, scroll)
    }

    /// How far the image's top is above the view's: 0 when the view shows the top of the document (a non-flipped one, an image's).
    private func fromTop(_ scroll: NSScrollView) -> CGFloat {
        (scroll.documentView?.frame.maxY ?? 0) - scroll.documentVisibleRect.maxY
    }

    func testAFittedImageShowsNoBarOfTheAppsAndLosesNoRoomToASystemBar() throws {
        // the maintainer's screenshot of 2026-11-30: with the scroll bars set to show always, a 1600 by 900 image fitted to the view had a horizontal scroll bar.
        let (_, scroll) = try hostedImage(1600, 900)
        XCTAssertFalse(scroll.hasVerticalScroller || scroll.hasHorizontalScroller, "the system's scrollers are off")
        XCTAssertEqual(scroll.contentView.frame.size, scroll.bounds.size, "no system bar takes room beside the fitted image")
        XCTAssertEqual(scroll.magnification, 0.423, accuracy: 0.01, "fitted to the view")
        for axis in [Axis.vertical, .horizontal] {
            let bar = try XCTUnwrap(BarHost.bar(axis, in: scroll), "the app's \(axis) bar is in the view")
            XCTAssertLessThanOrEqual(bar.geometry.content, bar.geometry.container + 1, "the fitted image has nothing to scroll along \(axis)")
            bar.scrolled()
            XCTAssertFalse(bar.isShown, "no bar shows over a fitted image, even while the view scrolls")
        }
    }

    /// Fitted, the clip view's size in the document's coordinates is the image's less a floating-point remainder for many sizes (1600 by 900 in a 640 by 480 view:
    /// 1599.9999999999998), which is no travel: no bar may show there, whatever the image and the view.
    func testNoFittedImageShowsABarWhateverItsSizeAndTheViews() throws {
        let views = [NSSize(width: 677, height: 391), NSSize(width: 640, height: 480), NSSize(width: 801, height: 533), NSSize(width: 1013, height: 719), NSSize(width: 523, height: 611)]
        let images = [(1600, 900), (3000, 2000), (4032, 3024), (1234, 777), (999, 2001), (2560, 1440), (1366, 768), (777, 1999), (3333, 1111), (1921, 1081)]
        var shown = [String]()
        for size in views {
            for (width, height) in images {
                guard case .image(let image) = content("photo.png", encoded(width, height, as: .png)) else { throw XCTSkip("the fixture is no image") }
                let host = BarHost.host(ImageFileView(image: image, magnification: .constant(1)), size: size)
                let window = try XCTUnwrap(host.window)
                defer { window.contentView = nil; window.close() }
                let scroll = try XCTUnwrap(ScrollHost.scrollView(in: host) as? ImageFileView.Scroll)
                scroll.layoutSubtreeIfNeeded()
                XCTAssertTrue(scroll.fitted, "\(width) by \(height) is fitted to \(size)")
                for bar in BarHost.bars(in: scroll) {
                    bar.scrolled()
                    if bar.isShown { shown.append("\(width)x\(height) in \(Int(size.width))x\(Int(size.height)) \(bar.axis): content \(bar.geometry.content), container \(bar.geometry.container)") }
                }
            }
        }
        XCTAssertEqual(shown, [], "no bar over a fitted image")
    }

    func testAMagnifiedImageShowsTheAppsBarsAndAKnobDragMovesIt() throws {
        let (window, scroll) = try hostedImage(1600, 900)
        scroll.magnification = 2
        let vertical = try XCTUnwrap(BarHost.showBar(.vertical, in: scroll))
        let horizontal = try XCTUnwrap(BarHost.showBar(.horizontal, in: scroll))
        XCTAssertEqual(vertical.geometry.container, scroll.contentView.bounds.height, accuracy: 1, "the bar's lengths are the document's, as the clip view shows it")
        XCTAssertEqual(vertical.geometry.content, 900, accuracy: 1)
        XCTAssertEqual(horizontal.geometry.content, 1600, accuracy: 1)
        XCTAssertEqual(scroll.contentView.frame.size, scroll.bounds.size, "the bars sit over the image and take no room")
        let barIndex = try XCTUnwrap(scroll.subviews.firstIndex(of: vertical)), clipIndex = try XCTUnwrap(scroll.subviews.firstIndex(of: scroll.contentView))
        XCTAssertGreaterThan(barIndex, clipIndex, "the bar is drawn above the centring clip view that replaced the first one")
        let top = fromTop(scroll), left = scroll.documentVisibleRect.minX
        let middle = BarHost.knobMiddle(of: vertical)
        BarHost.drag(from: BarHost.place(in: vertical, along: middle), through: [BarHost.place(in: vertical, along: middle + 40)], in: window)
        BarHost.wait("the image to follow the vertical knob", until: { self.fromTop(scroll) > top + 50 })
        XCTAssertEqual(scroll.documentVisibleRect.minX, left, accuracy: 1, "the other axis stays")
        let sideways = BarHost.knobMiddle(of: horizontal)
        BarHost.drag(from: BarHost.place(in: horizontal, along: sideways), through: [BarHost.place(in: horizontal, along: sideways + 40)], in: window)
        BarHost.wait("the image to follow the horizontal knob", until: { scroll.documentVisibleRect.minX > left + 50 })
    }

    func testTheWheelStillScrollsAMagnifiedImageAndTheKnobFollowsIt() throws {
        let (window, scroll) = try hostedImage(1600, 900)
        scroll.magnification = 2
        let bar = try XCTUnwrap(BarHost.showBar(.vertical, in: scroll))
        let before = fromTop(scroll)
        BarHost.wheel(at: scroll.convert(NSPoint(x: scroll.bounds.midX, y: scroll.bounds.midY), to: nil), dy: -120, in: window)
        BarHost.wait("the wheel to move the image", until: { abs(self.fromTop(scroll) - before) > 20 })
        BarHost.wait("the knob to follow", until: { abs(bar.geometry.offset - self.fromTop(scroll)) < 1 })
    }

    func testAPinchThatEndsTellsTheMagnificationAndTheFitIsToldToo() throws {
        final class Told { var values = [CGFloat]() }
        let told = Told()
        let (_, scroll) = try hostedImage(1600, 900, magnification: Binding(get: { told.values.last ?? 1 }, set: { told.values.append($0) }))
        BarHost.wait("the fit to be told", until: { !told.values.isEmpty })
        XCTAssertEqual(try XCTUnwrap(told.values.last), 0.423, accuracy: 0.01, "the fit")
        scroll.magnification = 3
        NotificationCenter.default.post(name: NSScrollView.didEndLiveMagnifyNotification, object: scroll)
        BarHost.wait("the pinch to be told", until: { abs((told.values.last ?? 0) - 3) < 0.01 })
        let bar = try XCTUnwrap(BarHost.showBar(.vertical, in: scroll))
        XCTAssertEqual(bar.geometry.container, 391 / 3, accuracy: 2, "the bar follows the magnification the pinch gave")
    }

    func testThePlainTextViewerScrollsWithTheAppsBarAndKeepsItsTextViewsProperties() throws {
        let text = (0..<400).map { "line \($0)" }.joined(separator: "\n")
        let scroll = MonospaceTextView.scroll(text)
        scroll.frame = NSRect(x: 0, y: 0, width: 400, height: 300)
        scroll.layoutSubtreeIfNeeded()
        XCTAssertFalse(scroll.hasVerticalScroller || scroll.hasHorizontalScroller, "the system's scrollers are off")
        let bar = try XCTUnwrap(BarHost.bar(.vertical, in: scroll), "the app's bar is in the view")
        XCTAssertNil(BarHost.bar(.horizontal, in: scroll), "the text wraps: no sideways bar")
        let view = try XCTUnwrap(scroll.documentView as? NSTextView)
        XCTAssertEqual(view.string, text)
        XCTAssertFalse(view.isEditable)
        XCTAssertTrue(view.isSelectable)
        XCTAssertFalse(view.drawsBackground || scroll.drawsBackground)
        XCTAssertEqual(view.textContainerInset, NSSize(width: PardnerMetrics.gap * 1.5, height: PardnerMetrics.gap))
        XCTAssertEqual(scroll.contentView.frame.width, scroll.frame.width, "no scroller takes room")
        XCTAssertGreaterThan(view.frame.height, 300, "the text view grows with its text")
        XCTAssertEqual(view.frame.width, scroll.contentSize.width, accuracy: 1, "and follows the view's width")
        XCTAssertGreaterThan(bar.geometry.content, bar.geometry.container, "the bar has a travel")
        // Plain text, as `scrollableTextView()` gave: a copy carries the characters and no RTF with the app's font and resolved colour (a paste into Mail in Dark mode).
        XCTAssertFalse(view.isRichText)
        XCTAssertFalse(view.usesRuler)
        view.setSelectedRange(NSRange(location: 0, length: 11))
        let board = NSPasteboard(name: NSPasteboard.Name("pardner-test-\(UUID().uuidString)"))
        defer { board.releaseGlobally() }
        board.clearContents()
        XCTAssertTrue(view.writeSelection(to: board, types: view.writablePasteboardTypes))
        XCTAssertEqual(board.string(forType: .string), "line 0\nline")
        XCTAssertNil(board.data(forType: .rtf), "a copy writes no RTF: \(board.types?.map(\.rawValue) ?? [])")
    }

    func testTheImageViewFitsOnlyOnceItsHeightAndTheImagesSizeAreKnown() {
        let scroll = ImageFileView.Scroll()
        scroll.frame = NSRect(x: 0, y: 0, width: 400, height: 0)
        scroll.documentView = NSImageView(frame: NSRect(x: 0, y: 0, width: 1000, height: 500))
        scroll.layoutSubtreeIfNeeded()
        scroll.layout()
        XCTAssertFalse(scroll.fitted, "a layout with no height fits nothing")
        scroll.frame = NSRect(x: 0, y: 0, width: 400, height: 300)
        scroll.layout()
        XCTAssertTrue(scroll.fitted)
        XCTAssertEqual(scroll.magnification, 0.4, accuracy: 0.01)
    }

    // MARK: the temporary file

    func testTheTemporaryFileIs0600InAFolderOfItsOwnIn0700FoldersNamedByTheBundleID() throws {
        let value = content("report.zip", zip)
        let url = try XCTUnwrap(quickLookURL(value))
        XCTAssertEqual(root.lastPathComponent, "io.test.app-viewer")
        XCTAssertEqual(try Data(contentsOf: url), zip)
        XCTAssertEqual(url.lastPathComponent, "report.zip")
        XCTAssertEqual(try mode(url), 0o600)
        let folder = url.deletingLastPathComponent()
        XCTAssertEqual(try mode(folder), 0o700)
        XCTAssertEqual(try mode(root), 0o700)
        XCTAssertNotNil(folder.lastPathComponent.range(of: "^[0-9a-f]{32}$", options: .regularExpression), "16 random bytes in hex")
        XCTAssertEqual(folder.deletingLastPathComponent().standardizedFileURL, root.standardizedFileURL)
        XCTAssertEqual(ViewerFile.root().lastPathComponent, "\(Bundle.main.bundleIdentifier ?? "pardner")-viewer")
        XCTAssertNotEqual(quickLookURL(content("report.zip", zip)), url, "two files of one name do not share a folder")
    }

    func testANameIsCutToItsLastPartAnd255BytesKeepingItsExtension() {
        XCTAssertEqual(ViewerFile.fileName("../../etc/passwd"), "passwd")
        XCTAssertEqual(ViewerFile.fileName("dir/"), "dir")
        for bad in ["", ".", "..", "a/..", "/"] { XCTAssertEqual(ViewerFile.fileName(bad), "file", bad) }
        let long = ViewerFile.fileName(String(repeating: "\u{00E9}", count: 200) + ".pdf")
        XCTAssertEqual(long.utf8.count, 254, "a character is never cut through")
        XCTAssertTrue(long.hasSuffix(".pdf"))
        XCTAssertEqual(ViewerFile.fileName(String(repeating: "a", count: 300)).utf8.count, 255)
        XCTAssertEqual(ViewerFile.fileName(String(repeating: "a", count: 300) + "." + String(repeating: "b", count: 260)).utf8.count, 255, "an extension too long to keep is cut with the name")
    }

    func testAFailedWriteGivesTheNameCard() async throws {
        let blocker = scratch.appending(path: "a-file")
        try Data().write(to: blocker)
        XCTAssertEqual(FileContent(name: "data.bin", data: random, viewer: blocker.appending(path: "viewer")), .other)
        let o = opener(fetch: { _, _ in .file(random) })
        o.viewerRoot = blocker.appending(path: "viewer")
        let row = sentRow("data.bin")
        await o.open(row).value
        await o.fetchWanted(row)
        XCTAssertEqual(drawn(o, row), .other, "the window shows the name card with Save, not an error")
        XCTAssertEqual(o.bytes(of: row), random, "Save still has the bytes")
    }

    func testTheLaunchSweepRemovesTheWholeFolder() throws {
        let value = content("a.zip", zip)
        XCTAssertNotNil(quickLookURL(value))
        ViewerFile.sweep(root)
        XCTAssertFalse(FileManager.default.fileExists(atPath: root.path))
        let real = try XCTUnwrap(ViewerFile.make(name: "a.zip", data: zip, in: ViewerFile.root()))
        FileOpener.sweepViewerFiles()
        XCTAssertFalse(FileManager.default.fileExists(atPath: real.url.path), "the app's own folder")
    }

    // MARK: the file's life in the opener

    private func devices() -> DevicesModel {
        var s = DevicesState()
        func row(_ b: UInt8, _ kind: DeviceKind) -> DeviceRow {
            DeviceRow(id: Self.id(b), kind: kind, label: nil, shortForm: "", adder: .none, position: Int(b), active: true, isThisMac: kind == .app, seenAt: nil,
                      onlyHolderEpochs: 0, addedWhileRemoving: false)
        }
        s.rows = [row(1, .app), row(2, .bot)]
        return DevicesModel(state: s)
    }

    private func opener(reading: ReadingModel = ReadingModel(), fetch: @escaping @Sendable (Data, Data) async -> FetchOutcome) -> FileOpener {
        let o = FileOpener(conversation: ConversationModel(reading: reading), devices: devices(), send: { _, _ in .queued(name: Data(repeating: 3, count: 16)) }, fetch: fetch)
        o.viewerRoot = root
        return o
    }

    private func sentRow(_ name: String) -> FileWindowContent {
        FileWindowContent(channel: channel, thread: "t", bot: mini, source: .sent(blob: Self.id(7), name: name, size: 10, type: "application/octet-stream", at: Date(timeIntervalSince1970: 1_700_000_000)))
    }

    private func drawn(_ o: FileOpener, _ row: FileWindowContent) -> FileContent? {
        guard case .file(let shown) = o.state(of: row) else { return nil }
        return shown.content
    }

    /// The temporary file of the content now drawn, as a URL only: holding the value would keep the file alive.
    private func fileURL(_ o: FileOpener, _ row: FileWindowContent) -> URL? { drawn(o, row).flatMap(quickLookURL) }

    private func exists(_ url: URL?) -> Bool { url.map { FileManager.default.fileExists(atPath: $0.deletingLastPathComponent().path) } ?? false }

    func testTheFileIsGoneAfterClose() async throws {
        let o = opener(fetch: { _, _ in .file(zip) })
        let row = sentRow("a.zip")
        await o.open(row).value
        await o.fetchWanted(row)
        let url = try XCTUnwrap(fileURL(o, row))
        XCTAssertTrue(exists(url))
        XCTAssertEqual(o.bytes(of: row), zip, "Save writes these")
        o.overlayAppeared(row)
        o.overlayGone(row)
        XCTAssertFalse(exists(url))
        XCTAssertNil(o.bytes(of: row))
        XCTAssertEqual(entries, [])
    }

    /// A path whose answer the bot gave at `position`, over a reading that can be given a newer answer.
    @MainActor private struct PathScene {
        let model: ConversationModel
        let content: FileWindowContent
        let root: MessageRef
        let click: MessageRef
        let channel: Data

        func view(_ kind: Int, _ sender: Data, _ json: [String: Any], at: Int, to: Data? = nil, re: MessageRef? = nil, files: [HostValue] = []) -> HostValue {
            .object([
                "do": .string("message"), "position": .number(Double(at)), "channel": .bytes(channel), "sender": .bytes(sender), "name": .bytes(Data(repeating: UInt8(at), count: 16)),
                "epoch": .bytes(Data(repeating: 9, count: 32)), "time": .number(1_700_000_000_000 + Double(at) * 1000), "kind": .number(Double(kind)),
                "to": to.map { .bytes($0) } ?? .null, "blobs": .array([]), "files": .array(files), "again": .bool(false),
                "re": re.map { .object(["device": .bytes($0.device), "name": .bytes($0.name)]) } ?? .null,
                "thread": headerThread(json), "text": .string(String(decoding: try! JSONSerialization.data(withJSONObject: json), as: UTF8.self)),
            ])
        }

        /// The bot reads the file again: its answer at a new place.
        func answerAgain(at: Int, mini: Data) {
            let file: HostValue = .object(["blob": .bytes(Data(repeating: 7, count: 32)), "size": .number(10), "type": .string("x"), "name": .string("a.zip")])
            model.apply(.delivered([view(5, mini, ["thread": root.hex, "markdown": ""], at: at, re: click, files: [file])]))
        }
    }

    private func pathScene() -> PathScene {
        var m = ReadingModel()
        m.setOwnDevices([app])
        let root = MessageRef(device: app, name: Data(repeating: 1, count: 16)), click = MessageRef(device: app, name: Data(repeating: 3, count: 16))
        let scene = PathScene(model: ConversationModel(reading: m), content: FileWindowContent(channel: channel, thread: root.hex, bot: mini, source: .path("/a.zip")),
                              root: root, click: click, channel: channel)
        for v in [scene.view(2, app, ["text": "go"], at: 1, to: mini), scene.view(3, mini, [:], at: 2, re: root),
                  scene.view(2, app, ["thread": root.hex, "text": "/open /a.zip", "open": true], at: 3, to: mini)] { scene.model.apply(.delivered([v])) }
        scene.answerAgain(at: 4, mini: mini)
        return scene
    }

    private func pathOpener(_ scene: PathScene) -> FileOpener {
        let o = FileOpener(conversation: scene.model, devices: devices(), send: { _, _ in .queued(name: Data(repeating: 3, count: 16)) }, fetch: { _, _ in .file(zip) })
        o.viewerRoot = root
        return o
    }

    func testTheFileIsGoneAfterANewFetchAndAfterASecondOpenOfTheSamePath() async throws {
        let scene = pathScene()
        let o = pathOpener(scene)
        await o.open(scene.content).value
        await o.fetchWanted(scene.content)
        let first = try XCTUnwrap(fileURL(o, scene.content))
        XCTAssertTrue(exists(first))
        scene.answerAgain(at: 6, mini: mini) // the answer read at a new place: a new fetch
        await o.fetchWanted(scene.content)
        let second = try XCTUnwrap(fileURL(o, scene.content))
        XCTAssertFalse(exists(first), "the new fetch dropped the old file")
        XCTAssertTrue(exists(second))
        XCTAssertEqual(entries.count, 1)
        await o.open(scene.content).value // the path clicked again: the session starts again
        XCTAssertFalse(exists(second))
        XCTAssertEqual(entries, [])
    }

    func testAWriteWhoseResultIsDroppedAsStaleLeavesNoFile() async throws {
        let written = expectation(description: "the file is written")
        let release = DispatchSemaphore(value: 0)
        let o = opener(fetch: { _, _ in .file(zip) })
        o.classify = { name, data, root in
            let value = FileContent(name: name, data: data, viewer: root)
            written.fulfill()
            release.wait()
            return value
        }
        let row = sentRow("a.zip")
        await o.open(row).value
        let fetching = Task { await o.fetchWanted(row) }
        await fulfillment(of: [written], timeout: 10)
        XCTAssertEqual(entries.count, 1, "written, not yet kept")
        o.overlayAppeared(row)
        o.overlayGone(row)
        release.signal()
        await fetching.value
        XCTAssertEqual(entries, [], "the stale result went out of scope with its file")
    }

    // MARK: Save

    func testSaveWritesTheBytesWithNoExecBitAndMarksThemAsDownloaded() throws {
        let target = scratch.appending(path: "saved.sh")
        FileManager.default.createFile(atPath: target.path, contents: Data("old".utf8), attributes: [.posixPermissions: 0o755])
        try FileSave.write(Data("#!/bin/sh\necho hi\n".utf8), to: target)
        XCTAssertEqual(try Data(contentsOf: target), Data("#!/bin/sh\necho hi\n".utf8))
        XCTAssertEqual(try mode(target) & 0o111, 0, "no exec bit, even over a file that had one")
        let quarantine = try XCTUnwrap(target.resourceValues(forKeys: [.quarantinePropertiesKey]).quarantineProperties)
        XCTAssertEqual(quarantine[kLSQuarantineTypeKey as String] as? String, kLSQuarantineTypeOtherDownload as String)
        XCTAssertEqual(quarantine[kLSQuarantineAgentNameKey as String] as? String, "Pardner")
    }

    func testSaveOverAStricterFileKeepsItsMode() throws {
        let target = scratch.appending(path: "private.txt")
        FileManager.default.createFile(atPath: target.path, contents: Data("old".utf8), attributes: [.posixPermissions: 0o600])
        try FileSave.write(Data("new".utf8), to: target)
        XCTAssertEqual(try Data(contentsOf: target), Data("new".utf8))
        XCTAssertEqual(try mode(target), 0o600)
    }

    /// A rename that fails says why: the error carries the `errno` the owner's alert then words (ledger R3-m2).
    func testAFailedRenameCarriesItsErrno() throws {
        let target = scratch.appending(path: "folder", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: target.appending(path: "inside", directoryHint: .isDirectory), withIntermediateDirectories: true)
        XCTAssertThrowsError(try FileSave.write(Data("new".utf8), to: target)) { error in
            let underlying = (error as NSError).userInfo[NSUnderlyingErrorKey] as? POSIXError
            XCTAssertNotNil(underlying, "\(error)")
            XCTAssertNotEqual(underlying?.code, .EIO, "the rename's own errno, not the fallback")
        }
    }
}
