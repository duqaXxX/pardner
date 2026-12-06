// The commit card of the GitHub panel (commit window design, sections 3 and 5): the bot's answer to a `commit` request decoded, the model that holds the commit shown with the
// list it was opened from, its request, a small cache and the folds, and the views that draw it in the card the issue card uses: the message, the people, the files with
// their diffs, and the bar. Held in memory alone; the card never writes anything.
import Conversation
import DesignSystem
import Foundation
import Observation
import SwiftUI

/// What the bot answers to a `commit` request: one JSON blob (`GithubCommitDetail`, `src/chat/seam.ts`).
struct CommitDetail: Decodable, Equatable, Sendable {
    struct File: Decodable, Equatable, Sendable {
        let path: String
        /// The name before a rename.
        var oldPath: String? = nil
        /// `A`, `D`, `M`, `R` or `T`.
        let status: String
        let added: Int
        let removed: Int
        let binary: Bool
        /// The diff from its first `@@` line: empty for a file with none, nil for one the bot's read of the whole patch did not reach.
        let hunks: String?
        /// The diff ends where the bot's bound did.
        let cut: Bool
        /// What the fold holds, made once when the file is made (at decode, off the main actor): a body pass only reads it.
        let content: Content

        init(path: String, oldPath: String? = nil, status: String, added: Int, removed: Int, binary: Bool, hunks: String?, cut: Bool) {
            (self.path, self.oldPath, self.status, self.added, self.removed, self.binary, self.hunks, self.cut) = (path, oldPath, status, added, removed, binary, hunks, cut)
            content = Self.makeContent(binary: binary, hunks: hunks, status: status, cut: cut)
        }

        private enum CodingKeys: String, CodingKey { case path, oldPath, status, added, removed, binary, hunks, cut }

        init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            try self.init(path: c.decode(String.self, forKey: .path), oldPath: c.decodeIfPresent(String.self, forKey: .oldPath), status: c.decode(String.self, forKey: .status),
                          added: c.decode(Int.self, forKey: .added), removed: c.decode(Int.self, forKey: .removed), binary: c.decode(Bool.self, forKey: .binary),
                          hunks: c.decodeIfPresent(String.self, forKey: .hunks), cut: c.decode(Bool.self, forKey: .cut))
        }
    }

    let sha: String
    let parents: [String]
    let author: String
    let authorDate: String
    let committer: String
    let committerDate: String
    let message: String
    let messageCut: Bool
    let files: [File]
    let filesCut: Bool

    static func read(_ data: Data) -> CommitDetail? { try? JSONDecoder().decode(CommitDetail.self, from: data) }

    var isMerge: Bool { parents.count > 1 }

    /// The committer's line, only when the committer is not the author at the author's time.
    var showsCommitter: Bool { committer != author || committerDate != authorDate }

    var added: Int { files.reduce(0) { $0 + $1.added } }
    var removed: Int { files.reduce(0) { $0 + $1.removed } }

    /// `3 files changed, +12 -4`, over the files the answer holds; `No files changed.` for none. When the answer holds the first files only (`filesCut`) no total is true,
    /// so it says `300+ files changed` and no counts.
    var summary: String {
        if filesCut { return "\(files.count)+ files changed" }
        switch files.count {
        case 0: return CommitWords.noFiles
        case 1: return "1 file changed, +\(added) -\(removed)"
        default: return "\(files.count) files changed, +\(added) -\(removed)"
        }
    }
}

extension CommitDetail.File {
    /// `new` for a file, `old -> new` for a rename.
    var title: String { oldPath.map { "\($0) -> \(path)" } ?? path }

    /// What a file's fold holds: git's lines in rows for a lazy stack, or the sentence for a file with no diff.
    enum Content: Equatable {
        case diff(rows: [[DiffLine]], cut: Bool)
        case sentence(String)
    }

