// The views that draw a file (file-viewer design, 3.1 to 3.3): an image in a scroll view that magnifies, Quick Look from a temporary file, the temporary
// file and its owner, and Save.
import AppKit
import CoreServices
import ImageIO
import QuickLookUI
import SwiftUI

/// The temporary file Quick Look draws (design 3.2): `<bundle id>-viewer/<16 random bytes in hex>/<name>`, the folders `0700`, the file `0600`. Its
/// folder goes when the last holder lets it go: every way the drawn form is dropped removes the file.
final class ViewerFile: Sendable, Equatable {
    let url: URL
    private let folder: URL

    private init(url: URL, folder: URL) { (self.url, self.folder) = (url, folder) }

    deinit { try? FileManager.default.removeItem(at: folder) }

    static func == (a: ViewerFile, b: ViewerFile) -> Bool { a === b }

    /// The app's folder in the temporary folder; named by the bundle id so that Pardner and Pardner Dev, which share `$TMPDIR`, never sweep each other.
    static func root(bundleID: String? = Bundle.main.bundleIdentifier, in base: URL = FileManager.default.temporaryDirectory) -> URL {
        base.appending(path: "\(bundleID ?? "pardner")-viewer", directoryHint: .isDirectory)
    }

    /// `data` written under `name` in a folder of its own; nil when it cannot be written (a full disk, a name the file system refuses).
    static func make(name: String, data: Data, in root: URL) -> ViewerFile? {
        let files = FileManager.default
        let folder = root.appending(path: (0..<16).map { _ in String(format: "%02x", UInt8.random(in: 0...255)) }.joined(), directoryHint: .isDirectory)
        do {
            try files.createDirectory(at: root, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
            try files.createDirectory(at: folder, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
        } catch { return nil }
        let url = folder.appending(path: fileName(name), directoryHint: .notDirectory)
        // `createFile` takes the mode; `Data.write(options: .atomic)` would leave 0644.
        guard files.createFile(atPath: url.path, contents: data, attributes: [.posixPermissions: 0o600]) else {
            try? files.removeItem(at: folder)
            return nil
        }
        return ViewerFile(url: url, folder: folder)
    }

    static func sweep(_ root: URL) { try? FileManager.default.removeItem(at: root) }

    /// The file's last path part, cut to 255 UTF-8 bytes keeping its extension (as `fit` of `src/chat/relay/attachments.ts`); `file` when nothing is left.
    static func fileName(_ name: String) -> String {
        let last = name.split(separator: "/").last(where: { $0 != "." }).map(String.init) ?? ""
        if last.isEmpty || last == ".." { return "file" }
        guard last.utf8.count > 255 else { return last }
        var ext = (last as NSString).pathExtension.isEmpty ? "" : "." + (last as NSString).pathExtension
        if ext.utf8.count >= 255 { ext = "" }
        var room = 255 - ext.utf8.count, stem = ""
        for char in last.dropLast(ext.count) {
            room -= String(char).utf8.count
            if room < 0 { break }
            stem.append(char)
        }
        return stem + ext
    }
}

extension FileContent {
    /// Where an image is decoded to: at most this many pixels a side.
    static let imageSide = 4096

    /// The image `data` is, by the type its bytes say (`CGImageSourceGetType`, whatever the file was named): a GIF of several frames drawn from
    /// `NSImage(data:)`, whose bitmap keeps its frames so `NSImageView` animates it (ImageIO's thumbnail keeps one); any other, and a GIF over the
    /// bound, as one frame decoded down to the bound. Nil for another type and for bytes that do not decode.
    static func image(from data: Data) -> NSImage? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil), let type = CGImageSourceGetType(source), Thumbnail.types.contains(type as String) else { return nil }
        let size = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any]
        let side = max(size?[kCGImagePropertyPixelWidth] as? Int ?? .max, size?[kCGImagePropertyPixelHeight] as? Int ?? .max)
        if (type as String) == "com.compuserve.gif", CGImageSourceGetCount(source) > 1, side <= imageSide { return NSImage(data: data) }
        let options: [CFString: Any] = [kCGImageSourceThumbnailMaxPixelSize: imageSide, kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true]
        return CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary).map { NSImage(cgImage: $0, size: NSSize(width: $0.width, height: $0.height)) }
    }
}

