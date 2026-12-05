// What the GitHub panel holds (files and GitHub panels design, sections 6 and 7): the request to the bot through the Panels channel, its answer read from the panel's
// store, the lists decoded, the tab and the filter, the issue shown in the card, and the New issue form. The ticked items are the composer's references, not held here.
// The views draw what this says.
import Conversation
import Foundation
import Observation

/// The panel's one setting (files and GitHub panels design, section 6): a switch of the General pane, per Mac, on until the owner turns it off.
enum GithubPanelSetting {
    static let storageKey = "githubPanel"

    static func isOn(_ defaults: UserDefaults = .standard) -> Bool { defaults.object(forKey: storageKey) as? Bool ?? true }
}

@MainActor @Observable
public final class GithubPanelModel {
    typealias Place = PanelPlace

    /// The three lists the tabs show.
    enum Tab: CaseIterable {
        case pulls, issues, commits

        var title: String {
            switch self {
            case .pulls: "Pull requests"
            case .issues: "Issues"
            case .commits: "Commits"
            }
        }
    }

    private let exchange: PanelExchange<GithubList>
    var tab = Tab.pulls
    /// The issues' filter: the open ones, or the closed.
    var showsClosed = false
    /// The issue shown in the card over the main window, a copy of the list it was opened from (`GithubViewer`).
    let viewer = GithubViewer()
    /// The thread the panel's composer sends to: the open thread, and what the owner picks after it; nil is a new thread.
    var target: String?
    /// The New issue form while its window is open.
    private(set) var form: IssueForm?
    private(set) var epoch = 0
    /// Opens the form's window; nil where there is none.
    @ObservationIgnored public var present: (() -> Void)?

    private let opener: FileOpener
    private let setting: @MainActor () -> Bool
    /// The thread open when the panel was last followed: the picker starts on it. The lists are the channel's, so a thread is no part of the place.
    private var thread: String?

    init(opener: FileOpener, setting: @escaping @MainActor () -> Bool = { GithubPanelSetting.isOn() }) {
        (self.opener, self.setting) = (opener, setting)
        exchange = PanelExchange(word: "github", opener: opener, words: GithubWords.words) { GithubList.read($0) }
        exchange.allowed = setting
    }

    var place: Place? { exchange.place }
    var list: GithubList? { exchange.value }
    /// When the bot read the lists: its own `readAt`, not the time its answer was stored.
    var readAt: Date? { list.map { Date(timeIntervalSince1970: $0.readAt / 1000) } }
    /// Whether the bot serves the panel; nil while its profile is not read.
    var served: Bool? { exchange.served }

    /// The panel is about `place` now (`PanelExchange.follow`), a channel's: the thread open is the picker's start, and moving to another thread asks nothing. A new
    /// place closes the card and forgets the tab.
    @discardableResult
    func follow(_ place: Place?, thread: String? = nil, reload: Bool = false) -> Task<Void, Never> {
        if place != exchange.place { (tab, showsClosed) = (.pulls, false); viewer.close() }
        if place != exchange.place || thread != self.thread { (self.thread, target) = (thread, thread) }
        return exchange.follow(place, reload: reload)
    }

    @discardableResult
    func refresh() -> Task<Void, Never> { exchange.refresh() }

    // MARK: the answer

    var answered: PanelExchange<GithubList>.Answer? { exchange.answered }
    var supersededRead: Int { exchange.supersededRead }
    func sweep() { exchange.sweep() }
    func settleAnswered() async { await exchange.settleAnswered() }

    // MARK: what is drawn

    /// The words in place of the lists, or over them: the update line, the wait for the bot, or what the last request came to. A refusal of the bot is no status: `alert`.
    var status: String? {
        if served == false, place != nil { return GithubWords.update }
        if exchange.waiting { return PanelWords.waiting(exchange.botName) }
        return exchange.refused ? nil : exchange.sentence
    }

    /// The bot's refusal, which the panel shows as an alert in place of the lists (design, D1), with "the bot's machine" read as its name.
    var alert: AttributedString? { exchange.refused ? exchange.sentence.map { GithubWords.alert($0, bot: exchange.botName) } : nil }

    /// The alert above the list of `tab`: the run of that list that failed, while the others answer.
    func failure(of tab: Tab) -> AttributedString? {
        let source = switch tab {
        case .pulls: "prs"
        case .issues: "issues"
        case .commits: "commits"
        }
        return list?.failure(of: source).map { GithubWords.alert($0, bot: exchange.botName) }
    }

    /// The count each tab shows: the open pull requests and issues, and the commits.
    func count(_ tab: Tab) -> Int {
        switch tab {
        case .pulls: list?.prs.count ?? 0
        case .issues: list?.openIssues.count ?? 0
        case .commits: list?.commits.count ?? 0
        }
    }

    /// The issues the filter shows.
    var issues: [GithubList.Issue] { showsClosed ? list?.closedIssues ?? [] : list?.openIssues ?? [] }

    /// A click on an issue's title: the card opens on it, among the issues the tab shows now and with the time the list was read; nothing is asked of the bot.
    func open(issue: GithubList.Issue) { viewer.open(issue, among: issues, readAt: readAt) }

    /// A click on a commit: the card opens on it, among the commits the tab shows now, and reads it from the bot (`GithubCommitWindow`); an old bot is told to update.
    func open(commit: GithubList.Commit) {
        guard let place = exchange.place, let list, let at = list.commits.firstIndex(where: { $0.sha == commit.sha }) else { return }
        viewer.open(commit: GithubCommitWindow(commits: list.commits, index: at, page: list.page, place: place, opener: opener, setting: setting))
    }

    /// Where a tick comes from: the bot asked and the repository its lists are of.
    var source: Reference.Source? { exchange.place.map { Reference.Source(bot: $0.bot, folder: list?.repository) } }

    // MARK: the New issue window

    /// Opens the form for the place the panel is about, or brings the one open forward; one open for another place is closed first.
    func newIssue() {
        guard let place = exchange.place, exchange.served == true, setting(), present != nil else { return }
        // A form is aimed at the place it was opened for: another channel's gets a form of its own.
        if let open = form, open.exchange.place != place { closeIssue() }
        if form == nil {
            epoch += 1
            let made = IssueForm(place: place, repository: list?.repository, opener: opener)
            made.begin(allowed: setting)
            made.created = { [weak self] in self?.refreshed(for: place) }
            form = made
        }
        present?()
    }

    /// Asks again after the issue of a form was opened, or may exist: only while the panel still shows the form's place, else its next visit asks.
    @discardableResult
    func refreshed(for place: Place) -> Task<Void, Never> { exchange.place == place ? exchange.refresh() : Task {} }

    /// Closes the form: its request, if one waits for its answer, is deleted with the answer, and what was typed goes.
    func closeIssue() {
        form?.leave()
        form = nil
    }

    /// The window closed: ends the form it showed, and not a newer one opened since.
    func closeIssue(ifEpoch shown: Int) {
        if shown == epoch { closeIssue() }
    }
}
