// What the message's text view draws that the text system does not (#194, unit 2): the code card, the quote bars, the rule, the inline code ground and the
// mention's chip in the theme's colours, and under a selection; the copy buttons of a code block and its fold footer. Each ground is asserted by its token's
// colour at a point or in an area the layout fixes, never by a box found by scanning or against the block path's drawing.
import AppKit
@testable import Conversation
import DesignSystem
import Foundation
@testable import Screens
import SwiftUI
import XCTest

@MainActor
final class MessageGroundsTests: XCTestCase {
    private let themes: [(name: NSAppearance.Name, dark: Bool)] = [(.aqua, false), (.darkAqua, true)]
    private var swatches: [String: [CGFloat]] = [:]
    private let long = (1...31).map { "line \($0)" }.joined(separator: "\n")

    private func textView(in view: NSView) -> MessageTextView? {
        (view as? MessageTextView) ?? view.subviews.lazy.compactMap(textView).first
    }

    /// `root` laid out in a window, in the appearance `name`, and the bitmap of what it draws.
    private func shown(_ root: some View, _ name: NSAppearance.Name, size: CGSize = CGSize(width: 400, height: 320)) -> (host: NSHostingView<AnyView>, window: NSWindow) {
        _ = NSApplication.shared
        PardnerFonts.register()
        let host = NSHostingView(rootView: AnyView(root.designLines().fixedSize(horizontal: false, vertical: true).frame(width: size.width, height: size.height, alignment: .topLeading).background(PardnerColor.bg)))
        host.appearance = NSAppearance(named: name)
        host.frame = NSRect(origin: .zero, size: size)
        let window = NSWindow(contentRect: host.frame, styleMask: [.titled], backing: .buffered, defer: false)
        window.contentView = host
        host.layoutSubtreeIfNeeded()
        return (host, window)
    }

    private func bitmap(_ view: NSView) throws -> NSBitmapImageRep {
        let rep = try XCTUnwrap(view.bitmapImageRepForCachingDisplay(in: view.bounds))
        view.cacheDisplay(in: view.bounds, to: rep)
        return rep
    }

    /// The colour a token comes out as in a bitmap of a hosting view (the display's profile moves every colour, a dark one most), by drawing a swatch of it
    /// on the window's ground and reading the bitmap back, so that a ground is compared in the colour it is rendered in.
    private func token(_ name: String, dark: Bool) -> [CGFloat] {
        let key = "\(name) \(dark)"
        if let known = swatches[key] { return known }
        func sRGB(_ token: String, alpha: Bool) -> Color {
            let v = dark ? Tokens.pairs[token]!.dark : Tokens.pairs[token]!.light
            return Color(.sRGB, red: v.red, green: v.green, blue: v.blue, opacity: alpha ? v.alpha : 1)
        }
        let (host, _) = shown(ZStack { sRGB("bg", alpha: false); sRGB(name, alpha: true) }, dark ? .darkAqua : .aqua, size: CGSize(width: 8, height: 8))
        let rep = try! bitmap(host)
        let c = rep.colorAt(x: 4, y: 4)!.usingColorSpace(.sRGB)!
        swatches[key] = [c.redComponent, c.greenComponent, c.blueComponent]
        return swatches[key]!
    }

