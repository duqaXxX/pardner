// The composer under a conversation (composer design 2): a field two lines high that grows to eight, a label and the bot list for a channel's, the line
// under it for what it refused, and the rows of the messages on their way. The decisions are `ComposerModel`'s; this draws them and passes keys.
import AppKit
import Conversation
import DesignSystem
import SwiftUI
import UniformTypeIdentifiers

/// The field: an `NSTextView` in a scroll view, since Return, Shift-Return, marked text, a paste or drop of a file and Backspace at the start are its
/// events. It holds rich text and the model holds its Markdown (`ComposerMarkdown`). The view is made again for each composer (`.id` at its use), so
/// that no undo history carries one composer's text into another's.
struct ComposerField: NSViewRepresentable {
    let model: ComposerModel
    @Binding var height: CGFloat
    /// How far the field is scrolled, which the chip over its first line follows.
    @Binding var scroll: CGFloat
    /// How far the first line's text sits below a plain line's, which a thumbnail on that line causes: the chip over the line follows its words down.
    @Binding var drop: CGFloat
    /// The room of the bot's chip, which the first line of the text starts after.
    var indent: CGFloat = 0
    /// Whether the field fills the room it is given (the composer's window) instead of growing from two lines to eight.
    var fills = false
    /// Ctrl+G: opens the composer's window; nil where there is none to open (inside the window itself).
    var expand: (() -> Void)?
    /// False inside a view that is `.disabled`: SwiftUI does not reach into this view, so the field itself leaves the keyboard (see `ComposerTextView.takesKeys`).
    @Environment(\.isEnabled) private var enabled

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeNSView(context: Context) -> NSScrollView {
        let scroll = NSScrollView()
        let view = ComposerTextView()
        // The markers are drawn by their attachments' own bounds and image, which TextKit 1 asks of them: the field is on it from the start, as its first pass of `measure` puts it.
        _ = view.layoutManager
        view.delegate = context.coordinator
        view.coordinator = context.coordinator
        view.firstLineIndent = indent
        model.format = { [weak view, weak coordinator = context.coordinator] format, url in
            guard let view, let coordinator, view.isEditable else { return }
            view.window?.makeFirstResponder(view)
            view.apply(format, url: url)
            coordinator.refreshActive(view)
        }
        model.inlineReadEnded = { [weak view, weak coordinator = context.coordinator] in
            guard let view, let coordinator else { return }
            // `Image N…` is now the thumbnail, or the marker is one that stands for no image. The thumbnail's line is taller than the chip's: the field is measured
            // again here, since no SwiftUI update is owed to come after this one (the CI runner showed the field left at its old height).
            coordinator.refreshMarkers(view)
            coordinator.measure(view)
            coordinator.removeOrphansSoon(view)
        }
        model.attachAtCaret = { [weak view, weak model] sources in
            // After the selection, which the button never replaces (a paste does).
            if let view { view.attach(sources, at: NSRange(location: NSMaxRange(view.selectedRange()), length: 0)) } else { model?.attach(sources) }
        }
        view.drawsBackground = false
        view.isRichText = true
        view.importsGraphics = false
        // No Font menu, and no font panel to carry a font or a colour in: the field's marks are its tools'.
        view.usesFontPanel = false
        view.allowsUndo = true
        // Inter 14, as the messages above it.
        view.typingAttributes = ComposerMarkdown.base(firstLineIndent: indent)
        view.textContainerInset = .zero
        view.textContainer?.lineFragmentPadding = 0
        view.isVerticallyResizable = true
        view.isHorizontallyResizable = false
        view.autoresizingMask = [.width]
        view.textContainer?.widthTracksTextView = true
        view.textContainer?.containerSize = NSSize(width: 0, height: CGFloat.greatestFiniteMagnitude)
        model.hasMarkedText = false
        scroll.documentView = view
        scroll.drawsBackground = false
        scroll.hasVerticalScroller = true
        scroll.autohidesScrollers = true
        scroll.contentView.postsBoundsChangedNotifications = true
        NotificationCenter.default.addObserver(context.coordinator, selector: #selector(Coordinator.clipMoved(_:)), name: NSView.boundsDidChangeNotification, object: scroll.contentView)
        return scroll
    }

    static func dismantleNSView(_ scroll: NSScrollView, coordinator: Coordinator) {
        coordinator.parent.model.hasMarkedText = false
        NotificationCenter.default.removeObserver(coordinator)
    }

    func updateNSView(_ scroll: NSScrollView, context: Context) {
        guard let view = scroll.documentView as? NSTextView else { return }
        context.coordinator.parent = self
        view.isEditable = model.availability == .ready
        if let field = view as? ComposerTextView, field.takesKeys != enabled {
            field.takesKeys = enabled
            // A field that had the keyboard gives it up: the window would otherwise keep typing into it.
            if !enabled, field.window?.firstResponder === field { field.window?.makeFirstResponder(nil) }
        }
        let coordinator = context.coordinator
        (view as? ComposerTextView)?.expand = expand
        if fills { view.minSize = NSSize(width: 0, height: scroll.contentSize.height) }
        // The Markdown the view holds is what it last told the model or what the model last gave it, so that no pass turns a text into rich text and back.
        if model.text != coordinator.synced, !view.hasMarkedText() {
            let wasEmpty = view.string.isEmpty
            coordinator.synced = model.text
            // A field made anew takes the draft with its formatting whatever `textRestored` says, when an earlier field of this place wrote it (the window's, the small
            // one before it, a channel left and come back to): `restored` reads a Markdown as formatting only when writing it again gives the same text. A text the model
            // set as typed (the bot's suggestion) stays as typed, and so do later passes unless the model says it is a restore.
            let draft = model.textRestored || (model.fieldWroteText && !coordinator.filled)
            view.textStorage?.setAttributedString(draft ? ComposerMarkdown.restored(from: model.text, markers: model.markers) : ComposerMarkdown.plain(model.text, markers: model.markers))
            coordinator.restyle(view)
            // The text took the empty field (the guess, a restore): the caret is after it.
            if wasEmpty { view.setSelectedRange(NSRange(location: (view.string as NSString).length, length: 0)) }
            // The model replaced the text (a send, a pick, a restore): what was typed before is no longer what an undo would undo.
            view.undoManager?.removeAllActions(withTarget: view)
            view.undoManager?.removeAllActions()
        }
        (view as? ComposerTextView)?.firstLineIndent = indent
        if coordinator.restyled != indent { coordinator.restyle(view) }
        let ink = NSColor(PardnerColor.text)
        if view.textColor != ink { view.textColor = ink }
        if model.focusRequested {
            // After the update: the request is cleared in the model, which this pass must not change. A second pass before it runs queues a
            // second block, which finds the request gone and does nothing, so the palette opens once.
            DispatchQueue.main.async {
                // A field that left its window (the small one, while the composer's window opens) leaves the request for the one that did not.
                guard model.focusRequested, view.window != nil else { return }
                let palette = model.paletteRequested
                model.focusTaken()
                view.window?.makeFirstResponder(view)
                if palette {
                    // The emoji button: the system palette types where the caret or the selection is.
                    NSApp.orderFrontCharacterPalette(view)
                } else {
                    view.setSelectedRange(NSRange(location: (view.string as NSString).length, length: 0))
                }
            }
        }
        coordinator.filled = true
        DispatchQueue.main.async { context.coordinator.measure(view) }
    }

    final class Coordinator: NSObject, NSTextViewDelegate {
        var parent: ComposerField
        /// The Markdown the view and the model last agreed on.
        var synced = ""
        /// The chip's room the text is styled for.
        var restyled: CGFloat = 0
        /// Whether the field has had its first pass over the model's text: a field made anew reads the draft as formatted.
        var filled = false
        /// Whether the edit in progress is the removal of orphans, which leaves the refusal notice standing.
        private var removing = false
        init(_ parent: ComposerField) { self.parent = parent }

        /// Tells the view how far the text is scrolled, so that the chip over its first line goes with it.
        /// The notification comes while the scroll view lays out, where SwiftUI state is not written: `measure` defers its height the same way.
        @MainActor @objc func clipMoved(_ notification: Notification) {
            let offset = (notification.object as? NSClipView)?.bounds.origin.y ?? 0
            DispatchQueue.main.async { [self] in scrolled(to: offset) }
        }

        func scrolled(to offset: CGFloat) {
            if parent.scroll != offset { parent.scroll = offset }
        }

        /// Styles the text for the chip's room, and an empty field's typing attributes with it, which a deleted text resets.
        @MainActor func restyle(_ view: NSTextView) {
            guard let storage = view.textStorage, !view.hasMarkedText() else { return }
            restyled = parent.indent
            ComposerMarkdown.style(storage, firstLineIndent: parent.indent)
            if storage.length == 0 { view.typingAttributes = ComposerMarkdown.base(firstLineIndent: parent.indent) }
            // A marker or a bar is drawn from the whole text, so that an edit renumbers the items below it.
            view.needsDisplay = true
        }

        /// The row's tools that are on at the caret.
        @MainActor func refreshActive(_ view: NSTextView) {
            guard let view = view as? ComposerTextView else { return }
            let now = view.activeFormats()
            if now != parent.model.active { parent.model.active = now }
        }

        func textViewDidChangeSelection(_ notification: Notification) {
            if let view = notification.object as? NSTextView { refreshActive(view) }
        }

        func textDidChange(_ notification: Notification) {
            guard let view = notification.object as? NSTextView else { return }
            restyle(view)
            if let storage = view.textStorage { synced = ComposerMarkdown.markdown(from: storage) }
            let markers = view.textStorage.map(ImageMarker.ids(in:)) ?? []
            parent.model.edited(synced, fieldWrote: true, markers: markers, keepNotice: removing)
            refreshActive(view)
            parent.model.hasMarkedText = view.hasMarkedText()
            if !markers.isEmpty {
                // An edit renumbers the chips after it, whose width follows their number.
                refreshMarkers(view)
                removeOrphansSoon(view)
            }
            measure(view)
        }

        /// Lays the chips out again, for the number or the words they show.
        @MainActor func refreshMarkers(_ view: NSTextView) {
            guard let storage = view.textStorage, let layout = view.layoutManager else { return }
            storage.enumerateAttribute(.attachment, in: NSRange(location: 0, length: storage.length)) { value, range, _ in
                guard value is ImageMarker else { return }
                layout.invalidateLayout(forCharacterRange: range, actualCharacterRange: nil)
                layout.invalidateDisplay(forCharacterRange: range)
            }
        }

        /// Removes the U+FFFC that stand for no image on the next main-queue turn, as an ordinary edit (the caret, the formatting and the undo history stay): not while the undo
        /// manager is undoing or redoing, where an orphan an undo brings back stays until the next edit, and not while marked text is held (the next change without it asks again).
        @MainActor func removeOrphansSoon(_ view: NSTextView) {
            if let undo = view.undoManager, undo.isUndoing || undo.isRedoing { return }
            DispatchQueue.main.async { [weak self, weak view] in
                if let self, let view { removeOrphans(view) }
            }
        }

        @MainActor private func removeOrphans(_ view: NSTextView) {
            guard !view.hasMarkedText(), let storage = view.textStorage else { return }
            let text = storage.string as NSString
            var orphans: [NSRange] = []
            var at = ImageMarker.nextPicture(in: text)
            while at.location != NSNotFound {
                let marker = storage.attribute(.attachment, at: at.location, effectiveRange: nil) as? ImageMarker
                if !(marker.map { parent.model.holdsImage(for: $0.id) } ?? false) { orphans.append(at) }
                at = ImageMarker.nextPicture(in: text, from: at.location + 1)
            }
            // The edit's own `textDidChange` says it is the removal, so that the notice that says why an image was refused stays.
            removing = true
            defer { removing = false }
            for range in orphans.reversed() where view.shouldChangeText(in: range, replacementString: "") {
                storage.replaceCharacters(in: range, with: "")
                view.didChangeText()
            }
        }

        /// A click on a link in the field is no opening of it: the link is text being edited.
        func textView(_ textView: NSTextView, clickedOnLink link: Any, at charIndex: Int) -> Bool { true }

        func textView(_ textView: NSTextView, doCommandBy selector: Selector) -> Bool {
            let model = parent.model
            switch selector {
            case #selector(NSResponder.insertNewline(_:)):
                let shift = NSApp.currentEvent?.modifierFlags.contains(.shift) ?? false
                // The window's field never sends on Return (Command-Return does, `ComposerTextView.performKeyEquivalent`): the list still picks, the rest is a new line.
                if model.returnPressed(shift: shift, marked: textView.hasMarkedText(), sends: !parent.fills) { return true }
                // Shift-Return, and Return in the window: the field's own newline carries a list item or a code line on; the cases it does not are the field's to handle.
                guard !textView.hasMarkedText(), (textView as? ComposerTextView)?.insertLineInBlock() == true else { return false }
                refreshActive(textView)
                return true
            case #selector(NSResponder.moveUp(_:)) where model.picking:
                model.movePick(-1)
                return true
            case #selector(NSResponder.moveDown(_:)) where model.picking:
                model.movePick(1)
                return true
            case #selector(NSResponder.insertTab(_:)) where model.picking:
                return model.pickHighlighted()
            // The bot's guess at the next prompt takes the empty field, which has no caret to move.
            case #selector(NSResponder.insertTab(_:)), #selector(NSResponder.moveRight(_:)):
                return model.takeSuggestion()
            case #selector(NSResponder.cancelOperation(_:)) where model.picking:
                model.closePicker()
                return true
            case #selector(NSResponder.deleteBackward(_:)):
                return textView.selectedRange() == NSRange(location: 0, length: 0) && model.backspaceAtStart()
            default:
                return false
            }
        }

        /// The field's height: two lines at rest, its lines up to eight, then the scroll view scrolls.
        @MainActor func measure(_ view: NSTextView) {
            guard let layout = view.layoutManager, let container = view.textContainer else { return }
            layout.ensureLayout(for: container)
            let line = layout.defaultLineHeight(for: ComposerMarkdown.font(strong: false, emphasis: false, code: false, block: nil))
            // The window's field has the window's height, whatever the text: only the small one is sized to its lines.
            if !parent.fills {
                let wanted = min(max(layout.usedRect(for: container).height, line * 2), line * 8)
                if abs(parent.height - wanted) > 0.5 { parent.height = wanted }
            }
            // The label sits where a plain first line's text does: a thumbnail on that line lowers the words, and the label with them. Written on a later turn, as the scroll offset is.
            var drop: CGFloat = 0
            if layout.numberOfGlyphs > 0 { drop = max(layout.lineFragmentRect(forGlyphAt: 0, effectiveRange: nil).height - line, 0) }
            DispatchQueue.main.async { [self] in if parent.drop != drop { parent.drop = drop } }
            // A field made again for another composer starts at the top, with no notice of it.
            scrolled(to: view.enclosingScrollView?.contentView.bounds.origin.y ?? 0)
        }
    }
}

/// An `NSTextView` that takes a pasted or dropped file, and a pasted image, as attachments of the message.
final class ComposerTextView: NSTextView {
    /// The text view registers these again whenever it is made editable, which drops any type registered by hand: the files and pictures are asked for here.
    /// The files, and the types a paste takes as an image (`holdsFile`), so that a drop and a paste agree.
    override var acceptableDragTypes: [NSPasteboard.PasteboardType] { super.acceptableDragTypes + [.fileURL] + Self.imageTypes }

