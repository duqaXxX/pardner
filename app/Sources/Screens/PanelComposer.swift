// What the Files and GitHub panels share at their foot (files and GitHub panels design, D3): the composer with the picker of where the message goes, and the line of words
// in place of an empty body. The ticked items are the composer's chips (section 7).
import Conversation
import DesignSystem
import SwiftUI

/// What the panel's composer is addressed from: it is addressed again when any of these changes.
private struct Addressing: Equatable {
    let bot: Data
    let folder: String?
    let label: Data?
    let thread: String?
}

/// A line of muted words, centred, in the place of a body that has nothing to draw.
struct PanelNote: View {
    let text: String

    var body: some View {
        Text(verbatim: text).font(PardnerFont.ui(size: 13, weight: .regular)).foregroundStyle(PardnerColor.muted).multilineTextAlignment(.center).padding(20)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

/// The button of a menu whose label is a chip of the app's own: the label alone, with no plate of the system's round it (`.buttonStyle(.clickable)` on a menu draws the plate).
private struct ChipMenuStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View { configuration.label.opacity(configuration.isPressed ? 0.8 : 1) }
}

/// What the panel's composer sent and the relay has not taken yet or refused, then "Send to", the picker, and the composer: the ticked items are its chips.
/// The main composers draw none of these (the panel's own messages are claimed by its composer), so a message that fails is shown here or nowhere.
struct PanelComposer: View {
    let composer: ComposerModel
    let composers: Composers?
    let targets: [FilesPanel.Target]
    let bot: Data
    /// What the ticks are of (the Files panel's folder, the GitHub panel's repository): the composer drops the ticks of another.
    let folder: String?
    @Binding var target: String?
    var icons: [Data: NSImage] = [:]
    /// The person's picture, the mark of a message on its way (`Naming.personIcon`).
    var personIcon: NSImage?

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if !composer.rows().isEmpty { VStack(alignment: .leading, spacing: 10) { PendingRows(model: composer, mark: .thread, icon: personIcon) }.padding(.horizontal, 20) }
            HStack(spacing: 6) {
                Text("Send to").font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted)
                // The system's pop-up button paints its arrows in the accent blue while the window is active: a menu whose label is the app's own chip (the prototype's) does not.
                Menu {
                    // An inline picker, so that the system draws the checkmark and the choice is set only when it changes.
                    Picker("Send to", selection: pick) {
                        ForEach([nil] + targets.map { Optional($0.key) }, id: \.self) { key in Text(verbatim: title(of: key)).tag(key) }
                    }
                    .pickerStyle(.inline).labelsHidden()
                } label: {
                    HStack(spacing: 4) {
                        Text(verbatim: title(of: pick.wrappedValue)).font(PardnerFont.ui(size: 12, weight: .semibold)).foregroundStyle(PardnerColor.text).lineLimit(1)
                        Image(systemName: "chevron.down").font(.system(size: 9, weight: .semibold)).foregroundStyle(PardnerColor.muted)
                    }
                    .padding(.horizontal, 8).frame(height: 24).background(PardnerColor.raised, in: RoundedRectangle(cornerRadius: PardnerMetrics.controlRadius))
                }
                .menuStyle(.button).buttonStyle(ChipMenuStyle()).menuIndicator(.hidden).clickable().fixedSize().accessibilityLabel("Send to").accessibilityValue(title(of: pick.wrappedValue))
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 20)
            ComposerView(model: composer, icons: icons)
        }
        .padding(.top, 8)
        // Whenever the label is gone (a send takes it, Backspace removes it), or is another bot's, or the panel is about another bot or folder, the composer is
        // addressed to the panel's bot again: the panel never sends text to the channel's people, and its ticks stay with the bot and folder they came from.
        .onChange(of: Addressing(bot: bot, folder: folder, label: composer.label, thread: composer.thread), initial: true) { composer.address(to: bot, folder: folder) }
    }

    private func title(of key: String?) -> String { targets.first { $0.key == key }?.title ?? "New thread" }

    /// The picker's choice: the ticked items go with the owner to the composer of the thread chosen.
    private var pick: Binding<String?> {
        Binding(get: { FilesPanel.target(target, in: targets) }, set: { key in
            if let composers { composer.hand(over: composers.composer(channel: composer.channel, thread: key, panel: true)) }
            target = key
        })
    }
}
