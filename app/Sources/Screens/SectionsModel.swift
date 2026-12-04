// What the sidebar's sections read and do (sidebar sections design 4, 6, 7): the shown tree over the reading model, the acts through the
// controller, the folds kept on this Mac, and a channel made from a section moved there once it shows. No view lives here.
import Conversation
import Foundation
import Observation
import Relay

@MainActor @Observable
public final class SectionsModel {
    /// A section as the sidebar draws it: only the channels this device holds, in the content's order. An empty one stays. `parent` is the section
    /// it sits in (nil at top level) and `depth` how many sections lie above it.
    public struct Group: Equatable, Identifiable {
        public let id: String
        public let name: String
        public let channels: [Data]
        public let parent: String?
        public let depth: Int

        init(id: String, name: String, channels: [Data], parent: String? = nil, depth: Int = 0) {
            (self.id, self.name, self.channels, self.parent, self.depth) = (id, name, channels, parent, depth)
        }
    }

    /// The sidebar's rows: the sections in the order they are drawn (each one, then its subsections: a section's channels come first, design 5), then
    /// the "Channels" group (held channels no section lists, in today's order).
    public struct Tree: Equatable {
        public let sections: [Group]
        public let rest: [Data]

        func group(_ id: String) -> Group? { sections.first { $0.id == id } }

        /// The ids of the sections directly under `parent` (nil: top level), in order: the siblings of each.
        func children(of parent: String?) -> [String] { sections.filter { $0.parent == parent }.map(\.id) }

        /// `id` and every section under it: they follow it in the drawn order, one level deeper or more.
        func subtree(_ id: String) -> [Group] {
            guard let start = sections.firstIndex(where: { $0.id == id }) else { return [] }
            return [sections[start]] + sections[(start + 1)...].prefix { $0.depth > sections[start].depth }
        }
    }

    public enum Direction { case up, down }

    /// Makes one act through the controller; the answer lands in `finish`.
    public typealias Arranger = @MainActor (SectionAct) async throws -> SendOutcome

    static let foldedKey = "sections.folded"

    /// The sections whose rows are folded, by id; kept in the defaults of this Mac and never sent.
    public private(set) var folded: Set<String>
    public private(set) var problem: String?
    public private(set) var working = false
    /// Whether the last act was queued: a name field closes on it and stays open, with its text, on any other answer.
    public private(set) var queued = false

    private let conversation: ConversationModel
    private let arrange: Arranger
    private let defaults: UserDefaults
    /// Channels made from a section and not yet moved there: kept in memory only (design 7), so a quit leaves them under "Channels".
    private var waiting: [Data: String] = [:]
    /// The waiting channels whose move is asked and not answered: a settle in between makes no second move.
    private var moving: Set<Data> = []

    public init(conversation: ConversationModel, channels: ChannelsModel, defaults: UserDefaults = .standard, arrange: @escaping Arranger) {
        (self.conversation, self.arrange, self.defaults) = (conversation, arrange, defaults)
        folded = Set(defaults.stringArray(forKey: Self.foldedKey) ?? [])
        conversation.onReading = { [weak self] in self?.settle() }
        channels.onCreated = { [weak self] channel, section in
            self?.waiting[channel] = section
            self?.settle()
        }
    }

    // MARK: what the sidebar draws

    /// The tree the sidebar draws; with no arrangement it is every held channel under "Channels".
    public var tree: Tree {
        let reading = conversation.reading
        let held = Set(MainWindow.ordered(reading))
        // The link has read the parents into a tree (nested sections design 2), so a walk from the top level reaches every section once.
        let shown = reading.arrangement.sections ?? []
        var sections: [Group] = []
        func walk(_ parent: String?, _ depth: Int) {
            for section in shown where section.parent == parent {
                sections.append(Group(id: section.id, name: section.name, channels: section.channels.filter(held.contains), parent: parent, depth: depth))
                walk(section.id, depth + 1)
            }
        }
        walk(nil, 0)
        let listed = Set(sections.flatMap(\.channels))
        return Tree(sections: sections, rest: MainWindow.ordered(reading).filter { !listed.contains($0) })
    }

    /// Every section act is offered only while the device has read everything (design 4.1).
    public var current: Bool { conversation.reading.arrangement.current }
    /// A copy of a kind 17 is still to come: the line says the sections of the other devices are being read.
    public var behind: Bool { conversation.reading.arrangement.behind }
    /// The device's own tree took no part when read back: the line says why.
    public var notApplied: Bool { conversation.reading.arrangement.notApplied }

    /// The sections the sidebar draws: those with no folded section above them.
    public var visible: [Group] {
        var hiddenBelow: Int?
        return tree.sections.filter { group in
            if let depth = hiddenBelow, group.depth > depth { return false }
            hiddenBelow = isFolded(group.id) ? group.depth : nil
            return true
        }
    }

    /// A section moves up or down among its siblings, the sections under the same parent.
    public func canMove(section: String, _ direction: Direction) -> Bool {
        let tree = tree
        return tree.group(section).map { canMove(tree.children(of: $0.parent), section, direction) } ?? false
    }

    /// A channel moves up or down among the channels its section shows; "Channels" has no order of its own.
    public func canMove(channel: Data, _ direction: Direction) -> Bool {
        guard let siblings = siblings(of: channel) else { return false }
        return canMove(siblings, channel, direction)
    }

