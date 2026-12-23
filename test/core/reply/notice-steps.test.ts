/**
 * The daemon's own notices as steps of the reply (#608): a sink with `step` takes a message between
 * agents and a resume as lines of their own, closed when written; a sink without it gets the text it
 * always got. The events are the seam's, so no agent module is involved.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { SessionEvent } from "../../../src/agent/seam.ts";
import type { TaskUpdate } from "../../../src/chat/seam.ts";
import { Previews } from "../../../src/core/reply/previews.ts";
import { type Sink, TurnRenderer } from "../../../src/core/reply/renderer.ts";
import * as texts from "../../../src/core/texts.ts";
import { MEMORY_NAMES } from "../../support/names.ts";
import { PLAIN_TOOLS } from "../../support/plain-agent.ts";

const TOOLS = { ...PLAIN_TOOLS, continuers: { send: "to" } };

function recorder(steps = true) {
  const said: string[] = [];
  const tasks: TaskUpdate[] = [];
  const stepped: TaskUpdate[] = [];
  const closing: TaskUpdate[] = [];
  const sink: Sink = {
    text: async (value) => {
      said.push(value);
    },
    task: async (update) => {
      tasks.push(update);
    },
    finish: async (left) => {
      closing.push(...left);
    },
    closeOut: async () => true,
    waitLanded: async () => true,
    settle: async () => true,
    ...(steps && {
      step: async (update: TaskUpdate) => {
        stepped.push(update);
      },
    }),
  };
  return { sink, said, tasks, stepped, closing };
}

/** A renderer that saw the agent `agent-7` start in an earlier reply and end since. */
function rendererFor(sink: Sink): TurnRenderer {
  return new TurnRenderer(
    sink,
    MEMORY_NAMES,
    new Previews(TOOLS),
    null,
    true,
    () => true,
    (id) => id,
    (taskId) => taskId === "agent-7",
  );
}

const resumeCall: SessionEvent = {
  type: "call_started",
  callId: "c1",
  toolName: "send",
  input: { to: "agent-7" },
  parentCallId: null,
};

const resumedTask: SessionEvent = {
  type: "task_started",
  taskId: "agent-7",
  kind: "subagent",
  taskType: null,
  description: "look around",
  callId: "c1",
  agentType: null,
  effort: null,
  background: true,
  parentTaskId: null,
};

const resumeEnded = (isError: boolean): SessionEvent => ({
  type: "call_ended",
  callId: "c1",
  isError,
  output: isError ? "no such agent" : "sent",
  images: [],
  fileChange: null,
  model: null,
  parentCallId: null,
});

test("a subagent's message is a message step, closed, with the raw text as its output", async () => {
  const { sink, said, stepped, tasks } = recorder();
  const renderer = rendererFor(sink);
  await renderer.feed({ type: "subagent_message", from: "explorer", text: "**half** way" });
  await renderer.close();
  assert.deepEqual(stepped, [
    {
      id: "step:1",
      title: "Message from explorer",
      status: "complete",
      details: null,
      output: "**half** way",
      name: "",
      task: true,
      message: true,
      agent: null,
      calls: 0,
      preview: null,
      folded: null,
      startedAt: null,
      step: true,
      kind: "message",
      fold: texts.MESSAGES_RECEIVED,
    },
  ]);
  assert.deepEqual(said, [], "no text, and no 'returned no text' line");
  assert.deepEqual(tasks, []);
});

test("a peer's message is a message step titled From another session, counted apart", async () => {
  const { sink, stepped } = recorder();
  const renderer = rendererFor(sink);
  await renderer.feed({ type: "subagent_message", from: "explorer", text: "one" });
  await renderer.feed({ type: "peer_message", text: "two\nlines" });
  assert.deepEqual(
    stepped.map((s) => [s.id, s.title, s.output, s.message, s.fold]),
    [
      ["step:1", "Message from explorer", "one", true, texts.MESSAGES_RECEIVED],
      ["step:2", "From another session", "two\nlines", true, texts.MESSAGES_RECEIVED],
    ],
  );
});

test("a sink without steps gets the text of the notice, quoted, as before", async () => {
  const { sink, said } = recorder(false);
  const renderer = rendererFor(sink);
  await renderer.feed({ type: "peer_message", text: "hello" });
  await renderer.close();
  assert.deepEqual(said, ["📨 From another session:\n> hello"]);
});

test("a resume is a step that stays closed through the call's end, the task and the close", async () => {
  const { sink, said, stepped, tasks, closing } = recorder();
  const renderer = rendererFor(sink);
  for (const event of [resumeCall, resumedTask, resumeEnded(false)]) await renderer.feed(event);
  await renderer.close();
  await renderer.feed({
    type: "task_ended",
    taskId: "agent-7",
    status: "completed",
    summary: "done",
    durationMs: 1000,
    calls: 2,
    callId: "c1",
    report: null,
    reportSent: false,
    foldNamed: false,
  });
  assert.equal(stepped.length, 1, "one line, never rewritten");
  assert.equal(stepped[0]?.step, true);
  assert.deepEqual(
    [stepped[0]?.id, stepped[0]?.title, stepped[0]?.status, stepped[0]?.kind, stepped[0]?.fold],
    ["c1", "⎿ Resuming agent agent-7", "complete", "agent", texts.AGENTS_RESUMED],
  );
  assert.deepEqual([tasks, closing, said], [[], [], []]);
});

test("a resumed call that fails edits the same step to an error, adding no row", async () => {
  const { sink, stepped, tasks } = recorder();
  const renderer = rendererFor(sink);
  await renderer.feed(resumeCall);
  await renderer.feed(resumeEnded(true));
  await renderer.close();
  assert.deepEqual(
    stepped.map((s) => [s.id, s.status, s.output, s.step]),
    [
      ["c1", "complete", null, true],
      ["c1", "error", "no such agent", true],
    ],
  );
  assert.deepEqual(tasks, []);
});

