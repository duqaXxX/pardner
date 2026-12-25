// With nothing to remove, a stop and a move to the terminal go on in the stretch that looked: no
// later step, a prompt's or a record's, can come between.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { TurnRenderer } from "../../../src/core/reply/renderer.ts";
import { hold, type PlainAgent, type PlainStep, say } from "../../support/plain-agent.ts";
import { settledTurn } from "../../support/settle.ts";
import { AskingWorld } from "../flows/asking-world.ts";

/** A thread whose turn runs, with no request and no hold open; `said` first, when the turn speaks. */
async function running(t: TestContext, ...said: readonly PlainStep[]) {
  const world = await AskingWorld.make(t);
  const { session } = world.thread();
  const agent = world.agent as PlainAgent;
  agent.next(...said, hold());
  await session.submit("work");
  for (let round = 0; round < 200 && !agent.sessions[0]?.holding; round += 1) await settledTurn();
  const [plain] = agent.sessions;
  assert.ok(plain?.holding, "the turn runs");
  return { world, session, plain };
}

test("/stop with no open request interrupts in the stretch that denies the requests", async (t) => {
  const { world, session, plain } = await running(t);
  const order: string[] = [];
  const denyAll = world.approvals.denyAll.bind(world.approvals);
  t.mock.method(world.approvals, "denyAll", (channel: string, thread: string) => {
    queueMicrotask(() => order.push("a later step"));
    return denyAll(channel, thread);
  });
  const interrupt = plain.interrupt.bind(plain);
  t.mock.method(plain, "interrupt", () => {
    order.push("interrupt");
    return interrupt();
  });
  await session.stop();
  assert.deepEqual(order.slice(0, 2), ["interrupt", "a later step"]);
});

test("/stop interrupts the agent in the stretch that tells the reply of the stop", async (t) => {
  const { session, plain } = await running(t, say("On it."));
  const order: string[] = [];
  const stopAsked = TurnRenderer.prototype.stopAsked;
  t.mock.method(TurnRenderer.prototype, "stopAsked", function (this: TurnRenderer) {
    queueMicrotask(() => order.push("a later step"));
    stopAsked.call(this);
  });
  const interrupt = plain.interrupt.bind(plain);
  t.mock.method(plain, "interrupt", () => {
    order.push("interrupt");
    return interrupt();
  });
  await session.stop();
  assert.deepEqual(order.slice(0, 2), ["interrupt", "a later step"]);
});

test("/terminal with no hold open reads the session in the stretch that looked for one", async (t) => {
  const { world, session } = await running(t);
  const order: string[] = [];
  const cancel = world.holds.cancel.bind(world.holds);
  t.mock.method(world.holds, "cancel", (channel: string, thread: string) => {
    queueMicrotask(() => order.push("a later step"));
    return cancel(channel, thread);
  });
  // The first read of the move's path after the hold: the open requests' messages.
  const pendingIn = world.approvals.pendingIn.bind(world.approvals);
  t.mock.method(world.approvals, "pendingIn", (channel: string, thread: string) => {
    order.push("the requests read");
    return pendingIn(channel, thread);
  });
  assert.equal(await session.moveToTerminal(), "cut");
  assert.deepEqual(order.slice(0, 2), ["the requests read", "a later step"]);
});
