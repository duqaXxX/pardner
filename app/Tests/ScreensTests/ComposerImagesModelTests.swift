// What a composer sends when its text holds image markers (images in place design, 4.1 to 4.2): `outgoing()` against the bodies the fixture of the bot's tests says the
// app writes, the limits and the refusals that keep the draft, the names of a message's files, the failed send, and what `hand(over:)`, `hold(for:)` and `putBack` do with
// the markers. No window: the field's own side is `ComposerImagesTests`.
import AppKit
import Conversation
import CryptoKit
import Foundation
@testable import Relay
@testable import Screens
import XCTest

@MainActor
final class ComposerImagesModelTests: XCTestCase {
    private let channel = Data(repeating: 0x3F, count: 32), mini = Data(repeating: 2, count: 32)
    private var sent: [OutboxDraft] = []
    private var outcome: SendOutcome = .queued(name: Data(repeating: 0xE1, count: 16))
    /// Run by the sender while a message is queued, for what the owner does while the call is out.
    private var duringSend: () async -> Void = {}

    private func composer(bot: Bool = false) -> ComposerModel {
        var state = DevicesState()
        state.rows = [DeviceRow(id: Data(repeating: 1, count: 32), kind: .app, label: nil, shortForm: "", adder: .none, position: 1, active: true, isThisMac: true, seenAt: nil,
                                onlyHolderEpochs: 0, addedWhileRemoving: false)]
        if bot {
            state.rows.append(DeviceRow(id: mini, kind: .bot, label: "mini", shortForm: "", adder: .none, position: 2, active: true, isThisMac: false, seenAt: nil,
                                        onlyHolderEpochs: 0, addedWhileRemoving: false))
        }
        return ComposerModel(channel: channel, thread: nil, conversation: ConversationModel(reading: ReadingModel()), devices: DevicesModel(state: state)) { [self] _, draft in
            sent.append(draft)
            await duringSend()
            return outcome
        }
    }

    /// A PNG of `side` x `side` pixels, its colour from `red`.
    private func png(_ red: CGFloat, side: Int = 8) throws -> Data {
        let context = try XCTUnwrap(CGContext(data: nil, width: side, height: side, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
                                              bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue))
        context.setFillColor(red: red, green: 0.1, blue: 0.1, alpha: 1)
        context.fill(CGRect(x: 0, y: 0, width: side, height: side))
        return try XCTUnwrap(NSBitmapImageRep(cgImage: try XCTUnwrap(context.makeImage())).representation(using: .png, properties: [:]))
    }

    private func image(_ name: String, _ marker: UUID?, bytes: String = "bytes") -> Attachment {
        Attachment(name: name, type: "image/png", data: Data(bytes.utf8), thumbnail: nil, marker: marker)
    }

    private func file(_ name: String) -> Attachment { Attachment(name: name, type: "text/plain", data: Data("note".utf8), thumbnail: nil) }

    private func hex(_ data: Data) -> String { SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined() }

    private func content(_ made: Result<ComposerModel.Outgoing, ComposerModel.Refused>) throws -> [String: Any] {
        guard case .success(let out) = made else {
            XCTFail("refused: \(made)")
            return [:]
        }
        return try XCTUnwrap(JSONSerialization.jsonObject(with: Data(out.content.utf8)) as? [String: Any])
    }

    /// Reads `source` as the image of a fresh marker in `c` and gives the marker's id, with the text and markers the field would hold for it.
    private func place(_ source: AttachmentSource, in c: ComposerModel, before text: String = "") async -> UUID {
        let id = UUID()
        // The marker is in the text before its read ends, as the field puts it.
        c.edited(c.text + text + "\u{FFFC}", markers: c.markers + [id])
        await c.attach(source, marker: id).value
        return id
    }

    // MARK: the fixture the bot's tests share

