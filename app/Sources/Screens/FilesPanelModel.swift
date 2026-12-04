// What the Files panel holds (files and GitHub panels design, section 5): the request to the bot through the Panels channel, its answer read from the panel's
// store, the list fetched and drawn as a tree, the filter, the folders opened, a click that opens a file in its window. The ticked files are the composer's
// references (design, section 7), not held here. The views draw what this says.
import Conversation
import Foundation
import Observation
import Relay

@MainActor @Observable
public final class FilesPanelModel {
    /// What the panel is about: a channel, the thread open in it (nil: the channel's folder) and the bot asked.
    struct Place: Hashable {
        let channel: Data
        let thread: String?
        let bot: Data
    }

    /// The bot's newest answer to the request, as the panel's store holds it and until the panel has read it.
    struct Answer: Hashable {
        let generation: Int
        let blob: Data?
        let sentence: String?
        /// When the bot sent its list; nil for a sentence.
        let at: Date?
    }

    private struct Pending {
        let generation: Int
        var channel: Data?
        var prompt: MessageRef?
    }

    private let opener: FileOpener
    private(set) var place: Place?
    /// The last list read, kept while a newer request waits and when one fails.
    private(set) var list: FilesList?
    private var tree: FileTree?
    private(set) var readAt: Date?
    /// What the last request came to when it brought no list: the bot's sentence, or why none was asked.
    private(set) var sentence: String?
    private var pending: Pending?
    private var counter = 0
    var filter = ""
    private(set) var expanded: Set<String> = []
    /// The thread the panel's composer sends to: the open thread, and what the owner picks after it; nil is a new thread.
    var target: String?

    init(opener: FileOpener) {
        self.opener = opener
        opener.panel = self
    }

    private var reading: ReadingModel { opener.conversation.reading }
    private var botName: String { place.map { Naming.sender($0.bot, in: reading) } ?? "" }

    /// Whether the bot serves the panel; nil while its profile is not read.
    var served: Bool? { place.flatMap { reading.profiles[$0.bot] }.map { $0.serves("files") } }

    /// The panel is about `place` now. A new place forgets what the old one read and asks; the same place asks once it can (the bot's profile came), and no more.
    /// With `reload` (the panel was opened) a list or a sentence already held is asked again: the panel is a copy of the bot's folder, refreshed on open.
    @discardableResult
    func follow(_ place: Place?, reload: Bool = false) -> Task<Void, Never> {
        if place != self.place {
            replace(pending)
            self.place = place
            (list, tree, readAt, sentence, pending, filter, expanded, target) = (nil, nil, nil, nil, nil, "", [], place?.thread)
            counter += 1
        }
        guard place != nil, served == true, pending == nil, reload || (list == nil && sentence == nil) else { return Task {} }
        return refresh()
    }

    /// Asks the bot again: the request goes to the Panels channel the guard names now, and its answer replaces the list whenever it comes (a newer request wins).
    @discardableResult
    func refresh() -> Task<Void, Never> {
        guard let place, served == true else { return Task {} }
        counter += 1
        let generation = counter
        replace(pending)
        pending = Pending(generation: generation)
        sentence = nil
        return Task { await ask(place, generation: generation) }
    }

    private func ask(_ place: Place, generation: Int) async {
        let target = await opener.panels?.target()
        guard pending?.generation == generation else { return }
        guard case .channel(let panels)? = target else {
            if case .unavailable(let words)? = target { stop(generation, words) } else { stop(generation, FilesWords.notSent) }
            return
        }
        guard let device = opener.devices.state.rows.first(where: \.isThisMac)?.id, await opener.panels?.allows(panels) == true else { return stop(generation, FilesWords.notSent) }
        guard pending?.generation == generation else { return } // replaced while the channel was checked: nothing was queued, so nothing is left to delete
        let body = ComposerModel.body(prompt: true, text: "/files", open: true, panel: "files", about: PanelAbout(channel: place.channel, thread: place.thread))
        let queued = await opener.queue(panels, OutboxDraft(kind: 2, to: place.bot, content: body))
        guard pending?.generation == generation else {
            // Replaced while the call was in flight: the request is queued all the same, and nobody waits for it.
            if let queued { opener.supersede(channel: panels, prompt: MessageRef(device: device, name: queued)) }
            return
        }
        guard let name = queued else { return stop(generation, FilesWords.notSent) }
        pending?.channel = panels
        pending?.prompt = MessageRef(device: device, name: name)
    }

    /// The request that `old` names is replaced by a newer one or left with its place: it is deleted, with its answers, as soon as the reading holds it.
    private func replace(_ old: Pending?) {
        if let channel = old?.channel, let prompt = old?.prompt { opener.supersede(channel: channel, prompt: prompt) }
    }

