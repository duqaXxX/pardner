// The notifier (menu bar item design 4): it watches the reading model and raises the app's own notifications, with no view on screen. What is told is `NotificationPlan`'s; this holds what a plan cannot: the gate that
// tells the start set from a live message, the requests whose notification may be on screen, the requests answered whose bot has not settled them, and the notification centre, behind a protocol so that
// the tests need no macOS. It belongs to `PairingModel` and the app delegate, not to the menu bar scene: notifications go on with the item on No.
import AppKit
import Conversation
import Foundation
import Observation

/// What the system lets Pardner do: `refused` is a denial of the permission.
public enum NotificationAccess: Equatable, Sendable {
    case allowed, refused, undecided
}

/// A notification the notifier makes, with no system type in it. `info` comes back on a click.
struct AppNotification: Equatable {
    let id: String
    let title: String
    let subtitle: String?
    let body: String
    let group: String
    let category: String?
    let info: [String: String]
}

/// A notification the system still shows.
struct DeliveredNotification: Equatable {
    let id: String
    let info: [String: String]
}

/// What a click on a notification asks: its body opens the thread, the two buttons answer the request.
enum NotificationReply: Equatable, Sendable {
    case open, primary, secondary
}

/// The notification centre as the notifier uses it: `SystemNotificationCentre` in the app, a stand-in in the tests.
@MainActor
protocol NotificationCentre: AnyObject {
    /// Registers the categories (the buttons of a request's notification).
    func prepare()
    /// Asks macOS for permission; the system asks the person once and answers from then on.
    func request() async -> Bool
    func access() async -> NotificationAccess
    func add(_ note: AppNotification) async throws
    /// Removes the notifications, shown or still to be shown.
    func remove(_ ids: [String])
    func delivered() async -> [DeliveredNotification]
}

/// The Notifications pane's settings, per Mac, each on until the owner turns it off. The two kinds are read at each raise, and are off with `all` off.
public enum NotificationSetting: String, CaseIterable, Sendable {
    case all = "notifications", waiting = "notificationsWaiting", done = "notificationsDone"

    public var storageKey: String { rawValue }

    static func isOn(_ setting: NotificationSetting, _ defaults: UserDefaults = .standard) -> Bool {
        func value(_ key: String) -> Bool { defaults.object(forKey: key) as? Bool ?? true }
        return setting == .all ? value(setting.rawValue) : value(NotificationSetting.all.rawValue) && value(setting.rawValue)
    }
}

@MainActor @Observable
public final class SessionNotifier {
    /// Whether macOS lets Pardner notify, as of the last look: the pane's line for a refusal reads it.
    public private(set) var access = NotificationAccess.undecided

    @ObservationIgnored private let conversation: ConversationModel
    @ObservationIgnored private let composers: Composers
    @ObservationIgnored private let navigation: Navigation
    @ObservationIgnored private let centre: NotificationCentre
    @ObservationIgnored private let defaults: UserDefaults
    /// Whether the main window shows the conversation: outside the paired screen nothing is raised and no answer is sent, as the panel's rows are none (menu bar item design: the panel follows the window's gate).
    @ObservationIgnored var isPaired: () -> Bool = { true }
    /// Brings the main window forward for an opening; the app delegate also shows it when it is closed.
    @ObservationIgnored public var show: @MainActor () -> Void = { NSApp.activate() }

    // The gate (4.2): closed until the start set is answered, and again after a reset.
    @ObservationIgnored private var old: ReadingModel?
    @ObservationIgnored private(set) var gate = false
    @ObservationIgnored private var generation = 0
    @ObservationIgnored private var seen: [Data: Int] = [:]
    /// The requests whose notification may be on screen.
    @ObservationIgnored private(set) var raised: Set<MessageRef> = []
    /// The requests answered whose bot has not settled them: `replied` by the reading, `pressed` from a notification (a failed send is then read from the composer).
    enum Settling { case replied, pressed }
    @ObservationIgnored private(set) var settling: [MessageRef: Settling] = [:]
    /// The thread of each request in `raised` or `settling`.
    @ObservationIgnored private var places: [MessageRef: ThreadPlace] = [:]
    @ObservationIgnored private var armed = 0
    /// Whether the main window showed the conversation at the last look: the pass that finds it gone clears the requests.
    @ObservationIgnored private var wasPaired = false

    init(conversation: ConversationModel, composers: Composers, navigation: Navigation, centre: NotificationCentre, defaults: UserDefaults = .standard) {
        (self.conversation, self.composers, self.navigation, self.centre, self.defaults) = (conversation, composers, navigation, centre, defaults)
    }

