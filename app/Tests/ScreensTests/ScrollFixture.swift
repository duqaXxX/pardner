// Long conversations hosted in a real window, for the tests that measure what a scroll view draws after rows are added.
import AppKit
import Conversation
import ProtocolHost
@testable import Relay
@testable import Screens
import SwiftUI
import XCTest

/// A channel with one bot and one person, to which messages are added the way the relay delivers them.
struct ScrollFixture {
    let channel = Data(repeating: 1, count: 32)
    let alice = Data(repeating: 2, count: 32)
    let bot = Data(repeating: 3, count: 32)
    private(set) var position = 1
    private(set) var model = ReadingModel()
    /// The last message put, as the reading was handed it: what a conversation model takes as delivered.
    private(set) var lastView: HostValue?

    @discardableResult
    mutating func put(_ kind: Int, _ sender: Data, _ body: [String: Any]?, to: Data? = nil, re: MessageRef? = nil, name: Data? = nil) -> MessageRef {
        let at = position
        position += 1
        let messageName = name ?? Data(repeating: UInt8(at & 0xFF), count: 16)
        let view = HostValue.object([
            "do": .string("message"), "position": .number(Double(at)), "channel": .bytes(channel), "sender": .bytes(sender),
            "name": .bytes(messageName), "epoch": .bytes(Data(repeating: 9, count: 32)), "time": .number(1_700_000_000_000 + Double(at) * 1000),
            "kind": .number(Double(kind)), "to": to.map { .bytes($0) } ?? .null, "blobs": .array([]), "files": .array([]),
            "re": re.map { .object(["device": .bytes($0.device), "name": .bytes($0.name)]) } ?? .null,
            "thread": headerThread(body), "text": body.map { .string(String(decoding: try! JSONSerialization.data(withJSONObject: $0), as: UTF8.self)) } ?? .null, "again": .bool(false),
        ])
        model.take(view: view)
        lastView = view
        return MessageRef(device: sender, name: messageName)
    }

    /// The person's devices as the composer needs them: this Mac, and the bot active.
    @MainActor func devices() -> DevicesModel {
        func row(_ id: Data, _ kind: DeviceKind, _ position: Int) -> DeviceRow {
            DeviceRow(id: id, kind: kind, label: nil, shortForm: "", adder: .none, position: position, active: true, isThisMac: kind == .app, seenAt: nil, onlyHolderEpochs: 0, addedWhileRemoving: false)
        }
        var state = DevicesState()
        state.rows = [row(alice, .app, 1), row(bot, .bot, 2)]
        return DevicesModel(state: state)
    }

    /// About 3,600 characters of Markdown: headings, links, lists, a code block and a table.
    static func markdown(_ n: Int) -> String {
        var s = "## Section \(n): findings\n\n"
        for p in 0..<6 {
            s += "Paragraph \(p) of answer \(n) explains the **result** with [link one](https://example.com/a\(n)/\(p)) and [link two](https://example.com/b/\(p)) and `code span` plus more words to wrap across the line width of the panel, repeated for length. "
            s += "Another sentence with [a third link](https://example.org/c) and *emphasis* continues here so that it wraps onto several lines in the narrow column.\n\n"
            if p % 2 == 0 { s += "### Subheading \(p)\n\n- first **bullet** with [a link](https://example.com/x\(p)) and a long tail of words to wrap around\n- second bullet with `inline code` and more text that is long enough to wrap onto two lines of the panel\n- third bullet\n\n" }
        }
        s += "```swift\nfunc example() {\n    let x = 1\n    print(x)\n}\n```\n\n| Name | Value | Note |\n|---|---|---|\n| a | 1 | first |\n| b | 2 | second |\n\n"
        return s
    }
}

/// What the scroll view of a hosted view shows.
struct ScrollMeasure {
    let documentHeight: CGFloat
    let visible: CGRect
    /// Pixels of the scroll view's area that differ from its background.
    let drawn: Int
}

@MainActor
enum ScrollHost {
    static let size = NSSize(width: 950, height: 1000)

    /// Hosts `root` in an offscreen window; the window is closed by the caller through the returned view's window.
    static func host<V: View>(_ root: V) -> NSHostingView<V> {
        let hosting = NSHostingView(rootView: root)
        // PROBE (#397, never merged): `ScrollProbe.shown` puts the window on screen, ordered front before the panel is hosted.
        let shown = ScrollProbe.shown
        let window = NSWindow(contentRect: NSRect(origin: shown ? NSPoint(x: 40, y: 40) : NSPoint(x: -3000, y: -3000), size: size), styleMask: [.titled], backing: .buffered, defer: false)
        if shown { window.orderFront(nil) }
        window.contentView = hosting
        hosting.frame = NSRect(origin: .zero, size: size)
        window.orderFront(nil)
        if shown { ScrollProbe.log("probe window frame=\(window.frame) visible=\(window.isVisible) onScreen=\(window.screen != nil) screen=\(window.screen?.visibleFrame ?? .zero)") }
        return hosting
    }