    /// Where the pixels of each token's colour are, as the bounding rectangle in points, and how many there are. With `solid`, only a pixel that is in a run of five
    /// or more along its row and along its column counts (`thin`: a run of fourteen along one of them, a bar's or a rule's): the antialiased edge of a glyph on the
    /// ground has a few pixels of every colour, in short runs or along a stem.
    private func found(_ rep: NSBitmapImageRep, _ tokens: [String], dark: Bool, in area: CGRect? = nil, solid: Bool = true, thin: Bool = false, tolerance: CGFloat = 0.03) -> [String: (box: CGRect, count: Int)] {
        let width = rep.pixelsWide, height = rep.pixelsHigh
        let factor = CGFloat(width) / CGFloat(rep.size.width)
        var out: [String: (box: CGRect, count: Int)] = [:]
        for name in tokens {
            let c = token(name, dark: dark)
            var grid = [Bool](repeating: false, count: width * height)
            for y in 0..<height {
                for x in 0..<width {
                    if let area, !area.contains(CGPoint(x: CGFloat(x) / factor, y: CGFloat(y) / factor)) { continue }
                    guard let p = rep.colorAt(x: x, y: y)?.usingColorSpace(.sRGB), p.alphaComponent > 0.99 else { continue }
                    grid[y * width + x] = abs(p.redComponent - c[0]) + abs(p.greenComponent - c[1]) + abs(p.blueComponent - c[2]) < tolerance
                }
            }
            // The length of the run of matching pixels each one is in, along a row and along a column.
            func runs(_ outer: Int, _ inner: Int, _ at: (Int, Int) -> Int) -> [Int] {
                var out = [Int](repeating: 0, count: width * height)
                for a in 0..<outer {
                    var start = 0
                    for b in 0...inner where b == inner || !grid[at(a, b)] {
                        for k in start..<b { out[at(a, k)] = b - start }
                        start = b + 1
                    }
                }
                return out
            }
            let along = runs(height, width) { $0 * width + $1 }, down = runs(width, height) { $1 * width + $0 }
            let kept = (0..<width * height).map { i in !solid ? grid[i] : thin ? max(along[i], down[i]) >= 14 : min(along[i], down[i]) >= 5 }
            for y in 0..<height {
                for x in 0..<width where kept[y * width + x] {
                    let box = CGRect(x: CGFloat(x) / factor, y: CGFloat(y) / factor, width: 1 / factor, height: 1 / factor)
                    out[name] = (out[name]?.box.union(box) ?? box, (out[name]?.count ?? 0) + 1)
                }
            }
        }
        return out
    }

    /// The colour at a point, in points, of `rep`.
    private func colour(_ rep: NSBitmapImageRep, _ point: CGPoint) -> [CGFloat] {
        let factor = CGFloat(rep.pixelsWide) / CGFloat(rep.size.width)
        let c = rep.colorAt(x: Int(point.x * factor), y: Int(point.y * factor))?.usingColorSpace(.sRGB)
        return [c?.redComponent ?? -1, c?.greenComponent ?? -1, c?.blueComponent ?? -1]
    }

    /// Whether the pixel at `point` (in points) of `rep` is `token`'s colour in the theme.
    private func isToken(_ name: String, at point: CGPoint, in rep: NSBitmapImageRep, dark: Bool) -> Bool {
        let want = token(name, dark: dark), got = colour(rep, point)
        return zip(want, got).map { abs($0 - $1) }.reduce(0, +) < 0.03
    }

    /// How many pixels of `token`'s colour a message draws in `area`, in the theme `theme`.
    private func ground(_ text: String, mention: String? = nil, _ name: String, in area: CGRect, theme: (name: NSAppearance.Name, dark: Bool), thin: Bool = false) throws -> Int {
        let rep = try bitmap(shown(MessageText(text: text, mention: mention, open: { _ in }), theme.name).host)
        return found(rep, [name], dark: theme.dark, in: area, thin: thin)[name]?.count ?? 0
    }

