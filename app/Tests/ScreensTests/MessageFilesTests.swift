// The files of a person's own message read back (attachments design 3.2, "Show"): an image is drawn as a thumbnail and any other file as a card, in
// body order, each opening the file window on its own blob; the thread draws them with the code that draws a bot's files.
@testable import Conversation
import ProtocolHost
@testable import Relay
@testable import Screens
import SwiftUI
import XCTest

/// The 64x32 PNG of `test/fixtures/sdk/read-image.jsonl` (113 bytes, synthetic).
private let flag = Data(base64Encoded: "iVBORw0KGgoAAAANSUhEUgAAAEAAAAAgCAIAAAAt/+nTAAAAOElEQVR4nO3PsQkAAAzDsPz/dHpFliLwbFCaTBvvu94DAAAAAAAAAAAAAAAAAAAAAAAAAAAAPAQcOkv4asq/aw0AAAAASUVORK5CYII=")!

/// The blobs the fetch stand-in was asked for.
private final class Asked: @unchecked Sendable {
    private let lock = NSLock()
    private var list: [Data] = []
    var blobs: [Data] { lock.lock(); defer { lock.unlock() }; return list }
    func add(_ blob: Data) { lock.lock(); list.append(blob); lock.unlock() }
}

@MainActor
final class MessageFilesTests: XCTestCase {
    private let channel = Data(repeating: 0x3F, count: 32)
    private let person = Data(repeating: 0x11, count: 32)
    private let bot = Data(repeating: 0x22, count: 32)
    private let picture = Data(repeating: 1, count: 32)
    private let report = Data(repeating: 2, count: 32)
    private let second = Data(repeating: 3, count: 32)
    private let thread = Data(repeating: 9, count: 16).map { String(format: "%02x", $0) }.joined()

    private func file(_ blob: Data, _ type: String, _ name: String) -> HostValue {
        .object(["blob": .bytes(blob), "size": .number(113), "type": .string(type), "name": .string(name)])
    }

    /// The owner's prompt as the link delivers it read back, with `files`.
    private func prompt(_ text: String, files: [HostValue]) throws -> Message {
        try XCTUnwrap(Message(view: .object([
            "do": .string("message"), "position": .number(1), "channel": .bytes(channel), "sender": .bytes(person), "name": .bytes(Data(repeating: 5, count: 16)),
            "epoch": .bytes(Data(repeating: 9, count: 32)), "time": .number(1_700_000_000_000), "kind": .number(2), "to": .bytes(bot), "blobs": .array([]),
            "files": .array(files), "re": .null, "again": .bool(false),
            "text": .string(String(decoding: try JSONSerialization.data(withJSONObject: ["text": text]), as: UTF8.self)),
        ])))
    }

    private func mixed() throws -> Message {
        try prompt("look at these", files: [file(picture, "image/png", "shot.png"), file(report, "application/pdf", "report.pdf")])
    }

    func testAnImageAndAPdfAreAThumbnailAndACardInBodyOrder() throws {
        let message = try mixed()
        XCTAssertEqual(MessageFiles.parts(of: message.files), [.images([message.files[0]]), .card(message.files[1])])
        let reversed = Array(message.files.reversed())
        XCTAssertEqual(MessageFiles.parts(of: reversed), [.card(message.files[1]), .images([message.files[0]])])
    }

    func testARunOfImagesIsOneRowAndACardBreaksIt() throws {
        let files = try prompt("", files: [file(picture, "image/png", "a.png"), file(second, "image/jpeg", "b.jpg"), file(report, "application/pdf", "r.pdf"),
                                           file(second, "image/gif", "c.gif")]).files
        XCTAssertEqual(MessageFiles.parts(of: files), [.images([files[0], files[1]]), .card(files[2]), .images([files[3]])])
    }

    func testEachFileOpensTheFileWindowOnItsOwnBlobOfTheThread() throws {
        let message = try mixed()
        let place = FilePlace(channel: channel, thread: thread)
        let contents = message.files.map { ThumbnailRow.content(of: $0, place: place, bot: message.sender, at: message.time) }
        XCTAssertEqual(contents, [
            FileWindowContent(channel: channel, thread: thread, bot: person, source: .sent(blob: picture, name: "shot.png", size: 113, type: "image/png", at: message.time)),
            FileWindowContent(channel: channel, thread: thread, bot: person, source: .sent(blob: report, name: "report.pdf", size: 113, type: "application/pdf", at: message.time)),
        ])
    }

