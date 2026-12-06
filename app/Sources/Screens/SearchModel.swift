// The message search on the screens' side (message search design 3.3, 3.4, 4.3): a run asks the link for the candidates of a scope and opens them in batches of 256,
// one at a time, matches each opened text with the owner's query, and keeps the texts in a cache that goes 10 minutes after the search is closed, on memory pressure,
// and when the history changes under it. Nothing is drawn here: the top bar and the results view read `state`, `top`, `results`, `progress` and `unsearched`.
import Conversation
import Foundation
import Observation
import ProtocolHost
import Relay

private let searchOptions: String.CompareOptions = [.caseInsensitive, .diacriticInsensitive]

/// What `SearchModel` asks of the connection: `PairingController`, or a stand-in in a test.
protocol SearchSource: Sendable {
    func searchCandidates(scope: SearchScope, filters: SearchFilters) async -> SearchListOutcome
    func searchOpen(run: Int, positions: [Int]) async -> SearchOpenOutcome
    func searchStop(run: Int) async
}

extension PairingController: SearchSource {}

/// A message that matched, with what a row draws of it. It keeps its own copy: emptying the cache leaves it whole (design 3.4). The author's name is the sender's, read
/// from the reading's lists when drawn.
public struct SearchResult: Identifiable, Equatable, Sendable {
    public let position: Int
    public let ref: MessageRef
    public let channel: Data
    /// The hex of the thread's root, nil for a message of the timeline (as `HistoryModel.Key.thread`).
    public let thread: String?
    public let kind: Int
    public let time: Date
    /// The words around the first match, cut to a line.
    public let snippet: String

    public var id: Int { position }
    public var sender: Data { ref.device }

    /// Where `query` stands in the snippet, for a row on screen (design 3.3): the ranges are made when a row is drawn, never for the whole list.
    public func highlights(of query: String) -> [Range<String.Index>] {
        var found: [Range<String.Index>] = []
        var from = snippet.startIndex
        while from < snippet.endIndex, let r = snippet.range(of: query, options: searchOptions, range: from..<snippet.endIndex), !r.isEmpty {
            found.append(r)
            from = r.upperBound
        }
        return found
    }
}

@MainActor @Observable
public final class SearchModel {
    /// Where a search stands. `waiting`: the link answered `not-ready` or is not there yet (the connection is starting), and the run goes on at the next `loaded`. `stopped`: the
    /// history changed under the run, or the link ended under a running one: the list is empty and reads `The search stopped because the history changed. Search again.`
    public enum State: Equatable, Sendable { case idle, listing, waiting, running, done, stopped }

    /// The most positions of one batch (the link's limit), and the results the limited dropdown shows (design 2.2).
    static let batch = 256, top = 5
    /// A snippet starts this many characters before the match and holds this many.
    private static let lead = 40, span = 160

    public private(set) var state = State.idle
    /// Whether the search is open: from `start` until `close`. The cache's timer runs only while it is not.
    public private(set) var isOpen = false
    public private(set) var query = ""
    public private(set) var scope = SearchScope.everywhere
    public private(set) var filters = SearchFilters()
    /// Every match so far, newest first (by position).
    public private(set) var results: [SearchResult] = []
    /// The candidates handled (opened, found in the cache or dropped by the link) of those listed.
    public private(set) var opened = 0
    public private(set) var total = 0
    private var unsearchedBy: [Data: Set<Int>] = [:]

    /// The results of the limited dropdown: the newest five.
    public var top: [SearchResult] { Array(results.prefix(Self.top)) }
    /// The share of the candidates handled, for the bar: 0 until the list is known, and whole for a list with none.
    public var progress: Double { !listed ? 0 : total == 0 ? 1 : Double(opened) / Double(total) }
    /// The messages the run could not open: no key for their epoch, a body that does not open, or a batch the link refused.
    public var unsearched: Int { unsearchedBy.values.reduce(0) { $0 + $1.count } }

