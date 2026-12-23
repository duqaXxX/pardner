/**
 * A task's end as a step of the reply (#608): the words, the kind and the status each kind of end
 * gets, on a chat whose replies take steps; and what a line says of a call the owner refused.
 */
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { Capabilities, SessionEvent, TaskKind, TaskOutcome } from "../../../src/agent/seam.ts";
import type { TaskUpdate } from "../../../src/chat/seam.ts";
import * as texts from "../../../src/core/texts.ts";
import {
  call,
  hold,
  PLAIN_CAPABILITIES,
  PlainAgent,
  type PlainSession,
  say,
} from "../../support/plain-agent.ts";
import { settledTurn } from "../../support/settle.ts";
import { AskingWorld } from "../flows/asking-world.ts";

/** A plain agent that runs background tasks and takes a prompt while they run. */
class Tasking extends PlainAgent {
  override readonly capabilities: Capabilities = {
    ...PLAIN_CAPABILITIES,
    backgroundTasks: true,
    subagents: true,
    promptDuringTurn: true,
    foldedNotifications: true,
  };
}

async function until(what: string, test: () => boolean): Promise<void> {
  for (let round = 0; round < 400 && !test(); round += 1) await settledTurn();
  assert.ok(test(), what);
}

async function settle(): Promise<void> {
  for (let round = 0; round < 20; round += 1) await settledTurn();
}

const started = (
  taskId: string,
  kind: TaskKind,
  extra: Partial<Extract<SessionEvent, { type: "task_started" }>> = {},
): SessionEvent => ({
  type: "task_started",
  taskId,
  kind,
  taskType: null,
  description: `${taskId} work`,
  callId: null,
  agentType: null,
  effort: null,
  background: true,
  parentTaskId: null,
  ...extra,
});

const ended = (
  taskId: string,
  status: TaskOutcome,
  extra: Partial<Extract<SessionEvent, { type: "task_ended" }>> = {},
): SessionEvent => ({
  type: "task_ended",
  taskId,
  status,
  summary: "",
  durationMs: null,
  calls: null,
  callId: null,
  report: null,
  reportSent: false,
  foldNamed: false,
  ...extra,
});

/** A thread whose first prompt's turn runs and is held open, on a chat with or without steps. */
async function prompted(t: TestContext, steps = true) {
  const agent = new Tasking();
  const w = await AskingWorld.make(t, { agent, steps });
  const { ref, session } = w.thread();
  agent.next(say("Started."), hold());
  await session.submit("start it");
  await until("the turn holds", () => agent.sessions[0]?.holding === true);
  const plain = agent.sessions[0] as PlainSession;
  const says = async (...events: readonly SessionEvent[]) => {
    for (const event of events) plain.emit(event);
    await settle();
  };
  const recorded = (name: string): TaskUpdate[] =>
    w.chat.calls(name).map((one) => one.args[0] as TaskUpdate);
  const finish = async () => {
    plain.release();
    await until("the turn ended", () => !session.busy);
    await settle();
  };
  return { w, agent, ref, session, plain, says, finish, recorded };
}

/** What a test reads of a step. */
const read = (steps: readonly TaskUpdate[]) =>
  steps.map((s) => [s.title, s.status, s.output, s.kind, s.fold]);

test("an agent's end is a step: finished, failed with its reason, stopped", async (t) => {
  const r = await prompted(t);
  await r.says(
    started("a", "subagent"),
    ended("a", "completed", { durationMs: 4000, calls: 3 }),
    started("b", "subagent"),
    ended("b", "failed", { summary: "out of turns", durationMs: 1000 }),
    started("c", "subagent"),
    ended("c", "stopped"),
    started("d", "subagent"),
    ended("d", "killed"),
  );
  assert.deepEqual(read(r.recorded("step")), [
    ['Agent "a work" finished · 4s · 3 calls', "complete", null, "agent", texts.AGENTS_FINISHED],
    ['Agent "b work" failed · 1s', "error", "out of turns", "agent", texts.AGENTS_FINISHED],
    ['Agent "c work" stopped', "complete", null, "agent", texts.AGENTS_STOPPED],
    ['Agent "d work" killed', "complete", null, "agent", texts.AGENTS_STOPPED],
  ]);
  const steps = r.recorded("step");
  assert.equal(new Set(steps.map((s) => s.id)).size, 4);
  for (const step of steps) {
    assert.deepEqual(
      [step.name, step.task, step.agent, step.message, step.details, step.preview, step.step],
      ["", true, null, false, null, null, true],
    );
  }
});

test("an agent that waits on its own work is a step of its own words, then finished", async (t) => {
  const r = await prompted(t);
  await r.says(
    started("a", "subagent"),
    started("sleep", "command", { parentTaskId: "a" }),
    ended("a", "completed", { durationMs: 2000 }),
  );
  await r.says(
    ended("sleep", "completed", { summary: 'Background command "sleep" completed' }),
    ended("a", "completed", { durationMs: 5000 }),
  );
  assert.deepEqual(read(r.recorded("step")), [
    [`Agent "a work" ${texts.AGENT_WAITING} · 2s`, "complete", null, "agent", texts.AGENTS_WAITING],
    ['Agent "a work" finished · 5s', "complete", null, "agent", texts.AGENTS_FINISHED],
  ]);
});

