// What the file window holds (file-content design, 3.3, 3.6 and 3.7): a click on a call's path is a hidden prompt to the call's bot, whose
// answer carries the file; a file row names its file in its own message. Either way the bytes are fetched whole and drawn in the window.
import AppKit
import Conversation
import Foundation
import Observation
import Relay
import UniformTypeIdentifiers

/// What a file window shows, by value: the channel, the thread, the bot and one file. A path stands for one window per thread, whichever line
/// it was clicked on.
public struct FileWindowContent: Codable, Hashable, Sendable {
    public enum Source: Codable, Hashable, Sendable {
        /// A call's path, as the agent wrote it: asked of the bot.
        case path(String)
        /// A file row's blob, from the message that carries it.
        case sent(blob: Data, name: String, size: Int, type: String, at: Date)
    }

    /// The channel the blob is fetched from: the thread's channel, or the Panels channel when `about` is set.
    let channel: Data
    /// The thread's key; empty when `about` is set, as the Panels channel has no threads.
    let thread: String
    let bot: Data
    let source: Source
    /// Set for a file the Files panel opens: what the request is about, sent through the Panels channel (files and GitHub panels design, section 5).
    var about: PanelAbout?

    /// The channel and the thread key the file belongs to as the owner sees it: the ones `about` names, not the Panels channel the bytes travel in.
    var home: (channel: Data, thread: String) { about.map { ($0.channel, $0.thread ?? "") } ?? (channel, thread) }
}

/// What a panel request is about: a channel, and a thread of it when one is open. The bot serves it only for a channel it holds a record of.
public struct PanelAbout: Codable, Hashable, Sendable {
    let channel: Data
    let thread: String?

    /// The `about` field of the request's content: ids in lowercase hex.
    var fields: [String: String] {
        var fields = ["channel": channel.map { String(format: "%02x", $0) }.joined()]
        if let thread { fields["thread"] = thread }
        return fields
    }
}

/// What the file window says, from the bot's answer and the fetch (design 3.7).
enum FileState {
    case waiting(bot: String)
    case opening(name: String)
    case message(String)
    case unreadable
    case file(FileShown)
}

struct FileShown {
    let name: String
    /// What the header names: the path asked, or the file row's title.
    let title: String
    let size: Int
    let type: String
    let readAt: Date
    /// The file's change time, when it is after the line's end.
    let changed: Date?
    let content: FileContent
}

/// Where a fetch stands; `stamp` is the answer it was started for, so a newer click's answer never lands on an older fetch.
enum FileFetch {
    case idle
    case loading(stamp: Int)
    case failed(stamp: Int)
    case done(stamp: Int, FileContent)

    var stamp: Int? {
        switch self {
        case .idle: nil
        case .loading(let s), .failed(let s), .done(let s, _): s
        }
    }
}

enum FileWords {
    static let unreadable = "This file can no longer be read."
    static func restarted(_ bot: String) -> String { "\(bot) restarted before sending the file. Click the path again." }
    static func notRead(_ bot: String) -> String { "\(bot) could not read the request. Click the path again." }
    static let notSent = "The request could not be sent. Click the path again."
}

enum FileStates {
    /// The window's state: `answer` is the bot's newest word to the click (nil for a file row), `lineEnd` the line's closing time.
    static func state(_ content: FileWindowContent, answer: OpenAnswer?, fetch: FileFetch, bot: String, lineEnd: Date?, notSent: Bool) -> FileState {
        switch content.source {
        case .sent(_, let name, let size, let type, let at):
            return fetched(fetch, stamp: 0, name: name, title: name, size: size, type: type, readAt: at, changed: nil)
        case .path(let path):
            if notSent, answer == nil || answer == .sent { return .message(FileWords.notSent) }
            switch answer {
            case nil, .sent?, .started?: return .waiting(bot: bot)
            case .cut?: return .message(FileWords.restarted(bot))
            case .notRead?: return .message(FileWords.notRead(bot))
            case .refused(let sentence)?: return sentence.isEmpty ? .unreadable : .message(sentence)
            case .file(let info, let modified, let at, let position)?:
                let changed = modified.flatMap { m in lineEnd.map { m > $0 } == true ? m : nil }
                return fetched(fetch, stamp: position, name: info.name, title: path, size: info.size, type: info.type, readAt: at, changed: changed)
            }
        }
    }

