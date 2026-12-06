// The viewer a file opens in (file-viewer design, 3.4; file-content design, 3.7): who sent it and when, what the bot answered or the fetch is doing, and the file
// as an image, Markdown, monospace text, Quick Look's preview or its name, type and size, with Save. Over the main window, or in a real window closed by its
// controls, never a sheet (app windows design).
import AppKit
import Conversation
import DesignSystem
import SwiftUI
import UniformTypeIdentifiers

/// Where a thread's rows open files from: the thread the click belongs to.
struct FilePlace {
    let channel: Data
    let thread: String
}

public struct FileWindow: View {
    let content: FileWindowContent?
    let opener: FileOpener
    @Environment(\.dismiss) private var dismiss
    /// Whether this window took a token of its content's session, which it gives back when it goes (design 3.4).
    @State private var holds = false

    /// The window of `content` over the opener that holds its session; nil, or a content with none, closes itself.
    public init(content: FileWindowContent?, opener: FileOpener) { (self.content, self.opener) = (content, opener) }

    public var body: some View {
        if let content, opener.hasSession(content) {
            FileViewer(content: content, opener: opener)
                .background(Button("", action: { dismiss() }).keyboardShortcut(.cancelAction).opacity(0).frame(width: 0, height: 0).accessibilityHidden(true))
                .navigationTitle(Self.title(content))
                .windowMinimizeBehavior(.disabled)
                .onAppear { if opener.windowAppeared(content) { holds = true } else { dismiss() } }
                .onDisappear { if holds { opener.windowGone(content) } }
        } else {
            // A restored or stray window is not left empty (as `ReplyWindow`).
            Color.clear.onAppear { dismiss() }
        }
    }

    static func title(_ content: FileWindowContent) -> String {
        switch content.source {
        case .path(let path): CodeMarks.shown(path.split(separator: "/").last.map(String.init) ?? path)
        case .sent(_, let name, _, _, _): CodeMarks.shown(name)
        }
    }

    /// The line under the sender's name: when and where a sent file came and its name and type, or a path's own; a name or a path is a bot's text, drawn as code (#298).
    /// The path is drawn in monospace by the caller.
    static func headerLine(_ source: FileWindowContent.Source, channel: String) -> String {
        switch source {
        case .sent(_, let name, _, let type, let at): "\(Naming.time(at)) in \(channel) \u{00B7} \(CodeMarks.shown(name)) \u{00B7} \(FileKind.shownWords(name: name, type: type))"
        case .path(let path): CodeMarks.shown(path)
        }
    }

    fileprivate static func status(_ words: String) -> some View {
        Text(verbatim: words).font(PardnerFont.ui(size: 14, weight: .regular)).foregroundStyle(PardnerColor.muted)
            .frame(maxWidth: .infinity, maxHeight: .infinity).padding(PardnerMetrics.gap * 2)
    }
}

/// The viewer over the main window while the opener shows a file (design 3.4), keyed by the file: a change of file is one disappear and one appear.
struct FileOverlayHost: View {
    /// Whether the viewer's thread panel is drawn beside the file.
    var panel = false
    /// Whether the panel is hidden, where the bar draws the toggle that sets it; nil where there is no panel to show.
    var panelHidden: Binding<Bool>?
    @Environment(FileOpener.self) private var opener: FileOpener?

    var body: some View {
        if let opener, let shown = opener.shown { FileOverlay(content: shown, opener: opener, panel: panel, panelHidden: panelHidden).id(shown) }
    }
}

/// The viewer with its keys: the left and right arrows move through the thread's files, `Esc` closes. `onKeyPress` runs before the responder chain, so `Esc`
/// does not reach an `onExitCommand` of the window's panes; this one's answers it when focus is in a view that passes it on (a text view). The `Esc` of the viewer's
/// own thread panel (its composer's text field) reaches the responder chain and closes the viewer through the `onExitCommand` of `MainWindow.viewer`.
struct FileOverlay: View {
    let content: FileWindowContent
    let opener: FileOpener
    var panel = false
    var panelHidden: Binding<Bool>?
    @FocusState private var focused: Bool

    var body: some View {
        FileViewer(content: content, opener: opener, overlay: true, panel: panel, panelHidden: panelHidden)
            .focusable().focused($focused).focusEffectDisabled()
            .onKeyPress(.escape) { opener.hide(); return .handled }
            .onKeyPress(.leftArrow) { opener.move(-1); return .handled }
            .onKeyPress(.rightArrow) { opener.move(1); return .handled }
            .onExitCommand { opener.hide() }
            .onAppear { focused = true; opener.overlayAppeared(content) }
            .onDisappear { opener.overlayGone(content) }
            // The panel going (the bar's toggle, the card too narrow) takes a focused composer with it: the file takes the keys back.
            .onChange(of: panel) { if !panel { focused = true } }
    }
}

