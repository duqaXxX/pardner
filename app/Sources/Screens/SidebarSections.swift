// The sidebar's sections (sidebar sections design 7): a section's header with its menu, its name field, the lines that say why the commands are off,
// and the channel's entries for moving. The decisions live in `SectionsModel`; what a line or an alert says and when a field commits are the
// functions of `SectionsMenu` and `SectionNameField`, so that a test can ask them.
import Conversation
import AppKit
import DesignSystem
import SwiftUI

/// What the sidebar's name field is for.
enum SectionEdit: Hashable {
    /// A new section at the top level, with a channel to put in it when the field was opened from the channel's menu. `opening` counts the requests, so that
    /// each field opened has an identity of its own: a New Section… asked while another field is open replaces it, whatever the channel, and the act of the
    /// first field ends without closing the new one.
    case new(channel: Data?, opening: Int = 0)
    case rename(section: String)
}

/// The rules behind the section menus and the sidebar's lines.
@MainActor
enum SectionsMenu {
    /// The alert Remove opens: what it asks, and what the removal does to what the section holds (nested sections design 3).
    static func removalTitle(_ name: String) -> String { "Remove section \u{201C}\(name)\u{201D}?" }
    static let removalMessage = "Its channels go to Channels, and its sections move up one level."

    /// The muted line under the sidebar's header: why the commands are off, or that the device's last change took no part.
    static func line(current: Bool, behind: Bool, notApplied: Bool) -> String? {
        if !current { return behind ? "Your sections from your other devices are still being read." : "Reading your sections…" }
        return notApplied ? "A change to your sections was not applied: another device changed them first." : nil
    }

    /// The field that stays open: a rename of a section that is no longer shown (gone, or folded under an ancestor) closes, so that it does not hide the
    /// sidebar's error line.
    static func kept(_ edit: SectionEdit?, in sections: SectionsModel) -> SectionEdit? {
        guard case .rename(let id)? = edit else { return edit }
        return sections.visible.contains { $0.id == id } ? edit : nil
    }

    /// Whether `field`, the edit a name field was opened for, is still the sidebar's open `edit` and is still shown. A field asks it when it loses the focus:
    /// the sidebar closing it (`kept`) or opening another edit in its place ends the field's right to send or to close, and the answer comes from the state
    /// the sidebar holds, not from the order in which SwiftUI tears the field down and reports its focus.
    static func live(_ field: SectionEdit, edit: SectionEdit?, in sections: SectionsModel) -> Bool {
        edit == field && kept(edit, in: sections) != nil
    }

    /// What the sidebar's edit becomes when `field`, the edit a name field was opened for, is done: closed, unless another edit replaced it meanwhile.
    static func afterDone(_ field: SectionEdit, edit: SectionEdit?) -> SectionEdit? { edit == field ? nil : edit }

    /// A channel's `…` button shows only when a menu is behind it: the channel's own entries or the sections'.
    static func hasRowMenu(channelActions: Bool, sections: Bool) -> Bool { channelActions || sections }

    /// The sessions of a section's channels and of its subsections' that wait for the person (what a folded section hides): the sum of what each row
    /// shows, nil while none does.
    static func waiting(_ group: SectionsModel.Group, in tree: SectionsModel.Tree, model: ReadingModel) -> Int? {
        let count = tree.subtree(group.id).flatMap(\.channels).compactMap { model.channels[$0].flatMap(Sidebar.waitingCount) }.reduce(0, +)
        return count > 0 ? count : nil
    }

    /// A section's name in a menu, one em space deeper for each level, as the sidebar indents it.
    static func indented(_ group: SectionsModel.Group) -> String { String(repeating: "\u{2003}", count: group.depth) + group.name }
}

/// The count of sessions waiting for the person, in a pill of the agent's amber: the `Sessions` entry and the channel rows count the same thing and look the same.
struct WaitingBadge: View {
    let count: Int

    var body: some View {
        Text("\(count)").font(PardnerFont.ui(size: 11, weight: .bold)).foregroundStyle(PardnerColor.agentInk)
            .padding(.horizontal, 5).frame(minWidth: 18, minHeight: 18).background(PardnerColor.agent, in: Capsule())
            .accessibilityLabel("\(count) waiting for you")
    }
}

