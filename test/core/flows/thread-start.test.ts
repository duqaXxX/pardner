/**
 * A thread's start over the memory chat: nothing is asked, and the first prompt goes out with the
 * model, the effort and the mode that the channel's defaults give. What the start applies to the live session and in which order, the choice a
 * session keeps until its first prompt is queued (a stop or a hold's Cancel before it drops the
 * client, not the choice), and what a restart leaves behind. The agent is the plain one with
 * models and the modes of `ModeAgent`, which records what the core did to its processes.
 * `live: false` is an agent that changes an effort only by starting another process, and the
 * blocks that read that second process run twice: with the effort set live there is no reconnect,
 * so the blocks that hold the start between the effort and the prompt hold `setEffort` instead.
 */
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { SessionMode } from "../../../src/chat/seam.ts";
import { ThreadSession } from "../../../src/core/sessions/session.ts";
import * as texts from "../../../src/core/texts.ts";
import { AsyncEvent } from "../../support/fake-clock.ts";
import { OWNER } from "../../support/memory-chat.ts";
import { hold, PLAIN_MODELS, PlainAgent } from "../../support/plain-agent.ts";
import { HoldWorld, type HoldWorldOptions } from "./hold-world.ts";
import { BYPASS_MODE, ModeAgent, PLAN_MODE } from "./mode-agent.ts";

const LIMIT = { timeout: 8000 };

/** What a start is given: the channel's defaults, each field `default` or `normal` when left out. */
interface Settings {
  readonly model?: string;
  readonly effort?: string;
  readonly mode?: SessionMode;
}

const CHOICE: Settings = { model: "big", effort: "full", mode: "bypass" };

/** The owner's first message in a channel whose defaults are `settings` over its own. */
function saying(world: HoldWorld, text: string, settings: Settings) {
  world.useDefaults(settings);
  return world.says(text);
}

/** The first message of a new thread of a channel whose defaults are `settings`. */
function openedWith(world: HoldWorld, text: string, settings: Settings) {
  world.useDefaults(settings);
  return world.opened(text);
}

/** The private member a test calls to lose a session's process, as a reader crash does. */
interface Internals {
  dropClient(): Promise<void>;
}

/** An error with the given name, which is how the daemon names a failure to the owner. */
function failure(name: string, message: string): Error {
  return Object.assign(new Error(message), { name });
}

async function worldOf(t: TestContext, live = true, options: HoldWorldOptions = {}, plan = false) {
  const agent = new ModeAgent({ models: true, live, plan });
  const world = await HoldWorld.make(t, { agent, ...options });
  return { world, agent };
}

/**
 * A first message of a new thread of the main channel, handed over by hand so the thread is known
 * before the message ends: the thread, and the message still going.
 */
function starting(world: HoldWorld, text = "hello", settings?: Settings) {
  if (settings !== undefined) world.useDefaults(settings);
  const ref = world.chat.openThread(world.channel, text);
  const sending = world.send({
    ref,
    id: ref.thread,
    topLevel: true,
    text,
  });
  return { ref, sending };
}

const noSetup = (world: HoldWorld) => {
  assert.equal(world.questions.filter((type) => type === "setup").length, 0);
  assert.deepEqual(world.open("setup"), []);
};

// --- Nothing is asked

test("a prompt in the channel asks nothing and is sent at once", LIMIT, async (t) => {
  const { world } = await worldOf(t);
  const { ref } = await world.says("hello");
  await world.says("second", ref.thread);
  assert.deepEqual(await world.prompts(), ["hello", "second"]);
  noSetup(world);
  assert.ok(!world.shown(ref).some((line) => line.startsWith("Model:")));
  assert.ok(!world.shown(ref).includes("Set up this session"));
  assert.equal(world.session(ref).startChoice, null, "kept until the first prompt, then dropped");
});

