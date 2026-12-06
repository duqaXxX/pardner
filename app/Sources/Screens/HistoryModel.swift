// The paged history on the screens' side (paged-history design 5.1 to 5.4): what asks the link for the pages of the channel shown and of the thread open, what the
// start's cover and the progress rows read, and what is let go when the person leaves a channel or closes a thread. The link holds the floors; this holds the asking.
import Conversation
import Foundation
import Observation
import ProtocolHost
import Relay

/// What `HistoryModel` asks of the connection: `PairingController`, or a stand-in in a test.
protocol HistorySource: Sendable {
    func page(channel: Data, root: MessageReference?) async -> PageOutcome
    func floor(channel: Data, root: MessageReference?) async -> Int?
    func drop(channel: Data, upTo: Int, keep: [MessageReference]) async
}

extension PairingController: HistorySource {}

@MainActor @Observable
public final class HistoryModel {
    /// A channel's pages, or a thread's (`thread` is the hex of its root's reference).
    public struct Key: Hashable, Sendable {
        public let channel: Data
        public let thread: String?

        public init(channel: Data, thread: String? = nil) { (self.channel, self.thread) = (channel, thread) }
    }

    /// What a page came to for its asker: nothing older is left, more is, or nothing was answered (refused, cut by a restart, or the floor did not move).
    enum End { case done, more, stuck }

    /// A go asks pages until the channel's timeline holds this many rows (on opening) or this many more (scrolling), its first message is held, or `pagesPerGo` were asked.
    /// Proposals for the hand test (design 5.2). The end row's board go aims at `endedRows` more loaded ended sessions (Recent's and Ended's, sessions board design, 4.3); the opening aims at `endedRows` in all and
    /// `openingEnded` of them in Ended (the maintainer, 2026-12-06).
    static let rows = 30, pagesPerGo = 5, endedRows = 20, openingEnded = SessionsBoard.endedFirst

    /// What the board go reads of the board, which the window builds (the board's model is not this file's): the listed channels, the ended sessions loaded (`shownEnded`: Recent's and Ended's), how many of
    /// them are Recent's, whether Recent's set is complete, and the channel whose next page moves the horizon (`nil` when every listed channel holds its first message).
    @MainActor struct BoardInputs {
        var channels: [Data]
        var shownEnded: Int
        var recent: Int
        var recentComplete: Bool
        var horizonChannel: Data?

        /// The opening goal is not met: Recent's set is not complete, or fewer than `endedRows` ended sessions are loaded, or fewer than `openingEnded` of them are in Ended.
        var lacksOpeningGoal: Bool { !recentComplete || shownEnded < HistoryModel.endedRows || shownEnded - recent < HistoryModel.openingEnded }
    }

    /// The start set is answered (`loaded` effect), until a relay restart asks again.
    public private(set) var loaded = false
    /// The link reported a state in which no read ends: refused, put back, fault, or a dial that never reached the relay.
    public private(set) var stopped = false
    /// The pages asked and not answered: a progress row shows while its key is here.
    public private(set) var asking: Set<Key> = []
    /// The keys whose first message is held: no progress row, nothing older to ask.
    public private(set) var done: Set<Key> = []
    /// The channels whose first page was answered since the window shows them: the cover goes with the shown channel's.
    public private(set) var answered: Set<Data> = []
    /// Each listed channel's floor, as the link holds it: read when the board is shown, after each page that leaves more behind it (every page while the board is shown) and after each drop (sessions board design, 4.2).
    public private(set) var floors: [Data: Int] = [:]
    /// A board go runs: the board's end row shows its spinner.
    public private(set) var isBoardAsking = false
    /// The channel on screen (`nil` on the board), whether the board is on screen, and the thread open in the panel with its channel: whatever channel is shown, and only `open(thread:)` changes it.
    @ObservationIgnored private(set) var shown: Data?
    @ObservationIgnored private(set) var onBoard = false
    @ObservationIgnored private(set) var thread: Key?

