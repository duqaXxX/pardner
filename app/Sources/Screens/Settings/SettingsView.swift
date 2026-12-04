// The Settings window (settings design 2, app windows design 3.1): 760 by 560 points, the panes listed at the left on `side` and the chosen pane
// at the right with its title, a line under it and its own action. Colours, radii and the gap are the design system's tokens.
import Conversation
import DesignSystem
import SwiftUI

public struct SettingsPanel: View {
    @Bindable var model: SettingsModel
    /// Renames this Mac (names design 4.3); nil where the window has no pairing.
    let renameThisMac: (() -> Void)?
    /// The Bots pane's bots, from `MainWindow.listedBots`, and their icons decoded once for the window.
    let bots: [DevicesModel.ListedBot]
    /// The newest usage of each bot that carries a window (`ReadingModel.windows`), and the bots with a cost seen (`ReadingModel.apiBots`): the account's line.
    let usage: [Data: SessionUsage]
    let apiBots: Set<Data>
    let icons: [Data: NSImage]
    /// The profile the Profile pane stands on.
    let profile: ShownProfile
    /// Opens a bot's Edit form (`ChannelsModel.openEditBot`); nil where the window has no pairing.
    let editBot: ((Data) -> Void)?

    public init(model: SettingsModel, bots: [DevicesModel.ListedBot] = [], usage: [Data: SessionUsage] = [:], apiBots: Set<Data> = [], icons: [Data: NSImage] = [:], profile: ShownProfile = ReadingModel().profileShown, renameThisMac: (() -> Void)? = nil, editBot: ((Data) -> Void)? = nil) {
        (self.model, self.bots, self.usage, self.apiBots, self.icons, self.profile, self.renameThisMac, self.editBot) = (model, bots, usage, apiBots, icons, profile, renameThisMac, editBot)
    }

    public var body: some View {
        HStack(spacing: 0) {
            side
            Divider().overlay(PardnerColor.line)
            Group {
                switch model.pane {
                case .general?: GeneralPane()
                case .profile?: ProfilePane(model: model.profile, shown: profile)
                case .devices?: DevicesPane(model: model.devices, renameThisMac: renameThisMac)
                case .relay?: RelayPane(model: model.relay)
                case .bots?: BotsPane(model: model.devices, bots: bots, usage: usage, apiBots: apiBots, icons: icons, edit: editBot)
                case nil: EmptyView()
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .frame(width: 760, height: 560)
        .background(PardnerColor.bg)
        .foregroundStyle(PardnerColor.text)
        .font(PardnerFont.ui(size: 14, weight: .regular))
    }

    /// The panes at the left, on `side` (the mock's 210 point column), in the sidebar's own colours; the top clears the traffic lights over it.
    private var side: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text("Settings").font(PardnerFont.display(size: 17, weight: .bold)).accessibilityAddTraits(.isHeader)
                .padding(.horizontal, PardnerMetrics.gap * 1.5).padding(.bottom, PardnerMetrics.gap)
            ForEach(SettingsModel.Pane.allCases) { pane in
                Button { model.open(pane) } label: {
                    HStack(spacing: PardnerMetrics.gap) {
                        symbol(pane).frame(width: 18, height: 18)
                        Text(pane.rawValue)
                        Spacer()
                    }
                    .padding(.horizontal, PardnerMetrics.gap * 1.5).frame(height: 32).contentShape(Rectangle())
                }
                .buttonStyle(.clickable)
                .font(PardnerFont.ui(size: 14, weight: model.pane == pane ? .semibold : .regular))
                .foregroundStyle(model.pane == pane ? PardnerColor.sideBrandText : PardnerColor.sideText)
                .background(model.pane == pane ? PardnerColor.sideBrandSoft : .clear, in: RoundedRectangle(cornerRadius: PardnerMetrics.controlRadius))
                .accessibilityAddTraits(model.pane == pane ? .isSelected : [])
            }
            Spacer()
        }
        .padding(.horizontal, PardnerMetrics.gap).padding(.top, 40)
        .frame(width: 210).frame(maxHeight: .infinity, alignment: .top).foregroundStyle(PardnerColor.sideText).background(PardnerColor.side)
    }

    /// A pane's mark: a symbol, and for Bots the mark a bot has in the conversation.
    @ViewBuilder private func symbol(_ pane: SettingsModel.Pane) -> some View {
        switch pane {
        case .general: Image(systemName: "gearshape")
        case .profile: Image(systemName: "person.crop.circle")
        case .devices: Image(systemName: "laptopcomputer")
        case .relay: Image(systemName: "network")
        case .bots: Avatar(name: "Bots", isBot: true, icon: nil, size: 16)
        }
    }
}

/// A pane's header: its title, a line under it, and the pane's own action at the right; the window's own controls close the window.
struct PaneHeader<Action: View>: View {
    let title: String
    var subtitle: String?
    @ViewBuilder let action: Action

