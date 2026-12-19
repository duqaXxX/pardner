/**
 * A hook of the owner's that failed, in the reply: a row under the line that shows its call (a
 * call inside an agent shows on the agent's head), held undrawn with a line the sink holds, and a
 * card of the reply when no line shows the call. The plain agent's vocabulary names the tools
 * (`run`, `ask`, `delegate`), and the events are the seam's.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { SessionEvent } from "../../../src/agent/seam.ts";
import type { TaskUpdate } from "../../../src/chat/seam.ts";
import { Previews } from "../../../src/core/reply/previews.ts";
import { type Sink, TurnRenderer } from "../../../src/core/reply/renderer.ts";
import { MEMORY_NAMES } from "../../support/names.ts";
import { PLAIN_TOOLS } from "../../support/plain-agent.ts";

/** A renderer whose sink keeps every line it is given, by id, and in order. */
function rig() {
  const written: TaskUpdate[] = [];
  const sink: Sink = {
    text: async () => undefined,
    task: async (update) => {
      written.push(update);
    },
    finish: async (closing) => {
      for (const update of closing) written.push(update);
    },
    closeOut: async () => true,
    waitLanded: async () => true,
    settle: async () => true,
  };
  const renderer = new TurnRenderer(sink, MEMORY_NAMES, new Previews(PLAIN_TOOLS));
  const last = (id: string) => written.findLast((update) => update.id === id);
  return { renderer, written, last };
}

type Failed = Extract<SessionEvent, { type: "hook_failed" }>;
const failed = (callId: string | null, over: Partial<Failed> = {}): SessionEvent => ({
  type: "hook_failed",
  hook: "PreToolUse:Bash",
  callId,
  line: "TypeError: boom",
  text: "Traceback (most recent call last):\nTypeError: boom",
  ...over,
});
const started = (callId: string, parentCallId: string | null = null, toolName = "run") =>
  ({ type: "call_started", callId, toolName, input: { command: "ls" }, parentCallId }) as const;
const ended = (callId: string, parentCallId: string | null = null): SessionEvent => ({
  type: "call_ended",
  callId,
  isError: false,
  output: "ok",
  images: [],
  fileChange: null,
  model: null,
  parentCallId,
});
const agentStarted = (callId: string, taskId = "t1"): SessionEvent => ({
  type: "task_started",
  taskId,
  kind: "subagent",
  taskType: "agent",
  description: "Fix the fold",
  callId,
  agentType: "implementer",
  effort: null,
  background: true,
  parentTaskId: null,
});

const ROW = {
  title: "PreToolUse:Bash hook failed",
  line: "TypeError: boom",
  text: "Traceback (most recent call last):\nTypeError: boom",
  count: 1,
};

test("a failure on a call is a row under its line, with the hook's words and its last line", async () => {
  const { renderer, last } = rig();
  await renderer.feed(started("c1"));
  await renderer.feed(failed("c1"));
  assert.deepEqual(last("c1")?.hookFailures, [ROW]);
  // The row stays when the call ends and the turn closes.
  await renderer.feed(ended("c1"));
  await renderer.close();
  assert.deepEqual(last("c1")?.hookFailures, [ROW]);
  assert.equal(last("c1")?.status, "complete");
});

test("two calls open at once: a failure lands on the call it names, whichever started last", async () => {
  const { renderer, last } = rig();
  await renderer.feed(started("c1"));
  await renderer.feed(started("c2"));
  await renderer.feed(failed("c1"));
  assert.deepEqual(last("c1")?.hookFailures, [ROW]);
  assert.equal(last("c2")?.hookFailures, undefined);
});

test("the last line is cut at 300 characters and the text at the message limit", async () => {
  const { renderer, last } = rig();
  await renderer.feed(started("c1"));
  await renderer.feed(failed("c1", { line: "l".repeat(400), text: "t".repeat(2000) }));
  const [row] = last("c1")?.hookFailures ?? [];
  assert.equal(Array.from(row?.line ?? "").length, 300);
  assert.ok(row?.line.endsWith("…"));
  assert.equal(Array.from(row?.text ?? "").length, 1500);
});

