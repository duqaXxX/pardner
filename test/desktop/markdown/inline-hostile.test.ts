/**
 * Hostile input to the inline parser: a message of up to 1 MB made to cost more than its size (a delimiter that
 * never matches, a bracket that is never closed, a raw HTML opener that is never ended, a very deep nesting).
 * Each shape is read in linear time (`test/support/linear-time.ts`: a growth check of 4x the input against 1x, and
 * a generous absolute limit), and the result keeps every character of the input that the syntax does not consume.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { inlines } from "../../../desktop/pages/shared/markdown/inline-parser.ts";
import { linear, within } from "../../support/linear-time.ts";

const definitions = new Map([["A", "http://a.com"]]);
const read = (text: string) => inlines(text, definitions, [], false, true);
const repeat = (part: string) => (size: number) => part.repeat(Math.ceil(size / part.length));
/** The characters of `runs`, which a shape with no syntax that matches must give back whole. */
const textOf = (runs: ReturnType<typeof read>) => runs.map((run) => run.text).join("");

// One line each, by what it makes the parser look at again: a delimiter, a bracket, a run of ticks, a raw HTML opener.
const SHAPES: Record<string, (size: number) => string> = {
  "stars that never close": repeat("*"),
  "underscores that never close": repeat("_"),
  "tildes that never close": repeat("~"),
  "backtick runs that never close": repeat("`"),
  "backtick runs of growing length": (size) => {
    let out = "";
    for (let n = 1; out.length < size; n++) out += `${"`".repeat(n)} `;
    return out;
  },
  "brackets that never close": repeat("["),
  "closing brackets": repeat("]"),
  "image openers": repeat("!["),
  parentheses: repeat("("),
  "angle brackets": repeat("<"),
  ampersands: repeat("&"),
  backslashes: repeat("\\"),
  "inline links that never close": repeat("[a]("),
  "empty references": repeat("[a]"),
  "references to a definition": repeat("[a][a]"),
  links: repeat("[a](b)"),
  images: repeat("![a](b)"),
  autolinks: repeat("<http://a.com>"),
  "tags that never close": repeat("<a b='"),
  "comment openers": repeat("<!--"),
  "processing instruction openers": repeat("<?"),
  "CDATA openers": repeat("<![CDATA["),
  "declaration openers": repeat("<!A "),
  "stars opening, one pair at the end": (size) =>
    `${"*a ".repeat(size / 3)}b${" a*".repeat(size / 3)}`,
  "strong opening and closing": (size) => `${"**a ".repeat(size / 4)}b${" a**".repeat(size / 4)}`,
  "stars around one letter": (size) => `${"*".repeat(size / 2)}a${"*".repeat(size / 2)}`,
  "mixed delimiters": repeat("*_~"),
  "pairs of emphasis": repeat("*a*"),
  "nested brackets and addresses": (size) => `${"[".repeat(size / 2)}a${"](u)".repeat(size / 8)}`,
  "bare URLs": repeat("http://"),
  "www prefixes": repeat("www."),
  "at signs": repeat("a@example."),
  "soft breaks": repeat("a\n"),
  "hard breaks": repeat("a  \n"),
  "code spans": repeat("`a` "),
  "emphasis with underscores": repeat("_a_ "),
  "a very long address": (size) => `http://a.com/${"x".repeat(size)}`,
  "a very long label": (size) => `[${"a".repeat(size)}]`,
  "a very long title": (size) => `[a](b "${"\\".repeat(size)}`,
  "nested parentheses in an address": (size) =>
    `[a](${"(".repeat(size / 2)}${")".repeat(size / 2)})`,
  "character references": repeat("&#x"),
  "named references": repeat("&amp"),
  "empty angle pairs": repeat("<>"),
  "tilde pairs": repeat("~~a~ "),
};

for (const [name, build] of Object.entries(SHAPES)) {
  test(`${name} are read in linear time`, () => {
    linear(build, read, 250_000);
  });
}

// A bare address that ends in many parentheses: the ones that do not close one are cut off, one at a time, and the
// count of what is open and closed must not be made again for each cut (1.5 s at 40,000 before the count was kept).
const PARENTHESES: Record<string, (size: number) => string> = {
  "closing parentheses after an address": (size) => `http://a.com/${")".repeat(size)}`,
  "opening parentheses after an address": (size) => `http://a.com/${"(".repeat(size)}`,
  "opening parentheses and twice as many closing ones": (size) =>
    `http://a.com/${"(".repeat(size / 3)}${")".repeat((2 * size) / 3)}`,
  "pairs and closing parentheses after an address": (size) =>
    `http://a.com/${"()".repeat(size / 4)}${")".repeat(size / 2)}`,
  "closing parentheses after www": (size) => `www.a.com/${")".repeat(size)}`,
};
for (const [name, build] of Object.entries(PARENTHESES)) {
  test(`${name} are read in linear time`, () => {
    linear(build, read, 20_000);
  });
}

test("a bare address keeps the parentheses that close one and drops the others", () => {
  assert.equal(
    textOf(read(`http://a.com/${"(".repeat(3)}${")".repeat(5)}`)),
    "http://a.com/((()))))",
  );
  assert.deepEqual(
    read(`http://a.com/${"(".repeat(3)}${")".repeat(5)}`).map((run) => run.link),
    [0, undefined],
  );
});

test("text with no syntax is returned whole, a million characters of it", () => {
  const text = within("ab ".repeat(333_333), read);
  assert.equal(textOf(text).length, 999_999);
});

test("a megabyte of one delimiter keeps every character", () => {
  assert.equal(textOf(within("*".repeat(1_000_000), read)), "*".repeat(1_000_000));
  assert.equal(textOf(within("[".repeat(1_000_000), read)), "[".repeat(1_000_000));
  assert.equal(textOf(within("<".repeat(1_000_000), read)), "<".repeat(1_000_000));
  assert.equal(textOf(within("~".repeat(1_000_000), read)), "~".repeat(1_000_000));
});

test("250,000 one-letter emphases and 250,000 one-letter code spans are read in linear time", () => {
  assert.equal(textOf(within("*a* ".repeat(250_000), read)), "a ".repeat(250_000));
  assert.equal(textOf(within("`a` ".repeat(250_000), read)), "a ".repeat(250_000));
});
