// The Delete entries of the menus and the alert that asks first (deletion design 3.8). The words are `DeletionModel.Ask`'s.
import Conversation
import SwiftUI

extension EnvironmentValues {
    /// What the menus ask of; nil where the window has no pairing.
    @Entry var deletions: DeletionModel?
    /// Every device the person's log names, apps and bots, removed ones included: the ones whose messages the person deletes.
    @Entry var personDevices: Set<Data> = []
}

/// An item a message's menu holds beside its copies: the title and what it does. The menu of a text view is AppKit's, so the item reaches it through the row.
struct MenuEntry {
    let title: String
    let run: () -> Void
}

/// The alert of every deletion: Cancel and Delete, Escape cancels, and nothing else asks again. A deletion the controller did not take is told in a second alert, in the words of its `Failure`.
struct DeletionAlerts: ViewModifier {
    let deletions: DeletionModel?

    func body(content: Content) -> some View {
        content
            .alert(deletions?.ask?.title ?? "", isPresented: Binding(get: { deletions?.ask != nil }, set: { if !$0 { deletions?.cancel() } }), presenting: deletions?.ask) { ask in
                Button("Cancel", role: .cancel) {}
                Button("Delete", role: .destructive) { deletions?.confirm(ask) }
            } message: { ask in
                Text(verbatim: ask.text)
            }
            .alert(deletions?.failure?.title ?? "", isPresented: Binding(get: { deletions?.failure != nil }, set: { if !$0 { deletions?.acknowledge() } }), presenting: deletions?.failure) { _ in
                Button("OK") {}
            } message: { failure in
                Text(verbatim: failure.text)
            }
    }
}

extension View {
    /// A message row's menu over its whole row (#214): the row takes the width it is offered and its whole rectangle takes the click, where SwiftUI would hit-test only what
    /// the row draws, so a right click to the right of a short line opens nothing. A text view in the row keeps its own menu where it is drawn.
    func rowMenu<Items: View>(@ViewBuilder _ items: () -> Items) -> some View {
        frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle()).contextMenu(menuItems: items)
    }

    /// The menu of a piece of the bot's reply to `prompt` that has no menu of its own (a line, a request): `Delete…`, for the exchange (D8).
    func exchangeMenu(of prompt: MessageRef?, in thread: MessageThread, model: ReadingModel) -> some View {
        modifier(ExchangeMenu(prompt: prompt, thread: thread, model: model))
    }
}

private struct ExchangeMenu: ViewModifier {
    let prompt: MessageRef?
    let thread: MessageThread
    let model: ReadingModel
    @Environment(\.deletions) private var deletions
    @Environment(\.personDevices) private var personDevices

    func body(content: Content) -> some View {
        content.rowMenu {
            if let entry = deletions?.menuEntry(replyTo: prompt, in: thread, of: model, devices: personDevices) { Button(entry.title, action: entry.run) }
        }
    }
}