    /// A code card is the theme's code ground under the code, with and without a language, a fold and a right-to-left first line (M3: its edge is the
    /// paragraph's, not where the glyphs start). Each sample lies in the card's padding, where no glyph is: the middle of the left padding strip
    /// (`MessageString.codePad` wide, from the paragraph's edge) at the first line's middle, and the middle of the room under the last line.
    func testACodeCardIsTheCodeGround() throws {
        for text in ["```swift\nlet x = 1\n```", "```\nbare\n```", "```\n\(long)\n```", "```\nשלום עולם זה טקסט\nlet x = 1\n```"] {
            for (name, dark) in themes {
                let (host, _) = shown(MessageText(text: text, foldKey: "m", blocks: OpenBlocks(), open: { _ in }), name, size: CGSize(width: 400, height: 640))
                let view = try XCTUnwrap(textView(in: host))
                let layout = try XCTUnwrap(view.textLayoutManager)
                layout.ensureLayout(for: layout.documentRange)
                var lines: [CGRect] = []
                layout.enumerateTextSegments(in: layout.documentRange, type: .standard, options: []) { _, rect, _, _ in
                    lines.append(rect)
                    return true
                }
                let shift = host.convert(NSPoint.zero, from: view)
                let first = try XCTUnwrap(lines.first), last = try XCTUnwrap(lines.last)
                let edge = shift.x + view.textContainerOrigin.x
                let beside = CGPoint(x: edge + MessageString.codePad / 2, y: shift.y + view.textContainerOrigin.y + first.midY)
                let under = CGPoint(x: edge + view.bounds.width / 2, y: shift.y + view.textContainerOrigin.y + last.maxY + MessageString.codePad / 2)
                let rep = try bitmap(host)
                XCTAssertTrue(isToken("code-bg", at: beside, in: rep, dark: dark), "the card reaches the paragraph's edge, beside \(text.prefix(12).debugDescription) (\(name.rawValue))")
                XCTAssertTrue(isToken("code-bg", at: under, in: rep, dark: dark), "the card holds the room under \(text.prefix(12).debugDescription) (\(name.rawValue))")
            }
        }
    }

    /// A quote has a bar in the line colour at its left, a rule a line of it across the view.
    func testAQuoteHasABarAndARuleIsALine() throws {
        for theme in themes {
            let quote = try bitmap(shown(MessageText(text: "> quoted one\n>\n> quoted two", open: { _ in }), theme.name).host)
            XCTAssertTrue(isToken("line", at: CGPoint(x: PardnerMetrics.quoteBar / 2, y: 10), in: quote, dark: theme.dark), "the quote's bar (\(theme.name.rawValue))")
            let rule = try ground("above\n\n---\n\nbelow", "line", in: CGRect(x: 0, y: 0, width: 400, height: 60), theme: theme, thin: true)
            XCTAssertGreaterThan(rule, 300, "the rule is drawn across most of the 400 point view (\(theme.name.rawValue))")
        }
    }

    /// With a prose width, a code card runs across the whole view and a rule only across the prose width, as the block path draws them in a 680 point text.
    func testACodeCardRunsAcrossTheViewAndARuleStopsAtTheProseWidth() throws {
        for theme in themes {
            let (host, _) = shown(MessageText(text: "above\n\n---\n\n```\nlet x = 1\n```", proseWidth: 680, open: { _ in }), theme.name, size: CGSize(width: 1000, height: 200))
            let rep = try bitmap(host)
            // The rule's own row: the card's border is in the same colour, 17 points under it.
            let view = try XCTUnwrap(textView(in: host))
            let ruleAt = (view.string as NSString).range(of: " ")
            let layout = try XCTUnwrap(view.textLayoutManager)
            layout.ensureLayout(for: layout.documentRange)
            var y = host.convert(NSPoint.zero, from: view).y + view.textContainerOrigin.y
            layout.enumerateTextSegments(in: try XCTUnwrap(NSTextRange(location: try XCTUnwrap(layout.location(layout.documentRange.location, offsetBy: ruleAt.location)), end: layout.location(layout.documentRange.location, offsetBy: ruleAt.upperBound))), type: .standard, options: []) { _, rect, _, _ in
                y += rect.minY
                return false
            }
            let rule = try XCTUnwrap(found(rep, ["line"], dark: theme.dark, in: CGRect(x: 0, y: y - 2, width: 1000, height: 5), thin: true)["line"])
            XCTAssertLessThanOrEqual(rule.box.maxX, 681, "the rule ends at the prose width (\(theme.name.rawValue))")
            XCTAssertGreaterThan(rule.box.maxX, 600, "and runs to it")
            let card = try XCTUnwrap(found(rep, ["code-bg"], dark: theme.dark)["code-bg"])
            XCTAssertGreaterThan(card.box.maxX, 990, "the card reaches the view's right edge (\(theme.name.rawValue))")
        }
    }

