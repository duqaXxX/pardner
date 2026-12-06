// The message search's values across the host interface (search design 3.1, M2): what the app gives `searchCandidates` as its scope and filters, and the list the link
// answers with, written in JavaScript the way `src/protocol/search.ts` builds it. No relay and no joined script: a context of its own. Synthetic content.
import Foundation
import JavaScriptCore
@testable import ProtocolHost
@testable import Relay
import XCTest

final class SearchBridgeTests: XCTestCase {
    private func context(_ source: String) -> JSContext {
        let context = JSContext()!
        context.exceptionHandler = { _, e in XCTFail("JavaScript threw: \(String(describing: e))") }
        context.evaluateScript(source)
        return context
    }

    private let list = """
    const bytes = (n, size) => new Uint8Array(size).fill(n);
    const make = (count) => Array.from({ length: count }, (_, i) => ({
      position: count - i, channel: bytes(1 + (i % 3), 32), ...(i % 5 === 0 && { thread: { device: bytes(9, 32), name: bytes(8, 16) } }),
      sender: bytes(2, 32), time: 1_700_000_000_000 + i, kind: [1, 2, 5, 9][i % 4], name: bytes(i % 250, 16),
    }));
    """

    func testTheListTheLinkAnswersDecodesIntoCandidatesWithTheirBytesAndThread() throws {
        let js = context(list)
        let answer = try Bridge(js).hostValue(js.evaluateScript("make(10)"))
        let items = try XCTUnwrap(answer.arrayValue)
        let candidates = items.compactMap(SearchCandidate.init)
        XCTAssertEqual(candidates.count, 10, "every entry reads")
        XCTAssertEqual(candidates.map(\.position), Array((1...10).reversed()))
        XCTAssertEqual(candidates[0].channel, Data(repeating: 1, count: 32))
        XCTAssertEqual(candidates[0].thread, MessageReference(device: Data(repeating: 9, count: 32), name: Data(repeating: 8, count: 16)))
        XCTAssertNil(candidates[1].thread)
        XCTAssertEqual(candidates[0].time, Date(timeIntervalSince1970: 1_700_000_000))
        XCTAssertEqual(candidates.map(\.kind).prefix(4), [1, 2, 5, 9])
        XCTAssertEqual(candidates[3].name, Data(repeating: 3, count: 16))
    }

    func testAnEntryOfAnotherShapeIsNoCandidate() {
        let bytes = HostValue.bytes(Data(repeating: 1, count: 32))
        let whole: [String: HostValue] = ["position": .number(1), "channel": bytes, "sender": bytes, "name": bytes, "time": .number(1), "kind": .number(1)]
        XCTAssertNotNil(SearchCandidate(.object(whole)))
        for missing in whole.keys {
            XCTAssertNil(SearchCandidate(.object(whole.filter { $0.key != missing })), "without \(missing)")
        }
        XCTAssertNil(SearchCandidate(.object(whole.merging(["thread": .object(["device": bytes])]) { $1 })), "a thread with no name")
    }

    /// M2: 25,000 entries cross into Swift and decode. The crossing is Swift's conversion of the context's values, so it does not depend on whether JavaScriptCore compiles; the figure is
    /// printed (0.25 s crossing, 0.02 s decoding on 2026-12-06, a debug build on the Mac mini) and the bound is only a fence.
    func testTwentyFiveThousandCandidatesCrossTheBridge() throws {
        let js = context(list)
        let made = js.evaluateScript("make(25000)")!
        let start = ContinuousClock.now
        let answer = try Bridge(js).hostValue(made)
        let crossed = ContinuousClock.now - start
        let candidates = try XCTUnwrap(answer.arrayValue).compactMap(SearchCandidate.init)
        print("M2: 25,000 candidates crossed in \(crossed), decoded in \(ContinuousClock.now - start - crossed)")
        XCTAssertEqual(candidates.count, 25_000)
        XCTAssertLessThan(crossed, .seconds(10), "far over the measured time: a conversion that went quadratic")
    }

    func testTheScopeAndFiltersCrossAsTheLinkReadsThem() throws {
        let js = context("""
        var shape = (scope, filters) => JSON.stringify({
          channel: scope.channel instanceof Uint8Array ? scope.channel.length : null, root: scope.root && [scope.root.device instanceof Uint8Array, scope.root.name.length],
          from: filters.from && filters.from.map((f) => f instanceof Uint8Array && f.length), since: filters.since, keys: [Object.keys(scope).sort(), Object.keys(filters).sort()],
        });
        """)
        let root = MessageReference(device: Data(repeating: 2, count: 32), name: Data(repeating: 3, count: 16))
        let bridge = Bridge(js)
        func shape(_ scope: SearchScope, _ filters: SearchFilters) -> String {
            js.objectForKeyedSubscript("shape").call(withArguments: [bridge.jsValue(scope.hostValue), bridge.jsValue(filters.hostValue)])!.toString()
        }
        XCTAssertEqual(shape(.everywhere, SearchFilters()), #"{"channel":null,"keys":[[],[]]}"#, "neither field: everywhere, anyone, any date")
        XCTAssertEqual(shape(.channel(Data(repeating: 1, count: 32)), SearchFilters()), #"{"channel":32,"keys":[["channel"],[]]}"#)
        XCTAssertEqual(
            shape(.thread(channel: Data(repeating: 1, count: 32), root: root), SearchFilters(from: [Data(repeating: 4, count: 32)], since: Date(timeIntervalSince1970: 1_700_000_000.5))),
            #"{"channel":32,"root":[true,16],"from":[32],"since":1700000000500,"keys":[["channel","root"],["from","since"]]}"#
        )
    }
}
