// The Files panel's header line (files and GitHub panels design, section 5, "App"): which bot's machine, what the folder is called until the bot says the
// repository, and how long ago the list was read. Plain values: no window.
import AppKit
@testable import Conversation
import DesignSystem
import Foundation
@testable import Screens
import SwiftUI
import XCTest

final class FilesPanelTests: XCTestCase {
    func testTheHeaderNamesTheBotsMachine() {
        XCTAssertEqual(FilesPanel.machine(bot: "mini-dev"), "On mini-dev's machine")
        XCTAssertEqual(FilesPanel.machine(bot: nil), "No bot is set up here")
    }

    func testTheFolderIsNamedByItsLastComponent() {
        XCTAssertEqual(FilesPanel.folderName("/work/pardner/demo"), "demo")
        XCTAssertEqual(FilesPanel.folderName("/work/pardner/demo/"), "demo", "a trailing slash")
        XCTAssertEqual(FilesPanel.folderName("/work/my project.v2"), "my project.v2", "spaces and dots")
        XCTAssertEqual(FilesPanel.folderName("/work/caf\u{E9}"), "caf\u{E9}")
        XCTAssertEqual(FilesPanel.folderName("/"), "/")
        XCTAssertNil(FilesPanel.folderName(""))
        XCTAssertNil(FilesPanel.folderName(nil))
    }

    func testTheBotIsTheThreadsAndElseTheChannelsFirst() {
        let thread = Data(repeating: 1, count: 32), first = Data(repeating: 2, count: 32), second = Data(repeating: 3, count: 32)
        XCTAssertEqual(FilesPanel.bot(thread: thread, channel: [first, second]), thread)
        XCTAssertEqual(FilesPanel.bot(thread: nil, channel: [first, second]), first)
        XCTAssertNil(FilesPanel.bot(thread: nil, channel: []))
    }

    func testTheUpdatedWordsFollowTheAge() {
        let now = Date(timeIntervalSince1970: 1_700_000_000)
        func words(_ age: TimeInterval) -> String? { FilesPanel.updated(now.addingTimeInterval(-age), now: now) }
        XCTAssertNil(FilesPanel.updated(nil, now: now), "nothing read yet")
        XCTAssertEqual(words(0), "Updated just now")
        XCTAssertEqual(words(59), "Updated just now")
        XCTAssertEqual(words(60), "Updated 1 min ago")
        XCTAssertEqual(words(59 * 60), "Updated 59 min ago")
        XCTAssertEqual(words(3600), "Updated 1 h ago")
        XCTAssertEqual(words(23 * 3600), "Updated 23 h ago")
        XCTAssertEqual(words(24 * 3600), "Updated \(Naming.dateTime(now.addingTimeInterval(-86_400)))")
        XCTAssertEqual(words(-30), "Updated just now", "a read stamped by a clock a little ahead")
    }

