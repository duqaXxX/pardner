// The rules the board's views apply, without a window (sessions board design 6 and 9): what a row offers over its card and its composer, the sidebar's count, the chip colours,
// the clock's interval, and the panel a board's entry leaves open.
import AppKit
import Conversation
import DesignSystem
@testable import Relay
@testable import Screens
import SwiftUI
import XCTest

@MainActor
final class SessionsBoardViewTests: XCTestCase {
    private let now = Date(timeIntervalSince1970: 1_764_000_000)
    private var sent: [String] = []

    private func composers(_ sample: (model: ReadingModel, channels: [Data], bots: [Data], firstWaiting: (channel: Data, thread: String)), bots: Bool = true) -> Composers {
        var state = DevicesState()
        state.rows = [DeviceRow(id: Samples.alice, kind: .app, label: nil, shortForm: "", adder: .none, position: 0, active: true, isThisMac: true, seenAt: nil, onlyHolderEpochs: 0, addedWhileRemoving: false)]
        if bots {
            state.rows += sample.bots.enumerated().map { DeviceRow(id: $1, kind: .bot, label: nil, shortForm: "", adder: .none, position: $0 + 1, active: true, isThisMac: false, seenAt: nil, onlyHolderEpochs: 0, addedWhileRemoving: false) }
        }
        return Composers(conversation: ConversationModel(reading: sample.model), devices: DevicesModel(state: state)) { [self] _, draft in
            sent.append("\(draft)")
            return .queued(name: Data(repeating: 0xE1, count: 16))
        }
    }

    private func wait(_ done: () -> Bool) {
        let end = Date().addingTimeInterval(5)
        while !done(), Date() < end { RunLoop.main.run(until: Date().addingTimeInterval(0.02)) }
    }

    // MARK: what a row offers

    func testAPermissionRowOffersAllowAndDenyAndPressingThemSends() throws {
        let sample = Samples.board(now: now)
        let composers = composers(sample)
        let board = SessionsBoard(model: sample.model, channels: sample.channels, done: Set(sample.channels), floors: [:], now: now)
        let row = try XCTUnwrap(board.waiting.first { if case .permission? = $0.kind { true } else { false } })
        let actions = SessionRowActions.of(row, composers: composers, open: {})
        let answers = try XCTUnwrap(actions.answers(), "the card's controls show: the row offers them")
        XCTAssertEqual([answers.primary.title, answers.secondary?.title], ["Allow", "Deny"])
        XCTAssertFalse(answers.sending)
        XCTAssertNotNil(actions.stop, "a waiting row has Stop too")
        actions.answer(true)
        wait { !sent.isEmpty }
        XCTAssertEqual(sent.count, 1, "Allow sent the reply through the card: \(sent)")
    }

    func testAQuestionRowHasNoAnswerButtonsOnTheBoardButStillAStop() throws {
        let sample = Samples.board(now: now)
        let board = SessionsBoard(model: sample.model, channels: sample.channels, done: Set(sample.channels), floors: [:], now: now)
        let row = try XCTUnwrap(board.waiting.first { if case .question? = $0.kind { true } else { false } })
        let actions = SessionRowActions.of(row, composers: composers(sample), open: {})
        XCTAssertNil(actions.answers(), "a question is answered in its panel, which the row opens")
        XCTAssertNotNil(actions.stop)
    }

    func testAnEndedRowHasNeitherAnswersNorStop() throws {
        let sample = Samples.board(now: now)
        let board = SessionsBoard(model: sample.model, channels: sample.channels, done: Set(sample.channels), floors: [:], now: now)
        let row = try XCTUnwrap(board.ended.first)
        let actions = SessionRowActions.of(row, composers: composers(sample), open: {})
        XCTAssertNil(actions.answers())
        XCTAssertNil(actions.stop, "Stop is for a session that can still run")
    }

    func testAWindowWithNoPairingGivesRowsOnlyTheirClick() throws {
        let sample = Samples.board(now: now)
        let board = SessionsBoard(model: sample.model, channels: sample.channels, done: Set(sample.channels), floors: [:], now: now)
        for row in board.waiting + board.running {
            let actions = SessionRowActions.of(row, composers: nil, open: {})
            XCTAssertNil(actions.answers())
            XCTAssertNil(actions.stop)
        }
    }

    func testAStopIsDisabledWhereTheSessionsBotIsNotOneOfTheDevices() throws {
        let sample = Samples.board(now: now)
        let board = SessionsBoard(model: sample.model, channels: sample.channels, done: Set(sample.channels), floors: [:], now: now)
        let row = try XCTUnwrap(board.running.first)
        let withBots = SessionRowActions.of(row, composers: composers(sample), open: {})
        XCTAssertTrue(withBots.canStop())
        let without = SessionRowActions.of(row, composers: composers(sample, bots: false), open: {})
        XCTAssertFalse(without.canStop(), "nothing would be sent: the button is disabled")
        XCTAssertNil(without.answers())
    }

