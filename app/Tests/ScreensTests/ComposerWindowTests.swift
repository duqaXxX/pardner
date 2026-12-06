// The composer's window (expanded composer design, 3): the same composer in a window of its own, over the same model. The small composer of its place shows a line
// while it is open, the draft survives its closing, a field made anew reads the draft as formatted, and only a queued message ends the window.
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
final class ComposerWindowTests: XCTestCase {
    private let channel = Data(repeating: 0x3F, count: 32), mini = Data(repeating: 2, count: 32)
    private var outcome: SendOutcome = .queued(name: Data(repeating: 0xE1, count: 16))
    /// What the composers queued.
    private var sent: [OutboxDraft] = []

    private func model(thread: String? = nil, panel: Bool = false) -> ComposerModel {
        var state = DevicesState()
        state.rows = [DeviceRow(id: mini, kind: .bot, label: "mini", shortForm: "", adder: .none, position: 2, active: true, isThisMac: false, seenAt: nil,
                                onlyHolderEpochs: 0, addedWhileRemoving: false)]
        return ComposerModel(channel: channel, thread: thread, panel: panel, conversation: ConversationModel(reading: ReadingModel()), devices: DevicesModel(state: state)) { [self] _, draft in
            sent.append(draft)
            return outcome
        }
    }

    /// Hosts `view` in a window of `size`, laid out.
    private func host<V: View>(_ view: V, size: CGSize = CGSize(width: 700, height: 500)) -> NSWindow {
        _ = NSApplication.shared
        _ = PardnerFonts.register()
        let window = NSWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: [.titled], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.contentView = NSHostingView(rootView: view.frame(width: size.width, height: size.height))
        window.contentView?.layoutSubtreeIfNeeded()
        addTeardownBlock { window.close() }
        return window
    }

    /// Runs the main loop until `done`, for at most `seconds`, and fails with `message` when the bound passes.
    private func wait(_ message: String, seconds: Double = 5, until done: () throws -> Bool, file: StaticString = #filePath, line: UInt = #line) rethrows {
        let end = Date().addingTimeInterval(seconds)
        while try !done() {
            if Date() >= end { return XCTFail("gave up after \(seconds) s: \(message)", file: file, line: line) }
            RunLoop.main.run(until: Date().addingTimeInterval(0.01))
        }
    }

    private static func field(in view: NSView) -> ComposerTextView? {
        if let field = view as? ComposerTextView { return field }
        return view.subviews.lazy.compactMap { field(in: $0) }.first
    }

