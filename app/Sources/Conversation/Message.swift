// A message as the screens read it (app data design, 4.1 and 6): the link's view, with its body read
// once by kind (relay chat module design, 3.7 and 3.8). What the body does not say is `unreadable`,
// never a crash: the text comes from another device and is checked here as data.
import CryptoKit
import Foundation
import ProtocolHost
import UniformTypeIdentifiers

/// How one message names another (PD 6.4 `re`): its sender and its name.
public struct MessageRef: Hashable, Sendable {
    public let device: Data
    public let name: Data

    /// The message `name` of the device `device`.
    public init(device: Data, name: Data) { (self.device, self.name) = (device, name) }

    /// The hex of the sender, then of the name: how a thread is keyed, the thread its opening prompt opened.
    public var hex: String { device.hexString + name.hexString }

    /// The message `id` names, as `hex` writes it: the sender's 64 lowercase hex digits and then the name's, at least one byte; nil for any other text.
    public init?(id: String) {
        guard let bytes = Data(hex: id), bytes.count > 32, bytes.hexString == id else { return nil }
        self.init(device: Data(bytes.prefix(32)), name: Data(bytes.dropFirst(32)))
    }

    /// The name of the bot's answer to this prompt: the first 16 bytes of `sha256(L("blind-relay/1 answer-name") ‖ sender ‖ name)`, as `answerName` of
    /// `src/protocol/messages.ts` (deletion design 3.2). The app computes it here, in a view's body, where the joined script's host is asynchronous.
    public var answerName: Data {
        let label = Data("blind-relay/1 answer-name".utf8)
        return Data(SHA256.hash(data: Data([UInt8(label.count)]) + label + device + name).prefix(16))
    }
}

/// The terminal's own view of a finished call (`Preview` of src/chat/seam.ts), with its body cut in rows for a lazy stack.
public struct LinePreview: Sendable, Equatable {
    /// The most lines a row of a body holds (turn work design 2.7).
    public static let rowLines = 200

    public let title: String
    public let summary: String
    public let body: String
    /// `diff` for a diff, whose lines the first character tints; empty otherwise.
    public let language: String
    public let plain: Bool
    /// The body is the whole of the call: lines of words in one block.
    public let record: Bool
    /// The body in rows of at most `rowLines` lines; a record is one row.
    public let rows: [String]

    init?(_ o: Any?) {
        guard let o = o as? [String: Any], let title = o["title"] as? String, let summary = o["summary"] as? String,
              let body = o["body"] as? String else { return nil }
        (self.title, self.summary, self.body) = (title, summary, body)
        language = o["language"] as? String ?? ""
        plain = o["plain"] as? Bool ?? false
        record = o["record"] as? Bool ?? false
        rows = record ? (body.isEmpty ? [] : [body]) : Self.rows(of: body)
    }

    /// `body` cut at line ends into rows of at most `rowLines` lines; none for an empty body.
    public static func rows(of body: String) -> [String] {
        guard !body.isEmpty else { return [] }
        // On "\n" alone: Swift reads "\r\n" as one Character, and the core keeps a hunk's lines as the SDK wrote them.
        let lines = body.components(separatedBy: "\n")
        return stride(from: 0, to: lines.count, by: rowLines).map { lines[$0..<min($0 + rowLines, lines.count)].joined(separator: "\n") }
    }
}

public enum LineStatus: String, Sendable, Equatable {
    case pending, inProgress = "in_progress", complete, error

    /// The call has ended, well or not.
    var isClosed: Bool { self == .complete || self == .error }
}

/// How the agent's terminal words a finished call when it folds a run of them into one line: the sentence for one call and for several, `{n}`
/// standing for the count (`TaskUpdate.fold`, the module's words; the app knows no tool).
public struct LineFold: Sendable, Equatable {
    public let one: String
    public let many: String

    init?(_ value: Any?) {
        guard let words = value as? [String], words.count == 2 else { return nil }
        (one, many) = (words[0], words[1])
    }

    /// The sentence for `count` calls.
    public func sentence(_ count: Int) -> String { (count == 1 ? one : many).replacingOccurrences(of: "{n}", with: String(count)) }
}