    weak var coordinator: ComposerField.Coordinator?
    /// The board a paste reads: the general one in the app, a board of its own in a test, which then shares nothing with the Mac.
    var pasteboard = NSPasteboard.general
    /// The room the first line of the text leaves for the bot's chip, which a tool needs to write a paragraph's style.
    var firstLineIndent: CGFloat = 0
    /// False while the field sits in a disabled view (the thread panel kept under the Files panel): it takes no first responder and is no stop of the key view loop.
    var takesKeys = true
    override var acceptsFirstResponder: Bool { takesKeys && super.acceptsFirstResponder }

    override func drawBackground(in rect: NSRect) {
        super.drawBackground(in: rect)
        drawBlockMarks()
    }

    /// Opens the composer's window: set by the small composer's field, nil in the window's own.
    var expand: (() -> Void)?

    /// Ctrl+G, as the terminal opens its prompt in an editor, and Ctrl+V, which pastes as it does there: Control and the letter alone (matched as the key, since AppKit's
    /// standard bindings leave `^g` unbound and make `^v` Page Down, which Option+Page Down also sends, read 2026-12-06). The keys are taken in the window's field too,
    /// where Ctrl+G does nothing.
    override func keyDown(with event: NSEvent) {
        let flags = event.modifierFlags.intersection(.deviceIndependentFlagsMask).subtracting([.capsLock, .numericPad, .function])
        let key = event.charactersIgnoringModifiers?.lowercased()
        // While an input method composes, the key is its own: the window would take the uncommitted text with it.
        guard flags == .control, key == "g" || key == "v", !hasMarkedText() else { return super.keyDown(with: event) }
        guard isEditable else { return }
        if key == "g" { expand?() } else { paste(nil) }
    }

