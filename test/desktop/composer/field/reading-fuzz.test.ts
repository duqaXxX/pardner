/**
 * A seeded fuzz of the reader against the writer: documents grown by the operations from pieces that hurt (Markdown signs, blanks,
 * emoji, combining marks, addresses, chips, line ends) are written and read back. After every step: what `restored` gives is a
 * well formed model that writes the Markdown it was given (rich or typed, never anything else), every chip keeps its id in order,
 * and where the identity check lets the read stand, the message view's reader (the one the converter is built on) and the field
 * agree on the lines of text and on how many there are.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  boundaries,
  clamp,
  type Doc,
  type FieldState,
  pos,
  sel,
  textOf,
} from "../../../../desktop/pages/composer/field/model.ts";
import * as ops from "../../../../desktop/pages/composer/field/ops.ts";
import { parse, restored } from "../../../../desktop/pages/composer/field/parse.ts";
import { serialize } from "../../../../desktop/pages/composer/field/serialize.ts";
import { parse as readMessage } from "../../../../desktop/pages/shared/markdown/parse.ts";
import { textOf as inlineText } from "../../../../desktop/pages/shared/markdown/tree.ts";
import { emptyState, lcg, wellFormed } from "./rig.ts";

const PIECES = [
  "a",
  "b",
  "word",
  " ",
  "  ",
  "\n",
  "\t",
  "`",
  "``",
  "*",
  "**",
  "~~",
  "_",
  "#",
  "- ",
  "1. ",
  "> ",
  "[x](y)",
  "😀",
  "👨‍👩‍👧",
  "é",
  "https://example.com",
  "。",
  ".",
  "(",
  "　",
  "|",
  "---",
  "&amp;",
  "\\",
];
const BLOCKS = ["p", "h1", "h2", "h3", "bullet", "number", "quote", "code"] as const;
const MARKS = ["strong", "em", "strike", "code"] as const;
const ADDRESSES = ["https://example.com/a(b)", "http://a.example", null];

const RUNS = 2000;
const STEPS = 25;

function randomPos(next: (n: number) => number, d: Doc) {
  const b = next(d.blocks.length);
  const stops = boundaries(textOf(d.blocks[b] as never));
  return pos(b, stops[next(stops.length)] as number);
}

function act(next: (n: number) => number, st: FieldState): FieldState {
  const piece = () => PIECES[next(PIECES.length)] as string;
  switch (next(12)) {
    case 0:
    case 1:
    case 2:
    case 3:
      return ops.insertText(st, piece());
    case 4:
      return ops.deleteBackward(st, (["char", "word", "line"] as const)[next(3)] as never);
    case 5:
      return ops.newline(st);
    case 6:
      return ops.toggleMark(st, MARKS[next(4)] as never);
    case 7:
      return ops.setBlock(st, BLOCKS[next(BLOCKS.length)] as never);
    case 8:
      return ops.setLink(st, ADDRESSES[next(3)] as never);
    case 9:
      return ops.insertAtom(st, `pic-${next(1000)}`);
    case 10:
      return ops.selectAll(st);
    default: {
      const [a, f] = [randomPos(next, st.doc), randomPos(next, st.doc)];
      return { ...st, sel: sel(clamp(st.doc, a), clamp(st.doc, f)), pending: null };
    }
  }
}

const atomsOf = (d: Doc): string[] =>
  d.blocks.flatMap((b) => b.runs.flatMap((r) => (r.atom === undefined ? [] : [r.atom])));

/** The lines the message view's reader draws for `markdown`, or null when it refuses or draws a table. */
function viewLines(markdown: string): string[] | null {
  const read = readMessage(markdown);
  if (read.type !== "read") return null;
  const lines: string[] = [];
  for (const { body } of read.pieces) {
    if (body.type === "table") return null;
    if (body.type === "paragraph" || body.type === "heading")
      lines.push(...inlineText(body.inlines).split("\n"));
    else if (body.type === "code") lines.push(...body.text.split("\n"));
  }
  return lines;
}

test("2,000 seeded runs of 25 steps: what the field writes, the reader gives back whole or as typed, and agrees with the message view where it stands", {
  timeout: 300_000,
}, () => {
  const next = lcg(20261210n);
  let steps = 0;
  let rich = 0;
  let compared = 0;
  for (let run = 0; run < RUNS; run++) {
    let st = emptyState();
    for (let i = 0; i < STEPS; i++) {
      st = act(next, st);
      steps++;
      const markdown = serialize(st.doc);
      const where = `run ${run} step ${i}: ${JSON.stringify(markdown)}`;
      const markers = atomsOf(st.doc);
      const back = restored(markdown, markers);
      assert.deepEqual(wellFormed({ doc: back, sel: sel(pos(0, 0)), pending: null }), [], where);
      assert.equal(serialize(back), markdown, where);
      assert.deepEqual(atomsOf(back), markers, where);
      const read = parse(markdown, markers);
      if (serialize(read) !== markdown) continue;
      rich++;
      // The view writes a hidden code point (a joiner) of code as a number, to be seen: a display change the field does not make.
      const lines = markdown.includes("\u200d") ? null : viewLines(markdown);
      if (lines === null) continue;
      compared++;
      // The view drops a line that is only a blank paragraph; the field keeps a block for what the view draws as a line.
      assert.deepEqual(
        read.blocks.map(textOf).filter((t) => t !== ""),
        lines.filter((t) => t !== ""),
        where,
      );
    }
  }
  assert.equal(steps, RUNS * STEPS);
  assert.ok(rich > steps / 10, `only ${rich} of ${steps} steps read back whole`);
  assert.ok(compared > rich / 2, `only ${compared} of ${rich} were compared`);
});
