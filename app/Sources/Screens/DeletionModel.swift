// What the person asks to delete and the words that ask it (deletion design 3.8): the menus set `ask`, the main window shows it as an alert,
// and Delete hands the messages to the controller. What is deleted goes from the screens at the click, when the link tells the reading model.
import Conversation
import Foundation
import Observation
import Relay

@MainActor @Observable
public final class DeletionModel {
    /// What a menu offers on a message: the message alone, or its thread when the message is the root of one.
    public enum Entry: Equatable { case message, thread }

    /// A deletion that waits for the person's yes.
    public struct Ask: Equatable {
        enum Subject: Equatable { case message, prompt, exchange, thread, channel }

        let subject: Subject
        let channel: Data
        /// The messages to delete; none for a whole channel.
        let targets: [MessageRef]
        /// A turn is at work in what is deleted (D4): the text says so.
        let working: Bool

        var title: String {
            switch subject {
            case .message, .prompt: "Delete this message?"
            case .exchange: "Delete this exchange?"
            case .thread: "Delete this thread?"
            case .channel: "Delete this channel?"
            }
        }

        var text: String {
            let removed = "removed from all your devices and from the relay. This cannot be undone."
            let body = switch subject {
            case .message: "It is \(removed)"
            case .prompt: "The bot's answer is deleted with it. Both are \(removed)"
            case .exchange: "Your prompt is deleted with it. Both are \(removed)"
            case .thread: "Every message in it, the bot's answers included, is \(removed)"
            case .channel: "Every thread and message in it is \(removed)"
            }
            return working ? body + " A session is working here. Deleting stops it." : body
        }
    }

    /// Why the controller did not take a deletion, which the second alert tells: a refusal that can pass, one that cannot, and a write that did not hold.
    public enum Failure: Equatable {
        case later, never, notSaved

        var title: String { self == .notSaved ? "Deletion not saved" : "Could not delete" }

        var text: String {
            switch self {
            case .later: "Pardner could not delete it. Try again in a moment."
            case .never: "Pardner cannot delete it."
            case .notSaved: "It is gone from this Mac for now, but may come back after Pardner restarts."
            }
        }
    }

    /// The deletion the alert asks about, until the person answers.
    public private(set) var ask: Ask?
    /// The last deletion the controller could not take: told once, then forgotten.
    public private(set) var failure: Failure?

    /// Deletes `targets` of a channel (nil: the whole channel) through the controller.
    typealias Act = @Sendable (Data, [MessageReference]?) async throws -> SendOutcome
    @ObservationIgnored private let act: Act

    /// Loads a thread down to its root before it is deleted, so that the deletion lists every member (paged-history design 5.3); false when it could not be loaded.
    /// Set where the model has a history to ask: the samples and the tests that need none leave it nil.
    @ObservationIgnored var loadThread: (@MainActor (Data, MessageRef) async -> Bool)?

    init(act: @escaping Act) { self.act = act }

    /// A model that deletes nothing, for the samples.
    public convenience init() { self.init { _, _ in .ended } }

    /// A model whose Delete goes to `controller`.
    public convenience init(controller: PairingController) {
        self.init { channel, targets in
            if let targets { try await controller.deleteMessages(channel: channel, targets: targets) } else { try await controller.deleteChannel(channel: channel) }
        }
    }

    /// What a message's menu offers, or nil when none of the person's devices wrote it: `devices` is every device the person's log names, an app or a
    /// bot, removed ones included (design 3.4). The root of a thread offers the thread, which is what a deletion of the root takes (design 3.3).
    static func entry(for message: Message, in model: ReadingModel, devices: Set<Data>) -> Entry? {
        guard devices.contains(message.sender), let channel = model.channels[message.channel] else { return nil }
        guard let thread = channel.threads[message.ref.hex], thread.root?.ref == message.ref else { return .message }
        return message.kind == 2 || !thread.items.isEmpty ? .thread : .message
    }

    /// The `Delete…` (or `Delete Thread…`) item of a message's menu, or nil where the message offers none. A message of the thread's bot that names a prompt of the
    /// person's devices is a piece of the exchange (D8); one that names none keeps its own.
    func menuEntry(for message: Message, in model: ReadingModel, devices: Set<Data>) -> MenuEntry? {
        if message.kind != 2, let thread = model.channels[message.channel]?.thread(of: message.ref), message.sender == thread.bot,
           let entry = menuEntry(replyTo: message.re, in: thread, of: model, devices: devices) {
            return entry
        }
        return Self.entry(for: message, in: model, devices: devices).map { entry in
            MenuEntry(title: entry == .thread ? "Delete Thread…" : "Delete…") { [self] in request(message, as: entry, in: model) }
        }
    }

