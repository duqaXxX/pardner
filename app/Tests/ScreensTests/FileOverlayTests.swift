// The file viewer over the main window (file-viewer design, 3.4): what each click shows, the files the arrows move through, and the tokens that hold a
// session open while the overlay and the windows draw it. Clicks are real mouse events through the window; fixtures are synthetic.
@testable import Conversation
import DesignSystem
import Foundation
import ProtocolHost
@testable import Relay
@testable import Screens
import QuickLookUI
import SwiftUI
import XCTest

/// The 64x32 PNG of `test/fixtures/sdk/read-image.jsonl` (113 bytes, synthetic).
private let flag = Data(base64Encoded: "iVBORw0KGgoAAAANSUhEUgAAAEAAAAAgCAIAAAAt/+nTAAAAOElEQVR4nO3PsQkAAAzDsPz/dHpFliLwbFCaTBvvu94DAAAAAAAAAAAAAAAAAAAAAAAAAAAAPAQcOkv4asq/aw0AAAAASUVORK5CYII=")!
private let zip = Data([0x50, 0x4B, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x08, 0x00])

@MainActor
final class FileOverlayTests: XCTestCase {
    private static func id(_ byte: UInt8) -> Data { Data(repeating: byte, count: 32) }
    private let channel = id(0x3F), app = id(1), mini = id(2)
    private var scratch = URL(fileURLWithPath: "/")
    private var windows: [NSWindow] = []

    override func setUp() {
        scratch = TestTemp.base.appending(path: "pardner-overlay-\(UUID().uuidString)", directoryHint: .isDirectory)
        try? FileManager.default.createDirectory(at: scratch, withIntermediateDirectories: true)
    }

    override func tearDown() {
        windows.forEach { $0.close() }
        windows = []
        try? FileManager.default.removeItem(at: scratch)
    }

    private var root: URL { ViewerFile.root(bundleID: "io.test.app", in: scratch) }
    private var entries: [String] { (try? FileManager.default.contentsOfDirectory(atPath: root.path)) ?? [] }

    // MARK: fixtures

    private func devices() -> DevicesModel {
        var s = DevicesState()
        func row(_ b: UInt8, _ kind: DeviceKind) -> DeviceRow {
            DeviceRow(id: Self.id(b), kind: kind, label: nil, shortForm: "", adder: .none, position: Int(b), active: true, isThisMac: kind == .app, seenAt: nil,
                      onlyHolderEpochs: 0, addedWhileRemoving: false)
        }
        s.rows = [row(1, .app), row(2, .bot)]
        return DevicesModel(state: s)
    }

    private func opener(_ reading: ReadingModel = ReadingModel(), fetch: @escaping @Sendable (Data, Data) async -> FetchOutcome = { _, _ in .file(flag) }) -> FileOpener {
        let o = FileOpener(conversation: ConversationModel(reading: reading), devices: devices(), send: { _, _ in .queued(name: Data(repeating: 3, count: 16)) }, fetch: fetch)
        o.viewerRoot = root
        return o
    }

    private func info(_ byte: UInt8, _ name: String, type: String = "application/octet-stream") -> FileInfo {
        FileInfo(blob: Self.id(byte), size: 113, type: type, name: name)
    }

    private func sent(_ file: FileInfo, thread: String = "t", bot: Data? = nil, at: Date = Date(timeIntervalSince1970: 1_700_000_000)) -> FileWindowContent {
        FileWindowContent(channel: channel, thread: thread, bot: bot ?? mini, source: .sent(blob: file.blob, name: file.name, size: file.size, type: file.type, at: at))
    }

    private func path(_ text: String = "/work/notes.md", thread: String = "t") -> FileWindowContent {
        FileWindowContent(channel: channel, thread: thread, bot: mini, source: .path(text))
    }

    private func line(_ path: String?, name: UInt8 = 5) throws -> WorkLine {
        var t: [String: Any] = ["title": "Read(notes.md)", "status": "complete"]
        if let path { t["path"] = path }
        return WorkLine(ref: MessageRef(device: mini, name: Data(repeating: name, count: 16)), position: 5, time: Date(timeIntervalSince1970: 1_700_000_005), prompt: nil,
                        fields: try XCTUnwrap(LineFields(t)))
    }

    /// A thread of the channel as the link delivers it: the owner's prompt, then the bot's file row `a.txt`, a call that read `shot.png` with its image,
    /// a call that read a path and sent no image, and the file row `b.txt`.
    private struct Scene {
        var model = ReadingModel()
        let key: String
        let first: FileInfo, image: FileInfo, last: FileInfo
        let imageAt: Date
    }

