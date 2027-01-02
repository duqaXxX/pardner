import Foundation
import JavaScriptCore

enum ContextKind: Sendable { case main, link }

/// One context and what it holds: its timers, sockets, network watches, folders and callbacks. The
/// object is the context's token (design M3): once ended, its host methods answer a refusal or do
/// nothing, and no callback of it runs. Every member is the contexts' thread's alone.
final class ContextHost: @unchecked Sendable {
    unowned let shell: Shell
    let kind: ContextKind
    private(set) var context: JSContext?
    private(set) var ended = false
    private var faulted = false
    /// An exception the context did not catch, told after the entry that raised it.
    var onFault: (() -> Void)?

    private var serial = 0
    var folders: [Int: HeldFolder] = [:]
    var sockets: [Int: DialedSocket] = [:]
    private var timers: [Int: (deadline: ContinuousClock.Instant, fire: JSValue, sleep: Task<Void, Never>)] = [:]
    private var watches: [Int: (changed: JSValue, first: Bool, stop: @Sendable () -> Void)] = [:]
    var returnListeners: [JSValue] = []
    var leaveListeners: [JSValue] = []
    var readableListeners: [JSValue] = []
    var notificationListeners: [JSValue] = []
    var tapListeners: [JSValue] = []
    var presentListeners: [JSValue] = []
    var forks: [Int: LinkFork] = [:]
    /// The main context's listener of the page (`PageHost.listen`).
    var pageEvents: JSValue?
    /// The `done` of each ask of the system that has not answered.
    private var asks: [Int: JSValue] = [:]

    // The link's end of the wire.
    var receiver: JSValue?
    private var inbox: [(text: String, beside: [Carried])] = []
    var post: ((String, [Carried]) -> Void)?

    init(shell: Shell, kind: ContextKind) {
        self.shell = shell
        self.kind = kind
        // A machine of its own: ending the context frees its heap.
        let context = JSContext(virtualMachine: JSVirtualMachine())!
        context.name = kind == .main ? "main" : "link"
        context.exceptionHandler = { [weak self] _, _ in self?.faulted = true }
        self.context = context
    }

    /// This host while its context is live: every host method reaches it through this alone, so that
    /// an ended context is refused in one way (design M3, interface R9).
    var live: ContextHost? { ended ? nil : self }

    func nextId() -> Int {
        serial += 1
        return serial
    }

    /// One outermost call into the context: its promise jobs run when it returns.
    func enter(_ body: () -> Void) {
        guard !ended else { return }
        body()
        if faulted {
            faulted = false
            onFault?()
        }
    }

    /// Calls each listener of a list, one entry each.
    func call(_ listeners: KeyPath<ContextHost, [JSValue]>, _ arguments: (Values) -> [JSValue] = { _ in [] }) {
        for listener in self[keyPath: listeners] { enter { listener.call(withArguments: arguments(Values(context: self.context!))) } }
    }

    /// Design M3, in this order: the token is revoked, the timers cancelled, the sockets closed and
    /// their callbacks dropped, the network watches removed, the descriptors closed, and the locks
    /// released last.
    func end() {
        guard !ended else { return }
        ended = true
        for timer in timers.values { timer.sleep.cancel() }
        timers = [:]
        for socket in sockets.values { socket.relay.cancel() }
        sockets = [:]
        for watch in watches.values { watch.stop() }
        watches = [:]
        for fork in forks.values { fork.kill() }
        forks = [:]
        returnListeners = []
        leaveListeners = []
        readableListeners = []
        notificationListeners = []
        tapListeners = []
        presentListeners = []
        pageEvents = nil
        asks = [:]
        receiver = nil
        inbox = []
        post = nil
        for folder in folders.values { folder.closeDescriptor() }
        for folder in folders.values { shell.locks.release(folder.key) }
        folders = [:]
        onFault = nil
        context?.exceptionHandler = nil
        context = nil
        shell.ended(self)
    }

