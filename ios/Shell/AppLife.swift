/// The scene's phases, down to the app's return from the background (design M7). `.inactive` alone, as under
/// Control Center, is no leaving, and at the background the link stays open: iOS suspends it with the app.
struct AppLife {
    enum Phase { case active, inactive, background }
    private var left = false

    /// Whether entering `phase` is a return.
    mutating func entered(_ phase: Phase) -> Bool {
        if phase == .background { left = true }
        guard phase == .active, left else { return false }
        left = false
        return true
    }
}