    private func key(_ characters: String, ignoring: String, flags: NSEvent.ModifierFlags, in window: NSWindow) throws -> NSEvent {
        try XCTUnwrap(NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: flags, timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
                                       context: nil, characters: characters, charactersIgnoringModifiers: ignoring, isARepeat: false, keyCode: 5))
    }

    // MARK: the place and the title

    func testTheWindowsPlaceIsTheComposersChannelThreadAndPanelFlag() {
        XCTAssertEqual(model().place, ComposerPlace(channel: channel, thread: nil, panel: false))
        XCTAssertEqual(model(thread: "t1").place, ComposerPlace(channel: channel, thread: "t1", panel: false))
        XCTAssertEqual(model(thread: "t1", panel: true).place, ComposerPlace(channel: channel, thread: "t1", panel: true))
        XCTAssertNotEqual(model().place, model(panel: true).place, "the panel's composer is a place of its own")
    }

    func testThePlaceSurvivesItsOwnEncoding() throws {
        let place = ComposerPlace(channel: channel, thread: "t1", panel: true)
        XCTAssertEqual(try JSONDecoder().decode(ComposerPlace.self, from: JSONEncoder().encode(place)), place)
    }

    func testTheTitleSaysWhereTheMessageGoes() {
        let name = Naming.channel(channel, in: ReadingModel())
        XCTAssertTrue(name.hasPrefix("#"))
        XCTAssertEqual(model().windowTitle, "Message \(name)")
        XCTAssertEqual(model(thread: "t1").windowTitle, "Message in thread")
        XCTAssertEqual(model(thread: "t1", panel: true).windowTitle, "Message from the panel")
        XCTAssertEqual(model(panel: true).windowTitle, "Message from the panel")
    }

    // MARK: the model follows the window

    func testInWindowFollowsTheWindowAndTheSmallComposerShowsTheLineInstead() throws {
        let model = model()
        let small = host(ComposerView(model: model), size: CGSize(width: 500, height: 300))
        XCTAssertNotNil(Self.field(in: small.contentView!), "the small composer has its field")
        XCTAssertFalse(model.inWindow)

        let window = host(ComposerWindowContent(model: model, close: {}))
        try wait("the window's content appears and takes the draft") { model.inWindow }
        small.contentView?.layoutSubtreeIfNeeded()
        try wait("the small composer's field goes, for the line that points at the window") { Self.field(in: small.contentView!) == nil }
        XCTAssertNotNil(Self.field(in: window.contentView!), "the draft is in one field: the window's")

        window.close()
        window.contentView = nil
        try wait("the window's content disappears") { !model.inWindow }
        small.contentView?.layoutSubtreeIfNeeded()
        try wait("the small composer has its field again") { Self.field(in: small.contentView!) != nil }
    }

    func testTheWindowsFieldFillsTheWindowWithNoEightLineCap() throws {
        let model = model()
        let window = host(ComposerWindowContent(model: model, close: {}), size: CGSize(width: 700, height: 600))
        let field = try XCTUnwrap(Self.field(in: window.contentView!))
        let scroll = try XCTUnwrap(field.enclosingScrollView)
        let line = ComposerMarkdown.font(strong: false, emphasis: false, code: false, block: nil).boundingRectForFont.height
        field.insertText(Array(repeating: "line", count: 3).joined(separator: "\n"), replacementRange: NSRange(location: NSNotFound, length: 0))
        window.contentView?.layoutSubtreeIfNeeded()
        try wait("the field is tall as the window leaves it") { scroll.frame.height > line * 12 }
        // A click under the text is in the text view, which is as high as the field: the whole of it takes the caret.
        try wait("the text view is as high as its scroll view") { field.frame.height >= scroll.contentSize.height - 0.5 }
        XCTAssertEqual(model.text, "line\nline\nline")
    }

    func testTheSmallFieldStillStopsAtEightLines() throws {
        let model = model()
        let window = host(ComposerView(model: model), size: CGSize(width: 500, height: 800))
        let field = try XCTUnwrap(Self.field(in: window.contentView!))
        let line = ComposerMarkdown.font(strong: false, emphasis: false, code: false, block: nil).boundingRectForFont.height
        field.insertText(Array(repeating: "line", count: 30).joined(separator: "\n"), replacementRange: NSRange(location: NSNotFound, length: 0))
        window.contentView?.layoutSubtreeIfNeeded()
        try wait("the field has grown") { (field.enclosingScrollView?.frame.height ?? 0) > line * 4 }
        XCTAssertLessThan(try XCTUnwrap(field.enclosingScrollView).frame.height, line * 10, "eight lines and no more")
    }

    // MARK: the draft

    func testTheDraftWithItsFormattingAndFilesSurvivesTheWindowClosing() async throws {
        let model = model()
        let window = host(ComposerWindowContent(model: model, close: {}))
        try wait("the window appears") { model.inWindow }
        let field = try XCTUnwrap(Self.field(in: window.contentView!))
        window.makeFirstResponder(field)
        field.insertText("one ", replacementRange: NSRange(location: NSNotFound, length: 0))
        model.format(.strong, nil)
        field.insertText("two", replacementRange: NSRange(location: NSNotFound, length: 0))
        await model.attach([.named(Data("hello".utf8), "note.txt")]).value
        XCTAssertEqual(model.text, "one **two**")
        XCTAssertEqual(model.attachments.map(\.name), ["note.txt"])

        window.contentView = nil
        try wait("the window's content disappears") { !model.inWindow }
        XCTAssertEqual(model.text, "one **two**")
        XCTAssertEqual(model.attachments.map(\.name), ["note.txt"])

        // The small composer is made anew: its field shows the draft as formatting, not as raw Markdown.
        let small = host(ComposerView(model: model), size: CGSize(width: 500, height: 300))
        let again = try XCTUnwrap(Self.field(in: small.contentView!))
        XCTAssertEqual(again.string, "one two")
        XCTAssertNotNil(again.textStorage!.attribute(.composerStrong, at: 4, effectiveRange: nil))
        XCTAssertNil(again.textStorage!.attribute(.composerStrong, at: 0, effectiveRange: nil))
        XCTAssertEqual(model.text, "one **two**", "reading the draft changes none of it")
        XCTAssertEqual(model.attachments.map(\.name), ["note.txt"])
    }

    func testAFieldMadeAnewReadsAsFormattingTheTextAFieldWroteWhateverTextRestoredSays() throws {
        // What a field wrote (`fieldWrote`) clears `textRestored`, and a new field used to show the Markdown raw (a channel switch).
        let model = model()
        model.edited("a **b** and c", fieldWrote: true)
        let window = host(ComposerView(model: model), size: CGSize(width: 500, height: 300))
        let field = try XCTUnwrap(Self.field(in: window.contentView!))
        XCTAssertEqual(field.string, "a b and c")
        XCTAssertNotNil(field.textStorage!.attribute(.composerStrong, at: 2, effectiveRange: nil))
        XCTAssertNil(field.textStorage!.attribute(.composerStrong, at: 0, effectiveRange: nil))
        XCTAssertEqual(model.text, "a **b** and c")
    }

    func testADraftThatDoesNotReadBackAsItWasIsShownAsTypedInANewField() throws {
        for typed in ["fix __init__.py", "a\n\nb", "* item", "x &amp; y"] {
            let model = model()
            model.edited(typed, fieldWrote: true)
            let window = host(ComposerView(model: model), size: CGSize(width: 500, height: 300))
            let field = try XCTUnwrap(Self.field(in: window.contentView!))
            XCTAssertEqual(field.string, typed)
            XCTAssertEqual(model.text, typed)
        }
    }

    func testATextTheModelSetAsTypedStaysAsTypedInAFieldMadeAnew() throws {
        // `takeSuggestion` is `edited(guess)`: the bot's guess is what the person sees, asterisks included, and the window's field shows the same.
        let model = model()
        model.edited("run **commit** now")
        XCTAssertFalse(model.fieldWroteText)
        let window = host(ComposerWindowContent(model: model, close: {}))
        let field = try XCTUnwrap(Self.field(in: window.contentView!))
        XCTAssertEqual(field.string, "run **commit** now")
        XCTAssertNil(field.textStorage!.attribute(.composerStrong, at: 6, effectiveRange: nil))
        XCTAssertEqual(model.text, "run **commit** now")
    }

    func testAfterTheFirstPassTheModelsOwnTextIsStillGivenAsTyped() throws {
        let model = model()
        let window = host(ComposerView(model: model), size: CGSize(width: 500, height: 300))
        let field = try XCTUnwrap(Self.field(in: window.contentView!))
        model.edited("use **bold** now")
        window.contentView?.layoutSubtreeIfNeeded()
        XCTAssertEqual(field.string, "use **bold** now", "the bot's suggestion is what the person sees")
        XCTAssertNil(field.textStorage!.attribute(.composerStrong, at: 5, effectiveRange: nil))
    }

    // MARK: the keys

    func testCtrlGInTheSmallFieldOpensTheWindowAndNothingElseDoes() throws {
        let window = host(ComposerView(model: model()), size: CGSize(width: 500, height: 300))
        let field = try XCTUnwrap(Self.field(in: window.contentView!))
        XCTAssertNotNil(field.expand, "the small field opens the window")
        var opened = 0
        field.expand = { opened += 1 }
        func press(_ flags: NSEvent.ModifierFlags, _ character: String = "g") throws {
            // With Control the characters are the control character, and `charactersIgnoringModifiers` the letter.
            field.keyDown(with: try key(flags.contains(.control) && character == "g" ? "\u{07}" : character, ignoring: character, flags: flags, in: window))
        }
        try press(.control)
        XCTAssertEqual(opened, 1)
        try press([.control, .capsLock])
        XCTAssertEqual(opened, 2, "Caps Lock is no part of the shortcut")
        XCTAssertEqual(field.string, "", "the key types nothing")
        for flags: NSEvent.ModifierFlags in [.command, [.control, .shift], [.control, .option], [.control, .command], .option] { try press(flags) }
        try press(.control, "h")
        XCTAssertEqual(opened, 2, "Control and g alone")
    }

    /// The key as the application delivers it to its key window (`deliverKey`).
    func testCtrlGDeliveredAsTheApplicationDoesOpensTheWindow() throws {
        let window = host(ComposerView(model: model()), size: CGSize(width: 500, height: 300))
        let field = try XCTUnwrap(Self.field(in: window.contentView!))
        window.makeFirstResponder(field)
        var opened = 0
        field.expand = { opened += 1 }
        window.deliverKey(try key("\u{07}", ignoring: "g", flags: .control, in: window))
        XCTAssertEqual(opened, 1)
        XCTAssertEqual(field.string, "", "the key types nothing")
    }

    func testCtrlGWhileAnInputMethodHoldsMarkedTextLeavesTheTextAlone() throws {
        let window = host(ComposerView(model: model()), size: CGSize(width: 500, height: 300))
        let field = try XCTUnwrap(Self.field(in: window.contentView!))
        window.makeFirstResponder(field)
        var opened = 0
        field.expand = { opened += 1 }
        field.setMarkedText("ni", selectedRange: NSRange(location: 2, length: 0), replacementRange: NSRange(location: NSNotFound, length: 0))
        XCTAssertTrue(field.hasMarkedText())
        field.keyDown(with: try key("\u{07}", ignoring: "g", flags: .control, in: window))
        XCTAssertEqual(opened, 0, "the key belongs to the input method while it composes")
        XCTAssertTrue(field.hasMarkedText(), "the uncommitted text is still there")
        XCTAssertEqual(field.string, "ni")
    }

    func testCtrlGInTheWindowDoesNothing() throws {
        let model = model()
        let window = host(ComposerWindowContent(model: model, close: {}))
        let field = try XCTUnwrap(Self.field(in: window.contentView!))
        XCTAssertNil(field.expand, "the window's field has nothing to open")
        field.keyDown(with: try key("\u{07}", ignoring: "g", flags: .control, in: window))
        XCTAssertEqual(field.string, "")
        XCTAssertEqual(model.text, "")
    }

    // MARK: the keyboard

    func testTheWindowsFieldTakesTheKeyboardWithTheCaretAtTheEndOfTheDraft() throws {
        let model = model()
        model.edited("first line\nsecond line", fieldWrote: true)
        let window = host(ComposerWindowContent(model: model, close: {}))
        let field = try XCTUnwrap(Self.field(in: window.contentView!))
        try wait("the field has the keyboard") { window.firstResponder === field }
        XCTAssertEqual(field.selectedRange(), NSRange(location: ("first line\nsecond line" as NSString).length, length: 0))
        XCTAssertFalse(model.focusRequested, "the request is spent once honoured")
    }

    // MARK: the panel's composer in a window (design, 3: the panel never sends text to people)

    func testAPanelComposerInItsWindowNeverSendsTextToPeopleWithThePanelClosed() async throws {
        let model = model(panel: true)
        model.address(to: mini)
        XCTAssertEqual(model.label, mini, "what the panel did while it was on screen")
        // No `PanelComposer` is mounted: nothing re-addresses the composer.
        let window = host(ComposerWindowContent(model: model, close: {}))
        let field = try XCTUnwrap(Self.field(in: window.contentView!))
        window.makeFirstResponder(field)
        field.insertText("hello", replacementRange: NSRange(location: NSNotFound, length: 0))
        field.setSelectedRange(NSRange(location: 0, length: 0))
        field.doCommand(by: #selector(NSResponder.deleteBackward(_:)))
        await model.submit()?.value
        XCTAssertEqual(sent.map(\.kind), [2], "a prompt to the panel's bot, never a text to the channel's people")
        XCTAssertEqual(sent.first?.to, mini)
        // A send takes the label too: the next message goes to the bot again.
        model.edited("again", fieldWrote: true)
        await model.submit()?.value
        XCTAssertEqual(sent.map(\.kind), [2, 2])
        XCTAssertEqual(sent.last?.to, mini)
    }

    func testAPanelComposerNeverAddressedSendsNothing() {
        let model = model(panel: true)
        model.edited("hello", fieldWrote: true)
        XCTAssertNil(model.submit())
        XCTAssertTrue(sent.isEmpty, "no bot to send to: no text goes to the people")
        XCTAssertEqual(model.text, "hello", "the draft stays")
        XCTAssertEqual(model.notice, "This panel has no bot to send to.")
    }

    func testAPanelComposerAddressedToABotThatIsNotActiveSaysSo() {
        var state = DevicesState()
        state.rows = [DeviceRow(id: mini, kind: .bot, label: "mini", shortForm: "", adder: .none, position: 2, active: false, isThisMac: false, seenAt: nil,
                                onlyHolderEpochs: 0, addedWhileRemoving: false)]
        let model = ComposerModel(channel: channel, thread: nil, panel: true, conversation: ConversationModel(reading: ReadingModel()), devices: DevicesModel(state: state)) { [self] _, draft in
            sent.append(draft)
            return outcome
        }
        model.address(to: mini)
        model.edited("hello", fieldWrote: true)
        XCTAssertNil(model.submit())
        XCTAssertTrue(sent.isEmpty)
        XCTAssertEqual(model.notice, "The panel's bot is not one of your active bots.")
    }

    /// The panel's "Send to" picker hands a typed, formatted draft to the chosen thread's composer, whose field is made anew (its `.id` holds the thread).
    func testAHandedOverDraftAFieldWroteShowsItsFormattingInTheNewField() throws {
        let source = model(panel: true), dest = model(thread: "T", panel: true)
        source.edited("a **b** c", fieldWrote: true)   // what the panel's field gives the model after typing with Bold
        source.hand(over: dest)
        XCTAssertEqual(dest.text, "a **b** c")
        let window = host(ComposerView(model: dest), size: CGSize(width: 500, height: 300))
        let field = try XCTUnwrap(Self.field(in: window.contentView!))
        XCTAssertEqual(field.string, "a b c", "the draft a field wrote, shown with its formatting as the docs say")
    }

    func testAPanelComposerKeepsItsLabelWhenBackspaceReachesTheStart() {
        let model = model(panel: true)
        model.address(to: mini)
        XCTAssertFalse(model.backspaceAtStart())
        XCTAssertEqual(model.label, mini)
    }

    // MARK: Return is a new line in the window, and Cmd+Return sends

    private func press(_ characters: String, keyCode: UInt16, flags: NSEvent.ModifierFlags = [], in window: NSWindow) throws {
        window.deliverKey(try XCTUnwrap(NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: flags, timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
                                                         context: nil, characters: characters, charactersIgnoringModifiers: characters, isARepeat: false, keyCode: keyCode)))
    }

    private func pressReturn(_ flags: NSEvent.ModifierFlags = [], in window: NSWindow) throws { try press("\r", keyCode: 36, flags: flags, in: window) }

    /// The window's content with its field holding `text` and the keyboard.
    private func windowField(_ model: ComposerModel, text: String, close: @escaping () -> Void = {}) throws -> (window: NSWindow, field: ComposerTextView) {
        let window = host(ComposerWindowContent(model: model, close: close))
        let field = try XCTUnwrap(Self.field(in: window.contentView!))
        window.makeFirstResponder(field)
        field.insertText(text, replacementRange: NSRange(location: NSNotFound, length: 0))
        return (window, field)
    }

    func testReturnAndShiftReturnInTheWindowsFieldAreANewLineAndSendNothing() throws {
        let model = model()
        var closed = 0
        let (window, field) = try windowField(model, text: "hello", close: { closed += 1 })
        try pressReturn(in: window)
        try pressReturn(.shift, in: window)
        field.insertText("world", replacementRange: NSRange(location: NSNotFound, length: 0))
        XCTAssertEqual(field.string, "hello\n\nworld", "each is a new line")
        XCTAssertEqual(model.sentCount, 0)
        XCTAssertTrue(sent.isEmpty)
        XCTAssertEqual(closed, 0)
    }

    func testCommandReturnInTheWindowsFieldSendsAndClosesTheWindow() throws {
        let model = model()
        var closed = 0
        let (window, _) = try windowField(model, text: "hello", close: { closed += 1 })
        try pressReturn(.command, in: window)
        XCTAssertEqual(model.sentCount, 1)
        try wait("the message is queued") { sent.count == 1 }
        try wait("the window ends") { closed == 1 }
        XCTAssertEqual(model.text, "", "the draft went")
    }

    func testCommandReturnSendsExactlyWhenTheSendButtonDoes() throws {
        let model = model()
        var closed = 0
        let (window, field) = try windowField(model, text: "  ", close: { closed += 1 })
        XCTAssertFalse(model.canSend)
        try pressReturn(.command, in: window)
        XCTAssertEqual(model.sentCount, 0, "blanks are no message")
        field.insertText("hello", replacementRange: NSRange(location: NSNotFound, length: 0))
        field.setMarkedText("ni", selectedRange: NSRange(location: 2, length: 0), replacementRange: NSRange(location: NSNotFound, length: 0))
        try pressReturn(.command, in: window)
        XCTAssertEqual(model.sentCount, 0, "the key belongs to the input method while it composes")
        XCTAssertTrue(field.hasMarkedText())
        field.unmarkText()
        try pressReturn(.command, in: window)
        XCTAssertEqual(model.sentCount, 1, "and once it is committed the same key sends")
        try wait("the window ends") { closed == 1 }
    }

    func testReturnInTheWindowStillPicksFromTheBotList() throws {
        let model = model()
        let (window, field) = try windowField(model, text: "@")
        XCTAssertTrue(model.picking)
        try pressReturn(in: window)
        XCTAssertNotNil(model.label, "the list's own key picks the bot")
        XCTAssertFalse(field.string.contains("\n"), "and the pick is no new line")
        XCTAssertEqual(model.sentCount, 0)
    }

    func testCommandReturnWithTheBotListOpenPicksNoBotAndSendsOnlyAsTheButtonDoes() throws {
        let model = model()
        let (window, field) = try windowField(model, text: "@")
        XCTAssertTrue(model.picking)
        try pressReturn(.command, in: window)
        XCTAssertNil(model.label, "no pick: only Return picks")
        XCTAssertTrue(model.picking, "the list is still open")
        XCTAssertEqual(field.string, "@")
        XCTAssertEqual(model.sentCount, 0, "the send button is off while the list is open, and the key does as it does")
        XCTAssertTrue(sent.isEmpty)
    }

    func testReturnInTheSmallFieldStillSendsAndShiftReturnIsANewLine() throws {
        let model = model()
        let window = host(ComposerView(model: model), size: CGSize(width: 500, height: 300))
        let field = try XCTUnwrap(Self.field(in: window.contentView!))
        window.makeFirstResponder(field)
        field.insertText("hello", replacementRange: NSRange(location: NSNotFound, length: 0))
        try pressReturn(.shift, in: window)
        XCTAssertEqual(field.string, "hello\n")
        XCTAssertEqual(model.sentCount, 0)
        try pressReturn(in: window)
        XCTAssertEqual(model.sentCount, 1, "Return sends there")
        try wait("the message is queued") { sent.count == 1 }
    }

    func testTheHintBesideTheSendButtonNamesTheKeyThatSends() {
        XCTAssertEqual(ComposerView(model: model()).sendHint, "Return to send")
        XCTAssertEqual(ComposerView(model: model(), inWindow: true).sendHint, "\u{2318}Return to send")
    }

    // MARK: the window ends only with a queued message

    func testAReturnThatOnlyPicksInTheBotListLeavesTheWindowOpen() throws {
        let model = model()
        var closed = 0
        let window = host(ComposerWindowContent(model: model, close: { closed += 1 }))
        let field = try XCTUnwrap(Self.field(in: window.contentView!))
        window.makeFirstResponder(field)
        field.insertText("@", replacementRange: NSRange(location: NSNotFound, length: 0))
        XCTAssertTrue(model.picking)
        XCTAssertTrue(model.returnPressed(shift: false, marked: false))
        XCTAssertNotNil(model.label, "the pick named the bot")
        XCTAssertEqual(model.sentCount, 0, "the window closes when the count grows, and it did not")
        XCTAssertEqual(closed, 0)
    }

    func testARefusalWithANoticeLeavesTheWindowOpen() throws {
        let model = model()
        var closed = 0
        let window = host(ComposerWindowContent(model: model, close: { closed += 1 }))
        let field = try XCTUnwrap(Self.field(in: window.contentView!))
        window.makeFirstResponder(field)
        field.insertText("/status", replacementRange: NSRange(location: NSNotFound, length: 0))
        XCTAssertNil(model.submit())
        XCTAssertNotNil(model.notice)
        XCTAssertEqual(model.sentCount, 0)
        XCTAssertEqual(closed, 0)
        XCTAssertEqual(model.text, "/status", "the text stays for the owner to correct")
    }

    func testAMessageTheComposerQueuedClosesTheWindowOnce() throws {
        let model = model()
        var closed = 0
        let window = host(ComposerWindowContent(model: model, close: { closed += 1 }))
        let field = try XCTUnwrap(Self.field(in: window.contentView!))
        window.makeFirstResponder(field)
        field.insertText("hello", replacementRange: NSRange(location: NSNotFound, length: 0))
        XCTAssertTrue(model.returnPressed(shift: false, marked: false))
        XCTAssertEqual(model.sentCount, 1)
        try wait("the window ends") { closed == 1 }
        XCTAssertEqual(model.sentCount, 1, "closing follows the count, which grew once")
        XCTAssertEqual(model.text, "")
    }

    func testAnEmptyReturnQueuesNothingAndLeavesTheWindowOpen() throws {
        let model = model()
        var closed = 0
        _ = host(ComposerWindowContent(model: model, close: { closed += 1 }))
        XCTAssertTrue(model.returnPressed(shift: false, marked: false))
        XCTAssertEqual(model.sentCount, 0)
        XCTAssertEqual(closed, 0)
    }
}
