// The pointing hand comes from one place (#133): these tests read the screens' sources and fail where a clickable element would be
// drawn without it. A button takes the hand from `.clickable`; a menu, a picker and a toggle carry `.clickable(...)` in their modifiers.
import XCTest

final class ClickableTests: XCTestCase {
    private func screens() throws -> [(name: String, lines: [String])] {
        var app = URL(fileURLWithPath: #filePath)
        for _ in 0..<3 { app.deleteLastPathComponent() }
        let root = app.appendingPathComponent("Sources/Screens")
        let files = try XCTUnwrap(FileManager.default.enumerator(at: root, includingPropertiesForKeys: nil)).compactMap { $0 as? URL }
        return try files.filter { $0.pathExtension == "swift" && $0.lastPathComponent != "Clickable.swift" }.map {
            ($0.lastPathComponent, try String(contentsOf: $0, encoding: .utf8).components(separatedBy: "\n"))
        }
    }

    func testNoButtonIsPlainAndNoHandIsSetElsewhere() throws {
        let found = try screens()
        XCTAssertGreaterThan(found.count, 20, "the screens' sources are found")
        for (name, lines) in found {
            for (n, line) in lines.enumerated() where !line.trimmingCharacters(in: .whitespaces).hasPrefix("//") {
                for style in [".buttonStyle(.plain)", "PlainButtonStyle()", ".buttonStyle(.borderless)", ".buttonStyle(.link)"] {
                    XCTAssertFalse(line.contains(style), "\(name):\(n + 1): \(style) shows no hand; use .buttonStyle(.clickable)")
                }
                XCTAssertFalse(line.contains("pointerStyle("), "\(name):\(n + 1): the hand is set in Clickable.swift alone")
            }
        }
    }

    /// The statement opened at `start`: the lines up to where its brackets close, then the modifier lines that follow it.
    static func statement(_ lines: [String], from start: Int, at column: String.Index) -> String {
        var depth = 0, text = "", k = start, closed = false
        while k < lines.count {
            let line = k == start ? String(lines[k][column...]) : lines[k]
            if closed, !line.trimmingCharacters(in: .whitespaces).hasPrefix(".") { break }
            text += line + "\n"
            if !closed {
                for c in line {
                    if "({[".contains(c) { depth += 1 } else if ")}]".contains(c) { depth -= 1 }
                }
                closed = depth <= 0
            }
            k += 1
        }
        return text
    }

    func testEveryMenuPickerAndToggleCarriesTheHand() throws {
        var seen = 0
        for (name, lines) in try screens() {
            for (n, line) in lines.enumerated() {
                // A control's name standing alone (not `contextMenu {` or `showsBotPicker(`); `Menu("…")` is a submenu inside a menu, drawn by the system.
                guard let range = line.range(of: #"(?<![A-Za-z0-9_.])(Menu \{|Picker\(|Toggle\()"#, options: .regularExpression) else { continue }
                seen += 1
                XCTAssertTrue(Self.statement(lines, from: n, at: range.lowerBound).contains(".clickable("), "\(name):\(n + 1): \(line[range]) without .clickable(...)")
            }
        }
        XCTAssertGreaterThan(seen, 8, "the controls are found")
    }

    /// The person's row is a menu (person profile design 8.1): its modifiers are the `+` menu's, so it keeps the pointing hand while it is enabled and the arrow while `openSettings` is nil.
    func testThePersonsRowMenuKeepsThePointingHand() throws {
        let (_, lines) = try XCTUnwrap(try screens().first { $0.name == "MainWindow.swift" })
        let start = try XCTUnwrap(lines.firstIndex { $0.contains(#"Button("Profile\u{2026}")"#) }, "the menu's first item")
        let menu = try XCTUnwrap((0..<start).reversed().first { lines[$0].contains("Menu {") })
        let text = Self.statement(lines, from: menu, at: try XCTUnwrap(lines[menu].range(of: "Menu {")).lowerBound)
        XCTAssertTrue(text.contains(#"Button("Settings\u{2026}")"#), "Profile… and Settings…")
        XCTAssertTrue(text.contains(".buttonStyle(.clickable)") && text.contains(".clickable(openSettings != nil)") && text.contains(".disabled(openSettings == nil)"))
        XCTAssertTrue(text.contains(#".accessibilityLabel("Your profile")"#))
    }

    /// The windows of the bot setup (bot setup design 4, point 4): each button of theirs takes the hand from `.clickable` or from the app's button style,
    /// which keeps the arrow while it is disabled.
    func testEveryButtonOfTheSetupAndChannelWindowsTakesTheHand() throws {
        var seen = 0
        for (name, lines) in try screens() where ["BotSetupView.swift", "ChannelPanel.swift", "ChannelSheet.swift"].contains(name) {
            for (n, line) in lines.enumerated() {
                guard let range = line.range(of: #"(?<![A-Za-z0-9_.])Button\("#, options: .regularExpression), !line.trimmingCharacters(in: .whitespaces).hasPrefix("//") else { continue }
                seen += 1
                let text = Self.statement(lines, from: n, at: range.lowerBound)
                XCTAssertTrue(text.contains(".buttonStyle(.clickable)") || text.contains(".buttonStyle(PardnerButton("), "\(name):\(n + 1): a button with no hand")
            }
        }
        XCTAssertGreaterThanOrEqual(seen, 3, "Create, Change…, a folder row and Set up and send are found")
    }

    func testTheStatementReachesTheModifiersAfterTheBrackets() {
        let lines = ["Menu {", "    Button(\"A\") {}", "} label: { Text(\"x\") }", "    .menuStyle(.button)", "    .clickable()", "next()"]
        let text = Self.statement(lines, from: 0, at: lines[0].startIndex)
        XCTAssertTrue(text.contains(".clickable()"))
        XCTAssertFalse(text.contains("next()"))
    }
}
