// The main window (step-6 plan, screen 3.1; decisions in actions' app window design): the sidebar of channels,
// the channel as a conversation or the sessions board of every channel, and the thread panel. Text an agent wrote is drawn
// read as Markdown as it arrives (`MarkdownBlocks`, #73), into pieces the app draws itself: nothing in it runs or loads (AD 4.4). Colours, radii and the gap come from the design system's tokens.
import Conversation
import DesignSystem
import SwiftUI

/// The main window over the live conversation. It reads the model in its own body, so a delivery redraws this view and not the
/// scene that holds it (its menus included).
public struct LiveMainWindow: View {
    let conversation: ConversationModel
    let devices: DevicesModel
    let settings: SettingsModel
    let channels: ChannelsModel
    let sections: SectionsModel
    let readMarks: ReadMarks?
    let composers: Composers
    let link: LinkModel
    let navigation: Navigation

    public init(conversation: ConversationModel, devices: DevicesModel, settings: SettingsModel, channels: ChannelsModel, sections: SectionsModel, readMarks: ReadMarks?, composers: Composers, link: LinkModel, navigation: Navigation) {
        (self.conversation, self.devices, self.settings, self.channels, self.sections, self.readMarks, self.composers, self.link, self.navigation) = (conversation, devices, settings, channels, sections, readMarks, composers, link, navigation)
    }

    @State private var covered = !StartCover.done

    public var body: some View {
        ZStack {
            MainWindow(model: conversation.reading, devices: devices, settings: settings, channels: channels, sections: sections, readMarks: readMarks, composers: composers, history: conversation.history, link: link, navigation: navigation)
                .accessibilityHidden(covered)
            if covered { StartCover().transition(.opacity) }
        }
        .animation(.easeOut(duration: 0.2), value: covered)
        // The first page of the channel shown is answered, or the start is read and no page is due, or no read will end (paged-history design 5.1).
        .onChange(of: conversation.history.startEnded, initial: true) { if $1 { uncover() } }
    }

    private func uncover() {
        StartCover.done = true
        covered = false
    }
}

/// The logo over the whole window while the app first reads the relay, so the sidebar does not jump as the device list and the sections
/// arrive. It goes when the channel shown has its first page, or at once when the start set is read and none is due, or when no read will end
/// (`HistoryModel.startEnded`); the sidebar can still change for a frame when the account has no channel or when no read will end. It never comes back
/// in the process's life: a reopened window or a reconnection keeps the window as it is.
struct StartCover: View {
    /// Set when the cover went, for every window built after it.
    static var done = false

    var body: some View {
        VStack(spacing: PardnerMetrics.gap * 2) {
            Logo(size: 72)
            ProgressView().controlSize(.small)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(PardnerColor.bg)
        .ignoresSafeArea()
        .accessibilityElement(children: .ignore).accessibilityLabel("Loading")
    }
}

/// A thread the panel shows, with its channel: on the sessions board the panel's thread is in a channel other than the one last shown (sessions board design, 5).
struct ThreadPlace: Equatable {
    let channel: Data
    let key: String
}

/// The window's content for a reading model; `channel` and `thread` start the selection.
public struct MainWindow: View {
    let model: ReadingModel
    /// The Devices pane's model; nil in the samples, which have no pairing.
    let devices: DevicesModel?
    /// The Settings panel's model; nil in the samples, which have no pairing.
    let settings: SettingsModel?
    /// The channel acts' model; nil in the samples, which have no pairing.
    let channels: ChannelsModel?
    /// The sidebar's sections; nil in the samples, which have no pairing.
    let sections: SectionsModel?
    /// What the owner has read of each session on this Mac, which the board's dot and the thread the column draws use; nil in the samples, which have no pairing.
    let readMarks: ReadMarks?
    /// The composers; nil in the samples.
    let composers: Composers?
    /// The sidebar's connection light; nil in the samples, which have no connection and draw no dot.
    let link: LinkModel?
    /// What asks for older pages and shows their progress; nil in the samples, which hold all they show.
    let history: HistoryModel?
    /// Openings asked from outside the window (the menu bar panel, a notification's click); nil in the samples, which have none.
    let navigation: Navigation?
    /// The clock the usage boxes count from; nil is the real one (the screenshots fix it).
    let now: Date?
    @State private var channel: Data?
    /// The thread the owner opened, with its channel: the channel shown on screen, or on the board the one the row opened it from.
    @State private var thread: ThreadPlace?
    /// The thread whose first message the channel shows when it opens from the board's `#channel`; the channel clears it.
    @State private var reveal: String?
    /// The sessions board is in the centre in place of a channel; `shown` is then the channel of the panel's thread, or the one last shown.
    @State private var onBoard: Bool
    /// What the right column shows (files and GitHub panels design, section 5); nil is a closed column. `thread` stays the thread the owner opened, which the Files panel follows.
    @State private var side: SidePanel?
    @Environment(FileOpener.self) private var opener: FileOpener?
    /// Holds the issue card (`GithubViewer`); its name is not `github`, which the body's local of that name would hide.
    @Environment(GithubPanelModel.self) private var githubPanel: GithubPanelModel?
    /// The General pane's switch: off leaves the GitHub panel with no icon, no selector entry and no request; on, the panel still waits for the bot to say the folder has a GitHub remote.
    @AppStorage(GithubPanelSetting.storageKey) private var githubOn = true
    /// Whether the viewer's thread panel was hidden by the bar's toggle, until the viewer closes.
    @State private var viewerPanelHidden = false

    /// The window over `model`, with a channel and a thread open when given, or on the board.
    public init(model: ReadingModel, devices: DevicesModel? = nil, settings: SettingsModel? = nil, channels: ChannelsModel? = nil, sections: SectionsModel? = nil, readMarks: ReadMarks? = nil, composers: Composers? = nil, history: HistoryModel? = nil, link: LinkModel? = nil, channel: Data? = nil, thread: String? = nil, onBoard: Bool = false, now: Date? = nil, navigation: Navigation? = nil) {
        self.model = model
        self.navigation = navigation
        self.history = history
        self.now = now
        self.devices = devices
        self.settings = settings
        self.channels = channels
        self.sections = sections
        self.readMarks = readMarks
        self.composers = composers
        self.link = link
        _channel = State(initialValue: channel)
        _thread = State(initialValue: thread.flatMap { key in (channel ?? Self.ordered(model).first).map { ThreadPlace(channel: $0, key: key) } })
        _side = State(initialValue: thread.map(SidePanel.thread))
        _onBoard = State(initialValue: onBoard)
    }

