import Foundation
import os

/// What the main context is told of the app (`MainHost.info`).
struct AppInfo: Sendable {
    /// Absolute, made before the context starts.
    let data: String
    /// "release" or "dev".
    let set: String
    let version: String
    let build: String?
    let deviceName: String
    /// The camera can scan a QR code.
    var scans = false

    /// The link takes a name of 1 to 256 UTF-16 units (`ownName`, `app/link-wire.ts`).
    static func name(_ name: String) -> String {
        var cut = ""
        for character in name {
            if cut.utf16.count + character.utf16.count > 256 { break }
            cut.append(character)
        }
        return cut.isEmpty ? "iPhone" : cut
    }
}

/// The two scripts Vite builds from `app/` (design M3).
struct ShellScripts: Sendable {
    let main: String
    let link: String
}

/// What the shell takes from the system, which a test gives its own of.
struct ShellSeams: Sendable {
    var enclave: any EnclaveBackend = systemEnclave()
    var log: @Sendable (String) -> Void = LinkLog.unified
    var mainFault: @Sendable () -> Void = MainLog.fault
    var paths: any PathSource = SystemPathSource()
    var system: any PhoneSystem = NoSystem()
    var flush: DiskFlush = Disk.fullFlush
}

/// The shell of the two contexts: their thread, the store locks and the contexts alive.
final class Shell: @unchecked Sendable { // sound: the state below the locks is the contexts' thread's alone
    let info: AppInfo
    let seams: ShellSeams
    private let scripts: ShellScripts?
    private let thread = ContextThread()
    private let protectedData = OSAllocatedUnfairLock(initialState: true)
    private let stopped = OSAllocatedUnfairLock(initialState: false)
    let locks = StoreLocks()
    private typealias PageOutlet = (send: @Sendable (Int, String, String) -> Void, renew: @Sendable () -> Void)
    /// What sends an event to the page's view and makes another; none until a view is joined (`PageBridge`).
    private let pageOutlet = OSAllocatedUnfairLock<PageOutlet?>(initialState: nil)
    private(set) var hosts: [ContextHost] = []

    init(info: AppInfo, scripts: ShellScripts?, seams: ShellSeams = ShellSeams()) {
        self.info = info
        self.scripts = scripts
        self.seams = seams
    }

    /// Starts the thread, and the main context with its script.
    func start() {
        thread.start()
        guard let scripts else { return }
        submit { [self] in
            let main = makeContext(.main)
            main.enter { main.context?.evaluateScript(scripts.main) }
        }
    }

    var linkScript: String { scripts?.link ?? "" }

    /// Runs `block` on the contexts' thread, in turn; dropped once the shell is stopped.
    func submit(_ block: @escaping @Sendable () -> Void) {
        stopped.withLock { if !$0 { thread.submit(block) } }
    }

    /// Runs `body` on the contexts' thread and waits for it. Not after `stop()`.
    func sync<T>(_ body: @escaping () -> T) -> T {
        if Thread.current === thread { return body() }
        precondition(!stopped.withLock { $0 }, "the shell is stopped") // the wait would never end
        let done = DispatchSemaphore(value: 0)
        nonisolated(unsafe) var result: T?
        nonisolated(unsafe) let work = body
        submit {
            result = work()
            done.signal()
        }
        done.wait()
        return result!
    }

    /// Ends every context and the thread. A second call does nothing.
    func stop() {
        if stopped.withLock({ $0 }) { return }
        sync { [self] in for host in hosts { host.end() } }
        if stopped.withLock({ let was = $0; $0 = true; return was }) { return }
        thread.finish()
    }

    /// On the contexts' thread: a context with its own host object (`linkHost` or `mainHost`).
    func makeContext(_ kind: ContextKind) -> ContextHost {
        let host = ContextHost(shell: self, kind: kind)
        hosts.append(host)
        switch kind {
        case .link: LinkHostObject.install(host)
        case .main:
            MainHostObject.install(host)
            // As Electron's main process: an uncaught throw is told and the context goes on. A fixed
            // word, since its message could hold anything.
            host.onFault = { [seams] in seams.mainFault() }
        }
        return host
    }

    func ended(_ host: ContextHost) { hosts.removeAll { $0 === host } }

    /// The app is active again after it was in the background (design M7).
    func returned() {
        submit { [self] in for host in hosts where host.kind == .main { host.call(\.returnListeners) } }
    }

    /// Protected data is readable, or the app became active (design M10).
    func readable() {
        submit { [self] in for host in hosts where host.kind == .main { host.call(\.readableListeners) } }
    }

    func connectPage(send: @escaping @Sendable (_ view: Int, _ event: String, _ text: String) -> Void, renew: @escaping @Sendable () -> Void) {
        pageOutlet.withLock { $0 = (send, renew) }
    }

    func sendToPage(_ view: Int, _ event: String, _ text: String) {
        pageOutlet.withLock { $0 }?.send(view, event, text)
    }

    func renewPage() {
        pageOutlet.withLock { $0 }?.renew()
    }

    /// Kept by the app from `UIApplication`'s notifications, read by the disk on the contexts' thread.
    func setProtectedData(available: Bool) { protectedData.withLock { $0 = available } }
    var protectedDataAvailable: Bool { protectedData.withLock { $0 } }
}