    func testAnOwnPromptRowFetchesTheImageAndDrawsTheFilesUnderItsText() async throws {
        let asked = Asked()
        let opener = FileOpener(conversation: ConversationModel(), devices: DevicesModel(state: DevicesState()), send: { _, _ in .ended },
                                fetch: { _, blob in asked.add(blob); return .file(flag) })
        // The window and the hosting view stay alive until the poll ends: a released window can end the fetch's task before it asks.
        var windows: [NSWindow] = []
        func height(_ message: Message) -> CGFloat {
            let row = MessageRow(model: ReadingModel(), icons: [:], message: message, place: FilePlace(channel: channel, thread: thread)).environment(opener)
            let hosting = NSHostingView(rootView: row.frame(width: 600))
            let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 600, height: 600), styleMask: [.borderless], backing: .buffered, defer: false)
            window.contentView = hosting
            window.isReleasedWhenClosed = false // ARC owns it
            windows.append(window)
            hosting.layoutSubtreeIfNeeded()
            return hosting.fittingSize.height
        }
        let without = height(try prompt("look at these", files: []))
        let with = height(try mixed())
        XCTAssertGreaterThanOrEqual(with, without + ImageFileRow.maxHeight, "the image's room and the card stand under the text")
        let end = ContinuousClock.now + .seconds(5)
        while asked.blobs.isEmpty, ContinuousClock.now < end { try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertEqual(asked.blobs, [picture], "the image is fetched for its thumbnail; the PDF waits for a click")
        windows.forEach { $0.close() }
    }

    func testAnImageThatCannotBeMadeAThumbnailIsTheFileCardWithItsName() async throws {
        let opener = FileOpener(conversation: ConversationModel(), devices: DevicesModel(state: DevicesState()), send: { _, _ in .ended }, fetch: { _, _ in .gone })
        let files = try prompt("", files: [file(picture, "image/png", "shot.png")]).files
        let at = Date(timeIntervalSince1970: 1_700_000_000)
        let place = FilePlace(channel: channel, thread: thread)
        func size<V: View>(_ view: V, _ window: inout [NSWindow]) -> CGSize {
            let hosting = NSHostingView(rootView: view)
            let w = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 600, height: 600), styleMask: [.borderless], backing: .buffered, defer: false)
            w.contentView = hosting
            w.isReleasedWhenClosed = false
            window.append(w)
            hosting.layoutSubtreeIfNeeded()
            return hosting.fittingSize
        }
        var windows: [NSWindow] = []
        let card = size(FileRow(title: "shot.png", file: files[0], bot: person, at: at, place: place, opener: opener, asImage: false), &windows)
        let row = MessageFiles(files: files, bot: person, at: at, place: place, opener: opener)
        let hosting = NSHostingView(rootView: row)
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 600, height: 600), styleMask: [.borderless], backing: .buffered, defer: false)
        window.contentView = hosting
        window.isReleasedWhenClosed = false
        // The grey box is 360 points high; once the fetch says gone the row is the card's size, which the bare sentence is not.
        let end = ContinuousClock.now + .seconds(5)
        while ContinuousClock.now < end {
            hosting.layoutSubtreeIfNeeded()
            if hosting.fittingSize.height < ImageFileRow.maxHeight { break }
            try await Task.sleep(for: .milliseconds(10))
        }
        XCTAssertGreaterThanOrEqual(hosting.fittingSize.width, card.width, "the card, with the file's name and size")
        XCTAssertLessThan(hosting.fittingSize.width, card.width + 20)
        XCTAssertGreaterThanOrEqual(hosting.fittingSize.height, card.height)
        XCTAssertLessThan(hosting.fittingSize.height, card.height + 20, "the card, not the grey box's 160 points")
        window.close()
        windows.forEach { $0.close() }
    }

    func testAPersonsPromptAndTextDrawTheirFilesAndABotsTextDoesNot() throws {
        let files = try mixed().files
        XCTAssertTrue(MessageRow.showsFiles(.prompt(text: "x"), files: files, isBot: false))
        XCTAssertTrue(MessageRow.showsFiles(.text(markdown: "x", say: nil), files: files, isBot: false))
        XCTAssertFalse(MessageRow.showsFiles(.text(markdown: "x", say: nil), files: files, isBot: true), "a bot's text carries no files")
        XCTAssertFalse(MessageRow.showsFiles(.prompt(text: "x"), files: [], isBot: false))
        XCTAssertFalse(MessageRow.showsFiles(.text(markdown: "x", say: "notice"), files: files, isBot: false))
    }
}
