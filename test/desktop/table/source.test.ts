/**
 * What the table window reads from its content: the table, the title, and
 * the Markdown `Copy` rebuilds from the cells. Synthetic content.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { read } from "../../../app/pages/shared/markdown/read.ts";
import type { Table } from "../../../app/pages/shared/markdown/tree.ts";
import { markdownOf, tableOf, titleOf } from "../../../app/pages/table/source.ts";
import { linear } from "../../support/linear-time.ts";
import { grid } from "./wide.ts";

test("a table of a file's preview is found at the preview's piece, and its comments are not shown", () => {
  // The comment above the table is a piece of a message, and none of a file.
  const text = "<!-- c -->\n\n| a <!-- d --> b |\n|---|\n| x |";
  assert.equal(tableOf(text, 0), undefined);
  const file = tableOf(text, 0, true);
  assert.ok(file);
  assert.equal(titleOf(file.table), "a b");
  const message = tableOf(text, 1);
  assert.ok(message);
  assert.equal(titleOf(message.table), "a <!-- d --> b");
});

/** The table of piece `piece` of `text`, which must be one. */
function of(text: string, piece = 0): { table: Table; links: readonly string[] } {
  const found = tableOf(text, piece);
  assert.ok(found, `piece ${piece} of ${JSON.stringify(text)} is no table`);
  return found;
}
const copied = (text: string) => {
  const { table, links } = of(text);
  return markdownOf(table, links);
};

test("the window holds the whole table of its piece, and no other piece is one", () => {
  const text = `Intro\n\n${grid(20, "abcdefghijklmnopqrst", 4)}`;
  const { table } = of(text, 1);
  assert.equal(table.columns, 20);
  assert.equal(table.rows.length, 4);
  assert.equal(tableOf(text, 0), undefined, "a paragraph is no table");
  assert.equal(tableOf(text, 7), undefined);
  assert.equal(tableOf("", 0), undefined);
  // A file's preview in the viewer opens a window too, on a text far past a message's bound.
  assert.ok(tableOf(`${"a".repeat(100_000)}\n\n${grid(2, "x")}`, 1));
  assert.equal(tableOf(`${"a".repeat(512_100)}\n\n${grid(2, "x")}`, 1), undefined, "refused");
});

test("the window is titled by the first three header cells that hold words, or Table", () => {
  const title = (text: string) => titleOf(of(text).table);
  assert.equal(
    title("| File | Lines | Owner | Extra |\n|---|---|---|---|\n| a | 1 | x | y |"),
    "File, Lines, Owner",
  );
  // The first three are taken, then the empty ones are dropped.
  assert.equal(title("| | Lines | | Extra |\n|---|---|---|---|\n| a | 1 | x | y |"), "Lines");
  assert.equal(title("| | |\n|---|---|\n| a | 1 |"), "Table");
});

test("the copy is the table as Markdown", () => {
  const text = "| File | Lines | Owner | Extra |\n|---|---|---|---|\n| a\\|b | 1 | x | y |";
  assert.equal(copied(text), text);
});

test("the copy keeps code spans, links and escaped punctuation, and reads back as the same table", () => {
  const source =
    "| File | Notes |\n|---|---|\n| a\\|b | see [docs](https://example.com/a) and `x` |\n| 1\\*2 | \\_u\\_ ``a`b`` and `p\\|q` |";
  assert.equal(copied(source), source);
  assert.deepEqual(of(copied(source)), of(source));
});

test("a copy of hostile and unusual cells reads back as the same table", () => {
  for (const cell of [
    "",
    "a \\\\ b",
    "\\<img src=x\\>",
    "\\[not a link\\](x)",
    "``` `` ` ```",
    "`` `a ``",
    "[a (b)](https://example.com/p)",
    "[`code` label](https://example.com/c)",
    "[**bold** label](https://example.com/s)",
    "[one](https://example.com/1) [two](https://example.com/1)",
    "<https://example.com/au\\|to>",
    "www.example.com",
    "~~gone~~ and *some*",
    "naïve 👩‍👩‍👧 日本語",
    "a‮b\u0007c",
    // A character reference that is shown as written, and a "!" that is no image's.
    "&amp;lt; &amp;amp; &amp;#38; R&D a & b;",
    "\\![docs](https://example.com/a)",
    "!<https://example.com>",
    "\\\\\\![docs](https://example.com/a) wow!",
    "[w](https://example.com/?a=&amp;lt;&b=2)",
    // Addresses the reader may leave as text, where a backslash added by the copy would stay.
    "http://localhost:3000/?a=1&amp;b=2",
    "see http://host/p&nbsp;now",
    "http://192.168.1.1/cgi_bin/status and a_b",
    "http://localhost:3000/user_profile.",
  ]) {
    const source = `| h | \`k\` |\n|---|---|\n| ${cell} | z |`;
    const first = of(source);
    const again = of(copied(source));
    // Emphasis, strong and strikethrough are not written back.
    const plain = (table: Table) =>
      table.rows.map((row) =>
        row.map((inlines) => {
          let out = "";
          let last = "";
          for (const { text, code, link } of inlines) {
            const kind = `${code ?? ""}/${link ?? ""}`;
            out += kind === last ? text : `\n${kind}:${text}`;
            last = kind;
          }
          return out;
        }),
      );
    assert.deepEqual(plain(again.table), plain(first.table), JSON.stringify(cell));
    assert.deepEqual(again.links, first.links, JSON.stringify(cell));
  }
});

test("an ampersand that starts no reference and a '!' beside no link are written as they are", () => {
  const text = "| a |\n|---|\n| R&D & co! [w](https://example.com/?a=1&b=2)! |";
  assert.equal(copied(text), text);
});

test("a link's parentheses are written percent-encoded, as Swift writes them", () => {
  assert.equal(
    copied("| a |\n|---|\n| [w](https://example.com/p_(q)) |"),
    "| a |\n|---|\n| [w](https://example.com/p_%28q%29) |",
  );
});

test("a table inside a list or a quote is copied alone", () => {
  const text = "- item\n\n  | a | b |\n  |---|---|\n  | 1 | 2 |";
  const decision = read(text);
  assert.equal(decision.type, "read");
  if (decision.type !== "read") return;
  const piece = decision.pieces.findIndex((one) => one.body.type === "table");
  const { table, links } = of(text, piece);
  assert.equal(markdownOf(table, links), "| a | b |\n|---|---|\n| 1 | 2 |");
});

test("a cell of many starts of an address that is none is copied in linear time", () => {
  const table = (size: number): Table => ({
    columns: 1,
    rows: [[[{ text: "_www.a".repeat(size / 6) }]]],
  });
  linear(table, (read) => markdownOf(read, []), 64_000);
});

test("a code cell with as many runs of backticks as a table can hold is copied", () => {
  // Close to the file's bound of characters. A call that spreads the runs as arguments overflows the stack.
  const cell = "` ".repeat(127_000).concat("x");
  const text = `| a |\n|---|\n| \`\` ${cell} \`\` |`;
  assert.equal(copied(text), text);
});
