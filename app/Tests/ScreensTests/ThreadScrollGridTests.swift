// PROBE for issue #397, never merged: the thread's scroll cases (`ThreadScrollTests`) once for each cell of `ScrollGrid`, one class a cell, so
// that a run's log names the cells that fail. The cell is in the class's name: how the position is held, then the bar's modifiers; `main`
// before them where the panel is built as the main window builds it. The classes run only where `PARDNER_SCROLL_GRID` is set (the grid's CI
// job, a run by hand): some cells are red by design, and the app's suite does not pay for them.
import AppKit
@testable import Screens
import XCTest

/// The control: main's arrangement with nothing added. Every other cell is a subclass that names its own.
@MainActor
class ThreadScrollGrid_today_none: ThreadScrollTests {
    class var cell: ScrollGrid.Cell { ScrollGrid.Cell() }
    class var main: Bool { false }
    /// Read each time a case builds its panel, on the main actor: the cell is set here, where no assumption about XCTest's threads is needed.
    override var mainWindow: Bool {
        ScrollGrid.cell = Self.cell
        return Self.main
    }

    /// `PARDNER_SCROLL_BARS` (Always, WhenScrolling) sets "Show scroll bars" for this process alone, through the volatile argument domain,
    /// before the class builds a scroll view; unset or empty, the machine's own setting holds. The log names the style either way.
    override class func setUp() {
        let bars = ProcessInfo.processInfo.environment["PARDNER_SCROLL_BARS"] ?? ""
        if !bars.isEmpty { UserDefaults.standard.setVolatileDomain(["AppleShowScrollBars": bars], forName: UserDefaults.argumentDomain) }
        if Thread.isMainThread {
            MainActor.assumeIsolated { print("grid bars: asked \(bars.isEmpty ? "nothing" : bars), preferred style \(NSScroller.preferredScrollerStyle == .legacy ? "legacy" : "overlay")") }
        }
    }

    override func setUpWithError() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["PARDNER_SCROLL_GRID"] != nil, "the grid runs only where PARDNER_SCROLL_GRID is set")
    }

    /// The reset is skipped off the main thread, never trapped on: the next class sets its own cell before it builds a panel.
    override func tearDown() {
        if Thread.isMainThread { MainActor.assumeIsolated { ScrollGrid.cell = ScrollGrid.Cell() } }
    }
}

final class ThreadScrollGrid_today_never: ThreadScrollGrid_today_none { override class var cell: ScrollGrid.Cell { .init(position: .today, bar: .never) } }
final class ThreadScrollGrid_today_observers: ThreadScrollGrid_today_none { override class var cell: ScrollGrid.Cell { .init(position: .today, bar: .observers) } }
final class ThreadScrollGrid_today_november: ThreadScrollGrid_today_none { override class var cell: ScrollGrid.Cell { .init(position: .today, bar: .november) } }
final class ThreadScrollGrid_panelFirst_none: ThreadScrollGrid_today_none { override class var cell: ScrollGrid.Cell { .init(position: .panelFirst, bar: .none) } }
final class ThreadScrollGrid_panelFirst_never: ThreadScrollGrid_today_none { override class var cell: ScrollGrid.Cell { .init(position: .panelFirst, bar: .never) } }
final class ThreadScrollGrid_panelFirst_observers: ThreadScrollGrid_today_none { override class var cell: ScrollGrid.Cell { .init(position: .panelFirst, bar: .observers) } }
final class ThreadScrollGrid_panelFirst_november: ThreadScrollGrid_today_none { override class var cell: ScrollGrid.Cell { .init(position: .panelFirst, bar: .november) } }
final class ThreadScrollGrid_keyed_none: ThreadScrollGrid_today_none { override class var cell: ScrollGrid.Cell { .init(position: .keyed, bar: .none) } }
final class ThreadScrollGrid_keyed_november: ThreadScrollGrid_today_none { override class var cell: ScrollGrid.Cell { .init(position: .keyed, bar: .november) } }
final class ThreadScrollGrid_panelAfter_none: ThreadScrollGrid_today_none { override class var cell: ScrollGrid.Cell { .init(position: .panelAfter, bar: .none) } }
final class ThreadScrollGrid_panelAfter_never: ThreadScrollGrid_today_none { override class var cell: ScrollGrid.Cell { .init(position: .panelAfter, bar: .never) } }
final class ThreadScrollGrid_panelAfter_observers: ThreadScrollGrid_today_none { override class var cell: ScrollGrid.Cell { .init(position: .panelAfter, bar: .observers) } }
final class ThreadScrollGrid_panelAfter_november: ThreadScrollGrid_today_none { override class var cell: ScrollGrid.Cell { .init(position: .panelAfter, bar: .november) } }
final class ThreadScrollGrid_emptied_none: ThreadScrollGrid_today_none { override class var cell: ScrollGrid.Cell { .init(position: .emptied, bar: .none) } }
final class ThreadScrollGrid_emptied_november: ThreadScrollGrid_today_none { override class var cell: ScrollGrid.Cell { .init(position: .emptied, bar: .november) } }
final class ThreadScrollGrid_anewEnd_none: ThreadScrollGrid_today_none { override class var cell: ScrollGrid.Cell { .init(position: .anewEnd, bar: .none) } }
final class ThreadScrollGrid_anewEnd_never: ThreadScrollGrid_today_none { override class var cell: ScrollGrid.Cell { .init(position: .anewEnd, bar: .never) } }
final class ThreadScrollGrid_anewEnd_observers: ThreadScrollGrid_today_none { override class var cell: ScrollGrid.Cell { .init(position: .anewEnd, bar: .observers) } }
final class ThreadScrollGrid_anewEnd_november: ThreadScrollGrid_today_none { override class var cell: ScrollGrid.Cell { .init(position: .anewEnd, bar: .november) } }
final class ThreadScrollGrid_anewEmpty_none: ThreadScrollGrid_today_none { override class var cell: ScrollGrid.Cell { .init(position: .anewEmpty, bar: .none) } }
final class ThreadScrollGrid_anewEmpty_november: ThreadScrollGrid_today_none { override class var cell: ScrollGrid.Cell { .init(position: .anewEmpty, bar: .november) } }
final class ThreadScrollGrid_anewEdge_none: ThreadScrollGrid_today_none { override class var cell: ScrollGrid.Cell { .init(position: .anewEdge, bar: .none) } }
final class ThreadScrollGrid_anewEdge_november: ThreadScrollGrid_today_none { override class var cell: ScrollGrid.Cell { .init(position: .anewEdge, bar: .november) } }
final class ThreadScrollGrid_anewMoved_none: ThreadScrollGrid_today_none { override class var cell: ScrollGrid.Cell { .init(position: .anewMoved, bar: .none) } }
final class ThreadScrollGrid_anewMoved_observers: ThreadScrollGrid_today_none { override class var cell: ScrollGrid.Cell { .init(position: .anewMoved, bar: .observers) } }
final class ThreadScrollGrid_anewMoved_november: ThreadScrollGrid_today_none { override class var cell: ScrollGrid.Cell { .init(position: .anewMoved, bar: .november) } }
final class ThreadScrollGrid_anewFresh_none: ThreadScrollGrid_today_none { override class var cell: ScrollGrid.Cell { .init(position: .anewFresh, bar: .none) } }
final class ThreadScrollGrid_anewFresh_november: ThreadScrollGrid_today_none { override class var cell: ScrollGrid.Cell { .init(position: .anewFresh, bar: .november) } }

