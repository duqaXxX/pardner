// The composer's window (expanded composer design, 3): a long text is written in a window of its own, opened from the composer. It is the same
// `ComposerView` on the same `ComposerModel`, so the draft, the files and every tool are the small composer's; while it is open the small composer
// shows a line that points at it. A real window closed by its controls, never a sheet (app windows design).
import AppKit
import Conversation
import DesignSystem
import SwiftUI

/// Which composer a window is for, by value (`WindowGroup(for:)` shows one window for each value): the channel's, a thread's, or the panels' own for that place.
public struct ComposerPlace: Codable, Hashable, Sendable {
    let channel: Data
    let thread: String?
    let panel: Bool
}

/// The window's content: the place's composer filling the window, with no expand button. `close` is what a send runs, which is the window's own dismissal.
struct ComposerWindowContent: View {
    let model: ComposerModel
    var icons: [Data: NSImage] = [:]
    let close: () -> Void

    var body: some View {
        ComposerView(model: model, icons: icons, inWindow: true)
            .padding(.top, PardnerMetrics.margin)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(PardnerColor.bg)
            .navigationTitle(model.windowTitle)
            .windowMinimizeBehavior(.disabled)
            // The window owns the draft while it is on screen; the small composer's line follows it (as the file window gives its session back, `FileWindow`), and its field takes the keyboard.
            .onAppear { model.inWindow = true; model.requestFocus() }
            .onDisappear { model.inWindow = false }
            // Only a message the composer queued ends the window: a pick in the bot list, a refusal with its notice and the bot setup window leave it open.
            .onChange(of: model.sentCount) { close() }
    }
}

public struct ComposerWindow: View {
    let place: ComposerPlace?
    let conversation: ConversationModel
    let composers: Composers
    @Environment(\.dismiss) private var dismiss

    /// The window of `place` over the composers; nil closes itself.
    public init(place: ComposerPlace?, conversation: ConversationModel, composers: Composers) { (self.place, self.conversation, self.composers) = (place, conversation, composers) }

    public var body: some View {
        if let place {
            ComposerWindowContent(model: composers.composer(channel: place.channel, thread: place.thread, panel: place.panel), icons: Naming.botIcons(conversation.reading)) { dismiss() }
        } else {
            // A restored or stray window is not left empty (as `ReplyWindow`).
            Color.clear.onAppear { dismiss() }
        }
    }
}