test("a message with files and a top level passthrough ask nothing either", LIMIT, async (t) => {
  const { world } = await worldOf(t);
  const ref = world.chat.openThread(world.channel, "snippet");
  await world.send({
    ref,
    id: "m-1",
    topLevel: true,
    text: "snippet",
    content: async () => "snippet\nhello\n",
  });
  await world.says("/echo hello");
  assert.deepEqual(await world.prompts(), ["snippet\nhello\n", ":echo hello"]);
  noSetup(world);
});

test("a start with nothing set changes nothing", LIMIT, async (t) => {
  const { world, agent } = await worldOf(t);
  agent.next(hold()); // the first turn does not end
  const { ref } = await world.says("hello");
  await world.settle();
  assert.deepEqual(await world.prompts(), ["hello"]);
  assert.equal(agent.sessions.length, 1);
  assert.deepEqual(agent.recorded[0]?.models, []);
  assert.deepEqual(agent.recorded[0]?.modes, []);
  assert.deepEqual(agent.recorded[0]?.efforts, []);
  assert.equal(agent.sessions[0]?.options.effort, null);
  const stored = world.stored(ref);
  assert.equal(stored?.bypass, null, "normal stores no explicit off");
  assert.equal(stored?.effort, null);
});

// --- What the settings and the defaults give

test(
  "the settings apply model, effort and bypass, reconnecting for the effort",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t, false);
    const ref = await openedWith(world, "hello", CHOICE);
    assert.equal(agent.sessions.length, 2); // reconnected once, for the effort
    const [first, second] = agent.sessions;
    assert.equal(second?.options.effort, "full");
    assert.deepEqual(agent.recorded[1]?.models, ["big"]);
    assert.deepEqual(agent.recorded[1]?.modes, [BYPASS_MODE]);
    assert.deepEqual(
      second?.prompts.map((p) => p.content),
      ["hello"],
    );
    assert.deepEqual(first?.prompts, []);
    assert.ok(first?.closed, "the effort reconnect closed the first process");
    const stored = world.stored(ref);
    assert.equal(stored?.bypass, true);
    assert.equal(stored?.effort, "full");
  },
);

test("the settings apply model, effort and bypass with a live effort change", LIMIT, async (t) => {
  const { world, agent } = await worldOf(t, true);
  const ref = await openedWith(world, "hello", CHOICE);
  assert.equal(agent.sessions.length, 1); // the effort went to the live session
  assert.deepEqual(agent.recorded[0]?.efforts, ["full"]);
  assert.equal(agent.sessions[0]?.options.effort, null); // started before the choice
  assert.deepEqual(agent.recorded[0]?.models, ["big"]);
  assert.deepEqual(agent.recorded[0]?.modes, [BYPASS_MODE]);
  assert.deepEqual(await world.prompts(), ["hello"]);
  assert.equal(agent.sessions[0]?.closed, false);
  const stored = world.stored(ref);
  assert.equal(stored?.bypass, true);
  assert.equal(stored?.effort, "full");
});

test("the first prompt is sent once the model change has settled", LIMIT, async (t) => {
  const { world, agent } = await worldOf(t);
  // The agent changes the model with a turn of its own: a prompt sent before that turn ends would
  // run on the old model.
  const gate = new AsyncEvent();
  agent.gates.setModel = gate;
  const { sending } = starting(world, "hello", { model: "big" });
  await world.settle();
  assert.deepEqual(agent.recorded.at(-1)?.models, ["big"]);
  assert.deepEqual(await world.prompts(), []);
  gate.set();
  await sending;
  assert.deepEqual(await world.prompts(), ["hello"]);
});

test(
  "a model that takes no effort reads the effort as default; a level of the model is kept",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    const small = await openedWith(world, "hello", { model: "small", effort: "full" });
    assert.equal(world.stored(small)?.effort, null);
    assert.deepEqual(agent.recorded[0]?.efforts, []);
    assert.deepEqual(agent.recorded[0]?.models, ["small"]);
    const big = await openedWith(world, "again", { model: "big", effort: "brief" });
    assert.equal(world.stored(big)?.effort, "brief");
    assert.deepEqual(agent.recorded[1]?.efforts, ["brief"]);
  },
);

