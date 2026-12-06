// The issue and pull request cards of the GitHub panel (cards design, sections 4 and 5): the bot's answer to a `github-item` request decoded, the lines each card draws from
// it, the model that asks for it and keeps a few, and the card's views. The card opens at once from the list's copy and fills in when the answer comes. Held in memory
// alone; the card never writes anything.
import Conversation
import DesignSystem
import Foundation
import Observation
import SwiftUI

/// An issue or a pull request of the panel's repository: what the viewer shows and what a request names.
struct ItemKey: Hashable, Sendable {
    /// The wire's `item`.
    enum Kind: String, Sendable { case issue, pull }
    let kind: Kind
    let number: Int

    /// The word of the arrows and the close button.
    var noun: String { kind == .issue ? "issue" : "pull request" }
}

/// What the bot answers to a `github-item` request (`GithubItemDetail`, `src/chat/seam.ts`). The fields of one kind are nil in the other.
struct ItemDetail: Decodable, Equatable, Sendable {
    struct Comment: Decodable, Equatable, Sendable {
        let author: String
        /// Empty for a minimized comment.
        let body: String
        let createdAt: String
        let minimized: Bool
        /// The bot cut the body at its bound.
        let cut: Bool
        let url: String
        /// A review's state; nil for a comment.
        let state: String?
    }

    /// An issue or pull request that this one names, with its repository as `owner/name`.
    struct Reference: Decodable, Equatable, Sendable {
        let number: Int
        let repository: String
        let url: String
    }

    struct File: Decodable, Equatable, Sendable {
        let path: String
        let added: Int
        let removed: Int
    }

    /// One check of a pull request's list (`GithubCheck`, `src/chat/seam.ts`).
    struct Check: Decodable, Equatable, Sendable {
        /// The token a row's mark and workflow are drawn in.
        enum Tone: Equatable { case ok, fail, pending, muted }

        let name: String
        /// The workflow of a check run; empty for a status context.
        let workflow: String
        /// `fail`, `pending`, `pass`, `skipped` or `neutral`.
        let state: String
        let startedAt: String
        let completedAt: String
        let url: String

        // A later bot may send fewer fields: a missing one reads empty, so the card still shows.
        private enum Key: String, CodingKey { case name, workflow, state, startedAt, completedAt, url }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: Key.self)
            name = try c.decodeIfPresent(String.self, forKey: .name) ?? ""
            workflow = try c.decodeIfPresent(String.self, forKey: .workflow) ?? ""
            state = try c.decodeIfPresent(String.self, forKey: .state) ?? ""
            startedAt = try c.decodeIfPresent(String.self, forKey: .startedAt) ?? ""
            completedAt = try c.decodeIfPresent(String.self, forKey: .completedAt) ?? ""
            url = try c.decodeIfPresent(String.self, forKey: .url) ?? ""
        }

        var tone: Tone {
            switch state {
            case "pass": .ok
            case "fail": .fail
            case "pending": .pending
            default: .muted
            }
        }

        var mark: String {
            switch tone {
            case .ok: "\u{2713}"
            case .fail: "\u{2715}"
            case .pending: "\u{25CF}"
            case .muted: "\u{2013}"
            }
        }

        /// `running` for a pending check that has started and `queued` for one that has not; else how long it took as the terminal counts a run (`2m 05s`) when both its times read; else nothing.
        var timeWords: String {
            if state == "pending" { return startedAt.isEmpty ? ItemWords.queued : ItemWords.running }
            guard let start = GithubList.date(startedAt), let end = GithubList.date(completedAt) else { return "" }
            return Naming.elapsed(end.timeIntervalSince(start))
        }

        /// Where a click on the name goes: an `https` address only.
        var address: URL? { GithubList.address(url) }

        /// What a screen reader says of the row, in words in place of the mark: `build, failed, 2m 05s`, `lint, running`. A state this app does not know has no state word.
        var spoken: String {
            let word: String = switch state {
            case "pass": "passed"
            case "fail": "failed"
            case "pending": timeWords
            case "skipped", "neutral": state
            default: ""
            }
            return [name, word, state == "pending" ? "" : timeWords].filter { !$0.isEmpty }.joined(separator: ", ")
        }
    }

    let item: String
    let number: Int
    let title: String
    let state: String
    let author: String
    let assignees: [String]
    let labels: [GithubList.Label]
    let milestone: String
    let createdAt: String
    let updatedAt: String
    let closedAt: String
    let url: String
    let body: String
    let bodyCut: Bool
    let comments: [Comment]
    /// How many comments older than the first of `comments` the bot left out.
    let earlier: Int
    // An issue's.
    let stateReason: String?
    let status: String?
    let closedBy: [Reference]?
    // A pull request's.
    let isDraft: Bool?
    let headRefName: String?
    let baseRefName: String?
    let mergedAt: String?
    let additions: Int?
    let deletions: Int?
    let changedFiles: Int?
    let reviewDecision: String?
    let checks: String?
    /// The checks one by one; nil from a bot that sends none, which leaves the summary line alone.
    let checkList: [Check]?
    let closes: [Reference]?
    let files: [File]?

    static func read(_ data: Data) -> ItemDetail? { try? JSONDecoder().decode(ItemDetail.self, from: data) }

    var key: ItemKey? { ItemKey.Kind(rawValue: item).map { ItemKey(kind: $0, number: number) } }
}