/// A `TaskUpdate` as the bot writes it into a line's body: without `id`, `name` and `folded`, `startedAt` as wall-clock milliseconds.
public struct LineFields: Sendable, Equatable {
    public let title: String
    public let status: LineStatus
    public let details: String?
    public let output: String?
    /// A subagent's or a background command's line.
    public let task: Bool
    /// A card of words to read: its `output` is its body, opened on a click.
    public let message: Bool
    public let calls: Int
    public let preview: LinePreview?
    public let startedAt: Date?
    /// The task an agent was given, on that agent's line and on its reply; nil on any other line, and from a bot that predates the field.
    public let agent: String?
    /// The file the call named, as the agent wrote it (file-content design, 3.1); nil for a call with no file or one past 4096 bytes.
    public let path: String?
    /// The words the line's tool folds finished calls by; nil for a tool that declares none, and from a bot that predates the field.
    public let fold: LineFold?

    init?(_ o: [String: Any]) {
        guard let title = o["title"] as? String, let word = o["status"] as? String, let status = LineStatus(rawValue: word) else { return nil }
        (self.title, self.status) = (title, status)
        details = o["details"] as? String
        output = o["output"] as? String
        task = o["task"] as? Bool ?? false
        message = o["message"] as? Bool ?? false
        calls = (o["calls"] as? NSNumber)?.intValue ?? 0
        preview = LinePreview(o["preview"])
        agent = o["agent"] as? String
        path = o["path"] as? String
        fold = LineFold(o["fold"])
        startedAt = (o["startedAt"] as? NSNumber).map { Date(timeIntervalSince1970: $0.doubleValue / 1000) }
    }
}

/// The prompts the app's own controls send (Stop, the session settings and Channel Settings), marked by `"control": true` in their encrypted content, a
/// field the bot does not read. The reading draws none of them.
public enum ControlPrompt {
    /// The words the controls send without a value.
    public static let words: Set<String> = ["/stop", "/bypass on", "/bypass off", "/plan on", "/plan off"]

    /// The word that binds a channel to a folder for one bot, sent by the setup window: `/bind` and the path, which is everything after the
    /// first space, blanks inside it included (bot setup design 3.4).
    static let bindPrefix = "/bind "

    /// Whether `text` is `/bind` with a path that is not all blanks.
    static func isBind(_ text: String) -> Bool {
        text.hasPrefix(bindPrefix) && !text.dropFirst(bindPrefix.count).allSatisfy(\.isWhitespace)
    }

    /// Whether `text` is a control word: one of `words`, `/bind` with a path, or `/model` or `/effort` with one value.
    static func isWord(_ text: String) -> Bool {
        if words.contains(text) || isBind(text) { return true }
        let parts = text.split(separator: " ", omittingEmptySubsequences: false)
        return parts.count == 2 && ["/model", "/effort"].contains(parts[0]) && !parts[1].isEmpty
    }

    /// The word an earlier release sent to ask the bot what a channel's new threads start with: `/model` alone, at the top of a channel. The app no longer sends
    /// it (the bot's state, kind 8, tells the defaults); history still holds it, so it stays a control. In a thread a bare `/model` is the agent's own and is no control.
    public static let asksDefaults = "/model"

    /// Whether a prompt's content fields mark a control: the flag is a JSON boolean (`1` is not one) and the text is a control word. `inThread` is
    /// whether its header names a thread.
    public static func holds(_ fields: [String: Any]?, inThread: Bool) -> Bool {
        guard let flag = fields?["control"] as? NSNumber, CFGetTypeID(flag) == CFBooleanGetTypeID(), flag.boolValue,
              let text = fields?["text"] as? String else { return false }
        return isWord(text) || (text == asksDefaults && !inThread)
    }

    /// Whether the bot's answer to this word is hidden whatever it says: `/stop`'s effect is seen elsewhere. A word that changes a value has its
    /// confirmation read and not drawn (`changesSettings`), and its refusal drawn.
    static func hidesAnswer(_ text: String) -> Bool { text == "/stop" }

    /// Whether the word changes the model, the effort or the mode of a thread or of a channel's new threads: `/stop` and `/bind` do not.
    public static func changesSettings(_ text: String) -> Bool { text != "/stop" && !isBind(text) }
}

/// A file of an opened body, without the key that opens its blob.
public struct FileInfo: Sendable, Equatable {
    public let blob: Data
    public let size: Int
    public let type: String
    public let name: String

    /// The same file under another name.
    public func named(_ name: String) -> FileInfo { FileInfo(blob: blob, size: size, type: type, name: name) }

