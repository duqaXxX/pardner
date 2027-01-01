/**
 * The `set` control of the chat (messages design 9): a channel's folder and what its next thread
 * starts with, or what a thread runs with, through the same functions as the words the owner types.
 * A set is all or nothing, and one whose signal is aborted (its device was removed, or it was
 * deleted) stores and applies nothing.
 */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Capabilities } from "../../../src/agent/seam.ts";
import type { SetValues } from "../../../src/chat/seam.ts";
import * as texts from "../../../src/core/texts.ts";
import { fill, named } from "../../../src/core/texts.ts";
import { AsyncEvent } from "../../support/fake-clock.ts";
import { ticked } from "../../support/memory-chat/marking.ts";
import {
  call,
  hold,
  PlainAgent,
  type PlainSession,
  type PlainStep,
  say,
} from "../../support/plain-agent.ts";
import { MessagesWorld, PLAIN_NAMES, type WorldOptions } from "./messages-world.ts";
import { BYPASS_MODE, DEFAULT_MODE, ModeAgent, PLAN_MODE } from "./mode-agent.ts";

const LIMIT = { timeout: 8000 };
const WORDS = { model: "model", effort: "effort" };
const NORMAL = { model: "default", effort: "default", mode: "normal" };

async function worldOf(
  t: Parameters<typeof MessagesWorld.make>[0],
  over: Partial<Capabilities> = {},
  options: WorldOptions = {},
) {
  const agent = new ModeAgent({ models: true, live: true, plan: true, words: WORDS });
  (agent as { capabilities: Capabilities }).capabilities = Object.freeze({
    ...agent.capabilities,
    ...over,
  });
  const world = await MessagesWorld.make(t, { agent, ...options });
  const set = (values: SetValues, thread?: string, signal?: AbortSignal) => {
    assert.ok(world.inbound.set);
    const place = { channel: world.channel, ...(thread !== undefined && { thread }) };
    return world.inbound.set(place, values, signal);
  };
  return { world, agent, set };
}

const stored = (world: MessagesWorld) => world.state.channel(world.channel)?.defaults ?? null;
const directory = (world: MessagesWorld) => world.state.channel(world.channel)?.directory;
const posted = (world: MessagesWorld) => world.chat.calls("tell").length + world.inChannel().length;
const settingsWritten = (world: MessagesWorld) =>
  world.chat.calls("settingsChanged").map((call) => call.args[0]);
const inside = (world: MessagesWorld, name: string) => {
  const made = join(world.folder, name);
  mkdirSync(made);
  return made;
};

test(
  "a set of a channel stores model, effort and modes at once and posts nothing",
  LIMIT,
  async (t) => {
    const { world, set } = await worldOf(t);
    const before = posted(world);
    const answer = await set({ model: "big", effort: "brief", plan: true, bypass: true });
    const chosen = { model: "big", effort: "brief", mode: "plan", bypass: true };
    assert.deepEqual(stored(world), chosen);
    assert.deepEqual(answer, {
      markdown: "New threads here start with big · effort brief · plan, then bypass.",
      defaults: chosen,
    });
    assert.equal(posted(world), before, "the answer is the control's, not a message");
  },
);

test("a set of a channel with one refused value stores none, folder included", LIMIT, async (t) => {
  const { world, set } = await worldOf(t);
  await world.opened(); // the model list is known from a session on
  const other = inside(world, "other");
  const refused = await set({ folder: other, model: "big", effort: "nope" });
  assert.match(refused.markdown, /`nope`|nope/);
  assert.equal(refused.defaults, undefined);
  assert.equal(refused.bind, undefined);
  assert.equal(stored(world), null);
  assert.equal(directory(world), world.folder);
});

test(
  "a set binds the folder as /bind writes it, and answers it applied with the values",
  LIMIT,
  async (t) => {
    const { world, set } = await worldOf(t);
    // What `bindForm` of the app writes: `./` before a leading blank or `~`, `/` after a trailing one.
    for (const [name, written] of [
      ["plain", "plain"],
      [" led", "./ led"],
      ["~tail ", "./~tail /"],
    ] as const) {
      const made = inside(world, name);
      const answer = await set({ folder: written, model: "big" });
      assert.equal(directory(world), made, written);
      assert.deepEqual(answer.bind, { folder: made, state: "usable", applied: true });
      assert.deepEqual(answer.defaults, { ...NORMAL, model: "big" });
      assert.ok(answer.markdown.includes(ticked(made)), answer.markdown);
    }
  },
);

test("a set with a folder outside the root stores nothing", LIMIT, async (t) => {
  const { world, set } = await worldOf(t);
  const answer = await set({ folder: "/", model: "big" });
  assert.equal(
    answer.markdown,
    fill(texts.BIND_OUTSIDE, { path: ticked("/"), root: world.folder }),
  );
  assert.equal(directory(world), world.folder);
  assert.equal(stored(world), null);
});

test("a set of a folder while a session works stores nothing", LIMIT, async (t) => {
  const { world, agent, set } = await worldOf(t);
  agent.next(say("Working."), hold());
  await world.opened();
  const other = inside(world, "other");
  const answer = await set({ folder: other, model: "big" });
  assert.equal(answer.markdown, texts.BIND_BUSY);
  assert.equal(directory(world), world.folder);
  assert.equal(stored(world), null);
  world.agentSession().release();
});

