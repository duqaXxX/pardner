// The form that sets a bot's display name and description (bot display name design 4): two fields, the answer of the last try and Save. A
// cleared name goes back to the handle, a cleared description to none. The window's own controls close it.
import DesignSystem
import SwiftUI

public struct BotEditSheet: View {
    @Bindable var model: ChannelsModel
    /// The bot's handle, which the name field shows while it is empty.
    let handle: String?

    public init(model: ChannelsModel, handle: String?) { (self.model, self.handle) = (model, handle) }

    public var body: some View {
        VStack(alignment: .leading, spacing: PardnerMetrics.gap * 2) {
            Text("Edit bot").font(PardnerFont.display(size: 20, weight: .bold)).accessibilityAddTraits(.isHeader)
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