    /// The `Delete…` item of a bot's answer's menu: the exchange it belongs to, or the answer alone where it is tied to no prompt of the person's devices (and the bot is the person's).
    func menuEntry(for answer: AnswerGroup, in thread: MessageThread, of model: ReadingModel, devices: Set<Data>) -> MenuEntry? {
        if let entry = menuEntry(replyTo: thread.prompt(of: answer), in: thread, of: model, devices: devices) { return entry }
        guard let channel = thread.root?.channel, devices.contains(answer.ref.device) else { return nil }
        return MenuEntry(title: "Delete…") { [self] in request(answer, in: channel, working: thread.state != .idle) }
    }

    /// The `Delete…` item of any piece of the bot's reply to `prompt`, which deletes the exchange (D8); nil where the piece names no prompt of the thread
    /// or the prompt is none of the person's devices'.
    func menuEntry(replyTo prompt: MessageRef?, in thread: MessageThread, of model: ReadingModel, devices: Set<Data>) -> MenuEntry? {
        guard let prompt = thread.prompt(named: prompt), devices.contains(prompt.device) else { return nil }
        return MenuEntry(title: "Delete…") { [self] in request(exchange: prompt, in: thread, of: model) }
    }

    /// The `Delete Thread…` item of the thread panel's menu, or nil where none of the person's devices wrote the root.
    func menuEntry(forThread thread: MessageThread, in model: ReadingModel, devices: Set<Data>) -> MenuEntry? {
        guard let root = thread.root, devices.contains(root.sender) else { return nil }
        return MenuEntry(title: "Delete Thread…") { [self] in request(root, as: .thread, in: model) }
    }

    /// Asks about a message, or its thread when `entry` says so; a prompt is the whole exchange (D6).
    func request(_ message: Message, as entry: Entry, in model: ReadingModel) {
        guard let channel = model.channels[message.channel] else { return }
        if entry == .thread {
            let thread = channel.threads[message.ref.hex]
            ask = Ask(subject: .thread, channel: channel.id, targets: [message.ref], working: thread.map { $0.state != .idle } ?? false)
            return
        }
        let prompt: Bool = if case .prompt = message.body { true } else { false }
        let working = prompt && channel.thread(of: message.ref)?.prompts[message.ref] == .running
        ask = Ask(subject: prompt ? .prompt : .message, channel: channel.id, targets: [message.ref], working: working)
    }

    /// Asks about the exchange of `prompt`: the targets its own deletion lists. The root's takes the thread (design 3.3), and the alert says so.
    func request(exchange prompt: MessageRef, in thread: MessageThread, of model: ReadingModel) {
        guard let root = thread.root, let channel = model.channels[root.channel] else { return }
        if root.ref == prompt {
            ask = Ask(subject: .thread, channel: channel.id, targets: [root.ref], working: thread.state != .idle)
        } else {
            ask = Ask(subject: .exchange, channel: channel.id, targets: [prompt], working: thread.prompts[prompt] == .running)
        }
    }

    /// Asks about a bot's answer, named by the group it is drawn in (the name its parts and the answer carry); one still being written, in a thread at work, is at work.
    func request(_ answer: AnswerGroup, in channel: Data, working: Bool) {
        ask = Ask(subject: .message, channel: channel, targets: [answer.ref], working: !answer.done && working)
    }

    /// Asks about a whole channel; a thread at work in it stops (D4).
    func request(_ channel: Channel) {
        ask = Ask(subject: .channel, channel: channel.id, targets: [], working: channel.threads.values.contains { $0.state != .idle })
    }

    /// Esc, or Cancel: nothing is deleted.
    public func cancel() { ask = nil }

    /// Delete: the controller signs the deletion and queues it, and the link takes what it covers from the screens before the relay has it. The alert hands over
    /// the `ask` it showed, so that the order of its button and its dismissal does not matter.
    func confirm(_ ask: Ask) {
        self.ask = nil
        let (channel, targets, wholeChannel, act) = (ask.channel, ask.targets.map { MessageReference(device: $0.device, name: $0.name) }, ask.subject == .channel, act)
        let loading = ask.subject == .thread ? ask.targets.first : nil
        Task { [weak self] in
            // A thread not held whole is loaded first: a deletion lists the members the link holds. One that cannot be loaded is not sent.
            if let loading, let load = self?.loadThread, !(await load(channel, loading)) {
                self?.failure = .later
                return
            }
            let outcome = try? await act(channel, wholeChannel ? nil : targets)
            switch outcome {
            case .queued?: break // another deletion's failure still on screen stays
            case .notSaved?: self?.failure = .notSaved
            case .refused(let reason)?: self?.failure = reason == "not-ready" ? .later : .never
            case .ended?, nil: self?.failure = .later
            }
        }
    }

    /// The alert that says the deletion was not taken is answered.
    public func acknowledge() { failure = nil }
}