test("a set with a null folder removes the channel's folder, as /unbind does", LIMIT, async (t) => {
  const { world, set } = await worldOf(t);
  const answer = await set({ folder: null });
  assert.equal(directory(world), null);
  assert.equal(answer.markdown, texts.UNBIND_OK);
  assert.equal((await set({ folder: null })).markdown, texts.UNBIND_NONE);
});

test("a set with no value answers what a channel's next thread starts with", LIMIT, async (t) => {
  const { world, set } = await worldOf(t);
  const answer = await set({});
  assert.deepEqual(answer, {
    markdown: "New threads here start with the default model · effort default · normal.",
    defaults: NORMAL,
  });
  assert.equal(stored(world), null, "asking stores nothing");
});

test("a set in a channel the bot holds no record of says it has no folder", LIMIT, async (t) => {
  const { world, set } = await worldOf(t);
  world.state.removeChannel(world.channel);
  for (const values of [{}, { model: "big" }]) {
    const answer = await set(values);
    assert.equal(answer.markdown, fill(texts.UNBOUND_ANY, { root: world.folder }));
    assert.equal(world.state.channel(world.channel), null);
  }
});

test("a mode the agent does not have refuses the whole set of a channel", LIMIT, async (t) => {
  const modes = { default: "standard", auto: null, bypass: "unrestricted", plan: null };
  const { world, set } = await worldOf(t, { permissionModes: modes });
  const answer = await set({ model: "big", plan: true });
  assert.equal(answer.markdown, named(texts.PLAN_UNAVAILABLE, PLAIN_NAMES));
  assert.equal(stored(world), null);
});

test("a value the agent does not offer is not run", LIMIT, async (t) => {
  const { world, set } = await worldOf(t, { models: false });
  await assert.rejects(set({ model: "big" }));
  assert.equal(stored(world), null);
});

test(
  "a set in a thread changes the session and writes its settings, with no line",
  LIMIT,
  async (t) => {
    const { world, agent, set } = await worldOf(t);
    const ref = await world.opened("hello");
    const before = posted(world);
    const answer = await set({ model: "big", effort: "brief" }, ref.thread);
    await world.settle();
    assert.deepEqual(agent.recorded.at(-1)?.models, ["big"]);
    assert.deepEqual(agent.recorded.at(-1)?.efforts, ["brief"]);
    const settings = { model: "big", effort: "brief", mode: "normal", bypass: false };
    assert.deepEqual(answer, {
      markdown: "This thread runs Big 2 · effort brief · normal.",
      settings,
    });
    assert.deepEqual(settingsWritten(world).at(-1), settings);
    assert.equal(posted(world), before);
  },
);

test("a set of a thread with one refused value changes nothing", LIMIT, async (t) => {
  const { world, agent, set } = await worldOf(t);
  const ref = await world.opened("hello");
  const answer = await set({ model: "big", effort: "nope", plan: true }, ref.thread);
  assert.match(answer.markdown, /nope/);
  assert.deepEqual(agent.recorded.at(-1)?.models, []);
  assert.deepEqual(agent.recorded.at(-1)?.modes, []);
});

test("a mode a thread's agent does not have refuses the model too", LIMIT, async (t) => {
  const modes = { default: "standard", auto: null, bypass: null, plan: PLAN_MODE };
  const { world, agent, set } = await worldOf(t, { permissionModes: modes });
  const ref = await world.opened("hello");
  const answer = await set({ model: "big", bypass: true }, ref.thread);
  assert.equal(answer.markdown, named(texts.BYPASS_UNAVAILABLE, PLAIN_NAMES));
  assert.deepEqual(agent.recorded.at(-1)?.models, []);
});

test("a set of a thread turns plan and bypass on and off as the words do", LIMIT, async (t) => {
  const { world, agent, set } = await worldOf(t);
  const ref = await world.opened("hello");
  const session = () => world.sessions.get(ref.channel, ref.thread);
  const both = await set({ plan: true, bypass: true }, ref.thread);
  assert.deepEqual([session()?.planning, session()?.bypassAfterPlan], [true, true]);
  assert.equal(both.settings?.mode, "plan");
  const none = await set({ plan: false, bypass: false }, ref.thread);
  assert.deepEqual([session()?.planning, session()?.bypassInForce], [false, false]);
  assert.equal(none.settings?.mode, "normal");
  assert.ok(none.markdown, "a card shows the answer");
  assert.deepEqual(settingsWritten(world).at(-1), none.settings);
  assert.ok(agent.recorded.at(-1)?.modes.includes(PLAN_MODE));
});

test("bypass asked with a plan that does not take is not switched on", LIMIT, async (t) => {
  const { world, agent, set } = await worldOf(t);
  const ref = await world.opened("hello");
  agent.answers.set(PLAN_MODE, DEFAULT_MODE);
  const answer = await set({ plan: true, bypass: true }, ref.thread);
  const session = world.sessions.get(ref.channel, ref.thread);
  assert.deepEqual(
    [session?.planning, session?.bypassAfterPlan, session?.bypassInForce],
    [false, false, false],
  );
  assert.deepEqual(agent.recorded.at(-1)?.modes, [PLAN_MODE], "bypass is never sent");
  assert.notEqual(world.state.thread(ref.channel, ref.thread)?.bypass, true);
  assert.equal(
    answer.markdown,
    fill(named(texts.PLAN_KEPT_MODE, PLAIN_NAMES), { mode: DEFAULT_MODE }),
  );
});

