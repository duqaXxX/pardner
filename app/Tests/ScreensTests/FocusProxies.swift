// Where the controls of a hosted SwiftUI view are, read once from the layout instead of found by clicking along a grid: SwiftUI makes a focus proxy view (`KeyViewProxy`) of exactly the frame of
// each focusable control, so a window test clicks at a frame's middle.
import AppKit
import Foundation
import XCTest

@MainActor
enum FocusProxies {
    /// The frames, in points from the top left of `view`, of the controls SwiftUI makes focusable in it, in no order. The proxies follow the layout only when the window's key view loop is
    /// recalculated, which is asked for here.
    static func controls(in view: NSView) -> [CGRect] {
        view.window?.recalculateKeyViewLoop()
        var frames: [CGRect] = []
        func walk(_ node: NSView) {
            if String(describing: type(of: node)).contains("KeyViewProxy") {
                let frame = view.convert(node.bounds, from: node)
                frames.append(view.isFlipped ? frame : CGRect(x: frame.minX, y: view.bounds.height - frame.maxY, width: frame.width, height: frame.height))
            }
            node.subviews.forEach(walk)
        }
        walk(view)
        return frames
    }

    /// Turns the run loop until the controls of `view` stand still for six turns in a row (a row measures its detail and redraws on a later turn), at most 5 seconds.
    static func settle(_ view: NSView, file: StaticString = #filePath, line: UInt = #line) {
        var last: [CGRect] = [], still = 0
        let end = Date().addingTimeInterval(5)
        while still < 6, Date() < end {
            RunLoop.main.run(until: Date().addingTimeInterval(0.02))
            view.layoutSubtreeIfNeeded()
            let now = controls(in: view)
            still = !now.isEmpty && now == last ? still + 1 : 0
            last = now
        }
        if still < 6 { XCTFail("the layout did not settle within 5 s", file: file, line: line) }
    }
}
