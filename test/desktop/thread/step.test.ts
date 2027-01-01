/**
 * The step the desktop's status row names while a session runs (#618, decision 15): which line it takes, its words and the time it
 * counts from, and, with no step, the time the running turn began. Synthetic content.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { runningTurnStart } from "../../../app/pages/requests/board/rows.ts";
import { setOwn } from "../../../app/pages/shared/reading/reading.ts";
import { currentStep } from "../../../app/pages/thread/step.ts";
import { Talk } from "../conversation/data.ts";
import { hexOf } from "../reading/fixtures.ts";
import { ALICE, BOT } from "../rows/session.ts";

const running = { status: "in_progress" };
/** The words of the step of a talk that runs the line `title` with `fields`. */
function words(title: string, fields: object = {}) {
  const talk = new Talk();
  talk.line(title, { ...running, ...fields });
  return currentStep(talk.thread)?.words;
}

test("a read and a write are named by their kind and the file's name, not by the tool's head", () => {
  assert.equal(
    words("Read: /w/src/reply/message.ts", { kind: "read", path: "/w/src/reply/message.ts" }),
    "Reading message.ts",
  );
  assert.equal(
    words("NotebookEdit: /w/notes.ipynb", { kind: "write", path: "/w/notes.ipynb" }),
    "Writing notes.ipynb",
  );
  assert.equal(
    words("Read: /w/a dir/résumé v2.md", { kind: "read", path: "/w/a dir/résumé v2.md" }),
    "Reading résumé v2.md",
  );
});

test("a code point that reorders or hides a file's name is written as its number", () => {
  assert.equal(
    words("Read: /w/a\u202Eexe", { kind: "read", path: "/w/a\u202Eexe" }),
    "Reading a[U+202E]exe",
  );
});

test("any other step is worded as the thread's own head: a described command by its description", () => {
  assert.equal(
    words("Run the delivery tests", { kind: "shell", details: "$ npm test" }),
    "Run the delivery tests",
  );
  assert.equal(words("Grep: parse\\(", {}), "Grep(parse\\()");
  assert.equal(words("Bash: make\nmake test", { kind: "shell" }), "Bash(make ↵ make test)");
  // A read with no file to name keeps its head.
  assert.equal(words("Read", { kind: "read" }), "Read");
});

test("the newest running call is the step: no task, no call that waits, none that ended", () => {
  const talk = new Talk();
  talk.line("Read: /w/a.ts", { ...running, kind: "read", path: "/w/a.ts" });
  talk.line("Read: /w/b.ts", { ...running, kind: "read", path: "/w/b.ts" });
  talk.line("Agent", { ...running, task: true, agent: "look at the tests" });
  talk.line("Bash: rm", { status: "pending" });
  talk.line("Bash: ls", { status: "complete" });
  assert.equal(currentStep(talk.thread)?.words, "Reading b.ts");
});

test("with no call of its own running there is no step: a task alone is the list's", () => {
  const talk = new Talk();
  talk.line("Agent", { ...running, task: true, agent: "one" });
  assert.equal(currentStep(talk.thread), undefined);
});

test("a step counts from the start the bot wrote, else from its message", () => {
  const timed = new Talk();
  timed.line("Bash: make", { ...running, startedAt: 1_000 });
  assert.equal(currentStep(timed.thread)?.since, 1_000);
  const untimed = new Talk();
  untimed.line("Read: /w/a.ts", { ...running, kind: "read", path: "/w/a.ts" });
  assert.equal(currentStep(untimed.thread)?.since, untimed.firstLine.time);
});

test("only a line of the thread's own bot names the step", () => {
  const talk = new Talk();
  talk.line("Read: /w/mine.ts", { ...running, kind: "read", path: "/w/mine.ts" });
  const other = BOT + 1;
  const theirs = talk.put("started", other, {}, { re: talk.prompt, inThread: true });
  talk.put(
    "line",
    other,
    { at: 0, title: "Read: /w/theirs.ts", ...running, fold: [] },
    { re: theirs, inThread: true },
  );
  assert.equal(currentStep(talk.thread)?.words, "Reading mine.ts");
});

