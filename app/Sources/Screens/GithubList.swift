// The rules of the GitHub panel's content (files and GitHub panels design, section 6, "Blob JSON" and "App"): the bot's lists, the pills of a pull request, the
// lines under a row, the words and the references a tick carries. Plain values: no window.
import Foundation

/// What the bot answers to `/github`: one JSON blob with the pull requests, the issues and the commits of the channel's repository (`GithubPanel`,
/// `src/chat/seam.ts`). A list that failed is empty and named in `errors`; the others still answer.
struct GithubList: Decodable, Equatable, Sendable {
    struct Pull: Decodable, Equatable, Sendable, Identifiable {
        let number: Int
        let title: String
        /// The author's login, as the bot reduced it; empty when GitHub names none.
        let author: String
        let updatedAt: String
        let isDraft: Bool
        let headRefName: String
        let baseRefName: String
        /// gh's `reviewDecision`: `APPROVED`, `CHANGES_REQUESTED`, `REVIEW_REQUIRED` or empty.
        let reviewDecision: String
        /// `passed`, `failing <n>`, `pending <done>/<total>` or `none`; a bot of before the counts sent a bare `pending`.
        let checks: String
        let url: String
        var id: Int { number }
    }

    struct Label: Decodable, Equatable, Sendable {
        let name: String
        let color: String
    }

    struct Issue: Decodable, Equatable, Sendable, Identifiable {
        let number: Int
        let title: String
        /// `OPEN` or `CLOSED`; the bot lists open issues, an older one also closed ones.
        let state: String
        let labels: [Label]
        let author: String
        let comments: Int
        let updatedAt: String
        let body: String
        let url: String
        /// When the issue was opened and when it closed, as gh writes them. A bot of before the card does not send them (nil); an open issue's `closedAt` is the bot's empty string.
        var createdAt: String? = nil
        var closedAt: String? = nil
        /// The issue's planning status on GitHub (`In progress`, `Backlog`); nil when it has none or a bot of before does not send it.
        var status: String? = nil
        var id: Int { number }
        var isOpen: Bool { state.uppercased() == "OPEN" }
        var isInProgress: Bool { status == "In progress" }
    }

    struct Commit: Decodable, Equatable, Sendable, Identifiable {
        let sha: String
        let author: String
        let date: String
        let subject: String
        var id: String { sha }
        /// The first seven characters, as git shows a commit.
        var short: String { String(sha.prefix(7)) }
    }

    /// One run that failed while the others answered: `source` is `prs`, `issues` or `commits`.
    struct Failure: Decodable, Equatable, Sendable {
        let source: String
        let message: String
    }

    /// `owner/name` from the `origin` remote.
    let repository: String?
    let defaultBranch: String?
    /// When the bot read the lists, in epoch milliseconds.
    let readAt: Double
    let prs: [Pull]
    let issues: [Issue]
    let commits: [Commit]
    let errors: [Failure]
    /// How many issues are open in all, which `issues` holds the newest of; nil from a bot of before the count, or when it could not count.
    var totalOpen: Int? = nil

    private enum CodingKeys: String, CodingKey {
        case repository, defaultBranch, readAt, prs, issues, commits, errors
        case totalOpen = "openIssues"
    }

    static func read(_ data: Data) -> GithubList? { try? JSONDecoder().decode(GithubList.self, from: data) }

    /// The issues the tab lists: a bot of before the open list also sent closed ones.
    var openIssues: [Issue] { issues.filter(\.isOpen) }

    /// The sentence of the run that failed for `source`, which the panel shows over its list.
    func failure(of source: String) -> String? { errors.first { $0.source == source }?.message }

    /// The page of the repository on GitHub, or nil for a name that is no `owner/name` of the characters GitHub allows, or whose name is only dots (the bot checked it,
    /// `targetOf` in `src/core/flows/github-panel.ts`; so does the app, which opens it).
    var page: URL? {
        guard let repository, repository.range(of: #"^[A-Za-z0-9][A-Za-z0-9_-]*/[A-Za-z0-9._][A-Za-z0-9._-]*$"#, options: .regularExpression) != nil,
              repository.range(of: #"/\.+$"#, options: .regularExpression) == nil else { return nil }
        return URL(string: "https://github.com/" + repository)
    }

    /// The address a number opens: only an `https` one, whatever the bot sent.
    static func address(_ url: String) -> URL? {
        guard let parsed = URL(string: url), parsed.scheme?.lowercased() == "https", parsed.host != nil else { return nil }
        return parsed
    }

    /// A time of gh's (`Z`) or of git's (an offset), with or without fractions of a second.
    static func date(_ iso: String) -> Date? {
        (try? Date(iso, strategy: .iso8601)) ?? (try? Date(iso, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)))
    }
}

/// A state of a pull request, drawn as a pill.
struct GithubPill: Equatable {
    enum Tone: Equatable { case good, bad, waiting, neutral }
    let text: String
    let tone: Tone
    /// What VoiceOver reads when the text alone would be misread (`4/9` as a date); nil reads the text.
    var spoken: String?
}

extension GithubList.Pull {
    /// `<done>/<total>`: two numbers of ASCII digits around one slash, a total of at least 1 and no more done than the total; anything else has no counts.
    private static func counts(_ words: Substring) -> (done: Int, total: Int)? {
        let parts = words.split(separator: "/", omittingEmptySubsequences: false)
        guard parts.count == 2, parts.allSatisfy({ !$0.isEmpty && $0.utf8.allSatisfy { (48...57).contains($0) } }),
              let done = Int(parts[0]), let total = Int(parts[1]), total >= 1, done <= total else { return nil }
        return (done, total)
    }