    @ObservationIgnored var source: (any HistorySource)?
    /// The board's inputs, set by the window: with none the board go does nothing.
    @ObservationIgnored var board: (@MainActor () -> BoardInputs)?
    @ObservationIgnored var reading: @MainActor () -> ReadingModel = { ReadingModel() }
    /// Where each channel's floor stood once its first page was answered: what leaving the channel drops below (design 5.4). Observed, since the empty board's spinner ends with the last first page.
    private var homes: [Data: Int] = [:]
    /// The drops of channels the person left, waiting for the pages in flight of their channel to end; the value is the page they left. Showing the channel again takes it back.
    @ObservationIgnored private var leaves: [Data: Int] = [:]
    /// The channels whose closed thread panel waits to drop the thread's pages below the channel's floor.
    @ObservationIgnored private var closes: Set<Data> = []
    @ObservationIgnored private var going: Set<Data> = []
    /// The channels whose top row appeared while their go ran: one more go starts when it ends, if the row is still on screen.
    @ObservationIgnored private var scrolledDuringGo: Set<Data> = []
    /// The channels whose `OlderRow` is on screen (the conversation's top or the sessions board's end), and how many of its instances: a list that grew makes the row again and the new one appears before the old one disappears.
    @ObservationIgnored private var atTop: [Data: Int] = [:]
    @ObservationIgnored private var waiters: [Key: [CheckedContinuation<End, Never>]] = [:]
    /// The channel the board go pages now: `runDrops` leaves it alone, as it leaves a channel in `going` (a channel's go removes its own entry when it ends, so the board keeps its own).
    @ObservationIgnored private var boardPaging: Data?
    /// The channels the board paged past their home: leaving the board drops them back to it.
    @ObservationIgnored private var boardPaged: Set<Data> = []
    /// The number of the board go running, so that a go a relay restart cut touches nothing once it ends.
    @ObservationIgnored private var boardRun = 0
    /// How many instances of the board's end row are on screen, and whether one appeared while a board go ran (as `atTop` and `scrolledDuringGo`).
    /// The board's end rows on screen: zero while the folded group's link keeps the end row unmounted (the tests read it).
    @ObservationIgnored private(set) var boardAtEnd = 0
    @ObservationIgnored private var boardScrolledDuringGo = false
    /// The ended rows the end row last on screen was made for: nil when the row did not say.
    @ObservationIgnored private var boardEndShown: Int?

    public init() {}

    /// Whether the cover may go (design 5.1 point 4): the first page of the channel shown is answered, or the start set is and there is no channel to show, or no read will end.
    public var startEnded: Bool {
        stopped || (loaded && (reading().channels.isEmpty || shown.map(answered.contains) ?? false))
    }

    // MARK: what the link tells

    /// A batch of views: one that ends the connection says no read will end, and a new incarnation says the start set is asked again.
    func take(views: [HostValue]) {
        for view in views {
            switch view["do"]?.stringValue {
            case "refused", "put-back", "fault":
                stopped = true
                endPages()
            case "incarnation" where view["changed"] == .bool(true): loaded = false
            default: break
            }
        }
    }

    func unreached() { stopped = true }

    /// The start set is answered: the channel shown, the thread open and the board ask what they were waiting to ask.
    func takeLoaded() {
        loaded = true
        if let shown, !answered.contains(shown) { go(shown, goal: Self.rows) }
        if let thread, !done.contains(thread) { Task { _ = await older(thread) } }
        if onBoard { readFloors(); boardGo() }
    }

    /// A page's `page` effect: the progress row goes, `done` says nothing older is left, and whoever waited for it goes on.
    func take(page effect: HostValue) {
        guard let channel = effect["channel"]?.bytesValue else { return }
        let key = Key(channel: channel, thread: effect["root"].flatMap { r in r["device"]?.bytesValue.flatMap { d in r["name"]?.bytesValue.map { MessageRef(device: d, name: $0).hex } } })
        let finished = effect["done"] == .bool(true)
        asking.remove(key)
        if finished { done.insert(key) }
        for waiter in waiters.removeValue(forKey: key) ?? [] { waiter.resume(returning: finished ? .done : .more) }
        runDrops()
    }

