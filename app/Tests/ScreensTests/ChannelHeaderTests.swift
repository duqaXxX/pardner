// The channel header's decisions (window redesign, unit 1d): the count the Sessions tab carries. Over the synthetic samples.
import Conversation
import DesignSystem
import Foundation
import ProtocolHost
@testable import Screens
import SwiftUI
import XCTest

final class ChannelHeaderTests: XCTestCase {
    func testTheSessionsTabCountsTheChannelsSessions() throws {
        let sample = Samples.model()
        let channel = try XCTUnwrap(sample.model.channels[sample.channel])
        XCTAssertEqual(ChannelHeader.sessionsCount(channel), 3)
    }

    func testAChannelWithoutSessionsCarriesNoCount() throws {
        var model = ReadingModel()
        model.take(view: .object([
            "do": .string("message"), "position": .number(1), "channel": .bytes(Samples.channel), "sender": .bytes(Samples.bob),
            "name": .bytes(Data(repeating: 1, count: 16)), "epoch": .bytes(Data(repeating: 9, count: 32)), "time": .number(1_763_600_000_000),
            "kind": .number(1), "to": .null, "blobs": .array([]), "files": .array([]), "re": .null, "again": .bool(false),
            "text": .string(#"{"markdown":"Morning."}"#),
        ]))
        let channel = try XCTUnwrap(model.channels[Samples.channel])
        XCTAssertTrue(channel.sessions.isEmpty)
        XCTAssertNil(ChannelHeader.sessionsCount(channel))
    }

    /// The bot's chip is as wide as a short name and stops at the cap for a long one, which it cuts rather than lets run past its border.
    @MainActor
    func testTheBotChipHugsAShortNameAndCapsALongOne() throws {
        func width(_ name: String) throws -> CGFloat {
            let renderer = ImageRenderer(content: BotChip(name: name, icon: nil))
            return try XCTUnwrap(renderer.nsImage).size.width
        }
        let chrome: CGFloat = 5 + 20 + 6 + 10
        let short = try width("mini")
        XCTAssertLessThan(short, chrome + 60, "a short name is not set in an empty frame")
        let long = try width("Build and release automation bot on the Mac mini in the office")
        XCTAssertLessThanOrEqual(long, chrome + BotChip.nameMost + 1, "a long name stops at the cap")
        XCTAssertGreaterThan(long, chrome + BotChip.nameMost - 10, "a long name takes the whole cap")
    }

    /// The 1 point line at the header's foot sits under the chosen tab's 2 point rule, not over its lower point: the two rows above the line
    /// are the brand's and the bottom row is the line's, in both themes.
    @MainActor
    func testTheChosenTabsRuleStandsRightAboveTheHeadersLine() throws {
        _ = NSApplication.shared
        _ = PardnerFonts.register()
        let sample = Samples.model()
        let channel = try XCTUnwrap(sample.model.channels[sample.channel])
        let size = CGSize(width: 400, height: PardnerMetrics.channelHeaderHeight)
        for dark in [false, true] {
            let header = ChannelHeader(model: sample.model, icons: [:], channel: channel, channels: nil, tab: .constant(.conversation))
            let hosting = NSHostingView(rootView: header.frame(width: size.width, height: size.height).environment(\.colorScheme, dark ? .dark : .light))
            hosting.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
            hosting.frame = NSRect(origin: .zero, size: size)
            hosting.layoutSubtreeIfNeeded()
            let rep = try XCTUnwrap(hosting.bitmapImageRepForCachingDisplay(in: hosting.bounds))
            hosting.cacheDisplay(in: hosting.bounds, to: rep)
            let scale = CGFloat(rep.pixelsHigh) / size.height
            func hex(_ token: String) -> [Int] {
                let v = dark ? Tokens.pairs[token]!.dark : Tokens.pairs[token]!.light
                return [v.red, v.green, v.blue].map { Int(round($0 * 255)) }
            }
            func pixel(row: Int) -> [Int] {
                let color = rep.colorAt(x: Int(30 * scale), y: Int((size.height - CGFloat(row)) * scale))?.usingColorSpace(.sRGB)
                return [color?.redComponent, color?.greenComponent, color?.blueComponent].map { Int(round(($0 ?? 0) * 255)) }
            }
            // Rows are counted in points from the bottom: 1 is the line, 2 and 3 the rule.
            XCTAssertEqual(pixel(row: 1), hex("line"), "the bottom row is the line, dark \(dark)")
            XCTAssertEqual(pixel(row: 2), hex("brand"), "the row above the line is the rule's, dark \(dark)")
            XCTAssertEqual(pixel(row: 3), hex("brand"), "and the one above it too, dark \(dark)")
            XCTAssertNotEqual(pixel(row: 4), hex("brand"), "and no more, dark \(dark)")
        }
    }
}
