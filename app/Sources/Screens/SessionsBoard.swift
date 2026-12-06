// The sessions board (sessions board design, 3 and 4.2): every session of the listed channels as a row in one of four groups, waiting for the owner,
// running, recent (ended in the last six hours) and ended, with the words and the order each group shows. A pure value over the reading model: no view, no async. The board's view and the
// menu bar panel read the same rows. Which buttons a row offers is the view's: the row carries the request message and its kind.
import Conversation
import Foundation

// Main actor: it reads the sidebar's waiting count and the request card's marks, which are the views' own.
@MainActor
struct SessionsBoard {
    enum Group: Equatable {
        case waiting, running
        /// A session that ended within `recentSpan` of the board's `now`; `ended` is one that ended before.
        case recent, ended

        /// A session at rest, in either of its two groups: no buttons on its row, and the unread dot.
        var isEnded: Bool { self == .recent || self == .ended }
    }

    /// The words of a row's state chip. `waiting` is a request this device cannot read, which still waits for the owner.
    enum Chip: String, Equatable {
        case needsApproval = "Needs approval", asked = "Asked you", needsSetup = "Needs setup", asksToSend = "Asks to send", asksToTakeOver = "Asks to take over"
        case waiting = "Waiting for you"
        case running = "Running", queued = "Queued"
        case ended = "Ended", interrupted = "Interrupted", notRun = "Not run"

        /// Whether the row draws the chip as a pill: only a state that adds to what its group and its icon say. A running, an ended or an unreadable waiting row has none.
        var isPill: Bool {
            switch self {
            case .running, .ended, .waiting: false
            default: true
            }
        }
    }

    /// The detail of a row's second line: a waiting row's request, the activity of a running one, the start of an ended one's last reply. `lead` is in the line's own font, then `text`, in monospace when `monospaced`.
    struct Detail: Hashable {
        let lead: String?
        let text: String
        let monospaced: Bool
    }

    /// The time a row shows: the turn's length, how long it has waited (for the owner, or in the queue), or when it ended.
    enum Time: Equatable {
        /// Counted from the bot's start; nil when nothing says when it began, and the row shows no time.
        case turn(since: Date?)
        case waited(Date)
        case ended(Date)

        func words(now: Date, calendar: Calendar = .autoupdatingCurrent) -> String? {
            switch self {
            case .turn(let since): since.map { Naming.elapsed(now.timeIntervalSince($0)) }
            case .waited(let date): Naming.waited(date, now: now)
            case .ended(let date): Naming.endedWords(date, now: now, calendar: calendar)
            }
        }
    }

    struct Row: Identifiable {
        /// The group is part of the identity: a `LazyVStack` that is handed the same id in another group's `ForEach` keeps the view it made for the row in the old group, drawn as it was (a
        /// stopped session under `Ended` still `Running`, with its turn counting; measured on macOS 27, 2026-12-05; a `VStack` has no such cache). A row that changes group is another item.
        struct ID: Hashable {
            let channel: Data
            let key: String
            let group: Group
        }

        let channel: Data
        let key: String
        let title: String
        let bot: Data?
        /// `recent` or `ended` for an ended session, which `regrouped(at:)` moves as time passes.
        fileprivate(set) var group: Group
        let chip: Chip
        let detail: Detail?
        let time: Time
        /// The oldest open request of a waiting row, and what it asks.
        let request: Message?
        let kind: OwnerRequest?
        /// An ended row whose thread has a reply the owner has not read and is not the thread the right column draws: the title in weight 600 and a dot before it (spec C; read marks design).
        let unread: Bool
        /// The time the recent and ended groups' order, the split between them and the horizon use: the newest reply of the session's bot, else its opening message's.
        fileprivate let at: Date
        /// The place of its channel in the list, which breaks a tie.
        fileprivate let place: Int

        var id: ID { ID(channel: channel, key: key, group: group) }
        /// The thread the row opens, which the panel's chosen band and the keyboard's selection name.
        var location: ThreadPlace { ThreadPlace(channel: channel, key: key) }
    }

    /// `recent` is never folded; `ended` holds only the rows older than `recentSpan`. Both are cut by the board's `now`.
    let waiting: [Row], running: [Row]
    private(set) var recent: [Row], ended: [Row]
    /// How far back an ended session still counts as recent (the maintainer, 2026-12-06).
    static let recentSpan: TimeInterval = 6 * 3600
    /// The ended rows the group shows before the link under it is clicked, and the count of the rest.
    static let endedFirst = 10
    var collapsedEnded: ArraySlice<Row> { ended.prefix(Self.endedFirst) }
    var endedHidden: Int { max(0, ended.count - Self.endedFirst) }

