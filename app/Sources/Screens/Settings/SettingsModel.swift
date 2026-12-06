// The Settings panel's state (settings design 2.1): which pane is open, nil while the window is closed. The panes' own state stays in their models.
import Foundation
import Observation
import Relay

@MainActor @Observable
public final class SettingsModel {
    public enum Pane: String, CaseIterable, Identifiable {
        case general = "General", profile = "Profile", devices = "Devices", relay = "Relay", bots = "Bots", notifications = "Notifications"
        public var id: String { rawValue }
    }

    /// The pane shown; nil while the window is closed.
    public private(set) var pane: Pane?
    /// The Devices model, the Devices pane's own state: choosing another pane leaves it open, so a pairing string being checked is still there on
    /// return; the window closes it with itself, and a phase change resets it through `reset()`.
    let devices: DevicesModel
    /// The Profile pane's edit, kept through a change of pane as Devices' is, and cleared with the window.
    let profile: ProfileModel
    /// The Relay pane's address edit: it goes when the pane is left, with the window and with a reset.
    let relay: RelayPaneModel
    /// The notifier, whose `access` the Notifications pane reads for the line shown when macOS refuses (set by `PairingModel`).
    @ObservationIgnored weak var notifier: SessionNotifier?

    public init(devices: DevicesModel, controller: PairingController? = nil) { (self.devices, profile, relay) = (devices, ProfileModel(controller: controller), RelayPaneModel(controller: controller)) }

    /// Shows the Settings window, set once from the main scene. `open` calls it on every request: an open window comes to the front. While it
    /// is nil (the main scene has not appeared) `open` changes nothing, so no pane is held with no window to show it.
    @ObservationIgnored public var present: (() -> Void)?

    /// Shows `pane`, opening the window when it is closed. Every change of pane goes through here; leaving Profile commits the name (person profile design 8.4, trigger 3).
    public func open(_ pane: Pane) {
        guard let present else { return }
        if self.pane == .profile, pane != .profile { profile.commitName() }
        if self.pane == .relay, pane != .relay { relay.clear() }
        if self.pane == nil { epoch += 1 }
        self.pane = pane
        if pane == .devices || pane == .bots { devices.open() }
        if pane == .profile { profile.open() }
        present()
    }

    /// Which showing of the window this is: it changes when a pane opens over none.
    private(set) var epoch = 0

    /// The window closed: ends the pane it showed, and not a newer one opened since.
    func close(ifEpoch shown: Int) {
        if shown == epoch { close() }
    }

    /// Closes the window, and the add and remove pages with it (back to the lists); a name typed in Profile is committed first (design 8.4, trigger 5), and then its edits go.
    /// After a reset the edits are gone already, so the window's `onDisappear` commits nothing into the ended pairing.
    public func close() {
        profile.commitName()
        pane = nil
        devices.close()
        profile.clear()
        relay.clear()
    }

    /// The Settings window stopped being key: a name typed in Profile is committed (design 8.4, trigger 4).
    public func windowResignedKey() { profile.commitName() }

    /// Escape in the window: a page other than the list goes back when the open pane is the one that opened it, anything else closes the window.
    public func escape() {
        if let pane, devices.page != .list, devices.owner == pane { devices.back() } else { close() }
    }

    /// The pairing ended or the Mac is not paired: the window's pane and the Devices model's half-made acts go.
    func reset() {
        pane = nil
        devices.reset()
        profile.reset()
        relay.clear()
    }
}
