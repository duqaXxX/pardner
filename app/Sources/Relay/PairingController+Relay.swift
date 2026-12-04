// The relay's address of a paired Mac (connection notices design 4.3, #102): the one value of the pairing the person may change, since the key is what
// identifies the relay. It runs on the devices queue, so no act that waits on the link saves an older copy over it.
import Foundation

/// The address could not be written: the connection stays as it was and the phase is the fault `save` set.
struct RelayAddressNotSaved: Error, CustomStringConvertible {
    let description = "the pairing could not be written"
}

extension PairingController {
    /// Keeps `text` (`host:port`, the pairing's own rule) as the relay's address and starts the connection again on it; the same address does nothing, in any
    /// letter case of the host name. Throws `PairingInputError.address` for text that does not read and `.notReady` when this Mac is not paired, now or by the time
    /// the change has its turn or the old connection has ended, with nothing started. A write that fails throws `RelayAddressNotSaved` and the connection stays; a
    /// connection that does not start throws its own error after the phase is `fault(.failed)`, whose Retry reads the address from the file.
    public func changeRelayAddress(_ text: String) async throws {
        guard case .paired = phase else { throw PairingInputError.notReady }
        guard let (typed, port) = Self.hostAndPort(text.trimmingCharacters(in: .whitespacesAndNewlines)) else { throw PairingInputError.address }
        let host = Self.dnsLowercased(typed)
        try await serially {
            // A removal or a put-back may have come while this waited: as `confirmAdd`, the stage and the phase are read again inside the turn, `stored` with them.
            guard case .paired = phase, var state = stored, state.stage == .paired else { throw PairingInputError.notReady }
            guard (host, port) != (Self.dnsLowercased(state.relay.host), state.relay.port) else { return }
            (state.relay.host, state.relay.port) = (host, port)
            guard save(state) else { throw RelayAddressNotSaved() } // the fault `save` shows, and the connection stays as it was
            await stopConnection()
            // The stop gave the actor up: a removal or the app's quit may have come in the gap, and what it set stays.
            guard case .paired = phase, !isShutDown else { throw PairingInputError.notReady }
            do {
                try await startConnection(state, enrolment: nil)
            } catch {
                // The address is on disk: Retry starts from it.
                phase = .fault(.failed, Problem.sentence("Pardner could not connect to the relay", error, next: PairingPhase.retryAdvice))
                throw error
            }
        }
    }

    /// A host name is case-insensitive and kept lowercased; an IPv6 literal (it holds a colon) is left as typed.
    private static func dnsLowercased(_ host: String) -> String { host.contains(":") ? host : host.lowercased() }
}