    /// Every ended session loaded, Recent's and Ended's: what the history's goes count.
    var endedLoaded: Int { recent.count + ended.count }

    /// Whether the history holds every session of the last `recentSpan`: Recent's set is complete.
    private(set) var recentComplete: Bool
    /// The clock the groups are cut by, whether a listed channel not done has no floor time yet, and the newest message of a thread whose root is not held in a channel not done (which `recentComplete` needs again at another `now`).
    private(set) var now: Date
    private let lacksFloor: Bool
    private let unrootedAt: Date?

    /// The count beside the Recent heading: only when Recent's set is complete, since the rows loaded are a part before.
    var recentCount: Int? { recentComplete ? recent.count : nil }

    /// Whether the history loaded reaches back past `now` minus `recentSpan` in every listed channel (or holds its first message), which is where the Recent set is complete. `horizon` is the newest floor
    /// time of the channels not done (nil when every one is done), `lacksFloor` that a listed channel not done has no floor time yet, so that nothing is known of how far back it reaches. A session at the horizon exactly is held.
    /// `unrootedAt` is the newest message of a thread whose root is not held, in a channel not done: that thread's session has no row until its root is paged in, and one at the span exactly is recent.
    static func recentIsComplete(horizon: Date?, lacksFloor: Bool, unrootedAt: Date?, now: Date) -> Bool {
        guard !lacksFloor else { return false }
        let cut = now.addingTimeInterval(-recentSpan)
        return (horizon.map { $0 <= cut } ?? true) && (unrootedAt.map { $0 < cut } ?? true)
    }

    /// The time of the newest message of a thread of `channel` whose root is not held: a page can end between a thread's root and its replies (a reply that came after the start, a thread the follow did not fetch whole),
    /// and a thread without its root has no row and no `lastReply` (the bot is known through the root). nil when every thread held has its root.
    private static func newestUnrooted(in channel: Channel) -> Date? {
        guard channel.threads.values.contains(where: { $0.root == nil }) else { return nil }
        return channel.messages.compactMap { m in channel.thread(of: m.ref).flatMap { $0.root == nil ? m.time : nil } }.max()
    }

    /// Whether a session whose last reply was at `at` is recent at `now`: a reply after `now` (the bot's clock runs ahead) is, and one exactly `recentSpan` back still is.
    static func isRecent(_ at: Date, now: Date) -> Bool { at >= now.addingTimeInterval(-recentSpan) }

    /// The same board at a later `now`: the rows older than `recentSpan` by then move from Recent to Ended, and Recent's completeness is read again, with no message and no page. An earlier `at` than the board's own is
    /// the board's own `now` (a view that was handed a stale tick after the model changed does not move a row back).
    func regrouped(at later: Date) -> SessionsBoard {
        guard later > now else { return self }
        var board = self
        board.now = later
        (board.recent, board.ended) = Self.split(recent + ended, now: later)
        board.recentComplete = Self.recentIsComplete(horizon: horizon, lacksFloor: lacksFloor, unrootedAt: unrootedAt, now: later)
        return board
    }

    /// The ended rows, newest first, as Recent's and Ended's: each moved to its group by `now`.
    private static func split(_ rows: [Row], now: Date) -> (recent: [Row], ended: [Row]) {
        var (recent, ended): ([Row], [Row]) = ([], [])
        for var row in rows {
            row.group = isRecent(row.at, now: now) ? .recent : .ended
            if row.group == .recent { recent.append(row) } else { ended.append(row) }
        }
        return (recent, ended)
    }

    /// The count beside the Ended heading: only when it is the total, that is when the history has no more to load (`more` false); nil while `more`, since the ended rows loaded are a part.
    func endedCount(more: Bool) -> Int? { more ? nil : ended.count }

    /// The words of the link under the folded group: `Show N more` when N is the total, `Show more` while the history has more to load; nil when no row is hidden.
    func showMoreWords(more: Bool) -> String? { endedHidden == 0 ? nil : more ? "Show more" : "Show \(endedHidden) more" }

