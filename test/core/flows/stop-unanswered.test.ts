/**
 * `/stop` and two calls to the agent that may never answer. The context read of a turn's end: a stop
 * ends the wait (plan and bypass design, section 15, rule 21). A live setter of the model or the
 * effort: nothing ends it, and a bypass off does not wait for it (docs/limits.md).
 */
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { Capabilities } from "../../../src/agent/seam.ts";
import type { ThreadRef, TurnEndFields } from "../../../src/chat/seam.ts";
import { AsyncEvent } from "../../support/fake-clock.ts";
import { hold, say } from "../../support/plain-agent.ts";
import { settledTurn } from "../../support/settle.ts";
import { turnEnd } from "../sessions/tasking-world.ts";
import { MessagesWorld } from "./messages-world.ts";
import { BYPASS_MODE, type Gates, ModeAgent } from "./mode-agent.ts";

const LIMIT = { timeout: 20000 };

const JOB = { id: "job-1", schedule: "*/10 * * * *", recurring: true, prompt: "check" };

const SETTERS = [
  { call: "setModel", word: "/model big" },
  { call: "setEffort", word: "/effort full" },
] as const;

async function worldOf(t: TestContext, extra: Partial<Capabilities> = {}) {
  const agent = new ModeAgent({
    models: true,
    live: true,
    plan: true,
    words: { model: "model", effort: "effort" },
  });
  (agent as { capabilities: Capabilities }).capabilities = Object.freeze({
    ...agent.capabilities,
    ...extra,
  });
  // Before the world's own teardown, which a held call would leave waiting.
  t.after(() => agent.openGates());
  const world = await MessagesWorld.make(t, { agent });
  return { agent, world };
}

/** Whether `promise` settles without anything but what is already under way. */
async function within(promise: Promise<unknown>, rounds = 300): Promise<boolean> {
  let done = false;
  const over = () => {
    done = true;
  };
  void promise.then(over, over);
  for (let round = 0; !done && round < rounds; round += 1) await settledTurn();
  return done;
}

/** Holds `call` from now on. */
function held(agent: ModeAgent, call: keyof Gates): void {
  agent.gates[call] = new AsyncEvent();
}

const turnEnds = (world: MessagesWorld) =>
  world.chat.calls("showTurnEnd").map((call) => call.args[0] as TurnEndFields);

const session = (world: MessagesWorld, ref: ThreadRef) => {
  const live = world.sessions.get(ref.channel, ref.thread);
  assert.ok(live !== null, "the thread has a session");
  return live;
};

/** `/stop` typed in the thread, which has to be answered. */
async function stop(world: MessagesWorld, ref: ThreadRef): Promise<void> {
  assert.ok(await within(world.says("/stop", ref.thread)), "the stop is answered");
  await world.settle();
}

/** A message typed now runs: the thread is not held. */
async function runs(agent: ModeAgent, world: MessagesWorld, ref: ThreadRef): Promise<void> {
  void world.says("again", ref.thread);
  await world.settle(60);
  assert.ok(
    agent.sessions.some((s) => s.prompts.some((p) => p.content === "again")),
    "a later message runs",
  );
}

// --- the read of a turn's end -------------------------------------------------

test(
  "a /stop ends the wait of a turn-end read that is out: the end is drawn once, as last read",
  LIMIT,
  async (t) => {
    const { agent, world } = await worldOf(t);
    const ref = await world.opened("hello");
    const drawn = turnEnds(world).length;
    assert.equal(turnEnds(world).at(-1)?.contextPercent, 1);
    held(agent, "contextUsage");
    agent.next(say("Done."));
    await world.says("two", ref.thread);
    await world.settle();
    assert.equal(turnEnds(world).length, drawn, "the read is out");
    await stop(world, ref);
    assert.equal(turnEnds(world).length, drawn + 1);
    assert.equal(turnEnds(world).at(-1)?.contextPercent, 1);
    assert.equal(agent.sessions[0]?.closed, false, "the process is not ended");
    delete agent.gates.contextUsage;
    await runs(agent, world, ref);
    assert.equal(agent.sessions.length, 1);
  },
);

test("a run's card waits on the same read, which a /stop ends", LIMIT, async (t) => {
  const { agent, world } = await worldOf(t, { scheduledJobs: true });
  const ref = await world.opened("watch the build");
  const plain = world.agentSession();
  plain.emit({ type: "scheduled_jobs", jobs: [JOB] });
  plain.emit({ type: "scheduled_run_started" });
  plain.emit({ type: "text", text: "checking" });
  await world.settle();
  held(agent, "contextUsage");
  plain.emit(turnEnd(plain, "checked"));
  await world.settle();
  assert.equal(session(world, ref).busy, true, "the run's end waits on the read");
  await stop(world, ref);
  assert.equal(session(world, ref).busy, false);
  const card = world.shown(ref).find((text) => text.startsWith("Scheduled run"));
  assert.match(card ?? "", /checked[\s\S]*1% context/);
  assert.equal(plain.closed, false);
  delete agent.gates.contextUsage;
  await runs(agent, world, ref);
});

test("a turn-end read that starts after the /stop waits for a second one", LIMIT, async (t) => {
  const { agent, world } = await worldOf(t);
  agent.next(say("Working."), hold());
  const ref = await world.opened("hello");
  held(agent, "contextUsage");
  // Its answer waits for the reply's end, which waits on the read.
  void world.says("/stop", ref.thread);
  await world.settle(60);
  assert.equal(turnEnds(world).length, 0, "the read of the cut turn's end is out");
  await stop(world, ref);
  assert.equal(turnEnds(world).length, 1);
  delete agent.gates.contextUsage;
  await runs(agent, world, ref);
});

// --- a live setter ------------------------------------------------------------

for (const { call, word } of SETTERS) {
  test(
    `a ${call} that never answers holds later messages through a /stop, and no bypass off`,
    LIMIT,
    async (t) => {
      const { agent, world } = await worldOf(t);
      const ref = await world.opened("hello");
      await world.says("/bypass-permissions on", ref.thread);
      await world.settle();
      assert.equal(agent.recorded[0]?.current, BYPASS_MODE);
      held(agent, call);
      void world.says(word, ref.thread);
      await world.settle();
      await stop(world, ref);
      void world.says("again", ref.thread);
      await world.settle(60);
      assert.equal(agent.sessions[0]?.closed, false);
      assert.deepEqual(
        agent.sessions.flatMap((s) => s.prompts.map((p) => p.content)),
        ["hello"],
      );
      const off = world.says("/bypass-permissions off", ref.thread);
      assert.ok(await within(off), "the off is not held");
      assert.notEqual(agent.recorded[0]?.current, BYPASS_MODE);
      assert.equal(world.state.thread(ref.channel, ref.thread)?.bypass, false);
    },
  );
}
