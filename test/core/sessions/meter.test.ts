/** The meter of a session: what it runs on, and what it forgets or keeps of it. */
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { AgentSession, Capabilities } from "../../../src/agent/seam.ts";
import type { ThreadRef } from "../../../src/chat/seam.ts";
import { type MeterHost, SessionMeter } from "../../../src/core/sessions/meter.ts";
import type { Place } from "../../../src/core/sessions/place.ts";
import { Cancelled } from "../../../src/core/sessions/tasks.ts";
import { UsageCache } from "../../../src/core/turn-end.ts";
import { AsyncEvent } from "../../support/fake-clock.ts";
import { ticked } from "../../support/memory-chat/marking.ts";
import {
  hold,
  PLAIN_CAPABILITIES,
  PLAIN_MODELS,
  PlainAgent,
  plainModel,
  saved,
  say,
  spend,
} from "../../support/plain-agent.ts";
import { settledTurn } from "../../support/settle.ts";
import { taskStarted } from "../../support/task-events.ts";
import { AskingWorld } from "../flows/asking-world.ts";
import { HoldWorld } from "../flows/hold-world.ts";
import { ModeAgent, type ModeAgentOptions } from "../flows/mode-agent.ts";

const LIMIT = { timeout: 8000 };
const WORDS = { model: "model", effort: "effort" };

async function worldOf(
  t: TestContext,
  options: ModeAgentOptions = {},
  over: Partial<Capabilities> = {},
) {
  const agent = new ModeAgent({ models: true, live: true, words: WORDS, ...options });
  (agent as { capabilities: Capabilities }).capabilities = Object.freeze({
    ...agent.capabilities,
    ...over,
  });
  const world = await HoldWorld.make(t, { agent });
  return { world, agent };
}

/** The process of the thread that runs now. */
function processOf(agent: ModeAgent) {
  const process = agent.sessions.at(-1);
  if (process === undefined) throw new Error("no process");
  return process;
}

const turnEnd = (world: HoldWorld) =>
  world.chat.calls("showTurnEnd").at(-1)?.args[0] as {
    sessionCost: number | null;
    advisor: string | null;
  };

/** The line of `/status` that starts with `name`. */
const statusLine = async (world: HoldWorld, ref: ThreadRef, name: string) =>
  (await world.session(ref).status()).split("\n").find((line) => line.startsWith(`${name}: `));

const meterIn = (session: unknown) => (session as { meter: SessionMeter }).meter;

/** The meter of the thread's session, for a step a test calls in a state the world set up. */
const meterOf = (world: HoldWorld, ref: ThreadRef) => meterIn(world.session(ref));

/** Counts the context reads asked of the running process from here on. */
function countReads(agent: ModeAgent) {
  const process: AgentSession = processOf(agent);
  const read = process.contextUsage.bind(process);
  const counted = { reads: 0 };
  process.contextUsage = () => {
    counted.reads += 1;
    return read();
  };
  return counted;
}

test("the cost a lost process told is not told of the one after it", LIMIT, async (t) => {
  const { world, agent } = await worldOf(t);
  agent.next(say("one"), spend(1.5));
  const ref = await world.opened("hello");
  assert.equal(turnEnd(world).sessionCost, 1.5, "precondition: the cost is told");
  processOf(agent).kill();
  await world.settle();
  agent.next(say("two"));
  await world.says("again", ref.thread);
  await world.settle();
  assert.equal(agent.sessions.length, 2, "precondition: a new process ran the second turn");
  assert.equal(turnEnd(world).sessionCost, null);
});

test(
  "the model a start chose is the owner's own: the same model word sets nothing again",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    world.useDefaults({ model: "big" });
    const gate = new AsyncEvent();
    agent.gates.setModel = gate;
    agent.next(say("hi"));
    const opening = world.opened("hello");
    await world.settle();
    // The agent reports the switch while the start still sets the model: learned, not chosen.
    processOf(agent).emit({ type: "model_changed", model: "big-2" });
    await world.settle();
    gate.set();
    const ref = await opening;
    assert.deepEqual(await world.prompts(), ["hello"]);
    assert.deepEqual(agent.recorded.at(-1)?.models, ["big"], "precondition: the start set it");
    await world.says("/model big", ref.thread);
    await world.settle();
    assert.deepEqual(agent.recorded.at(-1)?.models, ["big"]);
  },
);

