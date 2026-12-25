/**
 * Plan mode is in memory, so it ends with the agent's process (#514): the mode the bot last told
 * the chat must be the mode the next prompt runs in. Over the flow harness: real core, memory chat,
 * plain agent with a plan mode, fake clock.
 */
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { Capabilities } from "../../../src/agent/seam.ts";
import type { ThreadRef, ThreadSettings } from "../../../src/chat/seam.ts";
import { IDLE_CLOSE_SECONDS } from "../../../src/core/sessions/constants.ts";
import * as texts from "../../../src/core/texts.ts";
import { named } from "../../../src/core/texts.ts";
import { AsyncEvent } from "../../support/fake-clock.ts";
import { OWNER } from "../../support/memory-chat.ts";
import { call, hold, saved, say } from "../../support/plain-agent.ts";
import { settledTurn } from "../../support/settle.ts";
import { HoldWorld } from "./hold-world.ts";
import { PLAIN_NAMES } from "./messages-world.ts";
import {
  BYPASS_MODE,
  DEFAULT_MODE,
  ModeAgent,
  type ModeAgentOptions,
  PLAN_MODE,
} from "./mode-agent.ts";

const LIMIT = { timeout: 15000 };

async function until(what: string, holds: () => boolean): Promise<void> {
  for (let round = 0; round < 1000; round += 1) {
    if (holds()) return;
    await settledTurn();
  }
  assert.fail(`never: ${what}`);
}
const WORDS = { model: "model", effort: "effort" };

/** The newest `settings.mode` in anything the core has asked the chat to write: what the app's pickers show. */
function reportedMode(world: HoldWorld): string | undefined {
  let mode: string | undefined;
  for (const call of world.chat.calls()) {
    const found = /"settings":\{[^}]*"mode":"(\w+)"/.exec(JSON.stringify(call.args) ?? "");
    if (found) mode = found[1];
  }
  return mode;
}

const OFF = named(texts.PLAN_LOST, PLAIN_NAMES);
const OFF_BYPASS = named(texts.PLAN_LOST_BYPASS, PLAIN_NAMES);
const OFF_BYPASS_OFF = named(texts.PLAN_LOST_BYPASS_OFF, PLAIN_NAMES);
const NORMAL = { model: "default", effort: "default", mode: "normal", bypass: false };

/** The lines on a lost plan mode the core told the thread, with the options it gave each. */
function lost(world: HoldWorld, ref: ThreadRef) {
  return world.chat
    .calls("tell")
    .filter((call) => call.ref?.channel === ref.channel && call.ref.thread === ref.thread)
    .filter((call) => [OFF, OFF_BYPASS, OFF_BYPASS_OFF].includes(call.args[0] as string))
    .map((call) => [call.args[0], call.args[1]]);
}

const off = (settings: Partial<ThreadSettings> = {}) => [
  [OFF, { settings: { ...NORMAL, ...settings } }],
];
const offBypass = (settings: Partial<ThreadSettings> = {}) => [
  [OFF_BYPASS, { settings: { ...NORMAL, mode: "bypass", bypass: true, ...settings } }],
];
// Bypass waited for the plan's approval: it is off with the plan.
const offBypassOff = (settings: Partial<ThreadSettings> = {}) => [
  [OFF_BYPASS_OFF, { settings: { ...NORMAL, ...settings } }],
];

interface Setup {
  /** The mode the folder's own settings start the agent in. */
  readonly native?: string;
  /** `/bypass-permissions on` before `/plan on`. */
  readonly bypass?: boolean;
  readonly options?: ModeAgentOptions;
  readonly capabilities?: Partial<Capabilities>;
}