    /// A new connection reads the sequence again: nothing asked before it is answered, and nothing held is held.
    func reset() {
        (loaded, stopped) = (false, false)
        (done, answered) = ([], [])
        (homes, leaves, closes, going, scrolledDuringGo) = ([:], [:], [], [], [])
        (floors, boardPaging, boardPaged, boardScrolledDuringGo) = ([:], nil, [], false)
        boardRun += 1
        isBoardAsking = false
        endPages()
    }

    /// Ends every page in flight as one nothing answered: its row goes and whoever waited for it goes on.
    private func endPages() {
        asking = []
        for waiter in waiters.values.joined() { waiter.resume(returning: .stuck) }
        waiters = [:]
    }

    // MARK: what the windows show

    /// The channel on screen changed (`nil`: none, or the board left for none): the one left drops below its last page once its pages are answered, and the one shown asks its first (design 5.2, 5.4).
    /// The panel's thread stays: only `open(thread:)` changes it. Leaving the board lets go of what it paged, and the channel shown next is never among them.
    func show(_ channel: Data?) {
        guard channel != shown || onBoard else { return }
        let (left, fromBoard) = (shown, onBoard)
        (shown, onBoard) = (channel, false)
        // Taken back before any drop runs: a drop is never asked for the channel on screen.
        if let channel { leaves[channel] = nil }
        if let left {
            answered.remove(left)
            if let home = homes[left] { leaves[left] = max(leaves[left] ?? 0, home) }
        }
        // A board go still running does this when its page ends.
        if fromBoard, !isBoardAsking { releaseBoardPaged() }
        runDrops()
        if let channel, loaded { go(channel, goal: Self.rows) }
    }

    /// The board is on screen: the channel shown is left as `show(nil)` leaves it, and the board go reads one page of each listed channel and as many more as the ended group wants (design 4.3).
    func showBoard() {
        guard !onBoard else { return }
        let left = shown
        (shown, onBoard) = (nil, true)
        if let left {
            answered.remove(left)
            if let home = homes[left] { leaves[left] = max(leaves[left] ?? 0, home) }
            runDrops()
        }
        if loaded { readFloors(); boardGo() }
    }

    /// The thread panel opened `key` (the channel and the hex of its root), or closed (`nil`): the thread stays whatever the window shows. Closing drops the thread's pages below its channel's floor (design 5.3, 5.4).
    func open(thread key: Key?) {
        guard key != thread else { return }
        let closed = thread
        thread = key
        if let closed { closes.insert(closed.channel); runDrops() }
        if let key, loaded { Task { _ = await older(key) } }
    }

    /// Every channel the board paged past its home goes back to it, but for the one shown now.
    private func releaseBoardPaged() {
        for channel in boardPaged where channel != shown {
            if let home = homes[channel] { leaves[channel] = max(leaves[channel] ?? 0, home) }
        }
        boardPaged = []
    }

    /// The `OlderRow` of `key` came on screen (a thread panel's top; for a channel, the conversation's top or the sessions board's end): the next go of the channel, or the next page of the thread (design 5.2, 5.3). During a go it is remembered, since the row is made
    /// again when the list grows, and one more go starts when this one ends. A go that adds no row makes no new row: its end decides from `atTop` (`go`).
    func scrolledToTop(of key: Key) {
        if key.thread == nil { atTop[key.channel, default: 0] += 1 }
        guard loaded, !done.contains(key) else { return }
        if key.thread != nil {
            if !asking.contains(key) { Task { _ = await older(key) } }
        } else if going.contains(key.channel) {
            scrolledDuringGo.insert(key.channel)
        } else {
            goFurther(key.channel)
        }
    }

    /// The `OlderRow` of `key` went off screen.
    func leftTop(of key: Key) {
        guard key.thread == nil, let count = atTop[key.channel] else { return }
        atTop[key.channel] = count > 1 ? count - 1 : nil
    }