test("a set aborted while plan is switched records no bypass to follow it", LIMIT, async (t) => {
  const { world, agent, set } = await worldOf(t);
  const ref = await world.opened("hello");
  agent.gates.setPermissionMode = new AsyncEvent();
  const aborter = new AbortController();
  const pending = set({ plan: true, bypass: true }, ref.thread, aborter.signal);
  await world.settle();
  assert.deepEqual(agent.recorded.at(-1)?.modes, [PLAN_MODE], "plan is on its way");
  aborter.abort();
  agent.gates.setPermissionMode.set();
  await pending;
  await world.settle();
  const session = world.sessions.get(ref.channel, ref.thread);
  assert.deepEqual([session?.bypassAfterPlan, session?.bypassInForce], [false, false]);
  assert.deepEqual(agent.recorded.at(-1)?.modes, [PLAN_MODE]);
});

test("plan off with bypass chosen sends one mode, the one the thread ends in", LIMIT, async (t) => {
  const { world, agent, set } = await worldOf(t);
  const ref = await world.opened("hello");
  await set({ plan: true }, ref.thread);
  await set({ plan: false, bypass: true }, ref.thread);
  const session = world.sessions.get(ref.channel, ref.thread);
  assert.deepEqual([session?.planning, session?.bypassInForce], [false, true]);
  assert.deepEqual(agent.recorded.at(-1)?.modes, [PLAN_MODE, BYPASS_MODE]);
  assert.equal(world.state.thread(ref.channel, ref.thread)?.bypass, true);
});

test("a plan off that fails arms no bypass that was asked with it", LIMIT, async (t) => {
  const { world, agent, set } = await worldOf(t);
  const ref = await world.opened("hello");
  await set({ plan: true }, ref.thread);
  agent.modeFails.set(BYPASS_MODE, new Error("no"));
  await set({ plan: false, bypass: true }, ref.thread);
  const session = world.sessions.get(ref.channel, ref.thread);
  assert.deepEqual([session?.planning, session?.bypassAfterPlan], [true, false]);
  assert.notEqual(world.state.thread(ref.channel, ref.thread)?.bypass, true);
});

/** A thread whose session runs in bypass, as `/bypass-permissions on` leaves it. */
async function inBypass(t: Parameters<typeof MessagesWorld.make>[0]) {
  const made = await worldOf(t);
  const ref = await made.world.opened("hello");
  await made.set({ bypass: true }, ref.thread);
  const session = made.world.sessions.get(ref.channel, ref.thread);
  assert.ok(session?.bypassInForce, "the thread runs in bypass");
  /** Bypass neither runs, nor waits for a plan, nor comes back at the next connect. */
  const revoked = () => {
    assert.deepEqual([session.bypassInForce, session.bypassAfterPlan], [false, false]);
    assert.equal(made.world.state.thread(ref.channel, ref.thread)?.bypass, false);
  };
  return { ...made, ref, session, revoked };
}

test("bypass is turned off though the plan asked with it does not take", LIMIT, async (t) => {
  const { agent, set, ref, revoked } = await inBypass(t);
  // The process stays in the mode it was in when asked, which by then is no longer bypass.
  agent.answers.set(PLAN_MODE, DEFAULT_MODE);
  await set({ plan: true, bypass: false }, ref.thread);
  revoked();
  // Plan is what leaves bypass: one call.
  assert.deepEqual(agent.recorded.at(-1)?.modes, [BYPASS_MODE, PLAN_MODE]);
});

test("bypass is turned off though the plan asked with it fails", LIMIT, async (t) => {
  const { agent, set, ref, revoked } = await inBypass(t);
  agent.modeFails.set(PLAN_MODE, new Error("no"));
  await set({ plan: true, bypass: false }, ref.thread);
  revoked();
});

test("bypass is turned off though the process is gone during the plan call", LIMIT, async (t) => {
  const { world, agent, set, ref, revoked } = await inBypass(t);
  const process = agent.sessions.at(-1);
  assert.ok(process);
  const held = new AsyncEvent();
  const send = process.setPermissionMode.bind(process);
  process.setPermissionMode = async (mode) => {
    if (mode === PLAN_MODE) await held.wait();
    return await send(mode);
  };
  const pending = set({ plan: true, bypass: false }, ref.thread);
  await world.settle();
  process.kill();
  await world.settle();
  held.set();
  await pending;
  await world.settle();
  revoked();
});

test("bypass is turned off though the plan off asked with it fails", LIMIT, async (t) => {
  const { world, agent, set } = await worldOf(t);
  const ref = await world.opened("hello");
  await set({ plan: true, bypass: true }, ref.thread);
  agent.modeFails.set(DEFAULT_MODE, new Error("no"));
  await set({ plan: false, bypass: false }, ref.thread);
  const session = world.sessions.get(ref.channel, ref.thread);
  assert.deepEqual([session?.planning, session?.bypassAfterPlan], [true, false]);
  assert.equal(world.state.thread(ref.channel, ref.thread)?.bypass, false);
});

