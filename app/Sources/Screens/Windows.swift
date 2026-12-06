// The Settings window and the form window (app windows design 3, 4): two `Window` scenes whose roots show what `SettingsModel` and
// `ChannelsModel` hold. The models stay the one source of what is open; a root closes its window when its model empties, and runs the
// model's `close()` when the person closes the window with the red button or Command-W.
import Conversation
import DesignSystem
import AppKit
import SwiftUI

/// The scene ids the models' `present` closures open.
public enum WindowID {
    public static let settings = "settings"
    public static let form = "form"
    /// The New issue form of the GitHub panel.
    public static let issue = "issue"
    /// One window per reply opened, by value (`ReplyContent`).
    public static let reply = "reply"
    /// One window per file opened, by value (`FileWindowContent`).
    public static let file = "file"
    /// One window per table opened, by value (`TableContent`).
    public static let table = "table"
    /// One window per composer place, by value (`ComposerPlace`).
    public static let composer = "composer"
}

/// What every window root shares (app windows design 4, 7.2): it dismisses itself when its model holds nothing (the Window menu is
/// removed, but a restored or stray window is not left empty), follows the model closing, runs `close` when the window goes, and takes
/// Escape through one invisible `cancelAction` that the model answers (`escape`). `opacity(0)` and a zero frame hide the button: `.hidden()` did not
/// reliably keep its shortcut.
struct WindowRoot: ViewModifier {
    let id: String
    let isOpen: Bool
    let title: String
    let escape: () -> Void
    /// Closes what the window showed; `epoch` says which showing that was, so a close arriving late never ends a newer one.
    let epoch: () -> Int
    let close: (Int) -> Void
    @State private var shown = 0
    @Environment(\.dismissWindow) private var dismissWindow

    func body(content: Content) -> some View {
        content
            .background(Button("", action: escape).keyboardShortcut(.cancelAction).opacity(0).frame(width: 0, height: 0).accessibilityHidden(true))
            .navigationTitle(title)
            .windowMinimizeBehavior(.disabled)
            .onAppear {
                shown = epoch()
                if !isOpen { dismissWindow(id: id) }
            }
            .onChange(of: isOpen) { _, open in if !open { dismissWindow(id: id) } }
            .onDisappear { close(shown) }
    }
}

/// Calls `resigned` when the window that holds it stops being key: the Settings window commits a name typed in Profile (person profile design 8.4, trigger 4).
struct ResignKeyObserver: NSViewRepresentable {
    let resigned: () -> Void

    func makeNSView(context: Context) -> ResignKeyView { ResignKeyView() }
    func updateNSView(_ view: ResignKeyView, context: Context) { view.resigned = resigned }
}

final class ResignKeyView: NSView {
    var resigned: () -> Void = {}
    // Read by `deinit` too, which runs off the actor once nothing else holds the view.
    nonisolated(unsafe) private var observer: NSObjectProtocol?

    deinit {
        if let observer { NotificationCenter.default.removeObserver(observer) }
    }

    override func viewWillMove(toWindow newWindow: NSWindow?) {
        if let observer { NotificationCenter.default.removeObserver(observer) }
        observer = nil
        if let newWindow {
            observer = NotificationCenter.default.addObserver(forName: NSWindow.didResignKeyNotification, object: newWindow, queue: nil) { [weak self] _ in
                MainActor.assumeIsolated { self?.resigned() }
            }
        }
        super.viewWillMove(toWindow: newWindow)
    }
}

/// The Settings window over the live models.
public struct LiveSettingsWindow: View {
    let conversation: ConversationModel
    let settings: SettingsModel
    let channels: ChannelsModel

    public init(conversation: ConversationModel, settings: SettingsModel, channels: ChannelsModel) { (self.conversation, self.settings, self.channels) = (conversation, settings, channels) }

    public var body: some View {
        let reading = conversation.reading
        let icons = Naming.botIcons(reading)
        SettingsPanel(model: settings, bots: MainWindow.listedBots(devices: settings.devices, reading: reading), usage: reading.windows, apiBots: reading.apiBots, icons: icons, profile: reading.profileShown, renameThisMac: {
            // Settings stays open under the form window.
            let this = settings.devices.rows.first(where: \.isThisMac)
            channels.openRename(.device, current: this.flatMap { reading.names.devices[$0.id] ?? $0.label })
        }, editBot: { channels.openEditBot($0) })
        .background(ResignKeyObserver { settings.windowResignedKey() })
        .modifier(WindowRoot(id: WindowID.settings, isOpen: settings.pane != nil, title: "Settings", escape: settings.escape, epoch: { settings.epoch }, close: { settings.close(ifEpoch: $0) }))
    }
}

/// The same room at a window's foot as its hidden title bar takes at its top. Under `.hiddenTitleBar` the bar's area stays the top safe area and the window's size counts
/// it, so the content sits below the traffic lights; without the same room at the foot the room above the content was about twice the room below (issues #378, #395).
/// The room starts at a titled window's bar height, so the window is sized and placed with it from its first layout (a form placed without it grew past the visible
/// area's foot a frame later); the safe area read after the layout corrects it where it differs.
struct TitleBarAtTheFoot: ViewModifier {
    /// The title bar of a titled window, as AppKit frames one around its content.
    static let titleBar: CGFloat = {
        let content = NSRect(x: 0, y: 0, width: 100, height: 100)
        return NSWindow.frameRect(forContentRect: content, styleMask: [.titled]).height - content.height
    }()

    @State private var bar = Self.titleBar

    func body(content: Content) -> some View {
        content
            .padding(.bottom, bar)
            .onGeometryChange(for: CGFloat.self) { $0.safeAreaInsets.top } action: { bar = $0 }
    }
}

/// The form window: whatever `ChannelsModel.sheet` holds.
public struct LiveFormWindow: View {
    let conversation: ConversationModel
    let channels: ChannelsModel

    public init(conversation: ConversationModel, channels: ChannelsModel) { (self.conversation, self.channels) = (conversation, channels) }

    private var title: String {
        switch channels.sheet {
        case .create?: "New Channel"
        case .setup?: "Bot Setup"
        case .rename(.channel)?: "Rename Channel"
        case .rename(.device)?: "Rename This Mac"
        case .settings?: "Channel Settings"
        case .editBot?: "Edit Bot"
        case nil: ""
        }
    }

    public var body: some View {
        let reading = conversation.reading
        Group {
            switch channels.sheet {
            case .rename?: NameSheet(model: channels, channelNames: reading.channelNames)
            case .settings(let id)?: ChannelPanelView(model: reading, channels: channels, id: id)
            case .create?: ChannelSheet(model: channels, channelNames: reading.channelNames)
            case .editBot(let bot)?: BotEditSheet(model: channels, handle: reading.profiles[bot]?.name, current: Naming.botIcon(bot, in: reading), withoutAvatar: Naming.botIcon(bot, in: reading, avatar: false))
            case .setup(_, let bot, _)?: channels.setup.map { BotSetupView(model: $0, icon: Naming.botIcon(bot, in: reading)) }
            case nil: EmptyView()
            }
        }
        .modifier(TitleBarAtTheFoot())
        .background(PardnerColor.bg)
        // The form window stopped being key: the Edit bot form's fields are committed (issue #304, as person profile design 8.4's trigger 4).
        .background(ResignKeyObserver { channels.commitBot() })
        .modifier(WindowRoot(id: WindowID.form, isOpen: channels.sheet != nil, title: title, escape: channels.close, epoch: { channels.epoch }, close: { channels.close(ifEpoch: $0) }))
    }
}
