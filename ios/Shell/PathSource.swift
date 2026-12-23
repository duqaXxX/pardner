import Foundation
import Network

/// The system's news of the network path.
protocol PathSource: Sendable {
    /// Calls `update` with whether the path is usable, the state at the start first; returns the stop.
    func start(_ update: @escaping @Sendable (Bool) -> Void) -> @Sendable () -> Void
}

struct SystemPathSource: PathSource {
    func start(_ update: @escaping @Sendable (Bool) -> Void) -> @Sendable () -> Void {
        let monitor = NWPathMonitor()
        monitor.pathUpdateHandler = { update($0.status == .satisfied) }
        monitor.start(queue: DispatchQueue(label: "pardner.path"))
        return { monitor.cancel() }
    }
}