/// One line of a card's header: pills, then words.
struct ItemLine: Equatable {
    var pills: [GithubPill] = []
    let text: String
}

enum ItemLines {
    private static func when(_ iso: String?) -> String? { iso.flatMap(GithubList.date).map { Naming.dateTime($0) } }
    private static func join(_ parts: [String?]) -> String { parts.compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " \u{00B7} ") }

    /// `opened by <author> on <date>`; a part the bot left empty or that does not read is left out.
    static func opened(_ author: String, _ created: String?) -> String? {
        switch (author.isEmpty ? nil : author, when(created)) {
        case (nil, nil): nil
        case (let who?, nil): "opened by \(who)"
        case (nil, let day?): "opened on \(day)"
        case (let who?, let day?): "opened by \(who) on \(day)"
        }
    }

    static func updated(_ iso: String?) -> String? { when(iso).map { "updated \($0)" } }

    /// The state, the `In progress` status when there is one, then who opened it, when it closed (a closed issue only) and when it was updated.
    static func issue(open: Bool, reason: String?, status: String?, author: String, created: String?, closed: String?, updated: String?) -> ItemLine {
        let state = reason == "NOT_PLANNED" ? "Closed as not planned" : reason == "DUPLICATE" ? "Closed as duplicate" : "Closed"
        var pills = [GithubPill(text: open ? "Open" : state, tone: open ? .good : .neutral)]
        if status == "In progress" { pills.append(GithubPill(text: "In progress", tone: .waiting)) }
        return ItemLine(pills: pills, text: join([opened(author, created), open ? nil : when(closed).map { "closed \($0)" }, Self.updated(updated)]))
    }

    /// A pull request of the list, before its answer: its pills and the line the row has.
    static func pull(_ pull: GithubList.Pull) -> ItemLine {
        let branches = pull.headRefName.isEmpty || pull.baseRefName.isEmpty ? nil : "\(pull.headRefName) \u{2192} \(pull.baseRefName)"
        return ItemLine(pills: pull.pills, text: join([opened(pull.author, nil), updated(pull.updatedAt), branches]))
    }

    static func review(_ decision: String) -> String {
        switch decision {
        case "APPROVED": "approved"
        case "CHANGES_REQUESTED": "changes requested"
        case "REVIEW_REQUIRED": "required"
        default: decision.lowercased().replacingOccurrences(of: "_", with: " ")
        }
    }

    static func count(_ n: Int, _ noun: String) -> String { "\(n) \(noun)\(n == 1 ? "" : "s")" }

    /// `Labels: a, b · Assignees: x · Milestone: v2`, with a dash for what is empty.
    static func fields(labels: [String], assignees: [String], milestone: String) -> ItemLine {
        func field(_ name: String, _ values: [String]) -> String { "\(name): \(values.isEmpty ? "\u{2014}" : values.joined(separator: ", "))" }
        return ItemLine(text: join([field("Labels", labels), field("Assignees", assignees), field("Milestone", milestone.isEmpty ? [] : [milestone])]))
    }

    /// The header's lines under the headline: the answer's, else the list's copy; a lone card has none until the answer comes.
    static func header(detail: ItemDetail?, issue: GithubList.Issue?, pull: GithubList.Pull?) -> [ItemLine] {
        if let detail { return detail.lines }
        if let issue { return [listed(issue)] }
        return pull.map { [ItemLines.pull($0)] } ?? []
    }

    /// An issue of the list, before its answer: its state, status and labels as pills, and the line the card had before the answers, with the comment count.
    static func listed(_ issue: GithubList.Issue) -> ItemLine {
        let line = Self.issue(open: issue.isOpen, reason: nil, status: issue.status, author: issue.author, created: issue.createdAt, closed: issue.closedAt, updated: issue.updatedAt)
        return ItemLine(pills: line.pills + issue.labels.map { GithubPill(text: $0.name, tone: .neutral) }, text: join([line.text, issue.commentsWords]))
    }

    static func heading(of comment: ItemDetail.Comment) -> String {
        let state = comment.state.map { s -> String in
            switch s {
            case "APPROVED": "approved"
            case "CHANGES_REQUESTED": "requested changes"
            case "COMMENTED": "commented"
            case "DISMISSED": "dismissed"
            default: s.lowercased()
            }
        }
        return join([comment.author, state, when(comment.createdAt)])
    }
}

