// The Files panel's content (files and GitHub panels design, section 5, "App"; decision D3): the filter and the tree over what `FilesPanelModel` holds; the composer
// at the panel's foot, with the picker of where the message goes, is the host's `foot`. The rules are in `FilesTree.swift` and the model; these views only draw and pass clicks on.
import Conversation
import DesignSystem
import SwiftUI

/// The panel the main window shows: the shell with its header over the content of the bot's list, following the channel and the thread open.
struct FilesPanelHost: View {
    let model: ReadingModel
    let channel: Channel
    let openThread: MessageThread?
    let composers: Composers?
    let ownBots: Set<Data>
    var icons: [Data: NSImage] = [:]
    let options: [SidePanel.Pick]
    @Binding var selection: SidePanel.Pick
    let close: () -> Void
    @Environment(FilesPanelModel.self) private var files: FilesPanelModel?

    var body: some View {
        let cards = ChannelPanel.cards(of: channel, in: model)
        let bot = FilesPanel.bot(thread: openThread?.bot, channel: cards.map(\.bot))
        let place = bot.map { FilesPanelModel.Place(channel: channel.id, thread: openThread?.key, bot: $0) }
        let folder = bot.flatMap { channel.bound[$0]?.bind.folder }
        FilesPanel(bot: bot.map { Naming.sender($0, in: model) }, folder: files?.list?.folder ?? folder, repository: files?.list?.repository, branch: files?.list?.branch,
                   updated: files?.readAt, options: options, selection: $selection, refresh: place == nil || files == nil ? nil : { files?.refresh() }, close: close,
                   content: files.map { AnyView(FilesContent(files: $0, composer: composer(files: $0, bot: bot))) }, foot: files.flatMap { foot(files: $0, bot: bot) })
            .onAppear { files?.follow(place, appearing: true) }
            .onChange(of: place) { files?.follow(place) }
            .onChange(of: files?.served) { files?.follow(place) }
            .task(id: files?.answered) { await files?.settleAnswered() }
            .onChange(of: files?.supersededRead) { files?.sweep() }
    }

    /// The composer the message goes from: the panel's own for the thread picked, or for a new thread (the channel's, with the bot named).
    private func composer(files: FilesPanelModel, bot: Data?) -> ComposerModel? {
        composers?.composer(channel: channel.id, thread: FilesPanel.target(files.target, in: FilesPanel.targets(in: channel, ownBots: ownBots, bot: bot)), panel: true)
    }

    private func foot(files: FilesPanelModel, bot: Data?) -> AnyView? {
        guard let composer = composer(files: files, bot: bot), let bot else { return nil }
        return AnyView(PanelComposer(composer: composer, composers: composers, targets: FilesPanel.targets(in: channel, ownBots: ownBots, bot: bot), bot: bot, folder: files.list?.folder,
                                     target: Bindable(files).target, icons: icons, personIcon: Naming.personIcon(model)))
    }
}

/// The filter and the tree; the composer ticks add to is the panel's foot.
struct FilesContent: View {
    @Bindable var files: FilesPanelModel
    let composer: ComposerModel?

    var body: some View {
        VStack(spacing: 0) {
            if files.list != nil { filter }
            list
        }
    }