test("a plan card open by the time plan takes arms no bypass", LIMIT, async (t) => {
  const { world, agent, set } = await worldOf(t);
  const ref = await world.opened("hello");
  // A turn already sent, whose request for a plan comes while the set's call is held.
  const asks = new AsyncEvent();
  const process = agent.sessions.at(-1) as PlainSession;
  process.playGate = asks.wait();
  agent.next(call("propose", { steps: "1. change it" }, { permission: true }), say("done"));
  await world.says("do it", ref.thread);
  await world.settle();
  agent.gates.setPermissionMode = new AsyncEvent();
  const pending = set({ plan: true, bypass: true }, ref.thread);
  await world.settle();
  asks.set();
  await world.asked("permission", ref);
  agent.gates.setPermissionMode.set();
  const answer = await pending;
  await world.settle();
  const session = world.sessions.get(ref.channel, ref.thread);
  assert.deepEqual([session?.bypassAfterPlan, session?.bypassInForce], [false, false]);
  assert.notEqual(world.state.thread(ref.channel, ref.thread)?.bypass, true);
  assert.equal(answer.markdown, texts.BYPASS_WAITS_FOR_PLAN);
});

test("a set with no value answers what the thread runs with", LIMIT, async (t) => {
  const { world, set } = await worldOf(t);
  const ref = await world.opened("hello");
  const answer = await set({}, ref.thread);
  assert.match(answer.markdown, /^This thread runs /);
  assert.equal(answer.settings?.mode, "normal");
  assert.deepEqual(settingsWritten(world), []);
});

test(
  "a set in a thread with no session, or one that names a folder, changes nothing",
  LIMIT,
  async (t) => {
    const { world, set } = await worldOf(t);
    const gone = "none";
    for (const [values, text] of [
      [{}, texts.NOT_A_SESSION],
      [{ model: "big" }, texts.NOT_A_SESSION],
      [{ plan: true }, texts.PLAN_NO_SESSION],
      [{ bypass: true }, texts.BYPASS_NO_SESSION],
    ] as const) {
      assert.deepEqual(await set(values, gone), { markdown: text });
    }
    const ref = await world.opened("hello");
    assert.deepEqual(await set({ folder: "x" }, ref.thread), {
      markdown: fill(texts.WORD_IN_THREAD, { word: "bind" }),
    });
    assert.deepEqual(await set({ folder: null }, ref.thread), {
      markdown: fill(texts.WORD_IN_THREAD, { word: "unbind" }),
    });
  },
);

test("a set aborted while it waits for the turn to end applies nothing", LIMIT, async (t) => {
  const { world, agent, set } = await worldOf(t);
  agent.next(say("Working."), hold());
  const ref = await world.opened("hello");
  const aborter = new AbortController();
  const pending = set({ model: "big", bypass: true }, ref.thread, aborter.signal);
  await world.settle();
  assert.deepEqual(agent.recorded.at(-1)?.models, [], "it waits for the turn");
  aborter.abort();
  world.agentSession().release();
  await pending;
  await world.settle();
  assert.deepEqual(agent.recorded.at(-1)?.models, []);
  assert.deepEqual(agent.recorded.at(-1)?.modes, []);
  assert.deepEqual(settingsWritten(world), []);
});

test("a set aborted before a mode switch is made sends none", LIMIT, async (t) => {
  const { world, agent, set } = await worldOf(t);
  const ref = await world.opened("hello");
  const session = world.sessions.get(ref.channel, ref.thread);
  assert.ok(session);
  await session.close(); // the switch has to connect again, which is held below
  agent.gates.start = new AsyncEvent();
  const aborter = new AbortController();
  const pending = set({ bypass: true }, ref.thread, aborter.signal);
  await world.settle();
  aborter.abort();
  agent.gates.start.set();
  await pending;
  await world.settle();
  assert.deepEqual(agent.recorded.at(-1)?.modes, []);
  assert.equal(world.state.thread(ref.channel, ref.thread)?.bypass, null);
});

test("a set aborted before it is stored changes neither folder nor defaults", LIMIT, async (t) => {
  const { world, set } = await worldOf(t);
  const other = inside(world, "other");
  const aborted = AbortSignal.abort();
  await set({ folder: other, model: "big" }, undefined, aborted);
  await set({ folder: null }, undefined, aborted);
  await set({ bypass: true }, undefined, aborted);
  assert.equal(directory(world), world.folder);
  assert.equal(stored(world), null);
});

test(
  "a plain agent with no plan mode and no models still answers what is in force",
  LIMIT,
  async (t) => {
    const world = await MessagesWorld.make(t, { agent: new PlainAgent() });
    const answer = await world.inbound.set?.({ channel: world.channel }, {});
    assert.ok(answer?.markdown);
  },
);

/** A thread with a turn held open, which a model or an effort waits for. */
async function working(t: Parameters<typeof MessagesWorld.make>[0]) {
  const made = await worldOf(t);
  made.agent.next(say("Working."), hold());
  const ref = await made.world.opened("hello");
  const session = made.world.sessions.get(ref.channel, ref.thread);
  assert.ok(session);
  return { ...made, ref, session };
}
const storedBypass = (world: MessagesWorld, ref: { channel: string; thread: string }) =>
  world.state.thread(ref.channel, ref.thread)?.bypass;

