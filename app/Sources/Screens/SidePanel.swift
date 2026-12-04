// What the main window's right column shows (files and GitHub panels design, section 5, "App"): a thread's panel or the Files panel, with the moves
// between them as plain functions, so that no window is needed to test them.
import DesignSystem
import SwiftUI

/// The column's content; nil in `MainWindow` is a closed column. The thread the owner opened stays open while the Files panel shows, and the panel follows it.
enum SidePanel: Equatable {
    case thread(String)
    case files

    /// An entry of the selector at the panel's top.
    enum Pick: Hashable {
        case thread, files

        /// The entries: the thread's only while one is open.
        static func options(openThread: String?) -> [Pick] { openThread == nil ? [.files] : [.thread, .files] }

        func panel(openThread: String?) -> SidePanel? {
            switch self {
            case .files: .files
            case .thread: openThread.map(SidePanel.thread)
            }
        }

        var title: String { self == .thread ? "Thread" : "Files" }
    }

    var pick: Pick {
        switch self {
        case .thread: .thread
        case .files: .files
        }
    }

    /// What the column draws: a thread's panel only while that thread is the open one (a thread that settled as a word or went closes it).
    static func shown(_ side: SidePanel?, openThread: String?) -> SidePanel? {
        if case .thread(let key)? = side { return key == openThread ? side : nil }
        return side
    }

    /// The column after the thread `key` was opened, or closed (nil): an opened thread shows its panel; a closed one leaves the Files panel.
    static func afterThread(_ key: String?, was side: SidePanel?) -> SidePanel? {
        if let key { return .thread(key) }
        if case .thread? = side { return nil }
        return side
    }

    /// The column after the header's folder button: the Files panel, or back to the open thread (none: closed) when it was showing.
    static func afterFilesButton(_ side: SidePanel?, openThread: String?) -> SidePanel? {
        side == .files ? openThread.map(SidePanel.thread) : .files
    }
}

/// The selector at the panel's top: the thread's panel while one is open, then Files (prototype: a 28 point high segmented control on `raised`).
struct SidePanelSelector: View {
    let options: [SidePanel.Pick]
    @Binding var selection: SidePanel.Pick

    var body: some View {
        Picker("Panel", selection: $selection) {
            ForEach(options, id: \.self) { Text($0.title).tag($0) }
        }
        .pickerStyle(.segmented).labelsHidden().fixedSize().clickable().accessibilityLabel("Panel")
    }
}

/// A 30 point square icon button of the panel's header and of the channel's: `muted`, on `raised` and in `text` while `pressed` (the panel it opens shows).
struct PanelIconButton: View {
    let symbol: String
    let label: String
    var pressed = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: symbol).font(.system(size: 13, weight: .semibold)).frame(width: 30, height: 30)
                .background(pressed ? PardnerColor.raised : .clear, in: RoundedRectangle(cornerRadius: 7)).contentShape(Rectangle())
        }
        .buttonStyle(.clickable).foregroundStyle(pressed ? PardnerColor.text : PardnerColor.muted)
        .help(label).accessibilityLabel(label).accessibilityAddTraits(pressed ? .isSelected : [])
    }
}