test("a model or effort the agent does not list reads as default", LIMIT, async (t) => {
  const { world, agent } = await worldOf(t);
  const ref = await openedWith(world, "hello", { model: "gone", effort: "turbo" });
  assert.deepEqual(agent.recorded[0]?.models, []);
  assert.deepEqual(agent.recorded[0]?.efforts, []);
  assert.equal(world.stored(ref)?.effort, null);
  assert.deepEqual(await world.prompts(), ["hello"]);
});

test("plan is applied before the first turn and stored nowhere", LIMIT, async (t) => {
  const { world, agent } = await worldOf(t, true, {}, true);
  const ref = await openedWith(world, "hello", { mode: "plan" });
  assert.deepEqual(agent.recorded[0]?.modes, [PLAN_MODE]);
  assert.equal(world.session(ref).planning, true);
  assert.equal(world.stored(ref)?.bypass, null);
  assert.deepEqual(await world.prompts(), ["hello"]);
});

test("a mode the agent has no word for reads as normal", LIMIT, async (t) => {
  const { world, agent } = await worldOf(t); // no plan mode
  const ref = await openedWith(world, "hello", { mode: "plan" });
  assert.deepEqual(agent.recorded[0]?.modes, []);
  assert.equal(world.session(ref).planning, false);
  const plain = new PlainAgent({ models: PLAIN_MODELS }); // no bypass mode
  const bare = await HoldWorld.make(t, { agent: plain });
  const other = await openedWith(bare, "hello", { mode: "bypass" });
  assert.equal(bare.stored(other)?.bypass, null);
  assert.deepEqual(await bare.prompts(), ["hello"]);
});

test(
  "the channel's defaults apply, and a change of them is read by the next thread alone",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    world.state.setDefaults(world.channel, { model: "big", effort: "full", mode: "bypass" });
    const own = await world.opened("hello");
    assert.deepEqual(agent.recorded[0]?.models, ["big"]);
    assert.equal(world.stored(own)?.effort, "full");
    assert.equal(world.stored(own)?.bypass, true);
    world.useDefaults({ effort: "brief" });
    const next = await world.opened("again");
    assert.deepEqual(agent.recorded[1]?.models, ["big"]); // the default's model
    assert.equal(world.stored(next)?.effort, "brief");
    assert.equal(world.stored(next)?.bypass, true);
    assert.equal(world.stored(own)?.effort, "full", "the thread already started keeps its own");
    world.useDefaults({ mode: "normal" });
    const normal = await world.opened("third");
    assert.equal(world.stored(normal)?.bypass, null, "normal stores nothing");
    assert.deepEqual(agent.recorded[2]?.modes, []);
  },
);

test("a default model the agent dropped since reads as default", LIMIT, async (t) => {
  const { world, agent } = await worldOf(t);
  world.state.setDefaults(world.channel, { model: "retired", effort: "full", mode: "normal" });
  const ref = await world.opened("hello");
  assert.deepEqual(agent.recorded[0]?.models, []);
  // The level is read against the default model, which takes it.
  assert.equal(world.stored(ref)?.effort, "full");
});

test("two channels start with their own defaults at the same time", LIMIT, async (t) => {
  const { world, agent } = await worldOf(t);
  world.state.setDefaults(world.channel, { model: "big", effort: "full", mode: "normal" });
  world.state.setDefaults(world.elsewhere, { model: "small", effort: "default", mode: "bypass" });
  await Promise.all([world.says("here"), world.says("there", undefined, world.elsewhere)]);
  await world.settle();
  const byModel = (model: string) => agent.recorded.find((one) => one.models.includes(model));
  assert.deepEqual(byModel("big")?.efforts, ["full"]);
  assert.deepEqual(byModel("big")?.modes, []);
  assert.deepEqual(byModel("small")?.efforts, []);
  assert.deepEqual(byModel("small")?.modes, [BYPASS_MODE]);
  assert.deepEqual((await world.prompts()).sort(), ["here", "there"]);
});