for (const via of ["a control", "the typed word"] as const)
  test(
    `bypass turned off by ${via} holds over an earlier set that still waits for the turn`,
    LIMIT,
    async (t) => {
      const { world, agent, set, ref, session } = await working(t);
      const early = set({ model: "big", bypass: true }, ref.thread);
      await world.settle();
      if (via === "a control") await set({ bypass: false }, ref.thread);
      else await world.says("/bypass-permissions off", ref.thread);
      await world.settle();
      world.agentSession().release();
      const answer = await early;
      await world.settle();
      assert.equal(session.bypassInForce, false);
      assert.equal(storedBypass(world, ref), false);
      assert.ok(!agent.recorded.at(-1)?.modes.includes(BYPASS_MODE), "bypass is never sent");
      assert.deepEqual(agent.recorded.at(-1)?.models, ["big"], "the model is no mode");
      assert.ok(answer.markdown.includes(texts.MODE_CHANGED_AGAIN), answer.markdown);
      assert.equal(answer.settings?.mode, "normal");
    },
  );

test("a later plan choice does not drop the bypass an earlier set waits with", LIMIT, async (t) => {
  const { world, set, ref, session } = await working(t);
  const early = set({ model: "big", bypass: true }, ref.thread);
  await world.settle();
  await set({ plan: true }, ref.thread);
  world.agentSession().release();
  await early;
  await world.settle();
  assert.deepEqual([session.planning, session.bypassAfterPlan], [true, true]);
});

test(
  "bypass off and plan on beside a model hold at once, and the model waits",
  LIMIT,
  async (t) => {
    const { world, agent, set, ref, session } = await working(t);
    await set({ bypass: true }, ref.thread);
    const pending = set({ model: "big", plan: true, bypass: false }, ref.thread);
    await world.settle();
    assert.deepEqual([session.planning, session.bypassAfterPlan], [true, false]);
    assert.equal(storedBypass(world, ref), false);
    assert.deepEqual(agent.recorded.at(-1)?.models, [], "the model waits for the turn");
    assert.partialDeepStrictEqual(settingsWritten(world).at(-1), { mode: "plan" });
    world.agentSession().release();
    const answer = await pending;
    await world.settle();
    assert.deepEqual(agent.recorded.at(-1)?.models, ["big"]);
    assert.equal(answer.settings?.model, "big");
    assert.match(answer.markdown, /^This thread runs Big 2 .*\nPlan mode is on/);
  },
);

test("plan on and bypass beside a model record bypass after the model", LIMIT, async (t) => {
  const { world, agent, set, ref, session } = await working(t);
  const pending = set({ model: "big", plan: true, bypass: true }, ref.thread);
  await world.settle();
  assert.deepEqual([session.planning, session.bypassAfterPlan], [true, false]);
  world.agentSession().release();
  const answer = await pending;
  assert.deepEqual([session.planning, session.bypassAfterPlan], [true, true]);
  assert.ok(!agent.recorded.at(-1)?.modes.includes(BYPASS_MODE), "bypass is never sent in plan");
  assert.ok(answer.markdown.includes(named(texts.BYPASS_ON_PLANNING, PLAIN_NAMES)));
});

test("plan off beside a model follows the model", LIMIT, async (t) => {
  const { world, set, ref, session } = await working(t);
  await set({ plan: true }, ref.thread);
  const pending = set({ model: "big", plan: false }, ref.thread);
  await world.settle();
  assert.equal(session.planning, true);
  world.agentSession().release();
  await pending;
  assert.equal(session.planning, false);
});

test("a bad value refuses the whole set, the bypass off beside it included", LIMIT, async (t) => {
  const { world, set, ref, session } = await working(t);
  await set({ bypass: true }, ref.thread);
  const answer = await set({ effort: "nope", bypass: false }, ref.thread);
  assert.match(answer.markdown, /nope/);
  assert.equal(session.bypassInForce, true);
  world.agentSession().release();
});

test("a plan that does not take keeps the model as it was too", LIMIT, async (t) => {
  const { world, agent, set } = await worldOf(t);
  const ref = await world.opened("hello");
  agent.answers.set(PLAN_MODE, DEFAULT_MODE);
  const answer = await set({ model: "big", plan: true, bypass: true }, ref.thread);
  assert.deepEqual(agent.recorded.at(-1)?.models, []);
  assert.notEqual(storedBypass(world, ref), true);
  assert.ok(answer.markdown.endsWith(texts.THREAD_KEPT_MODEL), answer.markdown);
  assert.equal(answer.settings?.mode, "normal");
});

test("`/stop` after bypass off held says that the model was not changed", LIMIT, async (t) => {
  const { world, agent, set, ref } = await working(t);
  await set({ bypass: true }, ref.thread);
  const pending = set({ model: "big", bypass: false }, ref.thread);
  await world.settle();
  await world.says("/stop", ref.thread);
  const answer = await pending;
  assert.deepEqual(agent.recorded.at(-1)?.models, []);
  assert.ok(answer.markdown.includes(texts.THREAD_SET_STOPPED_MODEL), answer.markdown);
  assert.ok(!answer.markdown.includes("nothing changed"), answer.markdown);
  assert.equal(answer.settings?.mode, "normal");
});

