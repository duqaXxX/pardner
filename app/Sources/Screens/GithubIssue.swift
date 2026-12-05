// The New issue form (files and GitHub panels design, section 6, D6 and D7): a title and a text sent as a hidden request through the Panels channel, the answer
// that says the issue's number and address or why not, and the window that shows it. A window of its own, closed by its controls, never a sheet. With a bot that serves
// `issue-templates` the window opens on a chooser of the repository's templates (issue templates design) and an issue form's fields stand in for the text.
import Conversation
import DesignSystem
import Foundation
import Observation
import SwiftUI

/// What the bot answers to `/issue`: the new issue's number and address (`CreatedIssue`).
struct IssueOpened: Decodable, Equatable, Sendable {
    let number: Int
    let url: String

    static func read(_ data: Data) -> IssueOpened? { try? JSONDecoder().decode(IssueOpened.self, from: data) }
}

enum IssueWords {
    static let unreadable = "The bot's answer could not be read. Check the repository before creating the issue again."
    static let notSent = "The request could not be sent. Check the repository before creating the issue again."
    static let tooLong = "The text is too long to send. Shorten it and try again."
    /// The bot is too old to create an issue: nothing was sent.
    static let update = "Update the bot to create issues from here."
    /// The owner chose a template, then the bot stopped serving them: nothing was sent, since the bot would make a blank issue of it.
    static let templatesGone = "The bot no longer reads templates. Choose Blank issue or update the bot."
    /// The GitHub panel's setting went off while the window was open: nothing was sent.
    static let off = "The GitHub panel is turned off in Settings. Turn it on to create issues."

    static func restarted(_ bot: String) -> String { "\(bot) restarted before it answered. The issue may exist: check the repository before creating it again." }
    static func notRead(_ bot: String) -> String { "\(bot) could not read the request. Try again." }
    static let words = PanelWords(unreadable: unreadable, notSent: notSent, restarted: { restarted($0) }, notRead: { notRead($0) })

    static func opened(_ number: Int) -> String { "Opened issue #\(number)" }
}

@MainActor @Observable
final class IssueForm {
    enum Phase: Equatable {
        case editing
        case waiting
        /// The bot's sentence, or why nothing was asked; the text stays.
        case refused(String)
        case opened(number: Int, url: String)
    }

    /// What the window shows before the owner writes: it waits for the templates, offers them, or is today's window (an old bot, no template, a listing that failed).
    enum Step: Equatable {
        case loading
        case choosing
        case writing
    }

    /// What the owner chose in the chooser.
    enum Selection: Equatable {
        case blank
        case template(IssueTemplate)
    }

    var title = ""
    var text = ""
    /// An issue form's answers, by element; the fields are the chosen template's.
    var answers = IssueFormAnswers()
    private(set) var selection: Selection?
    let exchange: PanelExchange<IssueOpened>
    /// The repository's templates, asked once when the window opens (`begin`).
    let templates: PanelExchange<IssueTemplates>
    private let opener: FileOpener
    /// The repository the lists were of when the window opened, which the form names: the channel shown may change while it is open.
    let repository: String?
    /// The issue was opened, or may exist (the bot restarted, or the window went while its request waited): the panel asks again, so that the owner sees it before
    /// pressing Create again (design, D6).
    @ObservationIgnored var created: () -> Void = {}
    /// Why Create asked nothing, which `phase` shows until the next press.
    private var notice: String?
    /// A request of this form was started, so that its answer or its sentence is the form's to show.
    private var started = false
    /// The request started is not yet reported to the panel (`created`).
    private var reportable = false

    init(place: PanelPlace, repository: String?, opener: FileOpener) {
        (self.opener, self.repository) = (opener, repository)
        exchange = PanelExchange(word: "issue", serves: "github", opener: opener, words: IssueWords.words) { IssueOpened.read($0) }
        exchange.use(place)
        templates = PanelExchange(word: "issue-templates", opener: opener, words: IssueWords.words) { IssueTemplates.read($0) }
        templates.use(place)
    }

    /// The window opened: the setting that lets the form ask, and the request for the templates when the bot serves them. A listing that fails leaves today's window; one that never
    /// comes leaves `Waiting for <bot>…`, since creating needs the bot anyway.
    func begin(allowed: @escaping @MainActor () -> Bool) {
        exchange.allowed = allowed
        templates.allowed = allowed
        templates.refresh()
    }

    var botName: String { exchange.botName }

