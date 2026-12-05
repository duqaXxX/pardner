// What the New issue window knows of the repository's issue templates (issue templates design, sections 3 and 5): the bot's answer to `issue-templates` decoded, the rules
// of an issue form's answers (what the window sends by element index, and when Create may be on), and the places the locked rows and the contact links lead to. The
// views draw what this says; the bot builds the body and checks every answer again.
import Foundation

/// What the bot answers to `issue-templates` (`IssueTemplates`, `src/chat/seam.ts`): the templates in GitHub's order, the blank issue and the contact links.
struct IssueTemplates: Decodable, Equatable, Sendable {
    struct Blank: Decodable, Equatable, Sendable {
        let allowed: Bool
        /// GitHub offers it to the roles that write only, and says so.
        let maintainersOnly: Bool
    }

    struct Contact: Decodable, Equatable, Sendable {
        let name: String
        let url: String
        let about: String
    }

    let blank: Blank
    let contacts: [Contact]
    let templates: [IssueTemplate]
    /// `owner/name`; nil when the bot found none.
    let repository: String?

    static func read(_ data: Data) -> IssueTemplates? { try? JSONDecoder().decode(IssueTemplates.self, from: data) }

    /// Whether the window opens on a chooser: with nothing to choose from (no template, no contact link) it is today's window, which the bot takes as a blank issue.
    var offers: Bool { !templates.isEmpty || !contacts.isEmpty }
}

struct IssueTemplate: Decodable, Equatable, Sendable, Identifiable {
    enum Kind: String, Decodable, Sendable { case markdown, form }

    let file: String
    /// The file's git object id: the request names it, and the bot refuses a template that changed since.
    let oid: String
    let kind: Kind
    let name: String
    let description: String
    let title: String?
    /// A Markdown template's text, which the owner edits.
    let body: String?
    /// Why the window cannot fill it: the type of a required field it has no control for, or `size`.
    let locked: String?
    /// A form's elements, those the window can draw.
    let fields: [IssueField]?

    var id: String { file }

    /// The fields the owner answers: every one but a note.
    var questions: [IssueField] { (fields ?? []).filter { $0.kind != .markdown } }

    /// GitHub's own page for this template, where a locked one can be filled (`issues/new?template=<file>`, as `vercel/next.js` links its templates).
    func githubAddress(repository: String?) -> URL? {
        let parts = repository?.split(separator: "/", omittingEmptySubsequences: false).map(String.init) ?? []
        guard parts.count == 2, parts.allSatisfy({ !$0.isEmpty }) else { return nil }
        let escaped = ([parts[0], parts[1], file]).compactMap { $0.addingPercentEncoding(withAllowedCharacters: .urlUnreserved) }
        guard escaped.count == 3 else { return nil }
        return URL(string: "https://github.com/\(escaped[0])/\(escaped[1])/issues/new?template=\(escaped[2])")
    }
}

private extension CharacterSet {
    /// What the bot's `trim()` removes: ECMAScript's WhiteSpace (tab, vertical tab, form feed, BOM and the Zs category) and LineTerminator. Not Foundation's
    /// `whitespacesAndNewlines`, which keeps the BOM and trims U+0085 and U+200B.
    static let javaScriptBlank: CharacterSet = {
        var set = CharacterSet(charactersIn: "\u{09}\u{0A}\u{0B}\u{0C}\u{0D}\u{20}\u{A0}\u{1680}\u{2028}\u{2029}\u{202F}\u{205F}\u{3000}\u{FEFF}")
        set.insert(charactersIn: "\u{2000}"..."\u{200A}")
        return set
    }()

    static let urlUnreserved = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")
}

/// An element of an issue form as the bot sends it: `index` is its place in the template's `body`, which the answers are keyed by.
struct IssueField: Equatable, Sendable, Identifiable {
    enum Kind: String, Decodable, Sendable { case markdown, input, textarea, dropdown, checkboxes }

    struct Box: Decodable, Equatable, Sendable {
        let label: String
        let required: Bool
    }

    let index: Int
    let kind: Kind
    /// "" for a note.
    let label: String
    let description: String
    let placeholder: String?
    /// What the field starts with; a note's text.
    let value: String?
    /// A dropdown's values.
    let options: [String]
    /// The options of checkboxes.
    let boxes: [Box]
    let multiple: Bool
    /// The option a dropdown starts on.
    let preselected: Int?
    let required: Bool

    var id: Int { index }
}

extension IssueField: Decodable {
    private enum Key: String, CodingKey { case index, type, label, description, placeholder, value, options, multiple, `default`, required }

