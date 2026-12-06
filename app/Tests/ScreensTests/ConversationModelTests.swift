// What the main window reads (app data design, 6): the controller's readings applied to the reading model, and an erase that empties
// it. Over readings given by the test; no controller runs. Synthetic content.
@testable import Conversation
import Foundation
import ProtocolHost
@testable import Relay
@testable import Screens
import XCTest

@MainActor
final class ConversationModelTests: XCTestCase {
    private let channel = Data(repeating: 1, count: 32)
    private let alice = Data(repeating: 2, count: 32)
    private let bot = Data(repeating: 3, count: 32)

    /// A text message of alice's at `place`, as `AppLink` delivers it.
    private func text(_ words: String, at place: Int) -> HostValue {
        .object([
            "do": .string("message"), "position": .number(Double(place)), "channel": .bytes(channel), "sender": .bytes(alice),
            "name": .bytes(Data(repeating: UInt8(place), count: 16)), "epoch": .bytes(Data(repeating: 9, count: 32)),
            "time": .number(1_700_000_000_000 + Double(place) * 1000), "kind": .number(1), "to": .null, "blobs": .array([]),
            "again": .bool(false), "re": .null, "files": .array([]),
            "text": .string(String(decoding: try! JSONSerialization.data(withJSONObject: ["text": words]), as: UTF8.self)),
        ])
    }

    func testDeliveriesAndProfilesReachTheModelAndAResetEmptiesIt() {
        let model = ConversationModel()
        model.apply(.delivered([text("hello", at: 0)]))
        model.apply(.delivered([.object(["do": .string("rest")])]))
        model.apply(.profile(.object(["bot": .bytes(bot), "profile": .object(["name": .string("mini")])])))
        model.apply(.delivered([text("again", at: 1)]))
        XCTAssertEqual(model.reading.channels[channel]?.messages.map(\.position), [0, 1], "a rest is not a message")
        XCTAssertEqual(model.reading.profiles[bot]?.name, "mini")
        model.apply(.reset)
        XCTAssertEqual(model.reading, ReadingModel(), "nothing of the last connection or pairing stays drawn")
    }

    func testEachResetRaisesTheGenerationAndNothingElseDoes() {
        let model = ConversationModel()
        XCTAssertEqual(model.generation, 0)
        model.apply(.delivered([text("hello", at: 0)]))
        model.apply(.loaded)
        XCTAssertEqual(model.generation, 0, "a message and the start set's end are no new start of the connection")
        model.apply(.reset)
        XCTAssertEqual(model.generation, 1)
        model.apply(.reset)
        XCTAssertEqual(model.generation, 2, "the notifier tells a new start by the change, so each reset counts, also one over an empty reading")
    }

    func testANewConnectionRebuildsFromEmpty() {
        // The controller yields `reset` before a new connection reads from position 0: the model is rebuilt, never patched.
        let model = ConversationModel()
        model.apply(.delivered([text("hello", at: 0)]))
        model.apply(.delivered([text("again", at: 1)]))
        model.apply(.reset)
        model.apply(.delivered([text("hello", at: 0)]))
        XCTAssertEqual(model.reading.channels[channel]?.messages.map(\.position), [0])
    }

    /// A batch is the same views delivered one by one (an `incarnation` that changed, messages, a `rest`), folded in alike.
    /// The new incarnation empties nothing (paged-history design 5.5): the link asks again what is held, and tells what differs.
    func testABatchFoldsAsTheSameViewsOneByOne() {
        let incarnation = HostValue.object(["do": .string("incarnation"), "changed": .bool(true), "first": .bool(false)])
        let rest = HostValue.object(["do": .string("rest")])
        let views = [incarnation, text("new", at: 0), text("newer", at: 1), rest]
        func seeded() -> ConversationModel {
            let model = ConversationModel()
            model.apply(.delivered([text("old", at: 0), text("older", at: 1), text("oldest", at: 2)])) // read under the relay's last incarnation
            return model
        }
        let batched = seeded(), single = seeded()
        batched.apply(.delivered(views))
        for view in views { single.apply(.delivered([view])) }
        XCTAssertEqual(batched.reading, single.reading)
        XCTAssertEqual(batched.reading.channels[channel]?.messages.map(\.position), [0, 1, 2], "the new incarnation emptied nothing: the messages it tells replace those at their places")
    }

    /// A message of `kind` at `place`, named by its place, as `AppLink` delivers it.
    private func view(_ kind: Int, from sender: Data, _ json: [String: Any], at place: Int, to: Data? = nil, re: MessageRef? = nil) -> HostValue {
        .object([
            "do": .string("message"), "position": .number(Double(place)), "channel": .bytes(channel), "sender": .bytes(sender),
            "name": .bytes(Data(repeating: UInt8(place), count: 16)), "epoch": .bytes(Data(repeating: 9, count: 32)),
            "time": .number(1_700_000_000_000 + Double(place) * 1000), "kind": .number(Double(kind)),
            "to": to.map { .bytes($0) } ?? .null, "blobs": .array([]), "again": .bool(false),
            "re": re.map { .object(["device": .bytes($0.device), "name": .bytes($0.name)]) } ?? .null, "files": .array([]),
            "thread": headerThread(json), "text": .string(String(decoding: try! JSONSerialization.data(withJSONObject: json), as: UTF8.self)),
        ])
    }

