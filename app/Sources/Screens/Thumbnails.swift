// The images a call returned, drawn under its line (step E2 design 3.1): one row of thumbnails, each fetched by its blob when its view first
// appears, decoded to a bounded thumbnail, kept in a cache by blob id (never the bytes), and opened in the file window by a click.
import Conversation
import DesignSystem
import Foundation
import ImageIO
import Relay
import SwiftUI
import UniformTypeIdentifiers

/// A decoded thumbnail: the bytes it came from are not kept.
final class Thumbnail: @unchecked Sendable {
    let image: CGImage
    /// The size in points a preview was drawn for (its bitmap's pixels over the scale it was made at), which the card draws it at whatever the display's scale; nil for an image.
    let points: CGSize?

    init(_ image: CGImage, points: CGSize?) {
        self.image = image
        self.points = points
    }

    convenience init(_ image: CGImage) { self.init(image, points: nil) }

    /// The longest side of a thumbnail, in pixels: the file row's image is drawn up to `PardnerMetrics.answerWidth` wide and 360 points high, a call's thumbnail 160 high.
    static let longestSide = 1024
    static let types = Set([UTType.png, .jpeg, .gif, .webP].map(\.identifier))

    /// The thumbnail of `data`, nil for a type other than PNG, JPEG, GIF and WebP, and for bytes that do not decode. The type is the one the
    /// bytes say they are (`CGImageSourceGetType`), whatever the file was named or the bot said.
    static func make(from data: Data) -> Thumbnail? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil), let type = CGImageSourceGetType(source), types.contains(type as String) else { return nil }
        let options: [CFString: Any] = [
            kCGImageSourceThumbnailMaxPixelSize: longestSide, kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true,
        ]
        return CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary).map(Thumbnail.init)
    }

    /// The extensions of the names whose file may be an image (file-viewer design, 3.5): any other name is no image row, and nothing is fetched for it.
    private static let extensions: Set<String> = ["png", "jpg", "jpeg", "gif", "webp"]

    /// Whether `name` ends in an image extension.
    static func isImageName(_ name: String) -> Bool { extensions.contains((name as NSString).pathExtension.lowercased()) }

    /// Width over height.
    var ratio: CGFloat { CGFloat(image.width) / CGFloat(max(image.height, 1)) }

    /// What the cache counts it as.
    var cost: Int { image.bytesPerRow * image.height }
}

/// The fetches and thumbnails of a pairing, by blob id and kind (an image, or one kind of preview): a fetch runs from the first time a thumbnail is asked for, once,
/// whoever asks and whenever; the thumbnail is kept in a cache that may drop it (it is then fetched again), and a verdict that the bytes cannot be read is kept. An
/// image's verdict never stands for a preview of the same blob, nor a preview for an image. A fetch the connection could not make is asked again only while a view
/// waits for the blob; when the last one leaves it stops, and a view that comes back starts it again.
@MainActor
final class ThumbnailStore {
    /// What is asked for: `kind` nil is an image, which ImageIO alone makes.
    private struct Key: Hashable {
        let blob: Data
        let kind: PreviewKind?
        /// The cache's key: the kind's byte, then the blob.
        var cache: NSData { (Data([kind?.rawValue ?? 0]) + blob) as NSData }
    }

    private let cache = NSCache<NSData, Thumbnail>()
    private var unreadable: Set<Key> = []
    private var running: [Key: Task<Thumbnail?, Never>] = [:]
    /// The views waiting for each blob now.
    private var waiting: [Key: Int] = [:]

    init() { cache.totalCostLimit = 64 << 20 }

