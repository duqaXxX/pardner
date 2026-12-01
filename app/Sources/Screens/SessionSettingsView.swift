// The composer's session settings (session settings design 3.7): the sparkles button, which opens a popover with the model, the effort and the
// mode, and the three pickers that the setup window draws too. What a choice does is its caller's: the composer's `choose` for the popover, the
// setup model's for the window.
import Conversation
import DesignSystem
import SwiftUI

/// The sparkles button of the thread's composer.
struct SessionSettingsButton: View {
    let model: ComposerModel
    @State private var open = false

    var body: some View {
        ComposerTool(symbol: "sparkles", label: "Session settings", off: model.settingsOff) { open = true }
            .popover(isPresented: $open) { SessionSettingsPopover(model: model) }
    }
}

/// The popover: the values the thread uses, with 14 points between the rows and 16 around them.
struct SessionSettingsPopover: View {
    let model: ComposerModel

    var body: some View {
        VStack(alignment: .leading, spacing: PardnerMetrics.gap + 2) {
            Text("This thread uses").font(PardnerFont.ui(size: 13, weight: .semibold))
            SessionPickers(options: model.settingsOptions, choice: model.settingsShown, valuesOff: model.valuesOff, enabled: model.settingsOff == nil, rowSpacing: 14,
                           model: { model.choose(model: $0) }, effort: { model.choose(effort: $0) }, mode: { model.choose(mode: $0) })
            Rectangle().fill(PardnerColor.line).frame(height: 1)
            Text("Applies to this thread only").font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted)
        }
        .padding(16).frame(width: 300)
    }
}

/// Model, Effort and Mode as pickers; each change goes to the closure and the picker keeps showing `choice` until the values change. A nil `choice` is a
/// thread that has reported nothing: no value is selected, and `valuesOff` says why Model and Effort are off while Mode still works.
struct SessionPickers: View {
    let options: SessionOptions
    let choice: SessionChoice?
    let valuesOff: String?
    /// Why every picker is off, as help on each, when `enabled` is false for a reason the person can act on.
    var allOff: String?
    let enabled: Bool
    /// The space between the three rows, and the width of the names before the controls.
    var rowSpacing = PardnerMetrics.gap
    var labelWidth: CGFloat = 52
    /// The setup window's form: Model and Effort a fixed width and Mode sized to its three buttons; the popover's controls fill their row.
    var compact = false
    let model: (String) -> Void
    let effort: (String) -> Void
    let mode: (SessionMode) -> Void

    var body: some View {
        let efforts = choice.flatMap { options.efforts(for: $0.model, including: $0.effort) }
        let valuesOn = enabled && valuesOff == nil
        VStack(alignment: .leading, spacing: rowSpacing) {
            row("Model") {
                Picker("Model", selection: Binding(get: { choice?.model }, set: { if let value = $0 { model(value) } })) {
                    ForEach(choice.map { options.models(including: $0.model) } ?? []) { Text(verbatim: CodeMarks.shownInProse($0.name)).tag(Optional($0.value)) }
                }
                .labelsHidden().clickable(valuesOn).disabled(!valuesOn).help(valuesOff ?? allOff ?? "").frame(width: compact ? Self.menuWidth : nil, alignment: .leading)
            }
            row("Effort") {
                Picker("Effort", selection: Binding(get: { choice?.effort }, set: { if let value = $0 { effort(value) } })) {
                    if let efforts {
                        ForEach(efforts) { Text(verbatim: $0.name == "Default" ? "Default" : CodeMarks.shownInProse($0.name)).tag(Optional($0.value)) }
                    } else if let choice {
                        Text("Not for this model").tag(Optional(choice.effort))
                    }
                }
                .labelsHidden().clickable(valuesOn && efforts != nil).disabled(!valuesOn || efforts == nil).help(valuesOff ?? allOff ?? "").frame(width: compact ? Self.menuWidth : nil, alignment: .leading)
            }
            row("Mode") {
                Picker("Mode", selection: Binding(get: { choice?.mode }, set: { if let value = $0 { mode(value) } })) {
                    ForEach(SessionMode.allCases, id: \.self) { Text($0.title).tag(Optional($0)) }
                }
                .pickerStyle(.segmented).labelsHidden().clickable(enabled).disabled(!enabled).help(allOff ?? "").fixedSize(horizontal: compact, vertical: false)
            }
        }
    }

    private static let menuWidth: CGFloat = 240

    private func row(_ title: String, @ViewBuilder _ control: () -> some View) -> some View {
        HStack {
            Text(title).font(PardnerFont.ui(size: 13, weight: .semibold)).foregroundStyle(PardnerColor.muted).frame(width: labelWidth, alignment: .leading)
            control()
            if compact { Spacer(minLength: 0) }
        }
    }
}
