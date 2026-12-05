// The sessions board (sessions board design, 3 and 4.2): every session of the listed channels as a row in one of three groups, waiting for the owner,
// running and ended, with the words and the order each group shows. A pure value over the reading model: no view, no async. The board's view and the
// menu bar panel read the same rows. Which buttons a row offers is the view's: the row carries the request message and its kind.
import Conversation
import Foundation

// Main actor: it reads the sidebar's waiting count and the request card's marks, which are the views' own.
@MainActor
struct SessionsBoard {
    enum Group: Equatable { case waiting, running, ended }

    /// The words of a row's state chip. `waiting` is a request this device cannot read, which still waits for the owner.
    enum Chip: String, Equatable {
        case needsApproval = "Needs approval", asked = "Asked you", needsSetup = "Needs setup", asksToSend = "Asks to send", asksToTakeOver = "Asks to take over"
        case waiting = "Waiting for you"
        case running = "Running", queued = "Queued"
        case ended = "Ended", interrupted = "Interrupted", notRun = "Not run"
    }

    /// The line under a waiting row's title: `lead` in the line's own font, then `text`, in monospace when `monospaced`.
    struct Detail: Hashable {
        let lead: String?
        let text: String
        let monospaced: Bool
    }

    /// The time a row shows: the newest reply, the turn's length, or when the queued prompt was sent.
    enum Time: Equatable {
        case lastReply(Date)
        /// Counted from the bot's start; nil when nothing says when it began, and the row shows no time.
        case turn(since: Date?)
        case sent(Date)

        func words(now: Date, calendar: Calendar = .autoupdatingCurrent) -> String? {
            switch self {
            case .lastReply(let date): "Last reply " + Naming.lastReplyAgo(date, now: now, calendar: calendar)
            case .turn(let since): since.map { "Turn " + Naming.elapsed(now.timeIntervalSince($0)) }
            case .sent(let date): "Sent " + Naming.lastReplyAgo(date, now: now, calendar: calendar)
            }
        }
    }

    struct Row: Identifiable {
        struct ID: Hashable {
            let channel: Data
            let key: String
        }

        let channel: Data
        let key: String
        let title: String
        let bot: Data?
        let group: Group
        let chip: Chip
        let detail: Detail?
        let time: Time
        /// The oldest open request of a waiting row, and what it asks.
        let request: Message?
        let kind: OwnerRequest?
        /// The time its order uses: the newest reply of the session's bot, else its opening message's.
        fileprivate let at: Date
        /// The place of its channel in the list, which breaks a tie.
        fileprivate let place: Int

        var id: ID { ID(channel: channel, key: key) }
    }

    let waiting: [Row], running: [Row], ended: [Row]
    /// The channel whose next page moves the horizon (4.2): nil when every listed channel holds its first message, and while a floor is not read.
    let horizonChannel: Data?
    /// The time before which an ended session is not shown yet; nil with no horizon.
    let horizon: Date?
    /// The sum of the listed channels' waiting badges.
    let waitingTotal: Int

