// The sessions board's views (sessions board design 2, 6 and 7, and the revision's spec, 2026-12-05): its header, the four groups of rows, `Show more`, the end row that asks the older pages, the empty board and the
// row itself. The row reads nothing of `MainWindow`: it takes the board's row, a compact flag and closures, so that the menu bar panel (#180) draws the same row.
// Every value is the prototype's (actions' sessions board prototype spec), with the app's colour tokens in place of its light greys (design, D7).
import AppKit
import Conversation
import DesignSystem
import SwiftUI

extension SessionsBoard {
    /// The board of `reading`: the channels the sidebar lists, the channels `history` holds whole and the floors it reads. Without a history (the samples) every channel is whole. `readMarks` and `drawn`
    /// are the unread dot's (`init(model:channels:done:floors:now:readMarks:drawn:)`).
    init(reading: ReadingModel, history: HistoryModel?, now: Date, readMarks: ReadMarks? = nil, drawn: ThreadPlace? = nil) {
        let channels = MainWindow.ordered(reading)
        self.init(model: reading, channels: channels, done: Set(channels.filter { history?.holdsFirst(HistoryModel.Key(channel: $0)) ?? true }), floors: history?.floors ?? [:], now: now, readMarks: readMarks, drawn: drawn)
    }

    /// The count on the sidebar's `Sessions` entry: the sum of the channels' badges, which a board's `waitingTotal` is, without the rows (the window builds those only while the board shows).
    static func waitingTotal(in reading: ReadingModel) -> Int {
        MainWindow.ordered(reading).reduce(0) { $0 + (reading.channels[$1].flatMap(Sidebar.waitingCount) ?? 0) }
    }

    /// What the board go reads of the board (`HistoryModel.board`), from the live reading.
    static func inputs(history: HistoryModel, now: Date) -> HistoryModel.BoardInputs {
        let reading = history.reading()
        let board = SessionsBoard(reading: reading, history: history, now: now)
        return HistoryModel.BoardInputs(channels: MainWindow.ordered(reading), shownEnded: board.endedLoaded, recent: board.recent.count, recentComplete: board.recentComplete, horizonChannel: board.horizonChannel)
    }

    var isEmpty: Bool { waiting.isEmpty && running.isEmpty && recent.isEmpty && ended.isEmpty }
}

/// The clock the board's groups are cut by: `content` is built with the real time and again at every minute's tick, so that a row older than six hours moves from Recent to Ended with no message (a fixed `now`, the
/// screenshots', does not tick). The minute is the row times' own tick (`RowTime`): a row crosses within a minute of its sixth hour.
struct BoardClock<Content: View>: View {
    let now: Date?
    @ViewBuilder let content: (Date) -> Content

    static var interval: TimeInterval { 60 }

    var body: some View {
        if let now { content(now) } else {
            TimelineView(.periodic(from: .now, by: Self.interval)) { content($0.date) }
        }
    }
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

/// Where a row's words come from: the reading names the channel and the bot, `icons` carry the bot's mark, `now` is the clock the times count from (nil is the real one; the screenshots fix it), and
/// `sections` name the sidebar's sections the channel sits in (nil where the window has none: the samples).
struct SessionRowLook {
    let model: ReadingModel
    let icons: [Data: NSImage]
    var now: Date?
    var sections: SectionsModel?
}

/// What a row does, as closures that read when the row draws: the click, the card the detail opens, the answer buttons while the card would show them, and Stop.
struct SessionRowActions {
    /// What the answer buttons say and whether they can be pressed: the card's own controls (`RequestCardModel.controls`), and a reply already on its way.
    struct Answers {
        let primary: RequestControl
        let secondary: RequestControl?
        let sending: Bool
    }

    let open: () -> Void
    /// Opens the row's channel at its thread, which `#channel` on the row does; nil where the row has no channel to go to (the channel is then only drawn).
    var openChannel: (() -> Void)?
    /// The card of the row's request, which the detail's popover draws; nil where the row has no answers.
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
    static func of(_ row: SessionsBoard.Row, composers: Composers?, open: @escaping () -> Void, openChannel: (() -> Void)? = nil) -> SessionRowActions {
        var actions = SessionRowActions(open: open, openChannel: openChannel)
        guard let composers, !row.group.isEnded else { return actions }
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
                if case .sending = card.phase { return Answers(primary: controls.primary, secondary: controls.secondary, sending: true) }
                return Answers(primary: controls.primary, secondary: controls.secondary, sending: false)
            }
            actions.answer = { primary in if primary { card.primary() } else { card.secondary() } }
        default: break
        }
        return actions
    }
}