/// The `…` button of a header, with the same entries as its context menu.
struct EllipsisMenu<Items: View>: View {
    let label: String
    @ViewBuilder let items: Items

    var body: some View {
        Menu { items } label: { Image(systemName: "ellipsis").frame(width: 22, height: 22) }
            .menuStyle(.borderlessButton).menuIndicator(.hidden).clickable().fixedSize().accessibilityLabel(label)
    }
}

/// A section's header: its name, which folds and unfolds the rows on a click, the count of waiting sessions while folded, and the `…` button under the pointer.
/// Remove asks first, in an alert of its own.
struct SectionHeader: View {
    let sections: SectionsModel
    let group: SectionsModel.Group
    let waiting: Int?
    let rename: () -> Void
    @State private var hovered = false
    @State private var removing = false

    var body: some View {
        let folded = sections.isFolded(group.id)
        HStack(spacing: 4) {
            Button { sections.toggleFold(group.id) } label: {
                HStack(spacing: 4) {
                    Image(systemName: folded ? "chevron.right" : "chevron.down").font(.system(size: 8, weight: .bold)).frame(width: 10)
                    Text(verbatim: group.name.uppercased()).font(PardnerFont.ui(size: 11, weight: .semibold)).lineLimit(1)
                    Spacer(minLength: 0)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.clickable).accessibilityLabel(Text(verbatim: "\(folded ? "Unfold" : "Fold") \(group.name)"))
            EllipsisMenu(label: "Section actions") { SectionActions(sections: sections, rename: rename) { removing = true } }
                .opacity(hovered ? 1 : 0).allowsHitTesting(hovered)
            if folded, let waiting { WaitingBadge(count: waiting) }
        }
        .foregroundStyle(PardnerColor.sideMuted)
        .padding(.horizontal, PardnerMetrics.gap).padding(.bottom, 4)
        .onHover { hovered = $0 }
        .contextMenu { SectionActions(sections: sections, rename: rename) { removing = true } }
        // As Delete Channel's alert (`DeletionAlerts`): Cancel and the destructive word, and only the word sends the act.
        .alert(Text(verbatim: SectionsMenu.removalTitle(group.name)), isPresented: $removing) {
            Button("Cancel", role: .cancel) {}
            Button("Remove", role: .destructive) { sections.remove(section: group.id) }
        } message: {
            Text(verbatim: SectionsMenu.removalMessage)
        }
    }
}

/// A section's menu: Rename… and Remove, both off while the device is not current (an act in flight does not turn them off: the act waits its turn). Creating and moving go through the `Channels` header's `+` and the drag.
struct SectionActions: View {
    let sections: SectionsModel
    let rename: () -> Void
    /// Asks the person first: the act is the alert's.
    let remove: () -> Void

    var body: some View {
        Button("Rename…", action: rename).disabled(!sections.current)
        Button("Remove", action: remove).disabled(!sections.current)
    }
}

/// The entries a channel's menu gains: Move to Section (each section, indented as in the sidebar, "Channels", New Section…) and, inside a section, Move Up and Move Down.
struct ChannelSectionActions: View {
    let sections: SectionsModel
    let tree: SectionsModel.Tree
    let channel: Data
    let newSection: () -> Void

    var body: some View {
        let home = tree.sections.first { $0.channels.contains(channel) }?.id
        Menu("Move to Section") {
            ForEach(tree.sections) { group in
                Button { sections.move(channel: channel, into: group.id) } label: { Text(verbatim: SectionsMenu.indented(group)) }.disabled(group.id == home)
            }
            Button("Channels") { sections.move(channel: channel, into: nil) }.disabled(home == nil)
            Divider()
            Button("New Section…", action: newSection)
        }
        .disabled(!sections.current)
        if sections.canMove(channel: channel, .up) { Button("Move Up") { sections.move(channel: channel, .up) }.disabled(!sections.current) }
        if sections.canMove(channel: channel, .down) { Button("Move Down") { sections.move(channel: channel, .down) }.disabled(!sections.current) }
    }
}

/// The name field of New Section… and Rename…: Return sends, and so does a press anywhere else in the window (on a row, on the conversation, on a menu's button) when
/// the name is not empty and is not the one it started with (an empty or unchanged one closes the field with no act); Esc sends nothing and closes. The act
/// joins the sections' queue, so it waits its turn behind the ones made before it. The field stays open until the act is made, and when the model refused the
/// name it stays open with the sentence under it. A press outside the field ends the editing (`ClickOutsideMonitor`) after committing it there and then, before
/// the press reaches the control it landed on.
struct SectionNameField: View {
    let sections: SectionsModel
    let edit: SectionEdit
    /// The name the field opened with: a Rename's current name, empty for a new section.
    let start: String
    /// Whether `edit` is still the sidebar's open edit, asked when the focus is lost (see `SectionsMenu.live`).
    let live: () -> Bool
    let done: () -> Void
    @State private var text: String
    @State private var sent = false
    /// The sentence of the model's refusal of this field's own act.
    @State private var refusal: String?
    /// Esc was pressed: the focus the closing field loses is no commit.
    @State private var cancelled = false
    @FocusState private var focused: Bool