    /// A type this app does not know fails the whole answer: the window is then today's, since a field it cannot draw may be one the bot's issue needs.
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Key.self)
        kind = try c.decode(Kind.self, forKey: .type)
        index = try c.decode(Int.self, forKey: .index)
        label = try c.decode(String.self, forKey: .label)
        description = try c.decode(String.self, forKey: .description)
        placeholder = try c.decodeIfPresent(String.self, forKey: .placeholder)
        value = try c.decodeIfPresent(String.self, forKey: .value)
        options = kind == .dropdown ? try c.decodeIfPresent([String].self, forKey: .options) ?? [] : []
        boxes = kind == .checkboxes ? try c.decodeIfPresent([Box].self, forKey: .options) ?? [] : []
        multiple = try c.decodeIfPresent(Bool.self, forKey: .multiple) ?? false
        preselected = try c.decodeIfPresent(Int.self, forKey: .default)
        required = try c.decode(Bool.self, forKey: .required)
    }
}

/// What the owner has answered in an issue form: text for an input, a textarea and a single dropdown (the chosen value, "" for none), a tick for each option of
/// checkboxes and of a multiple dropdown. The request carries them by element index; the bot refuses an answer that does not fit the template.
struct IssueFormAnswers: Equatable {
    private var texts: [Int: String] = [:]
    private var ticks: [Int: [Bool]] = [:]

    /// The answers a template starts with: a field's `value`, a dropdown's preselected option, nothing ticked.
    init(_ template: IssueTemplate? = nil) {
        for field in template?.questions ?? [] {
            switch field.kind {
            case .input, .textarea: texts[field.index] = field.value ?? ""
            case .dropdown where !field.multiple: texts[field.index] = field.preselected.flatMap { field.options.indices.contains($0) ? field.options[$0] : nil } ?? ""
            case .dropdown:
                ticks[field.index] = field.options.indices.map { $0 == field.preselected }
            case .checkboxes: ticks[field.index] = field.boxes.map { _ in false }
            case .markdown: break
            }
        }
    }

    func text(_ field: IssueField) -> String { texts[field.index] ?? "" }
    mutating func set(_ text: String, for field: IssueField) { texts[field.index] = text }

    /// A single dropdown's chosen option as its place in `options`, nil for none: "" is none, so an option written "" reads as none too, and a repeated value as its first place.
    func choice(_ field: IssueField) -> Int? {
        let chosen = text(field)
        return chosen.isEmpty ? nil : field.options.firstIndex(of: chosen)
    }

    mutating func choose(_ option: Int?, for field: IssueField) {
        texts[field.index] = option.flatMap { field.options.indices.contains($0) ? field.options[$0] : nil } ?? ""
    }

    func isTicked(_ field: IssueField, at option: Int) -> Bool { ticks[field.index]?[safe: option] ?? false }
    mutating func set(_ tick: Bool, for field: IssueField, at option: Int) {
        guard ticks[field.index]?.indices.contains(option) == true else { return }
        ticks[field.index]?[option] = tick
    }

    /// Whether `field` has what its `required` marks ask for: an answer with a character JavaScript's `trim()` keeps, a value chosen, or a tick; and each required option of
    /// checkboxes ticked (the bot's own rule, `issue-body.ts`).
    func isAnswered(_ field: IssueField) -> Bool {
        let ticked = ticks[field.index] ?? []
        switch field.kind {
        case .markdown: return true
        case .checkboxes:
            return field.boxes.indices.allSatisfy { !field.boxes[$0].required || ticked[safe: $0] == true } && (!field.required || ticked.contains(true))
        case .dropdown where field.multiple: return !field.required || ticked.contains(true)
        case .input, .textarea, .dropdown: return !field.required || !text(field).trimmingCharacters(in: .javaScriptBlank).isEmpty
        }
    }

    func isComplete(_ template: IssueTemplate) -> Bool { template.questions.allSatisfy(isAnswered) }

    /// The request's `answers`: by decimal element index, a string, the chosen values of a multiple dropdown, or a boolean for each option of checkboxes.
    func wire(_ template: IssueTemplate) -> [String: any Sendable] {
        var wire: [String: any Sendable] = [:]
        for field in template.questions {
            switch field.kind {
            case .input, .textarea: wire[String(field.index)] = text(field)
            case .dropdown where field.multiple: wire[String(field.index)] = field.options.indices.filter { isTicked(field, at: $0) }.map { field.options[$0] }
            case .dropdown: wire[String(field.index)] = text(field)
            case .checkboxes: wire[String(field.index)] = field.boxes.indices.map { isTicked(field, at: $0) }
            case .markdown: break
            }
        }
        return wire
    }
}

private extension Array {
    subscript(safe index: Int) -> Element? { indices.contains(index) ? self[index] : nil }
}
