// The Settings panel's state (settings design 2.1, 4): which pane is open, what closing and a phase change do, and the panel drawn offscreen.
// Over fixed states; no controller runs.
import AppKit
import DesignSystem
import Conversation
import Foundation
@testable import Relay
@testable import Screens
import SwiftUI
import XCTest

@MainActor
final class SettingsModelTests: XCTestCase {
    func testTheWindowIsClosedUntilAPaneIsOpened() {
        let settings = SettingsModel(devices: DevicesModel())
        XCTAssertNil(settings.pane)
        settings.present = {}
        settings.open(.general)
        XCTAssertEqual(settings.pane, .general)
        settings.close()
        XCTAssertNil(settings.pane)
    }

    func testAPhaseChangeClosesThePanelAndForgetsTheDevicesActs() {
        let devices = DevicesModel(state: DevicesState(), page: .add, pasted: "00")
        devices.isOpen = true
        let settings = SettingsModel(devices: devices)
        settings.present = {}
        settings.open(.general)
        settings.reset()
        XCTAssertNil(settings.pane)
        XCTAssertFalse(devices.isOpen)
        XCTAssertEqual(devices.pasted, "")
    }

    func testOpeningDevicesOpensItsModelAndAnotherPaneLeavesItOpen() {
        let devices = DevicesModel()
        let settings = SettingsModel(devices: devices)
        settings.present = {}
        settings.open(.devices)
        XCTAssertEqual(settings.pane, .devices)
        XCTAssertTrue(devices.isOpen)
        devices.pasted = "0a1b"
        settings.open(.general)
        XCTAssertTrue(devices.isOpen, "a form being filled is still there on return")
        settings.open(.devices)
        XCTAssertEqual(devices.pasted, "0a1b", "returning to the pane finds the form as it was")
    }

    func testClosingThePanelClosesDevicesBackToItsList() {
        let devices = DevicesModel()
        let settings = SettingsModel(devices: devices)
        settings.present = {}
        settings.open(.devices)
        devices.pasted = "0a1b"
        settings.close()
        XCTAssertNil(settings.pane)
        XCTAssertFalse(devices.isOpen)
        XCTAssertEqual(devices.page, .list)
        XCTAssertEqual(devices.pasted, "")
    }

    func testEscapeGoesBackOnADevicesPageAndClosesTheWindowElsewhere() {
        let devices = DevicesModel(state: DevicesState(), page: .add, pasted: "00")
        devices.isOpen = true
        let settings = SettingsModel(devices: devices)
        settings.present = {}
        settings.open(.devices)
        XCTAssertEqual(devices.page, .add, "opening a pane that is already open keeps its page")
        settings.escape()
        XCTAssertEqual(devices.page, .list)
        XCTAssertEqual(settings.pane, .devices, "Escape on a page goes back and keeps the window")
        settings.escape()
        XCTAssertNil(settings.pane, "on the list it closes the window")
        settings.open(.general)
        settings.escape()
        XCTAssertNil(settings.pane)
    }

    func testWithNoPresentDevicesStaysClosedToo() {
        let devices = DevicesModel()
        let settings = SettingsModel(devices: devices)
        settings.open(.devices)
        XCTAssertNil(settings.pane)
        XCTAssertFalse(devices.isOpen)
    }

    func testALateCloseOfAnEarlierShowingEndsNothingNewer() {
        let settings = SettingsModel(devices: DevicesModel())
        settings.present = {}
        settings.open(.general)
        let first = settings.epoch
        settings.open(.bots)
        XCTAssertEqual(settings.epoch, first, "a pane change is the same showing")
        settings.close()
        settings.open(.general)
        settings.close(ifEpoch: first)
        XCTAssertEqual(settings.pane, .general, "the window of the first showing went late")
        settings.close(ifEpoch: settings.epoch)
        XCTAssertNil(settings.pane)
    }

    func testOpenCallsPresentOnEveryRequestAndNothingOpensWithoutIt() {
        let settings = SettingsModel(devices: DevicesModel())
        settings.open(.general)
        XCTAssertNil(settings.pane, "no window to show it: no state")
        var shown = 0
        settings.present = { shown += 1 }
        settings.open(.general)
        settings.open(.general)
        settings.open(.bots)
        XCTAssertEqual(shown, 3, "an open window comes forward on each request")
        XCTAssertEqual(settings.pane, .bots)
    }

    func testThePanelHasAPaneForEachSetting() {
        XCTAssertEqual(SettingsModel.Pane.allCases.map(\.rawValue), ["General", "Profile", "Devices", "Relay", "Bots", "Notifications"], "Relay after Devices (design 4.3, D4); Notifications, the sixth, after Bots (menu bar item design 2.4)")
        let settings = SettingsModel(devices: DevicesModel())
        settings.present = {}
        settings.open(.profile)
        XCTAssertFalse(settings.devices.isOpen, "only the panes that list devices open the Devices model")
        settings.open(.bots)
        XCTAssertEqual(settings.pane, .bots)
        XCTAssertTrue(settings.devices.isOpen, "Bots opens the add and remove pages too")
    }