    /// The window's least width: the columns' least widths and their dividers, the side panel's too while one shows.
    static func leastWidth(panelOpen: Bool) -> CGFloat { Columns.leastWidth(panelOpen: panelOpen) }
    /// The window's least height, which the app's window sets and the columns' split answers SwiftUI's smallest-size probe with.
    public static let leastHeight = Columns.leastHeight

    /// Whether a viewer's card (a file's, an issue's or a commit's) is over the window: what the panes under it hide from VoiceOver, as the scrim hides them from the pointer.
    static func cardShown(file: Bool, issue: Bool) -> Bool { file || issue }
    private var cardShown: Bool { Self.cardShown(file: opener?.shown != nil, issue: githubPanel?.viewer.isOpen == true) }

    // The panel shows a thread only while its channel holds it.
    private var openThread: MessageThread? { Self.openThread(in: thread.flatMap { model.channels[$0.channel] }, key: thread?.key) }
    /// The panel's thread with its channel while it shows, which the paged history keeps and asks the pages of.
    private var openPlace: ThreadPlace? { openThread == nil ? nil : thread }
    /// The side panel shown, given `github` (`githubOffered`, read once by the caller: a body asks it once and hands it down).
    private func sideShown(github: Bool) -> SidePanel? { SidePanel.shown(side, openThread: openThread?.key, github: github) }
    /// Whether the GitHub panel is offered in the channel shown: its setting is on and the bot the panel asks says the folder has a GitHub remote.
    private var githubOffered: Bool { shown.map { SidePanel.githubOffered(setting: githubOn, channel: $0, openThread: openThread, in: model) } ?? false }
    /// The thread a channel's list opens, in the channel shown: its panel replaces the Files panel.
    private var threadBinding: Binding<String?> {
        Binding(get: { thread.flatMap { $0.channel == shown?.id ? $0.key : nil } },
                set: { key in
                    thread = key.flatMap { key in shown.map { ThreadPlace(channel: $0.id, key: key) } }
                    side = SidePanel.afterThread(thread?.key, was: side)
                })
    }
    private func closePanel() { (thread, side) = (nil, nil) }

    /// The thread the right column draws, with its channel: the thread's panel while it shows (`shown`, a side panel `SidePanel.shown` has checked against the open thread) and no card covers the
    /// window. The Files and GitHub panels, which draw the thread under them hidden, and a viewer's card do not draw it (read marks design, "Mechanism").
    static func drawnThread(shown: SidePanel?, place: ThreadPlace?, cardShown: Bool) -> ThreadPlace? {
        guard !cardShown, case .thread(let key)? = shown, let place, place.key == key else { return nil }
        return place
    }

    /// `#channel` on a row of the board: its thread opens in the panel and its channel shows, the board left, as `Go to #channel` does for the panel's thread.
    private func goTo(_ row: SessionsBoard.Row) { goTo(row.location) }

    private func goTo(_ place: ThreadPlace) {
        open(place)
        show(place.channel)
        reveal = place.key
    }

    /// A row of the board opened: its channel and its thread in one change, so that the panel it opens is in the channel shown (`.onChange(of: shown?.id)`).
    private func open(_ row: SessionsBoard.Row) { open(ThreadPlace(channel: row.channel, key: row.key)) }

    private func open(_ place: ThreadPlace) {
        channel = place.channel
        thread = place
        side = SidePanel.afterThread(place.key, was: side)
    }

    /// A channel of the sidebar chosen, or `Go to #channel`: the board is left for it.
    private func show(_ id: Data) {
        channel = id
        onBoard = false
    }

    /// The board is entered: the Files and GitHub panels close (they belong to a channel), the panel's thread stays, and the history reads one page of every channel.
    private func enterBoard() {
        side = SidePanel.afterBoardEntered(side, openThread: openThread?.key)
        guard let history else { return }
        history.board = { [unowned history, now] in SessionsBoard.inputs(history: history, now: now ?? Date()) }
        history.showBoard()
    }

    /// The board is left: for a channel other than the panel's thread's the panel closes, since the channel shown may not have changed (back to the one last shown).
    private func leaveBoard() {
        if thread?.channel != shown?.id { closePanel() }
        history?.show(shown?.id)
    }

    /// The thread the panel shows: `key` while `channel` holds it, else nil (the panel stays closed). A thread that settles as a word or
    /// as never run closes the panel: it has no composer to keep.
    static func openThread(in channel: Channel?, key: String?) -> MessageThread? {
        key.flatMap { channel?.threads[$0] }.flatMap { $0.isWord ? nil : $0 }
    }

    // The channel shown: the one chosen while the model holds it, else the first, so channels that arrive later
    // or a relay recreated never leave the window on a channel that is gone.
    private var shown: Channel? {
        channel.flatMap { model.channels[$0] } ?? Self.ordered(model).first.flatMap { model.channels[$0] }
    }

    /// The channels the sidebar lists: every one the model holds but the hidden Panels channel.
    static func ordered(_ model: ReadingModel) -> [Data] { model.channels.keys.filter { $0 != model.arrangement.panels }.sorted { $0.lexicographicallyPrecedes($1) } }

    /// The channels the model holds, in the order the sidebar draws them: those in sections, then the rest.
    private var order: [Data] {
        let tree = sections?.tree ?? SectionsModel.Tree(sections: [], rest: Self.ordered(model))
        return (tree.sections.flatMap(\.channels) + tree.rest).filter { model.channels[$0] != nil }
    }

    /// The channel to choose when `chosen` is in `before` and no longer in `after`: the one above it that is left, or the first when it was the top one; nil when it stays.
    static func above(_ chosen: Data?, before: [Data], after: [Data]) -> Data? {
        guard let chosen, let at = before.firstIndex(of: chosen), !after.contains(chosen) else { return nil }
        return before[..<at].last { after.contains($0) } ?? after.first
    }

