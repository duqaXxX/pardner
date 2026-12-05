// The sessions board's views (sessions board design 2, 6 and 7): its header, the three groups of rows, the end row that asks the older pages, the empty board and the
// row itself. The row reads nothing of `MainWindow`: it takes the board's row, a compact flag and closures, so that the menu bar panel (#180) draws the same row.
// Every value is the prototype's (actions' sessions board prototype spec), with the app's colour tokens in place of its light greys (design, D7).
import Conversation
import DesignSystem
import SwiftUI

extension SessionsBoard {
    /// The board of `reading`: the channels the sidebar lists, the channels `history` holds whole and the floors it reads. Without a history (the samples) every channel is whole.
    init(reading: ReadingModel, history: HistoryModel?, now: Date) {
        let channels = MainWindow.ordered(reading)
        self.init(model: reading, channels: channels, done: Set(channels.filter { history?.holdsFirst(HistoryModel.Key(channel: $0)) ?? true }), floors: history?.floors ?? [:], now: now)
    }

    /// The count on the sidebar's `Sessions` entry: the sum of the channels' badges, which a board's `waitingTotal` is, without the rows (the window builds those only while the board shows).
    static func waitingTotal(in reading: ReadingModel) -> Int {
        MainWindow.ordered(reading).reduce(0) { $0 + (reading.channels[$1].flatMap(Sidebar.waitingCount) ?? 0) }
    }

    /// What the board go reads of the board (`HistoryModel.board`), from the live reading.
    static func inputs(history: HistoryModel, now: Date) -> HistoryModel.BoardInputs {
        let reading = history.reading()
        let board = SessionsBoard(reading: reading, history: history, now: now)
        return HistoryModel.BoardInputs(channels: MainWindow.ordered(reading), shownEnded: board.ended.count, horizonChannel: board.horizonChannel)
    }

    var isEmpty: Bool { waiting.isEmpty && running.isEmpty && ended.isEmpty }
}

/// The header over the board, as high as a channel's: `Sessions` and the summary, which the board's model words.
struct BoardHeader: View {
    let summary: String

    var body: some View {
        HStack(spacing: 12) {
            Text("Sessions").font(PardnerFont.title).lineLimit(1)
            Text(verbatim: summary).font(PardnerFont.ui(size: 13, weight: .regular)).foregroundStyle(PardnerColor.muted).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.horizontal, 24).frame(height: PardnerMetrics.channelHeaderHeight)
        .background(PardnerColor.frame)
        .movesWindow()
        .overlay(alignment: .bottom) { Rectangle().fill(PardnerColor.line).frame(height: 1) }
    }
}

/// Where a row's words come from: the reading names the channel and the bot, `icons` carry the bot's mark, and `now` is the clock the times count from (nil is the real one; the screenshots fix it).
struct SessionRowLook {
    let model: ReadingModel
    let icons: [Data: NSImage]
    var now: Date?
}

/// What a row does, as closures that read when the row draws: the click, the answer buttons while the card would show them, and Stop.
struct SessionRowActions {
    /// What the answer buttons say and whether they can be pressed: the card's own controls (`RequestCardModel.controls`), and a reply already on its way.
    struct Answers {
        let primary: RequestControl
        let secondary: RequestControl?
        let sending: Bool
        /// The card is a plain command (`RequestCardModel.isPlainCommand`): Allow or Run stays on the row while the command is whole on it; any other request has an icon in its place.
        var plain = false
    }

    let open: () -> Void
    /// The card of the row's request, which the icon's popover draws; nil where the row has no answers.
    var card: RequestCardModel?
    var answers: () -> Answers? = { nil }
    /// Presses the card's first button (`true`) or its second.
    var answer: (Bool) -> Void = { _ in }
    /// Sends `/stop`; nil where the row has no composer to send it.
    var stop: (() -> Void)?
    var canStop: () -> Bool = { true }

