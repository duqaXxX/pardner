import Foundation
import JavaScriptCore

/// One run of the link, as `forkLink` answers it: the new context, the wire to the main one and its
/// end (design M3, interface 3.7). The contexts' thread's alone.
final class LinkFork: @unchecked Sendable {
    private weak var main: ContextHost?
    private let shell: Shell
    private var events: JSValue?
    private var link: ContextHost?
    private var killed = false
    private let id: Int

    init(main: ContextHost, events: JSValue) {
        self.main = main
        shell = main.shell
        self.events = events
        id = main.nextId()
        main.forks[id] = self
        // A later turn: the script is not evaluated inside the call that forks it, and an end asked
        // for before has run.
        shell.submit { [self] in start() }
    }

    private func start() {
        guard !killed else { return }
        let link = shell.makeContext(.link)
        self.link = link
        link.post = { [weak self] text, beside in self?.toMain(text, beside) }
        link.onFault = { [weak self] in self?.exit() }
        link.enter { link.context?.evaluateScript(shell.linkScript) }
    }

    func post(_ text: String, _ beside: [Carried]) {
        shell.submit { [self] in if !killed { link?.deliver(text, beside) } }
    }

    private func toMain(_ text: String, _ beside: [Carried]) {
        shell.submit { [self] in
            guard !killed, let main, let events, let context = main.context else { return }
            let values = Values(context: context)
            main.enter { events.invokeMethod("message", withArguments: [values.text(text), values.adopt(beside)]) }
        }
    }

    /// The link's own end: an exception it did not catch. Its `exit` follows the messages it sent.
    private func exit() {
        link?.end()
        link = nil
        shell.submit { [self] in
            guard !killed, let main, let events else { return }
            self.events = nil
            main.forks[id] = nil
            main.enter { events.invokeMethod("exit", withArguments: []) }
        }
    }

    /// Nothing of this run reaches the main context after the call returns; the end runs on a later
    /// turn, before the next run starts.
    func kill() {
        guard !killed else { return }
        killed = true
        events = nil
        shell.submit { [self] in
            link?.end()
            link = nil
            main?.forks[id] = nil
        }
    }
}
