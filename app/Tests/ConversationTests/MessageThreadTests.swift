// The thread of a message is the header's (paged-history design 4.7): the body holds none, and a body that still names one does not move the message.
import Conversation
import Foundation
import ProtocolHost
import XCTest

final class MessageThreadTests: XCTestCase {
    private let root = MessageRef(device: Data(repeating: 5, count: 32), name: Data(repeating: 6, count: 16))

    private func message(kind: Int, body: String, thread: HostValue?) throws -> Message {
        var view: [String: HostValue] = [
            "do": .string("message"), "position": .number(1), "channel": .bytes(Data(repeating: 1, count: 32)), "sender": .bytes(Data(repeating: 3, count: 32)),
            "name": .bytes(Data(repeating: 4, count: 16)), "time": .number(1_700_000_000_000), "kind": .number(Double(kind)), "text": .string(body),
        ]
        if let thread { view["thread"] = thread }
        return try XCTUnwrap(Message(view: .object(view)))
    }

    private var header: HostValue { .object(["device": .bytes(root.device), "name": .bytes(root.name)]) }

    func testTheThreadIsTheHeadersRootAsHex() throws {
        let m = try message(kind: 1, body: #"{"markdown":"hi"}"#, thread: header)
        XCTAssertEqual(m.thread, root.hex)
    }

    func testABodyThatNamesAThreadDoesNotPlaceTheMessage() throws {
        XCTAssertNil(try message(kind: 1, body: "{\"markdown\":\"hi\",\"thread\":\"\(root.hex)\"}", thread: nil).thread, "no header thread: none, whatever the body says")
        XCTAssertNil(try message(kind: 1, body: #"{"markdown":"hi"}"#, thread: .null).thread, "a null thread is none")
        let other = MessageRef(device: Data(repeating: 7, count: 32), name: Data(repeating: 8, count: 16))
        XCTAssertEqual(try message(kind: 1, body: "{\"markdown\":\"hi\",\"thread\":\"\(other.hex)\"}", thread: header).thread, root.hex, "the header wins over the body")
    }

    func testAMessageWhoseBodyDoesNotOpenStillHasItsThread() throws {
        let m = try message(kind: 1, body: "not json", thread: header)
        XCTAssertEqual(m.thread, root.hex, "the header is in clear")
    }

    func testAThreadOfTheWrongShapeIsNone() throws {
        XCTAssertNil(try message(kind: 1, body: "{}", thread: .object(["device": .bytes(Data(repeating: 5, count: 32))])).thread, "no name")
        XCTAssertNil(try message(kind: 1, body: "{}", thread: .string(root.hex)).thread, "a text is not a reference")
    }

    func testABareModelIsAControlAtTheTopAndTheAgentsOwnWordInAThread() throws {
        let body = #"{"text":"/model","control":true}"#
        XCTAssertTrue(try message(kind: 2, body: body, thread: nil).control, "at the top of a channel")
        XCTAssertFalse(try message(kind: 2, body: body, thread: header).control, "in a thread, by the header")
    }
}