    /// The actions of `row` over `composers`: the card of its request answers a permission and a shell command, and `/stop` goes through the session's composer.
    /// An ended row, and a window with no pairing, have neither.
    @MainActor
    static func of(_ row: SessionsBoard.Row, composers: Composers?, open: @escaping () -> Void) -> SessionRowActions {
        var actions = SessionRowActions(open: open)
        guard let composers, row.group != .ended else { return actions }
        let composer = composers.composer(channel: row.channel, thread: row.key)
        actions.stop = { composer.command("/stop") }
        actions.canStop = { composer.canCommand }
        switch row.kind {
        case .permission?, .shell?:
            guard let request = row.request else { break }
            let card = composer.card(for: request)
            actions.card = card
            actions.answers = {
                guard let controls = card.controls else { return nil }
                if case .sending = card.phase { return Answers(primary: controls.primary, secondary: controls.secondary, sending: true, plain: card.isPlainCommand) }
                return Answers(primary: controls.primary, secondary: controls.secondary, sending: false, plain: card.isPlainCommand)
            }
            actions.answer = { primary in if primary { card.primary() } else { card.secondary() } }
        default: break
        }
        return actions
    }
}

/// The board's groups, each a heading over its rows, then the end row; or the empty board, or a spinner while the first pages are read.
struct SessionsBoardView: View {
    let board: SessionsBoard
    let look: SessionRowLook
    let composers: Composers?
    /// What asks for older pages; nil where the window holds all it shows (the samples).
    let history: HistoryModel?
    /// The channels the sidebar lists, for the end row and the empty board.
    let channels: [Data]
    /// The first channel the sidebar lists, which the empty board offers to go to.
    let firstChannel: Data?
    /// The thread the panel shows, whose row is chosen.
    let chosen: ThreadPlace?
    /// The thread panel is open: the columns of a row narrow.
    let compact: Bool
    let open: (SessionsBoard.Row) -> Void
    let show: (Data) -> Void

    var body: some View {
        Group {
            if board.isEmpty { emptyBoard } else { list }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(PardnerColor.bg)
    }

    /// The first pages are not read (and the link has not stopped). The empty board waits for them, so that it does not flash before the rows; a later go shows the end row's spinner.
    private var reading: Bool { history?.readsFirstPages(of: channels) ?? false }

    private var list: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
                group("Waiting for you", board.waiting, count: true, first: true)
                group("Running", board.running, count: true, first: board.waiting.isEmpty)
                group("Ended", board.ended, count: false, first: board.waiting.isEmpty && board.running.isEmpty)
                end
            }
            .padding(.vertical, 20).padding(.horizontal, 12)
        }
    }

    /// A heading with its count (never on `Ended`, design D5) over its rows; 22 points above it but the first.
    @ViewBuilder private func group(_ title: String, _ rows: [SessionsBoard.Row], count: Bool, first: Bool) -> some View {
        if !rows.isEmpty {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(title).font(PardnerFont.ui(size: 13, weight: .semibold))
                if count { Text("\(rows.count)").font(PardnerFont.ui(size: 12, weight: .semibold)).foregroundStyle(PardnerColor.muted) }
            }
            .padding(.horizontal, 12).padding(.bottom, 6).padding(.top, first ? 0 : 22)
            .accessibilityElement(children: .combine).accessibilityAddTraits(.isHeader)
            ForEach(rows) { row in
                SessionRowView(row: row, compact: compact, actions: .of(row, composers: composers) { open(row) }, look: look, chosen: chosen == ThreadPlace(channel: row.channel, key: row.key))
            }
        }
    }

    @ViewBuilder private var end: some View {
        if let history { BoardEndRow(history: history, channels: channels, shown: board.ended.count) }
    }

    /// The spinner or the empty board's words, over the end row. The end row stays mounted when the two swap: a row made at each swap would ask the next go at each, so that a go that ended
    /// stuck would be asked again at once without end, and a spinner that unmounted the row would take away the appearance that asks a channel's first page. While the spinner shows, the row takes no room and no eye.
    private var emptyBoard: some View {
        VStack(spacing: 0) {
            if reading {
                ProgressView().controlSize(.small).frame(maxWidth: .infinity, maxHeight: .infinity).accessibilityLabel("Loading sessions")
            } else {
                empty
            }
            if let history {
                BoardEndRow(history: history, channels: channels, shown: 0)
                    .frame(height: reading ? 0 : nil).opacity(reading ? 0 : 1).accessibilityHidden(reading)
            }
        }
        .padding(.horizontal, 24).padding(.vertical, 40)
    }

    /// The prototype's empty board: the list icon, the title, the sentence and the way to the first channel.
    private var empty: some View {
        VStack(spacing: 10) {
            Image(systemName: "list.bullet").font(.system(size: 30, weight: .light)).foregroundStyle(PardnerColor.muted).accessibilityHidden(true)
            Text("No sessions yet").font(PardnerFont.display(size: 20, weight: .semibold)).padding(.top, 6)
            Text("Mention a bot in any channel to start one. Sessions from every channel that are running or waiting for you show up here.")
                .foregroundStyle(PardnerColor.muted).multilineTextAlignment(.center).frame(maxWidth: 420)
            if let firstChannel {
                Button { show(firstChannel) } label: {
                    Text("Go to " + Naming.channel(firstChannel, in: look.model)).font(PardnerFont.ui(size: 13, weight: .semibold)).foregroundStyle(PardnerColor.brandInk)
                        .padding(.horizontal, 14).frame(height: 34).background(PardnerColor.brand, in: RoundedRectangle(cornerRadius: 8)).contentShape(Rectangle())
                }
                .buttonStyle(.clickable).padding(.top, 8)
            }
        }
    }
}

