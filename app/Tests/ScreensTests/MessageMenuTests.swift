// The rows' use of the message's text view (#194, unit 3c): which rows draw one, and the right-click menu: `Copy` of the selection and `Copy as Markdown` of the
// whole source with a selection, `Copy as Markdown` alone with none, nothing where the row has no copy, and a link in a hosted table's cell with `Copy as Markdown`.
import AppKit
import Conversation
import DesignSystem
import Foundation
@testable import Relay
@testable import Screens
import SwiftUI
import XCTest

@MainActor
final class MessageMenuTests: XCTestCase {
    private func textViews(in view: NSView) -> [MessageTextView] {
        (view as? MessageTextView).map { [$0] } ?? view.subviews.flatMap(textViews)
    }

    private func host<V: View>(_ root: V, width: CGFloat = 400) -> (NSHostingView<V>, NSWindow) {
        _ = NSApplication.shared
        PardnerFonts.register()
        let host = NSHostingView(rootView: root)
        host.frame = NSRect(x: 0, y: 0, width: width, height: 800)
        let window = NSWindow(contentRect: host.frame, styleMask: [.titled], backing: .buffered, defer: false)
        window.contentView = host
        window.orderFront(nil)
        host.layoutSubtreeIfNeeded()
        return (host, window)
    }

    /// The menu a right click at `point` (in `view`'s coordinates) gives.
    private func menu(of view: NSView, at point: NSPoint) throws -> NSMenu? {
        let event = try XCTUnwrap(NSEvent.mouseEvent(
            with: .rightMouseDown, location: view.convert(point, to: nil), modifierFlags: [], timestamp: 0, windowNumber: view.window?.windowNumber ?? 0,
            context: nil, eventNumber: 0, clickCount: 1, pressure: 1))
        return view.menu(for: event)
    }

    // MARK: which rows draw the one text view

    func testAMarkdownViewDrawsOneTextViewWhenAskedAndItsBlocksWhenNot() {
        let text = "First.\n\n- one\n- two\n\nLast."
        let (whole, w1) = host(MarkdownView(text: text, wholeSelection: true).designLines())
        defer { withExtendedLifetime(w1) {} }
        XCTAssertEqual(textViews(in: whole).count, 1)
        let (blocks, w2) = host(MarkdownView(text: text).designLines())
        defer { withExtendedLifetime(w2) {} }
        XCTAssertEqual(textViews(in: blocks).count, 0)
    }

    /// The person's devices as the composer needs them: this Mac, and the bot.
    private func devices(_ s: ScrollFixture) -> DevicesModel {
        func row(_ id: Data, _ kind: DeviceKind, _ position: Int) -> DeviceRow {
            DeviceRow(id: id, kind: kind, label: nil, shortForm: "", adder: .none, position: position, active: true, isThisMac: kind == .app, seenAt: nil, onlyHolderEpochs: 0, addedWhileRemoving: false)
        }
        var state = DevicesState()
        state.rows = [row(s.alice, .app, 1), row(s.bot, .bot, 2)]
        return DevicesModel(state: state)
    }

