// What the read marks decide (sessions board read marks design): the floor set once, at the first use, a reply after the floor and the mark is unread,
// marking reads it, a newer reply lights it again, the pruning by the marks' own times, a nil store, and a second instance over the same defaults.
// Each test has its own defaults and a fixed clock.
@testable import Conversation
import Foundation
@testable import Screens
import XCTest

@MainActor
final class ReadMarksTests: XCTestCase {
    /// The defaults in memory, with the types the marks store (a dictionary of numbers and a number).
    private final class MemoryDefaults: UserDefaults {
        private var values: [String: Any] = [:]
        init() { super.init(suiteName: nil)! }
        override func object(forKey key: String) -> Any? { values[key] }
        override func set(_ value: Any?, forKey key: String) { values[key] = value }
        override func set(_ value: Double, forKey key: String) { values[key] = value }
    }

    private static let day: TimeInterval = 86_400
    private static let start = Date(timeIntervalSince1970: 1_800_000_000)
    private static let channel = Data(repeating: 0xAB, count: 32)

    /// A clock the test moves.
    private final class Clock {
        var now: Date
        init(_ now: Date) { self.now = now }
    }

    private func marks(_ defaults: UserDefaults? = MemoryDefaults(), _ clock: Clock = Clock(start)) -> ReadMarks {
        ReadMarks(store: defaults) { clock.now }
    }

    private func thread(_ key: String = "t1", replied: TimeInterval?) -> MessageThread {
        var thread = MessageThread(key: key)
        thread.lastReply = replied.map { Self.start.addingTimeInterval($0) }
        return thread
    }

    func testTheFloorIsAbsentAfterInitAndSetOnFirstUseAndOnce() {
        let defaults = MemoryDefaults(), clock = Clock(Self.start)
        let m = marks(defaults, clock)
        XCTAssertNil(defaults.object(forKey: "sessions.readFloor"), "the init sets none")
        clock.now = Self.start.addingTimeInterval(3_600) // a Mac opened unpaired and joined later: the first use is here
        _ = m.isUnread(thread: thread(replied: 1), in: Self.channel)
        XCTAssertEqual(defaults.object(forKey: "sessions.readFloor") as? Double, Self.start.timeIntervalSince1970 + 3_600)
        clock.now = Self.start.addingTimeInterval(7_200)
        _ = m.isUnread(thread: thread(replied: 1), in: Self.channel)
        _ = marks(defaults, clock).isUnread(thread: thread(replied: 1), in: Self.channel)
        XCTAssertEqual(defaults.object(forKey: "sessions.readFloor") as? Double, Self.start.timeIntervalSince1970 + 3_600, "a later use and a later launch keep it")
    }

    func testTheFloorIsAlsoSetByTheFirstMarkRead() {
        let defaults = MemoryDefaults()
        marks(defaults).markRead(thread: thread(replied: 100), in: Self.channel)
        XCTAssertEqual(defaults.object(forKey: "sessions.readFloor") as? Double, Self.start.timeIntervalSince1970)
    }

    func testANilStoreKeepsTheMarksAndTheFloorInMemoryOnly() {
        let first = marks(nil)
        first.markRead(thread: thread(replied: 100), in: Self.channel)
        XCTAssertFalse(first.isUnread(thread: thread(replied: 100), in: Self.channel), "the marks work in memory")
        XCTAssertTrue(first.isUnread(thread: thread(replied: 101), in: Self.channel))
        XCTAssertTrue(marks(nil).isUnread(thread: thread(replied: 100), in: Self.channel), "a second instance shares nothing")
    }

    func testNoMarkIsWrittenForAReplyAtOrBeforeTheFloor() {
        let defaults = MemoryDefaults()
        let m = marks(defaults)
        m.markRead(thread: thread("a", replied: 0), in: Self.channel)
        m.markRead(thread: thread("b", replied: -60), in: Self.channel)
        XCTAssertNil(defaults.object(forKey: "sessions.read"), "nothing is stored for a reply the floor already covers")
        m.markRead(thread: thread("c", replied: 1), in: Self.channel)
        XCTAssertEqual((defaults.object(forKey: "sessions.read") as? [String: Double])?.count, 1)
    }

