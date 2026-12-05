// What the Files panel holds (files and GitHub panels design, section 5): the request to the bot through the Panels channel, its answer read from the panel's
// store, the list fetched and drawn as a tree, the filter, the folders opened, a click that opens a file in its window. The ticked files are the composer's
// references (design, section 7), not held here. The views draw what this says.
import Conversation
import Foundation
import Observation
import Relay

@MainActor @Observable
public final class FilesPanelModel {
    typealias Place = PanelPlace
    typealias Answer = PanelExchange<FilesList.Read>.Answer

    private let opener: FileOpener
    /// The request and its answer (`PanelExchange`): the list and its tree, read from the bot's blob.
    private let exchange: PanelExchange<FilesList.Read>
    var filter = ""
    private(set) var expanded: Set<String> = []
    /// The thread the panel's composer sends to: the open thread, and what the owner picks after it; nil is a new thread.
    var target: String?

    init(opener: FileOpener) {
        self.opener = opener
        exchange = PanelExchange(word: "files", opener: opener, words: FilesWords.words) { FilesList.read($0) }
    }

    var place: Place? { exchange.place }
    /// The last list read, kept while a newer request waits and when one fails.
    var list: FilesList? { exchange.value?.list }
    private var tree: FileTree? { exchange.value?.tree }
    var readAt: Date? { exchange.readAt }
    /// What the last request came to when it brought no list: the bot's sentence, or why none was asked.
    var sentence: String? { exchange.sentence }

    /// Whether the bot serves the panel; nil while its profile is not read.
    var served: Bool? { exchange.served }

    /// The panel is about `place` now. A new place forgets what the old one read and asks; the same place asks once it can (the bot's profile came), and no more: a list or a
    /// sentence already held stays until Refresh. The panel `appearing` asks again only for a sentence of the request's own failure (the Panels channel not read, a send
    /// that failed), never for a list or the bot's refusal.
    @discardableResult
    func follow(_ place: Place?, appearing: Bool = false) -> Task<Void, Never> {
        if place != exchange.place { (filter, expanded, target) = ("", [], place?.thread) }
        return exchange.follow(place, retrying: appearing)
    }

    /// Asks the bot again: the request goes to the Panels channel the guard names now, and its answer replaces the list whenever it comes (a newer request wins).
    @discardableResult
    func refresh() -> Task<Void, Never> { exchange.refresh() }

    // MARK: the answer

    /// The answer to the request now, or nil while the bot has not said its last word.
    var answered: Answer? { exchange.answered }

    /// How many replaced requests the reading holds: the view deletes them (`sweep`) when it changes, apart from the task that reads the answer.
    var supersededRead: Int { exchange.supersededRead }

    /// Deletes the replaced requests the reading holds now.
    func sweep() { exchange.sweep() }

    /// Reads the answer (`PanelExchange.settleAnswered`): a sentence is shown, a list is fetched, decoded and drawn, then the request and the bot's messages are deleted.
    func settleAnswered() async { await exchange.settleAnswered() }

    // MARK: what is drawn

    /// The words over the tree, or in its place: waiting for the bot, or what the last request came to.
    var status: String? {
        if served == false, place != nil { return FilesWords.update }
        if exchange.waiting { return FilesWords.waiting(exchange.botName) }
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
        guard let place = exchange.place, let list else { return Task {} }
        let absolute = list.absolute(path)
        return Task {
            switch await opener.panels?.target() {
            case .channel(let panels)?:
                let content = FileWindowContent(channel: panels, thread: "", bot: place.bot, source: .path(absolute), about: PanelAbout(channel: place.channel, thread: place.thread))
                opener.open(content)
                opener.show(content)
            case .unavailable(let words)?: exchange.say(words)
            case nil: exchange.say(FilesWords.notSent)
            }
        }
    }

    /// The absolute path a tick of `path` carries.
    func reference(_ path: String) -> Reference? { list.map { .path($0.absolute(path)) } }

    /// Where a tick comes from: the bot asked and the folder its list is of.
    var source: Reference.Source? { exchange.place.map { Reference.Source(bot: $0.bot, folder: list?.folder) } }
}
