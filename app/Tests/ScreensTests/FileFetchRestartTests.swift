@testable import Conversation
import Foundation
@testable import Relay
@testable import Screens
import SwiftUI
import XCTest

private final class Count: @unchecked Sendable {
    private let lock = NSLock(); private var n = 0
    var value: Int { lock.lock(); defer { lock.unlock() }; return n }
    func bump() { lock.lock(); n += 1; lock.unlock() }
}

@MainActor private func spin(_ seconds: Double) { RunLoop.main.run(until: Date().addingTimeInterval(seconds)) }

@MainActor
final class FileFetchRestartTests: XCTestCase {
    private func devices() -> DevicesModel {
        var s = DevicesState()
        func row(_ b: UInt8, _ kind: DeviceKind) -> DeviceRow {
            DeviceRow(id: Data(repeating: b, count: 32), kind: kind, label: nil, shortForm: "", adder: .none, position: Int(b), active: true, isThisMac: kind == .app, seenAt: nil,
                      onlyHolderEpochs: 0, addedWhileRemoving: false)
        }
        s.rows = [row(1, .app), row(2, .bot)]
        return DevicesModel(state: s)
    }

    /// Offline (every fetch ends `.ended` after 400 ms). The overlay's task waits to ask again; the file's window appears and its own task starts a
    /// fetch; the overlay's task is cancelled in its wait (Open in a window). Before the guard on `restarts` in `abandon`, the two tasks restarted each
    /// other: 187 fetches in 6 s.
    func testOfflineOpenInAWindowDuringTheRetryWaitStartsNoChainOfFetches() async throws {
        let calls = Count()
        let o = FileOpener(conversation: ConversationModel(reading: ReadingModel()), devices: devices(), send: { _, _ in .queued(name: Data(repeating: 3, count: 16)) },
                           fetch: { _, _ in calls.bump(); try? await Task.sleep(for: .milliseconds(400)); return .ended })
        o.retryAfter = .seconds(30)
        let content = FileWindowContent(channel: Data(repeating: 0x3F, count: 32), thread: "t", bot: Data(repeating: 2, count: 32),
                                        source: .sent(blob: Data(repeating: 7, count: 32), name: "a.txt", size: 5, type: "text/plain", at: Date(timeIntervalSince1970: 1_700_000_000)))
        await o.open(content).value
        o.show(content); o.overlayAppeared(content)
        let overlay = Task { await o.fetchWanted(content) }
        try await Task.sleep(for: .milliseconds(600)) // the overlay's fetch ended; it waits 30 s
        XCTAssertEqual(calls.value, 1)
        _ = NSApplication.shared
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 400, height: 300), styleMask: [.titled], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.contentView = NSHostingView(rootView: FileWindow(content: content, opener: o).frame(width: 400, height: 300))
        window.orderFront(nil)
        for _ in 0..<300 where calls.value < 2 { spin(0.001); try await Task.sleep(for: .milliseconds(1)) }
        XCTAssertEqual(calls.value, 2, "the window's task started its fetch")
        overlay.cancel(); o.hide(); o.overlayGone(content)
        let start = calls.value
        let end = Date().addingTimeInterval(6)
        while Date() < end { spin(0.01); try await Task.sleep(for: .milliseconds(1)) }
        let made = calls.value - start
        XCTAssertLessThanOrEqual(made, 3, "fetches in 6 s while offline, with a 30 s retry wait")
        window.contentView = nil
        window.close()
    }
}