/// The end of the ended group, like `OlderRow`: a spinner while a board go runs, nothing once every listed channel holds its first message, else an empty row whose appearance asks the
/// next go (design 4.3). Made again when the ended group grows or a channel is listed or unlisted (`.id`), so that a list that grew with the row still on screen, or a channel that arrived over
/// the empty board, asks again; the old one disappears after the new appears, which `HistoryModel` counts.
struct BoardEndRow: View {
    let history: HistoryModel
    let channels: [Data]
    /// The ended rows shown.
    let shown: Int

    /// What the row is made again for.
    private struct Made: Hashable {
        let shown: Int
        let channels: [Data]
    }

    var body: some View {
        Group {
            if channels.allSatisfy({ history.holdsFirst(HistoryModel.Key(channel: $0)) }) {
                EmptyView()
            } else if history.isBoardAsking {
                ProgressView().controlSize(.small).frame(maxWidth: .infinity).padding(.top, 8).accessibilityLabel("Loading older sessions")
            } else {
                Color.clear.frame(height: 1)
            }
        }
        .onAppear { history.reachedBoardEnd() }
        .onDisappear { history.leftBoardEnd() }
        .id(Made(shown: shown, channels: channels))
    }
}

/// A session's row (prototype spec, section 4): the state's icon, the title over the line of channel, bot and detail, the chip, the time and the buttons. A click anywhere on it opens the thread.
struct SessionRowView: View {
    let row: SessionsBoard.Row
    /// The narrow board, with the panel open (or the menu bar panel): shorter time and button columns, and Stop as its square alone.
    let compact: Bool
    let actions: SessionRowActions
    let look: SessionRowLook
    var chosen = false

    /// Whether the time column is drawn: false while the row is narrower than `timeLeast`.
    @State private var roomForTime = true
    /// The width the detail asks for on one line, with the detail it was measured for, and the width its slot gives it (the gap before it included); nil until measured, which counts as not whole.
    @State private var detailMeasure: Measure?
    @State private var detailRoom: CGFloat = 0
    /// The request the popover was opened for, from the icon that takes the primary button's place; the popover shows only while the row still holds it.
    @State private var wholeFor: MessageRef?

    /// The detail's gap before it, inside its slot.
    private static let detailGap: CGFloat = 8

    /// The width a detail asks for on one line. It names the detail it was measured for: a row keeps its view when its request changes, and the width of the old detail says nothing of the new one.
    struct Measure: Equatable {
        let detail: SessionsBoard.Detail
        let width: CGFloat
    }

