// The line under a prompt whose bot is offline (connection notices design 4.4): drawn in the place of `Queued` while the bot has not taken the
// prompt, for the person's active bots only, and never from an unknown light. The thread's own rules are ConversationTests'.
import Conversation
import Foundation
import ProtocolHost
@testable import Relay
@testable import Screens
import XCTest

@MainActor
final class OfflineLineTests: XCTestCase {
    private let channel = Data(repeating: 1, count: 32), alice = Data(repeating: 2, count: 32), carol = Data(repeating: 3, count: 32)
    private var reading = ReadingModel()
    private var position = 10

    @discardableResult
    private func put(_ kind: Int, _ sender: Data, _ json: [String: Any], to: Data? = nil, re: MessageRef? = nil) -> MessageRef {
        position += 1
        let name = Data(repeating: UInt8(position), count: 16)
        reading.take(view: .object([
            "do": .string("message"), "position": .number(Double(position)), "channel": .bytes(channel), "sender": .bytes(sender), "name": .bytes(name),
            "epoch": .bytes(Data(repeating: 9, count: 32)), "time": .number(1_700_000_000_000 + Double(position) * 1000), "kind": .number(Double(kind)),
            "to": to.map { .bytes($0) } ?? .null, "blobs": .array([]), "files": .array([]), "again": .bool(false),
            "re": re.map { .object(["device": .bytes($0.device), "name": .bytes($0.name)]) } ?? .null,
            "thread": headerThread(json), "text": .string(String(decoding: try! JSONSerialization.data(withJSONObject: json), as: UTF8.self)),
        ]))
        return MessageRef(device: sender, name: name)
    }

    private func line(_ prompt: MessageRef, _ link: LinkModel, active: Set<Data>? = nil) -> String? {
        let thread = reading.channels[channel]?.threads[prompt.hex]
        let message = thread?.root
        return message.flatMap { link.offlineLine(for: $0, in: thread, active: active ?? [carol], reading: reading) }
    }

    /// The line under a later prompt `prompt` of the thread `root`.
    private func lineOf(_ prompt: MessageRef, in root: MessageRef, _ link: LinkModel) -> String? {
        let thread = reading.channels[channel]?.threads[root.hex]
        let message = thread?.items.compactMap { item -> Message? in if case .message(let m) = item, m.ref == prompt { m } else { nil } }.first
        return message.flatMap { link.offlineLine(for: $0, in: thread, active: [carol], reading: reading) }
    }

    private let offline = LinkModel(light: .connected, present: [])

    func testAPromptTheBotHasNotTakenSaysItsBotIsOfflineWhileItsLightIsOffline() {
        let prompt = put(2, alice, ["text": "hello"], to: carol)
        XCTAssertEqual(line(prompt, offline), "\(Naming.botName(carol, in: reading)) is offline. It gets this message when it is back.")
    }

    func testNothingIsDrawnWhileTheLightIsOnlineOrUnknown() {
        let prompt = put(2, alice, ["text": "hello"], to: carol)
        XCTAssertNil(line(prompt, LinkModel(light: .connected, present: [carol])), "online")
        for light in [LinkLight.reconnecting, .unreached, .ended, .otherKey] {
            XCTAssertNil(line(prompt, LinkModel(light: light, present: [])), "\(light) says nothing of the bot")
        }
        XCTAssertNil(line(prompt, LinkModel(light: .connected, present: nil)), "no `present` yet")
    }

    func testTheLineGoesWhenTheBotStartsOrAnswers() {
        let prompt = put(2, alice, ["text": "hello"], to: carol)
        XCTAssertNotNil(line(prompt, offline))
        put(3, carol, [:], re: prompt)
        XCTAssertNil(line(prompt, offline), "started")
    }

    func testAWordTheBotAnsweredWithATellTextDrawsNoLine() throws {
        let root = put(2, alice, ["text": "hello"], to: carol)
        put(3, carol, [:], re: root)
        put(5, carol, ["thread": root.hex, "markdown": "done"], re: root)
        let word = put(2, alice, ["text": "@bot /model opus", "thread": root.hex], to: carol)
        XCTAssertNotNil(lineOf(word, in: root, offline), "no sign of the bot yet")
        put(1, carol, ["thread": root.hex, "say": "tell", "markdown": "Model set to opus."])
        XCTAssertNil(lineOf(word, in: root, offline), "the bot answered it")
    }

    func testAnOldAnsweredRootWhoseAnswerIsNotOnThePageDrawsNothing() {
        let prompt = put(2, alice, ["text": "old"], to: carol)
        put(4, carol, ["thread": prompt.hex, "markdown": "a later part"], re: MessageRef(device: carol, name: Data(repeating: 0xAA, count: 16)))
        XCTAssertNil(line(prompt, offline))
    }

    func testABotThatIsNotAmongThePersonsActiveBotsDrawsNothing() {
        let prompt = put(2, alice, ["text": "hello"], to: carol)
        XCTAssertNil(line(prompt, offline, active: []), "a removed bot reads offline for any id the set does not name")
        XCTAssertNil(line(prompt, offline, active: [Data(repeating: 9, count: 32)]))
    }

    func testAMessageThatIsNoPromptOrHasNoThreadDrawsNothing() {
        let text = put(1, carol, ["markdown": "hi"])
        let message = reading.channels[channel]?.messages.first { $0.ref == text }
        XCTAssertNil(message.flatMap { offline.offlineLine(for: $0, in: nil, active: [carol], reading: reading) })
        XCTAssertNil(message.flatMap { offline.offlineLine(for: $0, in: reading.channels[channel]?.threads[text.hex], active: [carol], reading: reading) })
    }
}
