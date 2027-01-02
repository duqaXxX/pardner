/**
 * Mode words that overlap something else that moves the modes: a plan's approval, a process that
 * dies or is replaced, a start, a restart that puts plan back, a held first message. Each states
 * what must hold after: above all, that a bypass the owner turned off is neither in force, nor
 * stored, nor waiting.
 */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import type { SetValues, ThreadRef } from "../../../src/chat/seam.ts";
import * as texts from "../../../src/core/texts.ts";
import { AsyncEvent } from "../../support/fake-clock.ts";
import { OWNER } from "../../support/memory-chat.ts";
import { call, hold, say } from "../../support/plain-agent.ts";
import { settledTurn, until } from "../../support/settle.ts";
import { HoldWorld } from "./hold-world.ts";
import { MessagesWorld, PLAIN_NAMES } from "./messages-world.ts";
import {
  AUTO_MODE,
  BYPASS_MODE,
  DEFAULT_MODE,
  ModeAgent,
  type ModeAgentOptions,
  PLAN_MODE,
} from "./mode-agent.ts";

const LIMIT = { timeout: 8000 };
const WORDS = { model: "model", effort: "effort" };
const ALLOW = { type: "permission", allow: true } as const;

async function worldOf(t: TestContext, options: ModeAgentOptions = {}) {
  const agent = new ModeAgent({ models: true, live: true, plan: true, words: WORDS, ...options });
  const world = await MessagesWorld.make(t, { agent });
  const set = (values: SetValues, thread?: string, signal?: AbortSignal) =>
    world.inbound.set!(
      { channel: world.channel, ...(thread !== undefined && { thread }) },
      values,
      signal,
    );
  return { world, agent, set };
}

const stored = (world: MessagesWorld, ref: ThreadRef) =>
  world.state.thread(ref.channel, ref.thread)?.bypass;

function sess(world: MessagesWorld, ref: ThreadRef) {
  const session = world.sessions.get(ref.channel, ref.thread);
  assert.ok(session !== null && session !== undefined);
  return session;
}

/** Holds the session's setup lock, so that what is asked after waits behind it. */
const lock = (world: MessagesWorld, ref: ThreadRef): Promise<() => void> =>
  (
    sess(world, ref) as unknown as { setupLock: { acquire(): Promise<() => void> } }
  ).setupLock.acquire();

/** Bypass is neither in force, nor stored, nor waiting. */
function off(world: MessagesWorld, ref: ThreadRef, agent: ModeAgent): void {
  assert.notEqual(agent.recorded.at(-1)?.current, BYPASS_MODE, "the agent runs in bypass");
  assert.notEqual(stored(world, ref), true, "bypass is stored on");
  assert.notEqual(sess(world, ref).bypassAfterPlan, true, "bypass waits");
}

test("a bypass the agent did not take is tried again before the next prompt", LIMIT, async (t) => {
  const { world, agent, set } = await worldOf(t);
  const ref = await world.opened("hello");
  agent.answers.set(BYPASS_MODE, DEFAULT_MODE);
  await set({ bypass: true }, ref.thread);
  agent.answers.clear();
  await world.says("go on", ref.thread);
  await world.settle();
  assert.equal(agent.recorded.at(-1)?.current, BYPASS_MODE);
});

test("a move told by a process the session dropped changes nothing", LIMIT, async (t) => {
  const { world, agent } = await worldOf(t);
  const ref = await world.opened("hello");
  agent.sessions.at(-1)!.kill();
  await world.settle();
  agent.movesItself(PLAN_MODE, 0);
  await world.says("again", ref.thread);
  await world.settle();
  assert.deepEqual([agent.recorded.length, agent.recorded.at(-1)?.modes], [2, []]);
});

for (const via of ["word", "control"] as const)
  test(
    `bypass off (${via}) queued on the lock holds when the plan is then approved`,
    LIMIT,
    async (t) => {
      const { world, agent, set } = await worldOf(t);
      const ref = await world.opened("hello");
      await set({ plan: true, bypass: true }, ref.thread);
      agent.next(say("W"), call("propose", { steps: "1" }, { permission: true }), say("x"), hold());
      await world.says("plan it", ref.thread);
      const request = await world.asked("permission", ref);
      const release = await lock(world, ref);
      const word =
        via === "word"
          ? world.says("/bypass-permissions off", ref.thread)
          : set({ bypass: false }, ref.thread);
      await world.settle();
      await world.inbound.answer(ref, request.requestId, ALLOW, request.message);
      release();
      await word;
      await world.settle();
      try {
        off(world, ref, agent);
      } finally {
        world.agentSession().release();
      }
    },
  );

