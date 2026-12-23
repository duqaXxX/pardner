/**
 * What a call's line carries for its step to open to (step detail design D1): the input from the
 * moment the line opens, the result from the call's end, by the kind of its step. In the plain
 * agent's names; Claude Code's own are in `test/agent/claude/reply/`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { FileChange, SessionEvent, ToolVocabulary } from "../../../src/agent/seam.ts";
import type { TaskUpdate } from "../../../src/chat/seam.ts";
import { Previews } from "../../../src/core/reply/previews.ts";
import { type Sink, TurnRenderer } from "../../../src/core/reply/renderer.ts";
import { MEMORY_NAMES } from "../../support/names.ts";
import { PLAIN_TOOLS } from "../../support/plain-agent.ts";

/** `run` is a command, `look` a read, `learn` a skill, `send` words to a task it continues, `cell` a write with no preview. */
const TOOLS: ToolVocabulary = {
  ...PLAIN_TOOLS,
  kinds: { run: "shell", look: "read", learn: "skill" },
  writes: { change: "target", cell: "target" },
  inputs: { learn: { key: "with" }, send: { key: "words", prose: true } },
  continuers: { send: "to" },
};

function reply(options: { steps?: boolean; asked?: boolean } = {}) {
  const writes: TaskUpdate[] = [];
  const write = async (update: TaskUpdate) => {
    writes.push(update);
  };
  const sink: Sink = {
    text: async () => undefined,
    task: write,
    finish: async (left) => {
      writes.push(...left);
    },
    closeOut: async () => true,
    waitLanded: async () => true,
    settle: async () => true,
    ...((options.steps ?? true) && { step: write }),
  };
  const renderer = new TurnRenderer(
    sink,
    MEMORY_NAMES,
    new Previews(TOOLS),
    null,
    true,
    (taskId) => taskId === "gone-1",
    (id) => id,
    (taskId) => taskId === "gone-1",
    () => 0,
    (text) => text,
    () => options.asked ?? false,
  );
  /** The line of the call `id` as last written. */
  const line = (id = "c1") => writes.findLast((update) => update.id === id) as TaskUpdate;
  const feed = async (...events: SessionEvent[]) => {
    for (const event of events) await renderer.feed(event);
  };
  return { renderer, writes, line, feed };
}

const start = (
  toolName: string,
  input: Record<string, unknown>,
  callId = "c1",
  parentCallId: string | null = null,
): SessionEvent => ({ type: "call_started", callId, toolName, input, parentCallId });

const end = (
  output: string | null,
  options: {
    isError?: boolean;
    fileChange?: FileChange;
    callId?: string;
    parent?: string;
    background?: true;
  } = {},
): SessionEvent => ({
  type: "call_ended",
  callId: options.callId ?? "c1",
  isError: options.isError ?? false,
  output,
  images: [],
  fileChange: options.fileChange ?? null,
  model: null,
  parentCallId: options.parent ?? null,
  ...(options.background && { background: true }),
});

const task = (
  background: boolean,
  kind: "command" | "subagent" | "other" = "command",
): SessionEvent => ({
  type: "task_started",
  taskId: "t1",
  kind,
  taskType: null,
  description: "the work",
  callId: "c1",
  agentType: null,
  effort: null,
  background,
  parentTaskId: null,
});

const taskEnded = (status: "completed" | "stopped"): SessionEvent => ({
  type: "task_ended",
  taskId: "t1",
  status,
  summary: "done",
  durationMs: null,
  calls: null,
  callId: "c1",
  report: null,
  reportSent: false,
  foldNamed: false,
});

// A launch text as an agent words one: it names a path of the bot's machine.
const LAUNCHED = "Running with ID t1. Output is written to /private/tmp/x/t1.output";

const numbered = (count: number) => Array.from({ length: count }, (_, i) => `ok ${i}`);

