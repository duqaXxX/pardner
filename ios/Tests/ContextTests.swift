import JavaScriptCore
import XCTest

/// The two contexts, the wire between them and the end of one (design M3, interface R7 to R9, 3.6, 3.7).
final class ContextTests: XCTestCase {
    /// A link script that echoes, takes its folder at the start and dies on demand.
    private static let echo = """
    const h = linkHost;
    h.port.listen((text) => {
      if (text === "die") throw new Error("boom");
      if (text === "die-later") return void h.timer(0, () => { throw new Error("boom"); });
      if (text === "reject") return void Promise.reject(new Error("quiet"));
      h.port.post("echo " + text);
    });
    const keys = h.disk.takeFolder(folder);
    h.port.post("started " + keys.is);
    """

    private func forked(_ script: String? = nil) throws -> (Harness, TestContext) {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("pardner-fork-\(UUID().uuidString)").path
        addTeardownBlock { try? FileManager.default.removeItem(atPath: folder) }
        let harness = try Harness(scripts: ShellScripts(main: "", link: "var folder = \(quoted(folder));\n" + (script ?? Self.echo)))
        let main = harness.context(.main)
        main.run("var fork = () => mainHost.forkLink({ message: (t) => events.push(t), exit: () => events.push('exit') })")
        return (harness, main)
    }

    /// Waits for what was already queued, and for a turn more.
    private func settle(_ context: TestContext) {
        context.run("var settled = false; mainHost.timer(50, () => { settled = true; })")
        context.until("settled")
    }

    func testTheWireKeepsOrder() throws {
        let (harness, main) = try forked()
        defer { withExtendedLifetime(harness) {} }
        main.run("var link = fork(); link.post('a'); link.post('b'); link.post(''); events.push('posted')")
        main.until("events.length === 5")
        XCTAssertEqual(main.strings("events"), ["posted", "started ok", "echo a", "echo b", "echo "])
    }

    func testMessagesPostedBeforeListenAreHeld() throws {
        let (harness, main) = try forked("""
        linkHost.timer(30, () => {
          linkHost.port.listen((t) => linkHost.port.post(t));
          linkHost.port.post(thrown());
        });
        const thrown = () => { try { linkHost.port.listen(() => {}); return "no throw"; } catch (e) { return "threw"; } };
        """)
        defer { withExtendedLifetime(harness) {} }
        main.run("var link = fork(); link.post('a'); link.post('b')")
        main.until("events.length === 3")
        XCTAssertEqual(main.strings("events"), ["threw", "a", "b"])
    }

    func testAnUncaughtThrowIsTheLinksExitOnce() throws {
        for how in ["die", "die-later"] {
            let (harness, main) = try forked()
            defer { withExtendedLifetime(harness) {} }
            main.run("var link = fork(); link.post('\(how)'); link.post('after')")
            main.until("events.includes('exit')")
            settle(main)
            XCTAssertEqual(main.strings("events").filter { $0 == "exit" }.count, 1, how)
            XCTAssertEqual(main.strings("events").first, "started ok", how)
            XCTAssertEqual(main.strings("events").last, "exit", how)
            // The end released the lock: the next link takes the folder.
            main.run("events = []; link = fork()")
            main.until("events.length === 1")
            XCTAssertEqual(main.strings("events"), ["started ok"], how)
        }
    }

    func testARejectedPromiseIsNoExit() throws {
        let (harness, main) = try forked()
        defer { withExtendedLifetime(harness) {} }
        main.run("var link = fork(); link.post('reject'); link.post('a')")
        main.until("events.includes('echo a')")
        XCTAssertFalse(main.bool("events.includes('exit')"))
    }

    func testAScriptThatFailsIsAnExit() throws {
        for script in ["this is not a script", "throw new Error('boom')", "linkHost.port.post('x'); undefinedName()"] {
            let (harness, main) = try forked(script)
            defer { withExtendedLifetime(harness) {} }
            main.run("fork()")
            main.until("events.includes('exit')")
            XCTAssertEqual(main.strings("events").last, "exit", script)
        }
    }