extension ItemDetail {
    var isOpen: Bool { state.uppercased() == "OPEN" }

    /// The pull requests that close an issue, or the issues a pull request closes, and the word before them.
    var references: [Reference] { closedBy ?? closes ?? [] }
    var referencesLabel: String { key?.kind == .issue ? "Closed by:" : "Closes:" }

    /// What a click on a reference of this card does.
    enum Opens: Equatable {
        case card(ItemKey)
        case page(URL)
        case nothing
    }

    private func isHere(_ reference: Reference, in repository: String?) -> Bool {
        guard let repository, !repository.isEmpty else { return false }
        return reference.repository.lowercased() == repository.lowercased()
    }

    /// A reference of the repository the panel is of (compared in any case) opens its card, of the other kind than this one's; any other opens its page on GitHub, an `https` one only:
    /// its number means nothing in this repository.
    func opens(_ reference: Reference, in repository: String?) -> Opens {
        if isHere(reference, in: repository) { return .card(ItemKey(kind: key?.kind == .issue ? .pull : .issue, number: reference.number)) }
        return GithubList.address(reference.url).map(Opens.page) ?? .nothing
    }

    /// `#4` for an item of this repository, `owner/name#4` for another's.
    func label(of reference: Reference, in repository: String?) -> String {
        isHere(reference, in: repository) || reference.repository.isEmpty ? "#\(reference.number)" : "\(reference.repository)#\(reference.number)"
    }

    /// How many files changed that `files` does not list: gh gives at most 100.
    var moreFiles: Int { max(0, (changedFiles ?? 0) - (files?.count ?? 0)) }

    /// Whether a pull request's check is still running, which keeps the card asking; an issue has no checks, whatever its answer carries.
    var hasPendingCheck: Bool { key?.kind == .pull && checkList?.contains { $0.state == "pending" } == true }

    var earlierWords: String { "\(earlier) earlier comment\(earlier == 1 ? "" : "s") not shown" }