    // MARK: the acts

    /// Each act is refused here, with nothing called, while the device is not current or an act is in flight.
    public func newSection(name: String, channel: Data? = nil, parent: String? = nil) { run(.newSection(name: name, channel: channel, parent: parent)) }
    public func rename(section: String, to name: String) { run(.renameSection(section: section, name: name)) }
    public func remove(section: String) { run(.removeSection(section: section)) }

    public func move(section: String, _ direction: Direction) {
        let tree = tree
        guard let group = tree.group(section) else { return }
        let ids = tree.children(of: group.parent)
        guard canMove(ids, section, direction) else { return }
        run(.moveSection(section: section, parent: group.parent, before: before(ids, section, direction)))
    }

    /// Into `parent` as its last subsection, or out to the top level with nil.
    public func move(section: String, into parent: String?) { run(.moveSection(section: section, parent: parent, before: nil)) }

    /// A drop's act, already computed from the shown order (`SidebarDrag.act`); refused like any other act while not current.
    func drop(_ act: SectionAct) { run(act) }

    /// Into `section` as its last channel, or out to "Channels" with nil.
    public func move(channel: Data, into section: String?) { run(.moveChannel(channel: channel, section: section, before: nil)) }

    public func move(channel: Data, _ direction: Direction) {
        guard let siblings = siblings(of: channel), canMove(siblings, channel, direction), let section = section(of: channel) else { return }
        run(.moveChannel(channel: channel, section: section, before: before(siblings, channel, direction)))
    }

    private func run(_ act: SectionAct) {
        guard current, !working else { return }
        (working, queued, problem) = (true, false, nil)
        Task {
            do { finish(try await arrange(act), for: act) } catch { finishFailure(error) }
        }
    }

    /// Drops the line of the last refusal, as a name field opening does.
    public func clearProblem() { problem = nil }

    func finish(_ outcome: SendOutcome, for act: SectionAct) {
        (working, queued) = (false, false)
        switch outcome {
        case .queued: queued = true
        case .notSaved: problem = "Pardner could not save the change. Try again."
        case .ended: problem = "Pardner is not connected. Try again in a moment."
        case .refused(let reason):
            switch (reason, act) {
            case ("not-ready", _): break // the reading moved between the check and the call: the act is not made, and the person acts again
            case ("too-many", _): problem = "There are too many sections, or too many channels in sections. Remove some and try again."
            case ("bad-input", .newSection), ("bad-input", .renameSection): problem = ChannelsModel.deviceNameRule
            case ("bad-input", _): problem = "This section or channel changed on another device. Try again."
            default: problem = "Pardner could not make this change. Try again in a moment."
            }
        }
    }

    func finishFailure(_ error: Error) {
        (working, problem) = (false, Problem.sentence("Pardner could not do this", error, next: "Try again."))
    }

    // MARK: Move Up and Move Down

    // Up and Down name a `before` among the shown neighbours. The protocol puts the moved channel directly before `before` in the whole
    // content, channels this device does not hold included (`applyAct`, `channel-move`), and drops those only afterwards: the shown order is
    // the content's order minus them, so a shown neighbour is always a right place, and the unheld ones between never show.
    private func canMove<T: Equatable>(_ items: [T], _ item: T, _ direction: Direction) -> Bool {
        guard let index = items.firstIndex(of: item) else { return false }
        return direction == .up ? index > 0 : index < items.count - 1
    }

    /// Up: the item above. Down: the item two below, which is directly after the one below; nil, last, when none is.
    private func before<T: Equatable>(_ items: [T], _ item: T, _ direction: Direction) -> T? {
        guard let index = items.firstIndex(of: item) else { return nil }
        if direction == .up { return items[index - 1] }
        return index + 2 < items.count ? items[index + 2] : nil
    }

    private func section(of channel: Data) -> String? { tree.sections.first { $0.channels.contains(channel) }?.id }
    private func siblings(of channel: Data) -> [Data]? { tree.sections.first { $0.channels.contains(channel) }?.channels }

    // MARK: folds

    public func isFolded(_ section: String) -> Bool { folded.contains(section) }

    /// Folds or unfolds a section on this Mac; nothing is sent.
    public func toggleFold(_ section: String) {
        if !folded.insert(section).inserted { folded.remove(section) }
        defaults.set(folded.sorted(), forKey: Self.foldedKey)
    }

    // MARK: a channel made from a section

    /// Asks the move of each waiting channel that the reading now holds, while the device is current. A section gone forgets the channel; an answer
    /// that is not final (`not-ready`, not saved, ended, a throw) keeps it for the next settle, as design 7 moves it once the device is current.
    func settle() {
        guard current else { return }
        let reading = conversation.reading
        for (channel, section) in waiting where reading.channels[channel] != nil && !moving.contains(channel) {
            guard reading.arrangement.sections?.contains(where: { $0.id == section }) == true else {
                waiting[channel] = nil
                continue
            }
            moving.insert(channel)
            Task { await move(channel, into: section) }
        }
    }

    private func move(_ channel: Data, into section: String) async {
        let outcome = try? await arrange(.moveChannel(channel: channel, section: section, before: nil))
        moving.remove(channel)
        switch outcome {
        case .queued, .refused("bad-input"), .refused("too-many"): waiting[channel] = nil // moved, or it no longer fits: it stays under "Channels"
        default: break
        }
    }
}
