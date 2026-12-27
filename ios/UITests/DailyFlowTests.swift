import XCTest

/// The daily flow of the built app in a simulator (iPhone app design, section 8): pair, read, write,
/// answer a request, stop, go to the background and back, then add a second person and remove them. The relay, the bot and the other device are
/// on the Mac (`test/support/phone-e2e.ts`, which runs this test). The pages' web view is in Lockdown
/// Mode and is read through accessibility alone, by the labels the pages give.
final class DailyFlowTests: XCTestCase {
    /// What one wait may take on a slow runner, where one query of the screen has taken 30 s (GitHub's runner,
    /// 2026-12-26) and a wait makes several.
    private static let patience: TimeInterval = 180

    @MainActor
    func testPairReadWriteAnswerStopAndReturn() async throws {
        continueAfterFailure = false
        let harness = try Harness()
        let join = try await harness.ask("join")
        let app = XCUIApplication()
        app.launch()
        let web = app.webViews.firstMatch

        // Pair: the three values typed, the other device adds the phone.
        press(web.buttons["I already use Pardner on another device"])
        for (label, key) in [("Relay address", "address"), ("Relay public key", "relayKey"), ("Person id", "person")] {
            fill(web.textFields[label], with: try XCTUnwrap(join[key]))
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

        // A new thread with a prompt to the bot, which asks to run a command. The composer keeps its caret after Send,
        // and a tap on a focused field opens the system's edit menu: the button is pressed with no tap on the field.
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

        // A second person of the app (persons design, P7 and P8): added, left for the first one and removed, with no relay
        // of their own. Each switch loads a new web view.
        press(web.buttons["Back"])
        // The picture opens a dialog, which the tree holds as no `Button` (iOS 26.0).
        let persons = web.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "Persons")).firstMatch
        press(persons)
        press(web.buttons["Add person…"])
        // Their pairing screen, and at its top the way back.
        need(web.buttons["I already use Pardner on another device"])
        press(persons)
        // The name the harness gave the first person.
        press(web.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Alice")).firstMatch)
        need(web.buttons[channel])
        press(persons)
        press(web.buttons["Actions for Person 2"])
        press(web.buttons["Remove from this iPhone…"])
        press(web.buttons["Remove"])
        press(persons)
        need(web.buttons["Add person…"])
        gone(web.buttons["Actions for Person 2"])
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

    /// Taps `element` once it is there, on and drawn: a button is drawn off before it is ready. Not `hittable`:
    /// `tap` brings an element the keyboard covers into view.
    @MainActor
    private func press(_ element: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        need(element, file: file, line: line)
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate(format: "enabled == true"), object: element)
        XCTAssertEqual(XCTWaiter.wait(for: [ready], timeout: Self.patience), .completed, "not to be pressed: \(element)", file: file, line: line)
        needDrawn(element, file: file, line: line)
        element.tap()
        stopAtAFailure(file: file, line: line)
    }

    /// Waits until the screen, where `element` is, shows more than one colour. The tree XCTest reads holds a web page
    /// before the web view has drawn it, and a tap on a focused field closed the keyboard then (GitHub's runner,
    /// 2026-12-26).
    @MainActor
    private func needDrawn(_ element: XCUIElement, file: StaticString, line: UInt) {
        let drawn = XCTNSPredicateExpectation(predicate: NSPredicate { element, _ in
            MainActor.assumeIsolated {
                guard let image = (element as? XCUIElement)?.screenshot().image.cgImage else { return false }
                return !Self.isOneColour(image)
            }
        }, object: element)
        XCTAssertEqual(XCTWaiter.wait(for: [drawn], timeout: Self.patience), .completed, "not drawn: \(element)", file: file, line: line)
    }

    /// Whether every pixel of `image` is the same, as where a web view has drawn nothing yet.
    private static func isOneColour(_ image: CGImage) -> Bool {
        var pixels = [UInt32](repeating: 0, count: image.width * image.height)
        pixels.withUnsafeMutableBytes { buffer in
            let context = CGContext(data: buffer.baseAddress, width: image.width, height: image.height, bitsPerComponent: 8, bytesPerRow: image.width * 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
            context?.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
        }
        return pixels.allSatisfy { $0 == pixels.first }
    }

    /// Ends a test that went on with a failure on record. An accessibility call that timed out in a tap is recorded
    /// without ending the test, whatever `continueAfterFailure` says (GitHub's runner, 2026-12-25), and the steps after
    /// it wait in vain.
    @MainActor
    private func stopAtAFailure(file: StaticString, line: UInt) {
        XCTAssertEqual(testRun?.totalFailureCount, 0, "the failure above did not end the test", file: file, line: line)
    }

    /// Types `text` in the composer's field and waits until the field holds it whole, so that `Send` sends all of it.
    @MainActor
    private func write(_ text: String, in web: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        fill(web.textViews.firstMatch, with: text, file: file, line: line)
    }

    /// Taps `field`, types `text` at its caret and waits until the field holds it whole. Typed, with no paste: the
    /// system's edit menu takes a long press, which a slow simulator may not answer, and no code of the app is on
    /// this path.
    @MainActor
    private func fill(_ field: XCUIElement, with text: String, file: StaticString = #filePath, line: UInt = #line) {
        press(field, file: file, line: line)
        field.typeText(text)
        stopAtAFailure(file: file, line: line)
        let filled = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", text), object: field)
        XCTAssertEqual(XCTWaiter.wait(for: [filled], timeout: Self.patience), .completed, "not typed into \(field): it holds \(String(reflecting: field.value)), not \(String(reflecting: text))", file: file, line: line)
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
