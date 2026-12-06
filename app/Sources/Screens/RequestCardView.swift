// A request's card (requests design 2.1 and 2.2): the bot's own words, drawn as text, and the controls of its type. The decisions are
// `RequestCardModel`'s; this draws them and passes the keys of a focused card.
import Conversation
import DesignSystem
import SwiftUI

struct RequestCardView: View {
    let card: RequestCardModel
    var focus: FocusState<MessageRef?>.Binding
    /// The Other field that has the keyboard, if any: its Return and Escape are the field's own.
    @FocusState private var field: Int?
    /// False while an ancestor disables the card, as the thread panel is under the Files panel: it stays mounted there, and a card that had the keyboard keeps it as a responder.
    @Environment(\.isEnabled) private var enabled

    var body: some View {
        let phase = card.phase
        // An ended permission is one row: its tool, the command it asked, and what the owner answered.
        let verdict = card.verdict
        VStack(alignment: .leading, spacing: PardnerMetrics.gap) {
            if verdict == nil { Text(verbatim: heading).font(PardnerFont.ui(size: 14, weight: .semibold)).fixedSize(horizontal: false, vertical: true) }
            switch phase {
            case .ended:
                if let verdict, case .permission(let p)? = card.owner {
                    permissionResult(p, allowed: verdict)
                } else {
                    Text(verbatim: CodeMarks.shownInProse(card.endedWords)).font(PardnerFont.ui(size: 12, weight: .medium)).foregroundStyle(PardnerColor.muted).fixedSize(horizontal: false, vertical: true)
                }
            case .asking(let notes):
                content(enabled: true)
                buttons(enabled: true)
                ForEach(Array(notes.enumerated()), id: \.offset) { _, note in line(note, PardnerColor.delText) }
            case .sending:
                content(enabled: false).disabled(true)
                buttons(enabled: false)
                line("Sending\u{2026}", PardnerColor.muted)
            }
        }
        .requestFrame(open: !isEnded(phase))
        // An ended card has no key to take, and the focus ring would stay round it (#170). A card nobody can see answers no key: the handlers below return `.ignored` while the view is disabled.
        .focusable(!isEnded(phase))
        .focused(focus, equals: card.request.ref)
        // The card that had the focus when it ended keeps it as a responder otherwise: `focusable(false)` leaves the window's first responder where it was (#170).
        .onChange(of: isEnded(phase)) { _, ended in if ended, focus.wrappedValue == card.request.ref { focus.wrappedValue = nil } }
        .onTapGesture { if field == nil, !isEnded(phase) { focus.wrappedValue = card.request.ref } }
        .onKeyPress(.return) { enabled && focus.wrappedValue == card.request.ref && card.returnPressed(fieldFocused: field != nil) ? .handled : .ignored }
        .onKeyPress(.escape) {
            // Escape in the Other field is the field's: it leaves the field, and the key goes no further (the window would close the thread).
            if !enabled { return .ignored }
            if field != nil { field = nil; return .handled }
            return focus.wrappedValue == card.request.ref && card.escapePressed() ? .handled : .ignored
        }
    }