    /// Command-B and Command-I, which the field's text has no menu item for, and Command-Return in the composer's window, where it sends as Return does in the small field.
    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        // Caps Lock, the numeric pad and the function key are no part of the shortcut.
        let flags = event.modifierFlags.intersection(.deviceIndependentFlagsMask).subtracting([.capsLock, .numericPad, .function])
        // The Return key and the keypad's Enter. The key sends as the button does and never picks: the bot list is Return's own, and the button is off while it is open.
        // While an input method composes, the key is its own.
        if coordinator?.parent.fills == true, isEditable, window?.firstResponder === self, flags == .command, ["\r", "\u{3}"].contains(event.charactersIgnoringModifiers),
           !hasMarkedText(), let model = coordinator?.parent.model {
            model.submit()
            return true
        }
        guard isEditable, window?.firstResponder === self, flags == .command,
              let format = [("b", ComposerFormat.strong), ("i", .emphasis)].first(where: { $0.0 == event.charactersIgnoringModifiers?.lowercased() })?.1
        else { return super.performKeyEquivalent(with: event) }
        coordinator?.parent.model.format(format, nil)
        return true
    }

    /// The types a paste or a drop takes as an image: the ones `NSImage.imageTypes` lists (JPEG, HEIC, GIF, WebP, PDF, SVG...; the page of `NSImage.imageTypes`, read 2026-12-06).
    static let imageTypes = NSImage.imageTypes.map { NSPasteboard.PasteboardType(rawValue: $0) }
    /// The types of the images `ImageFile.make` keeps as they are, which a board's own bytes are read for first: a JPEG is not encoded again and a GIF keeps its frames.
    private static let keptTypes = [UTType.jpeg, .gif, .webP, .png].map { NSPasteboard.PasteboardType(rawValue: $0.identifier) }