    /// Registers the categories, starts watching the reading, and asks for permission when the notifications are on.
    public func start() {
        centre.prepare()
        wasPaired = isPaired()
        track()
        Task {
            if NotificationSetting.isOn(.all, defaults) { _ = await ready() } else { await refreshAccess() }
        }
    }

    /// Reads what macOS allows again: the pane asks when it shows and when the app comes forward from System Settings.
    public func refreshAccess() async { access = await centre.access() }

    /// Whether a notification can be raised now. The person is asked at the first need when launch did not (the notifications were off then).
    private func ready() async -> Bool {
        var now = await centre.access()
        if now == .undecided {
            _ = await centre.request()
            now = await centre.access()
        }
        access = now
        return now == .allowed
    }

    // MARK: watching

    /// One registration at a time: a newer one makes the older one's change a no-op. The closure reads what a pass reads, so a pass runs at a message, at a reset, at the start set's end (with no message after
    /// it), and when an answer sent from a notification fails.
    private func track() {
        armed += 1
        let mine = armed
        withObservationTracking {
            _ = conversation.reading
            _ = conversation.generation
            _ = conversation.history.loaded
            _ = isPaired()
            for (ref, origin) in settling where origin == .pressed { _ = failed(ref) }
        } onChange: { [weak self] in
            // Runs before the change lands: the pass is on the next turn, after it.
            Task { @MainActor in
                guard let self, self.armed == mine else { return }
                self.pass()
                self.track()
            }
        }
    }

    /// One pass over the reading: leaves the paired screen's requests behind, closes or opens the gate, then raises and removes what the plan says.
    func pass() {
        let new = conversation.reading
        defer { old = new }
        let paired = isPaired()
        if wasPaired && !paired { forgetRequests() }
        wasPaired = paired
        if conversation.generation != generation {
            generation = conversation.generation
            (seen, gate) = ([:], false)
        }
        guard gate || conversation.history.loaded else { return }
        let changes: [Change]
        if gate {
            settle(in: new)
            changes = NotificationPlan.changes(from: old ?? new, to: new, seen: seen, raised: raised, again: again())
        } else {
            // The start set: nothing is live, and what macOS still shows is adopted; a request raised before that is no longer open goes (absence counts from here).
            gate = true
            seen = NotificationPlan.newest(in: new)
            // A reply the bot refused, or an answer not sent, before the reset waits again whatever its position.
            settle(in: new)
            adopt()
            changes = NotificationPlan.changes(from: new, to: new, seen: seen, raised: raised, again: again())
        }
        seen = NotificationPlan.newest(in: new)
        for change in changes { apply(change, in: new) }
    }

    private func apply(_ change: Change, in reading: ReadingModel) {
        switch change {
        case .waiting(let place, let request):
            guard NotificationSetting.isOn(.waiting, defaults), isPaired() else {
                // Nothing is raised, so nothing is left to raise when the setting comes back.
                settling[request.ref] = nil
                if !raised.contains(request.ref) { places[request.ref] = nil }
                return
            }
            // Before any await, so that a `gone` in between finds it.
            raised.insert(request.ref)
            settling[request.ref] = nil
            places[request.ref] = place
            let note = Self.note(of: request, at: place, in: reading)
            Task { await raise(note, for: request.ref) }
        case .done(let place, let prompt):
            guard NotificationSetting.isOn(.done, defaults), isPaired() else { return }
            let note = Self.doneNote(of: prompt, at: place, in: reading)
            Task { if await ready() { try? await centre.add(note) } }
        case .gone(let ref):
            if let place = places[ref] { centre.remove([Self.id(of: ref, at: place)]) }
            raised.remove(ref)
            if status(of: ref, in: reading) == .replied { settling[ref] = .replied }
            if settling[ref] == nil { places[ref] = nil }
        }
    }

    /// Adds a request's notification, reading the request's status again after each await: one answered or withdrawn meanwhile is not added, or is removed once the add returns (the order of an add and a remove in flight together is not documented).
    /// A reset in between leaves an empty reading, which says nothing of the request: the ref stays in `raised`, and the opening pass and adoption of the new start set decide (4.2). A ref the pass took out of `raised` (leaving the paired
    /// screen, a `gone`) is not added, or is removed.
    private func raise(_ note: AppNotification, for ref: MessageRef) async {
        let started = conversation.generation
        func reads() -> Bool { gate && conversation.generation == started }
        guard await ready(), raised.contains(ref), !reads() || status(of: ref, in: conversation.reading) == .open else { return drop(ref) }
        do { try await centre.add(note) } catch { return drop(ref) }
        if !raised.contains(ref) || (reads() && status(of: ref, in: conversation.reading) != .open) {
            centre.remove([note.id])
            drop(ref)
        }
    }

