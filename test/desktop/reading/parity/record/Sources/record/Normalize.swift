// The model as the oracle writes it: ids as lowercase hex, times as milliseconds, items in order, a map as an object keyed by the hex of its
// reference (sender, then name), a set as a sorted list, an absent value left out. The page's side writes the same JSON for the same model
// (`../../normalize.ts`): what one writes the other must, field for field.
@testable import Conversation
import Foundation

func hex(_ data: Data) -> String { data.map { String(format: "%02x", $0) }.joined() }
func ms(_ date: Date) -> Int { Int((date.timeIntervalSince1970 * 1000).rounded()) }
func num(_ value: Double) -> Any { value == value.rounded() && abs(value) < 1e15 ? Int(value) : value }
func key(_ ref: MessageRef) -> String { ref.hex }
func refJSON(_ ref: MessageRef) -> [String: Any] { ["device": hex(ref.device), "name": hex(ref.name)] }

/// `value` left out of an object when nil.
func put(_ out: inout [String: Any], _ name: String, _ value: Any?) { if let value { out[name] = value } }

func choice(_ c: SessionChoice) -> [String: Any] { ["model": c.model, "effort": c.effort, "mode": c.mode.rawValue] }

func settings(_ s: ThreadSettings) -> [String: Any] { ["choice": choice(s.choice), "bypass": s.bypass] }

func window(_ w: UsageWindow) -> [String: Any] {
    var out: [String: Any] = ["percent": num(w.percent)]
    put(&out, "resetsAt", w.resetsAt.map(num))
    return out
}

func usage(_ u: SessionUsage) -> [String: Any] {
    var out: [String: Any] = ["at": num(u.at)]
    put(&out, "session", u.session.map(window))
    put(&out, "week", u.week.map(window))
    put(&out, "cost", u.cost.map(num))
    return out
}

func bind(_ b: Bind) -> [String: Any] {
    var out: [String: Any] = ["folder": b.folder, "state": b.state.rawValue]
    put(&out, "applied", b.applied)
    return out
}

func sessionText(_ s: SessionText) -> [String: Any] {
    var out: [String: Any] = [:]
    switch s {
    case .footer(let duration, let session, let u):
        out["is"] = "footer"
        put(&out, "duration", duration)
        put(&out, "session", session)
        put(&out, "usage", u.map(usage))
    case .title(let title):
        out["is"] = "title"
        put(&out, "title", title)
    case .run(let at): out = ["is": "run", "at": num(at)]
    case .next(let guess): out = ["is": "next", "guess": guess]
    }
    return out
}

func fileJSON(_ f: FileInfo) -> [String: Any] { ["blob": hex(f.blob), "size": f.size, "type": f.type, "name": f.name] }

func fields(_ f: LineFields) -> [String: Any] {
    var out: [String: Any] = ["title": f.title, "status": f.status.rawValue, "task": f.task, "message": f.message, "calls": f.calls]
    put(&out, "details", f.details)
    put(&out, "output", f.output)
    put(&out, "startedAt", f.startedAt.map(ms))
    put(&out, "agent", f.agent)
    put(&out, "path", f.path)
    put(&out, "fold", f.fold.map { ["one": $0.one, "many": $0.many] })
    put(&out, "preview", f.preview.map {
        ["title": $0.title, "summary": $0.summary, "body": $0.body, "language": $0.language, "plain": $0.plain, "record": $0.record, "rows": $0.rows]
    })
    return out
}

func body(_ b: Body) -> [String: Any] {
    var out: [String: Any] = [:]
    switch b {
    case .text(let markdown, let say):
        out = ["is": "text", "markdown": markdown]
        put(&out, "say", say)
    case .prompt(let text): out = ["is": "prompt", "text": text]
    case .start: out = ["is": "start"]
    case .cut: out = ["is": "cut"]
    case .notRead: out = ["is": "not-read"]
    case .part(let markdown): out = ["is": "part", "markdown": markdown]
    case .answer(let markdown): out = ["is": "answer", "markdown": markdown]
    case .request(let title, let type, let json):
        out = ["is": "request", "title": title, "json": json]
        put(&out, "type", type)
    case .reply(let type, let json):
        out = ["is": "reply", "json": json]
        put(&out, "type", type)
    case .edit(let withdrawn, let answered, let markdown):
        out = ["is": "edit", "withdrawn": withdrawn, "answered": answered]
        put(&out, "markdown", markdown)
    case .file(let title): out = ["is": "file", "title": title]
    case .image(let line): out = ["is": "image", "line": hex(line)]
    case .line(let f): out = ["is": "line", "fields": fields(f)]
    case .lineEdit(let f): out = ["is": "line-edit", "fields": fields(f)]
    case .state: out = ["is": "state"]
    case .build: out = ["is": "build"]
    case .profile: out = ["is": "profile"]
    case .naming: out = ["is": "naming"]
    case .unreadable: out = ["is": "unreadable"]
    }
    return out
}