/// The viewer (design 3.4): the header, the file on its ground, and the bar. Over the main window (`overlay`) an image or a Quick Look file stands on a darker ground (`ground`) and the arrows,
/// Open in a window and the header's close button (where the thread's `panel` is not drawn: the panel's own closes the viewer) are drawn, and the bar's
/// toggle of the panel where `panelHidden` is given.
struct FileViewer: View {
    let content: FileWindowContent
    let opener: FileOpener
    var overlay = false
    var panel = false
    var panelHidden: Binding<Bool>?
    /// The image view's magnification, which the bar's slider and the view's own pinch both write.
    @State private var zoom: CGFloat = 1
    @Environment(\.openWindow) private var openWindow

    var body: some View {
        let state = opener.state(of: content)
        VStack(alignment: .leading, spacing: 0) {
            header(state)
            Divider()
            ZStack {
                switch state {
                case .waiting(let bot): FileWindow.status("Waiting for \(bot)\u{2026}")
                case .opening(let name): FileWindow.status("Opening \(name)\u{2026}")
                case .message(let sentence): FileWindow.status(sentence)
                case .unreadable: FileWindow.status(FileWords.unreadable)
                case .file(let shown): FileBody(shown: shown, zoom: $zoom)
                }
                if overlay { arrows }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(ground(state))
            Divider()
            bar(state)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(PardnerColor.bg)
        .task(id: opener.wanted(content)) { await opener.fetchWanted(content) }
        .task(id: opener.closed(content)) { opener.settleClosed(content) }
    }

    /// What the file stands on. Over the main window a picture (an image, a Quick Look file: a PDF is one) stands on the darker `viewerGround`, to stand out from the columns around it; text,
    /// Markdown, the name card and the sentences of the viewer's states stand on the app's own `bg`, as in the file's window: a near black behind a log reads as nothing.
    private func ground(_ state: FileState) -> Color {
        guard overlay, case .file(let shown) = state else { return PardnerColor.bg }
        switch shown.content {
        case .image, .quickLook: return PardnerColor.viewerGround
        case .markdown, .text, .other: return PardnerColor.bg
        }
    }

    /// The sender's avatar and name, then when and where (a path: the path, and when it was read).
    private func header(_ state: FileState) -> some View {
        let sender = opener.sender(of: content)
        return HStack(spacing: PardnerMetrics.gap) {
            Avatar(name: sender.name, isBot: sender.isBot, icon: sender.icon, size: 32)
            VStack(alignment: .leading, spacing: 2) {
                Text(verbatim: sender.name).font(PardnerFont.ui(size: 14, weight: .semibold))
                switch content.source {
                case .sent(_, _, _, _, let at):
                    Text(verbatim: FileWindow.headerLine(content.source, channel: sender.channel)).font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted).help(Naming.dateTime(at))
                case .path:
                    Text(verbatim: FileWindow.headerLine(content.source, channel: sender.channel)).font(PardnerFont.mono(size: 12, weight: .regular)).textSelection(.enabled)
                    if case .file(let shown) = state {
                        Text(verbatim: "\(ByteCountFormatter.string(fromByteCount: Int64(shown.size), countStyle: .file)) \u{00B7} Read at \(Naming.time(shown.readAt))").font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted)
                        if let changed = shown.changed {
                            Text(verbatim: "Changed after this call (modified \(Naming.time(changed)))").font(PardnerFont.ui(size: 12, weight: .medium)).foregroundStyle(PardnerColor.agentText)
                        }
                    }
                }
            }
            Spacer(minLength: 0)
        }
        .padding(.leading, PardnerMetrics.gap * 1.5).padding(.trailing, closeBesideHeader ? CardClose.room : PardnerMetrics.gap * 1.5).padding(.vertical, PardnerMetrics.gap)
        .frame(minHeight: PardnerMetrics.headerHeight).movesWindow()
        .overlay(alignment: .topTrailing) {
            // Where the panel's own close button would be (its title row, its trailing inset), so that it stays put as the panel comes and goes.
            if closeBesideHeader { CardClose(label: "Close the viewer") { opener.hide() } }
        }
    }

