// What a request's card decides (requests design 2.1 and 2.2): the controls of each type and the answer they build, the keys, and where the card stands
// after a reply. One model per request, kept by its thread's `ComposerModel`, which sends the reply (a kind 10) through the outbox and binds it by name.
import Conversation
import Foundation
import Observation

/// A button of a card.
public struct RequestControl: Equatable {
    public let title: String
    public let enabled: Bool
}

/// What a card shows besides the request: its controls (and what went wrong with the last attempt), a reply on its way, or where the request ended.
public enum RequestPhase: Equatable {
    /// The controls show, with these lines in `danger` under them: the bot's reason for the last reply, or `Not sent.` and why, or `Not delivered.`.
    case asking(notes: [String])
    case sending
    case ended(RequestStatus)
}

/// A setup's controls and what they send (the core reads the selection against the models it offered: `choiceOf`, src/core/setup.ts).
struct SetupChoice: Equatable {
    let request: SetupRequest
    var model: String
    var effort: String
    var bypass: Bool

    static let `default` = "default"

    init(_ request: SetupRequest) {
        (self.request, model, effort, bypass) = (request, request.selection.model, request.selection.effort, request.selection.bypass)
        if !effortOptions.contains(effort) { effort = Self.default }
    }

    private var defaultEntry: SetupModel? { request.models.first { $0.isDefault } }

    /// The models the picker lists: the request's, with a leading Default when none of them stands for the default. Empty when the agent lists none.
    var modelOptions: [(value: String, name: String)] {
        guard !request.models.isEmpty else { return [] }
        let listed = request.models.map { (value: $0.value, name: $0.displayName) }
        return defaultEntry == nil ? [(Self.default, "Default")] + listed : listed
    }

    /// The picker's selection: `default` is the entry that stands for the default.
    var shownModel: String { model == Self.default ? defaultEntry?.value ?? Self.default : model }

    private var entry: SetupModel? { model == Self.default ? defaultEntry : request.models.first { $0.value == model } }

    /// `Default` first, then the levels the chosen model takes, or the request's when it lists no model; none for a model without effort.
    var effortOptions: [String] {
        let levels = request.models.isEmpty ? request.efforts : (entry.flatMap { $0.supportsEffort ? $0.supportedEffortLevels : nil } ?? [])
        return levels.isEmpty ? [] : [Self.default] + levels
    }

    /// A model chosen; an effort it does not take goes back to Default.
    mutating func choose(model new: String) {
        model = defaultEntry?.value == new ? Self.default : new
        if !effortOptions.contains(effort) { effort = Self.default }
    }

    var answer: [String: Any] { ["type": "setup", "selection": ["model": model, "effort": effort, "bypass": bypass]] }
}

/// The choices of one question: its picked labels and what the owner typed as another answer.
struct QuestionChoice: Equatable {
    var picked: [String] = []
    var other = ""

    private var typed: String { other.trimmingCharacters(in: .whitespacesAndNewlines) }

    /// The answer by the question's kind, or nil while there is none: a single choice is a string, Other's text replacing it; a multiple one is an array of
    /// the labels in the question's order, Other's text one more entry.
    func answer(_ question: RequestQuestion) -> Any? {
        if question.multiSelect {
            let all = question.options.map(\.label).filter(picked.contains) + (typed.isEmpty ? [] : [typed])
            return all.isEmpty ? nil : all
        }
        return typed.isEmpty ? picked.first : typed
    }
}

@MainActor @Observable
public final class RequestCardModel {
    /// The request's message (kind 9).
    public let request: Message
    /// The request decoded, or nil when this device cannot read it or does not know its type.
    public let owner: OwnerRequest?
    var setup: SetupChoice?
    var questions: [QuestionChoice] = []
    /// Whether the whole input is shown, past `limit` characters.
    public var showAll = false
    /// The marked texts, each once on first read: `owner` is fixed, and marking a megabyte takes a noticeable time. `showAll` only moves the cut.
    @ObservationIgnored private lazy var markedCommand = command.map(CodeMarks.shown)
    @ObservationIgnored private lazy var markedText = permissionText.map(CodeMarks.shown)
    @ObservationIgnored private lazy var markedOtherInput = otherInputText.map(CodeMarks.shown)
    @ObservationIgnored private lazy var markedShell: (command: String, folder: String)? = {
        guard case .shell(let command, let folder)? = owner else { return nil }
        return (CodeMarks.shown(command), CodeMarks.shown(folder))
    }()
    /// The marked `subject` and the bound folder it was written from: the folder can change under a card, the input cannot.
    @ObservationIgnored private var markedSubject: (folder: String?, text: String?)?
    @ObservationIgnored private weak var composer: ComposerModel?

