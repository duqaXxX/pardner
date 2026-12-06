// The New issue window's template views (issue templates design, sections 3 and 5): the chooser of the repository's templates, and the controls of an issue form. The rules
// they apply (which row can be chosen, what a form's answers are) are in `IssueForm` and `IssueFormAnswers`.
import DesignSystem
import SwiftUI

/// The owner-visible words of the templates.
enum IssueTemplateWords {
    static let choose = "Choose a template"
    static let blank = "Blank issue"
    static let maintainersOnly = "Maintainers only"
    static let locked = "This template needs a field that cannot be filled here."
    static let openOnGithub = "Open on GitHub"
    static let required = "Required"
    static let none = "None"
}

/// A scroll view as tall as its content up to `cap`, so that a window sized by its content stops growing there.
private struct CappedScroll<Content: View>: View {
    let cap: CGFloat
    @ViewBuilder let content: Content
    @State private var height: CGFloat = 0

    var body: some View {
        AppScrollView { content.onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 } }.frame(height: min(height, cap))
    }
}

/// The templates, the blank issue and the contact links, as GitHub's New issue page lists them.
struct IssueChooser: View {
    @Bindable var form: IssueForm

    var body: some View {
        if let list = form.templates.value {
            VStack(alignment: .leading, spacing: PardnerMetrics.gap) {
                Text(IssueTemplateWords.choose).font(PardnerFont.ui(size: 13, weight: .semibold))
                CappedScroll(cap: 360) {
                    VStack(spacing: PardnerMetrics.gap) {
                        ForEach(list.templates) { template in
                            if template.locked == nil { choice(template.name, template.description) { form.choose(template) } } else { locked(template, repository: list.repository) }
                        }
                        if list.blank.allowed {
                            choice(IssueTemplateWords.blank, list.blank.maintainersOnly ? IssueTemplateWords.maintainersOnly : "") { form.chooseBlank() }
                        }
                        ForEach(Array(list.contacts.enumerated()), id: \.offset) { _, contact in
                            if let address = GithubList.address(contact.url) { contactRow(contact, address) }
                        }
                    }
                }
            }
        }
    }

    private func texts(_ name: String, _ about: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(verbatim: name).font(PardnerFont.ui(size: 14, weight: .semibold))
            if !about.isEmpty { Text(verbatim: about).font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted).fixedSize(horizontal: false, vertical: true) }
        }
        .frame(maxWidth: .infinity, alignment: .leading).padding(PardnerMetrics.gap * 1.5).contentShape(Rectangle())
    }

    private func choice(_ name: String, _ about: String, action: @escaping () -> Void) -> some View {
        Button(action: action) { texts(name, about).card() }.buttonStyle(.clickable).accessibilityLabel(name)
    }

    /// A template with a field this window cannot fill: GitHub's page for it, when the repository is known.
    private func locked(_ template: IssueTemplate, repository: String?) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            texts(template.name, template.description)
            Text(IssueTemplateWords.locked).font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted).padding(.horizontal, PardnerMetrics.gap * 1.5)
            if let address = template.githubAddress(repository: repository) {
                Link(IssueTemplateWords.openOnGithub, destination: address).foregroundStyle(PardnerColor.brandText).clickable().padding(.horizontal, PardnerMetrics.gap * 1.5)
            }
        }
        .padding(.bottom, PardnerMetrics.gap).card()
    }

    private func contactRow(_ contact: IssueTemplates.Contact, _ address: URL) -> some View {
        Link(destination: address) { texts(contact.name, contact.about).card() }.clickable().accessibilityLabel(contact.name)
    }
}

/// The controls of an issue form, in the template's order: an input as a one-line field, a textarea as a multi-line one, a dropdown as a menu (a list of toggles when it takes
/// several), checkboxes as toggles, and a note as text. `render` has no meaning on screen.
struct IssueFields: View {
    @Bindable var form: IssueForm
    let template: IssueTemplate

