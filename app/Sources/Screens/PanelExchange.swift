// What the Files panel, the GitHub panel and a new issue have in common (files and GitHub panels design, sections 4 and 5, D4): a hidden request to a bot through the
// Panels channel, its answer read from the panel's store, the blob fetched and decoded, and the request and the bot's messages deleted once read. The panels hold
// what they draw from it; none of them knows how the others ask.
import Conversation
import Foundation
import Observation
import Relay

/// What a panel is about: a channel, the thread open in it (nil: the channel's folder) and the bot asked.
struct PanelPlace: Hashable {
    let channel: Data
    let thread: String?
    let bot: Data

    var about: PanelAbout { PanelAbout(channel: channel, thread: thread) }
}

/// The sentences a panel shows for what its request came to when the bot gave none.
struct PanelWords: Sendable {
    let unreadable: String
    let notSent: String
    let restarted: @Sendable (String) -> String
    let notRead: @Sendable (String) -> String

    /// The line while a request waits for its bot.
    static func waiting(_ bot: String) -> String { "Waiting for \(bot)\u{2026}" }
}

/// Told when the relay refused items (`ChannelsState.undelivered`): the request among them was not delivered.
@MainActor
protocol UndeliveredListener: AnyObject {
    func take(undelivered: [Data: [OutboxItemRow]])
}

@MainActor @Observable
final class PanelExchange<Value: Sendable>: UndeliveredListener {
    /// The bot's newest answer to the request, as the panel's store holds it and until the panel has read it.
    struct Answer: Hashable {
        let generation: Int
        let blob: Data?
        let sentence: String?
        /// The bot said no, in its own sentence.
        let refusal: Bool
        /// The bot restarted before it answered.
        var cut = false
        /// When the bot sent its answer; nil for a sentence.
        let at: Date?
    }

    private struct Pending {
        let generation: Int
        var channel: Data?
        var prompt: MessageRef?
    }

    /// The panel word of the request (`files`, `github`, `issue`, `issue-templates`), which the text `/word` repeats.
    let word: String
    /// The panel the bot's profile must list for the request to be sent.
    let serves: String
    private let opener: FileOpener
    private let words: PanelWords
    private let read: @Sendable (Data) -> Value?
    private(set) var place: PanelPlace?
    /// The last answer read, kept while a newer request waits and when one fails.
    private(set) var value: Value?
    private(set) var readAt: Date?
    /// What the last request came to when it brought no value: the bot's sentence, or why none was asked.
    private(set) var sentence: String?
    /// Whether `sentence` is the bot's own refusal (a sentence of the core), not a failure of the request.
    private(set) var refused = false
    private var pending: Pending?
    private var counter = 0
    /// Whether the owner lets the panel ask at all (the GitHub panel's setting); a request is never sent while it says no.
    @ObservationIgnored var allowed: @MainActor () -> Bool = { true }

    init(word: String, serves: String? = nil, opener: FileOpener, words: PanelWords, read: @escaping @Sendable (Data) -> Value?) {
        (self.word, self.serves, self.opener, self.words, self.read) = (word, serves ?? word, opener, words, read)
        opener.listen(self)
    }

    private var reading: ReadingModel { opener.conversation.reading }
    var botName: String { place.map { Naming.sender($0.bot, in: reading) } ?? "" }

    /// Whether the bot serves the panel; nil while its profile is not read.
    var served: Bool? { place.flatMap { reading.profiles[$0.bot] }.map { $0.serves(serves) } }

    /// A request is on its way or waits for its answer.
    var waiting: Bool { pending != nil }

    /// The panel is about `place` now; a new place forgets what the old one read and its request is replaced. True when the place changed.
    @discardableResult
    func use(_ place: PanelPlace?) -> Bool {
        guard place != self.place else { return false }
        replace(pending)
        self.place = place
        (value, readAt, sentence, refused, pending) = (nil, nil, nil, false, nil)
        counter += 1
        return true
    }

    /// The request that waits is given up: deleted with its answer, and what was read stays. A card that moves to a commit it already holds calls it.
    func cancel() {
        replace(pending)
        pending = nil
        counter += 1
    }

    /// `use`, and ask once it can (the bot's profile came) when nothing was read yet; with `reload` a value or a sentence already held is asked again. With `retrying` (the
    /// panel appears) a sentence that is no list's and not the bot's own refusal is asked again too: the Panels channel may be read by now, or the link back.
    @discardableResult
    func follow(_ place: PanelPlace?, reload: Bool = false, retrying: Bool = false) -> Task<Void, Never> {
        use(place)
        guard place != nil, served == true, allowed(), pending == nil, reload || (value == nil && (sentence == nil || (retrying && !refused))) else { return Task {} }
        return refresh()
    }

    /// Asks the bot again: the request goes to the Panels channel the guard names now, and its answer replaces the value whenever it comes (a newer request wins).
    /// `extra` are the request's own fields (a new issue's title and text, its template and its answers): anything JSON holds.
    @discardableResult
    func refresh(extra: [String: any Sendable] = [:]) -> Task<Void, Never> {
        guard let place, served == true, allowed() else { return Task {} }
        // Fields JSON cannot hold would make no body: refused here, so that nothing waits for a request that is never queued.
        guard JSONSerialization.isValidJSONObject(extra) else { say(words.notSent); return Task {} }
        counter += 1
        let generation = counter
        replace(pending)
        pending = Pending(generation: generation)
        (sentence, refused) = (nil, false)
        return Task { await ask(place, generation: generation, extra: extra) }
    }

