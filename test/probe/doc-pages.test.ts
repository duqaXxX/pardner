import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { pagesOf, tablesOf } from "../../probe/doc-pages.ts";

const INDEX = join("/scratch", "docs", "limits.md");
const PAGE = (name: string) => join("/scratch", "docs", "limits", name);

test("a link to a page of the folder counts in every form that names the same file", () => {
  const text = [
    "- [plain](limits/a.md)",
    "- [dot](./limits/b.md#section)",
    "- [angle](<limits/c.md>)",
    "- [up](../docs/limits/d.md)",
    "- [titled](limits/e.md 'Title')",
  ].join("\n");
  assert.deepEqual(pagesOf(INDEX, text), ["a.md", "b.md", "c.md", "d.md", "e.md"].map(PAGE));
});

test("a link to another folder, a file of the docs folder or an address is not a page", () => {
  const text = [
    "[a](other/limits/a.md)",
    "[b](../limits/b.md)",
    "[c](limits.md)",
    "[d](https://example.com/limits/d.md)",
    "[e](limits/e.txt)",
    "[f](limits/deeper/f.md)",
    "[g](#limits/g.md)",
  ].join("\n");
  assert.deepEqual(pagesOf(INDEX, text), []);
});

test("a link inside a code span or a fenced block is not followed, one in a link text is", () => {
  const text = [
    "`[a](limits/a.md)` and ``[b](limits/b.md)``",
    "",
    "```",
    "[c](limits/c.md)",
    "```",
    "",
    "[`d`](limits/d.md)",
  ].join("\n");
  assert.deepEqual(pagesOf(INDEX, text), [PAGE("d.md")]);
});

test("a page linked twice is listed once, at its first link", () => {
  const text = "[b](limits/b.md) [a](limits/a.md) [b again](./limits/b.md#x)";
  assert.deepEqual(pagesOf(INDEX, text), [PAGE("b.md"), PAGE("a.md")]);
});

test("a table indented inside a list item is read, and one in a fenced block is not", () => {
  const text = [
    "- A step:",
    "",
    "  | A | B |",
    "  |---|---|",
    "  | 1 | 2 |",
    "",
    "  ```",
    "  | C | D |",
    "  |---|---|",
    "  | 3 | 4 |",
    "  ```",
    "",
    "| E |",
    "|---|",
    "| 5 |",
  ].join("\n");
  assert.deepEqual(tablesOf(text), [
    { header: ["A", "B"], rows: [["1", "2"]] },
    { header: ["E"], rows: [["5"]] },
  ]);
});
