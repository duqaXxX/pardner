// The tokens: every one parses, resolves in both appearances to the JSON value, and the text-on-ground pairs keep AA.
import AppKit
import SwiftUI
import XCTest
@testable import DesignSystem

final class DesignSystemTests: XCTestCase {
    /// Each static member with the JSON name it must resolve.
    static let members: [(String, Color)] = [
        ("bg", PardnerColor.bg), ("side", PardnerColor.side), ("panel", PardnerColor.panel), ("frame", PardnerColor.frame),
        ("surface", PardnerColor.surface), ("raised", PardnerColor.raised), ("line", PardnerColor.line),
        ("composer-line", PardnerColor.composerLine), ("composer-shadow", PardnerColor.composerShadow),
        ("text", PardnerColor.text), ("muted", PardnerColor.muted), ("rail", PardnerColor.rail),
        ("brand", PardnerColor.brand), ("brand-ink", PardnerColor.brandInk),
        ("brand-soft", PardnerColor.brandSoft), ("brand-text", PardnerColor.brandText),
        ("agent", PardnerColor.agent), ("agent-ink", PardnerColor.agentInk),
        ("agent-soft", PardnerColor.agentSoft), ("agent-text", PardnerColor.agentText),
        ("ok-text", PardnerColor.okText), ("ok-soft", PardnerColor.okSoft),
        ("add-bg", PardnerColor.addBg), ("add-text", PardnerColor.addText),
        ("del-bg", PardnerColor.delBg), ("del-text", PardnerColor.delText),
        ("select", PardnerColor.select), ("hover", PardnerColor.hover), ("code-bg", PardnerColor.codeBg),
        ("container", PardnerColor.container), ("code-inline", PardnerColor.codeInline), ("table-head", PardnerColor.tableHead),
        ("mention-bg", PardnerColor.mentionBg), ("mention-text", PardnerColor.mentionText),
        ("side-text", PardnerColor.sideText), ("side-muted", PardnerColor.sideMuted), ("side-raised", PardnerColor.sideRaised),
        ("side-line", PardnerColor.sideLine), ("side-surface", PardnerColor.sideSurface), ("side-brand", PardnerColor.sideBrand),
        ("side-brand-soft", PardnerColor.sideBrandSoft), ("side-brand-text", PardnerColor.sideBrandText),
        ("side-del-text", PardnerColor.sideDelText), ("side-light-on", PardnerColor.sideLightOn), ("side-light-wait", PardnerColor.sideLightWait),
        ("side-light-off", PardnerColor.sideLightOff), ("viewer-ground", PardnerColor.viewerGround),
        ("viewer-scrim", PardnerColor.viewerScrim),
        ("scrollbar-knob", PardnerColor.scrollbarKnob), ("scrollbar-knob-hover", PardnerColor.scrollbarKnobHover),
        ("scrollbar-track", PardnerColor.scrollbarTrack),
    ]

    func testFiftyOneTokensEachWithBothValues() {
        XCTAssertEqual(Tokens.pairs.count, 51)
        XCTAssertEqual(Set(Self.members.map(\.0)), Set(Tokens.pairs.keys))
    }

    /// The light palette at half light (2026-12-04): the centre and the thread panel on a mid-light grey, clearly darker than a usual light theme, the containers inside a
    /// message darker than it, an inline code span with a ground of its own, and the sidebar's values the corrected reference's, unchanged.
    func testTheLightPaletteIsTheHalfLightGround() {
        let want = ["bg": "#D8DCE3", "panel": "#D8DCE3", "side": "#1F3357", "surface": "#E4E7EC", "raised": "#C6CCD5", "line": "#B9C0CA",
                    "text": "#1F2530", "muted": "#454E5E", "brand": "#2A56A6", "brand-soft": "#C2CFE6", "brand-text": "#1F4690",
                    "agent": "#E8A33D", "agent-ink": "#2A1B05", "agent-soft": "#E6D0A0", "agent-text": "#6B4504", "ok-text": "#164D33",
                    "ok-soft": "#BFD9C9", "add-bg": "#BFD9C9", "add-text": "#164D33", "del-bg": "#E5C4C6", "del-text": "#8A2328",
                    "select": "#C3CEE2", "hover": "#CFD4DC", "code-bg": "#CFD4DC", "container": "#CFD4DC", "code-inline": "#CED3DB",
                    "table-head": "#C6CCD5", "mention-bg": "#E6D0A0", "mention-text": "#6B4504",
                    "viewer-ground": "#C6CCD5", "brand-ink": "#FFFFFF",
                    "side-text": "#F4F6FA", "side-muted": "#B4C2DA", "side-raised": "rgba(255,255,255,.16)", "side-line": "rgba(255,255,255,.14)",
                    "side-surface": "rgba(255,255,255,.07)", "side-brand": "#8FB4F5", "side-brand-soft": "rgba(255,255,255,.18)",
                    "side-brand-text": "#FFFFFF", "side-del-text": "#F2B0B0"]
        for (name, hex) in want { XCTAssertEqual(Tokens.pairs[name]?.light, RGBA(hex), name) }
        XCTAssertNotEqual(Tokens.pairs["select"]?.light, Tokens.pairs["hover"]?.light, "the band of the open thread differs from the one under the pointer")
    }