    /// The board's end row came on screen, made for a list of `shown` ended rows: the next board go, or one more when this one ends (as `scrolledToTop`, design 4.3).
    func reachedBoardEnd(shown: Int? = nil) {
        boardAtEnd += 1
        boardEndShown = shown
        guard loaded, onBoard, boardHasMore else { return }
        if isBoardAsking { boardScrolledDuringGo = true } else { boardGo() }
    }

    /// The board's end row went off screen.
    func leftBoardEnd() { boardAtEnd = max(boardAtEnd - 1, 0) }

    /// Whether a progress row shows for `key`.
    public func isAsking(_ key: Key) -> Bool { asking.contains(key) }
    /// Whether the first message of `key` is held: nothing older is left to ask, and no progress row shows.
    public func holdsFirst(_ key: Key) -> Bool { done.contains(key) }

    /// Loads the thread rooted at `root` down to its root by its own pages, so that a deletion lists every member (design 5.3). False when a page could not be asked or was cut.
    func load(thread root: MessageRef, in channel: Data) async -> Bool {
        let key = Key(channel: channel, thread: root.hex)
        while !done.contains(key) {
            if await older(key) == .stuck { return false }
        }
        return true
    }

    /// Loads the pages of `channel`, one after the other, until `settled` holds, its first message is held, or a page could not be asked or was cut (false). The Panels channel's
    /// candidates are read this way: a channel not shown has only its name, and what else it holds is known by reading it.
    func load(channel: Data, until settled: () -> Bool) async -> Bool {
        let key = Key(channel: channel)
        while !done.contains(key), !settled() {
            if await older(key) == .stuck { return false }
        }
        return true
    }

    // MARK: asking

    /// A go of the channel for one more page's worth of rows than its timeline holds.
    private func goFurther(_ channel: Data) {
        go(channel, goal: reading().channels[channel].map { $0.timeline.count + Self.rows } ?? Self.rows)
    }

    /// One go of a channel (design 5.2): pages, one after the other, until its timeline holds `goal` rows, its first message is held, `pagesPerGo` were asked, or the person left.
    private func go(_ channel: Data, goal: Int) {
        guard !going.contains(channel) else { return }
        going.insert(channel)
        let before = reading().channels[channel]?.timeline.count ?? 0
        Task { [self] in
            var last = End.stuck
            defer {
                going.remove(channel)
                // The person left while the first page was on its way: no drop was asked for it then, since its floor was not known. A channel the board paged is
                // not written: the board took its leave back, and `releaseBoardPaged` makes it when the board is left.
                if shown != channel, !(onBoard && boardPaged.contains(channel)), let home = homes[channel] { leaves[channel] = max(leaves[channel] ?? 0, home) }
                runDrops()
                // Another go when the top row asked meanwhile, or when this one ended by its cap or goal on a page that moved the floor and added no row: the row stays on
                // screen, makes no new appearance and nothing else asks (each page moves the floor or ends the go stuck, so the goes end).
                let scrolled = scrolledDuringGo.remove(channel) != nil
                let added = (reading().channels[channel]?.timeline.count ?? 0) > before
                if shown == channel, (atTop[channel] ?? 0) > 0, !done.contains(Key(channel: channel)), scrolled || (last == .more && !added) { goFurther(channel) }
            }
            var pages = 0
            while shown == channel, pages < Self.pagesPerGo {
                let end = await older(Key(channel: channel))
                pages += 1
                last = end
                // A first page the link refused still ends the cover; one a restart cut (`loaded` is off again) is asked again at `loaded`.
                if pages == 1, shown == channel, end != .stuck || loaded { answered.insert(channel) }
                if end == .stuck { break }
                if pages == 1, homes[channel] == nil { homes[channel] = await source?.floor(channel: channel, root: nil) }
                if end == .done || (reading().channels[channel]?.timeline.count ?? 0) >= goal { break }
            }
        }
    }

