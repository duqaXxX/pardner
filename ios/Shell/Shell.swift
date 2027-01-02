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
    /// None without the app group: then nothing is asked of iOS for notifications (push design 4).
    var push: PushInfo?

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

/// What the app's notifications need.
struct PushInfo: Sendable {
    /// `<app group>/<app>/push` (`AppGroup.pushFolder`).
    let folder: String
    /// The app's bundle identifier.
    let topic: String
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
    /// The device token iOS gave in this run, kept here alone: Apple says never to store it.
    @MainActor private var deviceToken: Data?
    /// iOS's request is on screen.
    @MainActor private var asking = false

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

    /// The app went to the background: the main context has what is not yet written saved (local copy design 6), and `done` is
    /// called once it is, at once where no main context listens. A context that ends meanwhile never calls it.
    func left(done: @escaping @Sendable () -> Void) {
        submit { [self] in
            let listening = hosts.filter { $0.kind == .main && !$0.leaveListeners.isEmpty }
            guard !listening.isEmpty else { return done() }
            for host in listening {
                host.call(\.leaveListeners) { values in [values.function { v, _ in done(); return v.undefined }] }
            }
        }
    }

    /// Tells the main context what iOS says of the app's notifications (push design 4), and asks for the token once they
    /// are allowed: at each `.active`, since a person changes them in Settings and iOS says nothing of it.
    @MainActor func readNotifications() async {
        guard let push = info.push else { return }
        let permission = await seams.system.notificationPermission()
        if permission == .allowed, deviceToken == nil { seams.system.registerForRemoteNotifications() }
        let token = deviceToken
        submit { [self] in
            for host in hosts where host.kind == .main {
                host.call(\.notificationListeners) { [MainHostObject.notifications(permission, token: token, topic: push.topic, $0)] }
            }
        }
    }

    /// Shows iOS's request, which the main context asks for, and tells what was answered. With no answer (the app was
    /// not active) nothing is told: the main context would ask again at once, and the next `.active` tells it.
    @MainActor func askNotifications() async {
        guard info.push != nil, !asking else { return }
        asking = true
        defer { asking = false }
        await seams.system.requestNotifications()
        if await seams.system.notificationPermission() != .notAsked { await readNotifications() }
    }

    @MainActor func registered(deviceToken: Data) async {
        self.deviceToken = deviceToken
        await readNotifications()
    }

    /// Tells the main context of a tap on a notification that carries `envelope` (push design 9).
    func tapped(envelope: Data) {
        submit { [self] in
            for host in hosts where host.kind == .main {
                host.call(\.tapListeners) { values in (try? values.bytes(envelope)).map { [$0] } ?? [] }
            }
        }
    }

    /// Whether the main context says that the thread of a notification under `thread`, iOS's thread identifier, is on
    /// screen (push design 10).
    @MainActor func shows(thread: String) async -> Bool {
        await withCheckedContinuation { continuation in
            submit { [self] in
                var shown = false
                for host in hosts where host.kind == .main {
                    for listener in host.presentListeners {
                        host.enter {
                            let said = listener.call(withArguments: [Values(context: host.context!).text(thread)])
                            shown = said?.toBool() == true || shown
                        }
                    }
                }
                continuation.resume(returning: shown)
            }
        }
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