    func testPressingStopSendsTheStopWordThroughTheSessionsComposer() throws {
        let sample = Samples.board(now: now)
        let board = SessionsBoard(model: sample.model, channels: sample.channels, done: Set(sample.channels), floors: [:], now: now)
        let row = try XCTUnwrap(board.running.first)
        let composers = composers(sample)
        try XCTUnwrap(SessionRowActions.of(row, composers: composers, open: {}).stop)()
        wait { !sent.isEmpty }
        XCTAssertEqual(sent.count, 1)
    }

    // MARK: the rest

    func testTheSidebarsCountIsTheBoardsWithoutBuildingItsRows() {
        let sample = Samples.board(now: now)
        let board = SessionsBoard(model: sample.model, channels: sample.channels, done: Set(sample.channels), floors: [:], now: now)
        XCTAssertEqual(SessionsBoard.waitingTotal(in: sample.model), board.waitingTotal)
        XCTAssertEqual(SessionsBoard.waitingTotal(in: sample.model), 3)
        XCTAssertEqual(SessionsBoard.waitingTotal(in: ReadingModel()), 0)
    }

    func testEveryChipHasItsColoursAndTheWaitingOnesShareTheAgentsAmber() {
        let waiting: [SessionsBoard.Chip] = [.needsApproval, .asked, .needsSetup, .asksToSend, .asksToTakeOver, .waiting]
        for chip in waiting { XCTAssertEqual(SessionRowView.colors(of: chip).0, PardnerColor.agentSoft, chip.rawValue) }
        XCTAssertEqual(SessionRowView.colors(of: .running).0, PardnerColor.brandSoft)
        XCTAssertEqual(SessionRowView.colors(of: .queued).0, PardnerColor.brandSoft)
        XCTAssertEqual(SessionRowView.colors(of: .interrupted).0, PardnerColor.delBg)
        XCTAssertEqual(SessionRowView.colors(of: .notRun).1, PardnerColor.muted)
    }

    func testOnlyATurnTicksEverySecond() {
        XCTAssertEqual(RowTime.interval(.turn(since: now)), 1)
        XCTAssertEqual(RowTime.interval(.turn(since: nil)), 1)
        XCTAssertEqual(RowTime.interval(.waited(now)), 60)
        XCTAssertEqual(RowTime.interval(.ended(now)), 60)
    }

    /// The time column is 72 wide at least and the time is never cut (spec E): a date with its year (`Dec 30, 2025`) is wider than a time of the day, and the column grows to it.
    func testTheTimeColumnIs72WideAtLeastAndGrowsToALongerTime() {
        _ = NSApplication.shared
        PardnerFonts.register()
        func width<V: View>(_ view: V) -> CGFloat { NSHostingView(rootView: view).fittingSize.width }
        let farBack = SessionsBoard.Time.ended(Date(timeIntervalSince1970: 1_758_000_000)) // 2025-09-16, a year before `later`
        let later = Date(timeIntervalSince1970: 1_790_000_000)
        let long = width(RowTime(time: farBack, now: later))
        XCTAssertGreaterThan(long, SessionRowView.timeWidth, "precondition: a date with its year is wider than the column (\(long))")
        XCTAssertEqual(width(RowTimeColumn(time: farBack, now: later)), long, accuracy: 0.5, "the column is as wide as the date")
        XCTAssertEqual(width(RowTimeColumn(time: .waited(later), now: later)), SessionRowView.timeWidth, accuracy: 0.5, "a short time keeps the 72")
        XCTAssertEqual(width(RowTimeColumn(time: .turn(since: nil), now: later)), SessionRowView.timeWidth, accuracy: 0.5, "no time at all keeps the column, so that the buttons stand where they stand")
    }

    func testEnteringTheBoardClosesFilesAndGithubAndKeepsAThread() {
        XCTAssertEqual(SidePanel.afterBoardEntered(.files, openThread: "t"), .thread("t"), "back to the open thread")
        XCTAssertEqual(SidePanel.afterBoardEntered(.github, openThread: "t"), .thread("t"))
        XCTAssertNil(SidePanel.afterBoardEntered(.files, openThread: nil), "no thread: closed")
        XCTAssertNil(SidePanel.afterBoardEntered(.github, openThread: nil))
        XCTAssertEqual(SidePanel.afterBoardEntered(.thread("t"), openThread: "t"), .thread("t"))
        XCTAssertNil(SidePanel.afterBoardEntered(nil, openThread: "t"), "a panel already closed stays closed")
    }
}