    /// K2: each row that sets `wholeSelection` draws the message's text view, and a system event none.
    func testTheRowsOfAMessageAnAnswerAndAPendingMessageDrawTheTextViewAndASystemEventNone() async throws {
        var s = ScrollFixture()
        let prompt = s.put(2, s.alice, ["text": "Hello **bot**, a list:\n\n- one\n- two"], to: s.bot)
        s.put(3, s.bot, [:], re: prompt)
        s.put(1, s.bot, ["markdown": "The bot says:\n\n- one\n- two"])
        s.put(5, s.bot, ["thread": prompt.hex, "markdown": "The answer:\n\n1. first\n2. second"], re: prompt)
        let messages = try XCTUnwrap(s.model.channels[s.channel]?.messages)
        let person = try XCTUnwrap(messages.first { $0.sender == s.alice }), bot = try XCTUnwrap(messages.first { $0.sender == s.bot && MarkdownView.reads($0.body) })
        let thread = try XCTUnwrap(s.model.channels[s.channel]?.threads[prompt.hex])
        let answer = try XCTUnwrap(ThreadRows.build(thread, isSystem: { _ in false }, isOpen: { _ in true }).lazy.compactMap { row -> AnswerGroup? in
            if case .segment(let answer) = row.content { answer } else { nil }
        }.first)
        let composer = ComposerModel(channel: s.channel, thread: nil, conversation: ConversationModel(reading: s.model), devices: devices(s)) { _, _ in .queued(name: Data(repeating: 0xD1, count: 16)) }
        composer.edited("A pending message\n\n- one\n- two")
        await composer.submit()?.value
        XCTAssertEqual(composer.rows().count, 1)

        func count<V: View>(_ row: V) -> Int {
            let (view, window) = host(row)
            defer { withExtendedLifetime(window) {} }
            return textViews(in: view).count
        }
        XCTAssertEqual(count(MessageRow(model: s.model, icons: [:], message: bot).environment(\.botDevices, [s.bot])), 1, "the bot's message")
        XCTAssertEqual(count(MessageRow(model: s.model, icons: [:], message: person)), 1, "the person's message")
        XCTAssertEqual(count(AnswerRow(model: s.model, icons: [:], answer: answer, whole: thread.text(of: answer))), 1, "the thread's answer row")
        XCTAssertEqual(count(Answered(model: s.model, icons: [:], thread: thread, prompt: person)), 1, "the answer's segment under its prompt")
        XCTAssertEqual(count(VStack { PendingRows(model: composer) }), 1, "the owner's pending message")
        XCTAssertEqual(count(SystemEvent(text: "Stopped.\n\nA second paragraph and `code`.", indent: 0)), 0, "a system event")
    }

    func testASystemEventKeepsItsBlocks() {
        let (event, window) = host(SystemEvent(text: "Stopped.\n\nA second paragraph and `code`.", indent: 0))
        defer { withExtendedLifetime(window) {} }
        XCTAssertEqual(textViews(in: event).count, 0, "a system event is drawn block by block, as before")
    }

    func testATextTheBoundsRefuseIsTheSameViewWhenAskedFor() {
        let (view, window) = host(MarkdownView(text: String(repeating: "word ", count: 3_300), wholeSelection: true).designLines())
        defer { withExtendedLifetime(window) {} }
        XCTAssertEqual(textViews(in: view).count, 1)
    }

    // MARK: the empty part of a row (#214)

    /// SwiftUI hit-tests a `contextMenu` over what its view draws, and the harness cannot right-click it (the hosting view builds no `NSMenu` for an event, and its `hitTest`
    /// answers the hosting view anywhere), so the row's reach is read as its width: a row that takes the width it is offered, with its whole rectangle as its content
    /// shape (`rowMenu`, which the source check below holds every message row to), is where a right click opens the menu.
    private final class Measure { var size = CGSize.zero }

    private func size<V: View>(of row: V, offered width: CGFloat = 600) -> CGSize {
        let measure = Measure()
        let (host, window) = host(VStack(alignment: .leading, spacing: 0) { row.onGeometryChange(for: CGSize.self, of: \.size) { measure.size = $0 }; Spacer() }.frame(width: width, alignment: .leading), width: width)
        defer { withExtendedLifetime(window) {} }
        host.layoutSubtreeIfNeeded()
        // The size is reported on a later turn of the run loop: wait for it, with a bound.
        let end = Date().addingTimeInterval(5)
        while measure.size.width == 0, Date() < end { RunLoop.main.run(until: Date().addingTimeInterval(0.01)) }
        return measure.size
    }