func message(_ m: Message) -> [String: Any] {
    var out: [String: Any] = [
        "position": m.position, "channel": hex(m.channel), "sender": hex(m.sender), "name": hex(m.name), "key": key(m.ref),
        "time": ms(m.time), "kind": m.kind, "body": body(m.body), "opened": m.opened, "files": m.files.map(fileJSON),
        "noSession": m.noSession, "control": m.control, "open": m.open,
    ]
    put(&out, "to", m.to.map(hex))
    put(&out, "re", m.re.map(refJSON))
    put(&out, "thread", m.thread)
    put(&out, "bind", m.bind.map(bind))
    put(&out, "channelState", m.channelState.map {
        ["bind": bind($0.bind), "defaults": choice($0.defaults), "unbound": $0.unbound, "github": $0.github]
    })
    put(&out, "sessionText", m.sessionText.map(sessionText))
    put(&out, "defaults", m.defaults.map(choice))
    put(&out, "settings", m.settings.map(settings))
    put(&out, "answers", m.answers.map(refJSON))
    put(&out, "panel", m.panel)
    put(&out, "modified", m.modified.map(ms))
    return out
}

func promptStatus(_ s: PromptStatus) -> String {
    switch s {
    case .sent: "sent"
    case .running: "running"
    case .answered: "answered"
    case .cut: "cut"
    case .notRead: "not-read"
    }
}

func requestStatus(_ s: RequestStatus) -> [String: Any] {
    switch s {
    case .open: ["is": "open"]
    case .replied: ["is": "replied"]
    case .withdrawn: ["is": "withdrawn"]
    case .answered: ["is": "answered"]
    case .rewritten(let markdown): ["is": "rewritten", "markdown": markdown]
    }
}

func lineState(_ s: LineState) -> [String: Any] {
    switch s {
    case .running(let since):
        var out: [String: Any] = ["is": "running"]
        put(&out, "since", since.map(ms))
        return out
    case .waiting: return ["is": "waiting"]
    case .written: return ["is": "written"]
    case .interrupted: return ["is": "interrupted"]
    }
}

func settlement(_ s: Settlement) -> String {
    switch s {
    case .session: "session"
    case .noSession: "no-session"
    case .notRun: "not-run"
    }
}

func entry(_ e: Entry) -> [String: Any] {
    switch e {
    case .item(let item): ["item": item.position]
    case .unreadable(let count, let first): ["unreadable": count, "first": key(first.ref)]
    }
}

func item(_ i: Item, in t: MessageThread) -> [String: Any] {
    switch i {
    case .message(let m): return ["item": "message", "message": message(m)]
    case .answer(let a):
        var out: [String: Any] = [
            "item": "answer", "ref": refJSON(a.ref), "position": a.position, "time": ms(a.time), "markdown": a.markdown, "done": a.done,
            "continues": a.continues, "last": a.last, "shown": a.shown, "text": t.text(of: a),
        ]
        put(&out, "prompt", a.prompt.map(refJSON))
        put(&out, "promptOf", t.prompt(of: a).map(refJSON))
        return out
    case .line(let l):
        var out: [String: Any] = [
            "item": "line", "ref": refJSON(l.ref), "position": l.position, "time": ms(l.time), "fields": fields(l.fields), "state": lineState(t.state(of: l)),
        ]
        put(&out, "prompt", l.prompt.map(refJSON))
        put(&out, "ended", l.ended.map(ms))
        return out
    }
}

