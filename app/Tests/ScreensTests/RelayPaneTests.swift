// The Relay pane of Settings (connection notices design 4.3, D2, D4): its place among the panes, the edit of the address and what ends it, and the pane drawn
// for each light. Over fixed states; no controller runs.
import AppKit
import DesignSystem
import Foundation
@testable import Relay
@testable import Screens
import SwiftUI
import XCTest

@MainActor
final class RelayPaneTests: XCTestCase {
    /// What the pane's Save asked the controller for, and what it answers.
    private final class Asked: @unchecked Sendable {
        var texts: [String] = []
        var answer: Result<Void, Error> = .success(())
        var hold: Task<Void, Never>?
    }

    private func model(_ asked: Asked) -> RelayPaneModel {
        let model = RelayPaneModel(controller: nil)
        model.change = { text in
            asked.texts.append(text)
            await asked.hold?.value
            try asked.answer.get()
        }
        return model
    }

    // MARK: the pane's place

    func testOpeningRelayOpensNoDevicesModel() {
        let settings = SettingsModel(devices: DevicesModel())
        settings.present = {}
        settings.open(.relay)
        XCTAssertEqual(settings.pane, .relay)
        XCTAssertFalse(settings.devices.isOpen, "the pane lists no device")
    }

    // MARK: the edit

    func testChangeOpensTheFieldOnTheAddressInUse() {
        let model = model(Asked())
        XCTAssertFalse(model.editing)
        model.edit(current: "relay.example:8443")
        XCTAssertTrue(model.editing)
        XCTAssertEqual(model.text, "relay.example:8443")
        model.cancel()
        XCTAssertFalse(model.editing)
        XCTAssertEqual(model.text, "")
    }

    func testSaveAsksTheControllerForWhatWasTypedAndClosesTheEdit() async {
        let asked = Asked()
        let model = model(asked)
        model.edit(current: "relay.example:8443")
        model.text = " relay2.example:9443 "
        await model.save()
        XCTAssertEqual(asked.texts, [" relay2.example:9443 "], "the rule that reads it is the controller's: the text goes as typed")
        XCTAssertFalse(model.editing)
        XCTAssertNil(model.problem)
        XCTAssertFalse(model.saving)
    }

    func testAnAddressThatDoesNotReadStaysInTheFieldWithPairingsWords() async {
        let asked = Asked()
        asked.answer = .failure(PairingInputError.address)
        let model = model(asked)
        model.edit(current: "relay.example:8443")
        model.text = "https://relay.example"
        await model.save()
        XCTAssertTrue(model.editing, "the person corrects it")
        XCTAssertEqual(model.text, "https://relay.example")
        XCTAssertEqual(model.problem, "Enter host:port, with a port from 1 to 65535. No scheme, no path.")
        XCTAssertFalse(model.saving)
        model.text = "relay2.example:9443"
        asked.answer = .success(())
        await model.save()
        XCTAssertFalse(model.editing)
        XCTAssertNil(model.problem, "a good address clears the sentence")
    }

    func testAMacThatIsNoLongerPairedSaysSo() async {
        let asked = Asked()
        asked.answer = .failure(PairingInputError.notReady)
        let model = model(asked)
        model.edit(current: "relay.example:8443")
        await model.save()
        XCTAssertEqual(model.problem, "Pardner cannot change the address now.")
    }

    func testASecondSaveWhileOneRunsAsksNothing() async {
        let asked = Asked()
        let release = AsyncStream<Void>.makeStream()
        asked.hold = Task { for await _ in release.stream { return } }
        let model = model(asked)
        model.edit(current: "relay.example:8443")
        model.text = "relay2.example:9443"
        let first = Task { await model.save() }
        while !model.saving { await Task.yield() }
        await model.save()
        XCTAssertEqual(asked.texts.count, 1, "one change at a time")
        release.continuation.yield()
        await first.value
        XCTAssertFalse(model.editing)
    }

    func testSaveOutsideAnEditAsksNothing() async {
        let asked = Asked()
        await model(asked).save()
        XCTAssertTrue(asked.texts.isEmpty)
    }

    // MARK: what ends the edit

    func testTheEditGoesWithTheWindowTheResetAndAChangeOfPane() {
        let settings = SettingsModel(devices: DevicesModel())
        settings.present = {}
        for end in [{ settings.close() }, { settings.reset() }, { settings.open(.general) }] {
            settings.open(.relay)
            settings.relay.edit(current: "relay.example:8443")
            settings.relay.text = "typed"
            end()
            XCTAssertFalse(settings.relay.editing)
            XCTAssertEqual(settings.relay.text, "")
        }
        settings.open(.relay)
        settings.relay.edit(current: "relay.example:8443")
        settings.open(.relay)
        XCTAssertTrue(settings.relay.editing, "opening the pane it is on changes nothing")
    }