/// The board's groups (waiting, running, recent, ended), each a heading over its rows, then the end row; or the empty board, or a spinner while the first pages are read.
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
    /// The thread panel is open: Stop is its icon alone.
    let compact: Bool
    let open: (SessionsBoard.Row) -> Void
    let show: (Data) -> Void
    /// `#channel` on a row was clicked: the row's channel opens at its thread, as `Go to #channel` in the panel does.
    var goToChannel: (SessionsBoard.Row) -> Void = { _ in }
    /// The link under the folded group (`Show more`, `Show N more`) was clicked: every loaded ended row shows, and the end row is mounted. The board leaving the screen folds the group again, since the view goes with it.
    @State private var showsAllEnded = false
    /// The row the arrow keys moved to, which Return opens; nil while they have not moved it (the chosen row, the panel's thread, is the selection then) and after a row opened.
    @State private var picked: ThreadPlace?
    /// The keyboard is in the list: a view that holds the focus gets the arrows and Return, and a text field or the composer, which hold it themselves, keep theirs. Esc is not handled here: it goes on to
    /// the window's `onExitCommand`, which closes the panel.
    @FocusState private var focused: Bool

    /// The space between two rows of a group (8, hand test 2 of 2026-12-06); a row stays 48 high.
    static let rowGap: CGFloat = 8

    /// The list's widest content: the rows stay readable on a wide window.
    static let listWidth: CGFloat = 960

    var body: some View {
        Group {
            if board.isEmpty { emptyBoard } else { list }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(PardnerColor.bg)
    }

    /// The first pages are not read (and the link has not stopped). The empty board waits for them, so that it does not flash before the rows; a later go shows the end row's spinner.
    private var reading: Bool { history?.readsFirstPages(of: channels) ?? false }

    /// The history has pages left to load, so that the ended count is a part and not the total.
    private var historyHasMore: Bool { history?.boardHasMore(horizon: board.horizonChannel, channels: channels) ?? false }

    private var list: some View {
        ScrollViewReader { proxy in
            AppScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    group("Waiting for you", board.waiting, of: board.waiting.count, first: true)
                    group("Running", board.running, of: board.running.count, first: board.waiting.isEmpty)
                    group("Recent", board.recent, of: board.recentCount, first: board.waiting.isEmpty && board.running.isEmpty)
                    group("Ended", showsAllEnded ? board.ended : Array(board.collapsedEnded), of: board.endedCount(more: historyHasMore), first: board.waiting.isEmpty && board.running.isEmpty && board.recent.isEmpty)
                    showMore
                    // Before the click no end row is mounted: scrolling to the end of ten rows would load further pages for rows nobody asked to see. Ten rows or fewer have no link, so the row stands as it did.
                    if showsAllEnded || board.endedHidden == 0 { end }
                }
                .frame(maxWidth: Self.listWidth, alignment: .leading)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.vertical, 20).padding(.horizontal, 12)
            }
            .onChange(of: picked) { _, place in
                if let row = place.flatMap({ place in board.visible(showingAllEnded: showsAllEnded).first { $0.location == place } }) { proxy.scrollTo(row.id) }
            }
        }
        // The keys are a sibling's, not the rows' ancestor's: a key typed in a row's popover (the request's card) goes up the views that present it, and a handler above the rows would take it.
        .background {
            Color.clear.focusable().focused($focused).focusEffectDisabled()
                .onKeyPress(.upArrow) { move(-1) }
                .onKeyPress(.downArrow) { move(1) }
                .onKeyPress(.return, phases: .down) { _ in openSelected() }
        }
        // The arrows work from the first look, unless the keyboard is already in a text field; and when the panel closes (Esc, its button) the keys come back to the list.
        .onAppear { takeFocus() }
        .onChange(of: chosen) { _, now in
            picked = nil
            if now == nil { takeFocus() }
        }
        // A row the arrows moved to that leaves the rows on screen (a session ended, or a row crossed from Recent to Ended, and pushed it past Ended's tenth place; the board went away from it) is no selection: the band goes back to the panel's thread, and Return has no row to open.
        .onChange(of: board.visible(showingAllEnded: showsAllEnded).map(\.location)) { _, rows in
            if let place = picked, !rows.contains(place) { picked = nil }
        }
    }

    /// The selection the band shows: the row the arrows moved to, else the panel's thread.
    private var selected: ThreadPlace? { picked ?? chosen }

    private func takeFocus() {
        if !Self.typing { focused = true }
    }

    /// Whether the window's keyboard is in a text field or a composer, whose keys are theirs.
    private static var typing: Bool { (NSApp.keyWindow?.firstResponder as? NSTextView)?.isEditable == true }

    private func move(_ step: Int) -> KeyPress.Result {
        let rows = board.visible(showingAllEnded: showsAllEnded).map(\.location)
        guard let next = SessionsBoard.moved(from: selected, by: step, in: rows) else { return .ignored }
        picked = next
        return .handled
    }

    private func openSelected() -> KeyPress.Result {
        guard let place = picked, let row = board.visible(showingAllEnded: showsAllEnded).first(where: { $0.location == place }) else { return .ignored }
        picked = nil
        open(row)
        return .handled
    }

    /// The link under the ended rows that are not shown, as far left as the rows' titles (12 of padding, the 16 point icon and the gap), with a small progress beside it while a board go runs: folded, the
    /// group has no end row, which is where the go shows otherwise.
    @ViewBuilder private var showMore: some View {
        if !showsAllEnded, let words = board.showMoreWords(more: historyHasMore) {
            HStack(spacing: 8) {
                Button { showsAllEnded = true } label: {
                    Text(words).font(PardnerFont.ui(size: 13, weight: .semibold)).foregroundStyle(PardnerColor.brandText).contentShape(Rectangle())
                }
                .buttonStyle(.clickable)
                if history?.isBoardAsking == true { ProgressView().controlSize(.small).accessibilityLabel("Loading older sessions") }
            }
            .padding(.leading, 40).padding(.top, 10)
        }
    }

    /// A heading with the group's count beside it, over its rows; 22 points above it but the first. `of` is the group's whole count, which the rows shown may be fewer than; nil when it is not known (Recent while its
    /// set is incomplete, the ended group while the history has more to load), and the heading stands alone.
    @ViewBuilder private func group(_ title: String, _ rows: [SessionsBoard.Row], of count: Int?, first: Bool) -> some View {
        if !rows.isEmpty {
            BoardGroupHeading(title: title, count: count, first: first)
            ForEach(rows) { row in
                // The room between two rows is outside the row, so that the band, the hover and the click stay on the 48 points of the row itself.
                SessionRowView(row: row, compact: compact, actions: .of(row, composers: composers, open: { focused = true; picked = nil; open(row) }, openChannel: { goToChannel(row) }), look: look, chosen: selected == row.location)
                    .padding(.top, row.id == rows[0].id ? 0 : Self.rowGap)
            }
        }
    }

    @ViewBuilder private var end: some View {
        if let history { BoardEndRow(history: history, channels: channels, shown: board.endedLoaded) }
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

/// A group's heading with its count beside it, 22 points above it but the first; the menu bar panel draws the same.
struct BoardGroupHeading: View {
    let title: String
    let count: Int?
    let first: Bool

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text(title).font(PardnerFont.ui(size: 13, weight: .semibold))
            if let count { Text("\(count)").font(PardnerFont.ui(size: 13, weight: .semibold)).foregroundStyle(PardnerColor.muted) }
        }
        .frame(minHeight: 18)
        .padding(.horizontal, 12).padding(.bottom, 6).padding(.top, first ? 0 : 22)
        .accessibilityElement(children: .combine).accessibilityAddTraits(.isHeader)
    }
}