    fileprivate static func makeContent(binary: Bool, hunks: String?, status: String, cut: Bool) -> Content {
        if binary { return .sentence(CommitWords.binary) }
        guard let hunks else { return .sentence(CommitWords.tooLarge) }
        if hunks.isEmpty { return .sentence(status == "A" || status == "D" ? CommitWords.empty : CommitWords.noTextChanges) }
        return .diff(rows: Self.rows(of: hunks), cut: cut)
    }

    /// `hunks` in rows of at most `LinePreview.rowLines` lines, so that 64 KiB is never one `Text`; the lines are git's, whole.
    static func rows(of hunks: String) -> [[DiffLine]] {
        LinePreview.rows(of: hunks).map { $0.components(separatedBy: "\n").map(DiffLine.init(git:)) } // "\n" alone: a line may end in "\r"
    }
}

enum CommitWords {
    static let update = "Update the bot to read a commit here."
    static let unreadable = "The commit could not be read."
    static let notSent = "The request could not be sent. Read again."
    static let off = "The GitHub panel is turned off in Settings. Turn it on to read a commit."
    static let readAgain = "Read again"
    static let againSuffix = " Read again."
    static let firstParent = "Changes against the first parent."
    static let noFiles = "No files changed."
    static let binary = "Binary file, not shown."
    static let noTextChanges = "No text changes (a rename or a mode change)."
    static let empty = "Empty file."
    static let fileCut = "This file's diff is cut."
    static let tooLarge = "Not shown: the diff is over 512 KiB."
    static let messageCut = "This message is cut."

    static func restarted(_ bot: String) -> String { "\(bot) restarted before it answered." + againSuffix }
    static func notRead(_ bot: String) -> String { "\(bot) could not read the request." + againSuffix }
    static func showing(_ files: Int) -> String { "Showing the first \(files) files." }
    static let words = PanelWords(unreadable: unreadable, notSent: notSent, restarted: { restarted($0) }, notRead: { notRead($0) })
}

/// The commit shown in the card, a copy of the list it was opened from: the arrows move inside the copy (the 30 the panel shows), and a refresh of the panel never reorders it.
/// Each commit is read when it is shown, by its hash, through its own exchange; a commit read stays in a cache of at most `cacheLimit` for as long as the card is open. Closing the
/// card (`leave()`) drops the cache and the exchange's request, with any answer already on the relay.
@MainActor @Observable
final class GithubCommitWindow {
    static let cacheLimit = 8

    private let exchange: PanelExchange<CommitDetail>
    private let commits: [GithubList.Commit]
    private let page: URL?
    private let setting: @MainActor () -> Bool
    /// How many times the setting was said to have changed: read by `note`, so that a switch nothing observes still redraws the card.
    private var settingChanges = 0
    private(set) var index: Int
    private var cache: [String: CommitDetail] = [:]
    /// The hashes in the cache, the oldest first.
    private var kept: [String] = []
    /// The files whose fold the owner turned over since the commit was shown.
    private var turned: Set<Int> = []

    /// Opens on `commits[index]`, among the commits the Commits tab shows, for the panel's `place`; `page` is the repository's page on GitHub.
    init(commits: [GithubList.Commit], index: Int, page: URL?, place: PanelPlace, opener: FileOpener, setting: @escaping @MainActor () -> Bool) {
        (self.commits, self.index, self.page, self.setting) = (commits, index, page, setting)
        exchange = PanelExchange(word: "commit", opener: opener, words: CommitWords.words) { CommitDetail.read($0) }
        exchange.allowed = setting
        exchange.use(place)
        load()
    }

    /// How many commits the cache holds, and how many are in memory at all (the exchange's value is dropped once cached), for the tests of the bound.
    var cachedCount: Int { cache.count }
    var residentCount: Int { cache.count + (exchange.value == nil ? 0 : 1) }

    /// Whether a request waits for its answer: for the tests of a move that must ask nothing.
    var asking: Bool { exchange.waiting }

    /// The entry of the list: what the card draws before the bot has answered.
    var entry: GithubList.Commit { commits[index] }

    /// `3 of 30`.
    var position: String { "\(index + 1) of \(commits.count)" }

