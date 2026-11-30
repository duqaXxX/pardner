// The mechanisms the thread panel's composer in the scroll relies on (design 2026-11-29, section 5, probes 2 and 3), each on a scratch view that has
// the panel's structure: a lazy stack of rows in a plain stack with a spacer and a composer, in a scroll view that follows its end. Probe 1 (the lazy
// stack stays lazy in a plain stack) is measured on the first test's way.
@testable import Screens
import SwiftUI
import XCTest

@MainActor
final class ThreadScrollProbeTests: XCTestCase {
    private static let composerHeight: CGFloat = 120
    private static let margin: CGFloat = 20
    private static let top: CGFloat = 16

    /// Rows of varied heights (the lazy stack estimates the ones it has not built), then a composer with its bottom margin.
    private struct Scratch: View {
        let rows: Int
        /// The row `scrollTo(id:)` is asked for, `nil` while none is.
        var target: Int?
        var built: Built
        @State private var position = ScrollPosition()
        @State private var viewport: CGFloat = 0

        var body: some View {
            ScrollView {
                VStack(spacing: 0) {
                    LazyVStack(alignment: .leading, spacing: 0) {
                        ForEach(0..<rows, id: \.self) { i in
                            Color.gray.opacity(0.3).frame(height: ThreadScrollProbeTests.height(of: i)).id(i)
                                .onAppear { built.indexes.insert(i) }
                                .onGeometryChange(for: CGRect.self) { $0.frame(in: .scrollView) } action: { built.frames[i] = $0 }
                        }
                    }
                    .scrollTargetLayout()
                    .padding(.top, ThreadScrollProbeTests.top)
                    Spacer(minLength: 0)
                    Color.blue.opacity(0.3).frame(height: ThreadScrollProbeTests.composerHeight).padding(.bottom, ThreadScrollProbeTests.margin)
                }
                .frame(minHeight: viewport)
            }
            .followsBottom($position, viewport: $viewport)
            .onAppear { position.scrollTo(edge: .bottom) }
            .onChange(of: target) { if let target { position.scrollTo(id: target, anchor: .bottom) } }
            .defaultScrollAnchor(.bottom)
        }
    }

    /// What the rows report: the ones built, and where each stands in the scroll view.
    private final class Built {
        var indexes: Set<Int> = []
        var frames: [Int: CGRect] = [:]
    }

    private static func height(of row: Int) -> CGFloat { CGFloat(24 + (row * 37) % 110) }

    private func wheelUp(_ scroll: NSScrollView, turns: Int) throws {
        for _ in 0..<turns {
            let wheel = try XCTUnwrap(CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 1, wheel1: 400, wheel2: 0, wheel3: 0))
            scroll.scrollWheel(with: try XCTUnwrap(NSEvent(cgEvent: wheel)))
            ScrollHost.spin(0.1)
        }
        ScrollHost.spin(0.5)
    }

    /// Probe 2 (and probe 1): `scrollTo(id:)` reaches a row of the nested lazy stack, from the end of a long list to a row far above it, and the rows
    /// that stay off screen are not built.
    func testScrollToIDReachesARowOfTheNestedLazyStack() throws {
        let built = Built()
        let hosting = ScrollHost.host(Scratch(rows: 300, built: built))
        defer { hosting.window?.orderOut(nil) }
        ScrollHost.spin(1.0)
        let scroll = try XCTUnwrap(ScrollHost.scrollView(in: hosting))
        XCTAssertEqual(scroll.documentVisibleRect.maxY, scroll.documentView?.frame.height ?? -1, accuracy: 1, "opens at the end")
        XCTAssertLessThan(built.indexes.count, 100, "a lazy stack in a plain stack stays lazy: built \(built.indexes.count) of 300")

        let row = 40
        hosting.rootView = Scratch(rows: 300, target: row, built: built)
        ScrollHost.spin(1.0)
        // The row's own frame in the scroll view: its bottom edge is the view's bottom edge (the heights above it are estimates until built).
        let frame = try XCTUnwrap(built.frames[row], "the row is built and reports its frame")
        XCTAssertEqual(frame.maxY, scroll.documentVisibleRect.height, accuracy: 2, "the row's bottom is the view's bottom: row \(frame), visible \(scroll.documentVisibleRect)")
        XCTAssertTrue(built.indexes.contains(row), "the row is built")
    }

    /// Probe 3: while the view is at its end, rows of varied heights added one by one keep the end, with the composer's bottom margin in view
    /// after each growth, and a view scrolled up stays where it is.
    func testTheEndHoldsOnGrowthWithTheComposersMarginInView() throws {
        let built = Built()
        var rows = 30
        let hosting = ScrollHost.host(Scratch(rows: rows, built: built))
        defer { hosting.window?.orderOut(nil) }
        ScrollHost.spin(1.0)
        let scroll = try XCTUnwrap(ScrollHost.scrollView(in: hosting))
        for _ in 0..<8 {
            rows += 3
            hosting.rootView = Scratch(rows: rows, built: built)
            ScrollHost.spin(0.4)
            let document = try XCTUnwrap(scroll.documentView).frame.height
            XCTAssertEqual(scroll.documentVisibleRect.maxY, document, accuracy: 1, "the end, with the margin, at \(rows) rows: visible \(scroll.documentVisibleRect)")
        }

        try wheelUp(scroll, turns: 6)
        let reading = scroll.documentVisibleRect.origin.y
        XCTAssertLessThan(reading, (scroll.documentView?.frame.height ?? 0) - scroll.documentVisibleRect.height - 1000, "scrolled up: \(scroll.documentVisibleRect)")
        for _ in 0..<3 {
            rows += 3
            hosting.rootView = Scratch(rows: rows, built: built)
            ScrollHost.spin(0.4)
            XCTAssertEqual(scroll.documentVisibleRect.origin.y, reading, accuracy: 2, "a reader scrolled up stays at \(rows) rows")
        }
    }
}