/// The end of the ended group, like `OlderRow`: a spinner while a board go runs, nothing once every listed channel holds its first message, else an empty row whose appearance asks the
/// next go (design 4.3). Made again when the ended sessions loaded grow or a channel is listed or unlisted (`.id`), so that a list that grew with the row still on screen, or a channel that arrived over
/// the empty board, asks again; the old one disappears after the new appears, which `HistoryModel` counts.
struct BoardEndRow: View {
    let history: HistoryModel
    let channels: [Data]
    /// The ended sessions loaded (Recent's and Ended's).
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
        .onAppear { history.reachedBoardEnd(shown: shown) }
        .onDisappear { history.leftBoardEnd() }
        .id(Made(shown: shown, channels: channels))
    }
}

/// A session's row (revision spec, C to F): the state's icon, the title (with the dot of an unread reply) over the line of sections, `#channel`, bot and detail, the pill when it adds to the state, the buttons
/// and the time. A click anywhere on it opens the thread; the detail of a command approval opens the request's card instead, and `#channel` opens the channel where the row can.
struct SessionRowView: View {
    let row: SessionsBoard.Row
    /// The thread panel is open (or the menu bar panel): Stop is its icon alone.
    let compact: Bool
    let actions: SessionRowActions
    let look: SessionRowLook
    var chosen = false