test("a command keeps its whole command from the start, and its result at its end", async () => {
  const { line, feed, writes } = reply();
  const command = "cd /work\nnpm test -- --all";
  await feed(start("run", { line: command, summary: "Run the tests" }));
  assert.deepEqual(line().detail, { input: command }, "written as the line opens");
  await feed(end("first\nsecond\n"));
  assert.deepEqual(line().detail, { input: command, output: "first\nsecond" });
  assert.equal(line().output, "first", "the line's own output is unchanged");
  assert.ok(writes.every((update) => update.detail?.input === command));
});

test("a command that waits for the owner carries its input while it waits and after", async () => {
  const { renderer, line, feed } = reply({ asked: true });
  await feed(start("run", { line: "rm x" }));
  assert.equal(line().status, "pending");
  assert.deepEqual(line().detail, { input: "rm x" });
  await renderer.release("c1");
  assert.equal(line().status, "in_progress");
  assert.deepEqual(line().detail, { input: "rm x" });
});

test("a result of 30 lines is kept whole, and one line more says so", async () => {
  const whole = reply();
  await whole.feed(start("run", { line: "seq" }), end(numbered(30).join("\n")));
  assert.equal(whole.line().detail?.output, numbered(30).join("\n"));
  const over = reply();
  await over.feed(start("run", { line: "seq" }), end(numbered(31).join("\n")));
  assert.equal(over.line().detail?.output, `${numbered(30).join("\n")}\n… +1 line`);
});

test("an input and a result are cut at 4,000 characters", async () => {
  const exact = reply();
  await exact.feed(start("run", { line: "x".repeat(4000) }), end("y".repeat(4000)));
  assert.deepEqual(exact.line().detail, { input: "x".repeat(4000), output: "y".repeat(4000) });
  const over = reply();
  await over.feed(start("run", { line: "x".repeat(4001) }), end("y".repeat(4001)));
  assert.deepEqual(over.line().detail, {
    input: `${"x".repeat(3999)}…`,
    output: `${"y".repeat(3999)}…`,
  });
  const rows = reply();
  await rows.feed(start("run", { line: `${Array(50).fill("z".repeat(99)).join("\n")}\n` }));
  assert.match(rows.line().detail?.input ?? "", /^(z{99}\n){39}… \+11 lines$/, "no line cap");
});

test("a long failed result keeps its first line and its last lines", async () => {
  const { line, feed } = reply();
  const output = ["Exit code 1", ...numbered(60), "error: build failed at step 12"].join("\n");
  await feed(start("run", { line: "npm test" }), end(output, { isError: true }));
  const kept = (line().detail?.output ?? "").split("\n");
  assert.deepEqual(kept.slice(0, 2), ["Exit code 1", "… +32 lines"]);
  assert.equal(kept.at(-1), "error: build failed at step 12");
  assert.equal(kept.length, 31);
});

test("a result with nothing in it is no output", async () => {
  for (const output of [null, "", " \n\n"]) {
    const { line, feed } = reply();
    await feed(start("run", { line: "true" }), end(output));
    assert.deepEqual(line().detail, { input: "true" }, JSON.stringify(output));
  }
});

test("a call the owner's stop cut says Stopped, never the agent's rejection", async () => {
  const { renderer, line, feed } = reply();
  await feed(start("run", { line: "sleep 100" }));
  renderer.stopAsked();
  await feed(end("The owner does not want to proceed.", { isError: true }));
  assert.deepEqual(line().detail, { input: "sleep 100", output: "Stopped" });
});

test("a call whose task ended as stopped before its result says Stopped too", async () => {
  const { renderer, line, feed } = reply();
  await feed(start("run", { line: "sleep 100" }), task(false));
  renderer.stopAsked();
  await feed(taskEnded("stopped"), end("The owner does not want to proceed.", { isError: true }));
  assert.deepEqual(line().detail, { input: "sleep 100", output: "Stopped" });
});

test("a call the turn's close ends keeps its input, with no output", async () => {
  const { renderer, line, feed } = reply();
  await feed(start("run", { line: "sleep 100" }));
  renderer.stopAsked();
  await renderer.close();
  assert.equal(line().output, "Stopped");
  assert.deepEqual(line().detail, { input: "sleep 100" });
});