/** The bot's newest state of the channel, which names `path` as the file the talk's thread writes since `at`. */
function writes(talk: Talk, path: string, at: number, aside = false): void {
  talk.state = setOwn(talk.state, new Set([hexOf(ALICE, 32)]), new Set([hexOf(BOT, 32)]));
  talk.channelState({ path, at }, aside);
}

/** When the talk's turn began. */
const turnOf = (talk: Talk) => runningTurnStart(talk.thread) as number;

test("the file the bot's state says the thread writes is the step, from the state's time, unless a running line is newer", () => {
  const talk = new Talk();
  const start = turnOf(talk);
  talk.line("Bash: make", { ...running, startedAt: start + 1_000 });
  writes(talk, "/w/a dir/résumé v2.md", start + 5_000);
  assert.deepEqual(currentStep(talk.thread), {
    words: "Writing résumé v2.md",
    since: start + 5_000,
  });
  talk.line("Read: /w/b.ts", {
    ...running,
    kind: "read",
    path: "/w/b.ts",
    startedAt: start + 9_000,
  });
  assert.equal(currentStep(talk.thread)?.words, "Reading b.ts");
});

test("a step from before the turn that runs is left over, and one of a turn with no prompt shows", () => {
  const talk = new Talk();
  const start = turnOf(talk);
  writes(talk, "/w/a.ts", start - 1);
  assert.equal(currentStep(talk.thread), undefined);
  writes(talk, "/w/a.ts", start);
  assert.equal(currentStep(talk.thread)?.words, "Writing a.ts");
  const own = new Talk();
  own.answer();
  assert.equal(runningTurnStart(own.thread), undefined);
  writes(own, "/w/a.ts", 1);
  assert.deepEqual(currentStep(own.thread), { words: "Writing a.ts", since: 1 });
});

// A turn the agent started itself has no prompt of its own, and a prompt sent meanwhile is dated after its steps.
test("a prompt sent while the bot works aside does not make its step left over", () => {
  const talk = new Talk();
  const start = turnOf(talk);
  talk.answer();
  writes(talk, "/w/a.ts", start + 1_000, true);
  talk.put(
    "started",
    BOT,
    {},
    { re: talk.typed("and then"), inThread: true, time: start + 60_000 },
  );
  assert.equal(runningTurnStart(talk.thread), start + 60_000);
  assert.deepEqual(currentStep(talk.thread), { words: "Writing a.ts", since: start + 1_000 });
});

test("the turn's start is the running prompt's: a prompt that waits behind it does not restart it, and a task alone has none", () => {
  const talk = new Talk();
  const start = (prompt: ReturnType<Talk["typed"]>, time: number) =>
    talk.put("started", BOT, {}, { re: prompt, inThread: true, time });
  const first = runningTurnStart(talk.thread);
  assert.notEqual(first, undefined);
  start(talk.typed("and then"), (first as number) + 60_000);
  assert.equal(runningTurnStart(talk.thread), first);
  const task = new Talk();
  task.line("Agent", { ...running, task: true, agent: "one" });
  task.answer();
  assert.equal(runningTurnStart(task.thread), undefined);
});

test("a scheduled run's line older than the start of a prompt that was cut does not count again", () => {
  const talk = new Talk();
  talk.answer();
  talk.run();
  const cut = talk.typed("and then");
  const turn = talk.put("started", BOT, {}, { re: cut, inThread: true });
  talk.put("ended", BOT, { ended: "stopped" }, { re: turn, inThread: true });
  assert.equal(runningTurnStart(talk.thread), undefined);
});

test("with no prompt running, a scheduled run's line newer than every prompt's start is the turn's start", () => {
  const talk = new Talk();
  talk.answer();
  talk.run();
  const run = talk.thread.items.findLast((item) => item.item === "message");
  assert.ok(run?.item === "message");
  talk.line("Bash: make", running);
  assert.equal(runningTurnStart(talk.thread), run.time);
  // A prompt the bot started and answered after the run: the run is over.
  const again = talk.typed("and then");
  const turn = talk.put("started", BOT, {}, { re: again, inThread: true });
  talk.put("closing", BOT, { texts: ["Done."] }, { re: turn, inThread: true });
  assert.equal(runningTurnStart(talk.thread), undefined);
});
