/**
 * The channel name's typing rule (decided 2026-11-22), as `ChannelNameRule.swift` applies it: the rows of
 * `ChannelsModelTests.testTheChannelNameRuleChangesWhatIsTypedAsDecided`, then what that test does not hold.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { normalise } from "../../../desktop/pages/form/name-rule.ts";
import { linear } from "../../support/linear-time.ts";

const NOT_ALLOWED = "Only a to z, 0 to 9, - and _ are allowed in a channel name.";
const CUT = "A channel name has at most 80 characters: the rest was cut.";

/** Each row: what was typed or pasted, what the field becomes, the line under it. */
function rows(table: [string, string, string?][]): void {
  for (const [typed, text, note] of table)
    assert.deepEqual(normalise(typed), { text, note }, JSON.stringify(typed));
}

test("the rule changes what is typed as decided", () => {
  rows([
    ["Docs", "docs"],
    ["my docs", "my-docs"],
    ["my   docs", "my-docs"],
    ["Caf\u{E9} \u{C0}la", "cafe-ala"],
    ["a_b-c9", "a_b-c9"],
    ["docs & notes", "docs-notes", NOT_ALLOWED],
    ["docs!", "docs", NOT_ALLOWED],
    ["\u{4E2D}\u{6587}", "", NOT_ALLOWED],
  ]);
});

test("a paste is cut at 80, and the line says so even when something was also dropped", () => {
  rows([
    ["a".repeat(80), "a".repeat(80)],
    ["a".repeat(81), "a".repeat(80), CUT],
    ["a".repeat(95), "a".repeat(80), CUT],
    [`!${"a".repeat(81)}`, "a".repeat(80), CUT],
  ]);
});

test("nothing, whitespace of every kind, and what only looks allowed", () => {
  rows([
    ["", ""],
    [" ", "-"],
    ["a\t\r\n b", "a-b"],
    ["a\u{A0}\u{3000}b", "a-b"],
    // U+0085 is whitespace to Swift and not to JavaScript's `\s`; U+FEFF the other way round.
    ["a\u{85}b", "a-b"],
    ["a\u{FEFF}b", "ab", NOT_ALLOWED],
    ["a\u{200B}b", "ab", NOT_ALLOWED],
    // A space keeps its one `-` across what is dropped between two of them.
    ["a ! b", "a-b", NOT_ALLOWED],
    // Fullwidth letters and ligatures are other characters, not accented ones.
    ["\u{FF21}\u{FB01}", "", NOT_ALLOWED],
    // A letter with no decomposition stays itself and is dropped.
    ["s\u{F8}t", "st", NOT_ALLOWED],
    // A composed and a decomposed accent are one letter.
    ["e\u{301}", "e"],
    ["\u{130}", "i"],
    // As Swift reads it, one character is a letter with what is joined to it: both go.
    ["ab\u{200D}", "a", NOT_ALLOWED],
    ["\u{1F600}x\u{D800}", "x", NOT_ALLOWED],
  ]);
});

// Measured against Foundation's `folding(options: .diacriticInsensitive)` on every code point (2026-12-08, macOS 27).
test("what Swift's folding removes and keeps beyond the accents", () => {
  rows([
    // A spacing mark stays on its letter, which is then another character.
    ["a\u{903}b", "b", NOT_ALLOWED],
    // One that only extends it (U+09BE) is removed.
    ["a\u{9BE}b", "ab"],
    // The zero width non-joiner, the halfwidth voicing marks, a skin tone and a tag go with no line.
    ["a\u{200C}b\u{FF9E}c\u{FF9F}d\u{1F3FD}e\u{E0041}", "abcde"],
    // A variation selector and an enclosing mark too.
    ["a\u{FE0F}1\u{20E3}", "a1"],
  ]);
});

test("a pasted text of a million characters is read in linear time", () => {
  const read = linear(
    (size) => "a \u{E9}!".repeat(size / 4),
    (typed) => normalise(typed),
  );
  assert.equal(read.text.length, 80);
});