    /// The light theme's steps (2026-11-29, half-light values 2026-12-04): a darker grey header over the reading surface, a composer with a firmer border and a soft shadow. In the
    /// dark theme the frame is the ground itself, the composer keeps the window's border and casts no shadow.
    func testTheFrameAndTheComposer() {
        XCTAssertEqual(Tokens.pairs["frame"]?.light, RGBA("#CDD2DA"))
        XCTAssertEqual(Tokens.pairs["frame"]?.dark, Tokens.pairs["bg"]?.dark)
        XCTAssertEqual(Tokens.pairs["composer-line"]?.light, RGBA("#A3ACB9"))
        XCTAssertEqual(Tokens.pairs["composer-line"]?.dark, Tokens.pairs["line"]?.dark)
        XCTAssertEqual(Tokens.pairs["composer-shadow"]?.light, RGBA("rgba(31,37,48,.14)"))
        XCTAssertEqual(Tokens.pairs["composer-shadow"]?.dark.alpha, 0)
    }

    /// The dark values the pass adds or keeps: containers and code on the grounds of the sketch, and the mention as a gold wash with light gold text (the first hand test's softer one).
    func testTheDarkValuesOfTheReadingPass() {
        let want = ["bg": "#1B1B1B", "panel": "#1B1B1B", "side": "#161616", "code-bg": "#232323", "container": "#232323", "code-inline": "#2A2A2A",
                    "table-head": "#202020", "mention-bg": "rgba(233,176,79,.2)", "mention-text": "#F0C987", "select": "rgba(127,169,240,.1)", "hover": "rgba(255,255,255,.04)"]
        for (name, hex) in want { XCTAssertEqual(Tokens.pairs[name]?.dark, RGBA(hex), name) }
        XCTAssertEqual(Tokens.pairs["mention-text"]?.dark, Tokens.pairs["agent-text"]?.dark, "the dark mention reads in the agent's soft gold text")
    }

    /// The dark theme is not touched by the sidebar's tokens: each takes the dark value of the window's token of its role.
    func testTheSidebarTokensAreTheWindowsInTheDarkTheme() {
        for role in ["text", "muted", "raised", "line", "surface", "brand", "brand-soft", "brand-text", "del-text"] {
            XCTAssertEqual(Tokens.pairs["side-" + role]?.dark, Tokens.pairs[role]?.dark, role)
        }
    }

    /// The connection light's three colours are made for the sidebar's ground, which is dark blue in the light theme and near black in the dark one:
    /// one value for both themes, as the sidebar's error line has, and not the amber of a mention or a bot.
    func testTheConnectionLightsColoursAreOneValueInBothThemes() throws {
        let want = ["side-light-on": "#4FD18B", "side-light-wait": "#F0B33C", "side-light-off": "#FF6B63"]
        for (name, hex) in want {
            let pair = try XCTUnwrap(Tokens.pairs[name], name)
            XCTAssertEqual(pair.light, RGBA(hex), name)
            XCTAssertEqual(pair.dark, RGBA(hex), name)
        }
        XCTAssertNotEqual(Tokens.pairs["side-light-wait"]?.light, Tokens.pairs["agent"]?.light, "the agent's amber means a mention or a bot")
    }