for (const via of ["word", "control"] as const)
  for (const how of ["dies", "closes"] as const)
    test(
      `bypass off (${via}) whose process ${how} during the call: the next one is not in bypass`,
      LIMIT,
      async (t) => {
        const { world, agent, set } = await worldOf(t);
        const ref = await world.opened("hello");
        await set({ bypass: true }, ref.thread);
        assert.equal(stored(world, ref), true);
        agent.gates.setPermissionMode = new AsyncEvent();
        if (how === "dies") agent.modeFails.set(DEFAULT_MODE, new Error("gone"));
        const word =
          via === "word"
            ? world.says("/bypass-permissions off", ref.thread)
            : set({ bypass: false }, ref.thread);
        await world.settle();
        if (how === "dies") agent.sessions.at(-1)!.kill();
        else void sess(world, ref).close();
        await settledTurn();
        agent.gates.setPermissionMode.set();
        await word;
        await world.settle();
        agent.modeFails.clear();
        await world.says("go on", ref.thread);
        await world.settle();
        off(world, ref, agent);
      },
    );

/** A thread with bypass on whose `/plan on` waits for the process its next session starts. */
async function planWaiting(t: TestContext, starts = BYPASS_MODE) {
  const made = await worldOf(t);
  made.agent.native = BYPASS_MODE;
  const { world, agent } = made;
  const ref = await world.opened("hello");
  await made.set({ bypass: true }, ref.thread);
  await sess(world, ref).close();
  // The mode the process held at its start says it is in.
  agent.native = starts;
  const start = new AsyncEvent();
  t.after(() => start.set());
  agent.gates.start = start;
  const plan = world.says("/plan on", ref.thread);
  await until("the process is starting", () => agent.recorded.length === 2);
  assert.equal(stored(world, ref), false, "precondition: plan holds the switch off");
  const resume = () => {
    delete agent.gates.start;
    start.set();
  };
  return { ...made, ref, plan, resume };
}

for (const via of ["word", "control"] as const)
  test(
    `bypass off (${via}) typed as a session with a \`/plan on\` waiting closes is not written over`,
    LIMIT,
    async (t) => {
      const { world, agent, set, ref, plan, resume } = await planWaiting(t);
      const closed = sess(world, ref).close();
      const word =
        via === "word"
          ? world.says("/bypass-permissions off", ref.thread)
          : set({ bypass: false }, ref.thread);
      await world.settle();
      assert.equal(stored(world, ref), false);
      resume();
      await Promise.all([closed, plan, word]);
      await world.settle();
      assert.equal(stored(world, ref), false, "the closed session wrote over the off");
      await world.says("go on", ref.thread);
      await world.settle();
      off(world, ref, agent);
    },
  );

// A folder whose own default is plan: the process of the closed session says so all the same.
for (const starts of [BYPASS_MODE, PLAN_MODE])
  test(
    `a plan never entered gives bypass back as its session closes, the process starting in ${starts}`,
    LIMIT,
    async (t) => {
      const { world, ref, plan, resume } = await planWaiting(t, starts);
      const closed = sess(world, ref).close();
      resume();
      await Promise.all([closed, plan]);
      await world.settle();
      assert.equal(stored(world, ref), true);
      assert.deepEqual(
        world.shown(ref).filter((text) => text.includes("Plan mode is on")),
        [],
      );
    },
  );

test("a state that cannot be written as the session closes still closes it", LIMIT, async (t) => {
  const { world, agent, ref, plan, resume } = await planWaiting(t);
  const session = sess(world, ref);
  const state = world.state as unknown as { save(): void };
  const save = state.save.bind(state);
  let fails = 1;
  t.mock.method(state, "save", () => {
    if (fails-- > 0) throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" });
    save();
  });
  const closed = session.close();
  resume();
  await Promise.all([closed, plan]);
  assert.equal(session.closed, true);
  // What `closeAll` waits on.
  assert.equal(session.doneClosing.isSet, true);
  assert.equal(agent.sessions.at(-1)?.closed, true);
});

test(
  "a start that fails once its session closed writes nothing over a bypass off",
  LIMIT,
  async (t) => {
    const { world, agent, set } = await worldOf(t);
    agent.native = BYPASS_MODE;
    await set({ model: "small" });
    const held = new AsyncEvent();
    t.after(() => held.set());
    agent.gates.setModel = held;
    const first = world.says("hello");
    await until("the start sets the model", () => agent.recorded[0]?.models.length === 1);
    const [channel, thread] = world.state.threads()[0]!;
    const ref = { channel, thread };
    await sess(world, ref).close();
    await world.says("/bypass-permissions off", ref.thread);
    assert.equal(stored(world, ref), false);
    agent.modelFails = new Error("Query closed before response received");
    held.set();
    await first;
    await world.settle();
    assert.equal(stored(world, ref), false, "the closed session undid the newer choice");
  },
);

test(
  "a set of plan, bypass and model, then a /plan the agent does not take: no bypass without a plan",
  LIMIT,
  async (t) => {
    const { world, agent, set } = await worldOf(t);
    const ref = await world.opened("hello");
    const release = await lock(world, ref);
    const early = set({ model: "big", plan: true, bypass: true }, ref.thread);
    await world.settle();
    const word = world.says("/plan", ref.thread);
    await world.settle();
    agent.answers.set(PLAN_MODE, DEFAULT_MODE);
    release();
    await early;
    await word;
    await world.settle();
    off(world, ref, agent);
  },
);

