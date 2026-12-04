// The form that sets a bot's avatar, display name and description (bot display name design 4, bot avatar design 4), chosen and saved as Profile does (issue #304,
// person profile design 8.4): the picture is the button, an image dropped on its row is taken, and there is no Save: each change saves itself. A cleared name goes
// back to the handle, a cleared description to none, a removed avatar to the bot's icon or initial. The window's own controls close it.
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
    @FocusState private var focused: Input?

    private enum Input { case name, description }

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
                .allowsHitTesting(false) // a click on the header is a click on the form's empty area: it unfocuses the field
            picture
            // Return, and a field losing focus, commit the fields; so do the window resigning key or closing (`ChannelsModel`).
            Field(title: "Name", hint: "Leave it empty to show the bot's handle.", error: model.botNameProblem) {
                TextField("", text: $model.nameText, prompt: handle.map { Text(verbatim: $0) })
                    .focused($focused, equals: .name).onSubmit { model.commitBot() }.accessibilityLabel("Display name")
            }
            Field(title: "Description", hint: "One line under the name. Leave it empty for none.", error: model.botDescriptionProblem) {
                TextField("", text: $model.descriptionText)
                    .focused($focused, equals: .description).onSubmit { model.commitBot() }.accessibilityLabel("Description")
            }
            if let problem = model.problem {
                Text(problem).font(PardnerFont.ui(size: 13, weight: .regular)).foregroundStyle(PardnerColor.delText).fixedSize(horizontal: false, vertical: true).allowsHitTesting(false)
            }
        }
        .onChange(of: model.nameText) { model.edited() }
        .onChange(of: model.descriptionText) { model.edited() }
        .onChange(of: focused) { old, _ in if old != nil { model.commitBot() } }
        .padding(PardnerMetrics.gap * 2.5)
        .frame(width: 420)
        // A click on an empty area of the form takes the focus from a field, so the focus-loss commit above runs (as Profile's pane does: on macOS a click outside
        // a field does not). The layer sits behind the content, so the controls take their clicks first; the passive texts take none, so one on them falls through.
        .background { Color.clear.contentShape(Rectangle()).onTapGesture { focused = nil } }
        .background(PardnerColor.bg)
        .foregroundStyle(PardnerColor.text)
        .font(PardnerFont.ui(size: 14, weight: .regular))
    }

    /// The picture at 48 points, which is the button that opens the file panel; Remove picture beside it while there is one. An image dropped on the row is
    /// taken as the panel's file is.
    private var picture: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("Picture").font(PardnerFont.ui(size: 13, weight: .semibold)).allowsHitTesting(false)
            HStack(spacing: PardnerMetrics.gap * 1.5) {
                Button { choose() } label: {
                    Avatar(name: model.nameText.isEmpty ? (handle ?? "Bot") : model.nameText, isBot: true, icon: mark, size: 48)
                }
                .buttonStyle(.clickable).accessibilityLabel("Choose a picture")
                if model.hasAvatar {
                    Button("Remove picture") { model.removeAvatar() }
                        .buttonStyle(PardnerButton(prominent: false)).accessibilityLabel("Remove the picture")
                }
            }
            .dropDestination(for: URL.self) { urls, _ in
                guard let url = urls.first else { return false }
                return model.importAvatar(from: url) != nil
            }
            if let problem = model.avatarProblem {
                Text(problem).font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.delText).allowsHitTesting(false)
            } else {
                Text("Shown on this Mac only. Click it to choose one, or drop an image on it. With none, the bot's icon or initial shows.")
                    .font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted).fixedSize(horizontal: false, vertical: true).allowsHitTesting(false)
            }
        }
    }
}