    var body: some View {
        HStack(alignment: .top) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(PardnerFont.display(size: 20, weight: .bold)).accessibilityAddTraits(.isHeader)
                if let subtitle { Text(subtitle).font(PardnerFont.ui(size: 13, weight: .regular)).foregroundStyle(PardnerColor.muted) }
            }
            Spacer()
            action
        }
        .padding(.horizontal, PardnerMetrics.gap * 2.5).padding(.top, PardnerMetrics.gap * 2.5).padding(.bottom, PardnerMetrics.gap * 1.5)
    }
}

/// General: Appearance, the setting the View menu's picker writes too, and the GitHub panel's Yes or No.
struct GeneralPane: View {
    @AppStorage(Theme.storageKey) private var theme = Theme.fallback.rawValue
    @AppStorage(GithubPanelSetting.storageKey) private var githubPanel = true

    var body: some View {
        VStack(spacing: 0) {
            PaneHeader(title: "General", subtitle: "How Pardner looks and what its panels show.") {}
            GeneralRow(label: "Appearance") {
                Picker("Appearance", selection: $theme) {
                    ForEach(Theme.allCases, id: \.rawValue) { Text($0.rawValue).tag($0.rawValue) }
                }
                .pickerStyle(.segmented).labelsHidden().clickable().frame(width: 180)
            }
            GeneralRow(label: "GitHub panel", detail: "Pull requests, issues and commits of a channel's repository, read with the bot's GitHub credentials. This Mac only.") {
                Picker("GitHub panel", selection: $githubPanel) {
                    Text("Yes").tag(true)
                    Text("No").tag(false)
                }
                .pickerStyle(.segmented).labelsHidden().clickable().frame(width: 180)
            }
            Spacer()
        }
    }
}

/// A row of General: the label on the left and its control on the right, with the same paddings for every row (20 points above it and at its sides) so that the controls' right edges and the labels'
/// left edges align down the pane; the detail stands under them, on the label's edge.
struct GeneralRow<Control: View>: View {
    let label: String
    var detail: String?
    @ViewBuilder let control: Control

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack {
                Text(label)
                Spacer()
                control
            }
            if let detail { Text(detail).font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted) }
        }
        // The padding above and at the sides, not below: the gap between two rows is one padding, and the pane's first row stands where it did.
        .padding(.horizontal, PardnerMetrics.gap * 2.5).padding(.top, PardnerMetrics.gap * 2.5)
    }
}

/// Profile: the person's picture and name, the same on every device of theirs, and their id (person profile design 8.2). It has no Save: each change saves itself (design 8.4).
struct ProfilePane: View {
    @Bindable var model: ProfileModel
    let shown: ShownProfile
    @FocusState private var nameFocused: Bool