    /// A file URL on a pasteboard (Finder also puts the file's name there as a string), or an image of any type `NSImage.imageTypes` lists with no text beside it. The types
    /// themselves are asked, as `NSPasteboard.availableType(from:)` does (its page, read 2026-12-06): `canReadObject(forClasses:options:)` with `NSImage` also answers for the
    /// readers a class has beside its own types. The board's own TIFF translation comes for the raster types and not for PDF or SVG (measured 2026-12-06 on macOS 27.2).
    static func holdsFile(_ board: NSPasteboard) -> Bool {
        board.canReadObject(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true])
            || (board.availableType(from: imageTypes) != nil && board.string(forType: .string) == nil)
    }

    /// What a pasteboard holds to attach: its files, else a PDF with no other image beside it as a PDF file (the whole document, never a picture of its first page: a graphic
    /// copied from a drawing app carries its PDF beside raster forms and stays a picture), else its image by the board's own bytes (JPEG, GIF, WebP, PNG, which `ImageFile.make` keeps
    /// as they are), else as TIFF (which the board offers for the raster types), else any other image AppKit reads, as the TIFF of its `NSImage`. `ImageFile.make` reads each
    /// again and writes a TIFF as PNG. Empty when the board gives nothing: an SVG with no size, say.
    static func sources(of board: NSPasteboard) -> [AttachmentSource] {
        let urls = board.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL] ?? []
        if !urls.isEmpty { return urls.map(AttachmentSource.file) }
        let bytes = { (type: NSPasteboard.PasteboardType) in board.data(forType: type).flatMap { $0.isEmpty ? nil : $0 } }
        if board.availableType(from: imageTypes.filter { $0 != .pdf }) == nil, let pdf = bytes(.pdf) { return [.named(pdf, "Pasted.pdf")] }
        for type in keptTypes + [.tiff] {
            if let data = bytes(type) { return [.image(data)] }
        }
        return ((board.readObjects(forClasses: [NSImage.self]) as? [NSImage])?.first?.tiffRepresentation).map { [.image($0)] } ?? []
    }

    /// Takes what `board` holds as the message's files at `range`; the owner is told, and false comes back, when it holds an image that cannot be read at all.
    @discardableResult
    private func attachFiles(of board: NSPasteboard, at range: NSRange) -> Bool {
        let sources = Self.sources(of: board)
        guard !sources.isEmpty else {
            coordinator?.parent.model.tell(Attachment.unreadableImage)
            return false
        }
        attach(sources, at: range)
        return true
    }

    /// The pictures and files a text view's copy holds: its text has a U+FFFC for each, and the board's RTFD has them. Each goes in under its name, which
    /// types it and keeps an image's. A wrapper that is no regular file (a folder or a package, whose contents raise an exception) is `skipped`, with every
    /// picture that has no data.
    static func pictures(of board: NSPasteboard) -> (found: [AttachmentSource], skipped: Bool) {
        guard let rtfd = board.data(forType: .rtfd), let text = NSAttributedString(rtfd: rtfd, documentAttributes: nil) else { return ([], true) }
        var found: [AttachmentSource] = []
        var skipped = false
        text.enumerateAttribute(.attachment, in: NSRange(location: 0, length: text.length)) { value, _, _ in
            // The block also runs for the stretches of text between the attachments, with no value.
            guard let attachment = value as? NSTextAttachment else { return }
            guard let wrapper = attachment.fileWrapper, wrapper.isRegularFile, let data = wrapper.regularFileContents else {
                skipped = true
                return
            }
            found.append(.named(data, wrapper.preferredFilename ?? wrapper.filename ?? "file"))
        }
        return (found, skipped || found.isEmpty)
    }

    /// Takes `sources` as the message's files: each image goes into the text as a marker, at `range` (which a paste replaces) and one after the other, and its read begins
    /// at once; any other file is a chip above the field. The marker is in the text before the read is begun, and the read's id is pending before `attach` returns, so
    /// that the field's own pass over its markers never takes the new one for an orphan.
    func attach(_ sources: [AttachmentSource], at range: NSRange) {
        guard let model = coordinator?.parent.model else { return }
        var at = range
        var chips: [AttachmentSource] = []
        for source in sources {
            guard source.isImage else {
                chips.append(source)
                continue
            }
            let id = UUID()
            guard insertMarker(id, replacing: at) else { continue }
            model.attach(source, marker: id)
            // The id is pending now: the chip shows `Image N…` until the read ends.
            coordinator?.refreshMarkers(self)
            at = NSRange(location: at.location + 1, length: 0)
        }
        if !chips.isEmpty { model.attach(chips) }
    }

    /// Puts a marker with `id` in place of `range` as one edit of the field's own, with the caret after it.
    private func insertMarker(_ id: UUID, replacing range: NSRange) -> Bool {
        guard let storage = textStorage, shouldChangeText(in: range, replacementString: "\u{FFFC}") else { return false }
        breakUndoCoalescing()
        storage.replaceCharacters(in: range, with: NSAttributedString(attachment: ImageMarker(id: id), attributes: typingAttributes))
        didChangeText()
        setSelectedRange(NSRange(location: range.location + 1, length: 0))
        scrollRangeToVisible(selectedRange())
        return true
    }

    /// Attaches what a text view's copy holds, and says so when it could not read all of it: a picture that is dropped silently is a message sent without it.
    /// Whether any picture was attached.
    @discardableResult
    private func attachPictures(of board: NSPasteboard) -> Bool {
        let (pictures, skipped) = Self.pictures(of: board)
        if skipped { coordinator?.parent.model.tell("Pardner could not read a picture or file in that text.") }
        if !pictures.isEmpty { coordinator?.parent.model.attach(pictures) }
        return !pictures.isEmpty
    }

    /// Whether `text` holds a U+FFFC, counted by scalar: a `String` search takes one a combining mark follows for one composed character.
    static func holdsPicture(_ text: String) -> Bool { text.unicodeScalars.contains("\u{FFFC}") }

    override func resignFirstResponder() -> Bool {
        coordinator?.parent.model.hasMarkedText = false
        return super.resignFirstResponder()
    }

    /// Whether `text` in place of `range` is refused for a Character of more than the mark limit (#307), with the Characters on each side of it that it would join, and
    /// the notice says so; the field is left as it is. This is asked of every text that comes in whole, by a paste, a drop or a Service: what is typed is not.
    private func refuses(_ text: String, replacing range: NSRange) -> Bool {
        guard let model = coordinator?.parent.model else { return false }
        let whole = string
        guard let at = Range(range, in: whole) else { return model.refuses(text) }
        return model.refuses(String(whole[..<at.lowerBound].suffix(1)) + text + String(whole[at.upperBound...].prefix(1)))
    }

    /// The text a board gives for `type`, which a Service or a drop reads without going through `paste`: its string, else the string of the rich text it holds.
    private static func text(of board: NSPasteboard, type: NSPasteboard.PasteboardType) -> String? {
        if type == .string { return board.string(forType: .string) }
        return (board.readObjects(forClasses: [NSAttributedString.self])?.first as? NSAttributedString)?.string
    }

    /// The one way a Service, a drop AppKit takes itself and the plain branch of a paste put a board's text in: refused the same way as the others, and without a U+FFFC,
    /// which enters the field only as a marker (images in place design, 4.1).
    override func readSelection(from pboard: NSPasteboard, type: NSPasteboard.PasteboardType) -> Bool {
        guard let text = Self.text(of: pboard, type: type) else { return super.readSelection(from: pboard, type: type) }
        guard Self.holdsPicture(text) else {
            if refuses(text, replacing: selectedRange()) { return false }
            return super.readSelection(from: pboard, type: type)
        }
        // A picture alone leaves no text to read: it is attached, or the owner is told.
        guard let kept = Self.withoutPictures(text) else { return attachPictures(of: pboard) }
        // Asked of the text that goes in, which the picture no longer keeps apart from its neighbours.
        if refuses(kept, replacing: selectedRange()) { return false }
        guard insert(kept, replacing: selectedRange()) else { return false }
        // After the edit, which takes the notice away.
        attachPictures(of: pboard)
        return true
    }

    /// Puts `text`, typed as the field's caret has it, in place of `range` as one undo step and the caret after it; false when the field refuses the edit.
    private func insert(_ text: String, replacing range: NSRange) -> Bool {
        guard let storage = textStorage, shouldChangeText(in: range, replacementString: text) else { return false }
        breakUndoCoalescing()
        storage.replaceCharacters(in: range, with: NSAttributedString(string: text, attributes: typingAttributes))
        didChangeText()
        setSelectedRange(NSRange(location: range.location + (text as NSString).length, length: 0))
        return true
    }

    /// Whether the selection holds a U+FFFC: a marker, or a picture a text carries.
    private var selectionHoldsPicture: Bool {
        let text = string as NSString
        return selectedRanges.contains { value in
            let range = value.rangeValue
            return range.length > 0 && ImageMarker.nextPicture(in: text, from: range.location, to: NSMaxRange(range)).location != NSNotFound
        }
    }

    /// Copy and cut write each marker as the words `[Image N]`, N being the chip's number, and a bare U+FFFC as nothing: a picture would paste as a character no one can read.
    /// A selection of several ranges is written as one text, a line between its ranges.
    override func writeSelection(to pboard: NSPasteboard, types: [NSPasteboard.PasteboardType]) -> Bool {
        guard selectionHoldsPicture, let storage = textStorage else { return super.writeSelection(to: pboard, types: types) }
        let copy = NSMutableAttributedString()
        for range in selectedRanges.map(\.rangeValue) where range.length > 0 {
            if copy.length > 0 { copy.append(NSAttributedString(string: "\n")) }
            let start = copy.length
            copy.append(storage.attributedSubstring(from: range))
            for at in (start..<copy.length).reversed() where (copy.string as NSString).character(at: at) == 0xFFFC {
                var attributes = copy.attributes(at: at, effectiveRange: nil)
                let marker = attributes.removeValue(forKey: .attachment) as? ImageMarker
                let words = marker == nil ? "" : "[Image \(ImageMarker.rank(at: range.location + at - start, in: storage))]"
                copy.replaceCharacters(in: NSRange(location: at, length: 1), with: NSAttributedString(string: words, attributes: attributes))
            }
        }
        let whole = NSRange(location: 0, length: copy.length)
        let kinds = [NSPasteboard.PasteboardType.string, .rtf, .rtfd].filter { types.contains($0) }
        pboard.declareTypes(kinds, owner: nil)
        var wrote = false
        for kind in kinds {
            switch kind {
            case .string: wrote = pboard.setString(copy.string, forType: .string) || wrote
            case .rtf: wrote = copy.rtf(from: whole, documentAttributes: [:]).map { pboard.setData($0, forType: .rtf) || wrote } ?? wrote
            default: wrote = copy.rtfd(from: whole, documentAttributes: [:]).map { pboard.setData($0, forType: .rtfd) || wrote } ?? wrote
            }
        }
        return wrote
    }

    override func paste(_ sender: Any?) {
        pasteAsPlainText(sender)
    }

    override func pasteAsRichText(_ sender: Any?) {
        pasteAsPlainText(sender)
    }

    /// Cmd+V is the Edit menu's Paste, which AppKit enables through the target's `validateUserInterfaceItem(_:)` (`NSUserInterfaceValidations`, the page of
    /// `NSUserInterfaceValidations`, read 2026-12-06). The text view's own answer reads the general board against `readablePasteboardTypes`, which lists no image type
    /// for a rich text field (measured 2026-12-06), so a picture alone left Paste off and Cmd+V did nothing, while Ctrl+V, which calls `paste` itself, worked.
    /// The three pastes are valid when the field takes edits and the board it pastes from holds a file, a picture, a text or a rich text (asked for by type, never read); any other item keeps `super`'s answer.
    override func validateUserInterfaceItem(_ item: any NSValidatedUserInterfaceItem) -> Bool {
        guard let action = item.action, [#selector(paste(_:)), #selector(pasteAsPlainText(_:)), #selector(pasteAsRichText(_:))].contains(action) else {
            return super.validateUserInterfaceItem(item)
        }
        return isEditable && (Self.holdsFile(pasteboard) || pasteboard.availableType(from: [.string]) != nil || pasteboard.canReadObject(forClasses: [NSAttributedString.self]))
    }

    /// The text of a paste or a drop without the U+FFFC a picture stands for, so that the bot never gets that character; nil for a picture alone.
    static func withoutPictures(_ text: String) -> String? {
        guard holdsPicture(text) else { return text }
        let rest = String(String.UnicodeScalarView(text.unicodeScalars.filter { $0 != "\u{FFFC}" }))
        return rest.contains(where: { !$0.isWhitespace }) ? rest : nil
    }

    /// Every paste is plain text as typed, from `pasteboard`, except a file or a picture alone, which is attached. A text goes in through AppKit's own read of
    /// the board's string, with its smart spacing and its undo step; a text with a picture in it goes in without the picture, which
    /// is attached, through the field's own change cycle as one undo step, and with no automatic substitution, as a paste does. A field that accepts
    /// no edits (the composer while it is disabled) takes nothing, a file included.
    override func pasteAsPlainText(_ sender: Any?) {
        guard isEditable else { return }
        let board = pasteboard
        guard !Self.holdsFile(board) else {
            attachFiles(of: board, at: selectedRange())
            return
        }
        let plain = board.string(forType: .string)
        // A board with no string (HTML alone, say) gives the text of the rich text it holds, read from this board and never from the general one.
        guard let string = plain ?? (board.readObjects(forClasses: [NSAttributedString.self])?.first as? NSAttributedString)?.string, textStorage != nil else { return }
        if let plain, !Self.holdsPicture(plain) {
            _ = readSelection(from: board, type: .string)
            return
        }
        guard let text = Self.withoutPictures(string) else { // a picture alone: there is no text to paste
            attachPictures(of: board)
            return
        }
        let range = selectedRange()
        // The whole paste is refused, the pictures with it.
        guard !refuses(text, replacing: range) else { return }
        guard insert(text, replacing: range) else { return }
        undoManager?.setActionName("Paste")
        scrollRangeToVisible(selectedRange())
        // After the edit, which takes the notice away.
        if Self.holdsPicture(string) { attachPictures(of: board) }
    }

    // A field that accepts no edits takes no drop either: no badge, and nothing attached or typed.
    /// A drag of a selection that holds a marker, out of this field and back into it: a marker is not moved inside the text (images in place design, 4.1, accepted out).
    private func dragsOwnMarker(_ sender: any NSDraggingInfo) -> Bool { sender.draggingSource as AnyObject? === self && selectionHoldsPicture }

    override func draggingEntered(_ sender: any NSDraggingInfo) -> NSDragOperation {
        guard isEditable, !dragsOwnMarker(sender) else { return [] }
        return Self.holdsFile(sender.draggingPasteboard) ? .copy : super.draggingEntered(sender)
    }

    override func draggingUpdated(_ sender: any NSDraggingInfo) -> NSDragOperation {
        guard isEditable, !dragsOwnMarker(sender) else { return [] }
        return Self.holdsFile(sender.draggingPasteboard) ? .copy : super.draggingUpdated(sender)
    }

    override func performDragOperation(_ sender: any NSDraggingInfo) -> Bool {
        guard isEditable, !dragsOwnMarker(sender) else { return false }
        if Self.holdsFile(sender.draggingPasteboard) {
            // An image lands at the drop point.
            return attachFiles(of: sender.draggingPasteboard, at: NSRange(location: characterIndexForInsertion(at: convert(sender.draggingLocation, from: nil)), length: 0))
        }
        // Text from another view goes in as plain text at the drop point, with none of the formatting it carries but the block it lands in; a drag inside
        // the field is its own.
        if let storage = textStorage, sender.draggingSource as AnyObject? !== self, let string = sender.draggingPasteboard.string(forType: .string) {
            guard let text = Self.withoutPictures(string) else {
                attachPictures(of: sender.draggingPasteboard)
                return true
            }
            let range = NSRange(location: characterIndexForInsertion(at: convert(sender.draggingLocation, from: nil)), length: 0)
            guard !refuses(text, replacing: range) else { return false }
            guard shouldChangeText(in: range, replacementString: text) else { return false }
            let dropped = NSMutableAttributedString(attributedString: ComposerMarkdown.plain(text))
            // At the end the drop point is the last paragraph: its block when it has text, the caret's only when the caret is there too.
            let end = range.location == storage.length
            let lastHasText = end && storage.length > 0 && (storage.string as NSString).character(at: storage.length - 1) != 0x0A
            let block = !end ? ComposerMarkdown.block(in: storage, at: range.location)
                : lastHasText ? ComposerMarkdown.block(in: storage, at: storage.length - 1)
                : selectedRange().location == storage.length ? (typingAttributes[.composerBlock] as? String).flatMap(ComposerMarkdown.Block.init) : nil
            if let block { dropped.addAttribute(.composerBlock, value: block.rawValue, range: NSRange(location: 0, length: dropped.length)) }
            storage.replaceCharacters(in: range, with: dropped)
            didChangeText()
            setSelectedRange(NSRange(location: range.location + (text as NSString).length, length: 0))
            if Self.holdsPicture(string) { attachPictures(of: sender.draggingPasteboard) }
            return true
        }
        return super.performDragOperation(sender)
    }
}