    /// What the window shows, which follows the exchange: a request that ends without an answer (the link or the relay refuses it, the Panels channel is not there)
    /// leaves `waiting` with its sentence, and the form leaves it with it.
    var phase: Phase {
        if let notice { return .refused(notice) }
        if exchange.waiting { return .waiting }
        guard started else { return .editing }
        if let issue = exchange.value { return .opened(number: issue.number, url: issue.url) }
        return exchange.sentence.map(Phase.refused) ?? .editing
    }

    var step: Step {
        if selection != nil || templates.served != true { return .writing }
        if templates.waiting { return .loading }
        return templates.value?.offers == true ? .choosing : .writing
    }

    /// The form template chosen, whose fields the window shows in place of the text.
    var chosenForm: IssueTemplate? {
        if case .template(let template) = selection, template.kind == .form { return template }
        return nil
    }

    /// Starts the issue from `template`: its title, its text or its fields. A locked one cannot be filled here.
    func choose(_ template: IssueTemplate) {
        guard step == .choosing, template.locked == nil else { return }
        (selection, title, text, answers, started) = (.template(template), template.title ?? "", template.body ?? "", IssueFormAnswers(template), false)
    }

    func chooseBlank() {
        guard step == .choosing, templates.value?.blank.allowed == true else { return }
        (selection, title, text, answers, started) = (.blank, "", "", IssueFormAnswers(), false)
    }

    /// Whether "Choose another template" is on offer: the owner chose one, and nothing waits or came of it.
    var canChooseAgain: Bool {
        guard selection != nil, templates.value?.offers == true else { return false }
        if case .waiting = phase { return false }
        if case .opened = phase { return false }
        return true
    }

    func chooseAgain() {
        guard canChooseAgain else { return }
        (selection, started, notice) = (nil, false, nil)
    }

    /// What the text's last line will say (D7): who it was opened from, with the owner's name when there is one.
    var signature: String { fields["by"].map { "Opened from Pardner by \($0)" } ?? "Opened from Pardner" }

    /// Create is on once there is a title beyond blanks and every required field of a form has its answer, and off while a request waits, once the issue is opened and
    /// while the owner has not chosen.
    var canCreate: Bool {
        if case .waiting = phase { return false }
        if case .opened = phase { return false }
        guard step == .writing, !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return false }
        return chosenForm.map(answers.isComplete) ?? true
    }

    /// The request's own fields: the title and the text, and the owner's person name for the text's last line (D7) when there is one. From a template it names the file and its
    /// `oid`; for a form the bot builds the body from `answers`, so the text is empty.
    var fields: [String: any Sendable] {
        var fields: [String: any Sendable] = ["title": title.trimmingCharacters(in: .whitespacesAndNewlines), "body": text]
        if let name = opener.conversation.reading.personName, !name.isEmpty { fields["by"] = name }
        if case .template(let template) = selection {
            fields["template"] = ["file": template.file, "oid": template.oid]
            if template.kind == .form { (fields["body"], fields["answers"]) = ("", answers.wire(template)) }
        }
        return fields
    }

    /// Sends the request. A text past what one message holds, a bot that does not serve `github` and a setting turned off are refused here, with the text kept.
    func create() {
        guard canCreate, let place = exchange.place else { return }
        notice = nil
        // A bot that stopped serving templates would make a blank issue of one: nothing is sent.
        if case .template = selection, templates.served != true { return notice = IssueWords.templatesGone }
        let body = ComposerModel.body(prompt: true, text: "/issue", open: true, panel: "issue", about: place.about, extra: fields)
        guard body.utf8.count <= ComposerModel.sizeLimit else { return notice = IssueWords.tooLong }
        exchange.refresh(extra: fields)
        guard exchange.waiting else {
            // Nothing was asked: the form says why instead of waiting for an answer that cannot come.
            notice = !exchange.allowed() ? IssueWords.off : exchange.served == false ? IssueWords.update : IssueWords.notSent
            return
        }
        (started, reportable) = (true, true)
    }

    /// Reads the answer: the number and the address, or the sentence (the text is kept). A restart that cut the request is no answer: the panel asks again.
    func settle() async {
        let cut = exchange.answered?.cut == true
        await exchange.settleAnswered()
        guard reportable, !exchange.waiting else { return }
        reportable = false
        if exchange.value != nil || (cut && exchange.sentence != nil) { created() }
    }

    /// The form goes: a request that waits is deleted with its answer, and the panel asks again, since the issue may exist all the same (D6).
    func leave() {
        let sent = exchange.waiting
        exchange.use(nil)
        templates.use(nil) // a listing still waiting is deleted with its answer
        if sent { created() }
    }
}