    private var filter: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Image(systemName: "magnifyingglass").font(.system(size: 12, weight: .regular)).accessibilityHidden(true)
                TextField("Filter files", text: $files.filter).textFieldStyle(.plain).font(PardnerFont.ui(size: 13, weight: .regular)).foregroundStyle(PardnerColor.text)
            }
            .foregroundStyle(PardnerColor.muted).padding(.horizontal, 10).frame(height: 34)
            .background(PardnerColor.bg, in: RoundedRectangle(cornerRadius: 8)).overlay(RoundedRectangle(cornerRadius: 8).stroke(PardnerColor.line))
            // 12 points between the field and the hint, 4 more than the prototype's 8, and the rows 6 points lower under the lines (16, it was 10) and 4 apart (it was 1): the owner's
            // word after the hand test. The lines of text keep their 8 between them.
            .padding(.bottom, 4)
            Text(FilesWords.hint).font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted)
            if let status = files.status { Text(verbatim: status).font(PardnerFont.ui(size: 12, weight: .regular)).foregroundStyle(PardnerColor.muted) }
        }
        .padding(EdgeInsets(top: 14, leading: 20, bottom: 16, trailing: 20))
    }

    @ViewBuilder private var list: some View {
        if let list = files.list {
            let rows = files.rows
            if rows.isEmpty {
                VStack(spacing: 0) {
                    words(files.count == 0 ? FilesWords.empty : FilesWords.noMatch)
                    partial(list)
                }
            } else {
                AppScrollView {
                    LazyVStack(spacing: 4) {
                        ForEach(rows) { row in
                            FilesRowView(row: row, label: FilesWords.changed(scope: list.scope), ticked: ticked(row), tickable: composer != nil,
                                         toggle: { files.toggle(folder: row.path) }, open: { files.open(row.path) }, tick: { tick(row, $0) })
                        }
                    }
                    .padding(.horizontal, 8)
                    partial(list)
                }
            }
        } else {
            words(files.status ?? FilesPanel.empty)
        }
    }

    private func words(_ text: String) -> some View { PanelNote(text: text) }

    /// The list is cut: said once, under the last row, small and muted so that it does not compete with the files.
    @ViewBuilder private func partial(_ list: FilesList) -> some View {
        if list.partial {
            Text(FilesWords.partial(count: files.count)).font(PardnerFont.ui(size: 11, weight: .regular)).foregroundStyle(PardnerColor.muted)
                .frame(maxWidth: .infinity, alignment: .leading).padding(EdgeInsets(top: 12, leading: 20, bottom: 12, trailing: 20))
        }
    }

    private func ticked(_ row: FileTree.Row) -> Bool { files.reference(row.path).map { composer?.references.contains($0) ?? false } ?? false }

    private func tick(_ row: FileTree.Row, _ on: Bool) {
        guard let reference = files.reference(row.path) else { return }
        if on { composer?.add(reference: reference, source: files.source) } else { composer?.remove(reference: reference) }
    }
}

/// One line of the tree: a folder that opens in place, or a file with its checkbox, its name (which opens it), its label and its size.
struct FilesRowView: View {
    let row: FileTree.Row
    let label: String
    let ticked: Bool
    let tickable: Bool
    let toggle: () -> Void
    let open: () -> Void
    let tick: (Bool) -> Void

    var body: some View {
        switch row.kind {
        case .folder(let isOpen):
            Button(action: toggle) {
                HStack(spacing: 8) {
                    Image(systemName: isOpen ? "chevron.down" : "chevron.right").font(.system(size: 10, weight: .semibold)).frame(width: 16)
                    Image(systemName: "folder").font(.system(size: 13, weight: .regular))
                    Text(verbatim: row.name).font(PardnerFont.mono(size: 13, weight: .regular)).foregroundStyle(PardnerColor.text).lineLimit(1).truncationMode(.middle)
                    Spacer(minLength: 0)
                }
                .foregroundStyle(PardnerColor.muted).padding(.leading, indent).padding(.trailing, 12).frame(height: 32).contentShape(Rectangle())
            }
            .buttonStyle(.clickable).accessibilityLabel(row.name).accessibilityValue(isOpen ? "expanded" : "collapsed")
        case .file(let size, let changed):
            HStack(spacing: 8) {
                if tickable {
                    Button { tick(!ticked) } label: {
                        Image(systemName: ticked ? "checkmark.square.fill" : "square").font(.system(size: 15, weight: .regular)).foregroundStyle(ticked ? PardnerColor.brand : PardnerColor.muted)
                            .frame(width: 20, height: 32).contentShape(Rectangle())
                    }
                    .buttonStyle(.clickable).accessibilityLabel("Add \(row.name) to message").accessibilityValue(ticked ? "ticked" : "not ticked")
                }
                Image(systemName: "doc").font(.system(size: 13, weight: .regular)).foregroundStyle(PardnerColor.muted)
                Button(action: open) {
                    Text(verbatim: row.name).font(PardnerFont.mono(size: 13, weight: .regular)).foregroundStyle(PardnerColor.text).lineLimit(1).truncationMode(.middle)
                        .frame(maxWidth: .infinity, alignment: .leading).frame(height: 32).contentShape(Rectangle())
                }
                .buttonStyle(.clickable).help("Open \(row.name)")
                if changed {
                    Text(label).font(PardnerFont.ui(size: 12, weight: .semibold)).foregroundStyle(PardnerColor.agentText).lineLimit(1).padding(.horizontal, 8).frame(height: 20)
                        .background(PardnerColor.agentSoft, in: Capsule())
                }
                Text(FilesWords.size(size)).font(PardnerFont.ui(size: 12, weight: .regular)).monospacedDigit().foregroundStyle(PardnerColor.muted)
            }
            .padding(.leading, indent).padding(.trailing, 12).frame(minHeight: 32)
            .background(ticked ? PardnerColor.select : .clear, in: RoundedRectangle(cornerRadius: 8))
        }
    }

    /// 12 points, and 20 for each folder above the row (the prototype's rows).
    private var indent: CGFloat { 12 + 20 * CGFloat(row.depth) }
}