    /// The scroll bar's three tokens (approved 2026-11-27): the grey of the muted text at 40 and 65 percent for the knob, 10 for the track in the light
    /// theme; the dark theme's grey at 35, 60 and 8.
    func testTheScrollBarTokens() {
        let want = ["scrollbar-knob": ("rgba(91,102,118,.4)", "rgba(166,166,166,.35)"),
                    "scrollbar-knob-hover": ("rgba(91,102,118,.65)", "rgba(166,166,166,.6)"),
                    "scrollbar-track": ("rgba(91,102,118,.1)", "rgba(166,166,166,.08)")]
        for (name, values) in want {
            XCTAssertEqual(Tokens.pairs[name]?.light, RGBA(values.0), name)
            XCTAssertEqual(Tokens.pairs[name]?.dark, RGBA(values.1), name)
        }
    }

    func testParser() {
        XCTAssertEqual(RGBA("#FF8000")?.green ?? 0, 128.0 / 255, accuracy: 1e-9)
        XCTAssertEqual(RGBA("rgba(127,169,240,.18)")?.alpha, 0.18)
        XCTAssertNil(RGBA("red"))
        XCTAssertNil(RGBA("#FFF"))
        XCTAssertNil(RGBA("rgba(1,2,3)"))
    }

    private func resolve(_ color: Color, _ name: NSAppearance.Name) -> NSColor {
        var out = NSColor.clear
        NSAppearance(named: name)!.performAsCurrentDrawingAppearance {
            out = NSColor(color).usingColorSpace(.sRGB)!
        }
        return out
    }

    func testResolvedColoursEqualTheJSONInBothAppearances() {
        let tol = 1.0 / 255
        for (name, color) in Self.members {
            let pair = Tokens.pairs[name]!
            for (appearance, want) in [(NSAppearance.Name.aqua, pair.light), (.darkAqua, pair.dark)] {
                let got = resolve(color, appearance)
                let label = "\(name) \(appearance.rawValue)"
                XCTAssertEqual(got.redComponent, want.red, accuracy: tol, label)
                XCTAssertEqual(got.greenComponent, want.green, accuracy: tol, label)
                XCTAssertEqual(got.blueComponent, want.blue, accuracy: tol, label)
                XCTAssertEqual(got.alphaComponent, want.alpha, accuracy: tol, label)
            }
        }
    }

    // The pairs and the method of actions/scripts/2026-11-19-design-extract/contrast.py.
    static let pairs = [
        ("text", "bg"), ("muted", "bg"), ("side-muted", "side"), ("muted", "raised"), ("side-text", "side"), ("side-del-text", "side"),
        ("side-light-on", "side"), ("side-light-wait", "side"), ("side-light-off", "side"),
        ("brand-ink", "brand"), ("brand-text", "brand-soft"), ("brand-text", "bg"), ("agent-ink", "agent"),
        ("agent-text", "agent-soft"), ("ok-text", "ok-soft"), ("add-text", "add-bg"), ("del-text", "del-bg"),
        ("mention-text", "mention-bg"), ("text", "container"), ("muted", "container"), ("text", "code-inline"), ("muted", "frame"), ("text", "select"),
        ("text", "viewer-ground"), ("muted", "viewer-ground"),
    ]

    private func over(_ f: RGBA, _ b: [Double]) -> [Double] {
        [f.red, f.green, f.blue].enumerated().map { ($0.element * f.alpha + b[$0.offset] * (1 - f.alpha)) }
    }