    /// The commit's page on GitHub, from the repository's.
    var address: URL? { page.flatMap { URL(string: $0.absoluteString + "/commit/" + entry.sha) } }

    /// The commit's detail: the one the bot answered for the hash shown, from the cache or the exchange. An answer that names another hash is never shown.
    var detail: CommitDetail? {
        if let value = exchange.value, value.sha == entry.sha { return value }
        return cache[entry.sha]
    }

    /// What stands in place of the detail.
    enum Note: Equatable {
        case update
        case waiting(String)
        /// The bot's sentence or the request's, and whether reading again may help (not for a refusal of the bot).
        case sentence(String, again: Bool)
    }

    var note: Note? {
        _ = settingChanges
        guard detail == nil else { return nil }
        if exchange.served == false { return .update }
        if exchange.waiting { return .waiting(exchange.botName) }
        if !setting() { return .sentence(CommitWords.off, again: false) }
        return exchange.sentence.map { .sentence($0, again: !exchange.refused) }
    }

    func canMove(_ step: Int) -> Bool { commits.indices.contains(index + step) }

    /// The previous (-1) or the next (1) commit; the ends stay where they are. The request of the commit left, if it still waits, is replaced.
    func move(_ step: Int) {
        guard canMove(step) else { return }
        index += step
        load()
    }

    /// Whether the fold of file `file` is open: a commit with one file opens it, one with more starts folded, and the owner's turns go against that.
    func isOpen(_ file: Int) -> Bool { (detail?.files.count == 1) != turned.contains(file) }

    func toggle(_ file: Int) {
        if turned.contains(file) { turned.remove(file) } else { turned.insert(file) }
    }

    /// The GitHub setting changed (a switch of the General pane, kept in the defaults, which nothing observes): the view says so, and the note is read again.
    func settingChanged() { settingChanges += 1 }

    /// Asks the bot again for the commit shown (the card's `Read again`).
    func readAgain() { ask() }

    /// The answer read, if there is one, goes to the cache, and the exchange lets go of it (the cache's 8 are the only copies); one for a hash that is none of the card's is no
    /// answer. Run when the exchange's answer changes.
    func settle() async {
        await exchange.settleAnswered()
        if let value = exchange.value {
            // Any commit of the card's list is kept under its own hash, the one shown or not; another is never shown.
            if commits.contains(where: { $0.sha == value.sha }), cache[value.sha] == nil { remember(value) }
            exchange.forget()
        }
        if !exchange.waiting, exchange.sentence == nil, cache[entry.sha] == nil { exchange.say(CommitWords.unreadable) }
    }

    /// The exchange's answer as the views watch it: the card settles when it changes.
    var answered: PanelExchange<CommitDetail>.Answer? { exchange.answered }
    var supersededRead: Int { exchange.supersededRead }
    func sweep() { exchange.sweep() }

    /// The card closes: the cache goes, and so does the exchange's place, which replaces the request that waits, so that it and any answer already on the relay are deleted.
    func leave() {
        (cache, kept, turned) = ([:], [], [])
        exchange.use(nil)
    }

    private func remember(_ value: CommitDetail) {
        cache[value.sha] = value
        kept.append(value.sha)
        while kept.count > Self.cacheLimit { cache[kept.removeFirst()] = nil }
    }

    /// The commit shown is read now, unless it is already held: then the request that waits for the one left is given up.
    private func load() {
        turned = []
        if detail != nil { exchange.cancel() } else { ask() }
    }

    private func ask() {
        // With the setting off no request is made, and the one of the commit left must not stay as the wait for the commit shown.
        if !setting() { exchange.cancel() }
        exchange.refresh(extra: ["sha": entry.sha])
        // Nothing was queued and nothing waits: the request could not be made. A profile that does not serve the panel any more, or a setting turned off, has its own words
        // (`note`); the sentence set here is what the card shows, with its Read again, once the setting is on again.
        if !exchange.waiting, exchange.served != false { exchange.say(CommitWords.notSent) }
    }
}