func thread(_ t: MessageThread) -> [String: Any] {
    var out: [String: Any] = [
        "key": t.key, "items": t.items.map { item($0, in: t) }, "entries": t.entries.map(entry),
        "prompts": Dictionary(uniqueKeysWithValues: t.prompts.map { (key($0.key), promptStatus($0.value)) }),
        "started": Dictionary(uniqueKeysWithValues: t.started.map { (key($0.key), ms($0.value)) }),
        "answered": Dictionary(uniqueKeysWithValues: t.answered.map { (hex($0.key), key($0.value)) }),
        "requests": Dictionary(uniqueKeysWithValues: t.requests.map { (key($0.key), requestStatus($0.value)) }),
        "replied": Dictionary(uniqueKeysWithValues: t.replied.map {
            (key($0.key), ["reply": refJSON($0.value.reply), "json": $0.value.json, "taken": $0.value.taken] as [String: Any])
        }),
        "reasons": Dictionary(uniqueKeysWithValues: t.reasons.map { (key($0.key), ["reply": refJSON($0.value.reply), "text": $0.value.text] as [String: Any]) }),
        "reasonOf": Dictionary(uniqueKeysWithValues: t.reasons.compactMap { r in t.reason(of: r.key, from: r.value.reply.device).map { (key(r.key), $0) } }),
        "answers": Dictionary(uniqueKeysWithValues: t.answers.map { (key($0.key), $0.value) }),
        "sentWords": Dictionary(uniqueKeysWithValues: t.sentWords.map { (key($0.key), $0.value) }),
        "images": Dictionary(uniqueKeysWithValues: t.images.map { (key($0.key), $0.value.map(fileJSON)) }),
        "owners": t.owners.map(hex).sorted(),
        "segments": Dictionary(uniqueKeysWithValues: t.segments.map { (key($0.key), $0.value) }),
        "lineIndex": Dictionary(uniqueKeysWithValues: t.lineIndex.map { (key($0.key), $0.value) }),
        "state": ["idle", "running", "waiting"][t.state == .idle ? 0 : t.state == .running ? 1 : 2],
        "queued": t.queued.map(key).sorted(),
        "openLines": t.openLines.map { key($0.ref) },
        "isWord": t.isWord, "isSession": t.isSession,
        "awaitsBot": Dictionary(uniqueKeysWithValues: t.prompts.keys.map { (key($0), t.awaitsBot($0)) }),
        "unsettledNote": Dictionary(uniqueKeysWithValues: t.prompts.keys.compactMap { p in t.unsettledNote(of: p).map { (key(p), $0) } }),
    ]
    put(&out, "root", t.root.map(message))
    put(&out, "bot", t.bot.map(hex))
    put(&out, "settlement", t.settlement.map(settlement))
    put(&out, "lastReply", t.lastReply.map(ms))
    put(&out, "sessionTitle", t.sessionTitle)
    put(&out, "session", t.session)
    put(&out, "settings", t.settings.map(settings))
    put(&out, "costUsage", t.costUsage.map(usage))
    put(&out, "hint", t.hint)
    // What a summary under the root says, for a prompt (kind 2) and for a text (kind 1): the two kinds a thread opens by.
    out["showsSummary"] = ["2": t.showsSummary(openedBy: 2), "1": t.showsSummary(openedBy: 1)]
    return out
}

func map<V>(_ values: [MessageRef: V], _ write: (V) -> Any) -> [String: Any] {
    Dictionary(uniqueKeysWithValues: values.map { (key($0.key), write($0.value)) })
}

func byBot<V>(_ values: [Data: V], _ write: (V) -> Any) -> [String: Any] {
    Dictionary(uniqueKeysWithValues: values.map { (hex($0.key), write($0.value)) })
}

func openAnswer(_ a: OpenAnswer) -> [String: Any] {
    switch a {
    case .sent: ["is": "sent"]
    case .started: ["is": "started"]
    case .cut: ["is": "cut"]
    case .notRead: ["is": "not-read"]
    case .refused(let text): ["is": "refused", "text": text]
    case .file(let file, let modified, let at, let position):
        { () -> [String: Any] in
            var out: [String: Any] = ["is": "file", "file": fileJSON(file), "at": ms(at), "position": position]
            put(&out, "modified", modified.map(ms))
            return out
        }()
    }
}