test("a set that fails half way answers with what is in force and writes it", LIMIT, async (t) => {
  const { world, agent, set } = await worldOf(t);
  const ref = await world.opened("hello");
  agent.modeFails.set(BYPASS_MODE, new Error("no"));
  const answer = await set({ model: "big", bypass: true }, ref.thread);
  await world.settle();
  assert.match(answer.markdown, /Error/);
  assert.equal(answer.settings?.model, "big");
  assert.equal(answer.settings?.mode, "normal");
  assert.deepEqual(settingsWritten(world).at(-1), answer.settings);
});

for (const how of ["dies", "is aborted"] as const)
  test(`plan off with bypass whose mode call ${how} stores no bypass`, LIMIT, async (t) => {
    const { world, agent, set } = await worldOf(t);
    const ref = await world.opened("hello");
    await set({ plan: true }, ref.thread);
    const session = world.sessions.get(ref.channel, ref.thread);
    agent.gates.setPermissionMode = new AsyncEvent();
    if (how === "dies") agent.modeFails.set(BYPASS_MODE, new Error("gone"));
    const aborter = new AbortController();
    const pending = set({ plan: false, bypass: true }, ref.thread, aborter.signal);
    await world.settle();
    if (how === "dies") agent.sessions.at(-1)?.kill();
    else aborter.abort();
    await world.settle();
    agent.gates.setPermissionMode.set();
    await pending;
    await world.settle();
    assert.notEqual(storedBypass(world, ref), true);
    if (how === "is aborted") {
      assert.deepEqual(agent.recorded.at(-1)?.modes, [PLAN_MODE, BYPASS_MODE, PLAN_MODE]);
      assert.deepEqual([session?.planning, session?.bypassInForce], [true, false]);
    }
  });

test("an aborted plan off leaves the bypass that waited waiting", LIMIT, async (t) => {
  const { world, agent, set } = await worldOf(t);
  const ref = await world.opened("hello");
  await set({ plan: true, bypass: true }, ref.thread);
  const session = world.sessions.get(ref.channel, ref.thread);
  agent.gates.setPermissionMode = new AsyncEvent();
  const aborter = new AbortController();
  const pending = set({ plan: false }, ref.thread, aborter.signal);
  await world.settle();
  aborter.abort();
  agent.gates.setPermissionMode.set();
  await pending;
  await world.settle();
  assert.deepEqual([session?.planning, session?.bypassAfterPlan], [true, true]);
  assert.equal(storedBypass(world, ref), false);
});

test(
  "bypass whose sender is removed during the mode call is left again and not stored",
  LIMIT,
  async (t) => {
    const { world, agent, set } = await worldOf(t);
    const ref = await world.opened("hello");
    const session = world.sessions.get(ref.channel, ref.thread);
    agent.gates.setPermissionMode = new AsyncEvent();
    const aborter = new AbortController();
    const pending = set({ bypass: true }, ref.thread, aborter.signal);
    await world.settle();
    aborter.abort();
    agent.gates.setPermissionMode.set();
    await pending;
    await world.settle();
    assert.equal(storedBypass(world, ref), null);
    assert.equal(session?.bypassInForce, false);
    assert.deepEqual(agent.recorded.at(-1)?.modes, [BYPASS_MODE, DEFAULT_MODE]);
  },
);

test("a channel's set aborted while its folder is bound stores no defaults", LIMIT, async (t) => {
  const { world, set } = await worldOf(t);
  const other = inside(world, "other");
  const held = new AsyncEvent();
  const bind = world.sessions.bind.bind(world.sessions);
  world.sessions.bind = async (channel, directory) => {
    await held.wait();
    return await bind(channel, directory);
  };
  const aborter = new AbortController();
  const pending = set({ folder: other, bypass: true }, undefined, aborter.signal);
  await world.settle();
  aborter.abort();
  held.set();
  await pending;
  assert.equal(stored(world), null);
});

test(
  "a value the defaults no longer take once the folder is bound is said, not dropped",
  LIMIT,
  async (t) => {
    const { world, set } = await worldOf(t);
    await world.opened(); // the model list is known from a session on
    const other = inside(world, "other");
    const held = new AsyncEvent();
    const bind = world.sessions.bind.bind(world.sessions);
    world.sessions.bind = async (channel, directory) => {
      await held.wait();
      return await bind(channel, directory);
    };
    const pending = set({ folder: other, effort: "brief" });
    await world.settle();
    await set({ model: "small" });
    held.set();
    const answer = await pending;
    assert.match(answer.markdown, /Small 1/);
    assert.equal(stored(world)?.effort, "default");
  },
);

test("a thread's effort an agent cannot change live is refused", LIMIT, async (t) => {
  const { world, agent, set } = await worldOf(t, { liveEffort: false });
  const ref = await world.opened("hello");
  const answer = await set({ model: "big", effort: "brief" }, ref.thread);
  const refusal = named(texts.THREAD_EFFORT_AT_START, PLAIN_NAMES);
  assert.equal(answer.markdown, fill(refusal, { kept: texts.THREAD_KEPT }));
  assert.deepEqual(agent.recorded.at(-1)?.models, [], "all or nothing");
});