async function planThread(t: TestContext, setup: Setup = {}) {
  const agent = new ModeAgent({
    models: true,
    live: true,
    plan: true,
    words: WORDS,
    ...setup.options,
  });
  if (setup.capabilities !== undefined) {
    (agent as { capabilities: Capabilities }).capabilities = Object.freeze({
      ...agent.capabilities,
      ...setup.capabilities,
    });
  }
  agent.native = setup.native ?? DEFAULT_MODE;
  agent.next(say("hi"), saved("saved-1", 1));
  const world = await HoldWorld.make(t, { agent });
  const ref = await world.opened("hello");
  await world.settle();
  if (setup.bypass === true) {
    await world.says("/bypass-permissions on", ref.thread);
    await world.settle();
  }
  await world.says("/plan on", ref.thread);
  await world.settle();
  assert.equal(reportedMode(world), "plan", "precondition: the app was told Plan");
  assert.equal(
    agent.recorded.at(-1)?.modes.at(-1),
    PLAN_MODE,
    "precondition: the agent is in plan",
  );
  return { agent, world, ref };
}

test(
  "control: with the process alive, the app says Plan and the next prompt runs in plan",
  LIMIT,
  async (t) => {
    const { agent, world, ref } = await planThread(t);
    const shown = reportedMode(world);
    await world.says("change the file", ref.thread);
    assert.deepEqual(await world.prompts(), ["hello", "change the file"]);
    const ran = agent.recorded.at(-1)?.modes.at(-1) === PLAN_MODE ? "plan" : "not plan";
    assert.equal(shown, "plan");
    assert.equal(ran, "plan");
  },
);

test(
  "after an idle close, the mode the app shows is the mode the next prompt runs in",
  LIMIT,
  async (t) => {
    const { agent, world, ref } = await planThread(t);
    const processes = agent.recorded.length;
    await world.clock.advance(IDLE_CLOSE_SECONDS + 1);
    await world.settle(60);
    const shown = reportedMode(world);
    await world.says("change the file", ref.thread);
    assert.deepEqual(await world.prompts(), ["hello", "change the file"]);
    assert.equal(
      agent.recorded.length,
      processes + 1,
      "precondition: the idle close ended the process",
    );
    const ran = agent.recorded.at(-1)?.modes.at(-1) === PLAN_MODE ? "plan" : "not plan";
    assert.equal(
      ran,
      shown === "plan" ? "plan" : "not plan",
      `the app showed ${shown}, the prompt ran ${ran}`,
    );
  },
);

/** The idle close of the thread's session, over. */
async function idleClose(world: HoldWorld): Promise<void> {
  await world.clock.advance(IDLE_CLOSE_SECONDS + 1);
  await world.settle(60);
}

test(
  "an idle close tells the thread plan mode is off, with the mode of the next prompt",
  LIMIT,
  async (t) => {
    const { world, ref } = await planThread(t);
    await idleClose(world);
    assert.deepEqual(lost(world, ref), off());
    assert.deepEqual(
      world.shown(ref).filter((line) => line === OFF),
      [OFF],
    );
  },
);

test("the words name the agent and the way back", () => {
  assert.equal(
    OFF,
    "Plan mode is off in this session: it ended with Plain's process. `/plan on` turns it on again.",
  );
  assert.equal(
    OFF_BYPASS,
    "Plan mode is off in this session and bypass is on: the next prompt runs without asking you. " +
      "Plan mode ended with Plain's process; `/plan on` turns it on again.",
  );
});

test("a session that is not in plan says nothing when its process goes", LIMIT, async (t) => {
  const agent = new ModeAgent({ models: true, live: true, plan: true, words: WORDS });
  const world = await HoldWorld.make(t, { agent });
  const ref = await world.opened("hello");
  await idleClose(world);
  assert.deepEqual(lost(world, ref), []);
});

test(
  "the agent's process dies while idle in plan: the thread is told, the session stays",
  LIMIT,
  async (t) => {
    const { world, ref } = await planThread(t);
    const session = world.session(ref);
    world.process().kill();
    await until("the line", () => lost(world, ref).length > 0);
    await world.settle();
    assert.deepEqual(lost(world, ref), off());
    assert.equal(session.closed, false);
    assert.equal(session.planning, false);
    assert.equal(session.settings().mode, "normal");
  },
);

