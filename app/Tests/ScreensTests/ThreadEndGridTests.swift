// PROBE for issue #397, never merged: the thread's scroll cases (`ThreadScrollTests`, and `ThreadScrollMainWindowTests` for the panel as the main window builds it) once for
// each candidate fix of `ScrollProbe`, one class a cell, so that a run's log names the cells that fail. The cell is in the class's name: `EndGrid_<cell>_ViewerTests`
// and `EndGrid_<cell>_MainTests`. The classes run only where `PARDNER_SCROLL_GRID` is set (the grid's CI jobs, a run by hand): some cells are red by design, and the app's
// suite does not pay for them. The controls are `none` and `system`.
import AppKit
@testable import Screens
import XCTest

/// What the two base classes share, as functions: Swift has no mixin for a class that must inherit one of two test classes.
@MainActor
enum EndGridCell {
    nonisolated static var enabled: Bool { ProcessInfo.processInfo.environment["PARDNER_SCROLL_GRID"] != nil }

    /// Read each time a case builds its panel, on the main actor: the cell is set here, where no assumption about XCTest's threads is needed. It writes the
    /// case's line in the probe's own stream, so that the lines after it belong to this case whatever the order XCTest's own lines arrive in.
    static func use(_ fix: ScrollProbe.Fix, shown: Bool, layout: String, test: String) {
        ScrollProbe.fix = fix
        ScrollProbe.shown = shown
        let style = NSScroller.preferredScrollerStyle == .legacy ? "legacy" : "overlay"
        ScrollProbe.log("grid case cell=\(name(fix, shown: shown, layout: layout)) test=\(test) os=\(ProcessInfo.processInfo.operatingSystemVersionString) scrollers=\(style)")
    }

    /// The cell's name in the log: the fix, or `shown` for the fix `none` with the window on screen.
    static func name(_ fix: ScrollProbe.Fix, shown: Bool, layout: String) -> String { "\(shown ? "shown" : fix.rawValue)/\(layout)" }

    nonisolated static func skipUnlessGrid() throws {
        try XCTSkipUnless(enabled, "the grid runs only where PARDNER_SCROLL_GRID is set")
    }

    /// The reset goes back to the probe's starting fix (`PARDNER_SCROLL_FIX`, or none), and is skipped off the main thread, never trapped on: the next class sets its own cell before it builds a panel.
    nonisolated static func reset() {
        if Thread.isMainThread { MainActor.assumeIsolated { ScrollProbe.fix = ScrollProbe.start; ScrollProbe.shown = false } }
    }
}

/// The control: the branch as it is, the panel as the file viewer builds it. Every other viewer cell is a subclass that names its fix.
@MainActor
class EndGrid_none_ViewerTests: ThreadScrollTests {
    class var fix: ScrollProbe.Fix { .none }
    class var shown: Bool { false }
    override var mainWindow: Bool {
        EndGridCell.use(Self.fix, shown: Self.shown, layout: "viewer", test: name)
        return super.mainWindow
    }

    override func setUpWithError() throws { try EndGridCell.skipUnlessGrid() }
    override func tearDown() { EndGridCell.reset() }
}

/// The control as the main window builds the panel (the selector in its header).
@MainActor
class EndGrid_none_MainTests: ThreadScrollMainWindowTests {
    class var fix: ScrollProbe.Fix { .none }
    class var shown: Bool { false }
    override var mainWindow: Bool {
        EndGridCell.use(Self.fix, shown: Self.shown, layout: "main", test: name)
        return super.mainWindow
    }

    override func setUpWithError() throws { try EndGridCell.skipUnlessGrid() }
    override func tearDown() { EndGridCell.reset() }
}

final class EndGrid_shown_ViewerTests: EndGrid_none_ViewerTests {
    override class var fix: ScrollProbe.Fix { .none }
    override class var shown: Bool { true }
}
final class EndGrid_shown_MainTests: EndGrid_none_MainTests {
    override class var fix: ScrollProbe.Fix { .none }
    override class var shown: Bool { true }
}

final class EndGrid_system_ViewerTests: EndGrid_none_ViewerTests {
    override class var fix: ScrollProbe.Fix { .system }
}
final class EndGrid_system_MainTests: EndGrid_none_MainTests {
    override class var fix: ScrollProbe.Fix { .system }
}

final class EndGrid_rewidth_ViewerTests: EndGrid_none_ViewerTests {
    override class var fix: ScrollProbe.Fix { .rewidth }
}
final class EndGrid_rewidth_MainTests: EndGrid_none_MainTests {
    override class var fix: ScrollProbe.Fix { .rewidth }
}

final class EndGrid_eager_ViewerTests: EndGrid_none_ViewerTests {
    override class var fix: ScrollProbe.Fix { .eager }
}
final class EndGrid_eager_MainTests: EndGrid_none_MainTests {
    override class var fix: ScrollProbe.Fix { .eager }
}

final class EndGrid_nudge1_ViewerTests: EndGrid_none_ViewerTests {
    override class var fix: ScrollProbe.Fix { .nudge1 }
}
final class EndGrid_nudge1_MainTests: EndGrid_none_MainTests {
    override class var fix: ScrollProbe.Fix { .nudge1 }
}

final class EndGrid_nudge15_ViewerTests: EndGrid_none_ViewerTests {
    override class var fix: ScrollProbe.Fix { .nudge15 }
}
final class EndGrid_nudge15_MainTests: EndGrid_none_MainTests {
    override class var fix: ScrollProbe.Fix { .nudge15 }
}

final class EndGrid_narrow1_ViewerTests: EndGrid_none_ViewerTests {
    override class var fix: ScrollProbe.Fix { .narrow1 }
}
final class EndGrid_narrow1_MainTests: EndGrid_none_MainTests {
    override class var fix: ScrollProbe.Fix { .narrow1 }
}