    /// What the field does when it loses the focus.
    enum Loss: Equatable { case send, close, none }

    /// The field's answer to a lost focus, and to a press outside it. A field that is no longer the sidebar's live edit does nothing, not even close, for its
    /// `done` would close the edit that replaced it. Nothing after Esc or after the name was sent (the act is queued or in flight, or the field is closing), so
    /// that one name is never sent twice; an empty, blank or unchanged name closes the field with no act (a kind 17 for the same name is a write for nothing); a name
    /// is sent only while `send()` would take it.
    static func loss(text: String, start: String, sent: Bool, cancelled: Bool, current: Bool, live: Bool) -> Loss {
        if !live || cancelled || sent { return .none }
        let name = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if name.isEmpty || name == start.trimmingCharacters(in: .whitespacesAndNewlines) { return .close }
        return current ? .send : .none
    }

    /// Whether a press lands outside the field: in the field's own window and outside the part of the field that shows, both in that window's coordinates.
    /// A press in another window is no business of the field.
    static func pressIsOutside(at point: CGPoint, field: CGRect, sameWindow: Bool) -> Bool { sameWindow && !field.contains(point) }

    /// The part of the field that shows, in the field's own coordinates: its bounds clipped by what is visible. Inside SwiftUI's host views `visibleRect` is the
    /// nearest clipping ancestor's rect in the view's coordinates, larger than the view itself (a whole sidebar viewport), so it never stands for the field alone.
    /// Nil when nothing of the field shows: every press is then outside.
    static func shown(bounds: CGRect, visible: CGRect) -> CGRect? {
        let rect = bounds.intersection(visible)
        return rect.isNull || rect.isEmpty ? nil : rect
    }

    init(sections: SectionsModel, edit: SectionEdit, current: String = "", live: @escaping () -> Bool, done: @escaping () -> Void) {
        (self.sections, self.edit, self.start, self.live, self.done) = (sections, edit, current, live, done)
        _text = State(initialValue: current)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            TextField("Section name", text: $text)
                .textFieldStyle(.plain).focused($focused).onSubmit(send)
                .onExitCommand {
                    cancelled = true
                    done()
                }
                .padding(.horizontal, PardnerMetrics.gap).frame(height: 28)
                .background(PardnerColor.sideSurface, in: RoundedRectangle(cornerRadius: PardnerMetrics.controlRadius))
                .overlay(RoundedRectangle(cornerRadius: PardnerMetrics.controlRadius).stroke(PardnerColor.sideLine))
                .background(ClickOutsideMonitor(active: focused, commit: lost))
                .accessibilityLabel("Section name").disabled(!sections.current)
            if let refusal {
                Text(refusal).font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.sideDelText).frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .onAppear {
            sections.clearProblem()
            focused = true
        }
        // The press outside has committed already (`lost` through the monitor, which sets `sent`): the focus it takes away commits nothing twice.
        .onChange(of: focused) { was, now in
            guard was, !now else { return }
            lost()
        }
    }

    /// The same decision whether the focus is lost or a press outside the field is about to take it.
    private func lost() {
        switch Self.loss(text: text, start: start, sent: sent, cancelled: cancelled, current: sections.current, live: live()) {
        case .send: send()
        case .close: done()
        case .none: break
        }
    }

