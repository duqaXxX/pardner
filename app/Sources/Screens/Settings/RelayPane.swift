// The Relay pane of Settings (connection notices design 4.3, D4): the relay this Mac talks to, its address with Change, how the link stands, its key, and Pair again
// while another key answered. What it reads is the link model's, from the environment; it shows nothing of the relay where the window has no pairing.
import DesignSystem
import SwiftUI

struct RelayPane: View {
    @Bindable var model: RelayPaneModel
    @Environment(\.link) private var link
    @State private var asking = false
    @FocusState private var focused: Bool

    /// What the pane tells under the values: each Mac's own address, and how a bot is moved.
    static let note = "Each Mac keeps its own address. A bot reads RELAY_ADDRESS from its settings when it starts: change it there and restart the bot. Your recovery sheet shows the address it was printed with."

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            PaneHeader(title: "Relay", subtitle: "The relay this Mac talks to.") {}
            AppScrollView {
                VStack(alignment: .leading, spacing: PardnerMetrics.gap * 2.5) {
                    if let link {
                        if let relay = link.relay { address(relay.address) }
                        state(link)
                        if let relay = link.relay { key(relay.keyHex) }
                    }
                    Text(Self.note).font(PardnerFont.ui(size: 13, weight: .regular)).foregroundStyle(PardnerColor.muted).fixedSize(horizontal: false, vertical: true)
                }
                .padding(.horizontal, PardnerMetrics.gap * 2.5).padding(.top, PardnerMetrics.gap).frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }

    /// The address in use with Change; Change opens a field on it, saved with Return or Save, left with Cancel or Esc.
    private func address(_ current: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            if model.editing {
                Field(title: "Address", hint: "As host:port.", error: model.problem) {
                    TextField("", text: $model.text).font(PardnerFont.mono(size: 12, weight: .regular)).focused($focused).disabled(model.saving)
                        .onSubmit { Task { await model.save() } }.onExitCommand { model.cancel() }.accessibilityLabel("Relay address")
                }
                HStack {
                    Button("Cancel") { model.cancel() }.buttonStyle(PardnerButton(prominent: false)).disabled(model.saving).accessibilityLabel("Cancel changing the address")
                    Button("Save") { Task { await model.save() } }
                        .buttonStyle(PardnerButton(prominent: true)).disabled(model.saving).accessibilityLabel("Save the address")
                }
                .onAppear { focused = true }
            } else {
                Text("Address").font(PardnerFont.ui(size: 13, weight: .semibold)).allowsHitTesting(false)
                HStack(alignment: .top) {
                    Text(verbatim: current).font(PardnerFont.mono(size: 12, weight: .regular)).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
                    Button("Change") { model.edit(current: current) }
                        .buttonStyle(PardnerButton(prominent: false)).accessibilityLabel("Change the relay address")
                }
                .padding(PardnerMetrics.gap * 1.25).card()
            }
        }
    }

    /// The relay light's word, the one the sidebar's dot gives on hover, and Pair again (D2) while the controller's guard holds.
    private func state(_ link: LinkModel) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("State").font(PardnerFont.ui(size: 13, weight: .semibold)).allowsHitTesting(false)
            HStack(spacing: PardnerMetrics.gap) {
                LinkDot(light: link.light)
                Text(LinkDot.word(link.light))
                Spacer(minLength: 0)
                if link.asksPairAgain {
                    Button("Pair again…") { asking = true }
                        .buttonStyle(PardnerButton(prominent: false)).accessibilityLabel("Pair this Mac again")
                }
            }
            .padding(PardnerMetrics.gap * 1.25).card()
            .pairAgainAlert(isPresented: $asking) { link.pairAgain() }
        }
    }

    /// The relay's pinned key, to select and to copy; it is read-only here, since the key is what identifies the relay.
    private func key(_ hex: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("Relay key").font(PardnerFont.ui(size: 13, weight: .semibold)).allowsHitTesting(false)
            HStack(alignment: .top) {
                Text(verbatim: hex).font(PardnerFont.mono(size: 11, weight: .regular)).textSelection(.enabled).lineLimit(3).truncationMode(.middle)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Button("Copy") { Clipboard.copy(hex) }
                    .buttonStyle(PardnerButton(prominent: false)).accessibilityLabel("Copy the relay key")
            }
            .padding(PardnerMetrics.gap * 1.25).card()
        }
    }
}
