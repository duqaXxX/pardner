/**
 * The stretch rule (#608): every finished line with fold words between two texts of the bot is one summary line, with the failed count,
 * and an open one gives each of its lines a row of its own.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  answered,
  buildRows,
  failedCount,
  hookFailedCount,
  isFoldOpen,
  isStepOpen,
  type ThreadRow,
  toggleFold,
  toggleStep,
} from "../../../app/pages/shared/rows/thread-rows.ts";
import {
  BOT,
  CALLED,
  FINISHED,
  keyOf,
  RAN,
  READ,
  RECEIVED,
  RESUMED,
  Session,
  STARTED,
  shape,
  WAITING,
  WROTE,
} from "./session.ts";

const folded = (s: Session) => shape(s.rows);
const never = () => false;

/** The rows with every fold and every step the thread draws open. */
function opened(s: Session, isOpen: (key: string) => boolean = () => true): readonly ThreadRow[] {
  let open: ReadonlySet<string> = new Set();
  for (const { content } of buildRows(s.thread, never, isOpen))
    if (content.is === "fold") open = toggleFold(content.fold, open);
  for (const item of s.thread.items) if (item.item === "line") open = toggleStep(item, open);
  return buildRows(s.thread, never, isOpen, false, open);
}

test("the daemon's notices fold with the calls into one line between two texts", () => {
  const s = new Session();
  s.text("Looking.");
  s.call();
  s.step('Agent "x" finished · 1m', "agent", FINISHED);
  s.step("Message from alpha", "message", RECEIVED, { message: true, output: "**done**" });
  s.step("From another session", "message", RECEIVED, { message: true, output: "hi" });
  s.step("Resuming agent abc1234", "agent", RESUMED);
  s.call();
  s.text("All done.");
  assert.deepEqual(folded(s), [
    "message",
    "fold(6) Ran 2 shell commands, finished 1 agent, received 2 messages, resumed 1 agent",
    "message",
  ]);
});

test("a tool with no words of its own folds under the generic ones, and a line with none still keeps its row", () => {
  const s = new Session();
  s.call("Read: a", {}, READ);
  s.call("WebFetch: x", { fold: CALLED }, null);
  s.call("Read: b", {}, READ);
  assert.deepEqual(folded(s), ["fold(3) Read 2 files, called 1 tool"]);
  s.call("Hook: x", {}, null);
  s.call("Read: c", {}, READ);
  assert.deepEqual(folded(s), [
    "fold(3) Read 2 files, called 1 tool",
    "line Hook: x",
    "fold(1) Read 1 file",
  ]);
});

test("a task, an agent's launch, a card of words and a preview fold too", () => {
  const s = new Session();
  const preview = { title: "Update(f)", summary: "", body: "+a", language: "diff" };
  s.call("Bash: sleep", { task: true });
  s.line("alpha(look)", { agent: "look", agentType: "alpha", fold: STARTED });
  s.line("Message from alpha", { agent: "look", message: true, task: true, fold: RECEIVED });
  s.line("Edit: f", { preview, fold: WROTE });
  assert.deepEqual(folded(s), [
    "fold(4) Ran 1 shell command, started 1 agent, received 1 message, wrote 1 file",
  ]);
});

test("a card and its agent's end are one summary line", () => {
  const s = new Session();
  s.line("Message from alpha", {
    agent: "look",
    agentType: "alpha",
    message: true,
    task: true,
    fold: RECEIVED,
    output: "found it",
  });
  s.step('Agent "look" finished', "agent", FINISHED);
  assert.deepEqual(folded(s), ["fold(2) Received 1 message, finished 1 agent"]);
});

test("a running step, one that waits, an interrupted one and a request end the stretch, a failed hook does not", () => {
  const s = new Session();
  s.call("Bash: a");
  s.call("Bash: running", { status: "in_progress" });
  s.call("Bash: b");
  s.call("Bash: waiting", { status: "pending" });
  s.call("Bash: c");
  s.call("Bash: hooked", {
    hookFailures: [{ title: "t", line: "l", text: "x", count: 1 }],
  });
  s.call("Bash: d");
  s.put(
    "request",
    BOT,
    { at: 0, title: "Allow?", request: { type: "permission" } },
    { re: s.turn, inThread: true },
  );
  s.call("Bash: e");
  const one = "fold(1) Ran 1 shell command";
  assert.deepEqual(folded(s), [
    one,
    "line Bash: running",
    one,
    "line Bash: waiting",
    "fold(3) Ran 3 shell commands",
    "message",
    one,
  ]);
});

