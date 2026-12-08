/**
 * The finished calls folded into one line (#27): the words of a fold, what breaks a run and what keeps its own row, the fold's identity
 * across a rebuild, and the space round a call. The model cases of the Swift `CallFoldTests`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildRows,
  isFoldOpen,
  rowId,
  type ThreadRow,
  toggleFold,
} from "../../../desktop/pages/shared/rows/thread-rows.ts";
import { LISTED, RAN, READ, Session, shape } from "./session.ts";

const folded = (s: Session) => shape(s.rows);
const gaps = (rows: readonly ThreadRow[]) => rows.map((row) => row.gap);
const all = () => true;

/** The fold of `rows[index]`. */
function foldOf(rows: readonly ThreadRow[], index: number) {
  const content = rows[index]?.content;
  assert.ok(content?.is === "fold", "a fold");
  return content.fold;
}

test("one group is its sentence filled with the count", () => {
  const s = new Session();
  for (let i = 0; i < 3; i++) s.call("Bash: ls", {}, READ);
  assert.deepEqual(folded(s), ["fold(3) Read 3 files"]);
});

test("one call reads in the singular, and a run of one folds too", () => {
  const s = new Session();
  s.call();
  assert.deepEqual(folded(s), ["fold(1) Ran 1 shell command"]);
});

test("two groups keep their first appearance and the rest starts lowercase", () => {
  const s = new Session();
  for (const fold of [RAN, READ, RAN, READ, RAN]) s.call("Bash: ls", {}, fold);
  assert.deepEqual(folded(s), ["fold(5) Ran 3 shell commands, read 2 files"]);
  const t = new Session();
  for (const fold of [READ, READ, RAN, RAN, RAN, LISTED]) t.call("Bash: ls", {}, fold);
  assert.deepEqual(folded(t), ["fold(6) Read 2 files, ran 3 shell commands, listed 1 directory"]);
});

test("a later group that opens with a character of two code units is lowercased whole, and an empty sentence stays empty", () => {
  const s = new Session();
  s.call("a", {}, READ);
  // Deseret capital letter long I (U+10400) lowercases to U+10428.
  s.call("b", {}, ["\u{10400}x", "\u{10400}x"]);
  assert.deepEqual(folded(s), ["fold(2) Read 1 file, \u{10428}x"]);
  const t = new Session();
  t.call("a", {}, READ);
  t.call("b", {}, ["", ""]);
  assert.deepEqual(folded(t), ["fold(2) Read 1 file, "]);
});

test("a text breaks the run into two folds", () => {
  const s = new Session();
  s.call("a", {}, READ);
  s.call("b", {}, READ);
  s.text("Now the shell.");
  s.call();
  assert.deepEqual(folded(s), ["fold(2) Read 2 files", "message", "fold(1) Ran 1 shell command"]);
});

test("a running call, one that waits, a failed one and a background one keep their own rows", () => {
  const s = new Session();
  s.call("Bash: a");
  s.call("Bash: running", { status: "in_progress" });
  s.call("Bash: b");
  s.call("Bash: waiting", { status: "pending" });
  s.call("Bash: c");
  s.call("Bash: failed", { status: "error" });
  s.call("Bash: d");
  s.call("Bash: sleep", { task: true });
  s.call("Bash: e");
  const one = "fold(1) Ran 1 shell command";
  assert.deepEqual(folded(s), [
    one,
    "line Bash: running",
    one,
    "line Bash: waiting",
    one,
    "line Bash: failed",
    one,
    "line Bash: sleep",
    one,
  ]);
});

test("an agent, a message card and a preview keep their own rows", () => {
  const s = new Session();
  const preview = { title: "Update(f)", summary: "", body: "", language: "diff" };
  s.call("Read: a", {}, READ);
  s.call("Agent(look)", { agent: "look" }, null);
  s.call("Read: b", {}, READ);
  s.call("Agent replied", { message: true, agent: "look" }, READ);
  s.call("Read: c", {}, READ);
  s.call("Edit: f", { preview }, READ);
  s.call("Read: d", {}, READ);
  const one = "fold(1) Read 1 file";
  assert.deepEqual(folded(s), [
    one,
    "line Agent(look)",
    one,
    "line Agent replied",
    one,
    "line Edit: f",
    one,
  ]);
});

test("a call that returned an image keeps its row, so that the thumbnail shows", () => {
  const s = new Session();
  s.call("Read: a", {}, READ);
  const shot = s.call("Read: shot.png", {}, READ);
  s.call("Read: b", {}, READ);
  assert.deepEqual(folded(s), ["fold(3) Read 3 files"], "no image yet: it folds");
  s.image(shot);
  assert.deepEqual(folded(s), [
    "fold(1) Read 1 file",
    "line Read: shot.png",
    "fold(1) Read 1 file",
  ]);
});

test("a call with no fold words keeps its row, and a fold that is no pair of words is none", () => {
  const s = new Session();
  s.call("Read: a", {}, READ);
  s.call("WebFetch: x", {}, null);
  s.call("Read: b", {}, READ);
  assert.deepEqual(folded(s), ["fold(1) Read 1 file", "line WebFetch: x", "fold(1) Read 1 file"]);
  const t = new Session();
  t.call("Bash: ls", {}, ["only one"]);
  t.call("Bash: ls", {}, ["a", "b", "c"]);
  assert.deepEqual(folded(t), ["line Bash: ls", "line Bash: ls"]);
});

