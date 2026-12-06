// The menu bar item's icon (menu bar item design 2.1, variant B of the prototype): the mascot whose face tells the state, a coloured dot and the count of sessions that wait.
// The label is a SwiftUI stack of a template image, a `Circle` and a `Text`: the probe (design 5, P1 and P2) measured that `MenuBarExtra` redraws it when the state changes and keeps the dot's colour,
// which an AppKit status item with the same image did not.
import AppKit
import Conversation
import Relay
import SwiftUI

/// The General pane's `Menu bar item` value and the scene's `isInserted:`: the item is in the menu bar until the owner turns it off, or drags it out.
public enum MenuBarSetting {
    public static let storageKey = "menuBarItem"
}

public struct MenuBarIcon: View {
    /// What the mascot's face says.
    enum Face { case open, dots, closed }

    /// The dot's colour for a state, which follows the bar's look.
    enum Dot {
        case waiting, running

        /// A dynamic colour: the light value on a light bar, the dark one on a dark bar (`#A9321F` and `#EE8B7A`, `#2A56A6` and `#7FA9F0`).
        var color: NSColor {
            let (light, dark): (UInt32, UInt32) = self == .waiting ? (0xA9321F, 0xEE8B7A) : (0x2A56A6, 0x7FA9F0)
            return NSColor(name: nil) { appearance in
                let hex = appearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua ? dark : light
                return NSColor(srgbRed: CGFloat(hex >> 16 & 0xFF) / 255, green: CGFloat(hex >> 8 & 0xFF) / 255, blue: CGFloat(hex & 0xFF) / 255, alpha: 1)
            }
        }
    }

    /// The state the icon shows, in the issue's order: waiting, then running, then idle; a link that is not connected over all of them.
    enum State: Equatable {
        /// The sessions that wait for the owner (the sidebar's `Sessions` count).
        case waiting(Int)
        /// The sessions that run.
        case running(Int)
        case idle
        case notConnected

        /// The state of `reading` seen over `light`, when the main window shows the conversation (`paired`). `.reconnecting` keeps the state of the reading the app holds; the link that cannot be reached, answers with another key
        /// or has ended says it is not connected, and so does a Mac the main window does not show the conversation on (unpaired, removed, keys missing, put back, a fault): the icon follows the window's gate.
        @MainActor
        static func of(light: LinkLight, reading: ReadingModel, paired: Bool) -> State {
            guard paired else { return .notConnected }
            switch light {
            case .unreached, .otherKey, .ended: return .notConnected
            case .connected, .reconnecting: break
            }
            let waiting = SessionsBoard.waitingTotal(in: reading)
            if waiting > 0 { return .waiting(waiting) }
            let running = SessionsBoard.runningTotal(in: reading)
            return running > 0 ? .running(running) : .idle
        }

        var face: Face {
            switch self {
            case .waiting: .open
            case .running: .dots
            case .idle, .notConnected: .closed
            }
        }

        var dot: Dot? {
            switch self {
            case .waiting: .waiting
            case .running: .running
            case .idle, .notConnected: nil
            }
        }

        /// The count beside the dot: the sessions that wait, and nothing while none does.
        var count: Int? {
            if case .waiting(let count) = self { count } else { nil }
        }

        /// Not connected is the idle face dimmed.
        var dimmed: Bool { self == .notConnected }

        var words: String {
            switch self {
            case .waiting(let count): "Pardner: \(count) waiting for you"
            case .running(let count): "Pardner: \(count) running"
            case .idle: "Pardner: nothing waiting or running"
            case .notConnected: "Pardner: not connected"
            }
        }
    }

    let pairing: PairingModel

    public init(pairing: PairingModel) { self.pairing = pairing }

    public var body: some View {
        let state = State.of(light: pairing.link.light, reading: pairing.conversation.reading, paired: pairing.screen == .paired)
        HStack(spacing: 3) {
            Image(nsImage: MenuBarMascot.image(state.face, dimmed: state.dimmed))
            if let dot = state.dot { Circle().fill(Color(nsColor: dot.color)).frame(width: 7, height: 7) }
            if let count = state.count { Text("\(count)") }
        }
        .accessibilityElement(children: .ignore).accessibilityLabel(state.words)
    }
}

/// The mascot (the logo's bubble and hat) as an 18 point template image: the hat's outline, the eyes and the mouth are cut out of it, so that the menu bar's own colour shows through them and the image follows its look.
enum MenuBarMascot {
    static let side: CGFloat = 18

