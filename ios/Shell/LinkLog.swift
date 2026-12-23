import os

/// The link's log (interface 3.6): words from this closed list and nothing else, so that no line can
/// carry an argument, a payload, a key, a name or a path. A test holds it to `app/link/log.ts`.
enum LinkLog {
    static let words: Set<String> = [
        "link-store-restarted", "link-ids-short", "outbox-restarted", "store-write-failed", "outbox-write-failed",
        "dial-failed", "relay-other-key", "relay-certificate-unread", "connection-dropped", "give-back-refused",
        "channel-unreadable", "call-failed", "listener-failed", "network-unread",
    ]

    /// To the unified log, readable there: the words are fixed.
    static let unified: @Sendable (String) -> Void = { word in
        Logger(subsystem: "io.github.duqaxxx.pardner.ios", category: "link").notice("\(word, privacy: .public)")
    }
}

/// The log of what is outside the link's list, the main context's and the app's start: one fixed
/// line each, under its own category.
enum MainLog {
    static let start: @Sendable (StartFault) -> Void = { fault in
        Logger(subsystem: "io.github.duqaxxx.pardner.ios", category: "main").notice("\(fault.rawValue, privacy: .public)")
    }
    static let fault: @Sendable () -> Void = {
        Logger(subsystem: "io.github.duqaxxx.pardner.ios", category: "main").notice("main-exception")
    }
}