    /// The system's panel, offering the images the platform decodes; the model reads the file.
    private func choose() {
        let asked = model.ticket // the panel is modeless: its answer is for this showing of the window alone
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [.image]
        panel.allowsMultipleSelection = false
        panel.canChooseDirectories = false
        panel.begin { response in
            if response == .OK, let url = panel.url { model.importPicture(from: url, for: asked) }
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            PaneHeader(title: "Profile", subtitle: "How you appear on every device of yours.") {}
            VStack(alignment: .leading, spacing: PardnerMetrics.gap * 2.5) {
                picture
                Field(title: "Name", hint: shown.base ? "The name your other devices show for you." : "The name your other devices show for you. Your profile needs one before it can be saved.", error: nil) {
                    // Return, and the field losing focus, commit the name; so do leaving the pane and the window resigning key or closing (`SettingsModel`).
                    TextField("", text: Binding(get: { model.text(shown) }, set: { model.edited = $0 }), prompt: Text("Set your name"))
                        .focused($nameFocused).onSubmit { model.commitName(shown) }.disabled(!shown.current)
                        .accessibilityLabel("Your name")
                }
                if let person = model.person { identity(person) }
                if let notice = ProfileModel.notice(shown) {
                    Text(notice).font(PardnerFont.ui(size: 13, weight: .regular)).foregroundStyle(PardnerColor.muted).fixedSize(horizontal: false, vertical: true).allowsHitTesting(false)
                }
                if let problem = model.problem {
                    Text(problem).font(PardnerFont.ui(size: 13, weight: .regular)).foregroundStyle(PardnerColor.delText).fixedSize(horizontal: false, vertical: true).allowsHitTesting(false)
                }
            }
            .padding(.horizontal, PardnerMetrics.gap * 2.5).padding(.top, PardnerMetrics.gap)
            .onAppear { model.track(shown) }
            .onChange(of: shown) { _, now in model.track(now) }
            .onChange(of: nameFocused) { _, focused in if !focused { model.commitName(shown) } }
            Spacer()
        }
        // A click on an empty area of the pane takes the focus from the field (design 8.4, trigger 2), so the focus-loss commit above runs; on macOS a click outside a field does not do it.
        // The layer sits behind the content, so the controls and the selectable id take their clicks first and the field's own click never reaches it.
        // The passive texts (labels, hints, notice and problem lines) do not take a click, so one on them falls through to the layer.
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background { Color.clear.contentShape(Rectangle()).onTapGesture { nameFocused = false } }
    }

    /// The picture at 48 points, which is the button that opens the file panel; Remove picture beside it. An image dropped on the row is chosen as the panel's file is. All three are off while
    /// the device is not current (design 8.4).
    private var picture: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("Picture").font(PardnerFont.ui(size: 13, weight: .semibold)).allowsHitTesting(false)
            HStack(spacing: PardnerMetrics.gap * 1.5) {
                Button { choose() } label: {
                    Avatar(name: model.text(shown), isBot: false, icon: model.image(shown), size: 48, symbol: model.text(shown).isEmpty ? "person.fill" : nil)
                }
                .buttonStyle(.clickable).disabled(!shown.current).accessibilityLabel("Choose a picture")
                if model.hasPicture(shown) {
                    Button("Remove picture") { model.removePicture(shown) }
                        .buttonStyle(PardnerButton(prominent: false)).disabled(!shown.current).accessibilityLabel("Remove your picture")
                }
            }
            .dropDestination(for: URL.self) { urls, _ in
                guard shown.current, let url = urls.first else { return false }
                model.importPicture(from: url)
                return true
            }
            if let problem = model.pictureProblem {
                Text(problem).font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.delText).allowsHitTesting(false)
            } else {
                Text("A square picture, 256 pixels at most. Click it to choose one, or drop an image on it.").font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted).allowsHitTesting(false)
            }
        }
    }

    /// The person id in full, to select and to copy.
    private func identity(_ person: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("Your id").font(PardnerFont.ui(size: 13, weight: .semibold)).allowsHitTesting(false)
            HStack(alignment: .top) {
                Text(person).font(PardnerFont.mono(size: 11, weight: .regular)).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
                Button("Copy") { Clipboard.copy(person) }
                    .buttonStyle(PardnerButton(prominent: false)).accessibilityLabel("Copy your id")
            }
            .padding(PardnerMetrics.gap * 1.25).card()
            Text("Your person id on this relay. A new device is given it, with the relay's address and key, when it is paired.").font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted).allowsHitTesting(false)
        }
    }
}

/// Bots: each active bot of the person by its mark, its display name (else its handle), its account, usage and description, with Edit… and Remove;
/// Add a bot opens the same add page as Devices, and Remove the same remove page, which lists every device.
struct BotsPane: View {
    @Bindable var model: DevicesModel
    let bots: [DevicesModel.ListedBot]
    let usage: [Data: SessionUsage]
    let apiBots: Set<Data>
    let icons: [Data: NSImage]
    /// Opens a bot's Edit form; nil where there is no pairing.
    let edit: ((Data) -> Void)?

