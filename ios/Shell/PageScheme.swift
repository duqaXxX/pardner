import WebKit

/// `app://phone/` (design M4): the files of one folder of the app's resources, the desktop's `app`
/// scheme (`desktop/main/scheme.ts`) for the phone's one origin, with a path containment of its own.
final class PageScheme: NSObject, WKURLSchemeHandler {
    /// What a Vite build emits, as the desktop lists it; no other file is served.
    static let types = [
        "html": "text/html; charset=utf-8",
        "js": "text/javascript; charset=utf-8",
        "css": "text/css; charset=utf-8",
        "svg": "image/svg+xml",
        "png": "image/png",
        "jpg": "image/jpeg",
        "jpeg": "image/jpeg",
        "webp": "image/webp",
        "gif": "image/gif",
        "avif": "image/avif",
        "ico": "image/x-icon",
        "woff": "font/woff",
        "woff2": "font/woff2",
        "ttf": "font/ttf",
        "otf": "font/otf",
        "json": "application/json; charset=utf-8",
    ]

    private let folder: String
    private let policy: String

    /// The pages' one origin, `app://phone`, and its two parts.
    static let scheme = "app"
    private static let host = "phone"
    static let origin = "\(scheme)://\(host)"

    /// Whether an origin of these parts is the pages' one, with `port` 0 for none, as WebKit's
    /// security origin says it.
    static func isOrigin(scheme: String?, host: String?, port: Int) -> Bool {
        scheme == Self.scheme && host == Self.host && port == 0
    }

    /// Whether `url` is of that origin: what the scheme serves, and what the view may go to.
    static func isPage(_ url: URL?) -> Bool {
        // A port that is written is refused, 0 too.
        guard let url, url.port == nil else { return false }
        return isOrigin(scheme: url.scheme, host: url.host(percentEncoded: true), port: 0) && url.user(percentEncoded: true) == nil
    }

    /// Serves `folder` with `policy` as the content security policy of every answer.
    init(folder: URL, policy: String) {
        self.folder = folder.path
        self.policy = policy
    }

    /// The whole answer is given here, so no `stop` can come between its parts.
    func webView(_ webView: WKWebView, start task: any WKURLSchemeTask) {
        guard let url = task.request.url else { return task.didFailWithError(URLError(.badURL)) }
        var status = 404, type = "text/plain", body = Data()
        if task.request.httpMethod ?? "GET" == "GET", Self.isPage(url),
           let file = Self.file(under: folder, path: url.path(percentEncoded: true)),
           let known = Self.types[(file as NSString).pathExtension],
           let bytes = try? Data(contentsOf: URL(fileURLWithPath: file)) {
            (status, type, body) = (200, known, bytes)
        }
        let headers = [
            "Content-Type": type,
            "Content-Security-Policy": policy,
            // Invariant 3: nothing of a page stays in a cache.
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
        ]
        task.didReceive(HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers)!)
        task.didReceive(body)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: any WKURLSchemeTask) {}

    /// What a percent-encoded request path names under `folder`, by its real path, or nil for a path that leaves `folder` by a dot segment, an escaped slash or a link. A path
    /// ending in `/` names that folder's `index.html`.
    private static func file(under folder: String, path: String) -> String? {
        guard path.hasPrefix("/") else { return nil }
        var parts = path.dropFirst().split(separator: "/", omittingEmptySubsequences: false).map(String.init)
        if parts.last == "" { parts[parts.count - 1] = "index.html" }
        var names: [String] = []
        for part in parts {
            // Each name is decoded on its own, and looked at as bytes: a combining mark after a
            // slash makes one Character of the two, and the file system still reads the slash.
            guard let name = part.removingPercentEncoding, !name.isEmpty, name != ".", name != "..",
                  !name.utf8.contains(UInt8(ascii: "/")), !name.utf8.contains(0) else { return nil }
            names.append(name)
        }
        // Real paths on both sides: a link inside the folder that points outside it is no file of it.
        guard let root = real(folder), let file = real(root + "/" + names.joined(separator: "/")),
              file.utf8.starts(with: (root + "/").utf8) else { return nil }
        return file
    }

    private static func real(_ path: String) -> String? {
        guard let resolved = realpath(path, nil) else { return nil }
        defer { free(resolved) }
        return String(validatingCString: resolved)
    }
}