    /// The types that go as images; the thread draws a file of one as a thumbnail, and the composer sends one as an image (`Attachment.imageTypes`).
    public static let imageTypes = Set([UTType.png, .jpeg, .gif, .webP].compactMap(\.preferredMIMEType))
}

/// What a body says, by kind. Requests and replies keep their JSON as written: the screen of questions and
/// approvals reads it (plan 3.5).
public enum Body: Sendable, Equatable {
    /// Kind 1: a text, `say` being how a bot asks it drawn (`notice`, `say`, `tell`), nil for a person's.
    case text(markdown: String, say: String?)
    /// Kind 2: a prompt of the owner's.
    case prompt(text: String)
    /// Kinds 3, 6, 7: the bot started the prompt named by `re`, cut it, or did not read it.
    case start, cut, notRead
    /// Kind 4: a piece of the answer named by `re`, as it is written.
    case part(markdown: String)
    /// Kind 5: the whole answer to the prompt named by `re`.
    case answer(markdown: String)
    /// Kind 9: a question or an approval for the owner.
    case request(title: String, type: String?, json: String)
    /// Kind 10: the owner's answer to the request named by `re`.
    case reply(type: String?, json: String)
    /// Kind 11: the request named by `re` withdrawn, answered elsewhere, or rewritten as `markdown`.
    case edit(withdrawn: Bool, answered: Bool, markdown: String?)
    /// Kind 1 with `say` "file": the bot sent a file, which is the message's one blob (`Message.files`); `title` is its name.
    case file(title: String)
    /// Kind 1 with `say` "image" and a `line` of 16 bytes in hex: the images a call's result held, which are the message's files; `line` is the
    /// name of the line they belong to (step E2 design 3.1).
    case image(line: Data)
    /// Kind 1 with `say` "task": a line of the turn, a tool call or a task, as its first sight (turn work design 2.2).
    case line(LineFields)
    /// Kind 11 whose body holds a `task`: the line named by `re`, as it stands now.
    case lineEdit(LineFields)
    /// Kinds 8, 12, 13: the bot's state, a build, a profile: nothing in the conversation.
    case state, build, profile
    /// Kinds 14 to 17: a channel's, a person's or a device's name, and the sidebar's arrangement: read elsewhere, never a row of the timeline.
    case naming
    /// A body that did not open, or that does not read as its kind's.
    case unreadable
}

/// The folder a bot's answer to `/bind` says the channel is bound to, and whether the bot can use it (channel folder design, 1).
public struct Bind: Sendable, Equatable {
    public enum State: String, Sendable, Equatable { case usable, untrusted, missing, unreadable }
    public let folder: String
    public let state: State
    /// Whether the bind took effect (true), or the reply only carries the stored folder (false); nil from a bot older than the field.
    public let applied: Bool?

    /// A bind of `folder` in `state`.
    public init(folder: String, state: State, applied: Bool? = nil) { (self.folder, self.state, self.applied) = (folder, state, applied) }

    /// The `bind` of a kind 1 content; nil unless it is an object with a folder and one of the four states: the text is then drawn alone.
    init?(_ value: Any?) {
        guard let o = value as? [String: Any], let folder = o["folder"] as? String, let name = o["state"] as? String,
              let state = State(rawValue: name) else { return nil }
        // Only a JSON boolean is `applied`: any other value is skipped alone, and the bind reads as an older bot's.
        let flag = (o["applied"] as? NSNumber).flatMap { CFGetTypeID($0) == CFBooleanGetTypeID() ? $0.boolValue : nil }
        self.init(folder: folder, state: state, applied: flag)
    }
}

/// A channel's setup and defaults as its bot's kind 8 says them (paged-history design 4.8): the folder with the bind check's word, and what new threads
/// start with. Read as the protocol's codec reads it (`readState`, `src/protocol/bot-state.ts`): a known field that does not read, `working` included, leaves
/// the whole item unread. The codec's verdict on every vector of `test/protocol/vectors/bot-state.json`, and a leading byte order mark refused as its
/// `JSON.parse` does; the system's JSON reader is no second copy of that parser, so content outside the vectors (a repeated key, say) may read differently.
/// `working` itself is not kept.
public struct ChannelState: Sendable, Equatable {
    /// The folder and its state; `applied` is no part of a state.
    public let bind: Bind
    public let defaults: SessionChoice
    /// The bot removed the channel's folder (`/unbind`): `bind.folder` is the last one it had, and the bot is not set up here until a `/bind`.
    public let unbound: Bool
    /// The bot found a GitHub remote for the folder (`origin` on github.com, in a repository the agent trusts): the GitHub tab shows only then. A bot that does not write the field says no.
    public let github: Bool

