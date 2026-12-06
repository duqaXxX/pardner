// An opening asked from outside the main window (menu bar item design 3.2): the menu bar panel's row and a notification's click. The window's channel, thread and panel stay its own state;
// this carries one request to it.
import Observation

@MainActor @Observable
public final class Navigation {
    /// What to open: a thread with its channel, and whether the channel shows as well (`#channel` on a row), as the board's `Go to #channel` does it.
    struct Opening: Equatable {
        let place: ThreadPlace
        var inChannel = false
    }

    /// The opening asked: set by the panel or a notification, applied by the main window as a board row's opening is (also when the window appears for it), then set to nil by the window.
    var pending: Opening?

    public init() {}
}
