// The Relay pane's edit (connection notices design 4.3): the address being typed and the sentence of the last refusal. What the pane shows (the address,
// the key, the state) is the link model's; the rule that reads an address, and the change itself, are the controller's.
import Foundation
import Observation
import Relay

@MainActor @Observable
public final class RelayPaneModel {
    /// The field is open on an address being changed.
    public private(set) var editing = false
    public var text = ""
    public private(set) var problem: String?
    /// A change is with the controller: Save asks for nothing more until it answers.
    public private(set) var saving = false
    /// Which edit an answer belongs to: the window closing, a change of pane and a reset end the edit, and an answer that arrives after it is no concern of the next.
    private var ticket = 0

    /// The call the pane makes, over the controller; a test gives its own.
    @ObservationIgnored var change: (String) async throws -> Void

    init(controller: PairingController?) {
        guard let controller else { change = { _ in }; return }
        change = { try await controller.changeRelayAddress($0) }
    }

    /// The same words the pairing's forms say for an address that does not read.
    static let addressProblem = "Enter host:port, with a port from 1 to 65535. No scheme, no path."

    /// Opens the field on `current`, the address in use.
    func edit(current: String) {
        guard !editing else { return }
        (text, problem, editing) = (current, nil, true)
    }

    func cancel() { clear() }

    /// Ends the edit, and any answer still to come for it.
    func clear() {
        ticket += 1
        (editing, text, problem, saving) = (false, "", nil, false)
    }

    /// Asks the controller to change the address to `text`; the edit closes when it is taken, and stays with a sentence when it is not.
    func save() async {
        guard editing, !saving else { return }
        let (asked, typed, change) = (ticket, text, self.change)
        saving = true
        do {
            try await change(typed)
            if asked == ticket { clear() }
        } catch {
            guard asked == ticket else { return }
            saving = false
            problem = (error as? PairingInputError) == .address ? Self.addressProblem : "Pardner cannot change the address now."
        }
    }
}
