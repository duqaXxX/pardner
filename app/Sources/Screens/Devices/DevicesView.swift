// The Devices pane of the Settings panel (device pairing design 3.1, 3.4, 3.6, 3.9): the list of Macs, the form that adds a device and the
// confirmation that removes some, as three pages of one pane; the Bots pane opens the same two pages (`SettingsView`). Colours, radii and the gap are the design system's tokens; every
// control carries an accessibility label.
import AppKit
import DesignSystem
import Relay
import SwiftUI

enum Clipboard {
    @MainActor static func copy(_ text: String) {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(text, forType: .string)
    }
}

struct DevicesPane: View {
    @Bindable var model: DevicesModel
    /// Renames this Mac (names design 4.3); nil where the window has no pairing.
    let renameThisMac: (() -> Void)?

    var body: some View {
        let page = model.page(in: .devices)
        VStack(spacing: 0) {
            // Escape goes back through the window's own action (`SettingsModel.escape`): a second shortcut here would never win.
            PaneHeader(title: Self.title(page), subtitle: page == .list ? "Every Mac that holds your keys." : nil) {
                if page == .list {
                    Button("Add a device") { model.showAdd(from: .devices) }
                        .buttonStyle(PardnerButton(prominent: true)).disabled(!model.canAdd).accessibilityLabel("Add a device")
                } else {
                    Button("Back") { model.back() }.buttonStyle(PardnerButton(prominent: false)).accessibilityLabel("Back to the devices")
                }
            }
            AppScrollView {
                VStack(alignment: .leading, spacing: PardnerMetrics.gap * 2) {
                    switch page {
                    case .list: DeviceList(model: model, rename: renameThisMac)
                    case .add: AddDevice(model: model)
                    case .remove: RemoveDevices(model: model)
                    }
                }
                .padding(.horizontal, PardnerMetrics.gap * 2.5).padding(.bottom, PardnerMetrics.gap * 2.5).frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }

    static func title(_ page: DevicesModel.Page) -> String {
        switch page {
        case .list: "Devices"
        case .add: "Add a device"
        case .remove: "Remove devices"
        }
    }
}

/// A name that came from another device, drawn in a `Text` of its own between its own quotes: the app's words never run into it, and the
/// middle of a long name is cut, never the closing quote (design 3.4). A name that holds quotes of its own cannot end the app's sentence.
/// `quoted` is false for a name the owner or the bot chose, which no pairing string claimed (`DevicesModel.isClaim`): it is drawn plain.
struct NameText: View {
    let name: String
    var font = PardnerFont.ui(size: 14, weight: .semibold)
    var quoted = true

    var body: some View {
        HStack(spacing: 0) {
            if quoted { Text("\u{201C}").fixedSize() }
            Text(name).lineLimit(1).truncationMode(.middle)
            if quoted { Text("\u{201D}").fixedSize() }
        }
        .font(font).accessibilityElement(children: .ignore).accessibilityLabel(quoted ? DevicesModel.quoted(name) : name)
    }
}

/// A device's mark at the left of its row: the bot's mark for a bot, a laptop in a round for an app.
struct DeviceMark: View {
    let row: DeviceRow
    /// The name a bot shows (`DevicesModel.shownName`).
    var name: String?
    /// The bot's avatar, else its profile's icon (`Naming.botIcon`).
    var icon: NSImage?

    var body: some View {
        if row.kind == .bot {
            Avatar(name: name ?? DevicesModel.kindName(row.kind), isBot: true, icon: icon, size: 32)
        } else {
            Image(systemName: "laptopcomputer").foregroundStyle(PardnerColor.brandText)
                .frame(width: 32, height: 32).background(PardnerColor.brandSoft, in: Circle())
        }
    }
}

/// One device: its mark, its name or kind, "This Mac", its short form, who added it, its position and when this Mac first read the add.
struct DeviceInfo: View {
    let model: DevicesModel
    let row: DeviceRow

    var body: some View {
        let name = model.shownName(row)
        HStack(alignment: .top, spacing: PardnerMetrics.gap * 1.5) {
            DeviceMark(row: row, name: name, icon: model.shownIcon(row)).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 5) {
                HStack(spacing: PardnerMetrics.gap) {
                    if let name {
                        NameText(name: name, quoted: model.isClaim(row))
                    } else {
                        Text(DevicesModel.kindName(row.kind)).font(PardnerFont.ui(size: 14, weight: .semibold))
                    }
                    if row.isThisMac { Pill(text: "This Mac", ground: PardnerColor.brandSoft, ink: PardnerColor.brandText) }
                    if row.isEarlierKeys { Pill(text: RecoveryScreenWords.earlierKeysMark, ground: PardnerColor.agentSoft, ink: PardnerColor.agentText) }
                    if name != nil { Pill(text: DevicesModel.kindName(row.kind), ground: PardnerColor.raised, ink: PardnerColor.muted) }
                    if row.addedWhileRemoving { Pill(text: "added while you were removing", ground: PardnerColor.agentSoft, ink: PardnerColor.agentText) }
                }
                DeviceFacts(model: model, row: row)
            }
        }
    }
}

/// What the log and this Mac know of a device: its short form, who added it, its position and when this Mac first read the add.
struct DeviceFacts: View {
    let model: DevicesModel
    let row: DeviceRow

    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(row.shortForm).font(PardnerFont.mono(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted).textSelection(.enabled)
            HStack(spacing: 0) {
                switch model.adder(row) {
                case .firstDevice?: Text("the first device, ")
                case .removedDevice?: Text("added by a removed device, ")
                case .unknown?: Text("added by a device, ")
                case .shortForm(let short)?: Text("added by \(short), ")
                case .label(let name)?:
                    Text("added by ")
                    NameText(name: name, font: PardnerFont.ui(size: 12, weight: .medium)).foregroundStyle(PardnerColor.text)
                    Text(", ")
                case nil: EmptyView()
                }
                Text("position \(row.position)")
            }
            .font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted)
            if let seen = row.seenAt {
                Text("seen by this Mac on \(seen.formatted(date: .abbreviated, time: .shortened))")
                    .font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted)
            }
        }
    }
}

