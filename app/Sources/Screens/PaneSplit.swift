// The main window's three columns over AppKit's split view (resizable columns design, 4): the system keeps the widths across launches
// (`autosaveName`), the items' limits stop a drag, and a narrowed window takes its width from the conversation first. The panes are
// SwiftUI views, one hosting controller each; the selection and the sheets stay in `MainWindow`.
import AppKit
import DesignSystem
import SwiftUI

/// The columns' limits and first-launch widths, in points.
enum Columns {
    static let sidebarLeast: CGFloat = 200, sidebarMost: CGFloat = 360, sidebarDefault: CGFloat = 248
    static let conversationLeast: CGFloat = 420
    /// The panel has no fixed most width: it grows until the conversation is at its least (`ColumnsController.boundPanel`).
    static let panelLeast: CGFloat = 320, panelDefault: CGFloat = 560
    /// The width the panel opened at before `panelDefault`: an install that kept it is moved to `panelDefault` once (`ColumnsController.applyFirstLaunch`).
    static let panelOldDefault: CGFloat = 380
    /// The width of the file's thread beside the file viewer, near Slack's (file-viewer design, 3.4).
    static let viewerPanel: CGFloat = 380
    /// The least width of the file beside that panel: the image's bar, the widest, needs 379 (measured, 2026-11-30, with the panel's toggle in it), on the card's width.
    static let viewerFileLeast: CGFloat = 400
    /// The channel's header across the conversation and the panel (`PardnerMetrics.channelHeaderHeight`).
    static let headerHeight = PardnerMetrics.channelHeaderHeight
    /// The window's least height.
    static let leastHeight: CGFloat = 560
    /// The system's thin divider.
    static let divider: CGFloat = 1

    /// The window's least width: every column at its least, and a divider between two columns.
    static func leastWidth(panelOpen: Bool) -> CGFloat {
        sidebarLeast + divider + conversationLeast + (panelOpen ? divider + panelLeast : 0)
    }

    /// Whether a card `width` wide holds the viewer's thread panel beside the file; narrower, the file takes the whole width. The width is the card's, not the window's.
    static func viewerHoldsPanel(width: CGFloat) -> Bool { width >= viewerFileLeast + divider + viewerPanel }

    /// Where the panel's divider sits so that the panel is `panelDefault` wide in a split of `width`, but never left of where the conversation
    /// keeps its least width beside a sidebar `sidebarWidth` wide: a split too narrow for both keeps the sidebar and gives the panel less.
    static func panelDividerPosition(width: CGFloat, thickness: CGFloat, sidebarWidth: CGFloat) -> CGFloat {
        max(width - panelDefault - thickness, sidebarWidth + thickness + conversationLeast)
    }
}

/// The two first-launch moments, each done once, and the one-time move of a panel kept at the old default. The flags are ours:
/// AppKit's own autosave key is not documented.
struct FirstLaunch {
    static let sidebarKey = "columns.sidebarWidthSet", panelKey = "columns.panelWidthSet", panelMoveKey = "columns.panelMovedTo560"
    let defaults: UserDefaults

    var sidebarPending: Bool { !defaults.bool(forKey: Self.sidebarKey) }
    var panelPending: Bool { !defaults.bool(forKey: Self.panelKey) }
    var panelMovePending: Bool { !defaults.bool(forKey: Self.panelMoveKey) }
    func sidebarDone() { defaults.set(true, forKey: Self.sidebarKey) }
    func panelDone() { defaults.set(true, forKey: Self.panelKey) }
    func panelMoveDone() { defaults.set(true, forKey: Self.panelMoveKey) }
}

/// A vertical split view whose dividers go back to their default width on a double click.
final class ColumnSplitView: NSSplitView {
    /// The divider's hit area, measured: two points either side of it.
    static let hitSlop: CGFloat = 2

    /// Sets divider `index` to its default width: the sidebar's, or the panel's.
    func resetDivider(_ index: Int) {
        setPosition(index == 0 ? Columns.sidebarDefault : Columns.panelDividerPosition(width: bounds.width, thickness: dividerThickness, sidebarWidth: arrangedSubviews[0].frame.width), ofDividerAt: index)
    }

    /// The channel's header, hosted beside the split (`WindowColumnsController`) and so absent from the split's own accessibility children.
    weak var headerView: NSView?

    /// The split's elements with the header read between the sidebar's divider and the conversation, where it stood when it was the first
    /// element of the conversation pane. The elements are the system's: the panes' views and the dividers (the splitters VoiceOver moves).
    override func accessibilityChildren() -> [Any]? {
        guard var children = super.accessibilityChildren(), let headerView, !headerView.isHidden, arrangedSubviews.count > 1 else { return super.accessibilityChildren() }
        let conversation = arrangedSubviews[1]
        let index = children.firstIndex { ($0 as? NSView)?.isDescendant(of: conversation) == true } ?? children.count
        children.insert(headerView, at: index)
        return children
    }

