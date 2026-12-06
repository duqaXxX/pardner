import AppKit
import DesignSystem
import os
import Screens
import SwiftUI
import UserNotifications

/// Holds the pairing model, ends the controller on quit (which runs whether or not a window is open) and keeps the standard Mac
/// behaviour of a main window: closing it leaves the app running, and the Dock icon opens it again. A single `Window` scene would quit
/// the app when it closed, so the delegate says otherwise. A window with the recovery sheet attached does not close (`performClose`
/// does nothing while a sheet is attached), so a sheet on screen is never lost to a close; the model and the sheet outlive a closed window.
@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    /// How long a quit waits for the connection to end: a hung shutdown replies anyway.
    static let quitDeadline: Duration = .seconds(5)

    let pairing = PairingModel.live()
    /// Set by the scene's view (SwiftUI's `openWindow(id:)` is the documented way to show a `Window` again).
    var showWindow: (() -> Void)?
    /// The main window, found from its view: a Dock click shows it when it is not visible, whatever other window is.
    weak var mainWindow: NSWindow?
    private var replied = false
    /// The notification centre's delegate: the centre keeps its delegate weakly, so it lives here.
    private var responder: NotificationResponder?
    /// The frame size each scene's last placement produced: a hidden `.contentSize` window keeps a collapsed frame, so a move at reopening sizes its rule from this.
    private var placedFrameSizes: [String: CGSize] = [:]

    func showMainWindowIfHidden() { if !(mainWindow?.isVisible ?? false) { showWindow?() } }

    /// What `defaultWindowPlacement` returns for a window of `content` size: the position and the content size under `rule`, in the visible rect of the
    /// main window's screen when the main window is visible, else in `fallback` (the default display's). `bar` says how the frame and the size relate (measured
    /// 2026-12-06): the hidden-title-bar scenes' frame is the size plus the title bar, the table window's frame is the size, which then holds the bar
    /// (its root is flexible), and a reply or file window's size is the frame with no bar to add.
    func place(_ scene: String, _ rule: MainScreen.Rule, content: CGSize, bar: MainScreen.Bar, fallback: CGRect) -> (position: CGPoint, size: CGSize) {
        let target = MainScreen.target(of: mainWindow)
        let rect = MainScreen.visibleRect(main: target?.display, primary: target?.primary ?? .zero, fallback: fallback)
        let placed = MainScreen.placement(rule, content: content, titleBar: bar == .frame ? 0 : MainScreen.titleBar, barInSize: bar == .inSize, in: rect)
        placedFrameSizes[scene] = MainScreen.frameSize(placed.size, bar: bar, titleBar: MainScreen.titleBar)
        return placed
    }

    /// What `defaultWindowPlacement` returns for the composer's window: `MainScreen.composerShare` of the main window's width and height, centred over it, at every opening. The frame is the
    /// window's size (a titled window like the reply and file windows: `.frame`), and the title bar is inside it.
    func placeComposer(fallback: CGRect) -> (position: CGPoint, size: CGSize) {
        let frame = MainScreen.composerFrame(over: mainWindow, fallback: fallback)
        return (frame.origin, frame.size)
    }

    /// Before a kept window is shown again: it goes to the main window's screen when it is hidden on another (a closed `Window` scene's window reopens at
    /// its last frame, with no placement call). A first opening has no kept window, and the scene's placement does it.
    func moveKeptWindow(_ id: String, _ rule: MainScreen.Rule) {
        guard let target = MainScreen.target(of: mainWindow) else { return }
        _ = MainScreen.moveKept(id: id, in: NSApp.windows, to: target.display, primary: target.primary, rule: rule, placedSize: placedFrameSizes[id])
    }

    /// The notifications belong to the pairing model, not to the menu bar scene: they go on with the item off and every window closed. The centre's delegate is set before launch ends, so that a press which launched
    /// the app reaches it.
    func applicationWillFinishLaunching(_ notification: Notification) {
        let responder = NotificationResponder(notifier: pairing.notifier)
        UNUserNotificationCenter.current().delegate = responder
        self.responder = responder
        // A click brings Pardner forward and shows the main window when it is closed; one that launched the app finds the window opening, and its opening applied as it appears.
        pairing.notifier.show = { [weak self] in
            NSApp.activate()
            self?.showMainWindowIfHidden()
        }
        pairing.notifier.start()
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }

    /// The viewer's temporary files go with a normal quit (a crash leaves them to the next launch's sweep).
    func applicationWillTerminate(_ notification: Notification) { FileOpener.sweepViewerFiles() }

    // A click on the Dock icon while the main window is not on screen (Settings or a form may be): the scene's own window is shown again.
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
        showMainWindowIfHidden()
        return true
    }

    // The controller shuts down first, off the main actor: it marks itself shut down and only then declines a sheet on screen, so a
    // declined setup leaves its cleaning to the next launch instead of erasing while the process exits. The view's sheet is closed
    // (its buffers wiped) on the main thread when the reply is given. The reply is queued on the main run loop in the common modes,
    // which a terminate called from a main-actor job still runs (AppKit waits in a nested modal loop that does not run main-queue
    // work, so a hop to the main actor would never arrive). A deadline replies if the shutdown hangs: one answer, whichever comes first.
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        let pairing = pairing
        Task.detached {
            await pairing.endConnectionForQuit()
            self.replyThroughRunLoop()
        }
        Task.detached {
            try? await Task.sleep(for: Self.quitDeadline)
            self.replyThroughRunLoop()
        }
        return .terminateLater
    }

    private nonisolated func replyThroughRunLoop() {
        RunLoop.main.perform(inModes: [.common]) { MainActor.assumeIsolated { self.reply() } }
    }

    private func reply() {
        guard !replied else { return }
        replied = true
        pairing.closeSheetForQuit()
        NSApplication.shared.reply(toApplicationShouldTerminate: true)
    }
}