    /// A permission's input or plan is cut here until Show all.
    static let limit = 4_000

    init(request: Message, composer: ComposerModel) {
        (self.request, self.composer) = (request, composer)
        owner = request.ownerRequest
        switch owner {
        case .setup(let s): setup = SetupChoice(s)
        case .question(let q): questions = Array(repeating: QuestionChoice(), count: q.count)
        default: break
        }
    }

    // MARK: what the card shows

    private var thread: MessageThread? {
        guard let composer, let key = composer.thread else { return nil }
        return composer.reading.channels[composer.channel]?.threads[key]
    }

    /// The request's status in the reading, `open` until it says otherwise.
    var status: RequestStatus { thread?.requests[request.ref] ?? .open }

    public var phase: RequestPhase {
        guard status == .open else { return .ended(status) }
        switch composer?.replyState(request.ref) {
        case .sending: return .sending
        case .notSent(let why): return .asking(notes: ["Not sent.", why])
        case .notDelivered: return .asking(notes: ["Not delivered."])
        case nil:
            let reason = composer?.thisDevice.flatMap { thread?.reason(of: request.ref, from: $0) }
            return .asking(notes: reason.map { [$0] } ?? [])
        }
    }

    /// What an ended card says: the owner's answer while it goes to the bot and once the bot took it, else the status's words. A setup the
    /// bot took is rewritten by the bot itself (`Set: …`).
    public var endedWords: String {
        guard status == .replied || status == .answered, let owner, let json = thread?.answers[request.ref] else { return status.words }
        return Self.words(answer: json, to: owner) ?? status.words
    }

    /// The owner's answer to a permission once the card ended on it: true for Allowed, false for Denied; nil for any other card.
    public var verdict: Bool? {
        guard case .ended = phase, case .permission? = owner else { return nil }
        switch endedWords {
        case Self.allowed: return true
        case Self.denied: return false
        default: return nil
        }
    }

    /// What a permission asked to run or touch, in one line: its input's command, else its file; nil for any other card. Longer than `limit` scalars, which the row's
    /// one line cannot show, it keeps the first and the last half of them around `…`, as the row truncates in the middle (the end of a command is what the owner must see).
    /// The cut is made before the marking, so no marker is split, and then the hidden and direction-changing characters, and the scalars past the 30th of a Character
    /// (each as `[U+XXXX]`, a run of marks as one marker and a `[+N more]`), are written (`CodeMarks.shown`): a head or a tail that is one stack of marks is about 60 characters.
    /// A `[+N more]` beside the `…` counts the marks of the half it is in alone, so a stack cut in the middle shows a count for each end, not for the whole.
    public var subject: String? {
        guard case .permission(let p)? = owner else { return nil }
        let folder = composer.flatMap { c in thread?.bot.flatMap { c.reading.channels[c.channel]?.bound[$0]?.bind.folder } }
        if let marked = markedSubject, marked.folder == folder { return marked.text }
        let text = Self.subject(ofInput: p.input, folder: folder).map(Self.shownLine)
        markedSubject = (folder, text)
        return text
    }

    /// `text` as one line is drawn: past `limit` scalars its first and last half around `…`, then marked as `subject` describes. The sessions board's rows draw a
    /// command and a subject by it.
    static func shownLine(_ text: String) -> String {
        guard text.unicodeScalars.count > limit else { return CodeMarks.shown(text) }
        let (head, tail) = ends(of: text, keeping: limit / 2)
        return CodeMarks.shown(head) + "\u{2026}" + CodeMarks.shown(tail)
    }