    /// The most roots a state names (`MAX_WORKING`).
    private static let mostWorking = 64

    init?(_ o: [String: Any]) {
        guard let folder = o["folder"] as? String, CodePoints.fits(folder, 1...1_024, refusing: CodePoints.hidden),
              let state = (o["state"] as? String).flatMap(Bind.State.init(rawValue:)),
              let defaults = SessionChoice(o["defaults"]), CodePoints.fits(defaults.model, 1...128, refusing: CodePoints.hiddenInName),
              CodePoints.fits(defaults.effort, 1...32, refusing: CodePoints.hiddenInName),
              let working = o["working"] as? [Any], working.count <= Self.mostWorking, working.allSatisfy(Self.isRoot) else { return nil }
        // An optional JSON boolean, as the codec reads it: any other value (`1` and `0` bridge to a Bool, `null` arrives as `NSNull` and is refused like any
        // other value that is not a boolean, as the codec's vector for `"unbound": null` does) leaves the whole item unread,
        // where `applied` of an answer is skipped alone. `github` reads the same way.
        func flag(_ key: String) -> Bool? {
            guard let raw = o[key] else { return false }
            guard let flag = raw as? NSNumber, CFGetTypeID(flag) == CFBooleanGetTypeID() else { return nil }
            return flag.boolValue
        }
        guard let unbound = flag("unbound"), let github = flag("github") else { return nil }
        (bind, self.defaults, self.unbound, self.github) = (Bind(folder: folder, state: state), defaults, unbound, github)
    }

    /// A thread's root: its sender's 64 lowercase hex digits and its name's 32.
    private static func isRoot(_ value: Any) -> Bool {
        func hex(_ text: Any?, _ count: Int) -> Bool { (text as? String).map { $0.utf8.count == count && $0.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) } } ?? false }
        guard let root = value as? [String: Any] else { return false }
        return hex(root["sender"], 64) && hex(root["name"], 32)
    }
}

public struct Message: Sendable, Equatable {
    public let position: Int
    public let channel: Data
    public let sender: Data
    public let name: Data
    public let time: Date
    public let kind: Int
    public let to: Data?
    public let re: MessageRef?
    /// The thread the header names, the hex of its opening prompt's reference; nil for one that opens a thread or has none.
    public let thread: String?
    public let body: Body
    /// Whether the content opened as a JSON object: false for one this device cannot open, whose header thread is all that is known of its place.
    let opened: Bool
    public let files: [FileInfo]
    /// A kind 5 that says its prompt's thread holds no session (`"session": false`): the prompt was answered as a word, or refused.
    public let noSession: Bool
    /// A kind 1 that carries a bind field (the bot's answer to `/bind`).
    public let bind: Bind?
    /// A kind 8 whose content reads as a channel's state; nil for any other message and for a state the codec refuses (on every vector).
    public let channelState: ChannelState?
    /// A kind 1 whose `say` is `footer`, `title`, `run` or `next`: what the session's bot says around its turn (steps D2 and E1). It is still a
    /// `.text` body (a guess has none: `.unreadable`), drawn so when it comes from anyone but the session's bot.
    public let sessionText: SessionText?
    /// A kind 2 whose content says `"control": true` with one of the words the app's controls send (`ControlPrompt`). Whether it is the owner's
    /// is the reading's to decide (`Channel.fold`): the prompt is never drawn.
    public let control: Bool
    /// A kind 1 with a `defaults` field: what the bot's answer to a channel's `/model`, `/effort`, `/bypass` or `/plan` says new threads start with.
    public let defaults: SessionChoice?
    /// A kind 1 with a `settings` field: what the bot's line to a thread's word, or its footer, says the session runs with.
    public let settings: ThreadSettings?
    /// A kind 1 with an `answers` field: the owner's message that held the word this line of the bot's answers (a confirmation, a refusal or a line
    /// that says nothing took effect); nil from a bot that writes none, or when the field does not read as a message's id.
    public let answers: MessageRef?
    /// A kind 2 whose content says `"open": true`: a click on a call's path, which the bot answers with the file (file-content design, 3.3). It is never drawn.
    public let open: Bool
    /// A kind 2 whose content has a string `panel`: a panel's request (`files`, `github`, `issue`, `open`; any other name too, a newer app's), which no screen draws
    /// from any sender (files and GitHub panels design, section 4). The reading's store keeps the owner's own.
    public let panel: String?
    /// A kind 5 that names the time the file it carries was last changed, on the bot's clock.
    public let modified: Date?

