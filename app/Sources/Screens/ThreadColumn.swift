// The rules behind the thread's one content column (visual pass, issue #174, 2), pure so that each has its tests: a call's path, the messages that
// share a head, the markup a preview drops, the facts of the session's data row.
import Conversation
import Foundation

/// A call's path as the thread draws it.
enum ToolPath {
    /// `path` from the channel's bound `folder` when it lies inside it (the folder itself is `.`); any other path, or no bind known (the root of the disk is none), as written.
    static func relative(_ path: String, to folder: String?) -> String {
        guard let folder else { return path }
        var base = folder
        while base.hasSuffix("/") { base.removeLast() }
        guard !base.isEmpty else { return path }
        // The slash after the folder is part of the test: `/a/bc` is not inside `/a/b`.
        guard path == base || path.hasPrefix(base + "/") else { return path }
        let rest = path.dropFirst(base.count).drop { $0 == "/" }
        return rest.isEmpty ? "." : String(rest)
    }
}

enum ToolTitle {
    /// A call's title as its verb and its subject (`Read: <path>`): the subject is written from the bound folder only when it is the call's own path, which the
    /// core cuts at 80 characters with `…` (`TITLE_LIMIT`): then the whole path is the one written.
    static func parts(_ title: String, path: String?, folder: String?) -> (verb: String, subject: String?, isPath: Bool) {
        guard let colon = title.range(of: ": ") else { return (title, nil, false) }
        let subject = String(title[colon.upperBound...])
        // By scalar: the core cuts by code point, so the cut can fall inside a Character.
        let isPath = path.map {
            subject == $0 || (subject.unicodeScalars.last == "…" && $0.unicodeScalars.starts(with: subject.unicodeScalars.dropLast()))
        } ?? false
        return (String(title[..<colon.lowerBound]), isPath ? ToolPath.relative(path ?? subject, to: folder) : subject, isPath)
    }

    /// The one symbol of a call's line and card: the agent's own words for a tool are not known to the app (invariant 4).
    static let symbol = "wrench.and.screwdriver"
}

/// The head a message or the start of an answer draws, for the rule that lets the next one stand under it.
enum Grouping {
    struct Head: Equatable { let author: Data, time: Date }

    /// Whether a message joins the head drawn right above it: the same author on the same day. `above` is nil when anything else is drawn
    /// between, or nothing is. In the thread panel the bot's own calls, cards and system events leave `above` in place (a reply has one head);
    /// a person's message, a counted group of unreadable ones, a summary, a run line and a work's end do not.
    static func joins(_ above: Head?, _ head: Head, calendar: Calendar = .current) -> Bool {
        guard let above else { return false }
        return above.author == head.author && calendar.isDate(above.time, inSameDayAs: head.time)
    }
}

enum Markup {
    /// `markdown` as the words it reads: emphasis, code and a link's address dropped. Text that does not read as markup, or does not parse, as written.
    static func plain(_ markdown: String) -> String {
        let inline = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        return (try? AttributedString(markdown: markdown, options: inline)).map { String($0.characters) } ?? markdown
    }

    /// The first paragraph of `markdown` with a letter or a digit in it, as one line with its block marks (a fence, a heading, a quote, a list mark) and its inline marks dropped; the blocks of
    /// a paragraph (the items of a list) are joined by a space. nil when no paragraph has a word. A paragraph is read as far as `paragraphBytes` bytes (see `paragraphs`), so that a text with one
    /// enormous line costs no more to read than a short one.
    static func preview(of markdown: String) -> String? {
        for paragraph in paragraphs(of: markdown) {
            if let said = words(of: paragraph) { return said }
        }
        return nil
    }

    /// The paragraphs of `markdown`, the lines between two blank ones joined by a line feed, each cut to `paragraphBytes` bytes on a character boundary (a line stops where the budget does; the rest of the
    /// paragraph is walked past, not kept). Read lazily, one character at a time, so that the first paragraph is all that is built when it is all that is asked for, whatever the text's length.
    static func paragraphs(of markdown: String) -> AnySequence<String> {
        var characters = markdown.makeIterator()
        var paragraph = "", line = ""
        // `cut`: a line of the open paragraph was cut short, so no later line of it is kept: joined after the words left out, it would read as if they followed.
        var blank = true, full = false, cut = false, ended = false
        // The line that has just ended: the paragraph it closes when it is blank (nil when no paragraph is open), else part of the paragraph, up to what is left of its budget.
        func end() -> String? {
            defer { line = ""; blank = true; full = false }
            if blank {
                defer { paragraph = ""; cut = false }
                return paragraph.isEmpty ? nil : paragraph
            }
            if !cut, paragraph.utf8.count < paragraphBytes { paragraph += (paragraph.isEmpty ? "" : "\n") + line }
            if full { cut = true }
            return nil
        }
        return AnySequence(AnyIterator {
            while let character = characters.next() {
                if character.isNewline {
                    if let done = end() { return done }
                    continue
                }
                blank = blank && character.isWhitespace
                let room = paragraphBytes - paragraph.utf8.count - (paragraph.isEmpty ? 0 : 1)
                if !full, line.utf8.count + character.utf8.count <= room { line.append(character) } else { full = true }
            }
            if ended { return nil }
            ended = true
            // The end of the text ends the last line, and then the paragraph, as a blank line does.
            if let done = end() { return done }
            return end()
        })
    }