    func testEveryBodyTheFixtureSaysTheAppWritesIsRebuiltFieldByField() throws {
        let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("test/protocol/content-vectors/prompt-images-content.json")
        let fixture = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        let bytes = try XCTUnwrap(fixture["bytes"] as? [String: [String: String]])
        var rebuilt = 0
        for c in try XCTUnwrap(fixture["cases"] as? [[String: Any]]) where c["appBuilt"] as? Bool == true {
            let name = c["name"] as? String ?? "?"
            let wanted = try XCTUnwrap(c["content"] as? [String: Any])
            let files = (c["files"] as? [[String: String]] ?? []).map { (name: $0["name"] ?? "", type: $0["type"] ?? "") }
            let entries = wanted["images"] as? [[String: Any]] ?? []
            // An entry whose digest is of no bytes of the fixture cannot be rebuilt: the digest is the bot's case of an image it has no match for.
            guard entries.allSatisfy({ bytes[$0["sha256"] as? String ?? ""] != nil }) else { continue }
            // The field's text: each `[Image N]` the entries end is a U+FFFC again.
            var text = ""
            var markers: [UUID?] = []
            var attachments: [Attachment] = []
            var from = 0
            let source = Array((wanted["text"] as? String ?? "").utf16)
            for (index, entry) in entries.enumerated() {
                let at = try XCTUnwrap(entry["at"] as? Int)
                let words = "[Image \(index + 1)]".utf16.count
                text += String(decoding: source[from..<(at - words)], as: UTF16.self) + "\u{FFFC}"
                from = at
                let id = UUID()
                markers.append(id)
                let entryName = try XCTUnwrap(entry["name"] as? String)
                let type = try XCTUnwrap(files.first { $0.name == entryName }).type
                let data = Data(try XCTUnwrap(bytes[try XCTUnwrap(entry["sha256"] as? String)]?["utf8"]).utf8)
                attachments.append(Attachment(name: entryName, type: type, data: data, thumbnail: nil, marker: id))
            }
            text += String(decoding: source[from...], as: UTF16.self)
            // The files that no entry names are chips.
            let named = Set(entries.compactMap { $0["name"] as? String })
            attachments += files.filter { !named.contains($0.name) }.map { Attachment(name: $0.name, type: $0.type, data: Data("chip".utf8), thumbnail: nil) }
            let made = ComposerModel.outgoing(text, markers: markers, attachments: attachments, prompt: true)
            guard case .success(let out) = made else { return XCTFail("\(name): refused \(made)") }
            let got = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(out.content.utf8)) as? [String: Any])
            XCTAssertEqual(got as NSDictionary, wanted as NSDictionary, name)
            XCTAssertEqual(out.files.map { "\($0.name) \($0.type)" }.sorted(), files.map { "\($0.name) \($0.type)" }.sorted(), name)
            rebuilt += 1
        }
        XCTAssertGreaterThanOrEqual(rebuilt, 6, "the fixture holds cases the app builds")
    }

    // MARK: outgoing()

    func testEachMarkerBecomesItsWordsAndTheEntriesSayWhereTheyEnd() throws {
        let (a, b) = (UUID(), UUID())
        let attachments = [image("a.png", a, bytes: "one"), image("b.png", b, bytes: "two")]
        let made = ComposerModel.outgoing("\u{1F600} \u{FFFC} then \u{FFFC} done", markers: [a, b], attachments: attachments, prompt: true)
        let got = try content(made)
        XCTAssertEqual(got["text"] as? String, "\u{1F600} [Image 1] then [Image 2] done")
        let entries = try XCTUnwrap(got["images"] as? [[String: Any]])
        XCTAssertEqual(entries.map { $0["at"] as? Int }, [12, 27], "UTF-16 offsets just after the words: the emoji counts two")
        XCTAssertEqual(entries.map { $0["sha256"] as? String }, [hex(Data("one".utf8)), hex(Data("two".utf8))])
        XCTAssertEqual(entries.map { $0["name"] as? String }, ["a.png", "b.png"])
        let text = try XCTUnwrap(got["text"] as? String)
        XCTAssertEqual((text as NSString).substring(to: 12), "\u{1F600} [Image 1]")
    }

    func testACombiningMarkTypedAfterAMarkerStaysAfterItsWords() throws {
        let a = UUID()
        let got = try content(ComposerModel.outgoing("x\u{FFFC}\u{0301}y", markers: [a], attachments: [image("a.png", a)], prompt: true))
        XCTAssertEqual(got["text"] as? String, "x[Image 1]\u{0301}y", "a scalar is replaced, not the Character that holds it")
    }

    func testAnOrphanAndAnUnreferencedImageAreLeftOut() throws {
        let (a, gone) = (UUID(), UUID())
        let attachments = [image("a.png", a, bytes: "kept"), image("gone.png", gone, bytes: "dropped"), file("n.txt")]
        let made = ComposerModel.outgoing("p\u{FFFC}q\u{FFFC}r\u{FFFC}s", markers: [nil, a, UUID()], attachments: attachments, prompt: true)
        let got = try content(made)
        XCTAssertEqual(got["text"] as? String, "pq[Image 1]rs", "a bare U+FFFC and a marker no image holds are dropped, the real one is the first image")
        guard case .success(let out) = made else { return XCTFail() }
        XCTAssertEqual(out.files.map(\.name).sorted(), ["a.png", "n.txt"], "the image no marker names is not sent")
        XCTAssertEqual((got["images"] as? [[String: Any]])?.count, 1)
    }

    func testAMarkerListShorterThanTheTextTakesTheMissingOnesForOrphans() throws {
        let a = UUID()
        let got = try content(ComposerModel.outgoing("\u{FFFC}\u{FFFC}", markers: [a], attachments: [image("a.png", a)], prompt: true))
        XCTAssertEqual(got["text"] as? String, "[Image 1]")
    }

    func testTheSameMarkerTwiceSendsItsImageOnce() throws {
        let a = UUID()
        let got = try content(ComposerModel.outgoing("\u{FFFC}\u{FFFC}", markers: [a, a], attachments: [image("a.png", a)], prompt: true))
        XCTAssertEqual(got["text"] as? String, "[Image 1]")
    }

    func testNoMarkerLeftWritesNoImagesKeyAndATextToPeopleWritesNone() throws {
        let a = UUID()
        XCTAssertNil(try content(ComposerModel.outgoing("plain", markers: [], attachments: [file("n.txt")], prompt: true))["images"])
        let text = try content(ComposerModel.outgoing("see \u{FFFC}", markers: [a], attachments: [image("a.png", a)], prompt: false))
        XCTAssertNil(text["images"], "only a prompt carries the positions")
        XCTAssertEqual(text["markdown"] as? String, "see [Image 1]")
    }

    func testTheNamesOfAMessagesFilesAreMadeUniqueCountingTheNamesGiven() throws {
        XCTAssertEqual(ComposerModel.uniqueNames(["a.png", "a.png", "a 2.png"]), ["a.png", "a 3.png", "a 2.png"])
        XCTAssertEqual(ComposerModel.uniqueNames(["a 2.png", "a.png", "a.png"]), ["a 2.png", "a.png", "a 3.png"])
        XCTAssertEqual(ComposerModel.uniqueNames(["a", "a", "a"]), ["a", "a 2", "a 3"], "a name with no extension")
        XCTAssertEqual(ComposerModel.uniqueNames(["x.tar.gz", "x.tar.gz"]), ["x.tar.gz", "x.tar 2.gz"])
        XCTAssertEqual(ComposerModel.uniqueNames([]), [])
        let (a, b, c) = (UUID(), UUID(), UUID())
        let attachments = [image("a.png", a, bytes: "1"), image("a.png", b, bytes: "2"), file("a 2.png"), image("a.png", c, bytes: "3")]
        let made = ComposerModel.outgoing("\u{FFFC}\u{FFFC}\u{FFFC}", markers: [c, a, b], attachments: attachments, prompt: true)
        guard case .success(let out) = made else { return XCTFail("\(made)") }
        let got = try content(made)
        XCTAssertEqual(out.files.map(\.name), ["a.png", "a 3.png", "a 2.png", "a 4.png"], "in the files' order, the chip's name left alone")
        XCTAssertEqual((got["images"] as? [[String: Any]])?.map { $0["name"] as? String }, ["a 4.png", "a.png", "a 3.png"], "the entries carry the names sent")
    }

    // MARK: the refusals keep the draft

    func testMoreThanTenImagesRefuseTheMessageWithTodaysLine() async throws {
        let c = composer()
        var ids: [UUID] = []
        for index in 0..<11 {
            let id = UUID()
            ids.append(id)
            c.edited(c.text + "\u{FFFC}", markers: c.markers + [id])
            await c.attach(.image(try png(CGFloat(index) / 12)), marker: id).value
        }
        XCTAssertEqual(c.attachments.count, 10, "the eleventh is refused at the read")
        XCTAssertEqual(c.notice, "A message can hold 10 images at most.")
        XCTAssertFalse(c.holdsImage(for: ids[10]), "its marker is an orphan: the field removes it")
        // Files joined by `hand(over:)` or `putBack` can still pass the limit: the message refuses it whole.
        let attachments = (0..<11).map { image("\($0).png", UUID()) }
        let made = ComposerModel.outgoing(String(repeating: "\u{FFFC}", count: 11), markers: attachments.map(\.marker), attachments: attachments, prompt: true)
        XCTAssertEqual(made.failure, ComposerModel.Refused(line: "A message can hold 10 images at most."))
    }

    func testAFifteenMiBLimitAndAFrameLimitRefuseWithTheirLines() throws {
        let big = (0..<4).map { index in Attachment(name: "\(index).png", type: "image/png", data: Data(count: 4 << 20), thumbnail: nil, marker: UUID()) }
        let made = ComposerModel.outgoing(String(repeating: "\u{FFFC}", count: 4), markers: big.map(\.marker), attachments: big, prompt: true)
        XCTAssertEqual(made.failure, ComposerModel.Refused(line: "The images of a message can add up to 15 MiB at most."))
        let long = String(repeating: "x", count: ComposerModel.sizeLimit)
        XCTAssertEqual(ComposerModel.outgoing(long, markers: [], attachments: [], prompt: true).failure, ComposerModel.Refused(line: "This message is too long to send."))
    }

    func testTheFrameIsCheckedOnTheFinalContentWithItsImagesKey() throws {
        let a = UUID()
        // The words and the entry add to the text's size: a text that fits alone does not fit with them.
        let filler = String(repeating: "x", count: ComposerModel.sizeLimit - 40)
        let alone = ComposerModel.outgoing(filler, markers: [], attachments: [], prompt: true)
        XCTAssertNotNil(alone.success)
        let with = ComposerModel.outgoing(filler + "\u{FFFC}", markers: [a], attachments: [image("a.png", a)], prompt: true)
        XCTAssertEqual(with.failure, ComposerModel.Refused(line: "This message is too long to send."))
    }

    func testARefusedSendKeepsTheDraftTheMarkersAndTheImages() async throws {
        let c = composer()
        let id = await place(.image(try png(0.3)), in: c, before: "see ")
        XCTAssertTrue(c.canSend)
        c.edited(c.text + String(repeating: "x", count: ComposerModel.sizeLimit), markers: c.markers)
        XCTAssertNil(c.submit())
        XCTAssertEqual(c.notice, "This message is too long to send.")
        XCTAssertEqual(c.markers, [id])
        XCTAssertEqual(c.attachments.count, 1)
        XCTAssertTrue(c.text.hasPrefix("see \u{FFFC}"))
        XCTAssertTrue(sent.isEmpty)
    }

    // MARK: send, fail, hold

    func testSubmitSendsTheFinalTextTheEntriesAndOnlyTheReferencedFiles() async throws {
        let c = composer(bot: true)
        c.edited("@")
        c.pick(mini)
        let first = try png(0.1), second = try png(0.2)
        let a = await place(.image(first), in: c, before: "one ")
        _ = await place(.image(second), in: c, before: " two ")
        await c.attach([.named(Data("note".utf8), "n.txt")]).value
        // The first marker is deleted: its image stays held for an undo and is no part of the message.
        c.edited(String(c.text.dropFirst(4).dropFirst()), markers: Array(c.markers.dropFirst()))
        XCTAssertTrue(c.markers.allSatisfy { $0 != a })
        let task = try XCTUnwrap(c.submit())
        await task.value
        let draft = try XCTUnwrap(sent.first)
        let got = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(draft.content.utf8)) as? [String: Any])
        XCTAssertEqual(got["text"] as? String, " two [Image 1]")
        XCTAssertEqual(draft.to, mini)
        XCTAssertEqual(Set(draft.files.map(\.bytes)), [second, Data("note".utf8)], "the deleted marker's image is not sent")
        XCTAssertEqual((got["images"] as? [[String: Any]])?.first?["sha256"] as? String, hex(second))
        XCTAssertEqual((got["images"] as? [[String: Any]])?.first?["at"] as? Int, 14)
        XCTAssertEqual(c.text, "")
        XCTAssertEqual(c.markers, [])
        XCTAssertTrue(c.attachments.isEmpty, "every held image goes with the send")
    }

    func testAFailedSendGivesBackTheFinalTextWithItsWordsAndNoU_FFFC() async throws {
        let c = composer()
        outcome = .notSaved
        _ = await place(.image(try png(0.1)), in: c, before: "a ")
        await c.submit()?.value
        let end = Date().addingTimeInterval(5)
        while c.text.isEmpty, Date() < end { try await Task.sleep(for: .milliseconds(5)) }
        XCTAssertEqual(c.text, "a [Image 1]")
        XCTAssertEqual(c.markers, [])
        XCTAssertFalse(c.text.contains("\u{FFFC}"), "no U+FFFC ever comes back without its image")
        XCTAssertTrue(c.attachments.isEmpty, "and the files stay with the failed row, as they do today")
    }

    func testAnOrphanOnlyDraftSendsNothing() throws {
        let c = composer()
        c.edited("\u{FFFC}", markers: [nil])
        XCTAssertFalse(c.canSend)
        XCTAssertNil(c.submit())
        c.edited("\u{FFFC} \n", markers: [UUID()])
        XCTAssertFalse(c.canSend, "a marker no image holds counts nowhere")
        c.edited("\u{FFFC} hi", markers: [nil])
        XCTAssertTrue(c.canSend)
    }

    func testHeldImagesNoMarkerReferencesCountNowhereForTheLimits() async throws {
        let c = composer()
        var ids: [UUID] = []
        for index in 0..<10 {
            let id = UUID()
            ids.append(id)
            c.edited(c.text + "\u{FFFC}", markers: c.markers + [id])
            await c.attach(.image(try png(CGFloat(index) / 12)), marker: id).value
        }
        // Delete five markers: their images stay held, and five more may join.
        c.edited(String(repeating: "\u{FFFC}", count: 5), markers: Array(ids.suffix(5)))
        for index in 10..<15 {
            let id = UUID()
            c.edited(c.text + "\u{FFFC}", markers: c.markers + [id])
            await c.attach(.image(try png(CGFloat(index) / 16)), marker: id).value
        }
        XCTAssertNil(c.notice, "ten referenced images, the five deleted ones not counted")
        XCTAssertEqual(c.markers.compactMap { $0 }.count, 10)
        XCTAssertEqual(c.attachments.count, 15)
        await c.submit()?.value
        let draft = try XCTUnwrap(sent.first)
        XCTAssertEqual(draft.files.count, 10)
    }

    // MARK: a read that does not end with an image

    func testAReadThatEndsWithNoImageForgetsItsIdAndTellsTheField() async throws {
        // Row 20: `attach` returning early because the composer is not ready.
        let c = composer()
        var ended = 0
        c.inlineReadEnded = { ended += 1 }
        let notReady = ComposerModel(channel: channel, thread: "ab", conversation: ConversationModel(reading: ReadingModel()), devices: DevicesModel(state: DevicesState())) { _, _ in .ended }
        var endedLate = 0
        notReady.inlineReadEnded = { endedLate += 1 }
        let id = UUID()
        let task = notReady.attach(.image(try png(0.3)), marker: id)
        XCTAssertTrue(notReady.isReading(id), "pending before `attach` returns")
        await task.value
        XCTAssertFalse(notReady.isReading(id), "forgotten by the read that never ran")
        XCTAssertFalse(notReady.holdsImage(for: id))
        XCTAssertEqual(endedLate, 1)
        XCTAssertEqual(ended, 0)
        // A read that is refused ends the same way, once, and one that works too.
        let bad = UUID(), good = UUID()
        c.edited("\u{FFFC}\u{FFFC}", markers: [bad, good])
        await c.attach(.image(Data("no".utf8)), marker: bad).value
        XCTAssertEqual(c.notice, "Pardner could not read this image.")
        XCTAssertFalse(c.holdsImage(for: bad))
        await c.attach(.image(try png(0.4)), marker: good).value
        XCTAssertTrue(c.holdsImage(for: good))
        XCTAssertEqual(ended, 2)
        XCTAssertTrue(c.canSend, "no read is left counted")
    }

    func testEachInlineImageIsItsOwnCallSoOneEarlyExitLeavesNoOtherPending() async throws {
        let c = composer()
        let (a, b) = (UUID(), UUID())
        let tasks = [c.attach(.image(Data("no".utf8)), marker: a), c.attach(.image(try png(0.2)), marker: b)]
        XCTAssertTrue(c.isReading(a) && c.isReading(b))
        for task in tasks { await task.value }
        XCTAssertFalse(c.isReading(a) || c.isReading(b))
        XCTAssertEqual(c.attachments.compactMap(\.marker), [b])
    }

    // MARK: hand-over, hold and put back

    func testHandOverMovesTheTextTheMarkersAndTheirImagesTogether() async throws {
        let from = composer(), to = composer()
        let a = await place(.image(try png(0.1)), in: from, before: "a ")
        await from.attach([.named(Data("note".utf8), "n.txt")]).value
        from.hand(over: to)
        XCTAssertEqual(to.text, "a \u{FFFC}")
        XCTAssertEqual(to.markers, [a])
        XCTAssertEqual(to.attachments.compactMap(\.marker), [a])
        XCTAssertEqual(to.chips.map(\.name), ["n.txt"])
        XCTAssertEqual(from.text, "")
        XCTAssertEqual(from.markers, [])
        XCTAssertTrue(from.attachments.isEmpty)
        XCTAssertTrue(to.canSend)
    }

    func testHandOverLeavesTheTextWhereTheOtherHasSomeAndMovesTheChipsOnTheirOwnCondition() async throws {
        let from = composer(), to = composer()
        let a = await place(.image(try png(0.1)), in: from)
        await from.attach([.named(Data("note".utf8), "n.txt")]).value
        to.edited("busy")
        from.hand(over: to)
        XCTAssertEqual(from.text, "\u{FFFC}", "the other's text is never written over")
        XCTAssertEqual(from.markers, [a])
        XCTAssertEqual(from.attachments.compactMap(\.marker), [a], "the image stays with its marker")
        XCTAssertEqual(to.chips.map(\.name), ["n.txt"], "the file moves under its own condition")
        // The other holds an inline image only: it is no file of its own, so the chips still move.
        let first = composer(), second = composer()
        _ = await place(.image(try png(0.2)), in: second)
        await first.attach([.named(Data("note".utf8), "m.txt")]).value
        first.hand(over: second)
        XCTAssertEqual(second.chips.map(\.name), ["m.txt"], "whatever the inline images did")
        // And not when the other already holds a file of that kind.
        let third = composer(), fourth = composer()
        await third.attach([.named(Data("x".utf8), "t.txt")]).value
        await fourth.attach([.named(Data("y".utf8), "u.txt")]).value
        third.hand(over: fourth)
        XCTAssertEqual(third.chips.map(\.name), ["t.txt"])
        XCTAssertEqual(fourth.chips.map(\.name), ["u.txt"])
    }

    func testAnImageStillBeingReadStaysBehindAndItsMarkerIsAnOrphanInTheOther() async throws {
        let from = composer(), to = composer()
        let id = UUID()
        let task = from.attach(.image(try png(0.1)), marker: id)
        from.edited("\u{FFFC}", markers: [id])
        from.hand(over: to)
        XCTAssertEqual(to.markers, [id])
        XCTAssertFalse(to.holdsImage(for: id), "no image and no read pending in the composer that got the marker")
        await task.value
        XCTAssertFalse(to.canSend, "it counts nowhere there")
    }

    // MARK: the model resets the markers itself (review round 1, row 5)

    func testAPickDropsTheImagesNoMarkerNamesAndNoReadWaitsFor() async throws {
        let c = composer(bot: true)
        let kept = UUID()
        _ = await place(.image(try png(0.1)), in: c)
        // The marker is deleted by the field's own edit: the image stays, an undo may bring the marker back.
        c.edited("@")
        XCTAssertEqual(c.attachments.count, 1, "the field's own edit keeps it")
        let task = c.attach(.image(try png(0.2)), marker: kept)
        c.pick(mini)
        XCTAssertEqual(c.attachments.count, 0, "the model reset the markers and cleared the undo: nothing can bring the marker back")
        await task.value
        XCTAssertEqual(c.attachments.compactMap(\.marker), [kept], "an image still being read when the pick came is held by its read")
    }

    func testHandOverDropsTheImagesNoMarkerNamesAndKeepsAnImageStillBeingRead() async throws {
        let from = composer(), to = composer()
        let a = await place(.image(try png(0.1)), in: from, before: "a ")
        _ = await place(.image(try png(0.2)), in: from)
        // The second marker is deleted by the field: its image is held for an undo.
        from.edited("a \u{FFFC}", markers: [a])
        XCTAssertEqual(from.attachments.count, 2)
        from.hand(over: to)
        XCTAssertEqual(to.attachments.compactMap(\.marker), [a])
        XCTAssertTrue(from.attachments.isEmpty, "the stale image stays in no composer")
    }

    func testAFailedSendsRestoredTextDropsTheImagesNoMarkerNames() async throws {
        let c = composer()
        outcome = .notSaved
        _ = await place(.image(try png(0.1)), in: c, before: "a ")
        // While the call is out the owner pastes an image and deletes its marker: the image is held for an undo.
        duringSend = { [unowned c] in
            let id = UUID()
            c.edited("\u{FFFC}", markers: [id])
            await c.attach(.image(try! self.png(0.2)), marker: id).value
            c.edited("", markers: [])
        }
        await c.submit()?.value
        let end = Date().addingTimeInterval(5)
        while c.text.isEmpty, Date() < end { try await Task.sleep(for: .milliseconds(5)) }
        XCTAssertEqual(c.text, "a [Image 1]")
        XCTAssertTrue(c.attachments.isEmpty, "the text was restored by the model, with no undo to bring the marker back")
    }

    func testHoldPutBackAndSendHeldKeepEachMarkerWithItsImage() async throws {
        let c = composer(bot: true)
        c.edited("@")
        c.pick(mini)
        let first = try png(0.1), second = try png(0.6)
        let a = await place(.image(first), in: c, before: "fix ")
        let held = try XCTUnwrap(c.hold(for: mini))
        XCTAssertEqual(held.text, "fix \u{FFFC}", "the composed text, its U+FFFC kept")
        XCTAssertEqual(held.markers, [a])
        XCTAssertEqual(held.attachments.compactMap(\.marker), [a])
        XCTAssertEqual(c.text, "")
        XCTAssertEqual(c.markers, [])
        XCTAssertTrue(c.attachments.isEmpty)
        // A new draft with its own marker is typed meanwhile; the held message goes back in front of it, each marker with its image.
        let b = await place(.image(second), in: c, before: "new ")
        c.putBack(held)
        XCTAssertEqual(c.text, "fix \u{FFFC}\n\nnew \u{FFFC}")
        XCTAssertEqual(c.markers, [a, b], "the held markers are in front")
        XCTAssertEqual(Set(c.attachments.compactMap(\.marker)), [a, b])
        XCTAssertEqual(c.label, mini)
        // The bot is not set up here: `sendHeld` gives the message back.
        XCTAssertNil(c.sendHeld(held))
    }

    func testHoldRefusesWhatSubmitWouldRefuse() async throws {
        let c = composer(bot: true)
        c.edited("@")
        c.pick(mini)
        for index in 0..<10 {
            let id = UUID()
            c.edited(c.text + "\u{FFFC}", markers: c.markers + [id])
            await c.attach(.image(try png(CGFloat(index) / 12)), marker: id).value
        }
        XCTAssertNotNil(c.hold(for: mini), "ten images fit")
        let d = composer(bot: true)
        d.edited("@")
        d.pick(mini)
        d.edited(String(repeating: "x", count: ComposerModel.sizeLimit))
        XCTAssertNil(d.hold(for: mini))
        XCTAssertEqual(d.notice, "This message is too long to send.")
        XCTAssertEqual(d.label, mini, "kept in the field")
    }

    func testPutBackIntoAnEmptyFieldTakesTheHeldMarkersAndABlankHeldTextAddsNone() async throws {
        let c = composer(bot: true)
        let a = UUID()
        let image = image("a.png", a)
        c.putBack(ComposerModel.Held(text: "\u{FFFC}", markers: [a], label: mini, attachments: [image]))
        XCTAssertEqual(c.markers, [a])
        c.edited("typed", markers: [])
        c.putBack(ComposerModel.Held(text: "  ", markers: [], label: mini, attachments: []))
        XCTAssertEqual(c.text, "typed")
        XCTAssertEqual(c.markers, [])
    }

    func testAMentionTypedBeforeTheTextKeepsTheMarkersOfTheRest() async throws {
        let c = composer(bot: true)
        let a = UUID()
        c.edited("@mini x\u{FFFC}", markers: [a])
        XCTAssertEqual(c.text, "x\u{FFFC}", "the name and the space went to the label")
        XCTAssertEqual(c.markers, [a])
    }
}

private extension Result {
    var failure: Failure? { if case .failure(let error) = self { error } else { nil } }
    var success: Success? { if case .success(let value) = self { value } else { nil } }
}