test("a command waited for keeps its result though the agent made a task for it", async () => {
  const { line, feed } = reply();
  await feed(start("run", { line: "slow" }), task(false), taskEnded("completed"), end("out"));
  assert.deepEqual(line().detail, { input: "slow", output: "out" });
});

test("a command started in the background keeps its command and no result", async () => {
  const { renderer, line, feed } = reply();
  await feed(start("run", { line: "npm run build" }), task(true), end(LAUNCHED));
  assert.deepEqual(line().detail, { input: "npm run build" });
  await renderer.close();
  assert.deepEqual(line().detail, { input: "npm run build" }, "a close keeps it");
  await feed(taskEnded("completed"));
  assert.deepEqual(line().detail, { input: "npm run build" }, "and the task's end");
});

test("a command waited for and then left running in the background keeps no result", async () => {
  const { line, feed } = reply();
  await feed(start("run", { line: "sleep 200" }), task(false), end(LAUNCHED, { background: true }));
  assert.equal(line().task, false, "the call ended like any other");
  assert.deepEqual(line().detail, { input: "sleep 200" });
});

test("a call said to have gone to the background keeps no result, whatever came first", async () => {
  const ended = end(LAUNCHED, { background: true });
  const orders: Record<string, SessionEvent[]> = {
    "the task ended first": [task(false), taskEnded("completed"), ended],
    "the task stopped first": [task(false), taskEnded("stopped"), ended],
    "the result came with no task yet": [ended, task(true)],
    "a failed result": [task(false), end(LAUNCHED, { isError: true, background: true })],
  };
  for (const [order, events] of Object.entries(orders)) {
    const { line, feed } = reply();
    await feed(start("run", { line: "make" }), ...events);
    assert.deepEqual(line().detail, { input: "make" }, order);
  }
});

test("a tool that asks the owner keeps no input, answered or not", async () => {
  const { line, feed, writes } = reply();
  await feed(
    start("ask", { questions: [{ text: "Which?" }] }),
    end("The owner dismissed the question.", { isError: true }),
  );
  assert.ok(writes.every((update) => update.detail?.input === undefined));
  assert.deepEqual(line().detail, { output: "The owner dismissed the question." });
});

test("a background task that ends before its call's result leaves no result", async () => {
  for (const status of ["completed", "stopped"] as const) {
    const { line, feed } = reply();
    await feed(start("run", { line: "true" }), task(true), taskEnded(status), end(LAUNCHED));
    assert.deepEqual(line().detail, { input: "true" }, status);
  }
});

test("a tool of no kind left running in the background keeps no result", async () => {
  const { line, feed } = reply();
  await feed(start("flow", { script: "x" }), task(true, "other"), end(LAUNCHED));
  assert.deepEqual(line().detail, { input: "script: x" });
});

test("a tool of no kind keeps every input, one key and value each, and its result", async () => {
  const { line, feed } = reply();
  const input = {
    url: "https://example.org",
    limit: 3,
    deep: true,
    tags: ["a", "b"],
    no: undefined,
  };
  await feed(start("fetch", input), end("found"));
  assert.deepEqual(line().detail, {
    input: 'url: https://example.org\nlimit: 3\ndeep: true\ntags: ["a","b"]',
    output: "found",
  });
  const none = reply();
  await none.feed(start("fetch", {}), end(null));
  assert.equal("detail" in none.line(), false);
});

test("a skill keeps the input its module names and no result", async () => {
  const { line, feed } = reply();
  await feed(start("learn", { name: "review", with: "the last commit" }), end("Loaded"));
  assert.deepEqual(line().detail, { input: "the last commit" });
  const bare = reply();
  await bare.feed(start("learn", { name: "review" }), end("boom", { isError: true }));
  assert.equal("detail" in bare.line(), false);
});

test("words to read are kept as prose, and no result, failed or not", async () => {
  for (const isError of [false, true]) {
    const { line, feed } = reply();
    await feed(start("send", { to: "new-1", words: "**Stop**\nnow" }), end("sent", { isError }));
    assert.deepEqual(line().detail, { input: "**Stop**\nnow", prose: true });
  }
});