    /// Asks the next page of `key` and waits for its answer. A page already asked is waited for, not asked twice.
    private func older(_ key: Key) async -> End {
        if asking.contains(key) { return await withCheckedContinuation { waiters[key, default: []].append($0) } }
        guard loaded, !done.contains(key), let source else { return .stuck }
        asking.insert(key)
        let root = key.thread.flatMap(MessageRef.init(id:)).map { MessageReference(device: $0.device, name: $0.name) }
        let before = await source.floor(channel: key.channel, root: root)
        let end: End = await withCheckedContinuation { continuation in
            waiters[key, default: []].append(continuation)
            Task { [self] in
                switch await source.page(channel: key.channel, root: root) {
                case .asked: break
                case .refused, .ended: refused(key)
                }
            }
        }
        // The floor after a page is the stuck check's, and the board's: a channel shown needs it for neither once its page was the last.
        let now = end == .more || (key.thread == nil && onBoard) ? await source.floor(channel: key.channel, root: root) : nil
        if key.thread == nil, let now { note(floor: now, of: key.channel) }
        // A page the relay refused, or one a restart cut, moves nothing and says nothing is left: asking again would ask the same.
        if end == .more, let before, let now, now >= before { return .stuck }
        return end
    }

    /// The board's first pages are still being read, so that the empty board shows its spinner and not `No sessions yet`: a listed channel has no floor yet, or a board go runs while one has
    /// no first page. Later goes, which page the ended group further, are the end row's spinner. False once the link has stopped: no read will end.
    func readsFirstPages(of channels: [Data]) -> Bool {
        guard !stopped else { return false }
        return channels.contains { floors[$0] == nil } || (isBoardAsking && channels.contains(where: lacksFirstPage))
    }

    /// Whether the history has more for a board go to ask: the next page of the horizon channel, or the first of a listed channel that does not hold its first message (a go that finds nothing to ask ends on `.stuck`).
    private var boardHasMore: Bool {
        guard let inputs = board?() else { return false }
        return boardHasMore(horizon: inputs.horizonChannel, channels: inputs.channels)
    }

    /// The same for a view that holds the board's horizon and channels: true while a listed channel does not hold its first message, also when the board has no horizon channel because one lacks the time of its
    /// floor (a go asks nothing then, and ends). Read from observed state (`done`), so that the words that give a count only when it is the total change when the last page lands.
    func boardHasMore(horizon: Data?, channels: [Data]) -> Bool {
        horizon != nil || channels.contains { !done.contains(Key(channel: $0)) }
    }

    /// A listed channel whose first page the board go is to ask: it has no home or no floor, and its first message is not held already.
    private func lacksFirstPage(_ channel: Data) -> Bool {
        !done.contains(Key(channel: channel)) && (homes[channel] == nil || floors[channel] == nil)
    }

    /// The board pages `channel` now: a drop held back for it is taken back (as `show(_:)` does for the channel shown), and a page past its home goes back to it when the board is left.
    private func takeBoardPage(of channel: Data) {
        boardPaging = channel
        leaves[channel] = nil
        if homes[channel] != nil { boardPaged.insert(channel) }
    }