    private func send() {
        guard sections.current, !sent else { return }
        sent = true
        refusal = nil
        switch edit {
        case .new(let channel, _): sections.newSection(name: text, channel: channel, then: ended)
        case .rename(let section): sections.rename(section: section, to: text, then: ended)
        }
    }

    /// What the field does at the end of its own act.
    enum Reaction: Equatable { case close, stay(String?), sidebar(String), none }

    /// Made: the field closes, unless Esc closed it already. Not made: the field stays open with its text, and the sentence under it; a field the sidebar closed or
    /// replaced, or Esc cancelled, has no place for it, so the sentence goes to the sidebar's line, and not to the field that replaced it.
    static func reaction(to end: SectionsModel.End, live: Bool, cancelled: Bool) -> Reaction {
        switch end {
        case .made: return cancelled ? .none : .close
        case .notMade(let sentence):
            if live && !cancelled { return .stay(sentence) }
            return sentence.map(Reaction.sidebar) ?? .none
        }
    }

    private func ended(_ end: SectionsModel.End) {
        switch Self.reaction(to: end, live: live(), cancelled: cancelled) {
        case .close: done()
        case .stay(let sentence):
            sent = false
            refusal = sentence
        case .sidebar(let sentence): sections.show(sentence)
        case .none: break
        }
    }
}

/// Ends the text editing of its window when a left or right press lands outside this view's visible frame, while `active`. A click on a view that takes no
/// first responder (a SwiftUI button, the conversation) does not end the field's editing by itself, so the focus the name field commits on would never be lost.
/// The events are returned and still do what they do. Rendering-only: the decision is `SectionNameField.pressIsOutside`. `commit` runs in the press, before the
/// event goes on: the act is queued before a menu's item or a button can replace the edit.
struct ClickOutsideMonitor: NSViewRepresentable {
    let active: Bool
    let commit: () -> Void

    func makeNSView(context: Context) -> ClickOutsideView { ClickOutsideView() }
    func updateNSView(_ view: ClickOutsideView, context: Context) {
        view.commit = commit
        view.active = active
    }
    static func dismantleNSView(_ view: ClickOutsideView, coordinator: ()) { view.active = false }
}

final class ClickOutsideView: NSView {
    // Read by `deinit` too, which runs off the actor once nothing else holds the view.
    nonisolated(unsafe) private var monitor: Any?

    var commit: () -> Void = {}

    /// The monitor stands only while this is true, and is removed when the view goes away (`dismantleNSView`, `deinit`).
    var active = false {
        didSet {
            guard active != oldValue else { return }
            if active { install() } else { remove() }
        }
    }

    deinit {
        if let monitor { NSEvent.removeMonitor(monitor) }
    }

    /// A background only: it takes no click from the field above it.
    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    /// Apple, `NSEvent.addLocalMonitorForEvents(matching:handler:)` (developer.apple.com, read 2026-12-04): the handler "is passed the event to monitor. You can
    /// return the event unmodified, create and return a new NSEvent object, or return nil to stop the dispatching of the event", and "You must call
    /// `removeMonitor(_:)` to stop the monitor". It "will not be called for events that are consumed by nested event-tracking loops such as control tracking,
    /// menu tracking, or window dragging": those loops take the release of a press (a commit on the release never ran in the hand test of 704c5d7f),
    /// so the edit ends on the press, which the monitor does see (the same events the commit of 93301500 took). A right press ends it too, so that a context menu opened elsewhere acts as a left click does (ctrl-click is a left press already).
    private func install() {
        monitor = NSEvent.addLocalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown]) { [weak self] event in
            MainActor.assumeIsolated { self?.handle(event) }
            return event
        }
    }

    private func remove() {
        if let monitor { NSEvent.removeMonitor(monitor) }
        monitor = nil
    }

    private func handle(_ event: NSEvent) {
        guard let window else { return }
        // The visible part of the field: a part scrolled out of view takes no click as its own (`SectionNameField.shown`).
        let field = SectionNameField.shown(bounds: bounds, visible: visibleRect).map { convert($0, to: nil) } ?? .null
        if SectionNameField.pressIsOutside(at: event.locationInWindow, field: field, sameWindow: event.window === window) {
            commit()
            window.makeFirstResponder(nil)
        }
    }
}