    /// The request is no longer to be removed by a `gone`: not raised, and not settling.
    private func drop(_ ref: MessageRef) {
        raised.remove(ref)
        if settling[ref] == nil { places[ref] = nil }
    }

    /// The window no longer shows the conversation (an unpairing, a removed Mac, any screen but the paired one): the request notifications go, raised, delivered and pending, and the notifier forgets them. macOS keeps a delivered
    /// notification's text, the command included, until it is removed (D11). A `Work done` has no command and stays, as adoption leaves it.
    private func forgetRequests() {
        centre.remove(raised.compactMap { ref in places[ref].map { Self.id(of: ref, at: $0) } })
        (raised, settling, places) = ([], [:], [:])
        Task {
            let shown = await centre.delivered()
            // Paired again meanwhile: what is shown then is judged by the next gate-opening adoption.
            guard !isPaired() else { return }
            centre.remove(shown.filter { $0.info["request"] != nil }.map(\.id))
        }
    }

    // MARK: settling

    /// The refs of `settling` that wait again: a reply the bot refused (`replied`, then open), or an answer from a notification that was not sent or not delivered.
    private func again() -> Set<MessageRef> {
        Set(settling.filter { $0.value == .replied || failed($0.key) }.keys)
    }

    private func failed(_ ref: MessageRef) -> Bool {
        guard let place = places[ref] else { return false }
        switch composers.composer(channel: place.channel, thread: place.key).replyState(ref) {
        case .notSent?, .notDelivered?: return true
        case .sending?, nil: return false
        }
    }

    /// A ref leaves `settling` when the bot settled it (answered, withdrawn, rewritten) or its request is gone from the reading; one the reading shows replied becomes `replied`.
    private func settle(in reading: ReadingModel) {
        for ref in Array(settling.keys) {
            switch status(of: ref, in: reading) {
            case .replied?: settling[ref] = .replied
            case .open?: break
            case .answered?, .withdrawn?, .rewritten?, nil:
                settling[ref] = nil
                if !raised.contains(ref) { places[ref] = nil }
            }
        }
    }

    private func status(of ref: MessageRef, in reading: ReadingModel) -> RequestStatus? {
        places[ref].flatMap { reading.channels[$0.channel]?.threads[$0.key]?.requests[ref] }
    }

    // MARK: adoption

    /// What macOS still shows of the app's: a request that is open goes into `raised`, so that `gone` covers it later, and any other one is removed (it was answered while Pardner was not running, or belongs to an earlier pairing).
    /// A `Work done` stays: it states a past fact. A reset while this waits leaves the next start set to adopt.
    private func adopt() {
        let mine = conversation.generation
        Task {
            let shown = await centre.delivered()
            guard gate, conversation.generation == mine else { return }
            let reading = conversation.reading
            for note in shown {
                guard let ref = note.info["request"].flatMap(MessageRef.init(id:)), let place = Self.place(of: note.info) else { continue }
                if reading.channels[place.channel]?.threads[place.key]?.requests[ref] == .open {
                    raised.insert(ref)
                    places[ref] = place
                } else {
                    centre.remove([note.id])
                }
            }
        }
    }

    // MARK: a click

    /// A click on a notification: its body opens the thread, a button answers the request through the card the thread's own row uses; anything the card does not let through (the request answered meanwhile, another bot, a Mac
    /// that is not on the paired screen) sends nothing and opens the thread.
    func receive(_ reply: NotificationReply, info: [String: String]) {
        guard let place = Self.place(of: info) else { return }
        if reply != .open, isPaired(), let ref = info["request"].flatMap(MessageRef.init(id:)), answer(ref, at: place, primary: reply == .primary) { return }
        show()
        navigation.pending = Navigation.Opening(place: place)
    }

    private func answer(_ ref: MessageRef, at place: ThreadPlace, primary: Bool) -> Bool {
        guard let thread = conversation.reading.channels[place.channel]?.threads[place.key],
              let request = thread.items.lazy.compactMap({ item -> Message? in if case .message(let m) = item, m.ref == ref { m } else { nil } }).first,
              thread.requests[ref] == .open else { return false }
        let card = composers.composer(channel: place.channel, thread: place.key).card(for: request)
        guard (primary ? card.primary() : card.secondary()) != nil else { return false }
        // The notification is gone (macOS dismissed it): the ref waits for the bot, and the closure reads the composer's state for it from now on.
        raised.remove(ref)
        settling[ref] = .pressed
        places[ref] = place
        pass()
        track()
        return true
    }

