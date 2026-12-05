// The card of the GitHub panel (issue window design, sections 3 and 5; cards design, section 4): the model that holds the issue, pull request or commit shown with the list it
// was opened from, the overlay that draws it over the main window as the file viewer's card, and the arrows. Nothing is stored.
import Conversation
import DesignSystem
import Foundation
import Observation
import SwiftUI

/// The item shown in the card, a copy of the list it was opened from: an issue or a pull request, or one of neither list (`lone`: a reference to an item the list does not hold).
/// The arrows move inside the copy and a refresh of the panel never reorders or replaces it; the card says when the copy was read (`readAt`, the list's own). The answer to the
/// card's request is `items`'s. Held in memory by `GithubPanelModel`, which outlives the window, so the main window closes it itself (`MainWindow.cardShown`).
@MainActor @Observable
final class GithubViewer {
    private var issues: [GithubList.Issue] = []
    private var pulls: [GithubList.Pull] = []
    private var index = 0
    /// The item of neither list that the card shows: no arrows, no place, no read time.
    private var lone: ItemKey?
    /// When the bot read the list the items were copied from.
    private(set) var readAt: Date?
    /// The repository the lists are of, as `owner/name`, and its page on GitHub: what a reference is compared with and a lone card's address is built from.
    var repository: String?
    var page: URL?
    /// Opens a reference of a card: the panel model finds it in its lists, or opens it alone.
    @ObservationIgnored var openReference: (ItemKey) -> Void = { _ in }
    /// What the bot says of the item shown.
    let items: GithubItems

    /// The commit card, while one is open (commit window design): a kind of entry of this viewer, so that every closing reaches `close()`, which ends its request.
    private(set) var commit: GithubCommitWindow?

    init(items: GithubItems) { self.items = items }

    /// The issue shown from the list; nil while the card is closed or shows a pull request, a lone item or a commit.
    var shown: GithubList.Issue? { lone == nil && issues.indices.contains(index) ? issues[index] : nil }

    /// The pull request shown from the list.
    var shownPull: GithubList.Pull? { lone == nil && pulls.indices.contains(index) ? pulls[index] : nil }

    /// The issue or pull request the card shows.
    var current: ItemKey? { lone ?? shown.map { ItemKey(kind: .issue, number: $0.number) } ?? shownPull.map { ItemKey(kind: .pull, number: $0.number) } }

    /// Whether a card of the panel, an item's or a commit's, is open.
    var isOpen: Bool { current != nil || commit != nil }

    /// `3 of 17`: the place of the item or the commit in the copy; none for a lone item.
    var position: String? { commit?.position ?? (lone == nil && current != nil ? "\(index + 1) of \(max(issues.count, pulls.count))" : nil) }

    /// Opens `issue` among `list`, the issues the panel's tab shows now, read at `readAt`. An issue the list does not hold opens nothing (`open(lone:)` is the way for one).
    func open(_ issue: GithubList.Issue, among list: [GithubList.Issue], readAt: Date?) {
        guard let at = list.firstIndex(where: { $0.number == issue.number }) else { return }
        begin(issues: list, pulls: [], at: at, readAt: readAt)
    }

    /// Opens `pull` among `list`, the pull requests the panel's tab shows now.
    func open(_ pull: GithubList.Pull, among list: [GithubList.Pull], readAt: Date?) {
        guard let at = list.firstIndex(where: { $0.number == pull.number }) else { return }
        begin(issues: [], pulls: list, at: at, readAt: readAt)
    }

    /// Opens an item that is in neither list: the card has its number until the answer fills it, and no arrows.
    func open(lone key: ItemKey) { begin(issues: [], pulls: [], at: 0, readAt: nil, lone: key) }

    private func begin(issues: [GithubList.Issue], pulls: [GithubList.Pull], at: Int, readAt: Date?, lone: ItemKey? = nil) {
        leaveCommit()
        (self.issues, self.pulls, index, self.readAt, self.lone) = (issues, pulls, at, readAt, lone)
        items.show(current)
    }

    /// Opens the commit card `window`; the card of an issue, if one was shown, gives way.
    func open(commit window: GithubCommitWindow) {
        close()
        commit = window
    }

    /// Whether there is an entry `step` (-1 or 1) from the one shown.
    func canMove(_ step: Int) -> Bool { commit?.canMove(step) ?? (lone == nil && current != nil && (0..<max(issues.count, pulls.count)).contains(index + step)) }

    /// Moves to the previous (-1) or the next (1) entry of the copy; the ends stay where they are.
    func move(_ step: Int) {
        if let commit { commit.move(step) } else if canMove(step) {
            index += step
            items.show(current)
        }
    }

    /// The one close: Esc, the X, a change of place or of channel and the window appearing again all come here.
    func close() {
        leaveCommit()
        (issues, pulls, index, readAt, lone) = ([], [], 0, nil, nil)
        items.leave()
    }

    private func leaveCommit() {
        commit?.leave()
        commit = nil
    }
}

/// The card, an item's or a commit's, with its keys: the left and right arrows move through the copy, `Esc` closes (as `FileOverlay` does for files; `onKeyPress` runs before the responder chain).
struct GithubOverlay: View {
    let viewer: GithubViewer
    @FocusState private var focused: Bool

    var body: some View {
        if viewer.isOpen {
            card
                .focusable().focused($focused).focusEffectDisabled()
                .onKeyPress(.escape) { viewer.close(); return .handled }
                .onKeyPress(.leftArrow) { viewer.move(-1); return .handled }
                .onKeyPress(.rightArrow) { viewer.move(1); return .handled }
                .onExitCommand { viewer.close() }
                .onAppear { focused = true }
        }
    }

    @ViewBuilder private var card: some View {
        if let commit = viewer.commit { GithubCommitView(window: commit, viewer: viewer) } else if viewer.current != nil { GithubItemView(viewer: viewer) }
    }
}

/// The two circle buttons at the centre's edges that move to the previous and the next item, none where there is no neighbour (a closure that is nil). Drawn over the file viewer's
/// file and over a card's body; `noun` is `file`, `issue`, `pull request` or `commit`.
struct ViewerArrows: View {
    static let width: CGFloat = 36
    /// Where a card's text starts, clear of the arrows at its edges: the body's inset, and the header's too, so that the two line up.
    static let textInset = PardnerMetrics.gap * 2.5 + width
    let noun: String
    let previous: (() -> Void)?
    let next: (() -> Void)?

    var body: some View {
        HStack {
            arrow(previous, systemName: "chevron.left", label: "Previous \(noun)")
            Spacer()
            arrow(next, systemName: "chevron.right", label: "Next \(noun)")
        }
        .padding(.horizontal, PardnerMetrics.gap * 1.5)
    }

    @ViewBuilder private func arrow(_ action: (() -> Void)?, systemName: String, label: String) -> some View {
        if let action {
            Button(action: action) {
                Image(systemName: systemName).font(.system(size: 14, weight: .semibold)).frame(width: Self.width, height: Self.width)
                    .background(PardnerColor.surface, in: Circle()).overlay(Circle().stroke(PardnerColor.line))
            }
            .buttonStyle(.clickable).help(label).accessibilityLabel(label)
        }
    }
}
