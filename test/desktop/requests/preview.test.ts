// The one line preview of an answer (`Markup.preview` of the Swift app, `ThreadColumnTests`): the first paragraph with a word, read as Markdown,
// within a paragraph's budget of bytes. `Markup.plain`'s cases are `rows/line.test.ts`'s.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  PARAGRAPH_BYTES,
  paragraphs,
  preview,
} from "../../../desktop/pages/requests/board/preview.ts";
import { linear } from "../../support/linear-time.ts";

const all = (markdown: string) => [...paragraphs(markdown)];
const bytes = (text: string) => Buffer.byteLength(text, "utf8");

test("the paragraphs of a text are the runs of lines between blank ones", () => {
  assert.deepEqual(all("a\n\nb\r\nc\n\n\n  \n d"), ["a", "b\nc", " d"]);
  assert.deepEqual(all("one"), ["one"], "the end of the text closes the last paragraph");
  assert.deepEqual(all(""), []);
  assert.deepEqual(all("\n \n"), [], "no paragraph where there are only blank lines");
  assert.deepEqual(all("a\u2028b\u2029\u2029c\u0085\vd"), ["a\nb", "c", "d"], "every line end");
  assert.equal(preview("---\n\n**Done** now.\n\nLater."), "Done now.", "the rule is skipped");
});

test("a line cut short ends its paragraph's text", () => {
  const cut = "a".repeat(PARAGRAPH_BYTES - 2);
  assert.deepEqual(all(`${cut}\u20ac left out\nxy\n\nnext`), [cut, "next"]);
});

test("one enormous line is cut to the budget before it is parsed", () => {
  const line = "word *and* [a link](u) ".repeat(50_000);
  const [first] = all(line);
  assert.ok(first);
  assert.equal(bytes(first), PARAGRAPH_BYTES);
  assert.ok(line.startsWith(first));
  const said = preview(line);
  assert.ok(said?.startsWith("word and a link word and a link"));
  assert.ok(bytes(said ?? "") < PARAGRAPH_BYTES);
});

test("the budget is the paragraph's, and the cut is on a Character", () => {
  const lines = Array(5).fill("x".repeat(900)).join("\n");
  const [paragraph] = all(`${lines}\n\nnext`);
  assert.ok(bytes(paragraph ?? "") <= PARAGRAPH_BYTES);
  assert.ok(bytes(paragraph ?? "") > PARAGRAPH_BYTES - 2);
  const family = "\u{1F468}\u200d\u{1F469}\u200d\u{1F467}";
  const [cut] = all(family.repeat(500));
  assert.ok(cut);
  assert.ok(bytes(cut) <= PARAGRAPH_BYTES);
  assert.equal(cut, family.repeat(cut.length / family.length), "every Character kept is whole");
  assert.equal(all(`${lines}\n\nnext`).at(-1), "next");
});

test("a Character larger than the budget leaves its paragraph empty, and the next one is read", () => {
  const stack = `a${"\u0301".repeat(PARAGRAPH_BYTES)}`;
  assert.deepEqual(all(`${stack}\nxy\n\nnext`), ["next"]);
  assert.equal(preview(stack), undefined);
});

test("the words keep no mark of Markdown, a link's or an image's address, or the lines", () => {
  assert.equal(preview("see ![a chart](https://example.com/c.png) here"), "see a chart here");
  assert.equal(preview("![](https://example.com/c.png)"), undefined);
  assert.equal(preview("a &amp; b \\* c  \nd"), "a & b * c d");
  assert.equal(preview("<div>x</div>"), "<div>x</div>", "block HTML is as written");
  assert.equal(preview("[a]: https://example.com\n\nafter"), "after");
  assert.equal(preview("| a |   |\n|---|---|\n|   | 2 |"), "a 2");
});

test("what is hidden is left as written: the row marks it after the cut", () => {
  assert.equal(preview("a\u202eb `c\u200bd`"), "a\u202eb c\u200bd");
});

test("a text of any length is read in linear time", () => {
  for (const unit of ["---\n\n", "word ", "a\n", " ", "\u0301", "|a"]) {
    linear((size) => unit.repeat(Math.ceil(size / unit.length / 4)), preview);
  }
});
