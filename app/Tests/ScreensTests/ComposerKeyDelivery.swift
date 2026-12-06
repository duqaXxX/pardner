// How the composer's key tests deliver a key: as the application does to its key window.
import AppKit

extension NSWindow {
    /// Delivers `event` as `NSApplication.sendEvent` does to its key window: the window's views are offered a key press with a modifier first, as a key equivalent
    /// (`performKeyEquivalent`, then the menu bar), and the first responder gets it as a key down when none takes it (Cocoa Event Handling Guide, "Handling Key Events"
    /// and "The Path of Key Events", read 2026-12-06; the reference pages of `NSApplication.sendEvent` and `NSWindow.sendEvent` say nothing of the order). The event goes
    /// through the queue, so that `NSApp.currentEvent` is the key press, as a field's delegate reads it.
    ///
    /// The test window is never the key window of the process that runs the tests (`isKeyWindow` stays false after `makeKeyAndOrderFront`, measured 2026-12-06 on
    /// macOS 27.2), and `NSApp.sendEvent` and `NSWindow.sendEvent` then deliver a key press as a key down alone, whatever its modifier. So the key equivalent step is
    /// played here on the window, and the main menu, which a test process has none of, is not.
    @MainActor
    func deliverKey(_ event: NSEvent) {
        NSApp.postEvent(event, atStart: true)
        guard let next = NSApp.nextEvent(matching: .any, until: Date().addingTimeInterval(1), inMode: .default, dequeue: true) else { return }
        let modifiers = next.modifierFlags.intersection(.deviceIndependentFlagsMask).subtracting([.capsLock, .numericPad, .function])
        if !modifiers.isEmpty, performKeyEquivalent(with: next) { return }
        sendEvent(next)
    }
}
