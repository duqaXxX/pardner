// The GitHub panel's content (files and GitHub panels design, sections 6 and 7; decision D3): the tabs, the pull requests, the issues and the commits over what
// `GithubPanelModel` holds; the composer at the panel's foot is the host's `foot`. The rules are in `GithubList.swift` and the model; these views only draw and pass clicks on.
import Conversation
import CoreText
import DesignSystem
import SwiftUI

/// The panel the main window shows: the Files panel's shell with the repository in its header, over the content of the bot's lists, following the channel.
struct GithubPanelHost: View {
    let model: ReadingModel
    let channel: Channel
    let openThread: MessageThread?
    let composers: Composers?
    let ownBots: Set<Data>
    var icons: [Data: NSImage] = [:]
    let options: [SidePanel.Pick]
    @Binding var selection: SidePanel.Pick
    let close: () -> Void
    @Environment(GithubPanelModel.self) private var github: GithubPanelModel?

    var body: some View {
        let cards = ChannelPanel.cards(of: channel, in: model)
        let bot = FilesPanel.bot(thread: openThread?.bot, channel: cards.map(\.bot))
        let place = bot.map { GithubPanelModel.Place(channel: channel.id, thread: nil, bot: $0) }
        let thread = openThread?.key
        let folder = bot.flatMap { channel.bound[$0]?.bind.folder }
        FilesPanel(bot: bot.map { Naming.sender($0, in: model) }, folder: folder, repository: github?.list?.repository, branch: github?.list?.defaultBranch,
                   updated: github?.readAt, options: options, selection: $selection, refresh: place == nil || github == nil ? nil : { github?.refresh() }, close: close,
                   credentials: true, page: github?.list?.page,
                   content: github.map { AnyView(GithubContent(github: $0, composer: composer(github: $0, bot: bot))) }, foot: github.flatMap { foot(github: $0, bot: bot) })
            .onAppear { github?.follow(place, thread: thread, reload: true) }
            .onChange(of: place) { github?.follow(place, thread: thread) }
            .onChange(of: thread) { github?.follow(place, thread: thread) }
            .onChange(of: github?.served) { github?.follow(place, thread: thread) }
            .task(id: github?.answered) { await github?.settleAnswered() }
            .onChange(of: github?.supersededRead) { github?.sweep() }
    }

    /// The composer the message goes from: the panel's own for the thread picked, or for a new thread (the channel's, with the bot named).
    private func composer(github: GithubPanelModel, bot: Data?) -> ComposerModel? {
        composers?.composer(channel: channel.id, thread: FilesPanel.target(github.target, in: FilesPanel.targets(in: channel, ownBots: ownBots, bot: bot)), panel: true)
    }

    private func foot(github: GithubPanelModel, bot: Data?) -> AnyView? {
        guard let composer = composer(github: github, bot: bot), let bot else { return nil }
        return AnyView(PanelComposer(composer: composer, composers: composers, targets: FilesPanel.targets(in: channel, ownBots: ownBots, bot: bot), bot: bot, folder: github.list?.repository,
                                     target: Bindable(github).target, icons: icons, personIcon: Naming.personIcon(model)))
    }
}

/// The tabs and the list of the tab; the composer the ticks add to is the panel's foot. One template for the three lists and every state that shows them (tabs, hint, the New issue row,
/// list, footer note): only the list and the note change with the tab, so that the tabs row never moves.
struct GithubContent: View {
    @Bindable var github: GithubPanelModel
    let composer: ComposerModel?

    var body: some View {
        VStack(spacing: 0) {
            if github.list != nil, github.alert == nil {
                tabs
                hint
                if github.tab == .issues { newIssueRow }
            }
            fill(github.list)
            if let list = github.list, github.alert == nil { footer(list) }
        }
    }