struct Pill: View {
    let text: String
    let ground: Color
    let ink: Color

    var body: some View {
        Text(text).font(PardnerFont.ui(size: 11, weight: .medium)).foregroundStyle(ink)
            .padding(.horizontal, 6).padding(.vertical, 2)
            .background(ground, in: RoundedRectangle(cornerRadius: PardnerMetrics.controlRadius))
    }
}

/// A line the screen says on its own account: a card in `agent-soft` with `agent-text`, as the pairing screens' notes (P5). A name, when
/// there is one, sits between two Texts of the app's and is drawn apart from them.
struct Note: View {
    let lead: String
    var name: String?
    var rest: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(lead)
            if let name { NameText(name: name).foregroundStyle(PardnerColor.text) }
            if let rest { Text(rest) }
        }
        .foregroundStyle(PardnerColor.agentText).fixedSize(horizontal: false, vertical: true)
            .padding(PardnerMetrics.gap * 1.5).frame(maxWidth: .infinity, alignment: .leading)
            .background(PardnerColor.agentSoft, in: RoundedRectangle(cornerRadius: PardnerMetrics.controlRadius))
    }
}

/// What a pane tells above its list: the notice of an act that did not end as asked (in the pane of its subject's kind), the removal and the add in
/// progress, and the note on the times.
struct DeviceStatus: View {
    let model: DevicesModel
    let pane: SettingsModel.Pane

    var body: some View {
        if let notice = model.state.notice, notice.pane == pane {
            VStack(alignment: .leading, spacing: 4) {
                Text(notice.headline)
                if let name = model.subjectName(notice.subject) { NameText(name: name, quoted: model.isClaim(notice.subject)).foregroundStyle(PardnerColor.text) } else if let words = notice.subjectWords { Text(words) }
                if let detail = notice.detail { Text(detail) }
            }
            .foregroundStyle(PardnerColor.delText).font(PardnerFont.ui(size: 13, weight: .regular))
        }
        if let removing = model.removingLine {
            Note(lead: "\(removing). Pardner keeps going until none of the chosen devices is active, also after a restart.")
        }
        if model.isAdding {
            Note(lead: model.addingName == nil ? "Adding a device" : "Adding this device", name: model.addingName, rest: "Pardner waits until the log shows it.")
        }
        if model.state.seenTogether {
            Text("This Mac read part of the log in one go, so some of the times below are one moment, not the moments the devices were added.")
                .font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted).fixedSize(horizontal: false, vertical: true)
        }
    }
}

