// What a session runs with, as the bot says it (session settings design 3.1, 3.3, 3.5): the three values, the model list of a bot's profile, the
// options a picker offers over them, and the terminal's words that change them.
import Foundation
import ProtocolHost

/// The permission mode a session or a channel's new threads start in; `normal` is the one the owner's Claude Code settings give.
public enum SessionMode: String, Sendable, CaseIterable {
    case normal, plan, bypass

    public var title: String { rawValue.capitalized }
}

/// A model, an effort level and a mode; `default` stands for a model or a level left to the agent.
public struct SessionChoice: Sendable, Equatable {
    public static let defaultWord = "default"
    /// What a channel starts from, and what the app shows until the bot has said otherwise.
    public static let initial = SessionChoice(model: defaultWord, effort: defaultWord, mode: .normal)

    public var model: String
    public var effort: String
    public var mode: SessionMode

    public init(model: String, effort: String, mode: SessionMode) { (self.model, self.effort, self.mode) = (model, effort, mode) }

    /// The `defaults` of a bot's notice or the `settings` of its line: the three fields together, or nil.
    init?(_ value: Any?) {
        guard let o = value as? [String: Any], let model = o["model"] as? String, !model.isEmpty, let effort = o["effort"] as? String, !effort.isEmpty,
              let mode = (o["mode"] as? String).flatMap(SessionMode.init(rawValue:)) else { return nil }
        self.init(model: model, effort: effort, mode: mode)
    }
}

/// The `settings` of the bot's line to `/model`, `/effort`, `/bypass` or `/plan` in a thread, and of its footer: what the session runs with, and
/// the thread's stored bypass switch, which `mode` hides while plan runs.
public struct ThreadSettings: Sendable, Equatable {
    public let choice: SessionChoice
    public let bypass: Bool

    init?(_ value: Any?) {
        guard let o = value as? [String: Any], let choice = SessionChoice(o), let flag = o["bypass"] as? NSNumber,
              CFGetTypeID(flag) == CFBooleanGetTypeID() else { return nil }
        (self.choice, bypass) = (choice, flag.boolValue)
    }
}

/// One model of a bot's list (its profile's `models`): what `/model` takes, its name and the levels it takes.
public struct ProfileModel: Sendable, Equatable {
    public let value: String
    public let name: String
    public let effort: [String]

    public init(value: String, name: String, effort: [String] = []) { (self.value, self.name, self.effort) = (value, name, effort) }

    /// An entry of the profile effect; nil without a value (one word: `/model` takes no more) and a name.
    init?(_ host: HostValue) {
        guard let value = host["value"]?.stringValue, let name = host["name"]?.stringValue, !value.isEmpty, !value.contains(where: \.isWhitespace) else { return nil }
        (self.value, self.name, effort) = (value, name, host["effort"]?.arrayValue?.compactMap(\.stringValue) ?? [])
    }
}

/// What the pickers offer for a bot's model list, which may be empty (no session connected yet): Default alone, and whatever the session runs.
public struct SessionOptions: Sendable, Equatable {
    public struct Option: Sendable, Equatable, Identifiable {
        public let value: String
        public let name: String
        public var id: String { value }
    }

    private static let standard = Option(value: SessionChoice.defaultWord, name: "Default")
    let models: [ProfileModel]

    public init(models: [ProfileModel]) { self.models = models }

    /// The models, the first of a repeated value only; a value the list lacks (`current`) is added, so that a picker never shows another.
    public func models(including current: String) -> [Option] {
        var out = models.reduce(into: [Option]()) { list, m in
            if !list.contains(where: { $0.value == m.value }) { list.append(Option(value: m.value, name: m.name)) }
        }
        if !out.contains(where: { $0.value == Self.standard.value }) { out.insert(Self.standard, at: 0) }
        if !out.contains(where: { $0.value == current }) { out.append(Option(value: current, name: current)) }
        return out
    }

    /// The levels `model` takes behind Default, with `current` added when it is not one; nil for a model the list says takes none.
    public func efforts(for model: String, including current: String) -> [Option]? {
        let entry = models.first { $0.value == model }
        if !models.isEmpty, let entry, entry.effort.isEmpty { return nil }
        var out = [Self.standard] + (entry?.effort ?? []).map { Option(value: $0, name: $0) }
        if !out.contains(where: { $0.value == current }) { out.append(Option(value: current, name: current)) }
        return out
    }

    /// `choice` with its effort back at Default when its model does not take it; a list that is not known keeps it.
    public func settled(_ choice: SessionChoice) -> SessionChoice {
        guard !models.isEmpty, choice.effort != SessionChoice.defaultWord else { return choice }
        let takes = models.first { $0.value == choice.model }?.effort.contains(choice.effort) ?? false
        return takes ? choice : SessionChoice(model: choice.model, effort: SessionChoice.defaultWord, mode: choice.mode)
    }
}

/// The terminal's words that set a value, as the bot reads them in a thread and at the top of a channel.
public enum SessionWord {
    /// The word that sets the model to `value`.
    public static func model(_ value: String) -> String { "/model \(value)" }
    /// The word that sets the effort to `level`.
    public static func effort(_ level: String) -> String { "/effort \(level)" }

    /// The word that reaches `new` whatever the thread runs, for a thread that has reported nothing yet: a `/bypass` word ends plan too, so Normal is `/bypass off`.
    public static func mode(to new: SessionMode) -> String {
        switch new {
        case .plan: "/plan on"
        case .bypass: "/bypass on"
        case .normal: "/bypass off"
        }
    }

    /// Whether `settings`, what the bot reports after `word`, shows the word took effect: the value it names is the one in force. `/bypass on` is in
    /// force only when the mode is bypass (the choice is stored while another mode runs), and `/bypass off` when neither the mode nor the stored switch is bypass.
    public static func confirms(_ word: String, by settings: ThreadSettings) -> Bool {
        let parts = word.split(separator: " ", omittingEmptySubsequences: false).map(String.init)
        guard parts.count == 2 else { return false }
        let choice = settings.choice
        switch (parts[0], parts[1]) {
        case ("/model", let value): return choice.model == value
        case ("/effort", let level): return choice.effort == level
        case ("/bypass", "on"): return choice.mode == .bypass
        case ("/bypass", "off"): return choice.mode == .normal && !settings.bypass
        case ("/plan", "on"): return choice.mode == .plan
        case ("/plan", "off"): return choice.mode != .plan
        default: return false
        }
    }

    /// The word that moves from `current` to `new`; nil when they are the same. A `/bypass` word also ends plan, and `/plan off` alone returns to
    /// bypass when the thread's stored switch is on (`bypassStored`), so a thread leaves plan for Normal by `/bypass off` then.
    public static func mode(to new: SessionMode, from current: SessionMode, bypassStored: Bool) -> String? {
        guard new != current else { return nil }
        switch new {
        case .plan: return "/plan on"
        case .bypass: return "/bypass on"
        case .normal: return current == .bypass || bypassStored ? "/bypass off" : "/plan off"
        }
    }
}
