// The state of the app's link to the relay as the sidebar's light draws it (connection lights design 2.2): the controller's `light`, followed, and the
// bots the relay says are connected (`present`, design 3.4) that each bot's light draws. The controller decides each state; this holds the latest for
// the views, and for #180's menu bar item, which will read the same model.
import DesignSystem
import Foundation
import Observation
import Relay
import SwiftUI

/// A bot as its light shows it (connection lights design 3.4, 7.3).
public enum BotLight: Sendable, Equatable {
    case online, offline
    /// The relay light is not green, or no `present` has come on this connection.
    case unknown
}

@MainActor @Observable
public final class LinkModel {
    /// The light as last heard: the one a fixed model was given, else the controller's, and `.reconnecting` until `start()` has read it.
    public private(set) var light: LinkLight
    /// The newest raw `present` of the connection (the ids the relay says are connected); nil is unknown. Not filtered: `botLight(_:)` is asked for the bots the device log lists.
    public private(set) var present: Set<Data>?

    private let source: (current: @Sendable () async -> LinkLight, changes: AsyncStream<LinkLight>,
                         presentNow: @Sendable () async -> Set<Data>?, presents: AsyncStream<Set<Data>?>)?
    private var watching: [Task<Void, Never>] = []

    /// A model that follows `controller`'s light and set of connected bots once `start()` runs.
    public convenience init(controller: PairingController) {
        self.init(current: { await controller.light }, changes: controller.lights, presentNow: { await controller.present }, presents: controller.presents)
    }

    /// A model with a fixed light and no controller: what the screenshot tool and the previews draw.
    public init(light: LinkLight = .reconnecting, present: Set<Data>? = nil) { (self.light, self.present, source) = (light, present, nil) }

    init(current: @escaping @Sendable () async -> LinkLight, changes: AsyncStream<LinkLight>,
         presentNow: @escaping @Sendable () async -> Set<Data>? = { nil }, presents: AsyncStream<Set<Data>?> = AsyncStream { $0.finish() }) {
        (light, present, source) = (.reconnecting, nil, (current, changes, presentNow, presents))
    }

    /// The light of the bot `id`, which the caller takes from the device log's active bots: an id the log does not name is never asked, so the raw set can hold
    /// one that arrived before its entry and it shows once the entry is read. A relay light that is not green, or no `present` yet, says nothing.
    public func botLight(_ id: Data) -> BotLight {
        guard light == .connected, let present else { return .unknown }
        return present.contains(id) ? .online : .offline
    }

    /// Follows the controller's light and set; their first values are read at once, as the streams yield changes only. The loops end when the model is gone.
    func start() {
        guard let source, watching.isEmpty else { return }
        watching = [
            Task { [weak self] in
                let first = await source.current()
                self?.light = first
                for await next in source.changes {
                    guard let model = self else { return }
                    model.light = next
                }
            },
            Task { [weak self] in
                let first = await source.presentNow()
                self?.present = first
                for await next in source.presents {
                    guard let model = self else { return }
                    model.present = next
                }
            },
        ]
    }
}

extension EnvironmentValues {
    /// The link's model, for the lights drawn in the composer and in Settings; nil where there is no pairing, which draws no light.
    @Entry public var link: LinkModel?
}

/// A round light of `LinkDot.size` with a word on hover and for VoiceOver.
struct LightDot: View {
    let colour: Color
    let word: String

    var body: some View {
        Circle().fill(colour).frame(width: LinkDot.size, height: LinkDot.size)
            .help(word)
            .accessibilityElement(children: .ignore).accessibilityLabel(word)
    }
}

/// The light's dot: 8 points, in the sidebar's own colours, with the state's word on hover and for VoiceOver.
struct LinkDot: View {
    let light: LinkLight
    static let size: CGFloat = 8

    static func word(_ light: LinkLight) -> String {
        switch light {
        case .connected: "Connected"
        case .reconnecting: "Reconnecting…"
        case .unreached, .ended: "Not connected"
        }
    }

    static func colour(_ light: LinkLight) -> Color {
        switch light {
        case .connected: PardnerColor.sideLightOn
        case .reconnecting: PardnerColor.sideLightWait
        case .unreached, .ended: PardnerColor.sideLightOff
        }
    }

    var body: some View { LightDot(colour: Self.colour(light), word: Self.word(light)) }
}

/// A bot's dot, the same shape: green `Online`, red `Offline`, grey `Unknown` (connection lights design 7.3).
struct BotDot: View {
    let light: BotLight

    static func word(_ light: BotLight) -> String {
        switch light {
        case .online: "Online"
        case .offline: "Offline"
        case .unknown: "Unknown"
        }
    }

    /// The relay light's green and red; the grey is the muted text colour, which reads on both appearances' grounds.
    static func colour(_ light: BotLight) -> Color {
        switch light {
        case .online: PardnerColor.sideLightOn
        case .offline: PardnerColor.sideLightOff
        case .unknown: PardnerColor.muted
        }
    }

    var body: some View { LightDot(colour: Self.colour(light), word: Self.word(light)) }
}

/// The dot of the bot `id` from the environment's model; nothing where there is no pairing.
struct BotLightDot: View {
    let id: Data
    @Environment(\.link) private var link

    var body: some View {
        if let link { BotDot(light: link.botLight(id)) }
    }
}

extension View {
    /// The bot `id`'s light on the corner of its avatar, ringed in the ground the avatar stands on so that it reads apart from the picture; `shown` false draws none.
    func botLight(_ id: Data, ground: Color, shown: Bool = true) -> some View {
        overlay(alignment: .bottomTrailing) {
            if shown { BotLightDot(id: id).overlay(Circle().stroke(ground, lineWidth: 1.5)).offset(x: 3, y: 3) }
        }
    }
}