test("a hook's text over the message limit keeps its end, where a traceback says its error", async () => {
  const { renderer, last } = rig();
  await renderer.feed(started("c1"));
  const text = `${"frame\n".repeat(400)}TypeError: boom`;
  await renderer.feed(failed("c1", { text }));
  const [row] = last("c1")?.hookFailures ?? [];
  assert.equal(Array.from(row?.text ?? "").length, 1500);
  assert.ok(row?.text.startsWith("…"));
  assert.ok(row?.text.endsWith("\nTypeError: boom"));
  assert.equal(row?.text.slice(1), text.slice(-1499));
  // A text that fits is whole.
  await renderer.feed(failed("c1", { text: "short" }));
  assert.equal(last("c1")?.hookFailures?.[1]?.text, "short");
});

test("the same failure again raises a count; another hook is another row", async () => {
  const { renderer, last } = rig();
  await renderer.feed(started("c1"));
  await renderer.feed(failed("c1"));
  await renderer.feed(failed("c1"));
  await renderer.feed(failed("c1", { hook: "PostToolUse:Bash" }));
  await renderer.feed(failed("c1", { text: "another text" }));
  assert.deepEqual(
    last("c1")?.hookFailures?.map((row) => [row.title, row.text.slice(0, 7), row.count]),
    [
      ["PreToolUse:Bash hook failed", "Traceba", 2],
      ["PostToolUse:Bash hook failed", "Traceba", 1],
      ["PreToolUse:Bash hook failed", "another", 1],
    ],
  );
});

test("a line keeps five distinct failures, then counts the rest in a last row", async () => {
  const { renderer, last } = rig();
  await renderer.feed(started("c1"));
  for (let i = 1; i <= 7; i += 1) await renderer.feed(failed("c1", { text: `text ${i}` }));
  const rows = last("c1")?.hookFailures ?? [];
  assert.equal(rows.length, 6);
  assert.deepEqual(
    rows.slice(0, 5).map((row) => row.text),
    ["text 1", "text 2", "text 3", "text 4", "text 5"],
  );
  assert.deepEqual(rows[5], { title: "+2 more hook failures", line: "", text: "", count: 2 });
  // A kept failure still counts when it comes again.
  await renderer.feed(failed("c1", { text: "text 1" }));
  assert.equal(last("c1")?.hookFailures?.[0]?.count, 2);
});

test("a failure on a call inside an agent is a row under the agent's head", async () => {
  const { renderer, last } = rig();
  await renderer.feed(started("a1", null, "delegate"));
  await renderer.feed(agentStarted("a1"));
  await renderer.feed(started("c1", "a1"));
  await renderer.feed(failed("c1"));
  await renderer.feed(failed("c1"));
  await renderer.feed(ended("c1", "a1"));
  assert.deepEqual(last("a1")?.hookFailures, [{ ...ROW, count: 2 }]);
  assert.equal(last("a1")?.agentType, "implementer");
  // The call has no line of its own, and no card is made for it.
  assert.equal(last("c1"), undefined);
  assert.equal(last("hook-0"), undefined);
});

test("a failure on a line the sink holds is kept undrawn, and drawn with the line", async () => {
  const { renderer, written, last } = rig();
  await renderer.feed(started("a1", null, "delegate"));
  await renderer.feed(failed("a1"));
  assert.deepEqual(written, [], "the launch call is held until its task says how it runs");
  await renderer.feed(agentStarted("a1"));
  assert.deepEqual(last("a1")?.hookFailures, [ROW]);
  assert.equal(written.length, 1);
});

test("a failure on an agent's launch call that ends with no task is drawn with the call", async () => {
  const { renderer, last } = rig();
  await renderer.feed(started("a1", null, "delegate"));
  await renderer.feed(failed("a1"));
  await renderer.feed(ended("a1"));
  assert.deepEqual(last("a1")?.hookFailures, [ROW]);
});