    /// Whether part of `detail` is not on the row: it holds a line break, or the one line it asks for is wider than the room it gets, measured by the detail itself (a hidden copy that is
    /// not cut) against its slot, which the buttons do not change: the slot of the primary button keeps its width when the icon takes its place, so that the answer cannot flip back and forth.
    /// Without a measure of this very detail it is cut: an approval is never offered beside a command that may not be whole.
    static func cut(_ detail: SessionsBoard.Detail?, measure: Measure?, room: CGFloat) -> Bool {
        guard let detail else { return false }
        if detail.text.contains(where: \.isNewline) || (detail.lead?.contains(where: \.isNewline) ?? false) { return true }
        guard let measure, measure.detail == detail else { return true }
        return measure.width.rounded(.up) > room - detailGap
    }

    /// Whether the popover opened for `shown` is on screen for a row that holds `request` now: never for another request than the one it was opened for, so that an answer in it cannot
    /// reach the next request when the oldest one is answered elsewhere.
    static func presents(_ shown: MessageRef?, for request: MessageRef?) -> Bool { shown != nil && shown == request }

    private var detailCut: Bool { Self.cut(row.detail, measure: detailMeasure, room: detailRoom) }

    /// The row's width from which its time column is drawn: the fixed parts (padding 24, the icon, four gaps), the longest chip, the time and the buttons, and 100 points left for the title.
    /// Narrower, as with the thread panel open at the window's least width, the time gives way, so that the chip and the buttons stay whole inside the column.
    /// Named parts with no sum of literals: one is past the type checker's time on the macOS 15 runner's Xcode 26.3, even of five literals.
    static func timeLeast(compact: Bool) -> CGFloat {
        let padding: CGFloat = 24, icon: CGFloat = 16, gaps: CGFloat = 48, chip: CGFloat = 120, title: CGFloat = 100
        let time: CGFloat = compact ? 130 : 150
        let buttons: CGFloat = compact ? 156 : 206
        return padding + icon + gaps + chip + time + buttons + title
    }

    var body: some View {
        HStack(spacing: 12) {
            RowIcon(row: row).allowsHitTesting(false)
            VStack(alignment: .leading, spacing: 2) {
                Button(action: actions.open) {
                    Text(verbatim: row.title).font(PardnerFont.ui(size: 14, weight: .semibold)).foregroundStyle(PardnerColor.text).lineLimit(1).truncationMode(.tail)
                }
                .buttonStyle(.clickable)
                meta.allowsHitTesting(false)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            // The chip, the time and the buttons keep their size and are placed first, so that what gives way in a narrow column is the title block, never a button or the chip.
            HStack(spacing: 12) {
                chip.allowsHitTesting(false)
                if roomForTime { RowTime(time: row.time, now: look.now).frame(width: compact ? 130 : 150, alignment: .trailing).allowsHitTesting(false) }
                // A column of the prototype's width while the time shows (the columns line up across rows); the buttons' own width where they are wider (Run, Don’t run and Stop) or the time is gone.
                buttons.fixedSize(horizontal: true, vertical: false).frame(minWidth: roomForTime ? (compact ? 156 : 206) : 0, alignment: .trailing)
            }
            .fixedSize(horizontal: true, vertical: false).layoutPriority(1)
        }
        .padding(.horizontal, 12).padding(.vertical, 6).frame(minHeight: 56)
        .onGeometryChange(for: Bool.self, of: { $0.size.width >= Self.timeLeast(compact: compact) }) { roomForTime = $0 }
        .background {
            // The whole row is the button, with the pointing hand: what only draws (the icon, the line under the title, the chip, the time) lets the click through to it (a view in front takes
            // the hit of one behind it); the title's and the buttons' own clicks stay theirs.
            Button(action: actions.open) {
                RoundedRectangle(cornerRadius: 10).fill(chosen ? PardnerColor.select : .clear).contentShape(RoundedRectangle(cornerRadius: 10))
            }
            .buttonStyle(.clickable).accessibilityHidden(true)
        }
        .accessibilityElement(children: .contain)
        .accessibilityAddTraits(chosen ? .isSelected : [])
    }

    /// The line under the title: `#channel`, the bot's mark and name, and the detail (the permission's tool, its subject in monospace; a command; a question in quotes). In a narrow column the
    /// detail gives way first, whole (it is cut at its end and gone with its gap before it is a sliver), then the bot's name, then the channel's: each cut at its end.
    private var meta: some View {
        HStack(spacing: 0) {
            Text(Naming.channel(row.channel, in: look.model)).font(PardnerFont.ui(size: 12, weight: .semibold)).foregroundStyle(PardnerColor.brandText).lineLimit(1).layoutPriority(2)
            if let bot = row.bot {
                let name = Naming.sender(bot, in: look.model)
                Avatar(name: name, isBot: true, icon: look.icons[bot], size: 16).accessibilityHidden(true).padding(.leading, 8).layoutPriority(1)
                Text(verbatim: name).lineLimit(1).padding(.leading, 8).layoutPriority(1)
            }
            if let detail = row.detail {
                Color.clear.frame(minWidth: 0, maxWidth: .infinity).frame(height: 18)
                    .onGeometryChange(for: CGFloat.self, of: { $0.size.width }) { detailRoom = $0 }
                    .overlay(alignment: .leading) { detailText(detail).lineLimit(1).truncationMode(.tail).padding(.leading, Self.detailGap) }
                    .background(alignment: .leading) {
                        // Made again for each detail, so that the measure of the old one is never read for the new one.
                        detailText(detail).lineLimit(1).fixedSize().hidden().accessibilityHidden(true)
                            .onGeometryChange(for: CGFloat.self, of: { $0.size.width }) { detailMeasure = Measure(detail: detail, width: $0) }
                            .id(detail)
                    }
                    .clipped()
            }
        }
        .font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted)
        .frame(minHeight: 18)
    }