    /// A short answer in a channel with a bot: its row is as wide as its words, so the room to the right of them is the empty part.
    private func shortAnswer() throws -> (fixture: ScrollFixture, message: Message, answer: AnswerGroup, thread: MessageThread) {
        var s = ScrollFixture()
        let prompt = s.put(2, s.alice, ["text": "Reply with only the word one"], to: s.bot)
        s.put(3, s.bot, [:], re: prompt)
        s.put(5, s.bot, ["thread": prompt.hex, "markdown": "one"], re: prompt)
        let channel = try XCTUnwrap(s.model.channels[s.channel])
        let thread = try XCTUnwrap(channel.threads[prompt.hex])
        let answer = try XCTUnwrap(ThreadRows.build(thread, isSystem: { _ in false }, isOpen: { _ in true }).lazy.compactMap { row -> AnswerGroup? in
            if case .segment(let answer) = row.content { answer } else { nil }
        }.first)
        return (s, try XCTUnwrap(channel.messages.first { $0.sender == s.alice }), answer, thread)
    }

    /// A short prompt, a short answer in the thread panel, in the conversation and a piece of the reply that has the exchange's menu only fill the width they are
    /// offered, so that a right click to the right of their words is on the row.
    func testAShortRowFillsTheWidthItIsOffered() throws {
        let (s, person, answer, thread) = try shortAnswer()
        let rows: [(String, AnyView)] = [
            ("a person's prompt", AnyView(MessageRow(model: s.model, icons: [:], message: person))),
            ("a person's prompt in the thread panel", AnyView(MessageRow(model: s.model, icons: [:], message: person, mark: .thread))),
            ("an answer in the thread panel", AnyView(AnswerRow(model: s.model, icons: [:], answer: answer, whole: thread.text(of: answer)))),
            ("an answer in the conversation", AnyView(Answered(model: s.model, icons: [:], thread: thread, prompt: person))),
            ("a piece of a reply", AnyView(Text("A short line").exchangeMenu(of: person.ref, in: thread, model: s.model))),
        ]
        for (name, row) in rows {
            // A row that draws only its words is a fraction of the 600 points; one that fills them is within a few points of it, whatever the OS rounds to.
            XCTAssertGreaterThan(size(of: row).width, 580, name)
        }
    }

