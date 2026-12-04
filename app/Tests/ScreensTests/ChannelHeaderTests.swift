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
            let header = ChannelHeader(model: sample.model, channel: channel, channels: nil, tab: .constant(.conversation))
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

    @MainActor
    private func picture(_ header: ChannelHeader) throws -> Data {
        let size = CGSize(width: 600, height: PardnerMetrics.channelHeaderHeight)
        let hosting = NSHostingView(rootView: header.frame(width: size.width, height: size.height))
        hosting.appearance = NSAppearance(named: .aqua)
        hosting.frame = NSRect(origin: .zero, size: size)
        hosting.layoutSubtreeIfNeeded()
        let rep = try XCTUnwrap(hosting.bitmapImageRepForCachingDisplay(in: hosting.bounds))
        hosting.cacheDisplay(in: hosting.bounds, to: rep)
        return try XCTUnwrap(rep.representation(using: .png, properties: [:]))
    }

    /// The folder button is drawn only where the window can ask a bot (`toggleFiles`); it has no pressed state, so it looks the same whether the panel shows or not.
    @MainActor
    func testTheFolderButtonIsDrawnWhereTheWindowCanAsk() throws {
        _ = NSApplication.shared
        _ = PardnerFonts.register()
        let sample = Samples.model()
        let channel = try XCTUnwrap(sample.model.channels[sample.channel])
        func header(ask: Bool) -> ChannelHeader { ChannelHeader(model: sample.model, channel: channel, tab: .constant(.conversation), toggleFiles: ask ? {} : nil) }
        XCTAssertNotEqual(try picture(header(ask: false)), try picture(header(ask: true)), "the button is there")
    }

    /// The GitHub button is drawn where `toggleGithub` is given (the setting on); with none, the header is as it was.
    @MainActor
    func testTheGithubButtonIsDrawnWhileTheSettingIsOn() throws {
        _ = NSApplication.shared
        _ = PardnerFonts.register()
        let sample = Samples.model()
        let channel = try XCTUnwrap(sample.model.channels[sample.channel])
        func header(on: Bool) -> ChannelHeader {
            let buttons = SidePanel.headerButtons(paired: true, github: on)
            return ChannelHeader(model: sample.model, channel: channel, tab: .constant(.conversation), toggleFiles: buttons.files ? {} : nil, toggleGithub: buttons.github ? {} : nil)
        }
        XCTAssertNotEqual(try picture(header(on: false)), try picture(header(on: true)), "the button is there while the setting is on")
    }
}