test("a message to a finished task carries its words on the step drawn at the start", async () => {
  const { line, feed, writes } = reply();
  await feed(start("send", { to: "gone-1", words: "one more thing" }));
  assert.deepEqual(line().detail, { input: "one more thing", prose: true });
  const drawn = writes.length;
  await feed(end("sent"));
  assert.equal(writes.length, drawn, "nothing is written when it ends well");
  const failed = reply();
  await failed.feed(start("send", { to: "gone-1", words: "hi" }), end("no", { isError: true }));
  assert.equal(failed.line().status, "error");
  assert.deepEqual(failed.line().detail, { input: "hi", prose: true });
});

test("a reply with no steps draws a failed message's card with its words", async () => {
  const { line, feed } = reply({ steps: false });
  await feed(start("send", { to: "gone-1", words: "hi" }), end("no", { isError: true }));
  assert.deepEqual(line().detail, { input: "hi", prose: true });
});

const edited: FileChange = {
  path: "a.txt",
  kind: "edited",
  hunks: [{ oldStart: 1, newStart: 1, lines: ["-a", "+b"] }],
  content: null,
};

test("a write shown by its preview has no detail: the preview is it", async () => {
  const { line, feed } = reply();
  await feed(start("change", { target: "a.txt", text: "b" }), end("ok", { fileChange: edited }));
  assert.ok(line().preview);
  assert.equal("detail" in line(), false);
});

test("a write with no preview keeps every input and the result", async () => {
  const failed = reply();
  await failed.feed(
    start("change", { target: "a.txt", text: "b" }),
    end("no such text", { isError: true }),
  );
  assert.deepEqual(failed.line().detail, {
    input: "target: a.txt\ntext: b",
    output: "no such text",
  });
  const unshown = reply();
  await unshown.feed(start("cell", { target: "n.ipynb", source: "x = 1" }));
  assert.deepEqual(unshown.line().detail, { input: "target: n.ipynb\nsource: x = 1" });
  await unshown.feed(end("Updated"));
  assert.equal(unshown.line().detail?.output, "Updated");
});

test("a read keeps the text of its failure alone", async () => {
  const well = reply();
  await well.feed(start("look", { target: "a.txt" }), end("contents"));
  assert.equal("detail" in well.line(), false);
  const failed = reply();
  await failed.feed(start("look", { target: "a.txt" }), end("No such file", { isError: true }));
  assert.deepEqual(failed.line().detail, { output: "No such file" });
});

test("an agent's call has no detail", async () => {
  const { line, feed, writes } = reply();
  await feed(start("delegate", { prompt: "look around" }), task(true, "subagent"), end(LAUNCHED));
  assert.equal("detail" in line(), false);
  assert.ok(writes.every((update) => !("detail" in update)));
  const failed = reply();
  await failed.feed(start("delegate", { prompt: "x" }), end("broke", { isError: true }));
  assert.equal("detail" in failed.line(), false);
});

test("an answered question's record has no detail", async () => {
  const { renderer, line, feed } = reply();
  await feed(start("ask", { questions: [{ text: "Which?" }] }));
  assert.equal(renderer.answered("c1", [{ text: "Which?" }], { "Which?": "this" }), true);
  await feed(end("answered"));
  assert.equal(line().preview?.record, true);
  assert.equal("detail" in line(), false);
});

test("a subagent's calls keep nothing", async () => {
  const { feed, writes } = reply();
  await feed(
    start("delegate", { prompt: "x" }),
    task(false, "subagent"),
    start("run", { line: "ls" }, "c2", "c1"),
    end("a.txt", { callId: "c2", parent: "c1" }),
  );
  assert.ok(writes.every((update) => !("detail" in update)));
});

test("a step of the tool that proposes a plan keeps no input and no result: the plan has its card", async () => {
  const { line, feed } = reply();
  await feed(start("propose", { steps: "one, then two", scratch: "plans/a.md" }));
  assert.equal(line().detail, undefined);
  await feed(end("The plan is approved"));
  assert.equal(line().detail, undefined);
});
