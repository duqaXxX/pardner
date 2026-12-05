// What the owner sees in the New issue window with templates (issue templates design, section 3): the chooser and a form's fields draw, and a long list or a long form
// scrolls in a window of a bounded height instead of growing past the screen. A real window over the stand-in link of `FilesPanelFixture`; the rules are in
// GithubIssueTemplatesTests and GithubIssueTemplateFormTests.
import AppKit
@testable import Conversation
import DesignSystem
import Foundation
@testable import Relay
@testable import Screens
import SwiftUI
import XCTest

@MainActor
final class GithubIssueTemplateWindowTests: XCTestCase {
    private func host(_ form: IssueForm) -> NSHostingView<AnyView> { host(AnyView(IssueWindow(form: form))) }

    private func host(_ view: AnyView) -> NSHostingView<AnyView> {
        _ = NSApplication.shared
        PardnerFonts.register()
        let hosting = NSHostingView(rootView: view)
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 520, height: 900), styleMask: [.titled], backing: .buffered, defer: false)
        window.contentView = hosting
        window.isReleasedWhenClosed = false
        window.orderFront(nil)
        addTeardownBlock { window.close() }
        hosting.layoutSubtreeIfNeeded()
        return hosting
    }

    private func form(_ templates: String) async throws -> IssueForm {
        let r = FilesPanelFixture(panelsServed: ["files", "github", "issue-templates"])
        await r.github.follow(r.githubPlace, thread: "ab12").value
        r.github.present = {}
        r.github.newIssue()
        let form = try XCTUnwrap(r.github.form)
        await r.until("the request") { r.log.sent.contains { $0.1.content.contains("\"panel\":\"issue-templates\"") } }
        r.log.blobs = [.file(Data(templates.utf8))]
        r.answer(request: r.log.sent.count, panel: "issue-templates")
        await form.templates.settleAnswered()
        addTeardownBlock { _ = r }
        return form
    }

    /// Heights the window reaches only once its content is drawn. Measured on 2026-12-05: the chooser with one template 296 pt, with three 428, the 50-field form 638. The
    /// window with only the title and the line that waits, or a form without its fields, is well below the floor, and each floor is far enough from the drawn
    /// content that a rendering difference of the OS cannot cross it.
    private static let chooserFloor: CGFloat = 200
    private static let formFloor: CGFloat = 400

    private func height(_ hosting: NSView) -> CGFloat {
        hosting.layoutSubtreeIfNeeded()
        return hosting.fittingSize.height
    }

    private func picture(_ hosting: NSView) throws -> Data {
        hosting.layoutSubtreeIfNeeded()
        let rep = try XCTUnwrap(hosting.bitmapImageRepForCachingDisplay(in: hosting.bounds))
        hosting.cacheDisplay(in: hosting.bounds, to: rep)
        return try XCTUnwrap(rep.representation(using: .png, properties: [:]))
    }

    /// Reads `value` of the window until `condition` holds of it, for what SwiftUI draws on a later turn of the run loop than the model's change; the last value read, when
    /// `timeout` passes first, for the caller's assertion to fail on.
    private func until<T>(timeout: Double = 5, _ value: () throws -> T, _ condition: (T) -> Bool) async throws -> T {
        let end = ContinuousClock.now + .seconds(timeout)
        var read = try value()
        while !condition(read), ContinuousClock.now < end {
            try await Task.sleep(for: .milliseconds(10))
            read = try value()
        }
        return read
    }

    /// The window as it stands once it stops changing: two readings in a row alike, counted only while `ready` holds (the content the test is about is up, not the window
    /// before SwiftUI drew it, which two readings could find alike too). Fails with `what` when `ready` and a steady reading do not come within `timeout`.
    private func settled<T: Equatable>(_ what: String, timeout: Double = 5, ready: () -> Bool, _ value: () throws -> T) async throws -> T {
        let end = ContinuousClock.now + .seconds(timeout)
        var last: T?
        while ContinuousClock.now < end {
            if ready() {
                let now = try value()
                if now == last { return now }
                last = now
            } else {
                last = nil
            }
            try await Task.sleep(for: .milliseconds(10))
        }
        XCTFail("\(what) did not come up and hold within \(timeout) s")
        return try value()
    }

    func testTheChooserAndAFormDrawAndEachChoiceChangesTheWindow() async throws {
        let form = try await form(IssueTemplatesFixture.list())
        let hosting = host(form)
        XCTAssertEqual(form.step, .choosing)
        let chooser = try await settled("the chooser", ready: { height(hosting) > Self.chooserFloor }) { try picture(hosting) }
        form.choose(try XCTUnwrap(form.templates.value?.templates.first))
        let fields = try await until({ try picture(hosting) }, { $0 != chooser })
        XCTAssertNotEqual(chooser, fields, "the chooser gives way to the fields")
        form.chooseAgain()
        let again = try await until({ try picture(hosting) }, { $0 == chooser })
        XCTAssertEqual(again, chooser, "Choose another template: the chooser again")
        form.chooseBlank()
        let blank = try await until({ try picture(hosting) }, { $0 != chooser && $0 != fields })
        XCTAssertNotEqual(blank, fields)
        XCTAssertNotEqual(blank, chooser)
    }

    /// The owner's hand test of 2026-12-05: with a template's fields, the room above the window's title was about twice the room under Create (71 and 34 points), since the
    /// hidden title bar's 28 points stay the top safe area and add to the top alone. The live window under a top safe area of 28 points is 56 points taller than with none:
    /// the 28 above and the same 28 at its foot. Measured on the window's size, no picture scanned.
    func testTheTopSafeAreaIsMatchedAtTheFootWithATemplatesFields() async throws {
        let r = FilesPanelFixture(panelsServed: ["files", "github", "issue-templates"])
        await r.github.follow(r.githubPlace, thread: "ab12").value
        r.github.present = {}
        r.github.newIssue()
        let form = try XCTUnwrap(r.github.form)
        await r.until("the request") { r.log.sent.contains { $0.1.content.contains("\"panel\":\"issue-templates\"") } }
        r.log.blobs = [.file(Data(IssueTemplatesFixture.list().utf8))]
        r.answer(request: r.log.sent.count, panel: "issue-templates")
        await form.templates.settleAnswered()
        form.choose(try XCTUnwrap(form.templates.value?.templates.first { $0.kind == .form }))
        XCTAssertNotNil(form.chosenForm, "a template with fields, as in the owner's window")
        addTeardownBlock { _ = r }

        let bare = host(AnyView(LiveIssueWindow(panel: r.github)))
        let barred = host(AnyView(LiveIssueWindow(panel: r.github).safeAreaPadding(.top, 28)))
        let without = try await settled("the form", ready: { height(bare) > Self.formFloor }) { height(bare) }
        let with = try await settled("the form under the bar", ready: { height(barred) > without }) { height(barred) }
        XCTAssertEqual(with - without, 56, accuracy: 2, "28 points above the content and the same at its foot")
    }

    func testALongListAndALongFormScrollInsteadOfGrowingTheWindow() async throws {
        let many = (0..<20).map { IssueTemplatesFixture.question.replacingOccurrences(of: "question.md", with: "q\($0).md") }
        let few = try await form(IssueTemplatesFixture.list(Array(many.prefix(1))))
        let long = try await form(IssueTemplatesFixture.list(many))
        let (fewHosting, longHosting) = (host(few), host(long))
        let short = try await settled("the short list", ready: { height(fewHosting) > Self.chooserFloor }) { height(fewHosting) }
        let tall = try await until({ height(longHosting) }, { $0 > short })
        XCTAssertGreaterThan(tall, short, "more rows, more window")
        let listed = try await settled("the long list", ready: { height(longHosting) > short }) { height(longHosting) }
        XCTAssertLessThan(listed, 650, "up to a height the screen holds: the list scrolls")
        let fields = (0..<50).map { #"{"index":\#($0),"type":"input","label":"Field \#($0)","description":"d","required":false}"# }.joined(separator: ",")
        let big = #"{"file":"big.yml","oid":"2222222222222222222222222222222222222222","kind":"form","name":"Big","description":"","fields":[\#(fields)]}"#
        let form = try await form(IssueTemplatesFixture.list([big]))
        form.choose(try XCTUnwrap(form.templates.value?.templates.first))
        let bigHosting = host(form)
        let scrolled = try await settled("the big form", ready: { height(bigHosting) > Self.formFloor }) { height(bigHosting) }
        XCTAssertLessThan(scrolled, 750, "50 fields scroll in the window")
    }
}
