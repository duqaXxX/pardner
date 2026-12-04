// What a ticked item of a panel adds to a message (files and GitHub panels design, section 7): a reference, never bytes. On send the references become text
// appended to the message, so the agent reads the files on its own machine and nothing new travels.
import Foundation

public enum Reference: Hashable, Sendable {
    /// A file, by its absolute path on the bot's machine (a thread may work in a worktree outside the channel's folder).
    case path(String)
    /// A pull request, issue or commit of the GitHub panel: the number, the title and the address gh gave, or the commit's sha and subject.
    case pullRequest(number: Int, title: String, url: String)
    case issue(number: Int, title: String, url: String)
    case commit(sha: String, subject: String)

    /// Where a tick came from: the bot whose machine the path is on, and the folder the list was of (the repository, for the GitHub panel).
    struct Source: Hashable, Sendable {
        let bot: Data
        let folder: String?
    }

    /// What a chip names: the file's own name, `PR #18`, `Issue #4`, or the commit's short sha.
    var name: String {
        switch self {
        case .path(let path): (path as NSString).lastPathComponent
        case .pullRequest(let number, _, _): "PR #\(number)"
        case .issue(let number, _, _): "Issue #\(number)"
        case .commit(let sha, _): String(sha.prefix(7))
        }
    }

    /// The symbol a chip draws.
    var symbol: String {
        switch self {
        case .path: "doc"
        case .pullRequest: "arrow.triangle.pull"
        case .issue: "circle.dotted"
        case .commit: "smallcircle.filled.circle"
        }
    }

    /// The line a GitHub reference adds to a message (design, section 7); nil for a file, which joins the `Files:` line. A title is one line whatever gh gave.
    private var line: String? {
        switch self {
        case .path: nil
        case .pullRequest(let number, let title, let url): Self.titled("Pull request #\(number)", title) + (url.isEmpty ? "" : ": \(url)")
        case .issue(let number, let title, let url): Self.titled("Issue #\(number)", title) + (url.isEmpty ? "" : ": \(url)")
        case .commit(let sha, let subject): Self.titled("Commit \(sha.prefix(7))", subject)
        }
    }

    private static func titled(_ head: String, _ title: String) -> String {
        let one = title.split(whereSeparator: \.isNewline).joined(separator: " ").trimmingCharacters(in: .whitespaces)
        return one.isEmpty ? head : head + " " + one
    }

    /// The lines the references add to a message, nil for none: the files on one line, then each pull request, issue and commit on its own, in the order ticked.
    static func lines(of references: [Reference]) -> String? {
        let paths = references.compactMap { if case .path(let path) = $0 { path } else { nil } }
        let lines = (paths.isEmpty ? [] : ["Files: " + paths.joined(separator: ", ")]) + references.compactMap(\.line)
        return lines.isEmpty ? nil : lines.joined(separator: "\n")
    }
}