// --- A stop or a Cancel before the first turn

/**
 * A start with an effort and bypass, held in the window in which the choice is applied but nothing
 * is sent yet: at the reconnect's process start, or with the effort set live at `setEffort`.
 */
async function startedAndHeld(world: HoldWorld, agent: ModeAgent, live: boolean) {
  const gate = new AsyncEvent();
  if (live) agent.gates.setEffort = gate;
  else agent.gates.start = gate;
  const { ref, sending } = starting(world, "hello", { effort: "full", mode: "bypass" });
  await world.settle();
  return { ref, sending, gate };
}

/** What a start that a stop cut leaves: nothing sent, `Not sent.` told, nothing stored. */
async function assertCancelled(world: HoldWorld, ref: { channel: string; thread: string }) {
  assert.deepEqual(await world.prompts(), []);
  assert.equal(world.shown(ref).filter((line) => line === texts.NOT_SENT).length, 1);
  const stored = world.stored(ref);
  assert.equal(stored?.bypass, null);
  assert.equal(stored?.effort, null);
}

for (const live of [false, true]) {
  const how = live ? " with a live effort change" : "";

  test(`stop while the start settles cancels${how}`, LIMIT, async (t) => {
    const { world, agent } = await worldOf(t, live);
    const { ref, sending, gate } = await startedAndHeld(world, agent, live);
    await world.says("/stop", ref.thread);
    await world.settle();
    assert.ok(!world.shown(ref).includes(texts.NOTHING_TO_STOP_THREAD));
    gate.set();
    await sending;
    await world.settle();
    await assertCancelled(world, ref);
  });

  test(`a channel stop while the start settles cancels${how}`, LIMIT, async (t) => {
    const { world, agent } = await worldOf(t, live);
    const { ref, sending, gate } = await startedAndHeld(world, agent, live);
    await world.says("/stop");
    await world.settle();
    assert.ok(!world.chat.texts(world.channel).includes(texts.NOTHING_TO_STOP));
    gate.set();
    await sending;
    await world.settle();
    await assertCancelled(world, ref);
  });

  test(
    `a drain while the start settles sends nothing and tells the restart${how}`,
    LIMIT,
    async (t) => {
      const { world, agent } = await worldOf(t, live);
      const { ref, sending, gate } = await startedAndHeld(world, agent, live);
      const cutShort = new AbortController();
      cutShort.abort();
      await world.sessions.drain(cutShort.signal);
      gate.set();
      await sending;
      await world.settle();
      assert.deepEqual(await world.prompts(), []);
      assert.ok(world.shown(ref).some((line) => line.startsWith(texts.RESTARTING)));
    },
  );

  test(`a reply after a stopped start applies the kept choice again${how}`, LIMIT, async (t) => {
    const { world, agent } = await worldOf(t, live);
    const { ref, sending, gate } = await startedAndHeld(world, agent, live);
    await world.says("/stop", ref.thread);
    gate.set();
    await sending;
    await world.settle();
    await assertCancelled(world, ref);
    assert.equal(world.session(ref).startChoice?.effort, "full", "the choice outlived the stop");
    delete agent.gates.start;
    delete agent.gates.setEffort;
    await world.says("again", ref.thread);
    await world.settle();
    assert.deepEqual(await world.prompts(), ["again"]);
    const last = agent.recorded.at(-1);
    assert.deepEqual(last?.modes, [BYPASS_MODE]);
    if (live) assert.deepEqual(last?.efforts, ["full"]);
    else assert.equal(agent.sessions.at(-1)?.options.effort, "full");
    assert.equal(world.stored(ref)?.bypass, true);
    assert.equal(world.stored(ref)?.effort, "full");
    assert.equal(world.session(ref).startChoice, null, "dropped once the prompt was queued");
  });
}