    private func scene() -> Scene {
        var m = ReadingModel()
        m.setOwnDevices([app])
        let root = MessageRef(device: app, name: Data(repeating: 1, count: 16))
        let first = info(0x11, "a.txt"), image = info(0x12, "shot.png", type: "image/png"), last = info(0x13, "b.txt")
        func put(_ kind: Int, _ sender: Data, _ body: [String: Any], at: Int, to: Data? = nil, re: MessageRef? = nil, files: [FileInfo] = [], name: UInt8? = nil) {
            m.take(view: .object([
                "do": .string("message"), "position": .number(Double(at)), "channel": .bytes(channel), "sender": .bytes(sender), "name": .bytes(Data(repeating: name ?? UInt8(at), count: 16)),
                "epoch": .bytes(Data(repeating: 9, count: 32)), "time": .number((1_700_000_000 + Double(at)) * 1000), "kind": .number(Double(kind)),
                "to": to.map { .bytes($0) } ?? .null, "blobs": .array([]), "again": .bool(false),
                "files": .array(files.map { .object(["blob": .bytes($0.blob), "size": .number(Double($0.size)), "type": .string($0.type), "name": .string($0.name)]) }),
                "re": re.map { .object(["device": .bytes($0.device), "name": .bytes($0.name)]) } ?? .null,
                "text": .string(String(decoding: try! JSONSerialization.data(withJSONObject: body), as: UTF8.self)),
            ]))
        }
        put(2, app, ["text": "go"], at: 1, to: mini, name: 1)
        put(3, mini, [:], at: 2, re: root)
        put(1, mini, ["say": "file", "title": "a.txt", "thread": root.hex], at: 3, files: [first])
        put(1, mini, ["say": "task", "task": ["title": "Read(shot.png)", "status": "complete", "path": "/work/shot.png"], "thread": root.hex], at: 4, re: root)
        put(1, mini, ["say": "image", "line": Data(repeating: 4, count: 16).hexString, "thread": root.hex], at: 5, files: [image])
        put(1, mini, ["say": "task", "task": ["title": "Read(notes.md)", "status": "complete", "path": "/work/notes.md"], "thread": root.hex], at: 6, re: root)
        put(1, mini, ["say": "file", "title": "b.txt", "thread": root.hex], at: 7, files: [last])
        return Scene(model: m, key: root.hex, first: first, image: image, last: last, imageAt: Date(timeIntervalSince1970: 1_700_000_004))
    }

    // MARK: hosting and clicks