test("/status with the process dying right behind it: the loss is said first", LIMIT, async (t) => {
  const { world, ref } = await planThread(t);
  const from = world.chat.calls().length;
  const asked = world.says("/status", ref.thread);
  world.process().kill();
  await asked;
  await world.settle();
  const said = world.chat
    .calls()
    .slice(from)
    .filter((call) => call.call === "tell" || call.call === "say");
  assert.deepEqual(
    said.map((call) => call.call),
    ["tell", "say"],
  );
  assert.equal(said[0]?.args[0], OFF);
});

test(
  "/status, a request open and the process dying: the turn's end is written first",
  LIMIT,
  async (t) => {
    const agent = new ModeAgent({ plan: true });
    agent.next(say("hi"), saved("saved-1", 1));
    const world = await HoldWorld.make(t, { agent });
    const ref = await world.opened("hello");
    await world.says("/plan on", ref.thread);
    await world.settle();
    agent.next(call("propose", { steps: "1" }, { permission: true }), say("done"));
    await world.says("do it", ref.thread);
    await world.asked("permission", ref);
    const from = world.chat.calls().length;
    const asked = world.says("/status", ref.thread);
    // As late as the death still overtakes `/status`: the removal of the request's message is the
    // last wait before the turn's end, and one microtask more there puts the answer first.
    for (let tick = 0; tick < 4; tick += 1) await Promise.resolve();
    world.process().kill();
    await asked;
    await world.settle();
    const said = world.chat
      .calls()
      .slice(from)
      .map((call) => call.call)
      .filter((call) => call === "text" || call === "say");
    assert.deepEqual(said, ["text", "say"]);
  },
);

test(
  "a rewind of the conversation in plan starts the process again and tells the thread",
  LIMIT,
  async (t) => {
    const { agent, world, ref } = await planThread(t, {
      options: { rewind: { files: true, conversation: true } },
    });
    const first = world.process(0).prompts[0]?.id;
    assert.ok(first);
    const session = world.session(ref);
    assert.equal((await session.rewindConversation(first, [first])).outcome, "done");
    assert.equal(agent.recorded.length, 2, "precondition: the process was started again");
    assert.deepEqual(lost(world, ref), off());
  },
);

test("a move to the terminal in plan tells the thread", LIMIT, async (t) => {
  const { world, ref } = await planThread(t);
  assert.equal(await world.session(ref).moveToTerminal(), "idle");
  assert.deepEqual(lost(world, ref), off());
});

test("/terminal's stop of the background work in plan tells the thread", LIMIT, async (t) => {
  const { agent, world, ref } = await planThread(t, { capabilities: { backgroundTasks: true } });
  await withTask(agent, world, ref);
  await world.session(ref).stopForTerminal();
  assert.deepEqual(lost(world, ref), off());
});

/** A turn of the thread that leaves a task running in the background. */
async function withTask(agent: ModeAgent, world: HoldWorld, ref: ThreadRef): Promise<void> {
  agent.next(say("Started."), hold());
  await world.says("watch it", ref.thread);
  await until("the turn runs", () => world.process().holding);
  world.process().emit({
    type: "task_started",
    taskId: "task-1",
    kind: "other",
    taskType: null,
    description: "watch",
    callId: null,
    agentType: null,
    effort: null,
    background: false,
    parentTaskId: null,
  });
  await world.settle();
  world.process().release();
  await until("the turn ended", () => !world.session(ref).busy);
  await world.settle();
  assert.equal(world.session(ref).planning, true, "precondition: still in plan");
  assert.deepEqual(lost(world, ref), [], "precondition: nothing said yet");
}

test("/stop with only a background task running in plan tells the thread", LIMIT, async (t) => {
  const { agent, world, ref } = await planThread(t, { capabilities: { backgroundTasks: true } });
  await withTask(agent, world, ref);
  await world.says("/stop", ref.thread);
  await until("the line", () => lost(world, ref).length > 0);
  await world.settle();
  assert.deepEqual(lost(world, ref), off());
});