test(
  "a reply after a hold's Cancel starts with the kept choice, not the channel's defaults of the moment",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    await world.busy();
    const sending = saying(world, "hello", CHOICE);
    const { ref } = await world.asked("hold");
    await world.answerHold(ref, false);
    await sending;
    assert.ok(world.shown(ref).includes(texts.NOT_SENT));
    assert.equal(world.stored(ref)?.bypass ?? null, null, "the cancelled start was undone");
    assert.equal(world.session(ref).startChoice?.model, "big");
    // The owner changed the channel's defaults meanwhile: the thread keeps the choice it was given.
    world.useDefaults({ model: "small", effort: "brief", mode: "normal" });
    const again = world.says("again", ref.thread);
    await world.asked("hold", ref);
    await world.answerHold(ref, true);
    await again;
    const last = agent.recorded.at(-1);
    assert.deepEqual(last?.models, ["big"]);
    assert.deepEqual(last?.modes, [BYPASS_MODE]);
    assert.deepEqual(last?.efforts, ["full"]);
    assert.equal(world.stored(ref)?.effort, "full");
    assert.equal(world.stored(ref)?.bypass, true);
  },
);

test("a kept Normal survives the session object's close before the reply", LIMIT, async (t) => {
  const { world, agent } = await worldOf(t);
  await world.busy();
  const sending = saying(world, "hello", { mode: "normal" });
  const { ref } = await world.asked("hold");
  await world.answerHold(ref, false);
  await sending;
  const before = world.session(ref);
  assert.equal(before.startChoice?.mode, "normal", "kept after the Cancel");
  await before.close(); // what the idle close does an hour later
  world.useDefaults({ mode: "bypass" }); // the owner's default changed meanwhile
  const again = world.says("again", ref.thread);
  await world.asked("hold", ref);
  await world.answerHold(ref, true);
  await again;
  await world.settle();
  assert.equal(world.stored(ref)?.bypass ?? null, null, "the owner chose Normal for this thread");
  assert.ok(!agent.recorded.at(-1)?.modes.includes(BYPASS_MODE), "no bypass applied");
  assert.equal(world.session(ref).startChoice, null, "dropped once the prompt was queued");
});

test("a kept Normal survives the idle close of its hour", LIMIT, async (t) => {
  const { world, agent } = await worldOf(t);
  await world.busy();
  const sending = saying(world, "hello", { mode: "normal" });
  const { ref } = await world.asked("hold");
  await world.answerHold(ref, false);
  await sending;
  const before = world.session(ref);
  await world.settle();
  await world.clock.advance(3601);
  await world.settle();
  assert.ok(before.closed, "idle-closed");
  world.useDefaults({ mode: "bypass" }); // the owner's default changed meanwhile
  const again = world.says("again", ref.thread);
  await world.asked("hold", ref);
  await world.answerHold(ref, true);
  await again;
  await world.settle();
  assert.equal(world.stored(ref)?.bypass ?? null, null, "the owner chose Normal for this thread");
  assert.ok(!agent.recorded.at(-1)?.modes.includes(BYPASS_MODE), "no bypass applied");
});

test(
  "a session that closes after its start gets the start again before the prompt",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t, true, {}, true);
    await world.busy();
    const sending = saying(world, "hello", { model: "big", mode: "plan" });
    const { ref } = await world.asked("hold");
    // The start ran before the question; the session closes while the owner decides.
    await world.session(ref).close();
    await world.answerHold(ref, true);
    await sending;
    await world.settle();
    assert.deepEqual(await world.prompts(), ["busy elsewhere", "hello"]);
    const last = agent.recorded.at(-1);
    assert.deepEqual(last?.models, ["big"], "the model reached the first turn");
    assert.deepEqual(last?.modes, [PLAN_MODE], "the plan mode reached the first turn");
    assert.equal(world.session(ref).startChoice, null);
  },
);