/// The New issue window's content: the chooser of the repository's templates when the bot has any, then the title and the text (or the fields of a form), the line of what
/// the last request came to, and Create.
struct IssueWindow: View {
    /// The one gap between the window's rows (the title, a field with its hint, the note, Create), and the one between a field's label and its control.
    static let row = PardnerMetrics.gap, label = PardnerMetrics.groupGap

    @Bindable var form: IssueForm

    var body: some View {
        VStack(alignment: .leading, spacing: Self.row) {
            Text("New issue").font(PardnerFont.display(size: 20, weight: .bold)).accessibilityAddTraits(.isHeader)
            switch form.step {
            case .loading: Text(PanelWords.waiting(form.botName)).foregroundStyle(PardnerColor.muted)
            case .choosing: IssueChooser(form: form)
            case .writing: writing
            }
        }
        .padding(PardnerMetrics.gap * 2.5)
        .frame(width: 520)
        .background(PardnerColor.bg)
        .foregroundStyle(PardnerColor.text)
        .font(PardnerFont.ui(size: 14, weight: .regular))
        .task(id: form.exchange.answered) { await form.settle() }
        .task(id: form.templates.answered) { await form.templates.settleAnswered() }
    }

    @ViewBuilder private var writing: some View {
        if form.canChooseAgain {
            Button("Choose another template") { form.chooseAgain() }.buttonStyle(.clickable).foregroundStyle(PardnerColor.brandText).font(PardnerFont.ui(size: 13, weight: .regular))
        }
        Field(title: "Title", hint: "Opened in \(form.repository ?? "the channel's repository") with \(form.botName)'s GitHub credentials.", error: nil) {
            TextField("", text: $form.title).accessibilityLabel("Issue title")
        }
        if let template = form.chosenForm {
            IssueFields(form: form, template: template)
            Text("The last line says: \(form.signature).").font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted)
        } else {
            Field(title: "Text", hint: "Markdown. The last line says: \(form.signature).", error: nil) {
                TextField("", text: $form.text, axis: .vertical).lineLimit(6...12).accessibilityLabel("Issue text")
            }
        }
        note
        // Once the issue is opened the window has nothing left to offer: it closes as any window does, with its traffic lights, Cmd-W or Esc.
        if case .opened = form.phase {
            EmptyView()
        } else {
            HStack {
                Spacer()
                Button("Create") { form.create() }
                    .buttonStyle(PardnerButton(prominent: true)).disabled(!form.canCreate)
                    .keyboardShortcut(.defaultAction).accessibilityLabel("Create the issue")
            }
        }
    }

    @ViewBuilder private var note: some View {
        switch form.phase {
        case .editing: EmptyView()
        case .waiting: Text(PanelWords.waiting(form.botName)).foregroundStyle(PardnerColor.muted)
        case .refused(let sentence):
            Text(GithubWords.alert(sentence, bot: form.botName)).font(PardnerFont.ui(size: 13, weight: .regular)).foregroundStyle(PardnerColor.delText).fixedSize(horizontal: false, vertical: true)
        case .opened(let number, let url):
            HStack(spacing: 6) {
                if let address = GithubList.address(url) { Link(IssueWords.opened(number), destination: address).foregroundStyle(PardnerColor.brandText).clickable() } else { Text(IssueWords.opened(number)) }
            }
        }
    }
}

/// The New issue window over the live models: it shows the form the panel holds, and its model closes it when the window goes (`WindowRoot`).
public struct LiveIssueWindow: View {
    let panel: GithubPanelModel
    /// The hidden title bar's height, which stays the top safe area and the window's size counts.
    @State private var titleBar: CGFloat = 0

    public init(panel: GithubPanelModel) { self.panel = panel }

    public var body: some View {
        Group {
            if let form = panel.form { IssueWindow(form: form) }
        }
        // The content sits under the hidden title bar's area, which clears the traffic lights; the same room at the foot makes the room above the title equal the room under
        // Create. The height is read after the first layout, so the window grows by it a frame after it opens, as it grows when the templates and the fields arrive.
        .padding(.bottom, titleBar)
        .onGeometryChange(for: CGFloat.self) { $0.safeAreaInsets.top } action: { titleBar = $0 }
        .background(PardnerColor.bg)
        .modifier(WindowRoot(id: WindowID.issue, isOpen: panel.form != nil, title: "New issue", escape: panel.closeIssue, epoch: { panel.epoch }, close: { panel.closeIssue(ifEpoch: $0) }))
    }
}