    /// A quote in a quote has two bars, one step of a bar and its room apart: a sample in the middle of each is the line colour, one in the room between them is not.
    func testANestedQuoteHasABarForEachLevel() throws {
        let step = PardnerMetrics.quoteBar + PardnerMetrics.quotePad
        for theme in themes {
            let (host, _) = shown(MessageText(text: "> outer\n>\n> > inner one\n> >\n> > inner two", open: { _ in }), theme.name)
            let view = try XCTUnwrap(textView(in: host))
            let layout = try XCTUnwrap(view.textLayoutManager)
            layout.ensureLayout(for: layout.documentRange)
            // The middle of the first line of the inner quote, where both bars run.
            let from = try XCTUnwrap(layout.location(layout.documentRange.location, offsetBy: (view.string as NSString).range(of: "inner one").location))
            var line = CGRect.null
            layout.enumerateTextSegments(in: try XCTUnwrap(NSTextRange(location: from)), type: .standard, options: []) { _, rect, _, _ in
                line = rect
                return false
            }
            let y = host.convert(NSPoint.zero, from: view).y + view.textContainerOrigin.y + line.midY
            let rep = try bitmap(host)
            XCTAssertTrue(isToken("line", at: CGPoint(x: PardnerMetrics.quoteBar / 2, y: y), in: rep, dark: theme.dark), "the outer bar (\(theme.name.rawValue))")
            XCTAssertTrue(isToken("line", at: CGPoint(x: step + PardnerMetrics.quoteBar / 2, y: y), in: rep, dark: theme.dark), "the inner bar (\(theme.name.rawValue))")
            XCTAssertFalse(isToken("line", at: CGPoint(x: PardnerMetrics.quoteBar + PardnerMetrics.quotePad / 2, y: y), in: rep, dark: theme.dark), "no bar in the room between them (\(theme.name.rawValue))")
        }
    }

    /// An inline code span and the mention's chip, each with the ground of its token.
    func testAnInlineCodeGroundAndTheMentionsChipAreDrawn() throws {
        for theme in themes {
            for name in ["code-inline", "mention-bg"] {
                let count = try ground("hello `code` there", mention: "@mini", name, in: CGRect(x: 0, y: 0, width: 400, height: 40), theme: theme)
                XCTAssertGreaterThan(count, 20, "\(name) is drawn (\(theme.name.rawValue))")
            }
        }
    }

    /// R4 and R5 of the design: a ground drawn by the text view lies under the selection. Count the ground's pixels in a line before and after select all.
    func testASelectionShowsOverACodeCardAnInlineCodeSpanAndTheChip() throws {
        let text = "intro with `code` here\n\n```swift\nlet x = 1\n```"
        for (name, dark) in themes {
            let (host, window) = shown(MessageText(text: text, mention: "@mini", open: { _ in }), name)
            let view = try XCTUnwrap(textView(in: host))
            let layout = try XCTUnwrap(view.textLayoutManager)
            layout.ensureLayout(for: layout.documentRange)
            func area(_ word: String, around: CGFloat) throws -> CGRect {
                let range = (view.string as NSString).range(of: word)
                let from = try XCTUnwrap(layout.location(layout.documentRange.location, offsetBy: range.location))
                var frame = CGRect.null
                layout.enumerateTextSegments(in: try XCTUnwrap(NSTextRange(location: from, end: layout.location(from, offsetBy: range.length))), type: .standard, options: []) { _, rect, _, _ in
                    frame = frame.union(rect)
                    return true
                }
                return frame.insetBy(dx: -around, dy: 0)
            }
            let shift = host.convert(NSPoint.zero, from: view)
            let spots = [("code-inline", try area("code", around: 0)), ("mention-bg", try area("@mini", around: 4)), ("code-bg", try area("let x", around: 0))].map { ($0.0, $0.1.offsetBy(dx: shift.x, dy: shift.y)) }
            let before = spots.map { found(try! bitmap(host), [$0.0], dark: dark, in: $0.1)[$0.0]?.count ?? 0 }
            XCTAssertTrue(window.makeFirstResponder(view))
            view.selectAll(nil)
            let after = spots.map { found(try! bitmap(host), [$0.0], dark: dark, in: $0.1)[$0.0]?.count ?? 0 }
            for (i, spot) in spots.enumerated() {
                XCTAssertGreaterThan(before[i], 20, "\(spot.0) is drawn (\(name.rawValue))")
                XCTAssertLessThan(after[i], before[i] / 3, "a selection shows over \(spot.0) (\(name.rawValue)): \(before[i]) ground pixels before, \(after[i]) after")
            }
        }
    }

