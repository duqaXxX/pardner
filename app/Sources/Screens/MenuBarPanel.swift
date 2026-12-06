// The menu bar item's panel (menu bar item design 2.2): the sessions board's rows for the sessions that wait and run, the usage and a footer, in a window-style panel under the icon.
// It follows the main window's gate: the conversation shows only on the paired screen (`PairingRoot`), so outside it the panel holds a status line and the footer, no rows, no usage and no answers.
// It draws the board's own row (`SessionRowView`, compact) over the board's own rows, built with no history: the groups it shows are never ones a page of history changes.
import AppKit
import Conversation
import DesignSystem
import SwiftUI

public struct MenuBarPanel: View {
    let pairing: PairingModel
    @Environment(\.openWindow) private var openWindow
    @Environment(\.dismiss) private var dismiss
    /// The height of the rows as they would draw whole, so that the list takes it up to `listMost` and scrolls past it.
    @State private var rowsHeight: CGFloat = 0

    public init(pairing: PairingModel) { self.pairing = pairing }

    /// The panel's width (D4; the probe measured that a frame of this width gives a panel window of it).
    static let width: CGFloat = 410
    /// The most the rows take before they scroll.
    static let listMost: CGFloat = 440

    /// What the panel says in place of the conversation when the main window does not show it, nil on the paired screen.
    static func status(for screen: PairingModel.Screen) -> String? {
        switch screen {
        case .paired: nil
        case .starting: "Pardner is starting."
        default: "Pardner is not ready on this Mac. Open Pardner to see why."
        }
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let status = Self.status(for: pairing.screen) {
                statusLine(status)
            } else {
                conversation
            }
            footer
        }
        .font(PardnerFont.ui(size: 14, weight: .regular)).foregroundStyle(PardnerColor.text)
        .frame(width: Self.width)
        .background(PardnerColor.bg)
    }

    @ViewBuilder private var conversation: some View {
        let reading = pairing.conversation.reading
        let icons = Naming.botIcons(reading)
        let bots = MainWindow.listedBots(devices: pairing.devices, reading: reading)
        // The times tick each minute (`BoardClock`); the board is built with no history and no read marks, since the ended groups and their dot are not shown.
        BoardClock(now: nil) { at in
            let board = SessionsBoard(reading: reading, history: nil, now: at)
            VStack(alignment: .leading, spacing: 0) {
                header(board)
                rows(board, look: SessionRowLook(model: reading, icons: icons, sections: pairing.sections))
            }
        }
        usage(reading, bots: bots)
    }

    private func statusLine(_ words: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("Pardner").font(PardnerFont.title).lineLimit(1)
            Text(verbatim: words).font(PardnerFont.ui(size: 13, weight: .regular)).foregroundStyle(PardnerColor.muted).fixedSize(horizontal: false, vertical: true)
        }
        .padding(.horizontal, 16).padding(.vertical, 12).frame(maxWidth: .infinity, alignment: .leading)
    }

    private func header(_ board: SessionsBoard) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Text("Pardner").font(PardnerFont.title).lineLimit(1)
            Text(verbatim: board.summary).font(PardnerFont.ui(size: 13, weight: .regular)).foregroundStyle(PardnerColor.muted).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.horizontal, 16).padding(.vertical, 12)
    }

    @ViewBuilder private func rows(_ board: SessionsBoard, look: SessionRowLook) -> some View {
        if !board.waiting.isEmpty || !board.running.isEmpty {
            AppScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    group("Waiting for you", board.waiting, look: look, first: true)
                    group("Running", board.running, look: look, first: board.waiting.isEmpty)
                }
                .padding(.horizontal, 4).padding(.bottom, 8)
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { rowsHeight = $0 }
            }
            .frame(height: min(rowsHeight, Self.listMost))
        }
    }

    @ViewBuilder private func group(_ title: String, _ rows: [SessionsBoard.Row], look: SessionRowLook, first: Bool) -> some View {
        if !rows.isEmpty {
            BoardGroupHeading(title: title, count: rows.count, first: first)
            ForEach(rows) { row in
                SessionRowView(row: row, compact: true, actions: .of(row, composers: pairing.composers, open: { open(row, inChannel: false) }, openChannel: { open(row, inChannel: true) }), look: look)
                    .padding(.top, row.id == rows[0].id ? 0 : SessionsBoardView.rowGap)
            }
        }
    }

    /// The usage boxes as the sidebar draws them, on the sidebar's ground, which their colours are made for.
    private func usage(_ reading: ReadingModel, bots: [DevicesModel.ListedBot]) -> some View {
        VStack(spacing: PardnerMetrics.gap * 1.5) {
            UsageBoxes(model: reading, bots: bots.map { ($0.id, $0.name, $0.profile) })
        }
        .foregroundStyle(PardnerColor.sideText)
        .padding(.horizontal, 8).padding(.vertical, 8).frame(maxWidth: .infinity)
        .background(PardnerColor.side)
    }

    private var footer: some View {
        HStack {
            Button { bringForward { openWindow(id: "main") } } label: { link("Open Pardner") }
            Spacer()
            Button { bringForward { pairing.settings.open(.general) } } label: { link("Settings…") }.disabled(pairing.screen != .paired)
        }
        .buttonStyle(.clickable)
        .padding(.horizontal, 16).padding(.vertical, 10)
    }

    private func link(_ words: String) -> some View {
        Text(words).font(PardnerFont.ui(size: 13, weight: .semibold)).foregroundStyle(PardnerColor.brandText).contentShape(Rectangle())
    }

    /// A row's click: the main window comes forward on its thread, and the panel closes; `#channel` goes to the thread's channel as the board's does.
    private func open(_ row: SessionsBoard.Row, inChannel: Bool) {
        pairing.navigation.pending = Navigation.Opening(place: row.location, inChannel: inChannel)
        bringForward { openWindow(id: "main") }
    }

    /// Pardner comes to the front first, which neither `openWindow` nor the settings model's `present` promises (`NSApplication.activate()`, macOS 14, `NSApplication.h`), then `opening` runs and the panel closes.
    private func bringForward(then opening: () -> Void) {
        NSApp.activate()
        opening()
        dismiss()
    }
}