    /// The rows on screen, top to bottom: the waiting and the running ones, the recent ones, then the ended ones the group shows (the folded group's hidden rows are not reachable by the keyboard).
    func visible(showingAllEnded: Bool) -> [Row] { waiting + running + recent + (showingAllEnded ? ended : Array(collapsedEnded)) }

    /// The selection after an arrow: `step` rows from `current` among `rows`, held at the first and the last; with no selection, or one that is not among the rows, the first row (the selection starts there).
    static func moved(from current: ThreadPlace?, by step: Int, in rows: [ThreadPlace]) -> ThreadPlace? {
        guard !rows.isEmpty else { return nil }
        guard let current, let at = rows.firstIndex(of: current) else { return rows[0] }
        return rows[min(max(at + step, 0), rows.count - 1)]
    }

    /// The channel whose next page moves the horizon (4.2): nil when every listed channel holds its first message, and while a floor is not read.
    let horizonChannel: Data?
    /// The time before which an ended session is not shown yet; nil with no horizon.
    let horizon: Date?
    /// The sum of the listed channels' waiting badges.
    let waitingTotal: Int

    /// `channels` is the list the sidebar shows (no Panels channel), `done` the channels whose first message is held, `floors` each channel's link floor
    /// (a position: every message of it at or above is held). `readMarks` says which ended rows carry a reply not read (nil: none does), except the thread `drawn`
    /// by the right column, whose replies the panel shows as they come, so that the dot cannot flash between a reply and the mark it writes. `now` is the clock the groups are cut by: the same messages
    /// built at a later `now` move a row from Recent to Ended.
    init(model: ReadingModel, channels: [Data], done: Set<Data>, floors: [Data: Int], now: Date, readMarks: ReadMarks? = nil, drawn: ThreadPlace? = nil) {
        var rows: [Row] = []
        var total = 0
        for (place, id) in channels.enumerated() {
            guard let channel = model.channels[id] else { continue }
            total += Sidebar.waitingCount(channel) ?? 0
            let unread = { (thread: MessageThread) in ThreadPlace(channel: id, key: thread.key) != drawn && readMarks?.isUnread(thread: thread, in: id) == true }
            for thread in channel.threads.values where thread.isSession {
                if let row = Self.row(of: thread, in: channel, place: place, isUnread: unread) { rows.append(row) }
            }
        }
        waitingTotal = total

        // The horizon: a channel not done holds every message above its floor's time and some below it, so the newest of those times is where the
        // ended sessions are complete. A listed channel with no floor time yet leaves no ended row.
        // A thread whose root is not held, in such a channel, has a session with no row yet: Recent is not complete while one of its messages is within the span.
        var horizon: Date?, from: Data?, lacking = false, unrooted: Date?
        for id in channels where !done.contains(id) {
            guard let channel = model.channels[id], let floor = floors[id], let time = channel.messages.first(where: { $0.position >= floor })?.time else {
                lacking = true
                continue
            }
            if let at = Self.newestUnrooted(in: channel), at > unrooted ?? .distantPast { unrooted = at }
            if horizon.map({ time > $0 }) ?? true { (horizon, from) = (time, id) }
        }
        (self.horizon, horizonChannel) = lacking ? (nil, nil) : (horizon, from)

        // The one waiting longest first: by the time of its oldest open request.
        waiting = rows.filter { $0.group == .waiting }.sorted { a, b in
            if case .waited(let x) = a.time, case .waited(let y) = b.time, x != y { return x < y }
            return Self.before(a, b)
        }
        // The longest turn first; then the rows running with no turn to count (work with no time), the newest reply first; then the queued ones, by the time they were sent, the oldest first (the one
        // that waited longest). Each kind has its own key and the kinds their own rank, so that the order is a strict weak one (the queued rows' send time against a reply time was not).
        running = rows.filter { $0.group == .running }.sorted { a, b in
            switch (a.time, b.time) {
            case (.turn(let x?), .turn(let y?)): x != y ? now.timeIntervalSince(x) > now.timeIntervalSince(y) : Self.before(a, b)
            case (.turn(_?), _): true
            case (_, .turn(_?)): false
            case (.waited(let x), .waited(let y)): x != y ? x < y : Self.newest(a, b)
            case (.waited, _): false
            case (_, .waited): true
            default: Self.newest(a, b)
            }
        }
        let cut = lacking ? nil : horizon
        (recent, ended) = Self.split(lacking ? [] : rows.filter { $0.group == .ended && $0.at >= (cut ?? .distantPast) }.sorted(by: Self.newest), now: now)
        recentComplete = Self.recentIsComplete(horizon: horizon, lacksFloor: lacking, unrootedAt: unrooted, now: now)
        (self.now, lacksFloor, unrootedAt) = (now, lacking, unrooted)
    }