    /// The channel to choose after the sidebar's order went from `before` to `after`: the one above the channel on screen when a deletion took it, else nil. The channel on
    /// screen is the one chosen, or the first of the model's when none is (`shown`); a channel that left by a reset or a reconnection is no deletion (`erased`).
    /// The channel the arrangement names as the Panels channel (`hidden`) leaves the order as an erased one does: the window must not stay on it.
    static func afterDeletion(chosen: Data?, before: [Data], after: [Data], erased: Set<Data>, hidden: Data? = nil) -> Data? {
        let onScreen = chosen.flatMap { before.contains($0) ? $0 : nil } ?? before.min { $0.lexicographicallyPrecedes($1) }
        guard let onScreen, erased.contains(onScreen) || onScreen == hidden else { return nil }
        return above(onScreen, before: before, after: after)
    }

    /// Whether the choice is the Panels channel (`hidden`) and no channel is left in the order (`after`): the window then shows none, since the channel it is chosen on
    /// would stay on screen, which no other channel left to move to would take it off.
    static func leavesHidden(chosen: Data?, hidden: Data?, after: [Data]) -> Bool { chosen != nil && chosen == hidden && after.isEmpty }

    /// The bots the Bots pane lists and the empty window's hint counts: the person's active bots from the device list. Until that list is
    /// read (and in the samples, which have no pairing), the bots whose profile a channel carries.
    static func listedBots(devices: DevicesModel?, reading: ReadingModel) -> [DevicesModel.ListedBot] {
        if let devices, devices.ready { return devices.listedBots(reading: reading) }
        return reading.profiles.keys.map { DevicesModel.ListedBot(id: $0, row: nil, reading: reading, description: devices?.state.notes[$0]?.description) }
            .sorted { DevicesModel.precedes(($0.name, $0.id), ($1.name, $1.id)) }
    }

    /// What the empty window says to do next: nil while the device list is not read, when either line could be false, and while a channel
    /// is being made.
    static func emptyHint(devicesRead: Bool, hasBot: Bool, creating: Bool) -> String? {
        guard devicesRead, !creating else { return nil }
        return hasBot ? "Make one with + beside Channels: it binds a folder on your bot's machine."
            : "Add your bot first: in Bots, Add a bot takes the pairing string pardner setup printed on the bot's machine."
    }

    public var body: some View {
        // Each bot's mark image decoded once per drawing, not once per row (`Naming.botIcons`).
        let icons = Naming.botIcons(model)
        let bots = Self.listedBots(devices: devices, reading: model)
        // Whether the GitHub panel is offered is read once for the drawing, and what depends on it is handed down.
        let github = githubOffered
        let shownSide = sideShown(github: github)
        let panelOpen = shownSide != nil
        let drawn = Self.drawnThread(shown: shownSide, place: openPlace, cardShown: cardShown)
        columns(icons: icons, bots: bots, panelOpen: panelOpen, shownSide: shownSide, drawn: drawn, github: github)
        // The controls under the viewer are out of reach of VoiceOver as they are out of the pointer's (as `StartCover`'s `covered`).
        .accessibilityHidden(cardShown)
        // The file viewer is a card over a scrim that covers the whole window, the file's thread beside it, as Slack's does (file-viewer design, 3.4, revisions 5 and 6).
        // An issue's card is the same card without a thread. One card is drawn: a file wins where both are shown (a file clicked just before an issue opens), and the issue's
        // card is there when the file's closes.
        .overlay {
            if let opener, let content = opener.shown { viewer(content, opener: opener, icons: icons) } else if let issues = githubPanel?.viewer, issues.isOpen { issueCard(issues) }
        }
        .frame(minWidth: Self.leastWidth(panelOpen: panelOpen))
        // The window's top edge is the window's own, under the hidden title bar. The sidebar's and the conversation's hosts have a 32 point inset there
        // (measured, macOS 27): the columns draw their headers from the top edge, as the design does, and the sidebar's header leaves room for the traffic lights. The channel's
        // header's host takes no safe area (`WindowColumnsController`), so its pane's `ignoresSafeArea` has nothing to extend.
        .ignoresSafeArea(.container, edges: .top)
        // The panel stays while its thread is in the channel now shown: a row of the board opens its thread with its channel, and `Go to #channel` shows the thread's own.
        .onChange(of: shown?.id) { _, now in
            if thread?.channel != now { closePanel() }
            opener?.hide()
            githubPanel?.viewer.close()
        }
        // The channel on screen, the board and the thread open ask their pages and let go of what they leave (paged-history design 5.2 to 5.4; sessions board design 4.3).
        .onChange(of: shown?.id, initial: true) { if !onBoard { history?.show($1) } }
        .onChange(of: onBoard, initial: true) { was, on in
            if on { enterBoard() } else if was { leaveBoard() }
        }
        .onChange(of: openPlace, initial: true) { _, place in history?.open(thread: place.map { HistoryModel.Key(channel: $0.channel, thread: $0.key) }) }
        // An opening asked from outside (the menu bar panel, a notification's click) is a board row's opening, or its `#channel`'s; `initial` covers a window that was closed and appears for it.
        .onChange(of: navigation?.pending, initial: true) { _, opening in
            guard let opening else { return }
            if opening.inChannel { goTo(opening.place) } else { open(opening.place) }
            navigation?.pending = nil
        }
        // A main window that appears again (the Dock) opens on a channel of its own: a file shown before it closed is not drawn over it.
        .onAppear { opener?.hide(); githubPanel?.viewer.close() }
        // A file shown after the viewer closed draws its thread's panel again.
        .onChange(of: opener?.shown == nil) { if opener?.shown == nil { viewerPanelHidden = false } }
        // A channel deleted, here or on another device, moves the choice to the one above it (deletion design 3.8).
        .onChange(of: order) { old, new in
            if let next = Self.afterDeletion(chosen: channel, before: old, after: new, erased: model.erasedChannels, hidden: model.arrangement.panels) {
                channel = next
            } else if Self.leavesHidden(chosen: channel, hidden: model.arrangement.panels, after: new) {
                channel = nil
            }
        }
        .modifier(DeletionAlerts(deletions: channels?.deletions))
        .modifier(ReadsDrawnThread(marks: readMarks, drawn: drawn, thread: openThread))
        .background(PardnerColor.bg)
    }

