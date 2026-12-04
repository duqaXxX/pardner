// The sidebar's connection light (connection lights design 2.2): the model follows the controller's `lights` stream, and the dot says each state
// in words and in the sidebar's own colours. The controller's rules for each state are PairingControllerTests'.
import AppKit
import Conversation
import DesignSystem
@testable import Relay
@testable import Screens
import SwiftUI
import XCTest

@MainActor
final class LinkModelTests: XCTestCase {
    private func until(timeout: Double = 5, _ condition: () -> Bool) async -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while !condition(), Date() < deadline { try? await Task.sleep(for: .milliseconds(10)) }
        return condition()
    }

    func testAFixedModelHoldsItsLightAndStartsNothing() async {
        let model = LinkModel(light: .connected)
        XCTAssertEqual(model.light, .connected)
        model.start()
        try? await Task.sleep(for: .milliseconds(50))
        XCTAssertEqual(model.light, .connected)
        XCTAssertEqual(LinkModel().light, .reconnecting, "the light of a connection that has not been heard from")
    }

    func testTheModelReadsTheControllersLightAtStartAndFollowsItsStream() async {
        let (changes, out) = AsyncStream.makeStream(of: LinkLight.self, bufferingPolicy: .bufferingNewest(1))
        let model = LinkModel(current: { .connected }, changes: changes)
        XCTAssertEqual(model.light, .reconnecting, "nothing is read before start()")
        model.start()
        var reachedFirst = await until { model.light == .connected }
        XCTAssertTrue(reachedFirst, "the first value is read at once: the stream yields changes only")
        for next in [LinkLight.reconnecting, .unreached, .ended] {
            out.yield(next)
            reachedFirst = await until { model.light == next }
            XCTAssertTrue(reachedFirst, "\(next)")
        }
        out.finish()
    }

    func testAStartedModelIsNotStartedTwice() async {
        let (changes, out) = AsyncStream.makeStream(of: LinkLight.self, bufferingPolicy: .bufferingNewest(1))
        let reads = Counter()
        let model = LinkModel(current: { reads.add(); return .connected }, changes: changes)
        model.start()
        model.start()
        _ = await until { model.light == .connected }
        XCTAssertEqual(reads.count, 1)
        out.finish()
    }

    func testTheWatchingTaskEndsWhenTheModelIsGone() async {
        let ended = Flag()
        // Nothing but the model's task holds the stream, so its end releases the stream and the stream reports it.
        func make(_ model: inout LinkModel?) -> AsyncStream<LinkLight>.Continuation {
            let (changes, out) = AsyncStream.makeStream(of: LinkLight.self, bufferingPolicy: .bufferingNewest(1))
            out.onTermination = { _ in ended.raise() }
            model = LinkModel(current: { .connected }, changes: changes)
            return out
        }
        var model: LinkModel?
        let out = make(&model)
        weak var weakModel = model
        model?.start()
        let read = await until { model?.light == .connected }
        XCTAssertTrue(read)
        model = nil
        XCTAssertNil(weakModel, "the task does not keep the model alive")
        out.yield(.unreached)
        let stopped = await until { ended.raised }
        XCTAssertTrue(stopped, "the loop ended at the next light, with nobody to give it to")
    }

    func testTheDotSaysEachStateInWordsTheSameForTheTwoRedStates() {
        XCTAssertEqual(LinkDot.word(.connected), "Connected")
        XCTAssertEqual(LinkDot.word(.reconnecting), "Reconnecting…")
        XCTAssertEqual(LinkDot.word(.unreached), "Not connected")
        XCTAssertEqual(LinkDot.word(.ended), "Not connected")
    }

    // MARK: another relay's key (#309)

    func testTheDotSaysOtherRelayKeyInTheRedOfTheOtherRedStates() {
        XCTAssertEqual(LinkDot.word(.otherKey), "Other relay key")
        for appearance in [NSAppearance.Name.aqua, .darkAqua] {
            XCTAssertEqual(resolved(LinkDot.colour(.otherKey), appearance), resolved(PardnerColor.sideLightOff, appearance))
        }
    }

    func testPairAgainIsAskedOnlyWhileAnotherKeyAnswersAndNothingReachedTheRelay() {
        XCTAssertTrue(LinkModel(light: .otherKey, reachable: false).asksPairAgain)
        XCTAssertFalse(LinkModel(light: .otherKey, reachable: true).asksPairAgain, "the pinned key answered: the controller would refuse, so no button")
        for light in [LinkLight.connected, .reconnecting, .unreached, .ended] {
            XCTAssertFalse(LinkModel(light: light, reachable: false).asksPairAgain, "\(light)")
        }
    }

    func testTheModelFollowsTheRelayStateAndKeepsTheRelayAfterAnErase() async {
        let (changes, out) = AsyncStream.makeStream(of: LinkLight.self, bufferingPolicy: .bufferingNewest(1))
        let (states, stateOut) = AsyncStream.makeStream(of: RelayState.self, bufferingPolicy: .bufferingNewest(1))
        let carol = PairingRelay(host: "carol.example", port: 8443, key: Data(repeating: 4, count: 65))
        let model = LinkModel(current: { .connected }, changes: changes, relayNow: { RelayState(reachable: true, relay: carol) }, relayStates: states)
        XCTAssertTrue(model.reachable)
        XCTAssertNil(model.relay, "nothing is read before start()")
        model.start()
        var read = await until { model.relay == carol }
        XCTAssertTrue(read, "the first value is read at once")
        stateOut.yield(RelayState(reachable: false, relay: carol))
        read = await until { !model.reachable }
        XCTAssertTrue(read)
        stateOut.yield(RelayState(reachable: false, relay: nil)) // an erase: the controller keeps no relay
        stateOut.yield(RelayState(reachable: true, relay: nil))
        read = await until { model.reachable }
        XCTAssertTrue(read)
        XCTAssertEqual(model.relay, carol, "the last relay stays: the form that Cancel reopens is filled from it")
        out.finish()
        stateOut.finish()
    }

    func testPairAgainRunsTheControllersAndAFixedModelDoesNothing() async {
        let (changes, out) = AsyncStream.makeStream(of: LinkLight.self, bufferingPolicy: .bufferingNewest(1))
        let asked = Counter()
        let model = LinkModel(current: { .otherKey }, changes: changes, pairAgain: { asked.add(); return true })
        model.pairAgain()
        let ran = await until { asked.count == 1 }
        XCTAssertTrue(ran)
        LinkModel(light: .otherKey, reachable: false).pairAgain()
        out.finish()
    }

    // MARK: the bots' lights (connection lights design 3.4, 7.3)

    private let bot = Data(repeating: 5, count: 32)

    func testABotIsUnknownUnlessTheRelayLightIsGreenAndASetHasCome() {
        for light in [LinkLight.reconnecting, .unreached, .ended, .otherKey] {
            XCTAssertEqual(LinkModel(light: light, present: [bot]).botLight(bot), .unknown, "\(light): the set is of a connection that is not proven")
        }
        XCTAssertEqual(LinkModel(light: .connected, present: nil).botLight(bot), .unknown, "no `present` yet on this connection")
        XCTAssertEqual(LinkModel(light: .connected, present: [bot]).botLight(bot), .online)
        XCTAssertEqual(LinkModel(light: .connected, present: [Data(repeating: 6, count: 32)]).botLight(bot), .offline, "a set that does not name it")
        XCTAssertEqual(LinkModel(light: .connected, present: []).botLight(bot), .offline, "an empty set is every bot off, not unknown")
    }

    func testTheModelFollowsThePresentStreamAndItsFirstValue() async {
        let (changes, lightOut) = AsyncStream.makeStream(of: LinkLight.self, bufferingPolicy: .bufferingNewest(1))
        let (sets, setOut) = AsyncStream.makeStream(of: Set<Data>?.self, bufferingPolicy: .bufferingNewest(1))
        let model = LinkModel(current: { .connected }, changes: changes, presentNow: { [Data(repeating: 1, count: 32)] }, presents: sets)
        XCTAssertNil(model.present, "nothing is read before start()")
        model.start()
        var read = await until { model.present == [Data(repeating: 1, count: 32)] }
        XCTAssertTrue(read, "the first value is read at once")
        for next: Set<Data>? in [[bot], [], nil] {
            setOut.yield(next)
            read = await until { model.present == next }
            XCTAssertTrue(read, "\(String(describing: next))")
        }
        lightOut.finish()
        setOut.finish()
    }

    func testAStartedModelReadsThePresentOnce() async {
        let (changes, lightOut) = AsyncStream.makeStream(of: LinkLight.self, bufferingPolicy: .bufferingNewest(1))
        let (sets, setOut) = AsyncStream.makeStream(of: Set<Data>?.self, bufferingPolicy: .bufferingNewest(1))
        let reads = Counter()
        let model = LinkModel(current: { .connected }, changes: changes, presentNow: { reads.add(); return [] }, presents: sets)
        model.start()
        model.start()
        _ = await until { model.present == [] }
        XCTAssertEqual(reads.count, 1)
        lightOut.finish()
        setOut.finish()
    }

    /// Case 13: the set that names a new bot can arrive before the entry that adds it. The lights are asked for the log's active bots, so the bot shows
    /// online once its entry is read, and an app, a removed bot or an id the log never names has no light to draw.
    func testASetThatArrivedBeforeTheBotsEntryShowsItOnlineOnceTheEntryLands() {
        let (app, removed, stranger) = (Data(repeating: 2, count: 32), Data(repeating: 3, count: 32), Data(repeating: 4, count: 32))
        let link = LinkModel(light: .connected, present: [bot, app, removed, stranger])
        func row(_ id: Data, _ kind: DeviceKind, active: Bool = true, position: Int) -> DeviceRow {
            DeviceRow(id: id, kind: kind, label: "studio", shortForm: "", adder: .none, position: position, active: active, isThisMac: false, seenAt: nil,
                      onlyHolderEpochs: 0, addedWhileRemoving: false)
        }
        let devices = DevicesModel()
        var state = DevicesState()
        state.rows = [row(app, .app, position: 0), row(removed, .bot, active: false, position: 1)]
        devices.apply(state)
        XCTAssertEqual(devices.listedBots(reading: ReadingModel()).map(\.id), [], "the log names no active bot yet: no light is drawn, whatever the set holds")
        state.rows.append(row(bot, .bot, position: 2))
        devices.apply(state)
        let listed = devices.listedBots(reading: ReadingModel())
        XCTAssertEqual(listed.map(\.id), [bot])
        XCTAssertEqual(listed.map { link.botLight($0.id) }, [.online])
    }

    func testTheBotDotSaysEachStateInWordsAndHasItsOwnColourInBothAppearances() {
        XCTAssertEqual([BotLight.online, .offline, .unknown].map(BotDot.word), ["Online", "Offline", "Unknown"])
        for appearance in [NSAppearance.Name.aqua, .darkAqua] {
            XCTAssertEqual(resolved(BotDot.colour(.online), appearance), resolved(PardnerColor.sideLightOn, appearance), "the relay light's green")
            XCTAssertEqual(resolved(BotDot.colour(.offline), appearance), resolved(PardnerColor.sideLightOff, appearance), "the relay light's red")
            XCTAssertEqual(resolved(BotDot.colour(.unknown), appearance), resolved(PardnerColor.muted, appearance), "a grey")
            let three = Set([BotLight.online, .offline, .unknown].map { resolved(BotDot.colour($0), appearance) })
            XCTAssertEqual(three.count, 3, "green, red and grey differ")
        }
    }

    /// The dot is drawn where the lights show: on the avatar in the composer's `@` list, ahead of the chosen bot's name in its chip, and on the
    /// avatar in Settings' Bots pane, in the colour of its state; with no model in the environment (a window with no pairing) nothing is drawn.
    func testTheBotLightDotDrawsItsStateFromTheEnvironmentsModelAndNothingWithoutOne() throws {
        _ = NSApplication.shared
        func greens(_ link: LinkModel?) throws -> Int {
            let renderer = ImageRenderer(content: BotLightDot(id: bot).environment(\.link, link).frame(width: 12, height: 12).background(Color.white))
            renderer.scale = 2
            let rep = NSBitmapImageRep(cgImage: try XCTUnwrap(renderer.cgImage))
            var n = 0
            for x in 0 ..< rep.pixelsWide { for y in 0 ..< rep.pixelsHigh {
                let c = try XCTUnwrap(rep.colorAt(x: x, y: y)?.usingColorSpace(.sRGB))
                if c.greenComponent > 0.7, c.redComponent < 0.5 { n += 1 }
            } }
            return n
        }
        XCTAssertGreaterThan(try greens(LinkModel(light: .connected, present: [bot])), 20, "online is green")
        XCTAssertEqual(try greens(LinkModel(light: .connected, present: [])), 0, "offline is not green")
        XCTAssertEqual(try greens(LinkModel(light: .reconnecting, present: [bot])), 0, "unknown is not green")
        XCTAssertEqual(try greens(nil), 0, "no model, no dot")
    }

    private func resolved(_ color: Color, _ appearance: NSAppearance.Name) -> [CGFloat] {
        var out: [CGFloat] = []
        NSAppearance(named: appearance)!.performAsCurrentDrawingAppearance {
            let c = NSColor(color).usingColorSpace(.sRGB)!
            out = [c.redComponent, c.greenComponent, c.blueComponent, c.alphaComponent]
        }
        return out
    }

    func testEachStateHasItsOwnSidebarColourInBothAppearances() {
        let want: [(LinkLight, Color)] = [(.connected, PardnerColor.sideLightOn), (.reconnecting, PardnerColor.sideLightWait),
                                          (.unreached, PardnerColor.sideLightOff), (.ended, PardnerColor.sideLightOff), (.otherKey, PardnerColor.sideLightOff)]
        for appearance in [NSAppearance.Name.aqua, .darkAqua] {
            for (light, colour) in want { XCTAssertEqual(resolved(LinkDot.colour(light), appearance), resolved(colour, appearance), "\(light)") }
            let three = Set([LinkLight.connected, .reconnecting, .unreached].map { resolved(LinkDot.colour($0), appearance) })
            XCTAssertEqual(three.count, 3, "green, amber and red differ")
        }
    }

    /// The header drawn at `width`: the dark pixels right of the logo are the title's ink, the green ones the dot (rows above the header's foot line).
    private func header(width: CGFloat) throws -> (ink: ClosedRange<Int>, dot: ClosedRange<Int>) {
        let scale = 2
        let row = SidebarHeader(link: LinkModel(light: .connected)).frame(width: width).background(Color.white).foregroundStyle(Color.black)
        let renderer = ImageRenderer(content: row)
        renderer.scale = CGFloat(scale)
        let rep = NSBitmapImageRep(cgImage: try XCTUnwrap(renderer.cgImage))
        var (ink, dot): ([Int], [Int]) = ([], [])
        for x in Int(Sidebar.trafficLights + 40) * scale ..< rep.pixelsWide {
            for y in 0 ..< (Int(PardnerMetrics.headerHeight) - 4) * scale {
                let c = try XCTUnwrap(rep.colorAt(x: x, y: y)?.usingColorSpace(.sRGB))
                if c.alphaComponent > 0.5, c.redComponent < 0.4, c.greenComponent < 0.4, c.blueComponent < 0.4 { ink.append(x) }
                if c.greenComponent > 0.7, c.redComponent < 0.5 { dot.append(x) }
            }
        }
        let (inkFrom, inkTo, dotFrom, dotTo) = (try XCTUnwrap(ink.min()), try XCTUnwrap(ink.max()), try XCTUnwrap(dot.min()), try XCTUnwrap(dot.max()))
        return (inkFrom / scale ... inkTo / scale, dotFrom / scale ... dotTo / scale)
    }

    /// At the sidebar's least width the title is drawn smaller, down to its least scale, never cut (`Pard…`, found 2026-12-04), and the dot stays whole
    /// inside the trailing inset. The row is drawn at its least width and at a width with room to spare: the title's ink must keep its least scale of the
    /// latter's.
    func testTheHeaderDrawsTheWholeTitleAndTheDotAtTheSidebarsLeastWidth() throws {
        _ = NSApplication.shared
        _ = PardnerFonts.register()
        let least = try header(width: Columns.sidebarLeast), roomy = try header(width: Columns.sidebarDefault)
        let drawn = Double(least.ink.count), whole = Double(roomy.ink.count)
        XCTAssertGreaterThanOrEqual(drawn, whole * Sidebar.titleLeastScale - 1, "the title drawn \(drawn) wide of \(whole): cut, not scaled")
        XCTAssertLessThanOrEqual(drawn, whole, "the title is not drawn larger than at its own size")
        XCTAssertGreaterThan(least.dot.lowerBound, least.ink.upperBound, "the dot follows the title")
        XCTAssertLessThanOrEqual(CGFloat(least.dot.upperBound + 1), Columns.sidebarLeast - PardnerMetrics.gap, "the dot is whole, inside the trailing inset")
        XCTAssertEqual(least.dot.count, Int(LinkDot.size), accuracy: 1, "the dot is not cut")
    }
}

private final class Flag: @unchecked Sendable {
    private let lock = NSLock()
    private var value = false
    func raise() { lock.lock(); value = true; lock.unlock() }
    var raised: Bool { lock.lock(); defer { lock.unlock() }; return value }
}

private final class Counter: @unchecked Sendable {
    private let lock = NSLock()
    private var n = 0
    func add() { lock.lock(); n += 1; lock.unlock() }
    var count: Int { lock.lock(); defer { lock.unlock() }; return n }
}