    private func detailText(_ detail: SessionsBoard.Detail) -> Text {
        let lead = detail.lead.map { Text(verbatim: $0 + " ") } ?? Text(verbatim: "")
        return lead + Text(verbatim: detail.text).font(detail.monospaced ? PardnerFont.mono(size: 12, weight: .regular) : PardnerFont.ui(size: 12, weight: .regular))
    }

    private var chip: some View {
        let (ground, ink) = Self.colors(of: row.chip)
        return Text(row.chip.rawValue).font(PardnerFont.ui(size: 12, weight: .semibold)).foregroundStyle(ink).lineLimit(1).fixedSize()
            .padding(.horizontal, 9).frame(height: 22).background(ground, in: Capsule())
    }

    /// The chip's ground and text colours.
    static func colors(of chip: SessionsBoard.Chip) -> (Color, Color) {
        switch chip {
        case .needsApproval, .asked, .needsSetup, .asksToSend, .asksToTakeOver, .waiting: (PardnerColor.agentSoft, PardnerColor.agentText)
        case .running, .queued: (PardnerColor.brandSoft, PardnerColor.brandText)
        case .ended: (PardnerColor.raised, PardnerColor.text)
        case .interrupted: (PardnerColor.delBg, PardnerColor.delText)
        case .notRun: (PardnerColor.raised, PardnerColor.muted)
        }
    }

    /// Allow, or Run, for a plain command that is whole on the row. For any other request, and for a command that is not whole, an icon takes its place and opens a popover with the request's own
    /// card: nothing is approved without all of what the card shows (#358). The primary button stays in the layout, hidden and out of the focus and the accessibility tree, so that the column keeps its width.
    @ViewBuilder private func primary(_ answers: SessionRowActions.Answers) -> some View {
        let button = RowButton(title: answers.primary.title, kind: .primary, enabled: answers.primary.enabled && !answers.sending) { actions.answer(true) }
        if !answers.plain || detailCut {
            ZStack(alignment: .trailing) {
                button.hidden().accessibilityHidden(true).disabled(true)
                RowButton(title: answers.plain ? "Show the whole command" : "Show the whole request", kind: .whole, enabled: true) { wholeFor = row.request?.ref }
                    .popover(isPresented: Binding(get: { Self.presents(wholeFor, for: row.request?.ref) }, set: { if !$0 { wholeFor = nil } }), arrowEdge: .bottom) {
                        if let card = actions.card { RowCardPopover(card: card) }
                    }
                    .onDisappear { wholeFor = nil }
                    .onChange(of: row.request?.ref) { wholeFor = nil }
            }
        } else {
            button
        }
    }