/// The grey text in an empty field: the bot's suggestion on up to the field's two lines (step F design FB, 3.2), the placeholder on one. The suggestion is
/// set in italic with a `Tab` key cap after it, so that it does not read as the placeholder; `indent` keeps the first line after the bot's chip.
struct ComposerHint: View {
    let suggestion: String?
    let placeholder: String
    var indent: CGFloat = 0

    var body: some View {
        HStack(alignment: .lastTextBaseline, spacing: 6) {
            // An empty image of the chip's width: the one way a `Text` indents its first line alone.
            (indent > 0 ? Text(Image(nsImage: NSImage(size: NSSize(width: indent, height: 1)))) : Text(verbatim: ""))
                + (suggestion.map { Text(verbatim: $0).font(PardnerFont.ui(size: 14, weight: .regular, italic: true)) } ?? Text(verbatim: placeholder))
            if suggestion != nil {
                Text("Tab").font(PardnerFont.ui(size: 11, weight: .medium)).padding(.horizontal, 5).padding(.vertical, 1)
                    .background(PardnerColor.raised, in: RoundedRectangle(cornerRadius: 4))
                    .overlay(RoundedRectangle(cornerRadius: 4).stroke(PardnerColor.line))
            }
        }
        .foregroundStyle(PardnerColor.muted).lineLimit(suggestion == nil ? 1 : 2).allowsHitTesting(false)
    }
}