    /// Told which divider a mouse-down landed on: the person has taken it over, so its first-launch width is never set again.
    var tookOver: ((Int) -> Void)?

    /// Where divider `index` takes a click, and shows the resize cursor: the divider and `hitSlop` points either side of it. Nil while the pane after it is hidden (a closed panel).
    private func hitRect(ofDividerAt index: Int) -> NSRect? {
        guard !arrangedSubviews[index + 1].isHidden else { return nil }
        return NSRect(x: arrangedSubviews[index].frame.maxX, y: 0, width: dividerThickness, height: bounds.height).insetBy(dx: -Self.hitSlop, dy: 0)
    }

    /// The resize cursor over a divider as soon as the pointer is on it (#173), from tracking areas with the `cursorUpdate` option, the API `NSView.h` gives for
    /// what cursor rects did (soft deprecated: the system sets those in its own pass over the window, which a SwiftUI-hosted split does not wait for).
    private var cursorAreas: [NSTrackingArea] = []

    /// Puts one area on each divider that takes a click, in the same rectangle. Called when the system asks for the areas again and when a divider moved
    /// (`ColumnsController.splitViewDidResizeSubviews`), since a divider that moves leaves the split's own frame as it was.
    func placeCursorAreas() {
        let rects = (0..<max(arrangedSubviews.count - 1, 0)).compactMap(hitRect(ofDividerAt:))
        guard rects != cursorAreas.map(\.rect) else { return }
        cursorAreas.forEach(removeTrackingArea)
        // `activeAlways` is not supported with `cursorUpdate`; the key window, as in the app's other cursor areas (`MessageText.swift`).
        cursorAreas = rects.map { NSTrackingArea(rect: $0, options: [.cursorUpdate, .activeInKeyWindow], owner: self, userInfo: nil) }
        cursorAreas.forEach(addTrackingArea)
    }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        placeCursorAreas()
    }

    override func cursorUpdate(with event: NSEvent) {
        let point = convert(event.locationInWindow, from: nil)
        if cursorAreas.contains(where: { $0.rect.contains(point) }) { NSCursor.resizeLeftRight.set() } else { super.cursorUpdate(with: event) }
    }

    override func mouseDown(with event: NSEvent) {
        let point = convert(event.locationInWindow, from: nil)
        for index in 0..<(arrangedSubviews.count - 1) {
            guard hitRect(ofDividerAt: index)?.contains(point) == true else { continue }
            tookOver?(index)
            if event.clickCount == 2 {
                resetDivider(index)
                return
            }
            break
        }
        super.mouseDown(with: event)
    }
}

final class ColumnsController: NSSplitViewController {
    private let hosts = (0..<3).map { _ in NSHostingController(rootView: AnyView(EmptyView())) }
    private let firstLaunch: FirstLaunch
    private let autosaveName: String
    private var panelOpen = false
    private var applying = false
    private var panel: NSSplitViewItem { splitViewItems[2] }

    /// A controller whose first-launch flags live in `defaults`; `autosaveName` is the window's (`ColumnsStore` names it), and tests pass their own.
    init(defaults: UserDefaults, autosaveName: String) {
        firstLaunch = FirstLaunch(defaults: defaults)
        self.autosaveName = autosaveName
        super.init(nibName: nil, bundle: nil)
        let split = ColumnSplitView()
        let first = firstLaunch
        split.tookOver = { index in if index == 0 { first.sidebarDone() } else { first.panelDone(); first.panelMoveDone() } }
        splitView = split
        splitView.isVertical = true // the subclass starts as a horizontal stack otherwise
        splitView.dividerStyle = .thin
    }

    required init?(coder: NSCoder) { fatalError("not decoded") }

    override func viewDidLoad() {
        // Before any item is added: set after them, a panel collapsed at quit came back at the wrong width (measured, macOS 27).
        splitView.autosaveName = autosaveName
        let sidebar = NSSplitViewItem(viewController: hosts[0])
        sidebar.minimumThickness = Columns.sidebarLeast
        sidebar.maximumThickness = Columns.sidebarMost
        sidebar.canCollapse = false
        sidebar.holdingPriority = NSLayoutConstraint.Priority(260)
        let conversation = NSSplitViewItem(viewController: hosts[1])
        conversation.minimumThickness = Columns.conversationLeast
        conversation.holdingPriority = NSLayoutConstraint.Priority(249) // the lowest: it gives way first
        let panel = NSSplitViewItem(viewController: hosts[2])
        panel.minimumThickness = Columns.panelLeast
        panel.canCollapse = false // the person cannot collapse it; the code does, when the window's side panel is nil
        panel.holdingPriority = NSLayoutConstraint.Priority(260)
        for item in [sidebar, conversation, panel] { addSplitViewItem(item) }
        super.viewDidLoad()
    }