    /// Over the main window and with no panel, the header draws the close button the panel would.
    private var closeBesideHeader: Bool { overlay && !panel }

    /// Previous and next at the centre's edges; none where the file has no neighbour, and none for a path.
    private var arrows: some View {
        ViewerArrows(noun: "file", previous: opener.neighbour(of: content, step: -1) != nil ? { opener.move(-1) } : nil,
                     next: opener.neighbour(of: content, step: 1) != nil ? { opener.move(1) } : nil)
    }

    /// The zoom (the image view only), Save, and over the main window the panel's toggle and Open in a window.
    private func bar(_ state: FileState) -> some View {
        HStack(spacing: PardnerMetrics.gap) {
            if case .file(let shown) = state {
                if case .image = shown.content {
                    Button { zoom = max(0.1, zoom / 1.25) } label: { Image(systemName: "minus") }.buttonStyle(.clickable).help("Zoom out").accessibilityLabel("Zoom out")
                    Slider(value: $zoom, in: 0.1...8).frame(maxWidth: 160).accessibilityLabel("Zoom")
                    Button { zoom = min(8, zoom * 1.25) } label: { Image(systemName: "plus") }.buttonStyle(.clickable).help("Zoom in").accessibilityLabel("Zoom in")
                }
                if let bytes = opener.bytes(of: content) { Button("Save\u{2026}") { FileSave.present(name: shown.name, data: bytes) }.keyboardShortcut("s").fixedSize().clickable() }
            }
            Spacer(minLength: 0)
            if overlay {
                if let panelHidden {
                    let label = panelHidden.wrappedValue ? "Show thread" : "Hide thread"
                    Button { panelHidden.wrappedValue.toggle() } label: { Image(systemName: "sidebar.right") }.buttonStyle(.clickable).help(label).accessibilityLabel(label)
                }
                Button("Open in a window") { opener.openInWindow(content) { openWindow(id: WindowID.file, value: content) } }.fixedSize().clickable()
            }
        }
        .padding(.horizontal, PardnerMetrics.gap * 1.5).frame(height: Self.barHeight)
    }

    /// The bar's height, the issue card's too: the 40 points of the channel's subheader the viewer was designed on, which #220 removed; #220's thread data row (28) and tab row
    /// (34) leave no room for the slider and the buttons.
    static let barHeight: CGFloat = 40
}

/// The X at the top right of a card over the main window, the one way to close it (with `Esc`; a real window closes with its traffic lights): 30 points square, 12 from the
/// trailing edge, level with the thread panel's own close button (`ThreadPanel`), so that it stays put as the panel comes and goes.
struct CardClose: View {
    let label: String
    let action: () -> Void

    static let size: CGFloat = 30, inset: CGFloat = 12
    /// What a header keeps free at its trailing edge for the X.
    static let room = size + inset

    var body: some View {
        Button(action: action) { Image(systemName: "xmark").font(.system(size: 13, weight: .semibold)).frame(width: Self.size, height: Self.size).contentShape(Rectangle()) }
            .buttonStyle(.clickable).foregroundStyle(PardnerColor.muted).help(label).accessibilityLabel(label)
            .frame(height: PardnerMetrics.threadTitleRow).padding(.trailing, Self.inset)
    }
}

/// A file's type in words (file-viewer design, 3.6; #169).
enum FileKind {
    /// What the system calls the type: of the name's extension when the bot sent `application/octet-stream` (it holds no table of types), else of the type sent;
    /// with neither known, the type as sent.
    static func words(name: String, type: String) -> String {
        let known = type == "application/octet-stream" ? UTType(filenameExtension: (name as NSString).pathExtension) : UTType(mimeType: type)
        return known?.localizedDescription ?? type
    }

    /// `words` as drawn: the type as sent is a bot's text, written by the prose rule (#298).
    static func shownWords(name: String, type: String) -> String { CodeMarks.shownInProse(words(name: name, type: type)) }

    /// The system's icon for the type of the name's extension, whoever sent the file and with no bytes read (file-viewer V4 design, 4.1); `.data` for a type it does not know.
    @MainActor static func icon(for name: String) -> NSImage {
        NSWorkspace.shared.icon(for: UTType(filenameExtension: (name as NSString).pathExtension) ?? .data)
    }
}

/// A file's type icon, `size` points square.
struct FileIcon: View {
    let name: String
    var size: CGFloat = 16

    var body: some View { Image(nsImage: FileKind.icon(for: name)).resizable().frame(width: size, height: size).accessibilityHidden(true) }
}