test(
  "a deletion of messages that keeps the thread still tells it plan mode is off",
  LIMIT,
  async (t) => {
    const { world, ref } = await planThread(t);
    await world.inbound.deleted?.({ stop: [ref], threads: [], channels: [] });
    assert.ok(world.stored(ref), "precondition: the thread is kept");
    assert.deepEqual(lost(world, ref), off());
  },
);

test("a deleted thread in plan is told nothing", LIMIT, async (t) => {
  const { world, ref } = await planThread(t);
  await world.inbound.deleted?.({ stop: [], threads: [ref], channels: [] });
  await world.settle();
  assert.equal(world.stored(ref), null, "precondition: the thread is forgotten");
  assert.deepEqual(lost(world, ref), []);
});

test("a thread in plan whose first message is gone is told nothing", LIMIT, async (t) => {
  const { world, ref } = await planThread(t);
  await world.inbound.rootGone(ref);
  await world.settle();
  assert.equal(world.stored(ref), null, "precondition: the thread is forgotten");
  assert.deepEqual(lost(world, ref), []);
});

test("bypass on before the plan: the line says bypass is off too", LIMIT, async (t) => {
  const { world, ref } = await planThread(t, { bypass: true });
  await idleClose(world);
  assert.deepEqual(lost(world, ref), offBypassOff());
  assert.equal(world.stored(ref)?.bypass, false);
});

test(
  "a folder that starts in plan, with the thread's bypass on: plan stays, the bypass that waited goes",
  LIMIT,
  async (t) => {
    const { world, ref } = await planThread(t, { native: PLAN_MODE, bypass: true });
    await idleClose(world);
    assert.deepEqual(lost(world, ref), []);
    assert.equal(world.stored(ref)?.bypass, false);
  },
);

test(
  "a folder that starts in bypass, no switch chosen: the line says bypass is off too",
  LIMIT,
  async (t) => {
    const { world, ref } = await planThread(t, { native: BYPASS_MODE });
    assert.equal(world.stored(ref)?.bypass, false, "the folder's bypass waits for the approval");
    await idleClose(world);
    assert.deepEqual(lost(world, ref), offBypassOff());
  },
);

test(
  "a folder that starts in bypass, with the switch off: the line says normal",
  LIMIT,
  async (t) => {
    const agent = new ModeAgent({ models: true, live: true, plan: true, words: WORDS });
    agent.native = BYPASS_MODE;
    const world = await HoldWorld.make(t, { agent });
    const ref = await world.opened("hello");
    await world.says("/bypass-permissions off", ref.thread);
    await world.says("/plan on", ref.thread);
    await world.settle();
    await idleClose(world);
    assert.deepEqual(lost(world, ref), off());
  },
);

test(
  "a folder that starts in plan loses nothing: no line, and its settings say plan stays",
  LIMIT,
  async (t) => {
    const { world, ref } = await planThread(t, { native: PLAN_MODE });
    assert.deepEqual(world.session(ref).settings(), { ...NORMAL, mode: "plan", planStays: true });
    assert.equal(await world.sessions.tellPlanLosses(), false, "nothing at a stop either");
    world.process().kill();
    await world.settle(60);
    assert.equal(world.session(ref).planning, true);
    await idleClose(world);
    assert.deepEqual(lost(world, ref), []);
  },
);

test("plan set in the thread carries no `planStays`", LIMIT, async (t) => {
  const { world, ref } = await planThread(t);
  assert.deepEqual(world.session(ref).settings(), { ...NORMAL, mode: "plan" });
  // Bypass waiting for the approval goes with the process, and plan stays in a folder that plans.
  const { world: other, ref: bypassed } = await planThread(t, { native: PLAN_MODE, bypass: true });
  assert.deepEqual(other.session(bypassed).settings(), {
    ...NORMAL,
    mode: "plan",
    bypass: true,
    planStays: true,
  });
});