    func testKillGivesNoExitAndEndsBeforeTheNextFork() throws {
        let (harness, main) = try forked()
        defer { withExtendedLifetime(harness) {} }
        main.run("var link = fork()")
        main.until("events.length === 1")
        main.run("events = []; link.post('a'); link.kill(); link.kill(); link.post('b'); var next = fork(); next.post('c')")
        main.until("events.includes('echo c')")
        settle(main)
        XCTAssertEqual(main.strings("events"), ["started ok", "echo c"])
    }

    func testAKillBeforeTheLinkStartedStartsNone() throws {
        let (harness, main) = try forked()
        defer { withExtendedLifetime(harness) {} }
        main.run("fork().kill(); fork()")
        main.until("events.length === 1")
        settle(main)
        XCTAssertEqual(main.strings("events"), ["started ok"])
    }

    func testTwoLinksDoNotShareTheFolder() throws {
        let (harness, main) = try forked()
        defer { withExtendedLifetime(harness) {} }
        main.run("fork(); fork()")
        main.until("events.length === 2")
        XCTAssertEqual(main.strings("events"), ["started ok", "started busy"])
    }

    /// M3 and R9: the end of a context holding a timer, a socket, a watch and a folder.
    func testAnEndedContextIsSilentAndItsFolderIsFree() throws {
        let server = try TlsServer()
        let harness = try Harness()
        let link = harness.context()
        link.run("""
        var keys = linkHost.disk.takeFolder(dir + "/keys");
        linkHost.disk.writeAtomic(dir + "/keys/kept", ascii("before"));
        var hear = (e) => events.push(e);
        var socket = linkHost.dial(
          { host: "127.0.0.1", port: \(server.port), \(server.labels) },
          { opened: () => hear("opened"), received: () => hear("received"), closed: () => hear("closed"), failed: () => hear("failed") }).socket;
        linkHost.onNetworkUp(() => hear("up"), () => {});
        """)
        link.until("events.includes('received')")
        // Armed and ended in one block, so that the timer cannot fire between the two.
        let kept = try XCTUnwrap(harness.shell.sync { [host = link.host] () -> JSContext? in
            let context = host.context
            context?.evaluateScript("events = []; linkHost.timer(10, () => hear('timer'))")
            host.end()
            return context
        })
        link.end() // a second end does nothing
        XCTAssertEqual(harness.paths.watching, 0)
        waitUntil("the server sees the socket close") { server.lines.all.contains("close 1") }
        let after = harness.shell.sync { () -> String in
            kept.evaluateScript("""
            linkHost.timer(0, () => events.push("late timer"));
            linkHost.onNetworkUp(() => events.push("late up"), () => {})();
            linkHost.log("dial-failed");
            linkHost.port.post("late");
            socket.send(ascii("late"), () => events.push("written"));
            socket.close();
            keys.folder.release();
            const d = linkHost.disk, e = linkHost.enclave, p = dir + "/keys/kept";
            JSON.stringify([
              d.takeFolder(dir + "/other"), d.list(dir), d.exists(dir), d.lstat(dir), d.read(p),
              d.writeAtomic(p, ascii("after")), d.createExclusive(dir + "/n", dir + "/t", ascii("x")),
              d.remove(p), d.removeTree(dir + "/keys"), keys.folder.sync(),
              e.available(), e.makeMldsa().is, e.excludeFromBackup(dir).is,
              linkHost.dial({ host: "127.0.0.1", port: 1, exporterLabel: "x", relayExporterLabel: "y" }, {}),
            ]);
            """).toString()
        }
        let ended: [String: Any] = ["is": "failed", "code": "ENDED"]
        let step = { (step: String) -> [String: Any] in ["is": "failed", "step": step, "code": "ENDED"] }
        let expected: [Any] = [["is": "not-opened", "code": "ENDED"], ended, false, ended, step("open"), ended, step("write"), ended, ended, ended, false, "fault", "fault", ["is": "failed"]]
        XCTAssertEqual(try JSONSerialization.jsonObject(with: Data(after.utf8)) as? NSArray, expected as NSArray)
        XCTAssertEqual(try String(contentsOfFile: harness.path("keys/kept"), encoding: .utf8), "before")
        XCTAssertFalse(FileManager.default.fileExists(atPath: harness.path("other")))
        XCTAssertFalse(FileManager.default.fileExists(atPath: harness.path("n")))
        let other = harness.context()
        other.run("var again = linkHost.disk.takeFolder(dir + '/keys'); linkHost.timer(60, () => events.push('sentinel'))")
        XCTAssertEqual(other.string("again.is"), "ok")
        other.until("events.includes('sentinel')")
        XCTAssertEqual(harness.shell.sync { kept.evaluateScript("JSON.stringify(events)").toString() }, "[]")
        XCTAssertEqual(harness.words.all, [])
    }