    /// The header's words under `Sessions`: the groups' counts and the channels they stand in, parts of zero left out.
    var summary: String {
        var parts: [String] = []
        if !waiting.isEmpty { parts.append("\(waiting.count) waiting for you") }
        if !running.isEmpty { parts.append("\(running.count) running") }
        guard !parts.isEmpty else { return "Nothing waiting, nothing running" }
        let channels = Set((waiting + running).map(\.channel)).count
        parts.append("across " + (channels == 1 ? "1 channel" : "\(channels) channels"))
        return parts.joined(separator: " \u{00B7} ")
    }

    private static func newest(_ a: Row, _ b: Row) -> Bool { a.at != b.at ? a.at > b.at : before(a, b) }

    private static func before(_ a: Row, _ b: Row) -> Bool { a.place != b.place ? a.place < b.place : a.key < b.key }

    private static func row(of thread: MessageThread, in channel: Channel, place: Int, isUnread: (MessageThread) -> Bool) -> Row? {
        guard let root = thread.root else { return nil }
        let at = thread.lastReply ?? root.time
        func make(_ group: Group, _ chip: Chip, _ time: Time, detail: Detail? = nil, request: Message? = nil, kind: OwnerRequest? = nil) -> Row {
            Row(channel: channel.id, key: thread.key, title: thread.shownTitle, bot: thread.bot, group: group, chip: chip, detail: detail, time: time,
                request: request, kind: kind, unread: group.isEnded && isUnread(thread), at: at, place: place)
        }
        switch thread.state {
        case .waiting:
            // The oldest open request: items are in position order.
            let request = thread.items.lazy.compactMap { item -> Message? in
                if case .message(let m) = item, thread.requests[m.ref] == .open { m } else { nil }
            }.first
            let kind = request?.ownerRequest
            return make(.waiting, chip(of: kind), .waited(request?.time ?? at), detail: kind.flatMap { detail(of: $0, thread: thread, in: channel) }, request: request, kind: kind)
        case .running:
            let turn = thread.prompts.compactMap { $0.value == .running ? thread.started[$0.key] : nil }.max()
                ?? thread.openLines.compactMap { line -> Date? in if case .running(let since) = thread.state(of: line) { since } else { nil } }.min()
            return make(.running, .running, .turn(since: turn), detail: runningDetail(of: thread, in: channel))
        case .idle:
            let ended = Time.ended(at), reply = lastReply(of: thread)
            guard let (prompt, status) = newestPrompt(of: thread) else { return make(.ended, .ended, ended, detail: reply) }
            switch status {
            // Sent and not taken, by the thread's own rule: a root held without its answer (a page below it) or a word the bot answered in the
            // thread stays sent, and the bot's sign after it says it was taken.
            case .sent where thread.awaitsBot(prompt.ref): return make(.running, .queued, .waited(prompt.time))
            case .cut: return make(.ended, .interrupted, ended, detail: reply)
            case .notRead: return make(.ended, .notRun, ended, detail: reply)
            case .sent, .running, .answered: return make(.ended, .ended, ended, detail: reply)
            }
        }
    }

    /// The size of the running group of the listed channels, as the board's rows say it (a turn that runs, a prompt sent and not taken) but without building them: the menu bar icon reads it at every delivery.
    static func runningTotal(in reading: ReadingModel) -> Int {
        MainWindow.ordered(reading).reduce(0) { total, id in
            total + (reading.channels[id]?.threads.values.filter(Self.runs).count ?? 0)
        }
    }

    private static func runs(_ thread: MessageThread) -> Bool {
        guard thread.isSession, thread.root != nil else { return false }
        switch thread.state {
        case .waiting: return false
        case .running: return true
        case .idle: return newestPrompt(of: thread).map { $0.1 == .sent && thread.awaitsBot($0.0.ref) } ?? false
        }
    }

    /// The newest prompt of the thread by position, and where it stands: the last of its items that is one, else the opening prompt.
    private static func newestPrompt(of thread: MessageThread) -> (Message, PromptStatus)? {
        for item in thread.items.reversed() {
            if case .message(let m) = item, let status = thread.prompts[m.ref] { return (m, status) }
        }
        return thread.root.flatMap { root in thread.prompts[root.ref].map { (root, $0) } }
    }