    /// The panel's most width is the room the split has: all of it but the sidebar as it stands, the conversation's least and the
    /// dividers. A most width is what stops a drag and bounds a width that comes back (a thread opened again, a new launch), so the
    /// panel never takes width from the sidebar.
    private func boundPanel() {
        guard splitView.bounds.width > 0, splitView.arrangedSubviews.count == 3 else { return }
        let room = splitView.bounds.width - splitView.arrangedSubviews[0].frame.width - Columns.conversationLeast - 2 * splitView.dividerThickness
        let most = max(Columns.panelLeast, room.rounded(.down))
        if abs(panel.maximumThickness - most) >= 1 { panel.maximumThickness = most }
    }

    /// A divider that moved changes the room: the sidebar's own drag does not lay the controller's view out again.
    override func splitViewDidResizeSubviews(_ notification: Notification) {
        super.splitViewDidResizeSubviews(notification)
        boundPanel()
        (splitView as? ColumnSplitView)?.placeCursorAreas()
    }

    override func viewDidLayout() {
        super.viewDidLayout()
        boundPanel()
        // An autosave restored after the first update can open a panel no thread asked for.
        if !panelOpen, !panel.isCollapsed { panel.isCollapsed = true }
        applyFirstLaunch()
    }

    /// Hands the panes their views and opens or closes the panel. Writes no model state: a write here loops.
    func update(sidebar: AnyView, conversation: AnyView, panel content: AnyView, panelOpen: Bool) {
        loadViewIfNeeded() // SwiftUI may update before the view is loaded
        self.panelOpen = panelOpen
        hosts[0].rootView = sidebar
        hosts[1].rootView = conversation
        hosts[2].rootView = content
        if panel.isCollapsed == panelOpen {
            boundPanel() // before the panel comes back at the width it had
            panel.isCollapsed = !panelOpen
            applyFirstLaunch()
        }
    }

    /// With nothing saved the items start at their least: the sidebar gets its default width when the split first has a width, the panel
    /// when it first opens. A flag is set only once the frame holds the width, so a call the split ignored is made again; the renderer calls
    /// this after its layout. A third moment, once per install: a panel kept at the old default width (380) opens at the new one
    /// (`panelMovePending`, its own flag), a narrower or wider kept width waiting or staying as it is.
    func applyFirstLaunch() {
        // A split with no height is the early pass at the least size, before the window gives it its own.
        guard splitView.bounds.width > 0, splitView.bounds.height > 0, !applying else { return }
        applying = true
        defer { applying = false } // setPosition lays out, which comes back here
        if firstLaunch.sidebarPending {
            splitView.setPosition(Columns.sidebarDefault, ofDividerAt: 0)
            splitView.layoutSubtreeIfNeeded()
            if abs(splitView.arrangedSubviews[0].frame.width - Columns.sidebarDefault) < 1 { firstLaunch.sidebarDone() }
        }
        if !panel.isCollapsed, firstLaunch.panelPending {
            let position = Columns.panelDividerPosition(width: splitView.bounds.width, thickness: splitView.dividerThickness, sidebarWidth: splitView.arrangedSubviews[0].frame.width)
            splitView.setPosition(position, ofDividerAt: 1)
            splitView.layoutSubtreeIfNeeded()
            if abs(splitView.arrangedSubviews[1].frame.maxX - position) < 1 {
                firstLaunch.panelDone()
                firstLaunch.panelMoveDone() // a new install has nothing to move
            }
        } else if !panel.isCollapsed, firstLaunch.panelMovePending {
            // An install that kept the old default (the autosave brings it back, even to a person who never dragged the divider) opens at the
            // new one, once; a width the person chose stays. Judged on the restored width: a frame not yet laid out, or a panel narrower than
            // the old default (a narrow window clamps it), waits for a later call.
            splitView.layoutSubtreeIfNeeded()
            let kept = splitView.arrangedSubviews[2].frame.width
            if abs(kept - Columns.panelOldDefault) < 1 {
                let position = Columns.panelDividerPosition(width: splitView.bounds.width, thickness: splitView.dividerThickness, sidebarWidth: splitView.arrangedSubviews[0].frame.width)
                splitView.setPosition(position, ofDividerAt: 1)
                splitView.layoutSubtreeIfNeeded()
                if abs(splitView.arrangedSubviews[1].frame.maxX - position) < 1 { firstLaunch.panelMoveDone() }
            } else if kept > Columns.panelOldDefault {
                firstLaunch.panelMoveDone()
            }
        }
    }
}