    /// The pills of a row: the checks, the review and the draft. A state the bot or gh adds later has none.
    var pills: [GithubPill] {
        var pills: [GithubPill] = []
        switch checks {
        case "passed": pills.append(GithubPill(text: "Checks passed", tone: .good))
        case let pending where pending.hasPrefix("pending "):
            if let (done, total) = Self.counts(pending.dropFirst("pending ".count)) {
                pills.append(GithubPill(text: "Checks pending \(done)/\(total)", tone: .waiting, spoken: "Checks pending, \(done) of \(total) done"))
            } else {
                pills.append(GithubPill(text: "Checks pending", tone: .waiting))
            }
        case let failing where failing.hasPrefix("failing "):
            if let count = Int(failing.dropFirst("failing ".count)), count > 0 {
                pills.append(GithubPill(text: count == 1 ? "1 check failing" : "\(count) checks failing", tone: .bad))
            }
        default: break
        }
        switch reviewDecision {
        case "REVIEW_REQUIRED": pills.append(GithubPill(text: "Review required", tone: .waiting))
        case "CHANGES_REQUESTED": pills.append(GithubPill(text: "Changes requested", tone: .bad))
        case "APPROVED": pills.append(GithubPill(text: "Approved", tone: .good))
        default: break
        }
        if isDraft { pills.append(GithubPill(text: "Draft", tone: .neutral)) }
        return pills
    }

    /// `#n · opened by <login> · updated <relative> · <head> into <base>`; a part the bot left empty is left out.
    func line(now: Date) -> String {
        var parts = ["#\(number)"]
        if !author.isEmpty { parts.append("opened by \(author)") }
        if let updated = GithubList.date(updatedAt) { parts.append("updated " + PanelAge.words(updated, now: now)) }
        if !headRefName.isEmpty, !baseRefName.isEmpty { parts.append("\(headRefName) into \(baseRefName)") }
        return parts.joined(separator: " \u{00B7} ")
    }

    var reference: Reference { .pullRequest(number: number, title: title, url: url) }
}

extension GithubList.Issue {
    /// `#n · opened by <login> · updated <relative>`, then the comments when there are any.
    func line(now: Date) -> String {
        var parts = ["#\(number)"]
        if !author.isEmpty { parts.append("opened by \(author)") }
        if let updated = GithubList.date(updatedAt) { parts.append("updated " + PanelAge.words(updated, now: now)) }
        if let words = commentsWords { parts.append(words) }
        return parts.joined(separator: " \u{00B7} ")
    }

    /// The pills of a row: the `In progress` status, then the labels.
    var pills: [GithubPill] { (isInProgress ? [GithubPill(text: "In progress", tone: .waiting)] : []) + labels.map { GithubPill(text: $0.name, tone: .neutral) } }

    /// `1 comment` or `N comments`; nil for none.
    var commentsWords: String? { comments == 0 ? nil : comments == 1 ? "1 comment" : "\(comments) comments" }

    var reference: Reference { .issue(number: number, title: title, url: url) }
}

extension GithubList.Commit {
    /// `<author> · <date>`: the commit's own day and time.
    var line: String {
        var parts: [String] = []
        if !author.isEmpty { parts.append(author) }
        if let when = GithubList.date(date) { parts.append(Naming.dateTime(when)) }
        return parts.joined(separator: " \u{00B7} ")
    }

    var reference: Reference { .commit(sha: sha, subject: subject) }
}

/// How long ago, in the words the panels' headers and rows share.
enum PanelAge {
    /// `just now`, `N min ago`, `N h ago`, then the date and time.
    static func words(_ date: Date, now: Date) -> String {
        let age = now.timeIntervalSince(date)
        switch age {
        case ..<60: return "just now"
        case ..<3600: return "\(Int(age / 60)) min ago"
        case ..<86_400: return "\(Int(age / 3600)) h ago"
        default: return Naming.dateTime(date)
        }
    }
}

enum GithubWords {
    static let update = "Update the bot to see its GitHub pull requests and issues here."
    static let unreadable = "The GitHub lists could not be read."
    static let notSent = FilesWords.notSent
    static let noPulls = "No open pull requests."
    static let noIssues = "No issues."
    static let noCommits = "No commits."
    static let noBody = "This issue has no description."
    /// The line over the lists, and the one under the pull requests and the commits: the prototype's words.
    static let hint = "Tick items to add them to your message."
    static let readOnly = "Pull requests and commits open read-only. Change them on GitHub."

    /// The line that ends the issues when GitHub holds more open ones than the bot sent.
    static func showing(_ shown: Int, of total: Int) -> String { "Showing the \(shown) newest of \(total) open issues." }

    static func restarted(_ bot: String) -> String { "\(bot) restarted before sending the GitHub lists. Refresh to ask again." }
    static func notRead(_ bot: String) -> String { "\(bot) could not read the request. Refresh to ask again." }
    static let words = PanelWords(unreadable: unreadable, notSent: notSent, restarted: { restarted($0) }, notRead: { notRead($0) })

    /// "Read with mini's credentials": whose `gh` the lists were read with.
    static func credentials(bot: String) -> String { "Read with \(bot)'s credentials" }

    /// The core's sentences say "the bot's machine"; the owner reads the bot's name.
    static func named(_ sentence: String, bot: String) -> String { sentence.replacingOccurrences(of: "the bot's machine", with: "\(bot)'s machine") }

    /// A sentence of the bot as the alert draws it: its inline Markdown (the command in backticks), with no link: gh's own words ride in it.
    static func alert(_ sentence: String, bot: String) -> AttributedString {
        let text = named(sentence, bot: bot)
        guard var shown = try? AttributedString(markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)) else { return AttributedString(text) }
        for run in shown.runs where run.link != nil { shown[run.range].link = nil }
        return shown
    }
}
