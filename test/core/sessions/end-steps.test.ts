/**
 * A task's end as a step of the reply (#608): the words, the kind and the status each kind of end
 * gets, on a chat whose replies take steps; and what a line says of a call the owner refused.
 */
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { SessionEvent } from "../../../src/agent/seam.ts";
import type { TaskUpdate } from "../../../src/chat/seam.ts";
import { TurnRenderer } from "../../../src/core/reply/renderer.ts";
import { BACKGROUND } from "../../../src/core/reply/words.ts";
import * as texts from "../../../src/core/texts.ts";
import { call, hold, PLAIN_TOOLS, type PlainAgent, say } from "../../support/plain-agent.ts";
import { until } from "../../support/settle.ts";
import { settle, taskEnded, taskStarted } from "../../support/task-events.ts";
import { AskingWorld } from "../flows/asking-world.ts";
import { prompted, Tasking } from "./tasking-world.ts";

/** What a test reads of a step. */
const read = (steps: readonly TaskUpdate[]) =>
  steps.map((s) => [s.title, s.status, s.output, s.kind, s.fold]);

test("an agent's end is a step: finished, failed with its reason, stopped", async (t) => {
  const r = await prompted(t);
  await r.says(
    taskStarted("a", { kind: "subagent" }),
    taskEnded("a", { status: "completed", durationMs: 4000, calls: 3 }),
    taskStarted("b", { kind: "subagent" }),
    taskEnded("b", { status: "failed", summary: "out of turns", durationMs: 1000 }),
    taskStarted("c", { kind: "subagent" }),
    taskEnded("c", { status: "stopped" }),
    taskStarted("d", { kind: "subagent" }),
    taskEnded("d", { status: "killed" }),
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
    taskStarted("a", { kind: "subagent" }),
    taskStarted("sleep", { kind: "command", parentTaskId: "a" }),
    taskEnded("a", { status: "completed", durationMs: 2000 }),
  );
  await r.says(
    taskEnded("sleep", { status: "completed", summary: 'Background command "sleep" completed' }),
    taskEnded("a", { status: "completed", durationMs: 5000 }),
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
    taskStarted("a", { kind: "command" }),
    taskEnded("a", {
      status: "completed",
      summary: summary("completed (exit code 0)"),
      durationMs: 3000,
    }),
    taskStarted("b", { kind: "command" }),
    taskEnded("b", { status: "failed", summary: summary("failed with exit code 1") }),
    taskStarted("c", { kind: "command" }),
    // A stopped command's summary is its bare description, as the recordings have it.
    taskEnded("c", { status: "stopped", summary: "idle watch" }),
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
  await r.says(
    taskStarted("a", { kind: "other" }),
    taskEnded("a", { status: "failed", summary: "boom" }),
  );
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
    taskStarted("a", { kind: "subagent", agentType: "explorer" }),
    taskEnded("a", { status: "completed", report: "found it", durationMs: 4000, calls: 3 }),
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
  await r.says(
    taskStarted("a", { kind: "subagent" }),
    taskEnded("a", { status: "completed", report: "found it" }),
  );
  assert.deepEqual(
    drawnIn(r).map((u) => [u.title, u.details]),
    [["Report from Agent(a work)", null]],
  );
});

test("a report already shown leaves the end its own step, and a failed end keeps its two", async (t) => {
  const r = await prompted(t);
  await r.says(
    taskStarted("a", { kind: "subagent" }),
    taskStarted("w", { kind: "command", parentTaskId: "a" }),
    taskEnded("a", { status: "completed", report: "so far", reportSent: true }),
    taskEnded("w", { status: "completed" }),
    taskEnded("a", { status: "completed", report: "so far", reportSent: true }),
  );
  const titles = drawnIn(r).map((u) => u.title);
  assert.ok(titles.includes("Message from Agent"), "shown while it waits on its own work");
  assert.ok(titles.includes('Agent "a work" finished'), "its end is a step");
  assert.equal(
    titles.some((title) => title.startsWith("Report from")),
    false,
  );
});

test("two agents that report in one reply each keep a row of their own", async (t) => {
  const r = await prompted(t);
  await r.says(
    taskStarted("a", { kind: "subagent" }),
    taskStarted("b", { kind: "subagent" }),
    taskEnded("a", { status: "completed", report: "found a" }),
    taskEnded("b", { status: "completed", report: "found b" }),
  );
  await r.finish();
  // A row with the id of another would take its place in the reply.
  const shown = r.w.shown(r.ref).join("\n");
  assert.match(shown, /Report from Agent\(a work\)/);
  assert.match(shown, /Report from Agent\(b work\)/);
});

/** A tasking agent whose `send` call continues a task it started, named under `to`. */
class Continuing extends Tasking {
  override readonly tools = { ...PLAIN_TOOLS, continuers: { send: "to" } };
}

test("an agent that ended before its process was lost is resumed by name in the next one", async (t) => {
  const r = await prompted(t, true, new Continuing());
  await r.says(
    taskStarted("a", { kind: "subagent", agentType: "explorer" }),
    taskEnded("a", { status: "completed" }),
  );
  await r.finish();
  r.plain.kill(); // the replies' tasks go with the process, what each task first was does not
  await settle();
  r.agent.next(call("send", { to: "a" }), say("Sent."));
  await r.session.submit("go on");
  await until("the next turn ended", () => r.agent.sessions.length === 2 && !r.session.busy);
  await settle();
  assert.deepEqual(
    r
      .recorded("step")
      .filter((step) => step.fold === texts.AGENTS_RESUMED)
      .map((step) => [step.title, step.agentType]),
    [["Resumed explorer(a work)", "explorer"]],
  );
});

test("a reply opened before a task ended or started is told of it when it asks", async (t) => {
  const r = await prompted(t, true, new Continuing());
  await r.says(taskStarted("a", { kind: "subagent", agentType: "explorer" }));
  await r.finish();
  // This reply opens while `a` runs, and before `b` is known at all.
  r.agent.next(say("Going on."), hold());
  await r.session.submit("go on");
  await until("the next turn holds", () => r.plain.holding);
  const send = (callId: string, to: string) =>
    ({
      type: "call_started",
      callId,
      toolName: "send",
      input: { to },
      parentCallId: null,
    }) as const;
  await r.says(send("c1", "a"), taskEnded("a", { status: "completed" }), send("c2", "a"));
  await r.says(
    taskStarted("b", { kind: "subagent", agentType: "explorer" }),
    taskEnded("b", { status: "completed" }),
    send("c3", "b"),
  );
  assert.deepEqual(
    r
      .recorded("step")
      .filter((step) => step.fold === texts.AGENTS_RESUMED)
      .map((step) => step.title),
    ["Resumed explorer(a work)", "Resumed explorer(b work)"],
  );
  await r.finish();
});

test("an agent that starts again under a new call gets no second launch line", async (t) => {
  const r = await prompted(t, true, new Continuing());
  await r.says(taskStarted("a", { kind: "subagent" }), taskEnded("a", { status: "completed" }));
  await r.finish();
  r.agent.next(say("Going on."), hold());
  await r.session.submit("go on");
  await until("the next turn holds", () => r.plain.holding);
  // This reply opened when `a` had started once.
  await r.says(
    { type: "call_started", callId: "c1", toolName: "delegate", input: {}, parentCallId: null },
    taskStarted("a", { kind: "subagent", callId: "c1", background: true }),
  );
  assert.deepEqual(
    r.recorded("task").filter((line) => line.details === BACKGROUND),
    [],
  );
  await r.finish();
});

test("the run of an agent a subagent waits for ends with it, though no line is its own", async (t) => {
  const r = await prompted(t);
  const delegate = (callId: string, parentCallId: string | null) =>
    ({ type: "call_started", callId, toolName: "delegate", input: {}, parentCallId }) as const;
  await r.says(
    delegate("c1", null),
    taskStarted("a", { kind: "subagent", callId: "c1", background: true }),
    delegate("c2", "c1"),
    taskStarted("b", { kind: "subagent", callId: "c2", run: "run-b" }),
  );
  assert.equal(r.session.agentRuns.isLive("run-b"), true);
  await r.says(taskEnded("b", { status: "completed", report: "found b" }));
  assert.deepEqual(r.session.agentRuns.end("run-b"), { outcome: "completed", report: "found b" });
  await r.finish();
});

test("a task with no description ends under the title its reply gave it", async (t) => {
  const r = await prompted(t);
  await r.says(
    {
      type: "call_started",
      callId: "c1",
      toolName: "run",
      input: { summary: "Fetch the page" },
      parentCallId: null,
    },
    taskStarted("a", { kind: "subagent", description: "", callId: "c1", background: true }),
  );
  await r.finish();
  // The next turn's reply holds no line of the task: the first one still does.
  r.agent.next(say("Going on."), hold());
  await r.session.submit("go on");
  await until("the next turn holds", () => r.plain.holding);
  await r.says(taskEnded("a", { status: "stopped" }));
  await r.finish();
  assert.match(r.w.shown(r.ref).join("\n"), /Agent "Fetch the page" stopped/);
});

test("a process gone leaves no task in the book when its lines are closed", async (t) => {
  const r = await prompted(t);
  await r.says(
    { type: "call_started", callId: "c1", toolName: "run", input: {}, parentCallId: null },
    taskStarted("a", { kind: "command", callId: "c1", background: true }),
  );
  await r.finish();
  const { book } = r.session as unknown as { book: { knows(taskId: string): boolean } };
  assert.equal(book.knows("a"), true);
  const known: boolean[] = [];
  const stop = TurnRenderer.prototype.stopRunning;
  t.mock.method(TurnRenderer.prototype, "stopRunning", function (this: TurnRenderer) {
    known.push(book.knows("a"));
    return stop.call(this);
  });
  r.plain.kill();
  await until("the lines are closed", () => known.length > 0);
  assert.deepEqual(known, [false]);
});

test("a chat whose replies take no steps gets the end as text", async (t) => {
  const r = await prompted(t, false);
  await r.says(taskStarted("a", { kind: "subagent" }), taskEnded("a", { status: "completed" }));
  assert.deepEqual(r.recorded("step"), []);
  assert.ok(
    r.w.chat.calls("text").some((c) => String(c.args[0]).includes('✓ Agent "a work" finished')),
  );
});

test("a command's end that lands in another reply than its line's is still a step", async (t) => {
  const r = await prompted(t);
  await r.says(
    { type: "call_started", callId: "c1", toolName: "run", input: {}, parentCallId: null },
    taskStarted("a", { kind: "command", callId: "c1" }),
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
  await r.says(
    taskEnded("a", { status: "completed", summary: 'Background command "a" completed' }),
  );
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

test("an agent that ends waiting on its own work in a finished reply keeps its line running", async (t) => {
  const r = await prompted(t, false);
  await r.says(
    taskStarted("a", { kind: "subagent" }),
    taskStarted("sleep", { kind: "command", parentTaskId: "a" }),
  );
  await r.finish();
  const line = () => r.w.shown(r.ref).join("\n");
  const running = line();
  await r.says(taskEnded("a", { status: "completed" }));
  assert.equal(line(), running, "the reply is not fed that end");
  await r.says(taskEnded("sleep"), taskEnded("a", { status: "completed" }));
  assert.notEqual(line(), running, "its final end closes the line");
});

test("an event no part of the session waits for is taken in one stretch", async (t) => {
  const { session, finish } = await prompted(t);
  await finish();
  const inner = session as unknown as {
    dispatch(event: SessionEvent): Promise<void>;
    readonly reports: { readonly held: readonly unknown[] };
  };
  const done = inner.dispatch(taskStarted("task-1", { kind: "command" }));
  assert.equal(
    inner.reports.held.length,
    1,
    "held for the next reply before a stop or a prompt can come",
  );
  await done;
});

/** A call of the agent's, as it starts. */
const started = (
  callId: string,
  toolName: string,
  input = {},
  parentCallId: string | null = null,
) => ({ type: "call_started", callId, toolName, input, parentCallId }) as const;

test("an agent resumed twice in one reply is named by its latest task", async (t) => {
  const r = await prompted(t, true, new Continuing());
  const run = (description: string, callId: string | null) =>
    taskStarted("a", { kind: "subagent", agentType: "explorer", description, callId });
  await r.says(run("first", null), taskEnded("a"), started("c1", "send", { to: "a" }));
  await r.says(run("second", "c1"), taskEnded("a"), started("c2", "send", { to: "a" }));
  assert.deepEqual(
    r
      .recorded("step")
      .filter((step) => step.fold === texts.AGENTS_RESUMED)
      .map((step) => step.title),
    ["Resumed explorer(first)", "Resumed explorer(second)"],
  );
});

test("an agent shown on a command's line, started again by a call, gets no launch line", async (t) => {
  const r = await prompted(t, true, new Continuing());
  await r.says(
    taskStarted("skill", { kind: "other", background: false }),
    taskStarted("a", { kind: "subagent", callId: "unseen", background: false }),
    taskEnded("a"),
    started("c1", "delegate"),
    taskStarted("a", { kind: "subagent", callId: "c1", background: true }),
  );
  assert.deepEqual(
    r.recorded("task").filter((line) => line.details === BACKGROUND),
    [],
  );
});

test("a step of an agent its call waits for hands the chat no list", async (t) => {
  const r = await prompted(t, true, new Continuing());
  await r.says(
    started("c1", "delegate"),
    taskStarted("a", { kind: "subagent", callId: "c1", background: false }),
  );
  const { thread } = r.session as unknown as { thread: { showRunning(list: unknown): void } };
  const list = t.mock.method(thread, "showRunning");
  await r.says(started("s1", "run", { summary: "one" }, "c1"));
  assert.equal(list.mock.callCount(), 0);
});