    func testTheThemeIsLightOrDarkAndAppliesToTheApp() {
        XCTAssertEqual(Theme.allCases.map(\.rawValue), ["Light", "Dark"])
        _ = NSApplication.shared
        let before = NSApplication.shared.appearance
        defer { NSApplication.shared.appearance = before }
        Theme.dark.apply()
        XCTAssertEqual(NSApplication.shared.appearance?.name, .darkAqua)
        Theme.light.apply()
        XCTAssertEqual(NSApplication.shared.appearance?.name, .aqua)
    }

    /// The panel as it draws in `appearance`, 600 by 640 points offscreen.
    private func picture(_ panel: some View, _ appearance: NSAppearance.Name = .aqua) throws -> Data {
        _ = NSApplication.shared
        _ = PardnerFonts.register()
        let view = NSHostingView(rootView: panel)
        view.appearance = NSAppearance(named: appearance)
        view.frame = NSRect(x: 0, y: 0, width: 600, height: 640)
        view.layoutSubtreeIfNeeded()
        let rep = try XCTUnwrap(view.bitmapImageRepForCachingDisplay(in: view.bounds))
        view.cacheDisplay(in: view.bounds, to: rep)
        return try XCTUnwrap(rep.representation(using: .png, properties: [:]))
    }

    /// General's rows: 20 points above each row, and a row with a detail under it has its control's right edge and its label's left edge where a row with none has them.
    func testGeneralRowsAlignTheirLabelsAndControlsWhateverTheyHoldUnderThem() throws {
        _ = NSApplication.shared
        _ = PardnerFonts.register()
        struct Rows: View {
            var body: some View {
                VStack(spacing: 0) {
                    GeneralRow(label: "Appearance") { Color.gray.frame(width: 180, height: 24) }
                    GeneralRow(label: "GitHub panel", detail: "A detail that is long enough to need a second line under the label, in a row of a pane this narrow.") {
                        Color.gray.frame(width: 180, height: 24)
                    }
                    Spacer()
                }
                .frame(width: 600, height: 300, alignment: .top).background(Color.white)
            }
        }
        let view = NSHostingView(rootView: Rows())
        view.appearance = NSAppearance(named: .aqua)
        view.frame = NSRect(x: 0, y: 0, width: 600, height: 300)
        view.layoutSubtreeIfNeeded()
        let rep = try XCTUnwrap(view.bitmapImageRepForCachingDisplay(in: view.bounds))
        view.cacheDisplay(in: view.bounds, to: rep)
        let scale = CGFloat(rep.pixelsWide) / 600
        func inked(_ x: CGFloat, _ y: CGFloat) -> Bool {
            guard let c = rep.colorAt(x: Int(x * scale), y: Int(y * scale))?.usingColorSpace(.sRGB) else { return false }
            return c.redComponent < 0.97 || c.greenComponent < 0.97 || c.blueComponent < 0.97
        }
        // The controls are the first two runs of ink down a column inside their track (the detail's text comes after them).
        var runs: [ClosedRange<CGFloat>] = []
        var start: CGFloat?
        for y in stride(from: CGFloat(0), to: 300, by: 0.5) {
            if inked(500, y) { start = start ?? y } else if let s = start { runs.append(s...y); start = nil }
        }
        let boxes = Array(runs.filter { $0.upperBound - $0.lowerBound >= 18 }.prefix(2))
        let controls = boxes.map { ($0.lowerBound + $0.upperBound) / 2 }
        XCTAssertEqual(controls.count, 2, "both controls are found")
        guard boxes.count == 2 else { return }
        // The rhythm: 20 points above the first row, and 20 between one row's control and the next's (the label's line is no taller than the 24 point control).
        XCTAssertEqual(boxes[0].lowerBound, PardnerMetrics.gap * 2.5, accuracy: 1, "the first row's top is where it was")
        XCTAssertEqual(boxes[1].lowerBound - boxes[0].upperBound, PardnerMetrics.gap * 2.5, accuracy: 1, "20 points between the rows")
        func right(_ y: CGFloat) -> CGFloat { stride(from: CGFloat(599.5), to: 300, by: -0.5).first { inked($0, y) } ?? 0 }
        func left(_ y: CGFloat) -> CGFloat { stride(from: CGFloat(0), to: 300, by: 0.5).first { inked($0, y) } ?? 0 }
        XCTAssertEqual(right(controls[0]), right(controls[1]), accuracy: 1, "the controls' right edges")
        XCTAssertEqual(left(controls[0]), left(controls[1]), accuracy: 2, "the labels' left edges (their first letters differ)")
        XCTAssertEqual(right(controls[0]), 600 - PardnerMetrics.gap * 2.5, accuracy: 2, "on the pane's padding")
    }