    /// The thumbnail of `blob` in `channel`; nil when it can no longer be read, or when the caller left (its task was cancelled) before the
    /// connection could fetch it. A fetch the connection could not make is asked again after `retryAfter` while a caller waits. Only the file card passes a
    /// preview `kind` (file-viewer V4 design, 4.2): any other caller gets an image or nil, whatever the file was named.
    func thumbnail(channel: Data, blob: Data, kind: PreviewKind? = nil, fetch: @escaping @Sendable (Data, Data) async -> FetchOutcome, retryAfter: Duration) async -> Thumbnail? {
        let key = Key(blob: blob, kind: kind)
        if let kept = cache.object(forKey: key.cache) { return kept }
        if unreadable.contains(key) { return nil }
        waiting[key, default: 0] += 1
        let leaving = Leaving { [weak self] in self?.leave(key) }
        defer { leaving.now() }
        let task = running[key] ?? start(channel: channel, key: key, fetch: fetch, retryAfter: retryAfter)
        return await withTaskCancellationHandler { await task.value } onCancel: { leaving.later() }
    }

    /// The task is the store's, not the asking view's: a row that scrolls away leaves it running while another view waits.
    private func start(channel: Data, key: Key, fetch: @escaping @Sendable (Data, Data) async -> FetchOutcome, retryAfter: Duration) -> Task<Thumbnail?, Never> {
        let scale = NSScreen.main?.backingScaleFactor ?? 2
        let task = Task { [weak self] () -> Thumbnail? in
            var made: Thumbnail?
            var verdict = true
            ask: while let self {
                switch await fetch(channel, key.blob) {
                case .file(let data):
                    made = await Task.detached(priority: .userInitiated) { Thumbnail.make(from: data) ?? key.kind.flatMap { Thumbnail.preview(data, kind: $0, scale: scale) } }.value
                    break ask
                case .gone: break ask
                case .ended:
                    try? await Task.sleep(for: retryAfter)
                    if (self.waiting[key] ?? 0) == 0 {
                        verdict = false // nobody waits: nothing was learned about the image
                        break ask
                    }
                }
            }
            self?.finished(key, made, verdict: verdict)
            return made
        }
        running[key] = task
        return task
    }

    private func leave(_ key: Key) {
        let left = (waiting[key] ?? 1) - 1
        waiting[key] = left > 0 ? left : nil
    }

    private func finished(_ key: Key, _ made: Thumbnail?, verdict: Bool) {
        running[key] = nil
        if let made { cache.setObject(made, forKey: key.cache, cost: made.cost) } else if verdict { unreadable.insert(key) }
    }

    /// The cache lets every thumbnail go, as it may under memory pressure: for the tests.
    func drop() { cache.removeAllObjects() }
}

/// A caller's departure from a blob's waiters, made once: when its task is cancelled (from any thread, hopping to the main actor) or when it returns.
private final class Leaving: @unchecked Sendable {
    private let lock = NSLock()
    private var done = false
    private let leave: @MainActor () -> Void

    init(_ leave: @escaping @MainActor () -> Void) { self.leave = leave }

    private func once() -> Bool { lock.lock(); defer { lock.unlock() }; defer { done = true }; return !done }

    @MainActor func now() { if once() { leave() } }

    func later() {
        guard once() else { return }
        let leave = leave
        Task { @MainActor in leave() }
    }
}

extension FileOpener {
    /// The thumbnail of an image a call returned, or with a preview `kind` the preview of a file card, fetched through the pairing's connection; see `ThumbnailStore`.
    func thumbnail(channel: Data, blob: Data, kind: PreviewKind? = nil) async -> Thumbnail? {
        await thumbnails.thumbnail(channel: channel, blob: blob, kind: kind, fetch: fetchFile, retryAfter: retryAfter)
    }

    /// The cache drops what it holds: for the tests.
    func dropThumbnails() { thumbnails.drop() }
}

/// The row of thumbnails under a line's head.
struct ThumbnailRow: View {
    let files: [FileInfo]
    let place: FilePlace
    let opener: FileOpener
    /// The line's bot, which the file window names, and when the images came.
    let bot: Data
    let at: Date

    /// The most a thumbnail is high, in points.
    static let height: CGFloat = 160

