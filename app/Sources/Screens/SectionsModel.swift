// What the sidebar's sections read and do (sidebar sections design 4, 6, 7): the shown tree over the reading model, the acts through the
// controller, and the folds kept on this Mac. No view lives here.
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

    /// How one act ended: made (queued for the relay), or not, with the sentence that says why (nil when nothing is to be said: the reading moved, or the device
    /// stopped being current and the sidebar's line says so).
    public enum End: Equatable { case made, notMade(String?) }

    /// Called on the main actor with the end of the act it was given with, and of no other: a name field reacts to its own act.
    public typealias Completion = @MainActor (End) -> Void

    static let foldedKey = "sections.folded"

    /// The sections whose rows are folded, by id; kept in the defaults of this Mac and never sent.
    public private(set) var folded: Set<String>
    public private(set) var problem: String?
    public private(set) var working = false
    /// The acts made and not yet sent, in the order the person made them: one is in flight at a time, and the next goes when it ends.
    private var queue: [(act: SectionAct, completion: Completion?)] = []

    private let conversation: ConversationModel
    private let arrange: Arranger
    private let defaults: UserDefaults

    public init(conversation: ConversationModel, defaults: UserDefaults = .standard, arrange: @escaping Arranger) {
        (self.conversation, self.arrange, self.defaults) = (conversation, arrange, defaults)
        folded = Set(defaults.stringArray(forKey: Self.foldedKey) ?? [])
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

    /// A channel moves up or down among the channels its section shows; "Channels" has no order of its own.
    public func canMove(channel: Data, _ direction: Direction) -> Bool {
        guard let siblings = siblings(of: channel) else { return false }
        return canMove(siblings, channel, direction)
    }

    // MARK: the acts

    /// Each act joins the queue, in the order the person made them, and is sent when the ones before it have ended. Nothing is queued while the device is not
    /// current (design 4.1): the act is refused with nothing called, and `completion` ends as not made.
    public func newSection(name: String, channel: Data? = nil, then completion: Completion? = nil) { enqueue(.newSection(name: name, channel: channel), completion) }
    public func rename(section: String, to name: String, then completion: Completion? = nil) { enqueue(.renameSection(section: section, name: name), completion) }
    public func remove(section: String) { enqueue(.removeSection(section: section)) }

    /// A drop's act, already computed from the shown order (`SidebarDrag.act`). The protocol judges it against the tree of the moment it is sent and refuses
    /// it with the usual line when it no longer fits.
    func drop(_ act: SectionAct) { enqueue(act) }

    /// Into `section` as its last channel, or out to "Channels" with nil.
    public func move(channel: Data, into section: String?) { enqueue(.moveChannel(channel: channel, section: section, before: nil)) }

    public func move(channel: Data, _ direction: Direction) {
        guard let siblings = siblings(of: channel), canMove(siblings, channel, direction), let section = section(of: channel) else { return }
        enqueue(.moveChannel(channel: channel, section: section, before: before(siblings, channel, direction)))
    }

    private func enqueue(_ act: SectionAct, _ completion: Completion? = nil) {
        guard current else { completion?(.notMade(nil)); return }
        problem = nil
        queue.append((act, completion))
        sendNext()
    }

    /// Sends the act at the head of the queue unless one is in flight. The device may have stopped being current since the acts were made: they are all dropped
    /// then, each ending as not made with no sentence of its own, and the sidebar's line says that the sections are being read.
    private func sendNext() {
        guard !working, !queue.isEmpty else { return }
        guard current else {
            let dropped = queue
            queue = []
            for entry in dropped { entry.completion?(.notMade(nil)) }
            return
        }
        let (act, completion) = queue.removeFirst()
        working = true
        Task {
            do { finish(try await arrange(act), for: act, then: completion) } catch { finishFailure(error, then: completion) }
        }
    }

    /// Drops the line of the last refusal, as a name field opening does.
    public func clearProblem() { problem = nil }

    /// Puts a sentence on the sidebar's line: the end of an act whose name field is no longer there to show it.
    public func show(_ sentence: String) { problem = sentence }

    func finish(_ outcome: SendOutcome, for act: SectionAct, then completion: Completion? = nil) {
        switch outcome {
        case .queued: ended(.made, completion)
        case .notSaved: ended(.notMade("Pardner could not save the change. Try again."), completion)
        case .ended: ended(.notMade("Pardner is not connected. Try again in a moment."), completion)
        case .refused(let reason):
            switch (reason, act) {
            case ("not-ready", _): ended(.notMade(nil), completion) // the reading moved between the check and the call: the act is not made, and the person acts again
            case ("too-many", _): ended(.notMade("There are too many sections, or too many channels in sections. Remove some and try again."), completion)
            case ("bad-input", .newSection), ("bad-input", .renameSection): ended(.notMade(ChannelsModel.deviceNameRule), completion)
            case ("bad-input", _): ended(.notMade("This section or channel changed on another device. Try again."), completion)
            default: ended(.notMade("Pardner could not make this change. Try again in a moment."), completion)
            }
        }
    }

    func finishFailure(_ error: Error, then completion: Completion? = nil) {
        ended(.notMade(Problem.sentence("Pardner could not do this", error, next: "Try again.")), completion)
    }

    /// An act's own success clears the line, as the person's next act does. An act with a completion leaves its sentence to it; one with none puts it on the line.
    private func ended(_ result: End, _ completion: Completion?) {
        working = false
        if case .made = result { problem = nil }
        if let completion {
            completion(result)
        } else if case .notMade(let sentence?) = result {
            problem = sentence
        }
        sendNext()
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

    /// The names of the sections `channel` sits in, from the top level down, as stored (the sidebar draws them in capitals, the path keeps the name); empty
    /// when it sits in no section.
    public func path(of channel: Data) -> [String] {
        let tree = tree
        var names: [String] = []
        var next = tree.sections.first { $0.channels.contains(channel) }
        // The tree is walked from the top level, so each parent is a section shown and the climb ends.
        while let group = next {
            names.insert(group.name, at: 0)
            next = group.parent.flatMap(tree.group)
        }
        return names
    }

    // MARK: folds

    public func isFolded(_ section: String) -> Bool { folded.contains(section) }

    /// Folds or unfolds a section on this Mac; nothing is sent.
    public func toggleFold(_ section: String) {
        if !folded.insert(section).inserted { folded.remove(section) }
        defaults.set(folded.sorted(), forKey: Self.foldedKey)
    }
}