test("a channel's off sent right behind a folder with bypass on holds", LIMIT, async (t) => {
  const { world, set } = await worldOf(t);
  const made = join(world.folder, "other");
  mkdirSync(made);
  const early = set({ folder: made, bypass: true });
  const later = set({ bypass: false });
  await Promise.all([early, later]);
  assert.notEqual(world.state.channel(world.channel)?.defaults?.mode, "bypass");
});

test("a channel's off sent a moment after a folder with bypass on holds", LIMIT, async (t) => {
  const { world, set } = await worldOf(t);
  const made = join(world.folder, "other");
  mkdirSync(made);
  const early = set({ folder: made, bypass: true });
  await new Promise((r) => setImmediate(r));
  const later = set({ bypass: false });
  await Promise.all([early, later]);
  assert.notEqual(world.state.channel(world.channel)?.defaults?.mode, "bypass");
});

for (const [how, later] of [
  ["whose folder is refused", "folder"],
  ["given up by its sender", "stop"],
] as const)
  test(
    `a channel's off waiting for its folder is stored beside a later on ${how}`,
    LIMIT,
    async (t) => {
      const { world, set } = await worldOf(t);
      const made = join(world.folder, "other");
      mkdirSync(made);
      await set({ bypass: true });
      const early = set({ folder: made, bypass: false });
      const gone = later === "stop" ? AbortSignal.abort() : undefined;
      const after = set(
        { folder: later === "folder" ? join(world.folder, "missing") : made, bypass: true },
        undefined,
        gone,
      );
      await Promise.all([early, after]);
      assert.notEqual(world.state.channel(world.channel)?.defaults?.mode, "bypass");
    },
  );

test("bypass off beside a model, then on typed: the latest word holds", LIMIT, async (t) => {
  const { world, set } = await worldOf(t);
  const ref = await world.opened("hello");
  const release = await lock(world, ref);
  const early = set({ model: "big", bypass: false }, ref.thread);
  await world.settle();
  const word = world.says("/bypass-permissions on", ref.thread);
  await world.settle();
  release();
  await early;
  await word;
  await world.settle();
  assert.equal(stored(world, ref), true);
});

test("bypass off typed right after the approval holds", LIMIT, async (t) => {
  const { world, agent, set } = await worldOf(t);
  const ref = await world.opened("hello");
  await set({ plan: true, bypass: true }, ref.thread);
  agent.next(call("propose", { steps: "1" }, { permission: true }), say("x"), hold());
  await world.says("plan it", ref.thread);
  const request = await world.asked("permission", ref);
  await world.inbound.answer(ref, request.requestId, ALLOW, request.message);
  await set({ bypass: false }, ref.thread);
  world.agentSession().release();
  await world.settle();
  off(world, ref, agent);
});

test("a plan off given up by its sender leaves the waiting bypass waiting", LIMIT, async (t) => {
  const { world, agent, set } = await worldOf(t);
  const ref = await world.opened("hello");
  await set({ plan: true, bypass: true }, ref.thread);
  agent.gates.setPermissionMode = new AsyncEvent();
  const aborter = new AbortController();
  const pending = set({ plan: false }, ref.thread, aborter.signal);
  await world.settle();
  aborter.abort();
  agent.gates.setPermissionMode.set();
  await pending;
  await world.settle();
  assert.notEqual(agent.recorded.at(-1)?.current, BYPASS_MODE);
  assert.equal(sess(world, ref).bypassAfterPlan, true);
});

test("bypass off while the process is replaced: the new one is not in bypass", LIMIT, async (t) => {
  const { world, agent, set } = await worldOf(t);
  const ref = await world.opened("hello");
  await set({ bypass: true }, ref.thread);
  const old = agent.sessions.at(-1);
  assert.ok(old);
  const held = new AsyncEvent();
  old.setPermissionMode = async (mode) => {
    await held.wait();
    return mode;
  };
  const word = set({ bypass: false }, ref.thread);
  await world.settle();
  old.kill();
  await world.settle();
  await world.says("go on", ref.thread);
  await world.settle();
  held.set();
  await word;
  await world.settle();
  off(world, ref, agent);
});

test(
  "bypass off queued before the approval is taken when the plan is approved",
  LIMIT,
  async (t) => {
    const { world, agent, set } = await worldOf(t);
    const ref = await world.opened("hello");
    await set({ plan: true, bypass: true }, ref.thread);
    agent.next(call("propose", { steps: "1" }, { permission: true }), say("x"), hold());
    await world.says("plan it", ref.thread);
    const request = await world.asked("permission", ref);
    const release = await lock(world, ref);
    const early = set({ bypass: false }, ref.thread);
    await world.settle();
    await world.inbound.answer(ref, request.requestId, ALLOW, request.message);
    release();
    await early;
    world.agentSession().release();
    await world.settle();
    off(world, ref, agent);
  },
);