    /// The request the popover was opened for, from the detail; the popover shows only while the row still holds it.
    @State private var wholeFor: MessageRef?

    /// The gap between the row's parts: 12. With the panel open at the window's least width a command approval's row has 396 points, 12 to 26 short of the icon, the pill, three buttons and the time column
    /// even with the title block at nothing: the pill gives way there (`roomForPill`), and the gaps are 8, the buttons' own padding (`RowButton`) 8 and the space between them 4, so that the time column stays whole
    /// at the row's right end and the title block keeps `commandLeast` for the detail's text. Between the title block and what follows it the space is `detailGap`, wider than this gap.
    private var gap: CGFloat { compact ? 8 : 12 }

    /// The space between the title block, whose detail may be cut, and what follows it: the pill, or the buttons when there is no pill (16, hand test 2 of 2026-12-06; it was the row's own gap, 8 with the panel open and 12 otherwise).
    static let detailGap: CGFloat = 16

    /// The time column's least width, the last element of every row; a longer time (`Dec 30, 2025`) widens it, since the spec never truncates a time.
    static let timeWidth: CGFloat = 72

    /// The room the detail's own text keeps in every row, after the separator and the tool that stand before it (both fixed): about eight characters of the monospace face and the ellipsis, 8 x 7.2 and
    /// 7.2 points (JetBrains Mono 12, measured with CoreText on 2026-12-05). A command approval's text is the owner's only sight of what Allow allows on the row, and the button to its card, so that it
    /// never gives way below this, and the channel and the bot give way before it does. Round 1 kept 60 points for the whole detail: the separator (10.0) and `Bash ` (30.3) took 40 of them and left one character.
    static let commandLeast: CGFloat = 65

    /// The most a tool's name takes before the command: a name wider is cut with an ellipsis, so that the separator, the tool and `commandLeast` fit the 120 points the title block's text has at the least window
    /// with the panel open (its 128, less the 8 of padding that keep `detailGap` before Allow, Deny, Stop and the time): 10.0 + 45 + 65 = 120. With 60 the gap before Allow was 1 point, hand test 2 of 2026-12-06.
    /// It holds in a compact row, the narrow one; a full row keeps `leadMostWide`, so that `WebFetch` and `TodoWrite` (59 points) stay whole where there is room.
    static let leadMost: CGFloat = 45, leadMostWide: CGFloat = 60