    /// The relay refused items (`ChannelsState.undelivered`): the request among them was not delivered, and opening the panel again asks again.
    func take(undelivered: [Data: [OutboxItemRow]]) {
        guard let pending, let channel = pending.channel, let prompt = pending.prompt, undelivered[channel]?.contains(where: { $0.name == prompt.name }) == true else { return }
        stop(pending.generation, FilesWords.notSent)
    }

    /// The request of `generation` came to nothing: the list stays, the sentence says why.
    private func stop(_ generation: Int, _ words: String) {
        guard pending?.generation == generation else { return }
        (pending, sentence) = (nil, words)
    }

    // MARK: the answer

    /// The answer to the request now, or nil while the bot has not said its last word. Read from the panel's store, so it changes as the reading does.
    var answered: Answer? {
        guard let pending, let channel = pending.channel, let prompt = pending.prompt, let request = reading.channels[channel]?.panels[prompt] else { return nil }
        switch request.answer {
        case .sent, .started: return nil
        case .cut: return Answer(generation: pending.generation, blob: nil, sentence: FilesWords.restarted(botName), at: nil)
        case .notRead: return Answer(generation: pending.generation, blob: nil, sentence: FilesWords.notRead(botName), at: nil)
        case .refused(let words): return Answer(generation: pending.generation, blob: nil, sentence: words.isEmpty ? FilesWords.unreadable : words, at: nil)
        case .file(let info, _, let time, _): return Answer(generation: pending.generation, blob: info.blob, sentence: nil, at: time)
        }
    }

    /// How many replaced requests the reading holds: the view deletes them (`sweep`) when it changes, apart from the task that reads the answer.
    var supersededRead: Int { opener.supersededRead }

    /// Deletes the replaced requests the reading holds now.
    func sweep() { opener.sweep() }

    /// Reads the answer: a sentence is shown; a list is fetched from the Panels channel (asked again while the link cannot), decoded off the main actor and
    /// drawn. Then the request and the bot's messages are deleted (design, D4). A view that goes mid-fetch leaves the answer for the next to read.
    func settleAnswered() async {
        opener.sweep()
        guard let answer = answered, let channel = pending?.channel, let prompt = pending?.prompt else { return }
        func done() {
            guard pending?.generation == answer.generation else { return }
            pending = nil
            opener.discard(channel: channel, prompt: prompt)
        }
        guard let blob = answer.blob else {
            sentence = answer.sentence
            return done()
        }
        while !Task.isCancelled {
            switch await opener.fetchFile(channel, blob) {
            case .file(let data):
                let read = await Task.detached(priority: .userInitiated) { FilesList.read(data) }.value
                guard pending?.generation == answer.generation else { return }
                if let read { (list, tree, readAt, sentence) = (read.list, read.tree, answer.at, nil) } else { sentence = FilesWords.unreadable }
                return done()
            case .gone:
                guard pending?.generation == answer.generation else { return }
                sentence = FilesWords.unreadable
                return done()
            case .ended:
                guard pending?.generation == answer.generation else { return }
                try? await Task.sleep(for: opener.retryAfter)
            }
        }
    }

    // MARK: what is drawn

    /// The words over the tree, or in its place: waiting for the bot, or what the last request came to.
    var status: String? {
        if served == false, place != nil { return FilesWords.update }
        if pending != nil { return FilesWords.waiting(botName) }
        return sentence
    }

    /// The tree's lines for the filter and the folders opened.
    var rows: [FileTree.Row] { tree?.rows(expanded: expanded, filter: filter) ?? [] }

    /// How many files the list holds.
    var count: Int { tree?.count ?? 0 }

    func toggle(folder path: String) {
        if expanded.contains(path) { expanded.remove(path) } else { expanded.insert(path) }
    }

    /// A click on a file's name: its window opens, through the Panels channel the guard names now, about the folder the list is of.
    @discardableResult
    func open(_ path: String) -> Task<Void, Never> {
        guard let place, let list else { return Task {} }
        let absolute = list.absolute(path)
        return Task {
            switch await opener.panels?.target() {
            case .channel(let panels)?:
                let content = FileWindowContent(channel: panels, thread: "", bot: place.bot, source: .path(absolute), about: PanelAbout(channel: place.channel, thread: place.thread))
                opener.open(content)
                opener.show(content)
            case .unavailable(let words)?: sentence = words
            case nil: sentence = FilesWords.notSent
            }
        }
    }

    /// The absolute path a tick of `path` carries.
    func reference(_ path: String) -> Reference? { list.map { .path($0.absolute(path)) } }

    /// Where a tick comes from: the bot asked and the folder its list is of.
    var source: Reference.Source? { place.map { Reference.Source(bot: $0.bot, folder: list?.folder) } }
}