    /// The header's lines after the headline: an issue's two, a pull request's four.
    var lines: [ItemLine] {
        let fields = ItemLines.fields(labels: labels.map(\.name), assignees: assignees, milestone: milestone)
        guard key?.kind == .pull else {
            return [ItemLines.issue(open: isOpen, reason: stateReason, status: status, author: author, created: createdAt, closed: closedAt, updated: updatedAt), fields]
        }
        let merged = (mergedAt ?? "").isEmpty ? nil : mergedAt
        var pills = [GithubPill(text: merged != nil ? "Merged" : isOpen ? "Open" : "Closed", tone: merged != nil || isOpen ? .good : .neutral)]
        if isDraft == true { pills.append(GithubPill(text: "Draft", tone: .neutral)) }
        let head = headRefName ?? "", base = baseRefName ?? ""
        let ended = merged.flatMap(GithubList.date).map { "Merged on \(Naming.dateTime($0))" } ?? (isOpen ? nil : GithubList.date(closedAt).map { "Closed on \(Naming.dateTime($0))" })
        let review = (reviewDecision ?? "").isEmpty ? nil : "Review: \(ItemLines.review(reviewDecision ?? ""))"
        let size = "+\(additions ?? 0) \u{2212}\(deletions ?? 0) in \(ItemLines.count(changedFiles ?? 0, "file"))"
        return [
            ItemLine(pills: pills, text: head.isEmpty || base.isEmpty ? "" : "\(head) \u{2192} \(base)"),
            ItemLine(text: [ItemLines.opened(author, createdAt), ended ?? ItemLines.updated(updatedAt)].compactMap { $0 }.joined(separator: " \u{00B7} ")),
            ItemLine(text: ["Checks: \(checks ?? "none")", review, size].compactMap { $0 }.joined(separator: " \u{00B7} ")),
            fields,
        ]
    }
}

enum ItemWords {
    static let unreadable = "The card could not be read."
    static let notSent = "The request could not be sent. Read again."
    static let off = "The GitHub panel is turned off in Settings. Turn it on to read this card."
    static let readAgain = "Read again"
    static let cut = "This text is cut."
    static let noBody = "No description."
    static let noFiles = "No files changed."
    static let running = "running"
    static let queued = "queued"

    static func moreFiles(_ n: Int) -> String { "\(ItemLines.count(n, "more file"))" }
    static func restarted(_ bot: String) -> String { "\(bot) restarted before it answered. Read again." }
    static func notRead(_ bot: String) -> String { "\(bot) could not read the request. Read again." }
    static let words = PanelWords(unreadable: unreadable, notSent: notSent, restarted: { restarted($0) }, notRead: { notRead($0) })
}

/// Asks the bot for the issue or pull request the card shows, one request at a time, and keeps the last `cacheLimit` it answered for as long as the card is open. A move to
/// one it holds asks nothing; closing the card drops the cache and the request, with any answer already on the relay. While the pull request shown has a check pending, `keepFresh` asks for it again every `refreshEvery`.
@MainActor @Observable
final class GithubItems {
    static let cacheLimit = 8
    /// How long the card waits between two asks while a check of the pull request it shows is pending.
    static let refreshEvery = Duration.seconds(15)

    private let exchange: PanelExchange<ItemDetail>
    private let setting: @MainActor () -> Bool
    /// How many times the setting was said to have changed: read by `note`, so that a switch nothing observes still redraws the card.
    private var settingChanges = 0
    /// The item the card shows now.
    private(set) var current: ItemKey?
    /// The item the request in flight is for.
    private var requested: ItemKey?
    private var cache: [ItemKey: ItemDetail] = [:]
    /// The keys in the cache, the oldest first.
    private var kept: [ItemKey] = []
    /// The wait between two ticks of `keepFresh`; a test drives it. It throws when its task is cancelled, as `Task.sleep` does.
    @ObservationIgnored var pause: @MainActor (Duration) async throws -> Void = { try await Task.sleep(for: $0) }

    init(opener: FileOpener, setting: @escaping @MainActor () -> Bool) {
        self.setting = setting
        exchange = PanelExchange(word: "github-item", opener: opener, words: ItemWords.words) { ItemDetail.read($0) }
        exchange.allowed = setting
    }

    /// Whether the bot serves the cards; nil while its profile is not read.
    var served: Bool? { exchange.served }
    var asking: Bool { exchange.waiting }
    var cachedCount: Int { cache.count }

    func use(_ place: PanelPlace?) { exchange.use(place) }

    /// The detail of the item shown, once the bot answered for it.
    var detail: ItemDetail? { current.flatMap { cache[$0] } }

    enum Note: Equatable {
        case update
        case waiting(String)
        /// The bot's sentence or the request's, and whether reading again may help (not for a refusal of the bot).
        case sentence(String, again: Bool)
    }