    private func ask(_ place: PanelPlace, generation: Int, extra: [String: any Sendable]) async {
        let target = await opener.panels?.target()
        guard pending?.generation == generation else { return }
        guard case .channel(let panels)? = target else {
            if case .unavailable(let sentence)? = target { stop(generation, sentence) } else { stop(generation, words.notSent) }
            return
        }
        guard let device = opener.devices.state.rows.first(where: \.isThisMac)?.id, await opener.panels?.allows(panels) == true else { return stop(generation, words.notSent) }
        guard pending?.generation == generation else { return } // replaced while the channel was checked: nothing was queued, so nothing is left to delete
        let body = ComposerModel.body(prompt: true, text: "/" + word, open: true, panel: word, about: place.about, extra: extra)
        let queued = await opener.queue(panels, OutboxDraft(kind: 2, to: place.bot, content: body))
        guard pending?.generation == generation else {
            // Replaced while the call was in flight: the request is queued all the same, and nobody waits for it.
            if let queued { opener.supersede(channel: panels, prompt: MessageRef(device: device, name: queued)) }
            return
        }
        guard let name = queued else { return stop(generation, words.notSent) }
        pending?.channel = panels
        pending?.prompt = MessageRef(device: device, name: name)
    }

    /// The request that `old` names is replaced by a newer one or left with its place: it is deleted, with its answers, as soon as the reading holds it.
    private func replace(_ old: Pending?) {
        if let channel = old?.channel, let prompt = old?.prompt { opener.supersede(channel: channel, prompt: prompt) }
    }

    /// The value is held elsewhere now, or is none the panel shows: the exchange lets go of it.
    func forget() { (value, readAt) = (nil, nil) }

    /// A sentence the panel says with no request behind it (a file that could not be opened).
    func say(_ words: String) { (sentence, refused) = (words, false) }

    /// The relay refused items: the request among them was not delivered, and asking again asks again.
    func take(undelivered: [Data: [OutboxItemRow]]) {
        guard let pending, let channel = pending.channel, let prompt = pending.prompt, undelivered[channel]?.contains(where: { $0.name == prompt.name }) == true else { return }
        stop(pending.generation, words.notSent)
    }

    /// The request of `generation` came to nothing: the value stays, the sentence says why.
    private func stop(_ generation: Int, _ sentence: String) {
        guard pending?.generation == generation else { return }
        (pending, self.sentence, refused) = (nil, sentence, false)
    }

    // MARK: the answer

    /// The answer to the request now, or nil while the bot has not said its last word. Read from the panel's store, so it changes as the reading does.
    var answered: Answer? {
        guard let pending, let channel = pending.channel, let prompt = pending.prompt, let request = reading.channels[channel]?.panels[prompt] else { return nil }
        let generation = pending.generation
        switch request.answer {
        case .sent, .started: return nil
        case .cut: return Answer(generation: generation, blob: nil, sentence: words.restarted(botName), refusal: false, cut: true, at: nil)
        case .notRead: return Answer(generation: generation, blob: nil, sentence: words.notRead(botName), refusal: false, at: nil)
        case .refused(let said): return Answer(generation: generation, blob: nil, sentence: said.isEmpty ? words.unreadable : said, refusal: !said.isEmpty, at: nil)
        case .file(let info, _, let time, _): return Answer(generation: generation, blob: info.blob, sentence: nil, refusal: false, at: time)
        }
    }

    /// How many replaced requests the reading holds: the view deletes them (`sweep`) when it changes, apart from the task that reads the answer.
    var supersededRead: Int { opener.supersededRead }

    /// Deletes the replaced requests the reading holds now.
    func sweep() { opener.sweep() }

    /// Reads the answer: a sentence is kept; a blob is fetched from the Panels channel (asked again while the link cannot), decoded off the main actor and kept. Then the
    /// request and the bot's messages are deleted (design, D4). A view that goes mid-fetch leaves the answer for the next to read.
    func settleAnswered() async {
        opener.sweep()
        guard let answer = answered, let channel = pending?.channel, let prompt = pending?.prompt else { return }
        func done() {
            guard pending?.generation == answer.generation else { return }
            pending = nil
            opener.discard(channel: channel, prompt: prompt)
        }
        guard let blob = answer.blob else {
            (sentence, refused) = (answer.sentence, answer.refusal)
            return done()
        }
        let read = read
        while !Task.isCancelled {
            switch await opener.fetchFile(channel, blob) {
            case .file(let data):
                let decoded = await Task.detached(priority: .userInitiated) { read(data) }.value
                guard pending?.generation == answer.generation else { return }
                if let decoded { (value, readAt, sentence, refused) = (decoded, answer.at, nil, false) } else { (sentence, refused) = (words.unreadable, false) }
                return done()
            case .gone:
                guard pending?.generation == answer.generation else { return }
                (sentence, refused) = (words.unreadable, false)
                return done()
            case .ended:
                guard pending?.generation == answer.generation else { return }
                try? await Task.sleep(for: opener.retryAfter)
            }
        }
    }
}
