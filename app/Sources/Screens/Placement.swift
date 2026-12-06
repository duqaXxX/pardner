// Where the app's windows open (windows on the main window's screen design, 3): every window is born on the screen the main window is on, and a
// kept window (a closed `Window` scene's NSWindow stays hidden and reopens at its last frame) is moved there just before it is shown again.
// The rules are pure on rectangles; two functions read AppKit.
import AppKit

public enum MainScreen {
    /// A screen's frames, in AppKit's coordinates (the primary display's bottom left is the origin, y grows up).
    public struct Display: Equatable, Sendable {
        public var frame: CGRect
        public var visibleFrame: CGRect

        public init(frame: CGRect, visibleFrame: CGRect) { (self.frame, self.visibleFrame) = (frame, visibleFrame) }
    }

    /// What a scene does with the rect it opens on: centred at its size, or 40 points under the top (the New issue form, which grows downward).
    public enum Rule: Sendable { case centered, top }

    /// A kept window that was moved, with the frames it had and has now (AppKit's coordinates).
    public struct Moved: Equatable, Sendable {
        public var id: String
        public var from: CGRect
        public var to: CGRect
    }

    /// The room a titled window's bar takes above its content, as AppKit frames it (the measured 32 points under `.hiddenTitleBar` as well).
    @MainActor public static var titleBar: CGFloat { TitleBarAtTheFoot.titleBar }

    /// The gap under the top of the visible area that the `top` rule leaves.
    static let topMargin: CGFloat = 40

    /// A visible frame in the coordinates of `defaultWindowPlacement`: the top left of the primary display's frame is the origin and y grows down
    /// (measured 2026-12-06 on three displays, one of them at negative x and y).
    public static func placementRect(_ visible: CGRect, primary: CGRect) -> CGRect {
        CGRect(x: visible.minX, y: primary.maxY - visible.maxY, width: visible.width, height: visible.height)
    }

    /// The rect a new window opens in, in placement coordinates: the main window's screen when there is one (the main window is visible), else
    /// `fallback`, the default display's visible rect, which the placement context gives in the same coordinates.
    public static func visibleRect(main: Display?, primary: CGRect, fallback: CGRect) -> CGRect {
        guard let main else { return fallback }
        return placementRect(main.visibleFrame, primary: primary)
    }

    /// The frame (placement coordinates, y down) a window of `size` takes in `rect` under `rule`, the size cut to the rect: the top rule's height
    /// also leaves its margin, so the window ends inside the visible area.
    public static func frame(_ rule: Rule, size: CGSize, in rect: CGRect) -> CGRect {
        switch rule {
        case .centered:
            let fit = CGSize(width: min(size.width, rect.width), height: min(size.height, rect.height))
            return CGRect(x: max(rect.minX, rect.midX - fit.width / 2), y: max(rect.minY, rect.midY - fit.height / 2), width: fit.width, height: fit.height)
        case .top:
            let fit = CGSize(width: min(size.width, rect.width), height: min(size.height, rect.height - topMargin))
            return CGRect(x: max(rect.minX, rect.midX - fit.width / 2), y: rect.minY + topMargin, width: fit.width, height: fit.height)
        }
    }

    /// What share of the main window's width and height the composer's window takes (the owner's choice of 2026-12-06, to be tried by hand and changed if it does not suit).
    public static let composerShare: CGFloat = 0.6

    /// The frame (placement coordinates) of a window `share` of `main`'s width and height, centred over it, cut to `rect` and slid back inside it when `main` is
    /// partly off it; with no `main`, `share` of `rect`, centred in it.
    public static func centred(share: CGFloat, over main: CGRect?, in rect: CGRect) -> CGRect {
        let base = main ?? rect
        let size = CGSize(width: min(base.width * share, rect.width), height: min(base.height * share, rect.height))
        return CGRect(x: min(max(rect.minX, base.midX - size.width / 2), rect.maxX - size.width),
                      y: min(max(rect.minY, base.midY - size.height / 2), rect.maxY - size.height), width: size.width, height: size.height)
    }