    /// What stands under the header while there is no detail: nothing for an old bot, which shows the list's copy as it did.
    var note: Note? {
        _ = settingChanges
        guard current != nil, detail == nil else { return nil }
        if exchange.served == false { return .update }
        if exchange.waiting { return .waiting(exchange.botName) }
        if !setting() { return .sentence(ItemWords.off, again: false) }
        return exchange.sentence.map { .sentence($0, again: !exchange.refused) }
    }

    /// The card shows `key` now (nil: none): it is asked for unless held, and the request of the one left is replaced or given up.
    func show(_ key: ItemKey?) {
        current = key
        if let key, cache[key] == nil { ask(key) } else { exchange.cancel() }
    }

    func readAgain() { if let current { ask(current) } }

    /// Asks again for the item shown, keeping what the card holds of it until the new answer comes: only when no request waits, the bot serves the cards and the setting is on.
    func recheck() {
        guard let current, !exchange.waiting, exchange.served == true, setting() else { return }
        ask(current)
    }

    /// Until its task is cancelled (the card closes or shows another item), every `refreshEvery` asks again if the answer shown has a pending check. The condition is read at each tick:
    /// a card opened before its first answer has none yet and must tick once it comes. A cancelled sleep throws, which ends the loop.
    func keepFresh() async throws {
        while true {
            try await pause(Self.refreshEvery)
            try Task.checkCancellation()
            if detail?.hasPendingCheck == true { recheck() }
        }
    }

    /// The GitHub setting changed (a switch of the General pane, kept in the defaults, which nothing observes): the view says so, and the note is read again.
    func settingChanged() { settingChanges += 1 }

    /// The bot's profile was read or changed: a card that waited for it (it opened before the profile came) asks now that the bot serves it.
    func servedChanged() {
        guard exchange.served == true, let current, cache[current] == nil, !exchange.waiting, exchange.sentence == nil else { return }
        ask(current)
    }

    /// The panel's lists are read again: the cards held besides the one shown may be old now, and a move to one asks again.
    func panelRefreshed() {
        cache = cache.filter { $0.key == current }
        kept = kept.filter { $0 == current }
    }

    private func ask(_ key: ItemKey) {
        requested = key
        // With the setting off no request is made, and the one of the item left must not stay as the wait for the item shown.
        if !setting() { exchange.cancel() }
        exchange.refresh(extra: ["item": key.kind.rawValue, "number": key.number])
        // Nothing was queued and nothing waits: the request could not be made. A profile not read yet is a wait (`servedChanged` asks when it comes), an old bot and a setting
        // turned off have their own words (`note`); the sentence set here is what the card shows, with its Read again, once the setting is on again.
        if !exchange.waiting, exchange.served == true { exchange.say(ItemWords.notSent) }
    }

    /// The answer read goes to the cache when it is of the kind and the number asked for: a card never shows another item's, nor a pull request's under an issue's number.
    func settle() async {
        await exchange.settleAnswered()
        if let value = exchange.value {
            if let key = value.key, key == requested {
                // A refresh replaces the entry of its key, which stays once in the order.
                cache[key] = value
                kept.removeAll { $0 == key }
                kept.append(key)
                while kept.count > Self.cacheLimit { cache[kept.removeFirst()] = nil }
            }
            exchange.forget()
        }
        if !exchange.waiting, exchange.served == true, exchange.sentence == nil, let current, cache[current] == nil { exchange.say(ItemWords.unreadable) }
    }

    var answered: PanelExchange<ItemDetail>.Answer? { exchange.answered }
    var supersededRead: Int { exchange.supersededRead }
    func sweep() { exchange.sweep() }

    /// The card closes: the cache goes and so does the request that waits, deleted with any answer already on the relay.
    func leave() {
        (current, requested, cache, kept) = (nil, nil, [:], [])
        exchange.cancel()
    }
}

/// The card of an issue or a pull request: the headline and lines, the body and the comments from the answer (the list's copy until it comes), and the bar.
struct GithubItemView: View {
    let viewer: GithubViewer
    @Environment(\.openURL) private var openURL
    @AppStorage(GithubPanelSetting.storageKey) private var githubOn = true

