import Foundation

/// The one thread both contexts run on (design M3), with a run loop: a `JSVirtualMachine` does its
/// deferred work on the run loop of the thread that made it, and a dispatch queue promises none
/// (`JSVirtualMachine.h`). A block submitted here runs alone, in the order submitted.
final class ContextThread: Thread, @unchecked Sendable { // sound: `loop` is set before `start()` returns, `stopping` is this thread's
    private let ready = DispatchSemaphore(value: 0)
    private let done = DispatchSemaphore(value: 0)
    private var loop: CFRunLoop?
    private var stopping = false

    override init() {
        super.init()
        name = "pardner.contexts"
        qualityOfService = .userInitiated // the pages wait on it
        stackSize = 4 << 20 // a secondary thread's 512 KB is under what Node gives the same code
    }

    override func start() {
        super.start()
        ready.wait()
    }

    override func main() {
        loop = CFRunLoopGetCurrent()
        var context = CFRunLoopSourceContext()
        CFRunLoopAddSource(loop, CFRunLoopSourceCreate(nil, 0, &context), .defaultMode) // keeps the loop alive
        ready.signal()
        while !stopping {
            _ = autoreleasepool { CFRunLoopRunInMode(.defaultMode, 1e10, false) }
        }
        done.signal()
    }

    func submit(_ block: @escaping @Sendable () -> Void) {
        CFRunLoopPerformBlock(loop, CFRunLoopMode.defaultMode.rawValue) { autoreleasepool(invoking: block) }
        CFRunLoopWakeUp(loop)
    }

    /// Ends the loop after the blocks already submitted, and waits for it.
    func finish() {
        submit {
            self.stopping = true
            CFRunLoopStop(CFRunLoopGetCurrent())
        }
        if Thread.current !== self { done.wait() }
    }
}
