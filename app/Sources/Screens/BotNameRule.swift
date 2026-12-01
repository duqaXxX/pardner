// What a bot's display name and description may hold (bot handle and display name design, 3). The name follows the rule of the bot's own
// handle (bot profile design 4.1: `configuredProfile` in `src/chat/relay/module.ts`): 1 to 32 code points, no `@`, NFC, no character the
// protocol hides (`hiddenInName` of `src/protocol/name-rule.ts`) or of the categories Cc, Cf, Zl and Zp, no space at either end, and no
// brand of the agent's (invariant 6). The description is one line of 1 to 120 code points under the same character rule, with no brand
// check: it is no name. The store reads the shape alone, so a word added to the brand list can never make `pairing.json` unreadable.
import Foundation

enum BotNameRule {
    /// The agent's brand words, which no bot's name may hold (invariant 6): the same list as `WORDS.brand` in `src/agent/claude/backend.ts`.
    /// `test/agent/claude/brand.test.ts` reads this line and compares the two, so a drift fails there.
    static let brand = ["Claude Code"]
    static let nameLimit = 32
    static let descriptionLimit = 120

    static let nameRule = "Use 1 to 32 characters, with no @, no hidden character and no space at either end."
    static let descriptionRule = "Use one line of up to 120 characters, with no hidden character."

    /// What a name may not be, as the sentence the form shows; nil when the name is good. An empty text is no problem here: the form reads it as a cleared field.
    static func nameProblem(_ text: String) -> String? {
        guard !text.isEmpty else { return nil }
        guard text.unicodeScalars.count <= nameLimit, !text.unicodeScalars.contains("@"), !spacesAtEnds(text), charactersFit(text) else { return nameRule }
        if let held = brand.first(where: { !folded($0).isEmpty && folded(text).contains(folded($0)) }) { return "A bot's name may not hold \u{201C}\(held)\u{201D}." }
        return nil
    }

    /// What a description may not be; nil when it is good or empty.
    static func descriptionProblem(_ text: String) -> String? {
        guard !text.isEmpty else { return nil }
        return text.unicodeScalars.count <= descriptionLimit && !spacesAtEnds(text) && charactersFit(text) ? nil : descriptionRule
    }

    private static func spacesAtEnds(_ text: String) -> Bool { text.unicodeScalars.first == " " || text.unicodeScalars.last == " " }

    /// NFC (compared by scalars: Swift's `==` treats canonically equal strings as equal), and no scalar the protocol or the categories refuse.
    private static func charactersFit(_ text: String) -> Bool {
        guard Array(text.precomposedStringWithCanonicalMapping.unicodeScalars) == Array(text.unicodeScalars) else { return false }
        return text.unicodeScalars.allSatisfy { scalar in
            switch scalar.properties.generalCategory {
            case .control, .format, .lineSeparator, .paragraphSeparator: return false
            default: return !hiddenInName(scalar.value)
            }
        }
    }

    /// `hiddenInName`: a control, a line or paragraph separator, or a code point that renders as nothing (Unicode 18.0.0, as the protocol lists them).
    private static func hiddenInName(_ c: UInt32) -> Bool {
        c <= 0x1f || (0x7f...0x9f).contains(c) || c == 0x2028 || c == 0x2029 || invisible.contains { $0.contains(c) }
    }

    private static let invisible: [ClosedRange<UInt32>] = [
        0x00ad...0x00ad, 0x034f...0x034f, 0x061c...0x061c, 0x115f...0x1160, 0x17b4...0x17b5, 0x180b...0x180f, 0x200b...0x200f, 0x202a...0x202e,
        0x2060...0x206f, 0x3164...0x3164, 0xfe00...0xfe0f, 0xfeff...0xfeff, 0xffa0...0xffa0, 0xfff0...0xfffb, 0x1bca0...0x1bca3,
        0x1d173...0x1d17a, 0xe0000...0xe0fff,
    ]

    /// How the bot's configuration folds a word to find a brand in it: lowercased, with whitespace, `.`, `_` and `-` removed.
    private static func folded(_ text: String) -> String { String(text.lowercased().filter { !$0.isWhitespace && !"._-".contains($0) }) }
}