/// An image in a scroll view that magnifies from 0.1 to 8 (pinch), centred, fitted to the view when it is larger, animated when it has frames.
struct ImageFileView: NSViewRepresentable {
    let image: NSImage
    /// The bar's zoom: the magnification, which a pinch and the fit write back.
    @Binding var magnification: CGFloat

    /// A clip view that centres a document smaller than itself.
    final class CentringClipView: NSClipView {
        override func constrainBoundsRect(_ proposed: NSRect) -> NSRect {
            var rect = super.constrainBoundsRect(proposed)
            guard let document = documentView else { return rect }
            if rect.width > document.frame.width { rect.origin.x = document.frame.midX - rect.width / 2 }
            if rect.height > document.frame.height { rect.origin.y = document.frame.midY - rect.height / 2 }
            return rect
        }
    }

    final class Scroll: NSScrollView {
        var fitted = false
        /// Told the magnification each time the view changes it itself (a pinch, the fit to the view).
        var magnified: ((CGFloat) -> Void)?
        /// The bar's zoom as of the last update, so that only a change of it is applied: a stale update never undoes what the view has just told.
        var seen: CGFloat = 1

        override init(frame: NSRect) {
            super.init(frame: frame)
            NotificationCenter.default.addObserver(self, selector: #selector(pinched), name: NSScrollView.didEndLiveMagnifyNotification, object: self)
        }

        required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

        /// The size the view was last fitted at and the magnification the fit gave: a view that grows or shrinks while it still shows that magnification (the owner
        /// has not zoomed) is fitted again, as when the viewer's thread panel closes.
        private var fit: (size: NSSize, magnification: CGFloat)?

        override func layout() {
            super.layout()
            guard bounds.width > 0, bounds.height > 0, let document = documentView, document.frame.width > 0, document.frame.height > 0 else { return }
            if fitted, let fit, bounds.size == fit.size || abs(magnification - fit.magnification) > 0.001 { return }
            fitted = true
            magnification = min(1, bounds.width / document.frame.width, bounds.height / document.frame.height)
            fit = (bounds.size, magnification)
            magnified?(magnification)
        }

        /// A pinch ended: `didEndLiveMagnifyNotification` is the documented way to learn of one (`setMagnification(_:centeredAt:)` is not called for it).
        @objc private func pinched(_ note: Notification) {
            magnified?(magnification)
        }
    }

    func makeNSView(context: Context) -> Scroll {
        let scroll = Scroll()
        scroll.contentView = CentringClipView()
        scroll.allowsMagnification = true
        scroll.minMagnification = 0.1
        scroll.maxMagnification = 8
        scroll.drawsBackground = false
        scroll.hasVerticalScroller = true
        scroll.hasHorizontalScroller = true
        // A scroll bar set to show always takes room beside the fitted image and would show with nothing to scroll (the maintainer's screenshot, 2026-11-30).
        scroll.autohidesScrollers = true
        scroll.documentView = NSImageView(frame: NSRect(origin: .zero, size: image.size))
        update(scroll)
        return scroll
    }

    /// A view SwiftUI keeps for another file takes that file's image; a change of the bar's zoom is applied.
    func updateNSView(_ scroll: Scroll, context: Context) {
        let binding = $magnification
        scroll.magnified = { value in Task { @MainActor in binding.wrappedValue = value } } // never inside a SwiftUI update
        if (scroll.documentView as? NSImageView)?.image !== image {
            update(scroll)
            scroll.fitted = false
            scroll.needsLayout = true
        } else if scroll.fitted, abs(magnification - scroll.seen) > 0.001 {
            scroll.magnification = magnification // posts no end-of-pinch notification, so it is not told back
        }
        scroll.seen = magnification
    }