    private static func fetched(_ fetch: FileFetch, stamp: Int, name: String, title: String, size: Int, type: String, readAt: Date, changed: Date?) -> FileState {
        guard fetch.stamp == stamp else { return .opening(name: name) }
        switch fetch {
        case .done(_, let content): return .file(FileShown(name: name, title: title, size: size, type: type, readAt: readAt, changed: changed, content: content))
        case .failed: return .unreadable
        case .idle, .loading: return .opening(name: name)
        }
    }

    /// The link on a call's line: its path, when the call is done and the bot is one of the viewer's own (invariant 1). A running, failed or cut line has none.
    static func path(of line: WorkLine, ownBot: Bool) -> String? {
        ownBot && line.fields.status == .complete ? line.fields.path : nil
    }
}

/// How a window draws a file's bytes (file-viewer design, 3.1): the bytes decide, in the order of the cases.
enum FileContent: Equatable {
    case image(NSImage)
    case markdown(String)
    case text(String)
    /// A file Quick Look draws, written to a temporary file that goes with this value.
    case quickLook(ViewerFile)
    /// The name card: a type nothing here draws, or a file that could not be written.
    case other

    /// By the bytes: an image ImageIO reads, then UTF-8 text with no NUL (Markdown by the name's ending), then Quick Look from a temporary file in
    /// `root`. A Markdown file over what `MarkdownView` reads is drawn as text: past that bound it would be one SwiftUI `Text`, rebuilt at every
    /// message the relay delivers. A web type (HTML, SVG, a web archive) that is not UTF-8 text, and a file that cannot be written, get the name card.
    init(name: String, data: Data, viewer root: URL = ViewerFile.root()) {
        if let image = Self.image(from: data) { self = .image(image); return }
        if !data.contains(0), let text = String(validating: data, as: UTF8.self) {
            let lower = name.lowercased()
            let markdown = lower.hasSuffix(".md") || lower.hasSuffix(".markdown")
            self = markdown && text.utf8.count <= CodeSpans.most ? .markdown(text) : .text(text)
            return
        }
        if !Self.isWeb(ViewerFile.fileName(name)), let file = ViewerFile.make(name: name, data: data, in: root) { self = .quickLook(file) } else { self = .other }
    }

    /// The types `Web.qlgenerator` serves (`qlmanage -m plugins`, 2026-11-29).
    private static let webTypes = [UTType.html, UTType("public.xhtml"), .svg, UTType("com.apple.webarchive")].compactMap { $0 }

    /// `name` is the one the file is written under (`ViewerFile.fileName`), so that `page.html/.` is judged as the `page.html` Quick Look is given.
    private static func isWeb(_ name: String) -> Bool {
        UTType(filenameExtension: (name as NSString).pathExtension).map { type in webTypes.contains { type.conforms(to: $0) } } ?? false
    }
}

@MainActor @Observable
public final class FileOpener {
    private struct Session {
        /// The click this state belongs to: what an earlier click's send writes is dropped.
        var generation: Int
        /// How many times a fetch a view abandoned was reset, which another view of the session starts again from (`Wanted`).
        var restarts = 0
        var prompt: MessageRef?
        var notSent = false
        /// The end of the line the latest click was on.
        var lineEnd: Date?
        var fetch = FileFetch.idle
        /// The fetched bytes while the file is shown, which Save writes (one copy, beside the drawn form).
        var bytes: Data?
        /// A panel's answer once the messages that held it are deleted (design, D4): the window keeps what it read.
        var kept: OpenAnswer?
    }