    func testTheCodeGroundIsAViewPropertyAChangeOfItRedrawsAndTheViewDrawsIt() throws {
        let (host, window) = shown(MessageText(text: "a `code` b", open: { _ in }), .aqua)
        // On a Display P3 screen the bitmap is P3, where the same red has other components.
        window.colorSpace = .displayP3
        let view = try XCTUnwrap(textView(in: host))
        view.displayIfNeeded()
        XCTAssertFalse(view.needsDisplay)
        view.codeGround = NSColor(srgbRed: 1, green: 0, blue: 0, alpha: 1)
        XCTAssertTrue(view.needsDisplay, "a change of the ground marks the view for display")
        // The bitmap is converted to sRGB, whose components are then read as they are: `colorAt` hands a P3 bitmap's numbers on as calibrated RGB, which
        // `usingColorSpace` would shift again.
        let rep = try XCTUnwrap(try bitmap(view).converting(to: .sRGB, renderingIntent: .relativeColorimetric))
        var drawn = 0
        for y in 0..<rep.pixelsHigh { for x in 0..<rep.pixelsWide where rep.colorAt(x: x, y: y).map({ $0.redComponent > 0.95 && $0.greenComponent < 0.05 }) ?? false { drawn += 1 } }
        XCTAssertGreaterThan(drawn, 50, "the code span stands on the new ground")
    }

    /// AppKit's own redraw on a change of theme is not relied on (the grounds read the theme's colours as they are drawn): the view marks itself.
    func testAChangeOfThemeMarksTheViewForDisplayAndTheGroundsAreTheThemesOwn() throws {
        let (host, _) = shown(MessageText(text: "```\ncode\n```", open: { _ in }), .aqua)
        let view = try XCTUnwrap(textView(in: host))
        view.displayIfNeeded()
        XCTAssertFalse(view.needsDisplay)
        view.viewDidChangeEffectiveAppearance()
        XCTAssertTrue(view.needsDisplay)
        host.appearance = NSAppearance(named: .darkAqua)
        XCTAssertGreaterThan(found(try bitmap(host), ["code-bg"], dark: true)["code-bg"]?.count ?? 0, 100, "the card is the dark theme's")
    }