    private func update(_ scroll: Scroll) {
        guard let view = scroll.documentView as? NSImageView else { return }
        view.image = image
        view.animates = true
        view.frame = NSRect(origin: .zero, size: image.size)
    }
}

/// The SDK header asks for `close()` on a Quick Look view that is done, but QuickLookUI aborts on one that is not in a window that is open ("should be
/// activated before being deactivated", macOS 27.2). A removed view is closed while its window is still open; a window that closes detaches its views
/// only afterwards, so the view closes on the window's `willCloseNotification` too, once.
final class ClosingPreviewView: QLPreviewView {
    /// Whether `close()` was called: a closed view is never given an item (`QuickLookFileView.updateNSView`).
    private(set) var closed = false
    private var observer: NSObjectProtocol?

    private func shut() {
        guard !closed else { return }
        closed = true
        close()
    }

    override func viewWillMove(toWindow newWindow: NSWindow?) {
        if let observer { NotificationCenter.default.removeObserver(observer) }
        observer = nil
        if newWindow == nil, window != nil { shut() }
        if let newWindow {
            observer = NotificationCenter.default.addObserver(forName: NSWindow.willCloseNotification, object: newWindow, queue: nil) { [weak self] _ in
                MainActor.assumeIsolated { self?.shut() }
            }
        }
        super.viewWillMove(toWindow: newWindow)
    }
}

struct QuickLookFileView: NSViewRepresentable {
    let file: ViewerFile

    func makeNSView(context: Context) -> QLPreviewView {
        let view = ClosingPreviewView(frame: .zero, style: .normal) ?? ClosingPreviewView()
        view.previewItem = file.url as NSURL
        return view
    }

    /// A closed view is left as it is: `close()` sets its item to nil, and SwiftUI updates it once more before it removes it (the window closed first), where
    /// `setPreviewItem:` aborts the process (macOS 27.2; file-viewer design, 3.4, revision 6).
    func updateNSView(_ view: QLPreviewView, context: Context) {
        if (view as? ClosingPreviewView)?.closed == true { return }
        if (view.previewItem as? NSURL) as URL? != file.url { view.previewItem = file.url as NSURL }
    }
}

enum FileSave {
    /// Writes `data` to `url` with no exec bit, then marks it as downloaded (`kLSQuarantineTypeOtherDownload`, agent `Pardner`): Gatekeeper asks before a
    /// saved app runs. Nothing received in a chat is started from Pardner, so the exec bit stays off. A replaced file keeps its mode, without the exec bits
    /// (a new file gets the umask's mode). The file is written and marked in a temporary folder on the target's volume and only then renamed over it, so a file
    /// that cannot be marked leaves the replaced file as it was and no unmarked file behind.
    static func write(_ data: Data, to url: URL) throws {
        let files = FileManager.default
        let before = try? files.attributesOfItem(atPath: url.path)[.posixPermissions] as? Int
        // On the target's volume, so the rename below is atomic.
        let folder = try files.url(for: .itemReplacementDirectory, in: .userDomainMask, appropriateFor: url, create: true)
        defer { try? files.removeItem(at: folder) }
        var staged = folder.appendingPathComponent(url.lastPathComponent)
        try data.write(to: staged)
        let written = try files.attributesOfItem(atPath: staged.path)[.posixPermissions] as? Int ?? 0o644
        try files.setAttributes([.posixPermissions: (before ?? written) & ~0o111], ofItemAtPath: staged.path)
        var values = URLResourceValues()
        values.quarantineProperties = [kLSQuarantineTypeKey as String: kLSQuarantineTypeOtherDownload, kLSQuarantineAgentNameKey as String: "Pardner"]
        try staged.setResourceValues(values)
        // `rename(2)`, not `replaceItemAt`: that one keeps the replaced file's mode by default, exec bit included.
        guard rename(staged.path, url.path) == 0 else {
            let why = POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO)
            throw CocoaError(.fileWriteUnknown, userInfo: [NSFilePathErrorKey: url.path, NSUnderlyingErrorKey: why])
        }
    }

    /// The save panel, named after the file; a failed write is shown to the owner.
    @MainActor static func present(name: String, data: Data) {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = ViewerFile.fileName(name)
        guard panel.runModal() == .OK, let url = panel.url else { return }
        do { try write(data, to: url) } catch { NSAlert(error: error).runModal() }
    }
}