    let conversation: ConversationModel
    let devices: DevicesModel
    let send: ComposerSender
    /// The Panels channel's guard: a request about a channel goes to it only while the person is its one member (R3-6). Nil sends none.
    var panels: PanelsChannel? {
        didSet { panels?.lateReplyPrompts = { [weak self] in self?.supersededPrompts ?? [] } }
    }
    /// Deletes messages of a channel: the device that made a panel's request deletes it, and the bot's answers to it, once it has read them (design, D4). Deletes none by default.
    var delete: @MainActor (Data, [MessageRef]) async -> Void = { _, _ in }
    /// How long a fetch the connection could not make waits before it asks again.
    var retryAfter = Duration.seconds(3)
    /// Where Quick Look's temporary files go (`ViewerFile`); the tests use a folder of their own.
    var viewerRoot = ViewerFile.root()
    /// How fetched bytes are drawn, off the main actor; a seam for the tests.
    var classify: @Sendable (String, Data, URL) -> FileContent = { FileContent(name: $0, data: $1, viewer: $2) }
    let fetchFile: @Sendable (Data, Data) async -> FetchOutcome
    /// The thumbnails of the images calls returned, by blob id (step E2 design 3.1); `Thumbnails.swift` is its reader.
    let thumbnails = ThumbnailStore()
    private var sessions: [FileWindowContent: Session] = [:]
    /// The tokens that hold a session open (design 3.4): the overlay's, the windows', and one added for a window `openWindow` is about to make.
    private struct Holds { var overlay = 0, windows = 0, pending = 0 }
    private var holds: [FileWindowContent: Holds] = [:]
    /// The file the viewer shows over the main window.
    public private(set) var shown: FileWindowContent?
    private var counter = 0
    /// The names the relay refused while a click's send was in flight, by channel: an item may be refused before its send returns its name.
    private var refused: [Data: Set<Data>] = [:]
    private var sendsInFlight = 0
    /// The panel requests a newer one replaced (a second click, a Refresh, a place left) that the reading does not hold yet: each goes with its answers once it does
    /// (design, section 4 and D4). The echo of a request comes before the bot's start and its answer, so the first deletion finds the request alone: the entry stays until
    /// the bot's answer is final, and what the bot sends meanwhile goes too (issue #357, R1). An entry whose request was never held stays however many there are: each is
    /// one request the outbox holds (a move or a refresh of the owner's makes one), and one the relay refuses leaves it (`take(undelivered:)`). A bot that never answers
    /// never ends its entry once its request was deleted: `supersededMost` bounds those.
    private struct Superseded {
        let channel: Data
        let prompt: MessageRef
        /// The bot the request went to, once the reading held the request and the first deletion was made; nil before.
        var bot: Data?
        /// What was deleted of it already.
        var deleted: Set<MessageRef> = []
    }

    private var superseded: [Superseded] = []
    /// The most entries kept once their request was deleted: a card moved with the arrow held makes one for each step, and a bot answers in order, so the newest are the ones
    /// still waited for. The oldest goes first; its late answer then stays on the relay, as it did before this was kept at all.
    static let supersededMost = 32
    /// Whether a watch of the reading is armed (`watch`).
    @ObservationIgnored private var watching = false
    /// The panels' exchanges, which the relay's refusals are told to as well.
    private struct Listener { weak var listener: (any UndeliveredListener)? }
    @ObservationIgnored private var listeners: [Listener] = []

    /// An opener over the reading, the devices, the composers' sender and the connection's fetch.
    public init(conversation: ConversationModel, devices: DevicesModel, send: @escaping ComposerSender, fetch: @escaping @Sendable (Data, Data) async -> FetchOutcome) {
        (self.conversation, self.devices, self.send, fetchFile) = (conversation, devices, send, fetch)
    }

