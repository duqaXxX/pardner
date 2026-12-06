// The `images` field of a prompt's content as the app reads it (images in place design, 4.4, D7): the message's files in the order of the markers, or as the body holds
// them. Every case of the fixture the bot's tests share, read from the repository.
import Conversation
import Foundation
import ProtocolHost
import XCTest

final class PromptImagesContentTests: XCTestCase {
    private static let fixture = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        .appendingPathComponent("test/protocol/content-vectors/prompt-images-content.json")

    /// A kind 2 message with `content` and `files` as the body holds them: each file has a blob of its own.
    private func message(_ content: Any, files: [(name: String, type: String)], kind: Int = 2) throws -> Message {
        let text = String(decoding: try JSONSerialization.data(withJSONObject: content), as: UTF8.self)
        let view: HostValue = .object([
            "do": .string("message"), "position": .number(1), "channel": .bytes(Data(repeating: 1, count: 32)),
            "sender": .bytes(Data(repeating: 3, count: 32)), "name": .bytes(Data(repeating: 4, count: 16)), "time": .number(1_700_000_000_000),
            "kind": .number(Double(kind)), "text": .string(text),
            "files": .array(files.enumerated().map { index, file in
                .object(["blob": .bytes(Data(repeating: UInt8(index + 1), count: 32)), "size": .number(10), "type": .string(file.type), "name": .string(file.name)])
            }),
        ])
        return try XCTUnwrap(Message(view: view))
    }

    func testEveryCaseOfTheSharedFixtureGivesItsOrder() throws {
        let file = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: Self.fixture)) as? [String: Any])
        let cases = try XCTUnwrap(file["cases"] as? [[String: Any]])
        XCTAssertGreaterThanOrEqual(cases.count, 25)
        var reordered = 0
        for c in cases {
            let name = c["name"] as? String ?? "?"
            let files = (c["files"] as? [[String: Any]] ?? []).map { (name: $0["name"] as? String ?? "", type: $0["type"] as? String ?? "") }
            let read = try message(try XCTUnwrap(c["content"]), files: files)
            // No order says the files stay as the body holds them.
            let expected = (c["order"] as? [String]) ?? files.map(\.name)
            XCTAssertEqual(read.files.map(\.name), expected, name)
            if c["order"] is [String], expected != files.map(\.name) { reordered += 1 }
        }
        XCTAssertGreaterThan(reordered, 0, "the fixture holds a case the reader reorders")
    }

    func testTheFilesKeepTheirBlobsWhenTheyAreReordered() throws {
        let read = try message(["text": "[Image 1][Image 2]", "images": [["at": 9, "sha256": String(repeating: "a", count: 64), "name": "b.png"],
                                                                   ["at": 18, "sha256": String(repeating: "b", count: 64), "name": "a.png"]]],
                               files: [("a.png", "image/png"), ("b.png", "image/png"), ("notes.txt", "text/plain")])
        XCTAssertEqual(read.files.map(\.name), ["b.png", "a.png", "notes.txt"])
        XCTAssertEqual(read.files.map(\.blob), [Data(repeating: 2, count: 32), Data(repeating: 1, count: 32), Data(repeating: 3, count: 32)])
    }

    func testOnlyAPromptIsReordered() throws {
        let content: [String: Any] = ["markdown": "[Image 1]", "images": [["at": 9, "sha256": String(repeating: "a", count: 64), "name": "b.png"]]]
        let read = try message(content, files: [("a.png", "image/png"), ("b.png", "image/png")], kind: 1)
        XCTAssertEqual(read.files.map(\.name), ["a.png", "b.png"])
    }

    func testTwoFilesOfOneNameAreAmbiguousAndKeepTodaysOrder() throws {
        let read = try message(["text": "[Image 1]", "images": [["at": 9, "sha256": String(repeating: "a", count: 64), "name": "a.png"]]],
                               files: [("b.png", "image/png"), ("a.png", "image/png"), ("a.png", "image/png")])
        XCTAssertEqual(read.files.map(\.name), ["b.png", "a.png", "a.png"])
    }

    func testAnEmptyListAndAnAbsentOneChangeNothing() throws {
        for content in [["text": "x", "images": []] as [String: Any], ["text": "x"]] {
            XCTAssertEqual(try message(content, files: [("b.png", "image/png"), ("a.png", "image/png")]).files.map(\.name), ["b.png", "a.png"])
        }
    }

    func testTheNumberAndTheNameAreReadAsTheBotReadsThem() throws {
        let hash = String(repeating: "c", count: 64)
        let files: [(String, String)] = [("a.png", "image/png"), ("b.png", "image/png")]
        func order(_ entries: [[String: Any]]) throws -> [String] { try message(["text": "[Image 1]", "images": entries], files: files).files.map(\.name) }
        // A whole number written with a fraction is a whole number to the bot's `Number.isInteger`; a boolean is none.
        XCTAssertEqual(try order([["at": 9.0, "sha256": hash, "name": "b.png"]]), ["b.png", "a.png"])
        XCTAssertEqual(try order([["at": true, "sha256": hash, "name": "b.png"]]), ["a.png", "b.png"])
        XCTAssertEqual(try order([["at": 9, "sha256": hash, "name": 7]]), ["a.png", "b.png"])
        XCTAssertEqual(try order([["at": 9, "sha256": hash, "name": "b.png"], ["at": 12, "sha256": hash, "name": "b.png"]]), ["a.png", "b.png"], "a name once")
    }
}
