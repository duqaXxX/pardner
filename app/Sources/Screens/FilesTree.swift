// The rules of the Files panel's content (files and GitHub panels design, section 5, "Blob JSON" and "App"): the bot's list, the tree built from its paths, the
// filter, the words and the paths of a reference. Plain values: no window.
import Foundation

/// What the bot answers to `/files`: one JSON blob, the folder's files with their size and whether they changed.
struct FilesList: Decodable, Equatable, Sendable {
    struct Entry: Decodable, Equatable, Sendable {
        let path: String
        let size: Int
        let changed: Bool
    }

    /// The folder the files are of: the thread's working folder, or the channel's.
    let folder: String
    /// `owner/name`, or nil outside a trusted repository.
    let repository: String?
    let branch: String?
    /// The list or its labels are not whole.
    let partial: Bool
    /// `thread`: `changed` is what the thread changed; any other word: what is not committed. A word of a later bot reads as the second.
    let scope: String
    let entries: [Entry]

    /// A file's path on the bot's machine, which a reference and a request carry (a thread may work in a worktree outside the channel's folder).
    func absolute(_ path: String) -> String { folder.hasSuffix("/") ? folder + path : folder + "/" + path }

    typealias Read = (list: FilesList, tree: FileTree)

    /// The list and its tree from the blob's bytes, or nil for bytes that are no list.
    static func read(_ data: Data) -> Read? {
        guard let list = try? JSONDecoder().decode(FilesList.self, from: data) else { return nil }
        return (list, FileTree(list.entries))
    }
}

/// The folders and files of a list, built from its paths.
struct FileTree: Sendable {
    /// A line of the tree as it is drawn.
    struct Row: Identifiable, Equatable, Sendable {
        enum Kind: Equatable, Sendable {
            case folder(open: Bool)
            case file(size: Int, changed: Bool)
        }

        /// The path from the folder, `/` separated; a folder's ends with one so that it never equals a file's.
        let id: String
        let path: String
        let name: String
        let depth: Int
        let kind: Kind
    }

    private struct Node: Sendable {
        let name: String
        let path: String
        let lower: String
        var children: [Int] = []
        var file: FilesList.Entry?
    }

    private var nodes: [Node] = [Node(name: "", path: "", lower: "")]

    /// An entry with an empty path is skipped; the same path twice is one file.
    init(_ entries: [FilesList.Entry]) {
        var folders: [String: Int] = ["": 0]
        var seen = Set<String>()
        for entry in entries where !entry.path.isEmpty {
            var parent = 0, prefix = ""
            let parts = entry.path.split(separator: "/", omittingEmptySubsequences: true).map(String.init)
            for part in parts.dropLast() {
                prefix += (prefix.isEmpty ? "" : "/") + part
                if let known = folders[prefix] { parent = known; continue }
                nodes.append(Node(name: part, path: prefix, lower: ""))
                nodes[parent].children.append(nodes.count - 1)
                folders[prefix] = nodes.count - 1
                parent = nodes.count - 1
            }
            guard let name = parts.last else { continue }
            let path = parts.joined(separator: "/")
            guard seen.insert(path).inserted else { continue }
            nodes.append(Node(name: name, path: path, lower: path.lowercased(), file: entry))
            nodes[parent].children.append(nodes.count - 1)
        }
        // Folders first, then files, each in Finder's order (`localizedStandardCompare`: case-insensitive, numbers by value); names that compare the same keep a fixed order.
        let all = nodes
        for index in nodes.indices {
            nodes[index].children.sort { a, b in
                let (x, y) = (all[a], all[b])
                if (x.file == nil) != (y.file == nil) { return x.file == nil }
                let order = x.name.localizedStandardCompare(y.name)
                return order == .orderedSame ? x.name < y.name : order == .orderedAscending
            }
        }
    }

    /// How many files the tree holds.
    var count: Int { nodes.reduce(0) { $0 + ($1.file == nil ? 0 : 1) } }

    /// The lines to draw: the folders in `expanded` open, the others closed. A filter (case-insensitive, a substring of the path from the folder) shows the files
    /// that match with the folders above them, every one of them open; blanks around it are ignored.
    func rows(expanded: Set<String>, filter: String) -> [Row] {
        let needle = filter.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        var rows: [Row] = []
        func visit(_ index: Int, depth: Int) {
            let node = nodes[index]
            if let file = node.file {
                if needle.isEmpty || node.lower.contains(needle) {
                    rows.append(Row(id: node.path, path: node.path, name: node.name, depth: depth, kind: .file(size: file.size, changed: file.changed)))
                }
                return
            }
            let open = !needle.isEmpty || expanded.contains(node.path)
            let at = rows.count
            rows.append(Row(id: node.path + "/", path: node.path, name: node.name, depth: depth, kind: .folder(open: open)))
            if open { for child in node.children { visit(child, depth: depth + 1) } }
            if needle.isEmpty ? false : rows.count == at + 1 { rows.removeLast() }
        }
        for child in nodes[0].children { visit(child, depth: 0) }
        return rows
    }
}

/// The words the panel says (design 5, 8 and 9).
enum FilesWords {
    static let hint = "Tick files to add them to your message. Click a name to open it."
    static let update = "Update the bot to see its files here."
    static let unreadable = "The list of files could not be read."
    static let notSent = "The request could not be sent. Refresh to try again."
    static let noMatch = "No file matches."
    static let empty = "This folder has no files."

    static func waiting(_ bot: String) -> String { PanelWords.waiting(bot) }
    static func restarted(_ bot: String) -> String { "\(bot) restarted before sending the list. Refresh to ask again." }
    static func notRead(_ bot: String) -> String { "\(bot) could not read the request. Refresh to ask again." }
    static let words = PanelWords(unreadable: unreadable, notSent: notSent, restarted: { restarted($0) }, notRead: { notRead($0) })
    /// The label of a changed file: what the thread changed, or what is not committed (decision D2).
    static func changed(scope: String) -> String { scope == "thread" ? "Changed in this thread" : "Changed" }
    static func partial(count: Int) -> String { "Showing the first \(count.formatted()) files. The list or its labels are not complete." }
    static func size(_ bytes: Int) -> String { ByteCountFormatter.string(fromByteCount: Int64(bytes), countStyle: .file) }
}
