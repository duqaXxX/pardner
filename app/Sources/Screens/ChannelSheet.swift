// The form that makes a channel (New channel): the channel's name, which is required, and the answer of the last try (bot setup design 3.2). A bot
// is set up in the channel when it is first mentioned there. Colours, radii and the gap are the design system's tokens.
import DesignSystem
import SwiftUI

public struct ChannelSheet: View {
    @Bindable var model: ChannelsModel
    /// The names the person's channels show, for the warning that two share one.
    let channelNames: [Data: String]

    public init(model: ChannelsModel, channelNames: [Data: String] = [:]) { (self.model, self.channelNames) = (model, channelNames) }

    public var body: some View {
        VStack(alignment: .leading, spacing: PardnerMetrics.gap * 2) {
            Text("New channel").font(PardnerFont.display(size: 20, weight: .bold)).accessibilityAddTraits(.isHeader)
            Field(title: "Channel name", hint: "Lowercase letters, digits, - and _. Bots join when you first mention them in the channel.", error: nil) {
                TextField("", text: $model.nameText).accessibilityLabel("Channel name")
            }
            .onChange(of: model.nameText) { model.channelNameEdited() }
            NameLines(note: model.nameNote, warning: model.duplicateWarning(channels: channelNames))
            if let problem = model.problem {
                Text(problem).font(PardnerFont.ui(size: 13, weight: .regular)).foregroundStyle(PardnerColor.delText).fixedSize(horizontal: false, vertical: true)
            }
            HStack {
                Spacer()
                Button("Create") { model.submit() }
                    .buttonStyle(PardnerButton(prominent: true)).disabled(!model.canSubmit)
                    .keyboardShortcut(.defaultAction).accessibilityLabel("Create the channel")
            }
        }
        .padding(PardnerMetrics.gap * 2.5)
        .frame(width: 480)
        .background(PardnerColor.bg)
        .foregroundStyle(PardnerColor.text)
        .font(PardnerFont.ui(size: 14, weight: .regular))
    }
}