    /// The first and the last `count` scalars of `text`, each end shortened to a Character boundary when one lies within a Character's usual length of the cut (a
    /// flag or a family is left out whole, not split); a Character longer than that, which only a stack of marks makes, is cut on the scalar.
    private static func ends(of text: String, keeping count: Int) -> (head: String, tail: String) {
        let scalars = text.unicodeScalars
        let headCut = scalars.index(scalars.startIndex, offsetBy: count)
        let tailCut = scalars.index(scalars.endIndex, offsetBy: -count)
        // One forward pass over the Characters, which is linear for every text: asking whether a scalar index is a Character boundary reads back to the start
        // of its Character (as long as the text in a stack of marks), and a step back in a run of flags counts the run back to its start.
        var headEnd = text.startIndex, tailStart = text.endIndex
        var index = text.startIndex
        while index < text.endIndex {
            if index <= headCut { headEnd = index }
            if index >= tailCut { tailStart = index; break }
            index = text.index(after: index)
        }
        if scalars.distance(from: headEnd, to: headCut) > CodeMarks.stackLimit { headEnd = headCut }
        if scalars.distance(from: tailCut, to: tailStart) > CodeMarks.stackLimit { tailStart = tailCut }
        return (String(scalars[..<headEnd]), String(scalars[tailStart...]))
    }

    /// The command of a permission's `input`, else its file written from the channel's bound `folder`, as the call's line writes it.
    static func subject(ofInput json: String, folder: String?) -> String? {
        guard let input = (try? JSONSerialization.jsonObject(with: Data(json.utf8))) as? [String: Any] else { return nil }
        return (input["command"] as? String) ?? (input["file_path"] as? String).map { ToolPath.relative($0, to: folder) }
    }

    static let allowed = "Allowed", denied = "Denied"

    /// The answer a reply's body (`{answer}`) gives, in the words of the button that sent it; nil for a setup and a body it cannot read.
    static func words(answer json: String, to owner: OwnerRequest) -> String? {
        guard let reply = (try? JSONSerialization.jsonObject(with: Data(json.utf8))) as? [String: Any], let body = reply["answer"] as? [String: Any] else { return nil }
        func either(_ key: String, _ yes: String, _ no: String) -> String? { (body[key] as? Bool).map { $0 ? yes : no } }
        switch owner {
        case .setup: return nil
        case .permission: return either("allow", allowed, denied)
        case .shell: return either("run", "Ran", "Not run")
        case .hold: return either("send", "Sent anyway", "Not sent")
        case .terminal: return either("go", "Sent here", "Not sent")
        case .question(let asked):
            if body["answers"] is NSNull { return "Skipped" }
            guard let answers = body["answers"] as? [String: Any] else { return nil }
            let each = asked.compactMap { question -> String? in
                switch answers[question.text] {
                case let one as String: one
                case let many as [String]: many.joined(separator: ", ")
                default: nil
                }
            }
            return each.isEmpty ? nil : "Answered: " + each.joined(separator: "; ")
        }
    }

    /// A permission's input as an object, nil for any other card and for a plan approval, which draws the plan in place of the input.
    private var permissionInput: [String: Any]? {
        guard case .permission(let p)? = owner, p.plan == nil else { return nil }
        return (try? JSONSerialization.jsonObject(with: Data(p.input.utf8))) as? [String: Any]
    }

    /// The command a permission asks to run, from its input's `command`; nil for any other permission, any other card and an empty command. The card
    /// draws it in monospace as written; the input's other fields follow it in `otherInput` (#137).
    public var command: String? {
        (permissionInput?["command"] as? String).flatMap { $0.isEmpty ? nil : $0 }
    }

    /// Whether the card draws a command: while it asks or sends; an ended card reads as any permission does, from its title.
    public var asksCommand: Bool {
        if case .ended = phase { return false }
        return command != nil
    }

    /// Whether a command is drawn on two lines with Show full command until the owner opens it: past two lines or `foldedCharacters`, about two
    /// lines of the card at the panel's width: the maintainer chose a short card over the whole command (2026-11-26). A line ends at any newline,
    /// `\r\n` included, which Swift counts as one Character.
    static func folds(_ command: String) -> Bool {
        command.count > foldedCharacters || command.split(whereSeparator: \.isNewline).count > 2
    }
    static let foldedCharacters = 140

    /// Whether the command as drawn folds: the marked text counts, since a hidden code point is drawn as eight characters or more.
    public var commandFolds: Bool { markedCommand.map(Self.folds) ?? false }

    /// The `!command` card's command and folder as drawn, marked as `shownCommand` is and whole: the owner confirms all of what runs. Nil for any other card.
    public var shownShell: (command: String, folder: String)? { markedShell }