    private func luminance(_ c: [Double]) -> Double {
        let l = c.map { $0 <= 0.04045 ? $0 / 12.92 : pow(($0 + 0.055) / 1.055, 2.4) }
        return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2]
    }

    /// The file viewer's ground is `bg` darkened in both themes (file-viewer design, 3.4).
    func testTheViewerGroundIsDarkerThanTheWindowsInBothThemes() throws {
        let ground = try XCTUnwrap(Tokens.pairs["viewer-ground"]), bg = try XCTUnwrap(Tokens.pairs["bg"])
        func lum(_ c: RGBA) -> Double { luminance([c.red, c.green, c.blue]) }
        XCTAssertLessThan(lum(ground.light), lum(bg.light), "light")
        XCTAssertLessThan(lum(ground.dark), lum(bg.dark), "dark")
    }

    /// The scrim dims the window's content under the viewer's card: black at half opacity, the same in both themes (file-viewer design, 3.4, revision 6).
    func testTheViewerScrimIsBlackAtHalfOpacityInBothThemes() throws {
        let scrim = try XCTUnwrap(Tokens.pairs["viewer-scrim"])
        for colour in [scrim.light, scrim.dark] { XCTAssertEqual(colour, RGBA("rgba(0,0,0,.5)")) }
    }

    func testTextOnGroundPairsKeepAAInBothThemes() {
        XCTAssertEqual(Self.pairs.count, 25)
        for theme in ["light", "dark"] {
            let pick = { (n: String) in theme == "light" ? Tokens.pairs[n]!.light : Tokens.pairs[n]!.dark }
            let base = [pick("bg").red, pick("bg").green, pick("bg").blue]
            for (fg, bg) in Self.pairs {
                let ground = over(pick(bg), base)
                let ink = over(pick(fg), ground)
                let (a, b) = (luminance(ink), luminance(ground))
                let ratio = (max(a, b) + 0.05) / (min(a, b) + 0.05)
                XCTAssertGreaterThanOrEqual(ratio, 4.5, "\(fg) on \(bg), \(theme): \(ratio)")
            }
        }
    }
}

final class MetricsTests: XCTestCase {
    func testTheRadiiAndTheGapAreDecisionFivesValues() {
        XCTAssertEqual(PardnerMetrics.controlRadius, 7)
        XCTAssertEqual(PardnerMetrics.containerRadius, 12)
        XCTAssertEqual(PardnerMetrics.thumbnailRadius, 8)
        XCTAssertEqual(PardnerMetrics.gap, 8)
    }

    func testABotsAnswerIsReadAtMost680Wide() {
        XCTAssertEqual(PardnerMetrics.answerWidth, 680)
    }
}

final class LayoutMetricsTests: XCTestCase {
    func testTheRowsAndTheRhythmAreTheIssuesValues() {
        XCTAssertEqual([PardnerMetrics.headerHeight, PardnerMetrics.margin, PardnerMetrics.listEnd, PardnerMetrics.threadTitleRow, PardnerMetrics.threadDataRow], [56, 20, 16, 44, 28])
        XCTAssertEqual([PardnerMetrics.channelHeaderHeight, PardnerMetrics.channelTitleRow, PardnerMetrics.channelTitleInset], [54, 44, 10])
        XCTAssertEqual([PardnerMetrics.rowHeight, PardnerMetrics.userRowHeight], [30, 40])
        XCTAssertEqual([PardnerMetrics.messageGap, PardnerMetrics.groupGap, PardnerMetrics.cardGap], [20, 4, 10])
    }

    func testTheTypeScaleKeepsItsLineHeights() {
        XCTAssertEqual([PardnerFont.titleLine, PardnerFont.textLine, PardnerFont.secondaryLine, PardnerFont.codeLine], [22, 22, 16, 20])
    }

    func testTheReadingRhythmIsTheSketchs() {
        XCTAssertEqual([PardnerMetrics.paragraphGap, PardnerMetrics.blockGap, PardnerMetrics.itemGap, PardnerMetrics.messageGap], [10, 12, 4, 20])
        XCTAssertEqual([PardnerMetrics.headingBefore, PardnerMetrics.headingAfter], [16, 6])
        XCTAssertEqual([PardnerMetrics.listIndent, PardnerMetrics.quoteBar, PardnerMetrics.quotePad, PardnerMetrics.toolIndent, PardnerMetrics.toolGuide], [20, 2, 12, 16, 1])
    }

    func testAPreviewsBodyHasItsRoom() {
        XCTAssertEqual([PardnerMetrics.previewPadX, PardnerMetrics.previewPadY], [12, 6])
    }

    func testTheHeadingsAndTheToolRowsHaveTheirOwnScale() {
        XCTAssertEqual([PardnerFont.headingLine, PardnerFont.headingLine1], [22, 24])
        XCTAssertEqual([PardnerFont.headingSize, PardnerFont.headingSize1, PardnerFont.toolSize], [14, 16, 12.5])
    }
}