    func testEachPaneDrawsInBothThemes() throws {
        for pane in SettingsModel.Pane.allCases {
            let settings = SettingsModel(devices: DevicesModel(state: DevicesState()))
            settings.present = {}
            settings.open(pane)
            let panel = SettingsPanel(model: settings)
            XCTAssertNotEqual(try picture(panel, .aqua), try picture(panel, .darkAqua), "\(pane.rawValue): the two themes draw differently")
        }
    }

    func testTheBotsPaneDrawsAProfileAndItsAbsenceDifferently() throws {
        var state = DevicesState()
        let botId = Data(repeating: 1, count: 32)
        state.rows = [DeviceRow(id: botId, kind: .bot, label: "studio-dev", shortForm: "", adder: .none, position: 1, active: true, isThisMac: false, seenAt: nil,
                                onlyHolderEpochs: 0, addedWhileRemoving: false)]
        let devices = DevicesModel(state: state)
        let settings = SettingsModel(devices: devices)
        settings.present = {}
        settings.open(.bots)
        let read = BotProfile(name: "mini", account: "a@example.com", plan: nil, icon: nil)
        var reading = ReadingModel()
        reading.take(profile: .object(["do": .string("profile"), "bot": .bytes(botId), "profile": .object(["name": .string(read.name), "account": .object(["name": .string("a@example.com")])])]))
        let seen = try picture(SettingsPanel(model: settings, bots: devices.listedBots(reading: reading)))
        let unseen = try picture(SettingsPanel(model: settings, bots: devices.listedBots(reading: ReadingModel())))
        XCTAssertNotEqual(seen, unseen, "the profile's name and account, or the label and Not seen yet")
    }

    /// Connection lights design 7.3: each bot's avatar carries its light in the Bots pane, and there is none where the window has no pairing.
    func testTheBotsPaneDrawsEachBotsLight() throws {
        var state = DevicesState()
        let botId = Data(repeating: 1, count: 32)
        state.rows = [DeviceRow(id: botId, kind: .bot, label: "studio-dev", shortForm: "", adder: .none, position: 1, active: true, isThisMac: false, seenAt: nil,
                                onlyHolderEpochs: 0, addedWhileRemoving: false)]
        let devices = DevicesModel(state: state)
        let settings = SettingsModel(devices: devices)
        settings.present = {}
        settings.open(.bots)
        func drawn(_ link: LinkModel?) throws -> Data { try picture(SettingsPanel(model: settings, bots: devices.listedBots(reading: ReadingModel())).environment(\.link, link)) }
        let online = try drawn(LinkModel(light: .connected, present: [botId]))
        let offline = try drawn(LinkModel(light: .connected, present: []))
        let unknown = try drawn(LinkModel(light: .connected, present: nil))
        let none = try drawn(nil)
        XCTAssertEqual(Set([online, offline, unknown, none]).count, 4, "online, offline, unknown and no light are four drawings")
    }

    /// A bot listed from a channel's profile before the device list is read has no log row: no light, since the log does not yet say it is active.
    func testTheBotsPaneDrawsNoLightForABotWithoutALogRow() throws {
        let botId = Data(repeating: 1, count: 32)
        let devices = DevicesModel(state: DevicesState())
        let settings = SettingsModel(devices: devices)
        settings.present = {}
        settings.open(.bots)
        var reading = ReadingModel()
        reading.take(profile: .object(["do": .string("profile"), "bot": .bytes(botId), "profile": .object(["name": .string("mini")])]))
        let listed = MainWindow.listedBots(devices: devices, reading: reading)
        XCTAssertEqual(listed.map(\.id), [botId])
        XCTAssertNil(listed.first?.row)
        func drawn(_ link: LinkModel?) throws -> Data { try picture(SettingsPanel(model: settings, bots: listed).environment(\.link, link)) }
        XCTAssertEqual(try drawn(LinkModel(light: .connected, present: [botId])), try drawn(nil), "online or not, the bot has no light")
        XCTAssertEqual(try drawn(LinkModel(light: .connected, present: [])), try drawn(nil))
    }

    func testTheBotsPaneSaysNothingAboutNoBotsUntilTheListIsRead() throws {
        let unread = SettingsModel(devices: DevicesModel(state: DevicesState()))
        unread.present = {}
        unread.open(.bots)
        var state = DevicesState()
        state.rows = [DeviceRow(id: Data(repeating: 2, count: 32), kind: .app, label: nil, shortForm: "", adder: .none, position: 0, active: true, isThisMac: true, seenAt: nil,
                                onlyHolderEpochs: 0, addedWhileRemoving: false)]
        let read = SettingsModel(devices: DevicesModel(state: state))
        read.present = {}
        read.open(.bots)
        XCTAssertFalse(unread.devices.ready)
        XCTAssertTrue(read.devices.ready)
        XCTAssertNotEqual(try picture(SettingsPanel(model: unread)), try picture(SettingsPanel(model: read)), "Reading your devices… before, No bots yet after")
    }
}