    /// What fills the panel: the bot's refusal in place of the lists, the lists, or the line that says why there are none.
    @ViewBuilder private func fill(_ list: GithubList?) -> some View {
        if let alert = github.alert {
            GithubAlert(text: alert)
        } else if let list {
            AppScrollView {
                LazyVStack(alignment: .leading, spacing: GithubRowSpace.between) {
                    if let status = github.status { Text(verbatim: status).font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted).padding(.horizontal, 12).padding(.bottom, 6) }
                    if let failure = github.failure(of: github.tab) { GithubAlert(text: failure) }
                    rows(of: list)
                }
                .padding(.horizontal, 8).padding(.top, 4)
            }
        } else {
            PanelNote(text: github.status ?? FilesPanel.empty)
        }
    }

    /// The selector starts at the panel's content margin, the leading edge of the hint and of the rows' checkboxes, and never shrinks; the margin is the least the row keeps from its
    /// edges: where the words with their counts need more than the margin leaves (the column's least width does, with one digit counts), the counts are left out and the words stay.
    private var tabs: some View {
        ViewThatFits(in: .horizontal) {
            tabsRow(counts: true)
            tabsRow(counts: false)
        }
        .padding(.horizontal, 20).padding(.top, 14)
    }

    private func tabsRow(counts: Bool) -> some View {
        HStack(spacing: 0) {
            SidePanelSelector(options: GithubPanelModel.Tab.allCases, selection: $github.tab, label: "List", title: \.title,
                              count: { counts && github.count($0) > 0 ? github.count($0) : nil })
            Spacer(minLength: 0)
        }
    }

    private var hint: some View {
        Text(GithubWords.hint).font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted)
            .frame(maxWidth: .infinity, alignment: .leading).padding(EdgeInsets(top: 10, leading: 20, bottom: 6, trailing: 20))
    }

    private var newIssueRow: some View {
        HStack(spacing: 8) {
            Spacer(minLength: 0)
            Button("New issue") { github.newIssue() }.buttonStyle(PardnerButton(prominent: false)).disabled(github.served != true).accessibilityLabel("New issue")
        }
        .padding(EdgeInsets(top: 4, leading: 20, bottom: 6, trailing: 20))
    }

    /// Said under rows only: under an empty list, or one whose run failed, there is nothing to be read-only about, and the empty line or the alert already speaks. The issues can be
    /// opened from here, so they carry no note.
    @ViewBuilder private func footer(_ list: GithubList) -> some View {
        if github.tab == .pulls && !list.prs.isEmpty || github.tab == .commits && !list.commits.isEmpty {
            Text(GithubWords.readOnly).font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted)
                .frame(maxWidth: .infinity, alignment: .leading).padding(EdgeInsets(top: 8, leading: 20, bottom: 8, trailing: 20))
        }
    }

    @ViewBuilder private func rows(of list: GithubList) -> some View {
        let now = Date()
        switch github.tab {
        case .pulls:
            if list.prs.isEmpty { empty(GithubWords.noPulls, failed: github.failure(of: .pulls) != nil) }
            ForEach(list.prs) { pull in
                GithubRow(title: pull.title, line: pull.line(now: now), pills: pull.pills, number: pull.number, url: GithubList.address(pull.url), reference: pull.reference, composer: composer, source: github.source,
                          open: github.opensPulls ? { github.open(pull: pull) } : nil)
            }
        case .issues:
            let issues = github.issues
            if issues.isEmpty { empty(GithubWords.noIssues, failed: github.failure(of: .issues) != nil) }
            ForEach(issues) { issue in
                GithubRow(title: issue.title, line: issue.line(now: now), pills: issue.pills, number: issue.number, url: GithubList.address(issue.url),
                          reference: issue.reference, composer: composer, source: github.source, titleSize: 12, open: { github.open(issue: issue) })
            }
            if let end = github.issuesEnd {
                Text(verbatim: end).font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted).padding(12)
            }
        case .commits:
            if list.commits.isEmpty { empty(GithubWords.noCommits, failed: github.failure(of: .commits) != nil) }
            ForEach(list.commits) { commit in
                GithubCommitRow(commit: commit, composer: composer, source: github.source, open: { github.open(commit: commit) })
            }
        }
    }

    /// The line of an empty list, left out where the list is empty because its run failed (the alert above says so).
    @ViewBuilder private func empty(_ words: String, failed: Bool) -> some View {
        if !failed { Text(verbatim: words).font(PardnerFont.ui(size: 13, weight: .regular)).foregroundStyle(PardnerColor.muted).padding(12) }
    }
}