test(
  "a stop while the start runs again on the fresh session says Not sent, not an error",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    await world.busy();
    const sending = saying(world, "hello", { model: "big" });
    const { ref } = await world.asked("hold");
    await world.session(ref).close(); // closes while the owner decides
    const gate = new AsyncEvent();
    agent.gates.setModel = gate; // the start run again hangs on the model command
    agent.modelFails = new Error("the model command was interrupted");
    await world.answerHold(ref, true);
    await world.settle();
    await world.says("/stop", ref.thread);
    await world.settle();
    gate.set();
    await sending;
    await world.settle();
    assert.deepEqual(await world.prompts(), ["busy elsewhere"]);
    assert.ok(world.shown(ref).includes(texts.NOT_SENT));
    assert.ok(!world.shown(ref).some((line) => line.includes("interrupted")));
  },
);

test("a thread's kept choice is dropped with the thread", LIMIT, async (t) => {
  const { world } = await worldOf(t);
  await world.busy();
  const sending = saying(world, "hello", CHOICE);
  const { ref } = await world.asked("hold");
  await world.answerHold(ref, false);
  await sending;
  const kept = (world.sessions as unknown as { startChoices: Map<string, unknown> }).startChoices;
  await world.session(ref).close();
  assert.equal(kept.size, 1);
  world.state.removeThread(ref.channel, ref.thread);
  world.sessions.liveThreads();
  assert.equal(kept.size, 0);
});

test(
  "a restart before the first turn keeps nothing: the next message starts from the defaults",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    const { ref, sending, gate } = await startedAndHeld(world, agent, true);
    world.sessions.draining = true; // a restart begins before the prompt is sent
    gate.set();
    await sending;
    await world.settle();
    assert.deepEqual(await world.prompts(), []);
    assert.ok(world.shown(ref).some((line) => line.startsWith(texts.RESTARTING)));
    assert.equal(world.stored(ref)?.bypass, true, "what the new process finds");
    // The restart: a new session rebuilt from state.json, which holds no choice of this thread.
    // The manager's own memory of a closed object's choice is in-process, so the restart empties it.
    world.sessions.draining = false;
    delete agent.gates.setEffort;
    await world.session(ref).close();
    (world.sessions as unknown as { startChoices: Map<string, unknown> }).startChoices.clear();
    assert.equal(world.session(ref).startChoice, null);
    // The channel's defaults the start was given are not this thread's: the owner cleared them.
    world.useDefaults({ model: "default", effort: "default", mode: "normal" });
    await world.says("again", ref.thread);
    await world.settle();
    assert.deepEqual(await world.prompts(), ["again"]);
    assert.deepEqual(agent.recorded.at(-1)?.modes, []); // never left the agent's own mode
    assert.deepEqual(agent.recorded.at(-1)?.efforts, []);
    const stored = world.stored(ref);
    assert.equal(stored?.bypass, null, "the start forgot what the restart left");
    assert.equal(stored?.effort, null);
  },
);

// --- Other ends of a start

test("a continue decided before the post returns still sends", LIMIT, async (t) => {
  const { world } = await worldOf(t);
  await world.busy();
  world.hooks.afterAsk = (ref) => {
    if (world.questions.at(-1) !== "hold") return;
    const open = world.open("hold", ref)[0];
    assert.ok(open !== undefined);
    void world.chat.as(OWNER).answers(open.requestId, { type: "hold", send: true });
  };
  await world.says("hello");
  assert.deepEqual(await world.prompts(), ["busy elsewhere", "hello"]);
});