    /// One board go (design 4.3): one page of each listed channel with no home or no floor, one after the other, then pages of the horizon channel, `pagesPerGo` at most, while the opening goal is not met (a go that
    /// began without it) or, for the end row's go, while fewer than `endedRows` more ended sessions are loaded.
    /// It runs while the board is shown and ends on a page nothing answered; another follows while the opening goal is not met (the end row on screen or not), or, past it, when the end row asked
    /// meanwhile or the go ended on its cap or goal with the row on screen and no row added.
    private func boardGo() {
        guard loaded, onBoard, !isBoardAsking, let inputs = board?() else { return }
        boardRun += 1
        let run = boardRun
        isBoardAsking = true
        let (before, listed, opens) = (inputs.shownEnded, inputs.channels, inputs.lacksOpeningGoal)
        Task { [self] in
            var last = End.stuck
            defer {
                if run == boardRun {
                    isBoardAsking = false
                    boardPaging = nil
                    // The person left while a page was on its way: leaving found the go running and left this to it.
                    if !onBoard { releaseBoardPaged() }
                    runDrops()
                    let scrolled = boardScrolledDuringGo
                    boardScrolledDuringGo = false
                    let after = board?()
                    let shownNow = after?.shownEnded ?? 0
                    let added = shownNow > before
                    // A row on screen that was made for a shorter list than the go leaves is one the window has yet to draw over: the rows the last page brought push it off screen or make it
                    // again, and a row made again that is on screen asks by its own appearance. Its place is the old list's, so it asks for no go here.
                    let current = boardEndShown.map { $0 == shownNow } ?? true
                    // Opening: the goal is not met yet (Recent's set complete, `endedRows` ended sessions loaded, `openingEnded` of them in Ended), and the end row is not asked for (the folded group never mounts it): the goes go
                    // on by themselves until it is, the history has no more, or a page nothing answered ends the chain. Each go asks at least a page, which moves a floor or ends a channel, so the chain ends with the history.
                    let opening = last != .stuck && (after?.lacksOpeningGoal ?? false)
                    if onBoard, boardHasMore, opening || (boardAtEnd > 0 && current && (scrolled || (last != .stuck && !added))) { boardGo() }
                }
            }
            var unanswered = false
            for channel in listed where onBoard && run == boardRun && lacksFirstPage(channel) {
                takeBoardPage(of: channel)
                let end = await older(Key(channel: channel))
                last = end
                if end == .stuck { unanswered = true; break }
                // A restart while the floor is read has reset the homes: this go's channel is not the new one's to record.
                if homes[channel] == nil, let home = await source?.floor(channel: channel, root: nil), run == boardRun, homes[channel] == nil { homes[channel] = home }
            }
            var pages = 0
            while !unanswered, onBoard, run == boardRun, pages < Self.pagesPerGo, let now = board?(), opens ? now.lacksOpeningGoal : now.shownEnded < before + Self.endedRows, let channel = now.horizonChannel {
                takeBoardPage(of: channel)
                let end = await older(Key(channel: channel))
                pages += 1
                last = end
                if end == .stuck { break }
            }
        }
    }

    /// Reads the floor of each listed channel from the link.
    private func readFloors() {
        guard let source, let channels = board?().channels else { return }
        Task { [self] in
            for channel in channels { if let floor = await source.floor(channel: channel, root: nil) { note(floor: floor, of: channel) } }
        }
    }

    private func note(floor: Int, of channel: Data) {
        if floors[channel] != floor { floors[channel] = floor }
    }

    /// A page the link would not take: its row goes and its waiters are told.
    private func refused(_ key: Key) {
        asking.remove(key)
        for waiter in waiters.removeValue(forKey: key) ?? [] { waiter.resume(returning: .stuck) }
        runDrops()
    }

    // MARK: letting go

    /// Every drop whose channel has no page in flight and is not paged by a go or the board: below the page it left, or the channel's floor, and never a thread the screens show running or waiting, or the one open in the panel.
    private func runDrops() {
        for channel in Set(leaves.keys).union(closes) where !asking.contains(where: { $0.channel == channel }) && !going.contains(channel) && boardPaging != channel {
            let home = leaves.removeValue(forKey: channel) ?? 0
            closes.remove(channel)
            guard let source else { continue }
            Task { [self] in
                let floor = await source.floor(channel: channel, root: nil) ?? 0
                let upTo = max(home, floor)
                let running = reading().channels[channel]?.threads.values.filter { $0.state != .idle } ?? []
                var kept = running.map(\.key)
                // The panel's thread is read now, not when the drop was asked: a drop held back by a go outlives the thread that closed. It is kept in its own channel, whatever is shown.
                if let thread, thread.channel == channel, let root = thread.thread, !kept.contains(root) { kept.append(root) }
                let keep = kept.compactMap { MessageRef(id: $0) }.map { MessageReference(device: $0.device, name: $0.name) }
                // The floor of a thread goes back to the channel's, and a channel's above the floor it had: what lies below is not held, so no first message is.
                done = done.filter { $0.channel != channel || ($0.thread == nil && upTo <= floor) }
                await source.drop(channel: channel, upTo: upTo, keep: keep)
                if let now = await source.floor(channel: channel, root: nil) { note(floor: now, of: channel) }
            }
        }
    }
}