/// Why the composer refused the last action, inside its box above the field, in the channel and in the thread (#199): the HIG's feedback near
/// what it is about, where an alert would stop the person for information alone. It goes on the next edit, a send, or its close button.
struct ComposerNotice: View {
    let text: String
    /// The model's `noticeCount`: a refusal said again with the same text is announced again.
    let count: Int
    let close: () -> Void

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Image(systemName: "exclamationmark.triangle.fill").font(.system(size: 12)).foregroundStyle(PardnerColor.delText).accessibilityHidden(true)
            Text(text).font(PardnerFont.ui(size: 13, weight: .regular)).foregroundStyle(PardnerColor.text).fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
            Button(action: close) { Image(systemName: "xmark").font(.system(size: 11, weight: .semibold)).frame(width: 20, height: 20).contentShape(Rectangle()) }
                .buttonStyle(.clickable).foregroundStyle(PardnerColor.muted).help("Close").accessibilityLabel("Close notice")
        }
        .padding(.horizontal, 14).padding(.vertical, 8)
        .onChange(of: count, initial: true) { AccessibilityNotification.Announcement(text).post() }
    }
}

struct ComposerView: View {
    let model: ComposerModel
    /// The bots' mark images, as the conversation above draws them (`Naming.botIcons`): the `@` list shows them.
    var icons: [Data: NSImage] = [:]
    /// Whether this is the composer's window (`ComposerWindow`): the field fills the window and there is no button or key to open it again.
    var inWindow = false
    @Environment(\.openWindow) private var openWindow
    @State private var height: CGFloat = 34
    @State private var chipWidth: CGFloat = 0
    @State private var scroll: CGFloat = 0
    @State private var drop: CGFloat = 0

    /// The height the window's views ask for: all of it. The small composer asks for its lines.
    private var fill: CGFloat? { inWindow ? CGFloat.infinity : nil }

    /// The words beside the send button: the key that sends. In the window Return is a new line and Command-Return sends; the small composers send on Return.
    var sendHint: String { inWindow ? "\u{2318}Return to send" : "Return to send" }

    /// Ctrl+G in the small field opens the window; the window's own field has nothing to open.
    private var expand: (() -> Void)? { inWindow ? nil : { showWindow() } }

    /// Opens the place's window, or brings it to the front when it is open (`openWindow` with a value already shown).
    private func showWindow() { openWindow(id: WindowID.composer, value: model.place) }

    var body: some View {
        if model.inWindow && !inWindow {
            WindowStub(show: showWindow)
        } else {
            composer
        }
    }

    private var composer: some View {
        VStack(alignment: .leading, spacing: 6) {
            if model.picking {
                BotList(model: model, icons: icons)
            }
            if let line = model.disabledLine {
                Text(line).font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted)
            }
            card
        }
        // The card alone on the messages' ground, the same in the conversation and in the thread panel so that the two cards' lower borders sit at one height.
        .padding(.horizontal, PardnerMetrics.margin).padding(.bottom, PardnerMetrics.margin)
    }

    private var card: some View {
            VStack(spacing: 0) {
                if let notice = model.notice {
                    ComposerNotice(text: notice, count: model.noticeCount, close: model.closeNotice)
                    Rectangle().fill(PardnerColor.line).frame(height: 1)
                }
                // A composer that is not ready is drawn dimmed; the notice above stays at full strength, its close button working.
                VStack(spacing: 0) {
                if model.formatting {
                    FormattingRow(model: model)
                    Rectangle().fill(PardnerColor.line).frame(height: 1)
                }
                if !model.chips.isEmpty { AttachmentChips(model: model) }
                if !model.references.isEmpty { ReferenceChips(model: model) }
                // The chip is laid over the field, and the text's first line starts after it and its next lines under it (#167).
                let indent = model.label == nil ? 0 : chipWidth + PardnerMetrics.gap
                ZStack(alignment: .topLeading) {
                    if model.text.isEmpty {
                        ComposerHint(suggestion: model.suggestion, placeholder: model.placeholder, indent: indent)
                    }
                    ComposerField(model: model, height: $height, scroll: $scroll, drop: $drop, indent: indent, fills: inWindow, expand: expand)
                        .id("\(model.channel.base64EncodedString())/\(model.thread ?? "")")
                        // The window's field takes the window's height; the small one is as high as its lines.
                        .frame(height: inWindow ? nil : height).frame(maxHeight: fill)
                    if let label = model.label {
                        // Not hit-tested, so no hover word here: the chip lets the click through to the field; VoiceOver says the dot's word.
                        HStack(spacing: 4) {
                            // A label outlives the bot's removal (and `putBack` restores one): no light for a bot the log does not list as active.
                            if model.choices().contains(where: { $0.id == label }) { BotLightDot(id: label) }
                            Text("@" + model.name(of: label))
                        }
                            .font(PardnerFont.ui(size: 12, weight: .medium)).foregroundStyle(PardnerColor.agentText)
                            .padding(.horizontal, 6).padding(.vertical, 1)
                            .background(PardnerColor.mentionBg, in: RoundedRectangle(cornerRadius: PardnerMetrics.controlRadius))
                            .onGeometryChange(for: CGFloat.self, of: \.size.width) { chipWidth = $0 }
                            .offset(y: drop - scroll)
                            .allowsHitTesting(false)
                    }
                }
                .clipped()
                .padding(.vertical, 12).padding(.horizontal, 14)
                .frame(maxHeight: fill)
                Rectangle().fill(PardnerColor.line).frame(height: 1)
                // The hint goes first when the box is wide enough for it, then the Commands button's word; the buttons stay.
                ViewThatFits(in: .horizontal) {
                    buttons(hint: true, commandsWord: true)
                    buttons(hint: false, commandsWord: true)
                    buttons(hint: false, commandsWord: false)
                }
                .padding(.horizontal, PardnerMetrics.gap).padding(.vertical, 6)
                }
                .opacity(model.availability == .ready ? 1 : 0.5)
                .frame(maxHeight: fill)
            }
            .frame(maxHeight: fill)
            // The shadow is the ground's alone: on the card it would fall under every glyph and rule inside it.
            .background(RoundedRectangle(cornerRadius: PardnerMetrics.containerRadius).fill(PardnerColor.surface)
                .shadow(color: PardnerColor.composerShadow, radius: 1, y: 1))
            .overlay(RoundedRectangle(cornerRadius: PardnerMetrics.containerRadius).stroke(PardnerColor.composerLine))
    }
}

/// The small composer's place while its window is open: one line and a link to the window, so that one draft is never in two fields.
struct WindowStub: View {
    let show: () -> Void

    var body: some View {
        HStack(spacing: 6) {
            Image(systemName: "square.and.pencil").font(.system(size: 12)).accessibilityHidden(true)
            Text("Writing in a window.")
            Button("Show", action: show).buttonStyle(.clickable).foregroundStyle(PardnerColor.brand).accessibilityLabel("Show the window")
            Spacer(minLength: 0)
        }
        .font(PardnerFont.ui(size: 13, weight: .regular)).foregroundStyle(PardnerColor.muted)
        .padding(.horizontal, 14).padding(.vertical, 12)
        .overlay(RoundedRectangle(cornerRadius: PardnerMetrics.containerRadius).stroke(PardnerColor.composerLine, style: StrokeStyle(lineWidth: 1, dash: [4, 3])))
        .padding(.horizontal, PardnerMetrics.margin).padding(.bottom, PardnerMetrics.margin)
    }
}

extension ComposerView {
    /// The attach button: the system's panel, with several files to choose.
    private func chooseFiles() {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = true
        panel.canChooseDirectories = false
        panel.begin { response in
            if response == .OK { model.attachChosen(panel.urls.map(AttachmentSource.file)) }
        }
    }