    /// The width the tool's name is given: its own, in the line's face (Inter 12), up to `leadMost` in a compact row and `leadMostWide` in a full one; fixed, so that no other part of the line takes it.
    static func leadWidth(_ text: String, compact: Bool) -> CGFloat {
        let line = CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: [.font: PardnerFont.uiCT(size: 12, weight: .regular)]))
        return min(ceil(CGFloat(CTLineGetTypographicBounds(line, nil, nil, nil))) + 1, compact ? leadMost : leadMostWide)
    }

    /// The room the title block must have for a compact row to draw its pill: below it the pill gives way, before anything else does.
    static let roomForPill: CGFloat = 200

    /// Whether the popover opened for `shown` is on screen for a row that holds `request` now: never for another request than the one it was opened for, so that an answer in it cannot
    /// reach the next request when the oldest one is answered elsewhere.
    static func presents(_ shown: MessageRef?, for request: MessageRef?) -> Bool { shown != nil && shown == request }

    var body: some View {
        Group {
            if compact, row.chip.isPill {
                // The pill gives way first: the row without it is the last choice, which a row that does not fit either takes too.
                ViewThatFits(in: .horizontal) { line(pill: true); line(pill: false) }
            } else {
                line(pill: row.chip.isPill)
            }
        }
        .padding(.horizontal, 12).padding(.vertical, 4).frame(minHeight: 48)
        .background {
            // The whole row is the button, with the pointing hand: what only draws (the icon, the line under the title, the pill, the time) lets the click through to it (a view in front takes
            // the hit of one behind it); the title's, the detail's and the buttons' own clicks stay theirs.
            Button(action: actions.open) {
                RoundedRectangle(cornerRadius: 10).fill(chosen ? PardnerColor.select : .clear).contentShape(RoundedRectangle(cornerRadius: 10))
            }
            .buttonStyle(.clickable).accessibilityHidden(true)
        }
        .accessibilityElement(children: .contain)
        .accessibilityAddTraits(chosen ? .isSelected : [])
        // The card the detail opens is the row's, anchored to the detail's bounds, not the detail's own: a compact row's `ViewThatFits` draws another branch when its width changes, which is another
        // detail view, and a popover on it (with the state its `onDisappear` cleared) would close under the owner's eyes.
        .overlayPreferenceValue(DetailBounds.self) { bounds in
            GeometryReader { proxy in
                Color.clear
                    .popover(isPresented: Binding(get: { Self.presents(wholeFor, for: row.request?.ref) }, set: { if !$0 { wholeFor = nil } }),
                             attachmentAnchor: .rect(.rect(bounds.map { proxy[$0] } ?? .zero)), arrowEdge: .bottom) {
                        if let card = actions.card { RowCardPopover(card: card) }
                    }
            }
            .allowsHitTesting(false)
        }
        .onDisappear { wholeFor = nil }
        .onChange(of: row.request?.ref) { wholeFor = nil }
    }

    private func line(pill showsPill: Bool) -> some View {
        HStack(spacing: gap) {
            RowIcon(row: row).allowsHitTesting(false)
            VStack(alignment: .leading, spacing: 0) {
                Button(action: actions.open) {
                    HStack(spacing: Self.dotGap) {
                        if row.unread { Circle().fill(PardnerColor.brand).frame(width: Self.dotSize, height: Self.dotSize).accessibilityLabel("Unread reply") }
                        Text(verbatim: row.title).font(PardnerFont.ui(size: 14, weight: Self.titleWeight(of: row))).foregroundStyle(PardnerColor.text).lineLimit(1).truncationMode(.tail)
                    }
                    .frame(minHeight: 20)
                }
                .buttonStyle(.clickable)
                meta
            }
            // The ideal width is what `ViewThatFits` measures a compact row by: the room the pill needs the title block to have, else the least it keeps.
            .frame(minWidth: Self.commandLeast, idealWidth: showsPill ? Self.roomForPill : Self.commandLeast, maxWidth: .infinity, alignment: .leading)
            // The title block's detail is cut at its end, close to the pill (or the buttons): `detailGap` stands between them, the row's own gap and the rest as padding.
            .padding(.trailing, Self.detailGap - gap)
            // The pill, the buttons and the time keep their size and are placed first, so that what gives way in a narrow column is the title block, never a button, the pill or the time.
            HStack(spacing: gap) {
                if showsPill { pill.allowsHitTesting(false) }
                buttons.fixedSize(horizontal: true, vertical: false)
                RowTimeColumn(time: row.time, now: look.now).allowsHitTesting(false)
            }
            .fixedSize(horizontal: true, vertical: false).layoutPriority(1)
        }
    }

    /// The line under the title: the sections the channel sits in, `#channel`, the bot and the detail, one dot between the last three. In a narrow column the detail gives way first, down to `commandLeast` for its
    /// own text; then the sections (cut at their end, to nothing), then the bot's name, then the channel's. So a wide row shows the path whole and cuts a long command, which the card behind it shows whole.
    private var meta: some View {
        let path = look.sections?.path(of: row.channel) ?? []
        return HStack(spacing: 0) {
            if !path.isEmpty {
                Text(verbatim: Self.pathWords(path)).lineLimit(1).allowsHitTesting(false)
            }
            channel
            if let bot = row.bot {
                Text(verbatim: Self.dot + Naming.sender(bot, in: look.model)).lineLimit(1).layoutPriority(1).allowsHitTesting(false)
            }
            if let detail = row.detail { detailView(detail).layoutPriority(-1) }
        }
        .font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted)
        .frame(minHeight: 17)
    }

    /// The section names from the top level down, each followed by an arrow, so that `Personal › Pardner › ` stands before `#demo` and the arrow is cut with its section.
    static func pathWords(_ sections: [String]) -> String { sections.map { $0 + " \u{203A} " }.joined() }

    /// The title's weight: 600 while the session waits or runs, and for an ended one with a reply not read; 400 for an ended one read.
    static func titleWeight(of row: SessionsBoard.Row) -> InterWeight { !row.group.isEnded || row.unread ? .semibold : .regular }

    /// The dot of an unread reply, 7 points (spec C), and the gap between it and the title.
    static let dotSize: CGFloat = 7, dotGap: CGFloat = 6

    /// `#channel` in `brandText`: a button that opens the channel at the session where the row can (`openChannel`), else only drawn, so that a click on it is the row's own.
    @ViewBuilder private var channel: some View {
        let name = Naming.channel(row.channel, in: look.model)
        let text = Text(verbatim: name).font(PardnerFont.ui(size: 12, weight: .semibold)).foregroundStyle(PardnerColor.brandText).lineLimit(1)
        if let openChannel = actions.openChannel {
            Button(action: openChannel) { text }
                .buttonStyle(.clickable).layoutPriority(2).help("Go to " + name).accessibilityHint("Open the channel at this session")
        } else {
            text.layoutPriority(2).allowsHitTesting(false)
        }
    }

    private static let dot = " \u{00B7} "

    /// The detail in the line's own colours: a waiting row's request in the text colour, the rest muted. The separator and the tool stand in their own `Text`s, which never give way (the tool is cut only
    /// when it alone is wider than the row can spare), and the text after them keeps `commandLeast` points and is cut at its end: the channel and the bot, which have the higher priority, are cut to leave them.
    /// A command approval's is a button that opens the request's card; VoiceOver reads the command itself, the button's work being its hint.
    @ViewBuilder private func detailView(_ detail: SessionsBoard.Detail) -> some View {
        let ink = row.group == .waiting ? PardnerColor.text : PardnerColor.muted
        let words = HStack(spacing: 0) {
            Text(verbatim: Self.dot).lineLimit(1).fixedSize()
            if let lead = detail.lead {
                Text(verbatim: lead + " ").foregroundStyle(ink).lineLimit(1).truncationMode(.tail).frame(width: Self.leadWidth(lead + " ", compact: compact), alignment: .leading)
            }
            Text(verbatim: detail.text).font(detail.monospaced ? PardnerFont.mono(size: 12, weight: .regular) : PardnerFont.ui(size: 12, weight: .regular))
                .foregroundStyle(ink).lineLimit(1).truncationMode(.tail)
                .frame(minWidth: Self.commandLeast, alignment: .leading)
        }
        if actions.card != nil {
            Button { wholeFor = row.request?.ref } label: { words.contentShape(Rectangle()) }
                .buttonStyle(.clickable).help("Show the whole request")
                .accessibilityLabel(Text(verbatim: Self.spoken(detail))).accessibilityHint("Show the whole request")
                .anchorPreference(key: DetailBounds.self, value: .bounds) { $0 }
        } else {
            words.accessibilityElement(children: .combine).allowsHitTesting(false)
        }
    }

    /// What VoiceOver reads for a detail: its tool, if any, and its text.
    static func spoken(_ detail: SessionsBoard.Detail) -> String { [detail.lead, detail.text].compactMap { $0 }.joined(separator: " ") }

    private var pill: some View {
        let (ground, ink) = Self.colors(of: row.chip)
        return Text(row.chip.rawValue).font(PardnerFont.ui(size: 12, weight: .semibold)).foregroundStyle(ink).lineLimit(1).fixedSize()
            .padding(.horizontal, 9).frame(height: 22).background(ground, in: Capsule())
    }

    /// The pill's ground and text colours.
    static func colors(of chip: SessionsBoard.Chip) -> (Color, Color) {
        switch chip {
        case .needsApproval, .asked, .needsSetup, .asksToSend, .asksToTakeOver, .waiting: (PardnerColor.agentSoft, PardnerColor.agentText)
        case .running, .queued: (PardnerColor.brandSoft, PardnerColor.brandText)
        case .ended: (PardnerColor.raised, PardnerColor.text)
        case .interrupted: (PardnerColor.delBg, PardnerColor.delText)
        case .notRun: (PardnerColor.raised, PardnerColor.muted)
        }
    }

    /// Allow and Deny (or Run and Don't run) while the card would show them, then Stop; an ended row has none. Every permission and `!command` approval has Allow on the row, whatever the request or the command's length: the detail beside
    /// it opens the request's card with the whole of it, which keeps its own buttons. A question has Stop alone.
    @ViewBuilder private var buttons: some View {
        let answers = actions.answers()
        HStack(spacing: compact ? 4 : 6) {
            if let answers {
                RowButton(title: answers.primary.title, kind: .primary, compact: compact, enabled: answers.primary.enabled && !answers.sending) { actions.answer(true) }
                if let second = answers.secondary {
                    RowButton(title: second.title, kind: .secondary, compact: compact, enabled: second.enabled && !answers.sending) { actions.answer(false) }
                }
            }
            if let stop = actions.stop {
                SessionStopButton(compact: compact, enabled: actions.canStop(), action: stop)
            }
        }
    }
}

