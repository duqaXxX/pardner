/**
 * Hostile input to `parse`: the bounds end the work early (a text over 16,000 Characters is refused after counting them,
 * a delimiter row of over 20 cells before the block parser starts, a thousand pieces before the next block is read),
 * and what is read within them costs linear time. A shape is run at 4x the size of another against a growth check, and
 * a text of 1 MB must be refused at once (`test/support/linear-time.ts`).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { parse } from "../../../desktop/pages/shared/markdown/parse.ts";
import { FILE_BOUNDS } from "../../../desktop/pages/shared/markdown/tree.ts";
import { linear, within } from "../../support/linear-time.ts";

const repeat = (part: string) => (size: number) => part.repeat(Math.ceil(size / part.length));

// Each shape is as long as `size` characters; the limit of 16,000 is 4x a size of 3,500.
const SHAPES: Record<string, (size: number) => string> = {
  "quotes that never end": repeat(">"),
  "a quote of 4,000 levels and a heading": (size) => `${repeat(">")(size)} # x`,
  "nested list items": (size) => {
    let out = "";
    for (let n = 0; out.length < size; n++) out += `${" ".repeat(Math.min(n, 60))}- a\n`;
    return out;
  },
  "list items": repeat("- a\n"),
  "ordered list items": repeat("1. a\n"),
  paragraphs: repeat("a\n\n"),
  headings: repeat("# a\n"),
  rules: repeat("---\n\n"),
  fences: repeat("```\nx\n```\n"),
  "a fence that never closes": (size) => `\`\`\`\n${repeat("a\n")(size)}`,
  "links to distinct addresses": (size) => {
    let out = "";
    for (let n = 0; out.length < size; n++) out += `[a](https://example.com/${n}) `;
    return out;
  },
  "bare addresses": (size) => {
    let out = "";
    for (let n = 0; out.length < size; n++) out += `www.a.com/${n} `;
    return out;
  },
  "references to one definition": (size) => `[a]: https://example.com\n\n${repeat("[a] ")(size)}`,
  definitions: (size) => {
    let out = "";
    for (let n = 0; out.length < size; n++) out += `[l${n}]: /u${n}\n`;
    return out;
  },
  "one table row of cells": (size) => `${repeat("|a")(size)}|\n${repeat("|-")(size)}|\n`,
  "a table of rows": (size) => `|a|b|\n|-|-|\n${repeat("|c|d|\n")(size)}`,
  "a table of empty rows": (size) => `|a|b|\n|-|-|\n${repeat("||\n")(size)}x`,
  "emphasis that never closes": repeat("*a "),
  "brackets that never close": repeat("["),
  "emphasis inside links inside quotes": repeat("> [*a*](https://example.com)\n"),
  "marks on one Character": (size) => `e${repeat("́")(size)}`,
  "code spans": repeat("`a` "),
  "html blocks": repeat("<div>a</div>\n\n"),
  "carriage returns": repeat("\r"),
  "blank lines": repeat("\n"),
  spaces: repeat(" "),
};

for (const [name, build] of Object.entries(SHAPES)) {
  test(`${name}: refused or read in linear time`, () => {
    // 3,500 characters is 4x of 875, and 4x of the size is under the cap.
    linear(build, parse, 3_500);
  });
}

test("a text over the cap is refused whatever it holds, at once", () => {
  // The marks on one Character are one Character: the cap counts Characters, so that text is read (below).
  for (const [name, build] of Object.entries(SHAPES).filter(
    ([name]) => !name.startsWith("marks"),
  )) {
    assert.deepEqual(within(build(1_000_000), parse), { type: "refused" }, name);
  }
});

test("1 MB of one Character, of a grapheme cluster and of line ends is refused at once", () => {
  for (const text of [
    "a".repeat(1_000_000),
    "\r\n".repeat(500_000),
    "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}".repeat(100_000),
  ])
    assert.deepEqual(within(text, parse), { type: "refused" });
});

test("one Character of 1,000,000 marks is within the cap and is read as a short text", () => {
  const decision = within(`e${"\u0301".repeat(1_000_000)}`, parse);
  assert.equal(decision.type, "read");
  const body = decision.type === "read" ? decision.pieces[0]?.body : undefined;
  assert.equal(body?.type, "paragraph");
  const text = body?.type === "paragraph" ? body.inlines.map((run) => run.text).join("") : "";
  assert.ok(text.length < 100, `${text.length} characters`);
});

// A file in the viewer is read up to its own bounds, 256,000 characters: the shapes that cost the most there.
const FILE_SHAPES: Record<string, string> = {
  "pairs of emphasis, 128,000 runs in one paragraph": "*a* ".repeat(64_000),
  "bare addresses": "http://a.com ".repeat(19_500),
  "brackets that never close": "[".repeat(256_000),
  "quotes that never end": ">".repeat(256_000),
  "list items": "- ".repeat(128_000),
};
for (const [name, text] of Object.entries(FILE_SHAPES)) {
  test(`a file of ${name} is read in good time, with no overflow of the stack`, () => {
    assert.equal(within(text, (all) => parse(all, FILE_BOUNDS)).type, "read");
  });
}

/** `part` repeated to exactly `size` characters: one more would put a file past its bound, and it would be refused unread. */
const exactly = (part: string) => (size: number) => repeat(part)(size).slice(0, size);
const addresses = (size: number) => {
  let out = "";
  for (let n = 0; out.length < size; n++) out += `www.a${n.toString(36)}.io `;
  return out.slice(0, size);
};

