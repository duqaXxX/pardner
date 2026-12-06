// PROBE for issue #397, never merged: which candidate fix makes the thread open and stay at its end where no system scroll bar takes width (the macOS 15 and macOS 26
// runners). One switch, `fix`, read by `AppScrollView` for a scroll view made with an `end` (the thread's) and by `ThreadPanel`; with `.none` nothing changes. The
// grid's tests (`ThreadEndGridTests`) set it where each case builds its panel. The log lines are written only where `PARDNER_SCROLL_GRID` is set.
import Foundation

@MainActor enum ScrollProbe {
    enum Fix: String { case none, system, repin, kick, rewidth, eager }
    static var fix = Fix.none
    /// The test window is put on screen (read by the tests' `ScrollHost`).
    static var shown = false

    /// Whether the log is written: the grid's job and a run by hand set the variable.
    static let logging = ProcessInfo.processInfo.environment["PARDNER_SCROLL_GRID"] != nil

    /// One line of the log, written at once to standard error, where XCTest writes its own lines: one stream with no buffer keeps the lines in order, and a test
    /// that traps takes none with it.
    static func log(_ line: @autoclosure () -> String) {
        guard logging else { return }
        FileHandle.standardError.write(Data((line() + "\n").utf8))
    }

    /// Milliseconds since `start`, for the time column of a line.
    static func ms(since start: ContinuousClock.Instant) -> Int {
        let d = ContinuousClock.now - start
        return Int(d.components.seconds * 1000 + d.components.attoseconds / 1_000_000_000_000_000)
    }
}