test("bypass typed while the start is applied waits for it, then wins", LIMIT, async (t) => {
  const { world, agent } = await worldOf(t);
  // The word came after the start began: it waits for the start to finish, then switches the
  // session, so what its answer says is what runs. The start is held inside `setModel`.
  const gate = new AsyncEvent();
  agent.gates.setModel = gate;
  const { ref, sending } = starting(world, "hello", { model: "big" });
  await world.settle();
  const typing = world.says("/bypass-permissions on", ref.thread);
  await world.settle();
  assert.ok(!world.shown(ref).includes(texts.BYPASS_ON_THREAD)); // nothing is said before it holds
  gate.set();
  const word = await typing;
  await sending;
  await world.settle();
  assert.deepEqual(agent.recorded.at(-1)?.modes, [BYPASS_MODE]);
  assert.equal(world.stored(ref)?.bypass, true);
  assert.ok(world.shown(ref).includes(texts.BYPASS_ON_THREAD));
  assert.deepEqual(
    world.chat.calls("acknowledge").map((call) => call.args[0]),
    [word.id],
  );
  assert.deepEqual(await world.prompts(), ["hello"]);
});

test(
  "bypass typed while the first prompt's session connects waits for the start",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    const gate = new AsyncEvent();
    agent.gates.start = gate; // the connect is held: the start has not applied anything yet
    const { ref, sending } = starting(world, "hello", { model: "big" });
    await world.settle();
    const typing = world.says("/bypass-permissions on", ref.thread);
    await world.settle();
    gate.set();
    await typing;
    await sending;
    await world.settle();
    assert.ok(!world.shown(ref).some((line) => line.includes("first message")), "not refused");
    assert.ok(world.shown(ref).includes(texts.BYPASS_ON_THREAD));
    assert.deepEqual(agent.recorded.at(-1)?.models, ["big"]);
    assert.deepEqual(agent.recorded.at(-1)?.modes, [BYPASS_MODE]);
    assert.equal(world.stored(ref)?.bypass, true);
    assert.deepEqual(await world.prompts(), ["hello"]);
  },
);

test(
  "plan typed while the first prompt's session connects waits for the start",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t, true, {}, true);
    const gate = new AsyncEvent();
    agent.gates.start = gate;
    const { ref, sending } = starting(world, "hello");
    await world.settle();
    const typing = world.says("/plan", ref.thread);
    await world.settle();
    gate.set();
    await typing;
    await sending;
    await world.settle();
    assert.ok(!world.shown(ref).some((line) => line.includes("first message")), "not refused");
    assert.deepEqual(agent.recorded.at(-1)?.modes, [PLAN_MODE]);
  },
);

test("stop while the model command runs interrupts it and cancels", LIMIT, async (t) => {
  const { world, agent } = await worldOf(t);
  // The agent's own model command is a turn no reply shows, so no busy turn tells `/stop` that
  // anything runs: the stop of a start being applied reaches the session on its own.
  const gate = new AsyncEvent();
  agent.gates.setModel = gate;
  agent.modelFails = new Error("the model command was interrupted");
  const { ref, sending } = starting(world, "hello", { model: "big" });
  await world.settle();
  await world.says("/stop", ref.thread);
  await world.settle();
  assert.equal(agent.recorded.at(-1)?.interrupts, 1);
  gate.set();
  await sending;
  await world.settle();
  assert.deepEqual(await world.prompts(), []);
  assert.ok(world.shown(ref).includes(texts.NOT_SENT));
  assert.equal(world.stored(ref)?.bypass, null);
});

test("a failing start leaves nothing stored and says why", LIMIT, async (t) => {
  const { world, agent } = await worldOf(t);
  agent.modelFails = failure("RuntimeError", "bad model");
  const { ref, sending } = starting(world, "hello", CHOICE);
  await sending;
  await world.settle();
  assert.deepEqual(await world.prompts(), []);
  const stored = world.stored(ref);
  assert.equal(stored?.effort, null);
  assert.equal(stored?.bypass, null);
  assert.ok(world.shown(ref).some((line) => line.includes("RuntimeError")));
});