    /// #276: after a scroll step the text stood a line or two above its grounds. The size was measured by setting the container to the proposed width at every
    /// step (wider than the view when the text is narrower than the row), which threw the layout away: the text system then placed the lines in view from
    /// estimates of what is above them, and the grounds are computed from the laid-out text. The message here is narrower than the 400 points proposed, as a
    /// `/status` answer is narrower than its row. Each line stays where the full layout puts it, and the glyphs of the last span stay inside its ground.
    func testTheTextStaysOnItsGroundsWhileTheThreadScrolls() throws {
        let spans = (1...14).map { "Line \($0): `value \($0)`" }.joined(separator: "\n\n")
        let words = (1...30).map { "Paragraph line \($0) with some words." }.joined(separator: "\n\n")
        let (host, window, scroll, view) = try scrolling("\(spans)\n\n\(words)")
        let layout = try XCTUnwrap(view.textLayoutManager)
        func line(_ word: String) throws -> CGRect {
            let range = (view.string as NSString).range(of: word)
            let from = try XCTUnwrap(layout.location(layout.documentRange.location, offsetBy: range.location))
            var frame = CGRect.null
            layout.enumerateTextSegments(in: try XCTUnwrap(NSTextRange(location: from, end: layout.location(from, offsetBy: range.length))), type: .standard, options: []) { _, rect, _, _ in
                frame = frame.union(rect)
                return true
            }
            return frame.offsetBy(dx: view.textContainerOrigin.x, dy: view.textContainerOrigin.y)
        }
        layout.ensureLayout(for: layout.documentRange)
        let laidOut = try line("value 14")
        XCTAssertLessThan(view.bounds.width, 300, "the text is narrower than the width it is proposed")
        for y in [250, 290, 330, 250] as [CGFloat] {
            scroll.contentView.scroll(to: NSPoint(x: 0, y: y))
            scroll.reflectScrolledClipView(scroll.contentView)
            host.layoutSubtreeIfNeeded()
            window.displayIfNeeded()
            XCTAssertEqual(try line("value 14"), laidOut, "the line is where the full layout puts it, scrolled to \(y)")
            // The rows that hold a dark pixel, in the span's columns and from eight points above its line to eight under it: all are the span's own glyphs.
            let rep = try bitmap(host)
            let factor = CGFloat(rep.pixelsWide) / rep.size.width
            let span = host.convert(laidOut, from: view)
            guard span.minY >= 8, span.maxY + 8 <= host.bounds.height else { XCTFail("the span is not in view, scrolled to \(y): \(span)"); continue }
            var ink: [CGFloat] = []
            for py in max(Int((span.minY - 8) * factor), 0)..<min(Int((span.maxY + 8) * factor), rep.pixelsHigh) {
                let dark = (Int(span.minX * factor)..<Int(span.maxX * factor)).contains { px in
                    rep.colorAt(x: px, y: py)?.usingColorSpace(.sRGB).map { $0.redComponent + $0.greenComponent + $0.blueComponent < 1.2 } ?? false
                }
                if dark { ink.append(CGFloat(py) / factor) }
            }
            XCTAssertGreaterThan(ink.count, 5, "the span's glyphs are drawn, scrolled to \(y)")
            XCTAssertGreaterThanOrEqual(ink.first ?? 0, span.minY, "no glyph above the span's ground, scrolled to \(y)")
            XCTAssertLessThanOrEqual(ink.last ?? 0, span.maxY, "no glyph under the span's ground, scrolled to \(y)")
        }
    }

    /// The copy button of a code block with a language sits at its header's right end, a block with none has one in the card's corner; both copy the block.
    func testACodeBlocksCopyButtonIsInItsHeaderOrItsCornerAndCopiesTheBlock() throws {
        for fence in ["```swift", "```"] {
            let (host, _) = shown(MessageText(text: "\(fence)\nlet x = 1\n```", open: { _ in }), .aqua)
            let view = try XCTUnwrap(textView(in: host))
            let buttons = view.subviews.compactMap { $0 as? CopyButton }
            XCTAssertEqual(buttons.count, 1, fence)
            let button = try XCTUnwrap(buttons.first)
            // On the card's top right: in its right quarter, and in its first 40 points (a header is 28 high).
            XCTAssertGreaterThan(button.frame.minX, view.frame.width * 0.75, "\(fence): at the card's right")
            XCTAssertLessThan(button.frame.maxX, view.frame.width + 1, "\(fence): inside the card")
            XCTAssertLessThan(button.frame.maxY, 40, "\(fence): at the card's top")
            XCTAssertEqual(button.toolTip, "Copy code")
            XCTAssertTrue(button.refusesFirstResponder, "a click on the button leaves the message's selection and focus alone")
            XCTAssertEqual(button.accessibilityLabel(), "Copy code")
            XCTAssertTrue(view.hitTest(view.convert(NSPoint(x: button.frame.midX, y: button.frame.midY), to: view.superview)) === button, "\(fence): a click reaches the button, not the text")
            var copied: [String] = []
            view.copyCode = { copied.append($0) }
            button.performClick(nil)
            XCTAssertEqual(copied, ["let x = 1"], fence)
        }
    }

