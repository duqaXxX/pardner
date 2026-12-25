/**
 * A chat whose thread has no `showRunning` draws no list of what still runs: the core builds none
 * for it and keeps nothing that only the list reads. What else follows the same tasks still shows.
 */
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { Capabilities } from "../../../src/agent/seam.ts";
import { TaskBook } from "../../../src/core/sessions/task-book.ts";
import {
  hold,
  PLAIN_CAPABILITIES,
  PlainAgent,
  type PlainSession,
  say,
} from "../../support/plain-agent.ts";
import { settle, taskEnded, taskStarted } from "../../support/task-events.ts";
import { AskingWorld } from "../flows/asking-world.ts";

class Background extends PlainAgent {
  override readonly capabilities: Capabilities = {
    ...PLAIN_CAPABILITIES,
    backgroundTasks: true,
    subagents: true,
  };
}

test("a chat with no list of what still runs is built none, and the activity line still follows the tasks", async (t: TestContext) => {
  const list = t.mock.method(
    TaskBook.prototype as unknown as { runningList(): unknown },
    "runningList",
  );
  const agent = new Background();
  const w = await AskingWorld.make(t, { agent, noRunningList: true, activityLine: true });
  const { session } = w.thread();
  agent.next(say("Started."), hold());
  await session.submit("start it");
  await settle(() => agent.sessions[0]?.holding === true);
  const plain = agent.sessions[0] as PlainSession;
  // A command and a subagent that outlive the turn, and a call the subagent makes.
  plain.emit(taskStarted("watch", { kind: "command" }));
  plain.emit(taskStarted("helper", { kind: "subagent", callId: "call-helper" }));
  plain.emit({
    type: "call_started",
    callId: "call-inside",
    toolName: "run",
    input: { command: "ls" },
    parentCallId: "call-helper",
  });
  await settle();
  // Only the list reads these: with no list nothing is recorded in them.
  const { book: kept } = session as unknown as {
    book: { agentCalls: Map<string, string>; steps: Map<string, unknown> };
  };
  assert.deepEqual([kept.agentCalls.size, kept.steps.size], [0, 0]);
  plain.release();
  await settle(() => !session.busy);
  await settle();
  assert.notEqual(session.runningKinds, "", "both tasks still run");
  const before = w.chat.calls("showActivity").length;
  plain.emit(taskEnded("watch"));
  plain.emit(taskEnded("helper"));
  await settle(() => session.runningKinds === "");
  await settle();
  assert.equal(session.runningKinds, "");
  assert.ok(w.chat.calls("showActivity").length > before, "the status follows the tasks' ends");
  assert.equal(list.mock.callCount(), 0);
});