test("a work's end breaks the run: two turns, two folds", () => {
  const s = new Session();
  s.call();
  s.footer();
  s.call();
  assert.deepEqual(folded(s), ["fold(1) Ran 1 shell command", "fold(1) Ran 1 shell command"]);
});

test("a call that ends leaves its row and joins the fold above it", () => {
  const s = new Session();
  s.call("Bash: a");
  const running = s.call("Bash: b", { status: "in_progress" });
  assert.deepEqual(folded(s), ["fold(1) Ran 1 shell command", "line Bash: b"]);
  s.edit(running, "Bash: b", { fold: RAN });
  assert.deepEqual(folded(s), ["fold(2) Ran 2 shell commands"]);
});

test("a fold keeps the id of its first line when a call joins it", () => {
  const s = new Session();
  s.call();
  s.call();
  const before = s.rows;
  s.call();
  const after = s.rows;
  assert.equal(before.length, 1);
  assert.equal(after.length, 1);
  assert.equal(before[0]?.id, after[0]?.id);
  assert.equal(after[0]?.id, rowId(s.firstLine));
  assert.equal(foldOf(after, 0).lines.length, 3);
});

test("an open fold stays open when an earlier call of its run finishes last, and a second click closes it", () => {
  const s = new Session();
  // Two calls started together: the first is still running, so the run starts at the second.
  const first = s.call("Bash: slow", { status: "in_progress" });
  s.call("Bash: fast");
  s.call("Bash: next");
  let opened = toggleFold(foldOf(s.rows, 1), new Set());
  assert.ok(isFoldOpen(foldOf(s.rows, 1), opened));
  s.edit(first, "Bash: slow", { fold: RAN });
  assert.deepEqual(folded(s), ["fold(3) Ran 3 shell commands"]);
  assert.ok(isFoldOpen(foldOf(s.rows, 0), opened), "the run's first line is another one now");
  opened = toggleFold(foldOf(s.rows, 0), opened);
  assert.ok(!isFoldOpen(foldOf(s.rows, 0), opened));
  assert.deepEqual([...opened], []);
});

test("an open fold stays open when a call in the middle finishes and joins two runs", () => {
  const s = new Session();
  s.call("Bash: a");
  const middle = s.call("Bash: b", { status: "in_progress" });
  s.call("Bash: c");
  assert.deepEqual(folded(s), [
    "fold(1) Ran 1 shell command",
    "line Bash: b",
    "fold(1) Ran 1 shell command",
  ]);
  const opened = toggleFold(foldOf(s.rows, 0), new Set());
  s.edit(middle, "Bash: b", { fold: RAN });
  assert.deepEqual(folded(s), ["fold(3) Ran 3 shell commands"]);
  assert.ok(isFoldOpen(foldOf(s.rows, 0), opened));
});

test("a fold the owner did not open stays closed, two folds are independent and a toggle writes a new set", () => {
  const s = new Session();
  s.call("Bash: a");
  s.text("Then.");
  s.call("Bash: b");
  const rows = s.rows;
  const before: ReadonlySet<string> = new Set(["other"]);
  const opened = toggleFold(foldOf(rows, 0), before);
  assert.ok(isFoldOpen(foldOf(rows, 0), opened));
  assert.ok(!isFoldOpen(foldOf(rows, 2), opened));
  assert.deepEqual([...before], ["other"], "the set given is not written");
  assert.deepEqual([...toggleFold(foldOf(rows, 0), opened)], ["other"]);
});

test("a call's row and a fold stand a call's gap from what is above and below", () => {
  const s = new Session();
  s.text("Reading.");
  s.call("a", {}, READ);
  s.text("Then listing.");
  s.call("Bash: running", { status: "in_progress" });
  s.text("Done.");
  assert.deepEqual(folded(s), [
    "message",
    "fold(1) Read 1 file",
    "message",
    "line Bash: running",
    "message",
  ]);
  assert.deepEqual(gaps(s.rows), ["message", "call", "call", "call", "call"]);
});

test("a call that opens the reply's head keeps a message's gap above and a call's below", () => {
  const s = new Session();
  s.call("a", {}, READ);
  s.text("After.");
  assert.ok(s.rows[0]?.showsHead);
  assert.deepEqual(gaps(s.rows), ["message", "call"]);
});

test("a headless row under a call stands a call's gap too, and under no call a card's", () => {
  const s = new Session();
  s.call("a", {}, READ);
  s.text("The daemon's own line.");
  s.call("Bash: running", { status: "in_progress" });
  s.text("Another.");
  const system = buildRows(s.thread, all, all);
  assert.deepEqual(shape(system), [
    "fold(1) Read 1 file",
    "message",
    "line Bash: running",
    "message",
  ]);
  assert.deepEqual(
    system.map((row) => row.showsHead),
    [true, false, false, false],
  );
  assert.deepEqual(gaps(system), ["message", "call", "call", "call"]);
  assert.equal(s.rows[1]?.gap, "call");
  const t = new Session();
  t.text("One.");
  assert.deepEqual(gaps(buildRows(t.thread, all, all)), ["card"]);
});

test("two texts with no call between keep the group's gap", () => {
  const s = new Session();
  s.text("One.");
  s.text("Two.");
  assert.deepEqual(gaps(s.rows), ["message", "group"]);
});

test("a text under a preview's body stands a call's gap from it", () => {
  const s = new Session();
  s.line("Edit", { preview: { title: "t", summary: "", body: "+a", language: "diff" } });
  s.text("After.");
  assert.deepEqual(shape(s.rows), ["line Edit", "body", "message"]);
  assert.equal(s.rows[2]?.gap, "call");
});