/// The split with the channel's header over its conversation and panel (one-header design, 2). The header is a second child, added after the
/// split so that it draws above it; Auto Layout pins its leading edge to the sidebar's trailing edge plus the divider, so a sidebar drag
/// moves it live. The split and its three items are `ColumnsController`'s, unchanged.
final class WindowColumnsController: NSViewController {
    let columns: ColumnsController
    private let header = NSHostingController(rootView: AnyView(EmptyView()))

    init(defaults: UserDefaults, autosaveName: String) {
        columns = ColumnsController(defaults: defaults, autosaveName: autosaveName)
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError("not decoded") }

    override func loadView() { view = NSView() }

    override func viewDidLoad() {
        super.viewDidLoad()
        columns.loadViewIfNeeded() // its items, and so the sidebar's view, exist from here
        header.sizingOptions = [] // the constraints below size it; its content's own size would fight them
        // The header stands at the window's top edge, so its host would take the title bar's 32 point inset as its safe area, and the pane's `ignoresSafeArea` would then make
        // the content 32 points taller than the host and centre it: the header's background ended 16 points under the header and covered the panel's top and the divider.
        header.safeAreaRegions = []
        for child in [columns, header] {
            addChild(child)
            view.addSubview(child.view)
            child.view.translatesAutoresizingMaskIntoConstraints = false
        }
        let split = columns.splitView, sidebar = split.arrangedSubviews[0]
        // The header is the last subview so that it draws above the split; VoiceOver is told to read it inside the split instead, after the sidebar.
        (split as? ColumnSplitView)?.headerView = header.view
        header.view.setAccessibilityParent(split)
        view.setAccessibilityChildren([split])
        NSLayoutConstraint.activate([
            split.topAnchor.constraint(equalTo: view.topAnchor), split.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            split.leadingAnchor.constraint(equalTo: view.leadingAnchor), split.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            header.view.topAnchor.constraint(equalTo: view.topAnchor), header.view.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            header.view.heightAnchor.constraint(equalToConstant: Columns.headerHeight),
            header.view.leadingAnchor.constraint(equalTo: sidebar.trailingAnchor, constant: split.dividerThickness),
        ])
    }

    /// Hands the panes and the header their views; the header is hidden while `showsHeader` is false (no channel).
    func update(sidebar: AnyView, conversation: AnyView, panel: AnyView, header content: AnyView, showsHeader: Bool, panelOpen: Bool) {
        loadViewIfNeeded()
        header.rootView = content
        header.view.isHidden = !showsHeader
        columns.update(sidebar: sidebar, conversation: conversation, panel: panel, panelOpen: panelOpen)
    }
}

/// Where the main window's columns keep their first-launch flags and their autosaved widths; the app passes nothing, and a test passes its own.
struct ColumnsStore {
    var defaults: UserDefaults = .standard
    var autosaveName = "MainWindow.columns"
}

extension EnvironmentValues {
    @Entry var columnsStore: ColumnsStore = ColumnsStore()
}

/// The three columns of the main window under the channel's header; the panel is shown while `panelOpen` (a thread's or the Files panel), the header while `showsHeader`.
struct PaneSplit: NSViewControllerRepresentable {
    let panelOpen: Bool
    let sidebar: AnyView
    let conversation: AnyView
    let panel: AnyView
    let header: AnyView
    let showsHeader: Bool

    func makeNSViewController(context: Context) -> WindowColumnsController {
        WindowColumnsController(defaults: context.environment.columnsStore.defaults, autosaveName: context.environment.columnsStore.autosaveName)
    }

    /// The split takes the size it is offered, never below the window's least. Without this SwiftUI reads its fitting size (the columns'
    /// widths now) as the window's, and a drag of the panel's divider shrank the window instead of growing the panel (measured, #98). The
    /// clamp keeps SwiftUI's smallest-size probe (it proposes 0) at the real least size, which bounds the window.
    func sizeThatFits(_ proposal: ProposedViewSize, nsViewController: WindowColumnsController, context: Context) -> CGSize? {
        CGSize(width: max(proposal.width ?? 0, Columns.leastWidth(panelOpen: panelOpen)), height: max(proposal.height ?? 0, Columns.leastHeight))
    }

    func updateNSViewController(_ controller: WindowColumnsController, context: Context) {
        controller.update(sidebar: sidebar, conversation: conversation, panel: panel, header: header, showsHeader: showsHeader, panelOpen: panelOpen)
    }
}