// The panel as the main window builds it, for the control, one of November's cells and the new arrangement.
final class ThreadScrollGrid_main_today_none: ThreadScrollGrid_today_none {
    override class var cell: ScrollGrid.Cell { .init(position: .today, bar: .none) }
    override class var main: Bool { true }
}
final class ThreadScrollGrid_main_panelAfter_november: ThreadScrollGrid_today_none {
    override class var cell: ScrollGrid.Cell { .init(position: .panelAfter, bar: .november) }
    override class var main: Bool { true }
}
final class ThreadScrollGrid_main_anewEnd_none: ThreadScrollGrid_today_none {
    override class var cell: ScrollGrid.Cell { .init(position: .anewEnd, bar: .none) }
    override class var main: Bool { true }
}
final class ThreadScrollGrid_main_anewEnd_observers: ThreadScrollGrid_today_none {
    override class var cell: ScrollGrid.Cell { .init(position: .anewEnd, bar: .observers) }
    override class var main: Bool { true }
}
final class ThreadScrollGrid_main_anewEnd_november: ThreadScrollGrid_today_none {
    override class var cell: ScrollGrid.Cell { .init(position: .anewEnd, bar: .november) }
    override class var main: Bool { true }
}
final class ThreadScrollGrid_main_anewMoved_november: ThreadScrollGrid_today_none {
    override class var cell: ScrollGrid.Cell { .init(position: .anewMoved, bar: .november) }
    override class var main: Bool { true }
}
final class ThreadScrollGrid_main_today_never: ThreadScrollGrid_today_none {
    override class var cell: ScrollGrid.Cell { .init(position: .today, bar: .never) }
    override class var main: Bool { true }
}
final class ThreadScrollGrid_main_today_november: ThreadScrollGrid_today_none {
    override class var cell: ScrollGrid.Cell { .init(position: .today, bar: .november) }
    override class var main: Bool { true }
}
final class ThreadScrollGrid_main_anewEnd_never: ThreadScrollGrid_today_none {
    override class var cell: ScrollGrid.Cell { .init(position: .anewEnd, bar: .never) }
    override class var main: Bool { true }
}
final class ThreadScrollGrid_main_anewFresh_november: ThreadScrollGrid_today_none {
    override class var cell: ScrollGrid.Cell { .init(position: .anewFresh, bar: .november) }
    override class var main: Bool { true }
}
