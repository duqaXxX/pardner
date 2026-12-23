import XCTest

/// Timers, the clock, the network and the log (interface 3.5 and 3.6).
final class TimeTests: XCTestCase {
    func testATimerFiresLaterAndInOrder() throws {
        let harness = try Harness()
        let link = harness.context()
        link.run("""
        for (const n of [1, 2, 3, 4, 5]) linkHost.timer(0, () => events.push("t" + n));
        linkHost.timer(-5, () => events.push("negative"));
        events.push("after");
        """)
        link.until("events.length === 7")
        XCTAssertEqual(link.strings("events"), ["after", "t1", "t2", "t3", "t4", "t5", "negative"])
    }

    func testACancelledTimerNeverFiresEvenWhenItsTimeHasPassed() throws {
        let harness = try Harness()
        let link = harness.context()
        // Both are due at once: the first cancels the second before its turn.
        link.run("""
        let second;
        linkHost.timer(10, () => { events.push("first"); second(); second(); });
        second = linkHost.timer(10, () => events.push("second"));
        const later = linkHost.timer(15, () => events.push("cancelled")); later();
        linkHost.timer(60, () => events.push("sentinel"));
        """)
        link.until("events.includes('sentinel')")
        XCTAssertEqual(link.strings("events"), ["first", "sentinel"])
    }

    func testATimerWaitsItsTime() throws {
        let harness = try Harness()
        let link = harness.context()
        link.run("var start = linkHost.monotonic(); var took; linkHost.timer(100, () => { took = linkHost.monotonic() - start; })")
        link.until("took !== undefined")
        XCTAssertGreaterThanOrEqual(link.int("Math.round(took)"), 99)
    }

    func testTheClockIsMonotonicAndFractional() throws {
        let link = try Harness().context()
        link.run("var readings = Array.from({ length: 200 }, () => linkHost.monotonic())")
        XCTAssertTrue(link.bool("readings.every((r, i) => i === 0 || r >= readings[i - 1]) && readings.some((r) => !Number.isInteger(r)) && readings[199] > readings[0]"))
    }

    func testTheNetworkCallsAtEachUsablePathButNotTheFirst() throws {
        let harness = try Harness()
        let link = harness.context()
        link.run("var stop = linkHost.onNetworkUp(() => events.push('up'), () => events.push('unread'))")
        XCTAssertEqual(harness.paths.watching, 1)
        harness.paths.path(satisfied: true) // the state at the start
        harness.paths.path(satisfied: false)
        harness.paths.path(satisfied: true)
        harness.paths.path(satisfied: true)
        link.until("events.length === 2")
        XCTAssertEqual(link.strings("events"), ["up", "up"])
        link.run("stop(); stop()")
        XCTAssertEqual(harness.paths.watching, 0)
    }

    /// An update queued before `stop` returned is dropped (R7).
    func testAStoppedWatchHearsNothingQueued() throws {
        let harness = try Harness()
        let link = harness.context()
        link.run("var stop = linkHost.onNetworkUp(() => events.push('up'), () => {})")
        harness.paths.path(satisfied: true)
        let gate = DispatchSemaphore(value: 0)
        harness.shell.submit { gate.wait() }
        harness.shell.submit { [host = link.host] in host.context?.evaluateScript("stop()") }
        harness.paths.path(satisfied: true) // queued when `stop` runs
        gate.signal()
        link.run("linkHost.timer(20, () => events.push('sentinel'))")
        link.until("events.includes('sentinel')")
        XCTAssertEqual(link.strings("events"), ["sentinel"])
    }

    func testTheLogWritesTheClosedListAlone() throws {
        let harness = try Harness()
        let link = harness.context()
        // `test/desktop/link/log.test.ts` holds the list to the TypeScript one.
        let words = LinkLog.words.sorted()
        for word in words { link.run("linkHost.log(\(quoted(word)))") }
        link.run("linkHost.log('a secret'); linkHost.log('dial-failed ')")
        XCTAssertEqual(harness.words.all, words)
        XCTAssertEqual(link.string("thrown(() => linkHost.log(7))"), "Error")
        XCTAssertTrue(link.bool("linkHost.errnoText(28) === undefined"))
    }
}
