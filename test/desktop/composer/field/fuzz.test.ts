/**
 * A seeded fuzz of the operations and the undo stack over the model: 2,000 runs of 25 steps, each step an edit or a caret move
 * drawn from the pieces that hurt (Markdown signs, blanks, emoji, combining marks, addresses, line ends). After every step the
 * model is well formed and the writer does not throw; at the end of a run undo k steps then redo k steps give back the exact
 * models that were recorded.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  boundaries,
  clamp,
  type Doc,
  type FieldState,
  pos,
  sameSel,
  sel,
  textOf,
} from "../../../../app/pages/composer/field/model.ts";
import * as ops from "../../../../app/pages/composer/field/ops.ts";
import { serialize } from "../../../../app/pages/composer/field/serialize.ts";
import { History, type StepKind } from "../../../../app/pages/composer/field/undo.ts";
import { lcg } from "../../../support/lcg.ts";
import { emptyState, sameDoc, selectAll, wellFormed } from "./rig.ts";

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
  "é",
  "https://example.com",
  "。",
  ".",
  "(",
  " ",
  "‍",
  "￼",
  "　",
];
const BLOCKS = ["p", "h1", "h2", "h3", "bullet", "number", "quote", "code"] as const;
const MARKS = ["strong", "em", "strike", "code"] as const;
const ADDRESSES = ["https://example.com/a(b)", "http://a.example", null];

const RUNS = 2000;
const STEPS = 25;

interface Snapshot {
  doc: Doc;
  sel: FieldState["sel"];
}

function randomPos(next: (n: number) => number, d: Doc) {
  const b = next(d.blocks.length);
  const text = textOf(d.blocks[b] as never);
  const stops = boundaries(text);
  return pos(b, stops[next(stops.length)] as number);
}

/** One step: its kind for the history (null for a caret move) and the state it gives. */
function act(
  next: (n: number) => number,
  st: FieldState,
): { kind: StepKind | null; state: FieldState } {
  const d = st.doc;
  const piece = () => PIECES[next(PIECES.length)] as string;
  switch (next(18)) {
    case 0:
    case 1:
    case 2:
      return { kind: "typing", state: ops.insertText(st, piece()) };
    case 3:
      return { kind: "paste", state: ops.insertText(st, piece() + piece() + piece()) };
    case 4:
      return { kind: "composition", state: ops.insertText(st, piece()) };
    case 5:
      return {
        kind: "deleting",
        state: ops.deleteBackward(st, (["char", "word", "line"] as const)[next(3)] as never),
      };
    case 6:
      return {
        kind: "deleting",
        state: ops.deleteForward(st, (["char", "word", "line"] as const)[next(3)] as never),
      };
    case 7:
      return { kind: "return", state: ops.newline(st) };
    case 8:
      return { kind: "tool", state: ops.toggleMark(st, MARKS[next(4)] as never) };
    case 9:
      return { kind: "tool", state: ops.setBlock(st, BLOCKS[next(BLOCKS.length)] as never) };
    case 10:
      return { kind: "tool", state: ops.setLink(st, ADDRESSES[next(3)] as never) };
    case 11:
      return { kind: "paste", state: ops.insertText(st, piece()) };
    case 12: {
      const text = piece();
      return { kind: "cut", state: ops.insertText(st, text) };
    }
    case 13:
      return { kind: null, state: selectAll(st) };
    case 14:
    case 15:
      return { kind: null, state: { ...st, sel: sel(randomPos(next, d)), pending: null } };
    default: {
      const [a, f] = [randomPos(next, d), randomPos(next, d)];
      return { kind: null, state: { ...st, sel: sel(clamp(d, a), clamp(d, f)), pending: null } };
    }
  }
}

test("2,000 seeded runs of operations and undo: the model is well formed after every step, undo and redo give back the exact models", {
  timeout: 300_000,
}, () => {
  const next = lcg(20261209n);
  const started = performance.now();
  let steps = 0;
  let deepest = 0;
  for (let run = 0; run < RUNS; run++) {
    const history = new History();
    let st = emptyState();
    let firstBefore: Snapshot | undefined;
    let lastAfter: Snapshot | undefined;
    for (let i = 0; i < STEPS; i++) {
      const before = st;
      const result = act(next, st);
      st = result.state;
      steps++;
      const problems = wellFormed(st);
      assert.deepEqual(
        problems,
        [],
        `run ${run} step ${i}: ${JSON.stringify(before.doc)} ${JSON.stringify(before.sel)} -> ${JSON.stringify(st.doc)} ${JSON.stringify(st.sel)}`,
      );
      assert.doesNotThrow(() => serialize(st.doc), `run ${run} step ${i}`);
      if (result.kind === null) {
        history.close();
      } else if (st.doc !== before.doc) {
        history.record(
          result.kind,
          { doc: before.doc, sel: before.sel },
          { doc: st.doc, sel: st.sel },
        );
        firstBefore ??= { doc: before.doc, sel: before.sel };
        lastAfter = { doc: st.doc, sel: st.sel };
      }
    }
    const k = history.undos.length;
    deepest = Math.max(deepest, k);
    if (k === 0 || !firstBefore || !lastAfter) continue;
    // Part of the way back, then forward again.
    const m = 1 + (next(k) % k);
    for (let j = 0; j < m; j++) assert.ok(history.undo(), `run ${run}: undo ${j}`);
    let again: Snapshot | null = null;
    for (let j = 0; j < m; j++) again = history.redo();
    assert.equal(again?.doc, lastAfter.doc, `run ${run}: redo ${m} gives the last model back`);
    assert.ok(again && sameSel(again.sel, lastAfter.sel), `run ${run}: and its selection`);
    // All the way back, which is the empty field the run began with.
    let bottom: Snapshot | null = null;
    for (let j = 0; j < k; j++) bottom = history.undo();
    assert.equal(bottom?.doc, firstBefore.doc, `run ${run}: undo ${k} gives the first model back`);
    assert.ok(bottom && sameDoc(bottom.doc, emptyState().doc));
    for (let j = 0; j < k; j++) again = history.redo();
    assert.equal(again?.doc, lastAfter.doc);
    assert.equal(history.undos.length, k);
  }
  const seconds = (performance.now() - started) / 1000;
  assert.ok(deepest > 3, `the deepest history was ${deepest}`);
  assert.ok(steps === RUNS * STEPS);
  assert.ok(seconds < 60, `${steps} steps took ${seconds.toFixed(1)} s`);
});
