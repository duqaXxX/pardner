// The spinner of a board row (sessions board design 2, "A row"): it turns while the session runs and stands still while its prompt only waits to start, and a row whose chip goes from
// Queued to Running turns from then on. Hosted off screen: the arc's pixels are drawn twice, a moment apart.
import AppKit
import DesignSystem
@testable import Screens
import SwiftUI
import XCTest

@MainActor
final class RowSpinnerTests: XCTestCase {
    private final class Chip: ObservableObject { @Published var spins: Bool
        init(_ spins: Bool) { self.spins = spins }
    }

    private struct Host: View {
        @ObservedObject var chip: Chip
        var body: some View { RowSpinner(spins: chip.spins).frame(width: 16, height: 16).background(Color.white) }
    }

    private var window: NSWindow?

    override func tearDown() {
        window?.close()
        window = nil
    }

    private func host(_ chip: Chip) -> NSHostingView<Host> {
        _ = NSApplication.shared
        let hosting = NSHostingView(rootView: Host(chip: chip))
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 16, height: 16), styleMask: [.titled], backing: .buffered, defer: false)
        window.appearance = NSAppearance(named: .aqua)
        window.isReleasedWhenClosed = false
        window.contentView = hosting
        window.makeKeyAndOrderFront(nil)
        self.window = window
        RunLoop.main.run(until: Date().addingTimeInterval(0.2))
        return hosting
    }

    /// The arc's picture, drawn as the screen would show it now (the layers' presentation values, which an animation moves).
    private func picture(_ hosting: NSView) throws -> Data {
        let rep = try XCTUnwrap(hosting.bitmapImageRepForCachingDisplay(in: hosting.bounds))
        hosting.cacheDisplay(in: hosting.bounds, to: rep)
        return try XCTUnwrap(rep.representation(using: .png, properties: [:]))
    }

    /// Whether the picture changes over a third of a second, sampled four times.
    private func turns(_ hosting: NSView) throws -> Bool {
        var seen = Set<Data>()
        for _ in 0..<4 {
            seen.insert(try picture(hosting))
            RunLoop.main.run(until: Date().addingTimeInterval(0.11))
        }
        return seen.count > 1
    }

    /// The turning is seen in `cacheDisplay`'s picture on macOS 27, where it was measured; on the CI runner's macOS 26 image the picture of a turning arc did not change
    /// (run 47490974156, 2026-12-05), so these checks run from macOS 27: below it a still picture proves neither a turning arc nor a still one.
    private func skipBelowMacOS27() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.isOperatingSystemAtLeast(OperatingSystemVersion(majorVersion: 27, minorVersion: 0, patchVersion: 0)),
                          "the arc's turning is read from cacheDisplay's picture, which did not change on the macOS 26 runner image (run 47490974156)")
    }

    func testARunningSpinnerTurns() throws {
        try skipBelowMacOS27()
        XCTAssertTrue(try turns(host(Chip(true))))
    }

    func testAQueuedSpinnerStandsStill() throws {
        try skipBelowMacOS27()
        XCTAssertFalse(try turns(host(Chip(false))))
    }

    func testASpinnerWhoseRowGoesFromQueuedToRunningTurnsFromThen() throws {
        try skipBelowMacOS27()
        let chip = Chip(false)
        let hosting = host(chip)
        XCTAssertFalse(try turns(hosting))
        chip.spins = true
        RunLoop.main.run(until: Date().addingTimeInterval(0.2))
        XCTAssertTrue(try turns(hosting), "the row's chip changed to Running: the arc turns")
        chip.spins = false
        RunLoop.main.run(until: Date().addingTimeInterval(0.2))
        XCTAssertFalse(try turns(hosting), "back to a queued prompt: it stands still")
    }
}
