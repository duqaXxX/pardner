import Network
import XCTest

/// `linkHost.dial` (interface 3.4) against a TLS server with a certificate as the relay makes one, on loopback.
final class DialTests: XCTestCase {
    private var server: TlsServer!
    private var harness: Harness!
    private var link: TestContext!

    override func setUpWithError() throws {
        server = try TlsServer()
        harness = try Harness()
        link = harness.context()
        link.run("""
        var socket;
        var dial = (port = \(server.port), tag = "") => linkHost.dial(
          { host: "127.0.0.1", port, \(server.labels) },
          {
            opened: (b, r) => events.push(tag + "opened " + hex(b) + hex(r)),
            received: (b) => events.push(tag + "received " + hex(b)),
            closed: () => events.push(tag + "closed"),
            failed: () => events.push(tag + "failed"),
          });
        var received = () => events.filter((e) => e.startsWith("received ")).map((e) => e.slice(9)).join("");
        """)
    }

    override func tearDown() {
        link = nil
        harness = nil
        server = nil
    }

    func testTheTwoBindingsAreTheExportersOfTheOtherEnd() throws {
        link.run("socket = dial().socket")
        link.until("received().length >= 128")
        let events = link.strings("events")
        XCTAssertTrue(events[0].hasPrefix("opened "))
        XCTAssertEqual(String(events[0].dropFirst(7)), String(link.string("received()").prefix(128)))
        XCTAssertEqual(events[0].count, 7 + 128)
    }

    func testSendKeepsOrderAndReportsEachWrite() throws {
        link.run("socket = dial().socket")
        link.until("events.length >= 2")
        link.run("""
        events = [];
        var big = new Uint8Array(1 << 20).map((_, i) => i % 251);
        var whole = ascii("xxfirstxx");
        socket.send(whole.subarray(2, 7), () => events.push("written first"));
        whole.fill(0);
        socket.send(big, () => events.push("written big"));
        socket.send(ascii("last"));
        socket.send(new Uint8Array(0), () => events.push("written empty"));
        events.push("queued");
        """)
        link.until("received().length === 2 * (5 + big.length + 4)")
        link.until("events.filter((e) => e.startsWith('written')).length === 3")
        XCTAssertEqual(link.strings("events.filter((e) => !e.startsWith('received'))"), ["queued", "written first", "written big", "written empty"])
        XCTAssertTrue(link.bool("received() === hex(ascii('first')) + hex(big) + hex(ascii('last'))"))
    }

    /// Each dial has a handshake of its own, so bindings of its own. No certificate is checked here:
    /// the link sends nothing until the relay's `hello` proves its key (keys design 6).
    func testNoSessionIsResumed() throws {
        link.run("socket = dial().socket")
        link.until("received().length >= 128")
        let first = link.strings("events")[0]
        link.run("socket.close(); events = []")
        link.until("events.includes('closed')")
        link.run("events = []; socket = dial().socket")
        link.until("received().length >= 128")
        XCTAssertNotEqual(link.strings("events")[0], first)
        link.run("socket.send(ascii('seventh'), () => {})")
        waitUntil("the server has the bytes") { server.lines.all.contains { $0.hasPrefix("data ") && $0.hasSuffix(" 7") } }
        XCTAssertFalse(server.lines.all.contains { $0.hasPrefix("resumed ") })
    }

    func testARelayWithoutTls13IsNotSpokenTo() throws {
        let old = try TlsServer(version: "TLSv1.2")
        link.run("dial(\(old.port))")
        link.until("events.includes('closed')")
        XCTAssertEqual(link.strings("events"), ["closed"])
        XCTAssertFalse(old.lines.all.contains { $0.hasPrefix("connection ") })
    }

    func testCloseBeforeOpenedGivesOneClosedAlone() throws {
        link.run("socket = dial().socket; socket.close(); socket.close(); events.push('returned'); socket.send(ascii('x'), () => events.push('written'))")
        link.until("events.includes('closed')")
        link.run("linkHost.timer(100, () => events.push('sentinel'))")
        link.until("events.includes('sentinel')")
        XCTAssertEqual(link.strings("events"), ["returned", "closed", "sentinel"])
    }

