// The composer's field in a window (#129, #167): it holds the model's Markdown as rich text and tells the model Markdown back, and the first line of its
// text starts after the bot's chip while the lines after it start under the chip.
import AppKit
import Conversation
import DesignSystem
import Foundation
import ProtocolHost
@testable import Relay
@testable import Screens
import SwiftUI
import XCTest

@MainActor
final class ComposerFieldTests: XCTestCase {
    private let channel = Data(repeating: 0x3F, count: 32), mini = Data(repeating: 2, count: 32)
    private var outcome: SendOutcome = .queued(name: Data(repeating: 0xE1, count: 16))

    private func model(label: Bool = true, named: String? = nil) -> ComposerModel {
        var state = DevicesState()
        state.rows = [DeviceRow(id: mini, kind: .bot, label: named, shortForm: "", adder: .none, position: 2, active: true, isThisMac: false, seenAt: nil,
                                onlyHolderEpochs: 0, addedWhileRemoving: false)]
        let model = ComposerModel(channel: channel, thread: nil, conversation: ConversationModel(reading: ReadingModel()), devices: DevicesModel(state: state)) { [self] _, _ in outcome }
        if label {
            model.edited("@")
            model.pick(mini)
        }
        return model
    }

    /// The composer in a window, laid out, and its field.
    private func show(_ model: ComposerModel) throws -> (window: NSWindow, field: NSTextView) {
        _ = NSApplication.shared
        _ = PardnerFonts.register()
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 360, height: 240), styleMask: [.titled], backing: .buffered, defer: false)
        window.contentView = NSHostingView(rootView: ComposerView(model: model).frame(width: 360, height: 240))
        settle(window)
        return (window, try XCTUnwrap(Self.field(in: window.contentView!)))
    }

    /// Lays the window out, which also runs the SwiftUI update that an edit of the model asks for. It runs no run loop: a turn of the main window's run loop costs
    /// 0.05 to 0.2 s, and three of them after each step made this suite last 111 s (#230). What comes on a later turn is waited for on its condition, with `wait`.
    private func settle(_ window: NSWindow) {
        window.contentView?.layoutSubtreeIfNeeded()
    }

    /// Runs the main loop until `done`, for at most `seconds`, and fails with `message` when the bound passes: what a view draws after an offset is written
    /// comes on a later turn of the run loop. It returns at once when `done` already holds.
    private func wait(_ message: String, seconds: Double = 5, until done: () throws -> Bool, file: StaticString = #filePath, line: UInt = #line) rethrows {
        let end = Date().addingTimeInterval(seconds)
        while try !done() {
            if Date() >= end { return XCTFail("gave up after \(seconds) s: \(message)", file: file, line: line) }
            RunLoop.main.run(until: Date().addingTimeInterval(0.01))
        }
    }

    private static func field(in view: NSView) -> NSTextView? {
        if let field = view as? NSTextView { return field }
        return view.subviews.lazy.compactMap { field(in: $0) }.first
    }

    private func indent(_ field: NSTextView, at index: Int) -> CGFloat {
        (field.textStorage!.attribute(.paragraphStyle, at: index, effectiveRange: nil) as! NSParagraphStyle).firstLineHeadIndent
    }

    func testTheFirstLineStartsAfterTheChipAndTheNextLinesUnderIt() throws {
        let model = model()
        let (window, field) = try show(model)
        field.insertText("one two three four five six seven eight nine ten eleven twelve thirteen", replacementRange: NSRange(location: NSNotFound, length: 0))
        settle(window)
        let layout = try XCTUnwrap(field.layoutManager)
        var range = NSRange()
        let first = layout.lineFragmentUsedRect(forGlyphAt: 0, effectiveRange: &range)
        let last = layout.lineFragmentUsedRect(forGlyphAt: layout.numberOfGlyphs - 1, effectiveRange: nil)
        XCTAssertGreaterThan(first.minX, 20, "the text starts after the chip")
        XCTAssertLessThan(range.length, layout.numberOfGlyphs, "the text wraps")
        XCTAssertEqual(last.minX, 0, accuracy: 0.5, "and its next lines start under the chip")
        XCTAssertEqual(model.text, field.string)
    }

    func testAnEmptyFieldKeepsTheChipsRoomForTheCaret() throws {
        let (window, field) = try show(model())
        field.insertText("a", replacementRange: NSRange(location: NSNotFound, length: 0))
        field.setSelectedRange(NSRange(location: 0, length: 1))
        field.deleteBackward(nil)
        settle(window)
        XCTAssertEqual(field.string, "")
        XCTAssertGreaterThan((field.typingAttributes[.paragraphStyle] as! NSParagraphStyle).firstLineHeadIndent, 20)
    }

    func testAChipFreeFieldHasNoIndent() throws {
        let (window, field) = try show(model(label: false))
        field.insertText("a", replacementRange: NSRange(location: NSNotFound, length: 0))
        settle(window)
        XCTAssertEqual(indent(field, at: 0), 0)
    }

    func testOnlyTheFirstParagraphIsIndented() throws {
        let (window, field) = try show(model())
        field.insertText("one", replacementRange: NSRange(location: NSNotFound, length: 0))
        field.insertNewlineIgnoringFieldEditor(nil)
        field.insertText("two", replacementRange: NSRange(location: NSNotFound, length: 0))
        settle(window)
        XCTAssertGreaterThan(indent(field, at: 0), 20)
        XCTAssertEqual(indent(field, at: 4), 0)
    }

    /// Gives the model `markdown` as a failed send does: the text comes back to an empty field, which then reads it as Markdown.
    private func restore(_ markdown: String, in model: ComposerModel) {
        model.edited(markdown)
        outcome = .notSaved
        model.submit()
        let end = Date().addingTimeInterval(5)
        while model.text != markdown, Date() < end { RunLoop.main.run(until: Date().addingTimeInterval(0.01)) }
        outcome = .queued(name: Data(repeating: 0xE1, count: 16))
    }

    func testATextAFailedSendGivesBackReadsAsRichTextAndTheFieldDoesNotTurnItBack() throws {
        let model = model(label: false)
        let (window, field) = try show(model)
        restore("a **b**", in: model)
        settle(window)
        XCTAssertEqual(field.string, "a b")
        XCTAssertNotNil(field.textStorage!.attribute(.composerStrong, at: 2, effectiveRange: nil))
        XCTAssertEqual(model.text, "a **b**", "the model keeps the Markdown it was given until the person edits")
    }

    func testATextThatDoesNotReadBackAsItWasIsGivenBackAsTyped() throws {
        for typed in ["fix __init__.py", "a\n\nb", "  x", " /cmd", "* item", "3. third", "x &amp; y", "a\\_b"] {
            let model = model(label: false)
            let (window, field) = try show(model)
            restore(typed, in: model)
            settle(window)
            XCTAssertEqual(field.string, typed)
            XCTAssertNil(field.textStorage!.attribute(.composerStrong, at: 0, effectiveRange: nil), typed)
            XCTAssertNil(field.textStorage!.attribute(.composerBlock, at: 0, effectiveRange: nil), typed)
            XCTAssertEqual(model.text, typed)
            field.insertText("!", replacementRange: NSRange(location: (typed as NSString).length, length: 0))
            XCTAssertEqual(model.text, typed + "!", "the first edit sends what is there")
        }
    }

    func testAnyOtherTextTheModelSetsIsGivenAsTypedAndNeverRead() throws {
        // The bot's suggestion goes through `edited`, as a typed text does.
        let model = model(label: false)
        let (window, field) = try show(model)
        model.edited("use **bold** or __init__.py")
        settle(window)
        XCTAssertEqual(field.string, "use **bold** or __init__.py")
        XCTAssertNil(field.textStorage!.attribute(.composerStrong, at: 5, effectiveRange: nil))
        XCTAssertEqual(model.text, "use **bold** or __init__.py")
    }

    func testTheTextAfterAMentionKeepsItsFormattingWhenItReadsBackAsItWas() throws {
        for (markdown, shown, strong) in [("**hello**", "hello", true), ("__init__.py", "__init__.py", false)] {
            let model = model(label: false, named: "mini")
            let (window, field) = try field(markdown, in: model)
            // The text typed at the start of a bold text is bold unless the tool is turned off there.
            field.setSelectedRange(NSRange(location: 0, length: 0))
            field.typingAttributes = ComposerMarkdown.base(firstLineIndent: 0)
            field.insertText("@mini ", replacementRange: NSRange(location: NSNotFound, length: 0))
            settle(window)
            XCTAssertNotNil(model.label, markdown)
            XCTAssertEqual(field.string, shown)
            XCTAssertEqual(field.textStorage!.attribute(.composerStrong, at: 0, effectiveRange: nil) != nil, strong, markdown)
            XCTAssertEqual(model.text, markdown)
        }
    }

    func testTypedTextReachesTheModelAsMarkdown() throws {
        let model = model(label: false)
        let (window, field) = try show(model)
        field.insertText("__init__.py", replacementRange: NSRange(location: NSNotFound, length: 0))
        settle(window)
        XCTAssertEqual(model.text, "__init__.py")
        field.textStorage!.addAttribute(.composerStrong, value: true, range: NSRange(location: 2, length: 4))
        field.didChangeText()
        XCTAssertEqual(model.text, "__**init**__.py")
    }

    // MARK: what comes in from outside

    /// A drop of `board` at the start of the field.
    @MainActor private final class Drop: NSObject, @preconcurrency NSDraggingInfo {
        let draggingPasteboard: NSPasteboard
        let window: NSWindow?
        let draggingLocation: NSPoint
        init(_ board: NSPasteboard, in window: NSWindow?, at location: NSPoint = NSPoint(x: 1, y: 235)) { (draggingPasteboard, self.window, draggingLocation) = (board, window, location) }
        var draggingDestinationWindow: NSWindow? { window }
        var draggingSourceOperationMask: NSDragOperation { .copy }
        var draggedImageLocation: NSPoint { draggingLocation }
        var draggedImage: NSImage? { nil }
        var draggingSource: Any? { nil }
        var draggingSequenceNumber: Int { 1 }
        var draggingFormation: NSDraggingFormation = .default
        var animatesToDestination = false
        var numberOfValidItemsForDrop = 1
        var springLoadingHighlight: NSSpringLoadingHighlight { .none }
        func slideDraggedImage(to screenPoint: NSPoint) {}
        func enumerateDraggingItems(options enumOpts: NSDraggingItemEnumerationOptions, for view: NSView?, classes classArray: [AnyClass],
                                    searchOptions: [NSPasteboard.ReadingOptionKey: Any], using block: (NSDraggingItem, Int, UnsafeMutablePointer<ObjCBool>) -> Void) {}
        func resetSpringLoading() {}
    }

    func testARichTextDropGivesPlainText() throws {
        let (window, field) = try show(model(label: false))
        let rich = NSAttributedString(string: "dropped", attributes: [.underlineStyle: 1, .foregroundColor: NSColor.red, .font: NSFont.boldSystemFont(ofSize: 20),
                                                                      .link: URL(string: "https://example.com")!])
        let board = board()
        board.setData(try rich.data(from: NSRange(location: 0, length: rich.length), documentAttributes: [.documentType: NSAttributedString.DocumentType.rtf]), forType: .rtf)
        board.setString("dropped", forType: .string)
        let drop = Drop(board, in: window)
        XCTAssertTrue(field.performDragOperation(drop))
        settle(window)
        XCTAssertEqual(field.string, "dropped")
        let attributes = field.textStorage!.attributes(at: 0, effectiveRange: nil)
        XCTAssertNil(attributes[.underlineStyle])
        XCTAssertNil(attributes[.link], "a link is the person's to make, with the tool")
        XCTAssertEqual(attributes[.foregroundColor] as? NSColor, NSColor(PardnerColor.text))
        XCTAssertEqual((attributes[.font] as? NSFont)?.pointSize, 14)
    }

    private func board(_ text: String? = nil) -> NSPasteboard {
        let board = NSPasteboard(name: NSPasteboard.Name("pardner-test-drop-\(UUID().uuidString)"))
        // A named board lives in the pasteboard server until it is released.
        addTeardownBlock { board.releaseGlobally() }
        board.clearContents()
        if let text { board.setString(text, forType: .string) }
        return board
    }

    func testATextDroppedInABlockTakesTheBlock() throws {
        // At the start of a list item, and inside a code line: what is dropped is a part of the block, as what is pasted is.
        for (markdown, character, dropped, expected) in [("- item", 0, "Hello", "- Helloitem"), ("```\nabcd\n```", 2, "x\ny", "```\nabx\nycd\n```"),
                                                          ("> quoted", 3, "x", "> quoxted"), ("# Title", 0, "A", "# ATitle")] {
            let model = model(label: false)
            let (window, field) = try field(markdown, in: model)
            let rect = field.layoutManager!.boundingRect(forGlyphRange: NSRange(location: character, length: 1), in: field.textContainer!)
            let origin = field.textContainerOrigin
            let at = field.convert(NSPoint(x: rect.minX + origin.x + 1, y: rect.midY + origin.y), to: nil)
            XCTAssertTrue(field.performDragOperation(Drop(board(dropped), in: window, at: at)))
            settle(window)
            XCTAssertEqual(model.text, expected, markdown)
        }
    }

    func testATextDroppedAtTheEndTakesTheLastParagraphsBlockNotTheCaretsOne() throws {
        // The caret in a list item, the drop after the last plain paragraph: the drop point decides, not the caret.
        let model = model(label: false)
        let (window, field) = try field("- item\n\nplain", in: model)
        field.setSelectedRange(NSRange(location: 2, length: 0))
        XCTAssertNotNil(field.typingAttributes[.composerBlock], "the caret is in the list item")
        let last = (field.string as NSString).length - 1
        let rect = field.layoutManager!.boundingRect(forGlyphRange: NSRange(location: last, length: 1), in: field.textContainer!)
        let origin = field.textContainerOrigin
        let at = field.convert(NSPoint(x: rect.maxX + origin.x + 20, y: rect.midY + origin.y), to: nil)
        XCTAssertEqual(field.characterIndexForInsertion(at: field.convert(at, from: nil)), (field.string as NSString).length, "the drop is at the end")
        XCTAssertTrue(field.performDragOperation(Drop(board("x\ny"), in: window, at: at)))
        settle(window)
        XCTAssertEqual(model.text, "- item\n\nplainx\ny")
    }

    func testTheContextMenuOffersNoFontItems() throws {
        let (window, field) = try show(model(label: false))
        field.insertText("hello", replacementRange: NSRange(location: NSNotFound, length: 0))
        field.setSelectedRange(NSRange(location: 0, length: 3))
        let event = try XCTUnwrap(NSEvent.mouseEvent(with: .rightMouseDown, location: NSPoint(x: 10, y: 10), modifierFlags: [], timestamp: 0,
                                                     windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1))
        func actions(_ menu: NSMenu) -> [Selector] { menu.items.flatMap { [$0.action].compactMap { $0 } + ($0.submenu.map(actions) ?? []) } }
        let all = actions(try XCTUnwrap(field.menu(for: event)))
        XCTAssertTrue(all.contains(#selector(NSTextView.pasteAsPlainText(_:))), "the menu is the field's")
        for font in [#selector(NSFontManager.addFontTrait(_:)), #selector(NSText.underline(_:)), #selector(NSTextView.outline(_:))] {
            XCTAssertFalse(all.contains(font), "\(font)")
        }
    }

    /// How many pixels of the window's content are the chip's background (`agent-soft`, light).
    private func chipPixels(in window: NSWindow) throws -> Int {
        let view = try XCTUnwrap(window.contentView)
        let rep = try XCTUnwrap(view.bitmapImageRepForCachingDisplay(in: view.bounds))
        view.cacheDisplay(in: view.bounds, to: rep)
        var count = 0
        for x in 0..<rep.pixelsWide { for y in 0..<rep.pixelsHigh {
            guard let pixel = rep.colorAt(x: x, y: y) else { continue }
            if abs(pixel.redComponent - 230 / 255) + abs(pixel.greenComponent - 208 / 255) + abs(pixel.blueComponent - 160 / 255) < 0.02 { count += 1 }
        } }
        return count
    }

    func testTheChipScrollsAwayWithTheFirstLineOfALongText() throws {
        let (window, field) = try show(model())
        window.appearance = NSAppearance(named: .aqua)
        field.insertText((1...14).map { "line \($0)" }.joined(separator: "\n"), replacementRange: NSRange(location: NSNotFound, length: 0))
        let clip = try XCTUnwrap(field.enclosingScrollView?.contentView)
        field.scrollToBeginningOfDocument(nil)
        settle(window)
        // The typing left the text scrolled to its end: the top is reached, and the chip drawn there, on a later turn.
        try wait("the text was scrolled to its beginning and the chip is drawn there") { try clip.bounds.origin.y <= 0 && chipPixels(in: window) > 100 }
        XCTAssertGreaterThan(try chipPixels(in: window), 100, "at the top the chip is drawn")
        field.scrollToEndOfDocument(nil)
        // The offset reaches the chip on a later turn: the bounds notification comes while the scroll view lays out, and the offset is written after it.
        try wait("the chip is drawn after the text was scrolled to its end") { try clip.bounds.origin.y > 0 && chipPixels(in: window) == 0 }
        XCTAssertEqual(try chipPixels(in: window), 0, "scrolled down it is gone, and does not cover the line that is there")
    }

    /// The bounds notification comes while the scroll view lays out, where SwiftUI state is not written.
    func testTheScrollOffsetIsWrittenAfterTheNotification() {
        var written: CGFloat = 0
        let field = ComposerField(model: model(label: false), height: .constant(0), scroll: Binding(get: { written }, set: { written = $0 }), drop: .constant(0))
        let clip = NSClipView()
        clip.bounds.origin.y = 30
        ComposerField.Coordinator(field).clipMoved(Notification(name: NSView.boundsDidChangeNotification, object: clip))
        XCTAssertEqual(written, 0, "not in the notification")
        RunLoop.main.run(until: Date().addingTimeInterval(0.05))
        XCTAssertEqual(written, 30)
    }

    // MARK: the tools

    /// A field that holds `markdown`, with `selecting` (a substring of its text) selected.
    private func field(_ markdown: String, selecting: String? = nil, in model: ComposerModel) throws -> (NSWindow, ComposerTextView) {
        let (window, field) = try show(model)
        restore(markdown, in: model)
        settle(window)
        window.makeFirstResponder(field)
        if let selecting { field.setSelectedRange((field.string as NSString).range(of: selecting)) }
        return (window, field as! ComposerTextView)
    }

    func testEachInlineToolMarksTheSelectionAndTakesItAwayAgain() throws {
        for (format, markdown) in [(ComposerFormat.strong, "one **two** three"), (.emphasis, "one *two* three"), (.strike, "one ~~two~~ three"), (.code, "one `two` three")] {
            let model = model(label: false)
            let (window, field) = try field("one two three", selecting: "two", in: model)
            model.format(format, nil)
            settle(window)
            XCTAssertEqual(model.text, markdown)
            XCTAssertTrue(model.active.contains(format))
            model.format(format, nil)
            settle(window)
            XCTAssertEqual(model.text, "one two three")
            XCTAssertFalse(field.activeFormats().contains(format))
        }
    }

    func testAToolOnTheCaretMarksWhatIsTypedNext() throws {
        let model = model(label: false)
        let (window, field) = try field("one", in: model)
        field.setSelectedRange(NSRange(location: 3, length: 0))
        model.format(.strong, nil)
        XCTAssertTrue(model.active.contains(.strong))
        field.insertText(" two", replacementRange: NSRange(location: NSNotFound, length: 0))
        settle(window)
        XCTAssertEqual(model.text, "one **two**")
        // The tool again ends the mark for what is typed after it.
        model.format(.strong, nil)
        field.insertText(" three", replacementRange: NSRange(location: NSNotFound, length: 0))
        settle(window)
        XCTAssertEqual(model.text, "one **two** three")
    }

    func testABlockToolSetsTheCaretsParagraphAndTakesItAwayAgain() throws {
        for (block, markdown) in [(ComposerMarkdown.Block.bullet, "- two"), (.number, "1. two"), (.quote, "> two"), (.code, "```\ntwo\n```"), (.h1, "# two"), (.h3, "### two")] {
            let model = model(label: false)
            let (window, field) = try field("one\ntwo\nthree", in: model)
            field.setSelectedRange(NSRange(location: 5, length: 0))
            model.format(.block(block), nil)
            settle(window)
            XCTAssertEqual(model.text, "one\n\n" + markdown + "\n\nthree")
            XCTAssertTrue(model.active.contains(.block(block)))
            model.format(.block(block), nil)
            settle(window)
            XCTAssertEqual(model.text, "one\ntwo\nthree")
        }
    }

    func testABlockToolTakesEveryParagraphTheSelectionTouches() throws {
        let model = model(label: false)
        let (window, field) = try field("one\ntwo\nthree", in: model)
        field.setSelectedRange(NSRange(location: 2, length: 5))
        model.format(.block(.number), nil)
        settle(window)
        XCTAssertEqual(model.text, "1. one\n2. two\n\nthree")
        model.format(.block(nil), nil)
        settle(window)
        XCTAssertEqual(model.text, "one\ntwo\nthree")
    }

    func testHeadingsSwapAndNormalClearsThem() throws {
        let model = model(label: false)
        let (window, field) = try field("title", in: model)
        model.format(.block(.h1), nil)
        model.format(.block(.h2), nil)
        settle(window)
        XCTAssertEqual(model.text, "## title")
        XCTAssertTrue(field.activeFormats().contains(.block(.h2)))
        model.format(.block(nil), nil)
        settle(window)
        XCTAssertEqual(model.text, "title")
    }

    func testABlockToolOnAnEmptyLastParagraphSetsTheNextTypedLine() throws {
        let model = model(label: false)
        let (window, field) = try field("a", in: model)
        field.setSelectedRange(NSRange(location: 1, length: 0))
        field.insertNewlineIgnoringFieldEditor(nil)
        model.format(.block(.bullet), nil)
        field.insertText("b", replacementRange: NSRange(location: NSNotFound, length: 0))
        settle(window)
        XCTAssertEqual(model.text, "a\n\n- b")
    }

    func testALinkIsSetOnTheSelectionTakenAwayAtTheCaretOrTypedAsItsOwnText() throws {
        let model = model(label: false)
        let (window, field) = try field("see the site now", selecting: "the site", in: model)
        let url = try XCTUnwrap(ComposerFormat.address("example.com/a"))
        XCTAssertEqual(url.absoluteString, "https://example.com/a")
        model.format(.link, url)
        settle(window)
        XCTAssertEqual(model.text, "see [the site](https://example.com/a) now")
        field.setSelectedRange(NSRange(location: 6, length: 0))
        XCTAssertTrue(field.activeFormats().contains(.link))
        model.format(.link, nil)
        settle(window)
        XCTAssertEqual(model.text, "see the site now")
        field.setSelectedRange(NSRange(location: 3, length: 0))
        model.format(.link, url)
        settle(window)
        XCTAssertEqual(model.text, "see[https://example.com/a](https://example.com/a) the site now")
    }

    func testOnlyAWebAddressMakesALink() {
        for typed in ["", "not a link", "ftp://example.com", "javascript:alert(1)", "https://"] { XCTAssertNil(ComposerFormat.address(typed), typed) }
        XCTAssertNotNil(ComposerFormat.address(" http://example.com/x "))
    }

    func testOneUndoTakesAToolBack() throws {
        let model = model(label: false)
        let (window, field) = try field("one two three", selecting: "two", in: model)
        model.format(.strong, nil)
        settle(window)
        XCTAssertEqual(model.text, "one **two** three")
        field.undoManager?.undo()
        settle(window)
        XCTAssertEqual(model.text, "one two three")
    }

    func testCommandBAndCommandIDoBoldAndItalic() throws {
        let model = model(label: false)
        let (window, field) = try field("one two three", selecting: "two", in: model)
        func press(_ key: String) -> Bool {
            let event = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: .command, timestamp: 0, windowNumber: window.windowNumber, context: nil,
                                         characters: key, charactersIgnoringModifiers: key, isARepeat: false, keyCode: 0)!
            return field.performKeyEquivalent(with: event)
        }
        XCTAssertTrue(press("b"))
        XCTAssertTrue(press("i"))
        settle(window)
        XCTAssertEqual(model.text, "one ***two*** three")
        XCTAssertFalse(press("u"), "no underline")
    }

    func testShiftReturnInAListAddsAnItemAndOnAnEmptyItemEndsTheList() throws {
        let model = model(label: false)
        let (window, field) = try field("- a", in: model)
        field.setSelectedRange(NSRange(location: 1, length: 0))
        XCTAssertFalse(field.insertLineInBlock(), "the field's own newline carries the item on")
        field.insertNewline(nil)
        field.insertText("b", replacementRange: NSRange(location: NSNotFound, length: 0))
        settle(window)
        XCTAssertEqual(model.text, "- a\n- b")
        field.insertNewline(nil)
        XCTAssertTrue(field.insertLineInBlock(), "an empty item ends the list")
        field.insertText("c", replacementRange: NSRange(location: NSNotFound, length: 0))
        settle(window)
        XCTAssertEqual(model.text, "- a\n- b\n\nc")
    }

    func testShiftReturnInACodeBlockAddsALineAndAfterAHeadingStartsAParagraph() throws {
        let model = model(label: false)
        let (window, field) = try field("```\none\n```", in: model)
        field.setSelectedRange(NSRange(location: 3, length: 0))
        XCTAssertFalse(field.insertLineInBlock())
        field.insertNewline(nil)
        field.insertText("two", replacementRange: NSRange(location: NSNotFound, length: 0))
        settle(window)
        XCTAssertEqual(model.text, "```\none\ntwo\n```")
        let (window2, heading) = try self.field("# title", in: self.model(label: false))
        heading.setSelectedRange(NSRange(location: 5, length: 0))
        XCTAssertTrue(heading.insertLineInBlock())
        heading.insertText("body", replacementRange: NSRange(location: NSNotFound, length: 0))
        settle(window2)
        XCTAssertEqual(ComposerMarkdown.markdown(from: heading.textStorage!), "# title\n\nbody")
    }

    func testRemoveLinkWorksAtTheCaretRightAfterALink() throws {
        let model = model(label: false)
        let (window, field) = try field("see [the site](https://example.com/a) now", in: model)
        field.setSelectedRange(NSRange(location: 12, length: 0))
        XCTAssertTrue(field.activeFormats().contains(.link), "the row says the caret is in the link")
        model.format(.link, nil)
        settle(window)
        XCTAssertEqual(model.text, "see the site now", "and the tool takes it away")
    }

    func testRemoveLinkTakesAWholeLinkOffMixedStyles() throws {
        // A link over bold and plain text, which the tool makes (reading Markdown gives a link no bold inside it).
        let model2 = model(label: false)
        let (window2, mixed) = try field("a **b** c", selecting: "a b c", in: model2)
        model2.format(.link, try XCTUnwrap(ComposerFormat.address("example.com/a")))
        settle(window2)
        XCTAssertEqual(model2.text, "[a **b** c](https://example.com/a)")
        mixed.setSelectedRange(NSRange(location: 3, length: 0))
        model2.format(.link, nil)
        settle(window2)
        XCTAssertEqual(model2.text, "a **b** c", "a link over bold and plain text goes whole")
    }

    func testABlockToolTurnedOnInAnEmptyFieldTurnsOffAgain() throws {
        let model = model(label: false)
        let (window, field) = try field("", in: model)
        model.format(.block(.bullet), nil)
        XCTAssertTrue(model.active.contains(.block(.bullet)))
        model.format(.block(.bullet), nil)
        XCTAssertTrue(model.active.contains(.block(nil)), "the second click takes it off")
        field.insertText("x", replacementRange: NSRange(location: NSNotFound, length: 0))
        settle(window)
        XCTAssertEqual(model.text, "x")
    }

    func testABlockToolOverAllOfAListAndItsEmptyLastLineTakesTheListOff() throws {
        let model = model(label: false)
        let (window, field) = try field("- a", in: model)
        field.setSelectedRange(NSRange(location: 1, length: 0))
        field.insertNewline(nil)
        field.selectAll(nil)
        model.format(.block(.bullet), nil)
        settle(window)
        XCTAssertNil(ComposerMarkdown.block(in: field.textStorage!, at: 0), "the first item is no item")
        XCTAssertFalse(model.text.contains("- "), model.text)
    }

    func testATextTypedAfterALinkIsNotPartOfIt() throws {
        let model = model(label: false)
        let (window, field) = try field("see the site", selecting: "the site", in: model)
        model.format(.link, try XCTUnwrap(ComposerFormat.address("example.com/a")))
        field.setSelectedRange(NSRange(location: 12, length: 0))
        field.insertText(" now", replacementRange: NSRange(location: NSNotFound, length: 0))
        settle(window)
        XCTAssertEqual(model.text, "see [the site](https://example.com/a) now")
        // A link typed as its own text, at a caret.
        let model2 = self.model(label: false)
        let (window2, field2) = try self.field("a ", in: model2)
        field2.setSelectedRange(NSRange(location: 2, length: 0))
        model2.format(.link, try XCTUnwrap(ComposerFormat.address("example.com")))
        field2.insertText(" more", replacementRange: NSRange(location: NSNotFound, length: 0))
        settle(window2)
        XCTAssertEqual(model2.text, "a [https://example.com](https://example.com) more")
    }

    func testAClickOnALinkInTheFieldDoesNotOpenIt() throws {
        let (_, field) = try show(model(label: false))
        // `NSTextView` opens the link itself, in the browser, unless its delegate says it handled the click.
        XCTAssertEqual(field.delegate?.textView?(field, clickedOnLink: URL(string: "https://example.com")!, at: 0), true)
    }

    func testShiftReturnAfterAHeadingWithTextBelowStartsAPlainParagraph() throws {
        let model = model(label: false)
        let (window, field) = try field("# title\n\nbody", in: model)
        field.setSelectedRange(NSRange(location: 5, length: 0))
        XCTAssertTrue(field.insertLineInBlock())
        settle(window)
        XCTAssertEqual(field.string, "title\n\nbody")
        XCTAssertEqual(ComposerMarkdown.block(in: field.textStorage!, at: 0), .h1)
        XCTAssertNil(ComposerMarkdown.block(in: field.textStorage!, at: 6), "the new line is a plain paragraph")
        XCTAssertFalse(model.text.contains("# \n"), model.text)
    }

    func testABlockToolTakesOnlyTheParagraphsASelectionReachesInto() throws {
        let model = model(label: false)
        let (window, field) = try field("a\nb", in: model)
        field.setSelectedRange(NSRange(location: 1, length: 2))
        model.format(.block(.bullet), nil)
        settle(window)
        XCTAssertEqual(model.text, "a\n\n- b", "the selection starts at the end of the first line")
    }

    /// Key events through the application, so that the field's delegate sees the event a key press makes current.
    private func press(_ characters: String, keyCode: UInt16, flags: NSEvent.ModifierFlags, in window: NSWindow) throws {
        let event = try XCTUnwrap(NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: flags, timestamp: ProcessInfo.processInfo.systemUptime,
                                                   windowNumber: window.windowNumber, context: nil, characters: characters, charactersIgnoringModifiers: characters.lowercased(),
                                                   isARepeat: false, keyCode: keyCode))
        window.makeKeyAndOrderFront(nil)
        window.makeFirstResponder(window.firstResponder)
        NSApp.postEvent(event, atStart: true)
        let next = try XCTUnwrap(NSApp.nextEvent(matching: .any, until: Date().addingTimeInterval(1), inMode: .default, dequeue: true))
        NSApp.sendEvent(next)
    }

    func testTheRowFollowsShiftReturnThatEndsAList() throws {
        let model = model(label: false)
        let (window, field) = try field("- a", in: model)
        field.setSelectedRange(NSRange(location: 1, length: 0))
        try press("\r", keyCode: 36, flags: .shift, in: window)
        XCTAssertEqual(field.string, "a\n", "the first Shift-Return adds an item")
        XCTAssertTrue(model.active.contains(.block(.bullet)))
        try press("\r", keyCode: 36, flags: .shift, in: window)
        settle(window)
        XCTAssertTrue(model.active.contains(.block(nil)), "the second ends the list, and the row says so")
        XCTAssertFalse(model.active.contains(.block(.bullet)))
    }

    func testCommandBAndCommandIWorkWithCapsLockOn() throws {
        let model = model(label: false)
        let (window, field) = try field("one two three", selecting: "two", in: model)
        for (key, flags) in [("B", NSEvent.ModifierFlags([.command, .capsLock])), ("I", [.command, .capsLock, .numericPad])] {
            let event = try XCTUnwrap(NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: flags, timestamp: 0, windowNumber: window.windowNumber, context: nil,
                                                       characters: key, charactersIgnoringModifiers: key, isARepeat: false, keyCode: 0))
            XCTAssertTrue(field.performKeyEquivalent(with: event), key)
        }
        settle(window)
        XCTAssertEqual(model.text, "one ***two*** three")
    }

    func testAListItemsMarkerAndAQuotesBarAreDrawnInTheRoomTheTextLeaves() throws {
        func gutter(_ markdown: String) throws -> Bool {
            let (_, field) = try self.field(markdown, in: model(label: false))
            let rep = try XCTUnwrap(field.bitmapImageRepForCachingDisplay(in: NSRect(x: 0, y: 0, width: 16, height: 20)))
            field.cacheDisplay(in: NSRect(x: 0, y: 0, width: 16, height: 20), to: rep)
            return (0..<16).contains { x in (0..<20).contains { y in (rep.colorAt(x: x, y: y)?.alphaComponent ?? 0) > 0.1 } }
        }
        XCTAssertTrue(try gutter("- a"))
        XCTAssertTrue(try gutter("1. a"))
        XCTAssertTrue(try gutter("> a"))
    }

    func testPasteAndMatchStyleAttachesAFileAsPasteDoes() throws {
        let file = TestTemp.base.appendingPathComponent("pardner-paste-test-\(UUID().uuidString).txt")
        try Data("hello".utf8).write(to: file)
        defer { try? FileManager.default.removeItem(at: file) }
        let model = model(label: false)
        let (window, field) = try field("kept", in: model)
        field.pasteboard = board()
        field.pasteboard.writeObjects([file as NSURL])
        field.pasteboard.setString(file.lastPathComponent, forType: .string)
        field.pasteAsPlainText(nil)
        settle(window)
        XCTAssertEqual(model.text, "kept", "the file's name is not typed")
        wait(for: model, toHold: 1)
        XCTAssertEqual(model.attachments.map(\.name), [file.lastPathComponent])
        XCTAssertNil(model.notice)
    }

    /// #235: a field that accepts no edits (the composer while it is disabled) takes neither a file nor a text from a paste that skips menu validation.
    func testAPasteIntoAFieldThatAcceptsNoEditsAttachesAndTypesNothing() throws {
        let file = TestTemp.base.appendingPathComponent("pardner-paste-test-\(UUID().uuidString).txt")
        try Data("hello".utf8).write(to: file)
        defer { try? FileManager.default.removeItem(at: file) }
        let png = try image(as: .png)
        let model = model(label: false)
        let (window, field) = try field("kept", in: model)
        field.isEditable = false
        let fills: [(NSPasteboard) -> Void] = [
            { board in
                board.writeObjects([file as NSURL])
                board.setString(file.lastPathComponent, forType: .string)
            },
            { board in board.setData(png, forType: .png) },
            { board in board.setString("typed", forType: .string) },
        ]
        for fill in fills {
            field.pasteboard = board()
            fill(field.pasteboard)
            field.setSelectedRange(NSRange(location: 4, length: 0))
            for paste in [field.paste, field.pasteAsPlainText, field.pasteAsRichText] { paste(nil) }
            // A read that was started counts as `attaching` until it ends, which Send shows; what it finds lands on a later turn, so the check comes after it.
            wait("no read of a file is pending", until: { model.canSend })
            settle(window)
            XCTAssertEqual(model.attachments.count, 0, "no file or picture is attached to a message the owner cannot edit")
            XCTAssertEqual(model.text, "kept", "and no text goes in")
        }
    }

    /// #235: the same field takes no drop either: no copy badge for a file, no attachment, no text and no notice.
    func testADropOntoAFieldThatAcceptsNoEditsIsRefused() throws {
        let file = TestTemp.base.appendingPathComponent("pardner-drop-test-\(UUID().uuidString).txt")
        try Data("hello".utf8).write(to: file)
        defer { try? FileManager.default.removeItem(at: file) }
        let model = model(label: false)
        let (window, field) = try field("kept", in: model)
        field.isEditable = false
        let files = board()
        files.writeObjects([file as NSURL])
        let text = board("typed")
        for (name, board) in [("a file", files), ("a text", text)] {
            let drop = Drop(board, in: window)
            XCTAssertEqual(field.draggingEntered(drop), [], "\(name): no badge on entering")
            XCTAssertEqual(field.draggingUpdated(drop), [], "\(name): none while over it")
            XCTAssertFalse(field.performDragOperation(drop), "\(name): not accepted")
            wait("no read of a file is pending", until: { model.canSend })
            settle(window)
            XCTAssertEqual(model.attachments.count, 0, "\(name): nothing attached")
            XCTAssertEqual(model.text, "kept", "\(name): no text goes in")
            XCTAssertNil(model.notice, "\(name): no notice")
        }
    }

    /// A 40 x 30 solid image written as `type`.
    private func image(as type: NSBitmapImageRep.FileType) throws -> Data {
        let context = try XCTUnwrap(CGContext(data: nil, width: 40, height: 30, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
                                              bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue))
        context.setFillColor(red: 0.8, green: 0.1, blue: 0.1, alpha: 1)
        context.fill(CGRect(x: 0, y: 0, width: 40, height: 30))
        return try XCTUnwrap(NSBitmapImageRep(cgImage: try XCTUnwrap(context.makeImage())).representation(using: type, properties: [:]))
    }

    /// What a text view's copy puts on the board: the text with a U+FFFC for each file, and the same as RTFD with the files in it.
    private func copied(text: String = "", files: [(name: String, data: Data)], to board: NSPasteboard) throws {
        let content = NSMutableAttributedString(string: text)
        for file in files {
            let wrapper = FileWrapper(regularFileWithContents: file.data)
            wrapper.preferredFilename = file.name
            content.append(NSAttributedString(attachment: NSTextAttachment(fileWrapper: wrapper)))
        }
        board.setData(try XCTUnwrap(content.rtfd(from: NSRange(location: 0, length: content.length), documentAttributes: [:])), forType: .rtfd)
        board.setString(content.string, forType: .string)
    }

    private func wait(for model: ComposerModel, toHold count: Int) {
        let end = Date().addingTimeInterval(5)
        while model.attachments.count < count, Date() < end { RunLoop.main.run(until: Date().addingTimeInterval(0.01)) }
        if model.attachments.count < count { XCTFail("the composer holds \(model.attachments.count) of \(count) attachments after 5 seconds") }
    }

    func testAPictureCopiedFromATextViewIsAttachedAndTheTextBesideItIsPasted() throws {
        let png = try image(as: .png)
        for (text, expected) in [("", "kept"), ("look ", "keptlook ")] {
            let model = model(label: false)
            let (window, field) = try field("kept", in: model)
            field.pasteboard = board()
            try copied(text: text, files: [("shot.png", png)], to: field.pasteboard)
            field.setSelectedRange(NSRange(location: 4, length: 0))
            field.paste(nil)
            wait(for: model, toHold: 1)
            settle(window)
            XCTAssertEqual(model.text, expected, "the bot never gets the picture's character")
            XCTAssertEqual(model.attachments.map(\.type), ["image/png"])
            XCTAssertEqual(model.attachments.map(\.name), ["shot.png"], "the picture keeps its name")
            XCTAssertEqual(model.attachments.first?.data, png)
            XCTAssertNil(model.notice)
        }
    }

    func testAFileCopiedFromATextViewIsAttachedUnderItsName() throws {
        let model = model(label: false)
        let (_, field) = try field("", in: model)
        field.pasteboard = board()
        try copied(files: [("notes.txt", Data("hello".utf8))], to: field.pasteboard)
        field.paste(nil)
        wait(for: model, toHold: 1)
        XCTAssertEqual(model.attachments.map(\.name), ["notes.txt"])
        XCTAssertEqual(model.attachments.first?.type, "text/plain")
        XCTAssertEqual(model.attachments.first?.data, Data("hello".utf8))
    }

    func testAPictureDraggedOutOfATextViewIsAttached() throws {
        let png = try image(as: .png)
        let model = model(label: false)
        let (window, field) = try field("kept", in: model)
        let board = board()
        try copied(text: "see ", files: [("shot.png", png)], to: board)
        XCTAssertEqual(field.draggingEntered(Drop(board, in: window)), .copy)
        XCTAssertTrue(field.performDragOperation(Drop(board, in: window)))
        wait(for: model, toHold: 1)
        settle(window)
        XCTAssertEqual(model.attachments.map(\.data), [png], "one chip, for the one picture")
        XCTAssertEqual(model.text, "see kept", "the text beside the picture lands at the drop point, the picture's character does not")
    }

    /// What an editable rich text view's own copy writes for `build`'s content, as TextEdit's copy does (the board it writes is a real `writeSelection`).
    private func copiedByATextView(to board: NSPasteboard, _ build: (NSTextStorage) -> Void) {
        let view = NSTextView(frame: NSRect(x: 0, y: 0, width: 300, height: 100))
        view.isRichText = true
        view.importsGraphics = true
        build(try! XCTUnwrap(view.textStorage))
        view.setSelectedRange(NSRange(location: 0, length: view.textStorage!.length))
        XCTAssertTrue(view.writeSelection(to: board, types: view.writablePasteboardTypes))
    }

    /// A picture, a folder (with a folder in it) and a text file, in a text view's copy.
    private func copyWithAFolder(to board: NSPasteboard, picture: Data) {
        copiedByATextView(to: board) { storage in
            storage.append(NSAttributedString(string: "look "))
            let shot = FileWrapper(regularFileWithContents: picture)
            shot.preferredFilename = "shot.png"
            storage.append(NSAttributedString(attachment: NSTextAttachment(fileWrapper: shot)))
            let inner = FileWrapper(directoryWithFileWrappers: ["deep.txt": FileWrapper(regularFileWithContents: Data("x".utf8))])
            inner.preferredFilename = "Inner"
            let folder = FileWrapper(directoryWithFileWrappers: ["Inner": inner])
            folder.preferredFilename = "Folder"
            storage.append(NSAttributedString(attachment: NSTextAttachment(fileWrapper: folder)))
            let notes = FileWrapper(regularFileWithContents: Data("hello".utf8))
            notes.preferredFilename = "notes.txt"
            storage.append(NSAttributedString(attachment: NSTextAttachment(fileWrapper: notes)))
        }
    }

    func testAFolderInATextViewsCopyIsSkippedWithANoticeAndTheRestIsAttached() throws {
        let png = try image(as: .png)
        for dragged in [false, true] {
            let model = model(label: false)
            let (window, field) = try field("kept", in: model)
            if dragged {
                let board = board()
                copyWithAFolder(to: board, picture: png)
                XCTAssertTrue(field.performDragOperation(Drop(board, in: window)))
            } else {
                field.pasteboard = board()
                copyWithAFolder(to: field.pasteboard, picture: png)
                field.paste(nil)
            }
            wait(for: model, toHold: 2)
            settle(window)
            XCTAssertEqual(model.attachments.map(\.name).sorted(), ["notes.txt", "shot.png"], "dragged: \(dragged)")
            XCTAssertEqual(model.notice, "Pardner could not read a picture or file in that text.", "dragged: \(dragged)")
            XCTAssertFalse(model.text.contains("\u{FFFC}"))
        }
    }

    func testACopyWithAPictureThatCannotBeReadSaysSoInPlaceOfDoingNothing() throws {
        // A text view's copy of a picture alone, with no RTFD to read it from.
        for (text, held, expected) in [(" \u{FFFC}\n", "kept", "kept"), ("a\u{FFFC}b", "", "ab")] {
            let model = model(label: false)
            let (window, field) = try field(held, in: model)
            field.pasteboard = board(text)
            field.setSelectedRange(NSRange(location: held.count, length: 0))
            field.paste(nil)
            settle(window)
            XCTAssertEqual(model.text, expected, "the bot never gets the character")
            XCTAssertTrue(model.attachments.isEmpty)
            XCTAssertEqual(model.notice, "Pardner could not read a picture or file in that text.")
        }
    }

    func testADroppedFileAndABarePictureAreAttachedAndAPNGBeatsATIFF() throws {
        let png = try image(as: .png), tiff = try image(as: .tiff)
        let file = TestTemp.base.appendingPathComponent("pardner-drop-test-\(UUID().uuidString).txt")
        try Data("hello".utf8).write(to: file)
        defer { try? FileManager.default.removeItem(at: file) }
        let model = model(label: false)
        let (window, field) = try field("kept", in: model)
        let dropped = board()
        dropped.writeObjects([file as NSURL])
        XCTAssertTrue(field.performDragOperation(Drop(dropped, in: window)))
        // One read ends before the next drop: concurrent reads promise no order.
        wait(for: model, toHold: 1)
        let both = board()
        both.setData(tiff, forType: .tiff)
        both.setData(png, forType: .png)
        XCTAssertEqual(field.draggingEntered(Drop(both, in: window)), .copy)
        XCTAssertTrue(field.performDragOperation(Drop(both, in: window)))
        wait(for: model, toHold: 2)
        let alone = board()
        alone.setData(tiff, forType: .tiff)
        XCTAssertTrue(field.performDragOperation(Drop(alone, in: window)))
        wait(for: model, toHold: 3)
        XCTAssertEqual(model.attachments.map(\.type), ["text/plain", "image/png", "image/png"])
        XCTAssertEqual(model.attachments[1].data, png, "the board's PNG is kept as it is")
        XCTAssertNotEqual(model.attachments[2].data, tiff, "a TIFF alone is written as PNG")
        // The two images went in at the drop point, which is the start; the file is a chip.
        XCTAssertEqual(model.text, "\u{FFFC}\u{FFFC}kept")
        XCTAssertEqual(model.chips.map(\.name), [file.lastPathComponent])
    }

    func testAPastedBarePictureIsAttachedAsPNG() throws {
        let png = try image(as: .png), tiff = try image(as: .tiff)
        for (types, expected) in [([(NSPasteboard.PasteboardType.png, png)], png), ([(.tiff, tiff), (.png, png)], png)] {
            let model = model(label: false)
            let (_, field) = try field("", in: model)
            field.pasteboard = board()
            for (type, data) in types { field.pasteboard.setData(data, forType: type) }
            field.paste(nil)
            wait(for: model, toHold: 1)
            XCTAssertEqual(model.attachments.first?.data, expected)
        }
    }

    func testTheFieldStillAcceptsFilesAndPicturesDraggedInAfterItWasMadeNotEditableAndEditable() throws {
        let (_, field) = try show(model(label: false))
        // The composer's availability does this in `updateNSView`.
        field.isEditable = false
        field.isEditable = true
        for type in [NSPasteboard.PasteboardType.fileURL, .png, .tiff] {
            XCTAssertTrue(field.registeredDraggedTypes.contains(type), type.rawValue)
        }
    }

    func testAPlainPasteStaysAsTyped() throws {
        let model = model(label: false)
        let (window, field) = try field("", in: model)
        field.pasteboard = board("**not bold** and  \n")
        field.paste(nil)
        settle(window)
        XCTAssertEqual(model.text, "**not bold** and  \n")
        XCTAssertNil(model.notice, "a text with no picture in it says nothing")
        XCTAssertTrue(model.attachments.isEmpty)
    }

    func testAPlainPasteKeepsTheTextViewsSmartSpacing() throws {
        let model = model(label: false)
        let (window, field) = try field("ab", in: model)
        XCTAssertTrue(field.smartInsertDeleteEnabled, "the field's own setting is the default of a text view")
        // A word a text view copied with smart insert on: the board carries the smart-paste marker beside the text.
        let board = board()
        let marker = NSPasteboard.PasteboardType("NeXT smart paste pasteboard type")
        copiedByATextView(to: board) { $0.append(NSAttributedString(string: "X")) }
        board.addTypes([marker], owner: nil)
        board.setData(Data(), forType: marker)
        XCTAssertTrue(board.types?.contains(marker) == true, "\(board.types ?? [])")
        field.pasteboard = board
        field.setSelectedRange(NSRange(location: 1, length: 0))
        field.paste(nil)
        settle(window)
        XCTAssertEqual(model.text, "a X b", "the paste between two words gets its spaces, as the terminal's text fields give it")
        try XCTUnwrap(field.undoManager).undo()
        settle(window)
        XCTAssertEqual(model.text, "ab", "and one undo takes the paste back")
    }

    func testAPasteOfHTMLAloneGivesItsTextAsTyped() throws {
        let model = model(label: false)
        let (window, field) = try field("", in: model)
        field.pasteboard = board()
        field.pasteboard.setData(Data("<p style=\"font-size: 30px\"><b>html</b> words</p>".utf8), forType: .html)
        XCTAssertNil(field.pasteboard.string(forType: .string), "the board has no string to read")
        field.paste(nil)
        settle(window)
        XCTAssertEqual(model.text.trimmingCharacters(in: .whitespacesAndNewlines), "html words", "plain text, read from the board the field was given")
        XCTAssertNotEqual((field.textStorage!.attribute(.font, at: 0, effectiveRange: nil) as? NSFont)?.pointSize, 30, "with none of the HTML's look")
        XCTAssertNil(model.notice)
    }

    func testABoardWithNoTextPastesNothing() throws {
        let model = model(label: false)
        let (window, field) = try field("kept", in: model)
        field.pasteboard = board()
        field.pasteboard.setData(Data([1, 2, 3]), forType: NSPasteboard.PasteboardType("com.pardner.test.other"))
        field.setSelectedRange(NSRange(location: 4, length: 0))
        field.paste(nil)
        settle(window)
        XCTAssertEqual(model.text, "kept", "what is on the field's board is all a paste can give")
        XCTAssertTrue(model.attachments.isEmpty)
    }

    func testATextWithAPictureGoesInAsTypedAndUndoesAlone() throws {
        let model = model(label: false)
        let (window, field) = try field("", in: model)
        field.pasteboard = board("it's \"x\" a--b \u{FFFC}")
        field.isAutomaticQuoteSubstitutionEnabled = true
        field.isAutomaticDashSubstitutionEnabled = true
        field.insertText("typed ", replacementRange: field.selectedRange())
        // The undo manager closes a group at the end of the event's turn: the typing and the paste are two events, which one undo takes back apart.
        RunLoop.main.run(until: Date().addingTimeInterval(0.01))
        field.paste(nil)
        settle(window)
        XCTAssertEqual(model.text, "typed it's \"x\" a--b ", "no smart quote or dash")
        try XCTUnwrap(field.undoManager).undo()
        settle(window)
        XCTAssertEqual(field.string, "typed ", "the paste undoes alone")
    }

    func testADroppedPictureAloneIsRefusedAndADroppedTextLosesItsPicture() throws {
        XCTAssertNil(ComposerTextView.withoutPictures(" \u{FFFC}\n"))
        XCTAssertEqual(ComposerTextView.withoutPictures("a\u{FFFC}b"), "ab")
        XCTAssertEqual(ComposerTextView.withoutPictures("  "), "  ", "spaces are text")
    }

    // MARK: a text with a Character of more than 30 marks stays out (#307)

    private static let marksNotice = "That text was not added: one of its characters carries more than 30 combining marks."
    private func tower(_ marks: Int) -> String { "e" + String(repeating: "\u{0301}", count: marks) }

    func testAPasteOfACharacterPastTheLimitTakesNothingAndSaysSo() throws {
        let model = model(label: false)
        let (window, field) = try field("kept", in: model)
        field.pasteboard = board(tower(31))
        field.setSelectedRange(NSRange(location: 4, length: 0))
        field.paste(nil)
        settle(window)
        XCTAssertEqual(field.string, "kept")
        XCTAssertEqual(model.text, "kept")
        XCTAssertEqual(model.notice, Self.marksNotice)
        // The 100,000 marks of the report lay the field out for a minute or more; the refusal costs the walk of the text alone.
        field.pasteboard = board(tower(100_000))
        let start = Date()
        field.paste(nil)
        field.pasteAsPlainText(nil)
        field.pasteAsRichText(nil)
        // A wide bound for a slow runner that still fails the quadratic layout (59 s or more at 100,000 marks).
        XCTAssertLessThan(Date().timeIntervalSince(start), 15)
        XCTAssertEqual(field.string, "kept")
        XCTAssertEqual(model.notice, Self.marksNotice)
    }

    func testAPasteOfACharacterAtTheLimitGoesIn() throws {
        let model = model(label: false)
        let (window, field) = try field("", in: model)
        field.pasteboard = board(tower(30))
        field.paste(nil)
        settle(window)
        XCTAssertEqual(model.text, tower(30))
        XCTAssertNil(model.notice)
    }

    func testAPasteNextToMarksCountsTheCharacterItJoins() throws {
        let model = model(label: false)
        let (window, field) = try field("", in: model)
        field.insertText(tower(20), replacementRange: NSRange(location: NSNotFound, length: 0))
        let full = field.string
        field.pasteboard = board(String(repeating: "\u{0301}", count: 20))
        field.paste(nil)
        settle(window)
        XCTAssertEqual(field.string, full, "20 and 20 marks are one Character of 40")
        XCTAssertEqual(model.notice, Self.marksNotice)
        // The marks the paste replaces do not count: the selection goes first.
        field.selectAll(nil)
        field.paste(nil)
        settle(window)
        XCTAssertEqual(field.string, String(repeating: "\u{0301}", count: 20))
        XCTAssertNil(model.notice)
        // The marks already there are the tail of what is pasted in front of them.
        field.setSelectedRange(NSRange(location: 0, length: 0))
        field.pasteboard = board(tower(20))
        field.paste(nil)
        settle(window)
        XCTAssertEqual(field.string, String(repeating: "\u{0301}", count: 20))
        XCTAssertEqual(model.notice, Self.marksNotice)
    }

    func testATextWithAPictureAndATowerGoesInNeitherNorAttachesTheirPicture() throws {
        let png = try image(as: .png)
        let model = model(label: false)
        let (window, field) = try field("kept", in: model)
        field.pasteboard = board()
        try copied(text: "look " + tower(31), files: [("shot.png", png)], to: field.pasteboard)
        field.setSelectedRange(NSRange(location: 4, length: 0))
        field.paste(nil)
        settle(window)
        XCTAssertEqual(model.text, "kept")
        XCTAssertTrue(model.attachments.isEmpty, "the paste is refused whole")
        XCTAssertEqual(model.notice, Self.marksNotice)
    }

    func testARichTextPasteWithATowerIsRefused() throws {
        let model = model(label: false)
        let (window, field) = try field("kept", in: model)
        field.pasteboard = board()
        field.pasteboard.setData(Data("<meta charset=\"utf-8\"><p>\(tower(31))</p>".utf8), forType: .html)
        XCTAssertNil(field.pasteboard.string(forType: .string))
        field.paste(nil)
        settle(window)
        XCTAssertEqual(model.text, "kept")
        XCTAssertEqual(model.notice, Self.marksNotice)
    }

    func testADropOfACharacterPastTheLimitTakesNothingAndSaysSo() throws {
        let model = model(label: false)
        let (window, field) = try field("kept", in: model)
        XCTAssertFalse(field.performDragOperation(Drop(board(tower(31)), in: window)))
        settle(window)
        XCTAssertEqual(model.text, "kept")
        XCTAssertEqual(model.notice, Self.marksNotice)
        XCTAssertTrue(field.performDragOperation(Drop(board(tower(30)), in: window)))
        settle(window)
        XCTAssertEqual(model.text, tower(30) + "kept")
        XCTAssertNil(model.notice)
    }

    func testAServiceOrAnyOtherReadOfABoardIsRefusedTheSameWay() throws {
        let model = model(label: false)
        let (window, field) = try field("kept", in: model)
        XCTAssertFalse(field.readSelection(from: board(tower(31)), type: .string))
        settle(window)
        XCTAssertEqual(model.text, "kept")
        XCTAssertEqual(model.notice, Self.marksNotice)
        let rich = NSAttributedString(string: tower(40))
        let rtf = board()
        rtf.setData(try rich.data(from: NSRange(location: 0, length: rich.length), documentAttributes: [.documentType: NSAttributedString.DocumentType.rtf]), forType: .rtf)
        XCTAssertFalse(field.readSelection(from: rtf, type: .rtf))
        XCTAssertEqual(model.text, "kept")
        XCTAssertTrue(field.readSelection(from: board(tower(30)), type: .string))
        settle(window)
        XCTAssertTrue(model.text.contains(tower(30)))
    }

    func testTypedMarksAreNoPartOfTheRefusal() throws {
        let model = model(label: false)
        let (window, field) = try field("", in: model)
        field.insertText(tower(31), replacementRange: NSRange(location: NSNotFound, length: 0))
        settle(window)
        XCTAssertEqual(model.text, tower(31))
        XCTAssertNil(model.notice)
    }

    // MARK: the bot's light (connection lights design 3.4, 7.3)

    /// The pixels of `view`, drawn at its size, that are the relay light's green (`side-light-on`) or red (`side-light-off`).
    private func lightPixels(_ view: NSView) throws -> (green: Int, red: Int) {
        view.layoutSubtreeIfNeeded()
        let rep = try XCTUnwrap(view.bitmapImageRepForCachingDisplay(in: view.bounds))
        view.cacheDisplay(in: view.bounds, to: rep)
        var (green, red) = (0, 0)
        for x in 0..<rep.pixelsWide { for y in 0..<rep.pixelsHigh {
            guard let c = rep.colorAt(x: x, y: y)?.usingColorSpace(.sRGB) else { continue }
            if abs(c.redComponent - 0x4F / 255) + abs(c.greenComponent - 0xD1 / 255) + abs(c.blueComponent - 0x8B / 255) < 0.05 { green += 1 }
            if abs(c.redComponent - 0xFF / 255) + abs(c.greenComponent - 0x6B / 255) + abs(c.blueComponent - 0x63 / 255) < 0.05 { red += 1 }
        } }
        return (green, red)
    }

    private func hosted<V: View>(_ view: V, width: CGFloat = 360, height: CGFloat = 240) -> NSView {
        _ = NSApplication.shared
        _ = PardnerFonts.register()
        let host = NSHostingView(rootView: view)
        host.appearance = NSAppearance(named: .aqua)
        host.frame = NSRect(x: 0, y: 0, width: width, height: height)
        return host
    }

    func testTheAtListDrawsEachBotsLightOnItsAvatar() throws {
        let model = model(label: false)
        model.edited("@")
        XCTAssertTrue(model.picking)
        func drawn(_ link: LinkModel?) throws -> (green: Int, red: Int) { try lightPixels(hosted(BotList(model: model, icons: [:]).environment(\.link, link), height: 60)) }
        let online = try drawn(LinkModel(light: .connected, present: [mini]))
        XCTAssertGreaterThan(online.green, 20)
        XCTAssertEqual(online.red, 0)
        let offline = try drawn(LinkModel(light: .connected, present: []))
        XCTAssertEqual(offline.green, 0)
        XCTAssertGreaterThan(offline.red, 20)
        let unknown = try drawn(LinkModel(light: .connected, present: nil))
        XCTAssertEqual(unknown.green + unknown.red, 0, "grey")
        let none = try drawn(nil)
        XCTAssertEqual(none.green + none.red, 0, "a list with no pairing has no light")
    }

    func testTheChosenBotsChipCarriesItsLight() throws {
        let model = model()
        XCTAssertNotNil(model.label)
        func drawn(_ link: LinkModel?) throws -> (green: Int, red: Int) { try lightPixels(hosted(ComposerView(model: model).environment(\.link, link))) }
        let online = try drawn(LinkModel(light: .connected, present: [mini]))
        XCTAssertGreaterThan(online.green, 20)
        let offline = try drawn(LinkModel(light: .connected, present: []))
        XCTAssertGreaterThan(offline.red, 20)
        let none = try drawn(nil)
        XCTAssertEqual(none.green + none.red, 0)
    }

    /// A label outlives the bot's removal from the devices; a bot the log no longer lists as active has no light, though the chip still names it.
    func testTheChipOfARemovedBotCarriesNoLight() throws {
        var state = DevicesState()
        func row(active: Bool) -> DeviceRow {
            DeviceRow(id: mini, kind: .bot, label: nil, shortForm: "", adder: .none, position: 2, active: active, isThisMac: false, seenAt: nil,
                      onlyHolderEpochs: 0, addedWhileRemoving: false)
        }
        state.rows = [row(active: true)]
        let devices = DevicesModel(state: state)
        let model = ComposerModel(channel: channel, thread: nil, conversation: ConversationModel(reading: ReadingModel()), devices: devices) { [self] _, _ in outcome }
        model.edited("@")
        model.pick(mini)
        XCTAssertEqual(model.label, mini)
        func drawn() throws -> (green: Int, red: Int) { try lightPixels(hosted(ComposerView(model: model).environment(\.link, LinkModel(light: .connected, present: [mini])))) }
        XCTAssertGreaterThan(try drawn().green, 20, "while the bot is active its chip has the light")
        state.rows = [row(active: false)]
        devices.apply(state)
        XCTAssertEqual(model.label, mini, "the label stays")
        let removed = try drawn()
        XCTAssertEqual(removed.green + removed.red, 0, "a removed bot has no light, online or not")
    }

    /// The dot's ring is in the ground of the row it is on: the raised one for the row the keys are on, the list's surface for any other.
    func testTheAtListRingsTheLightInItsRowsGround() throws {
        var state = DevicesState()
        let other = Data(repeating: 3, count: 32)
        state.rows = [mini, other].enumerated().map { DeviceRow(id: $1, kind: .bot, label: "bot-\($0)", shortForm: "", adder: .none, position: 2 + $0, active: true, isThisMac: false, seenAt: nil,
                                                                  onlyHolderEpochs: 0, addedWhileRemoving: false) }
        let model = ComposerModel(channel: channel, thread: nil, conversation: ConversationModel(reading: ReadingModel()), devices: DevicesModel(state: state)) { [self] _, _ in outcome }
        model.edited("@")
        XCTAssertEqual(model.matches().count, 2)
        XCTAssertEqual(model.pickIndex, 0)
        let view = hosted(BotList(model: model, icons: [:]).environment(\.link, LinkModel(light: .connected, present: [mini, other])), height: 80)
        view.layoutSubtreeIfNeeded()
        let rep = try XCTUnwrap(view.bitmapImageRepForCachingDisplay(in: view.bounds))
        view.cacheDisplay(in: view.bounds, to: rep)
        func isGreen(_ c: NSColor) -> Bool { abs(c.redComponent - 0x4F / 255) + abs(c.greenComponent - 0xD1 / 255) + abs(c.blueComponent - 0x8B / 255) < 0.05 }
        func colour(_ x: Int, _ y: Int) throws -> NSColor { try XCTUnwrap(rep.colorAt(x: x, y: y)?.usingColorSpace(.sRGB)) }
        // Each row's dot: the green pixels in its half of the list. The ring is the pixel past the dot's right edge, on the dot's middle line.
        var rings: [NSColor] = [], grounds: [NSColor] = []
        for half in [0 ..< rep.pixelsHigh / 2, rep.pixelsHigh / 2 ..< rep.pixelsHigh] {
            var greens: [(x: Int, y: Int)] = []
            for x in 0 ..< rep.pixelsWide { for y in half where isGreen(try colour(x, y)) { greens.append((x, y)) } }
            let right = try XCTUnwrap(greens.map(\.x).max()), mid = greens.map(\.y).sorted()[greens.count / 2]
            rings.append(try colour(right + 2, mid))
            grounds.append(try colour(rep.pixelsWide - 4, mid))
        }
        for (ring, ground) in zip(rings, grounds) {
            XCTAssertEqual(ring.redComponent, ground.redComponent, accuracy: 0.02)
            XCTAssertEqual(ring.greenComponent, ground.greenComponent, accuracy: 0.02)
            XCTAssertEqual(ring.blueComponent, ground.blueComponent, accuracy: 0.02)
        }
        XCTAssertNotEqual(grounds[0], grounds[1], "the highlighted row's ground differs from the other's")
    }
}