    /// The columns under D1's bar, which is drawn only while a relay answers with another key (connection notices design 4.1).
    private func columns(icons: [Data: NSImage], bots: [DevicesModel.ListedBot], panelOpen: Bool, shownSide: SidePanel?, drawn: ThreadPlace?, github: Bool) -> some View {
        VStack(spacing: 0) {
            OtherKeyBar(link: link)
            panes(icons: icons, bots: bots, panelOpen: panelOpen, shownSide: shownSide, drawn: drawn, github: github)
        }
    }

    /// The window's columns. Kept apart from `body` so the Xcode 26 compiler of the CI runners type-checks `body` in time.
    private func panes(icons: [Data: NSImage], bots: [DevicesModel.ListedBot], panelOpen: Bool, shownSide: SidePanel?, drawn: ThreadPlace?, github: Bool) -> some View {
        // The board's rows are built only while it shows; the sidebar's count is the channels' badges summed, which a board's `waitingTotal` is.
        let board = onBoard ? SessionsBoard(reading: model, history: history, now: now ?? Date(), readMarks: readMarks, drawn: drawn) : nil
        let waiting = SessionsBoard.waitingTotal(in: model)
        // The panes are hosted apart, so each one carries the window's font, colour and background itself.
        return PaneSplit(
            panelOpen: panelOpen,
            sidebar: pane(Sidebar(model: model, selected: onBoard ? nil : shown?.id, choose: show, openSettings: settings.map { settings in { settings.open($0) } },
                                  channels: channels, sections: sections, link: link, usageBots: bots.map { ($0.id, $0.name, $0.profile) }, now: now,
                                  board: SidebarBoard(chosen: onBoard, waiting: waiting > 0 ? waiting : nil, open: { onBoard = true })),
                          background: PardnerColor.side, foreground: PardnerColor.sideText, underTitleBar: true),
            conversation: pane(Group {
                if let board {
                    // Recent's rows move to Ended with time: the clock hands the board each minute's `now` (`BoardClock`).
                    BoardClock(now: now) { at in
                        SessionsBoardView(board: board.regrouped(at: at), look: SessionRowLook(model: model, icons: icons, now: now, sections: sections), composers: composers, history: history, channels: Self.ordered(model),
                                          firstChannel: order.first, chosen: openPlace, compact: panelOpen, open: open, show: show, goToChannel: goTo)
                    }
                    .padding(.top, Columns.headerHeight)
                } else if let c = shown {
                    // The header stands over this column from the top: the list starts under it.
                    ChannelView(model: model, icons: icons, channel: c, channels: channels, composers: composers, history: history, thread: threadBinding, reveal: $reveal)
                        .padding(.top, Columns.headerHeight)
                } else {
                    Empty(hint: Self.emptyHint(devicesRead: devices?.ready ?? false, hasBot: !bots.isEmpty,
                                               creating: channels?.creatingRow(known: Set(model.channels.keys)) != nil)).frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            },
            // With no channel the pane has no header to move the window by, so it keeps the title bar's inset.
            underTitleBar: shown != nil || onBoard),
            panel: pane(Group {
                if let c = shown, let side = shownSide { sidePanel(side, channel: c, icons: icons, github: github) }
            }),
            // One header over the conversation and the panel; it goes through `pane` for the font, the environment (`deletions`) and Escape. Its host takes no safe area
            // (`WindowColumnsController`), so `underTitleBar` extends nothing here.
            header: pane(Group {
                if let board {
                    BoardHeader(summary: board.summary)
                } else if let c = shown {
                    let buttons = SidePanel.headerButtons(paired: channels != nil, github: github)
                    ChannelHeader(model: model, channel: c, channels: channels, shown: shownSide,
                                  toggleFiles: buttons.files ? { side = SidePanel.afterFilesButton(shownSide, openThread: openThread?.key) } : nil,
                                  toggleGithub: buttons.github ? { side = SidePanel.afterGithubButton(shownSide, openThread: openThread?.key) } : nil)
                }
            }, underTitleBar: true),
            showsHeader: shown != nil || onBoard)
    }

    /// The side panel's content under the channel's header. The thread's panel stays mounted under the viewer and under the Files panel (hidden while that shows),
    /// which keeps its scroll position and folds; while the viewer shows a file of this thread it draws the thread's composer itself, so the composer is drawn once
    /// (file-viewer design, 3.4).
    @ViewBuilder
    private func sidePanel(_ side: SidePanel, channel c: Channel, icons: [Data: NSImage], github: Bool) -> some View {
        let open = openThread?.key
        let pick = Binding(get: { side.pick }, set: { if let next = $0.panel(openThread: open) { self.side = next } })
        let options = SidePanel.Pick.options(openThread: open, github: github)
        let overThread = side == .files || side == .github
        ZStack {
            if let t = openThread {
                let viewerHasIt = opener?.shown.map { $0.home.channel == c.id && $0.home.thread == t.key } ?? false
                ThreadPanel(model: model, icons: icons, thread: t, close: closePanel, composer: viewerHasIt ? nil : composers?.composer(channel: c.id, thread: t.key), channel: c.id, history: history,
                            selector: (options, pick), goTo: onBoard ? (title: "Go to " + Naming.channel(c.id, in: model), action: { onBoard = false }) : nil)
                .padding(.top, Columns.headerHeight)
                // Disabled too: a view at opacity 0 still has its composer in the responder chain and the key view loop, so Return would send into a thread nobody sees.
                .opacity(overThread ? 0 : 1).allowsHitTesting(!overThread).accessibilityHidden(overThread).disabled(overThread)
            }
            if side == .files {
                FilesPanelHost(model: model, channel: c, openThread: openThread, composers: composers, ownBots: Set(devices?.activeBots(reading: model).map(\.id) ?? []), icons: icons, options: options, selection: pick, close: closePanel)
                    .padding(.top, Columns.headerHeight)
            }
            if side == .github {
                GithubPanelHost(model: model, channel: c, openThread: openThread, composers: composers, ownBots: Set(devices?.activeBots(reading: model).map(\.id) ?? []), icons: icons, options: options, selection: pick, close: closePanel)
                    .padding(.top, Columns.headerHeight)
            }
        }
    }

    /// The viewer: a card over a scrim that covers the window (the title bar strip too, which still moves it), the file with the thread of `content` on its right when the
    /// channel holds that thread, the bar's toggle did not hide it and the card is wide enough for the file and the panel; `Esc` in the panel's composer closes the
    /// viewer, as it closes the thread panel in the window. The file is the first child whatever the panel does, so a resize across the fit keeps it mounted. Hosted with
    /// the window, so it carries the panes' font, colour and environment itself.
    private func viewer(_ content: FileWindowContent, opener: FileOpener, icons: [Data: NSImage]) -> some View {
        card(close: { opener.hide() }) { card in
            let holds = Columns.viewerHoldsPanel(width: card.width)
            let open = Self.openThread(in: model.channels[content.home.channel], key: content.home.thread)
            let thread = holds && !viewerPanelHidden ? open : nil
            HStack(spacing: 0) {
                FileOverlayHost(panel: thread != nil, panelHidden: holds && open != nil ? $viewerPanelHidden : nil)
                if let t = thread {
                    Divider()
                    ThreadPanel(model: model, icons: icons, thread: t, close: { opener.hide() }, closeLabel: "Close the viewer",
                                composer: composers?.composer(channel: content.home.channel, thread: content.home.thread), channel: content.home.channel)
                        .frame(width: Columns.viewerPanel)
                }
            }
        }
    }

    /// The issue's card (issue window design): the same card as the viewer's, with the issue alone.
    private func issueCard(_ viewer: GithubViewer) -> some View {
        card(close: { viewer.close() }) { _ in GithubOverlay(viewer: viewer) }
    }

    /// A card over a scrim that covers the window (the title bar strip too, which still moves it): `content` is given the card's size. Hosted with the window, so it carries the
    /// panes' font, colour and environment itself; `Esc` closes it through `close`.
    private func card<Content: View>(close: @escaping () -> Void, @ViewBuilder content: @escaping (CGSize) -> Content) -> some View {
        GeometryReader { proxy in
            let card = CGSize(width: max(0, proxy.size.width - 2 * Self.cardInset), height: max(0, proxy.size.height - Self.cardTopInset - Self.cardInset))
            ZStack(alignment: .topLeading) {
                Self.scrim.movesWindow()
                content(card)
                    .frame(width: card.width, height: card.height)
                    .background(PardnerColor.bg)
                    .clipShape(RoundedRectangle(cornerRadius: Self.cardRadius))
                    .overlay(RoundedRectangle(cornerRadius: Self.cardRadius).stroke(PardnerColor.line))
                    .padding(EdgeInsets(top: Self.cardTopInset, leading: Self.cardInset, bottom: Self.cardInset, trailing: Self.cardInset))
            }
        }
        .font(PardnerFont.ui(size: 14, weight: .regular)).foregroundStyle(PardnerColor.text)
        .environment(\.botDevices, devices?.botIDs ?? [])
        .environment(\.activeBotDevices, devices?.activeBotIDs ?? [])
        .environment(\.deletions, channels?.deletions)
        .environment(\.personDevices, devices?.loggedIDs ?? [])
        .onExitCommand { close() }
    }

    /// The dimming over the window. It takes no click itself: the window-moving gesture `movesWindow()` puts behind it must see the click, and that
    /// layer's own shape still keeps the click from the panes underneath.
    static var scrim: some View { PardnerColor.viewerScrim.allowsHitTesting(false) }

    /// The viewer's card: it starts under the hidden title bar (the panes' 32 point inset), leaves 8 points to the window's other edges, and has 10 point corners.
    private static let cardTopInset: CGFloat = 32, cardInset: CGFloat = 8, cardRadius: CGFloat = 10

    private func pane<Content: View>(_ content: Content, background: Color = PardnerColor.bg, foreground: Color = PardnerColor.text, underTitleBar: Bool = true) -> AnyView {
        AnyView(content.font(PardnerFont.ui(size: 14, weight: .regular)).foregroundStyle(foreground)
            .ignoresSafeArea(.container, edges: underTitleBar ? .top : [])
            .background(background)
            .environment(\.botDevices, devices?.botIDs ?? [])
            .environment(\.activeBotDevices, devices?.activeBotIDs ?? [])
            .environment(\.deletions, channels?.deletions)
            .environment(\.personDevices, devices?.loggedIDs ?? [])
            .onExitCommand { closePanelOnEscape() })
    }

    /// `onExitCommand` runs when `cancelOperation:` has travelled up the responder chain unanswered, so the composer's `@` list and a text
    /// field take Escape first; a request card's `onKeyPress` runs before the chain and returns `.handled` when it takes the key. Each pane
    /// carries it because the panes are hosted apart.
    private func closePanelOnEscape() {
        guard sideShown(github: githubOffered) != nil else { return }
        closePanel()
    }
}

/// Marks the thread the right column draws as read: when it becomes the one drawn and on every change of its `lastReply` while it is (read marks design, "Mechanism"). Never from `openPlace`, which
/// stays set under the Files and GitHub panels and a card.
private struct ReadsDrawnThread: ViewModifier {
    let marks: ReadMarks?
    let drawn: ThreadPlace?
    let thread: MessageThread?

