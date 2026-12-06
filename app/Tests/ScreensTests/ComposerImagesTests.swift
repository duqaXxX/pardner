// The marker of an inline image in a real field (images in place design, 4.1): put in at once at the caret or the drop point, kept through typing, formatting and undo,
// removed as an ordinary edit when it stands for no image, and found again by its id in a field made anew. Every sequence of the design's review rounds that
// was proven on a scratch field is played here on the composer's own.
import AppKit
import Conversation
import CryptoKit
import DesignSystem
import Foundation
import ProtocolHost
@testable import Relay
@testable import Screens
import SwiftUI
import UniformTypeIdentifiers
import XCTest

@MainActor
final class ComposerImagesTests: XCTestCase {
    private let channel = Data(repeating: 0x3F, count: 32)
    private let mini = Data(repeating: 2, count: 32)
    private var sent: [OutboxDraft] = []

    /// A channel's composer; with `bot`, one that sends a prompt to a bot named in its label (a text carries no `images`).
    private func model(bot: Bool = false) -> ComposerModel {
        var state = DevicesState()
        state.rows = [DeviceRow(id: Data(repeating: 1, count: 32), kind: .app, label: nil, shortForm: "", adder: .none, position: 1, active: true, isThisMac: true, seenAt: nil,
                                onlyHolderEpochs: 0, addedWhileRemoving: false)]
        if bot {
            state.rows.append(DeviceRow(id: mini, kind: .bot, label: "mini", shortForm: "", adder: .none, position: 2, active: true, isThisMac: false, seenAt: nil,
                                        onlyHolderEpochs: 0, addedWhileRemoving: false))
        }
        let model = ComposerModel(channel: channel, thread: nil, conversation: ConversationModel(reading: ReadingModel()), devices: DevicesModel(state: state)) { [self] _, draft in
            sent.append(draft)
            return .queued(name: Data(repeating: 0xE1, count: 16))
        }
        if bot {
            model.edited("@")
            model.pick(mini)
        }
        return model
    }

    /// The thumbnail's height in the small field and in the composer's window, the owner's decision of 2026-12-06.
    private let smallHeight: CGFloat = 54, windowHeight: CGFloat = 162