    /// The row under the field, as the design and the reference composer (#112) lay it out: attach, formatting, emoji, mention, video,
    /// audio and commands at the left, then the hint when `hint` and the send button. What does not work yet is drawn off, with the reason
    /// as its help, so that the row keeps its places as each one comes (#41, #42 and the issues #112 names).
    private func buttons(hint: Bool, commandsWord: Bool) -> some View {
        HStack(spacing: 2) {
            ComposerTool(symbol: "plus", label: "Attach a file", off: model.availability == .ready ? nil : "") { chooseFiles() }
            ComposerTool(symbol: "textformat", label: model.formatting ? "Hide formatting" : "Show formatting", chosen: model.formatting) { model.formatting.toggle() }
            ComposerTool(symbol: "face.smiling", label: "Emoji", off: model.availability == .ready ? nil : "") { model.startEmoji() }
            // A thread's `@` is plain text, so only a channel's composer opens the bot list.
            ComposerTool(symbol: "at", label: "Mention a bot",
                         off: model.thread != nil ? "In a thread, @ is plain text" : model.canMention ? nil : "") { model.startMention() }
            ComposerTool(symbol: "video", label: "Record a video", off: "Video messages are not available yet")
            ComposerTool(symbol: "mic", label: "Record an audio message", off: "Audio messages are not available yet")
            CommandsButton(word: commandsWord)
            Spacer(minLength: PardnerMetrics.gap)
            if model.thread != nil { SessionSettingsButton(model: model) }
            if hint {
                Text(sendHint).font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted).lineLimit(1).fixedSize()
                    .padding(.horizontal, 6)
            }
            if !inWindow {
                ComposerTool(symbol: "arrow.up.left.and.arrow.down.right", label: "Write in a window (\u{2303}G)", off: model.availability == .ready ? nil : "", action: showWindow)
            }
            Button { model.submit() } label: {
                // Filled in the brand colour while Return would send, a grey chip while it would not.
                Image(systemName: "arrow.up").font(.system(size: 13, weight: .semibold)).foregroundStyle(model.sendOff ? PardnerColor.muted : PardnerColor.brandInk)
                    .frame(width: 38, height: 30).background(model.sendOff ? PardnerColor.raised : PardnerColor.brand, in: RoundedRectangle(cornerRadius: 8))
                    .contentShape(Rectangle())
            }
            .buttonStyle(.clickable).disabled(model.sendOff).help("Send").accessibilityLabel("Send")
        }
    }
}

/// One icon button of the composer: on with `action`; off while the composer cannot take it (an empty `off`); or, with a reason in
/// `off`, a tool that is not there yet, drawn as a dimmed icon with the reason as its help, since a disabled button may show no help.
struct ComposerTool: View {
    let symbol: String
    let label: String
    var off: String?
    var chosen = false
    var action: () -> Void = {}

    var body: some View {
        if let reason = off, !reason.isEmpty {
            // A tool that is not there yet is drawn as the others are (#174); its help says why it does nothing.
            icon.help(reason)
                .accessibilityElement(children: .ignore).accessibilityAddTraits(.isButton).accessibilityLabel(label).accessibilityHint(reason)
        } else {
            Button(action: action) { icon }
                .buttonStyle(.clickable).disabled(off != nil).opacity(off != nil ? 0.45 : 1)
                .help(label).accessibilityLabel(label)
        }
    }

    /// Outlined, in the one grey. The system's `face.smiling` is drawn filled in the dark appearance (offscreen render, 2026-11-26, in the dark
    /// appearance only), so the emoji's outline is drawn by `EmojiOutline`, as the reference draws it.
    @ViewBuilder private var glyph: some View {
        if symbol == "face.smiling" {
            EmojiOutline().stroke(style: StrokeStyle(lineWidth: 1.2, lineCap: .round)).frame(width: 14, height: 14)
        } else {
            Image(systemName: symbol).font(.system(size: 14, weight: .regular))
        }
    }

    var icon: some View {
        glyph
            .foregroundStyle(PardnerColor.muted)
            .frame(width: 28, height: 28)
            .background(chosen ? PardnerColor.raised : .clear, in: RoundedRectangle(cornerRadius: PardnerMetrics.controlRadius))
            .contentShape(Rectangle())
    }
}

/// A face in a circle on the reference's 16 point grid: the circle, the smile and two eyes.
struct EmojiOutline: Shape {
    func path(in rect: CGRect) -> Path {
        let k = min(rect.width, rect.height) / 16
        func point(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: rect.minX + x * k, y: rect.minY + y * k) }
        var path = Path()
        path.addEllipse(in: CGRect(origin: point(2, 2), size: CGSize(width: 12 * k, height: 12 * k)))
        path.addArc(center: point(8, 7.84), radius: 3 * k, startAngle: .degrees(33.6), endAngle: .degrees(146.4), clockwise: false)
        for x in [6, 10] as [CGFloat] {
            path.move(to: point(x, 6.3))
            path.addLine(to: point(x, 6.7))
        }
        return path
    }
}

/// The Commands button: `/` and its word, a tool that is not there yet until the app has the bot's list of commands to show.
struct CommandsButton: View {
    let word: Bool

    var body: some View {
        HStack(spacing: 6) {
            Text("/").foregroundStyle(PardnerColor.muted)
            if word { Text("Commands") }
        }
        .font(PardnerFont.ui(size: 13, weight: .medium))
        .padding(.horizontal, word ? 10 : 9).frame(height: 28)
        .overlay(RoundedRectangle(cornerRadius: PardnerMetrics.controlRadius).stroke(PardnerColor.line))
        .contentShape(Rectangle())
        .opacity(0.45)
        .help("The list of commands is not available yet")
        .accessibilityElement(children: .ignore).accessibilityAddTraits(.isButton)
        .accessibilityLabel("Commands").accessibilityHint("The list of commands is not available yet")
        .padding(.leading, 4)
    }
}

/// The formatting row: bold to code block, as the reference composer orders them. A tool runs on the field through `ComposerModel.format`; the ones on at its
/// caret are drawn chosen. Paragraph style is a menu, and a link asks its address in a popover.
struct FormattingRow: View {
    let model: ComposerModel
    @State private var linking = false

    private var off: String? { model.availability == .ready ? nil : "" }

    var body: some View {
        ViewThatFits(in: .horizontal) {
            row
            ScrollView(.horizontal, showsIndicators: false) { row }
        }
        .padding(.horizontal, PardnerMetrics.gap).padding(.vertical, 4)
    }

    private func tool(_ symbol: String, _ label: String, _ format: ComposerFormat) -> some View {
        ComposerTool(symbol: symbol, label: label, off: off, chosen: model.active.contains(format)) { model.format(format, nil) }
    }

    private var row: some View {
        HStack(spacing: 2) {
            tool("bold", "Bold (\u{2318}B)", .strong)
            tool("italic", "Italic (\u{2318}I)", .emphasis)
            tool("strikethrough", "Strikethrough", .strike)
            paragraphMenu
            ComposerTool(symbol: "link", label: "Link", off: off, chosen: model.active.contains(.link)) { linking = true }
                .popover(isPresented: $linking) { LinkPopover(model: model) { linking = false } }
            tool("list.number", "Numbered list", .block(.number))
            tool("list.bullet", "Bulleted list", .block(.bullet))
            tool("text.quote", "Quote", .block(.quote))
            tool("chevron.left.forwardslash.chevron.right", "Code", .code)
            tool("curlybraces", "Code block", .block(.code))
            Spacer(minLength: 0)
        }
    }

    /// Normal and the three headings; the one the caret's paragraph is shows a check.
    private var paragraphMenu: some View {
        Menu {
            ForEach([("Normal", nil), ("Heading 1", .h1), ("Heading 2", .h2), ("Heading 3", .h3)] as [(String, ComposerMarkdown.Block?)], id: \.0) { title, block in
                Button { model.format(.block(block), nil) } label: {
                    if model.active.contains(.block(block)) { Label(title, systemImage: "checkmark") } else { Text(title) }
                }
            }
        } label: {
            ComposerTool(symbol: "paragraphsign", label: "Paragraph style").icon
        }
        .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().disabled(off != nil).clickable(off == nil).help("Paragraph style").accessibilityLabel("Paragraph style")
    }
}