    /// The command as drawn: hidden and direction-changing characters, and the scalars past the 30th of a Character, are written as `[U+XXXX]`
    /// (a run of marks past it as its first `[U+XXXX]` and the others as one `[+N more]`; `CodeMarks.shown`), the owner approves what is drawn; a folded one is then cut at `limit` before the
    /// view limits its lines, so that a heredoc of hundreds of kilobytes is not laid out whole; whole once `showAll`. The cut bounds the hidden scalars, each of which is marked
    /// as characters of its own: the marks of a Character are bounded by the count (about 30 hidden ones written, a marker and a count), and the 30 drawn are one Character
    /// with their base, which the cut counts as one and does not split. The other scalars past the 30th are written one by one, so a Character of many Prepend scalars is
    /// cut at `limit` like a run of hidden ones.
    public var shownCommand: String? {
        guard let marked = markedCommand else { return nil }
        return Self.folds(marked) && !showAll ? Self.cut(marked) ?? marked : marked
    }

    /// `marked` cut at `limit` characters, before a `[U+XXXX]` or a `[+N more]` the limit would split, and before the `[U+XXXX]` that a `[+N more]` follows when the cut would leave
    /// it without its count; nil when it is within the limit. The text is marked first: the
    /// limit bounds what is drawn, and a marker is several characters for one hidden scalar.
    static func cut(_ marked: String) -> String? {
        guard let end = marked.index(marked.startIndex, offsetBy: limit, limitedBy: marked.endIndex), end < marked.endIndex else { return nil }
        // The `[` and the `]` are found by scalar: a Prepend letter before the `[`, or a combining mark after a hidden scalar, joins it into one
        // Character that is not "[" or "]".
        let scalars = marked.unicodeScalars
        var stop = end
        // `[+`, up to 15 digits and ` more]` are at most 23 scalars: the look-ahead of 24 finds the `]` of any count.
        if let open = scalars[..<end].lastIndex(of: "["),
           scalars[open...].starts(with: "[U+".unicodeScalars) || scalars[open...].starts(with: "[+".unicodeScalars),
           let close = scalars[open...].prefix(24).firstIndex(of: "]"), close >= end {
            stop = open
        }
        // A marker and the count that follows it are one: cut before the pair, never between them.
        if scalars[stop...].starts(with: "[+".unicodeScalars), let open = scalars[..<stop].lastIndex(of: "["),
           scalars[open..<stop].starts(with: "[U+".unicodeScalars), scalars[open..<stop].last == "]" {
            stop = open
        }
        return String(scalars[..<stop])
    }

    /// `marked` cut at `limit` unless `showAll`.
    private func bounded(_ marked: String) -> (text: String, cut: Bool) {
        guard !showAll, let cut = Self.cut(marked) else { return (marked, false) }
        return (cut, true)
    }

    /// A command permission's input without `command` (the card draws it itself) and without `description` when that is a string equal to the
    /// request's `description`, which the card draws; any other `description` stays, as indented JSON with sorted keys, cut at `limit` unless
    /// `showAll`. Nil when nothing else is in the input. These fields change what the call does (`dangerouslyDisableSandbox`, a host), so the owner
    /// sees them before allowing it. Marked as `shownCommand` is.
    public var otherInput: (text: String, cut: Bool)? { markedOtherInput.map(bounded) }