    private func show(_ model: ComposerModel, width: CGFloat = 360, inWindow: Bool = false) throws -> (window: NSWindow, field: ComposerTextView) {
        _ = NSApplication.shared
        _ = PardnerFonts.register()
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: width, height: 240), styleMask: [.titled], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.contentView = NSHostingView(rootView: ComposerView(model: model, inWindow: inWindow).frame(width: width, height: 240))
        window.contentView?.layoutSubtreeIfNeeded()
        addTeardownBlock { window.close() }
        let field = try XCTUnwrap(Self.field(in: window.contentView!))
        window.makeFirstResponder(field)
        field.pasteboard = board()
        return (window, field)
    }

    private static func field(in view: NSView) -> ComposerTextView? {
        if let field = view as? ComposerTextView { return field }
        return view.subviews.lazy.compactMap { field(in: $0) }.first
    }

    /// Runs the main loop until `done`, for at most `seconds`, and fails with `message` when the bound passes.
    private func wait(_ message: String, seconds: Double = 5, until done: () throws -> Bool, file: StaticString = #filePath, line: UInt = #line) rethrows {
        let end = Date().addingTimeInterval(seconds)
        while try !done() {
            if Date() >= end { return XCTFail("gave up after \(seconds) s: \(message)", file: file, line: line) }
            RunLoop.main.run(until: Date().addingTimeInterval(0.01))
        }
    }

    /// One turn of the main queue: what an edit scheduled with `DispatchQueue.main.async` has run when this returns, and the undo manager has closed its group.
    private func turn() {
        var done = false
        DispatchQueue.main.async { done = true }
        wait("a turn of the main queue", until: { done })
    }

    private func board() -> NSPasteboard {
        let board = NSPasteboard(name: NSPasteboard.Name("pardner-test-images-\(UUID().uuidString)"))
        addTeardownBlock { board.releaseGlobally() }
        board.clearContents()
        return board
    }

    /// A PNG of `side` x `side` pixels, its colour from `red`: two with another `red` have other bytes.
    private func png(_ red: CGFloat = 0.8, side: Int = 8) throws -> Data {
        let context = try XCTUnwrap(CGContext(data: nil, width: side, height: side, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
                                              bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue))
        context.setFillColor(red: red, green: 0.1, blue: 0.1, alpha: 1)
        context.fill(CGRect(x: 0, y: 0, width: side, height: side))
        return try XCTUnwrap(NSBitmapImageRep(cgImage: try XCTUnwrap(context.makeImage())).representation(using: .png, properties: [:]))
    }

    /// A PNG of `width` x `height` pixels.
    private func png(width: Int, height: Int) throws -> Data {
        let context = try XCTUnwrap(CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
                                              bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue))
        context.setFillColor(red: 0.1, green: 0.1, blue: 0.8, alpha: 1)
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        return try XCTUnwrap(NSBitmapImageRep(cgImage: try XCTUnwrap(context.makeImage())).representation(using: .png, properties: [:]))
    }

    /// Pastes `data` as an image at the field's selection.
    private func paste(_ data: Data, in field: ComposerTextView) {
        field.pasteboard = board()
        field.pasteboard.setData(data, forType: .png)
        field.paste(nil)
    }

    private func type(_ text: String, in field: ComposerTextView) {
        field.insertText(text, replacementRange: NSRange(location: NSNotFound, length: 0))
    }

    private func markerIDs(_ field: NSTextView) -> [UUID?] { ImageMarker.ids(in: field.textStorage!) }

    private func holdsAll(_ model: ComposerModel, _ count: Int) {
        wait("the composer holds \(count) images", until: { model.attachments.count >= count })
    }

    // MARK: the marker goes in at once

    func testAPastedImageIsAMarkerAtTheCaretAtOnceAndItsImageFollows() throws {
        let model = model()
        let (_, field) = try show(model)
        type("look  now", in: field)
        field.setSelectedRange(NSRange(location: 5, length: 0))
        let image = try png()
        paste(image, in: field)
        // Synchronously: the marker is in the text, its read is pending, and nothing is held yet.
        XCTAssertEqual(field.string, "look \u{FFFC} now")
        XCTAssertEqual(field.selectedRange(), NSRange(location: 6, length: 0), "the caret is after the marker")
        let id = try XCTUnwrap(markerIDs(field).first ?? nil)
        XCTAssertEqual(model.markers, [id])
        XCTAssertEqual(model.text, "look \u{FFFC} now")
        XCTAssertTrue(model.isReading(id))
        XCTAssertTrue(model.attachments.isEmpty)
        XCTAssertFalse(model.canSend, "Return waits for the read")
        let marker = try XCTUnwrap(field.textStorage!.attribute(.attachment, at: 5, effectiveRange: nil) as? ImageMarker)
        XCTAssertEqual(marker.words(in: field.textContainer, at: 5), "Image 1\u{2026}", "while it is read")
        holdsAll(model, 1)
        XCTAssertEqual(model.attachments.first?.marker, id)
        XCTAssertEqual(model.attachments.first?.data, image)
        XCTAssertFalse(model.isReading(id))
        XCTAssertEqual(marker.words(in: field.textContainer, at: 5), "Image 1")
        turn()
        XCTAssertEqual(field.string, "look \u{FFFC} now", "the marker is no orphan: a pass of the field leaves it")
        XCTAssertTrue(model.chips.isEmpty, "the row of chips shows the files that are no inline image")
        XCTAssertTrue(model.canSend)
    }

    func testTheChipIsDrawnAsAnImageTheSizeOfItsBounds() throws {
        let model = model()
        let (_, field) = try show(model)
        paste(try png(), in: field)
        let marker = try XCTUnwrap(field.textStorage!.attribute(.attachment, at: 0, effectiveRange: nil) as? ImageMarker)
        let bounds = marker.attachmentBounds(for: field.textContainer, proposedLineFragment: CGRect(x: 0, y: 0, width: 300, height: 20), glyphPosition: .zero, characterIndex: 0)
        XCTAssertGreaterThan(bounds.width, 30)
        let drawn = try XCTUnwrap(marker.image(forBounds: bounds, textContainer: field.textContainer, characterIndex: 0))
        XCTAssertEqual(drawn.size, bounds.size)
        // The layout asks the attachment for its bounds only when it holds an image: with none the glyph is 1 point wide and no chip shows.
        let layout = try XCTUnwrap(field.layoutManager)
        layout.ensureLayout(for: try XCTUnwrap(field.textContainer))
        XCTAssertEqual(layout.attachmentSize(forGlyphAt: 0).width, bounds.width, accuracy: 0.5)
        holdsAll(model, 1)
        turn()
        let read = marker.attachmentBounds(for: field.textContainer, proposedLineFragment: CGRect(x: 0, y: 0, width: 300, height: 20), glyphPosition: .zero, characterIndex: 0)
        XCTAssertEqual(read.size, CGSize(width: smallHeight, height: smallHeight), "a square image read is a square thumbnail 54 points high in the small field")
        XCTAssertEqual(try XCTUnwrap(marker.image(forBounds: read, textContainer: field.textContainer, characterIndex: 0)).size, read.size)
        layout.ensureLayout(for: try XCTUnwrap(field.textContainer))
        XCTAssertEqual(layout.attachmentSize(forGlyphAt: 0).height, smallHeight, accuracy: 0.5, "the field lays the thumbnail out once the read ends")
        XCTAssertEqual(marker.words(in: field.textContainer, at: 0), "Image 1", "copy still writes its words")
    }

    func testAThumbnailKeepsItsImagesShapeWithinBounds() throws {
        let model = model()
        let (_, field) = try show(model)
        let context = try XCTUnwrap(CGContext(data: nil, width: 400, height: 50, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
                                              bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue))
        context.setFillColor(red: 0.1, green: 0.1, blue: 0.8, alpha: 1)
        context.fill(CGRect(x: 0, y: 0, width: 400, height: 50))
        paste(try XCTUnwrap(NSBitmapImageRep(cgImage: try XCTUnwrap(context.makeImage())).representation(using: .png, properties: [:])), in: field)
        holdsAll(model, 1)
        let marker = try XCTUnwrap(field.textStorage!.attribute(.attachment, at: 0, effectiveRange: nil) as? ImageMarker)
        let bounds = marker.attachmentBounds(for: field.textContainer, proposedLineFragment: CGRect(x: 0, y: 0, width: 300, height: 20), glyphPosition: .zero, characterIndex: 0)
        XCTAssertEqual(bounds.width, smallHeight * 3, "an image eight times as wide as high is cut to a thumbnail three times as wide")
    }

    func testATallImageIsCutToAThumbnailHalfAsWideAsHigh() throws {
        let model = model()
        let (_, field) = try show(model)
        let context = try XCTUnwrap(CGContext(data: nil, width: 50, height: 400, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
                                              bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue))
        context.setFillColor(red: 0.1, green: 0.8, blue: 0.1, alpha: 1)
        context.fill(CGRect(x: 0, y: 0, width: 50, height: 400))
        paste(try XCTUnwrap(NSBitmapImageRep(cgImage: try XCTUnwrap(context.makeImage())).representation(using: .png, properties: [:])), in: field)
        holdsAll(model, 1)
        let marker = try XCTUnwrap(field.textStorage!.attribute(.attachment, at: 0, effectiveRange: nil) as? ImageMarker)
        let bounds = marker.attachmentBounds(for: field.textContainer, proposedLineFragment: CGRect(x: 0, y: 0, width: 300, height: 20), glyphPosition: .zero, characterIndex: 0)
        XCTAssertEqual(bounds.width, smallHeight * 0.5, "an image eight times as high as wide is cut to a thumbnail half as wide as high")
    }

    /// The small field's height binding, which the composer sizes its frame by.
    private func height(of field: ComposerTextView) throws -> CGFloat { try XCTUnwrap(field.coordinator).parent.height }

    func testTheSmallFieldGrowsToHoldTheThumbnailWhenTheReadEnds() throws {
        let model = model()
        let (_, field) = try show(model)
        paste(try png(), in: field)
        let atRest = try height(of: field)
        XCTAssertLessThan(atRest, smallHeight, "the one-line chip fits the two lines of the field at rest")
        holdsAll(model, 1)
        let layout = try XCTUnwrap(field.layoutManager)
        let line = layout.defaultLineHeight(for: ComposerMarkdown.font(strong: false, emphasis: false, code: false, block: nil))
        // The thumbnail is about three lines, within the eight the field grows to: it grows without a keystroke and holds the thumbnail's whole line, so that nothing of it is cut.
        XCTAssertGreaterThan(try height(of: field), atRest + line, "the field grows by lines without a keystroke")
        XCTAssertGreaterThanOrEqual(try height(of: field), layout.lineFragmentRect(forGlyphAt: 0, effectiveRange: nil).height - 0.5, "the field holds the thumbnail's whole line")
        XCTAssertLessThanOrEqual(try height(of: field), line * 8 + 0.5, "and no more than eight lines")
    }

    func testTheWindowsFieldDrawsTheThumbnail162PointsHigh() throws {
        let model = model()
        let (_, field) = try show(model, inWindow: true)
        paste(try png(), in: field)
        holdsAll(model, 1)
        let marker = try XCTUnwrap(field.textStorage!.attribute(.attachment, at: 0, effectiveRange: nil) as? ImageMarker)
        let bounds = marker.attachmentBounds(for: field.textContainer, proposedLineFragment: CGRect(x: 0, y: 0, width: 300, height: 20), glyphPosition: .zero, characterIndex: 0)
        XCTAssertEqual(bounds.size, CGSize(width: windowHeight, height: windowHeight), "a square image read is a square thumbnail 162 points high in the window")
        let layout = try XCTUnwrap(field.layoutManager)
        layout.ensureLayout(for: try XCTUnwrap(field.textContainer))
        XCTAssertEqual(layout.attachmentSize(forGlyphAt: 0).height, windowHeight, accuracy: 0.5, "the window's field lays it out as it is")
    }

    // MARK: never wider than the field

    func testAThumbnailIsNeverWiderThanTheLineAndKeepsItsShape() throws {
        let model = model()
        let (_, field) = try show(model)
        paste(try png(width: 300, height: 100), in: field)
        holdsAll(model, 1)
        let marker = try XCTUnwrap(field.textStorage!.attribute(.attachment, at: 0, effectiveRange: nil) as? ImageMarker)
        func bounds(room: CGFloat) -> CGRect { marker.attachmentBounds(for: field.textContainer, proposedLineFragment: CGRect(x: 0, y: 0, width: room, height: 20), glyphPosition: .zero, characterIndex: 0) }
        XCTAssertEqual(bounds(room: 400).size, CGSize(width: smallHeight * 3, height: smallHeight), "a line with room for it leaves it as it is")
        let narrow = bounds(room: 100)
        XCTAssertEqual(narrow.width, 100, accuracy: 1, "cut to the line")
        XCTAssertEqual(narrow.width / narrow.height, 3, accuracy: 0.1, "the height follows, so that the shape holds")
        let tiny = bounds(room: 4)
        XCTAssertGreaterThanOrEqual(tiny.width, 24, "never so small that its number cannot be read")
        XCTAssertGreaterThanOrEqual(tiny.height, 24)
    }

    func testAWideThumbnailInANarrowFieldStaysInsideIt() throws {
        let model = model()
        // The window's field: a 3:1 thumbnail 162 points high asks for 486, and the composer holds no field narrower than about 270 (the row of buttons under it sets that).
        let (_, field) = try show(model, width: 300, inWindow: true)
        paste(try png(width: 300, height: 100), in: field)
        holdsAll(model, 1)
        let layout = try XCTUnwrap(field.layoutManager)
        layout.ensureLayout(for: try XCTUnwrap(field.textContainer))
        let room = try XCTUnwrap(field.textContainer).size.width
        XCTAssertLessThan(room, windowHeight * 3, "the field is narrower than the thumbnail's natural width")
        XCTAssertLessThanOrEqual(layout.attachmentSize(forGlyphAt: 0).width, room + 0.5, "the thumbnail's right side is not cut")
        XCTAssertLessThanOrEqual(layout.lineFragmentUsedRect(forGlyphAt: 0, effectiveRange: nil).maxX, room + 0.5)
    }

    /// A list item and a quote start their text after a bullet or a bar, which a paragraph style's indent makes room for; TextKit 1 still proposes the container's whole width
    /// (measured 2026-12-06), so the thumbnail takes the indent off it. The 3:1 picture asks for 486 points in the window's field.
    func testAWideThumbnailInAListItemOrAQuoteStaysInsideTheField() throws {
        for block in [ComposerMarkdown.Block.bullet, .quote] {
            let model = model()
            let (_, field) = try show(model, width: 300, inWindow: true)
            type("x", in: field)
            field.setSelectedRange(NSRange(location: 0, length: 1))
            model.format(.block(block), nil)
            turn()
            field.setSelectedRange(NSRange(location: 0, length: 0))
            paste(try png(width: 300, height: 100), in: field)
            holdsAll(model, 1)
            let storage = try XCTUnwrap(field.textStorage)
            XCTAssertEqual(ComposerMarkdown.block(in: storage, at: 0), block, "the picture is the first thing of the item")
            XCTAssertEqual(try XCTUnwrap(storage.attribute(.paragraphStyle, at: 0, effectiveRange: nil) as? NSParagraphStyle).headIndent, block.indent, accuracy: 0.5)
            let layout = try XCTUnwrap(field.layoutManager)
            layout.ensureLayout(for: try XCTUnwrap(field.textContainer))
            let room = try XCTUnwrap(field.textContainer).size.width
            XCTAssertLessThan(room - block.indent, windowHeight * 3, "what is left of the line is narrower than the thumbnail asks for")
            // The used rect is cut to the container: the thumbnail's own right edge is where it starts (after the indent) plus its width.
            XCTAssertLessThanOrEqual(layout.location(forGlyphAt: 0).x + layout.attachmentSize(forGlyphAt: 0).width, room + 0.5, "\(block): the thumbnail ends inside the field")
        }
    }

    func testAWideThumbnailOnTheFirstLineLeavesRoomForTheBotsLabel() throws {
        let model = model(bot: true)
        let (_, field) = try show(model, width: 300, inWindow: true)
        // The label's width is measured by the view a turn after it is drawn.
        try wait("the label's room", until: { field.firstLineIndent > 0 })
        paste(try png(width: 300, height: 100), in: field)
        holdsAll(model, 1)
        let layout = try XCTUnwrap(field.layoutManager)
        layout.ensureLayout(for: try XCTUnwrap(field.textContainer))
        let room = try XCTUnwrap(field.textContainer).size.width
        XCTAssertLessThan(room - field.firstLineIndent, windowHeight * 3, "what is left of the first line is narrower than the thumbnail asks for")
        XCTAssertLessThanOrEqual(layout.lineFragmentUsedRect(forGlyphAt: 0, effectiveRange: nil).maxX, room + 0.5, "the thumbnail starts after the label and ends inside the field")
    }

    func testTheBotsLabelFollowsTheFirstLinesTextWhenAThumbnailLowersIt() throws {
        let model = model(bot: true)
        XCTAssertNotNil(model.label)
        let (_, field) = try show(model)
        turn()
        XCTAssertEqual(try XCTUnwrap(field.coordinator).parent.drop, 0, accuracy: 0.5, "plain text sits on a plain line")
        paste(try png(), in: field)
        holdsAll(model, 1)
        let line = try XCTUnwrap(field.layoutManager).defaultLineHeight(for: ComposerMarkdown.font(strong: false, emphasis: false, code: false, block: nil))
        // The drop is written on a later turn of the main queue.
        try wait("the label follows the words down", until: { try XCTUnwrap(field.coordinator).parent.drop > 10 })
        XCTAssertEqual(try XCTUnwrap(field.coordinator).parent.drop, smallHeight - line, accuracy: 6, "the words start below the thumbnail's top by what it adds to a line")
        // Taking the picture out leaves the line plain again.
        field.setSelectedRange(NSRange(location: 0, length: 1))
        field.delete(nil)
        try wait("the label is back at the top", until: { try XCTUnwrap(field.coordinator).parent.drop < 0.5 })
    }

    private func chipWords(_ field: ComposerTextView, at index: Int) throws -> String {
        try XCTUnwrap(field.textStorage!.attribute(.attachment, at: index, effectiveRange: nil) as? ImageMarker).words(in: field.textContainer, at: index)
    }

    func testTheChipsAreNumberedInTheTextsOrder() throws {
        let model = model()
        let (_, field) = try show(model)
        paste(try png(0.1), in: field)
        holdsAll(model, 1)
        type(" and ", in: field)
        paste(try png(0.2), in: field)
        holdsAll(model, 2)
        XCTAssertEqual([try chipWords(field, at: 0), try chipWords(field, at: 6)], ["Image 1", "Image 2"])
        field.setSelectedRange(NSRange(location: 0, length: 1))
        field.deleteBackward(nil)
        turn()
        XCTAssertEqual(try chipWords(field, at: 5), "Image 1", "the second is the first now")
    }

    func testAFileThatIsNoImageStaysAChipAndTypesNothing() throws {
        let model = model()
        let (_, field) = try show(model)
        type("kept", in: field)
        let file = TestTemp.base.appendingPathComponent("pardner-images-test-\(UUID().uuidString).txt")
        try Data("hello".utf8).write(to: file)
        defer { try? FileManager.default.removeItem(at: file) }
        field.pasteboard = board()
        field.pasteboard.writeObjects([file as NSURL])
        field.paste(nil)
        holdsAll(model, 1)
        XCTAssertEqual(model.chips.map(\.name), [file.lastPathComponent])
        XCTAssertEqual(model.text, "kept")
        XCTAssertEqual(model.markers, [])
    }

    func testAnImageAndAFileTogetherPutTheImageInTheTextAndTheFileInTheChips() throws {
        let model = model()
        let (_, field) = try show(model)
        let file = TestTemp.base.appendingPathComponent("pardner-images-test-\(UUID().uuidString).png")
        try png().write(to: file)
        let note = TestTemp.base.appendingPathComponent("pardner-images-test-\(UUID().uuidString).txt")
        try Data("hello".utf8).write(to: note)
        defer { try? FileManager.default.removeItem(at: file); try? FileManager.default.removeItem(at: note) }
        field.pasteboard = board()
        field.pasteboard.writeObjects([note as NSURL, file as NSURL])
        field.paste(nil)
        holdsAll(model, 2)
        XCTAssertEqual(field.string, "\u{FFFC}")
        XCTAssertEqual(model.chips.map(\.name), [note.lastPathComponent])
        XCTAssertEqual(model.attachments.filter { $0.marker != nil }.map(\.name), [file.lastPathComponent])
    }

    func testSeveralImagesOfOnePasteGoInOneAfterTheOtherAtTheCaret() throws {
        let model = model()
        let (_, field) = try show(model)
        type("ab", in: field)
        field.setSelectedRange(NSRange(location: 1, length: 0))
        let files = try (0..<3).map { index -> URL in
            let url = TestTemp.base.appendingPathComponent("pardner-images-test-\(UUID().uuidString)-\(index).png")
            try png(CGFloat(index) / 4).write(to: url)
            return url
        }
        defer { files.forEach { try? FileManager.default.removeItem(at: $0) } }
        field.pasteboard = board()
        field.pasteboard.writeObjects(files as [NSURL])
        field.paste(nil)
        XCTAssertEqual(field.string, "a\u{FFFC}\u{FFFC}\u{FFFC}b")
        XCTAssertEqual(Set(model.markers.compactMap { $0 }).count, 3, "three ids, each its own call")
        holdsAll(model, 3)
        // Each marker finds its own image, whichever read ended first.
        let ids = markerIDs(field).compactMap { $0 }
        XCTAssertEqual(ids.map { id in model.attachments.first { $0.marker == id }?.name }, files.map(\.lastPathComponent))
    }

    // MARK: a read that ends without an image

    func testARefusedImageIsRemovedAsAnEditKeepingTheCaretTheFormattingAndTheNotice() throws {
        let model = model()
        let (_, field) = try show(model)
        type("ab", in: field)
        field.textStorage!.addAttribute(.composerStrong, value: true, range: NSRange(location: 0, length: 2))
        field.didChangeText()
        turn()
        field.setSelectedRange(NSRange(location: 1, length: 0))
        paste(Data("not an image".utf8), in: field)
        XCTAssertEqual(field.string, "a\u{FFFC}b", "the marker goes in at once, before the read has said anything")
        wait("the read refuses it and the field removes the marker", until: { !field.string.contains("\u{FFFC}") })
        XCTAssertEqual(field.string, "ab")
        XCTAssertEqual(field.selectedRange(), NSRange(location: 1, length: 0), "the caret is where it was")
        XCTAssertNotNil(field.textStorage!.attribute(.composerStrong, at: 0, effectiveRange: nil), "the formatting stays")
        XCTAssertEqual(model.text, "**ab**")
        XCTAssertEqual(model.markers, [])
        XCTAssertEqual(model.notice, "Pardner could not read this image.", "the edit that removed the marker left the line that says why")
        XCTAssertTrue(model.attachments.isEmpty)
        // An ordinary edit afterwards takes the notice, as any does.
        type("c", in: field)
        XCTAssertNil(model.notice)
    }

    func testTheUndoWalkReachesEveryEarlierStateAndAnOrphanItBringsBackStaysUntilTheNextEdit() throws {
        let model = model()
        let (_, field) = try show(model)
        type("ab", in: field)
        turn()
        paste(Data("not an image".utf8), in: field)
        wait("the marker is removed", until: { !field.string.contains("\u{FFFC}") })
        turn()
        let undo = try XCTUnwrap(field.undoManager)
        undo.undo()
        XCTAssertEqual(field.string, "ab\u{FFFC}", "an undo of the removal brings the marker back")
        XCTAssertEqual(model.markers.count, 1)
        turn()
        XCTAssertEqual(field.string, "ab\u{FFFC}", "no removal while it was undone: it stays visible")
        let id = try XCTUnwrap(model.markers.first ?? nil)
        XCTAssertFalse(model.holdsImage(for: id), "it stands for no image")
        guard case .success(let out) = ComposerModel.outgoing(model.text, markers: model.markers, attachments: model.attachments, prompt: false) else { return XCTFail("refused") }
        XCTAssertEqual(out.text, "ab", "and counts nowhere: the message has no trace of it")
        // The walk goes on past it, down to the empty field: each undo takes back one earlier edit.
        var steps = 0
        while undo.canUndo, steps < 10 {
            undo.undo()
            turn()
            steps += 1
        }
        XCTAssertEqual(field.string, "", "the walk reaches the first state")
        XCTAssertTrue(undo.canRedo)
    }

    func testAnOrphanAnUndoBroughtBackGoesAtTheNextOrdinaryEdit() throws {
        let model = model()
        let (_, field) = try show(model)
        type("ab", in: field)
        turn()
        paste(Data("not an image".utf8), in: field)
        wait("the marker is removed", until: { !field.string.contains("\u{FFFC}") })
        turn()
        try XCTUnwrap(field.undoManager).undo()
        turn()
        XCTAssertEqual(field.string, "ab\u{FFFC}")
        type("c", in: field)
        wait("the orphan goes with the next edit", until: { !field.string.contains("\u{FFFC}") })
        XCTAssertTrue(field.string.contains("c"))
        XCTAssertEqual(model.markers, [])
    }

    func testNoOrphanIsRemovedWhileTheFieldHoldsMarkedText() throws {
        let model = model()
        let (_, field) = try show(model)
        paste(Data("not an image".utf8), in: field)
        field.setMarkedText("ni", selectedRange: NSRange(location: 2, length: 0), replacementRange: field.selectedRange())
        XCTAssertTrue(field.hasMarkedText())
        wait("the read has refused the image", until: { model.notice != nil })
        turn()
        XCTAssertTrue(field.string.contains("\u{FFFC}"), "the marker waits while an input method composes")
        XCTAssertEqual(field.string.replacingOccurrences(of: "\u{FFFC}", with: ""), "ni")
        field.insertText("ni", replacementRange: NSRange(location: NSNotFound, length: 0))
        wait("the next change without marked text removes it", until: { !field.string.contains("\u{FFFC}") })
        XCTAssertEqual(field.string, "ni")
    }

    func testAMarkerPastedWhileItsReadIsInFlightIsNoOrphan() throws {
        // Round 3, row 17: a main-queue block runs before a main-actor task started after it, so the id must be pending before `attach` returns.
        let model = model()
        let (_, field) = try show(model)
        paste(try png(side: 600), in: field)
        let id = try XCTUnwrap(markerIDs(field).first ?? nil)
        XCTAssertTrue(model.isReading(id), "pending on return")
        XCTAssertTrue(model.holdsImage(for: id))
        turn()
        XCTAssertTrue(field.string.contains("\u{FFFC}"), "the pass that came first left it")
        holdsAll(model, 1)
        turn()
        XCTAssertEqual(field.string, "\u{FFFC}")
    }

    func testATypedU_FFFCIsRemovedAsAnOrphanAndCountsNowhereUntilThen() throws {
        let model = model()
        let (_, field) = try show(model)
        type("a\u{FFFC}b", in: field)
        XCTAssertEqual(model.markers, [nil], "a U+FFFC with no marker is nil in the model's list")
        XCTAssertTrue(model.canSend, "the text holds letters")
        wait("the orphan goes", until: { !field.string.contains("\u{FFFC}") })
        XCTAssertEqual(model.text, "ab")
        type("\u{FFFC}", in: field)
        XCTAssertEqual(model.markers, [nil])
        wait("the lone orphan goes", until: { model.markers.isEmpty })
    }

    // MARK: the sequences the rounds proved

    func testADeletedMarkersImageIsHeldForTheUndoAndCountsNowhereUntilTheMarkerIsBack() throws {
        let model = model()
        let (_, field) = try show(model)
        paste(try png(), in: field)
        holdsAll(model, 1)
        turn()
        field.setSelectedRange(NSRange(location: 0, length: 1))
        field.deleteBackward(nil)
        turn()
        XCTAssertEqual(model.markers, [])
        XCTAssertEqual(model.attachments.count, 1, "the image is held, for the undo")
        XCTAssertFalse(model.canSend, "backspace over the only image, then Return: nothing is referenced and there is no text")
        XCTAssertNil(model.submit())
        XCTAssertTrue(sent.isEmpty)
        try XCTUnwrap(field.undoManager).undo()
        XCTAssertEqual(field.string, "\u{FFFC}")
        XCTAssertEqual(model.markers.compactMap { $0 }, [model.attachments[0].marker].compactMap { $0 }, "the undone marker is the same one, with its image")
        XCTAssertTrue(model.canSend)
        turn()
        XCTAssertEqual(field.string, "\u{FFFC}", "it is no orphan")
    }

    func testTheReadsEndingInAnyOrderLeaveEachMarkerOnItsOwnImage() throws {
        // Rows 1 and 4: a large image pasted, then small ones at once; the ids, not the ranks, say which image a marker shows.
        let model = model()
        let (_, field) = try show(model)
        let images = [try png(0.1, side: 900), try png(0.2, side: 4), try png(0.3, side: 300)]
        for image in images {
            paste(image, in: field)
            type(" ", in: field)
        }
        holdsAll(model, 3)
        for (index, id) in markerIDs(field).compactMap({ $0 }).enumerated() {
            XCTAssertEqual(model.attachments.first { $0.marker == id }?.data, images[index], "marker \(index + 1)")
        }
    }

    func testAFieldMadeAnewGetsEveryMarkerBackWithItsImageAndTheFormatting() throws {
        // Row 2: the window opens and closes, so a field is made again from the model's text and its markers.
        let model = model()
        let (_, field) = try show(model)
        type("one two", in: field)
        field.setSelectedRange(NSRange(location: 3, length: 0))
        paste(try png(0.1), in: field)
        holdsAll(model, 1)
        field.setSelectedRange(NSRange(location: (field.string as NSString).length, length: 0))
        paste(try png(0.2), in: field)
        holdsAll(model, 2)
        turn()
        field.textStorage!.addAttribute(.composerStrong, value: true, range: NSRange(location: 0, length: 3))
        field.didChangeText()
        XCTAssertEqual(model.text, "**one**\u{FFFC} two\u{FFFC}")
        let ids = markerIDs(field)
        XCTAssertEqual(ids.compactMap { $0 }.count, 2)
        let (_, anew) = try show(model)
        XCTAssertEqual(anew.string, field.string)
        XCTAssertEqual(markerIDs(anew), ids, "each marker is back, by its id")
        XCTAssertNotNil(anew.textStorage!.attribute(.composerStrong, at: 0, effectiveRange: nil), "the formatting is read as formatting")
        XCTAssertEqual(try chipWords(anew, at: 3), "Image 1")
        turn()
        XCTAssertEqual(anew.string, field.string, "a pass of the new field removes nothing")
    }

    func testABareU_FFFCAnUndoBringsBackNeverTakesAnotherMarkersImage() throws {
        // Round 4, row 19: the model's list holds a nil for it, in text order.
        let model = model(bot: true)
        let (_, field) = try show(model)
        type("x ", in: field)
        let image = try png(0.5)
        paste(image, in: field)
        holdsAll(model, 1)
        turn()
        let id = try XCTUnwrap(model.attachments.first?.marker)
        field.setSelectedRange(NSRange(location: 1, length: 0))
        type("\u{FFFC}", in: field)
        XCTAssertEqual(model.markers, [nil, id])
        wait("the bare one is removed", until: { model.markers == [id] })
        turn()
        try XCTUnwrap(field.undoManager).undo()
        XCTAssertEqual(model.markers, [nil, id], "the bare one is back before the real marker")
        turn()
        XCTAssertEqual(model.markers, [nil, id])
        // A field made anew puts the id on the real marker, not on the bare one.
        let (_, anew) = try show(model)
        XCTAssertEqual(markerIDs(anew), [nil, id])
        // And the message puts the image at its own place.
        XCTAssertNotNil(model.submit())
        wait("the message is handed over", until: { !sent.isEmpty })
        let draft = try XCTUnwrap(sent.first)
        let content = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(draft.content.utf8)) as? [String: Any])
        XCTAssertEqual(content["text"] as? String, "x [Image 1]")
        XCTAssertEqual((content["images"] as? [[String: Any]])?.first?["at"] as? Int, 11)
        XCTAssertEqual(draft.files.map(\.bytes), [image])
    }

    func testTwoImagesAroundARefusedOneAnUndoBroughtBackKeepTheirOwnPlaces() throws {
        // Round 5, section E: A, a refused C, B; the read of C ends last, so its removal is the last edit and one undo brings C back as an ImageMarker no image holds.
        let model = model(bot: true)
        let (_, field) = try show(model)
        let a = try png(0.1), b = try png(0.2)
        paste(a, in: field)
        type(" b ", in: field)
        paste(Data("not an image".utf8), in: field)
        type(" c ", in: field)
        paste(b, in: field)
        holdsAll(model, 2)
        wait("C is refused and removed", until: { model.notice != nil && model.markers.count == 2 })
        turn()
        XCTAssertEqual(field.string, "\u{FFFC} b  c \u{FFFC}")
        try XCTUnwrap(field.undoManager).undo()
        XCTAssertEqual(model.markers.count, 3, "C is back, with an id and no image")
        turn()
        XCTAssertEqual(model.markers.count, 3, "and stays")
        let held = Set(model.attachments.compactMap(\.marker))
        XCTAssertEqual(model.markers.compactMap { $0 }.filter { held.contains($0) }.count, 2)
        // The message sends A and B at their places, numbered 1 and 2, the refused one nowhere.
        XCTAssertNotNil(model.submit())
        wait("the message is handed over", until: { !sent.isEmpty })
        let draft = try XCTUnwrap(sent.first)
        let content = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(draft.content.utf8)) as? [String: Any])
        XCTAssertEqual(content["text"] as? String, "[Image 1] b  c [Image 2]")
        let entries = try XCTUnwrap(content["images"] as? [[String: Any]])
        XCTAssertEqual(entries.map { $0["at"] as? Int }, [9, 24])
        XCTAssertEqual(Set(draft.files.map(\.bytes)), [a, b])
    }

    func testTheMarkerSurvivesAToolOverASelectionThatHoldsIt() throws {
        let model = model()
        let (_, field) = try show(model)
        type("ab", in: field)
        field.setSelectedRange(NSRange(location: 1, length: 0))
        paste(try png(), in: field)
        holdsAll(model, 1)
        let before = markerIDs(field)
        field.setSelectedRange(NSRange(location: 0, length: 3))
        model.format(.strong, nil)
        turn()
        XCTAssertEqual(markerIDs(field), before, "formatting restyles the text and keeps the attachment")
        XCTAssertNotNil(field.textStorage!.attribute(.composerStrong, at: 0, effectiveRange: nil))
        XCTAssertEqual(field.string, "a\u{FFFC}b")
    }

    // MARK: the other ways in

    func testTheAttachButtonPutsAnImageAtTheCaretAndAFileInTheChips() throws {
        let model = model()
        let (_, field) = try show(model)
        type("ab", in: field)
        field.setSelectedRange(NSRange(location: 1, length: 0))
        let image = TestTemp.base.appendingPathComponent("pardner-images-test-\(UUID().uuidString).png")
        try png().write(to: image)
        let note = TestTemp.base.appendingPathComponent("pardner-images-test-\(UUID().uuidString).txt")
        try Data("hello".utf8).write(to: note)
        defer { try? FileManager.default.removeItem(at: image); try? FileManager.default.removeItem(at: note) }
        model.attachChosen([.file(image), .file(note)])
        XCTAssertEqual(field.string, "a\u{FFFC}b")
        holdsAll(model, 2)
        XCTAssertEqual(model.chips.map(\.name), [note.lastPathComponent])
    }

    /// A drop of `board` at `location` of the window.
    @MainActor private final class Drop: NSObject, @preconcurrency NSDraggingInfo {
        let draggingPasteboard: NSPasteboard
        let window: NSWindow?
        let draggingLocation: NSPoint
        let source: Any?
        init(_ board: NSPasteboard, in window: NSWindow?, at location: NSPoint, from source: Any? = nil) { (draggingPasteboard, self.window, draggingLocation, self.source) = (board, window, location, source) }
        var draggingDestinationWindow: NSWindow? { window }
        var draggingSourceOperationMask: NSDragOperation { .copy }
        var draggedImageLocation: NSPoint { draggingLocation }
        var draggedImage: NSImage? { nil }
        var draggingSource: Any? { source }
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

    func testADroppedImageGoesInAtTheDropPoint() throws {
        for (x, expected) in [(CGFloat(0), "\u{FFFC}ab"), (CGFloat(300), "ab\u{FFFC}")] {
            let model = model()
            let (window, field) = try show(model)
            type("ab", in: field)
            // The point of the field's first line, `x` points from its left edge, in the window's coordinates.
            let point = field.convert(NSPoint(x: x, y: 5), to: nil)
            let dropped = board()
            dropped.setData(try png(), forType: .png)
            XCTAssertEqual(field.draggingEntered(Drop(dropped, in: window, at: point)), .copy)
            XCTAssertTrue(field.performDragOperation(Drop(dropped, in: window, at: point)))
            XCTAssertEqual(field.string, expected)
            holdsAll(model, 1)
            XCTAssertEqual(model.attachments.first?.marker, model.markers.first ?? nil)
        }
    }

    func testADragOfASelectionThatHoldsAMarkerIsRefusedInsideTheField() throws {
        let model = model()
        let (window, field) = try show(model)
        type("ab", in: field)
        field.setSelectedRange(NSRange(location: 1, length: 0))
        paste(try png(), in: field)
        holdsAll(model, 1)
        let dragged = board()
        dragged.setString("a[Image 1]", forType: .string)
        field.setSelectedRange(NSRange(location: 0, length: 3))
        let own = Drop(dragged, in: window, at: NSPoint(x: 340, y: 235), from: field)
        XCTAssertEqual(field.draggingEntered(own), [])
        XCTAssertEqual(field.draggingUpdated(own), [])
        XCTAssertFalse(field.performDragOperation(own))
        XCTAssertEqual(field.string, "a\u{FFFC}b", "nothing moved")
        // A file dragged in from outside is taken as before, whatever the selection holds.
        let file = board()
        file.setData(try png(), forType: .png)
        XCTAssertEqual(field.draggingEntered(Drop(file, in: window, at: NSPoint(x: 340, y: 235))), .copy)
    }

    func testReadingASelectionDropsTheU_FFFCAndAPictureAloneIsRefused() throws {
        let model = model()
        let (_, field) = try show(model)
        type("ab", in: field)
        field.setSelectedRange(NSRange(location: 1, length: 0))
        let board = board()
        board.setString("x\u{FFFC}y", forType: .string)
        XCTAssertTrue(field.readSelection(from: board, type: .string))
        XCTAssertEqual(field.string, "axyb", "no U+FFFC comes in through a Service or a drop AppKit takes itself")
        XCTAssertEqual(model.markers, [])
        let lone = self.board()
        lone.setString("\u{FFFC}", forType: .string)
        XCTAssertFalse(field.readSelection(from: lone, type: .string))
        XCTAssertEqual(field.string, "axyb")
        let plain = self.board()
        plain.setString("zz", forType: .string)
        XCTAssertTrue(field.readSelection(from: plain, type: .string), "a text with none is read as before")
        XCTAssertTrue(field.string.contains("zz"))
    }

    // MARK: a U+FFFC followed by a combining mark is still one marker (review round 1, row 1)

    private func hex(_ data: Data) -> String { SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined() }

    func testACombiningMarkTypedAfterAChipLeavesEveryChipCountedAndAtItsOwnPlace() throws {
        let model = model(bot: true)
        let (_, field) = try show(model)
        type("see ", in: field)
        let first = try png(0.1), second = try png(0.6)
        paste(first, in: field)
        holdsAll(model, 1)
        type("\u{0301} and ", in: field)
        paste(second, in: field)
        holdsAll(model, 2)
        turn()
        XCTAssertEqual(field.string, "see \u{FFFC}\u{0301} and \u{FFFC}")
        let ids = markerIDs(field)
        XCTAssertEqual(ids.count, 2, "one entry for each U+FFFC")
        XCTAssertFalse(ids.contains { $0 == nil })
        XCTAssertEqual(model.markers, ids)
        XCTAssertEqual(model.attachments.count, 2, "no marker was taken for an orphan")
        // A field made anew puts each id on its own U+FFFC.
        let (_, anew) = try show(model)
        XCTAssertEqual(markerIDs(anew), ids)
        // The message puts each image after its own words.
        XCTAssertNotNil(model.submit())
        wait("the message is handed over", until: { !sent.isEmpty })
        let draft = try XCTUnwrap(sent.first)
        let content = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(draft.content.utf8)) as? [String: Any])
        XCTAssertEqual(content["text"] as? String, "see [Image 1]\u{0301} and [Image 2]")
        let entries = try XCTUnwrap(content["images"] as? [[String: Any]])
        XCTAssertEqual(entries.map { $0["sha256"] as? String }, [hex(first), hex(second)])
        XCTAssertEqual(entries.map { $0["at"] as? Int }, [13, 28])
    }

    func testCopyWritesAMarkerACombiningMarkFollowsAsTheWordsOfItsChip() throws {
        let model = model()
        let (_, field) = try show(model)
        type("a", in: field)
        paste(try png(0.1), in: field)
        holdsAll(model, 1)
        type("\u{0301}b", in: field)
        field.setSelectedRange(NSRange(location: 1, length: 2))
        let out = board()
        XCTAssertTrue(field.writeSelection(to: out, types: [.string]))
        XCTAssertEqual(out.string(forType: .string), "[Image 1]\u{0301}")
    }

    func testNoU_FFFCEntersThroughAServiceOrAPasteWhateverFollowsIt() throws {
        let model = model()
        let (_, field) = try show(model)
        type("ab", in: field)
        field.setSelectedRange(NSRange(location: 1, length: 0))
        let service = board()
        service.setString("x\u{FFFC}\u{0301}y", forType: .string)
        XCTAssertTrue(field.readSelection(from: service, type: .string))
        XCTAssertFalse(field.string.unicodeScalars.contains("\u{FFFC}"), "the Service's text: \(field.string.debugDescription)")
        let pasted = board()
        pasted.setString("p\u{FFFC}\u{0301}q", forType: .string)
        field.pasteboard = pasted
        field.paste(nil)
        XCTAssertFalse(field.string.unicodeScalars.contains("\u{FFFC}"), "the paste's text: \(field.string.debugDescription)")
        XCTAssertEqual(model.markers, [])
    }

    func testCopyAndCutWriteAMarkerAsTheWordsOfItsChip() throws {
        let model = model()
        let (_, field) = try show(model)
        type("a", in: field)
        paste(try png(0.1), in: field)
        holdsAll(model, 1)
        type("b", in: field)
        paste(try png(0.2), in: field)
        holdsAll(model, 2)
        field.setSelectedRange(NSRange(location: 0, length: (field.string as NSString).length))
        let out = board()
        XCTAssertTrue(field.writeSelection(to: out, types: [.string, .rtf, .rtfd]))
        XCTAssertEqual(out.string(forType: .string), "a[Image 1]b[Image 2]")
        let rtfd = try XCTUnwrap(out.data(forType: .rtfd))
        let read = try XCTUnwrap(NSAttributedString(rtfd: rtfd, documentAttributes: nil))
        XCTAssertEqual(read.string, "a[Image 1]b[Image 2]", "no picture in the rich text either")
        var attachments = 0
        read.enumerateAttribute(.attachment, in: NSRange(location: 0, length: read.length)) { value, _, _ in if value != nil { attachments += 1 } }
        XCTAssertEqual(attachments, 0)
        // A bare U+FFFC is written as nothing.
        let bare = ComposerTextView(frame: NSRect(x: 0, y: 0, width: 100, height: 40))
        bare.textStorage?.setAttributedString(NSAttributedString(string: "p\u{FFFC}q"))
        bare.setSelectedRange(NSRange(location: 0, length: 3))
        let bareBoard = board()
        bareBoard.declareTypes([.string], owner: nil)
        XCTAssertTrue(bare.writeSelection(to: bareBoard, types: [.string]))
        XCTAssertEqual(bareBoard.string(forType: .string), "pq")
    }

    func testCopyAndCutLookAtEveryRangeOfASelection() throws {
        let model = model()
        let (_, field) = try show(model)
        type("a", in: field)
        paste(try png(0.1), in: field)
        holdsAll(model, 1)
        type("b", in: field)
        paste(try png(0.2), in: field)
        holdsAll(model, 2)
        type("c", in: field)
        XCTAssertEqual(field.string, "a\u{FFFC}b\u{FFFC}c")
        // The marker is in the second range only: the first holds none.
        field.setSelectedRanges([NSValue(range: NSRange(location: 0, length: 1)), NSValue(range: NSRange(location: 3, length: 2))], affinity: .downstream, stillSelecting: false)
        let out = board()
        XCTAssertTrue(field.writeSelection(to: out, types: [.string, .rtf, .rtfd]))
        let words = try XCTUnwrap(out.string(forType: .string))
        XCTAssertFalse(words.contains("\u{FFFC}"), "no picture is written: \(words.debugDescription)")
        XCTAssertTrue(words.contains("[Image 2]c"), "the chip is its number in the field's text: \(words.debugDescription)")
        XCTAssertTrue(words.hasPrefix("a"))
        let rtfd = try XCTUnwrap(out.data(forType: .rtfd))
        XCTAssertFalse(try XCTUnwrap(NSAttributedString(rtfd: rtfd, documentAttributes: nil)).string.contains("\u{FFFC}"))
    }

    /// A board with a text and the rich text of it, which holds a picture `shot.png` after `lead`.
    private func boardWithAPicture(after lead: String, text: String? = nil) throws -> NSPasteboard {
        let wrapper = FileWrapper(regularFileWithContents: try png())
        wrapper.preferredFilename = "shot.png"
        let content = NSMutableAttributedString(string: lead)
        content.append(NSAttributedString(attachment: NSTextAttachment(fileWrapper: wrapper)))
        let board = board()
        board.declareTypes([.rtfd, .string], owner: nil)
        board.setData(try XCTUnwrap(content.rtfd(from: NSRange(location: 0, length: content.length))), forType: .rtfd)
        board.setString(text ?? content.string, forType: .string)
        return board
    }

    func testAServiceTextWithAPictureAttachesItAndNoticesWhatItCouldNotRead() throws {
        let model = model()
        let (_, field) = try show(model)
        type("ab", in: field)
        field.setSelectedRange(NSRange(location: 1, length: 0))
        XCTAssertTrue(field.readSelection(from: try boardWithAPicture(after: "x"), type: .string))
        XCTAssertEqual(field.string, "axb")
        holdsAll(model, 1)
        XCTAssertEqual(model.chips.map(\.name), ["shot.png"], "the picture of a Service's text is a chip, as a paste's is")
        // A picture alone is attached, with no text to read.
        XCTAssertTrue(field.readSelection(from: try boardWithAPicture(after: ""), type: .string))
        XCTAssertEqual(field.string, "axb")
        holdsAll(model, 2)
        // A text that says it has a picture and holds none Pardner can read: the owner is told.
        let lone = board()
        lone.setString("\u{FFFC}", forType: .string)
        XCTAssertFalse(field.readSelection(from: lone, type: .string))
        XCTAssertEqual(model.notice, "Pardner could not read a picture or file in that text.")
    }

    func testAServiceTextIsRefusedForTheMarksItsStrippedTextWouldJoin() throws {
        let model = model()
        let (_, field) = try show(model)
        type("ab", in: field)
        field.setSelectedRange(NSRange(location: 1, length: 0))
        let marks = String(repeating: "\u{0301}", count: 20)
        // Each side of the picture holds 20 marks, which the picture keeps apart: without it the text has 40 after one letter.
        let service = board()
        service.setString("e" + marks + "\u{FFFC}" + marks, forType: .string)
        XCTAssertFalse(field.readSelection(from: service, type: .string))
        XCTAssertEqual(field.string, "ab")
        XCTAssertEqual(model.notice, "That text was not added: one of its characters carries more than \(CodeMarks.stackLimit) combining marks.")
    }

    func testTheAttachButtonPutsTheChipAfterTheSelectionAndAPasteReplacesIt() throws {
        let model = model()
        let (_, field) = try show(model)
        type("abc", in: field)
        field.setSelectedRange(NSRange(location: 1, length: 1))
        let image = TestTemp.base.appendingPathComponent("pardner-images-test-\(UUID().uuidString).png")
        try png().write(to: image)
        defer { try? FileManager.default.removeItem(at: image) }
        model.attachChosen([.file(image)])
        XCTAssertEqual(field.string, "ab\u{FFFC}c", "the selected text stays")
        holdsAll(model, 1)
        field.setSelectedRange(NSRange(location: 0, length: 1))
        paste(try png(0.3), in: field)
        XCTAssertEqual(field.string, "\u{FFFC}b\u{FFFC}c", "a paste replaces the selected text")
    }

    func testAPastedTextWithAPictureInItStillMakesChipsAboveTheField() throws {
        let model = model()
        let (_, field) = try show(model)
        let wrapper = FileWrapper(regularFileWithContents: try png())
        wrapper.preferredFilename = "shot.png"
        let content = NSMutableAttributedString(string: "look ")
        content.append(NSAttributedString(attachment: NSTextAttachment(fileWrapper: wrapper)))
        let board = board()
        board.declareTypes([.rtfd, .string], owner: nil)
        board.setData(try XCTUnwrap(content.rtfd(from: NSRange(location: 0, length: content.length))), forType: .rtfd)
        board.setString(content.string, forType: .string)
        field.pasteboard = board
        field.paste(nil)
        holdsAll(model, 1)
        XCTAssertEqual(model.text, "look ", "the picture of a rich text is a chip, as it was")
        XCTAssertEqual(model.chips.map(\.name), ["shot.png"])
    }

    // MARK: an image of any type the system reads

    /// `png()` written as `type` ("public.jpeg", ...) by ImageIO.
    private func encoded(as type: UTType) throws -> Data {
        let image = try XCTUnwrap(NSBitmapImageRep(data: try png(side: 40))?.cgImage)
        let out = NSMutableData()
        let destination = try XCTUnwrap(CGImageDestinationCreateWithData(out, type.identifier as CFString, 1, nil))
        CGImageDestinationAddImage(destination, image, nil)
        XCTAssertTrue(CGImageDestinationFinalize(destination))
        return out as Data
    }

    /// A one-page PDF, which NSImage reads and the board offers no TIFF for (measured 2026-12-06 on macOS 27.2: it does for JPEG, HEIC and GIF).
    private func pdf() throws -> Data {
        let out = NSMutableData()
        var box = CGRect(x: 0, y: 0, width: 80, height: 40)
        let context = try XCTUnwrap(CGContext(consumer: try XCTUnwrap(CGDataConsumer(data: out)), mediaBox: &box, nil))
        context.beginPDFPage(nil)
        context.setFillColor(red: 0.2, green: 0.6, blue: 0.2, alpha: 1)
        context.fill(box)
        context.endPDFPage()
        context.closePDF()
        return out as Data
    }

    func testAnImageOfAnotherTypeAloneOnTheBoardIsPastedAsAMarker() throws {
        for (type, data) in [(NSPasteboard.PasteboardType("public.jpeg"), try encoded(as: .jpeg)), (.init("public.heic"), try encoded(as: .heic)), (.init("com.compuserve.gif"), try encoded(as: .gif))] {
            let model = model()
            let (_, field) = try show(model)
            field.pasteboard.setData(data, forType: type)
            field.paste(nil)
            XCTAssertEqual(model.markers.count, 1, type.rawValue)
            XCTAssertTrue(field.string.contains("\u{FFFC}"), type.rawValue)
            holdsAll(model, 1)
            XCTAssertNil(model.notice, type.rawValue)
        }
    }

    func testCtrlVPastesAnImageOfAnotherTypeToo() throws {
        let model = model()
        let (window, field) = try show(model)
        field.pasteboard.setData(try encoded(as: .jpeg), forType: NSPasteboard.PasteboardType("public.jpeg"))
        window.deliverKey(try key(.control, in: window))
        holdsAll(model, 1)
        XCTAssertEqual(model.markers.count, 1)
    }

    func testAnImageOfAnotherTypeBesideATextIsPastedAsTheText() throws {
        let model = model()
        let (_, field) = try show(model)
        field.pasteboard.setData(try encoded(as: .jpeg), forType: NSPasteboard.PasteboardType("public.jpeg"))
        field.pasteboard.setString("hello", forType: .string)
        field.paste(nil)
        XCTAssertEqual(model.text, "hello", "a copy of a cell or a web page carries a picture of itself too: the text wins, as before")
        XCTAssertTrue(model.markers.isEmpty)
    }

    func testABoardWithNoImageAndNoTextPastesNothing() throws {
        let model = model()
        let (_, field) = try show(model)
        field.pasteboard.setData(Data("<b>x</b>".utf8), forType: .html)
        field.paste(nil)
        XCTAssertTrue(model.markers.isEmpty)
        XCTAssertTrue(model.attachments.isEmpty)
    }

    private static let svgWithNoSize = Data("<svg xmlns=\"http://www.w3.org/2000/svg\"/>".utf8)
    private let svg = NSPasteboard.PasteboardType("public.svg-image")

    /// An SVG with no size is a type `NSImage` reads (the board counts as an image) and yields no picture and no TIFF (measured 2026-12-06 on macOS 27.2).
    func testAnImageTheBoardCannotGiveTellsTheOwnerOnPasteAndAddsNothing() throws {
        let model = model()
        let (_, field) = try show(model)
        field.pasteboard.setData(Self.svgWithNoSize, forType: svg)
        XCTAssertTrue(ComposerTextView.holdsFile(field.pasteboard), "it counts as an image")
        field.paste(nil)
        XCTAssertEqual(model.notice, "Pardner could not read this image.")
        XCTAssertEqual(field.string, "")
        XCTAssertTrue(model.markers.isEmpty)
        XCTAssertTrue(model.attachments.isEmpty)
    }

    func testAnImageTheBoardCannotGiveTellsTheOwnerOnDropAndTheDropFails() throws {
        let model = model()
        let (window, field) = try show(model)
        let dropped = board()
        dropped.setData(Self.svgWithNoSize, forType: svg)
        let drop = Drop(dropped, in: window, at: field.convert(NSPoint(x: 5, y: 5), to: nil))
        XCTAssertEqual(field.draggingEntered(drop), .copy)
        XCTAssertFalse(field.performDragOperation(drop), "nothing was taken")
        XCTAssertEqual(model.notice, "Pardner could not read this image.")
        XCTAssertEqual(field.string, "")
        XCTAssertTrue(model.attachments.isEmpty)
    }

    /// A URL (a link copied from a browser) is a type `NSImage` could read as a file's address, but is no image type of `NSImage.imageTypes`.
    func testALinkAloneOnTheBoardIsNoImageAndPastesNothingSilently() throws {
        let model = model()
        let (_, field) = try show(model)
        field.pasteboard.setData(Data("https://example.com/a.png".utf8), forType: NSPasteboard.PasteboardType("public.url"))
        XCTAssertFalse(ComposerTextView.holdsFile(field.pasteboard))
        field.paste(nil)
        XCTAssertNil(model.notice)
        XCTAssertTrue(model.attachments.isEmpty)
    }

    // MARK: a PDF is a file

    func testAPDFAloneOnTheBoardIsAttachedAsAPDFFileAboveTheFieldNeverAsAPicture() throws {
        let model = model()
        let (_, field) = try show(model)
        let pdf = try pdf()
        field.pasteboard.setData(pdf, forType: .pdf)
        field.paste(nil)
        wait("the PDF is a chip", until: { model.chips.count == 1 })
        XCTAssertEqual(model.chips.first?.name, "Pasted.pdf")
        XCTAssertEqual(model.chips.first?.type, "application/pdf")
        XCTAssertEqual(model.chips.first?.data, pdf, "whole, as it was")
        XCTAssertNil(model.chips.first?.thumbnail)
        XCTAssertEqual(field.string, "", "no marker in the text")
        XCTAssertTrue(model.markers.isEmpty)
    }

    /// A graphic copied from a drawing app carries its PDF beside its raster forms: it is the picture that the owner meant.
    func testAPDFBesideARasterFormOfTheSameGraphicIsPastedAsThePicture() throws {
        let model = model()
        let (_, field) = try show(model)
        field.pasteboard.setData(try pdf(), forType: .pdf)
        field.pasteboard.setData(try png(), forType: .png)
        field.paste(nil)
        XCTAssertEqual(model.markers.count, 1)
        holdsAll(model, 1)
        XCTAssertTrue(model.chips.isEmpty)
    }

    // MARK: the board's own bytes

    func testAGIFOrAJPEGOnTheBoardGoesAsItsOwnBytes() throws {
        for (type, kind, mime) in [(NSPasteboard.PasteboardType("com.compuserve.gif"), UTType.gif, "image/gif"), (.init("public.jpeg"), .jpeg, "image/jpeg")] {
            let model = model()
            let (_, field) = try show(model)
            let data = try encoded(as: kind)
            field.pasteboard.setData(data, forType: type)
            field.paste(nil)
            holdsAll(model, 1)
            XCTAssertEqual(model.attachments.first?.data, data, "\(mime) is kept as it is: its frames stay and it is not encoded again")
            XCTAssertEqual(model.attachments.first?.type, mime)
        }
    }

    // MARK: a drop takes what a paste takes

    func testTheFieldAcceptsADragOfEveryTypeAPasteTakes() throws {
        let (_, field) = try show(model())
        let accepted = field.acceptableDragTypes
        for type in NSImage.imageTypes.map({ NSPasteboard.PasteboardType($0) }) + [.pdf, .fileURL, .png, .tiff] {
            XCTAssertTrue(accepted.contains(type), type.rawValue)
        }
    }

    func testADroppedPDFAloneIsAttachedAsAFile() throws {
        let model = model()
        let (window, field) = try show(model)
        let dropped = board()
        dropped.setData(try pdf(), forType: .pdf)
        let drop = Drop(dropped, in: window, at: field.convert(NSPoint(x: 5, y: 5), to: nil))
        XCTAssertEqual(field.draggingEntered(drop), .copy)
        XCTAssertTrue(field.performDragOperation(drop))
        wait("the PDF is a chip", until: { model.chips.count == 1 })
        XCTAssertEqual(model.chips.first?.name, "Pasted.pdf")
        XCTAssertEqual(field.string, "")
    }

    // MARK: Ctrl+V

    private func key(_ flags: NSEvent.ModifierFlags, in window: NSWindow, character: String = "v") throws -> NSEvent {
        try XCTUnwrap(NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: flags, timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
                                       context: nil, characters: flags.contains(.control) ? "\u{16}" : character, charactersIgnoringModifiers: character, isARepeat: false, keyCode: 9))
    }

    func testCtrlVPastesAsCommandVDoesAndOnlyWithControlAlone() throws {
        let image = try png()
        for (flags, pastes) in [(NSEvent.ModifierFlags.control, true), ([.control, .capsLock], true), ([.control, .numericPad], true), ([.control, .function], true),
                                ([.control, .shift], false), ([.control, .option], false), ([.control, .command], false), (.option, false), (.command, false)] as [(NSEvent.ModifierFlags, Bool)] {
            let model = model()
            let (window, field) = try show(model)
            field.pasteboard.setData(image, forType: .png)
            field.keyDown(with: try key(flags, in: window))
            XCTAssertEqual(field.string.contains("\u{FFFC}"), pastes, "\(flags)")
            XCTAssertEqual(model.markers.count, pastes ? 1 : 0, "\(flags)")
        }
    }

    /// The key as the application delivers it to its key window (`deliverKey`): offered to the views as a key equivalent, then to the first responder's `keyDown`, where the text system's key bindings read it.
    func testCtrlVDeliveredAsTheApplicationDoesPastesAsCommandVDoes() throws {
        let model = model()
        let (window, field) = try show(model)
        field.pasteboard.setData(try png(), forType: .png)
        window.deliverKey(try key(.control, in: window))
        XCTAssertEqual(model.markers.count, 1, "Ctrl+V pastes the image")
        XCTAssertTrue(field.string.contains("\u{FFFC}"))
    }

    func testCtrlVWhileAnInputMethodHoldsMarkedTextAndInAFieldThatAcceptsNoEditsDoesNothing() throws {
        let image = try png()
        let model = model()
        let (window, field) = try show(model)
        field.pasteboard.setData(image, forType: .png)
        field.setMarkedText("ni", selectedRange: NSRange(location: 2, length: 0), replacementRange: NSRange(location: NSNotFound, length: 0))
        field.keyDown(with: try key(.control, in: window))
        XCTAssertEqual(field.string, "ni", "the key belongs to the input method")
        field.unmarkText()
        field.isEditable = false
        field.keyDown(with: try key(.control, in: window))
        XCTAssertEqual(field.string, "ni", "no edit in a field that takes none")
        XCTAssertTrue(model.markers.isEmpty)
    }

    // MARK: Cmd+V through the Edit menu

    /// A menu item of `action` aimed at `field`, validated as AppKit validates an item of the Edit menu (`NSMenu.update` asks the target's `validateUserInterfaceItem`).
    /// This test host has no main menu and sends no key equivalent through one: what Cmd+V reaches is this validation, and then `paste(_:)`, which the other tests call.
    private func enabled(_ action: Selector, in field: ComposerTextView) -> Bool {
        let item = NSMenuItem(title: "item", action: action, keyEquivalent: "")
        item.target = field
        let menu = NSMenu(title: "Edit")
        menu.autoenablesItems = true
        menu.addItem(item)
        menu.update()
        return item.isEnabled
    }

    /// The window's Cmd+V is the Edit menu's Paste, which AppKit disables when the text view can read nothing on the board (measured 2026-12-06: `readablePasteboardTypes`
    /// of a rich text field has no `public.png` or `public.tiff`), so the field validates its pastes against its own board.
    func testThePasteItemsAreOnForAPictureAloneAndForATextAndOffForAnEmptyBoard() throws {
        let (_, field) = try show(model())
        let pastes = [#selector(NSText.paste(_:)), #selector(NSTextView.pasteAsPlainText(_:)), #selector(NSTextView.pasteAsRichText(_:))]
        for action in pastes { XCTAssertFalse(enabled(action, in: field), "\(action): an empty board") }
        field.pasteboard = board()
        field.pasteboard.setData(try png(), forType: .png)
        for action in pastes { XCTAssertTrue(enabled(action, in: field), "\(action): a picture alone") }
        field.pasteboard = board()
        field.pasteboard.setString("hello", forType: .string)
        for action in pastes { XCTAssertTrue(enabled(action, in: field), "\(action): a text") }
        field.pasteboard = board()
        field.pasteboard.setString("hello", forType: .string)
        field.pasteboard.setData(try png(), forType: .png)
        for action in pastes { XCTAssertTrue(enabled(action, in: field), "\(action): a text with a picture beside it") }
        field.pasteboard = board()
        field.pasteboard.setData(Data("<b>hello</b>".utf8), forType: .html)
        for action in pastes { XCTAssertTrue(enabled(action, in: field), "\(action): rich text with no string") }
        field.pasteboard = board()
        field.pasteboard.setData(Data(repeating: 1, count: 4), forType: NSPasteboard.PasteboardType("com.example.unknown"))
        for action in pastes { XCTAssertFalse(enabled(action, in: field), "\(action): a type nothing reads") }
    }

    func testThePasteItemsAreOffInAFieldThatAcceptsNoEditsAndOtherItemsKeepTheirOwnValidation() throws {
        let (_, field) = try show(model())
        field.pasteboard.setData(try png(), forType: .png)
        XCTAssertTrue(enabled(#selector(NSText.paste(_:)), in: field))
        XCTAssertTrue(enabled(#selector(NSText.selectAll(_:)), in: field), "an item that is not a paste")
        XCTAssertFalse(enabled(#selector(NSText.copy(_:)), in: field), "nothing selected: the text view's own answer")
        field.isEditable = false
        XCTAssertFalse(enabled(#selector(NSText.paste(_:)), in: field), "no edit in a field that takes none")
        XCTAssertFalse(enabled(#selector(NSTextView.pasteAsPlainText(_:)), in: field))
    }

    func testCtrlVPastesATextAsCommandVDoes() throws {
        let model = model()
        let (window, field) = try show(model)
        field.pasteboard.setString("hello", forType: .string)
        field.keyDown(with: try key(.control, in: window))
        XCTAssertEqual(model.text, "hello")
    }
}