/// The bot's refusal, or a run that failed, as an alert row: in place of the lists, or above the list it concerns.
struct GithubAlert: View {
    let text: AttributedString

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Image(systemName: "exclamationmark.triangle").font(.system(size: 12, weight: .semibold)).accessibilityHidden(true)
            Text(text).font(PardnerFont.ui(size: 13, weight: .regular)).fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
        }
        .foregroundStyle(PardnerColor.agentText).padding(12).background(PardnerColor.agentSoft, in: RoundedRectangle(cornerRadius: 8)).padding(.horizontal, 12).padding(.vertical, 6)
        .accessibilityElement(children: .combine).accessibilityAddTraits(.isStaticText)
    }
}

/// The room of a row of the three lists, in points: the prototype's (10 above and below a row's lines, 2 between the rows; they were 6 and 1, after the owner's word that the rows were
/// too close). The checkbox is 32 high so that it is a target; its middle stands over the first baseline of the row's title by half a capital of the title's size (a 13 point title's is
/// 4.7 points, a 12 point one's 4.4), level with the middle of the title's first line whatever else stands in that line: the pills are 20 points high and push the baseline down.
enum GithubRowSpace {
    static let inside: CGFloat = 10
    static let between: CGFloat = 2

    /// Half the cap height of Inter semibold at `titleSize`, the font of every row's title.
    static func tickAboveBaseline(titleSize: CGFloat) -> CGFloat { CTFontGetCapHeight(PardnerFont.uiCT(size: titleSize, weight: .semibold)) / 2 }
}

private extension View {
    /// Puts the checkbox's middle half a capital of a `titleSize` title over the first baseline of the row, in a stack aligned on `.firstTextBaseline`.
    func levelWithTheTitle(titleSize: CGFloat) -> some View { alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + GithubRowSpace.tickAboveBaseline(titleSize: titleSize) } }
}

/// The checkbox of a row: ticked while the composer holds the reference, which it adds with the panel's source.
private struct GithubTick: View {
    let reference: Reference
    let composer: ComposerModel?
    let source: Reference.Source?

    var body: some View {
        if let composer {
            let ticked = composer.references.contains(reference)
            Button { if ticked { composer.remove(reference: reference) } else { composer.add(reference: reference, source: source) } } label: {
                Image(systemName: ticked ? "checkmark.square.fill" : "square").font(.system(size: 15, weight: .regular)).foregroundStyle(ticked ? PardnerColor.brand : PardnerColor.muted)
                    .frame(width: 20, height: 32).contentShape(Rectangle())
            }
            .buttonStyle(.clickable).accessibilityLabel("Add \(reference.name) to message").accessibilityValue(ticked ? "ticked" : "not ticked")
        }
    }
}

/// A pill of a state: the colour says whether it is good, bad, waiting or neither.
struct GithubPillView: View {
    let pill: GithubPill

    var body: some View {
        Text(verbatim: pill.text).font(PardnerFont.ui(size: 12, weight: .semibold)).foregroundStyle(foreground).lineLimit(1).padding(.horizontal, 8).frame(height: 20)
            .background(background, in: Capsule()).accessibilityLabel(pill.spoken ?? pill.text)
    }

    private var foreground: Color {
        switch pill.tone {
        case .good: PardnerColor.brandText
        case .bad: PardnerColor.delText
        case .waiting: PardnerColor.agentText
        case .neutral: PardnerColor.muted
        }
    }