test("a start that is undone with plan as its choice is told nothing", LIMIT, async (t) => {
  const agent = new ModeAgent({ models: true, live: true, plan: true, words: WORDS });
  const world = await HoldWorld.make(t, { agent });
  world.useDefaults({ mode: "plan" });
  await world.busy(); // a neighbour in the folder: the hold asks, and Cancel undoes the start
  const processes = agent.recorded.length;
  const { ref, sending, question } = await world.held();
  assert.equal(agent.recorded.length, processes + 1, "precondition: the start connected");
  assert.deepEqual(
    agent.recorded.at(-1)?.modes,
    [PLAN_MODE],
    "precondition: the start applied plan",
  );
  const session = world.session(ref);
  await world.chat.as(OWNER).answers(question.requestId, { type: "hold", send: false });
  await sending;
  await world.settle();
  assert.equal(world.process().closed, true, "precondition: the client was dropped");
  assert.deepEqual(lost(world, ref), []);
  assert.equal(session.planning, false, "the dropped client's plan is not the session's mode");
  await world.sessions.tellPlanLosses(); // the neighbour started in plan too, and is told
  assert.deepEqual(lost(world, ref), [], "nothing at a stop either");
});

test(
  "a terminal wrote turns: the line is in the thread before the prompt has a process",
  LIMIT,
  async (t) => {
    const { agent, world, ref } = await planThread(t, { options: { terminal: true } });
    const id = world.stored(ref)?.sessionId;
    assert.ok(id);
    agent.foreign.set(id, {
      changed: true,
      turns: [{ prompt: "from the terminal", reply: "done there" }],
      last: { id: "saved-2", at: 2 },
    });
    // The prompt's process is held at its start: whatever the thread shows now is ahead of it.
    agent.gates.start = new AsyncEvent();
    const sending = world.says("change the file", ref.thread);
    await until("the next process is asked for", () => agent.recorded.length === 2);
    assert.deepEqual(lost(world, ref), off());
    assert.deepEqual(world.process(0).prompts.length, 1, "the prompt was not sent yet");
    agent.gates.start.set();
    delete agent.gates.start;
    await sending;
    assert.deepEqual(await world.prompts(), ["hello", "change the file"]);
  },
);

test("a `/plan on` answered after its client was dropped is not taken", LIMIT, async (t) => {
  const agent = new ModeAgent({ models: true, live: true, plan: true, words: WORDS });
  const world = await HoldWorld.make(t, { agent });
  const ref = await world.opened("hello");
  await world.settle();
  const session = world.session(ref);
  const held = new AsyncEvent();
  agent.gates.setPermissionMode = held;
  const word = world.says("/plan on", ref.thread);
  await until("the call is out", () => agent.recorded.at(-1)?.modes.at(-1) === PLAN_MODE);
  world.process().kill();
  await world.settle(60);
  held.set();
  delete agent.gates.setPermissionMode;
  await word;
  await world.settle();
  assert.equal(session.planning, false);
  assert.equal(session.closed, false, "precondition: the session is not closing");
  assert.ok(
    world
      .shown(ref)
      .includes(
        "Plan mode was not turned on: Plain's process ended meanwhile. Send `/plan on` again.",
      ),
  );
  assert.ok(!world.shown(ref).includes(texts.SESSION_CLOSED));
  assert.ok(!world.shown(ref).includes(named(texts.PLAN_ON_THREAD, PLAIN_NAMES)));
  assert.equal(reportedMode(world) === "plan", false);
});

test(
  "a `/plan off` answered after its client was dropped says plan mode is off",
  LIMIT,
  async (t) => {
    const { agent, world, ref } = await planThread(t);
    const session = world.session(ref);
    const held = new AsyncEvent();
    agent.gates.setPermissionMode = held;
    const word = world.says("/plan off", ref.thread);
    await until("the call is out", () => agent.recorded.at(-1)?.modes.at(-1) === DEFAULT_MODE);
    world.process().kill();
    await world.settle(60);
    held.set();
    delete agent.gates.setPermissionMode;
    await word;
    await world.settle();
    assert.equal(session.closed, false, "precondition: the session is not closing");
    assert.equal(session.planning, false);
    assert.ok(world.shown(ref).includes(texts.PLAN_OFF_THREAD));
    assert.ok(!world.shown(ref).includes(texts.SESSION_CLOSED));
  },
);