    /// What a cached position holds: the header fields and the text of design 3.3, nil for a body that is never a row.
    struct Entry {
        let ref: MessageRef
        let channel: Data
        let thread: String?
        let time: Date
        let kind: Int
        let text: String?
    }

    @ObservationIgnored var source: (any SearchSource)?
    @ObservationIgnored private(set) var cache: [Int: Entry] = [:]
    @ObservationIgnored private var channels: Set<Data> = []
    /// The run numbers never repeat, whatever resets: the link refuses one it has seen.
    @ObservationIgnored private var runs = 0
    /// The run that goes now, nil when none does: every task checks it after each await.
    @ObservationIgnored private var active: Int?
    /// The run the link may hold, to stop it.
    @ObservationIgnored private var linked: Int?
    private var listed = false
    /// The channels deleted since this run began: their candidates are in no group the run still holds, and no later answer puts them back or counts them.
    @ObservationIgnored private var deleted: Set<Data> = []
    /// The `loaded` events seen: one that comes while a call is out and is answered `not-ready` is not lost.
    @ObservationIgnored private var loads = 0
    @ObservationIgnored private var pending: ArraySlice<SearchCandidate> = []
    /// The groups of a refused batch, one channel each, tried once before the rest.
    @ObservationIgnored private var retries: [[SearchCandidate]] = []
    @ObservationIgnored private var inFlight: [Int: SearchCandidate] = [:]
    /// Cleared by memory pressure: the run goes on and keeps no more texts.
    @ObservationIgnored private var keeps = true
    @ObservationIgnored private var timer: Task<Void, Never>?
    @ObservationIgnored private var watch: AnyObject?
    @ObservationIgnored private let sleep: @Sendable (Duration) async throws -> Void
    @ObservationIgnored private let watchPressure: PressureWatch

    /// Registers the handler for the system's memory-pressure warnings and returns what keeps it alive. The handler runs on the main queue.
    public typealias PressureWatch = @MainActor (@escaping @Sendable () -> Void) -> AnyObject

    /// How long the cache lives after the search is closed (design 3.4).
    static let lifetime = Duration.seconds(600)

    /// A model whose cache timer sleeps with `sleep` and whose memory-pressure source is `watchPressure`: the system's, in the app.
    public init(
        sleep: @escaping @Sendable (Duration) async throws -> Void = { try await Task.sleep(for: $0) },
        watchPressure: @escaping PressureWatch = SearchModel.systemPressure
    ) {
        (self.sleep, self.watchPressure) = (sleep, watchPressure)
    }

    /// The system's source (`DispatchSource.makeMemoryPressureSource`, `.warning`).
    public static let systemPressure: PressureWatch = { handler in
        let source = DispatchSource.makeMemoryPressureSource(eventMask: .warning, queue: .main)
        source.setEventHandler(handler: handler)
        source.resume()
        return source
    }

    // MARK: the run