    public var ref: MessageRef { MessageRef(device: sender, name: name) }

    /// A text with `say` `notice`: a small line of the daemon's own (`Stopped.`, `Background command completed`), which the screens draw as a system event
    /// when a bot wrote it.
    public var isNotice: Bool {
        if case .text(_, let say) = body { return say == "notice" }
        return false
    }

    /// Whether a thread's hint stands when this message of the session's bot comes after it: a work's end and a title.
    var leavesHint: Bool {
        switch sessionText {
        case .footer?, .title?: true
        default: false
        }
    }

    /// A view the link delivered (`{do: "message", ...}`), or nil when it is not one.
    public init?(view: HostValue) {
        guard view["do"]?.stringValue == "message", let position = view["position"]?.numberValue,
              let channel = view["channel"]?.bytesValue, let sender = view["sender"]?.bytesValue,
              let name = view["name"]?.bytesValue, let time = view["time"]?.numberValue,
              let kind = view["kind"]?.numberValue else { return nil }
        (self.position, self.channel, self.sender, self.name, self.kind) = (Int(position), channel, sender, name, Int(kind))
        self.time = Date(timeIntervalSince1970: time / 1000)
        to = view["to"]?.bytesValue
        if let device = view["re"]?["device"]?.bytesValue, let n = view["re"]?["name"]?.bytesValue {
            re = MessageRef(device: device, name: n)
        } else { re = nil }
        let held: [FileInfo] = (view["files"]?.arrayValue ?? []).compactMap { f in
            guard let blob = f["blob"]?.bytesValue, let size = f["size"]?.numberValue, let type = f["type"]?.stringValue,
                  let name = f["name"]?.stringValue else { return nil }
            return FileInfo(blob: blob, size: Int(size), type: type, name: name)
        }
        let fields = view["text"]?.stringValue.flatMap(Self.object)
        // The body writes its files by blob id, so the order the owner placed the images in is the content's `images` (images in place design, 4.4).
        files = kind == 2 ? Self.placed(held, by: fields) : held
        opened = fields != nil
        if let device = view["thread"]?["device"]?.bytesValue, let n = view["thread"]?["name"]?.bytesValue {
            thread = MessageRef(device: device, name: n).hex
        } else { thread = nil }
        bind = kind == 1 ? Bind(fields?["bind"]) : nil
        // The codec's `JSON.parse` refuses a leading byte order mark, which the system's reader skips.
        channelState = kind == 8 && view["text"]?.stringValue?.unicodeScalars.first != "\u{FEFF}" ? fields.flatMap(ChannelState.init) : nil
        sessionText = kind == 1 ? fields.flatMap { SessionText($0) } : nil
        defaults = kind == 1 ? SessionChoice(fields?["defaults"]) : nil
        settings = kind == 1 ? ThreadSettings(fields?["settings"]) : nil
        answers = kind == 1 ? (fields?["answers"] as? String).flatMap(MessageRef.init(id:)) : nil
        control = kind == 2 && ControlPrompt.holds(fields, inThread: thread != nil)
        open = kind == 2 && Self.flag(fields?["open"])
        panel = kind == 2 ? fields?["panel"] as? String : nil
        modified = kind == 5 ? (fields?["modified"] as? NSNumber).map { Date(timeIntervalSince1970: $0.doubleValue / 1000) } : nil
        noSession = kind == 5 && fields?["session"] as? Bool == false
        body = fields.map { Self.body(kind: Int(kind), $0, text: view["text"]?.stringValue ?? "") } ?? .unreadable
    }