    private struct Seen: Equatable {
        let place: ThreadPlace
        let reply: Date?
    }

    func body(content: Content) -> some View {
        content.onChange(of: drawn.map { Seen(place: $0, reply: thread?.lastReply) }, initial: true) { _, seen in
            if let seen, let thread, let marks { marks.markRead(thread: thread, in: seen.place.channel) }
        }
    }
}

/// What the window shows while no channel is read, with the next step when one is known.
struct Empty: View {
    let hint: String?

    var body: some View {
        VStack(spacing: PardnerMetrics.gap) {
            Text("No channels yet").font(PardnerFont.ui(size: 17, weight: .semibold))
            if let hint {
                Text(hint).foregroundStyle(PardnerColor.muted).multilineTextAlignment(.center).frame(maxWidth: 420)
            }
        }
        .padding(PardnerMetrics.gap * 3)
    }
}

/// A sender's mark: a person's a circle, a bot's a rounded square; the bot's icon when its profile has one, else the name's initial.
struct Avatar: View {
    enum Mark { case circle, roundedSquare }

    let name: String
    let isBot: Bool
    let icon: NSImage?
    var size: CGFloat = 32
    /// The colour behind a person's initial where the default would not stand out, as on the sidebar.
    var plate: Color? = nil
    /// The colour of a person's initial where the default would not read on `plate`, as on the sidebar.
    var ink: Color? = nil
    /// An SF Symbol drawn in place of the initial while there is no icon: the person's empty mark (person profile design 8.4), where the placeholder's initial read as a letter.
    var symbol: String? = nil