test("a command's end is a shell step, its summary the title", async (t) => {
  const r = await prompted(t);
  const summary = (end: string) => `Background command "build" ${end}`;
  await r.says(
    started("a", "command"),
    ended("a", "completed", { summary: summary("completed (exit code 0)"), durationMs: 3000 }),
    started("b", "command"),
    ended("b", "failed", { summary: summary("failed with exit code 1") }),
    started("c", "command"),
    // A stopped command's summary is its bare description, as the recordings have it.
    ended("c", "stopped", { summary: "idle watch" }),
  );
  assert.deepEqual(read(r.recorded("step")), [
    [
      `${summary("completed (exit code 0)")} · 3s`,
      "complete",
      null,
      "shell",
      texts.COMMANDS_FINISHED,
    ],
    [summary("failed with exit code 1"), "error", null, "shell", texts.COMMANDS_FINISHED],
    ['Background command "c work" stopped', "complete", null, "shell", texts.COMMANDS_STOPPED],
  ]);
});

test("a task of another kind ends as a step of no kind", async (t) => {
  const r = await prompted(t);
  await r.says(started("a", "other"), ended("a", "failed", { summary: "boom" }));
  assert.deepEqual(read(r.recorded("step")), [
    ['Task "a work" failed', "error", null, undefined, texts.TASKS_FINISHED],
  ]);
});

/** What a test reads of the steps and cards of a thread, in the order they were drawn. */
const drawnIn = (r: Awaited<ReturnType<typeof prompted>>) =>
  r.w.chat
    .calls()
    .filter((c) => c.call === "step" || c.call === "task")
    .map((c) => c.args[0] as TaskUpdate)
    .filter((update) => update.task);

test("a completed agent's end and its report are one row, among the agents finished", async (t) => {
  const r = await prompted(t);
  await r.says(
    started("a", "subagent", { agentType: "explorer" }),
    ended("a", "completed", { report: "found it", durationMs: 4000, calls: 3 }),
  );
  assert.deepEqual(
    drawnIn(r).map((u) => [u.title, u.details, u.output, u.kind, u.fold, u.message]),
    [
      [
        "Report from explorer(a work)",
        "· 4s · 3 calls",
        "found it",
        "agent",
        texts.AGENTS_FINISHED,
        true,
      ],
    ],
  );
  const [row] = drawnIn(r);
  assert.deepEqual([row?.agent, row?.agentType], ["a work", "explorer"]);
  assert.equal("step" in (row as TaskUpdate), false, "the card is no step");
});

test("a report's row holds no time and no calls when the end counts none", async (t) => {
  const r = await prompted(t);
  await r.says(started("a", "subagent"), ended("a", "completed", { report: "found it" }));
  assert.deepEqual(
    drawnIn(r).map((u) => [u.title, u.details]),
    [["Report from Agent(a work)", null]],
  );
});

test("a report already shown leaves the end its own step, and a failed end keeps its two", async (t) => {
  const r = await prompted(t);
  await r.says(
    started("a", "subagent"),
    started("w", "command", { parentTaskId: "a" }),
    ended("a", "completed", { report: "so far", reportSent: true }),
    ended("w", "completed"),
    ended("a", "completed", { report: "so far", reportSent: true }),
  );
  const titles = drawnIn(r).map((u) => u.title);
  assert.ok(titles.includes("Message from Agent"), "shown while it waits on its own work");
  assert.ok(titles.includes('Agent "a work" finished'), "its end is a step");
  assert.equal(
    titles.some((title) => title.startsWith("Report from")),
    false,
  );
});

test("a chat whose replies take no steps gets the end as text", async (t) => {
  const r = await prompted(t, false);
  await r.says(started("a", "subagent"), ended("a", "completed"));
  assert.deepEqual(r.recorded("step"), []);
  assert.ok(
    r.w.chat.calls("text").some((c) => String(c.args[0]).includes('✓ Agent "a work" finished')),
  );
});

test("a command's end that lands in another reply than its line's is still a step", async (t) => {
  const r = await prompted(t);
  await r.says(
    { type: "call_started", callId: "c1", toolName: "run", input: {}, parentCallId: null },
    started("a", "command", { callId: "c1" }),
    {
      type: "call_ended",
      callId: "c1",
      isError: false,
      output: "started",
      images: [],
      fileChange: null,
      model: null,
      parentCallId: null,
    },
  );
  await r.finish();
  await r.says(ended("a", "completed", { summary: 'Background command "a" completed' }));
  assert.deepEqual(r.recorded("step"), [], "its own line says the end");
  r.agent.next(say("Seen."));
  await r.session.submit("and now");
  await until("the step is written", () => r.recorded("step").length > 0);
  assert.deepEqual(read(r.recorded("step")), [
    ['Background command "a" completed', "complete", null, "shell", texts.COMMANDS_FINISHED],
  ]);
});

/** The line of the one call that asked, as last written. */
async function denial(t: TestContext, answer: "allow" | "deny" | "stop") {
  const w = await AskingWorld.make(t);
  const { ref, session } = w.thread();
  (w.agent as PlainAgent).next(
    call("run", { command: "rm x" }, { permission: true, isError: true }),
    say("Done."),
  );
  await session.submit("go");
  const open = await w.asked(ref, "permission");
  if (answer === "stop") await session.stop();
  else {
    await w.inbound.answer(
      ref,
      open.requestId,
      { type: "permission", allow: answer === "allow" },
      open.message,
    );
  }
  await until("the turn ended", () => !session.busy);
  await settle();
  const lines = w.chat.calls("task").map((c) => c.args[0] as TaskUpdate);
  return lines.at(-1) as TaskUpdate;
}

test("a call the owner denied says so on its line", async (t) => {
  const line = await denial(t, "deny");
  assert.deepEqual([line.status, line.denied], ["error", true]);
});

test("a call that was allowed and failed is no denial", async (t) => {
  const line = await denial(t, "allow");
  assert.equal(line.status, "error");
  assert.equal("denied" in line, false);
});

test("a stop that refuses the open request is no denial of the owner's", async (t) => {
  const line = await denial(t, "stop");
  assert.equal("denied" in line, false);
});