/// The address of a link, asked where the Link tool is. With the field's text selected the link is on it; with none, the address is typed as the link.
struct LinkPopover: View {
    let model: ComposerModel
    let done: () -> Void
    @State private var address = ""

    var body: some View {
        VStack(alignment: .leading, spacing: PardnerMetrics.gap) {
            TextField("Link address", text: $address).textFieldStyle(.roundedBorder).frame(width: 240).onSubmit(add)
            HStack {
                if model.active.contains(.link) {
                    Button("Remove link") { model.format(.link, nil); done() }.clickable()
                }
                Spacer(minLength: 0)
                Button("Add link", action: add).disabled(ComposerFormat.address(address) == nil).clickable(ComposerFormat.address(address) != nil).keyboardShortcut(.defaultAction)
            }
        }
        .padding(PardnerMetrics.gap)
    }

    private func add() {
        guard let url = ComposerFormat.address(address) else { return }
        model.format(.link, url)
        done()
    }
}

/// The person's active bots that match what follows the `@`, under the field, while it waits for a pick.
struct BotList: View {
    let model: ComposerModel
    let icons: [Data: NSImage]

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(model.matches().enumerated()), id: \.element.id) { index, choice in
                Button { model.pick(choice.id) } label: {
                    HStack(spacing: PardnerMetrics.gap) {
                        Avatar(name: choice.name, isBot: true, icon: icons[choice.id], size: 18).accessibilityHidden(true)
                            .botLight(choice.id, ground: index == model.pickIndex ? PardnerColor.raised : PardnerColor.surface)
                        Text(verbatim: choice.shown)
                        // The handle beside a display name tells two bots with alike names apart.
                        if let handle = choice.handle { Text(verbatim: handle).foregroundStyle(PardnerColor.muted) }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, PardnerMetrics.gap).padding(.vertical, 6)
                        .background(index == model.pickIndex ? PardnerColor.raised : .clear)
                }
                .buttonStyle(.clickable)
            }
        }
        .background(PardnerColor.surface, in: RoundedRectangle(cornerRadius: PardnerMetrics.containerRadius))
        .overlay(RoundedRectangle(cornerRadius: PardnerMetrics.containerRadius).stroke(PardnerColor.line))
    }
}

/// The messages on their way, in place at the end of the conversation or the thread.
struct PendingRows: View {
    let model: ComposerModel
    var mark = MessageRow.Mark.conversation
    /// The person's picture (`Naming.personIcon`), drawn as the mark of a message on its way.
    var icon: NSImage?

    var body: some View {
        ForEach(model.rows()) { row in
            HStack(alignment: .top, spacing: mark.gap) {
                Avatar(name: "You", isBot: false, icon: icon, size: mark.size)
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: PardnerMetrics.gap) {
                        Text("You").font(PardnerFont.ui(size: 14, weight: .semibold))
                    }
                    .designLines()
                    if !row.text.isEmpty || row.to != nil {
                        MarkdownView(text: row.text, mention: row.to.map { "@" + model.name(of: $0) }, wholeSelection: true).designLines().textSelection(.enabled)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    ForEach(Array(row.files.enumerated()), id: \.offset) { _, file in
                        Label { Text(verbatim: file.name) } icon: { FileIcon(name: file.name) }
                            .font(PardnerFont.ui(size: 13, weight: .regular)).foregroundStyle(PardnerColor.muted)
                    }
                    switch row.status {
                    case .sending:
                        if let progress = row.progress, let percent = row.percent {
                            line("Sending\u{2026} \(percent)%", PardnerColor.muted)
                            ProgressView(value: progress).progressViewStyle(.linear).tint(PardnerColor.muted)
                        } else {
                            line("Sending\u{2026}", PardnerColor.muted)
                        }
                    case .sent: EmptyView()
                    case .notSent(let why):
                        line("Not sent.", PardnerColor.delText)
                        line(why, PardnerColor.delText)
                    case .notDelivered: line("Not delivered.", PardnerColor.delText)
                    }
                }
                if row.status.canDismiss {
                    Spacer(minLength: 0)
                    Button { model.dismiss(row.id) } label: { Image(systemName: "xmark").font(.system(size: 11, weight: .semibold)) }
                        .buttonStyle(.clickable).foregroundStyle(PardnerColor.muted).accessibilityLabel("Dismiss")
                }
            }
        }
    }

    private func line(_ text: String, _ color: Color) -> some View {
        Text(text).font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(color)
    }
}

/// The files of the message above the field: an image's thumbnail or a file's icon, its name and a button that removes it.
struct AttachmentChips: View {
    let model: ComposerModel

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) { ForEach(model.chips) { chip($0) } }
                .padding(.horizontal, 14).padding(.top, 12)
        }
    }

    private func chip(_ file: Attachment) -> some View {
        HStack(spacing: 8) {
            Group {
                if let thumbnail = file.thumbnail {
                    Image(decorative: thumbnail.image, scale: 1).resizable().scaledToFill()
                } else {
                    Image(systemName: "doc").font(.system(size: 14, weight: .regular)).foregroundStyle(PardnerColor.muted)
                }
            }
            .frame(width: 32, height: 32).background(PardnerColor.raised).clipShape(RoundedRectangle(cornerRadius: PardnerMetrics.thumbnailRadius))
            .overlay(RoundedRectangle(cornerRadius: PardnerMetrics.thumbnailRadius).stroke(PardnerColor.line))
            Text(verbatim: file.name).font(PardnerFont.ui(size: 13, weight: .regular)).lineLimit(1).truncationMode(.middle).frame(maxWidth: 180)
            Button { model.removeAttachment(file.id) } label: {
                Image(systemName: "xmark").font(.system(size: 10, weight: .semibold)).frame(width: 20, height: 20).contentShape(Rectangle())
            }
            .buttonStyle(.clickable).foregroundStyle(PardnerColor.muted).help("Remove").accessibilityLabel("Remove \(file.name)")
        }
        .padding(4).padding(.trailing, 4)
        .background(PardnerColor.surface, in: RoundedRectangle(cornerRadius: PardnerMetrics.controlRadius))
        .overlay(RoundedRectangle(cornerRadius: PardnerMetrics.controlRadius).stroke(PardnerColor.line))
    }
}

/// The items a panel ticked, above the field: a chip for each with the file's name, the pull request's or issue's number, or the commit's short sha, and a button that unticks it (design, section 7).
struct ReferenceChips: View {
    let model: ComposerModel

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) { ForEach(model.references, id: \.self) { chip($0) } }
                .padding(.horizontal, 14).padding(.top, 12)
        }
    }

    private func chip(_ reference: Reference) -> some View {
        HStack(spacing: 6) {
            Image(systemName: reference.symbol).font(.system(size: 11, weight: .regular))
            Text(verbatim: reference.name).font(PardnerFont.ui(size: 12, weight: .semibold)).lineLimit(1).truncationMode(.middle).frame(maxWidth: 180)
            Button { model.remove(reference: reference) } label: {
                Image(systemName: "xmark").font(.system(size: 10, weight: .semibold)).frame(width: 20, height: 20).contentShape(Rectangle())
            }
            .buttonStyle(.clickable).help("Remove").accessibilityLabel("Remove \(reference.name)")
        }
        .foregroundStyle(PardnerColor.brandText).padding(.leading, 8).padding(.trailing, 2).frame(height: 24)
        .background(PardnerColor.brandSoft, in: RoundedRectangle(cornerRadius: 6))
    }
}
