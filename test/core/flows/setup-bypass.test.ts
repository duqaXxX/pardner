/**
 * The bypass of a thread's start over the memory chat: the mode the channel's defaults ask for, what
 * `/bypass-permissions` does before and after it, and the folder whose own settings start the agent in bypass
 * (`native`), where `normal` leaves the folder's mode alone and an explicit `/bypass-permissions off` outlives
 * a rebuilt session, a lost process and a restart. The agent is the plain one with models and the modes of `ModeAgent`.
 */
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { ThreadRef, TurnEndFields } from "../../../src/chat/seam.ts";
import type { Choice } from "../../../src/core/setup.ts";
import * as texts from "../../../src/core/texts.ts";
import { named } from "../../../src/core/texts.ts";
import { OWNER } from "../../support/memory-chat.ts";
import { say } from "../../support/plain-agent.ts";
import { HoldWorld } from "./hold-world.ts";
import { PLAIN_NAMES } from "./messages-world.ts";
import { AUTO_MODE, BYPASS_MODE, DEFAULT_MODE, ModeAgent } from "./mode-agent.ts";

const LIMIT = { timeout: 8000 };

/** The private member a test calls to lose a session's process, as a reader crash does. */
interface Internals {
  dropClient(): Promise<void>;
}

/** A world over an agent that starts in `native`, a folder whose own settings choose its mode. */
async function worldOf(t: TestContext, native = DEFAULT_MODE, auto = false, plan = false) {
  const agent = new ModeAgent({ models: true, live: true, auto, plan });
  agent.native = native;
  const world = await HoldWorld.make(t, { agent });
  return { world, agent };
}

/** A thread whose first message was held for a neighbour and cancelled: its start is undone. */
async function undone(t: TestContext, channel?: Partial<Choice>, native = DEFAULT_MODE) {
  const { world, agent } = await worldOf(t, native, false, true);
  await world.busy(); // a neighbour in the folder: the hold asks, and Cancel undoes the start
  if (channel !== undefined) world.useDefaults(channel);
  const { ref, sending, question } = await world.held();
  await world.chat.as(OWNER).answers(question.requestId, { type: "hold", send: false });
  await sending;
  await world.settle();
  return { world, agent, ref };
}

/** Sends the thread's next message, beside the neighbour; the mode its process is left in. */
async function sentAgain(world: HoldWorld, agent: ModeAgent, ref: ThreadRef) {
  const next = world.says("again", ref.thread);
  const question = await world.asked("hold", ref);
  await world.chat.as(OWNER).answers(question.requestId, { type: "hold", send: true });
  await next;
  await world.settle();
  return agent.recorded.at(-1)?.current;
}

test("bypass on typed in a thread whose start was undone is refused", LIMIT, async (t) => {
  const { world, agent, ref } = await undone(t);
  await world.says("/bypass-permissions on", ref.thread);
  assert.equal(world.stored(ref)?.bypass ?? null, null);
  assert.ok(world.shown(ref).includes(texts.BYPASS_BEFORE_START));
  assert.deepEqual(world.chat.calls("acknowledge"), []); // nothing took effect: no mark
  assert.deepEqual(agent.recorded.at(-1)?.modes ?? [], []);
});

for (const from of ["typed", "set"] as const)
  test(`a bypass off (${from}) in a thread whose start was undone is kept`, LIMIT, async (t) => {
    const { world, agent, ref } = await undone(t, { mode: "bypass" });
    const off = named(texts.BYPASS_OFF_THREAD, PLAIN_NAMES);
    if (from === "typed") {
      await world.says("/bypass-permissions off", ref.thread);
      assert.equal(world.shown(ref).at(-1), off);
      assert.equal(world.chat.calls("acknowledge").length, 1); // the word took effect
    } else {
      const answer = await world.inbound.set!(
        { channel: ref.channel, thread: ref.thread },
        { bypass: false },
      );
      assert.equal(answer.markdown, off);
    }
    assert.notEqual(await sentAgain(world, agent, ref), BYPASS_MODE);
  });

test(
  "`/status` does not read bypass after an off in a folder that starts in it",
  LIMIT,
  async (t) => {
    const { world, ref } = await undone(t, undefined, BYPASS_MODE);
    await world.says("/bypass-permissions off", ref.thread);
    await world.says("/status", ref.thread);
    await world.settle();
    assert.ok(!world.shown(ref).at(-1)?.includes(BYPASS_MODE), world.shown(ref).at(-1));
  },
);