    /// No callback or host block keeps an ended context alive: a link that is made again and again
    /// leaves nothing behind.
    func testAnEndedContextIsReleased() throws {
        let server = try TlsServer()
        let harness = try Harness(scripts: ShellScripts(main: "", link: ""))
        let link = harness.context()
        link.run("""
        linkHost.port.listen(() => {});
        var keys = linkHost.disk.takeFolder(dir + "/keys");
        linkHost.timer(60000, () => keys);
        linkHost.onNetworkUp(() => keys, () => {});
        var socket = linkHost.dial(
          { host: "127.0.0.1", port: \(server.port), \(server.labels) },
          { opened: () => events.push("opened"), received: () => events.push("received"), closed() {}, failed() {} }).socket;
        """)
        link.until("events.includes('received')")
        link.run("socket.send(ascii('x'), () => socket)")
        weak var context: JSContext? = harness.shell.sync { [host = link.host] in host.context }
        XCTAssertNotNil(context)
        link.end()
        waitUntil("the context is released") { harness.shell.sync { context == nil } }
    }

    /// A timer armed by a context that has ended does not fire.
    func testAnEndCancelsTheTimers() throws {
        let harness = try Harness()
        let link = harness.context()
        let kept = try XCTUnwrap(harness.shell.sync { [host = link.host] () -> JSContext? in
            let context = host.context
            context?.evaluateScript("linkHost.timer(5, () => events.push('a')); linkHost.timer(5, () => events.push('b'))")
            host.end()
            return context
        })
        let other = harness.context()
        other.run("linkHost.timer(40, () => events.push('sentinel'))")
        other.until("events.includes('sentinel')")
        XCTAssertEqual(harness.shell.sync { kept.evaluateScript("events.length").toInt32() }, 0)
    }

    /// One wake fires every timer due before it: a throw of the first is the link's exit, and the
    /// second does not run.
    func testALinkEndedByItsOwnTimerRunsNoOtherDueWithIt() throws {
        // The script holds the thread until both are due, so that either wake may reach it first.
        let (harness, main) = try forked("""
        linkHost.timer(1, () => { throw new Error("boom"); });
        linkHost.timer(1, () => linkHost.port.post("late"));
        for (const until = linkHost.monotonic() + 50; linkHost.monotonic() < until;);
        """)
        defer { withExtendedLifetime(harness) {} }
        main.run("fork()")
        main.until("events.includes('exit')")
        settle(main)
        XCTAssertEqual(main.strings("events"), ["exit"])
    }