    func testAnAnswerAfterTheWindowClosedTouchesNothing() async {
        let asked = Asked()
        let release = AsyncStream<Void>.makeStream()
        asked.hold = Task { for await _ in release.stream { return } }
        asked.answer = .failure(PairingInputError.address)
        let model = model(asked)
        model.edit(current: "relay.example:8443")
        let save = Task { await model.save() }
        while !model.saving { await Task.yield() }
        model.clear() // the window closed
        model.edit(current: "relay3.example:7443") // and opened on another edit
        release.continuation.yield()
        await save.value
        XCTAssertNil(model.problem, "the old answer is not this edit's")
        XCTAssertTrue(model.editing)
        XCTAssertEqual(model.text, "relay3.example:7443")
    }

    // MARK: the pane drawn

    /// The pane as it draws offscreen, 760 by 560 points.
    private func picture(_ link: LinkModel?, edit: Bool = false) throws -> Data {
        _ = NSApplication.shared
        _ = PardnerFonts.register()
        let settings = SettingsModel(devices: DevicesModel(state: DevicesState()))
        settings.present = {}
        settings.open(.relay)
        if edit { settings.relay.edit(current: "relay.example:8443") }
        let view = NSHostingView(rootView: SettingsPanel(model: settings).environment(\.link, link))
        view.appearance = NSAppearance(named: .aqua)
        view.frame = NSRect(x: 0, y: 0, width: 760, height: 560)
        view.layoutSubtreeIfNeeded()
        let rep = try XCTUnwrap(view.bitmapImageRepForCachingDisplay(in: view.bounds))
        view.cacheDisplay(in: view.bounds, to: rep)
        return try XCTUnwrap(rep.representation(using: .png, properties: [:]))
    }

    func testThePaneDrawsTheStateTheAddressAndTheEdit() throws {
        let relay = PairingRelay(host: "relay.example", port: 8443, key: Data(repeating: 4, count: 65))
        let connected = try picture(LinkModel(light: .connected, relay: relay))
        let unreached = try picture(LinkModel(light: .unreached, reachable: false, relay: relay))
        let other = try picture(LinkModel(light: .otherKey, reachable: false, relay: relay))
        let reconnecting = try picture(LinkModel(light: .reconnecting, relay: relay))
        let elsewhere = try picture(LinkModel(light: .connected, relay: PairingRelay(host: "relay2.example", port: 9443, key: relay.key)))
        XCTAssertEqual(Set([connected, unreached, other, reconnecting, elsewhere]).count, 5, "the light's word, and Pair again beside the other key, and the address")
        XCTAssertNotEqual(connected, try picture(LinkModel(light: .connected, relay: relay), edit: true), "the field and its buttons")
        XCTAssertNotEqual(connected, try picture(nil), "no pairing: no address, no state")
    }

    /// Esc in the address field ends the edit and goes no further: the Settings window stays. `onExitCommand` runs when `cancelOperation:` reaches it up the
    /// responder chain, so the key is sent through the window, with the field focused as `onAppear` asks.
    func testEscapeInTheAddressFieldCancelsTheEdit() throws {
        _ = NSApplication.shared
        _ = PardnerFonts.register()
        let model = RelayPaneModel(controller: nil)
        model.edit(current: "relay.example:8443")
        let link = LinkModel(light: .connected, relay: PairingRelay(host: "relay.example", port: 8443, key: Data(repeating: 4, count: 65)))
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 760, height: 560), styleMask: [.titled], backing: .buffered, defer: false)
        window.contentView = NSHostingView(rootView: RelayPane(model: model).environment(\.link, link))
        window.isReleasedWhenClosed = false
        window.makeKeyAndOrderFront(nil)
        defer { window.orderOut(nil) }
        let end = Date().addingTimeInterval(5)
        while !(window.firstResponder is NSTextView), Date() < end { RunLoop.main.run(until: Date().addingTimeInterval(0.01)) }
        XCTAssertTrue(window.firstResponder is NSTextView, "the field has the focus")
        for type in [NSEvent.EventType.keyDown, .keyUp] {
            let event = try XCTUnwrap(NSEvent.keyEvent(with: type, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
                                                       context: nil, characters: "\u{1b}", charactersIgnoringModifiers: "\u{1b}", isARepeat: false, keyCode: 53))
            window.sendEvent(event)
        }
        let done = Date().addingTimeInterval(5)
        while model.editing, Date() < done { RunLoop.main.run(until: Date().addingTimeInterval(0.01)) }
        XCTAssertFalse(model.editing, "Esc cancels the edit")
        XCTAssertTrue(window.isVisible, "and does not close the window")
    }

    func testPairAgainShowsOnlyWhileAnotherKeyAnsweredAndNoDialReachedTheRelay() throws {
        let relay = PairingRelay(host: "relay.example", port: 8443, key: Data(repeating: 4, count: 65))
        let asks = try picture(LinkModel(light: .otherKey, reachable: false, relay: relay))
        let reached = try picture(LinkModel(light: .otherKey, reachable: true, relay: relay))
        XCTAssertNotEqual(asks, reached, "same word, and the button is there only for the guard the controller holds")
    }
}
