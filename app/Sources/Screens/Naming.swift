// How the screens name what the protocol carries no name for yet (app window design, decisions W2 and W3):
// a bot by its profile, else by its short id; a person and a channel by their short id.
import AppKit
import Conversation
import Foundation

enum Naming {
    /// What a held message waits on: the session at work in the same folder, by its title when this Mac holds its thread (the bot's link is `thread <id>` on the relay, which names nothing).
    static func busy(_ other: BusyThread?, in reading: ReadingModel) -> String {
        let words = "Another session is working in this folder"
        guard let other, let title = reading.channels[other.channel]?.threads[other.key]?.shownTitle, !title.isEmpty else { return words + "." }
        return words + ": " + title
    }

    /// The first eight hex digits of an id: enough to tell apart the few devices and channels of one person.
    static func short(_ id: Data) -> String { id.prefix(4).map { String(format: "%02x", $0) }.joined() }

    /// A sender as a message shows it: a bot by `botName`.
    static func sender(_ id: Data, in model: ReadingModel) -> String {
        if model.profiles[id] != nil || model.botNames[id] != nil { return botName(id, in: model) }
        return (model.isOwn(id) ? model.personName : nil) ?? model.names.devices[id] ?? short(id)
    }

    /// A bot's name, wherever the app shows one: the display name the owner gave it, else its profile's name (its handle), else the label its pairing
    /// string gave (`label`, which the Devices list holds), else the short id. The one function: no other place decides it.
    static func botName(_ id: Data, in reading: ReadingModel, label: String? = nil) -> String { namedBot(id, in: reading, label: label) ?? short(id) }

    /// `botName` without the short id: nil when nothing but the id names the bot.
    static func namedBot(_ id: Data, in reading: ReadingModel, label: String? = nil) -> String? {
        reading.botNames[id] ?? reading.profiles[id]?.name ?? reading.names.devices[id] ?? label
    }

    /// A bot's mark image, wherever the app draws one: the avatar the owner set, else the icon its profile carries (PD 6.8: 65,536 bytes, a PNG or a JPEG of at most
    /// 256 pixels a side, read from its own header), nil for the initial. An avatar that does not decode gives way to the icon. The one function: no other place decides it.
    /// `avatar: false` leaves the avatar out: the icon the bot shows when the owner removes it (the Edit form). An app of the person's own shows the person's picture
    /// (person profile design 8.3); a bot's id is never one of those.
    static func botIcon(_ id: Data, in reading: ReadingModel, avatar: Bool = true) -> NSImage? {
        if reading.isOwn(id) { return personIcon(reading) }
        return (avatar ? reading.botAvatars[id].flatMap(NSImage.init(data:)) : nil) ?? reading.profiles[id]?.icon.flatMap(NSImage.init(data:))
    }

    /// The person's picture, decoded: nil for the initial.
    static func personIcon(_ reading: ReadingModel) -> NSImage? { reading.personIcon.flatMap(NSImage.init(data:)) }

    /// `botIcon` of every bot the reading knows an image for, and of the person's own apps, decoded once for a drawing, not once for a row.
    static func botIcons(_ reading: ReadingModel) -> [Data: NSImage] {
        let own = personIcon(reading)
        var icons = Dictionary(uniqueKeysWithValues: Set(reading.botAvatars.keys).union(reading.profiles.keys).compactMap { id in botIcon(id, in: reading).map { (id, $0) } })
        if let own { for id in reading.ownApps { icons[id] = own } }
        return icons
    }

    /// Whether `botName` came down to the pairing label (`label`), which is a claim of the pairing string and not a name the owner or the bot chose.
    static func isLabel(_ id: Data, in reading: ReadingModel, label: String?) -> Bool { label != nil && namedBot(id, in: reading) == nil }

    /// A channel in the sidebar and the header: its name when one shows, else its short id.
    static func channel(_ id: Data, in model: ReadingModel) -> String { "#" + bareChannel(id, in: model) }

    /// A channel's name without its `#`, for the sidebar row that draws the `#` in a colour of its own.
    static func bareChannel(_ id: Data, in model: ReadingModel) -> String { model.names.channels[id] ?? short(id) }

    /// A channel by its short id alone, where no names are read.
    static func channel(_ id: Data) -> String { "#" + short(id) }

    /// The initial drawn on a sender's colour when no icon is given (first-screens decision 9).
    static func initial(_ name: String) -> String { name.first.map { String($0).uppercased() } ?? "?" }