/// The bounds of the detail button of a command approval, which the row's popover is anchored to.
private struct DetailBounds: PreferenceKey {
    static let defaultValue: Anchor<CGRect>? = nil
    static func reduce(value: inout Anchor<CGRect>?, nextValue: () -> Anchor<CGRect>?) { value = value ?? nextValue() }
}

/// One of the row's answer buttons, 28 high (prototype spec, section 4): Allow on `brand`, Deny bordered.
private struct RowButton: View {
    enum Kind: Equatable { case primary, secondary }

    let title: String
    let kind: Kind
    /// The thread panel is open: 8 points of padding at each side of the word in place of 12.
    let compact: Bool
    let enabled: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) { label.fixedSize().contentShape(Rectangle()) }
            .buttonStyle(.clickable).disabled(!enabled)
            .help(title).accessibilityLabel(title)
    }

    private var label: some View {
        Text(verbatim: title).font(PardnerFont.ui(size: 12, weight: .semibold))
            .foregroundStyle(kind == .primary ? PardnerColor.brandInk : PardnerColor.text)
            .padding(.horizontal, compact ? 8 : 12).frame(height: 28)
            .background(kind == .primary ? PardnerColor.brand : PardnerColor.surface, in: RoundedRectangle(cornerRadius: 7))
            .overlay { if kind != .primary { RoundedRectangle(cornerRadius: 7).stroke(PardnerColor.composerLine) } }
            .opacity(enabled ? 1 : 0.5)
    }
}

