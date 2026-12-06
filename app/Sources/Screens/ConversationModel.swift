// What the main window reads (app data design, 6): the controller's deliveries and profiles folded, in order, into the reading model.
// The controller owns the connection; this owns nothing but the model the views draw.
import Conversation
import Foundation
import Observation
import Relay

@MainActor @Observable
public final class ConversationModel {
    public private(set) var reading: ReadingModel
    /// How many times a reset emptied the reading: the notifier tells a new start of the connection from a message by it (menu bar item design 4.2).
    public private(set) var generation = 0
    /// The paged history: what asks for older pages, and what the start's cover and the progress rows read (paged-history design 5).
    public let history = HistoryModel()
    /// The message search: its run, its results and its cache of opened texts (search design 4.3). Emptied on a reset, never replaced.
    public let search = SearchModel()
    @ObservationIgnored private let controller: PairingController?
    @ObservationIgnored private var watching: Task<Void, Never>?

    public init(controller: PairingController) {
        (self.controller, reading) = (controller, ReadingModel())
        history.source = controller
        search.source = controller
        history.reading = { [weak self] in self?.reading ?? ReadingModel() }
    }

    /// A model with no controller, for a preview or a test: it draws `reading` as given.
    public init(reading: ReadingModel = ReadingModel()) {
        (controller, self.reading) = (nil, reading)
        history.reading = { [weak self] in self?.reading ?? ReadingModel() }
    }

    /// Follows the controller's readings until they finish (the app quits).
    func start() {
        guard let controller, watching == nil else { return }
        let readings = controller.readings
        watching = Task { [weak self] in
            for await event in readings { self?.apply(event) }
        }
    }

    /// The person's own app devices, from the Devices list: their replies to a request count even where they never prompted.
    public func setOwnDevices(_ ids: Set<Data>) {
        own = ids
        reading.setOwnDevices(ids)
    }
    /// The bots the Devices list names, removed ones too: only a state (kind 8) one of them wrote sets a channel's setup and defaults.
    public func setOwnBots(_ ids: Set<Data>) {
        ownBots = ids
        reading.setOwnBots(ids)
    }
    /// The display names of the bots, from the pairing store.
    public func setBotNames(_ names: [Data: String]) {
        botNames = names
        reading.setBotNames(names)
    }

    /// The avatars of the bots, from the pairing store.
    public func setBotAvatars(_ avatars: [Data: Data]) {
        botAvatars = avatars
        reading.setBotAvatars(avatars)
    }

    /// A new device list: which devices are the person's own apps, and the display names and avatars of the bots (known from the store before the log is read).
    func learn(_ state: DevicesState) {
        own = Set(state.rows.filter { $0.kind == .app && $0.active }.map(\.id))
        ownBots = Set(state.rows.filter { $0.kind == .bot }.map(\.id))
        reading.setOwn(devices: own, bots: ownBots) // one pass over the channels for both
        setBotNames(state.notes.compactMapValues(\.name))
        setBotAvatars(state.avatars)
    }
    // Kept across a reset: the list and the readings come by two streams, so a new connection's list can arrive before its reset.
    @ObservationIgnored private var own: Set<Data> = []
    @ObservationIgnored private var ownBots: Set<Data> = []
    @ObservationIgnored private var botNames: [Data: String] = [:]
    @ObservationIgnored private var botAvatars: [Data: Data] = [:]

    /// Asked after a `profile-write` effect is folded in, with the profile the pane stands on: the Profile pane clears the edits it sees saved and the values in flight (design 8.2, 8.4).
    @ObservationIgnored var onProfileWrite: ((ShownProfile) -> Void)?

    func apply(_ event: ReadingEvent) {
        switch event {
        case .delivered(let views):
            history.take(views: views)
            search.take(views: views)
            // Only a message or a deletion changes what is read: a `rest` or an incarnation draws nothing again (design 5.5).
            if views.contains(where: { ["message", "deletion"].contains($0["do"]?.stringValue) }) { reading.take(views: views) }
        case .profile(let profile): reading.take(profile: profile)
        case .usage(let usage): reading.take(usage: usage)
        case .names(let names): reading.take(names: names)
        case .arrangement(let sections): reading.take(arrangement: sections)
        case .profileWrite(let write):
            reading.take(profileWrite: write)
            onProfileWrite?(reading.profileShown)
        case .loaded:
            history.takeLoaded()
            search.takeLoaded()
        case .page(let effect): history.take(page: effect)
        case .found(let effect): search.take(found: effect)
        case .dropped(let effect): reading.take(dropped: effect)
        case .unreached: history.unreached()
        case .reset:
            history.reset()
            search.reset()
            generation += 1
            reading = ReadingModel()
            reading.setOwnDevices(own)
            reading.setOwnBots(ownBots)
            reading.setBotNames(botNames)
            reading.setBotAvatars(botAvatars)
        }
    }
}