func openRequest(_ r: OpenRequest) -> [String: Any] {
    ["prompt": key(r.prompt.ref), "answer": openAnswer(r.answer), "replies": r.replies.map(key)]
}

func bindAnswer(_ b: BindAnswer) -> [String: Any] {
    ["bot": hex(b.bot), "bind": bind(b.bind), "text": b.text, "unbound": b.unbound]
}

func channel(_ c: Channel) -> [String: Any] {
    [
        "messages": c.messages.map { ["position": $0.position, "key": key($0.ref)] as [String: Any] },
        "timeline": c.timeline,
        "threads": Dictionary(uniqueKeysWithValues: c.threads.map { ($0.key, thread($0.value)) }),
        "sessions": c.sessions.map(\.key),
        "waiting": c.threads.values.filter { $0.state == .waiting }.count,
        "threadOf": Dictionary(uniqueKeysWithValues: c.threadOf.map { (key($0.key), $0.value) }),
        "replies": map(c.replies) { r in
            var out: [String: Any] = ["request": refJSON(r.request), "json": r.json]
            put(&out, "to", r.to.map(hex))
            return out
        },
        "controls": map(c.controls) { $0 },
        "bindControls": map(c.bindControls) { hex($0) },
        "bindConfirmed": c.bindConfirmed.map(key).sorted(),
        "defaultsControls": map(c.defaultsControls) { hex($0) },
        "defaultsAnswered": c.defaultsAnswered.map(hex).sorted(),
        "opens": map(c.opens, openRequest),
        "panels": map(c.panels, openRequest),
        "panelPrompts": c.panelPrompts.map(key).sorted(),
        "bound": byBot(c.bound, bindAnswer),
        "defaults": byBot(c.defaults, choice),
        "github": byBot(c.github) { $0 },
        "holdsOnlyPanelMessages": c.holdsOnlyPanelMessages(),
    ]
}

func normalize(_ model: ReadingModel) -> [String: Any] {
    let shown = model.profileShown
    var profileShown: [String: Any] = ["current": shown.current, "behind": shown.behind, "base": shown.base, "notApplied": shown.notApplied]
    put(&profileShown, "name", shown.name)
    put(&profileShown, "icon", shown.icon.map(hex))
    var arrangement: [String: Any] = [
        "current": model.arrangement.current, "behind": model.arrangement.behind, "notApplied": model.arrangement.notApplied,
    ]
    put(&arrangement, "sections", model.arrangement.sections.map { sections in
        sections.map { s -> [String: Any] in
            var out: [String: Any] = ["id": s.id, "name": s.name, "channels": s.channels.map(hex)]
            put(&out, "parent", s.parent)
            return out
        }
    })
    put(&arrangement, "panels", model.arrangement.panels.map(hex))
    var out: [String: Any] = [
        "channels": byBot(model.channels, channel),
        "erased": model.erasedChannels.map(hex).sorted(),
        "names": [
            "channels": byBot(model.names.channels) { $0 }, "persons": byBot(model.names.persons) { $0 },
            "personIcons": byBot(model.names.personIcons) { hex($0) }, "devices": byBot(model.names.devices) { $0 },
        ] as [String: Any],
        "arrangement": arrangement,
        "profileShown": profileShown,
        "profiles": byBot(model.profiles) { p -> [String: Any] in
            var out: [String: Any] = ["name": p.name, "models": p.models.map { ["value": $0.value, "name": $0.name, "effort": $0.effort] as [String: Any] }]
            put(&out, "account", p.account)
            put(&out, "plan", p.plan)
            put(&out, "icon", p.icon.map(hex))
            put(&out, "folders", p.folders)
            put(&out, "root", p.root)
            put(&out, "panels", p.panels)
            return out
        },
        "usages": byBot(model.usages, usage),
        "botNames": byBot(model.botNames) { $0 },
        "botAvatars": byBot(model.botAvatars) { hex($0) },
        "channelNames": byBot(model.channelNames) { $0 },
        "windows": model.windows.keys.map(hex).sorted(),
        "apiBots": model.apiBots.map(hex).sorted(),
        "ownApps": model.ownApps.map(hex).sorted(),
    ]
    put(&out, "personName", model.personName)
    put(&out, "personIcon", model.personIcon.map(hex))
    return out
}