    /// Whether `bot` is one of the person's own bots that can still answer.
    func isOwnBot(_ bot: Data) -> Bool { devices.state.rows.contains { $0.id == bot && $0.kind == .bot && $0.active } }

    /// Whether `device` is an active row of the account's device list, an app or a bot: the owner's own devices, never another member's (file-viewer V4 design, 3).
    func isOwnDevice(_ device: Data) -> Bool { devices.state.rows.contains { $0.id == device && $0.active } }

    /// The path a call's line links to, or nil.
    func link(for line: WorkLine) -> String? { FileStates.path(of: line, ownBot: isOwnBot(line.ref.device)) }

    /// A click on a path, or on a file row: the session starts, or starts again (a click on an open viewer asks the bot again; a file row's bytes
    /// already held stay), then the caller shows it. It adds no token: the views that draw the session hold it. The task ends when the prompt is queued.
    @discardableResult
    public func open(_ content: FileWindowContent, lineEnd: Date? = nil) -> Task<Void, Never> {
        counter += 1
        let generation = counter
        guard case .path(let path) = content.source else {
            // A file row's bytes held, or on their way, stay: only a failed or idle fetch starts again.
            switch sessions[content]?.fetch {
            case .done?, .loading?: break
            default: sessions[content] = Session(generation: generation)
            }
            return Task {}
        }
        if content.about != nil, let old = sessions[content], old.kept == nil, let prompt = old.prompt { supersede(channel: content.channel, prompt: prompt) }
        sessions[content] = Session(generation: generation, lineEnd: lineEnd)
        guard let device = devices.state.rows.first(where: \.isThisMac)?.id else {
            sessions[content]?.notSent = true
            return Task {}
        }
        // A panel's request has no thread header: the place it asks about is in its `about`. A click on a call's path is the thread's.
        let body = content.about.map { ComposerModel.body(prompt: true, text: "/open " + path, open: true, panel: "open", about: $0) }
            ?? ComposerModel.body(prompt: true, text: "/open " + path, open: true)
        let root = content.about == nil ? MessageRef(id: content.thread).map { MessageReference(device: $0.device, name: $0.name) } : nil
        let draft = OutboxDraft(kind: 2, to: content.bot, thread: root, content: body)
        let (channel, send, panels, asked) = (content.channel, send, panels, content.about != nil)
        // A bot of today serves the panel only when its profile says so (CR2): any other gets nothing that it would refuse or take for a prompt.
        let serves = !asked || conversation.reading.profiles[content.bot]?.serves("files") == true
        sendsInFlight += 1
        return Task { [weak self] in
            var allowed = serves
            if asked, serves { allowed = await panels?.allows(channel) ?? false }
            let outcome = allowed ? try? await send(channel, draft) : nil
            guard let self else { return }
            sendsInFlight -= 1
            defer { if sendsInFlight == 0 { refused = [:] } } // a name matters only to a send that has not checked it yet
            guard sessions[content]?.generation == generation else {
                // A newer click took the session while this send was in flight: its request is no one's now.
                if asked, sessions[content] != nil, case .queued(let name)? = outcome, refused[channel]?.contains(name) != true { supersede(channel: channel, prompt: MessageRef(device: device, name: name)) }
                return
            }
            if case .queued(let name)? = outcome, refused[channel]?.contains(name) != true {
                sessions[content]?.prompt = MessageRef(device: device, name: name)
            } else {
                sessions[content]?.notSent = true
            }
        }
    }

    /// The relay refused these items (`ChannelsState.undelivered`): a click among them was not delivered.
    func take(undelivered: [Data: [OutboxItemRow]]) {
        for (channel, rows) in undelivered {
            let names = Set(rows.map(\.name))
            if sendsInFlight > 0 { refused[channel, default: []].formUnion(names) }
            for (content, session) in sessions where content.channel == channel {
                if let prompt = session.prompt, names.contains(prompt.name) { sessions[content]?.notSent = true }
            }
        }
        // A request the relay refused is never read: nothing is left to delete or to wait for.
        superseded.removeAll { entry in entry.bot == nil && undelivered[entry.channel]?.contains { $0.name == entry.prompt.name } == true }
        for held in listeners { held.listener?.take(undelivered: undelivered) }
    }