    // MARK: timers

    /// `fire` once, not before about `ms` from now. A delay under 1 ms or over 2^31 - 1 is 1 ms, as
    /// in Node's `setTimeout`.
    func timer(_ ms: Double, _ fire: JSValue) -> Int {
        let id = nextId()
        let deadline = ContinuousClock.now.advanced(by: .seconds((ms >= 1 && ms <= 2_147_483_647 ? ms : 1) / 1000))
        let sleep = Task { [weak self, shell] in
            // The continuous clock counts sleep: a deadline passed during a sleep fires at the wake.
            try? await Task.sleep(until: deadline, clock: .continuous)
            if Task.isCancelled { return }
            shell.submit { [weak self] in self?.fireTimers(through: id) }
        }
        timers[id] = (deadline, fire, sleep)
        return id
    }

    func cancelTimer(_ id: Int) {
        timers.removeValue(forKey: id)?.sleep.cancel()
    }

    /// The timer `id` and every one due before it, in the order of their deadlines: two tasks may
    /// wake in either order. Not private: a test takes that order into its own hands.
    func fireTimers(through id: Int) {
        guard let last = timers[id]?.deadline else { return }
        let due = timers.filter { ($0.value.deadline, $0.key) <= (last, id) }
            .sorted { ($0.value.deadline, $0.key) < ($1.value.deadline, $1.key) }
        for (id, _) in due {
            guard let timer = timers.removeValue(forKey: id) else { continue } // cancelled by one before it
            timer.sleep.cancel()
            enter { timer.fire.call(withArguments: []) }
        }
    }

    // MARK: the system

    /// What an ask of the system answers: the arguments of its `done`, made on the contexts' thread.
    typealias Answer = @Sendable (Values) -> [Any]

    /// Runs `run` off this thread and calls `done` with its answer, on a later turn; an ended
    /// context's `done` is not called.
    func ask(_ done: JSValue, _ run: (_ answer: @escaping @Sendable (@escaping Answer) -> Void) -> Void) {
        let id = nextId()
        asks[id] = done
        run { [weak self, shell] arguments in
            shell.submit { [weak self] in
                guard let self, let done = asks.removeValue(forKey: id) else { return }
                enter { done.call(withArguments: arguments(Values(context: self.context!))) }
            }
        }
    }

    // MARK: the network

    func watchNetwork(_ changed: JSValue) -> Int {
        let id = nextId()
        let stop = shell.seams.paths.start { [weak self, shell] satisfied in
            shell.submit { [weak self] in self?.path(id, satisfied: satisfied) }
        }
        watches[id] = (changed, true, stop)
        return id
    }

    func stopWatching(_ id: Int) {
        watches.removeValue(forKey: id)?.stop()
    }

    /// The first update is the state at the start, not news (as `RelayConnection.swift` took it).
    private func path(_ id: Int, satisfied: Bool) {
        guard let watch = watches[id] else { return }
        if watch.first {
            watches[id]?.first = false
        } else if satisfied {
            enter { watch.changed.call(withArguments: []) }
        }
    }

    // MARK: the wire

    /// A message for this context, held until it listens and delivered in order, on a later turn.
    func deliver(_ text: String, _ beside: [Carried]) {
        guard !ended else { return }
        inbox.append((text, beside))
        pump()
    }

    /// Takes the receiver; `false` when there is one already.
    func listen(_ receive: JSValue) -> Bool {
        guard receiver == nil else { return false }
        receiver = receive
        for _ in inbox { pump() }
        return true
    }

    private func pump() {
        shell.submit { [weak self] in
            guard let self, let receiver, !inbox.isEmpty else { return }
            let (text, beside) = inbox.removeFirst()
            let values = Values(context: self.context!)
            enter { receiver.call(withArguments: [values.text(text), values.adopt(beside)]) }
        }
    }
}