    /// What the newest open call does, as the thread's own line draws it: the verb and the subject in monospace (`Running` `npx biome check`), or the title with its details (`Wait 60 seconds ·
    /// running in background`). nil while no call is open: the turn is the bot thinking.
    private static func runningDetail(of thread: MessageThread, in channel: Channel) -> Detail? {
        guard let line = thread.openLines.last(where: { if case .running = thread.state(of: $0) { true } else { false } }) else { return nil }
        let f = line.fields, form = LineForm(f)
        let folder = thread.bot.flatMap { channel.bound[$0]?.bind.folder }
        let parts = LineRow.shownTitle(f, form, folder: folder)
        // One line with a mark for each break, as a request's command is (`oneLine`); a call with no words has no detail, which would otherwise be a lone separator.
        if let subject = parts.subject.map(oneLine), !subject.isEmpty { return Detail(lead: parts.verb.isEmpty ? nil : parts.verb, text: subject, monospaced: true) }
        let text = oneLine([parts.verb, LineRow.headWords(f, form)].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " \u{00B7} "))
        return text.isEmpty ? nil : Detail(lead: nil, text: text, monospaced: false)
    }

    /// The first paragraph with a word in it of the newest text the bot wrote (an answer's segment, which the thread draws as one text), read as Markdown into one line (`Markup.preview`), prose-marked,
    /// and cut at `replyCharacters`, which a line one row can show never needs.
    private static func lastReply(of thread: MessageThread) -> Detail? {
        for item in thread.items.reversed() {
            guard case .answer(let group) = item, let said = Markup.preview(of: group.shown) else { continue }
            return Detail(lead: nil, text: CodeMarks.shownInProse(String(said.prefix(replyCharacters))), monospaced: false)
        }
        return nil
    }

    private static let replyCharacters = 240

    static func chip(of kind: OwnerRequest?) -> Chip {
        switch kind {
        case .permission?, .shell?: .needsApproval
        case .question?: .asked
        case .setup?: .needsSetup
        case .hold?: .asksToSend
        case .terminal?: .asksToTakeOver
        case nil: .waiting
        }
    }

    /// The mark a line break is written as on the row's one line: the row shows the whole of what is on it, so that a second line cannot hide behind the first (the card shows the lines as they are).
    static let lineBreakMark = "\u{21B5}"

    /// `text` as the row's one line: each line break (LF, CR, CRLF as one, U+2028, U+2029) written as ` ↵ `, then marked and cut as the card's subject is.
    static func oneLine(_ text: String) -> String {
        var written = String.UnicodeScalarView()
        var previous: Unicode.Scalar?
        for scalar in text.unicodeScalars {
            defer { previous = scalar }
            switch scalar {
            case "\n" where previous == "\r": continue // the second half of a CRLF, which the CR wrote
            case "\n", "\r", "\u{2028}", "\u{2029}": written.append(contentsOf: " \(lineBreakMark) ".unicodeScalars)
            default: written.append(scalar)
            }
        }
        return RequestCardModel.shownLine(String(written))
    }

    /// A permission's tool and what it touches, a command as the card draws it, a question's first text in curly quotes; any other request has none.
    /// Every text goes through the marks the card writes (#178), and a long one is cut as the card's subject is; a command and a subject are one line, with a mark for each line break (`oneLine`).
    static func detail(of kind: OwnerRequest, thread: MessageThread, in channel: Channel) -> Detail? {
        switch kind {
        case .permission(let p):
            let folder = thread.bot.flatMap { channel.bound[$0]?.bind.folder }
            let tool = CodeMarks.shownInProse(p.toolName)
            guard let subject = RequestCardModel.subject(ofInput: p.input, folder: folder) else { return Detail(lead: nil, text: tool, monospaced: false) }
            return Detail(lead: tool, text: oneLine(subject), monospaced: true)
        case .shell(let command, _):
            return Detail(lead: nil, text: oneLine(command), monospaced: true)
        case .question(let asked):
            return asked.first.map { Detail(lead: nil, text: "\u{201C}" + RequestCardModel.shownLine($0.text) + "\u{201D}", monospaced: false) }
        case .setup, .hold, .terminal:
            return nil
        }
    }
}
