/**
 * The words and the kind of every finished call line (#608): the module's words for its tool, else
 * the daemon's for its kind, else `Called {n} tool(s)`; none on a line that is no finished step.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { SessionEvent, ToolVocabulary } from "../../../src/agent/seam.ts";
import type { TaskUpdate } from "../../../src/chat/seam.ts";
import { Previews } from "../../../src/core/reply/previews.ts";
import { type Sink, TurnRenderer } from "../../../src/core/reply/renderer.ts";
import * as texts from "../../../src/core/texts.ts";
import { MEMORY_NAMES } from "../../support/names.ts";
import { PLAIN_TOOLS } from "../../support/plain-agent.ts";

const TOOLS: ToolVocabulary = {
  ...PLAIN_TOOLS,
  kinds: { run: "shell", look: "read", learn: "skill" },
  writes: { change: "target" },
};
const PREVIEWS = new Previews(TOOLS);

function drawn() {
  const tasks: TaskUpdate[] = [];
  const closing: TaskUpdate[] = [];
  const sink: Sink = {
    text: async () => undefined,
    task: async (update) => {
      tasks.push(update);
    },
    finish: async (left) => {
      closing.push(...left);
    },
    closeOut: async () => true,
    waitLanded: async () => true,
    settle: async () => true,
  };
  return { renderer: new TurnRenderer(sink, MEMORY_NAMES, PREVIEWS), tasks, closing };
}

const start = (callId: string, toolName: string, input: Record<string, unknown> = {}) =>
  ({
    type: "call_started",
    callId,
    toolName,
    input,
    parentCallId: null,
  }) as const satisfies SessionEvent;

const end = (callId: string, isError = false, extra: Partial<Record<string, unknown>> = {}) =>
  ({
    type: "call_ended",
    callId,
    isError,
    output: "out",
    images: [],
    fileChange: null,
    model: null,
    parentCallId: null,
    ...extra,
  }) as SessionEvent;

/** The line of one call of `name` once it ended, or ended in error. */
async function finished(name: string, isError = false): Promise<TaskUpdate> {
  const { renderer, tasks } = drawn();
  await renderer.feed(start("c1", name));
  await renderer.feed(end("c1", isError));
  const last = tasks.at(-1);
  assert.ok(last);
  return last;
}

test("a tool's kind is what it declares, else a write's or a launcher's", () => {
  assert.equal(PREVIEWS.kindOf("run"), "shell");
  assert.equal(PREVIEWS.kindOf("look"), "read");
  assert.equal(PREVIEWS.kindOf("learn"), "skill");
  assert.equal(PREVIEWS.kindOf("change"), "write");
  assert.equal(PREVIEWS.kindOf("delegate"), "agent");
  assert.equal(PREVIEWS.kindOf("fetch"), null);
  assert.equal(PREVIEWS.kindOf(""), null);
});

test("a finished call folds by the module's words, else its kind's, else Called", async () => {
  const words = async (name: string) => {
    const line = await finished(name);
    return [line.kind, line.fold];
  };
  assert.deepEqual(await words("run"), ["shell", ["Executed {n} job", "Executed {n} jobs"]]);
  assert.deepEqual(await words("look"), ["read", ["Looked at {n} file", "Looked at {n} files"]]);
  assert.deepEqual(await words("learn"), ["skill", texts.SKILLS_USED]);
  assert.deepEqual(await words("change"), ["write", texts.FILES_WRITTEN]);
  assert.deepEqual(await words("delegate"), ["agent", texts.AGENTS_STARTED]);
  assert.deepEqual(await words("fetch"), [undefined, texts.TOOLS_CALLED]);
});

test("a call that failed folds too", async () => {
  const line = await finished("fetch", true);
  assert.deepEqual([line.status, line.fold], ["error", texts.TOOLS_CALLED]);
});

test("a line still running carries its words and kind, for its icon and for a later close", async () => {
  const { renderer, tasks } = drawn();
  await renderer.feed(start("c1", "fetch"));
  assert.equal(tasks[0]?.status, "in_progress");
  assert.deepEqual(tasks[0]?.fold, texts.TOOLS_CALLED);
  await renderer.feed(start("c2", "run"));
  const run = tasks.find((task) => task.id === "c2");
  assert.equal(run?.status, "in_progress");
  assert.equal(run?.kind, "shell");
});

test("a line the turn's end closes is a finished call, and carries them", async () => {
  const { renderer, closing } = drawn();
  await renderer.feed(start("c1", "run"));
  await renderer.close();
  assert.deepEqual(
    closing.map((line) => [line.status, line.kind, line.fold?.[0]]),
    [["complete", "shell", "Executed {n} job"]],
  );
});

test("a compaction's line and a hook's card are no steps", async () => {
  const { renderer, tasks } = drawn();
  await renderer.feed({ type: "compaction_started" });
  await renderer.feed({ type: "compacted", tokensBefore: null, tokensAfter: null });
  await renderer.feed({
    type: "hook_failed",
    hook: "post",
    callId: null,
    line: "boom",
    text: "boom",
  });
  assert.equal(tasks.length, 3);
  for (const line of tasks) {
    assert.equal("fold" in line || "kind" in line, false, line.title);
  }
});