    /// The shape of a sender's mark by its kind.
    static func shape(isBot: Bool) -> Mark { isBot ? .roundedSquare : .circle }

    /// The initial's point size for a mark's side, as the design draws it: 10 to 12 in a small mark (18 to 22), 12 to 13 in a large one (28 to 36).
    static func initialSize(_ side: CGFloat) -> CGFloat { side < 24 ? side / 2 + 1 : max(12, side * 0.36) }

    var body: some View {
        // A circle is a rounded square whose radius is half its side.
        let radius = Self.shape(isBot: isBot) == .circle ? size / 2 : size * 0.28
        Group {
            if let icon {
                Image(nsImage: icon).resizable().interpolation(.high)
            } else {
                Group {
                    if let symbol {
                        Image(systemName: symbol).font(.system(size: size * 0.5, weight: .bold))
                    } else {
                        Text(Naming.initial(name)).font(PardnerFont.ui(size: Self.initialSize(size), weight: .bold))
                    }
                }
                .foregroundStyle(isBot ? PardnerColor.agentInk : ink ?? PardnerColor.brandInk)
                .frame(width: size, height: size)
                .background(isBot ? PardnerColor.agent : plate ?? PardnerColor.brand)
            }
        }
        .frame(width: size, height: size)
        .clipShape(RoundedRectangle(cornerRadius: radius))
    }
}

/// The sidebar's one 56 point header row, drawn from the window's top edge: the logo, the title and, where there is a connection, its light.
struct SidebarHeader: View {
    var link: LinkModel?

