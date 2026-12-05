// The own store of a hosted main window: its first-launch flags and column widths are the window's, never the test process's standard defaults,
// which the parallel workers of `swift test --parallel` share.
@testable import Screens
import Foundation
import XCTest

extension ColumnsStore {
    /// A store no other window shares: the flags in memory and an autosave name of its own. AppKit writes the widths of that name to the
    /// standard defaults of the process; no other name reads them, so `OwnNames` removes them when the test case ends.
    static func own() -> ColumnsStore {
        let name = "Tests.columns.\(UUID())"
        OwnNames.shared.remember(name)
        return ColumnsStore(defaults: MemoryDefaults(), autosaveName: name)
    }
}

/// The autosave names `ColumnsStore.own()` handed out, whose saved widths are removed from the standard defaults when a test case finishes
/// and when the bundle does, so that a run leaves no key behind. A name stays listed after its removal: a test class that builds its store
/// as a property has every case's store made before the first case runs, and a later case writes its key after an earlier case's removal.
/// The names are behind a lock: the observer is called on the thread XCTest picks.
private final class OwnNames: NSObject, XCTestObservation, @unchecked Sendable {
    static let shared: OwnNames = {
        let names = OwnNames()
        XCTestObservationCenter.shared.addTestObserver(names)
        return names
    }()

    private let lock = NSLock()
    private var names: [String] = []

    func remember(_ name: String) { lock.withLock { names.append(name) } }

    private func removeKeys() {
        for name in lock.withLock({ names }) { UserDefaults.standard.removeObject(forKey: "NSSplitView Subview Frames \(name)") }
    }

    func testCaseDidFinish(_ testCase: XCTestCase) { removeKeys() }
    func testBundleDidFinish(_ testBundle: Bundle) { removeKeys() }
}

/// The flags in memory: a defaults suite leaves a plist in the user's Preferences that the preferences daemon writes again after the test deletes it.
final class MemoryDefaults: UserDefaults {
    private var values: [String: Any] = [:]
    init() { super.init(suiteName: nil)! }
    override func set(_ value: Any?, forKey key: String) { values[key] = value }
    override func set(_ value: Bool, forKey key: String) { values[key] = value }
    override func bool(forKey key: String) -> Bool { values[key] as? Bool ?? false }
}
