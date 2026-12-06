// The Notifications pane and General's Yes and No rows (menu bar item design 2.4 and 7): three Yes and No rows, the kinds off while Notifications is No, the line shown when macOS refuses, the `Menu bar item` row bound to
// the scene's value, and every Yes and No control as wide as Appearance with equal segments, measured in a hosted window. The defaults are the test's own suite, never the machine's.
import AppKit
import DesignSystem
@testable import Screens
import SwiftUI
import XCTest

@MainActor
final class NotificationsPaneTests: XCTestCase {
    private var windows: [NSWindow] = []
    private let suite = "NotificationsPaneTests-" + UUID().uuidString
    private var defaults: UserDefaults { UserDefaults(suiteName: suite)! }

    override func tearDown() {
        windows.forEach { $0.close() }
        windows = []
        UserDefaults().removePersistentDomain(forName: suite)
    }

    private func find<V: NSView>(_ type: V.Type, in view: NSView) -> [V] {
        ((view as? V).map { [$0] } ?? []) + view.subviews.flatMap { find(type, in: $0) }
    }

    private func host<Content: View>(_ content: Content) -> NSView {
        _ = NSApplication.shared
        PardnerFonts.register()
        let hosting = NSHostingView(rootView: AnyView(content.defaultAppStorage(defaults).frame(width: 540, height: 420)))
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 540, height: 420), styleMask: [.titled], backing: .buffered, defer: false)
        window.contentView = hosting
        window.isReleasedWhenClosed = false
        window.makeKeyAndOrderFront(nil)
        windows.append(window)
        hosting.layoutSubtreeIfNeeded()
        return hosting
    }

    /// Runs the main loop until `done`, at most `seconds`.
    @discardableResult
    private func wait(_ seconds: Double = 5, until done: () -> Bool) -> Bool {
        let end = Date().addingTimeInterval(seconds)
        while !done() {
            if Date() >= end { return false }
            RunLoop.main.run(until: Date().addingTimeInterval(0.02))
        }
        return true
    }

    private func controls(_ view: NSView) -> [NSSegmentedControl] { find(NSSegmentedControl.self, in: view) }

    /// Presses a segment as the owner's click does: the control's own action.
    private func press(_ control: NSSegmentedControl, segment: Int) {
        control.selectedSegment = segment
        control.sendAction(control.action, to: control.target)
    }

    // MARK: the settings

    func testEachSettingIsOnUntilTurnedOffAndTheKindsFollowNotifications() {
        let defaults = defaults
        XCTAssertTrue(NotificationSetting.isOn(.all, defaults))
        XCTAssertTrue(NotificationSetting.isOn(.waiting, defaults))
        XCTAssertTrue(NotificationSetting.isOn(.done, defaults))
        defaults.set(false, forKey: NotificationSetting.waiting.storageKey)
        XCTAssertFalse(NotificationSetting.isOn(.waiting, defaults))
        XCTAssertTrue(NotificationSetting.isOn(.done, defaults), "each kind has its own value")
        defaults.set(false, forKey: NotificationSetting.all.storageKey)
        XCTAssertFalse(NotificationSetting.isOn(.done, defaults), "off with Notifications off")
        defaults.set(true, forKey: NotificationSetting.waiting.storageKey)
        XCTAssertFalse(NotificationSetting.isOn(.waiting, defaults), "a kind turned on stays off while Notifications is No")
        XCTAssertEqual(NotificationSetting.allCases.map(\.storageKey), ["notifications", "notificationsWaiting", "notificationsDone"])
    }

    // MARK: the pane

    func testThePaneHasThreeYesAndNoRowsAndTheKindsAreOffUnderNotificationsNo() throws {
        let view = host(NotificationsPane(notifier: nil))
        let rows = controls(view)
        XCTAssertEqual(rows.count, 3, "Notifications, Waiting for you, Work done")
        XCTAssertEqual(rows.map { $0.label(forSegment: 0) }, ["Yes", "Yes", "Yes"])
        XCTAssertEqual(rows.map { $0.label(forSegment: 1) }, ["No", "No", "No"])
        XCTAssertEqual(rows.map(\.selectedSegment), [0, 0, 0], "all on by default")
        XCTAssertEqual(rows.map(\.isEnabled), [true, true, true])
        press(rows[0], segment: 1)
        XCTAssertTrue(wait { self.controls(view).map(\.isEnabled) == [true, false, false] }, "the two kinds draw disabled under Notifications No")
        XCTAssertEqual(defaults.object(forKey: NotificationSetting.all.storageKey) as? Bool, false)
        press(controls(view)[0], segment: 0)
        XCTAssertTrue(wait { self.controls(view).map(\.isEnabled) == [true, true, true] })
    }

    func testEachKindWritesItsOwnValue() {
        let view = host(NotificationsPane(notifier: nil))
        press(controls(view)[1], segment: 1)
        XCTAssertTrue(wait { self.defaults.object(forKey: NotificationSetting.waiting.storageKey) as? Bool == false })
        XCTAssertNil(defaults.object(forKey: NotificationSetting.done.storageKey))
        press(controls(view)[2], segment: 1)
        XCTAssertTrue(wait { self.defaults.object(forKey: NotificationSetting.done.storageKey) as? Bool == false })
    }

    func testTheNoteUnderNotificationsIsTheSystemsRefusalOrNone() {
        XCTAssertEqual(NotificationsPane.note(for: .refused), "macOS does not allow notifications from Pardner: System Settings, Notifications.")
        XCTAssertNil(NotificationsPane.note(for: .allowed))
        XCTAssertNil(NotificationsPane.note(for: .undecided))
        XCTAssertNil(NotificationsPane.note(for: nil))
    }

    // MARK: General

    func testGeneralHoldsAppearanceTheGithubPanelAndTheMenuBarItemAsEquallyWideControls() {
        let view = host(GeneralPane())
        let rows = controls(view)
        XCTAssertEqual(rows.count, 3, "Appearance, GitHub panel, Menu bar item")
        XCTAssertEqual(rows.map { $0.label(forSegment: 0) }, ["Light", "Yes", "Yes"])
        for control in rows {
            XCTAssertEqual(control.frame.width, SegmentedPicker<Bool>.width, accuracy: 0.5, "as wide as Appearance: one width for the three (D9)")
            XCTAssertEqual(control.segmentDistribution, .fillEqually, "each segment of equal width")
        }
        XCTAssertEqual(Set(rows.map { view.convert($0.bounds, from: $0).minX }).count, 1, "their left edges are one: the right edges line up down the pane")
    }

    func testTheMenuBarItemRowIsTheScenesOwnValue() {
        let view = host(GeneralPane())
        XCTAssertEqual(MenuBarSetting.storageKey, "menuBarItem")
        XCTAssertEqual(controls(view)[2].selectedSegment, 0, "Yes by default: the item is in the menu bar")
        press(controls(view)[2], segment: 1)
        XCTAssertTrue(wait { self.defaults.object(forKey: MenuBarSetting.storageKey) as? Bool == false }, "the value the scene's isInserted binds")
        // The owner drags the item out: the scene writes false, and the row shows No; Yes brings it back.
        defaults.set(true, forKey: MenuBarSetting.storageKey)
        XCTAssertTrue(wait { self.controls(view)[2].selectedSegment == 0 })
        defaults.set(false, forKey: MenuBarSetting.storageKey)
        XCTAssertTrue(wait { self.controls(view)[2].selectedSegment == 1 })
    }

    func testTheGithubPanelRowWritesItsValueAndAppearanceItsOwn() {
        let view = host(GeneralPane())
        press(controls(view)[1], segment: 1)
        XCTAssertTrue(wait { self.defaults.object(forKey: GithubPanelSetting.storageKey) as? Bool == false })
        press(controls(view)[0], segment: 1)
        XCTAssertTrue(wait { self.defaults.string(forKey: Theme.storageKey) == "Dark" })
    }

    func testTheNoteUnderTheGithubPanelIsGone() {
        let view = host(GeneralPane())
        let rows = controls(view).map { view.convert($0.bounds, from: $0).minY }.sorted()
        XCTAssertEqual(rows.count, 3)
        // A note under a row would make the gap after it taller than the gap between two rows that have none: the three rows are evenly spaced (D9).
        XCTAssertEqual(rows[1] - rows[0], rows[2] - rows[1], accuracy: 0.5, "no note under GitHub panel: \(rows)")
    }
}