    func testTheBotsDisplayNamesComeFromTheDeviceListAndOutliveAReset() {
        let model = ConversationModel()
        var state = DevicesState()
        state.notes = [bot: BotNote(name: "Study", description: "In the study"), alice: BotNote(description: "No name")]
        model.learn(state)
        XCTAssertEqual(model.reading.botNames, [bot: "Study"], "a description alone gives no name")
        model.apply(.reset)
        XCTAssertEqual(model.reading.botNames, [bot: "Study"], "the store's names do not come with a connection")
        model.learn(DevicesState())
        XCTAssertEqual(model.reading.botNames, [:], "an erased pairing takes them away")
    }

    func testADeviceListThatChangesTheOwnDevicesAndTheOwnBotsReadsTheChannelsOnce() {
        let model = ConversationModel()
        model.apply(.delivered([text("hello", at: 0)]))
        let row = { (id: Data, kind: DeviceKind, active: Bool) in
            DeviceRow(id: id, kind: kind, label: nil, shortForm: "aaaa", adder: .none, position: 1, active: active, isThisMac: false, seenAt: nil,
                      onlyHolderEpochs: 0, addedWhileRemoving: false)
        }
        var state = DevicesState()
        state.rows = [row(alice, .app, true), row(bot, .bot, true)]
        let before = model.reading.channelReads
        model.learn(state)
        XCTAssertEqual(model.reading.channelReads, before + 1, "both sets changed: one pass over the channels")
        model.learn(state)
        XCTAssertEqual(model.reading.channelReads, before + 1, "the same list reads nothing again")
        state.rows = [row(alice, .app, true), row(bot, .bot, false)]
        model.learn(state)
        XCTAssertEqual(model.reading.channelReads, before + 1, "a bot the list keeps as removed is still an own bot")
        state.rows = []
        model.learn(state)
        XCTAssertEqual(model.reading.channelReads, before + 2, "both emptied: one more pass")
    }

    func testThePersonsOwnDevicesOutliveAReset() {
        // The Devices list of a new connection can come before its reset: the reply of a Mac that never prompted still counts.
        let model = ConversationModel()
        let mac = Data(repeating: 6, count: 32)
        model.setOwnDevices([mac])
        model.apply(.reset)
        let ref = { (place: Int, device: Data) in MessageRef(device: device, name: Data(repeating: UInt8(place), count: 16)) }
        model.apply(.delivered([view(2, from: alice, ["text": "go"], at: 0, to: bot)]))
        let root = ref(0, alice)
        model.apply(.delivered([view(3, from: bot, [:], at: 1, re: root)]))
        model.apply(.delivered([view(9, from: bot, ["thread": root.hex, "title": "Allow?", "request": ["type": "permission"]], at: 2, re: root)]))
        let request = ref(2, bot)
        model.apply(.delivered([view(10, from: mac, ["answer": ["type": "permission", "allow": true]], at: 3, to: bot, re: request)]))
        XCTAssertEqual(model.reading.channels[channel]?.threads[root.hex]?.requests[request], .replied)
    }

    func testTheBotsOfTheDeviceListSetTheStateReadAndOutliveAReset() {
        // Only a state of a bot the device log names (a removed one too) sets a channel's setup; the list can come before the reset of a new connection.
        let model = ConversationModel()
        var state = DevicesState()
        state.rows = [DeviceRow(id: bot, kind: .bot, label: nil, shortForm: "aaaa", adder: .none, position: 1, active: false, isThisMac: false, seenAt: nil,
                                onlyHolderEpochs: 0, addedWhileRemoving: false)]
        model.learn(state)
        model.apply(.reset)
        let content = ["folder": "/srv/code/demo", "state": "usable", "defaults": ["model": "m", "effort": "e", "mode": "normal"], "working": []] as [String: Any]
        func kindEight(from sender: Data, at place: Int) -> HostValue {
            .object([
                "do": .string("message"), "position": .number(Double(place)), "channel": .bytes(channel), "sender": .bytes(sender),
                "name": .bytes(Data(repeating: UInt8(place), count: 16)), "epoch": .bytes(Data(repeating: 9, count: 32)),
                "time": .number(1_700_000_000_000 + Double(place) * 1000), "kind": .number(8), "to": .null, "blobs": .array([]),
                "again": .bool(false), "re": .null, "files": .array([]),
                "thread": headerThread(content), "text": .string(String(decoding: try! JSONSerialization.data(withJSONObject: content), as: UTF8.self)),
            ])
        }
        model.apply(.delivered([kindEight(from: Data(repeating: 7, count: 32), at: 0)]))
        model.apply(.delivered([kindEight(from: bot, at: 1)]))
        XCTAssertEqual(model.reading.channels[channel]?.bound.keys.map { $0 }, [bot], "the bot's state only, after a reset")
        XCTAssertEqual(model.reading.channels[channel]?.timeline, [], "neither is drawn")
    }
}
