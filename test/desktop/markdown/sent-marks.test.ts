/**
 * The text that is sent as it is drawn (a stranger's title in a prompt, a paste, a suggested prompt): every hidden code point is
 * written as its number, and the joiners and variation selectors that emoji and scripts need are left as they are.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  holdsHidden,
  STACK_LIMIT,
  showHidden,
} from "../../../desktop/pages/shared/markdown/marks.ts";
import { linear } from "../../support/linear-time.ts";

test("a code point that draws as nothing is written as its number", () => {
  assert.equal(showHidden("Fix\u{E0049}\u{E0067}\u200Bx"), "Fix[U+E0049][U+E0067][U+200B]x");
  for (const [text, written] of [
    ["a\u2060b", "a[U+2060]b"],
    ["a\uFEFFb", "a[U+FEFF]b"],
    ["a\u00ADb", "a[U+00AD]b"],
    ["a\u3164b", "a[U+3164]b"],
    ["a\u0000b", "a[U+0000]b"],
    ["a\u007Fb", "a[U+007F]b"],
    ["a\u0085b", "a[U+0085]b"],
    ["a\u202Eb", "a[U+202E]b"],
    ["a\u2069b", "a[U+2069]b"],
    ["a\uD800b", "a[U+D800]b"],
    ["a\rb", "a[U+000D]b"],
    ["a\u{E0001}b", "a[U+E0001]b"],
    ["a\u{E007F}b", "a[U+E007F]b"],
  ] as const) {
    assert.equal(showHidden(text), written, JSON.stringify(text));
    assert.equal(holdsHidden(text), true, JSON.stringify(text));
  }
});

test("a text with nothing hidden in it is returned as it is, blanks, tabs and line ends included", () => {
  for (const text of [
    "",
    "Crash on start",
    "a\tb\nc\r\nd",
    "no\u00A0break \u3000 wide \u2009 thin \u202F narrow",
    "\u65E5\u672C\u8A9E \u0645\u0631\u062D\u0628\u0627 \u05E9\u05DC\u05D5\u05DD",
    "Caf\u00E9 e\u0301",
  ]) {
    assert.equal(showHidden(text), text, JSON.stringify(text));
    assert.equal(holdsHidden(text), false, JSON.stringify(text));
  }
});

test("the joiners and variation selectors that emoji and scripts need are left", () => {
  for (const text of [
    // A family (joiners), a heart with its selector, a keycap, a heart on fire (selector then joiner), a rainbow flag, an eye in a
    // bubble, a technologist (a skin tone then a joiner), a man running (a joiner then a sign with its selector).
    "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}",
    "\u2764\uFE0F",
    "1\uFE0F\u20E3",
    "\u2764\uFE0F\u200D\u{1F525}",
    "\u{1F3F3}\uFE0F\u200D\u{1F308}",
    "\u{1F441}\uFE0F\u200D\u{1F5E8}\uFE0F",
    "\u{1F9D1}\u{1F3FD}\u200D\u{1F4BB}",
    "\u{1F3C3}\u200D\u2642\uFE0F",
    // A Persian word with the non-joiner (and one whose letter carries a vowel sign), an Indic conjunct with the joiner.
    "\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645",
    "\u0627\u0650\u200C\u0628",
    "\u0915\u094D\u200D\u0937",
    "\u0995\u09CD\u200C\u09B7",
    // A text variation selector after a symbol, in a sentence.
    "go \u2194\uFE0E now",
  ]) {
    assert.equal(showHidden(text), text, JSON.stringify(text));
    assert.equal(holdsHidden(text), false, JSON.stringify(text));
  }
});

test("a selector is kept only once, right after an emoji, and only U+FE0E and U+FE0F; any other is written, and so is a whole run", () => {
  for (const [text, written] of [
    ["a\uFE0F", "a[U+FE0F]"],
    ["a\uFE00", "a[U+FE00]"],
    ["a\uFE0E", "a[U+FE0E]"],
    ["\u2764\uFE00", "\u2764[U+FE00]"],
    ["\u2764\uFE0D", "\u2764[U+FE0D]"],
    ["1\uFE0F", "1[U+FE0F]"],
    ["1\uFE0F2", "1[U+FE0F]2"],
    ["\uFE0F", "[U+FE0F]"],
    ["\uFE0Fa", "[U+FE0F]a"],
    ["a \uFE0Fb", "a [U+FE0F]b"],
    ["\u2764 \uFE0F", "\u2764 [U+FE0F]"],
    ["\u2764\u200B\uFE0F", "\u2764[U+200B][U+FE0F]"],
    ["a\uFE0F\uFE0F", "a[U+FE0F][U+FE0F]"],
    ["\u2764\uFE0F\uFE0F", "\u2764[U+FE0F][U+FE0F]"],
    [
      "\u2764\uFE0F\uFE0F\uFE0F\uFE0F\uFE0F\uFE0F",
      "\u2764[U+FE0F][U+FE0F][U+FE0F][U+FE0F][U+FE0F][U+FE0F]",
    ],
    ["a\uFE00\uFE01\uFE02", "a[U+FE00][U+FE01][U+FE02]"],
    ["\u2764\uFE0F\u200D\uFE0F", "\u2764[U+FE0F][U+200D][U+FE0F]"],
  ] as const) {
    assert.equal(showHidden(text), written, JSON.stringify(text));
    assert.equal(holdsHidden(text), true, JSON.stringify(text));
  }
});

test("a joiner is kept only in an emoji sequence or in a word of a script that needs one, once; any other is written, and so is a whole run", () => {
  for (const [text, written] of [
    // Between Latin letters, and at the ends or next to a blank.
    ["a\u200Db", "a[U+200D]b"],
    ["a\u200Cb", "a[U+200C]b"],
    ["a\u200D", "a[U+200D]"],
    ["\u{1F468}\u200D", "\u{1F468}[U+200D]"],
    ["\u200Db", "[U+200D]b"],
    ["a \u200Db", "a [U+200D]b"],
    ["a\u200D b", "a[U+200D] b"],
    ["a\u200C\n", "a[U+200C]\n"],
    // An emoji and a letter, a non-joiner between emoji, Latin beside a script that needs a joiner.
    ["\u{1F468}\u200Db", "\u{1F468}[U+200D]b"],
    ["a\u200D\u{1F468}", "a[U+200D]\u{1F468}"],
    ["\u{1F468}\u200C\u{1F469}", "\u{1F468}[U+200C]\u{1F469}"],
    ["\u06CC\u200Cb", "\u06CC[U+200C]b"],
    ["a\u200C\u062E", "a[U+200C]\u062E"],
    ["\u0915\u094D\u200Db", "\u0915\u094D[U+200D]b"],
    ["\u06CC\u200C \u062E", "\u06CC[U+200C] \u062E"],
    // A run, and a joiner after another hidden code point.
    ["a\u200D\u200Db", "a[U+200D][U+200D]b"],
    ["\u06CC\u200C\u200C\u062E", "\u06CC[U+200C][U+200C]\u062E"],
    ["\u06CC\u200C\u200D\u062E", "\u06CC[U+200C][U+200D]\u062E"],
    ["\u{1F468}\u200D\u200D\u{1F469}", "\u{1F468}[U+200D][U+200D]\u{1F469}"],
    ["a\u200D\u200D\u200D\u200Db", "a[U+200D][U+200D][U+200D][U+200D]b"],
    ["a\u200B\u200Db", "a[U+200B][U+200D]b"],
    ["\u06CC\u200B\u200C\u062E", "\u06CC[U+200B][U+200C]\u062E"],
  ] as const) {
    assert.equal(showHidden(text), written, JSON.stringify(text));
    assert.equal(holdsHidden(text), true, JSON.stringify(text));
  }
});

test("the supplementary variation selectors, the Mongolian ones and the marks of a right to left text are always written", () => {
  const run = Array.from({ length: 64 }, (_, i) => String.fromCodePoint(0xe0100 + i)).join("");
  assert.equal(
    showHidden(`x${run}`),
    `x${Array.from({ length: 64 }, (_, i) => `[U+${(0xe0100 + i).toString(16).toUpperCase()}]`).join("")}`,
  );
  for (const [text, written] of [
    ["\u845B\u{E0100}", "\u845B[U+E0100]"],
    ["\u1820\u180B", "\u1820[U+180B]"],
    ["a\u200Fb", "a[U+200F]b"],
    ["a\u200Eb", "a[U+200E]b"],
    ["a\u061Cb", "a[U+061C]b"],
  ] as const) {
    assert.equal(showHidden(text), written, JSON.stringify(text));
    assert.equal(holdsHidden(text), true, JSON.stringify(text));
  }
});

test("writing the numbers twice changes nothing more: what is drawn is what is sent", () => {
  const once = showHidden("a\u{E0041}\u202Eb\u200C");
  assert.equal(once, "a[U+E0041][U+202E]b[U+200C]");
  assert.equal(showHidden(once), once);
  assert.equal(holdsHidden(once), false);
});

test("a tag sequence inside an emoji flag is written too: the tags are the carrier of a hidden text", () => {
  const england = "\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}";
  assert.equal(
    showHidden(england),
    "\u{1F3F4}[U+E0067][U+E0062][U+E0065][U+E006E][U+E0067][U+E007F]",
  );
});

test("a stack of marks past the limit is counted, as in prose", () => {
  const stack = `e${"\u0301".repeat(STACK_LIMIT + 3)}`;
  assert.match(showHidden(stack), /\[U\+0301\]\[\+2 more\]$/u);
});

test("the cost grows with the text, not with its square", () => {
  linear((size) => "a\u{E0041}".repeat(size), showHidden, 100_000);
});