// Shapes whose cost grew with the square of the size (measured 2026-12-11, up to 147 s for one file): each is run
// at a quarter of a file's bound and at the bound.
const FILE_GROWTH: Record<string, (size: number) => string> = {
  "autolinks that fail": exactly("_www.a"),
  "autolinks that a `<` ends, with no blank": exactly("www.a.io<("),
  "scheme autolinks that a `<` ends, with no blank": exactly("http://a<"),
  "distinct addresses": addresses,
  "emphasis marks and links": exactly("*[a](b)"),
  "links under image openers that stay open": (size) =>
    exactly("![")(size / 2) + exactly("[a](b)")(size / 2),
  "references to a long address": (size) =>
    `[a]: http://x.com/${"a".repeat(size / 2)}\n\n${exactly("[a] ")(size / 4)}`,
  "references to a long refused address": (size) =>
    `[a]: http://localhost/${"a".repeat(size / 2)}\n\n${exactly("[a] ")(size / 4)}`,
  "images of a long address": (size) =>
    `[a]: http://x.com/${"a".repeat(size / 2)}\n\n${exactly("![a] ")(size / 4)}`,
};
for (const [name, build] of Object.entries(FILE_GROWTH)) {
  test(`a file of ${name} is read in linear time`, () => {
    linear(build, (text) => parse(text, FILE_BOUNDS), FILE_BOUNDS.characters / 4);
  });
}

test("a file or a message whose image references draw more address than its bound is refused", () => {
  const defined = `[a]: http://x.com/${"a".repeat(1_000)}\n\n`;
  const address = "http://x.com/".length + 1_000;
  const most = Math.floor((FILE_BOUNDS.addresses ?? 0) / address);
  // A `-` between them: neighbours with one address are one image, whose address is drawn once.
  const images = (n: number) => `${defined}${"![a] - ".repeat(n)}`;
  assert.equal(parse(images(most), FILE_BOUNDS).type, "read");
  assert.equal(parse(images(most + 1), FILE_BOUNDS).type, "refused");
  // In a heading and in a table's cells as in a paragraph.
  assert.equal(parse(`${defined}# ${"![a] - ".repeat(most + 1)}`, FILE_BOUNDS).type, "refused");
  const cells = `${defined}|x|\n|-|\n${"|![a]|\n".repeat(most + 1)}`;
  assert.equal(parse(cells, FILE_BOUNDS).type, "refused");
  const message = `${defined}${"![a] - ".repeat(most + 1)}`;
  assert.ok(message.length < 16_000);
  assert.equal(parse(message).type, "refused");
  assert.equal(parse(`${defined}${"![a] - ".repeat(most)}`).type, "read");
});

test("a message of 16,000 characters that names one long address in each of its references is refused (issue #445)", () => {
  // As measured on 2026-12-11: about 9.1 million characters of addresses asked by a message within its bound.
  const definition = `[a]: http://x.com/${"a".repeat(9_000)}\n\n`;
  const message = `${definition}${"![a] - ".repeat(Math.floor((16_000 - definition.length) / 7))}`;
  assert.ok(message.length <= 16_000);
  assert.equal(parse(message).type, "refused");
  // An ordinary message with a few pictures is read: twenty images of two hundred characters.
  const ordinary = `[a]: http://x.com/${"a".repeat(180)}\n\n${"![a] - ".repeat(20)}`;
  assert.equal(parse(ordinary).type, "read");
});

