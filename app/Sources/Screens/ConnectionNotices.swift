// What the app says when a relay answers with another key (connection notices design 4.1, D1 and D2): the bar at the top of the main window and the
// confirmation that Pair again asks. The confirmation is a piece of its own, since the Relay pane of Settings opens it too.
import DesignSystem
import SwiftUI

/// D2's words: what Pair again is for, when it is wrong, and what it erases.
enum PairAgainWords {
    static let title = "Pair this Mac again?"
    static let advice = "Do this only if you made your relay again. If you did not, this network may be answering in its place: change network or check the relay's address in Settings, Relay, and keep this pairing."
    static let warning = "Pairing again erases this Mac's keys, its pairing and the messages it has not sent."
}

extension View {
    /// D2's alert over this view: Cancel is the default button and `confirm` runs on Pair Again.
    func pairAgainAlert(isPresented: Binding<Bool>, confirm: @escaping () -> Void) -> some View {
        alert(PairAgainWords.title, isPresented: isPresented) {
            Button("Cancel", role: .cancel) {}.keyboardShortcut(.defaultAction)
            Button("Pair Again", role: .destructive, action: confirm)
        } message: {
            Text(verbatim: PairAgainWords.advice + "\n\n" + PairAgainWords.warning)
        }
    }
}

/// D1's bar over the main window while a relay answers with another key and no dial has reached the relay (`LinkModel.asksPairAgain`, the controller's own guard):
/// the history stays readable under it, and its button opens D2's confirmation.
struct OtherKeyBar: View {
    let link: LinkModel?
    @State private var asking = false

    var body: some View {
        if let link, link.asksPairAgain {
            HStack(spacing: PardnerMetrics.gap) {
                Text("Your relay answered with another key").font(PardnerFont.ui(size: 13, weight: .semibold))
                Spacer(minLength: 0)
                Button("Pair again…") { asking = true }
                    .buttonStyle(PardnerButton(prominent: false)).accessibilityLabel("Pair this Mac again")
            }
            // The row stands in the title bar's strip, so the text starts right of the traffic lights.
            .padding(.leading, Sidebar.trafficLights).padding(.trailing, PardnerMetrics.margin)
            .frame(maxWidth: .infinity, minHeight: 36)
            .background(PardnerColor.agentSoft)
            .movesWindow()
            .pairAgainAlert(isPresented: $asking) { link.pairAgain() }
        }
    }
}