test("a set of bypass off with plan before a start keeps the off alone", LIMIT, async (t) => {
  const { world, agent, ref } = await undone(t, { mode: "bypass" });
  const answer = await world.inbound.set!(
    { channel: ref.channel, thread: ref.thread },
    { plan: true, bypass: false },
  );
  const off = named(texts.BYPASS_OFF_THREAD, PLAIN_NAMES);
  assert.equal(answer.markdown, `${off}\n${texts.PLAN_BEFORE_START}`);
  assert.equal(await sentAgain(world, agent, ref), DEFAULT_MODE);
});

test("the refusal before a start names no setup card", () => {
  assert.ok(!texts.BYPASS_BEFORE_START.includes("setup"));
  assert.ok(!texts.PLAN_BEFORE_START.includes("setup"));
});

test(
  "a native bypass folder starts in bypass with nothing stored and no explicit off",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t, BYPASS_MODE);
    const ref = await world.opened("hello");
    assert.equal(world.session(ref).nativeMode, BYPASS_MODE);
    assert.deepEqual(await world.prompts(), ["hello"]);
    assert.deepEqual(agent.recorded.at(-1)?.modes, []); // the process already runs in bypass
    assert.equal(world.stored(ref)?.bypass, null); // the owner's settings decide
    assert.equal(world.session(ref).bypass, true);
  },
);

test("a channel's bypass default stores bypass and switches a default folder", LIMIT, async (t) => {
  const { world, agent } = await worldOf(t);
  world.useDefaults({ mode: "bypass" });
  const ref = await world.opened("hello");
  assert.equal(world.stored(ref)?.bypass, true);
  assert.equal(agent.recorded.at(-1)?.modes.at(-1), BYPASS_MODE);
  assert.deepEqual(await world.prompts(), ["hello"]);
});

test(
  "a native bypass folder with bypass in the settings stays on through a model and an effort",
  LIMIT,
  async (t) => {
    const { world } = await worldOf(t, BYPASS_MODE);
    world.useDefaults({ model: "big", effort: "brief", mode: "bypass" });
    const ref = await world.opened("hello");
    assert.equal(world.stored(ref)?.bypass, true);
    assert.equal(world.stored(ref)?.effort, "brief");
  },
);

test("/bypass-permissions off in an auto mode thread returns to auto mode", LIMIT, async (t) => {
  // An owner whose own settings start the agent in its automatic mode.
  const { world, agent } = await worldOf(t, AUTO_MODE, true);
  const ref = await world.opened("hi");
  await world.says("/bypass-permissions on", ref.thread);
  await world.says("/bypass-permissions off", ref.thread);
  assert.deepEqual(agent.recorded[0]?.modes, [BYPASS_MODE, AUTO_MODE]);
  assert.ok(world.shown(ref).includes(texts.BYPASS_ON_THREAD));
  assert.ok(world.shown(ref).includes(named(texts.BYPASS_OFF_THREAD, PLAIN_NAMES)));
});

test("a connect records the mode the agent answers to the one it asked for", LIMIT, async (t) => {
  const { world, agent } = await worldOf(t, BYPASS_MODE, true);
  agent.answers.set(DEFAULT_MODE, AUTO_MODE); // the agent returns to its automatic mode instead
  const ref = await world.opened("hello");
  await world.says("/bypass-permissions off", ref.thread);
  assert.equal(agent.recorded.at(-1)?.modes.at(-1), DEFAULT_MODE);
  assert.equal(world.session(ref).mode, AUTO_MODE);
});

/** A native-bypass folder's thread that ran a turn, then `/bypass-permissions off` when `off`. */
async function ranInANativeBypassFolder(world: HoldWorld, agent: ModeAgent, off = true) {
  agent.native = BYPASS_MODE;
  const ref = await world.opened("hello");
  if (off) await world.says("/bypass-permissions off", ref.thread);
  assert.ok(world.stored(ref)?.sessionId, "the thread ran");
  return ref;
}

test("an explicit off survives an idle close", LIMIT, async (t) => {
  const { world, agent } = await worldOf(t);
  const ref = await ranInANativeBypassFolder(world, agent);
  const session = world.session(ref);
  await session.close();
  await world.says("second", ref.thread);
  await world.settle();
  const fresh = world.sessions.get(ref.channel, ref.thread);
  assert.ok(fresh !== null && fresh !== session);
  assert.deepEqual(await world.prompts(), ["hello", "second"]);
  assert.equal(agent.recorded.at(-1)?.modes.at(-1), DEFAULT_MODE); // not back in the folder's own bypass
  assert.equal(fresh.bypass, false);
});

test("an explicit off survives a lost client", LIMIT, async (t) => {
  const { world, agent } = await worldOf(t);
  const ref = await ranInANativeBypassFolder(world, agent);
  const session = world.session(ref);
  await (session as unknown as Internals).dropClient(); // the reader-crash path
  await world.says("second", ref.thread);
  await world.settle();
  assert.equal(agent.recorded.at(-1)?.modes.at(-1), DEFAULT_MODE);
  assert.equal(session.bypass, false);
});