    /// R7: what was queued behind the `close` is dropped, `written` included.
    func testCloseSilencesWhatWasQueued() throws {
        link.run("socket = dial().socket")
        link.until("received().length >= 128")
        link.run("events = []")
        let gate = DispatchSemaphore(value: 0)
        harness.shell.submit { [host = link.host] in host.context?.evaluateScript("socket.send(ascii('echo'), () => events.push('written'))") }
        harness.shell.submit { gate.wait() }
        harness.shell.submit { [host = link.host] in host.context?.evaluateScript("socket.close()") }
        waitUntil("the server has the bytes") { server.lines.all.contains("data 1 4") }
        Thread.sleep(forTimeInterval: 0.3) // the echo comes back and is queued, with the write's report
        gate.signal()
        link.until("events.includes('closed')")
        link.run("linkHost.timer(100, () => events.push('sentinel'))")
        link.until("events.includes('sentinel')")
        XCTAssertEqual(link.strings("events"), ["closed", "sentinel"])
    }

    func testTheOtherEndClosingGivesOneClosed() throws {
        link.run("socket = dial().socket")
        link.until("received().length >= 128")
        link.run("events = []; socket.send(ascii('end-me'))")
        link.until("events.includes('closed')")
        link.run("socket.close(); linkHost.timer(100, () => events.push('sentinel'))")
        link.until("events.includes('sentinel')")
        XCTAssertEqual(link.strings("events"), ["closed", "sentinel"])
    }

    func testNothingListeningGivesClosedAlone() throws {
        let port = server.port
        server.stop()
        link.run("dial(\(port))")
        link.until("events.includes('closed')")
        link.run("linkHost.timer(100, () => events.push('sentinel'))")
        link.until("events.includes('sentinel')")
        XCTAssertEqual(link.strings("events"), ["closed", "sentinel"])
    }

    func testAnEndpointNoSocketCanBeMadeOfFails() throws {
        for port in ["0", "65536", "1.5", "NaN"] {
            XCTAssertEqual(link.string("dial(\(port)).is"), "failed", port)
        }
        XCTAssertEqual(link.string("linkHost.dial({ host: '', port: 1, exporterLabel: 'x', relayExporterLabel: 'y' }, {}).is"), "failed")
        XCTAssertEqual(link.string("thrown(() => linkHost.dial({ host: 'h', port: '1', exporterLabel: 'x', relayExporterLabel: 'y' }, {}))"), "Error")
        XCTAssertEqual(link.string("thrown(() => linkHost.dial({ host: 'h', port: 1, exporterLabel: 'x' }, {}))"), "Error")
    }

    func testTheConnectionOptions() throws {
        let parameters = RelaySocketOptions.parameters(queue: .global())
        let tcp = try XCTUnwrap(parameters.defaultProtocolStack.transportProtocol as? NWProtocolTCP.Options)
        XCTAssertTrue(tcp.enableKeepalive)
        XCTAssertEqual(tcp.keepaliveIdle, 30)
        XCTAssertEqual(tcp.keepaliveInterval, 1)
        XCTAssertEqual(tcp.keepaliveCount, 10)
        XCTAssertTrue(parameters.preferNoProxies)
    }
}

/// `test-support/tls-server.mjs`, running until the test ends.
final class TlsServer: @unchecked Sendable {
    let lines = Recorder<String>()
    private(set) var port = 0
    /// The two labels as `linkHost.dial` takes them.
    private(set) var labels = ""
    private let process = Process()
    private let input = Pipe()

    init(version: String = "TLSv1.3") throws {
        let output = Pipe()
        process.executableURL = URL(fileURLWithPath: try Repository.node())
        process.arguments = [Repository.support + "/tls-server.mjs", Repository.root, version]
        process.standardInput = input
        process.standardOutput = output
        let lines = lines
        output.fileHandleForReading.readabilityHandler = { handle in
            for line in String(decoding: handle.availableData, as: UTF8.self).split(separator: "\n") {
                lines.append(String(line))
            }
        }
        try process.run()
        waitUntil("the TLS server") { lines.all.contains { $0.hasPrefix("ready ") } }
        let ready = try XCTUnwrap(lines.all.first { $0.hasPrefix("ready ") }).split(separator: " ", maxSplits: 2).map(String.init)
        port = try XCTUnwrap(Int(ready[1]))
        labels = ready[2]
    }

    func stop() {
        guard process.isRunning else { return }
        process.terminate()
        process.waitUntilExit()
    }

    deinit { stop() }
}
