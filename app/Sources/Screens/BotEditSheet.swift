// The form that sets a bot's avatar, display name and description (bot display name design 4, bot avatar design 4): the avatar's row, two fields, the answer
// of the last try and Save. A cleared name goes back to the handle, a cleared description to none, a removed avatar to the bot's icon or initial. The window's
// own controls close it.
import AppKit
import DesignSystem
import SwiftUI
import UniformTypeIdentifiers

public struct BotEditSheet: View {
    @Bindable var model: ChannelsModel
    /// The bot's handle, which the name field shows while it is empty.
    let handle: String?
    /// The mark the bot shows now (`Naming.botIcon`), and the one it would show with no avatar of the owner's (its profile's icon).
    let current: NSImage?
    let withoutAvatar: NSImage?

    public init(model: ChannelsModel, handle: String?, current: NSImage? = nil, withoutAvatar: NSImage? = nil) {
        (self.model, self.handle, self.current, self.withoutAvatar) = (model, handle, current, withoutAvatar)
    }

    /// The mark of the row: the chosen image, else the avatar the bot has (nothing of it once removed), else its icon, else the initial.
    private var mark: NSImage? {
        switch model.avatar {
        case .set: model.avatarImage
        case .remove: withoutAvatar
        case .keep: current
        }
    }

    /// The system's panel, offering the images the platform decodes; the model reads the file.
    private func choose() {
        let asked = model.ticket // the panel is modeless: its answer is for this form alone
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [.image]
        panel.allowsMultipleSelection = false
        panel.canChooseDirectories = false
        panel.begin { response in
            if response == .OK, let url = panel.url { model.importAvatar(from: url, for: asked) }
        }
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: PardnerMetrics.gap * 2) {
            Text("Edit bot").font(PardnerFont.display(size: 20, weight: .bold)).accessibilityAddTraits(.isHeader)
            VStack(alignment: .leading, spacing: 4) {
                Text("Avatar").font(PardnerFont.ui(size: 13, weight: .semibold))
                HStack(spacing: PardnerMetrics.gap * 1.5) {
                    Avatar(name: model.nameText.isEmpty ? (handle ?? "Bot") : model.nameText, isBot: true, icon: mark, size: 48).accessibilityHidden(true)
                    Button("Choose\u{2026}") { choose() }
                        .buttonStyle(PardnerButton(prominent: false)).disabled(model.working).accessibilityLabel("Choose an avatar")
                    if model.hasAvatar {
                        Button("Remove") { model.removeAvatar() }
                            .buttonStyle(PardnerButton(prominent: false)).disabled(model.working).accessibilityLabel("Remove the avatar")
                    }
                }
                if let problem = model.avatarProblem {
                    Text(problem).font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.delText)
                } else {
                    Text("Shown on this Mac only. Leave it empty to show the bot's icon or initial.").font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted)
                }
            }
            Field(title: "Name", hint: "Leave it empty to show the bot's handle.", error: model.botNameProblem) {
                TextField("", text: $model.nameText, prompt: handle.map { Text(verbatim: $0) }).accessibilityLabel("Display name")
            }
            Field(title: "Description", hint: "One line under the name. Leave it empty for none.", error: model.botDescriptionProblem) {
                TextField("", text: $model.descriptionText).accessibilityLabel("Description")
            }
            if let problem = model.problem {
                Text(problem).font(PardnerFont.ui(size: 13, weight: .regular)).foregroundStyle(PardnerColor.delText).fixedSize(horizontal: false, vertical: true)
            }
            HStack {
                Spacer()
                Button("Save") { model.saveBot() }
                    .buttonStyle(PardnerButton(prominent: true)).disabled(!model.canSaveBot)
                    .keyboardShortcut(.defaultAction).accessibilityLabel("Save the bot")
            }
        }
        .onChange(of: model.nameText) { model.edited() }
        .onChange(of: model.descriptionText) { model.edited() }
        .padding(PardnerMetrics.gap * 2.5)
        .frame(width: 420)
        .background(PardnerColor.bg)
        .foregroundStyle(PardnerColor.text)
        .font(PardnerFont.ui(size: 14, weight: .regular))
    }
}
