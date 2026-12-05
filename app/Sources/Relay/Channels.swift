// What the screens read of a new channel and the app's outbox, and what their acts answer (new channel design 3, 5). Values only: the
// logic is in PairingController.swift, and no view lives here.
import Foundation
import os
import ProtocolHost

/// A file of a draft, as the protocol's `Draft.files` takes it: the bytes, the MIME type and the name the message lists.
public struct DraftFile: Sendable, Equatable {
    public var bytes: Data
    public var type: String
    public var name: String

    public init(bytes: Data, type: String, name: String) { (self.bytes, self.type, self.name) = (bytes, type, name) }
}

/// A message `send` queues: the draft the protocol's `queue` takes. The files are put to the relay before the message (attachments design 3.2).
public struct OutboxDraft: Sendable, Equatable {
    public var kind: UInt8
    public var to: Data?
    public var re: MessageReference?
    /// The root of the thread it is written in: the header's `thread`, which the body no longer carries.
    public var thread: MessageReference?
    public var name: Data?
    public var content: String
    public var files: [DraftFile]

    public init(kind: UInt8, to: Data? = nil, re: MessageReference? = nil, thread: MessageReference? = nil, name: Data? = nil, content: String, files: [DraftFile] = []) {
        (self.kind, self.to, self.re, self.thread, self.name, self.content, self.files) = (kind, to, re, thread, name, content, files)
    }
}

/// The fields of the person's profile one commit changes, and no other (person profile design 3): a field left nil is not sent, so a name changed on another
/// device meanwhile is not sent back.
public struct ProfilePatch: Sendable, Equatable {
    public enum Picture: Sendable, Equatable {
        /// The image the app made (a PNG or a JPEG of at most 256 pixels and 65,536 bytes).
        case set(Data)
        /// `"icon": null`.
        case remove
    }

    public var name: String?
    public var picture: Picture?

    public init(name: String? = nil, picture: Picture? = nil) { (self.name, self.picture) = (name, picture) }

    /// The object `setProfile` reads: only the fields edited.
    var hostValue: HostValue {
        var fields: [String: HostValue] = [:]
        if let name { fields["name"] = .string(name) }
        switch picture {
        case .set(let bytes)?: fields["icon"] = .bytes(bytes)
        case .remove?: fields["icon"] = .null
        case nil: break
        }
        return .object(fields)
    }
}

/// A message named by its sender and its name.
public struct MessageReference: Sendable, Equatable {
    public let device: Data
    public let name: Data

    public init(device: Data, name: Data) { (self.device, self.name) = (device, name) }

    /// The reference as the package reads it.
    var hostValue: HostValue { .object(["device": .bytes(device), "name": .bytes(name)]) }
}

/// What `createChannel` came to.
public enum CreateOutcome: Sendable, Equatable {
    /// Entry 0 was made and queued with the `/bind` prompt; the channel's id is known at once.
    case created(channel: Data)
    /// The link's reason: `not-ready`, `busy` (a creation is pending), `bad-input`, or the platform's own.
    case refused(String)
    /// The connection was stopped, or is final: nothing was made.
    case ended
    /// The write that keeps the channel failed: nothing is sent, and the caller keeps what it typed. The connection reports `storeFailed` and stops, so the
    /// pending entry 0 is lost. The channel's id is told for the effects of this call, which a quiet creation (the Panels channel) must also keep quiet.
    case notSaved(channel: Data)
}

/// What `page` came to.
public enum PageOutcome: Sendable, Equatable {
    /// The page is asked: its messages and its `page` effect come as events of the connection.
    case asked(page: Int)
    /// The link's reason: `not-ready` (before `loaded`), `busy` (a page of that channel or thread is in flight) or `bad-input`.
    case refused(String)
    /// The connection was stopped, or is final: nothing was asked.
    case ended
}

/// What `send` came to.
public enum SendOutcome: Sendable, Equatable {
    /// The message is in the channel's outbox under this name.
    case queued(name: Data)
    /// The link's reason: `bad-input`, `not-member`, `fault` (the channel is stopped) or `not-ready`.
    case refused(String)
    /// The connection was stopped, or is final: nothing was queued.
    case ended
    /// The write that keeps the message failed: nothing is sent, and the caller keeps the draft. The connection reports `storeFailed`.
    case notSaved
}