test(
  "the line on a lost plan mode names no model when the last one reported is not listed",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t, { plan: true });
    agent.next(say("hi"), saved("saved-1", 1));
    const ref = await world.opened("hello");
    await world.says("/plan on", ref.thread);
    await world.settle();
    processOf(agent).emit({ type: "model_changed", model: "unlisted-9" });
    await world.settle();
    const before = world.chat.calls("tell").length;
    processOf(agent).kill();
    await world.settle();
    const told = world.chat.calls("tell").slice(before);
    assert.equal(told.length, 1, "precondition: the loss is told");
    const options = told[0]?.args[1] as { settings?: unknown } | undefined;
    assert.equal(options?.settings, undefined);
  },
);

test(
  "a change of effort that names no level leaves the effort said as the default",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t, {}, { effortDefault: null });
    const ref = await world.opened("hello");
    processOf(agent).emit({ type: "model_changed", model: "big-2" });
    await world.settle();
    assert.equal(await statusLine(world, ref, "Effort"), undefined, "precondition: not known");
    processOf(agent).emit({ type: "effort_changed", level: null });
    await world.settle();
    assert.equal(await statusLine(world, ref, "Effort"), `Effort: ${ticked("default")}`);
  },
);

test("a turn that never went to the model keeps the model a word just set", LIMIT, async (t) => {
  const { world, agent } = await worldOf(t);
  const ref = await world.opened("hello");
  // As Claude Code after `/model`: the context usage names the old model until a request is made.
  processOf(agent).contextUsage = async () => ({ model: "plain-default", percentage: 5 });
  await world.says("/model big", ref.thread);
  await world.settle();
  const set = await statusLine(world, ref, "Model");
  await world.says("/count one two", ref.thread);
  await world.settle();
  assert.ok((await world.prompts()).includes(":count one two"), "precondition: the command ran");
  assert.equal(await statusLine(world, ref, "Model"), set);
});

test(
  "an effort the live session rejects is stored all the same, for the next start",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    const ref = await world.opened("hello");
    const live: AgentSession = processOf(agent);
    live.setEffort = async () => {
      throw new Error("rejected");
    };
    await world.says("/effort full", ref.thread);
    await world.settle();
    assert.equal(world.stored(ref)?.effort, "full");
  },
);

test(
  "a level the model lists and the agent does not know is set live as the default",
  LIMIT,
  async (t) => {
    const efforts = [...PLAIN_CAPABILITIES.effortLevels, "turbo"];
    const { world, agent } = await worldOf(t, {
      models: [plainModel("default", { isDefault: true, efforts })],
    });
    const ref = await world.opened("hello");
    await world.says("/effort turbo", ref.thread);
    await world.settle();
    assert.deepEqual(agent.recorded.at(-1)?.efforts, [null]);
  },
);

test(
  "the turn end of a session closing asks the agent nothing of the advisor",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t, { advisor: true });
    const ref = await world.opened("hello");
    await world.says("/advisor big", ref.thread);
    await world.settle();
    agent.next(say("Half"), hold());
    await world.says("again", ref.thread);
    await world.settle();
    const ends = world.chat.calls("showTurnEnd").length;
    // The advisor's tool is turned off while the turn runs: a read would now say none.
    agent.advisorOff = true;
    await world.session(ref).close();
    await world.settle();
    assert.equal(
      world.chat.calls("showTurnEnd").length,
      ends + 1,
      "precondition: the cut end drew",
    );
    assert.ok(turnEnd(world).advisor !== null);
  },
);

test("no advisor read before one was asked for does not say the tool is off", LIMIT, async (t) => {
  const { world, agent } = await worldOf(t, { advisor: true });
  const ref = await world.opened("hello");
  // The first turn read none, from a process asked to run none. The one after the word fails.
  processOf(agent).advisor = async () => {
    throw new Error("unreadable");
  };
  await world.says("/advisor big", ref.thread);
  await world.settle();
  const session = world.session(ref);
  await session.close();
  assert.equal(session.connected, false, "precondition: the process was closed");
  assert.equal(session.settings().advisor, "big");
});

test("the context is read for a later stop between turns, under background work, once", async () => {
  let reads = 0;
  const client = {
    contextUsage: async () => {
      reads += 1;
      return { model: null, percentage: null };
    },
  };
  const state = { busy: true, running: "1 shell" };
  const meter = new SessionMeter(
    { where: "chan-1/msg-1" } as unknown as Place,
    {
      client: () => client,
      busy: () => state.busy,
      runningKindsOf: () => state.running,
    } as unknown as MeterHost,
  );
  meter.keepContext();
  assert.equal(reads, 0, "none while a turn runs");
  state.busy = false;
  state.running = "";
  meter.keepContext();
  assert.equal(reads, 0, "none with no background work");
  state.running = "1 shell";
  meter.keepContext();
  meter.keepContext();
  assert.equal(reads, 1, "one, however often it is asked");
});

