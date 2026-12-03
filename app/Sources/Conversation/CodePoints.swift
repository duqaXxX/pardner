// The code points the protocol's text rules refuse (`hidden` and `hiddenInName` of `src/protocol/name-rule.ts`), written here once for the Swift side.
import Foundation

public enum CodePoints {
    /// Whether a code point is a control or a line or paragraph separator (`hidden`; a lone surrogate cannot stand in a Swift string).
    public static func hidden(_ c: UInt32) -> Bool { c <= 0x1f || (0x7f...0x9f).contains(c) || c == 0x2028 || c == 0x2029 }

    /// `hiddenInName`: `hidden`, or a code point that renders as nothing (Unicode 18.0.0, as the protocol lists them).
    public static func hiddenInName(_ c: UInt32) -> Bool { hidden(c) || invisible.contains { $0.contains(c) } }

    private static let invisible: [ClosedRange<UInt32>] = [
        0x00ad...0x00ad, 0x034f...0x034f, 0x061c...0x061c, 0x115f...0x1160, 0x17b4...0x17b5, 0x180b...0x180f, 0x200b...0x200f, 0x202a...0x202e,
        0x2060...0x206f, 0x3164...0x3164, 0xfe00...0xfe0f, 0xfeff...0xfeff, 0xffa0...0xffa0, 0xfff0...0xfffb, 0x1bca0...0x1bca3,
        0x1d173...0x1d17a, 0xe0000...0xe0fff,
    ]

    /// Whether `text` holds `count` code points and none that `refused` names.
    static func fits(_ text: String, _ count: ClosedRange<Int>, refusing refused: (UInt32) -> Bool) -> Bool {
        count.contains(text.unicodeScalars.count) && !text.unicodeScalars.contains { refused($0.value) }
    }
}