test(
  "a `/plan off` answered while its client's drop still waits for the reader says plan mode is off",
  LIMIT,
  async (t) => {
    const { agent, world, ref } = await planThread(t);
    const session = world.session(ref);
    const read = heldEvent(session);
    world.process().emit({ type: "mode_changed", mode: PLAN_MODE });
    await read.reached.wait();
    const held = new AsyncEvent();
    agent.gates.setPermissionMode = held;
    const word = world.says("/plan off", ref.thread);
    await until("the call is out", () => agent.recorded.at(-1)?.modes.at(-1) === DEFAULT_MODE);
    const inner = session as unknown as { dropClient(wait: boolean, tell: boolean): Promise<void> };
    const dropping = inner.dropClient(false, true);
    await until("the client is dropped", () => !session.connected);
    held.set();
    delete agent.gates.setPermissionMode;
    await world.settle();
    assert.ok(!world.shown(ref).includes(texts.PLAN_OFF_THREAD), "not before the drop decided");
    read.go.set();
    await dropping;
    await word;
    await world.settle();
    assert.equal(session.planning, false);
    assert.ok(world.shown(ref).includes(texts.PLAN_OFF_THREAD));
  },
);

/** Holds the reader of `session` at the next `mode_changed` it has read, before it is applied. */
function heldEvent(session: object) {
  const reached = new AsyncEvent();
  const go = new AsyncEvent();
  const inner = session as {
    dispatch(event: { type: string }, signal?: AbortSignal): Promise<void>;
  };
  const dispatch = inner.dispatch.bind(session);
  inner.dispatch = async (event, signal) => {
    if (event.type === "mode_changed") {
      reached.set();
      await go.wait();
    }
    return dispatch(event, signal);
  };
  return { reached, go };
}

test(
  "plan mode the reader had read just before a drop is lost with the client, and told",
  LIMIT,
  async (t) => {
    const agent = new ModeAgent({ models: true, live: true, plan: true, words: WORDS });
    const world = await HoldWorld.make(t, { agent });
    const ref = await world.opened("hello");
    await world.settle();
    const session = world.session(ref);
    assert.equal(session.planning, false, "precondition: not in plan yet");
    const read = heldEvent(session);
    world.process().emit({ type: "mode_changed", mode: PLAN_MODE });
    await read.reached.wait();
    const inner = session as unknown as { dropClient(wait: boolean, tell: boolean): Promise<void> };
    const dropping = inner.dropClient(false, true);
    await until("the client is dropped", () => !session.connected);
    await world.settle();
    read.go.set();
    await dropping;
    assert.equal(session.planning, false);
    assert.deepEqual(lost(world, ref), off());
  },
);

test("a start's plan answered after its client was lost is not taken", LIMIT, async (t) => {
  const agent = new ModeAgent({ models: true, live: true, plan: true, words: WORDS });
  const world = await HoldWorld.make(t, { agent });
  world.state.openThread(world.channel, "starting");
  const session = world.session({ channel: world.channel, thread: "starting" });
  const held = new AsyncEvent();
  agent.gates.setPermissionMode = held;
  const starting = session.start(async () => {
    await session.ensureConnected();
    return { model: "default", effort: "default", mode: "plan" };
  });
  const refused = assert.rejects(starting, { message: texts.SESSION_CLOSED });
  await until("the call is out", () => agent.recorded.at(-1)?.modes.at(-1) === PLAN_MODE);
  world.process().kill();
  await until("the client is lost", () => !session.connected);
  held.set();
  delete agent.gates.setPermissionMode;
  await refused;
  assert.equal(session.closed, false, "precondition: the session is not closing");
  assert.equal(session.planning, false);
});