test("each turn that ends under background work reads the context again", LIMIT, async (t) => {
  const { world, agent } = await worldOf(t, {}, { backgroundTasks: true });
  agent.next(say("Started."), hold());
  const ref = await world.opened("start it");
  const counted = countReads(agent);
  processOf(agent).emit(taskStarted("watch", { kind: "command" }));
  await world.settle();
  processOf(agent).release();
  await world.settle();
  assert.equal(counted.reads, 1, "precondition: one as the turn ends under the task");
  agent.next(say("two"));
  await world.says("again", ref.thread);
  await world.settle();
  assert.equal(counted.reads, 2);
});

test("a turn-end message whose read is cancelled is not built without it", LIMIT, async (t) => {
  const { world } = await worldOf(t);
  const ref = await world.opened("hello");
  const cancel = new AbortController();
  cancel.abort(new Cancelled());
  await assert.rejects(meterOf(world, ref).readTurnEnd(cancel.signal, true, null), Cancelled);
});

test(
  "a turn's cost is noted on the usage limits for an account with no plan alone",
  LIMIT,
  async (t) => {
    for (const [plan, noted] of [
      ["Max", []],
      [null, [1.5]],
    ] as const) {
      const usage = new UsageCache(async () => ({ session: null, week: null, account: null }));
      const noteCost = t.mock.method(usage, "noteCost");
      const agent = new PlainAgent({ usageLimits: true, account: { name: "owner", plan } });
      const world = await AskingWorld.make(t, { agent, usage });
      const { session } = world.thread();
      agent.next(say("done"), spend(1.5));
      await (await session.submit("hello")).done.wait();
      assert.deepEqual(
        noteCost.mock.calls.map((call) => call.arguments[0]),
        noted,
        `plan ${plan}`,
      );
    }
  },
);

test(
  "once the usage names the model a word set, a later model in the usage is the one said",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    const ref = await world.opened("hello");
    let model = "big-2";
    processOf(agent).contextUsage = async () => ({ model, percentage: 5 });
    await world.says("/model big", ref.thread);
    await world.settle();
    const set = await statusLine(world, ref, "Model");
    // The agent moves on its own and says nothing of it: the usage alone tells.
    model = "plain-default";
    assert.equal(set, "Model: `Big 2`");
    assert.equal(await statusLine(world, ref, "Model"), "Model: `plain-default`");
  },
);

test(
  "a turn-end message's settings follow the model it names when its read is not the one kept",
  LIMIT,
  async (t) => {
    const agent = new PlainAgent({ models: PLAIN_MODELS });
    const world = await AskingWorld.make(t, { agent });
    // Opened with no start choice: the settings can name the model from the usage alone.
    const { session } = world.thread();
    agent.next(say("done"));
    await (await session.submit("hello")).done.wait();
    const meter = meterIn(session);
    const [process] = agent.sessions;
    assert.ok(process !== undefined);
    // A compaction lands while the read is on its way: the read names the model, and none is kept.
    process.contextUsage = async () => {
      meter.forgetContext();
      return { model: "small-1", percentage: 5 };
    };
    const { fields } = await meter.turnEndData(null);
    assert.equal(fields.settings?.model, "small");
  },
);

test(
  "/status says the thread as the context answers: a message held right behind it is not on it",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    agent.next(say("hi"));
    const ref = await world.opened("hello");
    const own = processOf(agent);
    // Another session works in the folder, so the thread's next message is held.
    await world.busy();
    const gate = new AsyncEvent();
    t.after(() => gate.set());
    const read = own.contextUsage.bind(own);
    let asked = false;
    own.contextUsage = async () => {
      asked = true;
      await gate.wait();
      return read();
    };
    const status = world.session(ref).status();
    for (let turns = 0; turns < 100 && !asked; turns += 1) await settledTurn();
    gate.set();
    // As close behind the answer as the lines can still be written first.
    for (let tick = 0; tick < 3; tick += 1) await Promise.resolve();
    const sent = world.says("go", ref.thread);
    assert.match(await status, /^Now: idle$/m);
    await world.asked("hold", ref);
    await world.answerHold(ref, false);
    await sent;
  },
);
