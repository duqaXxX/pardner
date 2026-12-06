// What the message search asks of the link and what it answers (message search design 3.1, 3.2, 4.2): the scope and filters of a run, a candidate as the
// link lists it, and what the three calls came to. The calls themselves are `RelayConnection`'s.
import Foundation
import ProtocolHost

/// Where a search looks: everywhere, one channel, or the thread rooted at `root` in `channel`.
public enum SearchScope: Sendable, Equatable {
    case everywhere
    case channel(Data)
    case thread(channel: Data, root: MessageReference)

    /// The scope as the package reads it.
    var hostValue: HostValue {
        switch self {
        case .everywhere: .object([:])
        case .channel(let channel): .object(["channel": .bytes(channel)])
        case .thread(let channel, let root): .object(["channel": .bytes(channel), "root": root.hostValue])
        }
    }
}

/// What a run keeps: messages of these sender devices (none named, anyone), and no older than `since`.
public struct SearchFilters: Sendable, Equatable {
    public var from: Set<Data>
    public var since: Date?

    /// Filters naming the sender devices to keep and the earliest time; the defaults keep everything.
    public init(from: Set<Data> = [], since: Date? = nil) { (self.from, self.since) = (from, since) }

    var hostValue: HostValue {
        var fields: [String: HostValue] = [:]
        if !from.isEmpty { fields["from"] = .array(from.map(HostValue.bytes)) }
        if let since { fields["since"] = .number((since.timeIntervalSince1970 * 1000).rounded(.down)) }
        return .object(fields)
    }
}

/// A message the link would open for a run, from its stub's clear header.
public struct SearchCandidate: Sendable, Equatable {
    public let position: Int
    public let channel: Data
    /// The thread the header names, nil for a message of the timeline or the root of a thread.
    public let thread: MessageReference?
    public let sender: Data
    public let time: Date
    public let kind: Int
    public let name: Data

    /// A candidate as the link lists it: the message's position, its channel and clear header.
    public init(position: Int, channel: Data, thread: MessageReference? = nil, sender: Data, time: Date, kind: Int, name: Data) {
        (self.position, self.channel, self.thread, self.sender, self.time, self.kind, self.name) = (position, channel, thread, sender, time, kind, name)
    }

    /// The link's `searchCandidates` entry; nil for any other shape.
    init?(_ value: HostValue) {
        guard let position = value["position"]?.numberValue, let channel = value["channel"]?.bytesValue, let sender = value["sender"]?.bytesValue,
              let name = value["name"]?.bytesValue, let time = value["time"]?.numberValue, let kind = value["kind"]?.numberValue else { return nil }
        var thread: MessageReference?
        if let t = value["thread"] {
            guard let device = t["device"]?.bytesValue, let n = t["name"]?.bytesValue else { return nil }
            thread = MessageReference(device: device, name: n)
        }
        self.init(position: Int(position), channel: channel, thread: thread, sender: sender, time: Date(timeIntervalSince1970: time / 1000), kind: Int(kind), name: name)
    }
}

/// What `searchCandidates` came to.
public enum SearchListOutcome: Sendable, Equatable {
    /// The candidates, newest first.
    case candidates([SearchCandidate])
    /// The link's reason: `not-ready` (before `loaded`) or `bad-input` (a channel or thread it does not hold); `malformed` for a list of another shape.
    case refused(String)
    /// The connection was stopped, or is final: nothing was listed.
    case ended
}

/// What `searchOpen` came to.
public enum SearchOpenOutcome: Sendable, Equatable {
    /// The batch is asked: its messages and its end come as `found` events of the connection.
    case asked
    /// The link's reason: `not-ready`, `busy` (the run's last batch is not over) or `bad-input` (a position it lists no longer, a run number it refuses).
    case refused(String)
    /// The connection was stopped, or is final: nothing was asked.
    case ended
}