    // MARK: what a notification says

    private static func hex(_ data: Data) -> String { data.map { String(format: "%02x", $0) }.joined() }

    private static func data(hex: String) -> Data? {
        func digit(_ c: UInt8) -> UInt8? {
            switch c {
            case 48...57: c - 48
            case 97...102: c - 87
            case 65...70: c - 55
            default: nil
            }
        }
        var bytes: [UInt8] = []
        var pair = hex.utf8.makeIterator()
        while let high = pair.next() {
            guard let low = pair.next(), let h = digit(high), let l = digit(low) else { return nil }
            bytes.append(h << 4 | l)
        }
        return Data(bytes)
    }

    static func place(of info: [String: String]) -> ThreadPlace? {
        guard let channel = info["channel"].flatMap(data(hex:)), let key = info["thread"] else { return nil }
        return ThreadPlace(channel: channel, key: key)
    }

    /// A request's notification is named by its place and the request: the same name replaces it, and `gone` removes it.
    static func id(of ref: MessageRef, at place: ThreadPlace) -> String { "\(hex(place.channel))/\(place.key)/\(ref.hex)" }

    /// `<bot> · #<channel>`: the line under the session's title.
    private static func botAndChannel(of thread: MessageThread?, at place: ThreadPlace, in reading: ReadingModel) -> String {
        let channel = Naming.channel(place.channel, in: reading)
        guard let thread else { return channel }
        return (thread.bot.map { Naming.botName($0, in: reading) } ?? "Pardner") + " \u{00B7} " + channel
    }

    /// The title over the line under it: the session's title over the bot and the channel, or, for a thread with no title, the bot and the channel alone over nothing, so that they are not written twice.
    private static func heading(of thread: MessageThread?, at place: ThreadPlace, in reading: ReadingModel) -> (title: String, under: String?) {
        let title = thread?.shownTitle ?? "", names = botAndChannel(of: thread, at: place, in: reading)
        return title.isEmpty ? (names, nil) : (title, names)
    }

    /// The session's title, then the board row's chip with the bot and the channel, then its detail; the buttons are the card's for a permission, a shell command and a held reply, and none for any other kind. A held
    /// reply's row has no detail: its body names the session at work, which the bot's link (`thread <id>` on the relay) does not.
    static func note(of request: Message, at place: ThreadPlace, in reading: ReadingModel) -> AppNotification {
        let channel = reading.channels[place.channel], thread = channel?.threads[place.key]
        let kind = request.ownerRequest
        let detail = kind.flatMap { kind in channel.flatMap { c in thread.flatMap { SessionsBoard.detail(of: kind, thread: $0, in: c) } } }
        let category: String? = switch kind {
        case .permission?: NotificationCategories.permission
        case .shell?: NotificationCategories.shell
        case .hold?: NotificationCategories.hold
        default: nil
        }
        let body = if case .hold(_, let other)? = kind { Naming.busy(other, in: reading) } else { [detail?.lead, detail?.text].compactMap { $0 }.joined(separator: " ") }
        let heading = heading(of: thread, at: place, in: reading)
        return AppNotification(id: id(of: request.ref, at: place), title: heading.title,
                    subtitle: ([SessionsBoard.chip(of: kind).rawValue] + [heading.under].compactMap { $0 }).joined(separator: " \u{00B7} "), body: body,
                    group: "\(hex(place.channel))/\(place.key)", category: category,
                    info: ["channel": hex(place.channel), "thread": place.key, "request": request.ref.hex])
    }

    /// The session's title over the bot and the channel, and `Done`, then how long the turn took when the bot said when it started.
    static func doneNote(of prompt: Message, at place: ThreadPlace, in reading: ReadingModel) -> AppNotification {
        let thread = reading.channels[place.channel]?.threads[place.key]
        var body = "Done"
        if let start = thread?.started[prompt.ref], let end = thread?.lastReply { body += " \u{00B7} " + Naming.elapsed(end.timeIntervalSince(start)) }
        let heading = heading(of: thread, at: place, in: reading)
        return AppNotification(id: "done/\(hex(place.channel))/\(place.key)/\(UUID().uuidString)", title: heading.title, subtitle: heading.under, body: body, group: "\(hex(place.channel))/\(place.key)", category: nil,
                    info: ["channel": hex(place.channel), "thread": place.key])
    }
}