    /// A short time of day, as the boards show beside a sender: the hour always in two digits (`00:34`, `01:58`; `01:58 AM` where the Mac counts in 12 hours).
    static func time(_ date: Date, locale: Locale = .autoupdatingCurrent, timeZone: TimeZone = .autoupdatingCurrent) -> String {
        date.formatted(Date.FormatStyle(locale: locale, timeZone: timeZone).hour(.twoDigits(amPM: .abbreviated)).minute(.twoDigits))
    }

    /// The date and the time of a message, for the tooltip of its time.
    static func dateTime(_ date: Date, locale: Locale = .autoupdatingCurrent, timeZone: TimeZone = .autoupdatingCurrent) -> String {
        date.formatted(Date.FormatStyle(date: .abbreviated, time: .shortened, locale: locale, timeZone: timeZone))
    }

    /// How long a session has waited, for the owner or in the queue, as the sessions board words it: `just now` under a minute, `N min ago`, `N h ago`, `N d ago`; a date would not fit the
    /// time column. A time after `now` (the bot's clock runs ahead) reads `just now`.
    static func waited(_ date: Date, now: Date) -> String {
        let seconds = now.timeIntervalSince(date)
        if seconds < 60 { return "just now" }
        if seconds < 3600 { return "\(Int(seconds / 60)) min ago" }
        if seconds < 86_400 { return "\(Int(seconds / 3600)) h ago" }
        return "\(Int(seconds / 86_400)) d ago"
    }

    /// When a session ended, as the sessions board words it: the clock the same day, `yesterday`, else the day and month (`3 Dec`), with the year when it is not the current one. A time after
    /// `now` (the bot's clock runs ahead) reads as `now` does.
    static func endedWords(_ date: Date, now: Date, calendar: Calendar = .autoupdatingCurrent) -> String {
        let date = min(date, now), locale = calendar.locale ?? .autoupdatingCurrent
        if calendar.isDate(date, inSameDayAs: now) { return time(date, locale: locale, timeZone: calendar.timeZone) }
        if let before = calendar.date(byAdding: .day, value: -1, to: now), calendar.isDate(date, inSameDayAs: before) { return "yesterday" }
        let style = Date.FormatStyle(locale: locale, calendar: calendar, timeZone: calendar.timeZone).day().month(.abbreviated)
        return date.formatted(calendar.isDate(date, equalTo: now, toGranularity: .year) ? style : style.year())
    }

    /// A scheduled run's line, `Scheduled task started at 19:07`, from the bot's clock in epoch milliseconds, in the Mac's zone and with its
    /// time as every other time of the app; the day separator above says the day (#165). The terminal writes `Running scheduled task (Nov 24
    /// 10:49pm)`, which the owner did not read as a run.
    static func runLine(at milliseconds: Double, locale: Locale = .autoupdatingCurrent, timeZone: TimeZone = .autoupdatingCurrent) -> String {
        "Scheduled task started at " + time(Date(timeIntervalSince1970: milliseconds / 1000), locale: locale, timeZone: timeZone)
    }

    /// The length of a turn's work from the length the bot wrote (#165): `worked for 9s` beside a reply's time, `Worked for 9s` as a line of its own.
    static func worked(_ duration: String, asLine: Bool = false) -> String { (asLine ? "Worked" : "worked") + " for " + duration }

    /// A day's word for a separator: Today, Yesterday, else the date. `now` and `calendar` are given so that a test fixes them.
    static func day(_ date: Date, now: Date, calendar: Calendar) -> String {
        if calendar.isDate(date, inSameDayAs: now) { return "Today" }
        if let before = calendar.date(byAdding: .day, value: -1, to: now), calendar.isDate(date, inSameDayAs: before) { return "Yesterday" }
        return date.formatted(Date.FormatStyle(date: .abbreviated, time: .omitted, locale: calendar.locale ?? .current, calendar: calendar, timeZone: calendar.timeZone))
    }

    /// The separator before each entry: the day's word for the first entry and at each change of calendar day, else nil. An entry with no
    /// time (one whose time is not known) has no separator and leaves the day as it was.
    static func dayLabels(_ times: [Date?], now: Date, calendar: Calendar) -> [String?] {
        var current: Date?
        return times.map { time in
            guard let time else { return nil }
            defer { current = time }
            if let current, calendar.isDate(time, inSameDayAs: current) { return nil }
            return day(time, now: now, calendar: calendar)
        }
    }