    func testTheCopyButtonsShowThePointingHandAndFollowALongerBlock() throws {
        let (host, _) = shown(MessageText(text: "```swift\na\n```\n\n```\nb\n```", open: { _ in }), .aqua)
        let view = try XCTUnwrap(textView(in: host))
        let buttons = view.subviews.compactMap { $0 as? CopyButton }
        XCTAssertEqual(buttons.count, 2, "one button for each block")
        XCTAssertLessThan(buttons[0].frame.minY, buttons[1].frame.minY)
        for button in buttons {
            XCTAssertTrue(button.trackingAreas.contains { $0.options.contains(.cursorUpdate) }, "the button asks for cursorUpdate itself, since a cursor rect alone ends as the text view's I-beam")
            NSCursor.iBeam.set()
            button.cursorUpdate(with: try XCTUnwrap(NSEvent.mouseEvent(with: .mouseMoved, location: .zero, modifierFlags: [], timestamp: 0, windowNumber: 0, context: nil, eventNumber: 0, clickCount: 0, pressure: 0)))
            XCTAssertTrue(NSCursor.current === NSCursor.pointingHand)
        }
    }

    func testAClickOnTheFoldFooterOpensAndClosesTheBlock() throws {
        let blocks = OpenBlocks()
        let key = LongBlock.key(message: "m", block: 0)
        let (host, _) = shown(MessageText(text: "```\n\(long)\n```", foldKey: "m", blocks: blocks, open: { _ in }), .aqua)
        let view = try XCTUnwrap(textView(in: host))
        let at = (view.string as NSString).range(of: "Show all").location
        let link = try XCTUnwrap(view.textStorage?.attribute(.link, at: at, effectiveRange: nil) as? URL)
        XCTAssertEqual(link.scheme, "pardner-action")
        let delegate = try XCTUnwrap(view.delegate as? MessageText.Coordinator)
        XCTAssertTrue(delegate.textView(view, clickedOnLink: link, at: at))
        XCTAssertTrue(blocks.isOpen(key))
        XCTAssertTrue(delegate.textView(view, clickedOnLink: link, at: at))
        XCTAssertFalse(blocks.isOpen(key), "a second click closes it")
    }

    /// A link is the brand colour and the footer, which is a link run too, is the muted one (the layout manager's rendering attributes).
    func testALinkIsTheBrandColourWithTheHandAndTheFoldFooterIsMuted() throws {
        for (name, dark) in themes {
            let (host, _) = shown(MessageText(text: "[linked words and more linked words](https://example.com/x)", open: { _ in }), name, size: CGSize(width: 300, height: 60))
            let view = try XCTUnwrap(textView(in: host))
            XCTAssertEqual(view.linkTextAttributes?[.cursor] as? NSCursor, NSCursor.pointingHand)
            let ink = found(try bitmap(host), ["brand-text", "muted"], dark: dark, solid: false, tolerance: 0.1)
            XCTAssertGreaterThan(ink["brand-text"]?.count ?? 0, 5, "a link is the brand colour (\(name.rawValue))")
            XCTAssertEqual(ink["muted"]?.count ?? 0, 0)
            let (folded, _) = shown(MessageText(text: "```\n\(long)\n```", foldKey: "m", blocks: OpenBlocks(), open: { _ in }), name, size: CGSize(width: 400, height: 640))
            let all = found(try bitmap(folded), ["brand-text", "muted"], dark: dark, solid: false, tolerance: 0.1)
            XCTAssertEqual(all["brand-text"]?.count ?? 0, 0, "the footer is no brand colour (\(name.rawValue))")
            XCTAssertGreaterThan(all["muted"]?.count ?? 0, 5, "the footer is muted (\(name.rawValue))")
        }
    }

    // MARK: fix round 2 of the review

