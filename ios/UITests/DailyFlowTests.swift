import XCTest

/// The daily flow of the built app in a simulator (iPhone app design, section 8): pair, read, write,
/// answer a request, stop, go to the background and back. The relay, the bot and the other device are
/// on the Mac (`test/support/phone-e2e.ts`, which runs this test). The pages' web view is in Lockdown
/// Mode and is read through accessibility alone, by the labels the pages give.
final class DailyFlowTests: XCTestCase {
    /// What an effect that crosses the relay may take on a slow runner.
    private static let patience: TimeInterval = 60

    @MainActor
    func testPairReadWriteAnswerStopAndReturn() async throws {
        continueAfterFailure = false
        let harness = try Harness()
        let join = try await harness.ask("join")
        let app = XCUIApplication()
        app.launch()
        let web = app.webViews.firstMatch

        // Pair: the three values pasted, the other device adds the phone.
        press(web.buttons["I already use Pardner on another device"])
        for (label, key) in [("Relay address", "address"), ("Relay public key", "relayKey"), ("Person id", "person")] {
            paste(try XCTUnwrap(join[key]), into: web.textFields[label], of: app)
        }
        press(web.buttons["Join with these values"])
        let pairing = web.textViews["Pairing string"]
        need(pairing)
        let shown = try await harness.ask("inspect", ["pairingString": XCTUnwrap(pairing.value as? String)])
        XCTAssertEqual(shown["name"], "iPhone")
        need(web.staticTexts[try XCTUnwrap(shown["shortForm"])], "the other device's short form")
        _ = try await harness.ask("add")

        // Read: what the Mac wrote before the phone joined, and what it writes while the phone looks.
        let channel = try XCTUnwrap(join["channel"])
        press(web.buttons[channel])
        need(web.staticTexts["hello from the Mac"])
        _ = try await harness.ask("say", ["text": "a second one from the Mac"])
        need(web.staticTexts["a second one from the Mac"])

        // Write: a text in the channel, read by the Mac.
        write("hello from the phone", in: web)
        press(web.buttons["Send"])
        need(web.staticTexts["hello from the phone"].firstMatch)
        _ = try await harness.ask("heard", ["text": "hello from the phone"])

        // A new thread with a prompt to the bot, which asks to run a command.
        press(web.textViews.firstMatch)
        press(web.buttons["Mention a bot"])
        // The channel's one bot: its name is the account's on the machine that runs it.
        press(web.otherElements["Bots"].otherElements.firstMatch)
        write("list the files", in: web)
        press(web.buttons["Send"])
        // The sheet of the thread's start, over the message.
        need(web.buttons["Cancel"])
        press(web.buttons["Send"])

        // Answer: the card's `Allow` lets the turn go on.
        let allow = web.buttons["Allow"]
        press(allow)
        need(web.staticTexts["I listed the folder."].firstMatch)
        gone(allow)

        // The thread's actions: a status picked on the phone is taken and said under the title.
        press(web.buttons["Thread actions"])
        press(web.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "To verify")).firstMatch)
        need(web.staticTexts["To verify"].firstMatch)
        gone(web.staticTexts["Not saved."])

        // Stop: the next turn waits until it is stopped.
        write("now wait", in: web)
        press(web.buttons["Send"])
        _ = try await harness.ask("held", ["held": "1"])
        let stop = web.buttons["Stop the session"]
        press(stop)
        _ = try await harness.ask("held", ["held": "0"])
        gone(stop)

        // Background and back: the Mac writes while the app is away, which then shows it where it was. Whether
        // iOS suspends the app too is its own: the simulator kept it running under the test (iOS 26.0).
        press(web.buttons["Back"])
        need(web.staticTexts["hello from the phone"].firstMatch)
        XCUIDevice.shared.press(.home)
        XCTAssertTrue(app.wait(for: .runningBackground, timeout: Self.patience), "not in the background")
        _ = try await harness.ask("say", ["text": "while you were away"])
        app.activate()
        need(web.staticTexts["while you were away"])
        need(web.staticTexts["hello from the phone"].firstMatch)
        write("back on the phone", in: web)
        press(web.buttons["Send"])
        _ = try await harness.ask("heard", ["text": "back on the phone"])
        // The harness fails a run whose test did not come here.
        _ = try await harness.ask("done")
    }

    @MainActor
    private func need(_ element: XCUIElement, _ what: String? = nil, file: StaticString = #filePath, line: UInt = #line) {
        // With what the app shows, which a hosted runner keeps no picture of: the data is the test's own, but the bot's
        // name, which is the machine's host name.
        XCTAssertTrue(element.waitForExistence(timeout: Self.patience), "not there: \(what ?? element.description)\n\(XCUIApplication().debugDescription)", file: file, line: line)
    }

    @MainActor
    private func gone(_ element: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(element.waitForNonExistence(timeout: Self.patience), "still there: \(element)", file: file, line: line)
    }

    /// Taps `element` once it is there and on: a button is drawn off before it is ready. Not `hittable`:
    /// `tap` brings an element the keyboard covers into view.
    @MainActor
    private func press(_ element: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        need(element, file: file, line: line)
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate(format: "enabled == true"), object: element)
        XCTAssertEqual(XCTWaiter.wait(for: [ready], timeout: Self.patience), .completed, "not to be pressed: \(element)", file: file, line: line)
        element.tap()
    }

    /// Types `text` in the composer's field.
    @MainActor
    private func write(_ text: String, in web: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        let field = web.textViews.firstMatch
        press(field, file: file, line: line)
        field.typeText(text)
    }

    /// Pastes `text` into `field` with the system's edit menu. The pasteboard is the simulator's, which
    /// the run makes and deletes.
    @MainActor
    private func paste(_ text: String, into field: XCUIElement, of app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        UIPasteboard.general.string = text
        press(field, file: file, line: line)
        let item = app.menuItems["Paste"]
        // A press on a field with the keyboard can close the menu as well as open it.
        for _ in 0..<5 where !item.exists {
            field.press(forDuration: 1.2)
            _ = item.waitForExistence(timeout: 3)
        }
        press(item, file: file, line: line)
        let filled = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", text), object: field)
        XCTAssertEqual(XCTWaiter.wait(for: [filled], timeout: Self.patience), .completed, "not pasted into \(field)", file: file, line: line)
    }
}

/// The process on the Mac that holds the world of the test, asked for what happens off the phone. The
/// simulator shares the Mac's loopback.
private struct Harness {
    private let base: URL

    init() throws {
        let url = ProcessInfo.processInfo.environment["PARDNER_E2E"].flatMap { URL(string: $0) }
        base = try XCTUnwrap(url, "no PARDNER_E2E: run this test with test/support/phone-e2e.ts")
    }

    /// Posts `body` to the command `name`; the answer's strings. The answer comes once the command is done.
    func ask(_ name: String, _ body: [String: String] = [:]) async throws -> [String: String] {
        var request = URLRequest(url: base.appending(path: name))
        request.httpMethod = "POST"
        // Over the harness's own limit of a wait, so that its words reach the test.
        request.timeoutInterval = 90
        request.httpBody = try JSONSerialization.data(withJSONObject: body)
        let (data, response) = try await URLSession.shared.data(for: request)
        let answer = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: String])
        XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200, "\(name): \(answer)")
        return answer
    }
}