    private var otherInputText: String? {
        guard command != nil, var rest = permissionInput, case .permission(let p)? = owner else { return nil }
        rest["command"] = nil
        if let drawn = p.description, rest["description"] as? String == drawn { rest["description"] = nil }
        guard !rest.isEmpty, let data = try? JSONSerialization.data(withJSONObject: rest, options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]) else { return nil }
        return String(decoding: data, as: UTF8.self)
    }

    /// Whether the card is a plain command: a `!command`, or a Bash permission whose whole input is its command, the `description` the card draws apart included (`otherInput` is nil).
    /// The board's row offers Allow or Run beside a command it shows whole only then (#358): any other request, or a command with other input, is approved from its card.
    public var isPlainCommand: Bool {
        switch owner {
        case .shell?: true
        case .permission(let p)? where p.toolName == "Bash": command != nil && otherInput == nil
        default: false
        }
    }

    /// The input of a permission, or its plan in place of it, cut at `limit` characters unless `showAll`, with the marks of `shownCommand`.
    public var shownText: (text: String, cut: Bool)? { markedText.map(bounded) }

    private var permissionText: String? {
        guard case .permission(let p)? = owner else { return nil }
        return p.plan ?? p.input
    }

    // MARK: the controls

    /// The two buttons of the card, or nil where it has none (a request this device cannot read, a bot removed, a request that is no longer open).
    public var controls: (primary: RequestControl, secondary: RequestControl?)? {
        guard composer?.canCommand == true, composer?.sessionBotID == request.sender, status == .open else { return nil }
        switch owner {
        case .setup?: return (RequestControl(title: "Start", enabled: true), nil)
        case .permission?: return (RequestControl(title: "Allow", enabled: true), RequestControl(title: "Deny", enabled: true))
        case .question(let asked)?:
            let done = zip(asked, questions).allSatisfy { $1.answer($0) != nil }
            return (RequestControl(title: "Answer", enabled: done), RequestControl(title: "Skip", enabled: true))
        case .shell?: return (RequestControl(title: "Run", enabled: true), RequestControl(title: "Don\u{2019}t run", enabled: true))
        case .hold?: return (RequestControl(title: "Send anyway", enabled: true), RequestControl(title: "Don\u{2019}t send", enabled: true))
        // A terminal's running turn is only waited out: the bot sends once it ends, and Go would ask the same again (#141).
        case .terminal?: return waitsOnly ? (RequestControl(title: "Cancel", enabled: true), nil)
            : (RequestControl(title: "Go", enabled: true), RequestControl(title: "Cancel", enabled: true))
        case nil: return nil
        }
    }

    /// Whether the card waits out a terminal's running turn: its one button is Cancel.
    private var waitsOnly: Bool {
        if case .terminal(let state, _, _)? = owner { return state == "busy" }
        return false
    }

    /// The first button: Start, Allow, Answer, Run, Send anyway, Go, or Cancel on a wait. Nil when it is not enabled or a reply is on its way.
    @discardableResult
    public func primary() -> Task<Void, Never>? {
        guard controls?.primary.enabled == true, let owner else { return nil }
        switch owner {
        case .setup: return reply(setup?.answer ?? [:])
        case .permission: return reply(["type": "permission", "allow": true])
        case .question(let asked):
            var answers: [String: Any] = [:]
            for (q, choice) in zip(asked, questions) { answers[q.text] = choice.answer(q) }
            return reply(["type": "question", "answers": answers, "notes": [String: String]()])
        case .shell: return reply(["type": "shell", "run": true])
        case .hold: return reply(["type": "hold", "send": true])
        case .terminal: return reply(["type": "terminal", "go": !waitsOnly])
        }
    }

    /// The second button: Deny, Skip, Don't run, Don't send, Cancel. Nil where the card has none.
    @discardableResult
    public func secondary() -> Task<Void, Never>? {
        guard controls?.secondary?.enabled == true, let owner else { return nil }
        switch owner {
        case .setup: return nil
        case .permission: return reply(["type": "permission", "allow": false])
        case .question: return reply(["type": "question", "answers": NSNull(), "notes": [String: String]()])
        case .shell: return reply(["type": "shell", "run": false])
        case .hold: return reply(["type": "hold", "send": false])
        case .terminal: return reply(["type": "terminal", "go": false])
        }
    }

    /// Return, once the owner focused the card: its first button. True when it was taken.
    /// `fieldFocused`: a field inside the card has the keyboard, and its keys are its own.
    /// A wait takes none: Return goes ahead on every other card, and Cancel there would drop the message.
    public func returnPressed(fieldFocused: Bool = false) -> Bool { !fieldFocused && !waitsOnly && primary() != nil }

    /// Escape, once the owner focused the card: its second button, where it has one, or the Cancel of a wait. True when it was taken.
    public func escapePressed(fieldFocused: Bool = false) -> Bool {
        !fieldFocused && (secondary() ?? (waitsOnly ? primary() : nil)) != nil
    }

    private func reply(_ answer: [String: Any]) -> Task<Void, Never>? { composer?.answer(request, answer) }

    // MARK: a question's choices

    /// Picks an option of question `index`: a single choice replaces the pick and Other's text, a multiple one toggles.
    public func pick(question index: Int, _ label: String) {
        guard case .question(let asked)? = owner, asked.indices.contains(index) else { return }
        if asked[index].multiSelect {
            if let at = questions[index].picked.firstIndex(of: label) { questions[index].picked.remove(at: at) } else { questions[index].picked.append(label) }
        } else {
            questions[index].picked = [label]
            questions[index].other = ""
        }
    }

    /// The text of question `index`'s Other field.
    public func setOther(question index: Int, _ text: String) {
        guard questions.indices.contains(index) else { return }
        questions[index].other = text
    }
}
