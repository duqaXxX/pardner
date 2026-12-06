// What the owner is told of between two readings (menu bar item design 4.3): a request that reaches the app live, the end of the work a prompt started, and a request that no longer waits. A pure value over two
// readings, so the notifier's decisions are tested with no notification centre. Which messages are live and which are the start set or a page of older history is the caller's `seen`, one position for each channel.
import Conversation
import Foundation

enum Change: Equatable {
    /// A request that waits for the owner and is to be raised, with the thread it belongs to.
    case waiting(ThreadPlace, Message)
    /// The work the prompt started has ended: the prompt, answered.
    case done(ThreadPlace, Message)
    /// A request raised before that no longer waits (answered, withdrawn, rewritten, or gone with its thread).
    case gone(MessageRef)

    /// The position of the message the change is about, in its channel.
    fileprivate var position: Int? {
        switch self {
        case .waiting(_, let message), .done(_, let message): message.position
        case .gone: nil
        }
    }
}

@MainActor
enum NotificationPlan {
    /// What changed between `old` and `new` that the owner is told of, or no longer. `seen` is each channel's newest position already judged: a message above it is live, any other is the start set or older history.
    /// `raised` are the requests whose notification may be on screen; `again` are requests that waited before and wait again (the bot refused a reply, an answer from a notification was not sent), raised whatever their position.
    static func changes(from old: ReadingModel, to new: ReadingModel, seen: [Data: Int], raised: Set<MessageRef>, again: Set<MessageRef> = []) -> [Change] {
        var changes: [Change] = []
        var open: Set<MessageRef> = []
        for id in MainWindow.ordered(new) {
            guard let channel = new.channels[id] else { continue }
            let floor = seen[id] ?? Int.min
            let live = (channel.messages.last?.position ?? Int.min) > floor
            var inChannel: [Change] = []
            for thread in channel.threads.values where thread.isSession && thread.root != nil {
                let place = ThreadPlace(channel: id, key: thread.key)
                switch thread.state {
                case .waiting:
                    // The oldest first, as the board's row names the thread's request.
                    for case .message(let request) in thread.items where thread.requests[request.ref] == .open {
                        open.insert(request.ref)
                        if !raised.contains(request.ref), request.position > floor || again.contains(request.ref) { inChannel.append(.waiting(place, request)) }
                    }
                case .idle where live:
                    // A message of the thread itself is live: the answer that ends a turn joins the parts already shown and adds no item, and a page of older
                    // history that fills in the thread brings none above `floor`.
                    guard old.channels[id]?.threads[thread.key]?.state == .running,
                          channel.messages.contains(where: { $0.position > floor && channel.thread(of: $0.ref)?.key == thread.key }),
                          let prompt = answeredPrompt(of: thread) else { continue }
                    inChannel.append(.done(place, prompt))
                case .idle, .running: break
                }
            }
            // Positions are each channel's own: the oldest first within a channel, whatever order its threads were read in, and the channels in the order of `MainWindow.ordered`.
            changes += inChannel.sorted { ($0.position ?? 0) < ($1.position ?? 0) }
        }
        // Then what is gone.
        return changes + raised.subtracting(open).sorted { $0.hex < $1.hex }.map { .gone($0) }
    }

    /// Each listed channel's newest position: what `seen` holds after a pass.
    static func newest(in reading: ReadingModel) -> [Data: Int] {
        var newest: [Data: Int] = [:]
        for id in MainWindow.ordered(reading) { newest[id] = reading.channels[id]?.messages.last?.position }
        return newest
    }

    /// The newest prompt of the thread the bot started (any status but `sent`), when it was answered: an interrupted or unread one ends no work, and a word typed during a turn (`/model sonnet`, a `!command`), which stays
    /// `sent` for good, is passed over.
    private static func answeredPrompt(of thread: MessageThread) -> Message? {
        for item in thread.items.reversed() {
            if case .message(let m) = item, let status = thread.prompts[m.ref], status != .sent { return status == .answered ? m : nil }
        }
        guard let root = thread.root, let status = thread.prompts[root.ref], status == .answered else { return nil }
        return root
    }
}