    /// An exchange of a panel to tell of the requests the relay refused.
    func listen(_ listener: any UndeliveredListener) {
        listeners.removeAll { $0.listener == nil }
        listeners.append(Listener(listener: listener))
    }

    /// Sends a request of the Files panel and gives its outbox name; nil when the call queued nothing or the relay refused the item before the call returned its name.
    func queue(_ channel: Data, _ draft: OutboxDraft) async -> Data? {
        sendsInFlight += 1
        let outcome = try? await send(channel, draft)
        sendsInFlight -= 1
        defer { if sendsInFlight == 0 { refused = [:] } }
        guard case .queued(let name)? = outcome, refused[channel]?.contains(name) != true else { return nil }
        return name
    }

    /// The viewer shows `content` over the main window, or closes (Close, `Esc`, a change of channel).
    func show(_ content: FileWindowContent) { shown = content }
    func hide() { shown = nil }
    /// The overlay for `content` appeared: it takes a token. With no session (the main window was closed and came back) it clears `shown` instead.
    func overlayAppeared(_ content: FileWindowContent) {
        if sessions[content] != nil { holds[content, default: Holds()].overlay += 1 } else if shown == content { shown = nil }
    }

    func overlayGone(_ content: FileWindowContent) { give(content, \.overlay) }
    func windowGone(_ content: FileWindowContent) { give(content, \.windows) }
    /// A window of `content` appeared: it takes the pending token, else one of its own when the session exists. False, and no token, for a restored
    /// or stray window, which dismisses itself.
    func windowAppeared(_ content: FileWindowContent) -> Bool {
        var held = holds[content] ?? Holds()
        guard held.pending > 0 || sessions[content] != nil else { return false }
        (held.pending, held.windows) = (max(0, held.pending - 1), held.windows + 1)
        holds[content] = held
        return true
    }

    /// Open in a window: a window of the content that holds a token is only brought forward by `open` (`openWindow`); otherwise a pending token
    /// holds the session for the window about to appear, whichever of the two views' callbacks runs first. The viewer closes either way.
    func openInWindow(_ content: FileWindowContent, using open: () -> Void) {
        if holds[content]?.windows ?? 0 == 0, sessions[content] != nil { holds[content, default: Holds()].pending += 1 }
        open()
        shown = nil
    }

    /// A token given back; the last one ends the session, and its bytes and temporary file go.
    private func give(_ content: FileWindowContent, _ token: WritableKeyPath<Holds, Int>) {
        guard var held = holds[content], held[keyPath: token] > 0 else { return }
        held[keyPath: token] -= 1
        holds[content] = held.overlay + held.windows + held.pending > 0 ? held : nil
        if holds[content] == nil { sessions[content] = nil }
    }

    func hasSession(_ content: FileWindowContent) -> Bool { sessions[content] != nil }

    /// How many refused names are held: for the tests.
    var refusedKept: Int { refused.values.reduce(0) { $0 + $1.count } }

    /// The name of the prompt the latest click queued, once it has: for the tests of which click a send belongs to.
    func promptName(of content: FileWindowContent) -> Data? { sessions[content]?.prompt?.name }

    /// The fetched bytes of the file the window shows, which Save writes.
    func bytes(of content: FileWindowContent) -> Data? { sessions[content]?.bytes }

    /// At launch, before any window draws, and when the app quits: the viewer's temporary files go.
    public static func sweepViewerFiles() { ViewerFile.sweep(ViewerFile.root()) }

