/// The scene's phases, down to the one thing the link needs (design M7): the app came back from the
/// background. `.inactive` alone, as under Control Center, is no leaving (design M7), and
/// at the background nothing is done: iOS suspends the link with the app.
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