test("a wide table of short rows is refused before its cells are all built", () => {
  // 20 columns by a row every two characters: built whole, 40 million cells, far past the limit of `within`.
  const text = `${"|a".repeat(20)}|\n${"|-".repeat(20)}|\n${"x\n".repeat(2_000_000)}`;
  const bounds = { ...FILE_BOUNDS, characters: 8_000_000 };
  assert.equal(within(text, (all) => parse(all, bounds)).type, "refused");
});

test("a table is counted by the rows it draws: those with no run at its end are none of them", () => {
  // The last rows hold a link with no words, which the reading draws as nothing, so the table is 2 rows of 2 cells.
  const text = `|a|b|\n|-|-|\n|c|d|\n${"|[](a)||\n".repeat(100)}`;
  const read = parse(text, { characters: 16_000, pieces: 4 });
  assert.ok(read.type === "read");
  const body = read.pieces[0]?.body;
  assert.ok(body?.type === "table" && body.table.rows.length === 2);
  assert.equal(parse(text, { characters: 16_000, pieces: 3 }).type, "refused");
});

// Rows with no run are counted and not kept: a file's table holds millions, and 20 columns of them are 40 million cells.
// Building them costs a constant factor, which no time limit tells from a slow runner, so the test counts the rows:
// `parse` builds the cells of one with `Array.from`, and a row is kept by a `push` or a `map` that holds it.
const COLUMNS = 20;
const HEAD_OF_20 = `${"|a".repeat(COLUMNS)}|\n${"|-".repeat(COLUMNS)}|\n`;
const TAIL = 4_000;
const isRow = (value: unknown) =>
  Array.isArray(value) && value.length === COLUMNS && Array.isArray(value[0]);
// `read` is the rows with cell text: each is built once, to learn that it draws nothing, and one of blank cells never.
const EMPTY_TAILS: Record<string, { rows: string; read: number }> = {
  "rows of blank cells before one that draws nothing": {
    rows: `${"| |\n".repeat(TAIL)}[](a)\n`,
    read: 1,
  },
  "rows that draw nothing": { rows: "[](a)\n".repeat(TAIL), read: TAIL },
};
for (const [name, { rows, read }] of Object.entries(EMPTY_TAILS)) {
  test(`a wide table ending in ${name} is read without building them`, () => {
    const built = new Set<unknown>();
    let kept = 0;
    const { from } = Array;
    const { push, map } = Array.prototype;
    Array.from = function (this: unknown, ...args: unknown[]) {
      const made: unknown = Reflect.apply(from, this, args);
      const source = args[0] as { length?: number };
      if (!Array.isArray(source) && source.length === COLUMNS) built.add(made);
      return made;
    } as typeof Array.from;
    Array.prototype.push = function (...items) {
      for (const item of items) if (isRow(item)) kept++;
      return Reflect.apply(push, this, items);
    };
    Array.prototype.map = function (this: unknown[], ...args: unknown[]) {
      const made = Reflect.apply(map, this, args) as unknown[];
      for (const item of made) if (isRow(item)) kept++;
      return made;
    } as typeof map;
    let decision: ReturnType<typeof parse>;
    try {
      decision = within(HEAD_OF_20 + rows, (all) => parse(all, FILE_BOUNDS));
    } finally {
      Array.from = from;
      Array.prototype.push = push;
      Array.prototype.map = map;
    }
    assert.ok(decision.type === "read");
    const body = decision.pieces[0]?.body;
    assert.ok(body?.type === "table" && body.table.rows.length === 1);
    assert.equal(built.size, 1 + read, "rows whose cells were built, the header's included");
    assert.equal(kept, 1, "rows kept: the header alone");
  });
}

test("a table keeps its empty rows in the middle, drops those at its end and counts both ends right", () => {
  // A row of blank cells, one that draws nothing, a drawn one, then both kinds again.
  const text = "|a|b|\n|-|-|\n| |\n[](a)\n|c|d|\n| |\n[](a)\n";
  const decision = parse(text);
  assert.ok(decision.type === "read");
  const body = decision.pieces[0]?.body;
  assert.ok(body?.type === "table");
  assert.deepEqual(
    body.table.rows.map((row) => row.map((cell) => cell.map((run) => run.text).join(""))),
    [
      ["a", "b"],
      ["", ""],
      ["", ""],
      ["c", "d"],
    ],
  );
  // A drawn row after many empty ones is never lost: the table is refused when it is over the bound.
  const late = `|a|b|\n|-|-|\n${"| |\n".repeat(10)}|c|d|\n`;
  assert.equal(parse(late, { characters: 16_000, pieces: 24 }).type, "read");
  assert.equal(parse(late, { characters: 16_000, pieces: 23 }).type, "refused");
});
