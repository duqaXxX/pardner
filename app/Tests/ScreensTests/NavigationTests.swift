// An opening asked from outside the main window (menu bar item design 3.2): the window applies `Navigation.pending` as a row of the board does, then clears it, also when the window
// appears for it. The window is hosted off screen over the board's sample; what the opening did is read from the history model, which the window drives (`history.thread`).
import AppKit
import Conversation
import DesignSystem
@testable import Screens
import SwiftUI
import XCTest

@MainActor
final class NavigationTests: XCTestCase {
    private let board = Samples.board(now: Date())
    private var windows: [NSWindow] = []
    private var conversation = ConversationModel()
    private var columns = ColumnsStore.own()

    override func tearDown() {
        windows.forEach { $0.close() }
        windows = []
    }

    private var place: ThreadPlace { ThreadPlace(channel: board.firstWaiting.channel, key: board.firstWaiting.thread) }
    private var key: HistoryModel.Key { HistoryModel.Key(channel: place.channel, thread: place.key) }
    private var history: HistoryModel { conversation.history }

    /// The window over the board's sample, opened on the channel `channel` (not the thread's own) with no thread, and `navigation` handed to it.
    private func host(navigation: Navigation, channel: Data? = nil, onBoard: Bool = false) -> NSWindow {
        _ = NSApplication.shared
        PardnerFonts.register()
        columns = .own()
        conversation = ConversationModel(reading: board.model)
        conversation.apply(.loaded)
        let root = MainWindow(model: board.model, history: conversation.history, channel: channel ?? board.channels[3], onBoard: onBoard, navigation: navigation).environment(\.columnsStore, columns)
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1440, height: 900), styleMask: [.titled], backing: .buffered, defer: false)
        window.contentView = NSHostingView(rootView: AnyView(root))
        window.isReleasedWhenClosed = false
        window.makeKeyAndOrderFront(nil)
        windows.append(window)
        return window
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

    func testAnOpeningAskedWhileTheWindowShowsOpensTheThreadInItsChannelAndIsCleared() {
        let navigation = Navigation()
        _ = host(navigation: navigation)
        XCTAssertNil(history.thread, "no thread is open before the opening")
        navigation.pending = Navigation.Opening(place: place)
        XCTAssertTrue(wait { history.thread == key }, "the window opened the thread asked, with its channel")
        XCTAssertTrue(wait { navigation.pending == nil }, "the window took the opening")
        XCTAssertEqual(history.shown, place.channel, "the channel of the thread shows, as a board row's opening shows it")
    }

    func testAnOpeningAskedBeforeTheWindowAppearsIsAppliedWhenItAppears() {
        let navigation = Navigation()
        navigation.pending = Navigation.Opening(place: place)
        _ = host(navigation: navigation)
        XCTAssertTrue(wait { history.thread == key }, "a window that appears for the opening opens the thread")
        XCTAssertTrue(wait { navigation.pending == nil })
    }

    func testASecondOpeningMovesTheWindowToItsThread() throws {
        let navigation = Navigation()
        _ = host(navigation: navigation)
        navigation.pending = Navigation.Opening(place: place)
        XCTAssertTrue(wait { history.thread == key })
        let other = try XCTUnwrap(board.model.channels.flatMap { id, channel in channel.threads.values.filter { $0.isSession && $0.key != place.key }.map { ThreadPlace(channel: id, key: $0.key) } }.first)
        navigation.pending = Navigation.Opening(place: other)
        XCTAssertTrue(wait { history.thread == HistoryModel.Key(channel: other.channel, thread: other.key) }, "the second opening replaced the first")
        XCTAssertTrue(wait { navigation.pending == nil })
    }

    /// `#channel` on a panel's row is the board's `Go to #channel` (the review of unit U1, C4): the thread opens and the channel shows, the board left.
    func testAnOpeningInTheChannelLeavesTheBoardForTheChannelAndOpensTheThread() {
        let navigation = Navigation()
        _ = host(navigation: navigation, onBoard: true)
        XCTAssertTrue(wait { history.onBoard }, "the window starts on the board")
        navigation.pending = Navigation.Opening(place: place, inChannel: true)
        XCTAssertTrue(wait { history.thread == key && !history.onBoard }, "the thread opened and the board was left")
        XCTAssertEqual(history.shown, place.channel, "the channel shows")
        XCTAssertTrue(wait { navigation.pending == nil })
    }

    func testAnOpeningOfTheThreadAloneKeepsTheBoard() {
        let navigation = Navigation()
        _ = host(navigation: navigation, onBoard: true)
        XCTAssertTrue(wait { history.onBoard })
        navigation.pending = Navigation.Opening(place: place)
        XCTAssertTrue(wait { history.thread == key })
        XCTAssertTrue(history.onBoard, "a row's click opens its thread over the board, as the board's own row does")
        XCTAssertTrue(wait { navigation.pending == nil })
    }

    func testNoOpeningLeavesTheWindowAsItWas() {
        let navigation = Navigation()
        _ = host(navigation: navigation)
        RunLoop.main.run(until: Date().addingTimeInterval(0.3))
        XCTAssertNil(history.thread)
        XCTAssertNil(navigation.pending)
    }
}