test("a question's record is no step", async () => {
  const { renderer, tasks } = drawn();
  await renderer.feed(start("c1", "ask"));
  assert.equal(renderer.answered("c1", [{ text: "Which?" }], { "Which?": "this" }), true);
  await renderer.feed(end("c1"));
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0]?.preview?.record, true);
  assert.equal("fold" in (tasks[0] ?? {}) || "kind" in (tasks[0] ?? {}), false);
});

/** A task no call started: its line carries the agent's own word for it, not a tool's. */
const task = (taskId: string, kind: "subagent" | "other", callId: string | null = null) =>
  ({
    type: "task_started",
    taskId,
    kind,
    taskType: "local_work",
    description: "watch the build",
    callId,
    agentType: null,
    effort: null,
    background: false,
    parentTaskId: null,
  }) as const satisfies SessionEvent;

const taskEnd = (taskId: string, status: "completed" | "failed" | "stopped") =>
  ({
    type: "task_ended",
    taskId,
    status,
    summary: "over",
    durationMs: null,
    calls: null,
    callId: null,
    report: null,
    reportSent: false,
    foldNamed: false,
  }) as const satisfies SessionEvent;

async function ended(
  started: SessionEvent | null,
  taskId: string,
  status: "completed" | "failed" | "stopped",
): Promise<TaskUpdate> {
  const { renderer, tasks } = drawn();
  if (started !== null) await renderer.feed(started);
  await renderer.feed(taskEnd(taskId, status));
  const last = tasks.at(-1);
  assert.ok(last);
  return last;
}

test("a task's own line ends with the words of its task's kind, never Called", async () => {
  const words = (line: TaskUpdate) => [line.name, line.kind, line.fold, line.status];
  assert.deepEqual(words(await ended(task("t1", "other"), "t1", "completed")), [
    "local_work",
    undefined,
    texts.TASKS_FINISHED,
    "complete",
  ]);
  // A task this reply never saw start gets a line of its own, of no known kind.
  assert.deepEqual(words(await ended(null, "t2", "failed")), [
    "task",
    undefined,
    texts.TASKS_FINISHED,
    "error",
  ]);
  // A forked skill's line has no agent: its end is the only one.
  assert.deepEqual(words(await ended(task("t3", "subagent"), "t3", "stopped")), [
    "local_work",
    "agent",
    texts.AGENTS_STOPPED,
    "complete",
  ]);
  // An agent's line stands for the agent it was given, whose end the session says: Started.
  assert.deepEqual(words(await ended(task("t4", "subagent", "unseen"), "t4", "completed")), [
    "local_work",
    "agent",
    texts.AGENTS_STARTED,
    "complete",
  ]);
});

test("a call of a task that ends reads by its tool's words", async () => {
  const { renderer, tasks } = drawn();
  await renderer.feed(start("c1", "delegate"));
  await renderer.feed({ ...task("t1", "subagent", "c1"), background: true });
  await renderer.feed(taskEnd("t1", "failed"));
  const last = tasks.at(-1);
  assert.deepEqual(
    [last?.status, last?.kind, last?.fold, last?.agent],
    ["error", "agent", texts.AGENTS_STARTED, "watch the build"],
  );
});

test("a call the owner refused says so, and only when it ended in error", async () => {
  for (const [isError, expected] of [
    [true, true],
    [false, undefined],
  ] as const) {
    const { renderer, tasks } = drawn();
    await renderer.feed(start("c1", "run"));
    renderer.deny("c1");
    await renderer.feed(end("c1", isError));
    assert.equal(tasks.at(-1)?.denied, expected);
  }
  const { renderer, tasks } = drawn();
  await renderer.feed(start("c1", "run"));
  await renderer.feed(end("c1", true));
  assert.equal("denied" in (tasks.at(-1) ?? {}), false, "a failure is not a denial");
});

test("a line a task opens by itself has its kind while it runs, and the end's words at the end", async () => {
  const { renderer, tasks } = drawn();
  await renderer.feed({
    type: "task_started",
    taskId: "fork",
    kind: "subagent",
    taskType: "local_agent",
    description: "list-files",
    callId: null,
    agentType: null,
    effort: null,
    background: false,
    parentTaskId: null,
  });
  const open = tasks.at(-1);
  assert.deepEqual(
    [open?.status, open?.kind, open?.fold],
    ["in_progress", "agent", texts.AGENTS_STARTED],
  );
  await renderer.feed({
    type: "task_ended",
    taskId: "fork",
    status: "completed",
    summary: "list-files",
    durationMs: null,
    calls: null,
    callId: null,
    report: null,
    reportSent: false,
    foldNamed: false,
  });
  const ended = tasks.at(-1);
  assert.deepEqual(
    [ended?.status, ended?.kind, ended?.fold],
    ["complete", "agent", texts.AGENTS_FINISHED],
  );
});
