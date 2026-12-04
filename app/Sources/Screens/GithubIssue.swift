// The New issue form (files and GitHub panels design, section 6, D6 and D7): a title and a text sent as a hidden request through the Panels channel, the answer
// that says the issue's number and address or why not, and the window that shows it. A window of its own, closed by its controls, never a sheet.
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

    var title = ""
    var text = ""
    let exchange: PanelExchange<IssueOpened>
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

    /// What the text's last line will say (D7): who it was opened from, with the owner's name when there is one.
    var signature: String { fields["by"].map { "Opened from Pardner by \($0)" } ?? "Opened from Pardner" }

    /// Create is on once there is a title beyond blanks, and off while a request waits and once the issue is opened.
    var canCreate: Bool {
        if case .waiting = phase { return false }
        if case .opened = phase { return false }
        return !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    /// The request's own fields: the title and the text, and the owner's person name for the text's last line (D7) when there is one.
    var fields: [String: String] {
        var fields = ["title": title.trimmingCharacters(in: .whitespacesAndNewlines), "body": text]
        if let name = opener.conversation.reading.personName, !name.isEmpty { fields["by"] = name }
        return fields
    }

    /// Sends the request. A text past what one message holds, a bot that does not serve `github` and a setting turned off are refused here, with the text kept.
    func create() {
        guard canCreate, let place = exchange.place else { return }
        notice = nil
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
        if sent { created() }
    }
}

/// The New issue window's content: the title and the text, the line of what the last request came to, and Create.
struct IssueWindow: View {
    @Bindable var form: IssueForm
    let close: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: PardnerMetrics.gap * 2) {
            Text("New issue").font(PardnerFont.display(size: 20, weight: .bold)).accessibilityAddTraits(.isHeader)
            Field(title: "Title", hint: "Opened in \(form.repository ?? "the channel's repository") with \(form.botName)'s GitHub credentials.", error: nil) {
                TextField("", text: $form.title).accessibilityLabel("Issue title")
            }
            Field(title: "Text", hint: "Markdown. The last line says: \(form.signature).", error: nil) {
                TextField("", text: $form.text, axis: .vertical).lineLimit(6...12).accessibilityLabel("Issue text")
            }
            note
            HStack {
                Spacer()
                if case .opened = form.phase {
                    Button("Close", action: close).buttonStyle(PardnerButton(prominent: true)).keyboardShortcut(.defaultAction).accessibilityLabel("Close the window")
                } else {
                    Button("Create") { form.create() }
                        .buttonStyle(PardnerButton(prominent: true)).disabled(!form.canCreate)
                        .keyboardShortcut(.defaultAction).accessibilityLabel("Create the issue")
                }
            }
        }
        .padding(PardnerMetrics.gap * 2.5)
        .frame(width: 520)
        .background(PardnerColor.bg)
        .foregroundStyle(PardnerColor.text)
        .font(PardnerFont.ui(size: 14, weight: .regular))
        .task(id: form.exchange.answered) { await form.settle() }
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

    public init(panel: GithubPanelModel) { self.panel = panel }

    public var body: some View {
        Group {
            if let form = panel.form { IssueWindow(form: form, close: panel.closeIssue) }
        }
        .padding(.top, 14)
        .background(PardnerColor.bg)
        .modifier(WindowRoot(id: WindowID.issue, isOpen: panel.form != nil, title: "New issue", escape: panel.closeIssue, epoch: { panel.epoch }, close: { panel.closeIssue(ifEpoch: $0) }))
    }
}