    /// `files` with the images a prompt's `images` names first, in the order of its entries, then the others as they were; `files` as they were when any entry is
    /// malformed (the bot's rules of `images`: a list of `{at, sha256}` with `at` an integer inside the text and on no half of a surrogate pair, offsets
    /// rising, `sha256` 64 lowercase hex digits) or its `name` is not the name of exactly one file of the message, of an image type, which no other entry names.
    static func placed(_ files: [FileInfo], by fields: [String: Any]?) -> [FileInfo] {
        guard let list = fields?["images"] as? [Any], let text = (fields?["text"] as? String).map({ Array($0.utf16) }) else { return files }
        var named: [FileInfo] = []
        var last = -1
        for case let entry as [String: Any] in list {
            guard let at = integer(entry["at"]), at > last, at <= text.count, let hash = entry["sha256"] as? String, hash.utf8.count == 64,
                  hash.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) }),
                  !(at > 0 && at < text.count && UTF16.isLeadSurrogate(text[at - 1]) && UTF16.isTrailSurrogate(text[at])),
                  let name = entry["name"] as? String, !named.contains(where: { $0.name == name }),
                  case let matching = files.filter({ $0.name == name }), matching.count == 1, FileInfo.imageTypes.contains(matching[0].type)
            else { return files }
            (last, named) = (at, named + matching)
        }
        // An entry that is no object is malformed too: the loop skipped it.
        guard named.count == list.count else { return files }
        return named + files.filter { file in !named.contains { $0.blob == file.blob } }
    }

    /// A JSON number with a whole value (`5` and `5.0`, as `Number.isInteger` reads them), not a boolean.
    private static func integer(_ value: Any?) -> Int? {
        guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID(), number.doubleValue == number.doubleValue.rounded(),
              abs(number.doubleValue) < 1e15 else { return nil }
        return number.intValue
    }

    /// A JSON boolean: `1` is not one.
    private static func flag(_ value: Any?) -> Bool {
        guard let flag = value as? NSNumber, CFGetTypeID(flag) == CFBooleanGetTypeID() else { return false }
        return flag.boolValue
    }

    private static func object(_ text: String) -> [String: Any]? {
        (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: Any]
    }

    private static func body(kind: Int, _ o: [String: Any], text: String) -> Body {
        let markdown = o["markdown"] as? String
        switch kind {
        case 1:
            if o["say"] as? String == "file" { return (o["title"] as? String).map { .file(title: $0) } ?? .unreadable }
            if o["say"] as? String == "image" { return (o["line"] as? String).flatMap { Data(hex: $0) }.flatMap { $0.count == 16 ? $0 : nil }.map { .image(line: $0) } ?? .unreadable }
            if o["say"] as? String == "task" { return (o["task"] as? [String: Any]).flatMap(LineFields.init).map { .line($0) } ?? .unreadable }
            return markdown.map { .text(markdown: $0, say: o["say"] as? String) } ?? .unreadable
        case 2: return (o["text"] as? String).map { .prompt(text: $0) } ?? .unreadable
        case 3: return .start
        case 4: return markdown.map { .part(markdown: $0) } ?? .unreadable
        case 5: return markdown.map { .answer(markdown: $0) } ?? .unreadable
        case 6: return .cut
        case 7: return .notRead
        case 8: return .state
        case 9:
            guard let title = o["title"] as? String, let request = o["request"] as? [String: Any] else { return .unreadable }
            return .request(title: title, type: request["type"] as? String, json: text)
        case 10:
            guard let answer = o["answer"] as? [String: Any] else { return .unreadable }
            return .reply(type: answer["type"] as? String, json: text)
        case 11:
            if let task = o["task"] as? [String: Any] { return LineFields(task).map { .lineEdit($0) } ?? .unreadable }
            return .edit(withdrawn: o["withdrawn"] as? Bool ?? false, answered: o["answered"] as? Bool ?? false, markdown: markdown)
        case 12: return .build
        case 13: return .profile
        case 14...17: return .naming
        default: return .unreadable
        }
    }
}

extension Data {
    var hexString: String { map { String(format: "%02x", $0) }.joined() }

    /// The bytes `hex` writes, two lowercase or uppercase digits each; nil for an odd length or any other character.
    init?(hex: String) {
        guard hex.utf8.count.isMultiple(of: 2) else { return nil }
        var bytes: [UInt8] = []
        var pair = hex.utf8.makeIterator()
        while let high = pair.next(), let low = pair.next() {
            guard let h = Self.digit(high), let l = Self.digit(low) else { return nil }
            bytes.append(h << 4 | l)
        }
        self.init(bytes)
    }

    private static func digit(_ c: UInt8) -> UInt8? {
        switch c {
        case 48...57: c - 48
        case 97...102: c - 87
        case 65...70: c - 55
        default: nil
        }
    }
}