    /// The words on the rule under the opening message: nil while nothing but lines answered.
    static func dividerWords(_ replies: Int) -> String? { replies > 0 ? Naming.replies(replies) : nil }

    /// What stands for `count` messages that cannot be read, one after another.
    static func unreadable(_ count: Int) -> String {
        count == 1 ? "This message cannot be read on this device." : "\(count) messages cannot be read on this device."
    }

    /// The count of a thread's replies, as its summary words it.
    static func replies(_ count: Int) -> String { count == 1 ? "1 reply" : "\(count) replies" }

    /// The `@name` a prompt opens its text with: only a prompt of the owner's that reads and names its bot.
    static func mention(of message: Message, in model: ReadingModel) -> String? {
        guard message.kind == 2, message.body != .unreadable, let to = message.to else { return nil }
        return "@" + sender(to, in: model)
    }
}

extension Message {
    /// The text a message shows, as written: any text is read as Markdown where it is drawn (`MarkdownView`, #73; AD 4.4).
    var shown: String {
        switch body {
        case .text(let markdown, _), .part(let markdown), .answer(let markdown): markdown
        case .prompt(let text): text
        case .request(let title, _, _): title
        case .reply: "Answered"
        case .edit(let withdrawn, let answered, let markdown): withdrawn ? "Withdrawn" : answered ? "Answered" : markdown ?? ""
        case .unreadable: Naming.unreadable(1)
        case .line(let line), .lineEdit(let line): line.title
        case .file(let title): title
        case .start, .cut, .notRead, .state, .build, .profile, .naming, .image: ""
        }
    }
}

extension MessageThread {
    /// The thread's title: the session's own, else the first line of its opening message.
    var title: String { sessionTitle ?? root?.shown.split(separator: "\n", maxSplits: 1).first.map(String.init) ?? "" }

    /// `sessionTitle` as the panel draws it: prose, so a direction override is written as its number and a Character holds at most 30 marks after its first scalar (#298).
    var shownSessionTitle: String? { sessionTitle.map(CodeMarks.shownInProse) }

    /// `title` as a thread card draws it, marked as `shownSessionTitle` is.
    var shownTitle: String { CodeMarks.shownInProse(title) }

    /// The replies after the opening message: a line is no reply, and the segments of one answer are one.
    var replies: Int {
        var answers = Set<MessageRef>()
        return entries.reduce(0) { count, entry in
            switch entry {
            case .item(.message(let m)) where isFooter(m) || isRunLine(m): count // the line under a reply and the line of a scheduled run, no reply of their own
            case .unreadable, .item(.message): count + 1 // a run that cannot be read is the one row the panel draws
            case .item(.answer(let a)): answers.insert(a.ref).inserted ? count + 1 : count
            case .item(.line): count
            }
        }
    }

    /// The time of the newest entry, for the summary under the opening message.
    var lastTime: Date? {
        let messages = items.compactMap { item -> Date? in if case .message(let m) = item { m.time } else { nil } }.max()
        return [messages, lastReply].compactMap { $0 }.max()
    }

    /// `Last reply HH:mm` for the summary, nil while nothing was answered.
    var lastReplyWords: String? { lastTime.map { "Last reply \(Naming.time($0))" } }
}

extension SessionState {
    /// The words of a session's state, as the summary and the panel show them.
    var label: String {
        switch self {
        case .idle: "Idle"
        case .running: "Running"
        case .waiting: "Waiting for you"
        }
    }

    /// The state word a summary and the panel's header show: only a session that runs or waits writes one.
    var pill: String? { self == .idle ? nil : label }
}

extension Naming {
    /// The words of the row above the composer: nil while the session is idle; `Waiting for you` while a request is open, else the count of
    /// the tasks that run (C2 3.3).
    static func activityWords(_ state: SessionState, tasks: Int) -> String? {
        switch state {
        case .idle: nil
        case .waiting: "Waiting for you"
        case .running: tasks == 0 ? "Working…" : "Working · " + (tasks == 1 ? "1 task running" : "\(tasks) tasks running")
        }
    }

    /// What a task is called in the list, as the list draws it: the task an agent was given, else the line's title, as prose (`CodeMarks.shownInProse`, #298).
    static func taskName(_ f: LineFields) -> String { CodeMarks.shownInProse(f.agent ?? f.title) }

    /// `Running` and, when the line is timed, the time since it started.
    static func runningWords(since: Date?, now: Date) -> String { since.map { "Running · " + elapsed(now.timeIntervalSince($0)) } ?? "Running" }
}