    var body: some View {
        HStack(spacing: PardnerMetrics.gap) {
            Logo(size: 32, bubble: PardnerColor.sideBrand, cut: PardnerColor.side)
            Text("Pardner").font(PardnerFont.title).lineLimit(1).minimumScaleFactor(Sidebar.titleLeastScale)
            if let link { LinkDot(light: link.light) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        // The trailing room is one gap: at the sidebar's least width (200) the title takes what the inset, the logo, the dot and the gaps between them leave,
        // which is 9 points less than it needs there, so it is drawn smaller (down to `titleLeastScale`) rather than cut. The row fills the width with its
        // content at the left, not with a `Spacer`, whose gap `HStack` would also count.
        .padding(.leading, Sidebar.trafficLights).padding(.trailing, PardnerMetrics.gap).frame(height: PardnerMetrics.headerHeight)
        .movesWindow()
        .overlay(alignment: .bottom) { Rectangle().fill(PardnerColor.sideLine).frame(height: 1) }
    }
}

struct Sidebar: View {
    let model: ReadingModel
    let selected: Data?
    let choose: (Data) -> Void
    /// Opens the Settings window on a pane; nil where the window has no pairing.
    var openSettings: ((SettingsModel.Pane) -> Void)?
    /// The channel acts; nil where the window has no pairing.
    var channels: ChannelsModel?
    /// The sections; nil where the window has no pairing, which draws today's list under "Channels".
    var sections: SectionsModel?
    /// The light of the link to the relay, drawn in the header; nil where the window has no pairing.
    var link: LinkModel?
    /// The listed bots whose usage the boxes at the foot of the list draw, one box per account; none where no bot's usage is known.
    var usageBots: [(id: Data, name: String, profile: BotProfile?)] = []
    /// The clock the boxes count from; nil is the real one.
    var now: Date?
    /// The `Sessions` entry above the sections; nil where the window has no board.
    var board: SidebarBoard?
    @State private var edit: SectionEdit?
    /// The New Section… requests made so far: each opens a field of its own (`SectionEdit.new`).
    @State private var openings = 0
    @State private var hover = SidebarDrag.Hover()

    /// The tree drawn: the model's, or every channel under "Channels" while there is no model.
    private var tree: SectionsModel.Tree { sections?.tree ?? SectionsModel.Tree(sections: [], rest: MainWindow.ordered(model)) }

    /// Draggable only where the window has sections: without them there is nowhere to drop.
    @ViewBuilder private func draggable(_ view: some View, _ item: SidebarDrag.Item) -> some View {
        if sections != nil { view.onDrag { hover.dragging = item; return item.provider } } else { view }
    }

    /// A channel's menu, the row's context menu and its `…` button alike.
    @ViewBuilder private func rowMenu(_ id: Data, in tree: SectionsModel.Tree) -> some View {
        if let channels, let channel = model.channels[id] { ChannelActions(model: model, channels: channels, channel: channel) }
        if let sections { Divider(); ChannelSectionActions(sections: sections, tree: tree, channel: id) { openNewSection(channel: id) } }
    }

    private func row(_ id: Data, in tree: SectionsModel.Tree) -> some View {
        let hasMenu = SectionsMenu.hasRowMenu(channelActions: channels != nil && model.channels[id] != nil, sections: sections != nil)
        return draggable(ChannelRow(name: Naming.bareChannel(id, in: model), chosen: selected == id, waiting: model.channels[id].flatMap(Self.waitingCount), hasMenu: hasMenu,
                                    choose: { choose(id) }) { rowMenu(id, in: tree) }
            .contextMenu { rowMenu(id, in: tree) }, .channel(id))
    }

    private func openNewSection(channel: Data?) {
        openings += 1
        edit = .new(channel: channel, opening: openings)
    }

    private static func isNew(_ edit: SectionEdit?) -> Bool {
        if case .new? = edit { return true }
        return false
    }

    /// How far each level of nested sections steps in (nested sections design 5).
    static let indent: CGFloat = 12

    /// The extra space above the Channels group when something of the sections is drawn above it, a section or the New Section field: one more `gap * 1.5`,
    /// so the two gaps are twice the list's.
    static func channelsTopPadding(sectionsShown: Bool, newSectionField: Bool) -> CGFloat { sectionsShown || newSectionField ? PardnerMetrics.gap * 1.5 : 0 }

    /// The extra space between the header and the list's first block (the first section, the sections line or the New Section field): one more `gap * 1.5`.
    static let listTopPadding: CGFloat = PardnerMetrics.gap * 1.5

    /// A zone at `depth` levels of nesting: the indent is inside it, so the gutter left of the line takes the drop too.
    private func zone(_ sections: SectionsModel, _ id: String, _ zone: SidebarDrag.Zone, depth: Int = 0) -> DropZone {
        DropZone(sections: sections, hover: hover, id: id, zone: zone, indent: CGFloat(depth) * Self.indent)
    }

    /// A channel's row in a section: a drop zone of its own, whose halves say before it or before the row below. `depth` is the row's own, one step
    /// deeper than its section's header.
    private func sectionRow(_ id: Data, in sections: SectionsModel, tree: SectionsModel.Tree, depth: Int) -> some View {
        row(id, in: tree).modifier(zone(sections, "row-\(id.base64EncodedString())", .row(id), depth: depth))
    }

    /// The room the window's three buttons take at the left of a header drawn from the window's top edge: the sidebar's, which the hidden title bar leaves them
    /// over, and the viewer's, which covers the sidebar.
    static let trafficLights: CGFloat = 80
    /// How far the title may shrink to leave the connection dot its room at the sidebar's least width.
    static let titleLeastScale: CGFloat = 0.8

    var body: some View {
        VStack(spacing: 0) {
            SidebarHeader(link: link)
            AppScrollView { list(tree).padding(PardnerMetrics.gap * 1.5).padding(.top, Self.listTopPadding) }
            VStack(spacing: PardnerMetrics.gap * 1.5) {
                UsageBoxes(model: model, bots: usageBots, now: now)
                userRow
            }
            .padding(.horizontal, PardnerMetrics.gap * 1.5).padding(.bottom, PardnerMetrics.margin)
        }
        .frame(maxHeight: .infinity, alignment: .top)
        .onChange(of: sections?.visible) { if let sections { edit = SectionsMenu.kept(edit, in: sections) } }
        .background(PardnerColor.side)
    }

    /// The list over one reading of the tree: every row, menu and zone of a render takes the same `tree`.
    private func list(_ tree: SectionsModel.Tree) -> some View {
        VStack(alignment: .leading, spacing: PardnerMetrics.gap * 1.5) {
            if let board { SessionsEntry(board: board) }
            if let sections {
                if let line = SectionsMenu.line(current: sections.current, behind: sections.behind, notApplied: sections.notApplied) {
                    Text(line).font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.sideMuted)
                        .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, PardnerMetrics.gap)
                }
                if let problem = sections.problem {
                    Text(problem).font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.sideDelText)
                        .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, PardnerMetrics.gap)
                }
                // One identity per edit: New Section… from another channel replaces the field, so its text, its focus and the line of the last refusal start again.
                if case .new? = edit, let edit {
                    SectionNameField(sections: sections, edit: edit, live: { SectionsMenu.live(edit, edit: self.edit, in: sections) }) { self.edit = SectionsMenu.afterDone(edit, edit: self.edit) }
                        .id(edit)
                }
                ForEach(sections.visible) { group in
                    VStack(alignment: .leading, spacing: 2) {
                        if case .rename(let id)? = edit, id == group.id {
                            let field = SectionEdit.rename(section: id)
                            SectionNameField(sections: sections, edit: field, current: group.name, live: { SectionsMenu.live(field, edit: edit, in: sections) }) { edit = SectionsMenu.afterDone(field, edit: edit) }
                                .padding(.leading, CGFloat(group.depth) * Self.indent)
                        } else {
                            draggable(SectionHeader(sections: sections, group: group, waiting: SectionsMenu.waiting(group, in: tree, model: model),
                                                    rename: { edit = .rename(section: group.id) }), .section(group.id))
                                .modifier(zone(sections, "header-\(group.id)", .header(group.id, folded: sections.isFolded(group.id)), depth: group.depth))
                        }
                        if !sections.isFolded(group.id) {
                            ForEach(group.channels, id: \.self) { sectionRow($0, in: sections, tree: tree, depth: group.depth + 1) }
                            // "No channels" says the section holds nothing: a section with subsections shows them instead.
                            if group.channels.isEmpty, tree.children(of: group.id).isEmpty {
                                // The empty section's row takes a drop as its header does: a channel or a section dropped on it goes into the section. It sits where a channel would.
                                Text("No channels").font(PardnerFont.ui(size: 14, weight: .regular)).foregroundStyle(PardnerColor.sideMuted)
                                    .padding(.horizontal, PardnerMetrics.gap + 2).frame(maxWidth: .infinity, minHeight: PardnerMetrics.rowHeight, alignment: .leading)
                                    .contentShape(Rectangle())
                                    .modifier(zone(sections, "empty-\(group.id)", .empty(group.id), depth: group.depth + 1))
                            }
                        }
                    }
                }
            }
            Section("Channels", trailing: channels.map { channels in
                AnyView(Menu {
                    Button("New Channel…") { channels.openNew() }.disabled(!channels.ready)
                    if let sections { Button("New Section…") { openNewSection(channel: nil) }.disabled(!sections.current) }
                } label: { Image(systemName: "plus").font(.system(size: 12, weight: .semibold)).frame(width: 22, height: 22) }
                    .menuStyle(.button).buttonStyle(.clickable).menuIndicator(.hidden).fixedSize()
                    .disabled(!channels.ready && !(sections?.current ?? false)).clickable(channels.ready || sections?.current == true)
                    .help("New channel or section").accessibilityLabel("New channel or section"))
            }) {
                if let row = channels?.creatingRow(known: Set(model.channels.keys)) {
                    Text(row)
                        .font(PardnerFont.ui(size: 14, weight: .regular)).foregroundStyle(PardnerColor.sideMuted)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, PardnerMetrics.gap).padding(.vertical, 6)
                }
                if let line = channels?.refusalLine {
                    Text(line).font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.sideDelText)
                        .fixedSize(horizontal: false, vertical: true).padding(.horizontal, PardnerMetrics.gap).padding(.vertical, 4)
                }
                ForEach(tree.rest, id: \.self) { row($0, in: tree) }
            }
            // The whole group is the zone: a drop on its header or its rows takes a channel out of its section.
            .zoned(sections.map { zone($0, "channels", .channels) })
            // Outside the zone: the extra space is no drop target, as the list's own gaps are not.
            .padding(.top, Self.channelsTopPadding(sectionsShown: sections != nil && !tree.sections.isEmpty, newSectionField: sections != nil && Self.isNew(edit)))
        }
    }

    /// The person's row and the Settings button.
    private var userRow: some View {
        HStack(spacing: 4) {
            if channels != nil {
                // A click opens Profile (person profile design 8.4); the gear beside it opens General. No plate: the button draws its own label.
                Button { openSettings?(.profile) } label: {
                    HStack(spacing: PardnerMetrics.gap) {
                        Avatar(name: model.personName ?? "", isBot: false, icon: Naming.personIcon(model), size: 28, plate: PardnerColor.sideBrandSoft, ink: PardnerColor.sideBrandText,
                               symbol: model.personName == nil ? "person.fill" : nil)
                        Text(model.personName ?? "Set your name").font(PardnerFont.ui(size: 14, weight: model.personName == nil ? .regular : .semibold))
                            .foregroundStyle(model.personName == nil ? PardnerColor.sideMuted : PardnerColor.sideText).lineLimit(1)
                        Spacer()
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.clickable).disabled(openSettings == nil)
                .accessibilityLabel("Your profile")
            } else {
                Spacer()
            }
            if let openSettings {
                Button { openSettings(.general) } label: { Image(systemName: "gearshape").foregroundStyle(PardnerColor.sideMuted).frame(width: 30, height: 30).contentShape(Rectangle()) }
                    .buttonStyle(.clickable).help("Settings…").accessibilityLabel("Settings…")
            }
        }
        .padding(.horizontal, 4).frame(height: PardnerMetrics.userRowHeight)
    }

    /// The count a channel's row carries: its threads that wait for the person, nil while none does.
    static func waitingCount(_ channel: Channel) -> Int? {
        let count = channel.threads.values.filter { $0.state == .waiting }.count
        return count > 0 ? count : nil
    }

    struct Section<Content: View>: View {
        let title: String
        let trailing: AnyView?
        @ViewBuilder let content: Content
        init(_ title: String, trailing: AnyView? = nil, @ViewBuilder content: () -> Content) {
            (self.title, self.trailing, self.content) = (title, trailing, content())
        }
        var body: some View {
            VStack(alignment: .leading, spacing: 2) {
                HStack {
                    Text(title.uppercased()).font(PardnerFont.sectionLabel)
                    Spacer()
                    trailing
                }
                .foregroundStyle(PardnerColor.sideMuted)
                .padding(.horizontal, PardnerMetrics.gap).padding(.bottom, 4)
                content
            }
        }
    }
}

