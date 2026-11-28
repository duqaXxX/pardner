// The name of a bot's answer to a prompt (deletion design 3.2): computed in the app as `answerName` of src/protocol/messages.ts is, and checked against
// the protocol's own vectors, which the same file holds for the TypeScript and the JavaScriptCore runs.
import Conversation
import Foundation
import XCTest

final class AnswerNameTests: XCTestCase {
    private static let vectors = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        .appendingPathComponent("test/protocol/vectors/deletion.json")

    private func bytes(_ hex: String) -> Data {
        Data(stride(from: 0, to: hex.count, by: 2).map { UInt8(hex.dropFirst($0).prefix(2), radix: 16)! })
    }

    func testEveryAnswerNameVectorOfTheProtocolComes() throws {
        let file = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: Self.vectors)) as? [String: Any])
        let cases = try XCTUnwrap(file["cases"] as? [[String: Any]]).filter { $0["op"] as? String == "answer-name" }
        XCTAssertGreaterThanOrEqual(cases.count, 2)
        for c in cases {
            let prompt = MessageRef(device: bytes(try XCTUnwrap(c["input"] as? String)), name: bytes(try XCTUnwrap(c["id"] as? String)))
            XCTAssertEqual(prompt.answerName.map { String(format: "%02x", $0) }.joined(), c["output"] as? String, c["name"] as? String ?? "?")
        }
    }
}
