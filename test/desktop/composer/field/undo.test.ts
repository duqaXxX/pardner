/**
 * The field's own undo stack: what joins a step and what is a step of its own, undo and redo giving back the very models that
 * were recorded, a new edit dropping the redo, and the bound on the history.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { type FieldState, pos, sel } from "../../../../desktop/pages/composer/field/model.ts";
import * as ops from "../../../../desktop/pages/composer/field/ops.ts";
import { History, type StepKind } from "../../../../desktop/pages/composer/field/undo.ts";
import { emptyState, md, string } from "./rig.ts";

const snap = (st: FieldState) => ({ doc: st.doc, sel: st.sel });

/** Applies `edit` to `st` and records it as `kind`. */
function step(
  history: History,
  kind: StepKind,
  st: FieldState,
  edit: (s: FieldState) => FieldState,
): FieldState {
  const next = edit(st);
  history.record(kind, snap(st), snap(next));
  return next;
}

const type = (history: History, st: FieldState, text: string) =>
  step(history, "typing", st, (s) => ops.insertText(s, text));

test("typing one letter after another is one step while the caret has not moved", () => {
  const history = new History();
  let st = emptyState();
  for (const c of "hello") st = type(history, st, c);
  assert.equal(history.undos.length, 1);
  assert.equal(string(st), "hello");
  assert.equal(string({ ...st, doc: history.undo()?.doc as never }), "");
});

test("undo gives back the model and the selection before the step, redo the ones after", () => {
  const history = new History();
  const empty = emptyState();
  const typed = type(history, empty, "abc");
  const before = history.undo();
  assert.deepEqual([before?.doc, before?.sel], [empty.doc, empty.sel]);
  const after = history.redo();
  assert.deepEqual([after?.doc, after?.sel], [typed.doc, typed.sel]);
});

test("a caret move closes the step: the next typing is a step of its own", () => {
  const history = new History();
  let st = type(history, emptyState(), "ab");
  history.close();
  st = type(history, st, "cd");
  assert.equal(history.undos.length, 2);
});

test("typing after the caret was put elsewhere does not join, though the kind is the same", () => {
  const history = new History();
  const first = type(history, emptyState(), "ab");
  const moved: FieldState = { ...first, sel: sel(pos(0, 0)) };
  type(history, moved, "x");
  assert.equal(history.undos.length, 2);
});

test("deleting joins deleting, and typing does not join a delete", () => {
  const history = new History();
  let st = ops.insertText(emptyState(), "abcd");
  st = step(history, "deleting", st, (s) => ops.deleteBackward(s));
  st = step(history, "deleting", st, (s) => ops.deleteBackward(s));
  assert.equal(history.undos.length, 1);
  st = type(history, st, "x");
  assert.equal(history.undos.length, 2);
});

test("a tool, Return, a paste, a cut, a composition and a chip are steps of their own, one after another", () => {
  for (const kind of ["tool", "return", "paste", "cut", "composition", "chip"] as const) {
    const history = new History();
    let st = emptyState();
    st = step(history, kind, st, (s) => ops.insertText(s, "a"));
    st = step(history, kind, st, (s) => ops.insertText(s, "b"));
    assert.equal(history.undos.length, 2, kind);
  }
});

test("a paste right after typing is not undone together with the typing", () => {
  const history = new History();
  let st = type(history, emptyState(), "typed");
  st = step(history, "paste", st, (s) => ops.insertText(s, " pasted"));
  assert.equal(history.undos.length, 2);
  assert.equal(string({ ...st, doc: history.undo()?.doc as never }), "typed");
});

test("a new edit drops what could be redone, and undo with nothing to undo is null", () => {
  const history = new History();
  assert.equal(history.undo(), null);
  assert.equal(history.redo(), null);
  let st = type(history, emptyState(), "a");
  history.undo();
  assert.equal(history.redos.length, 1);
  st = type(history, emptyState(), "b");
  assert.equal(history.redos.length, 0);
  assert.equal(md(st), "b");
});

test("after an undo the next typing does not join the step that was undone", () => {
  const history = new History();
  const a = type(history, emptyState(), "a");
  history.undo();
  history.redo();
  type(history, a, "b");
  assert.equal(history.undos.length, 2);
});

test("clear empties both stacks", () => {
  const history = new History();
  type(history, emptyState(), "a");
  history.undo();
  history.clear();
  assert.deepEqual([history.undos.length, history.redos.length], [0, 0]);
});

test("the history keeps the last steps only, so that a long session does not grow without bound", () => {
  const history = new History();
  let st = emptyState();
  for (let i = 0; i < History.LIMIT + 50; i++)
    st = step(history, "return", st, (s) => ops.newline(s));
  assert.equal(history.undos.length, History.LIMIT);
});

// ---- review round 1

test("a step that changed nothing is not recorded and leaves the open step as it was", () => {
  const history = new History();
  let st = type(history, emptyState(), "a");
  history.close();
  history.record("typing", snap(st), snap(st));
  assert.equal(history.undos.length, 1);
  st = type(history, st, "b");
  assert.equal(history.undos.length, 2);
  history.undo();
  history.record("tool", snap(st), snap(st));
  assert.equal(history.redos.length, 1);
});

test("typing joins the step before it only when it starts from the model that step ended with", () => {
  const history = new History();
  const a = type(history, emptyState(), "a");
  const elsewhere = ops.insertText(emptyState(), "zz");
  const other: FieldState = { ...elsewhere, sel: a.sel };
  type(history, other, "b");
  assert.equal(history.undos.length, 2);
});

test("the stacks cannot be changed from outside", () => {
  const history = new History();
  type(history, emptyState(), "a");
  assert.deepEqual(Object.keys(history), []);
  // @ts-expect-error a readonly view
  history.undos.push(history.undos[0]);
  // Types are erased at run time: the getter hands out a copy, so the push above changed nothing.
  assert.equal(history.undos.length, 1);
  // @ts-expect-error a readonly view
  history.redos.length = 0;
  history.undo();
  assert.equal(history.redos.length, 1);
});

test("an edit that changed nothing but is of another kind closes the typing step", () => {
  const history = new History();
  let st = type(history, emptyState(), "ab");
  // A mark toggled at a caret changes only the pending marks: neither the model nor the selection.
  history.record("tool", snap(st), snap(st));
  st = type(history, st, "cd");
  assert.equal(history.undos.length, 2);
  assert.equal(string({ ...st, doc: history.undo()?.doc as never }), "ab");
});