    func testAThreadRepliedBeforeTheFirstUseIsRead() {
        let m = marks()
        XCTAssertFalse(m.isUnread(thread: thread(replied: -60), in: Self.channel), "before the floor")
        XCTAssertFalse(m.isUnread(thread: thread(replied: 0), in: Self.channel), "at the floor")
    }

    func testAReplyAfterTheFloorWithNoMarkIsUnread() {
        XCTAssertTrue(marks().isUnread(thread: thread(replied: 1), in: Self.channel))
    }

    func testAThreadWithNoReplyIsNeverUnread() {
        let m = marks()
        XCTAssertFalse(m.isUnread(thread: thread(replied: nil), in: Self.channel))
        m.markRead(thread: thread(replied: nil), in: Self.channel)
        XCTAssertFalse(m.isUnread(thread: thread(replied: nil), in: Self.channel))
    }

    func testMarkingReadsItAndANewerReplyLightsItAgain() {
        let m = marks()
        m.markRead(thread: thread(replied: 100), in: Self.channel)
        XCTAssertFalse(m.isUnread(thread: thread(replied: 100), in: Self.channel))
        XCTAssertTrue(m.isUnread(thread: thread(replied: 101), in: Self.channel), "a newer reply")
        m.markRead(thread: thread(replied: 101), in: Self.channel)
        XCTAssertFalse(m.isUnread(thread: thread(replied: 101), in: Self.channel))
    }

    func testTheMarkNeverGoesBack() {
        let m = marks()
        m.markRead(thread: thread(replied: 200), in: Self.channel)
        m.markRead(thread: thread(replied: 100), in: Self.channel)
        XCTAssertFalse(m.isUnread(thread: thread(replied: 200), in: Self.channel), "an older value does not lower the mark")
    }

    func testAMarkBelongsToItsThreadAndItsChannel() {
        let m = marks(), other = Data(repeating: 0xCD, count: 32)
        m.markRead(thread: thread("t1", replied: 100), in: Self.channel)
        XCTAssertTrue(m.isUnread(thread: thread("t2", replied: 100), in: Self.channel), "another thread")
        XCTAssertTrue(m.isUnread(thread: thread("t1", replied: 100), in: other), "the same key in another channel")
    }

    func testTheMarksAreStoredUnderTheChannelHexAndTheThreadKey() {
        let defaults = MemoryDefaults()
        marks(defaults).markRead(thread: thread("0a1b", replied: 100), in: Self.channel)
        let stored = defaults.object(forKey: "sessions.read") as? [String: Double]
        XCTAssertEqual(stored, [String(repeating: "ab", count: 32) + "/0a1b": Self.start.timeIntervalSince1970 + 100])
    }

    func testASecondInstanceOnTheSameDefaultsReadsWhatTheFirstWrote() {
        let defaults = MemoryDefaults()
        marks(defaults).markRead(thread: thread(replied: 100), in: Self.channel)
        let second = marks(defaults)
        XCTAssertFalse(second.isUnread(thread: thread(replied: 100), in: Self.channel))
        XCTAssertTrue(second.isUnread(thread: thread(replied: 101), in: Self.channel))
    }

    func testAWriteDropsMarksOlderThanThirtyDaysBeforeTheNewestAndRaisesTheFloor() {
        let defaults = MemoryDefaults(), clock = Clock(Self.start)
        let m = marks(defaults, clock)
        m.markRead(thread: thread("old", replied: 10), in: Self.channel)
        clock.now = Self.start.addingTimeInterval(31 * Self.day) // the reply comes in its time: neither clock is ahead
        m.markRead(thread: thread("new", replied: 31 * Self.day), in: Self.channel)
        let stored = defaults.object(forKey: "sessions.read") as? [String: Double]
        XCTAssertEqual(stored?.keys.sorted(), [String(repeating: "ab", count: 32) + "/new"], "the old mark is gone")
        XCTAssertEqual(defaults.object(forKey: "sessions.readFloor") as? Double, Self.start.timeIntervalSince1970 + Self.day, "the newest mark minus 30 days")
        XCTAssertFalse(m.isUnread(thread: thread("old", replied: 10), in: Self.channel), "a pruned thread never comes back unread")
        XCTAssertTrue(m.isUnread(thread: thread("old", replied: 31 * Self.day), in: Self.channel), "a reply after the floor is unread again")
    }