test("a launcher's failure is counted once, on its end step", () => {
  const s = new Session();
  s.line("alpha(look)", {
    agent: "look",
    agentType: "alpha",
    status: "error",
    task: true,
    fold: STARTED,
  });
  s.step('Agent "look" failed', "agent", FINISHED, { status: "error", output: "boom" });
  assert.deepEqual(folded(s), ["fold(2) Started 1 agent, finished 1 agent \u00b7 1 failed"]);
});

test("a launcher that failed with no end step in its stretch counts none", () => {
  const s = new Session();
  s.line("alpha(look)", { agent: "look", status: "error", task: true, fold: STARTED });
  s.call();
  assert.deepEqual(folded(s), ["fold(2) Started 1 agent, ran 1 shell command"]);
});

test("a failed call counts in its group and in the failed count", () => {
  const s = new Session();
  s.call("Bash: a", { status: "error", output: "Exit code 1" });
  s.call("Bash: b", { status: "error", output: "Exit code 2" });
  s.call("Bash: c");
  assert.deepEqual(folded(s), ["fold(3) Ran 3 shell commands \u00b7 2 failed"]);
});

test("a call the owner denied and one the owner or a restart stopped are not failures", () => {
  const s = new Session();
  s.call("Bash: a", { status: "error", output: "The owner denied this.", denied: true });
  s.call("Bash: b", { status: "error", output: "Stopped" });
  s.call("Bash: c", { status: "error", output: "Stopped: the bot restarted" });
  assert.deepEqual(folded(s), ["fold(3) Ran 3 shell commands"]);
  s.call("Bash: d", { status: "error", output: "The owner denied this.", denied: "yes" });
  assert.deepEqual(folded(s), ["fold(4) Ran 4 shell commands \u00b7 1 failed"]);
});

test("waiting on background work and finishing are two steps of their own words", () => {
  const s = new Session();
  s.step('Agent "x" is waiting on its own background work', "agent", WAITING);
  s.step('Agent "x" finished', "agent", FINISHED);
  assert.deepEqual(folded(s), ["fold(2) 1 agent waiting on background work, finished 1 agent"]);
});

test("a text, a step, a text and the closing answer of the texts alone keep their order", () => {
  const s = new Session();
  s.put("piece", BOT, { at: 0, markdown: "Looking." }, { re: s.turn, inThread: true });
  s.step('Agent "x" finished', "agent", FINISHED);
  s.put("piece", BOT, { at: 1, markdown: "\n\nDone." }, { re: s.turn, inThread: true });
  s.put("closing", BOT, { texts: ["Looking.", "\n\nDone."] }, { re: s.turn, inThread: true });
  assert.deepEqual(folded(s), ["segment", "fold(1) Finished 1 agent", "segment"]);
  assert.deepEqual(
    s.rows.flatMap(({ content }) => (content.is === "segment" ? [content.answer.markdown] : [])),
    ["Looking.", "\n\nDone."],
  );
});

test("a report turn's end written after the answer was sent is a step under it", () => {
  const s = new Session();
  s.answer("Launched.");
  s.step('Agent "x" finished', "agent", FINISHED);
  s.step("Message from alpha", "message", RECEIVED, { message: true, output: "ok" });
  assert.deepEqual(folded(s), ["segment", "fold(2) Finished 1 agent, received 1 message"]);
});