test("a failing forget does not hide the original error", LIMIT, async (t) => {
  const { world, agent } = await worldOf(t);
  agent.modelFails = failure("RuntimeError", "bad model");
  t.mock.method(ThreadSession.prototype as unknown as Internals, "dropClient", async () => {
    throw failure("OSError", "cannot drop");
  });
  const { ref, sending } = starting(world, "hello", { model: "big" });
  await sending;
  await world.settle();
  assert.deepEqual(await world.prompts(), []);
  assert.ok(world.shown(ref).some((line) => line.includes("RuntimeError")));
});

test(
  "a close while the first prompt's reply is made keeps the kept choice [CR2-2]",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    await world.busy();
    const sending = saying(world, "hello", { mode: "normal" });
    const { ref } = await world.asked("hold");
    await world.answerHold(ref, false);
    await sending;
    const before = world.session(ref);
    assert.equal(before.startChoice?.mode, "normal", "kept after the Cancel");
    world.useDefaults({ mode: "bypass" }); // the owner's default changed meanwhile
    // The reply of the next prompt is made slowly: the session closes between its arrival and
    // its queue, and the prompt is told closed.
    const gate = new AsyncEvent();
    const prototype = ThreadSession.prototype as unknown as { sink(): unknown };
    const real = prototype.sink;
    t.mock.method(prototype, "sink", async function (this: ThreadSession) {
      const reply = await real.call(this);
      await gate.wait();
      return reply;
    });
    const again = world.says("again", ref.thread);
    await world.asked("hold", ref);
    await world.answerHold(ref, true);
    await world.settle();
    await before.close();
    gate.set();
    await again;
    await world.settle();
    assert.ok(world.shown(ref).includes(texts.SESSION_CLOSED), "the prompt was told closed");
    assert.deepEqual(await world.prompts(), ["busy elsewhere"]);
    // The owner sends it again: the thread still starts as the owner chose, not in the default.
    t.mock.restoreAll();
    const next = world.says("once more", ref.thread);
    await world.asked("hold", ref);
    await world.answerHold(ref, true);
    await next;
    await world.settle();
    assert.equal(world.stored(ref)?.bypass ?? null, null, "the owner chose Normal for this thread");
    assert.ok(!agent.recorded.at(-1)?.modes.includes(BYPASS_MODE), "no bypass applied");
  },
);

test(
  "a start that fails for the agent's error keeps no choice over later defaults [CR2-5]",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    world.state.setDefaults(world.channel, { model: "big", effort: "default", mode: "bypass" });
    agent.modelFails = failure("RuntimeError", "bad model");
    const { ref, sending } = starting(world, "hello");
    await sending;
    await world.settle();
    assert.ok(
      world.shown(ref).some((line) => line.includes("RuntimeError")),
      "the failure is told",
    );
    assert.deepEqual(await world.prompts(), []);
    // The owner changes the channel's defaults and sends again.
    agent.modelFails = null;
    world.state.setDefaults(world.channel, { model: "default", effort: "default", mode: "normal" });
    await world.says("again", ref.thread);
    await world.settle();
    assert.deepEqual(await world.prompts(), ["again"]);
    assert.deepEqual(agent.recorded.at(-1)?.models, [], "the new default has no model to set");
    assert.deepEqual(agent.recorded.at(-1)?.modes, [], "and no bypass");
    assert.equal(world.stored(ref)?.bypass ?? null, null);
  },
);

test(
  "a stop while the session connects runs no model command after it [CR2-6]",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    const gate = new AsyncEvent();
    agent.gates.start = gate; // the connect is held: nothing is applied yet
    const { ref, sending } = starting(world, "hello", { model: "big", mode: "bypass" });
    await world.settle();
    await world.says("/stop", ref.thread);
    gate.set();
    await sending;
    await world.settle();
    assert.deepEqual(agent.recorded.at(-1)?.models, [], "no model command for a stopped prompt");
    assert.deepEqual(agent.recorded.at(-1)?.modes, []);
    assert.deepEqual(await world.prompts(), []);
    assert.ok(world.shown(ref).includes(texts.NOT_SENT));
    assert.equal(world.stored(ref)?.bypass ?? null, null);
  },
);
