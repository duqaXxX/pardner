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

    enum Words {
        static let notRead = "Pardner is still reading your channels. Try again in a moment."
        static let notMade = "Pardner could not set up the channel it asks your bot through. Try again in a moment."
    }

    private let conversation: ConversationModel
    private let create: Create
    private let write: Write
    private let alone: Alone
    private let found: Found
    /// The channel this Mac made or last used, kept also once the arrangement names another: a write of the field can lose to a sections edit of another Mac, and `allows` still checks the person is alone in it.
    private var used: Data?
    private var running: Task<PanelsTarget, Never>?
    /// How long a creation the link answered `busy` waits (another creation of the person's is pending), and how many times it asks.
    var retryAfter = Duration.seconds(2)
    var attempts = 5
    /// The requests of the panels that were deleted whose bots may still answer: such an answer is panel traffic though the reading no longer holds its request.
    var lateReplyPrompts: @MainActor () -> Set<MessageRef> = { [] }

    public init(conversation: ConversationModel, create: @escaping Create, write: @escaping Write, alone: @escaping Alone, found: @escaping Found) {
        (self.conversation, self.create, self.write, self.alone, self.found) = (conversation, create, write, alone, found)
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
        if let existing = await existing() {
            used = existing
            _ = try? await write(existing)
            return .channel(existing)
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
    /// panel requests and their answers, since the channel is hidden with what it holds. A channel the reading holds no message of has none (the reading is
    /// complete here, `current` having reached rest); one whose messages are not opened yet is not known to have none. Of several the lowest id, the same
    /// on every Mac.
    private func existing() async -> Data? {
        for candidate in await found(Self.name).sorted(by: { $0.lexicographicallyPrecedes($1) }) {
            guard await alone(candidate) else { continue }
            // The reading is read after the last await before the choice: a message it applied while the link answered counts.
            if let channel = conversation.reading.channels[candidate], !channel.bound.isEmpty || !channel.holdsOnlyPanelMessages(lateRepliesTo: lateReplyPrompts()) { continue }
            return candidate
        }
        return nil
    }
}