    var body: some View {
        let page = model.page(in: .bots)
        VStack(spacing: 0) {
            PaneHeader(title: page == .add ? "Add a bot" : page == .remove ? DevicesPane.title(page) : "Bots", subtitle: page == .list ? "Every bot that holds your keys." : nil) {
                if page == .list {
                    Button("Add a bot") { model.showAdd(from: .bots) }
                        .buttonStyle(PardnerButton(prominent: true)).disabled(!model.canAdd).accessibilityLabel("Add a bot")
                } else {
                    Button("Back") { model.back() }.buttonStyle(PardnerButton(prominent: false)).accessibilityLabel("Back to the bots")
                }
            }
            ScrollView {
                VStack(alignment: .leading, spacing: PardnerMetrics.gap * 1.5) {
                    switch page {
                    case .list: list
                    case .add: AddDevice(model: model)
                    case .remove: RemoveDevices(model: model)
                    }
                }
                .padding(PardnerMetrics.gap * 2.5).frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }

    @ViewBuilder private var list: some View {
        DeviceStatus(model: model, pane: .bots)
        if bots.isEmpty {
            Text(model.ready ? "No bots yet. Add one with Add a bot." : "Reading your devices…").foregroundStyle(PardnerColor.muted)
        }
        ForEach(bots) { bot in
            HStack(alignment: .top, spacing: PardnerMetrics.gap * 1.5) {
                Avatar(name: bot.name, isBot: true, icon: icons[bot.id], size: 32).accessibilityHidden(true)
                    // A bot with no log row is listed from a profile before the device list is read: the log does not yet say it is active.
                    .botLight(bot.id, ground: PardnerColor.bg, shown: bot.row != nil)
                details(bot)
                Spacer(minLength: PardnerMetrics.gap)
                if let row = bot.row {
                    VStack(spacing: PardnerMetrics.gap) {
                        Button { edit?(bot.id) } label: { Text("Edit…").frame(maxWidth: .infinity) }
                            .buttonStyle(PardnerButton(prominent: false)).disabled(edit == nil || !model.ready).accessibilityLabel("Edit \(bot.name)")
                        Button { model.askRemoval(clicked: row.id, from: .bots) } label: { Text("Remove").frame(maxWidth: .infinity) }
                            .buttonStyle(PardnerButton(prominent: false)).disabled(!model.canRemove(row)).accessibilityLabel("Remove \(model.title(of: row))")
                    }
                    .fixedSize(horizontal: true, vertical: false) // else the labels' maxWidth: .infinity stretches both buttons to the row
                }
            }
            .accessibilityElement(children: .contain)
        }
        Text(Self.hint).font(PardnerFont.ui(size: 13, weight: .regular)).foregroundStyle(PardnerColor.muted).fixedSize(horizontal: false, vertical: true)
    }

    private func details(_ bot: DevicesModel.ListedBot) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            if bot.isLabel { NameText(name: bot.name, font: PardnerFont.ui(size: 14, weight: .semibold)) } else { Text(bot.name).font(PardnerFont.ui(size: 14, weight: .semibold)) }
            // The handle under the display name that hides it.
            if let handle = bot.handle { Text(verbatim: handle).font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted) }
            if let profile = bot.profile {
                if let account = profile.account { Text(account).font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted) }
            } else {
                // The bot writes its profile in your space: until it is read, the bot is not seen yet.
                Text("Not seen yet").font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted)
            }
            // Redrawn each minute, so a reset's `↻` counts down and goes once it has passed.
            TimelineView(.periodic(from: .now, by: 60)) { context in
                if let line = UsageLine.text(profileRead: bot.profile != nil, plan: bot.profile?.plan, windows: usage[bot.id], cost: nil,
                                             apiSeen: apiBots.contains(bot.id), place: .bots, now: context.date) {
                    Text(verbatim: line).font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted)
                }
            }
            if let description = bot.description { Text(verbatim: description).font(PardnerFont.ui(size: 13, weight: .regular)).fixedSize(horizontal: false, vertical: true) }
            if let row = bot.row { DeviceFacts(model: model, row: row) }
        }
    }

    /// Under the list: where a bot's pairing string comes from, the command in a chip.
    static var hint: AttributedString {
        var command = AttributedString("pardner setup")
        command.font = PardnerFont.mono(size: 12, weight: .regular)
        command.backgroundColor = PardnerColor.raised
        return AttributedString("To add a bot, run ") + command + AttributedString(" on its machine and paste the pairing string it prints into Add a bot.")
    }
}