/// Stop, the one look of the board's row and the thread panel's status row (revision spec, F): bordered, a small square and the word, 28 high; `compact` (the thread panel is open beside the board) is the
/// square alone, 28 by 28, with the word as its tooltip.
struct SessionStopButton: View {
    var compact = false
    let enabled: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) { label.fixedSize().contentShape(Rectangle()) }
            .buttonStyle(.clickable).disabled(!enabled)
            .help("Stop").accessibilityLabel("Stop the session")
    }

    private var label: some View {
        HStack(spacing: 6) {
            RoundedRectangle(cornerRadius: 1.5).frame(width: 10, height: 10).accessibilityHidden(true)
            if !compact { Text("Stop").font(PardnerFont.ui(size: 12, weight: .semibold)) }
        }
        .foregroundStyle(PardnerColor.text)
        .padding(.horizontal, compact ? 0 : 12)
        .frame(width: compact ? 28 : nil, height: 28)
        .overlay { RoundedRectangle(cornerRadius: 7).stroke(PardnerColor.composerLine) }
        .opacity(enabled ? 1 : 0.5)
    }
}

/// The popover the detail of a command approval opens (#358): the request's own card, the view the thread panel draws for it, so that the owner sees what the card shows (the whole command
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
        AppScrollView {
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
        case .recent, .ended: row.chip.rawValue
        }
    }
}

/// A row's time, with no prefix: the turn's length, how long it has waited or when it ended; ticking every second while a turn is counted and every minute otherwise; a fixed `now` (the screenshots) does not tick.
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

/// A row's time as the row's last column: `SessionRowView.timeWidth` wide at least, the words at the right, wider when they are.
struct RowTimeColumn: View {
    let time: SessionsBoard.Time
    let now: Date?

    var body: some View {
        RowTime(time: time, now: now).fixedSize(horizontal: true, vertical: false).frame(minWidth: SessionRowView.timeWidth, alignment: .trailing)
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