test("a resumed agent the session knows is named by its type and task, not by its id", async () => {
  const { sink, stepped } = recorder();
  const renderer = new TurnRenderer(
    sink,
    MEMORY_NAMES,
    new Previews(TOOLS),
    null,
    true,
    () => true,
    (id) => id,
    (taskId) => taskId === "agent-7",
    () => 0,
    (text) => text,
    () => false,
    false,
    (taskId) => (taskId === "agent-7" ? ["explorer", "look around"] : null),
  );
  await renderer.feed(resumeCall);
  await renderer.feed(resumeEnded(true));
  await renderer.close();
  assert.deepEqual(
    stepped.map((s) => [s.title, s.status, s.agentType, s.agent, s.fold, s.step]),
    [
      ["Resumed explorer(look around)", "complete", "explorer", null, texts.AGENTS_RESUMED, true],
      // A message that failed resumed nothing, and its row does not say it did.
      ["Resuming explorer(look around)", "error", "explorer", null, texts.AGENTS_RESUMED, true],
    ],
  );
});

test("a resumed call that fails, with a sink of no steps, draws the card it always drew", async () => {
  const { sink, said, tasks } = recorder(false);
  const renderer = rendererFor(sink);
  await renderer.feed(resumeCall);
  await renderer.feed(resumeEnded(true));
  assert.deepEqual(said, ["⎿ Resuming agent agent-7"]);
  assert.deepEqual(
    tasks.map((card) => [card.id, card.status, card.output, card.fold]),
    [["c1", "error", "no such agent", texts.TOOLS_CALLED]],
  );
  assert.equal("step" in (tasks[0] as TaskUpdate), false, "a call's card, not a step");
});

test("a step the session feeds is a line of its own, and marks the reply as written", async () => {
  const { sink, said, stepped } = recorder();
  const renderer = rendererFor(sink);
  assert.equal(renderer.drawsSteps, true);
  await renderer.feedStep({
    title: 'Agent "a" finished · 4s',
    output: null,
    status: "complete",
    kind: "agent",
    fold: texts.AGENTS_FINISHED,
  });
  await renderer.close();
  assert.deepEqual(
    stepped.map((s) => [s.id, s.title, s.status, s.message, s.agent, s.task, s.name, s.step]),
    [["step:1", 'Agent "a" finished · 4s', "complete", false, null, true, "", true]],
  );
  assert.deepEqual(said, []);
  assert.equal(rendererFor(recorder(false).sink).drawsSteps, false);
});

test("a card of an agent's words is a received message step's kind", async () => {
  const { sink, tasks } = recorder();
  const renderer = rendererFor(sink);
  await renderer.feedCard("message-1", "Message from @x", "body", "look", "x");
  assert.deepEqual(
    tasks.map((card) => [card.kind, card.fold, card.message, card.agent]),
    [["message", texts.MESSAGES_RECEIVED, true, "look"]],
  );
  assert.equal("step" in (tasks[0] as TaskUpdate), false, "an agent's card, not a step");
});

test("a step written between a daemon text line and the agent's text keeps their break", async () => {
  const { sink, said } = recorder();
  const renderer = rendererFor(sink);
  await renderer.feedLine("a line of the daemon's");
  await renderer.feed({ type: "peer_message", text: "hi" });
  await renderer.feed({ type: "text", text: "Done." });
  assert.deepEqual(said, ["a line of the daemon's", "\n\nDone."]);
});

test("a message with no words is a step with no output, so no chat offers an empty body", async () => {
  const { sink, stepped } = recorder();
  const renderer = rendererFor(sink);
  await renderer.feed({ type: "peer_message", text: "" });
  assert.deepEqual(
    stepped.map((s) => [s.title, s.output, s.fold]),
    [["From another session", null, texts.MESSAGES_RECEIVED]],
  );
});

const taskEnded = (summary: string): SessionEvent => ({
  type: "task_ended",
  taskId: "gone",
  status: "failed",
  summary,
  durationMs: null,
  calls: null,
  callId: null,
  report: null,
  reportSent: false,
  foldNamed: false,
});

test("a task with no line is no step, whether its summary or its id titles it", async () => {
  const { sink, tasks } = recorder();
  const renderer = rendererFor(sink);
  await renderer.feed(taskEnded("Pause for 20 seconds"));
  await renderer.feed({
    type: "task_updated",
    taskId: "unnamed",
    status: "failed",
    terminal: true,
  });
  assert.deepEqual([...new Set(tasks.map((t) => t.title))], ["Pause for 20 seconds", "unnamed"]);
  assert.deepEqual(
    tasks.filter((t) => "step" in t),
    [],
  );
});

test("a call's task line carries no step, running or ended", async () => {
  const { sink, tasks } = recorder();
  const renderer = rendererFor(sink);
  await renderer.feed({
    type: "call_started",
    callId: "c2",
    toolName: "run",
    input: {},
    parentCallId: null,
  });
  await renderer.feed({ ...resumedTask, taskId: "watch", kind: "other", callId: "c2" });
  await renderer.feed({ ...resumeEnded(false), callId: "c2" } as SessionEvent);
  await renderer.feed({ ...taskEnded("the watch ended"), taskId: "watch" } as SessionEvent);
  assert.deepEqual(
    tasks.map((t) => [t.id, t.status, t.task, "step" in t]),
    [
      ["c2", "in_progress", false, false],
      ["c2", "in_progress", true, false],
      ["c2", "error", true, false],
    ],
  );
});