/// A commit as the card draws it: the header from the list's entry, the message and the people, the files with their diffs, and the bar.
struct GithubCommitView: View {
    let window: GithubCommitWindow
    let viewer: GithubViewer
    @Environment(\.openURL) private var openURL
    @AppStorage(GithubPanelSetting.storageKey) private var githubOn = true

    var body: some View {
        let entry = window.entry
        VStack(alignment: .leading, spacing: 0) {
            header(entry)
            Divider()
            ZStack {
                AppScrollView { content.id(entry.sha) }
                ViewerArrows(noun: "commit", previous: window.canMove(-1) ? { viewer.move(-1) } : nil, next: window.canMove(1) ? { viewer.move(1) } : nil)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            Divider()
            bar
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(PardnerColor.bg)
        // The bot's answer is read, cached and deleted from the relay as it comes; a request replaced meanwhile is deleted too.
        .task(id: window.answered) { await window.settle() }
        .onChange(of: window.supersededRead) { window.sweep() }
        // The switch is in the defaults, which the window's model cannot observe: the view hears it and tells the model, so the note says the panel is off, or no longer does.
        .onChange(of: githubOn) { window.settingChanged() }
    }

    private func header(_ entry: GithubList.Commit) -> some View {
        VStack(alignment: .leading, spacing: PardnerMetrics.cardGap) {
            Text(verbatim: entry.subject).font(PardnerFont.ui(size: 16, weight: .semibold)).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(verbatim: entry.short).font(PardnerFont.mono(size: 12, weight: .regular)).foregroundStyle(PardnerColor.brandText)
                if !entry.line.isEmpty { Text(verbatim: entry.line).font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted).lineLimit(1) }
            }
        }
        .padding(.leading, ViewerArrows.textInset).padding(.trailing, CardClose.room).padding(.vertical, PardnerMetrics.gap)
        .frame(maxWidth: .infinity, minHeight: PardnerMetrics.headerHeight, alignment: .leading)
        .overlay(alignment: .topTrailing) { CardClose(label: "Close the commit") { viewer.close() } }
    }

    @ViewBuilder private var content: some View {
        VStack(alignment: .leading, spacing: PardnerMetrics.gap * 1.5) {
            if let detail = window.detail {
                CommitBody(detail: detail, window: window)
            } else if let note = window.note {
                noteView(note)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, PardnerMetrics.gap * 2).padding(.horizontal, ViewerArrows.textInset)
    }

    @ViewBuilder private func noteView(_ note: GithubCommitWindow.Note) -> some View {
        switch note {
        case .update: line(CommitWords.update)
        case .waiting(let bot): line(PanelWords.waiting(bot))
        case .sentence(let words, let again):
            line(words)
            if again { Button(CommitWords.readAgain) { window.readAgain() }.fixedSize().clickable() }
        }
    }

    private func line(_ words: String) -> some View {
        Text(verbatim: words).font(PardnerFont.ui(size: 13, weight: .regular)).foregroundStyle(PardnerColor.muted).textSelection(.enabled)
    }

    /// Open on GitHub, when the address is an `https` one; the place in the list.
    private var bar: some View {
        HStack(spacing: PardnerMetrics.gap) {
            if let url = window.address.flatMap({ GithubList.address($0.absoluteString) }) { Button("Open on GitHub") { openURL(url) }.fixedSize().clickable() }
            Spacer(minLength: 0)
            Text(verbatim: window.position).font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted).fixedSize()
        }
        .padding(.horizontal, PardnerMetrics.gap * 1.5).frame(height: FileViewer.barHeight)
    }
}

/// The message, the people and the files of a commit that was read.
private struct CommitBody: View {
    let detail: CommitDetail
    let window: GithubCommitWindow