    private var items: GithubItems { viewer.items }
    private var key: ItemKey? { viewer.current }
    private var detail: ItemDetail? { items.detail }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            header
            Divider()
            ZStack {
                if let issue = viewer.shown, detail == nil, Self.drawsAsText(issue.body) {
                    // As a file over the bound is drawn (`FileContent`): one SwiftUI `Text` of the whole body would be rebuilt at every message the relay delivers.
                    MonospaceTextView(text: issue.body).padding(.horizontal, PardnerMetrics.gap + ViewerArrows.width).id(issue.number)
                } else {
                    AppScrollView { content }.id(key)
                }
                ViewerArrows(noun: key?.noun ?? "issue", previous: viewer.canMove(-1) ? { viewer.move(-1) } : nil, next: viewer.canMove(1) ? { viewer.move(1) } : nil)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            Divider()
            bar
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(PardnerColor.bg)
        // The bot's answer is read, cached and deleted from the relay as it comes; a request replaced meanwhile is deleted too.
        .task(id: items.answered) { await items.settle() }
        // The timed refresh, awaited here so that the card's closing or a move to another item cancels it (a task of its own would outlive both).
        .task(id: key) { do { try await items.keepFresh() } catch {} }
        .onChange(of: items.supersededRead) { items.sweep() }
        // The profile may be read after the card opened; the switch is in the defaults, which the model cannot observe: the view hears both and tells the model.
        .onChange(of: items.served) { items.servedChanged() }
        .onChange(of: githubOn) { items.settingChanged() }
    }

    /// Whether `body` is past what `MarkdownView` reads (`CodeSpans.most`, counted in UTF-8 bytes as `FileContent` does) and is drawn as plain text.
    static func drawsAsText(_ body: String) -> Bool { body.utf8.count > CodeSpans.most }

    /// `Read from the list at <date and time>`: a time alone says nothing of a list read on another day.
    static func readWords(_ readAt: Date) -> String { "Read from the list at \(Naming.dateTime(readAt))" }

    private var title: String { detail?.title ?? viewer.shown?.title ?? viewer.shownPull?.title ?? "" }

    /// The header's lines: the answer's, else the list's copy; a lone card has none until the answer comes.
    private var lines: [ItemLine] { ItemLines.header(detail: detail, issue: viewer.shown, pull: viewer.shownPull) }

    /// The title, the `#n` before it, then the lines; the X at the top right.
    private var header: some View {
        VStack(alignment: .leading, spacing: PardnerMetrics.cardGap) {
            (Text(verbatim: "#\(key?.number ?? 0)").foregroundStyle(PardnerColor.muted) + Text(verbatim: title.isEmpty ? "" : " " + title))
                .font(PardnerFont.ui(size: 16, weight: .semibold)).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
            ForEach(Array(lines.enumerated()), id: \.offset) { _, line in
                HStack(spacing: 8) {
                    ForEach(Array(line.pills.enumerated()), id: \.offset) { GithubPillView(pill: $0.element) }
                    if !line.text.isEmpty { Text(verbatim: line.text).font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted).lineLimit(1) }
                    Spacer(minLength: 0)
                }
            }
            note
        }
        .padding(.leading, ViewerArrows.textInset).padding(.trailing, CardClose.room).padding(.vertical, PardnerMetrics.gap)
        .frame(maxWidth: .infinity, minHeight: PardnerMetrics.headerHeight, alignment: .leading)
        .overlay(alignment: .topTrailing) { CardClose(label: "Close the \(key?.noun ?? "issue")") { viewer.close() } }
    }

    /// What the card says of its own request while the answer is not there: the wait, or why it did not come (nothing for an old bot).
    @ViewBuilder private var note: some View {
        switch items.note {
        case .waiting(let bot)?: muted(PanelWords.waiting(bot))
        case .sentence(let words, let again)?:
            HStack(spacing: 8) {
                muted(words)
                if again { Button(ItemWords.readAgain) { items.readAgain() }.fixedSize().clickable() }
            }
        case .update?, nil: EmptyView()
        }
    }

    private func muted(_ words: String) -> some View {
        Text(verbatim: words).font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted).textSelection(.enabled)
    }

    @ViewBuilder private var content: some View {
        if let detail {
            ItemContent(detail: detail, viewer: viewer)
        } else if let issue = viewer.shown {
            text(issue.body)
        }
    }

    /// The list's copy of an issue's body, kept clear of the arrows at the card's edges.
    private func text(_ body: String) -> some View {
        Group {
            if body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                Text(verbatim: GithubWords.noBody).foregroundStyle(PardnerColor.muted)
            } else {
                MarkdownView(text: body, copy: { Clipboard.copy(body) }).designLines()
            }
        }
        .textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, PardnerMetrics.gap * 2).padding(.horizontal, ViewerArrows.textInset)
    }

    /// The item's page: the answer's, else the list's copy's, else built from the repository's.
    private var address: URL? {
        if let url = detail.flatMap({ GithubList.address($0.url) }) ?? (viewer.shown?.url ?? viewer.shownPull?.url).flatMap(GithubList.address) { return url }
        guard let key, let page = viewer.page else { return nil }
        return URL(string: page.absoluteString + (key.kind == .issue ? "/issues/" : "/pull/") + String(key.number))
    }

    /// Open on GitHub, when the address is an `https` one; when the list was read; the place in the list.
    private var bar: some View {
        HStack(spacing: PardnerMetrics.gap) {
            if let url = address { Button("Open on GitHub") { openURL(url) }.fixedSize().clickable() }
            if let readAt = viewer.readAt {
                Text(verbatim: Self.readWords(readAt)).font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted).lineLimit(1)
            }
            Spacer(minLength: 0)
            if let position = viewer.position { Text(verbatim: position).font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted).fixedSize() }
        }
        .padding(.horizontal, PardnerMetrics.gap * 1.5).frame(height: FileViewer.barHeight)
    }
}