    @discardableResult
    private func host(_ view: some View, width: CGFloat = 400, height: CGFloat = 200, opener: FileOpener? = nil) -> (NSHostingView<AnyView>, NSWindow) {
        _ = NSApplication.shared
        PardnerFonts.register()
        let content = AnyView(view.frame(width: width, height: height, alignment: .topLeading).environment(\.colorScheme, .light))
        let hosting = NSHostingView(rootView: opener.map { AnyView(content.environment($0)) } ?? content)
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: width, height: height), styleMask: [.titled], backing: .buffered, defer: false)
        window.contentView = hosting
        window.isReleasedWhenClosed = false // ARC owns it
        window.orderFront(nil)
        windows.append(window)
        settle(hosting)
        return (hosting, window)
    }

    private func settle(_ hosting: NSView, _ seconds: Double = 0.3) {
        RunLoop.main.run(until: Date().addingTimeInterval(seconds))
        hosting.layoutSubtreeIfNeeded()
    }

    /// A real click at `point` (the view's own coordinates, y down) through the window's event path.
    private func click(_ hosting: NSView, at point: CGPoint) throws {
        let window = try XCTUnwrap(hosting.window)
        let location = hosting.convert(NSPoint(x: point.x, y: hosting.isFlipped ? point.y : hosting.bounds.height - point.y), to: nil)
        for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
            let event = try XCTUnwrap(NSEvent.mouseEvent(with: type, location: location, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                                                         windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1))
            window.sendEvent(event)
        }
        RunLoop.main.run(until: Date().addingTimeInterval(0.02))
    }

    /// Clicks over the grid of `area` until `done`, rightmost and lowest first when `reversed`: the row's controls are found by where they are, not by a label.
    private func clickAround(_ hosting: NSView, area: CGRect, step: CGFloat = 8, reversed: Bool = false, until done: () -> Bool) throws {
        var points: [CGPoint] = []
        for y in stride(from: area.minY, to: area.maxY, by: step) { for x in stride(from: area.minX, to: area.maxX, by: step) { points.append(CGPoint(x: x, y: y)) } }
        for point in reversed ? points.reversed() : points {
            try click(hosting, at: point)
            if done() { return }
        }
    }

    /// A key press through the window: `Esc`, the arrows.
    private func press(_ window: NSWindow, keyCode: UInt16, _ characters: String) throws {
        for type in [NSEvent.EventType.keyDown, .keyUp] {
            let event = try XCTUnwrap(NSEvent.keyEvent(with: type, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
                                                       context: nil, characters: characters, charactersIgnoringModifiers: characters, isARepeat: false, keyCode: keyCode))
            window.sendEvent(event)
        }
        RunLoop.main.run(until: Date().addingTimeInterval(0.1))
    }

    /// Waits until the hosted views' own tasks have fetched and drawn `content`.
    private func waitForFile(_ o: FileOpener, _ content: FileWindowContent) async throws {
        let end = ContinuousClock.now + .seconds(10)
        while ContinuousClock.now < end {
            if case .file = o.state(of: content) { return }
            try await Task.sleep(for: .milliseconds(20))
        }
        XCTFail("the file was not drawn")
    }

    /// The temporary files are gone: SwiftUI lets a view's content go on a later turn of the run loop than its `onDisappear`.
    private func assertNoFiles(_ message: String, line: UInt = #line) async throws {
        for _ in 0..<30 where !entries.isEmpty { try await Task.sleep(for: .milliseconds(100)) }
        XCTAssertEqual(entries, [], message, line: line)
    }

    /// The hosted view leaves its window, as a closed window's views do: their `onDisappear` runs and SwiftUI lets the content go.
    private func unhost(_ window: NSWindow) {
        window.contentView = nil
        RunLoop.main.run(until: Date().addingTimeInterval(0.3))
    }

    // MARK: the click places set `shown`

    /// Quick Look's view is closed while it is still in its window: closed after its removal, QuickLookUI aborts the process (macOS 27.2).
    func testAQuickLookViewLeavingItsWindowClosesWithoutAborting() throws {
        let file = try XCTUnwrap(ViewerFile.make(name: "a.zip", data: zip, in: root))
        let (_, window) = host(QuickLookFileView(file: file), width: 400, height: 300)
        unhost(window)
        settle(NSView(), 0.5)
        windows = []
    }

    /// The owner closes a file window that shows a Quick Look file: the window closes, and AppKit lets its views go after that (macOS 27.2).
    func testAWindowClosedWhileItShowsAQuickLookFileDoesNotAbort() throws {
        let file = try XCTUnwrap(ViewerFile.make(name: "a.zip", data: zip, in: root))
        autoreleasepool {
            let (_, window) = host(QuickLookFileView(file: file), width: 400, height: 300)
            window.close()
            settle(NSView(), 0.3)
            windows = []
        }
        settle(NSView(), 0.5)
    }

    func testAClickOnAFileRowShowsItsFile() throws {
        let o = opener()
        let file = info(7, "a.txt")
        let (hosting, _) = host(FileRow(title: "a.txt", file: file, bot: mini, at: Date(timeIntervalSince1970: 1_700_000_000), place: FilePlace(channel: channel, thread: "t"), opener: o), opener: o)
        try clickAround(hosting, area: CGRect(x: 0, y: 0, width: 150, height: 40)) { o.shown != nil }
        XCTAssertEqual(o.shown, sent(file))
        XCTAssertTrue(o.hasSession(sent(file)), "the click opened the session as before")
    }

    func testAClickOnAMessageFilesCardAndOnItsImageShowsThem() async throws {
        let o = opener()
        let place = FilePlace(channel: channel, thread: "t"), at = Date(timeIntervalSince1970: 1_700_000_000)
        let report = info(8, "report.pdf", type: "application/pdf"), picture = info(9, "shot.png", type: "image/png")
        let (card, _) = host(MessageFiles(files: [report], bot: mini, at: at, place: place, opener: o), opener: o)
        try clickAround(card, area: CGRect(x: 0, y: 0, width: 200, height: 40)) { o.shown != nil }
        XCTAssertEqual(o.shown, sent(report, at: at), "a card")
        o.hide()
        _ = await o.thumbnail(channel: channel, blob: picture.blob) // the thumbnail is ready when the row is drawn
        let (images, _) = host(MessageFiles(files: [picture], bot: mini, at: at, place: place, opener: o), height: 260, opener: o)
        for _ in 0..<50 where o.shown == nil {
            try clickAround(images, area: CGRect(x: 4, y: 26, width: 56, height: 24)) { o.shown != nil } // under the name line, whose click folds
            if o.shown == nil { try await Task.sleep(for: .milliseconds(100)) }
        }
        XCTAssertEqual(o.shown, sent(picture, at: at), "the thumbnail")
    }

    func testAClickOnAPathShowsItAndAClickOnALongBlocksOpenFileShowsItToo() throws {
        let o = opener()
        let place = FilePlace(channel: channel, thread: "t")
        let call = try line("/work/notes.md")
        let (head, _) = host(LineRow(line: call, state: .written, indent: 0, place: place), opener: o)
        try clickAround(head, area: CGRect(x: 0, y: 0, width: 300, height: 30)) { o.shown != nil }
        XCTAssertEqual(o.shown, path())
        o.hide()
        let body = (1...40).map { "+line \($0)" }.joined(separator: "\n")
        let long = try WorkLine(ref: call.ref, position: 5, time: call.time, prompt: nil, fields: XCTUnwrap(LineFields([
            "title": "Update(notes.md)", "status": "complete", "path": "/work/notes.md",
            "preview": ["title": "Update(notes.md)", "summary": "Added", "body": body, "language": "diff", "plain": false, "record": false] as [String: Any],
        ])))
        let (footer, _) = host(LineBodyRow(line: long, index: 0, indent: 0, place: place, blocks: OpenBlocks()), height: 500, opener: o)
        try clickAround(footer, area: CGRect(x: 0, y: 380, width: 300, height: 120), reversed: true) { o.shown != nil }
        XCTAssertEqual(o.shown, path(), "Open file: the path, as the head's click")
    }

    // MARK: the sequence

    func testTheSequenceIsTheThreadsFilesInOrderWithAPathLeftOut() {
        let s = scene()
        let o = opener(s.model)
        let first = sent(s.first, thread: s.key, at: Date(timeIntervalSince1970: 1_700_000_003))
        let image = sent(s.image, thread: s.key, at: s.imageAt)
        let last = sent(s.last, thread: s.key, at: Date(timeIntervalSince1970: 1_700_000_007))
        XCTAssertEqual(o.sequence(of: image), [first, image, last], "two file rows and a tool's image, in message order; the calls' paths are no file")
        XCTAssertEqual(o.neighbour(of: first, step: 1), image)
        XCTAssertEqual(o.neighbour(of: image, step: -1), first)
        XCTAssertEqual(o.neighbour(of: image, step: 1), last)
        XCTAssertNil(o.neighbour(of: first, step: -1), "none before the first")
        XCTAssertNil(o.neighbour(of: last, step: 1), "none after the last")
        XCTAssertEqual(o.sequence(of: path("/work/notes.md", thread: s.key)), [], "a path is in no sequence and has no arrows")
        XCTAssertNil(o.neighbour(of: path("/work/notes.md", thread: s.key), step: 1))
    }

    func testAnArrowOpensTheNextFileAndShowsItInPlaceOfThisOne() async throws {
        let s = scene()
        let o = opener(s.model)
        let first = sent(s.first, thread: s.key, at: Date(timeIntervalSince1970: 1_700_000_003))
        let image = sent(s.image, thread: s.key, at: s.imageAt)
        await o.open(first).value
        o.show(first)
        o.overlayAppeared(first)
        o.move(1)
        XCTAssertEqual(o.shown, image)
        XCTAssertTrue(o.hasSession(image), "the arrow opened it as a click does")
        o.overlayGone(first) // the keyed overlay's disappear
        o.overlayAppeared(image)
        XCTAssertFalse(o.hasSession(first), "the file the viewer left lost its session")
        XCTAssertTrue(o.hasSession(image))
        o.move(1)
        o.move(1)
        XCTAssertEqual(o.shown, sent(s.last, thread: s.key, at: Date(timeIntervalSince1970: 1_700_000_007)), "an arrow at the end of the sequence moves nowhere")
    }

    // MARK: what closes the viewer

    private func shownOverlay(_ o: FileOpener, _ content: FileWindowContent, height: CGFloat = 300) async throws -> (NSHostingView<AnyView>, NSWindow) {
        await o.open(content).value
        o.show(content)
        let result = host(FileOverlayHost(), width: 600, height: height, opener: o)
        try await waitForFile(o, content)
        settle(result.0)
        return result
    }

    func testCloseEscAndOpenInAWindowClearShown() async throws {
        let o = opener()
        let content = sent(info(7, "a.txt"))
        var (hosting, window) = try await shownOverlay(o, content)
        XCTAssertEqual(o.shown, content)
        // The bar's buttons stand at its right end, Close last.
        try clickAround(hosting, area: CGRect(x: 400, y: 260, width: 200, height: 40), reversed: true) { o.shown == nil }
        XCTAssertNil(o.shown, "Close")
        XCTAssertFalse(o.hasSession(content), "closing the viewer gave back the last token")

        o.hide()
        (hosting, window) = try await shownOverlay(o, content)
        try press(window, keyCode: 53, "\u{1b}")
        XCTAssertNil(o.shown, "Esc")

        o.hide()
        (hosting, window) = try await shownOverlay(o, content)
        // Open in a window stands left of Close; `openWindow` has no scene here, so what shows the click was its own is the pending token.
        try clickAround(hosting, area: CGRect(x: 380, y: 260, width: 140, height: 40), reversed: true) { o.shown == nil }
        XCTAssertNil(o.shown, "Open in a window")
        XCTAssertTrue(o.hasSession(content), "a pending token holds the session for the window that would appear")
    }

    func testOpenInAWindowClearsShownAndHoldsTheSessionForTheWindow() async throws {
        let o = opener()
        let content = sent(info(7, "a.txt"))
        await o.open(content).value
        await o.fetchWanted(content)
        o.show(content)
        o.overlayAppeared(content)
        var made = 0
        o.openInWindow(content) { made += 1 }
        XCTAssertEqual(made, 1)
        XCTAssertNil(o.shown)
        o.overlayGone(content) // the overlay's own token back, before the window appears
        XCTAssertTrue(o.hasSession(content), "the pending token holds it")
        XCTAssertTrue(o.windowAppeared(content), "the window takes the pending token")
        o.windowGone(content)
        XCTAssertFalse(o.hasSession(content), "nothing is left over: the window's token was the pending one")
    }

    /// The main window hosted over a model of two channels and `o`; the content a file of the first.
    private func mainWindow(_ o: FileOpener, _ sample: (model: ReadingModel, channel: Data, thread: String, queuedThread: String)) -> NSHostingView<some View> {
        _ = NSApplication.shared
        PardnerFonts.register()
        let hosting = NSHostingView(rootView: MainWindow(model: sample.model, channel: sample.channel).environment(o))
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1400, height: 800), styleMask: [.titled], backing: .buffered, defer: false)
        window.contentView = hosting
        window.isReleasedWhenClosed = false
        window.orderFront(nil)
        windows.append(window)
        return hosting
    }

    func testAChangeOfChannelClearsShown() async throws {
        var sample = Samples.model()
        let other = Self.id(0x4F)
        sample.model.take(view: .object([
            "do": .string("message"), "position": .number(500), "channel": .bytes(other), "sender": .bytes(Samples.alice), "name": .bytes(Data(repeating: 0x55, count: 16)),
            "epoch": .bytes(Data(repeating: 9, count: 32)), "time": .number(1_763_600_000_000), "kind": .number(1), "to": .null, "blobs": .array([]), "files": .array([]), "re": .null,
            "text": .string("{\"markdown\":\"hello\"}"), "again": .bool(false),
        ]))
        XCTAssertEqual(sample.model.channels.count, 2)
        let o = opener(sample.model)
        let content = FileWindowContent(channel: sample.channel, thread: sample.thread, bot: Samples.mini, source: .sent(blob: Self.id(7), name: "a.txt", size: 1, type: "x", at: Date()))
        await o.open(content).value
        let hosting = mainWindow(o, sample)
        settle(hosting, 0.5)
        o.show(content) // the window is up: the overlay appears and takes its token
        settle(hosting, 0.5)
        XCTAssertEqual(o.shown, content, "the overlay found its session and stays")
        // The second channel's row is the sidebar's second row under the 56 point header and the section's label.
        try clickAround(hosting, area: CGRect(x: 40, y: 100, width: 120, height: 100), step: 12) { o.shown == nil }
        XCTAssertNil(o.shown, "another channel was chosen")
        settle(hosting, 0.5)
        XCTAssertFalse(o.hasSession(content), "the overlay went and gave back its token, which only a mounted overlay holds")
    }

    func testATabChosenInTheHeaderClearsShown() async throws {
        let sample = Samples.model()
        let o = opener(sample.model)
        let content = FileWindowContent(channel: sample.channel, thread: sample.thread, bot: Samples.mini, source: .sent(blob: Self.id(7), name: "a.txt", size: 1, type: "x", at: Date()))
        await o.open(content).value
        let hosting = mainWindow(o, sample)
        settle(hosting, 0.5)
        o.show(content)
        settle(hosting, 0.5)
        XCTAssertEqual(o.shown, content)
        // The channel's header (#220) stands above the viewer: its Sessions tab, right of Conversation in the tab row under the title row.
        try clickAround(hosting, area: CGRect(x: 340, y: 48, width: 160, height: 24), step: 8) { o.shown == nil }
        XCTAssertNil(o.shown, "the tab chosen is shown, not covered by the viewer")
    }

    func testTheMainWindowAppearingClearsAFileShownWhileAWindowHoldsItsSession() async throws {
        let sample = Samples.model()
        let o = opener(sample.model)
        let content = FileWindowContent(channel: sample.channel, thread: sample.thread, bot: Samples.mini, source: .sent(blob: Self.id(7), name: "a.txt", size: 1, type: "x", at: Date()))
        await o.open(content).value
        o.show(content)
        XCTAssertTrue(o.windowAppeared(content), "a file window holds the session")
        let hosting = mainWindow(o, sample) // the Dock shows the main window again, in a channel of its own
        settle(hosting, 0.5)
        XCTAssertNil(o.shown, "the viewer is not drawn over whatever channel the window opens on")
        XCTAssertTrue(o.hasSession(content), "the window keeps its session")
    }

    // MARK: the tokens

    private func closeOneOfTwo(overlayFirst: Bool) async throws {
        let o = opener(fetch: { _, _ in .file(zip) })
        let content = sent(info(7, "a.zip"))
        await o.open(content).value
        o.show(content)
        let (_, overlayWindow) = host(FileOverlayHost(), width: 600, height: 300, opener: o)
        let (_, fileWindow) = host(FileWindow(content: content, opener: o), width: 600, height: 300, opener: o)
        try await waitForFile(o, content)
        XCTAssertEqual(entries.count, 1, "one temporary file, drawn by both")
        unhost(overlayFirst ? overlayWindow : fileWindow)
        XCTAssertTrue(o.hasSession(content), "the other view holds the session")
        XCTAssertEqual(entries.count, 1, "and its file")
        XCTAssertEqual(o.bytes(of: content), zip)
        unhost(overlayFirst ? fileWindow : overlayWindow)
        XCTAssertFalse(o.hasSession(content), "the last token given back ends the session")
        try await assertNoFiles("and its temporary file goes")
    }

    func testAFileShownInTheOverlayAndInItsWindowKeepsItsFileWhenTheOverlayClosesFirst() async throws { try await closeOneOfTwo(overlayFirst: true) }

    func testAFileShownInTheOverlayAndInItsWindowKeepsItsFileWhenTheWindowClosesFirst() async throws { try await closeOneOfTwo(overlayFirst: false) }

    func testOpenInAWindowOnAFileWhoseWindowIsOpenOnlyBringsItForwardAndTheWindowsCloseEndsTheSession() async throws {
        let o = opener(fetch: { _, _ in .file(zip) })
        let content = sent(info(7, "a.zip"))
        await o.open(content).value
        let (_, window) = host(FileWindow(content: content, opener: o), width: 600, height: 300, opener: o)
        try await waitForFile(o, content)
        settle(window.contentView!)
        o.show(content)
        let (_, overlayWindow) = host(FileOverlayHost(), width: 600, height: 300, opener: o)
        var made = 0
        o.openInWindow(content) { made += 1 }
        XCTAssertEqual(made, 1, "openWindow is called: the system brings the window forward")
        XCTAssertNil(o.shown)
        settle(overlayWindow.contentView!)
        XCTAssertTrue(o.hasSession(content), "the window's token holds it")
        unhost(window)
        XCTAssertFalse(o.hasSession(content), "no pending token was added: the session ends with the window")
        try await assertNoFiles("and its temporary file goes")
    }

    func testOpenInAWindowOnAFileShownOnlyInTheOverlayLeavesTheWindowShowingIt() async throws {
        let o = opener(fetch: { _, _ in .file(zip) })
        let content = sent(info(7, "a.zip"))
        let overlayWindow = try await shownOverlay(o, content).1
        XCTAssertEqual(entries.count, 1)
        // The overlay's button, then the window `openWindow` would make: here the window is hosted when the pending token is there.
        o.openInWindow(content) {}
        unhost(overlayWindow)
        XCTAssertTrue(o.hasSession(content), "the overlay's token went back; the pending one holds it")
        let (_, window) = host(FileWindow(content: content, opener: o), width: 600, height: 300, opener: o)
        settle(window.contentView!)
        XCTAssertTrue(o.hasSession(content))
        guard case .file = o.state(of: content) else { return XCTFail("the window shows the file") }
        XCTAssertEqual(entries.count, 1)
        unhost(window)
        try await assertNoFiles("the window's close ended the session")
    }

    func testARestoredWindowWithNoSessionTakesNoTokenAndDrawsNothing() {
        let o = opener()
        let content = sent(info(7, "a.txt"))
        let (hosting, _) = host(FileWindow(content: content, opener: o), opener: o)
        XCTAssertFalse(o.hasSession(content))
        XCTAssertFalse(o.windowAppeared(content), "a window with no session and no pending token dismisses itself")
        settle(hosting)
        let (empty, _) = host(FileWindow(content: nil, opener: o), opener: o)
        XCTAssertFalse(o.hasSession(content))
        _ = empty
    }

    func testTheOverlayShownTheMainWindowClosedAndShownAgainFindsNothingShown() async throws {
        let o = opener(fetch: { _, _ in .file(zip) })
        let content = sent(info(7, "a.zip"))
        let (_, window) = try await shownOverlay(o, content)
        XCTAssertEqual(entries.count, 1)
        unhost(window) // the main window is closed: its views go
        XCTAssertEqual(o.shown, content, "the app keeps running, so `shown` stays")
        XCTAssertFalse(o.hasSession(content))
        try await assertNoFiles("the temporary file is gone")
        let (_, again) = host(FileOverlayHost(), width: 600, height: 300, opener: o) // the Dock shows the window again
        settle(again.contentView!)
        XCTAssertNil(o.shown, "an overlay with no session clears it")
        XCTAssertEqual(entries, [])
    }

    func testAFetchLeftUnfinishedByAViewThatWentAwayIsStartedAgainByTheOther() async throws {
        let release = Gate(), calls = Calls()
        // The connection drops while the view goes away: nothing was fetched.
        let o = opener(fetch: { _, _ in await release.wait(); return calls.bump() == 1 ? .ended : .file(Data("hello".utf8)) })
        o.retryAfter = .milliseconds(10)
        let content = sent(info(7, "a.txt"))
        await o.open(content).value
        let overlay = Task { await o.fetchWanted(content) }
        try await Task.sleep(for: .milliseconds(50))
        let before = o.wanted(content)
        let window = Task { await o.fetchWanted(content) } // finds it loading and goes by
        await window.value
        overlay.cancel() // Open in a window: the overlay's task is cancelled
        await release.open()
        await overlay.value
        XCTAssertNotEqual(o.wanted(content), before, "what the views wait for changed: the window's task starts again")
        await o.fetchWanted(content)
        guard case .file = o.state(of: content) else { return XCTFail("the file comes") }
    }

    func testADownloadThatFinishesAfterOpenInAWindowIsKeptAndNotFetchedAgain() async throws {
        let release = Gate(), calls = Calls()
        let o = opener(fetch: { _, _ in _ = calls.bump(); await release.wait(); return .file(Data("hello".utf8)) })
        let content = sent(info(7, "a.txt"))
        await o.open(content).value
        let overlay = Task { await o.fetchWanted(content) }
        try await Task.sleep(for: .milliseconds(50))
        let before = o.wanted(content)
        await Task { await o.fetchWanted(content) }.value // the window's task finds it loading and goes by
        overlay.cancel() // Open in a window: the overlay's task is cancelled
        await release.open()
        await overlay.value
        XCTAssertEqual(o.wanted(content), before, "the window's task is not started again")
        guard case .file = o.state(of: content) else { return XCTFail("the window shows the file the overlay's download brought") }
        XCTAssertEqual(o.bytes(of: content), Data("hello".utf8))
        XCTAssertEqual(calls.count, 1, "one fetch")
    }

    func testADownloadThatFinishesAfterOpenInAWindowIsKeptAsQuickLookFile() async throws {
        let release = Gate()
        let o = opener(fetch: { _, _ in await release.wait(); return .file(zip) })
        let content = sent(info(7, "a.zip"))
        await o.open(content).value
        let overlay = Task { await o.fetchWanted(content) }
        try await Task.sleep(for: .milliseconds(50))
        overlay.cancel()
        await release.open()
        await overlay.value
        guard case .file(let shown) = o.state(of: content), case .quickLook(let file) = shown.content else { return XCTFail("drawn by Quick Look: \(o.state(of: content))") }
        XCTAssertTrue(FileManager.default.fileExists(atPath: file.url.path))
    }

    /// The overlay and the window draw a file; the connection drops and the overlay's task waits to ask again; Esc cancels it in that wait.
    func testAFetchCancelledInItsRetryWaitIsStartedAgainByTheOtherView() async throws {
        let release = Gate(), calls = Calls()
        let o = opener(fetch: { _, _ in
            if calls.bump() == 1 { await release.wait(); return .ended }
            return .file(Data("hello".utf8))
        })
        o.retryAfter = .seconds(30)
        let content = sent(info(7, "a.txt"))
        await o.open(content).value
        let overlay = Task { await o.fetchWanted(content) }
        try await Task.sleep(for: .milliseconds(50))
        let before = o.wanted(content)
        await Task { await o.fetchWanted(content) }.value // the window's task finds it loading and goes by
        await release.open() // the connection drops
        try await Task.sleep(for: .milliseconds(200)) // the overlay's task now waits to ask again
        overlay.cancel()
        await overlay.value
        XCTAssertNotEqual(o.wanted(content), before, "what the window waits for changed: its task starts again")
        await o.fetchWanted(content)
        guard case .file = o.state(of: content) else { return XCTFail("the window is stuck: \(o.state(of: content))") }
    }

    func testTheImageViewsMagnificationFollowsTheBarAndTheFitIsToldBack() throws {
        struct Probe: View {
            @ObservedObject var zoom: Zoom
            let image: NSImage
            var body: some View {
                let told = Binding(get: { zoom.value }, set: { zoom.told += 1; zoom.value = $0 })
                ImageFileView(image: image, magnification: told).frame(width: 400, height: 300)
            }
        }
        let zoom = Zoom()
        let image = NSImage(size: NSSize(width: 1000, height: 500))
        image.lockFocus(); NSColor.red.setFill(); NSRect(x: 0, y: 0, width: 1000, height: 500).fill(); image.unlockFocus()
        let (hosting, _) = host(Probe(zoom: zoom, image: image), width: 400, height: 300)
        func find(_ view: NSView) -> NSScrollView? { (view as? NSScrollView) ?? view.subviews.lazy.compactMap(find).first }
        let scroll = try XCTUnwrap(find(hosting))
        XCTAssertEqual(scroll.magnification, 0.4, accuracy: 0.01, "fitted")
        XCTAssertEqual(zoom.value, 0.4, accuracy: 0.01, "the fit is told to the bar's slider")
        let toldBeforeTheBar = zoom.told
        zoom.value = 2 // the bar sets it
        settle(hosting)
        XCTAssertEqual(scroll.magnification, 2, accuracy: 0.01, "the slider moves the view")
        XCTAssertEqual(zoom.told, toldBeforeTheBar, "a value that came from the slider is not told back to it")
        scroll.magnification = 1.5
        NotificationCenter.default.post(name: NSScrollView.didEndLiveMagnifyNotification, object: scroll) // a pinch ends
        settle(hosting)
        XCTAssertEqual(zoom.value, 1.5, accuracy: 0.01, "the view tells the slider")
    }
}

private final class Zoom: ObservableObject {
    @Published var value: CGFloat = 1
    /// How many times the view told the value.
    var told = 0
}

/// Counts the fetches of a `@Sendable` stand-in.
private final class Calls: @unchecked Sendable {
    private let lock = NSLock()
    private var calls = 0
    var count: Int { lock.lock(); defer { lock.unlock() }; return calls }
    func bump() -> Int { lock.lock(); defer { lock.unlock() }; calls += 1; return calls }
}

/// Holds a fetch until the test opens it.
@MainActor
private final class Gate: Sendable {
    private var waiter: CheckedContinuation<Void, Never>?
    private var opened = false
    func wait() async {
        if opened { return }
        await withCheckedContinuation { waiter = $0 }
    }
    func open() {
        opened = true
        waiter?.resume()
        waiter = nil
    }
}