    static func spin(_ seconds: Double) { RunLoop.main.run(until: Date().addingTimeInterval(seconds)) }

    static func scrollView(in view: NSView) -> NSScrollView? {
        if let scroll = view as? NSScrollView { return scroll }
        return view.subviews.lazy.compactMap { scrollView(in: $0) }.first
    }

    /// Renders the view and counts the pixels of its scroll view that differ from the background beside it.
    static func measure(_ hosting: NSView) -> ScrollMeasure? {
        hosting.layoutSubtreeIfNeeded()
        guard let scroll = scrollView(in: hosting), let document = scroll.documentView,
              let rep = hosting.bitmapImageRepForCachingDisplay(in: hosting.bounds) else { return nil }
        hosting.cacheDisplay(in: hosting.bounds, to: rep)
        var area = scroll.convert(scroll.bounds, to: hosting)
        let scale = CGFloat(rep.pixelsWide) / hosting.bounds.width
        if !hosting.isFlipped { area.origin.y = hosting.bounds.height - area.maxY }
        let (x0, x1, y0, y1) = (Int(area.minX * scale), Int(area.maxX * scale), Int(area.minY * scale), Int(area.maxY * scale))
        guard let drawn = drawnPixels(in: rep, x: x0..<x1, y: y0..<y1, background: (x0 + 2, Int(area.midY * scale))) else { return nil }
        return ScrollMeasure(documentHeight: document.frame.height, visible: scroll.documentVisibleRect, drawn: drawn)
    }

    /// The pixels of `x` by `y` whose colour is farther than 0.03 (the sum of the three components' differences) from the colour at `background`; nil when that colour
    /// cannot be read. A bitmap of the common layout (sRGB, 8 bits a sample, four samples, not planar) is read from its bytes: the per-pixel `colorAt` and colour
    /// conversion cost seconds a call on a bitmap this size. Any other layout, or an area outside the bitmap, takes that slow path.
    private static func drawnPixels(in rep: NSBitmapImageRep, x: Range<Int>, y: Range<Int>, background at: (x: Int, y: Int)) -> Int? {
        let inside = [(x.lowerBound, y.lowerBound), (x.upperBound - 1, y.upperBound - 1), at].allSatisfy { 0..<rep.pixelsWide ~= $0.0 && 0..<rep.pixelsHigh ~= $0.1 }
        if inside, rep.bitsPerSample == 8, rep.samplesPerPixel == 4, rep.bitsPerPixel == 32, !rep.isPlanar, rep.colorSpace == .sRGB,
           !rep.bitmapFormat.contains(.floatingPointSamples), !rep.bitmapFormat.contains(.thirtyTwoBitLittleEndian),
           !rep.bitmapFormat.contains(.thirtyTwoBitBigEndian), let data = rep.bitmapData {
            let alphaFirst = rep.bitmapFormat.contains(.alphaFirst), premultiplied = !rep.bitmapFormat.contains(.alphaNonpremultiplied)
            func colour(_ px: Int, _ py: Int) -> (CGFloat, CGFloat, CGFloat) {
                let pixel = data + py * rep.bytesPerRow + px * 4
                let alpha = CGFloat(pixel[alphaFirst ? 0 : 3]) / 255
                let scale = premultiplied && alpha > 0 ? 255 * alpha : 255
                let first = alphaFirst ? 1 : 0
                return (CGFloat(pixel[first]) / scale, CGFloat(pixel[first + 1]) / scale, CGFloat(pixel[first + 2]) / scale)
            }
            let background = colour(at.x, at.y)
            var drawn = 0
            for py in y {
                for px in x {
                    let c = colour(px, py)
                    if abs(c.0 - background.0) + abs(c.1 - background.1) + abs(c.2 - background.2) > 0.03 { drawn += 1 }
                }
            }
            return drawn
        }
        guard let background = rep.colorAt(x: at.x, y: at.y)?.usingColorSpace(.sRGB) else { return nil }
        var drawn = 0
        for py in y {
            for px in x {
                guard let c = rep.colorAt(x: px, y: py)?.usingColorSpace(.sRGB) else { continue }
                if abs(c.redComponent - background.redComponent) + abs(c.greenComponent - background.greenComponent)
                    + abs(c.blueComponent - background.blueComponent) > 0.03 { drawn += 1 }
            }
        }
        return drawn
    }
}