    private func answer(of content: FileWindowContent) -> OpenAnswer? {
        if let kept = sessions[content]?.kept { return kept }
        guard let prompt = sessions[content]?.prompt else { return nil }
        let channel = conversation.reading.channels[content.channel]
        return (content.about == nil ? channel?.opens[prompt] : channel?.panels[prompt])?.answer
    }

    /// The device that asked deletes the panel request `prompt` of `channel` and what its bot sent to it (design, D4): the answer is read, with its bytes when it had any.
    func discard(channel: Data, prompt: MessageRef) {
        guard let request = conversation.reading.channels[channel]?.panels[prompt] else { return }
        remove([prompt] + request.replies, from: channel)
    }

    private func remove(_ refs: [MessageRef], from channel: Data) {
        let delete = delete
        Task { await delete(channel, refs) }
    }

    /// A panel request nobody waits for any more: it and the bot's answers to it are deleted as soon as the reading holds it, when the answer need not be read.
    func supersede(channel: Data, prompt: MessageRef) {
        superseded.append(Superseded(channel: channel, prompt: prompt))
        sweep()
    }

    /// What the bot of `entry` sent to its request, as the reading holds it. Read from the channel's messages, not from `panels`: a deletion reads the channel again without the
    /// request, and what comes after it is found all the same.
    private func replies(to entry: Superseded) -> [Message] {
        guard let bot = entry.bot else { return [] }
        return (conversation.reading.channels[entry.channel]?.messages ?? []).filter { $0.re == entry.prompt && $0.sender == bot && (3...7).contains($0.kind) }
    }

    /// Deletes the superseded requests the reading holds now, and what their bots sent since; an entry ends with the bot's final word (an answer, a restart or a not-read).
    func sweep() {
        var kept: [Superseded] = []
        var changed = false
        for var entry in superseded {
            if entry.bot == nil {
                guard let request = conversation.reading.channels[entry.channel]?.panels[entry.prompt] else { kept.append(entry); continue }
                changed = true
                let refs = [entry.prompt] + request.replies
                remove(refs, from: entry.channel)
                // A request that names no bot has no one to wait for.
                guard let bot = request.prompt.to else { continue }
                (entry.bot, entry.deleted) = (bot, Set(refs))
            }
            let sent = replies(to: entry)
            let fresh = sent.map(\.ref).filter { !entry.deleted.contains($0) }
            if !fresh.isEmpty {
                changed = true
                entry.deleted.formUnion(fresh)
                remove(fresh, from: entry.channel)
            }
            // The bot's last word is any answer, restart or not-read of its own, whatever its body (`replies(to:)` picks the same kinds).
            if sent.contains(where: { (5...7).contains($0.kind) }) { changed = true } else { kept.append(entry) }
        }
        if changed { superseded = cappedDeleted(kept) }
        watch()
    }

    /// `entries` without the oldest of those whose request was deleted, down to `supersededMost`; one never held is never dropped.
    private func cappedDeleted(_ entries: [Superseded]) -> [Superseded] {
        var excess = entries.filter { $0.bot != nil }.count - Self.supersededMost
        return entries.filter { entry in
            guard excess > 0, entry.bot != nil else { return true }
            excess -= 1
            return false
        }
    }

    /// While an entry waits, sweeps whenever the reading changes: a late answer is deleted with no panel view on screen (issue #357, C4). One registration at a time; it ends
    /// with the last entry.
    private func watch() {
        guard !watching, !superseded.isEmpty else { return }
        watching = true
        withObservationTracking { _ = conversation.reading } onChange: { [weak self] in
            // Runs before the change lands: the sweep is on the next turn, after it.
            Task { @MainActor in
                self?.watching = false
                self?.sweep()
            }
        }
    }