/// The answer to a posted message, made in the posting call (a continuation can only be made inside an async one): the connection completes it
/// once, whoever posted awaits it. A second completion stops the process, as a second resume of a checked continuation does.
public final class SendReply: Sendable {
    private enum State {
        case open
        case waiting(CheckedContinuation<SendOutcome, Error>)
        case done(Result<SendOutcome, Error>)
        /// Completed and awaited: nothing is left to hand over.
        case taken
    }
    private let state = OSAllocatedUnfairLock(initialState: State.open)

    public init() {}

    func complete(_ result: Result<SendOutcome, Error>) {
        let waiting: CheckedContinuation<SendOutcome, Error>? = state.withLock { state in
            switch state {
            case .open: state = .done(result); return nil
            case .waiting(let continuation): state = .taken; return continuation
            case .done, .taken: preconditionFailure("a send's reply was completed twice")
            }
        }
        waiting?.resume(with: result)
    }

    /// What the connection answered; waits for it. Awaited once: a second await stops the process, before or after the answer.
    public func outcome() async throws -> SendOutcome {
        try await withCheckedThrowingContinuation { continuation in
            let done: Result<SendOutcome, Error>? = state.withLock { state in
                switch state {
                case .open: state = .waiting(continuation); return nil
                case .done(let result): state = .taken; return result
                case .waiting, .taken: preconditionFailure("a send's reply was awaited twice")
                }
            }
            if let done { continuation.resume(with: done) }
        }
    }
}

/// Where a message of the outbox stands.
public enum OutboxItemState: String, Sendable, Equatable {
    /// Not at the relay yet.
    case waiting
    /// The relay holds it, and this device has not read it back.
    case sent
    /// Not delivered, and gone from the outbox: told once.
    case refused
}

/// One message of a channel's outbox, as the screen draws it before the log gives it back.
public struct OutboxItemRow: Sendable, Equatable {
    public let name: Data
    public let kind: Int
    public let to: Data?
    public let re: MessageReference?
    public let thread: MessageReference?
    /// The body's JSON as the owner's message carries it: held in memory to draw the message until it is read back.
    public let content: String
    public let state: OutboxItemState
    /// The files it carries by name and type, to draw it while it waits (never a key or a byte: attachments design M6).
    public let files: [OutboxFile]
    /// While it waits with files: the sealed bytes of its files the relay took or the network stack wrote, out of `size`; `sent` reaches `size` only once the relay accepted every blob.
    public let sent: Int?
    public let size: Int?

    package init(name: Data, kind: Int, to: Data?, re: MessageReference?, thread: MessageReference? = nil, content: String, state: OutboxItemState, files: [OutboxFile] = [], sent: Int? = nil, size: Int? = nil) {
        (self.name, self.kind, self.to, self.re, self.thread, self.content, self.state, self.files, self.sent, self.size) = (name, kind, to, re, thread, content, state, files, sent, size)
    }
}

/// A file of an outbox item, as its row names it.
public struct OutboxFile: Sendable, Equatable {
    public let name: String
    public let type: String

    package init(name: String, type: String) { (self.name, self.type) = (name, type) }
}

/// The channel being created: shown at once, until a message of it is read.
public struct PendingChannel: Sendable, Equatable {
    public let channel: Data

    public init(channel: Data) { self.channel = channel }
}

/// A new channel the relay refused: its code stands until the next creation.
public struct CreationRefusal: Sendable, Equatable {
    public let channel: Data
    public let code: Int

    public init(channel: Data, code: Int) { (self.channel, self.code) = (channel, code) }
}

/// What the new-channel sheet and the sidebar read: the creation in progress, each channel's outbox, the last refused creation and the
/// channels the link stopped sending in.
public struct ChannelsState: Sendable, Equatable {
    public var creating: PendingChannel?
    /// A channel with nothing in its outbox is absent.
    public var outboxes: [Data: [OutboxItemRow]] = [:]
    public var refusal: CreationRefusal?
    public var faulted: Set<Data> = []
    /// The items each channel's outbox dropped as refused, kept until the screen acknowledges them: an `outbox` effect tells a refused item once
    /// and the next one replaces the list, so a screen that reads only the newest state would miss it.
    public var undelivered: [Data: [OutboxItemRow]] = [:]

    public init() {}
}
