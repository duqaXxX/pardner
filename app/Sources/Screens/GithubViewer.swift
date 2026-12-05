// The issue card of the GitHub panel (issue window design, sections 3 and 5): the model that holds the issue shown with the list it was opened from, and the views that
// draw it over the main window as the file viewer's card: the issue's header, its body as Markdown, and the bar. Nothing is asked of the bot and nothing is stored.
import Conversation
import DesignSystem
import Foundation
import Observation
import SwiftUI

/// The issue shown in the card, a copy of the list it was opened from. The arrows move inside the copy and a refresh of the panel never reorders or replaces it; the card says when
/// the copy was read (`readAt`, the list's own). Held in memory by `GithubPanelModel`, which outlives the window, so the main window closes it itself (`MainWindow.cardShown`).
@MainActor @Observable
final class GithubViewer {
    private var issues: [GithubList.Issue] = []
    private var index = 0
    /// When the bot read the list the issues were copied from.
    private(set) var readAt: Date?

    /// The commit card, while one is open (commit window design): a kind of entry of this viewer, so that every closing reaches `close()`, which ends its request.
    private(set) var commit: GithubCommitWindow?

    /// The issue shown; nil while the card is closed or shows a commit.
    var shown: GithubList.Issue? { issues.indices.contains(index) ? issues[index] : nil }

    /// Whether a card of the panel, an issue's or a commit's, is open.
    var isOpen: Bool { shown != nil || commit != nil }

    /// `3 of 17`: the place of the issue or the commit in the copy.
    var position: String? { commit?.position ?? (shown == nil ? nil : "\(index + 1) of \(issues.count)") }

    /// Opens `issue` among `list`, the issues the panel's tab shows now, read at `readAt`. An issue the list does not hold opens nothing.
    func open(_ issue: GithubList.Issue, among list: [GithubList.Issue], readAt: Date?) {
        guard let at = list.firstIndex(where: { $0.number == issue.number }) else { return }
        leaveCommit()
        (issues, index, self.readAt) = (list, at, readAt)
    }

    /// Opens the commit card `window`; the card of an issue, if one was shown, gives way.
    func open(commit window: GithubCommitWindow) {
        close()
        commit = window
    }

    /// Whether there is an entry `step` (-1 or 1) from the one shown.
    func canMove(_ step: Int) -> Bool { commit?.canMove(step) ?? (shown != nil && issues.indices.contains(index + step)) }

    /// Moves to the previous (-1) or the next (1) entry of the copy; the ends stay where they are.
    func move(_ step: Int) {
        if let commit { commit.move(step) } else if canMove(step) { index += step }
    }

    /// The one close: Esc, Close, a change of place or of channel and the window appearing again all come here.
    func close() {
        leaveCommit()
        (issues, index, readAt) = ([], 0, nil)
    }

    private func leaveCommit() {
        commit?.leave()
        commit = nil
    }
}

/// The card, an issue's or a commit's, with its keys: the left and right arrows move through the copy, `Esc` closes (as `FileOverlay` does for files; `onKeyPress` runs before the responder chain).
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
        if let commit = viewer.commit { GithubCommitView(window: commit, viewer: viewer) } else if let issue = viewer.shown { GithubIssueView(issue: issue, viewer: viewer) }
    }
}

/// An issue as the card draws it: the header, the body as Markdown with the arrows at its edges, and the bar.
struct GithubIssueView: View {
    let issue: GithubList.Issue
    let viewer: GithubViewer
    @Environment(\.openURL) private var openURL

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            header
            Divider()
            ZStack {
                if Self.drawsAsText(issue.body) {
                    // As a file over the bound is drawn (`FileContent`): one SwiftUI `Text` of the whole body would be rebuilt at every message the relay delivers.
                    MonospaceTextView(text: issue.body).padding(.horizontal, PardnerMetrics.gap + ViewerArrows.width).id(issue.number)
                } else {
                    ScrollView { text }.id(issue.number)
                }
                ViewerArrows(noun: "issue", previous: viewer.canMove(-1) ? { viewer.move(-1) } : nil, next: viewer.canMove(1) ? { viewer.move(1) } : nil)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            Divider()
            bar
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(PardnerColor.bg)
    }

    /// Whether `body` is past what `MarkdownView` reads (`CodeSpans.most`, counted in UTF-8 bytes as `FileContent` does) and is drawn as plain text.
    static func drawsAsText(_ body: String) -> Bool { body.utf8.count > CodeSpans.most }

    /// The title, the line under it, then the state, the labels and the comments.
    private var header: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(verbatim: issue.title).font(PardnerFont.ui(size: 16, weight: .semibold)).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
            Text(verbatim: issue.cardLine(now: Date())).font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted).lineLimit(1)
            HStack(spacing: 8) {
                GithubPillView(pill: GithubPill(text: issue.isOpen ? "Open" : "Closed", tone: issue.isOpen ? .good : .neutral))
                ForEach(Array(issue.labels.enumerated()), id: \.offset) { GithubPillView(pill: GithubPill(text: $0.element.name, tone: .neutral)) }
                if let comments = issue.commentsWords { Text(verbatim: comments).font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted) }
                Spacer(minLength: 0)
            }
        }
        .padding(.horizontal, PardnerMetrics.gap * 1.5).padding(.vertical, PardnerMetrics.gap)
        .frame(maxWidth: .infinity, minHeight: PardnerMetrics.headerHeight, alignment: .leading)
    }

    /// The body, kept clear of the arrows at the card's edges.
    private var text: some View {
        Group {
            if issue.body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                Text(verbatim: GithubWords.noBody).foregroundStyle(PardnerColor.muted)
            } else {
                MarkdownView(text: issue.body, copy: { Clipboard.copy(issue.body) }).designLines()
            }
        }
        .textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, PardnerMetrics.gap * 2).padding(.horizontal, PardnerMetrics.gap * 2.5 + ViewerArrows.width)
    }

    /// `Read from the list at <date and time>`: a time alone says nothing of a list read on another day.
    static func readWords(_ readAt: Date) -> String { "Read from the list at \(Naming.dateTime(readAt))" }

    /// Open on GitHub, when the address is an `https` one; when the list was read; the place in the list; Close.
    private var bar: some View {
        HStack(spacing: PardnerMetrics.gap) {
            if let url = GithubList.address(issue.url) { Button("Open on GitHub") { openURL(url) }.fixedSize() }
            if let readAt = viewer.readAt {
                Text(verbatim: Self.readWords(readAt)).font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted).lineLimit(1)
            }
            Spacer(minLength: 0)
            if let position = viewer.position { Text(verbatim: position).font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted).fixedSize() }
            Button("Close") { viewer.close() }.fixedSize()
        }
        .padding(.horizontal, PardnerMetrics.gap * 1.5).frame(height: FileViewer.barHeight)
    }
}

/// The two circle buttons at the centre's edges that move to the previous and the next item, none where there is no neighbour (a closure that is nil). Drawn over the file viewer's
/// file and over the issue card's body; `noun` is `file` or `issue`.
struct ViewerArrows: View {
    static let width: CGFloat = 36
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