for (const planning of [false, true])
  test(
    `bypass asked with plan off that the agent does not take is said (planning: ${planning})`,
    LIMIT,
    async (t) => {
      const { world, agent, set } = await worldOf(t);
      const ref = await world.opened("hello");
      if (planning) await set({ plan: true }, ref.thread);
      agent.answers.set(BYPASS_MODE, DEFAULT_MODE);
      const answer = await set({ plan: false, bypass: true }, ref.thread);
      assert.equal(
        answer.markdown,
        fill(named(texts.BYPASS_KEPT_MODE, PLAIN_NAMES), { mode: DEFAULT_MODE }),
      );
    },
  );

/** Holds the thread's setup lock, behind which the switches wait in the order they ask for it. */
async function setupHeld(session: object): Promise<() => void> {
  const { setupLock } = session as { setupLock: { acquire(): Promise<() => void> } };
  return await setupLock.acquire();
}

for (const values of [
  { plan: true, bypass: false },
  { model: "big", plan: true, bypass: false },
] as const)
  test(
    `a plan chosen again does not keep the bypass off of ${JSON.stringify(values)} from being made`,
    LIMIT,
    async (t) => {
      const { world, set } = await worldOf(t);
      const ref = await world.opened("hello");
      await set({ bypass: true }, ref.thread);
      const session = world.sessions.get(ref.channel, ref.thread);
      assert.ok(session);
      const release = await setupHeld(session);
      const early = set(values, ref.thread);
      await world.settle();
      const later = world.says("/plan off", ref.thread);
      await world.settle();
      release();
      const answer = await early;
      await later;
      await world.settle();
      assert.equal(storedBypass(world, ref), false);
      assert.equal(session.bypassInForce, false);
      assert.ok(
        answer.markdown.includes(named(texts.PLAN_ON_THREAD, PLAIN_NAMES)),
        answer.markdown,
      );
    },
  );

/** A thread in plan mode with a turn held open, which `then` goes on with once released. */
async function planningWork(t: Parameters<typeof MessagesWorld.make>[0], ...then: PlainStep[]) {
  const made = await worldOf(t);
  const ref = await made.world.opened("hello");
  await made.set({ plan: true }, ref.thread);
  made.agent.next(say("Working."), hold(), ...then);
  await made.world.says("plan it", ref.thread);
  await made.world.settle();
  const session = made.world.sessions.get(ref.channel, ref.thread);
  assert.ok(session);
  return { ...made, ref, session };
}
const sentBypass = (agent: ModeAgent) =>
  agent.recorded.some((session) => session.modes.includes(BYPASS_MODE));

for (const [what, values] of [
  ["asked with plan on", { model: "big", plan: true, bypass: true }],
  ["asked while the session planned", { model: "big", bypass: true }],
] as const)
  test(`a bypass ${what} is not turned on once plan mode is lost`, LIMIT, async (t) => {
    const { world, agent, set, ref, session } = await planningWork(t);
    const pending = set(values, ref.thread);
    await world.settle();
    world.agentSession().kill();
    const answer = await pending;
    await world.settle();
    assert.equal(session.planning, false, "precondition: the plan went with the process");
    assert.equal(session.bypassInForce, false);
    assert.notEqual(storedBypass(world, ref), true);
    assert.equal(sentBypass(agent), false);
    assert.ok(answer.markdown.includes(texts.MODE_CHANGED_AGAIN), answer.markdown);
    assert.equal(answer.settings?.model, "big");
  });

test("a bypass asked with plan on follows an owner who leaves plan himself", LIMIT, async (t) => {
  const { world, set, ref, session } = await planningWork(t);
  const pending = set({ model: "big", plan: true, bypass: true }, ref.thread);
  await world.settle();
  await world.says("/plan off", ref.thread);
  await world.settle();
  world.agentSession().release();
  await pending;
  await world.settle();
  assert.deepEqual([session.planning, session.bypassInForce], [false, true]);
});

test("a bypass asked with plan on follows the owner's approval of the plan", LIMIT, async (t) => {
  const proposal = call("propose", { steps: "1" }, { permission: true });
  const { world, set, ref, session } = await planningWork(t, proposal, say("done"));
  const pending = set({ model: "big", plan: true, bypass: true }, ref.thread);
  await world.settle();
  world.agentSession().release();
  const request = await world.asked("permission", ref);
  const allow = { type: "permission", allow: true } as const;
  await world.inbound.answer(ref, request.requestId, allow, request.message);
  await pending;
  await world.settle();
  assert.deepEqual([session.planning, session.bypassInForce], [false, true]);
});

test(
  "a bypass asked for a plan is judged by how the latest plan ended, not an earlier one",
  LIMIT,
  async (t) => {
    const { world, agent, set, ref, session } = await planningWork(t);
    const pending = set({ model: "big", plan: true, bypass: true }, ref.thread);
    await world.settle();
    // The owner leaves this plan and starts another, which goes with the process.
    await world.says("/plan off", ref.thread);
    await world.says("/plan on", ref.thread);
    await world.settle();
    assert.equal(session.planning, true);
    world.agentSession().kill();
    await pending;
    await world.settle();
    assert.equal(session.planning, false, "precondition: the latest plan was lost");
    assert.deepEqual([session.bypassInForce, sentBypass(agent)], [false, false]);
    assert.notEqual(storedBypass(world, ref), true);
  },
);

