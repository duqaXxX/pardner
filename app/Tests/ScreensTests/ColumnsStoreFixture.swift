// The own store of a hosted main window: its first-launch flags and column widths are the window's, never the test process's standard defaults,
// which the parallel workers of `swift test --parallel` share.
@testable import Screens
import Foundation

extension ColumnsStore {
    /// A store no other window shares: the flags in memory and an autosave name of its own. AppKit still writes the widths of that name to the
    /// standard defaults of the process; no other name reads them, so they are left.
    static func own() -> ColumnsStore { ColumnsStore(defaults: MemoryDefaults(), autosaveName: "Tests.columns.\(UUID())") }
}

/// The flags in memory: a defaults suite leaves a plist in the user's Preferences that the preferences daemon writes again after the test deletes it.
private final class MemoryDefaults: UserDefaults {
    private var values: [String: Any] = [:]
    init() { super.init(suiteName: nil)! }
    override func set(_ value: Any?, forKey key: String) { values[key] = value }
    override func set(_ value: Bool, forKey key: String) { values[key] = value }
    override func bool(forKey key: String) -> Bool { values[key] as? Bool ?? false }
}
