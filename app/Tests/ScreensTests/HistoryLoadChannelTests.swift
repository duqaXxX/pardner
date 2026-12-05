// What reads a channel's pages for the Panels channel (`HistoryModel.load(channel:until:)`): a channel not shown is read until the question is settled, its first
// message is held, or a page cannot be asked. The link is a stand-in that answers a page as `AppLink` does: the page's messages, then its `page` effect.
@testable import Conversation
import Foundation
import ProtocolHost
@testable import Relay
@testable import Screens
import XCTest

@MainActor
private final class PagedSource: HistorySource {
    let channel = Data(repeating: 1, count: 32)
    weak var model: ConversationModel?
    var asked = 0
    /// Pages left to answer, newest first: how many rows each delivers, and whether nothing older is left after it.
    var pages: [(rows: Int, done: Bool)] = []
    var outcome = PageOutcome.asked(page: 1)
    private var floor = 100

    init(_ model: ConversationModel) { self.model = model }

    func floor(channel: Data, root: MessageReference?) async -> Int? { floor }
    func drop(channel: Data, upTo: Int, keep: [MessageReference]) async {}

    func page(channel: Data, root: MessageReference?) async -> PageOutcome {
        asked += 1
        guard case .asked = outcome else { return outcome }
        let (rows, done) = pages.isEmpty ? (1, true) : pages.removeFirst()
        let views: [HostValue] = (floor - rows..<floor).map { position in
            .object(["do": .string("message"), "position": .number(Double(position)), "channel": .bytes(channel), "sender": .bytes(Data(repeating: 2, count: 32)),
                     "name": .bytes(Data(repeating: UInt8(position), count: 16)), "epoch": .bytes(Data(repeating: 9, count: 32)), "time": .number(1_700_000_000_000),
                     "kind": .number(2), "to": .null, "blobs": .array([]), "again": .bool(false), "re": .null, "files": .array([]), "text": .string(#"{"text":"row"}"#)])
        }
        floor -= rows
        model?.apply(.delivered(views))
        model?.apply(.page(.object(["do": .string("page"), "page": .number(1), "channel": .bytes(channel), "done": .bool(done)])))
        return outcome
    }
}

@MainActor
final class HistoryLoadChannelTests: XCTestCase {
    private func rig(loaded: Bool = true) -> (ConversationModel, PagedSource) {
        let model = ConversationModel()
        let source = PagedSource(model)
        model.history.source = source
        if loaded { model.apply(.loaded) }
        return (model, source)
    }

    func testPagesAreAskedUntilTheFirstMessageIsHeld() async {
        let (model, source) = rig()
        source.pages = [(10, false), (10, false), (5, true)]
        let read = await model.history.load(channel: source.channel) { false }
        XCTAssertTrue(read)
        XCTAssertEqual(source.asked, 3, "every page down to the first message")
        XCTAssertTrue(model.history.holdsFirst(.init(channel: source.channel)))
    }

    func testNoFurtherPageIsAskedOnceTheQuestionIsSettled() async {
        let (model, source) = rig()
        source.pages = [(10, false), (10, false)]
        let read = await model.history.load(channel: source.channel) { [weak model, channel = source.channel] in (model?.reading.channels[channel]?.messages.count ?? 0) >= 10 }
        XCTAssertTrue(read)
        XCTAssertEqual(source.asked, 1, "the first page settled it")
    }

    func testAChannelAlreadySettledAsksNothing() async {
        let (model, source) = rig()
        let read = await model.history.load(channel: source.channel) { true }
        XCTAssertTrue(read)
        XCTAssertEqual(source.asked, 0)
    }

    func testAChannelWhoseFirstMessageIsHeldAsksNothingMore() async {
        let (model, source) = rig()
        source.pages = [(3, true)]
        _ = await model.history.load(channel: source.channel) { false }
        let again = await model.history.load(channel: source.channel) { false }
        XCTAssertTrue(again, "a second look at a channel read to its first message is no failure")
        XCTAssertEqual(source.asked, 1)
    }

    func testAPageTheLinkRefusesOrBeforeTheStartSetIsReadFails() async {
        let (model, source) = rig()
        source.outcome = .refused("busy")
        let refused = await model.history.load(channel: source.channel) { false }
        XCTAssertFalse(refused)
        let (early, quiet) = rig(loaded: false)
        let notReady = await early.history.load(channel: quiet.channel) { false }
        XCTAssertFalse(notReady)
        XCTAssertEqual(quiet.asked, 0, "nothing is asked before the start set is answered")
        _ = model
    }
}