struct DeviceList: View {
    let model: DevicesModel
    var rename: (() -> Void)?

    var body: some View {
        DeviceStatus(model: model, pane: .devices)
        if !model.ready {
            Text("Pardner is still reading your devices.").foregroundStyle(PardnerColor.muted)
        }
        // One card, a thin line between its rows (the Settings mock).
        VStack(spacing: 0) {
            ForEach(Array(model.macs.enumerated()), id: \.element.id) { index, row in
                if index > 0 { Divider().overlay(PardnerColor.line) }
                HStack(alignment: .center) {
                    DeviceInfo(model: model, row: row)
                    Spacer(minLength: PardnerMetrics.gap)
                    if !row.isThisMac {
                        Button("Remove") { model.askRemoval(clicked: row.id, from: .devices) }
                            .buttonStyle(PardnerButton(prominent: false)).disabled(!model.canRemove(row))
                            .accessibilityLabel("Remove \(model.title(of: row))")
                    } else if let rename {
                        Button("Rename…") { rename() }
                            .buttonStyle(PardnerButton(prominent: false)).disabled(!model.ready).accessibilityLabel("Rename this Mac")
                    }
                }
                .padding(PardnerMetrics.gap * 1.5)
            }
        }
        .card()
    }
}

struct AddDevice: View {
    @Bindable var model: DevicesModel

    var body: some View {
        Text(model.owner == .bots
             ? "On the bot's machine, give these three values: pardner setup asks for them as RELAY_ADDRESS, RELAY_KEY and RELAY_OWNER."
             : "On the new Mac, choose I already use Pardner on another device on its first screen, and give these three values.")
            .foregroundStyle(PardnerColor.muted).fixedSize(horizontal: false, vertical: true)
        if let handoff = model.handoff {
            Value(title: "Relay address", variable: "RELAY_ADDRESS", value: handoff.relayAddress)
            Value(title: "Relay public key", variable: "RELAY_KEY", value: handoff.relayKey)
            Value(title: "Person id", variable: "RELAY_OWNER", value: handoff.person)
        }
        Field(title: "Pairing string", hint: Self.pairingHint(for: model.owner), error: model.refusal.flatMap(Self.fieldError)) {
            TextField("", text: $model.pasted).font(PardnerFont.mono(size: 12, weight: .regular)).accessibilityLabel("Pairing string")
        }
        .onChange(of: model.pasted) { model.edited() }
        if let refusal = model.refusal, Self.fieldError(refusal) == nil {
            Text(refusal.message).foregroundStyle(PardnerColor.delText).font(PardnerFont.ui(size: 13, weight: .regular))
        }
        if let candidate = model.candidate {
            Candidate(candidate: candidate)
            HStack {
                Button("Cancel") { model.back() }.buttonStyle(PardnerButton(prominent: false)).accessibilityLabel("Cancel adding the device")
                Button("Add") { model.confirmAdd() }
                    .buttonStyle(PardnerButton(prominent: true)).disabled(model.working).keyboardShortcut(.defaultAction).accessibilityLabel("Add this device")
            }
        } else {
            Button("Check") { model.check() }
                .buttonStyle(PardnerButton(prominent: true)).disabled(model.working || model.pasted.isEmpty)
                .keyboardShortcut(.defaultAction).accessibilityLabel("Check the pairing string")
        }
    }

    /// Where the string comes from: a bot prints it from `pardner setup`, another Mac shows it once its values are set.
    static func pairingHint(for owner: SettingsModel.Pane) -> String {
        owner == .bots
            ? "Run pardner setup on the bot's machine. It prints this string at its end. Paste it here."
            : "The new device shows it when its values are set. Paste it here."
    }