    /// How many superseded requests wait for a deletion, or have a message of their bot not deleted yet.
    var supersededRead: Int {
        superseded.reduce(0) { total, entry in
            if entry.bot == nil { return total + (conversation.reading.channels[entry.channel]?.panels[entry.prompt] != nil ? 1 : 0) }
            return total + replies(to: entry).filter { !entry.deleted.contains($0.ref) }.count
        }
    }

    /// The requests this opener deleted or will delete, whose bots may still answer.
    var supersededPrompts: Set<MessageRef> { Set(superseded.map(\.prompt)) }

    /// How many entries are kept: for the tests.
    var supersededKept: Int { superseded.count }

    /// A panel's open that has been read: the window keeps the answer, and the request and the bot's messages go.
    private func settle(_ content: FileWindowContent) {
        sweep()
        guard content.about != nil, let prompt = sessions[content]?.prompt, sessions[content]?.kept == nil, let answer = answer(of: content) else { return }
        sessions[content]?.kept = answer
        discard(channel: content.channel, prompt: prompt)
    }

    /// Whether a panel's open was answered with no file, a sentence or a restart: nothing more comes, and the window settles it.
    func closed(_ content: FileWindowContent) -> Bool {
        switch answer(of: content) {
        case .refused?, .cut?, .notRead?: content.about != nil
        default: false
        }
    }

    func settleClosed(_ content: FileWindowContent) { if closed(content) { settle(content) } }

    /// The window's state now.
    func state(of content: FileWindowContent) -> FileState {
        let session = sessions[content]
        return FileStates.state(content, answer: answer(of: content), fetch: session?.fetch ?? .idle, bot: Naming.sender(content.bot, in: conversation.reading),
                                lineEnd: session?.lineEnd, notSent: session?.notSent ?? false)
    }

    /// What the window waits for, which its task restarts the fetch on when it changes: the click, and the answer it came with (a file row's is 0).
    func wanted(_ content: FileWindowContent) -> Wanted? {
        guard let session = sessions[content] else { return nil }
        switch content.source {
        case .sent(let blob, let name, _, _, _): return Wanted(blob: blob, name: name, stamp: 0, generation: session.generation, restarts: session.restarts)
        case .path:
            if case .file(let info, _, _, let position)? = answer(of: content) { return Wanted(blob: info.blob, name: info.name, stamp: position, generation: session.generation, restarts: session.restarts) }
            return nil
        }
    }

    struct Wanted: Hashable {
        let blob: Data
        let name: String
        let stamp: Int
        let generation: Int
        let restarts: Int
    }