test(
  "an off taken while the first message is held outlives the hold's Cancel",
  LIMIT,
  async (t) => {
    const agent = new ModeAgent({ models: true, live: true, plan: true });
    const world = await HoldWorld.make(t, { agent });
    await world.busy();
    world.useDefaults({ mode: "bypass" });
    const { ref, sending, question } = await world.held();
    await world.inbound.set!({ channel: ref.channel, thread: ref.thread }, { bypass: false });
    assert.equal(world.stored(ref)?.bypass, false, "the off was taken");
    await world.chat.as(OWNER).answers(question.requestId, { type: "hold", send: false });
    await sending;
    await world.settle();
    const next = world.says("again", ref.thread);
    for (let i = 0; i < 20; i += 1) await world.settle();
    const open = world.open("hold", ref)[0];
    if (open) {
      await world.chat.as(OWNER).answers(open.requestId, { type: "hold", send: true });
    }
    await next;
    await world.settle();
    assert.notEqual(agent.recorded.at(-1)?.current, BYPASS_MODE, "the next message runs in bypass");
  },
);

test(
  "a thread that starts in bypass in a folder that starts in plan runs in bypass",
  LIMIT,
  async (t) => {
    const agent = new ModeAgent({ models: true, live: true, plan: true });
    agent.native = PLAN_MODE;
    const world = await HoldWorld.make(t, { agent });
    await world.busy();
    world.useDefaults({ mode: "bypass" });
    const { ref, sending, question } = await world.held();
    await world.chat.as(OWNER).answers(question.requestId, { type: "hold", send: true });
    await sending;
    await world.settle();
    assert.equal(agent.recorded.at(-1)?.current, BYPASS_MODE);
    assert.equal(world.stored(ref)?.bypass, true);
  },
);

/** A thread that a restart cut in plan with bypass waiting, and the next start of the bot. */
async function restarted(t: TestContext) {
  const agent = new ModeAgent({ models: true, live: true, plan: true, words: WORDS });
  const first = await MessagesWorld.make(t, { agent, resumes: true });
  agent.next(say("Ready."));
  const ref = await first.opened("hello");
  await until("idle", () => first.sessions.get(ref.channel, ref.thread)?.busy === false);
  await first.inbound.set!(ref, { plan: true, bypass: true });
  agent.next(say("Working."), hold());
  await first.says("publish", ref.thread);
  await until("holds", () => agent.sessions.at(-1)?.holding === true);
  await first.settle();
  first.sessions.markCut();
  first.sessions.keepMarks();
  await first.sessions.closeAll();
  await first.provider.stop();
  const world = await MessagesWorld.make(t, { agent, resumes: true, restartOf: first });
  return { agent, ref, world };
}

for (const when of [
  "while the process starts",
  "while plan is put back",
  "while its own mode call runs",
] as const)
  for (const via of ["word", "control"] as const)
    test(`bypass off (${via}) ${when} after a restart: the plan's approval gives no bypass`, {
      timeout: 8000,
    }, async (t) => {
      const { agent, ref, world } = await restarted(t);
      agent.next(call("propose", { steps: "1" }, { permission: true }), say("x"), hold());
      const gate = new AsyncEvent();
      t.after(() => gate.set());
      const start = new AsyncEvent();
      t.after(() => start.set());
      // The owner's word comes while the process starts; with the third case its mode call then takes a while.
      if (when !== "while plan is put back") agent.gates.start = start;
      if (when !== "while the process starts") agent.gates.setPermissionMode = gate;
      const caught = world.inbound.caughtUp?.();
      const off = () =>
        via === "word"
          ? world.says("/bypass-permissions off", ref.thread)
          : world.inbound.set!(ref, { bypass: false });
      await until("a process", () => agent.recorded.length === 2);
      if (when === "while plan is put back")
        await until("plan asked", () => agent.recorded[1]!.modes.length === 1);
      const word = off();
      for (let i = 0; i < 20; i++) await settledTurn();
      start.set();
      if (when === "while its own mode call runs")
        await until("the word's call", () => agent.recorded[1]!.modes.length === 1);
      for (let i = 0; i < 20; i++) await settledTurn();
      gate.set();
      await caught;
      await word;
      await world.settle();
      const request = await world.asked("permission", ref);
      await world.inbound.answer(ref, request.requestId, ALLOW, request.message);
      await world.settle();
      const runs = agent.recorded.at(-1)!.current;
      world.agentSession().release();
      assert.notEqual(runs, BYPASS_MODE);
    });

test("a model and plan off sent while a restart puts plan back: the session leaves plan", {
  timeout: 8000,
}, async (t) => {
  const { agent, ref, world } = await restarted(t);
  agent.next(say("x"), hold());
  const start = new AsyncEvent();
  t.after(() => start.set());
  agent.gates.start = start;
  const caught = world.inbound.caughtUp?.();
  await until("a process", () => agent.recorded.length === 2);
  const pending = world.inbound.set!(ref, { model: "big", plan: false });
  for (let i = 0; i < 20; i++) await settledTurn();
  start.set();
  await caught;
  await world.settle();
  // The resumed turn is the second process's: the model waits for it to end.
  world.agentSession(1).release();
  await pending;
  await world.settle();
  const session = sess(world, ref);
  assert.equal(session.planning, false);
});