    var body: some View {
        VStack(alignment: .leading, spacing: PardnerMetrics.gap * 1.5) {
            message
            people
            if detail.isMerge { muted(CommitWords.firstParent) }
            Text(verbatim: detail.summary).font(PardnerFont.ui(size: 13, weight: .semibold))
            if detail.filesCut { muted(CommitWords.showing(detail.files.count)) }
            // Lazy, as the thread is: a file's rows are built on screen alone.
            LazyVStack(alignment: .leading, spacing: 6) {
                ForEach(Array(detail.files.enumerated()), id: \.offset) { index, file in
                    CommitFileView(file: file, open: window.isOpen(index)) { window.toggle(index) }
                }
            }
        }
    }

    @ViewBuilder private var message: some View {
        if !detail.message.isEmpty {
            Text(verbatim: detail.message).font(PardnerFont.ui(size: 14, weight: .regular)).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
        }
        if detail.messageCut { muted(CommitWords.messageCut) }
    }

    private var people: some View {
        VStack(alignment: .leading, spacing: 4) {
            person("Author", detail.author, detail.authorDate)
            if detail.showsCommitter { person("Committer", detail.committer, detail.committerDate) }
            labelled("Hash") { Text(verbatim: detail.sha).font(PardnerFont.mono(size: 12, weight: .regular)).textSelection(.enabled) }
            if !detail.parents.isEmpty {
                labelled("Parents") { Text(verbatim: detail.parents.map { String($0.prefix(7)) }.joined(separator: " ")).font(PardnerFont.mono(size: 12, weight: .regular)).textSelection(.enabled) }
            }
        }
    }

    private func person(_ label: String, _ name: String, _ date: String) -> some View {
        let when = GithubList.date(date).map { Naming.dateTime($0) }
        return labelled(label) { Text(verbatim: [name, when].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " \u{00B7} ")).font(PardnerFont.ui(size: 12, weight: .regular)).textSelection(.enabled) }
    }

    private func labelled<V: View>(_ label: String, @ViewBuilder _ value: () -> V) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text(verbatim: label).font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted).frame(width: 72, alignment: .leading)
            value()
        }
    }

    private func muted(_ words: String) -> some View {
        Text(verbatim: words).font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted)
    }
}

/// One file of a commit: its fold (the path, the counts), and under it, while open, the diff in the app's diff rows or the sentence for a file with none.
private struct CommitFileView: View {
    let file: CommitDetail.File
    let open: Bool
    let toggle: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button(action: toggle) {
                HStack(spacing: 8) {
                    Image(systemName: open ? "chevron.down" : "chevron.right").font(.system(size: 10, weight: .semibold)).frame(width: 12)
                    Text(verbatim: file.title).font(PardnerFont.mono(size: 12, weight: .regular)).foregroundStyle(PardnerColor.text).lineLimit(1).truncationMode(.middle)
                    Spacer(minLength: 8)
                    if !file.binary {
                        Text(verbatim: "+\(file.added)").font(PardnerFont.mono(size: 12, weight: .regular)).foregroundStyle(PardnerColor.addText)
                        Text(verbatim: "-\(file.removed)").font(PardnerFont.mono(size: 12, weight: .regular)).foregroundStyle(PardnerColor.delText)
                    }
                }
                .padding(.horizontal, 8).padding(.vertical, 6).frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
            }
            .buttonStyle(.clickable).accessibilityLabel(file.title).accessibilityValue(open ? "expanded" : "collapsed")
            if open { fold }
        }
        .background(PardnerColor.surface, in: RoundedRectangle(cornerRadius: 6))
        .overlay(RoundedRectangle(cornerRadius: 6).stroke(PardnerColor.line))
    }

    @ViewBuilder private var fold: some View {
        Divider()
        switch file.content {
        case .sentence(let words):
            Text(verbatim: words).font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted).padding(8)
        case .diff(let rows, let cut):
            LazyVStack(alignment: .leading, spacing: 0) {
                ForEach(rows.indices, id: \.self) { DiffRowText(lines: rows[$0], first: $0 == 0, last: $0 == rows.count - 1) }
            }
            .textSelection(.enabled)
            if cut { Text(verbatim: CommitWords.fileCut).font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted).padding(8) }
        }
    }
}
