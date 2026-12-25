/**
 * The one trim and the two cuts (#699) give what the copies they replace gave: each copy stands here as it was, and both answer the
 * same generated texts, with emoji, halves of a pair and long runs of blanks.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { composed } from "../../../app/bot-name-rule.ts";
import { SPACES } from "../../../app/pages/shared/text.ts";
import { cutAt } from "../../../src/core/reply/words.ts";
import { isSpace, prefix, strip, trimEnds } from "../../../src/text.ts";
import { random } from "../../support/random.ts";

const PIECES = [
  "a",
  "b",
  "é",
  "e\u0301",
  " ",
  "\t",
  "\n",
  "\r",
  "\v",
  "\f",
  "\u001c",
  "\u0085",
  "\u00a0",
  "\u2003",
  "\u3000",
  "\u2028",
  "\u200b",
  "\ufeff",
  "😀",
  "\ud83d",
  "\ude00",
  " ".repeat(40),
  "\t".repeat(30),
  "\u200b".repeat(20),
];

/** 3,000 texts of up to eight pieces, the same at every run. */
function texts(): string[] {
  const next = random(699);
  const pick = (count: number) => Math.floor(next() * count);
  return [
    "",
    ...Array.from({ length: 3000 }, () =>
      Array.from({ length: pick(9) }, () => PIECES[pick(PIECES.length)]).join(""),
    ),
  ];
}

// MARK: the pages' four trims by hand, as they were

/** `shared/markdown/tree.ts`, `shared/usage/session-facts.ts` and `requests/board/preview.ts`: spaces and tabs. */
const SPACE_TRIMS: readonly (readonly [string, RegExp])[] = [
  ["a table's cell", /[\p{Zs}\t]/u],
  ["a session's branch", /^[\t\p{Zs}]$/u],
  ["a preview's line", /[\p{Zs}\t]/u],
];

/** `requests/cards/text.ts`: every blank and line end, and U+200B. */
const CARD_BLANK = /[\p{White_Space}\u200b]/u;

function copied(text: string, blank: RegExp): string {
  let start = 0;
  let end = text.length;
  while (start < end && blank.test(text.charAt(start))) start++;
  while (end > start && blank.test(text.charAt(end - 1))) end--;
  return text.slice(start, end);
}

test("trimEnds with SPACES answers as each trim of spaces and tabs did", () => {
  for (const [name, blank] of SPACE_TRIMS)
    for (const text of texts())
      assert.equal(trimEnds(text, SPACES), copied(text, blank), `${name}: ${JSON.stringify(text)}`);
});

test("trimEnds with a wider set answers as the typed text's trim did", () => {
  for (const text of texts())
    assert.equal(trimEnds(text, CARD_BLANK), copied(text, CARD_BLANK), `${JSON.stringify(text)}`);
});

test("trimEnds takes the characters of its own set alone", () => {
  assert.equal(trimEnds(" \u00a0\ta b\t\u3000 ", SPACES), "a b");
  assert.equal(trimEnds("\n a \u200b", SPACES), "\n a \u200b");
  assert.equal(trimEnds("\n a \u200b", CARD_BLANK), "a");
  assert.equal(trimEnds("   ", SPACES), "");
  assert.equal(trimEnds("", SPACES), "");
});

// MARK: the other trims by hand, as they were

/** `strip` of `src/text.ts`, Python's whitespace. */
function byCode(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && isSpace(text.charCodeAt(start))) start += 1;
  while (end > start && isSpace(text.charCodeAt(end - 1))) end -= 1;
  return text.slice(start, end);
}

/** `markdown/block-parser.ts`: a space and a tab. */
function ofBlocks(text: string): string {
  const isBlank = (ch: string | undefined) => ch === " " || ch === "\t";
  let start = 0;
  let end = text.length;
  while (start < end && isBlank(text[start])) start++;
  while (end > start && isBlank(text[end - 1])) end--;
  return text.slice(start, end);
}

/** `markdown/inline-parser.ts`: the ASCII blanks. */
function ofInlines(text: string): string {
  const blanks = " \t\v\f\r\n";
  let from = 0;
  let to = text.length;
  while (from < to && blanks.includes(text[from] as string)) from++;
  while (to > from && blanks.includes(text[to - 1] as string)) to--;
  return text.slice(from, to);
}