    /// A scrolling message in a window, its scroll view and its text view, laid out.
    private func scrolling(_ text: String, width: CGFloat = 400) throws -> (host: NSHostingView<AnyView>, window: NSWindow, scroll: NSScrollView, view: MessageTextView) {
        _ = NSApplication.shared
        PardnerFonts.register()
        let blocks = OpenBlocks()
        let root = ScrollView { MessageText(text: text, foldKey: "m", blocks: blocks, open: { _ in }).fixedSize(horizontal: false, vertical: true) }
        let host = NSHostingView(rootView: AnyView(root.designLines().frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading).background(PardnerColor.bg)))
        host.appearance = NSAppearance(named: .aqua)
        host.frame = NSRect(x: 0, y: 0, width: width, height: 300)
        let window = NSWindow(contentRect: host.frame, styleMask: [.titled, .resizable], backing: .buffered, defer: false)
        window.contentView = host
        host.layoutSubtreeIfNeeded()
        let view = try XCTUnwrap(textView(in: host))
        return (host, window, try XCTUnwrap(view.enclosingScrollView), view)
    }

    /// I4: a scroll step lays the view out again and places the copy buttons no more, since it changes neither the width nor the text (placing them lays the
    /// whole document out, up to 37 ms a step deep in a 3,000-line opened block). The test counts placements, which holds on any machine; its block has 300
    /// lines, since a message over `CodeSpans.most` characters is not read as blocks at all. A width change and a fold toggle do place them, and the buttons follow.
    func testAScrollStepDoesNotPlaceTheCopyButtonsAgainButAWidthChangeAndAFoldToggleDo() throws {
        let words = (1...20).map { "Paragraph line \($0) with some words." }.joined(separator: "\n\n")
        let code = (1...300).map { "let value\($0) = compute(\($0)) // a comment" }.joined(separator: "\n")
        let text = "\(words)\n\n```swift\n\(code)\n```\n\n\(words)\n\n```\nlet bottom = 1\n```"
        let (host, window, scroll, view) = try scrolling(text)
        let blocks = try XCTUnwrap((view.delegate as? MessageText.Coordinator)?.blocks)
        let message = MessageText(text: text, foldKey: "m", blocks: blocks, open: { _ in })
        let coordinator = try XCTUnwrap(view.delegate as? MessageText.Coordinator)
        // A click on the block's fold footer; SwiftUI asks for the update when the open blocks change, and the offscreen window is not always updated in
        // time, so the test asks.
        func toggle() throws {
            var footer: (url: URL, at: Int)?
            view.textStorage?.enumerateAttribute(.link, in: NSRange(location: 0, length: view.string.count)) { value, range, stop in
                if let url = value as? URL, url.scheme == MessageText.action { footer = (url, range.location); stop.pointee = true }
            }
            let (url, at) = try XCTUnwrap(footer)
            XCTAssertTrue(coordinator.textView(view, clickedOnLink: url, at: at))
            message.apply(to: view, coordinator: coordinator)
            host.layoutSubtreeIfNeeded()
            window.displayIfNeeded()
        }
        let closed = view.string.count
        try toggle()
        XCTAssertGreaterThan(view.string.count, closed + 5000, "the block is open")
        let buttons = view.subviews.compactMap { $0 as? CopyButton }
        XCTAssertEqual(buttons.count, 2)
        let placed = view.placements
        for step in 1...20 {
            scroll.contentView.scroll(to: NSPoint(x: 0, y: CGFloat(step) * 300))
            scroll.reflectScrolledClipView(scroll.contentView)
            host.layoutSubtreeIfNeeded()
            window.displayIfNeeded()
        }
        XCTAssertEqual(view.placements, placed, "a scroll step places no button")
        let before = buttons.map(\.frame.origin)
        host.frame.size.width = 300
        host.layoutSubtreeIfNeeded()
        XCTAssertGreaterThan(view.placements, placed, "a width change places the buttons")
        for (button, old) in zip(buttons, before) {
            XCTAssertLessThan(button.frame.minX, old.x - 50, "the button follows the right edge in")
            XCTAssertLessThan(button.frame.maxX, 300 + 1, "the button stays in the narrower card")
        }
        let afterWidth = view.placements, narrow = buttons[1].frame.minY
        try toggle()
        XCTAssertLessThan(view.string.count, closed + 100, "the block is closed")
        XCTAssertGreaterThan(view.placements, afterWidth, "a fold toggle places the buttons")
        XCTAssertLessThan(buttons[1].frame.minY, narrow - 1000, "the second block's button moved up with the closed block")
    }
}