    /// The same batch, taken out of the scheduler's hands: the second timer's wake comes first.
    func testABatchStopsWhereItsContextEnds() throws {
        let harness = try Harness()
        let link = harness.context()
        link.run("""
        linkHost.timer(60000, () => { events.push('first'); throw new Error('boom'); });
        linkHost.timer(60000, () => events.push('second'));
        """)
        let events = harness.shell.sync { [host = link.host] () -> String in
            let context = host.context!
            host.onFault = { [unowned host] in host.end() } // as a link's exit does
            host.fireTimers(through: host.nextId() - 1)
            return context.evaluateScript("JSON.stringify(events)").toString()
        }
        XCTAssertEqual(events, #"["first"]"#)
    }

    func testStoppingTheShellEndsItsContexts() throws {
        let harness = try Harness(scripts: ShellScripts(main: "mainHost.forkLink({ message() {}, exit() {} })", link: "linkHost.timer(0, () => {}); linkHost.onNetworkUp(() => {}, () => {})"))
        waitUntil("the link watches") { harness.paths.watching == 1 }
        harness.shell.stop()
        harness.shell.stop()
        harness.shell.returned()
        XCTAssertEqual(harness.paths.watching, 0)
    }

    func testTheMainHostHoldsWhatTheMainHalfNeeds() throws {
        let (harness, main) = try forked()
        XCTAssertEqual(main.value("mainHost.info") as? [String: String], ["data": harness.dir, "set": "dev", "version": "1.2.3", "build": "7", "deviceName": "iPhone"])
        XCTAssertEqual(main.strings("Object.keys(mainHost.disk).sort()"), ["list", "read", "remove", "removeTree", "takeFolder", "writeAtomic"])
        XCTAssertEqual(main.strings("Object.keys(mainHost).sort()"), ["disk", "forkLink", "info", "monotonic", "onLeave", "onNotifications", "onPresent", "onReadable", "onReturn", "onTap", "page", "system", "timer"])
        XCTAssertEqual(main.strings("Object.keys(mainHost.page).sort()"), ["listen", "renew", "send"])
        // With no view joined there is none to renew.
        main.run("mainHost.page.renew()")
        XCTAssertEqual(main.strings("Object.keys(mainHost.system).sort()"), ["askNotifications", "checkedLink", "delivered", "openExternal", "removeDelivered", "scanCode", "writeText"])
        XCTAssertTrue(main.bool("typeof linkHost === 'undefined' && mainHost.monotonic() > 0"))
        main.run("mainHost.disk.writeAtomic(dir + '/prefs.json', ascii('{}'))")
        XCTAssertEqual(main.string("hex(mainHost.disk.read(dir + '/prefs.json').bytes)"), "7b7d")
    }

    func testTheReturnAndTheReadableReachTheMainContext() throws {
        let (harness, main) = try forked()
        main.run("mainHost.onReturn(() => events.push('return')); mainHost.onReadable(() => events.push('readable'))")
        harness.shell.returned()
        harness.shell.readable()
        harness.shell.returned()
        main.until("events.length === 3")
        XCTAssertEqual(main.strings("events"), ["return", "readable", "return"])
    }

    func testTheLeaveReachesTheMainContextAndEndsWhenItSaysSo() throws {
        let (harness, main) = try forked()
        let done = Recorder<String>()
        harness.shell.left { done.append("no listener") }
        waitUntil("nothing to wait for") { done.all == ["no listener"] }
        main.run("var over; mainHost.onLeave((done) => { events.push('leave'); over = done; })")
        harness.shell.left { done.append("saved") }
        main.until("events.length === 1")
        XCTAssertEqual(done.all, ["no listener"], "the context has not said so yet")
        main.run("over()")
        waitUntil("it is done") { done.all == ["no listener", "saved"] }
        main.end()
        harness.shell.left { done.append("ended") }
        waitUntil("an ended context is not waited for") { done.all.last == "ended" }
    }

    func testTheMainHostSaysAPhoneThatCanScan() throws {
        let harness = try Harness(scans: true)
        let main = harness.context(.main)
        XCTAssertTrue(main.bool("mainHost.info.scans === true"))
    }

    /// Outside the link's closed list, so not among its words.
    func testAThrowInTheMainContextIsLoggedApartAndItGoesOn() throws {
        let (harness, main) = try forked()
        main.run("mainHost.timer(0, () => { throw new Error('a message'); }); mainHost.timer(5, () => events.push('on'))")
        main.until("events.includes('on')")
        XCTAssertEqual(harness.mainFaults.all.count, 1)
        XCTAssertEqual(harness.words.all, [])
    }

    func testTheAppsLife() {
        var life = AppLife()
        XCTAssertEqual([.active, .inactive, .active].map { life.entered($0) }, [false, false, false])
        XCTAssertEqual([.inactive, .background, .inactive, .active].map { life.entered($0) }, [false, false, false, true])
        XCTAssertEqual([.active, .background, .background, .active, .active].map { life.entered($0) }, [false, false, false, true, false])
    }
}

/// What the app gives the main context of the phone's name (`ownName`, 1 to 256 units).
final class AppInfoTests: XCTestCase {
    func testTheDeviceNameKeepsToTheWiresLimits() {
        XCTAssertEqual(AppInfo.name(""), "iPhone")
        XCTAssertEqual(AppInfo.name("Alice's iPhone"), "Alice's iPhone")
        XCTAssertEqual(AppInfo.name(String(repeating: "a", count: 256)).utf16.count, 256)
        XCTAssertEqual(AppInfo.name(String(repeating: "a", count: 255) + "😀").utf16.count, 255, "a character is not cut")
    }
}