    /// A face and whether it is dimmed: the six images the label shows.
    private struct Variant: Hashable {
        let face: MenuBarIcon.Face
        let dimmed: Bool
    }

    /// Built once, when the first label asks: the label is made again at every delivery, and a new image each time is wasted work.
    @MainActor private static let images: [Variant: NSImage] = {
        // The logo's paths are read here, on the main actor, which `Logo` belongs to.
        let (bubble, hat) = (Logo.bubble.cgPath, Logo.hat.cgPath)
        var images: [Variant: NSImage] = [:]
        for face in [MenuBarIcon.Face.open, .dots, .closed] {
            for dimmed in [false, true] { images[Variant(face: face, dimmed: dimmed)] = makeImage(face, dimmed: dimmed, bubble: bubble, hat: hat) }
        }
        return images
    }()

    @MainActor
    static func image(_ face: MenuBarIcon.Face, dimmed: Bool) -> NSImage { images[Variant(face: face, dimmed: dimmed)]! }

    /// Nonisolated on purpose: `NSImage.h` lets AppKit run the handler on whatever thread draws the image, and a handler formed in a main-actor function would carry the main actor's check and trap there.
    /// A dimmed face is drawn whole in a transparency layer that is composited at 0.4, so that the parts overlap and the cut-outs clear as they do at full strength.
    private nonisolated static func makeImage(_ face: MenuBarIcon.Face, dimmed: Bool, bubble: CGPath, hat: CGPath) -> NSImage {
        let image = NSImage(size: NSSize(width: side, height: side), flipped: true) { _ in
            guard let ctx = NSGraphicsContext.current?.cgContext else { return false }
            ctx.setAlpha(dimmed ? 0.4 : 1)
            ctx.beginTransparencyLayer(auxiliaryInfo: nil)
            draw(face, bubble: bubble, hat: hat, in: ctx)
            ctx.endTransparencyLayer()
            return true
        }
        image.isTemplate = true
        return image
    }

    /// Draws the mascot at the context's origin in the logo's 64 unit space (the bubble from 12.5 to 51.5, the hat above it), cropped to the 54 units that hold it.
    private nonisolated static func draw(_ face: MenuBarIcon.Face, bubble: CGPath, hat: CGPath, in ctx: CGContext) {
        ctx.scaleBy(x: side / 54, y: side / 54)
        ctx.translateBy(x: -3, y: -7)
        ctx.setFillColor(NSColor.black.cgColor)
        ctx.addPath(bubble)
        ctx.fillPath()
        // rotate(-14 27 29) translate(4.6 -3.3) scale(0.7), as the logo's hat.
        ctx.saveGState()
        ctx.translateBy(x: 27, y: 29)
        ctx.rotate(by: -14 * .pi / 180)
        ctx.translateBy(x: -27 + 4.6, y: -29 - 3.3)
        ctx.scaleBy(x: 0.7, y: 0.7)
        ctx.addPath(hat)
        ctx.fillPath()
        ctx.setBlendMode(.clear)
        ctx.setLineWidth(4)
        ctx.setLineJoin(.round)
        ctx.addPath(hat)
        ctx.strokePath()
        ctx.move(to: CGPoint(x: 18.8, y: 36.5))
        ctx.addCurve(to: CGPoint(x: 45.2, y: 36.5), control1: CGPoint(x: 27, y: 39), control2: CGPoint(x: 37, y: 39))
        ctx.strokePath()
        ctx.restoreGState()
        ctx.setBlendMode(.clear)
        switch face {
        case .closed:
            ctx.setLineWidth(3)
            ctx.setLineCap(.round)
            for (x0, xc, x1, y0, yc) in [(23.0, 26.0, 29.0, 39.5, 42.2), (35, 38, 41, 39.5, 42.2), (28, 32, 36, 46, 48.6)] {
                ctx.move(to: CGPoint(x: x0, y: y0))
                ctx.addQuadCurve(to: CGPoint(x: x1, y: y0), control: CGPoint(x: xc, y: yc))
            }
            ctx.strokePath()
        case .dots:
            for x in [23.5, 32, 40.5] { ctx.fillEllipse(in: CGRect(x: x - 3.4, y: 42 - 3.4, width: 6.8, height: 6.8)) }
        case .open:
            for x in [26.0, 38] { ctx.fillEllipse(in: CGRect(x: x - 3.4, y: 39 - 3.4, width: 6.8, height: 6.8)) }
            ctx.fillEllipse(in: CGRect(x: 32 - 2.8, y: 47 - 3.2, width: 5.6, height: 6.4))
        }
    }
}
