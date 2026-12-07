/**
 * Hostile input to `parse`: the bounds end the work early (a text over 16,000 Characters is refused after counting them,
 * a delimiter row of over 20 cells before the block parser starts, a thousand pieces before the next block is read),
 * and what is read within them costs linear time. A shape is run at 4x the size of another against a growth check, and
 * a text of 1 MB must be refused at once (`test/support/linear-time.ts`).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { parse } from "../../../desktop/pages/shared/markdown/parse.ts";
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