@main
struct PardnerApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @AppStorage(Theme.storageKey) private var theme = Theme.fallback.rawValue
    /// Whether the menu bar item is in the menu bar: the General pane's `Menu bar item` row binds the same key. The scene sets it to false when the owner drags the item out.
    @AppStorage(MenuBarSetting.storageKey) private var menuBarShown = true
    @Environment(\.openWindow) private var openWindow

    init() {
        let log = Logger(subsystem: "io.github.duqaxxx.pardner", category: "fonts")
        for failure in PardnerFonts.register() { log.error("a font did not register: \(failure.description, privacy: .public)") }
        // Before the first window, so that it never draws once in the system's appearance.
        (Theme(rawValue: UserDefaults.standard.string(forKey: Theme.storageKey) ?? "") ?? Theme.fallback).apply()
        // Before any window draws: what a run that crashed left of the viewer's temporary files goes.
        FileOpener.sweepViewerFiles()
    }

    /// The sizes of the reply and file windows, which they open at and which place them (the placement closure sees no size of theirs: the roots fill any room).
    private static let replySize = CGSize(width: 640, height: 520)
    private static let fileSize = CGSize(width: 760, height: 600)

    /// A scene's `defaultWindowPlacement`: the rule on the main window's screen (`AppDelegate.place`). The closure runs on the main thread, off the actor's checking: measured (probe5, macOS 27.2), not documented by the SDK.
    private nonisolated static func placement(_ scene: String, _ rule: MainScreen.Rule, _ delegate: AppDelegate, content: CGSize, bar: MainScreen.Bar, _ context: WindowPlacementContext) -> WindowPlacement {
        let fallback = context.defaultDisplay.visibleRect
        let placed = MainActor.assumeIsolated { delegate.place(scene, rule, content: content, bar: bar, fallback: fallback) }
        return WindowPlacement(placed.position, size: placed.size)
    }

    /// The composer window's placement: the same call, off the actor's checking, as `placement`.
    private nonisolated static func composerPlacement(_ delegate: AppDelegate, _ context: WindowPlacementContext) -> WindowPlacement {
        let fallback = context.defaultDisplay.visibleRect
        let placed = MainActor.assumeIsolated { delegate.placeComposer(fallback: fallback) }
        return WindowPlacement(placed.position, size: placed.size)
    }

    var body: some Scene {
        let appDelegate = delegate
        // One window: the pairing model and the recovery sheet are single, and a second window over them would share one entry and one
        // secure-input flag. The scene has no New Window command.
        Window("Pardner", id: "main") {
            // The pairing screens until this Mac is paired; then the main window over what the link delivered.
            PairingRoot(model: delegate.pairing) { LiveMainWindow(conversation: delegate.pairing.conversation, devices: delegate.pairing.devices, settings: delegate.pairing.settings, channels: delegate.pairing.channels, sections: delegate.pairing.sections, readMarks: delegate.pairing.readMarks, composers: delegate.pairing.composers, link: delegate.pairing.link, navigation: delegate.pairing.navigation) }
                .frame(minHeight: MainWindow.leastHeight)
                .environment(delegate.pairing.files)
                .environment(delegate.pairing.filesPanel)
                .environment(\.link, delegate.pairing.link)
                .environment(delegate.pairing.githubPanel)
                .task { delegate.pairing.start() }
                // No size: for the cursor AppKit takes the view under the mouse from the subviews, front to back, and SwiftUI had put
                // this background's view in front of the columns, so the root answered for them and no column showed the hand (#133).
                .background(WindowReader { delegate.mainWindow = $0 }.frame(width: 0, height: 0))
                .onAppear {
                    delegate.showWindow = { openWindow(id: "main") }
                    delegate.pairing.settings.present = { delegate.moveKeptWindow(WindowID.settings, .centered); openWindow(id: WindowID.settings) }
                    delegate.pairing.channels.present = { delegate.moveKeptWindow(WindowID.form, .centered); openWindow(id: WindowID.form) }
                    delegate.pairing.githubPanel.present = { delegate.moveKeptWindow(WindowID.issue, .top); openWindow(id: WindowID.issue) }
                    delegate.pairing.onLeftPaired = { [weak delegate] in delegate?.showMainWindowIfHidden() }
                }
                .onChange(of: theme) { _, value in (Theme(rawValue: value) ?? Theme.fallback).apply() }
        }
        // Room for the three columns at their first-launch widths and a thread open.
        .defaultSize(width: 1280, height: 800)
        // No title bar: the sidebar runs the window's height (its own "Pardner" is the name on screen) and the traffic lights stay.
        .windowStyle(.hiddenTitleBar)
        // The window that goes full screen (its flags are the same as with the automatic role: the role states the intent). Every other window is `.associated`
        // with it (WindowManagerRole, read 2026-12-05: "can be shown alongside windows with a principal role in either full screen or Stage Manager"). Measured
        // 2026-12-05: the reply, file and table windows go from fullScreenPrimary and primary to fullScreenAuxiliary and auxiliary, so they open beside a full-screen
        // main window and no longer go full screen on their own (in Stage Manager, by the role's documentation, they show alongside the main window); Settings, New issue and the form window keep fullScreenNone and auxiliary, as before.
        .windowManagerRole(.principal)
        .commands {
            // The Settings window (Devices is one of its panes) and the form window, once this Mac is paired. An open window comes forward.
            CommandGroup(replacing: .appSettings) {
                let pairing = delegate.pairing
                Button("Settings…") { if pairing.screen == .paired { pairing.settings.open(.general) } }
                    .keyboardShortcut(",", modifiers: .command).disabled(pairing.screen != .paired)
            }
            CommandGroup(after: .newItem) {
                let pairing = delegate.pairing
                let paired = pairing.screen == .paired
                Button("New Channel…") {
                    // The item is off until the channels are ready; the rule is read again at the act, as a key can arrive before the menu redraws.
                    guard Menus.canMakeChannel(paired: pairing.screen == .paired, channels: pairing.channels) else { return }
                    pairing.channels.openNew()
                }
                .keyboardShortcut("n", modifiers: .command).disabled(!Menus.canMakeChannel(paired: paired, channels: pairing.channels))
                Button("Devices…") { if pairing.screen == .paired { pairing.settings.open(.devices) } }
                    .keyboardShortcut("d", modifiers: [.command, .shift]).disabled(!paired)
            }
            CommandGroup(after: .toolbar) {
                Picker("Appearance", selection: $theme) {
                    ForEach(Theme.allCases, id: \.rawValue) { Text($0.rawValue).tag($0.rawValue) }
                }
            }
        }
        // The menu bar item (menu bar item design 3.1): `isInserted:` because the other initialiser defines the app's primary scene. Its panel opens the main window with the scene's own `openWindow`,
        // which is there before the main window has appeared (`delegate.showWindow` is not).
        MenuBarExtra(isInserted: $menuBarShown) { MenuBarPanel(pairing: delegate.pairing) } label: { MenuBarIcon(pairing: delegate.pairing) }
            .menuBarExtraStyle(.window)
        // Settings and the forms are windows of their own, closed by the window's controls (app windows design 3). The Window menu would list
        // them and open them empty, so they carry no commands; nothing is restored at launch.
        Window("Settings", id: WindowID.settings) {
            LiveSettingsWindow(conversation: delegate.pairing.conversation, settings: delegate.pairing.settings, channels: delegate.pairing.channels)
                .environment(\.link, delegate.pairing.link)
        }
        .windowStyle(.hiddenTitleBar).windowResizability(.contentSize).restorationBehavior(.disabled).commandsRemoved().windowManagerRole(.associated)
        // Every window is born on the main window's screen (windows on the main window's screen design, 3); a kept one is moved at its reopening, in `present`.
        .defaultWindowPlacement { content, context in
            Self.placement(WindowID.settings, .centered, appDelegate, content: content.sizeThatFits(.unspecified), bar: .aboveSize, context)
        }
        // The GitHub panel's New issue form: a window of its own beside the other forms.
        Window("New issue", id: WindowID.issue) {
            LiveIssueWindow(panel: delegate.pairing.githubPanel)
        }
        .windowStyle(.hiddenTitleBar).windowResizability(.contentSize).restorationBehavior(.disabled).commandsRemoved().windowManagerRole(.associated)
        .defaultWindowPlacement { content, context in
            // It opens short (`Waiting for <bot>…`) and grows downward as the templates and the form's fields come, so it starts near the top of the visible area: centred at its first
            // height, the form ran off the bottom edge. A size over the visible area is cut to it, the 40 points of the top margin and the title bar taken off the height, so the window ends inside.
            Self.placement(WindowID.issue, .top, appDelegate, content: content.sizeThatFits(.unspecified), bar: .aboveSize, context)
        }
        Window("Form", id: WindowID.form) {
            LiveFormWindow(conversation: delegate.pairing.conversation, channels: delegate.pairing.channels)
        }
        .windowStyle(.hiddenTitleBar).windowResizability(.contentSize).restorationBehavior(.disabled).commandsRemoved().windowManagerRole(.associated)
        // Each form opens centred on the screen at its own size: a tall one (bot setup) opened where a short one stood ran off the bottom.
        // A size over the visible area is cut to it, the title bar counted, and the position never leaves it, so the title bar stays reachable.
        .defaultWindowPlacement { content, context in
            Self.placement(WindowID.form, .centered, appDelegate, content: content.sizeThatFits(.unspecified), bar: .aboveSize, context)
        }
        // A reply read whole (turn work C1, 3.4): one window per reply, closed by the window's controls.
        WindowGroup("Reply", id: WindowID.reply, for: ReplyContent.self) { $content in
            ReplyWindow(content: content)
        }
        .defaultSize(Self.replySize).restorationBehavior(.disabled).commandsRemoved().windowManagerRole(.associated)
        .defaultWindowPlacement { _, context in Self.placement(WindowID.reply, .centered, appDelegate, content: Self.replySize, bar: .frame, context) }
        // A file read whole (file-content design, 3.7): one window per path and thread, closed by the window's controls.
        WindowGroup("File", id: WindowID.file, for: FileWindowContent.self) { $content in
            FileWindow(content: content, opener: delegate.pairing.files)
        }
        .defaultSize(Self.fileSize).restorationBehavior(.disabled).commandsRemoved().windowManagerRole(.associated)
        .defaultWindowPlacement { _, context in Self.placement(WindowID.file, .centered, appDelegate, content: Self.fileSize, bar: .frame, context) }
        // A long text written in a window of its own (expanded composer design, 3): one window per place, closed by the window's controls. It opens at 60% of the main window,
        // centred over it, at every opening: the placement closure runs for each new window, and the owner's size is not kept (`restorationBehavior(.disabled)`).
        WindowGroup("Message", id: WindowID.composer, for: ComposerPlace.self) { $place in
            ComposerWindow(place: place, conversation: delegate.pairing.conversation, composers: delegate.pairing.composers)
                .environment(\.link, delegate.pairing.link)
        }
        .restorationBehavior(.disabled).commandsRemoved().windowManagerRole(.associated)
        .defaultWindowPlacement { _, context in Self.composerPlacement(appDelegate, context) }
        // A wide table read whole (wide-table preview): one window per table, as wide as the table within the screen, closed by the window's controls.
        WindowGroup("Table", id: WindowID.table, for: TableContent.self) { $content in
            TableWindow(content: content)
        }
        .windowResizability(.contentMinSize).restorationBehavior(.disabled).commandsRemoved().windowManagerRole(.associated)
        .defaultWindowPlacement { content, context in
            Self.placement(WindowID.table, .centered, appDelegate, content: content.sizeThatFits(.unspecified), bar: .inSize, context)
        }
    }
}

/// Hands the window that holds the view to `found`.
private struct WindowReader: NSViewRepresentable {
    let found: (NSWindow) -> Void

    /// Reports each window it lands in, so a main window made again after a close is found too.
    final class Anchor: NSView {
        var found: ((NSWindow) -> Void)?
        override func viewDidMoveToWindow() { if let window { found?(window) } }
    }

    func makeNSView(context: Context) -> NSView {
        let view = Anchor()
        view.found = found
        return view
    }

    func updateNSView(_ view: NSView, context: Context) {}
}