const line = (text: texts.Named) => texts.named(text, PLAIN_NAMES);

/** Every prompt any process of `agent` got, as text. */
const prompted = (agent: ModeAgent) =>
  agent.sessions.flatMap((session) => session.prompts.map((prompt) => prompt.content));

/** A thread's first message while its process connects, with a channel's set before and during. */
async function startedWhile(t: TestContext, before: SetValues | null, during: SetValues) {
  const { world, agent, set } = await worldOf(t);
  if (before !== null) await set(before);
  const gate = new AsyncEvent();
  t.after(() => gate.set());
  agent.gates.start = gate;
  const sent = world.says("hello", undefined);
  await world.settle();
  await set(during);
  await world.settle();
  gate.set();
  const { ref } = await sent;
  await world.settle(20);
  const process = agent.recorded.at(-1);
  assert.ok(process);
  return { world, agent, ref, process };
}

test(
  "plan and a model set on the channel while its thread connects are both taken",
  LIMIT,
  async (t) => {
    const { process } = await startedWhile(t, null, { plan: true, model: "big" });
    assert.deepEqual([process.current, process.models], [PLAN_MODE, ["big"]]);
  },
);

test(
  "plan with bypass set on the channel while its thread connects: bypass waits for the approval",
  LIMIT,
  async (t) => {
    const { world, ref, process } = await startedWhile(t, null, { plan: true, bypass: true });
    assert.deepEqual([process.current, sess(world, ref).bypassAfterPlan], [PLAN_MODE, true]);
    assert.ok(
      !world.shown(ref).includes(line(texts.PLAN_START_NOT_SET)),
      "no line on a failed plan",
    );
    assert.equal(stored(world, ref), false);
  },
);

test(
  "plan and bypass taken off the channel while its thread connects are both off",
  LIMIT,
  async (t) => {
    const during = { plan: false, bypass: false, model: "big" } as const;
    const started = await startedWhile(t, { plan: true, bypass: true }, during);
    const { world, agent, ref, process } = started;
    assert.deepEqual([process.current, process.models], [DEFAULT_MODE, ["big"]]);
    off(world, ref, agent);
  },
);

test(
  "a channel's bypass taken off after `/plan on` in a thread that connects is not kept by the thread",
  LIMIT,
  async (t) => {
    const { world, agent, set } = await worldOf(t);
    await set({ bypass: true, model: "big" });
    const model = new AsyncEvent();
    t.after(() => model.set());
    // Holds the start after it read its choice, before a turn stores the thread's session.
    agent.gates.setModel = model;
    const gate = new AsyncEvent();
    t.after(() => gate.set());
    agent.gates.start = gate;
    const sent = world.says("hello", undefined);
    await until("a start", () => agent.recorded.length === 1);
    const [ref] = world.sessions.liveThreads();
    assert.ok(ref);
    const word = world.says("/plan on", ref.thread);
    await world.settle();
    await set({ bypass: false });
    gate.set();
    await until("the model is asked", () => agent.recorded.at(-1)?.models.length === 1);
    // What a restart before the session is stored would start with.
    const kept = world.state.thread(ref.channel, ref.thread)?.start;
    assert.deepEqual([kept?.mode, kept?.bypass], ["plan", undefined]);
    model.set();
    await sent;
    await word;
    await world.settle(20);
    assert.equal(agent.recorded.at(-1)?.current, PLAN_MODE);
    off(world, ref, agent);
  },
);

for (const when of ["while it connects", "after the start"] as const)
  test(
    `/plan on typed ${when} a start in bypass: bypass waits for the approval`,
    LIMIT,
    async (t) => {
      const { world, agent, set } = await worldOf(t);
      await set({ bypass: true });
      const gate = new AsyncEvent();
      t.after(() => gate.set());
      agent.gates.start = gate;
      const sent = world.says("hello", undefined);
      await until("a start", () => agent.recorded.length === 1);
      const [ref] = world.sessions.liveThreads();
      assert.ok(ref);
      if (when === "after the start") {
        gate.set();
        await sent;
        await world.settle();
      }
      const word = world.says("/plan on", ref.thread);
      await world.settle();
      gate.set();
      await sent;
      await word;
      await world.settle(20);
      assert.equal(agent.recorded.at(-1)?.current, PLAN_MODE);
      assert.equal(sess(world, ref).bypassAfterPlan, true);
      assert.equal(stored(world, ref), false);
    },
  );

test(
  "a start whose process is lost before its modes sends nothing outside plan",
  LIMIT,
  async (t) => {
    const { world, agent, set } = await worldOf(t);
    await set({ plan: true, model: "big" });
    const gate = new AsyncEvent();
    t.after(() => gate.set());
    agent.gates.setModel = gate;
    const sent = world.says("hello", undefined);
    await until("the model is asked", () => agent.recorded.at(-1)?.models.length === 1);
    agent.sessions.at(-1)?.kill();
    await world.settle();
    gate.set();
    await sent;
    await world.settle(20);
    assert.deepEqual(prompted(agent), []);
  },
);