    /// `channels` is the list the sidebar shows (no Panels channel), `done` the channels whose first message is held, `floors` each channel's link floor
    /// (a position: every message of it at or above is held).
    init(model: ReadingModel, channels: [Data], done: Set<Data>, floors: [Data: Int], now: Date) {
        var rows: [Row] = []
        var total = 0
        for (place, id) in channels.enumerated() {
            guard let channel = model.channels[id] else { continue }
            total += Sidebar.waitingCount(channel) ?? 0
            for thread in channel.threads.values where thread.isSession {
                if let row = Self.row(of: thread, in: channel, place: place) { rows.append(row) }
            }
        }
        waitingTotal = total

        // The horizon: a channel not done holds every message above its floor's time and some below it, so the newest of those times is where the
        // ended sessions are complete. A listed channel with no floor time yet leaves no ended row.
        var horizon: Date?, from: Data?, lacking = false
        for id in channels where !done.contains(id) {
            guard let channel = model.channels[id], let floor = floors[id], let time = channel.messages.first(where: { $0.position >= floor })?.time else {
                lacking = true
                continue
            }
            if horizon.map({ time > $0 }) ?? true { (horizon, from) = (time, id) }
        }
        (self.horizon, horizonChannel) = lacking ? (nil, nil) : (horizon, from)

        waiting = rows.filter { $0.group == .waiting }.sorted(by: Self.newest)
        // The longest turn first; a row with no turn to count (queued, or running on work with no time) after them, the newest first.
        running = rows.filter { $0.group == .running }.sorted { a, b in
            switch (a.time, b.time) {
            case (.turn(let x?), .turn(let y?)): x != y ? now.timeIntervalSince(x) > now.timeIntervalSince(y) : Self.before(a, b)
            case (.turn(_?), _): true
            case (_, .turn(_?)): false
            default: Self.newest(a, b)
            }
        }
        let cut = lacking ? nil : horizon
        ended = lacking ? [] : rows.filter { $0.group == .ended && $0.at >= (cut ?? .distantPast) }.sorted(by: Self.newest)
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

    private static func row(of thread: MessageThread, in channel: Channel, place: Int) -> Row? {
        guard let root = thread.root else { return nil }
        let at = thread.lastReply ?? root.time
        func make(_ group: Group, _ chip: Chip, _ time: Time, detail: Detail? = nil, request: Message? = nil, kind: OwnerRequest? = nil) -> Row {
            Row(channel: channel.id, key: thread.key, title: thread.shownTitle, bot: thread.bot, group: group, chip: chip, detail: detail, time: time,
                request: request, kind: kind, at: at, place: place)
        }
        switch thread.state {
        case .waiting:
            // The oldest open request: items are in position order.
            let request = thread.items.lazy.compactMap { item -> Message? in
                if case .message(let m) = item, thread.requests[m.ref] == .open { m } else { nil }
            }.first
            let kind = request?.ownerRequest
            return make(.waiting, chip(of: kind), .lastReply(at), detail: kind.flatMap { detail(of: $0, thread: thread, in: channel) }, request: request, kind: kind)
        case .running:
            let turn = thread.prompts.compactMap { $0.value == .running ? thread.started[$0.key] : nil }.max()
                ?? thread.openLines.compactMap { line -> Date? in if case .running(let since) = thread.state(of: line) { since } else { nil } }.min()
            return make(.running, .running, .turn(since: turn))
        case .idle:
            guard let (prompt, status) = newestPrompt(of: thread) else { return make(.ended, .ended, .lastReply(at)) }
            switch status {
            // Sent and not taken, by the thread's own rule: a root held without its answer (a page below it) or a word the bot answered in the
            // thread stays sent, and the bot's sign after it says it was taken.
            case .sent where thread.awaitsBot(prompt.ref): return make(.running, .queued, .sent(prompt.time))
            case .cut: return make(.ended, .interrupted, .lastReply(at))
            case .notRead: return make(.ended, .notRun, .lastReply(at))
            case .sent, .running, .answered: return make(.ended, .ended, .lastReply(at))
            }
        }
    }

    /// The newest prompt of the thread by position, and where it stands: the last of its items that is one, else the opening prompt.
    private static func newestPrompt(of thread: MessageThread) -> (Message, PromptStatus)? {
        for item in thread.items.reversed() {
            if case .message(let m) = item, let status = thread.prompts[m.ref] { return (m, status) }
        }
        return thread.root.flatMap { root in thread.prompts[root.ref].map { (root, $0) } }
    }

    private static func chip(of kind: OwnerRequest?) -> Chip {
        switch kind {
        case .permission?, .shell?: .needsApproval
        case .question?: .asked
        case .setup?: .needsSetup
        case .hold?: .asksToSend
        case .terminal?: .asksToTakeOver
        case nil: .waiting
        }
    }

    /// A permission's tool and what it touches, a command as the card draws it, a question's first text in curly quotes; any other request has none.
    /// Every text goes through the marks the card writes (#178), and a long one is cut as the card's subject is.
    private static func detail(of kind: OwnerRequest, thread: MessageThread, in channel: Channel) -> Detail? {
        switch kind {
        case .permission(let p):
            let folder = thread.bot.flatMap { channel.bound[$0]?.bind.folder }
            let tool = CodeMarks.shownInProse(p.toolName)
            guard let subject = RequestCardModel.subject(ofInput: p.input, folder: folder) else { return Detail(lead: nil, text: tool, monospaced: false) }
            return Detail(lead: tool, text: RequestCardModel.shownLine(subject), monospaced: true)
        case .shell(let command, _):
            return Detail(lead: nil, text: RequestCardModel.shownLine(command), monospaced: true)
        case .question(let asked):
            return asked.first.map { Detail(lead: nil, text: "\u{201C}" + RequestCardModel.shownLine($0.text) + "\u{201D}", monospaced: false) }
        case .setup, .hold, .terminal:
            return nil
        }
    }
}