    /// The text of a file under `Sources/` as lines.
    private func source(_ path: String) throws -> [String] {
        var app = URL(fileURLWithPath: #filePath)
        for _ in 0..<3 { app.deleteLastPathComponent() }
        return try String(contentsOf: app.appendingPathComponent("Sources/\(path)"), encoding: .utf8).components(separatedBy: "\n")
    }

    /// The code lines of `lines`, with their numbers: a comment names what it likes.
    private func code(_ lines: [String]) -> [(n: Int, line: String)] {
        lines.enumerated().filter { !$0.element.trimmingCharacters(in: .whitespaces).hasPrefix("//") }.map { ($0.offset + 1, $0.element) }
    }

    /// Every context menu of a message row goes through `rowMenu`, which gives the row its whole rectangle: a raw `.contextMenu` on a row is what left the empty part of a
    /// short one without a menu. The raw ones left in `Screens/` are the sidebar's and the window's own, and `rowMenu` itself.
    func testNoMessageRowAttachesAContextMenuOfItsOwn() throws {
        let screens = try FileManager.default.contentsOfDirectory(atPath: URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Sources/Screens").path).filter { $0.hasSuffix(".swift") }.sorted()
        XCTAssertGreaterThan(screens.count, 20, "the folder is found")
        var raw: Set<String> = [], seen = 0
        for name in screens {
            for (_, line) in code(try source("Screens/\(name)")) {
                if line.contains(".rowMenu") { seen += 1 }
                if line.contains(".contextMenu") { raw.insert(name) }
            }
        }
        XCTAssertEqual(raw, ["DeleteMenu.swift", "MainWindow.swift", "SidebarSections.swift"], "a message row's menu is `.rowMenu`; any other raw menu is named here, with the reason it is no message row")
        XCTAssertGreaterThanOrEqual(seen, 6, "the rows' menus are found")
    }

    /// The width test cannot tell a row with the whole rectangle as its content shape from one without it, so the helper's two parts are read.
    func testRowMenuGivesTheRowItsWidthAndItsWholeRectangle() throws {
        let lines = code(try source("Screens/DeleteMenu.swift"))
        let at = try XCTUnwrap(lines.firstIndex { $0.line.contains("func rowMenu") })
        let body = lines[at + 1].line
        XCTAssertTrue(body.contains("frame(maxWidth: .infinity"), "the row takes the width it is offered")
        XCTAssertTrue(body.contains(".contentShape(Rectangle())"), "and its whole rectangle takes the click")
        XCTAssertTrue(body.contains(".contextMenu"), "and the menu")
    }

    /// The hover band of a message block (the overhang, the margin, the gap before the answer) opens the prompt's menu, so what highlights as the message answers
    /// as it (#214, 9).
    func testTheBandOfAMessageBlockOpensThePromptsMenu() throws {
        let channel = code(try source("Screens/ChannelView.swift"))
        let band = try XCTUnwrap(channel.first { $0.line.contains(".modifier(MessageBand(") })
        XCTAssertTrue(band.line.contains("menu:"), "ChannelView.swift:\(band.n): the block hands its band the prompt's menu")
        let at = try XCTUnwrap(channel.firstIndex { $0.line.contains("struct MessageBand") })
        let taken = try XCTUnwrap(channel[at...].firstIndex { $0.line.contains(".padding(EdgeInsets(top: -") })
        XCTAssertTrue(channel[at..<taken].contains { $0.line.contains(".rowMenu") }, "the band's menu is on its padded shape, before the padding is taken back")
    }

    /// A headed fold's menu is on the head and the fold together, and a request card's is outside the indent that hangs it on the text's column (#214, 12): the
    /// order of modifiers is what decides what a right click reaches.
    func testThePanelsHeadedFoldAndRequestCardHaveTheMenuOverTheirWholeRow() throws {
        let panel = code(try source("Screens/ThreadPanel.swift"))
        let fold = try XCTUnwrap(panel.firstIndex { $0.line.contains("case .fold(let f) where row.showsHead") })
        XCTAssertTrue(panel[fold..<min(fold + 5, panel.count)].contains { $0.line.contains(".exchangeMenu(of: f.lines[0].prompt") }, "the headed fold: the menu is on its `HeadedLine`")
        let card = try XCTUnwrap(panel.firstIndex { $0.line.contains(".exchangeMenu(of: m.re") })
        XCTAssertTrue(panel[card - 1].line.contains(".padding(.leading, indent)"), "the request card: the menu comes after the indent")
    }

    // MARK: the menu

    private func message(copy: (() -> Void)?) throws -> (MessageTextView, NSWindow) {
        let (host, window) = host(MessageText(text: "First paragraph here.\n\nSecond paragraph.", open: { _ in }, copy: copy).designLines().frame(width: 400))
        return (try XCTUnwrap(textViews(in: host).first), window)
    }

    func testWithASelectionTheMenuOffersCopyAndCopyAsMarkdown() throws {
        var copied = 0
        let (view, window) = try message { copied += 1 }
        defer { withExtendedLifetime(window) {} }
        view.setSelectedRange(NSRange(location: 2, length: 8))
        let items = try XCTUnwrap(menu(of: view, at: NSPoint(x: 10, y: 10))).items
        XCTAssertEqual(items.map(\.title), ["Copy", "Copy as Markdown"])
        XCTAssertEqual(items[0].action, #selector(NSText.copy(_:)), "the selection, as Cmd-C copies it")
        XCTAssertTrue(items[0].target === view)
        XCTAssertTrue(NSApp.sendAction(try XCTUnwrap(items[1].action), to: items[1].target, from: items[1]))
        XCTAssertEqual(copied, 1, "the whole message's source, as the row's Copy copies it")
    }

    /// A right click that lands on a word selects it first (AppKit, measured on macOS 27.2.1 with a synthetic event), so the menu is built with that selection: a
    /// click on the empty room right of a shorter line is the case where nothing is selected.
    func testWithNoSelectionTheMenuOffersCopyAsMarkdownAlone() throws {
        var copied = 0
        let (view, window) = try message { copied += 1 }
        defer { withExtendedLifetime(window) {} }
        let empty = NSPoint(x: view.frame.width - 3, y: view.frame.height - 14)
        view.setSelectedRange(NSRange(location: 0, length: 0))
        let items = try XCTUnwrap(menu(of: view, at: empty)).items
        XCTAssertEqual(view.selectedRange().length, 0, "the click selected nothing")
        XCTAssertEqual(items.map(\.title), ["Copy as Markdown"])
        XCTAssertTrue(NSApp.sendAction(try XCTUnwrap(items[0].action), to: items[0].target, from: items[0]))
        XCTAssertEqual(copied, 1)
    }

    func testARightClickOnAWordSelectsItAndTheMenuOffersCopyOfIt() throws {
        let (view, window) = try message {}
        defer { withExtendedLifetime(window) {} }
        view.setSelectedRange(NSRange(location: 0, length: 0))
        let items = try XCTUnwrap(menu(of: view, at: NSPoint(x: 5, y: 10))).items
        XCTAssertEqual(view.selectedRange(), NSRange(location: 0, length: 5), "AppKit selects the word under a context click")
        XCTAssertEqual(items.map(\.title), ["Copy", "Copy as Markdown"])
    }

    func testARowWithNoCopyHasAnEmptyMenuAsBefore() throws {
        let (view, window) = try message(copy: nil)
        defer { withExtendedLifetime(window) {} }
        view.setSelectedRange(NSRange(location: 2, length: 8))
        XCTAssertEqual(try XCTUnwrap(menu(of: view, at: NSPoint(x: 10, y: 10))).items.count, 0)
    }

    func testTheMenuHasNoCopyLink() throws {
        let (host, window) = host(MessageText(text: "See [the notes](https://example.com/n) now.", open: { _ in }, copy: {}).designLines().frame(width: 400))
        defer { withExtendedLifetime(window) {} }
        let view = try XCTUnwrap(textViews(in: host).first)
        let at = (view.string as NSString).range(of: "notes")
        let rect = view.firstRect(forCharacterRange: at, actualRange: nil)
        let point = view.convert(view.window!.convertFromScreen(rect).origin, from: nil)
        let titles = try XCTUnwrap(menu(of: view, at: NSPoint(x: point.x + 2, y: point.y + 2))).items.map(\.title)
        XCTAssertFalse(titles.contains("Copy Link"), "a link's address is a placeholder")
        XCTAssertEqual(titles, ["Copy", "Copy as Markdown"], "the row's two items and no other of the text view's own")
    }

    func testALinkInAHostedTablesCellHasTheRowsCopy() throws {
        var copied = 0
        let table = "| Name | Link |\n|---|---|\n| a | [notes](https://example.com/n) |"
        let (host, window) = host(MessageText(text: table, open: { _ in }, copy: { copied += 1 }).designLines().frame(width: 400))
        defer { withExtendedLifetime(window) {} }
        func cellText(_ view: NSView) -> NSTextView? {
            (view as? NSTextView).flatMap { $0 is MessageTextView ? nil : $0 } ?? view.subviews.lazy.compactMap(cellText).first
        }
        let link = try XCTUnwrap(cellText(host), "the cell with a link is its own text view")
        let items = try XCTUnwrap(menu(of: link, at: NSPoint(x: 3, y: 3))).items
        XCTAssertEqual(items.map(\.title), ["Copy as Markdown"], "the text view's own Copy is the selection's, so this one is named for what it copies")
        XCTAssertTrue(NSApp.sendAction(try XCTUnwrap(items[0].action), to: items[0].target, from: items[0]))
        XCTAssertEqual(copied, 1)
    }

    // MARK: the Delete item (deletion design 3.8)

    func testAnExtraItemFollowsTheCopiesAfterASeparatorAndRunsItsAction() throws {
        var ran = 0
        let (host, window) = host(MessageText(text: "First paragraph here.", open: { _ in }, copy: {}, extra: MenuEntry(title: "Delete…") { ran += 1 }).designLines().frame(width: 400))
        defer { withExtendedLifetime(window) {} }
        let view = try XCTUnwrap(textViews(in: host).first)
        view.setSelectedRange(NSRange(location: 0, length: 0))
        let items = try XCTUnwrap(menu(of: view, at: NSPoint(x: view.frame.width - 3, y: view.frame.height - 14))).items
        XCTAssertEqual(items.map(\.title).suffix(3), ["Copy as Markdown", "", "Delete…"], "after the copies, which a click on a word makes two")
        XCTAssertTrue(items[items.count - 2].isSeparatorItem)
        let delete = try XCTUnwrap(items.last)
        XCTAssertTrue(NSApp.sendAction(try XCTUnwrap(delete.action), to: delete.target, from: delete))
        XCTAssertEqual(ran, 1)
    }

    /// The right click on a message's text: the row's menu offers `Delete…` on a message of the person's devices, `Delete Thread…` on a thread's root, and nothing on another's.
    func testTheRowOffersDeleteWhereThePersonsDevicesWroteTheMessage() throws {
        var s = ScrollFixture()
        let root = s.put(2, s.alice, ["text": "Hello bot"], to: s.bot)
        let answer = s.put(1, s.bot, ["thread": root.hex, "markdown": "Hello person"], re: root)
        let stranger = s.put(1, Data(repeating: 9, count: 32), ["markdown": "Hello from nobody"])
        var model = s.model
        model.setOwnDevices([s.alice])
        func titles(_ ref: MessageRef) throws -> [String] {
            let message = try XCTUnwrap(model.channels[s.channel]?.messages.first { $0.ref == ref })
            let (host, window) = host(MessageRow(model: model, icons: [:], message: message).environment(\.botDevices, [s.bot]).environment(\.personDevices, [s.alice, s.bot]).environment(\.deletions, DeletionModel()))
            defer { withExtendedLifetime(window) {} }
            let view = try XCTUnwrap(textViews(in: host).first)
            view.setSelectedRange(NSRange(location: 0, length: 0))
            return try XCTUnwrap(menu(of: view, at: NSPoint(x: view.frame.width - 3, y: view.frame.height - 14))).items.map(\.title)
        }
        XCTAssertEqual(try titles(root).suffix(3), ["Copy as Markdown", "", "Delete Thread…"])
        XCTAssertEqual(try titles(answer).suffix(3), ["Copy as Markdown", "", "Delete…"], "a bot's message")
        XCTAssertEqual(try titles(stranger).suffix(1), ["Copy as Markdown"], "not one of the person's devices: no Delete")
    }

    // MARK: the row's own menu item

    func testARowsMenuItemIsCopyAsMarkdownWhereTheTextViewDrawsTheBodyAndCopyWhereItDoesNot() {
        let text = Body.text(markdown: "hello", say: nil)
        XCTAssertEqual(MessageRow.copyTitle(of: text, isBot: true), "Copy as Markdown", "a bot's text")
        XCTAssertEqual(MessageRow.copyTitle(of: text, isBot: false), "Copy as Markdown", "a person's text")
        XCTAssertEqual(MessageRow.copyTitle(of: .prompt(text: "go"), isBot: false), "Copy as Markdown", "a person's prompt")
        XCTAssertEqual(MessageRow.copyTitle(of: .answer(markdown: "done"), isBot: true), "Copy", "a bot's body that is no text keeps its code spans only")
        XCTAssertEqual(MessageRow.copyTitle(of: .file(title: "a.txt"), isBot: true), "Copy", "a file row")
        XCTAssertEqual(MessageRow.copyTitle(of: .unreadable, isBot: false), "Copy", "an unreadable row")
    }
}