    private var background: Color {
        switch pill.tone {
        case .good: PardnerColor.brandSoft
        case .bad: PardnerColor.delBg
        case .waiting: PardnerColor.agentSoft
        case .neutral: PardnerColor.raised
        }
    }
}

/// A pull request or an issue: the checkbox, the title and its pills, and under them the line whose number opens the address in the browser. The title opens the card.
struct GithubRow: View {
    let title: String
    let line: String
    let pills: [GithubPill]
    let number: Int
    let url: URL?
    let reference: Reference
    let composer: ComposerModel?
    let source: Reference.Source?
    /// The title's size: an issue's is 12, level with the line under it; a pull request's is 13.
    var titleSize: CGFloat = 13
    /// Opens the card of an issue or a pull request; nil for a pull request of a bot of before the cards, whose title opens nothing.
    var open: (() -> Void)?
    @Environment(\.openURL) private var openURL

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            GithubTick(reference: reference, composer: composer, source: source).levelWithTheTitle(titleSize: titleSize)
            VStack(alignment: .leading, spacing: 4) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    if let open {
                        Button(action: open) { heading }.buttonStyle(.clickable)
                    } else {
                        heading
                    }
                    ForEach(Array(pills.enumerated()), id: \.offset) { GithubPillView(pill: $0.element) }
                }
                numbered
            }
            .padding(.vertical, GithubRowSpace.inside)
        }
        .padding(.horizontal, 12).frame(maxWidth: .infinity, alignment: .leading)
        .background(composer?.references.contains(reference) == true ? PardnerColor.select : .clear, in: RoundedRectangle(cornerRadius: 8))
    }

    private var heading: some View {
        Text(verbatim: title).font(PardnerFont.ui(size: titleSize, weight: .semibold)).foregroundStyle(PardnerColor.text).multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
    }

    /// The line under the title; its number is the link that opens the address.
    @ViewBuilder private var numbered: some View {
        let number = "#\(number)"
        HStack(spacing: 0) {
            if let url, line.hasPrefix(number) {
                Button(number) { openURL(url) }.buttonStyle(.clickable).foregroundStyle(PardnerColor.brandText).help("Open \(number) on GitHub")
                Text(verbatim: String(line.dropFirst(number.count)))
            } else {
                Text(verbatim: line)
            }
        }
        .font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted).lineLimit(1)
    }
}

/// A commit: the checkbox, the subject, and under it the short sha, the author and the day, as the commit's card has them. A click on the subject opens the card.
struct GithubCommitRow: View {
    let commit: GithubList.Commit
    let composer: ComposerModel?
    let source: Reference.Source?
    let open: () -> Void

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            GithubTick(reference: commit.reference, composer: composer, source: source).levelWithTheTitle(titleSize: 13)
            VStack(alignment: .leading, spacing: 4) {
                Button(action: open) {
                    Text(verbatim: commit.subject).font(PardnerFont.ui(size: 13, weight: .semibold)).foregroundStyle(PardnerColor.text).multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
                }
                .buttonStyle(.clickable)
                // The hash is drawn under the button; VoiceOver still reads it with the subject, as it did when both were the button's label.
                .accessibilityLabel(Text(verbatim: "\(commit.short) \(commit.subject)"))
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(verbatim: commit.short).font(PardnerFont.mono(size: 12, weight: .regular)).foregroundStyle(PardnerColor.brandText)
                    if !commit.line.isEmpty { Text(verbatim: commit.line).font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted).lineLimit(1) }
                }
            }
            .padding(.vertical, GithubRowSpace.inside)
        }
        .padding(.horizontal, 12).frame(maxWidth: .infinity, alignment: .leading)
        .background(composer?.references.contains(commit.reference) == true ? PardnerColor.select : .clear, in: RoundedRectangle(cornerRadius: 8))
    }
}
