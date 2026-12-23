// What `ios/build-resources.ts` wrote into the app's `built` folder, read at the app's start.
import Foundation

/// Why the app's screen stays empty, each a fixed word of the unified log (`MainLog.start`).
enum StartFault: String, Error {
    case build = "build-missing"
    case scripts = "scripts-missing"
    case dataFolder = "data-folder-failed"
    case pages = "pages-missing"
    case pageView = "page-view-failed"
}

/// The files of the `built` folder; a missing or empty one is thrown as its part's fault.
enum BuiltFiles {
    /// The two context scripts, of the folder the app bundles, if it bundles one.
    static func scripts(_ built: URL?) throws(StartFault) -> ShellScripts {
        guard let built else { throw .build }
        return ShellScripts(main: try text(built, "main.js", .scripts), link: try text(built, "link.js", .scripts))
    }

    /// The folder of the pages, the script their documents start with and their content policy.
    static func pages(_ built: URL) throws(StartFault) -> (folder: URL, script: String, policy: String) {
        let folder = built.appendingPathComponent("pages", isDirectory: true)
        _ = try text(folder, "index.html", .pages)
        return (folder, try text(built, "bridge.js", .pages), try text(built, "policy.txt", .pages))
    }

    private static func text(_ folder: URL, _ name: String, _ fault: StartFault) throws(StartFault) -> String {
        guard let text = try? String(contentsOf: folder.appendingPathComponent(name), encoding: .utf8), !text.isEmpty
        else { throw fault }
        return text
    }
}