    /// The frame the composer's window opens in, as `defaultWindowPlacement` takes it: centred over the main window on its screen's visible rect, or, with no
    /// visible main window, over `fallback` (the default display's visible rect). Asked at every opening, so it follows the main window as it is then.
    @MainActor
    public static func composerFrame(over mainWindow: NSWindow?, fallback: CGRect) -> CGRect {
        guard let mainWindow, let target = target(of: mainWindow) else { return centred(share: composerShare, over: nil, in: fallback) }
        let rect = visibleRect(main: target.display, primary: target.primary, fallback: fallback)
        return centred(share: composerShare, over: placementRect(mainWindow.frame, primary: target.primary), in: rect)
    }

    /// How a scene's frame relates to the size its placement returns.
    public enum Bar: Sendable {
        /// The size is the frame itself (the reply and file windows: the content is the whole frame, bar included).
        case frame
        /// The frame is the size plus the title bar (a root of a fixed size: the hidden-title-bar scenes).
        case aboveSize
        /// The frame is the size, and the content area is the size less the bar (a flexible root: the table window).
        case inSize
    }

    /// The position and the size `defaultWindowPlacement` returns for a window whose content is `content` big: its frame is the content plus
    /// `titleBar` high (0 for a window whose frame is the placement size), cut to `rect`, so the frame and not only the content ends inside it.
    /// With `barInSize` the size returned is that frame, for a flexible root whose content area is the size less the bar; else it is the content.
    public static func placement(_ rule: Rule, content: CGSize, titleBar: CGFloat, barInSize: Bool = false, in rect: CGRect) -> (position: CGPoint, size: CGSize) {
        let placed = frame(rule, size: CGSize(width: content.width, height: content.height + titleBar), in: rect)
        return (placed.origin, CGSize(width: placed.width, height: barInSize ? placed.height : placed.height - titleBar))
    }

    /// The frame size a scene's window takes from the size its placement returned: the size plus the bar for `aboveSize`, the size itself otherwise.
    public static func frameSize(_ placed: CGSize, bar: Bar, titleBar: CGFloat) -> CGSize {
        CGSize(width: placed.width, height: placed.height + (bar == .aboveSize ? titleBar : 0))
    }

    /// The main window's screen and the primary display's frame, or nil when the main window is not on screen (closed or minimized): its
    /// `screen` is where most of it is.
    @MainActor
    public static func target(of mainWindow: NSWindow?) -> (display: Display, primary: CGRect)? {
        guard let mainWindow, mainWindow.isVisible, let screen = mainWindow.screen, let primary = NSScreen.screens.first?.frame else { return nil }
        return (Display(frame: screen.frame, visibleFrame: screen.visibleFrame), primary)
    }

    /// Moves the window with scene id `id` to the main window's screen, under `rule`, when it exists, is hidden and sits on another screen. A visible
    /// window stays where the owner has it. Nil when nothing moved. The rule is sized from `placedSize`, the frame size the scene's placement last gave
    /// (a hidden `.contentSize` window keeps a collapsed frame, 0 wide for the New issue form, measured 2026-12-06, and reopens at its content's size), and
    /// from the window's own frame when none was recorded.
    @MainActor
    public static func moveKept(id: String, in windows: [NSWindow], to main: Display?, primary: CGRect, rule: Rule, placedSize: CGSize?) -> Moved? {
        guard let main, let window = windows.first(where: { $0.identifier?.rawValue == id }), !window.isVisible else { return nil }
        let from = window.frame
        guard !main.frame.contains(CGPoint(x: from.midX, y: from.midY)) else { return nil }
        let placed = frame(rule, size: placedSize ?? from.size, in: placementRect(main.visibleFrame, primary: primary))
        let to = CGRect(x: placed.minX, y: primary.maxY - placed.maxY, width: placed.width, height: placed.height)
        window.setFrame(to, display: false)
        return Moved(id: id, from: from, to: to)
    }
}