    /// The refusals about the pasted text itself show under its field; the others (not ready, an entry pending) say something else.
    static func fieldError(_ refusal: DeviceRefusal) -> String? {
        switch refusal {
        case .notAPairingString, .badName, .otherPerson, .alreadyAdded: refusal.message
        default: nil
        }
    }

    private struct Value: View {
        let title: String, variable: String, value: String

        var body: some View {
            VStack(alignment: .leading, spacing: 4) {
                Text("\(title) (\(variable))").font(PardnerFont.ui(size: 13, weight: .semibold))
                HStack(alignment: .top) {
                    Text(value).font(PardnerFont.mono(size: 11, weight: .regular)).textSelection(.enabled)
                        .lineLimit(3).truncationMode(.middle).frame(maxWidth: .infinity, alignment: .leading)
                    Button("Copy") { Clipboard.copy(value) }
                        .buttonStyle(PardnerButton(prominent: false)).accessibilityLabel("Copy the \(title.lowercased())")
                }
                .padding(PardnerMetrics.gap * 1.25).card()
            }
        }
    }

    /// What the string says, for the person to match against the new device's screen.
    private struct Candidate: View {
        let candidate: DeviceCandidate

        var body: some View {
            VStack(alignment: .leading, spacing: PardnerMetrics.gap) {
                HStack(spacing: PardnerMetrics.gap) {
                    Text(DevicesModel.kindName(candidate.kind)).font(PardnerFont.ui(size: 11, weight: .semibold)).foregroundStyle(PardnerColor.muted)
                    NameText(name: candidate.name, font: PardnerFont.ui(size: 16, weight: .semibold))
                }
                Text(candidate.shortForm).font(PardnerFont.mono(size: 18, weight: .medium)).textSelection(.enabled)
                Text("Check that the device shows this name and this short form").font(PardnerFont.ui(size: 13, weight: .semibold))
            }
            .padding(PardnerMetrics.gap * 1.5).frame(maxWidth: .infinity, alignment: .leading).card()
        }
    }
}

struct RemoveDevices: View {
    let model: DevicesModel

    var body: some View {
        Text("Choose the devices you do not recognise. The one you clicked is chosen. Pardner removes it first, then the others, newest first.")
            .foregroundStyle(PardnerColor.muted).fixedSize(horizontal: false, vertical: true)
        ForEach(model.choices) { choice in
            Toggle(isOn: Binding(get: { model.chosen.contains(choice.id) }, set: { _ in model.toggle(choice.id) })) {
                VStack(alignment: .leading, spacing: 4) {
                    DeviceInfo(model: model, row: choice.row)
                    if choice.row.onlyHolderEpochs > 0 {
                        Text("Only this device holds the keys to some earlier messages. If you remove it, only your recovery key will open them.")
                            .font(PardnerFont.ui(size: 12, weight: .medium)).foregroundStyle(PardnerColor.agentText)
                    }
                }
            }
            .toggleStyle(.checkbox).clickable().accessibilityLabel("Remove \(model.title(of: choice.row))")
            .padding(PardnerMetrics.gap * 1.5).frame(maxWidth: .infinity, alignment: .leading).card()
        }
        if !model.onlyHolders.isEmpty {
            Note(lead: "\(model.onlyHolders.count == 1 ? "A device" : "\(model.onlyHolders.count) devices") you chose alone \(model.onlyHolders.count == 1 ? "holds" : "hold") the keys to some earlier messages. Only your recovery key will open them after the removal. The removal goes on either way.")
        }
        if let problem = model.removalProblem {
            Text(problem.message).foregroundStyle(PardnerColor.delText).font(PardnerFont.ui(size: 13, weight: .regular))
        }
        HStack {
            Button("Cancel") { model.back() }.buttonStyle(PardnerButton(prominent: false)).accessibilityLabel("Cancel the removal")
            Button(model.chosen.count > 1 ? "Remove \(model.chosen.count) devices" : "Remove") { model.confirmRemoval() }
                .buttonStyle(PardnerButton(prominent: true)).disabled(!model.canConfirmRemoval).keyboardShortcut(.defaultAction)
                .accessibilityLabel("Remove the chosen devices")
        }
    }
}