/// The file as its type is drawn.
private struct FileBody: View {
    let shown: FileShown
    @Binding var zoom: CGFloat

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            switch shown.content {
            case .image(let image): ImageFileView(image: image, magnification: $zoom)
            case .quickLook(let file): QuickLookFileView(file: file)
            case .markdown(let text):
                AppScrollView {
                    MarkdownView(text: text, copy: { Clipboard.copy(text) }).designLines()
                        .textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading).padding(PardnerMetrics.gap * 2)
                }
            case .text(let text): MonospaceTextView(text: text)
            case .other:
                VStack(alignment: .leading, spacing: 4) {
                    Text(verbatim: CodeMarks.shown(shown.name)).font(PardnerFont.ui(size: 14, weight: .semibold))
                    Text(verbatim: "\(FileKind.shownWords(name: shown.name, type: shown.type)) \u{00B7} \(ByteCountFormatter.string(fromByteCount: Int64(shown.size), countStyle: .file))")
                        .font(PardnerFont.ui(size: 13, weight: .regular)).foregroundStyle(PardnerColor.muted)
                }
                .padding(PardnerMetrics.gap * 2).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            }
        }
    }
}

/// Text in a monospace font in a scroll view that lays out lazily: 30 MB in one SwiftUI `Text` would block the main actor. Not editable, selectable.
struct MonospaceTextView: NSViewRepresentable {
    let text: String

    final class Coordinator { var shown = "" }

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeNSView(context: Context) -> AppNSScrollView {
        context.coordinator.shown = text
        return Self.scroll(text)
    }

    static func scroll(_ text: String) -> AppNSScrollView {
        let scroll = AppNSScrollView()
        // A text view in a scroll view as AppKit documents it ("Putting an NSTextView object in an NSScrollView"): it grows with its text and follows the view's width.
        let size = scroll.contentSize
        let view = NSTextView(frame: NSRect(origin: .zero, size: size))
        view.minSize = NSSize(width: 0, height: size.height)
        view.maxSize = NSSize(width: CGFloat.greatestFiniteMagnitude, height: CGFloat.greatestFiniteMagnitude)
        view.isVerticallyResizable = true
        view.isHorizontallyResizable = false
        view.autoresizingMask = [.width]
        view.textContainer?.containerSize = NSSize(width: size.width, height: CGFloat.greatestFiniteMagnitude)
        view.textContainer?.widthTracksTextView = true
        scroll.documentView = view
        view.isEditable = false
        view.isSelectable = true
        // `NSTextView(frame:)` is rich text with a ruler; `scrollableTextView()` is plain, and a copy of rich text carries the app's font and the resolved colour.
        view.isRichText = false
        view.usesRuler = false
        view.drawsBackground = false
        view.font = PardnerFont.monoCT(size: 12, weight: .regular) as NSFont
        view.textColor = NSColor(PardnerColor.text)
        view.textContainerInset = NSSize(width: PardnerMetrics.gap * 1.5, height: PardnerMetrics.gap)
        view.string = text
        scroll.drawsBackground = false
        return scroll
    }

    /// A view SwiftUI keeps for another file takes that file's text; the same text is left as it is (a redraw must not reset the scroll).
    func updateNSView(_ scroll: AppNSScrollView, context: Context) {
        guard context.coordinator.shown != text, let view = scroll.documentView as? NSTextView else { return }
        context.coordinator.shown = text
        view.string = text
    }
}

/// A file a bot sent into a thread (`/open` typed, `share_file`) or a person attached to a message: its name and size, and a click shows it in the viewer.
/// Every member reads it.
struct FileRow: View {
    let title: String
    let file: FileInfo?
    /// The message's sender and time, which the file window names.
    let bot: Data
    let at: Date
    let place: FilePlace?
    let opener: FileOpener?
    /// Whether a file named as an image is drawn as one (file-viewer design, 3.5); false where the image was tried and is no image.
    var asImage = true

    /// `title`, a file's name, as the card and the image's name line draw it: monospace text of a bot or a person, so as code (`CodeMarks.shown`, #298).
    static func shownTitle(_ title: String) -> String { CodeMarks.shown(title) }

    var body: some View {
        if asImage, let opener, let place, let file, Thumbnail.isImageName(file.name) {
            ImageFileRow(title: title, file: file, bot: bot, at: at, place: place, opener: opener)
        } else {
            icon
        }
    }