test("/bypass-permissions off in a native folder survives a restart", LIMIT, async (t) => {
  const { world, agent } = await worldOf(t);
  const ref = await ranInANativeBypassFolder(world, agent, false);
  const session = world.session(ref);
  assert.equal(session.bypass, true);
  await world.says("/bypass-permissions off", ref.thread);
  assert.equal(agent.recorded.at(-1)?.modes.at(-1), DEFAULT_MODE);
  await session.close(); // the restart: a new object from state.json
  await world.says("second", ref.thread);
  await world.settle();
  assert.equal(agent.recorded.at(-1)?.modes.at(-1), DEFAULT_MODE);
  assert.equal(world.session(ref).bypass, false);
});

test("a thread that never chose keeps the folders own bypass", LIMIT, async (t) => {
  const { world, agent } = await worldOf(t);
  const ref = await ranInANativeBypassFolder(world, agent, false); // started in the folder's own bypass
  await world.says("/bypass-permissions off", ref.thread);
  world.state.setBypass(ref.channel, ref.thread, null); // never chosen
  const session = world.session(ref);
  await (session as unknown as Internals).dropClient();
  await session.ensureConnected();
  assert.deepEqual(agent.recorded.at(-1)?.modes, []); // left as the agent started it
  assert.equal(session.bypass, true);
});

test("the channel status row reads the effective bypass", LIMIT, async (t) => {
  const { world, agent } = await worldOf(t);
  const ref = await ranInANativeBypassFolder(world, agent);
  await world.says("/status");
  assert.ok(
    !(world.chat.texts(world.channel).at(-1) as string).includes(texts.STATUS_CHANNEL_BYPASS),
  );
  world.state.setBypass(ref.channel, ref.thread, null); // never chosen: the folder's bypass runs
  // With no process the stored choice speaks; a live one speaks for the mode it runs in.
  await (world.session(ref) as unknown as Internals).dropClient();
  await world.says("/status");
  assert.ok(
    (world.chat.texts(world.channel).at(-1) as string).includes(texts.STATUS_CHANNEL_BYPASS),
  );
});

const turnEndsOf = (world: HoldWorld): TurnEndFields[] =>
  world.chat.calls("showTurnEnd").map((call) => call.args[0] as TurnEndFields);

const keptIn = (mode: string) => texts.fill(named(texts.BYPASS_KEPT_MODE, PLAIN_NAMES), { mode });

// #195: the owner's stored choice and the bypass in force are two things; /status, the turn-end message and
// the reply to `/bypass-permissions` follow the mode the agent answered.
test(
  "/bypass-permissions on answered with another mode says the mode in force, and /status and the turn-end message follow it",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    agent.answers.set(BYPASS_MODE, DEFAULT_MODE); // the agent keeps its own mode
    agent.next(say("one"), say("two"));
    const ref = await world.opened("hi");
    await world.says("/bypass-permissions on", ref.thread);
    assert.equal(world.stored(ref)?.bypass, true); // the owner's choice is kept
    assert.ok(world.shown(ref).includes(keptIn(DEFAULT_MODE)));
    assert.ok(!world.shown(ref).includes(texts.BYPASS_ON_THREAD));
    await world.says("/status", ref.thread);
    assert.ok(world.shown(ref).at(-1)?.includes(`Mode: \`${DEFAULT_MODE}\``));
    await world.says("again", ref.thread);
    await world.settle();
    assert.equal(turnEndsOf(world).at(-1)?.bypass, false);
  },
);

test(
  "the channel status row follows the mode the agent answered to /bypass-permissions on",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    agent.answers.set(BYPASS_MODE, DEFAULT_MODE);
    const ref = await world.opened("hi");
    await world.says("/bypass-permissions on", ref.thread);
    await world.says("/status");
    const row = world.chat.texts(world.channel).at(-1) as string;
    assert.ok(!row.includes(texts.STATUS_CHANNEL_BYPASS), row);
  },
);

test(
  "a process that stays in bypass when asked to leave it is ended, and /bypass-permissions off says it is off",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t, BYPASS_MODE);
    agent.answers.set(DEFAULT_MODE, BYPASS_MODE); // asked to leave bypass, the agent stays in it
    agent.next(say("one"));
    const ref = await world.opened("hello");
    await world.says("/bypass-permissions off", ref.thread);
    await world.settle();
    assert.equal(world.stored(ref)?.bypass, false);
    assert.equal(agent.sessions[0]?.closed, true);
    assert.equal(world.shown(ref).at(-1), named(texts.BYPASS_OFF_THREAD, PLAIN_NAMES));
  },
);