test(
  "a word typed before the session is stored does not bring back the start's model",
  LIMIT,
  async (t) => {
    const { world, agent, set } = await worldOf(t);
    await set({ model: "big" });
    // The agent names its session a moment after the first prompt reached it.
    const named = new AsyncEvent();
    t.after(() => named.set());
    const start = agent.start.bind(agent);
    agent.start = async (...args) => {
      const client = await start(...args);
      const send = client.send.bind(client);
      let first = true;
      client.send = async (prompt) => {
        if (!first) return send(prompt);
        first = false;
        void named.wait().then(() => send(prompt));
      };
      return client;
    };
    const { ref } = await world.says("hello", undefined);
    await world.settle();
    assert.equal(world.state.thread(ref.channel, ref.thread)?.sessionId, null);
    await world.says("/bypass-permissions off", ref.thread);
    await world.settle();
    assert.equal(
      world.state.thread(ref.channel, ref.thread)?.start?.bypass,
      false,
      "the off is kept",
    );
    assert.equal(sess(world, ref).startChoice, null);
    named.set();
    await world.settle(20);
    await set({ model: "small" }, ref.thread);
    await world.says("go on", ref.thread);
    await world.settle(20);
    assert.equal(sess(world, ref).knownSettings()?.model, agent.inForce);
  },
);

test(
  "/plan off where auto mode is refused leaves plan, and the next message stays out of it",
  LIMIT,
  async (t) => {
    const agent = new ModeAgent({ models: true, live: true, plan: true, auto: true });
    agent.native = AUTO_MODE;
    agent.modeFails.set(AUTO_MODE, new Error("no auto mode for this model"));
    const world = await MessagesWorld.make(t, { agent });
    const ref = await world.opened("hello");
    await world.says("/plan on", ref.thread);
    await world.settle();
    await world.says("/plan off", ref.thread);
    await world.settle();
    await world.says("go on", ref.thread);
    await world.settle();
    assert.equal(agent.recorded.at(-1)?.current, DEFAULT_MODE);
    assert.equal(sess(world, ref).settings().mode, "normal");
  },
);

test("a /plan whose connect fails does not take a folder's own plan away", LIMIT, async (t) => {
  const { world, agent } = await worldOf(t);
  agent.native = PLAN_MODE;
  const ref = await world.opened("hello");
  agent.sessions.at(-1)?.kill();
  await world.settle();
  const start = agent.start.bind(agent);
  agent.start = async () => {
    throw new Error("no start");
  };
  await world.says("/plan on", ref.thread);
  await world.settle();
  agent.start = start;
  await world.says("go on", ref.thread);
  await world.settle();
  assert.deepEqual(agent.recorded.at(-1)?.modes, [], "nothing leaves the folder's plan");
  assert.equal(sess(world, ref).settings().mode, "plan");
});

test("a `/stop` behind a waiting mode word is answered", LIMIT, async (t) => {
  const { world } = await worldOf(t);
  const ref = await world.opened("hello");
  const release = await lock(world, ref);
  t.after(release);
  const word = world.says("/bypass-permissions off", ref.thread);
  await world.settle();
  const stop = world.says("/stop", ref.thread);
  await world.settle();
  release();
  await word;
  await stop;
  await world.settle();
  assert.ok(world.shown(ref).includes(texts.NOTHING_TO_STOP_THREAD), "the stop is answered");
});

for (const [typed, before, answer] of [
  ["/plan on", null, texts.THREAD_SET_STOPPED],
  ["/plan off", { plan: true }, texts.THREAD_SET_STOPPED],
  ["/bypass-permissions off", { bypass: true }, line(texts.BYPASS_OFF_THREAD)],
] as const)
  test(
    `after a \`/stop\` the next message ends the process of a ${typed} whose mode call never answers`,
    LIMIT,
    async (t) => {
      const { world, agent, set } = await worldOf(t);
      const ref = await world.opened("hello");
      if (before !== null) await set(before, ref.thread);
      agent.silent = true;
      const word = world.says(typed, ref.thread);
      await world.settle();
      await world.says("/stop", ref.thread);
      await world.settle(20);
      // With no turn running the stop ends nothing: the call may still answer.
      assert.deepEqual([agent.recorded.length, agent.sessions[0]?.closed], [1, false]);
      agent.silent = false;
      await world.says("go on", ref.thread);
      await word;
      await world.settle(20);
      assert.ok(world.shown(ref).includes(answer), world.shown(ref).join("\n"));
      assert.equal(agent.recorded.length, 2, "a new process");
      assert.ok(prompted(agent).includes("go on"), "the thread is not blocked");
      assert.notEqual(agent.recorded.at(-1)?.current, BYPASS_MODE);
    },
  );