test("an open fold gives each of its lines a row of its own, with its preview's body", () => {
  const s = new Session();
  s.call("Bash: a");
  const at = s.position;
  s.line("Edit: f", {
    preview: { title: "Update(f)", summary: "", body: "+a", language: "diff" },
    fold: WROTE,
  });
  s.call("Bash: b");
  s.text("Done.");
  const rows = opened(s);
  assert.deepEqual(shape(rows), [
    "fold(3) Ran 2 shell commands, wrote 1 file",
    "line Bash: a",
    "line Edit: f",
    "body",
    "line Bash: b",
    "message",
  ]);
  assert.deepEqual(
    rows.map((row) => row.id),
    [`f${at - 1}`, `l${at - 1}`, `l${at}`, `l${at}.0`, `l${at + 1}`, `m${at + 2}`],
  );
  assert.equal(new Set(rows.map((row) => row.id)).size, rows.length);
  assert.deepEqual(
    rows.map((row) => row.gap),
    ["message", "step", "step", "step", "step", "call"],
  );
  const steps = rows.slice(1, 5);
  assert.ok(steps.every((row) => row.head === undefined && !row.showsHead && !row.joins));
  assert.ok(
    steps.every((row) => row.time === undefined),
    "a step opens no day of its own",
  );
  assert.ok(
    steps.every(
      (row) => (row.content.is === "line" || row.content.is === "body") && row.content.step,
    ),
  );
});

test("a closed fold draws its summary alone, whose id is not a line's", () => {
  const s = new Session();
  s.call();
  s.call();
  assert.equal(s.rows.length, 1);
  assert.equal(s.rows[0]?.id, `f${s.firstLine.position}`);
});

test("two folds open and close apart", () => {
  const s = new Session();
  s.call("Bash: a");
  s.text("Then.");
  s.call("Bash: b");
  const [first] = s.rows.flatMap(({ content }) => (content.is === "fold" ? [content.fold] : []));
  assert.ok(first);
  const open = toggleFold(first, new Set());
  assert.deepEqual(shape(buildRows(s.thread, never, never, false, open)), [
    "fold(1) Ran 1 shell command",
    "line Bash: a",
    "message",
    "fold(1) Ran 1 shell command",
  ]);
});

test("a preview is closed until its step is opened, in a fold and out of one", () => {
  const preview = { title: "Write(f)", summary: "", body: "1 a", language: "" };
  const bodies = (rows: readonly ThreadRow[]) =>
    rows.filter((row) => row.content.is === "body").length;
  const s = new Session();
  s.line("Write: f", { preview, fold: WROTE });
  s.line("Write: g", { preview, status: "in_progress" });
  assert.equal(bodies(s.rows), 0, "a row out of a fold is closed too");
  const fold = opened(s);
  assert.equal(bodies(fold), 2);
  const [folded, running] = s.thread.items.filter((item) => item.item === "line");
  assert.ok(folded && running);
  const rows = buildRows(s.thread, never, never, false, toggleStep(running, new Set()));
  assert.deepEqual(shape(rows), ["fold(1) Wrote 1 file", "line Write: g", "body"]);
  assert.ok(isStepOpen(running, toggleStep(running, new Set())));
  assert.deepEqual([...toggleStep(running, toggleStep(running, new Set()))], []);
});

test("a step the owner opened keeps its fold open when it ends and joins one", () => {
  const s = new Session();
  const ref = s.call("Bash: sleep", { status: "in_progress" });
  const running = s.firstLine;
  const open = toggleStep(running, new Set());
  s.edit(ref, "Bash: sleep", { fold: RAN });
  const rows = buildRows(s.thread, never, never, false, open);
  assert.deepEqual(shape(rows), ["fold(1) Ran 1 shell command", "line Bash: sleep"]);
  const [fold] = rows.flatMap(({ content }) => (content.is === "fold" ? [content.fold] : []));
  assert.ok(fold && isFoldOpen(fold, open));
  // Closing the fold closes its steps too, or it would stay open.
  const closed = toggleFold(fold, open);
  assert.deepEqual([...closed], []);
  assert.deepEqual(shape(buildRows(s.thread, never, never, false, closed)), [
    "fold(1) Ran 1 shell command",
  ]);
});

test("closing a step opened while it ran, once it is folded, leaves its fold open", () => {
  const s = new Session();
  const ref = s.call("Bash: sleep", { status: "in_progress" });
  const open = toggleStep(s.firstLine, new Set());
  assert.deepEqual([...toggleStep(s.firstLine, open)], [], "closed while it runs, nothing stays");
  s.edit(ref, "Bash: sleep", { fold: RAN });
  const [fold] = s.rows.flatMap(({ content }) => (content.is === "fold" ? [content.fold] : []));
  assert.ok(fold);
  const rows = buildRows(s.thread, never, never, false, open);
  const [step] = rows.filter((row) => row.content.is === "line");
  assert.ok(step?.content.is === "line" && step.content.step);
  const closed = toggleStep(s.firstLine, open, step.content.step);
  assert.equal(isStepOpen(s.firstLine, closed), false);
  assert.ok(isFoldOpen(fold, closed), "the list does not vanish with the step");
  assert.deepEqual([...toggleFold(fold, closed)], [], "the fold still closes");
});