test(
  "`/bypass-permissions on` typed for a plan that is lost before it is made turns nothing on",
  LIMIT,
  async (t) => {
    const { world, agent, ref, session } = await planningWork(t);
    const release = await setupHeld(session);
    const typed = world.says("/bypass-permissions on", ref.thread);
    await world.settle();
    world.agentSession().kill();
    await world.settle();
    release();
    await typed;
    await world.settle();
    assert.deepEqual([session.bypassInForce, sentBypass(agent)], [false, false]);
    assert.notEqual(storedBypass(world, ref), true);
    assert.ok(world.shown(ref).includes(texts.MODE_CHANGED_AGAIN));
  },
);

/** What a `/stop` answers a set that made something before it (design 2027-01-01, 5). */
const STOPPED_AFTER = "`/stop` came before the change was made.";
const said = (text: texts.Named) => named(text, PLAIN_NAMES);

/** A thread, and a set of it held at the setup lock while `meanwhile` runs. */
async function heldSet(
  t: Parameters<typeof MessagesWorld.make>[0],
  values: SetValues,
  before: SetValues | null,
  meanwhile: (world: MessagesWorld, thread: string) => Promise<unknown>,
) {
  const { world, agent, set } = await worldOf(t);
  const ref = await world.opened("hello");
  if (before !== null) await set(before, ref.thread);
  const session = world.sessions.get(ref.channel, ref.thread) as unknown as {
    setupLock: { acquire(): Promise<() => void> };
  };
  const release = await session.setupLock.acquire();
  t.after(release);
  const pending = set(values, ref.thread);
  await world.settle();
  const other = meanwhile(world, ref.thread);
  await world.settle();
  release();
  const answer = await pending;
  await other;
  await world.settle();
  return { world, agent, ref, answer };
}

test("a set says the bypass off it made beside a plan off chosen again", LIMIT, async (t) => {
  const { answer } = await heldSet(
    t,
    { plan: false, bypass: false },
    { bypass: true },
    (world, thread) => world.says("/plan on", thread),
  );
  assert.equal(
    answer.markdown,
    [said(texts.BYPASS_OFF_PLANNING), texts.MODE_CHANGED_AGAIN].join("\n"),
  );
});

test("a set says the plan it made beside a bypass on chosen again", LIMIT, async (t) => {
  const { answer } = await heldSet(t, { plan: true, bypass: true }, null, (world, thread) =>
    world.says("/bypass-permissions off", thread),
  );
  assert.equal(answer.markdown, [said(texts.PLAN_ON_THREAD), texts.MODE_CHANGED_AGAIN].join("\n"));
});

test(
  "a `/stop` after a set's plan took says so, and not that nothing changed",
  LIMIT,
  async (t) => {
    const { answer } = await heldSet(t, { plan: true, bypass: true }, null, (world, thread) =>
      world.says("/stop", thread),
    );
    assert.equal(answer.markdown, [said(texts.PLAN_ON_THREAD), STOPPED_AFTER].join("\n"));
  },
);

test("a `/stop` after a set's model took does not say that nothing changed", LIMIT, async (t) => {
  const { world, agent, set } = await worldOf(t);
  const ref = await world.opened("hello");
  await set({ plan: true }, ref.thread);
  agent.silent = true;
  const pending = set({ model: "big", plan: false }, ref.thread);
  await world.settle();
  await world.says("/stop", ref.thread);
  // With no turn running, what ends the silent call is what needs the setup lock next.
  agent.silent = false;
  await world.says("go on", ref.thread);
  const answer = await pending;
  assert.deepEqual(agent.recorded[0]?.models, ["big"]);
  assert.ok(answer.markdown.endsWith(STOPPED_AFTER), answer.markdown);
});

test("a set whose plan does not take says the bypass off it made too", LIMIT, async (t) => {
  const { world, agent, set } = await worldOf(t);
  const ref = await world.opened("hello");
  await set({ bypass: true }, ref.thread);
  agent.answers.set(PLAN_MODE, DEFAULT_MODE);
  const answer = await set({ plan: true, bypass: false }, ref.thread);
  assert.ok(answer.markdown.includes(said(texts.BYPASS_OFF_THREAD)), answer.markdown);
});

test("a typed bypass off stopped while its connect fails is answered as off", LIMIT, async (t) => {
  const { world, agent, set } = await worldOf(t);
  const ref = await world.opened("hello");
  await set({ bypass: true }, ref.thread);
  agent.sessions.at(-1)?.kill();
  await world.settle();
  let fail = (_error: Error) => {};
  agent.start = () =>
    new Promise((_resolve, reject) => {
      fail = reject;
    });
  const word = world.says("/bypass-permissions off", ref.thread);
  await world.settle();
  await world.says("/stop", ref.thread);
  await world.settle();
  fail(new Error("no login"));
  await word;
  await world.settle();
  assert.equal(storedBypass(world, ref), false);
  assert.ok(world.shown(ref).includes(said(texts.BYPASS_OFF_THREAD)), world.shown(ref).join("\n"));
  assert.ok(!world.shown(ref).includes(texts.THREAD_SET_STOPPED));
});
