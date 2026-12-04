// Presses the side panel's selector as the owner does, in a window that holds the main window's view, and reads which item is chosen from the picture. The selector's items are
// SwiftUI buttons with no view of their own, so a click goes to where the item is drawn: under the channel's header, in from the column's left and down by the panel header's padding
// (`SidePanelHeader`), then the container's inset and the items' gap, height and room round their text (`SidePanelSelectorGeometry`).
import AppKit
import DesignSystem
@testable import Screens
import XCTest

/// A test asked for an item the selector does not hold.
struct NotAnOption: Error, CustomStringConvertible {
    let pick: SidePanel.Pick
    var description: String { "\(pick) is not an option of the selector" }
}

@MainActor
struct PanelSelectorDriver {
    let hosting: NSView
    let options: [SidePanel.Pick]
    private static var events = 0

    /// The panel column's left edge in the hosting view's points: the thread panel's own scroll view, the tall one at the window's right, fills the column's width.
    private var left: CGFloat {
        get throws {
            let scrolls = find(NSScrollView.self, in: hosting).map { $0.convert($0.bounds, to: hosting) }.filter { $0.minX > 800 && $0.height > 300 }
            return try XCTUnwrap(scrolls.first, "the thread panel's scroll view is drawn").minX
        }
    }

    private func find<V: NSView>(_ type: V.Type, in view: NSView) -> [V] {
        ((view as? V).map { [$0] } ?? []) + view.subviews.flatMap { find(type, in: $0) }
    }

    /// The panel's top edge: the column holds the channel's header over it.
    private var top: CGFloat { PardnerMetrics.channelHeaderHeight }

    /// The item's vertical middle, in points from the panel's top edge.
    private var middle: CGFloat { SidePanelHeader.top + SidePanelSelectorGeometry.inset + SidePanelSelectorGeometry.itemHeight / 2 }

    /// The item's horizontal span, in points from the column's left edge; a test fails when `pick` is not among the options.
    private func span(of pick: SidePanel.Pick) throws -> ClosedRange<CGFloat> {
        let font = PardnerFont.uiCT(size: 13, weight: .semibold)
        var x = SidePanelHeader.leading + SidePanelSelectorGeometry.inset
        for option in options {
            let line = CTLineCreateWithAttributedString(NSAttributedString(string: option.title, attributes: [.font: font]))
            let width = CTLineGetTypographicBounds(line, nil, nil, nil) + 2 * SidePanelSelectorGeometry.itemPadding
            if option == pick { return x...(x + width) }
            x += width + SidePanelSelectorGeometry.gap
        }
        throw NotAnOption(pick: pick)
    }

    /// A click on the item `pick`, through the window's event path.
    func click(_ pick: SidePanel.Pick) throws {
        let window = try XCTUnwrap(hosting.window)
        let range = try span(of: pick)
        let point = CGPoint(x: try left + (range.lowerBound + range.upperBound) / 2, y: top + middle)
        let location = hosting.convert(NSPoint(x: point.x, y: hosting.isFlipped ? point.y : hosting.bounds.height - point.y), to: nil)
        for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
            Self.events += 1
            let event = try XCTUnwrap(NSEvent.mouseEvent(with: type, location: location, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                                                         windowNumber: window.windowNumber, context: nil, eventNumber: Self.events, clickCount: 1, pressure: 1))
            window.sendEvent(event)
        }
        RunLoop.main.run(until: Date().addingTimeInterval(0.5))
        hosting.layoutSubtreeIfNeeded()
    }

    /// The item drawn on the panel's ground, not on the container's `raised`: the chosen one. Nil when none or more than one is.
    func chosen() throws -> SidePanel.Pick? {
        let rep = try XCTUnwrap(hosting.bitmapImageRepForCachingDisplay(in: hosting.bounds))
        hosting.cacheDisplay(in: hosting.bounds, to: rep)
        let scale = CGFloat(rep.pixelsWide) / hosting.bounds.width
        let left = try left
        func color(_ x: CGFloat, down: CGFloat) -> NSColor? {
            rep.colorAt(x: Int(x * scale), y: Int((hosting.isFlipped ? down : hosting.bounds.height - down) * scale))?.usingColorSpace(.sRGB)
        }
        // The ground is read just over the container, half the header's top padding from the panel's top; an item is read 2 points under its top, over its word.
        let ground = color(left + 40, down: top + SidePanelHeader.top / 2)
        let on = try options.filter { pick in
            let range = try span(of: pick)
            guard let c = color(left + (range.lowerBound + range.upperBound) / 2, down: top + SidePanelHeader.top + SidePanelSelectorGeometry.inset + 2), let g = ground else { return false }
            return abs(c.redComponent - g.redComponent) + abs(c.greenComponent - g.greenComponent) + abs(c.blueComponent - g.blueComponent) < 0.02
        }
        return on.count == 1 ? on[0] : nil
    }
}