    var body: some View {
        CappedScroll(cap: 360) {
            VStack(alignment: .leading, spacing: IssueWindow.row) {
                ForEach(template.fields ?? []) { field in
                    if field.kind == .markdown {
                        // A template's note often ends with blank lines, which would stand as a gap of their own under it; a note of blank lines alone draws nothing.
                        let note = (field.value ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                        if !note.isEmpty {
                            Text(verbatim: note).font(PardnerFont.ui(size: 13, weight: .regular)).foregroundStyle(PardnerColor.muted).fixedSize(horizontal: false, vertical: true)
                        }
                    } else {
                        labelled(field) { control(field) }
                    }
                }
            }
            .padding(.trailing, PardnerMetrics.gap)
        }
    }

    private func labelled(_ field: IssueField, @ViewBuilder _ content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: IssueWindow.label) {
            HStack(spacing: 6) {
                Text(verbatim: field.label).font(PardnerFont.ui(size: 13, weight: .semibold))
                if field.required { Text(IssueTemplateWords.required).font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted) }
            }
            .allowsHitTesting(false)
            content()
            if !field.description.isEmpty {
                Text(verbatim: field.description).font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted).fixedSize(horizontal: false, vertical: true).allowsHitTesting(false)
            }
        }
    }

    private func text(_ field: IssueField) -> Binding<String> { Binding(get: { form.answers.text(field) }, set: { form.answers.set($0, for: field) }) }
    private func choice(_ field: IssueField) -> Binding<Int?> { Binding(get: { form.answers.choice(field) }, set: { form.answers.choose($0, for: field) }) }
    private func tick(_ field: IssueField, _ option: Int) -> Binding<Bool> { Binding(get: { form.answers.isTicked(field, at: option) }, set: { form.answers.set($0, for: field, at: option) }) }

    @ViewBuilder private func control(_ field: IssueField) -> some View {
        switch field.kind {
        case .input:
            TextField(field.placeholder ?? "", text: text(field)).textFieldStyle(.plain).boxed().accessibilityLabel(field.label)
        case .textarea:
            TextField(field.placeholder ?? "", text: text(field), axis: .vertical).lineLimit(4...10).textFieldStyle(.plain).boxed().accessibilityLabel(field.label)
        case .dropdown where field.multiple:
            VStack(alignment: .leading, spacing: 4) {
                ForEach(Array(field.options.enumerated()), id: \.offset) { at, option in
                    Toggle(isOn: tick(field, at)) { Text(verbatim: option) }.toggleStyle(.checkbox).clickable()
                }
            }
            .accessibilityElement(children: .contain).accessibilityLabel(field.label)
        case .dropdown:
            // Rows are tagged by place: a tag by value would be one for the row of none and an option written "".
            Picker(field.label, selection: choice(field)) {
                Text(IssueTemplateWords.none).tag(Int?.none)
                ForEach(Array(field.options.enumerated()), id: \.offset) { at, option in Text(verbatim: option).tag(Int?.some(at)) }
            }
            .pickerStyle(.menu).labelsHidden().clickable().fixedSize()
        case .checkboxes:
            VStack(alignment: .leading, spacing: 4) {
                ForEach(Array(field.boxes.enumerated()), id: \.offset) { at, box in
                    Toggle(isOn: tick(field, at)) {
                        HStack(spacing: 6) {
                            Text(verbatim: box.label)
                            if box.required { Text(IssueTemplateWords.required).font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted) }
                        }
                    }
                    .toggleStyle(.checkbox).clickable()
                }
            }
            .accessibilityElement(children: .contain).accessibilityLabel(field.label)
        case .markdown: EmptyView()
        }
    }
}

private extension View {
    /// The frame of a text field, as `Field` draws it.
    func boxed() -> some View {
        padding(.horizontal, PardnerMetrics.gap * 1.25).padding(.vertical, 7)
            .background(PardnerColor.surface, in: RoundedRectangle(cornerRadius: PardnerMetrics.controlRadius))
            .overlay(RoundedRectangle(cornerRadius: PardnerMetrics.controlRadius).stroke(PardnerColor.line))
    }
}