    /// The pixels of the panel drawn with the age as of `now` (the accessibility tree of a hosted view is empty in a test run, so the text is compared as drawn).
    @MainActor private func drawn(updated: Date?, now: Date?) throws -> Data {
        _ = NSApplication.shared
        PardnerFonts.register()
        let hosting = NSHostingView(rootView: FilesPanel(bot: "mini", folder: "/work/demo", updated: updated, options: [.files], selection: .constant(.files), close: {}, now: now))
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 600, height: 120), styleMask: [.titled], backing: .buffered, defer: false)
        window.contentView = hosting
        window.isReleasedWhenClosed = false
        window.orderFront(nil)
        defer { window.close() }
        RunLoop.main.run(until: Date().addingTimeInterval(0.3))
        hosting.layoutSubtreeIfNeeded()
        let rep = try XCTUnwrap(hosting.bitmapImageRepForCachingDisplay(in: hosting.bounds))
        hosting.cacheDisplay(in: hosting.bounds, to: rep)
        return try XCTUnwrap(rep.tiffRepresentation)
    }

    @MainActor
    func testTheAgeTheHeaderDrawsFollowsTheClockItIsGiven() throws {
        let read = Date(timeIntervalSince1970: 1_700_000_000)
        let justNow = try drawn(updated: read, now: read.addingTimeInterval(30))
        let later = try drawn(updated: read, now: read.addingTimeInterval(3 * 3600))
        XCTAssertNotEqual(justNow, later, "the header says another age at a later clock")
        XCTAssertEqual(justNow, try drawn(updated: read, now: read.addingTimeInterval(45)), "and the same words at one that reads the same")
        XCTAssertNotEqual(justNow, try drawn(updated: nil, now: read.addingTimeInterval(30)), "no age before the first read")
    }

    // MARK: the composer's picker

    /// A channel with two threads of bot `x` and one of bot `y`, the three started by the person.
    private struct Threads {
        let x = Data(repeating: 3, count: 32), y = Data(repeating: 4, count: 32)
        let channel: Channel
        let first: String, second: String, third: String

        @MainActor init() throws {
            var s = ScrollFixture()
            let first = s.put(2, s.alice, ["text": "first"], to: x), second = s.put(2, s.alice, ["text": "second"], to: y), third = s.put(2, s.alice, ["text": "third"], to: x)
            channel = try XCTUnwrap(s.model.channels[s.channel])
            (self.first, self.second, self.third) = (first.hex, second.hex, third.hex)
        }
    }

    @MainActor
    func testThePickerOffersTheThreadsOfThePanelsBotOnly() throws {
        let t = try Threads()
        let own: Set<Data> = [t.x, t.y]
        XCTAssertEqual(Set(t.channel.sessions.map(\.key)), [t.first, t.second, t.third])
        XCTAssertEqual(FilesPanel.targets(in: t.channel, ownBots: own, bot: t.x).map(\.key), [t.third, t.first], "the panel lists x's files: x's threads, newest first")
        XCTAssertEqual(FilesPanel.targets(in: t.channel, ownBots: own, bot: t.y).map(\.key), [t.second], "the list follows the panel's bot")
        XCTAssertTrue(FilesPanel.targets(in: t.channel, ownBots: own, bot: nil).isEmpty, "no bot, no thread")
        XCTAssertTrue(FilesPanel.targets(in: t.channel, ownBots: [t.y], bot: t.x).isEmpty, "a bot that is not the person's is no one to send to")
        XCTAssertTrue(FilesPanel.targets(in: t.channel, ownBots: own, bot: t.x).allSatisfy { !$0.title.isEmpty })
    }

    @MainActor
    func testATargetOfTheOtherBotFallsBackToANewThread() throws {
        let t = try Threads()
        let own: Set<Data> = [t.x, t.y]
        XCTAssertEqual(FilesPanel.target(t.second, in: FilesPanel.targets(in: t.channel, ownBots: own, bot: t.y)), t.second)
        XCTAssertNil(FilesPanel.target(t.second, in: FilesPanel.targets(in: t.channel, ownBots: own, bot: t.x)), "y's thread, chosen while the panel was about y, is not offered for x")
    }

    func testAPickedThreadThatWentFallsBackToANewThread() {
        let targets = [FilesPanel.Target(key: "a", title: "A"), FilesPanel.Target(key: "b", title: "B")]
        XCTAssertEqual(FilesPanel.target("b", in: targets), "b")
        XCTAssertNil(FilesPanel.target(nil, in: targets), "a new thread")
        XCTAssertNil(FilesPanel.target("gone", in: targets), "never a thread the picker no longer offers")
    }

    func testTheHeaderNamesTheRepositoryTheBotSaysElseTheFolder() {
        XCTAssertEqual(FilesPanel.title(repository: "o/demo", folder: "/work/other"), "o/demo")
        XCTAssertEqual(FilesPanel.title(repository: nil, folder: "/work/demo"), "demo")
        XCTAssertEqual(FilesPanel.title(repository: "", folder: "/work/demo"), "demo", "an empty name is none")
        XCTAssertNil(FilesPanel.title(repository: nil, folder: nil))
    }
}
