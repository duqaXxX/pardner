// What the owner sees and does in the GitHub panel's content (files and GitHub panels design, sections 6 and 7; D1, D3): the lists drawn by tab, the alert that
// stands in place of them, a ticked pull request that reaches the composer's message with its address, the New issue window. A real window over the stand-in link of
// `FilesPanelFixture`; the rules themselves are in GithubListTests, GithubPanelModelTests and GithubIssueTests.
import AppKit
@testable import Conversation
import DesignSystem
import Foundation
@testable import Relay
@testable import Screens
import SwiftUI
import XCTest

@MainActor
final class GithubPanelWindowTests: XCTestCase {
    private static let size = CGSize(width: 560, height: 900)
    /// Where the rows are: under the tabs, over the composer. Nothing there but rows is clicked.
    private static let rows = CGRect(x: 0, y: 70, width: 560, height: 400)

    private func host(_ view: some View, size: CGSize = GithubPanelWindowTests.size) -> NSHostingView<AnyView> {
        _ = NSApplication.shared
        PardnerFonts.register()
        let hosting = NSHostingView(rootView: AnyView(view.frame(width: size.width, height: size.height).background(PardnerColor.panel)
            .font(PardnerFont.ui(size: 14, weight: .regular)).foregroundStyle(PardnerColor.text)))
        let window = NSWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: [.titled], backing: .buffered, defer: false)
        window.contentView = hosting
        window.isReleasedWhenClosed = false
        window.orderFront(nil)
        addTeardownBlock { window.close() }
        hosting.layoutSubtreeIfNeeded()
        return hosting
    }

    private func make(_ r: FilesPanelFixture, composer: ComposerModel, composers: Composers) -> NSHostingView<AnyView> {
        // The panel's content over its foot, as `SidePanelFrame` stacks them.
        host(VStack(spacing: 0) {
            GithubContent(github: r.github, composer: composer).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            PanelComposer(composer: composer, composers: composers, targets: [], bot: r.mini, folder: r.github.list?.repository, target: Bindable(r.github).target)
        })
    }

    /// The panel's lists read, on the run loop the window turns.
    private func rig(_ blob: FetchOutcome = FilesPanelFixture.githubBlob(), sentence: String? = nil, served: [String] = ["files", "github"]) throws -> (FilesPanelFixture, ComposerModel, Composers) {
        let r = FilesPanelFixture(panelsServed: served)
        r.github.follow(r.githubPlace, thread: "ab12")
        r.log.blobs = [blob]
        r.answer(list: sentence == nil, sentence: sentence, panel: "github")
        XCTAssertTrue(wait { r.github.answered != nil }, "the answer is read from the panel's store")
        Task { await r.github.settleAnswered() }
        XCTAssertTrue(wait { r.github.list != nil || r.github.alert != nil }, "and its lists are fetched")
        let composers = Composers(conversation: r.conversation, devices: r.opener.devices) { [log = r.log] to, draft in
            log.sent.append((to, draft))
            return .queued(name: Data(repeating: 0xC0, count: 16))
        }
        return (r, composers.composer(channel: r.channel, panel: true), composers)
    }

    private func picture(_ hosting: NSView) throws -> Data {
        RunLoop.main.run(until: Date().addingTimeInterval(0.1))
        hosting.layoutSubtreeIfNeeded()
        let rep = try XCTUnwrap(hosting.bitmapImageRepForCachingDisplay(in: hosting.bounds))
        hosting.cacheDisplay(in: hosting.bounds, to: rep)
        return try XCTUnwrap(rep.tiffRepresentation)
    }

    /// The picture of `region` alone (points from the top left of the view).
    private func picture(_ hosting: NSView, in region: CGRect) throws -> Data {
        RunLoop.main.run(until: Date().addingTimeInterval(0.1))
        hosting.layoutSubtreeIfNeeded()
        let rep = try XCTUnwrap(hosting.bitmapImageRepForCachingDisplay(in: hosting.bounds))
        hosting.cacheDisplay(in: hosting.bounds, to: rep)
        let scale = CGFloat(rep.pixelsWide) / hosting.bounds.width
        let crop = CGRect(x: region.minX * scale, y: region.minY * scale, width: region.width * scale, height: region.height * scale)
        let image = try XCTUnwrap(rep.cgImage?.cropping(to: crop))
        return try XCTUnwrap(NSBitmapImageRep(cgImage: image).tiffRepresentation)
    }

    private var events = 0

    /// A real click at `point` (the view's own coordinates, y down) through the window's event path; no run loop turns.
    private func click(_ hosting: NSView, at point: CGPoint) throws {
        let window = try XCTUnwrap(hosting.window)
        let location = hosting.convert(NSPoint(x: point.x, y: hosting.isFlipped ? point.y : hosting.bounds.height - point.y), to: nil)
        for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
            events += 1
            let event = try XCTUnwrap(NSEvent.mouseEvent(with: type, location: location, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                                                         windowNumber: window.windowNumber, context: nil, eventNumber: events, clickCount: 1, pressure: 1))
            window.sendEvent(event)
        }
    }

    @discardableResult
    private func wait(_ seconds: Double = 5, until done: () -> Bool) -> Bool {
        let end = Date().addingTimeInterval(seconds)
        while !done() {
            if Date() >= end { return false }
            RunLoop.main.run(until: Date().addingTimeInterval(0.02))
        }
        return true
    }

    func testEachTabDrawsItsOwnRows() throws {
        let (r, composer, composers) = try rig()
        let hosting = make(r, composer: composer, composers: composers)
        let pulls = try picture(hosting)
        r.github.tab = .issues
        let open = try picture(hosting)
        r.github.tab = .commits
        let commits = try picture(hosting)
        XCTAssertEqual(Set([pulls, open, commits]).count, 3, "three different screens")
        r.github.tab = .pulls
        XCTAssertEqual(pulls, try picture(hosting), "and back to the first")
    }

    /// The end line is drawn under the issues when GitHub holds more open ones than the bot sent. The fixture sends one open issue: a count of 1 draws no line and a count of 2 draws it. The two answers differ in the tab's count too, so the pictures are compared in the rows' region alone, under the tabs, where only the line differs.
    func testTheIssuesEndWithTheLineThatCountsTheOnesNotShown() throws {
        func issues(openIssues: Int?) throws -> (end: String?, rows: Data) {
            let (r, composer, composers) = try rig(FilesPanelFixture.githubBlob(openIssues: openIssues))
            r.github.tab = .issues
            let hosting = make(r, composer: composer, composers: composers)
            return (r.github.issuesEnd, try picture(hosting, in: GithubPanelWindowTests.rows))
        }
        let all = try issues(openIssues: 1)
        let more = try issues(openIssues: 2)
        XCTAssertNil(all.end)
        XCTAssertEqual(more.end, "Showing the 1 newest of 2 open issues.")
        XCTAssertNil(try issues(openIssues: nil).end)
        XCTAssertEqual(all.rows, try issues(openIssues: nil).rows, "a count of what the bot sent, or none, adds no line")
        XCTAssertNotEqual(all.rows, more.rows, "a longer count draws the line under the rows")
    }

    /// Where the `raised` box is (the tabs row, the Send to chip), in points from the top left of the view drawn on its own (no window: a window's bitmap is in the display's colour space and shifts the tokens): the
    /// bounding box of the rows in the first 58 points that have 20 points or more of the `raised` token, as the container has; the ink's anti-aliasing has no row of that length.
    private func raisedBox(of view: some View, size: CGSize = GithubPanelWindowTests.size) throws -> CGRect {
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
        let scale = CGFloat(rep.pixelsWide) / size.width
        let pair = try XCTUnwrap(Tokens.pairs["raised"])
        let raised = [pair.light.red, pair.light.green, pair.light.blue].map { Int(round($0 * 255)) }
        var found: [(x: Int, y: Int)] = []
        for y in 0..<Int(58 * scale) {
            let row = (0..<rep.pixelsWide).filter { x in
                let c = rep.colorAt(x: x, y: y)?.usingColorSpace(.sRGB)
                return [c?.redComponent, c?.greenComponent, c?.blueComponent].map { Int(round(($0 ?? -1) * 255)) } == raised
            }
            if CGFloat(row.count) >= 20 * scale { found += row.map { ($0, y) } }
        }
        let xs = found.map(\.x), ys = found.map(\.y)
        let (left, right, top, bottom) = (try XCTUnwrap(xs.min()), try XCTUnwrap(xs.max()) + 1, try XCTUnwrap(ys.min()), try XCTUnwrap(ys.max()) + 1)
        return CGRect(x: CGFloat(left) / scale, y: CGFloat(top) / scale, width: CGFloat(right - left) / scale, height: CGFloat(bottom - top) / scale)
    }

    /// The GitHub content's tabs row is in one place whatever the list: the same top and height in the three lists, an empty list and a list over a run
    /// that failed, and at the panel's content margin (the leading edge of the hint and of the rows' checkboxes, 20 points) in each, even where the row is narrower (an empty list has no counts).
    func testTheTabsRowStandsInTheSamePlaceInEveryListAndState() throws {
        func place(_ blob: FetchOutcome, tab: GithubPanelModel.Tab) throws -> CGRect {
            let (r, composer, _) = try rig(blob)
            r.github.tab = tab
            return try raisedBox(of: GithubContent(github: r.github, composer: composer).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top))
        }
        let blob = FilesPanelFixture.githubBlob()
        let failed = FilesPanelFixture.githubBlob(errors: #"[{"source":"prs","message":"gh did not answer in 20 seconds."}]"#)
        let empty = FilesPanelFixture.githubBlob(prs: "", commits: "")
        let rows = [("pull requests", try place(blob, tab: .pulls)), ("issues", try place(blob, tab: .issues)),
                    ("commits", try place(blob, tab: .commits)), ("pull requests over a failed run", try place(failed, tab: .pulls)), ("empty pull requests", try place(empty, tab: .pulls)),
                    ("empty commits", try place(empty, tab: .commits))]
        let first = try XCTUnwrap(rows.first).1
        XCTAssertEqual(first.minY, 14, accuracy: 0.5, "the row is 14 points under the content's top")
        XCTAssertEqual(first.height, 32, accuracy: 0.5, "and 32 high (28 point items in a 2 point container)")
        for (name, row) in rows {
            XCTAssertEqual(row.minY, first.minY, accuracy: 0.5, "the tabs row's top: \(name)")
            XCTAssertEqual(row.height, first.height, accuracy: 0.5, "its height: \(name)")
            XCTAssertEqual(row.minX, 20, accuracy: 0.5, "the left edge on the content margin: \(name), at \(row)")
        }
        XCTAssertEqual(rows[0].1.width, rows[1].1.width, accuracy: 0.5, "the three lists' rows are as wide: the counts do not depend on the tab")
    }

    /// The lists of 12 pull requests, 34 open issues and 30 commits: two digit counts, which take the most room.
    private func crowded() -> FetchOutcome {
        func many(_ n: Int, _ make: (Int) -> String) -> String { (1...n).map(make).joined(separator: ",") }
        return FilesPanelFixture.githubBlob(
            prs: many(12) { #"{"number":\#($0),"title":"P","author":"ada","updatedAt":"2026-12-02T08:00:00Z","isDraft":false,"headRefName":"f","baseRefName":"main","reviewDecision":"REVIEW_REQUIRED","checks":"failing 2","url":"https://github.com/o/demo/pull/\#($0)"}"# },
            issues: many(34) { #"{"number":\#($0 + 100),"title":"I","state":"OPEN","labels":[],"author":"bob","comments":3,"updatedAt":"2026-12-01T09:00:00Z","body":"","url":"https://github.com/o/demo/issues/\#($0)"}"# },
            commits: many(30) { #"{"sha":"\#(String(format: "%040x", $0))","author":"Ada","date":"2026-12-03T11:00:00+01:00","subject":"S"}"# })
    }

    /// The tabs row keeps the panel's 20 point margin from both edges at every width, with one digit counts and with two digit ones: where the words with their counts need more than the
    /// margin leaves (320 points, the column's least width, does for both) the counts are left out, so the row is narrower and still starts at the margin; where they fit, they show.
    func testTheTabsRowKeepsThePanelsMarginAtTheLeastWidth() throws {
        let (r, composer, _) = try rig(crowded())
        XCTAssertEqual(GithubPanelModel.Tab.allCases.map { r.github.count($0) }, [12, 34, 30], "two digit counts")
        let (one, oneComposer, _) = try rig()
        func row(_ github: GithubPanelModel, _ composer: ComposerModel, width: CGFloat) throws -> CGRect {
            try raisedBox(of: GithubContent(github: github, composer: composer).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top), size: CGSize(width: width, height: 400))
        }
        let wide = try row(r.github, composer, width: 560)
        for (name, github, composer) in [("two digit counts", r.github, composer), ("one digit counts", one.github, oneComposer)] {
            for tab in GithubPanelModel.Tab.allCases {
                github.tab = tab
                let least = try row(github, composer, width: Columns.panelLeast)
                XCTAssertGreaterThanOrEqual(least.minX, 20, "the row starts 20 points in from the column's edge at the least width: \(name), \(tab), \(least)")
                XCTAssertLessThanOrEqual(least.maxX, Columns.panelLeast - 20, "and ends 20 points from the other: \(name), \(tab), \(least)")
                XCTAssertEqual(least.minX, 20, accuracy: 0.5, "on the left margin: \(name), \(tab)")
                XCTAssertLessThan(least.width, wide.width, "without the counts, which do not fit: \(name), \(tab)")
            }
        }
        // Where the margin and the counts fit (the row with one digit counts is 295 points wide), the counts stay and the margin holds.
        one.github.tab = .pulls
        let roomy = try row(one.github, oneComposer, width: 340)
        XCTAssertEqual(roomy.width, try row(one.github, oneComposer, width: 560).width, accuracy: 0.5, "the counts show at 340 points with one digit")
        XCTAssertEqual(roomy.minX, 20, accuracy: 0.5, "on the left margin where the counts fit")
    }

    /// The rows of the three lists, with a title of capitals alone (no letter reaches below the baseline, so the title's ink is its cap height). With `pills`, a pull request
    /// carries its checks and review (`Checks pending 4/9`, `Review required`: capsules 20 points high, which stand in the title's line) and an issue two labels.
    private func spaced(pills: Bool = false) -> FetchOutcome {
        func pull(_ n: Int) -> String {
            #"{"number":\#(n),"title":"HEH EHE HEH","author":"ada","updatedAt":"2026-12-02T08:00:00Z","isDraft":false,"headRefName":"f","baseRefName":"main","reviewDecision":"\#(pills ? "REVIEW_REQUIRED" : "")","checks":"\#(pills ? "pending 4/9" : "none")","url":"https://github.com/o/demo/pull/\#(n)"}"#
        }
        func issue(_ n: Int) -> String {
            #"{"number":\#(n),"title":"HEH EHE HEH","state":"OPEN","labels":[\#(pills ? #"{"name":"bug","color":"d73a4a"},{"name":"help wanted","color":"008672"}"# : "")],"author":"bob","comments":0,"updatedAt":"2026-12-01T09:00:00Z","body":"","url":"https://github.com/o/demo/issues/\#(n)"}"#
        }
        func commit(_ n: Int) -> String { #"{"sha":"\#(String(format: "%040x", n))","author":"Ada","date":"2026-12-03T11:00:00+01:00","subject":"HEH EHE HEH"}"# }
        return FilesPanelFixture.githubBlob(prs: (1...3).map(pull).joined(separator: ","), issues: (1...3).map(issue).joined(separator: ","), commits: (1...3).map(commit).joined(separator: ","))
    }

    /// The checkboxes of a list's three rows, the ink of the first row's title (the first ink at the checkbox's height or above it), and every band of ink in the text column from there
    /// to the third row's line: a title and the line under it, a row after another.
    private func measured(_ r: FilesPanelFixture, _ composer: ComposerModel, tab: GithubPanelModel.Tab) throws -> (boxes: [PanelPixels.Band], title: PanelPixels.Band, ink: [PanelPixels.Band]) {
        r.github.tab = tab
        let size = CGSize(width: 560, height: 500)
        let rep = try PanelPixels.bitmap(of: GithubContent(github: r.github, composer: composer).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top), size: size)
        let boxes = try PanelPixels.bands(in: rep, size: size, x: 20...40).filter { abs($0.height - 14) < 1 && $0.top > 70 && $0.top < 300 }
        XCTAssertEqual(boxes.count, 3, "one checkbox a row: \(tab), \(boxes)")
        // The text column of the first row: the title's capitals, then the line under it.
        let ink = try PanelPixels.bands(in: rep, size: size, x: 48...90).filter { $0.top > boxes[0].top - 8 && $0.top < boxes[2].bottom + 30 }
        let title = try XCTUnwrap(ink.first { $0.top < boxes[0].top + 20 }, "the title's ink: \(tab)")
        return (boxes, title, ink)
    }

    /// The rows of every list have the owner's room: 10 points above and below a row's lines and 2 between the rows (they were 6 and 1, after his word that the rows were too close; the
    /// prototype's are 10 and 2). The ink of a row's last line and the next row's title are at least those 22 points apart, and not far beyond them: the font's own leading adds a few points
    /// (25 to 27 measured), so the window has room for a rendering difference and not for the old 13 points or for a row of 30. A pull request's title and a commit's subject are 13 points
    /// semibold; an issue's title is 12 points semibold, as high as the muted line under it (the owner's choice of round 6, the first of the options: the prototype's 14 and the 13 of the
    /// other lists were too large beside the labels). Each title's first line is level with its checkbox.
    func testTheRowsOfEveryListHaveRoomBetweenThem() throws {
        let (r, composer, _) = try rig(spaced())
        var titles: [CGFloat] = []
        for tab in GithubPanelModel.Tab.allCases {
            let (boxes, title, ink) = try measured(r, composer, tab: tab)
            XCTAssertEqual(ink.count, 6, "a title and a line under it in each of three rows: \(tab), \(ink)")
            for (above, below) in [(ink[1], ink[2]), (ink[3], ink[4])] {
                let gap = below.top - above.bottom
                XCTAssertGreaterThanOrEqual(gap, 22, "10 points below a row's lines, 2 between the rows and 10 above the next row's: \(tab)")
                XCTAssertLessThanOrEqual(gap, 30, "no more room than the owner asked for: \(tab)")
            }
            titles.append(title.height)
            XCTAssertEqual((title.top + title.bottom) / 2, (boxes[0].top + boxes[0].bottom) / 2, accuracy: 1, "the title's first line is level with its checkbox, an issue's of 12 points included: \(tab)")
        }
        XCTAssertEqual(titles.count, 3)
        XCTAssertEqual(titles[0], 10, accuracy: 0.5, "a title of 13 points has capitals 10 points high at one pixel a point (9.5 drawn)")
        XCTAssertEqual(titles[1], 9, accuracy: 0.5, "an issue's title of 12 points has capitals 9 points high (8.5 drawn): lower than a pull request's")
        XCTAssertEqual(titles[2], titles[0], accuracy: 0.5, "and a commit's subject")
    }

    /// A commit's short hash is on the line under its subject, as on the commit's card (the owner's hand test of 2026-12-05). A commit with no author and no date has nothing
    /// else under its subject: each row draws two lines, the subject and the hash, where a hash before the subject made one.
    func testACommitsHashIsOnTheLineUnderItsSubject() throws {
        func commit(_ n: Int) -> String { #"{"sha":"\#(String(format: "%040x", n))","author":"","date":"","subject":"HEH EHE HEH"}"# }
        let (r, composer, _) = try rig(FilesPanelFixture.githubBlob(commits: (1...3).map(commit).joined(separator: ",")))
        let (_, _, ink) = try measured(r, composer, tab: .commits)
        XCTAssertEqual(ink.count, 6, "the subject, then the hash under it, in each of three rows: \(ink)")
    }

    /// A commit's short hash is drawn in `brand-text`, the colour of a pull request's or an issue's number, so it stands apart from the muted author and date
    /// (the owner's hand test of 2026-12-05). The row drawn light holds ink of the token's light value; a muted hash drew none.
    func testACommitsHashIsDrawnInBrandText() throws {
        let commit = GithubList.Commit(sha: String(repeating: "ab12", count: 10), author: "Ada", date: "2026-12-03T11:00:00+01:00", subject: "HEH EHE HEH")
        let size = CGSize(width: 420, height: 70)
        let rep = try PanelPixels.bitmap(of: GithubCommitRow(commit: commit, composer: nil, source: nil, open: {}).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top), size: size)
        let brand = try XCTUnwrap(Tokens.pairs["brand-text"]?.light)
        var hits = 0
        for y in 0..<rep.pixelsHigh {
            for x in 0..<rep.pixelsWide {
                guard let c = rep.colorAt(x: x, y: y)?.usingColorSpace(.sRGB) else { continue }
                if abs(c.redComponent - brand.red) + abs(c.greenComponent - brand.green) + abs(c.blueComponent - brand.blue) < 0.12 { hits += 1 }
            }
        }
        XCTAssertGreaterThan(hits, 10, "the hash's glyphs in brand-text")
    }

    /// A row with pills (a pull request's checks and review, an issue's labels) has its checkbox level with the title's first line too: the capsules are 20 points high and push the
    /// title's baseline down, so the checkbox follows the title and not the row's top. The rows stay evenly spaced.
    func testTheCheckboxIsLevelWithTheTitleInRowsWithPills() throws {
        let (r, composer, _) = try rig(spaced(pills: true))
        for tab in [GithubPanelModel.Tab.pulls, .issues] {
            let (boxes, title, _) = try measured(r, composer, tab: tab)
            XCTAssertEqual((title.top + title.bottom) / 2, (boxes[0].top + boxes[0].bottom) / 2, accuracy: 1, "the title's first line is level with its checkbox, pills or not: \(tab)")
            let pitches = zip(boxes, boxes.dropFirst()).map { $1.top - $0.top }
            XCTAssertEqual(pitches[0], pitches[1], accuracy: 0.5, "the rows are evenly spaced: \(tab)")
            XCTAssertGreaterThanOrEqual(pitches[0], 57, "a row with pills is no lower than one without: \(tab)")
        }
    }

    /// The composer's "Send to" line is a chip of the app's own, 24 points high on `raised` and 20 points in from the panel's edge, not the system's pop-up button, whose arrows
    /// macOS paints in the accent blue while the window is active (a picture drawn offscreen cannot show that blue, so the test holds the chip's token).
    func testTheSendToControlIsTheAppsOwnChip() throws {
        let (r, composer, composers) = try rig()
        let chip = try raisedBox(of: PanelComposer(composer: composer, composers: composers, targets: [FilesPanel.Target(key: "ab12", title: "Fix the footer")], bot: r.mini, folder: nil,
                                                 target: Bindable(r.github).target).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top))
        XCTAssertEqual(chip.height, 24, accuracy: 0.5, "a 24 point high chip, at \(chip)")
        XCTAssertGreaterThan(chip.width, 60, "it holds the name of where the message goes")
        XCTAssertGreaterThan(chip.minX, 60, "after the words `Send to`")
    }

    /// How many pixels in the bottom 48 points of `view`, drawn on its own at the least width, differ from the panel's ground (taken at the bottom right corner, which no text reaches).
    private func inkAtTheFoot(of view: some View) throws -> Int {
        _ = NSApplication.shared
        PardnerFonts.register()
        let size = CGSize(width: Columns.panelLeast, height: 600)
        let hosting = NSHostingView(rootView: AnyView(view.frame(width: size.width, height: size.height).background(PardnerColor.panel)
            .font(PardnerFont.ui(size: 14, weight: .regular)).foregroundStyle(PardnerColor.text).environment(\.colorScheme, .light)))
        hosting.appearance = NSAppearance(named: .aqua)
        hosting.frame = NSRect(origin: .zero, size: size)
        hosting.layoutSubtreeIfNeeded()
        RunLoop.main.run(until: Date().addingTimeInterval(0.1))
        hosting.layoutSubtreeIfNeeded()
        let rep = try XCTUnwrap(hosting.bitmapImageRepForCachingDisplay(in: hosting.bounds))
        hosting.cacheDisplay(in: hosting.bounds, to: rep)
        let ground = try XCTUnwrap(rep.colorAt(x: rep.pixelsWide - 1, y: rep.pixelsHigh - 1)?.usingColorSpace(.sRGB))
        var ink = 0
        for y in (rep.pixelsHigh - Int(48 * CGFloat(rep.pixelsHigh) / size.height))..<rep.pixelsHigh {
            for x in 0..<rep.pixelsWide {
                let c = try XCTUnwrap(rep.colorAt(x: x, y: y)?.usingColorSpace(.sRGB))
                if abs(c.redComponent - ground.redComponent) + abs(c.greenComponent - ground.greenComponent) + abs(c.blueComponent - ground.blueComponent) > 0.05 { ink += 1 }
            }
        }
        return ink
    }

    /// `Pull requests and commits open read-only. Change them on GitHub.` stands under the rows of the pull requests and of the commits, and nowhere else: not under the issues, which can be opened from
    /// here, nor under an empty list or one whose run failed, where the empty line or the alert is what the panel has to say.
    func testTheReadOnlyNoteStandsUnderRowsAlone() throws {
        func ink(_ blob: FetchOutcome, tab: GithubPanelModel.Tab) throws -> Int {
            let (r, composer, _) = try rig(blob)
            r.github.tab = tab
            return try inkAtTheFoot(of: GithubContent(github: r.github, composer: composer).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top))
        }
        let rows = FilesPanelFixture.githubBlob()
        let empty = FilesPanelFixture.githubBlob(prs: "", commits: "")
        let failed = FilesPanelFixture.githubBlob(errors: #"[{"source":"prs","message":"gh did not answer in 20 seconds."},{"source":"commits","message":"gh did not answer in 20 seconds."}]"#, prs: "", commits: "")
        XCTAssertGreaterThan(try ink(rows, tab: .pulls), 0, "under the pull requests")
        XCTAssertGreaterThan(try ink(rows, tab: .commits), 0, "under the commits")
        XCTAssertEqual(try ink(rows, tab: .issues), 0, "not under the issues")
        XCTAssertEqual(try ink(empty, tab: .pulls), 0, "not under an empty list of pull requests")
        XCTAssertEqual(try ink(empty, tab: .commits), 0, "nor under an empty list of commits")
        XCTAssertEqual(try ink(failed, tab: .pulls), 0, "nor under a failed run of pull requests")
        XCTAssertEqual(try ink(failed, tab: .commits), 0, "nor under a failed run of commits")
    }

    func testAClickOnAnIssuesTitleOpensItInTheViewerAndTheRowDoesNotExpand() throws {
        let (r, composer, composers) = try rig()
        r.github.tab = .issues
        let hosting = make(r, composer: composer, composers: composers)
        let before = try picture(hosting)
        // The title of the one open issue: the scan goes down the rows' column, at a point inside the title and right of the filter's chips, and stops at the first click that opens it.
        for y in stride(from: Self.rows.minY, to: Self.rows.maxY, by: 4) where r.github.viewer.shown == nil {
            try click(hosting, at: CGPoint(x: 165, y: y))
        }
        XCTAssertEqual(r.github.viewer.shown?.number, 4, "a click on the title opens the issue in the viewer")
        XCTAssertTrue(composer.references.isEmpty, "opening an issue ticks nothing")
        XCTAssertEqual(before, try picture(hosting), "the text no longer opens under the row")
    }

    func testAClickOnAPullRequestsTitleOpensItsCardOnlyForABotThatServesTheCards() throws {
        for (served, opens) in [(["files", "github", "github-item"], true), (["files", "github"], false)] {
            let (r, composer, composers) = try rig(served: served)
            r.github.tab = .pulls
            let hosting = make(r, composer: composer, composers: composers)
            for y in stride(from: Self.rows.minY, to: Self.rows.maxY, by: 4) where r.github.viewer.shownPull == nil {
                try click(hosting, at: CGPoint(x: 165, y: y))
            }
            XCTAssertEqual(r.github.viewer.shownPull?.number, opens ? 18 : nil, "a click on the title opens the pull request's card (\(served))")
            XCTAssertTrue(composer.references.isEmpty, "opening a pull request ticks nothing")
        }
    }

    func testARefusalStandsInPlaceOfTheListsAndARunThatFailedStandsOverItsList() throws {
        let (r, composer, composers) = try rig()
        let hosting = make(r, composer: composer, composers: composers)
        let lists = try picture(hosting)
        let (refused, c2, k2) = try rig(sentence: "gh is not installed on the bot's machine.")
        XCTAssertNil(refused.github.list)
        XCTAssertNotNil(refused.github.alert)
        let alert = try picture(make(refused, composer: c2, composers: k2))
        XCTAssertNotEqual(lists, alert, "the alert row where the lists were")
        let (failed, c3, k3) = try rig(FilesPanelFixture.githubBlob(errors: #"[{"source":"prs","message":"gh did not answer in 20 seconds."}]"#))
        XCTAssertNotNil(failed.github.failure(of: .pulls))
        XCTAssertNotEqual(lists, try picture(make(failed, composer: c3, composers: k3)), "the alert above the pull requests")
    }

    /// The panel as the main window hosts it, in a stack that centres what does not fill it, over red: red anywhere means the panel did not take the column's height.
    private func leaves(red hosting: NSHostingView<AnyView>) throws -> [Bool] {
        _ = try picture(hosting)
        let rep = try XCTUnwrap(hosting.bitmapImageRepForCachingDisplay(in: hosting.bounds))
        hosting.cacheDisplay(in: hosting.bounds, to: rep)
        let scale = CGFloat(rep.pixelsHigh) / hosting.bounds.height
        return [4, hosting.bounds.height / 2, hosting.bounds.height - 4].map { y in
            let color = rep.colorAt(x: Int(4 * scale), y: Int(y * scale))?.usingColorSpace(.sRGB)
            return (color?.redComponent ?? 0) - (color?.greenComponent ?? 1) > 0.4 // the panel's ground is grey
        }
    }

    private func shown(_ r: FilesPanelFixture, composer: ComposerModel, composers: Composers) -> NSHostingView<AnyView> {
        host(ZStack {
            Color.red
            FilesPanel(bot: "mini", folder: "/work/demo", options: [.files, .github], selection: .constant(.github), close: {}, credentials: true,
                       content: AnyView(GithubContent(github: r.github, composer: composer)),
                       foot: AnyView(PanelComposer(composer: composer, composers: composers, targets: [], bot: r.mini, folder: r.github.list?.repository, target: Bindable(r.github).target)))
        })
    }

    func testThePanelFillsTheColumnInEveryState() throws {
        let (listed, c1, k1) = try rig()
        XCTAssertNotNil(listed.github.list)
        XCTAssertEqual(try leaves(red: shown(listed, composer: c1, composers: k1)), [false, false, false], "the lists")
        let (refused, c2, k2) = try rig(sentence: "This folder has no GitHub remote.")
        XCTAssertNotNil(refused.github.alert)
        XCTAssertEqual(try leaves(red: shown(refused, composer: c2, composers: k2)), [false, false, false], "a refusal: the header at the top, the composer at the bottom")
        let (failed, c3, k3) = try rig(FilesPanelFixture.githubBlob(errors: #"[{"source":"prs","message":"gh did not answer in 20 seconds."}]"#))
        XCTAssertEqual(try leaves(red: shown(failed, composer: c3, composers: k3)), [false, false, false], "a run that failed over its list")
        let old = FilesPanelFixture(panelsServed: ["files"])
        old.github.follow(old.githubPlace, thread: "ab12")
        XCTAssertEqual(old.github.status, GithubWords.update)
        let oldComposers = Composers(conversation: old.conversation, devices: old.opener.devices) { _, _ in .queued(name: Data(repeating: 0xC0, count: 16)) }
        XCTAssertEqual(try leaves(red: shown(old, composer: oldComposers.composer(channel: old.channel, panel: true), composers: oldComposers)), [false, false, false], "a bot too old")
        let waiting = FilesPanelFixture(panelsServed: ["files", "github"])
        let composers = Composers(conversation: waiting.conversation, devices: waiting.opener.devices) { _, _ in .queued(name: Data(repeating: 0xC0, count: 16)) }
        XCTAssertNil(waiting.github.list)
        XCTAssertEqual(try leaves(red: shown(waiting, composer: composers.composer(channel: waiting.channel, panel: true), composers: composers)), [false, false, false], "nothing read yet")
    }

    func testATickedPullRequestReachesTheComposersMessageWithItsAddress() throws {
        let (r, composer, composers) = try rig()
        let hosting = make(r, composer: composer, composers: composers)
        let unticked = try picture(hosting)
        // The checkbox of the one row: the scan goes down in steps and stops at the first click that ticks.
        var ticked: CGPoint?
        for y in stride(from: Self.rows.minY, to: Self.rows.maxY, by: 4) where composer.references.isEmpty {
            try click(hosting, at: CGPoint(x: 38, y: y))
            if !composer.references.isEmpty { ticked = CGPoint(x: 38, y: y) }
        }
        let point = try XCTUnwrap(ticked, "a click on a checkbox ticks the pull request")
        XCTAssertEqual(composer.references, [.pullRequest(number: 18, title: "Add a --version flag to the CLI", url: "https://github.com/o/demo/pull/18")])
        XCTAssertNotEqual(unticked, try picture(hosting), "a ticked row is drawn apart")
        try click(hosting, at: CGPoint(x: point.x, y: point.y + 8))
        XCTAssertTrue(composer.references.isEmpty, "the same box unticks it")
        XCTAssertEqual(unticked, try picture(hosting), "and the row is drawn as it was")
        try click(hosting, at: point)
        XCTAssertEqual(composer.references.count, 1)
        composer.address(to: r.mini)
        composer.edited("Review this")
        composer.submit()
        XCTAssertTrue(wait { r.log.sent.last?.1.content.contains("Review this") == true }, "the message is queued")
        let (to, draft) = try XCTUnwrap(r.log.sent.last)
        XCTAssertEqual(to, r.channel, "the panel's composer sends in the channel")
        let text = try XCTUnwrap((JSONSerialization.jsonObject(with: Data(draft.content.utf8)) as? [String: Any])?["text"] as? String)
        XCTAssertEqual(text, "Review this\n\nPull request #18 Add a --version flag to the CLI: https://github.com/o/demo/pull/18")
    }

    func testTheNewIssueWindowShowsWhatTheRequestCameTo() async throws {
        let r = FilesPanelFixture(panelsServed: ["files", "github"])
        await r.github.follow(r.githubPlace).value
        r.github.present = {}
        r.github.newIssue()
        let form = try XCTUnwrap(r.github.form)
        let hosting = host(IssueWindow(form: form), size: CGSize(width: 520, height: 420))
        let editing = try picture(hosting)
        form.title = "Crash"
        form.create()
        let waiting = try picture(hosting)
        XCTAssertNotEqual(editing, waiting, "the title, Create off and the waiting line")
        await r.until("the request") { r.log.sent.contains { $0.1.content.contains("\"panel\":\"issue\"") } }
        r.answer(request: r.log.sent.count, list: false, sentence: "The issue was not created. gh failed (exit 1): no", panel: "issue")
        await form.settle()
        let refused = try picture(hosting)
        XCTAssertNotEqual(waiting, refused, "the sentence in place of the wait")
        form.create()
        await r.until("the second request") { r.log.sent.filter { $0.1.content.contains("\"panel\":\"issue\"") }.count == 2 }
        r.answer(request: r.log.sent.count, panel: "issue")
        r.log.blobs = [.file(Data(#"{"number":12,"url":"https://github.com/o/demo/issues/12"}"#.utf8))]
        await form.settle()
        let opened = try picture(hosting)
        XCTAssertNotEqual(refused, opened, "Opened issue #12 with its link, and no Create")
    }
}