/** The running process answers no interrupt either: its request is rejected once it is closed. */
function freezeInterrupt(agent: ModeAgent): void {
  const session = agent.sessions.at(-1);
  assert.ok(session);
  const closed = new AsyncEvent();
  const close = session.close.bind(session);
  session.close = (options) => {
    closed.set();
    return close(options);
  };
  session.interrupt = async () => {
    await closed.wait();
    throw new Error("Query closed before response received");
  };
}

/** A thread whose turn runs and holds. */
async function working(t: TestContext, options: ModeAgentOptions = {}) {
  const made = await worldOf(t, options);
  const ref = await made.world.opened("hello");
  made.agent.next(say("working"), hold());
  await made.world.says("do it", ref.thread);
  await until("the turn holds", () => made.agent.sessions.at(-1)?.holding === true);
  return { ...made, ref };
}

test(
  "a message frees a thread whose `/stop` waits for an interrupt a silent process never answers",
  LIMIT,
  async (t) => {
    const { world, agent, ref } = await working(t, { promptDuringTurn: true });
    freezeInterrupt(agent);
    agent.silent = true;
    const word = world.says("/bypass-permissions off", ref.thread);
    await world.settle();
    const stop = world.says("/stop", ref.thread);
    await world.settle();
    agent.silent = false;
    agent.next(say("more"));
    const next = world.says("go on", ref.thread);
    await world.settle(30);
    assert.ok(prompted(agent).includes("go on"), "the next message reaches an agent");
    await Promise.all([word, stop, next]);
    off(world, ref, agent);
  },
);

test(
  "after a `/stop` that cuts a turn the next message ends the process of a silent mode call",
  LIMIT,
  async (t) => {
    const { world, agent, ref } = await working(t);
    agent.silent = true;
    const word = world.says("/bypass-permissions off", ref.thread);
    await world.settle();
    await world.says("/stop", ref.thread);
    await world.settle(20);
    assert.equal(agent.sessions[0]?.closed, false, "the call may still answer");
    agent.silent = false;
    await world.says("go on", ref.thread);
    await word;
    await world.settle(20);
    assert.equal(agent.sessions[0]?.closed, true);
    assert.ok(prompted(agent).includes("go on"), "the thread is not blocked");
    off(world, ref, agent);
  },
);

test(
  "a `/stop` that cuts a turn keeps the switches and the process of a call that answers late",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    const ref = await world.opened("hello");
    await world.says("/plan on", ref.thread);
    await world.says("/bypass-permissions on", ref.thread);
    agent.next(say("working"), hold());
    await world.says("do it", ref.thread);
    await until("the turn holds", () => agent.sessions.at(-1)?.holding === true);
    const gate = new AsyncEvent();
    t.after(() => gate.set());
    agent.gates.setPermissionMode = gate;
    const word = world.says("/plan off", ref.thread);
    await until("the call is out", () => agent.recorded.at(-1)?.modes.length === 2);
    await world.says("/stop", ref.thread);
    await world.settle(20);
    gate.set();
    await word;
    await world.settle(20);
    assert.deepEqual([agent.recorded.length, agent.sessions[0]?.closed], [1, false]);
    // The stop gives nothing: plan stays, with the bypass that waits, as the answer says.
    assert.equal(agent.recorded.at(-1)?.current, PLAN_MODE);
    assert.equal(sess(world, ref).bypassAfterPlan, true);
    assert.ok(world.shown(ref).includes(texts.THREAD_SET_STOPPED), world.shown(ref).join("\n"));
  },
);

test("a `/stop` does not end the process of a mode call made after it", LIMIT, async (t) => {
  const { world, agent, ref } = await working(t);
  const session = agent.sessions.at(-1);
  assert.ok(session);
  const interrupt = session.interrupt.bind(session);
  const slow = new AsyncEvent();
  t.after(() => slow.set());
  session.interrupt = async () => {
    await slow.wait();
    await interrupt();
  };
  const stop = world.says("/stop", ref.thread);
  await world.settle();
  const gate = new AsyncEvent();
  agent.gates.setPermissionMode = gate;
  const word = world.says("/bypass-permissions off", ref.thread);
  await until("the call is out", () => agent.recorded.at(-1)?.modes.length === 1);
  slow.set();
  await stop;
  await world.settle();
  gate.set();
  await word;
  await world.settle();
  assert.deepEqual([agent.recorded.length, session.closed], [1, false]);
});

test(
  "a `/stop` with no turn running keeps the switches and the process of a call that answers",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    const ref = await world.opened("hello");
    await world.says("/plan on", ref.thread);
    await world.says("/bypass-permissions on", ref.thread);
    const gate = new AsyncEvent();
    t.after(() => gate.set());
    agent.gates.setPermissionMode = gate;
    const word = world.says("/plan off", ref.thread);
    await until("the call is out", () => agent.recorded.at(-1)?.modes.length === 2);
    await world.says("/stop", ref.thread);
    await world.settle();
    gate.set();
    await word;
    await world.settle();
    assert.deepEqual([agent.recorded.length, agent.sessions[0]?.closed], [1, false]);
    const { mode, bypass } = sess(world, ref).settings();
    assert.deepEqual([mode, bypass], ["plan", true]);
    assert.ok(world.shown(ref).includes(texts.THREAD_SET_STOPPED), world.shown(ref).join("\n"));
  },
);

