// The channel header's decisions (window redesign, unit 1d; sessions board design, 2): its height, its title and its buttons. Over the synthetic samples.
import Conversation
import DesignSystem
import Foundation
import ProtocolHost
@testable import Screens
import SwiftUI
import XCTest

final class ChannelHeaderTests: XCTestCase {
    /// The header is 54 points high and holds the title row alone: no tab row, so no rule of the brand's above the 1 point line, in both themes.
    @MainActor
    func testTheHeaderHoldsTheTitleRowAloneAboveItsLine() throws {
        _ = NSApplication.shared
        _ = PardnerFonts.register()
        let sample = Samples.model()
        let channel = try XCTUnwrap(sample.model.channels[sample.channel])
        XCTAssertEqual(PardnerMetrics.channelHeaderHeight, 54)
        for dark in [false, true] {
            let rep = try render(ChannelHeader(model: sample.model, channel: channel, channels: nil), dark: dark)
            func hex(_ token: String) -> [Int] {
                let v = dark ? Tokens.pairs[token]!.dark : Tokens.pairs[token]!.light
                return [v.red, v.green, v.blue].map { Int(round($0 * 255)) }
            }
            // Rows are counted in points from the bottom: 1 is the line.
            XCTAssertEqual(pixel(rep, x: 300, row: 1), hex("line"), "the bottom row is the line, dark \(dark)")
            for row in 2...6 { XCTAssertEqual(pixel(rep, x: 300, row: row), hex("frame"), "row \(row) over the line is the header's ground, no tab rule, dark \(dark)") }
        }
    }

    /// The board's header and a channel's put their title on the same line: the rows of ink of `Sessions` and of the channel's name centre on the header's middle.
    @MainActor
    func testTheBoardsTitleStandsWhereAChannelsDoes() throws {
        _ = NSApplication.shared
        _ = PardnerFonts.register()
        let sample = Samples.model()
        let channel = try XCTUnwrap(sample.model.channels[sample.channel])
        let channelRep = try render(ChannelHeader(model: sample.model, channel: channel, channels: nil), dark: false)
        let boardRep = try render(BoardHeader(summary: "3 waiting for you"), dark: false)
        let ground = pixel(channelRep, x: 300, row: 20)
        let inkMiddle = { [self] (rep: NSBitmapImageRep) -> Double in
            let scale = CGFloat(rep.pixelsHigh) / PardnerMetrics.channelHeaderHeight
            let rows = (4..<Int(PardnerMetrics.channelHeaderHeight) - 4).filter { y in (20..<90).contains { x in pixel(rep, x: CGFloat(x), row: Int(PardnerMetrics.channelHeaderHeight) - y, scale: scale) != ground } }
            return Double((rows.first ?? 0) + (rows.last ?? 0)) / 2
        }
        XCTAssertEqual(inkMiddle(boardRep), inkMiddle(channelRep), accuracy: 2, "the two titles stand on one line")
        XCTAssertEqual(inkMiddle(boardRep), PardnerMetrics.channelHeaderHeight / 2, accuracy: 3, "centred in the 54 points")
    }

    @MainActor
    private func render<V: View>(_ view: V, dark: Bool) throws -> NSBitmapImageRep {
        let size = CGSize(width: 400, height: PardnerMetrics.channelHeaderHeight)
        let hosting = NSHostingView(rootView: view.frame(width: size.width, height: size.height).environment(\.colorScheme, dark ? .dark : .light))
        hosting.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
        hosting.frame = NSRect(origin: .zero, size: size)
        hosting.layoutSubtreeIfNeeded()
        let rep = try XCTUnwrap(hosting.bitmapImageRepForCachingDisplay(in: hosting.bounds))
        hosting.cacheDisplay(in: hosting.bounds, to: rep)
        return rep
    }

    /// The pixel `row` points from the bottom at `x` points from the left, as sRGB bytes.
    private func pixel(_ rep: NSBitmapImageRep, x: CGFloat, row: Int, scale: CGFloat? = nil) -> [Int] {
        let scale = scale ?? CGFloat(rep.pixelsHigh) / PardnerMetrics.channelHeaderHeight
        let color = rep.colorAt(x: Int(x * scale), y: Int((PardnerMetrics.channelHeaderHeight - CGFloat(row)) * scale))?.usingColorSpace(.sRGB)
        return [color?.redComponent, color?.greenComponent, color?.blueComponent].map { Int(round(($0 ?? 0) * 255)) }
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
        func header(ask: Bool) -> ChannelHeader { ChannelHeader(model: sample.model, channel: channel, toggleFiles: ask ? {} : nil) }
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
            return ChannelHeader(model: sample.model, channel: channel, toggleFiles: buttons.files ? {} : nil, toggleGithub: buttons.github ? {} : nil)
        }
        XCTAssertNotEqual(try picture(header(on: false)), try picture(header(on: true)), "the button is there while the setting is on")
    }
}