/// The rows of a pull request's checks under a `Checks` heading, as the `Files` block's, the first block of the card's body: a mark in the state's token, the name (a click opens its page), the workflow, and the time. Every row is drawn: the body scrolls, the rows do not.
private struct ItemChecks: View {
    let checks: [ItemDetail.Check]
    @Environment(\.openURL) private var openURL

    static let rowHeight: CGFloat = 20

    var body: some View {
        VStack(alignment: .leading, spacing: PardnerMetrics.gap * 1.5) {
            Text(verbatim: "Checks").font(PardnerFont.ui(size: 13, weight: .semibold))
            VStack(alignment: .leading, spacing: 0) {
                ForEach(Array(checks.enumerated()), id: \.offset) { _, check in row(check) }
            }
        }
    }

    private func color(_ tone: ItemDetail.Check.Tone) -> Color {
        switch tone {
        case .ok: PardnerColor.okText
        case .fail: PardnerColor.delText
        case .pending: PardnerColor.agentText
        case .muted: PardnerColor.muted
        }
    }

    private func row(_ check: ItemDetail.Check) -> some View {
        HStack(spacing: 8) {
            Text(verbatim: check.mark).foregroundStyle(color(check.tone)).frame(width: 12)
            if let url = check.address {
                Button { openURL(url) } label: { Text(verbatim: check.name).lineLimit(1).truncationMode(.tail) }
                    .buttonStyle(.clickable).foregroundStyle(PardnerColor.brandText)
            } else {
                Text(verbatim: check.name).foregroundStyle(PardnerColor.text).lineLimit(1).truncationMode(.tail)
            }
            if !check.workflow.isEmpty { Text(verbatim: check.workflow).foregroundStyle(PardnerColor.muted).lineLimit(1) }
            Spacer(minLength: 8)
            Text(verbatim: check.timeWords).foregroundStyle(PardnerColor.muted).lineLimit(1).fixedSize()
        }
        .font(PardnerFont.ui(size: 12, weight: .regular))
        .frame(height: Self.rowHeight)
        .accessibilityElement(children: .combine).accessibilityLabel(check.spoken)
    }
}

/// What the answer holds below the header: a pull request's checks, the references, the body, a pull request's files, the earlier-comments line and the comments.
private struct ItemContent: View {
    let detail: ItemDetail
    let viewer: GithubViewer
    @Environment(\.openURL) private var openURL