    /// Starts a run of `query` in `scope`, ending the one that goes; an empty query closes the search.
    public func start(query: String, scope: SearchScope, filters: SearchFilters = SearchFilters()) {
        let text = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return close() }
        endRun()
        timer?.cancel()
        timer = nil
        if watch == nil {
            watch = watchPressure { [weak self] in MainActor.assumeIsolated { self?.memoryPressure() } }
        }
        runs += 1
        (active, isOpen, keeps) = (runs, true, true)
        (self.query, self.scope, self.filters) = (text, scope, filters)
        (results, opened, total, unsearchedBy, state) = ([], 0, 0, [:], .listing)
        deleted = []
        let run = runs
        Task { await list(run) }
    }

    /// Closes the search (the field emptied, the close button, Escape): the run stops, the list goes, and the cache lives 10 minutes more.
    public func close() {
        guard isOpen else { return }
        endRun()
        (isOpen, query, results, opened, total, unsearchedBy, state) = (false, "", [], 0, 0, [:], .idle)
        guard !cache.isEmpty else { return }
        timer = Task { [weak self, sleep] in
            do { try await sleep(Self.lifetime) } catch { return }
            if !Task.isCancelled { self?.clearCache() }
        }
    }

    /// The history changed under the search, or the link was replaced (design 3.4): the run stops and the cache and the results are emptied. Kept: the query, scope and
    /// filters, so that the list can offer to search again.
    private func invalidate() {
        endRun()
        (results, opened, total, unsearchedBy) = ([], 0, 0, [:])
        clearCache()
        state = isOpen ? .stopped : .idle
    }

    /// A new link, an unpair or an erase: emptied as on a changed incarnation, never replaced, so that run numbers go on.
    func reset() { invalidate() }

    private func endRun() {
        if let run = linked, let source { Task { await source.searchStop(run: run) } }
        (active, linked, listed) = (nil, nil, false)
        (pending, retries, inFlight) = ([], [], [:])
    }

    private func list(_ run: Int) async {
        // No source or no link yet is a connection that is still starting: the run waits for its `loaded`, like one the link is not ready for.
        guard let source else { return state = .waiting }
        let seen = loads
        let outcome = await source.searchCandidates(scope: scope, filters: filters)
        guard active == run else { return }
        switch outcome {
        case .candidates(let candidates): begin(candidates)
        case .refused("not-ready"), .ended:
            if loads == seen { state = .waiting } else { await list(run) }
        case .refused("bad-input"): begin([]) // a channel or thread the link no longer holds: nothing to search
        case .refused: state = .stopped
        }
    }

    /// The candidates are listed: the ones the cache holds are matched at once, the others wait for their batch.
    private func begin(_ listing: [SearchCandidate]) {
        // A channel deleted while the list was on its way is not in the run.
        let candidates = listing.filter { !deleted.contains($0.channel) }
        listed = true
        total = candidates.count
        channels.formUnion(candidates.map(\.channel))
        var missing: [SearchCandidate] = []
        for c in candidates {
            if let entry = cache[c.position], entry.ref == MessageRef(device: c.sender, name: c.name) {
                opened += 1
                consider(c.position, entry)
            } else {
                missing.append(c)
            }
        }
        pending = missing[...]
        state = .running
        pump()
    }

    /// Sends the next batch when none is out: a refused group first, then the newest 256 left.
    private func pump() {
        guard state == .running, let run = active else { return }
        let batch: [SearchCandidate]
        let retry = !retries.isEmpty
        if retry {
            batch = retries.removeFirst()
        } else if !pending.isEmpty {
            batch = Array(pending.prefix(Self.batch))
            pending = pending.dropFirst(Self.batch)
        } else {
            state = .done
            return
        }
        inFlight = Dictionary(batch.map { ($0.position, $0) }, uniquingKeysWith: { first, _ in first })
        linked = run
        Task { await send(batch, retry: retry, run: run) }
    }

    private func send(_ sent: [SearchCandidate], retry: Bool, run: Int) async {
        guard let source else { return }
        let seen = loads
        let outcome = await source.searchOpen(run: run, positions: sent.map(\.position))
        guard active == run else { return }
        // A channel deleted while the batch was out has left the run (`delete`): what the answer regroups, requeues or counts holds none of it.
        let batch = sent.filter { !deleted.contains($0.channel) }
        switch outcome {
        case .asked: return
        case .ended: return invalidate() // the link is gone under the run: emptied as on any change of the history, never the stopped text over a full list
        case .refused("not-ready"):
            // The link is not loaded (a new incarnation: its `stopped` is on its way): the batch waits for the next `loaded`.
            requeue(batch, retry: retry)
            if loads == seen { state = .waiting } else { pump() }
        case .refused("busy"):
            // The link still holds the run's last batch: its `found` with `done` sends this one again, and nothing else does.
            requeue(batch, retry: retry)
        case .refused("bad-input") where !retry:
            // A channel of the batch was deleted since the candidates were listed: the link refuses the whole batch. Each channel's share goes once, alone; the share of a
            // channel deleted and not yet told is refused again and counted. A deletion told meanwhile has already dropped that channel's candidates.
            inFlight = [:]
            retries = Dictionary(grouping: batch, by: \.channel).values.sorted { $0[0].position > $1[0].position }
            pump()
        case .refused:
            inFlight = [:]
            unsearch(batch)
            pump()
        }
    }

    private func requeue(_ batch: [SearchCandidate], retry: Bool) {
        inFlight = [:]
        guard !batch.isEmpty else { return } // every channel of it was deleted meanwhile
        if retry { retries.insert(batch, at: 0) } else { pending = ArraySlice(batch + pending) }
    }

    /// Counts the candidates of a batch the run will not open as handled, and as messages that could not be searched.
    private func unsearch(_ batch: [SearchCandidate]) {
        for c in batch { unsearchedBy[c.channel, default: []].insert(c.position) }
        opened += batch.count
    }

    /// The link answered `not-ready` and tells it is loaded: the run goes on where it stood.
    func takeLoaded() {
        loads += 1
        guard state == .waiting, let run = active else { return }
        if listed {
            state = .running
            pump()
        } else {
            state = .listing
            Task { await list(run) }
        }
    }

    // MARK: what the link tells

    /// A `found` effect: ignored unless it is of the run that goes (a stopped run's, or an older one's, may still arrive).
    func take(found effect: HostValue) {
        guard let run = effect["run"]?.numberValue.map(Int.init), run == active else { return }
        if effect["stopped"] == .bool(true) { return invalidate() }
        if effect["done"] == .bool(true) {
            // What the link left unheard after a refusal could not be searched; what it dropped on its checks (a bad signature, a covered message) is only passed.
            if effect["unsearched"] != nil { unsearch(Array(inFlight.values)) } else { opened += inFlight.count }
            inFlight = [:]
            return pump()
        }
        // A position not in the batch is one told twice (a batch asked again after a reconnection): it adds nothing.
        guard let position = effect["position"]?.numberValue.map(Int.init), let c = inFlight.removeValue(forKey: position) else { return }
        if effect["unread"] != nil { return unsearch([c]) }
        opened += 1
        guard let text = effect["text"]?.stringValue else { return }
        let entry = Entry(candidate: c, text: Self.searchable(Message(view: Self.view(c, text: text))))
        if keeps { cache[position] = entry }
        consider(position, entry)
    }

    /// A batch of views: what the table of design 3.4 does with each, and the texts of the messages the screens are delivered while the cache lives.
    func take(views: [HostValue]) {
        for view in views {
            switch view["do"]?.stringValue {
            case "message": intake(view)
            case "deletion": delete(view)
            case "refused", "put-back", "fault": invalidate()
            case "incarnation" where view["changed"] == .bool(true): invalidate()
            default: break
            }
        }
    }

    /// A message the screens were delivered, of a channel a run listed, joins the cache: the next run finds it without asking the link.
    private func intake(_ view: HostValue) {
        guard (isOpen && keeps) || timer != nil, let m = Message(view: view), [1, 2, 4, 5, 9].contains(m.kind), m.body != .unreadable, channels.contains(m.channel) else { return }
        cache[m.position] = Entry(m)
    }

    private func delete(_ view: HostValue) {
        guard let channel = view["channel"]?.bytesValue else { return }
        if view["scope"]?.stringValue == "channel" {
            cache = cache.filter { $0.value.channel != channel }
            results.removeAll { $0.channel == channel }
            deleted.insert(channel)
            let before = pending.count + retries.reduce(0) { $0 + $1.count } + inFlight.count
            pending = pending.filter { $0.channel != channel }
            retries = retries.map { $0.filter { $0.channel != channel } }.filter { !$0.isEmpty }
            inFlight = inFlight.filter { $0.value.channel != channel }
            total -= before - (pending.count + retries.reduce(0) { $0 + $1.count } + inFlight.count)
            unsearchedBy[channel] = nil
            return
        }
        let gone = Set((view["covered"]?.arrayValue ?? []).compactMap { r in
            r["device"]?.bytesValue.flatMap { d in r["name"]?.bytesValue.map { MessageRef(device: d, name: $0) } }
        })
        cache = cache.filter { !gone.contains($0.value.ref) }
        results.removeAll { gone.contains($0.ref) }
    }

    // MARK: the cache

    /// Memory pressure: the texts go at once. The list stays whole, and a run that goes on keeps no more.
    func memoryPressure() {
        keeps = false
        clearCache()
    }

    private func clearCache() {
        cache = [:]
        channels = []
        timer?.cancel()
        timer = nil
    }

    // MARK: match

    private func consider(_ position: Int, _ entry: Entry) {
        guard let text = entry.text, text.localizedStandardContains(query) else { return }
        let result = SearchResult(position: position, ref: entry.ref, channel: entry.channel, thread: entry.thread, kind: entry.kind, time: entry.time, snippet: Self.snippet(of: text, around: query))
        // Newest first: a batch is told in ascending order, the batches go down.
        var (low, high) = (0, results.count)
        while low < high {
            let mid = (low + high) / 2
            if results[mid].position > position { low = mid + 1 } else { high = mid }
        }
        results.insert(result, at: low)
    }

    /// The text design 3.3 searches in a message, nil for one that is never a row or has none: a session's title or footer, a control word, a click on a path, and the kinds
    /// the search does not read. Bodies the conversation hides because of another message are searched like any other (S9).
    nonisolated static func searchable(_ m: Message?) -> String? {
        guard let m else { return nil }
        switch m.kind {
        case 1: guard m.sessionText == nil else { return nil }
        case 2: guard !m.control, !m.open else { return nil }
        case 4, 5, 9: break
        default: return nil
        }
        switch m.body {
        case .text(let markdown, _), .part(let markdown), .answer(let markdown): return markdown
        case .file(let title), .request(let title, _, _), .prompt(text: let title): return title
        case .line(let fields): return fields.title
        default: return nil
        }
    }

    /// The candidate's header and what the link opened, as a delivered view, for `Message(view:)` to read.
    private static func view(_ c: SearchCandidate, text: String) -> HostValue {
        var fields: [String: HostValue] = [
            "do": .string("message"), "position": .number(Double(c.position)), "channel": .bytes(c.channel), "sender": .bytes(c.sender), "name": .bytes(c.name),
            "time": .number(c.time.timeIntervalSince1970 * 1000), "kind": .number(Double(c.kind)), "text": .string(text),
        ]
        if let t = c.thread { fields["thread"] = .object(["device": .bytes(t.device), "name": .bytes(t.name)]) }
        return .object(fields)
    }

    /// A line of `text` around its first match, cut with `…` where it goes on. A match `localizedStandardContains` finds that `range(of:)` does not (a width variant) gives the start.
    static func snippet(of text: String, around query: String) -> String {
        let start: String.Index, end: String.Index
        if let r = text.range(of: query, options: searchOptions) {
            start = text.index(r.lowerBound, offsetBy: -lead, limitedBy: text.startIndex) ?? text.startIndex
            end = text.index(start, offsetBy: max(span, text.distance(from: start, to: r.upperBound)), limitedBy: text.endIndex) ?? text.endIndex
        } else {
            start = text.startIndex
            end = text.index(start, offsetBy: span, limitedBy: text.endIndex) ?? text.endIndex
        }
        let line = text[start..<end].components(separatedBy: .newlines).joined(separator: " ")
        return (start > text.startIndex ? "…" : "") + line + (end < text.endIndex ? "…" : "")
    }
}

extension SearchModel.Entry {
    init(candidate c: SearchCandidate, text: String?) {
        self.init(ref: MessageRef(device: c.sender, name: c.name), channel: c.channel, thread: c.thread.map { MessageRef(device: $0.device, name: $0.name).hex }, time: c.time, kind: c.kind, text: text)
    }

    init(_ m: Message) {
        self.init(ref: m.ref, channel: m.channel, thread: m.thread, time: m.time, kind: m.kind, text: SearchModel.searchable(m))
    }
}