/** A rebuilt session of the thread, which has made no choice of model. */
async function rebuilt(t: TestContext, usage: ModeAgent["usage"]) {
  const agent = new ModeAgent({ models: true, live: true, plan: true, words: WORDS });
  (agent as { capabilities: Capabilities }).capabilities = Object.freeze({
    ...agent.capabilities,
    compaction: true,
  });
  agent.next(say("hi"), saved("saved-1", 1));
  const world = await HoldWorld.make(t, { agent });
  const ref = await world.opened("hello");
  await world.settle();
  await idleClose(world);
  agent.inForce = "small";
  agent.usage = usage;
  return { world, ref };
}

test(
  "the process dies in plan after a compaction started: the line names the model that ran",
  LIMIT,
  async (t) => {
    const { world, ref } = await rebuilt(t, "model");
    await world.says("go on", ref.thread);
    await until("the turn ended", () => !world.session(ref).busy);
    await world.settle(60);
    const session = world.session(ref);
    assert.equal(session.knownSettings()?.model, "small", "precondition: the model is known");
    await world.says("/plan on", ref.thread);
    await world.settle();
    assert.equal(session.planning, true, "precondition: in plan");
    world.process().emit({ type: "compaction_started" });
    await until("the context is forgotten", () => session.knownSettings() === undefined);
    world.process().kill();
    await until("the line", () => lost(world, ref).length > 0);
    assert.deepEqual(lost(world, ref), off({ model: "small" }));
  },
);

test(
  "the process of a session that never knew a model dies in plan: the line has no settings",
  LIMIT,
  async (t) => {
    const { world, ref } = await rebuilt(t, "unknown");
    await world.says("/plan on", ref.thread);
    await world.settle();
    assert.equal(world.session(ref).planning, true, "precondition: in plan");
    world.process().kill();
    await until("the line", () => lost(world, ref).length > 0);
    assert.deepEqual(lost(world, ref), [[OFF, { settings: undefined }]]);
  },
);

test("a `/plan on` answered while the session closes is not taken", LIMIT, async (t) => {
  const agent = new ModeAgent({ models: true, live: true, plan: true, words: WORDS });
  const world = await HoldWorld.make(t, { agent });
  const ref = await world.opened("hello");
  await world.settle();
  const session = world.session(ref);
  const held = new AsyncEvent();
  agent.gates.setPermissionMode = held;
  const switching = session.switchPlan(true);
  const refused = assert.rejects(switching, { message: texts.SESSION_CLOSED });
  await until("the call is out", () => agent.recorded.at(-1)?.modes.at(-1) === PLAN_MODE);
  await session.close();
  held.set();
  delete agent.gates.setPermissionMode;
  await refused;
  assert.equal(session.planning, false);
});

test(
  "a line owed is dropped when the session is planning again by the time it is posted",
  LIMIT,
  async (t) => {
    const { world, ref } = await planThread(t);
    const inner = world.session(ref) as unknown as {
      modes: {
        takePlanLoss(): void;
        announcePlanLost(): Promise<boolean>;
        modeNow: string;
      };
    };
    inner.modes.takePlanLoss();
    inner.modes.modeNow = PLAN_MODE;
    assert.equal(await inner.modes.announcePlanLost(), false);
    assert.deepEqual(lost(world, ref), []);
  },
);

test("an effort that starts the process again tells nothing", LIMIT, async (t) => {
  const { agent, world, ref } = await planThread(t);
  const inner = world.session(ref) as unknown as { reconnect(): Promise<unknown> };
  await inner.reconnect();
  assert.equal(agent.recorded.length, 2, "precondition: a second process");
  assert.deepEqual(lost(world, ref), []);
});

test(
  "at a stop, each live session in plan tells its thread once, and its close says no more",
  LIMIT,
  async (t) => {
    const { agent, world, ref } = await planThread(t);
    const other = await world.opened("another", world.elsewhere);
    await world.says("/plan on", other.thread, world.elsewhere);
    await world.settle();
    const plain = await world.opened("no plan here", world.elsewhere);
    assert.equal(await world.sessions.tellPlanLosses(), true);
    assert.deepEqual(lost(world, ref), off());
    assert.deepEqual(lost(world, other), off());
    assert.deepEqual(lost(world, plain), []);
    assert.equal(await world.sessions.tellPlanLosses(), false, "a second ask posts nothing");
    await world.sessions.closeAll();
    assert.equal(lost(world, ref).length, 1, "the close found the mode changed already");
    assert.ok(agent.recorded.length >= 3);
  },
);