    @ViewBuilder private var icon: some View {
        let size = file.map { ByteCountFormatter.string(fromByteCount: Int64($0.size), countStyle: .file) }
        if let opener, let place, let file {
            Button {
                let content = ThumbnailRow.content(of: file, place: place, bot: bot, at: at)
                opener.open(content)
                opener.show(content)
            } label: { FileCard(title: title, size: size, file: file, bot: bot, place: place, opener: opener) }
            .buttonStyle(.clickable)
        } else {
            FileCard(title: title, size: size, file: file, bot: bot, place: place, opener: opener)
        }
    }
}

/// A file card: the name line with the file's type icon and, for a file the owner's own devices sent whose type has a preview (file-viewer V4 design, 3 and 4.3), the
/// preview above it, as wide as the card allows and at most `Thumbnail.maxHeight` high with its ratio kept, on a border. The icon stands while the bytes load.
private struct FileCard: View {
    /// What the preview waits on: the blob and whether the sender is a device of the account now, which the list (empty until it arrives) can change.
    private struct Wanted: Hashable {
        let blob: Data?
        let eligible: Bool
    }

    let title: String
    let size: String?
    let file: FileInfo?
    let bot: Data
    let place: FilePlace?
    let opener: FileOpener?
    @Environment(\.displayScale) private var scale
    @State private var preview: Thumbnail?

    private var kind: PreviewKind? { file.flatMap { PreviewKind(name: $0.name) } }

    private var eligible: Bool { kind != nil && (file?.size ?? .max) <= Thumbnail.mostBytes && opener?.isOwnDevice(bot) == true }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            if let preview {
                // A preview is drawn at the size it was made for, and any bytes behind a preview's name (an image ImageIO read first) at their pixels over the display's scale:
                // the height is bounded either way, with the ratio kept.
                let natural = preview.points ?? CGSize(width: CGFloat(preview.image.width) / scale, height: CGFloat(preview.image.height) / scale)
                let height = min(natural.height, Thumbnail.maxHeight)
                Image(decorative: preview.image, scale: scale).resizable().aspectRatio(preview.ratio, contentMode: .fit)
                    .frame(maxWidth: min(natural.width, height * preview.ratio), maxHeight: height)
                    .overlay(Rectangle().stroke(PardnerColor.line, lineWidth: 1))
            }
            HStack(spacing: 6) {
                FileIcon(name: file?.name ?? title)
                Text(verbatim: FileRow.shownTitle(title)).font(PardnerFont.ui(size: 13, weight: .regular))
                if let size { Text(verbatim: size).font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted) }
            }
        }
        .task(id: Wanted(blob: file?.blob, eligible: eligible)) {
            preview = nil
            guard eligible, let opener, let place, let file, let kind else { return }
            let made = await opener.thumbnail(channel: place.channel, blob: file.blob, kind: kind)
            // A cancelled task still resumes when its blob's fetch ends: the card now shows another file, or its new task has the answer.
            guard !Task.isCancelled else { return }
            preview = made
        }
    }
}

/// The files of a person's message, in body order, as a bot's file row is drawn: an image as its image under a name line (file-viewer design, 3.5 and 8) and
/// any other file a card, each showing the viewer.
struct MessageFiles: View {
    enum Part: Equatable {
        case images([FileInfo])
        case card(FileInfo)
    }

    let files: [FileInfo]
    let bot: Data
    let at: Date
    let place: FilePlace?
    let opener: FileOpener?

    static func parts(of files: [FileInfo]) -> [Part] {
        var parts: [Part] = []
        for file in files {
            if !Attachment.imageTypes.contains(file.type) {
                parts.append(.card(file))
            } else if case .images(let run)? = parts.last {
                parts[parts.count - 1] = .images(run + [file])
            } else {
                parts.append(.images([file]))
            }
        }
        return parts
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(Array(Self.parts(of: files).enumerated()), id: \.offset) { _, part in
                switch part {
                case .images(let run):
                    // Without a pairing nothing can be fetched: the images show as cards, by name.
                    if let place, let opener {
                        ForEach(Array(run.enumerated()), id: \.offset) { _, file in
                            ImageFileRow(title: file.name, file: file, bot: bot, at: at, place: place, opener: opener)
                        }
                    } else {
                        ForEach(Array(run.enumerated()), id: \.offset) { _, file in card(file) }
                    }
                case .card(let file): card(file)
                }
            }
        }
    }

    private func card(_ file: FileInfo) -> some View {
        FileRow(title: file.name, file: file, bot: bot, at: at, place: place, opener: opener, asImage: false)
    }
}
