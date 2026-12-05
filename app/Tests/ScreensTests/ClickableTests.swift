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

    /// A system button (`Button("…") { … }.fixedSize()`) has no style of ours to take the hand from: these ones carry `.clickable()` or `.buttonStyle(.clickable)` in their statement.
    func testTheCardsAndTheViewersSystemButtonsShowThePointingHand() throws {
        let names = [#"Button("Open on GitHub")"#, #"Button(ItemWords.readAgain)"#, #"Button(CommitWords.readAgain)"#, #"Button("Open in a window")"#, #"Button("Save\u{2026}")"#]
        var seen = 0
        for (name, lines) in try screens() {
            for (n, line) in lines.enumerated() {
                for button in names {
                    guard let range = line.range(of: button) else { continue }
                    seen += 1
                    let text = Self.statement(lines, from: n, at: range.lowerBound)
                    XCTAssertTrue(text.contains(".clickable(") || text.contains(".buttonStyle(.clickable)"), "\(name):\(n + 1): \(button) without the pointing hand")
                }
            }
        }
        XCTAssertEqual(seen, 8, "Open on GitHub (3 in the item card, 1 in the commit card), the two Read again, Open in a window and Save")
    }

    func testEveryMenuPickerAndToggleCarriesTheHand() throws {
        var seen = 0
        for (name, lines) in try screens() {
            for (n, line) in lines.enumerated() {
                // A control's name standing alone (not `contextMenu {` or `showsBotPicker(`); `Menu("…")` is a submenu inside a menu, drawn by the system.
                guard let range = line.range(of: #"(?<![A-Za-z0-9_.])(Menu \{|Picker\(|Toggle\()"#, options: .regularExpression) else { continue }
                seen += 1
                // An inline picker inside a menu is drawn by the system as the menu's items, which take no pointer style: the menu's own `.clickable(...)` is its hand.
                if line[range].hasPrefix("Picker("), try insideClickableMenu(lines, line: n) { continue }
                XCTAssertTrue(Self.statement(lines, from: n, at: range.lowerBound).contains(".clickable("), "\(name):\(n + 1): \(line[range]) without .clickable(...)")
            }
        }
        XCTAssertGreaterThan(seen, 8, "the controls are found")
    }

    /// Whether the line `n` is inside the braces of a `Menu {` whose statement carries `.clickable(...)`.
    private func insideClickableMenu(_ lines: [String], line n: Int) throws -> Bool {
        for m in 0..<n {
            guard let range = lines[m].range(of: #"(?<![A-Za-z0-9_.])Menu \{"#, options: .regularExpression) else { continue }
            let text = Self.statement(lines, from: m, at: range.lowerBound)
            if m + text.components(separatedBy: "\n").count - 1 > n, text.contains(".clickable(") { return true }
        }
        return false
    }

    func testAPickerInsideAMenuIsCoveredByTheMenusHandAndNoOtherIsNot() throws {
        let inside = ["Menu {", "    Picker(\"A\", selection: x) {}", "} label: { Text(\"x\") }", "    .clickable()", "Picker(\"B\", selection: x) {}", "Menu {", "    Picker(\"C\", selection: x) {}", "} label: { Text(\"y\") }"]
        XCTAssertTrue(try insideClickableMenu(inside, line: 1), "a picker in a menu that has the hand")
        XCTAssertFalse(try insideClickableMenu(inside, line: 4), "a picker after the menu")
        XCTAssertFalse(try insideClickableMenu(inside, line: 6), "a picker in a menu with no hand")
    }

    /// The composer's `Send to` menu: the hand is set on the menu once (the button style takes none, since a second one on its label is a second pointer style), and the menu says its
    /// chosen target to VoiceOver, which the chip's label alone does not give once the system's pop-up button is replaced.
    func testTheSendToMenuHasOneHandAndSaysItsTarget() throws {
        let (_, lines) = try XCTUnwrap(try screens().first { $0.name == "PanelComposer.swift" })
        let code = lines.filter { !$0.trimmingCharacters(in: .whitespaces).hasPrefix("//") }.joined(separator: "\n")
        XCTAssertEqual(code.components(separatedBy: ".clickable(").count - 1, 1, "one pointing hand in the composer")
        let start = try XCTUnwrap(lines.firstIndex { $0.contains("Menu {") })
        let menu = Self.statement(lines, from: start, at: try XCTUnwrap(lines[start].range(of: "Menu {")).lowerBound)
        XCTAssertTrue(menu.contains(".clickable()"), "on the menu")
        XCTAssertTrue(menu.contains(#".accessibilityLabel("Send to").accessibilityValue(title(of: pick.wrappedValue))"#), "the menu names its current target")
        XCTAssertTrue(menu.contains(".pickerStyle(.inline)"), "the choices are an inline picker, so that the system draws the checkmark")
    }

    /// The person's row is a button again (person profile design 8.4): a click opens Profile, it keeps the pointing hand while it is enabled and the arrow while `openSettings` is nil,
    /// and it draws no menu and no plate of its own.
    func testThePersonsRowIsAButtonThatOpensProfileWithThePointingHand() throws {
        let (_, lines) = try XCTUnwrap(try screens().first { $0.name == "MainWindow.swift" })
        let start = try XCTUnwrap(lines.firstIndex { $0.contains("Button { openSettings?(.profile) }") }, "the row's button")
        let text = Self.statement(lines, from: start, at: try XCTUnwrap(lines[start].range(of: "Button {")).lowerBound)
        XCTAssertTrue(text.contains(".buttonStyle(.clickable)") && text.contains(".disabled(openSettings == nil)"))
        XCTAssertTrue(text.contains(#".accessibilityLabel("Your profile")"#))
        XCTAssertFalse(text.contains("menuStyle"), "the plate came from the menu's button style")
        XCTAssertFalse(lines.joined(separator: "\n").contains(#"Button("Profile\u{2026}")"#), "no menu with Profile… and Settings… items")
    }

    /// A click on an empty area of the Profile pane takes the focus from the name field, so the focus-loss commit runs (person profile design 8.4, trigger 2). The layer is a background on the
    /// pane's outer chain: in front of the content it would take the clicks of the circle, `Remove picture`, `Copy` and the selectable id. The passive texts take no click, so one on them reaches
    /// the layer. What a click on each control and on each spot does is checked by hand.
    func testProfilePaneBackgroundClearsTheNameFocusBehindTheContent() throws {
        let (_, lines) = try XCTUnwrap(try screens().first { $0.name == "SettingsView.swift" })
        let pane = try XCTUnwrap(lines.firstIndex { $0.contains("struct ProfilePane") })
        let end = try XCTUnwrap(lines[pane...].firstIndex { $0.hasPrefix("}") })
        let code = lines[pane...end].filter { !$0.trimmingCharacters(in: .whitespaces).hasPrefix("//") }
        let body = code.joined(separator: "\n")
        // The outer chain of `body`: what follows the outer frame, up to the closing brace of `body` (four spaces in).
        let frame = try XCTUnwrap(code.firstIndex { $0 == "        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)" }, "the outer frame of body")
        let close = try XCTUnwrap(code[frame...].firstIndex { $0 == "    }" })
        let chain = code[(frame + 1)..<close]
        XCTAssertEqual(chain.first, "        .background { Color.clear.contentShape(Rectangle()).onTapGesture { nameFocused = false } }", "the empty area clears the focus, on the outer chain")
        XCTAssertFalse(chain.contains { $0.contains(".overlay") || $0.contains(".simultaneousGesture") }, "no layer in front of the controls")
        XCTAssertTrue(body.contains(".focused($nameFocused)") && body.contains("onChange(of: nameFocused) { _, focused in if !focused { model.commitName(shown) } }"), "the clearing reaches the commit")
        // The passive texts pass the click on; the id keeps its selection and its clicks.
        for text in [#"Text("Picture")"#, #"Text("Your id")"#, "Text(notice)", "Text(problem)", #"Text("A square picture"#, #"Text("Your person id on this relay"#] {
            let found = code.filter { $0.contains(text) }
            XCTAssertFalse(found.isEmpty, "\(text) is found")
            XCTAssertTrue(found.allSatisfy { $0.contains(".allowsHitTesting(false)") }, "\(text) takes no click")
        }
        let id = try XCTUnwrap(code.first { $0.contains("Text(person)") })
        XCTAssertTrue(id.contains(".textSelection(.enabled)") && !id.contains(".allowsHitTesting"), "the id stays selectable")
        // The name's label and hint come from `Field`, which every sheet shares.
        let (_, pairing) = try XCTUnwrap(try screens().first { $0.name == "PairingScreens.swift" })
        let field = try XCTUnwrap(pairing.firstIndex { $0.contains("struct Field<Control: View>") })
        let fieldEnd = try XCTUnwrap(pairing[field...].firstIndex { $0.hasPrefix("}") })
        let texts = pairing[field...fieldEnd].filter { $0.contains("Text(") }
        XCTAssertEqual(texts.count, 3, "the title, the error and the hint")
        XCTAssertTrue(texts.allSatisfy { $0.contains(".allowsHitTesting(false)") }, "Field's texts take no click")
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