    func testAMarkInsideThirtyDaysOfTheNewestStays() {
        let defaults = MemoryDefaults(), clock = Clock(Self.start)
        let m = marks(defaults, clock)
        m.markRead(thread: thread("a", replied: 10), in: Self.channel)
        clock.now = Self.start.addingTimeInterval(29 * Self.day) // the reply comes in its time, so the cutoff is the newest mark's 30 days
        m.markRead(thread: thread("b", replied: 29 * Self.day), in: Self.channel)
        XCTAssertEqual((defaults.object(forKey: "sessions.read") as? [String: Double])?.count, 2)
        XCTAssertFalse(m.isUnread(thread: thread("a", replied: 10), in: Self.channel))
    }

    func testThePruningFollowsTheMarksAndNotThisMacsClock() {
        let defaults = MemoryDefaults(), clock = Clock(Self.start)
        let m = marks(defaults, clock)
        m.markRead(thread: thread("a", replied: 10), in: Self.channel)
        clock.now = Self.start.addingTimeInterval(1_000 * Self.day) // a clock set far ahead
        m.markRead(thread: thread("b", replied: 20), in: Self.channel)
        XCTAssertEqual((defaults.object(forKey: "sessions.read") as? [String: Double])?.count, 2, "no mark is pruned by the clock")
        XCTAssertEqual(defaults.object(forKey: "sessions.readFloor") as? Double, Self.start.timeIntervalSince1970, "the floor stays")
        XCTAssertTrue(m.isUnread(thread: thread("c", replied: 30), in: Self.channel))
    }

    func testOneBotsClockFarAheadDoesNotPruneTheOtherThreadsMarksOrRaiseTheFloorOverThem() {
        let defaults = MemoryDefaults()
        let m = marks(defaults)
        m.markRead(thread: thread("a", replied: 10), in: Self.channel)
        m.markRead(thread: thread("b", replied: 1_000 * Self.day), in: Self.channel) // that bot's clock ran far ahead
        XCTAssertEqual((defaults.object(forKey: "sessions.read") as? [String: Double])?.count, 2, "the other thread's mark stays")
        XCTAssertTrue(m.isUnread(thread: thread("c", replied: 20), in: Self.channel), "a later reply of another thread still lights")
    }

    func testTheFloorNeverGoesBack() {
        let defaults = MemoryDefaults()
        defaults.set(Self.start.timeIntervalSince1970 + 100 * Self.day, forKey: "sessions.readFloor")
        let m = marks(defaults)
        m.markRead(thread: thread(replied: 101 * Self.day), in: Self.channel) // the newest mark minus 30 days is below the floor
        XCTAssertEqual(defaults.object(forKey: "sessions.readFloor") as? Double, Self.start.timeIntervalSince1970 + 100 * Self.day)
    }

    func testAMarkInTheFutureIsKeptAndHidesLaterRepliesUntilItsTime() {
        let m = marks()
        m.markRead(thread: thread(replied: 3_600), in: Self.channel) // the bot's clock ran ahead
        XCTAssertFalse(m.isUnread(thread: thread(replied: 3_000), in: Self.channel))
        XCTAssertTrue(m.isUnread(thread: thread(replied: 3_601), in: Self.channel))
    }

    func testStoredValuesOfAnotherShapeAreIgnored() {
        let defaults = MemoryDefaults()
        defaults.set("not a map", forKey: "sessions.read")
        defaults.set("not a number", forKey: "sessions.readFloor")
        let m = marks(defaults)
        XCTAssertTrue(m.isUnread(thread: thread(replied: 1), in: Self.channel))
        XCTAssertEqual(defaults.object(forKey: "sessions.readFloor") as? Double, Self.start.timeIntervalSince1970, "a floor that is no number is set again")
        m.markRead(thread: thread(replied: 1), in: Self.channel)
        XCTAssertFalse(m.isUnread(thread: thread(replied: 1), in: Self.channel))
    }
}