    /// The bytes a paragraph keeps.
    static let paragraphBytes = 2_000

    private static func words(of paragraph: String) -> String? {
        guard !paragraph.isEmpty else { return nil }
        var lines: [Substring] = []
        if let read = try? AttributedString(markdown: paragraph, options: .init(interpretedSyntax: .full)) {
            var block: Int?
            var text = ""
            for run in read.runs {
                let id = run.presentationIntent?.components.first?.identity
                if let block, let id, block != id { text += " " }
                block = id ?? block
                text += String(read[run.range].characters)
            }
            lines = text.split(whereSeparator: \.isNewline)
        } else {
            lines = paragraph.split(whereSeparator: \.isNewline)
        }
        let one = lines.map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }.joined(separator: " ")
        return one.contains { $0.isLetter || $0.isNumber } ? one : nil
    }
}

/// The session's data line the bot writes (`⚡ bypass · Sonnet · effort low · main (+0,-0) · ctx 7% · 457.4k tokens · demo`) read by its parts, in the order
/// it wrote them, so that the row draws the model, the branch, the context and the tokens each in its own way. A part it does not know is `plain`. Each part is
/// marked as it is drawn (#298): the branch, which is monospace, as code (`CodeMarks.shown`), the others as prose.
struct SessionFacts: Equatable {
    struct Branch: Equatable { let name: String, added: Int, removed: Int }
    enum Part: Equatable {
        case plain(String), model(String), branch(Branch), context(Int), tokens(String)
    }
    var parts: [Part] = []
    /// The whole line marked as the row draws it, each part as its own (the branch as code): the row's help tag.
    let text: String
    /// Where the right side of the row starts: the context and the tokens are set apart there, and what the bot wrote after them stands with them.
    var firstRight: Int? { parts.firstIndex { if case .context = $0 { true } else if case .tokens = $0 { true } else { false } } }
    var plain: [String] { parts.compactMap { if case .plain(let text) = $0 { text } else { nil } } }

    init(_ line: String) {
        var written: [String] = []
        for part in line.components(separatedBy: " \u{B7} ") {
            if let found = Self.changes(part) {
                parts.append(.branch(Branch(name: CodeMarks.shown(found.name), added: found.added, removed: found.removed)))
                written.append(CodeMarks.shown(found.lead) + found.tail)
            } else if part.hasPrefix("ctx "), part.hasSuffix("%"), let percent = Int(part.dropFirst(4).dropLast()) {
                parts.append(.context(percent))
                written.append(part)
            } else {
                let marked = CodeMarks.shownInProse(part)
                if part.hasSuffix(" tokens") {
                    parts.append(.tokens(marked))
                } else if !parts.contains(where: { if case .model = $0 { true } else { false } }), !Self.isAside(part) {
                    parts.append(.model(marked)) // the first part that is no mode mark, advisor or effort: the footer writes the model right after the mark
                } else {
                    parts.append(.plain(marked))
                }
                written.append(marked)
            }
        }
        text = written.joined(separator: " \u{B7} ")
    }

    /// The mode mark and the advisor and effort, which the footer writes around the model.
    private static func isAside(_ part: String) -> Bool { part.hasPrefix("⚡ ") || part.hasPrefix("⏸ ") || part.hasPrefix("advisor ") || part.hasPrefix("effort ") }

    /// `main (+12,-3)`, or `(+12,-3)` with no branch: the branch's name, the counts, and the part as written before the `(+` and from it.
    private static func changes(_ part: String) -> (name: String, added: Int, removed: Int, lead: String, tail: String)? {
        guard part.hasSuffix(")"), let open = part.range(of: "(+", options: .backwards) else { return nil }
        let counts = part[open.upperBound...].dropLast().components(separatedBy: ",-")
        guard counts.count == 2, let added = Int(counts[0]), let removed = Int(counts[1]) else { return nil }
        return (part[..<open.lowerBound].trimmingCharacters(in: .whitespaces), added, removed, String(part[..<open.lowerBound]), String(part[open.lowerBound...]))
    }
}

extension ReadingModel {
    /// Whether `sender` is a bot: the device log names it one (`bots`, the devices of the window's pairing) or it published a profile, which only a bot can.
    /// A bot whose profile is not read yet is still one (#106).
    func isBot(_ sender: Data, bots: Set<Data>) -> Bool { bots.contains(sender) || profiles[sender] != nil }

    /// Whether `message` is a bot's notice, drawn as a compact system event. The one rule of the grouping and of the drawing, and it reads the bot as a
    /// message row does (#177).
    func isSystemEvent(_ message: Message, bots: Set<Data>) -> Bool { message.isNotice && isBot(message.sender, bots: bots) }
}
