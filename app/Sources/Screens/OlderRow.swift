// The top of a conversation or a thread panel, and the end of the Sessions tab, while older pages may exist (paged-history design 5.2, 5.3): a spinner while a page is
// unanswered, nothing once the first message is held, and reaching it asks the next page.
import SwiftUI

struct OlderRow: View {
    let history: HistoryModel
    let key: HistoryModel.Key
    /// The rows the list holds: the row is made again when the list grows (measured on macOS 27, 2026-12-03: an `onAppear` outside `.id` fires only when the row is first
    /// made), so a list that grew with the top row still on screen asks again.
    let rows: Int

    var body: some View {
        Group {
            if history.holdsFirst(key) {
                EmptyView()
            } else if history.isAsking(key) {
                ProgressView().controlSize(.small).frame(maxWidth: .infinity).accessibilityLabel("Loading older messages")
            } else {
                Color.clear.frame(height: 1)
            }
        }
        // Inside `.id`: the new row appears before the old one disappears, which `HistoryModel` counts.
        .onAppear { history.scrolledToTop(of: key) }
        .onDisappear { history.leftTop(of: key) }
        .id(rows)
    }
}