    /// Allow and Deny (or Run and Don't run) while the card would show them, then Stop; an ended row has none.
    @ViewBuilder private var buttons: some View {
        let answers = actions.answers()
        HStack(spacing: 6) {
            if let answers {
                primary(answers)
                if let second = answers.secondary {
                    RowButton(title: second.title, kind: .secondary, enabled: second.enabled && !answers.sending) { actions.answer(false) }
                }
            }
            if let stop = actions.stop {
                RowButton(title: "Stop", kind: .stop(compact: compact), enabled: actions.canStop(), action: stop)
            }
        }
    }
}

/// One of the row's buttons, 28 high (prototype spec, section 4): Allow on `brand`, Deny and Stop bordered, Stop with a filled square before its word, or the square alone; and the 28 point
/// square of the icon that shows the whole command or request (`arrow.up.left.and.arrow.down.right`, the symbol of "expand"), bordered like Deny.
private struct RowButton: View {
    enum Kind: Equatable { case primary, secondary, stop(compact: Bool), whole }

    let title: String
    let kind: Kind
    let enabled: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) { label.fixedSize().contentShape(Rectangle()) }
            .buttonStyle(.clickable).disabled(!enabled)
            .help(title).accessibilityLabel(kind == .stop(compact: false) || kind == .stop(compact: true) ? "Stop the session" : title)
    }

    /// The icon alone, as compact Stop is.
    private var square: Bool { kind == .stop(compact: true) || kind == .whole }

    private var label: some View {
        HStack(spacing: 6) {
            if case .stop = kind { RoundedRectangle(cornerRadius: 1.5).frame(width: 10, height: 10).accessibilityHidden(true) }
            if kind == .whole {
                Image(systemName: "arrow.up.left.and.arrow.down.right").font(.system(size: 11, weight: .semibold)).accessibilityHidden(true)
            } else if kind != .stop(compact: true) {
                Text(verbatim: title).font(PardnerFont.ui(size: 12, weight: .semibold))
            }
        }
        .foregroundStyle(kind == .primary ? PardnerColor.brandInk : PardnerColor.text)
        .padding(.horizontal, square ? 0 : 12)
        .frame(width: square ? 28 : nil, height: 28)
        .background(kind == .primary ? PardnerColor.brand : kind == .secondary || kind == .whole ? PardnerColor.surface : .clear, in: RoundedRectangle(cornerRadius: 7))
        .overlay { if kind != .primary { RoundedRectangle(cornerRadius: 7).stroke(PardnerColor.composerLine) } }
        .opacity(enabled ? 1 : 0.5)
    }
}

/// The popover of the icon that replaces Allow or Run (#358): the request's own card, the view the thread panel draws for it, so that the owner sees what the card shows (the whole command
/// behind Show full command, the other input, a shell command's folder, the description) and answers with the card's own buttons. It is in a scroll view that the thread supplies in the panel: a
/// command shown whole is as tall as it is, and a popover does not scroll by itself.
private struct RowCardPopover: View {
    let card: RequestCardModel
    /// The card's own focus: a card in a popover has no thread panel around it to hold it.
    @FocusState private var focus: MessageRef?
    @State private var height: CGFloat = 0

    /// The card's room before it scrolls.
    private static let tallest: CGFloat = 480

    var body: some View {
        ScrollView {
            RequestCardView(card: card, focus: $focus)
                .onGeometryChange(for: CGFloat.self, of: { $0.size.height }) { height = $0 }
        }
        .frame(width: 440, height: min(max(height, 60), Self.tallest))
        .padding(12)
    }
}

/// The spinner of a session that runs or waits to start: an arc that turns while `spins` (a running turn) and stands still while it only waits, or under Reduce Motion. It starts and stops with
/// `spins`, so that a row whose chip goes from Queued to Running, and keeps its view, begins to turn.
struct RowSpinner: View {
    let spins: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var angle = 0.0

    var body: some View {
        Circle().trim(from: 0, to: 0.75).stroke(PardnerColor.brandText, style: StrokeStyle(lineWidth: 1.8, lineCap: .round))
            .frame(width: 11, height: 11).rotationEffect(.degrees(angle)).frame(width: 16, height: 16)
            .onChange(of: spins, initial: true) { turn() }
            .onChange(of: reduceMotion) { turn() }
    }