test("strip and a bot name's trim answer as their own loops did", () => {
  for (const text of texts()) {
    assert.equal(strip(text), byCode(text), JSON.stringify(text));
    assert.equal(
      composed(text),
      copied(text.normalize("NFC"), /\p{White_Space}/u),
      JSON.stringify(text),
    );
  }
  // Where the two sets differ: each kept its own.
  assert.equal(strip("\u001c\u0085a\u2028\ufeff"), "a\u2028\ufeff");
  assert.equal(composed("\u001c\u0085a\u2028\ufeff"), "\u001c\u0085a\u2028\ufeff");
  assert.equal(composed("\u0085\u2028a\u001c"), "a\u001c");
});

test("trimEnds over the Markdown parsers' sets answers as their loops did", () => {
  for (const text of texts()) {
    assert.equal(trimEnds(text, /[ \t]/), ofBlocks(text), JSON.stringify(text));
    assert.equal(trimEnds(text, /[ \t\v\f\r\n]/), ofInlines(text), JSON.stringify(text));
  }
});

// MARK: the cuts to code points, as they were

/** `sidebar/model/menus.ts` (80), `panels/github/list.ts` (80, of the drawn name) and `thread-window/app.tsx` (80). */
const toEighty = (title: string): string => {
  const points = [...title];
  return points.length <= 80 ? title : `${points.slice(0, 80 - 1).join("")}…`;
};

/** `thread-frame/strip.tsx`: two of the 80 are the mark's. */
const tabTitle = (title: string): string => {
  const words = Array.from(title);
  return words.length > 80 - 2 ? `${words.slice(0, 80 - 3).join("")}…` : title;
};

test("cutAt answers as the pages' cuts to code points did", () => {
  const next = random(700);
  const long = Array.from({ length: 300 }, () => {
    const length = 70 + Math.floor(next() * 20);
    return Array.from(
      { length },
      () => ["a", " ", "😀", "\ud83d", "\ude00"][Math.floor(next() * 5)],
    ).join("");
  });
  for (const text of [...texts(), ...long]) {
    assert.equal(cutAt(text, 80), toEighty(text), JSON.stringify(text));
    assert.equal(cutAt(text, 78), tabTitle(text), JSON.stringify(text));
  }
});

// MARK: the cuts to UTF-16 units, as they were

/** `reply/open.ts` and `panels/viewer/window-content.ts`. */
const byPattern = (text: string, most: number): string =>
  text.length <= most ? text : text.slice(0, most).replace(/[\uD800-\uDBFF]$/, "");

/** `app/composer-rules.ts`. */
function byCodePoints(text: string, units: number): string {
  if (text.length <= units) return text;
  let cut = "";
  for (const char of text) {
    if (cut.length + char.length > units) break;
    cut += char;
  }
  return cut;
}

const wellFormed = (text: string) => text.isWellFormed();
const endsHigh = (text: string) => /[\ud800-\udbff]$/.test(text);

test("prefix answers as the three cuts to UTF-16 units did on every well formed text", () => {
  let met = 0;
  for (const text of texts().filter(wellFormed))
    for (let count = 0; count <= text.length + 2; count++) {
      const cut = prefix(text, count);
      assert.equal(cut, byPattern(text, count), `${count}: ${JSON.stringify(text)}`);
      assert.equal(cut, byCodePoints(text, count), `${count}: ${JSON.stringify(text)}`);
      met++;
    }
  assert.ok(met > 1000, `${met} cuts compared`);
});

test("on a lone half of a pair prefix differs only by dropping the one it would end on", () => {
  let dropped = 0;
  for (const text of texts())
    for (let count = 0; count <= text.length + 2; count++) {
      const cut = prefix(text, count);
      for (const before of [byPattern(text, count), byCodePoints(text, count)]) {
        if (cut === before) continue;
        assert.ok(endsHigh(before), `${count}: ${JSON.stringify(text)}`);
        assert.equal(cut, before.slice(0, -1), `${count}: ${JSON.stringify(text)}`);
        dropped++;
      }
    }
  assert.ok(dropped > 0, "the generated texts hold the case");
  assert.equal(prefix("a\ud83d", 2), "a");
  assert.equal(prefix("a\ude00", 2), "a\ude00");
});

test("prefix takes nothing for no count and for a count under it", () => {
  for (const count of [0, -1, -3]) {
    assert.equal(prefix("abc", count), "", `${count}`);
    assert.equal(prefix("abc", count), byCodePoints("abc", count), `${count}`);
  }
});
