/**
 * A hook failure that arrives with no reply open waits for the thread's next reply, which opens
 * with it; one that arrives in a turn goes to the line of its call, whichever reply holds it.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { SessionEvent } from "../../../src/agent/seam.ts";
import type { TaskUpdate } from "../../../src/chat/seam.ts";
import { HOOK_HELD } from "../../../src/core/texts.ts";
import { call, hold, PLAIN_CAPABILITIES, PlainAgent, say } from "../../support/plain-agent.ts";
import { settledTurn } from "../../support/settle.ts";
import { AskingWorld } from "../flows/asking-world.ts";
import { HoldWorld } from "../flows/hold-world.ts";

const failed = (callId: string | null): Extract<SessionEvent, { type: "hook_failed" }> => ({
  type: "hook_failed",
  hook: "SessionStart:startup",
  callId,
  line: "boom",
  text: "boom",
});

const lines = (world: AskingWorld): TaskUpdate[] =>
  world.chat.calls("task").map((c) => c.args[0] as TaskUpdate);

test("a failure between turns opens the next reply, before the turn's own lines", async (t) => {
  const agent = new PlainAgent();
  const world = await AskingWorld.make(t, { agent });
  const { session } = world.thread();
  agent.next(say("a"));
  await (await session.submit("first")).done.wait();
  const [plain] = agent.sessions;
  assert.ok(plain);
  plain.emit(failed(null));
  plain.emit(failed(null));
  await settledTurn();
  assert.deepEqual(lines(world), [], "no reply is open: nothing is written yet");
  agent.next(call("run", { command: "ls" }));
  await (await session.submit("second")).done.wait();
  const written = lines(world);
  const card = written.findLast((update) => update.id === "hook-0");
  assert.equal(card?.title, "SessionStart:startup hook failed ×2");
  assert.equal(card?.status, "error");
  assert.equal(written[0]?.id, "hook-0", "before the call of the turn");
  assert.ok(written.some((update) => update.name === "run"));
});

test("failures between turns are kept up to a cap, the same one counted once over", async (t) => {
  const agent = new PlainAgent();
  const world = await AskingWorld.make(t, { agent });
  const { session } = world.thread();
  agent.next(say("a"));
  await (await session.submit("first")).done.wait();
  const [plain] = agent.sessions;
  assert.ok(plain);
  for (let i = 0; i < HOOK_HELD + 50; i += 1) plain.emit(failed(null));
  await settledTurn();
  agent.next(call("run", { command: "ls" }));
  await (await session.submit("second")).done.wait();
  const card = lines(world).findLast((update) => update.id === "hook-0");
  assert.equal(card?.title, `SessionStart:startup hook failed ×${HOOK_HELD}`);
});

test("a failure of a call the running turn holds is a row of its line", async (t) => {
  const agent = new PlainAgent();
  const world = await AskingWorld.make(t, { agent });
  const { session } = world.thread();
  agent.next(
    call("run", { command: "ls" }, { hookFailed: { hook: "PreToolUse:run", text: "boom" } }),
  );
  await (await session.submit("go")).done.wait();
  const run = lines(world).findLast((update) => update.name === "run");
  assert.equal(run?.hookFailures?.length, 1);
  assert.equal(
    lines(world).some((update) => update.id === "hook-0"),
    false,
  );
});

/** A plain agent that runs background agents. */
class Background extends PlainAgent {
  override readonly capabilities = {
    ...PLAIN_CAPABILITIES,
    subagents: true,
    backgroundTasks: true,
  };
}

test("a failure of a call inside a background agent, after its turn ended, is a row of the agent's head in the reply that holds it", async (t) => {
  const agent = new Background();
  const world = await HoldWorld.make(t, { agent });
  agent.next(say("launching it"), hold());
  const ref = await world.opened("launch it");
  const process = world.process();
  process.emit({
    type: "call_started",
    callId: "toolu_A",
    toolName: "delegate",
    input: {},
    parentCallId: null,
  });
  process.emit({
    type: "task_started",
    taskId: "task-1",
    kind: "subagent",
    taskType: null,
    description: "Fix the fold",
    callId: "toolu_A",
    agentType: "implementer",
    effort: null,
    background: true,
    parentTaskId: null,
  });
  process.emit({
    type: "call_ended",
    callId: "toolu_A",
    isError: false,
    output: null,
    images: [],
    fileChange: null,
    model: null,
    parentCallId: null,
  });
  process.release();
  await world.settle();
  // The turn is over and the agent runs on: its own call, and the hook that failed on it.
  process.emit({
    type: "call_started",
    callId: "toolu_C",
    toolName: "run",
    input: { command: "ls" },
    parentCallId: "toolu_A",
  });
  process.emit({ ...failed("toolu_C"), hook: "PreToolUse:run" });
  await world.settle();
  const written = world.chat.calls("task").map((c) => c.args[0] as TaskUpdate);
  const head = written.findLast((update) => update.id === "toolu_A");
  assert.deepEqual(
    head?.hookFailures?.map((row) => row.title),
    ["PreToolUse:run hook failed"],
  );
  assert.equal(
    written.some((update) => update.id.startsWith("hook-")),
    false,
    "no card of the thread",
  );
  assert.ok(ref);
});
