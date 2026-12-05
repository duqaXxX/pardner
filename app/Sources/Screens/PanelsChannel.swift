// The hidden Panels channel (files and GitHub panels design, section 4, D5 and R3-6): one channel of the person's alone, found or made the first time a panel
// asks for it and named in the arrangement beside the sections, through which the panels' requests and answers travel so that no other member of a
// channel holds their key. No view lives here.
import Conversation
import Foundation
import Relay

/// Where a panel's requests go: the Panels channel, or the sentence the panel shows in place of its content.
public enum PanelsTarget: Sendable, Equatable {
    case channel(Data)
    case unavailable(String)
}

@MainActor
public final class PanelsChannel {
    public static let name = PairingController.panelsName

    /// Makes the channel, quiet: the sidebar shows no creating row for it.
    public typealias Create = @MainActor (String) async throws -> CreateOutcome
    /// Writes the channel's id into the arrangement's `panels` field.
    public typealias Write = @MainActor (Data) async throws -> SendOutcome
    /// Whether the person is the one member of the channel.
    public typealias Alone = @MainActor (Data) async -> Bool
    /// The channels of the person's alone that carry the name, the one being created included: the candidates for the Panels channel, in no set order.
    public typealias Found = @MainActor (String) async -> [Data]
    /// Reads a channel's history, page by page, until `enough` says what the reading holds settles the question or its first message is held. False when a page could not be asked or was cut.
    public typealias Read = @MainActor (Data, @MainActor () -> Bool) async -> Bool

    enum Words {
        static let notRead = "Pardner is still reading your channels. Try again in a moment."
        static let notMade = "Pardner could not set up the channel it asks your bot through. Try again in a moment."
    }

    private let conversation: ConversationModel
    private let create: Create
    private let write: Write
    private let alone: Alone
    private let found: Found
    private let read: Read
    /// The channel this Mac made or last used, kept also once the arrangement names another: a write of the field can lose to a sections edit of another Mac, and `allows` still checks the person is alone in it.
    private var used: Data?
    private var running: Task<PanelsTarget, Never>?
    /// How long a creation the link answered `busy` waits (another creation of the person's is pending), and how many times it asks.
    var retryAfter = Duration.seconds(2)
    var attempts = 5
    /// The requests of the panels that were deleted whose bots may still answer: such an answer is panel traffic though the reading no longer holds its request.
    var lateReplyPrompts: @MainActor () -> Set<MessageRef> = { [] }

    /// `read` defaults to one that reads nothing, so that a channel is never taken on a history that was not read.
    public init(conversation: ConversationModel, create: @escaping Create, write: @escaping Write, alone: @escaping Alone, found: @escaping Found, read: @escaping Read = { _, _ in false }) {
        (self.conversation, self.create, self.write, self.alone, self.found, self.read) = (conversation, create, write, alone, found, read)
    }

    /// The channel a request goes to now: the one the arrangement names, else the one this Mac used, each only while the person is its one member; else a
    /// channel of the Panels shape that exists (below), named in the arrangement; a new one is made, and named, only when there is none. Calls that overlap
    /// share one resolution.
    public func target() async -> PanelsTarget {
        if let running { return await running.value }
        let task = Task { await resolve() }
        running = task
        defer { running = nil }
        return await task.value
    }

    /// Whether a request may go to `channel` now: it is the Panels channel and the person is still its one member (R3-6).
    public func allows(_ channel: Data) async -> Bool {
        guard channel == conversation.reading.arrangement.panels || channel == used else { return false }
        return await alone(channel)
    }

    private func resolve() async -> PanelsTarget {
        let shown = conversation.reading.arrangement
        for known in [shown.panels, used].compactMap({ $0 }) {
            guard await alone(known) else { continue }
            used = known
            if shown.current, shown.panels != known { _ = try? await write(known) } // the field is written again where it was lost
            return .channel(known)
        }
        // Looked for and made only once every kind 17 is read, so that a field still to come is not made twice or named over.
        guard shown.current else { return .unavailable(Words.notRead) }
        switch await existing() {
        case .channel(let channel)?:
            used = channel
            _ = try? await write(channel)
            return .channel(channel)
        case .unavailable(let sentence)?: return .unavailable(sentence)
        case nil: break
        }
        for attempt in 0..<attempts {
            switch try? await create(Self.name) {
            case .created(let channel)?:
                used = channel
                _ = try? await write(channel)
                return .channel(channel)
            case .refused("busy")?:
                if attempt + 1 < attempts { try? await Task.sleep(for: retryAfter) }
            default: // a creation not saved is no exception: its store failure stops the connection and the pending entry 0 is lost, so there is nothing to use later
                return .unavailable(Words.notMade)
            }
        }
        return .unavailable(Words.notMade)
    }

    /// The channel of the Panels shape the person already has, so that none is made twice when the name is lost (another Mac's sections edit won, a write
    /// was refused or not saved, a relaunch, a Mac that read the name before the channel). The shape: named `panels`, made by the person, the person its one
    /// member (what `found` lists, asked again by `alone` as a request is), no bot bound in it, which would give it a folder, and no ordinary message: at most
    /// panel requests and their answers, since the channel is hidden with what it holds. The light start delivers a channel that is not shown its name (kind 14)
    /// and nothing a person wrote there, so a reading with no ordinary message proves nothing: the history is read (`read`) until one turns up or its first
    /// message is held, and only then is the channel taken. A history that cannot be read does not end the search: the next candidate is tried, and when none is
    /// taken the sentence to try again is the answer, never a reason to make another channel. A candidate is asked `alone` again after the read, and turned
    /// down when its entry left the reading meanwhile (the channel was deleted).
    /// A channel the reading holds no message of is the one being created (its name is stored with its entry 0): it has none. Of several the lowest id, the same
    /// on every Mac.
    private func existing() async -> PanelsTarget? {
        var unread = false
        for candidate in await found(Self.name).sorted(by: { $0.lexicographicallyPrecedes($1) }) {
            guard await alone(candidate) else { continue }
            // The reading is read after the last await before the choice: a message it applied while the link answered counts.
            if turnsDown(candidate) { continue }
            if conversation.reading.channels[candidate] != nil {
                guard await read(candidate, { [self] in turnsDown(candidate) }) else { unread = true; continue }
                // The read awaited the link, so the person may no longer be alone in the channel, and its entry may be gone.
                guard await alone(candidate), conversation.reading.channels[candidate] != nil, !turnsDown(candidate) else { continue }
            }
            return .channel(candidate)
        }
        return unread ? .unavailable(Words.notRead) : nil
    }

    /// Whether what the reading holds of `candidate` rules it out: a bot bound in it, or a message that is no panel traffic.
    private func turnsDown(_ candidate: Data) -> Bool {
        guard let channel = conversation.reading.channels[candidate] else { return false }
        return !channel.bound.isEmpty || !channel.holdsOnlyPanelMessages(lateRepliesTo: lateReplyPrompts())
    }
}