    private func turn() {
        if spins, !reduceMotion {
            withAnimation(.linear(duration: 1).repeatForever(autoreverses: false)) { angle = 360 }
        } else {
            withAnimation(.linear(duration: 0)) { angle = 0 }
        }
    }
}

/// The state's icon, 16 points (prototype spec, section 5): a clock for a session that waits, a spinner for one that runs (still under Reduce Motion, and still while it only waits to start),
/// a check, a cross or a dash for one that ended.
private struct RowIcon: View {
    let row: SessionsBoard.Row

    var body: some View {
        icon.frame(width: 16, height: 16).accessibilityLabel(label)
    }

    @ViewBuilder private var icon: some View {
        switch row.chip {
        case .running, .queued: RowSpinner(spins: row.chip == .running)
        case .ended: mark(PardnerColor.okText, width: 2) { p in p.move(to: CGPoint(x: 3, y: 8.5)); p.addLine(to: CGPoint(x: 6.2, y: 11.5)); p.addLine(to: CGPoint(x: 13, y: 4.5)) }
        case .interrupted:
            mark(PardnerColor.delText, width: 2) { p in
                p.move(to: CGPoint(x: 4, y: 4)); p.addLine(to: CGPoint(x: 12, y: 12))
                p.move(to: CGPoint(x: 12, y: 4)); p.addLine(to: CGPoint(x: 4, y: 12))
            }
        case .notRun: mark(PardnerColor.muted, width: 2) { p in p.move(to: CGPoint(x: 4, y: 8)); p.addLine(to: CGPoint(x: 12, y: 8)) }
        default:
            ZStack {
                Circle().stroke(PardnerColor.agentText, lineWidth: 1.5).frame(width: 12, height: 12)
                mark(PardnerColor.agentText, width: 1.5) { p in p.move(to: CGPoint(x: 8, y: 4.8)); p.addLine(to: CGPoint(x: 8, y: 8)); p.addLine(to: CGPoint(x: 10, y: 9.5)) }
            }
        }
    }

    private func mark(_ color: Color, width: CGFloat, _ build: @escaping (inout Path) -> Void) -> some View {
        Path { build(&$0) }.stroke(color, style: StrokeStyle(lineWidth: width, lineCap: .round, lineJoin: .round)).frame(width: 16, height: 16)
    }

    private var label: String {
        switch row.group {
        case .waiting: "Waiting for you"
        case .running: row.chip.rawValue
        case .ended: row.chip.rawValue
        }
    }
}

/// A row's time: `Last reply …`, `Turn …` or `Sent …`, ticking every second while a turn is counted and every minute otherwise; a fixed `now` (the screenshots) does not tick.
struct RowTime: View {
    let time: SessionsBoard.Time
    let now: Date?

    var body: some View {
        if let now { text(now) } else {
            TimelineView(.periodic(from: .now, by: Self.interval(time))) { text($0.date) }
        }
    }

    /// One second for a turn, which counts seconds, a minute for the others, whose words change by the minute.
    static func interval(_ time: SessionsBoard.Time) -> TimeInterval {
        if case .turn = time { 1 } else { 60 }
    }

    @ViewBuilder private func text(_ date: Date) -> some View {
        if let words = time.words(now: date) {
            Text(verbatim: words).font(PardnerFont.ui(size: 12, weight: .regular, tabular: true)).foregroundStyle(PardnerColor.muted).lineLimit(1)
        }
    }
}

/// The thread panel's button to the thread's channel on the board: a small bar on `raised` (prototype spec, section 7).
struct GoToButton: View {
    let title: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(verbatim: title).font(PardnerFont.ui(size: 12, weight: .semibold)).foregroundStyle(PardnerColor.brandText).lineLimit(1)
                .padding(.horizontal, 8).frame(height: 26).background(PardnerColor.raised, in: RoundedRectangle(cornerRadius: 6)).contentShape(Rectangle())
        }
        .buttonStyle(.clickable)
    }
}