test("a step closed inside an open fold leaves the fold open", () => {
  const s = new Session();
  s.call("Bash: a");
  const [fold] = s.rows.flatMap(({ content }) => (content.is === "fold" ? [content.fold] : []));
  assert.ok(fold);
  let open = toggleFold(fold, new Set());
  open = toggleStep(s.firstLine, toggleStep(s.firstLine, open));
  assert.ok(isFoldOpen(fold, open));
});

test("a step's preview is closed at its first row while it is long for a step", () => {
  const s = new Session();
  const body = Array.from({ length: 11 }, (_, i) => `${i + 1} line`).join("\n");
  s.line("Write: f", {
    preview: { title: "Write(f)", summary: "", body, language: "" },
    fold: WROTE,
  });
  const lines = Array.from({ length: 450 }, (_, i) => `+${i}`).join("\n");
  s.line("Edit: f", {
    preview: { title: "Update(f)", summary: "", body: lines, language: "diff" },
    fold: WROTE,
  });
  const bodies = (rows: readonly ThreadRow[]) =>
    rows.filter((row) => row.content.is === "body").length;
  assert.equal(bodies(opened(s, never)), 2, "one row for each closed preview");
  assert.equal(bodies(opened(s)), 1 + 3, "all of them once the block is open");
});

test("an open fold that opens the bot's reply carries its turn's length on the summary row", () => {
  const s = new Session();
  s.call();
  s.text("Done.");
  s.turnEnd("7s");
  const rows = opened(s);
  assert.equal(rows[0]?.content.is, "fold");
  assert.equal(rows[0]?.duration, "7s");
  assert.ok(rows[0]?.showsHead);
});

test("a typed word's answer draws its open folds' lines too", () => {
  const s = new Session();
  const word = s.word();
  s.put(
    "line",
    BOT,
    { at: 0, title: "Bash: ls", status: "complete", fold: RAN },
    { re: s.wordTurn, thread: word },
  );
  const thread = s.channel.threads.get(keyOf(word));
  assert.ok(thread);
  const closed = answered(thread, keyOf(word), never);
  const [fold] = closed.rows.flatMap(({ content }) =>
    content.is === "fold" ? [content.fold] : [],
  );
  assert.ok(fold);
  const open = answered(thread, keyOf(word), never, toggleFold(fold, new Set()));
  assert.deepEqual(
    open.rows.filter((row) => row.content.is !== "message").map((row) => row.content.is),
    ["fold", "line"],
  );
});

test("a stretch counts the hooks that failed under its steps, with those the bot left out", () => {
  const s = new Session();
  s.call("Bash: a", {
    hookFailures: [
      { title: "t", line: "l", text: "x", count: 2 },
      { title: "more", line: "", text: "", count: 3 },
    ],
  });
  s.call("Bash: b", { hookFailures: [{ title: "t", line: "l", text: "x", count: 1 }] });
  s.call("Bash: c");
  const [row] = buildRows(s.thread, never, never);
  assert.ok(row?.content.is === "fold");
  assert.equal(hookFailedCount(row.content.fold), 6);
  assert.equal(failedCount(row.content.fold), 0, "a failed hook is no failed step");
});

test("a list with no end steps counts a failed agent's launch itself", () => {
  const s = new Session();
  s.call("Agent(look)", { status: "error", agent: "look", agentType: "Explore", output: "boom" });
  s.call("Bash: a", { status: "error", output: "Exit code 1" });
  const [row] = buildRows(s.thread, never, never);
  assert.ok(row?.content.is === "fold");
  assert.equal(failedCount(row.content.fold), 1, "a thread's end step counts the agent");
  assert.equal(failedCount(row.content.fold, true), 2);
});