/// What the sidebar's `Sessions` entry shows and does: chosen while the board is in the centre, the count of every waiting session, and the way in.
struct SidebarBoard {
    let chosen: Bool
    let waiting: Int?
    let open: () -> Void
}

/// The `Sessions` entry above the sections (sessions board design, 2): the list icon, the word and the count of waiting sessions, as high as a channel's row, chosen on `sideRaised` with its icon in `sideBrandText` and semibold, regular otherwise, as a channel's row.
struct SessionsEntry: View {
    let board: SidebarBoard
    @State private var hovered = false

    /// The word's font: semibold only while the board is chosen, as a channel row's.
    static func font(chosen: Bool) -> Font { PardnerFont.ui(size: 14, weight: chosen ? .semibold : .regular) }

    var body: some View {
        Button(action: board.open) {
            HStack(spacing: PardnerMetrics.gap) {
                Image(systemName: "list.bullet").font(.system(size: 13, weight: .semibold)).foregroundStyle(board.chosen ? PardnerColor.sideBrandText : PardnerColor.sideMuted).frame(width: 15).accessibilityHidden(true)
                Text("Sessions").lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
                if let waiting = board.waiting { WaitingBadge(count: waiting) }
            }
            .font(Self.font(chosen: board.chosen))
            .padding(.horizontal, PardnerMetrics.gap + 2).frame(height: PardnerMetrics.rowHeight)
            .background(board.chosen ? PardnerColor.sideRaised : hovered ? PardnerColor.sideRaised.opacity(0.5) : .clear, in: RoundedRectangle(cornerRadius: PardnerMetrics.controlRadius))
            .contentShape(Rectangle())
        }
        .buttonStyle(.clickable)
        .onHover { hovered = $0 }
        .accessibilityAddTraits(board.chosen ? .isSelected : [])
    }
}

/// A channel's row: `#` and the bare name, the chosen row on `raised` and semibold, a row under the pointer on `raised` at half strength,
/// the count of threads waiting for the person in a pill, and under the pointer the `…` button with the channel's menu.
struct ChannelRow<Items: View>: View {
    let name: String
    let chosen: Bool
    let waiting: Int?
    /// Whether the menu has an entry: without one there is no `…` and the row keeps its room.
    let hasMenu: Bool
    let choose: () -> Void
    @ViewBuilder let items: Items
    @State private var hovered = false

    /// The button's width: the row's text and badge step aside for it while it shows, so it never covers the count.
    private static var buttonRoom: CGFloat { 22 }

    var body: some View {
        // The button is a sibling of the row's own button, not inside it: a menu in a button's label would take no click of its own.
        ZStack(alignment: .trailing) {
            Button(action: choose) {
                HStack(spacing: PardnerMetrics.gap) {
                    // `#` in a column of its own, so that the names line up.
                    Text("#").foregroundStyle(chosen ? PardnerColor.sideBrandText : PardnerColor.sideMuted).frame(width: 12, alignment: .leading).accessibilityHidden(true)
                    Text(verbatim: name).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
                    if let waiting {
                        WaitingBadge(count: waiting)
                    }
                }
                .font(PardnerFont.ui(size: 14, weight: chosen ? .semibold : .regular))
                .padding(.leading, PardnerMetrics.gap + 2).padding(.trailing, PardnerMetrics.gap + 2 + (hovered && hasMenu ? Self.buttonRoom : 0)).frame(height: PardnerMetrics.rowHeight)
                .background(chosen ? PardnerColor.sideRaised : hovered ? PardnerColor.sideRaised.opacity(0.5) : .clear, in: RoundedRectangle(cornerRadius: PardnerMetrics.controlRadius))
                .contentShape(Rectangle())
            }
            .buttonStyle(.clickable)
            .accessibilityAddTraits(chosen ? .isSelected : [])
            if hasMenu {
                EllipsisMenu(label: "Channel actions") { items }
                    .foregroundStyle(PardnerColor.sideMuted).padding(.trailing, 4)
                    .opacity(hovered ? 1 : 0).allowsHitTesting(hovered)
            }
        }
        .onHover { hovered = $0 }
    }
}