    /// Fetches what the window waits for, unless it has it or no longer exists. A fetch the connection could not make (no link, a history not
    /// read yet) is asked again every few seconds while the window is open; only a blob the relay lacks, or that does not open, is unreadable.
    func fetchWanted(_ content: FileWindowContent) async {
        // Still this click's and this answer's: a window closed, a click again or an answer read at a new place makes it stale.
        func same(_ want: Wanted) -> Bool { sessions[content]?.generation == want.generation && sessions[content]?.fetch.stamp == want.stamp }
        func loading(_ want: Wanted) -> Bool {
            if case .loading(let stamp)? = sessions[content]?.fetch { return sessions[content]?.generation == want.generation && stamp == want.stamp }
            return false
        }
        // A view cancelled mid-fetch (or in the wait before it asks again) leaves the session loading or idle for a second view that found it so and went
        // by: the fetch is reset, and `restarts` changes what the views wait for, which starts that view's task again.
        func abandon(_ want: Wanted) {
            // A task whose `restarts` was overtaken no longer owns the fetch: resetting it would cancel the restarted task, and offline the two would
            // restart each other for as long as the link is down.
            guard sessions[content]?.generation == want.generation, sessions[content]?.restarts == want.restarts else { return }
            switch sessions[content]?.fetch {
            case .loading(let stamp)? where stamp == want.stamp: break
            case .idle?: break
            default: return
            }
            sessions[content]?.fetch = .idle
            sessions[content]?.restarts += 1
        }
        while !Task.isCancelled, let want = wanted(content), sessions[content]?.fetch.stamp != want.stamp {
            sessions[content]?.fetch = .loading(stamp: want.stamp)
            sessions[content]?.bytes = nil
            let outcome = await fetchFile(content.channel, want.blob)
            // A download that finished is kept by a view cancelled meanwhile (Open in a window) while the session still waits for it: the other view
            // draws it with no second fetch. Any other result of a cancelled view is dropped.
            let finished: Bool = if case .file = outcome { loading(want) } else { false }
            guard finished || (!Task.isCancelled && same(want)) else { return abandon(want) }
            switch outcome {
            case .file(let data):
                // Classified, decoded and written off the main actor; the drawn form and the bytes (for Save) are kept. A result dropped as stale
                // goes out of scope here, and its temporary file with it.
                let (name, stamp, root, classify) = (want.name, want.stamp, viewerRoot, classify)
                let drawn = await Task.detached(priority: .userInitiated) { classify(name, data, root) }.value
                guard loading(want) else { return abandon(want) }
                sessions[content]?.fetch = .done(stamp: stamp, drawn)
                sessions[content]?.bytes = data
                settle(content)
            case .gone:
                sessions[content]?.fetch = .failed(stamp: want.stamp)
                settle(content)
            case .ended:
                sessions[content]?.fetch = .idle
                try? await Task.sleep(for: retryAfter)
                if Task.isCancelled { return abandon(want) }
            }
        }
    }
}

extension FileOpener {
    /// The files of `content`'s thread the reading holds, in message order (design 3.4): a file row's, a person's message's and a tool call's images, each
    /// as the content its click opens. A path is in no sequence, nor is a file row outside every thread (a bot's `/open` file in the channel's list).
    func sequence(of content: FileWindowContent) -> [FileWindowContent] {
        let reading = conversation.reading
        guard case .sent = content.source, let thread = reading.channels[content.channel]?.threads[content.thread] else { return [] }
        let place = FilePlace(channel: content.channel, thread: content.thread)
        func contents(_ files: [FileInfo], bot: Data, at: Date) -> [FileWindowContent] { files.map { ThumbnailRow.content(of: $0, place: place, bot: bot, at: at) } }
        return ([thread.root.map(Item.message)].compactMap { $0 } + thread.items).flatMap { item -> [FileWindowContent] in
            switch item {
            case .message(let m):
                if case .file = m.body { return contents(Array(m.files.prefix(1)), bot: m.sender, at: m.time) }
                return MessageRow.showsFiles(m.body, files: m.files, isBot: reading.isBot(m.sender, bots: devices.botIDs)) ? contents(m.files, bot: m.sender, at: m.time) : []
            case .line(let line): return contents(ThumbnailRow.titled(thread.images[line.ref] ?? [], of: line), bot: line.ref.device, at: line.ended ?? line.time)
            case .answer: return []
            }
        }
    }

    /// The file `step` places from `content` in its sequence; nil past either end.
    func neighbour(of content: FileWindowContent, step: Int) -> FileWindowContent? {
        let files = sequence(of: content)
        guard let at = files.firstIndex(of: content), files.indices.contains(at + step) else { return nil }
        return files[at + step]
    }

    /// An arrow: the file is opened as a click opens it, then shown in place of this one.
    func move(_ step: Int) {
        guard let shown, let next = neighbour(of: shown, step: step) else { return }
        open(next)
        show(next)
    }

    /// Who sent `content` and where, for the viewer's header.
    func sender(of content: FileWindowContent) -> (name: String, isBot: Bool, icon: NSImage?, channel: String) {
        let reading = conversation.reading
        return (Naming.sender(content.bot, in: reading), reading.isBot(content.bot, bots: devices.botIDs), Naming.botIcon(content.bot, in: reading),
                Naming.channel(content.home.channel, in: reading))
    }
}