for (const frozen of [false, true])
  test(
    `a \`/stop\` of a start whose mode call never answers says it was not sent [frozen: ${frozen}]`,
    LIMIT,
    async (t) => {
      const { world, agent, set } = await worldOf(t);
      await set({ plan: true });
      agent.silent = true;
      const sent = world.says("hello", undefined);
      await until("the call is out", () => agent.recorded.at(-1)?.modes.length === 1);
      const [ref] = world.sessions.liveThreads();
      assert.ok(ref);
      if (frozen) freezeInterrupt(agent);
      await world.says("/stop", ref.thread);
      await sent;
      await world.settle();
      assert.deepEqual(
        world.shown(ref).filter((text) => text !== "hello" && text !== "/stop"),
        [texts.NOT_SENT],
      );
      assert.deepEqual(prompted(agent), []);
    },
  );

for (const from of ["typed", "set"] as const)
  test(
    `a bypass off (${from}) before a start cancels a bypass on still being made`,
    LIMIT,
    async (t) => {
      const { world, agent, set } = await worldOf(t);
      const start = new AsyncEvent();
      const called = new AsyncEvent();
      t.after(() => {
        start.set();
        called.set();
      });
      agent.gates.start = start;
      agent.gates.setPermissionMode = called;
      const first = world.says("hello", undefined);
      await world.settle();
      const [ref] = world.sessions.liveThreads();
      assert.ok(ref);
      const stop = world.says("/stop", ref.thread);
      const on = world.says("/bypass-permissions on", ref.thread);
      await world.settle();
      start.set();
      await until(
        "the on is out",
        () => agent.recorded.at(-1)?.modes.includes(BYPASS_MODE) === true,
      );
      const turnedOff =
        from === "typed"
          ? world.says("/bypass-permissions off", ref.thread)
          : set({ bypass: false }, ref.thread);
      await world.settle(20);
      called.set();
      await Promise.all([first, stop, on, turnedOff]);
      await world.settle(20);
      assert.equal(stored(world, ref), false);
      await world.says("go on", ref.thread);
      await world.settle(20);
      off(world, ref, agent);
    },
  );

test("after a bypass off kept before a start, `/status` does not read bypass", LIMIT, async (t) => {
  const { world, agent } = await worldOf(t);
  const start = new AsyncEvent();
  t.after(() => start.set());
  agent.gates.start = start;
  const first = world.says("hello", undefined);
  await world.settle();
  const [ref] = world.sessions.liveThreads();
  assert.ok(ref);
  const stop = world.says("/stop", ref.thread);
  await world.settle(20);
  const on = world.says("/bypass-permissions on", ref.thread);
  await world.settle();
  start.set();
  await Promise.all([first, stop, on]);
  await world.settle(20);
  await world.says("/bypass-permissions off", ref.thread);
  await world.settle(20);
  await world.says("/status", ref.thread);
  await world.settle(20);
  assert.ok(!world.shown(ref).at(-1)?.includes(BYPASS_MODE), world.shown(ref).at(-1));
  assert.equal(sess(world, ref).settings().bypass, false);
});

test(
  "a message after a `/stop` frees a thread never run whose word's mode call is silent",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t, { promptDuringTurn: true });
    const start = new AsyncEvent();
    t.after(() => start.set());
    agent.gates.start = start;
    void world.says("hello", undefined);
    await world.settle();
    const [ref] = world.sessions.liveThreads();
    assert.ok(ref);
    void world.says("/stop", ref.thread);
    await world.settle(20);
    void world.says("/bypass-permissions on", ref.thread);
    await world.settle();
    agent.silent = true;
    start.set();
    await world.settle(20);
    // A start waits behind the word's call, and the stop comes before it is applied.
    void world.says("one", ref.thread);
    await world.settle(20);
    void world.says("/stop", ref.thread);
    await world.settle(20);
    agent.silent = false;
    void world.says("go on", ref.thread);
    await until("the message reaches an agent", () => prompted(agent).includes("go on"));
  },
);

for (const frozen of [false, true])
  test(
    `a thread deleted while its start's mode call never answers [frozen: ${frozen}]`,
    LIMIT,
    async (t) => {
      const { world, agent, set } = await worldOf(t);
      await set({ plan: true });
      agent.silent = true;
      void world.says("hello", undefined);
      await until("the call is out", () => agent.recorded.at(-1)?.modes.length === 1);
      const [ref] = world.sessions.liveThreads();
      assert.ok(ref);
      if (frozen) freezeInterrupt(agent);
      await world.inbound.deleted?.({ stop: [], threads: [ref], channels: [] });
      assert.equal(agent.sessions[0]?.closed, true);
      assert.deepEqual(prompted(agent), []);
    },
  );