    /// The file a click on `file` shows in the viewer: the image as a file the bot sent (#151 draws it there).
    static func content(of file: FileInfo, place: FilePlace, bot: Data, at: Date) -> FileWindowContent {
        FileWindowContent(channel: place.channel, thread: place.thread, bot: bot, source: .sent(blob: file.blob, name: file.name, size: file.size, type: file.type, at: at))
    }

    /// A call's one image read from a path that ends in an image extension is named by the path's last part (#169); any other keeps the bot's `image-<n>.<ext>`,
    /// as does a path whose last part holds a hidden or direction-changing code point (the call's path is drawn with those written as numbers).
    /// The sequence of the viewer names the image the same way, so that an arrow opens the content a click opens.
    static func titled(_ files: [FileInfo], of line: WorkLine) -> [FileInfo] {
        guard files.count == 1, let path = line.fields.path else { return files }
        let name = (path as NSString).lastPathComponent
        guard Thumbnail.isImageName(name), CodeMarks.shown(name) == name else { return files }
        return [files[0].named(name)]
    }

    var body: some View {
        HStack(alignment: .top, spacing: 8) {
            ForEach(Array(files.enumerated()), id: \.offset) { _, file in
                ThumbnailView(file: file, place: place, opener: opener, bot: bot, at: at)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// One thumbnail: a grey box while its image loads, the image once it has, and the file's card when it cannot be drawn.
struct ThumbnailView: View {
    private enum Phase { case loading, ready(Thumbnail), unreadable }

    let file: FileInfo
    let place: FilePlace
    let opener: FileOpener
    /// The line's bot, which the file window names, and when the image came.
    let bot: Data
    let at: Date
    @State private var phase = Phase.loading

    var body: some View {
        Group {
            switch phase {
            case .loading:
                RoundedRectangle(cornerRadius: PardnerMetrics.thumbnailRadius).fill(PardnerColor.surface).frame(width: ThumbnailRow.height, height: ThumbnailRow.height)
                    .overlay(RoundedRectangle(cornerRadius: PardnerMetrics.thumbnailRadius).stroke(PardnerColor.line))
            case .ready(let thumbnail):
                Button {
                    let content = ThumbnailRow.content(of: file, place: place, bot: bot, at: at)
                    opener.open(content)
                    opener.show(content)
                } label: {
                    Image(decorative: thumbnail.image, scale: 1).resizable().scaledToFit().frame(maxHeight: ThumbnailRow.height)
                        .clipShape(RoundedRectangle(cornerRadius: PardnerMetrics.thumbnailRadius))
                        .overlay(RoundedRectangle(cornerRadius: PardnerMetrics.thumbnailRadius).stroke(PardnerColor.line))
                }
                .buttonStyle(.clickable).help(file.name).accessibilityLabel(file.name)
            case .unreadable:
                // The name and a click that opens the file window, which says why the file cannot be read.
                FileRow(title: file.name, file: file, bot: bot, at: at, place: place, opener: opener, asImage: false)
            }
        }
        // Started the first time the view appears; a view that comes back finds the fetch or the thumbnail the opener kept.
        .task(id: file.blob) {
            phase = .loading
            let thumbnail = await opener.thumbnail(channel: place.channel, blob: file.blob)
            // A cancelled task still resumes when its blob's fetch ends: the view now shows another file, or its new task has the answer.
            guard !Task.isCancelled else { return }
            phase = thumbnail.map(Phase.ready) ?? .unreadable
        }
    }
}

/// A file row whose bytes are an image (file-viewer design, 3.5; #162): the name line, whose `\u{25BE}` folds the image away, and the image under it, as wide as
/// an answer allows and at most `maxHeight` high; a click on the image shows the viewer. A grey box of that height stands while the bytes load, and a file
/// whose bytes are no image, or do not decode, is the icon row.
struct ImageFileRow: View {
    private enum Phase { case loading, ready(Thumbnail), unreadable }

    /// The most the image is high, in points.
    static let maxHeight: CGFloat = 360

    let title: String
    let file: FileInfo
    let bot: Data
    let at: Date
    let place: FilePlace
    let opener: FileOpener
    /// A key in it is an image folded away: the state of the app's run, which a restart draws open.
    var blocks: OpenBlocks = .shared
    @State private var phase = Phase.loading

    var body: some View {
        let key = LongBlock.key(of: file)
        Group {
            switch phase {
            case .loading:
                VStack(alignment: .leading, spacing: 4) {
                    nameLine(folded: nil, key: key)
                    // A row folded before (a fetch after an eviction, a row scrolled back) keeps the height it had folded: no box under its name line.
                    if !blocks.isOpen(key) {
                        RoundedRectangle(cornerRadius: PardnerMetrics.thumbnailRadius).fill(PardnerColor.surface)
                            .frame(maxWidth: PardnerMetrics.answerWidth, minHeight: Self.maxHeight, maxHeight: Self.maxHeight)
                            .overlay(RoundedRectangle(cornerRadius: PardnerMetrics.thumbnailRadius).stroke(PardnerColor.line))
                    }
                }
            case .ready(let thumbnail):
                let folded = blocks.isOpen(key)
                VStack(alignment: .leading, spacing: 4) {
                    nameLine(folded: folded, key: key)
                    if !folded {
                        Button {
                            let content = ThumbnailRow.content(of: file, place: place, bot: bot, at: at)
                            opener.open(content)
                            opener.show(content)
                        } label: {
                            // The width bounds the height (a ratio and a most width), so that a view with room to spare is no taller than its image.
                            Image(decorative: thumbnail.image, scale: 1).resizable().aspectRatio(thumbnail.ratio, contentMode: .fit)
                                .frame(maxWidth: min(PardnerMetrics.answerWidth, CGFloat(thumbnail.image.width), Self.maxHeight * thumbnail.ratio), alignment: .leading)
                                .clipShape(RoundedRectangle(cornerRadius: PardnerMetrics.thumbnailRadius))
                                .overlay(RoundedRectangle(cornerRadius: PardnerMetrics.thumbnailRadius).stroke(PardnerColor.line))
                        }
                        .buttonStyle(.clickable).help(file.name).accessibilityLabel(file.name)
                    }
                }
            case .unreadable:
                FileRow(title: title, file: file, bot: bot, at: at, place: place, opener: opener, asImage: false)
            }
        }
        .task(id: file.blob) {
            // A row reused for another file must not draw the old image under the new name while the fetch runs.
            phase = .loading
            let thumbnail = await opener.thumbnail(channel: place.channel, blob: file.blob)
            // A cancelled task still resumes when the old blob's fetch ends (the store does not stop it): it must not write that image under the new name.
            guard !Task.isCancelled else { return }
            phase = thumbnail.map(Phase.ready) ?? .unreadable
        }
    }

    /// The title, the size and, once the image is known, the `\u{25BE}` that folds it; the whole line is the control.
    private func nameLine(folded: Bool?, key: String) -> some View {
        let line = HStack(spacing: 6) {
            if let folded {
                Image(systemName: "chevron.down").font(.system(size: 10, weight: .semibold)).rotationEffect(.degrees(folded ? -90 : 0)).accessibilityHidden(true)
            }
            Text(verbatim: FileRow.shownTitle(title)).font(PardnerFont.mono(size: 13, weight: .regular))
            Text(verbatim: ByteCountFormatter.string(fromByteCount: Int64(file.size), countStyle: .file)).font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted)
        }
        return Group {
            if let folded {
                Button { blocks.toggle(key) } label: { line }.buttonStyle(.clickable).accessibilityLabel(folded ? "Show image" : "Hide image")
            } else {
                line
            }
        }
    }
}