// What the provider tells of a thread an earlier run left shown as in plan (`ChatInbound.planLost`).

const LOGGED: ThreadSettings = { model: "big", effort: "full", mode: "plan", bypass: false };

test(
  "a logged plan of a thread with a session is told off, with the logged settings",
  LIMIT,
  async (t) => {
    const agent = new ModeAgent({ models: true, live: true, plan: true, words: WORDS });
    const world = await HoldWorld.make(t, { agent });
    const ref = await world.opened("hello");
    await world.settle();
    await world.session(ref).close();
    await world.inbound.planLost?.(ref, LOGGED);
    assert.deepEqual(lost(world, ref), off({ model: "big", effort: "full" }));
  },
);

test(
  "a logged plan with bypass true is told as bypass, and the advisor stays",
  LIMIT,
  async (t) => {
    const agent = new ModeAgent({ models: true, live: true, plan: true, words: WORDS });
    const world = await HoldWorld.make(t, { agent });
    const ref = await world.opened("hello");
    await world.settle();
    await world.inbound.planLost?.(ref, { ...LOGGED, bypass: true, advisor: "small" });
    assert.deepEqual(
      lost(world, ref),
      offBypass({ model: "big", effort: "full", advisor: "small" }),
    );
  },
);

test("a logged plan of a thread whose stored switch is on is told as bypass", LIMIT, async (t) => {
  const agent = new ModeAgent({ models: true, live: true, plan: true, words: WORDS });
  const world = await HoldWorld.make(t, { agent });
  const ref = await world.opened("hello");
  await world.settle();
  world.state.setBypass(ref.channel, ref.thread, true);
  await world.inbound.planLost?.(ref, LOGGED);
  assert.deepEqual(lost(world, ref), offBypass({ model: "big", effort: "full" }));
});

test(
  "a logged plan with bypass under a switch stored off: bypass waited, and is off too",
  LIMIT,
  async (t) => {
    const agent = new ModeAgent({ models: true, live: true, plan: true, words: WORDS });
    const world = await HoldWorld.make(t, { agent });
    const ref = await world.opened("hello");
    await world.settle();
    world.state.setBypass(ref.channel, ref.thread, false);
    await world.inbound.planLost?.(ref, { ...LOGGED, bypass: true });
    assert.deepEqual(lost(world, ref), offBypassOff({ model: "big", effort: "full" }));
  },
);

test(
  "a logged plan without bypass under a switch stored off is told as normal",
  LIMIT,
  async (t) => {
    const agent = new ModeAgent({ models: true, live: true, plan: true, words: WORDS });
    const world = await HoldWorld.make(t, { agent });
    const ref = await world.opened("hello");
    await world.settle();
    world.state.setBypass(ref.channel, ref.thread, false);
    await world.inbound.planLost?.(ref, LOGGED);
    assert.deepEqual(lost(world, ref), off({ model: "big", effort: "full" }));
  },
);

test(
  "a logged plan of a thread whose live session is in plan is told nothing",
  LIMIT,
  async (t) => {
    const { world, ref } = await planThread(t);
    await world.inbound.planLost?.(ref, LOGGED);
    assert.deepEqual(lost(world, ref), []);
  },
);

test(
  "a logged plan of a thread with no session, or no entry, is told nothing",
  LIMIT,
  async (t) => {
    const agent = new ModeAgent({ models: true, live: true, plan: true, words: WORDS });
    const world = await HoldWorld.make(t, { agent });
    world.state.openThread(world.channel, "never-ran");
    await world.inbound.planLost?.({ channel: world.channel, thread: "never-ran" }, LOGGED);
    await world.inbound.planLost?.({ channel: world.channel, thread: "forgotten" }, LOGGED);
    assert.deepEqual(world.chat.calls("tell"), []);
  },
);
