// Measures what a panel's view draws, in points from the top left of the view drawn on its own (no window: a window's bitmap is in the display's colour space and shifts the tokens):
// the bands of ink in a column of the picture, as the panels' spacing tests read them.
import AppKit
import DesignSystem
import Foundation
import SwiftUI
import XCTest

@MainActor
enum PanelPixels {
    /// A band of rows that all hold ink, as the points between its first and its last row.
    struct Band { let top: CGFloat; let bottom: CGFloat; var height: CGFloat { bottom - top } }

    /// `view` drawn light, offscreen, at `size`.
    static func bitmap(of view: some View, size: CGSize) throws -> NSBitmapImageRep {
        _ = NSApplication.shared
        PardnerFonts.register()
        let hosting = NSHostingView(rootView: AnyView(view.frame(width: size.width, height: size.height).background(PardnerColor.panel)
            .font(PardnerFont.ui(size: 14, weight: .regular)).foregroundStyle(PardnerColor.text).environment(\.colorScheme, .light)))
        hosting.appearance = NSAppearance(named: .aqua)
        hosting.frame = NSRect(origin: .zero, size: size)
        hosting.layoutSubtreeIfNeeded()
        RunLoop.main.run(until: Date().addingTimeInterval(0.1))
        hosting.layoutSubtreeIfNeeded()
        let rep = try XCTUnwrap(hosting.bitmapImageRepForCachingDisplay(in: hosting.bounds))
        hosting.cacheDisplay(in: hosting.bounds, to: rep)
        return rep
    }

    /// The bands of ink, top to bottom, in the columns `x` (points) of `rep`, drawn at `size`: a row of pixels is ink when one of its pixels in the columns differs from the ground,
    /// which is the pixel at the bottom right corner, where no text reaches.
    static func bands(in rep: NSBitmapImageRep, size: CGSize, x: ClosedRange<CGFloat>) throws -> [Band] {
        let scale = CGFloat(rep.pixelsWide) / size.width
        let ground = try XCTUnwrap(rep.colorAt(x: rep.pixelsWide - 1, y: rep.pixelsHigh - 1)?.usingColorSpace(.sRGB))
        var bands: [Band] = []
        var start: Int?
        for y in 0...rep.pixelsHigh {
            var ink = false
            if y < rep.pixelsHigh {
                for column in Int(x.lowerBound * scale)..<Int(x.upperBound * scale) {
                    let c = try XCTUnwrap(rep.colorAt(x: column, y: y)?.usingColorSpace(.sRGB))
                    if abs(c.redComponent - ground.redComponent) + abs(c.greenComponent - ground.greenComponent) + abs(c.blueComponent - ground.blueComponent) > 0.15 { ink = true; break }
                }
            }
            if ink, start == nil { start = y }
            if !ink, let first = start {
                bands.append(Band(top: CGFloat(first) / scale, bottom: CGFloat(y) / scale))
                start = nil
            }
        }
        return bands
    }
}