    /// The height of the box a body or a comment past the Markdown bound scrolls in.
    static let plainHeight: CGFloat = 320

    var body: some View {
        VStack(alignment: .leading, spacing: PardnerMetrics.gap * 1.5) {
            if detail.key?.kind == .pull, let checks = detail.checkList, !checks.isEmpty { ItemChecks(checks: checks) }
            if !detail.references.isEmpty { references }
            piece(detail.body, cut: detail.bodyCut, empty: ItemWords.noBody)
            if detail.key?.kind == .pull { files }
            if detail.earlier > 0 {
                HStack(spacing: 0) {
                    muted(detail.earlierWords + " \u{00B7} ")
                    if let url = GithubList.address(detail.url) { Button("Open on GitHub") { openURL(url) }.buttonStyle(.clickable).foregroundStyle(PardnerColor.brandText) }
                }
            }
            ForEach(Array(detail.comments.enumerated()), id: \.offset) { _, comment in
                VStack(alignment: .leading, spacing: 4) {
                    Text(verbatim: ItemLines.heading(of: comment)).font(PardnerFont.ui(size: 12, weight: .semibold)).foregroundStyle(PardnerColor.muted)
                    if !comment.minimized { piece(comment.body, cut: comment.cut, empty: nil) }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, PardnerMetrics.gap * 2).padding(.horizontal, ViewerArrows.textInset)
    }

    /// `Closed by: #9 owner/name#4`: the item of this repository opens its card, another opens its page on GitHub.
    private var references: some View {
        WrapRow(spacing: 6) {
            muted(detail.referencesLabel)
            ForEach(Array(detail.references.enumerated()), id: \.offset) { _, reference in
                Button(detail.label(of: reference, in: viewer.repository)) {
                    switch detail.opens(reference, in: viewer.repository) {
                    case .card(let key): viewer.openReference(key)
                    case .page(let url): openURL(url)
                    case .nothing: break
                    }
                }
                .buttonStyle(.clickable).foregroundStyle(PardnerColor.brandText).disabled(detail.opens(reference, in: viewer.repository) == .nothing)
            }
        }
    }

    @ViewBuilder private var files: some View {
        let files = detail.files ?? []
        Text(verbatim: "Files").font(PardnerFont.ui(size: 13, weight: .semibold))
        if files.isEmpty && detail.moreFiles == 0 { muted(ItemWords.noFiles) }
        ForEach(Array(files.enumerated()), id: \.offset) { _, file in
            HStack(spacing: 8) {
                Text(verbatim: file.path).font(PardnerFont.mono(size: 12, weight: .regular)).lineLimit(1).truncationMode(.middle)
                Spacer(minLength: 8)
                Text(verbatim: "+\(file.added)").font(PardnerFont.mono(size: 12, weight: .regular)).foregroundStyle(PardnerColor.addText)
                Text(verbatim: "\u{2212}\(file.removed)").font(PardnerFont.mono(size: 12, weight: .regular)).foregroundStyle(PardnerColor.delText)
            }
        }
        if detail.moreFiles > 0 {
            HStack(spacing: 0) {
                muted(ItemWords.moreFiles(detail.moreFiles) + " \u{00B7} ")
                if let url = GithubList.address(detail.url) { Button("Open on GitHub") { openURL(url) }.buttonStyle(.clickable).foregroundStyle(PardnerColor.brandText) }
            }
        }
    }

    /// A body or a comment: Markdown, or plain text past what `MarkdownView` reads; the sentence for an empty one when there is one.
    @ViewBuilder private func piece(_ body: String, cut: Bool, empty: String?) -> some View {
        if body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            if let empty { muted(empty) }
        } else if GithubItemView.drawsAsText(body) {
            // As a file over the bound is drawn (`FileContent`): one SwiftUI `Text` of the whole piece would be rebuilt at every message the relay delivers. It scrolls in its own box.
            MonospaceTextView(text: body).frame(height: Self.plainHeight)
        } else {
            MarkdownView(text: body, copy: { Clipboard.copy(body) }).designLines().textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
        }
        if cut { muted(ItemWords.cut) }
    }

    private func muted(_ words: String) -> some View {
        Text(verbatim: words).font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted)
    }
}