test("a failure naming no call, or one this reply does not hold, is a card of the reply", async () => {
  const { renderer, last } = rig();
  await renderer.feed(failed(null, { hook: "SessionStart:startup" }));
  await renderer.feed(failed("toolu_gone"));
  const [first, second] = [last("hook-0"), last("hook-1")];
  assert.deepEqual(
    [first?.title, first?.status, first?.message, first?.task, first?.agent],
    ["SessionStart:startup hook failed", "error", true, true, null],
  );
  assert.equal(first?.output, "```\nTraceback (most recent call last):\nTypeError: boom\n```");
  assert.equal(second?.title, "PreToolUse:Bash hook failed");
});

test("a card's fence is longer than any backticks in the failure's text", async () => {
  const { renderer, last } = rig();
  await renderer.feed(failed(null, { text: "a ```` b\n`c`" }));
  assert.equal(last("hook-0")?.output, "`````\na ```` b\n`c`\n`````");
});

test("the same failure again is one card with a count; past five distinct, a card counts the rest", async () => {
  const { renderer, last } = rig();
  await renderer.feed(failed(null));
  await renderer.feed(failed(null));
  assert.equal(last("hook-0")?.title, "PreToolUse:Bash hook failed ×2");
  for (let i = 2; i <= 7; i += 1) await renderer.feed(failed(null, { text: `text ${i}` }));
  assert.equal(last("hook-4")?.title, "PreToolUse:Bash hook failed");
  assert.equal(last("hook-5")?.title, "+2 more hook failures");
  assert.equal(last("hook-5")?.output, null);
});

test("a call that ends as a record gives its failures as cards, and its record carries none", async () => {
  const { renderer, last } = rig();
  await renderer.feed(started("q1", null, "ask"));
  await renderer.feed(failed("q1"));
  renderer.answered("q1", [{ text: "Which?" }], { "Which?": "this" });
  await renderer.feed(ended("q1"));
  assert.equal(last("q1")?.preview?.record, true);
  assert.equal(last("q1")?.hookFailures, undefined);
  assert.equal(last("hook-0")?.title, "PreToolUse:Bash hook failed");
  // A failure that comes after the record is a card too.
  await renderer.feed(failed("q1"));
  assert.equal(last("hook-0")?.title, "PreToolUse:Bash hook failed ×2");
});

test("a call that ends as a record carries the count of its overflow row into the cards", async () => {
  const { renderer, last } = rig();
  await renderer.feed(started("q1", null, "ask"));
  for (let i = 1; i <= 7; i += 1) await renderer.feed(failed("q1", { text: `text ${i}` }));
  renderer.answered("q1", [{ text: "Which?" }], { "Which?": "this" });
  await renderer.feed(ended("q1"));
  assert.equal(last("hook-4")?.title, "PreToolUse:Bash hook failed");
  assert.equal(last("hook-5")?.title, "+2 more hook failures");
  assert.equal(last("hook-5")?.output, null);
  assert.equal(last("hook-6"), undefined);
  // Another failure after the record counts in the same card.
  await renderer.feed(failed("q1", { text: "text 8" }));
  assert.equal(last("hook-5")?.title, "+3 more hook failures");
});

test("an overflow row carried to cards that are not full stays last", async () => {
  const { renderer, last } = rig();
  await renderer.feed(failed(null, { text: "card 1" }));
  await renderer.feed(started("q1", null, "ask"));
  for (let i = 1; i <= 7; i += 1) await renderer.feed(failed("q1", { text: `text ${i}` }));
  renderer.answered("q1", [{ text: "Which?" }], { "Which?": "this" });
  await renderer.feed(ended("q1"));
  const titles = [0, 1, 2, 3, 4, 5].map((at) => last(`hook-${at}`)?.title);
  assert.deepEqual(
    titles,
    Array(5).fill("PreToolUse:Bash hook failed").concat("+3 more hook failures"),
  );
});
