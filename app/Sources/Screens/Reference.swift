// What a ticked item of a panel adds to a message (files and GitHub panels design, section 7): a reference, never bytes. On send the references become text
// appended to the message, so the agent reads the files on its own machine and nothing new travels.
import Foundation

public enum Reference: Hashable, Sendable {
    /// A file, by its absolute path on the bot's machine (a thread may work in a worktree outside the channel's folder).
    case path(String)

    /// Where a tick came from: the bot whose machine the path is on, and the folder the list was of.
    struct Source: Hashable, Sendable {
        let bot: Data
        let folder: String?
    }

    /// What a chip names: the file's own name.
    var name: String {
        switch self {
        case .path(let path): (path as NSString).lastPathComponent
        }
    }

    /// The lines the references add to a message, nil for none.
    static func lines(of references: [Reference]) -> String? {
        let paths = references.compactMap { if case .path(let path) = $0 { path } else { nil } }
        return paths.isEmpty ? nil : "Files: " + paths.joined(separator: ", ")
    }
}
