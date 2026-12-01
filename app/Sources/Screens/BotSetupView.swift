// The bot setup window (bot setup design 3.4): the folder the bot works in, what its new threads start with, and the button that sets it up. It draws what
// `BotSetupModel` holds and decides nothing. Colours, radii and the gap are the design system's tokens.
import DesignSystem
import SwiftUI

public struct BotSetupView: View {
    @Bindable var model: BotSetupModel
    /// The bot's mark from its profile; its initial while it has none.
    let icon: NSImage?
    @FocusState private var typing: Bool

    public init(model: BotSetupModel, icon: NSImage? = nil) { (self.model, self.icon) = (model, icon) }

    public var body: some View {
        VStack(alignment: .leading, spacing: 22) {
            heading
            folderBlock
            startBlock
            footer
        }
        .padding(PardnerMetrics.gap * 3.5)
        .frame(width: 600)
        .background(PardnerColor.bg)
        .foregroundStyle(PardnerColor.text)
        .font(PardnerFont.ui(size: 14, weight: .regular))
        .onAppear { typing = true }
        .onChange(of: model.canAskDefaults) { _, can in if can { model.askDefaults() } }
    }

    private var editing: Bool { model.progress == .editing }

    private var heading: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 10) {
                Avatar(name: model.markName, isBot: true, icon: icon, size: 24).accessibilityHidden(true)
                Text(verbatim: model.title).font(PardnerFont.display(size: 22, weight: .bold)).accessibilityAddTraits(.isHeader)
            }
            if let subtitle = model.subtitle {
                Text(subtitle).font(PardnerFont.ui(size: 13, weight: .regular)).foregroundStyle(PardnerColor.muted).fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private var folderBlock: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline) {
                Text("Folder").font(PardnerFont.ui(size: 13, weight: .semibold))
                Spacer(minLength: 12)
                HStack(spacing: 0) {
                    Text(verbatim: model.root == nil ? model.place : model.place + ", under ")
                    if let root = model.root { Text(verbatim: root).font(PardnerFont.mono(size: 11.5, weight: .regular)).truncationMode(.head) }
                }
                .font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted).lineLimit(1)
            }
            TextField(BotSetupModel.filterPrompt, text: $model.folder)
                .textFieldStyle(.plain).font(PardnerFont.mono(size: 13, weight: .regular)).focused($typing).disabled(!editing)
                .padding(.horizontal, PardnerMetrics.gap * 1.5).frame(height: 34)
                .background(PardnerColor.surface, in: RoundedRectangle(cornerRadius: PardnerMetrics.controlRadius))
                .overlay(RoundedRectangle(cornerRadius: PardnerMetrics.controlRadius).stroke(typing ? PardnerColor.brand : PardnerColor.line))
                .accessibilityLabel("Folder")
            list
            if let selected = model.selected {
                HStack(spacing: 4) {
                    Text("Selected:")
                    Text(verbatim: selected).font(PardnerFont.mono(size: 12, weight: .regular)).foregroundStyle(PardnerColor.text).lineLimit(1).truncationMode(.head)
                }
                .font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted)
            }
        }
    }

    private var list: some View {
        ScrollView {
            LazyVStack(spacing: 0) {
                ForEach(model.rows, id: \.self) { path in
                    FolderRow(path: path, chosen: path == model.highlighted) { model.pick(folder: path) }
                }
                if let line = model.folderLine {
                    Text(line).font(PardnerFont.ui(size: 12.5, weight: .regular)).foregroundStyle(PardnerColor.muted)
                        .fixedSize(horizontal: false, vertical: true).padding(10).frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            .padding(4)
        }
        .frame(height: 190)
        .background(PardnerColor.surface, in: RoundedRectangle(cornerRadius: PardnerMetrics.controlRadius))
        .overlay(RoundedRectangle(cornerRadius: PardnerMetrics.controlRadius).stroke(PardnerColor.line))
    }

    private var startBlock: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("New threads start with").font(PardnerFont.ui(size: 13, weight: .semibold))
            SessionPickers(options: model.options, choice: model.shown, valuesOff: model.pickersOff, allOff: model.pickersOff, enabled: model.pickersOff == nil && editing,
                           rowSpacing: 14, labelWidth: 72, compact: true,
                           model: { model.choose(model: $0) }, effort: { model.choose(effort: $0) }, mode: { model.choose(mode: $0) })
            Text(model.pickersOff ?? model.modeHelp).font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted).fixedSize(horizontal: false, vertical: true)
        }
    }

    private var footer: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let problem = model.problem {
                Text(verbatim: problem).font(PardnerFont.ui(size: 13, weight: .regular)).foregroundStyle(PardnerColor.delText)
                    .fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
            }
            HStack(spacing: 16) {
                Text(model.waitingLine ?? model.footerNote ?? "").font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
                Button(model.buttonTitle) { model.submit() }
                    .buttonStyle(PardnerButton(prominent: true)).disabled(!model.canSubmit).keyboardShortcut(.defaultAction)
            }
        }
    }
}

/// One listed folder: its full path, filled in the brand colour with a tick while it is the one chosen.
private struct FolderRow: View {
    let path: String
    let chosen: Bool
    let pick: () -> Void
    @State private var hovered = false

    var body: some View {
        Button(action: pick) {
            HStack(spacing: 8) {
                Text(verbatim: path).font(PardnerFont.mono(size: 12.5, weight: .regular)).lineLimit(1).truncationMode(.head)
                Spacer(minLength: 0)
                if chosen { Image(systemName: "checkmark").font(.system(size: 11, weight: .bold)) }
            }
            .foregroundStyle(chosen ? PardnerColor.brandInk : PardnerColor.text)
            .padding(.horizontal, 10).frame(height: 30)
            .background(chosen ? PardnerColor.brand : hovered ? PardnerColor.hover : .clear, in: RoundedRectangle(cornerRadius: 5))
            .contentShape(Rectangle())
        }
        .buttonStyle(.clickable).onHover { hovered = $0 }
        .accessibilityAddTraits(chosen ? .isSelected : [])
    }
}
