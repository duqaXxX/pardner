// What the owner has read of each session on this Mac (sessions board read marks design): the `lastReply` seen per thread, under a floor, kept in the
// defaults of this Mac and never sent. No view lives here.
import Conversation
import Foundation
import Observation

@MainActor @Observable
public final class ReadMarks {
    static let marksKey = "sessions.read"
    static let floorKey = "sessions.readFloor"
    /// How long a mark is kept before the newest one.
    static let keep: TimeInterval = 30 * 86_400

    /// The `lastReply` the owner has seen, in seconds since 1970, by `<channel hex>/<thread key>`.
    private var marks: [String: Double]
    /// A time at or before which every reply counts as read; nil until the first use. It is not observed: setting it at the first read must not
    /// touch a view that is being drawn, and every change that matters to a view comes with a change of `marks`.
    @ObservationIgnored private var floor: Double?

    @ObservationIgnored private let store: UserDefaults?
    @ObservationIgnored private let now: () -> Date

    /// A nil store keeps the marks and the floor in memory and writes nothing (tests, previews, the screenshot tool).
    public init(store: UserDefaults?, now: @escaping () -> Date = Date.init) {
        (self.store, self.now) = (store, now)
        marks = store?.object(forKey: Self.marksKey) as? [String: Double] ?? [:]
        floor = store?.object(forKey: Self.floorKey) as? Double
    }

    /// The floor is set to now at the first use, not at launch, so that the update lights no old thread and a Mac opened unpaired and joined later
    /// lights none either: only a paired window asks.
    private func resolvedFloor() -> Double {
        if let floor { return floor }
        let first = now().timeIntervalSince1970
        floor = first
        store?.set(first, forKey: Self.floorKey)
        return first
    }

    /// The thread has a reply the owner has not read: later than the floor and than the thread's mark.
    public func isUnread(thread: MessageThread, in channel: Data) -> Bool {
        guard let reply = thread.lastReply?.timeIntervalSince1970, reply > resolvedFloor() else { return false }
        return reply > marks[Self.key(thread, channel)] ?? -.infinity
    }

    /// The owner has seen the thread's newest reply; an older value never lowers a mark, and a reply at or before the floor gets none. Every write prunes.
    public func markRead(thread: MessageThread, in channel: Data) {
        guard let reply = thread.lastReply?.timeIntervalSince1970, reply > resolvedFloor() else { return }
        let key = Self.key(thread, channel)
        guard reply > marks[key] ?? -.infinity else { return }
        marks[key] = reply
        // The cutoff is the earlier of the newest mark and this Mac's clock: one clock far ahead, a bot's or this Mac's, then prunes no other thread's
        // mark and raises the floor over no other reply; only both ahead at once would. A pruned thread must not come back unread: the floor takes the
        // place of its mark.
        let cutoff = min(marks.values.max() ?? reply, now().timeIntervalSince1970) - Self.keep
        marks = marks.filter { $0.value >= cutoff }
        let raised = max(resolvedFloor(), cutoff)
        floor = raised
        store?.set(marks, forKey: Self.marksKey)
        store?.set(raised, forKey: Self.floorKey)
    }

    private static func key(_ thread: MessageThread, _ channel: Data) -> String {
        channel.map { String(format: "%02x", $0) }.joined() + "/" + thread.key
    }
}