    /// The tool with its icon, the command in monospace, and `Allowed` or `Denied` as a coloured label with its icon.
    private func permissionResult(_ p: PermissionRequest, allowed: Bool) -> some View {
        HStack(spacing: PardnerMetrics.gap) {
            Image(systemName: ToolTitle.symbol).font(.system(size: 11)).foregroundStyle(PardnerColor.muted).accessibilityHidden(true)
            Text(verbatim: CodeMarks.shown(p.toolName)).font(PardnerFont.ui(size: 13, weight: .semibold))
            Text(verbatim: card.subject ?? heading).font(PardnerFont.mono(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted).lineLimit(1).truncationMode(.middle)
            Spacer(minLength: 0)
            Label { Text(verbatim: CodeMarks.shownInProse(card.endedWords)).font(PardnerFont.ui(size: 12, weight: .semibold)) } icon: {
                Image(systemName: allowed ? "checkmark" : "xmark").font(.system(size: 10, weight: .bold))
            }
            .padding(.horizontal, 8).frame(height: 22)
            .foregroundStyle(allowed ? PardnerColor.okText : PardnerColor.delText)
            .background(allowed ? PardnerColor.okSoft : PardnerColor.delBg, in: Capsule())
        }
    }

    private func isEnded(_ phase: RequestPhase) -> Bool {
        if case .ended = phase { true } else { false }
    }

    private var title: String {
        if case .request(let title, _, _) = card.request.body { CodeMarks.shownInProse(title) } else { "" }
    }

    private var heading: String {
        switch card.owner {
        case .setup?: "Set up this session"
        case .shell?: "Run this command?"
        // The bot's own question names the busy session by the relay's thread id: the line under it names it by its title.
        case .hold?: "Send anyway?"
        case .permission? where card.asksCommand: "Allow this command?"
        default: title
        }
    }

    /// The words of a card: only direction controls are marked, and the scalars past the 30th of a Character (`CodeMarks.shownInProse`). A command, an input, a path or a name
    /// goes through `CodeMarks.shown` before it is given here: this pass finds nothing more to mark, except that it can mark one scalar where the first pass's own
    /// markers re-segment the text (a Character that starts with a mark, accepted case 28), which is harmless.
    private func line(_ text: String, _ color: Color) -> some View {
        Text(verbatim: CodeMarks.shownInProse(text)).font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(color).fixedSize(horizontal: false, vertical: true)
    }

    /// `text` is drawn as it comes: the card model has marked the hidden and direction-changing characters and the stack of marks of a permission's text already (`CodeMarks.shown`).
    private func mono(_ text: String, lines: Int? = nil) -> some View {
        Text(verbatim: text).font(PardnerFont.mono(size: 12, weight: .regular)).lineLimit(lines).truncationMode(.tail).textSelection(.enabled)
            .fixedSize(horizontal: false, vertical: true)
            .padding(PardnerMetrics.gap).frame(maxWidth: .infinity, alignment: .leading)
            .background(PardnerColor.surface, in: RoundedRectangle(cornerRadius: PardnerMetrics.controlRadius))
    }

    // MARK: what each type shows

    @ViewBuilder
    private func content(enabled: Bool) -> some View {
        switch card.owner {
        case .setup(let request)?: setupControls(request, enabled: enabled)
        case .permission(let p)? where card.asksCommand:
            line(CodeMarks.shown(p.toolName), PardnerColor.muted)
            if let description = p.description { line(description, PardnerColor.text) }
            mono(card.shownCommand ?? "", lines: card.commandFolds && !card.showAll ? 2 : nil)
            if card.commandFolds {
                Button(card.showAll ? "Hide \u{25B4}" : "Show full command \u{25BE}") { card.showAll.toggle() }
                    .buttonStyle(.clickable).font(PardnerFont.ui(size: 12, weight: .medium)).foregroundStyle(PardnerColor.agentText)
                    .accessibilityLabel(card.showAll ? "Hide full command" : "Show full command")
            }
            if let rest = card.otherInput {
                mono(rest.text)
                if rest.cut { Button("Show all") { card.showAll = true }.buttonStyle(.clickable).font(PardnerFont.ui(size: 12, weight: .medium)).foregroundStyle(PardnerColor.agentText) }
            }
        case .permission(let p)?:
            line(CodeMarks.shown(p.toolName), PardnerColor.muted)
            if let description = p.description { line(description, PardnerColor.text) }
            if let shown = card.shownText {
                mono(shown.text)
                if shown.cut { Button("Show all") { card.showAll = true }.buttonStyle(.clickable).font(PardnerFont.ui(size: 12, weight: .medium)).foregroundStyle(PardnerColor.agentText) }
            }
        case .question(let asked)?:
            ForEach(Array(asked.enumerated()), id: \.offset) { index, question in questionView(index, question) }
        case .shell?:
            if let shown = card.shownShell {
                mono(shown.command)
                line("in \(shown.folder)", PardnerColor.muted)
            }
        case .hold?: if let busy = card.busy { line(busy, PardnerColor.text) }
        case .terminal, nil: EmptyView()
        }
    }

    @ViewBuilder
    private func setupControls(_ request: SetupRequest, enabled: Bool) -> some View {
        if let setup = card.setup {
            if !setup.modelOptions.isEmpty {
                Picker("Model", selection: Binding(get: { card.setup?.shownModel ?? "" }, set: { card.setup?.choose(model: $0) })) {
                    ForEach(setup.modelOptions, id: \.value) { Text(verbatim: CodeMarks.shownInProse($0.name)).tag($0.value) }
                }
                .clickable(enabled)
            }
            if !setup.effortOptions.isEmpty {
                Picker("Effort", selection: Binding(get: { card.setup?.effort ?? "" }, set: { card.setup?.effort = $0 })) {
                    ForEach(setup.effortOptions, id: \.self) { Text(verbatim: $0 == SetupChoice.default ? "Default" : CodeMarks.shownInProse($0)).tag($0) }
                }
                .clickable(enabled)
            }
            if request.bypassOffered {
                Toggle("Bypass", isOn: Binding(get: { card.setup?.bypass ?? false }, set: { card.setup?.bypass = $0 })).toggleStyle(.switch).clickable(enabled)
            }
        }
    }

    private func questionView(_ index: Int, _ question: RequestQuestion) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            if !question.header.isEmpty { line(question.header, PardnerColor.muted) }
            Text(verbatim: CodeMarks.shownInProse(question.text)).font(PardnerFont.ui(size: 13, weight: .medium)).fixedSize(horizontal: false, vertical: true)
            ForEach(Array(question.options.enumerated()), id: \.offset) { _, option in
                let picked = card.questions.indices.contains(index) && card.questions[index].picked.contains(option.label)
                Button { card.pick(question: index, option.label) } label: {
                    HStack(alignment: .top, spacing: 6) {
                        Image(systemName: question.multiSelect ? (picked ? "checkmark.square.fill" : "square") : (picked ? "largecircle.fill.circle" : "circle"))
                            .foregroundStyle(picked ? PardnerColor.agentText : PardnerColor.muted)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(verbatim: CodeMarks.shownInProse(option.label)).font(PardnerFont.ui(size: 13, weight: .regular))
                            if let description = option.description { line(description, PardnerColor.muted) }
                        }
                        Spacer(minLength: 0)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.clickable)
            }
            TextField("Other", text: Binding(get: { card.questions.indices.contains(index) ? card.questions[index].other : "" }, set: { card.setOther(question: index, $0) }))
                .focused($field, equals: index)
                .textFieldStyle(.plain).padding(.horizontal, PardnerMetrics.gap).padding(.vertical, 5)
                .background(PardnerColor.surface, in: RoundedRectangle(cornerRadius: PardnerMetrics.controlRadius))
                .overlay(RoundedRectangle(cornerRadius: PardnerMetrics.controlRadius).stroke(PardnerColor.line))
        }
    }

    @ViewBuilder
    private func buttons(enabled: Bool) -> some View {
        if let controls = card.controls {
            HStack(spacing: PardnerMetrics.gap) {
                Button(controls.primary.title) { card.primary() }
                    .buttonStyle(PardnerButton(prominent: true)).disabled(!enabled || !controls.primary.enabled)
                if let second = controls.secondary {
                    Button(second.title) { card.secondary() }
                        .buttonStyle(PardnerButton(prominent: false)).disabled(!enabled || !second.enabled)
                }
            }
        } else if enabled {
            line("Waiting for you", PardnerColor.agentText)
        }
    }
}
