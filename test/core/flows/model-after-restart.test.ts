/**
 * A session built again after a restart knows no model until it reads it, and neither a line nor a `set`'s answer
 * says settings without one: a mode word or `set` that connects it reads it, before plan is sent, since in plan the
 * agent may run, and name, another. The read holds no lock, so that one that never answers holds no bypass off.
 * Real core, memory chat, a plain agent with a plan mode; the app's own readings judge what its screens would show.
 */
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { tookSet } from "../../../app/pages/composer/model/control.ts";
import { threadSettings } from "../../../app/pages/shared/reading/session-settings.ts";
import type { SetValues, ThreadSettings } from "../../../src/chat/seam.ts";
import { AsyncEvent } from "../../support/fake-clock.ts";
import { say } from "../../support/plain-agent.ts";
import { settledTurn } from "../../support/settle.ts";
import { MessagesWorld } from "./messages-world.ts";
import { BYPASS_MODE, DEFAULT_MODE, ModeAgent, PLAN_MODE } from "./mode-agent.ts";

const LIMIT = { timeout: 20000 };

async function until(what: string, holds: () => boolean): Promise<void> {
  for (let round = 0; round < 1000; round += 1) {
    if (holds()) return;
    await settledTurn();
  }
  assert.fail(`never: ${what}`);
}

interface Options {
  /** The mode the folder's own settings start a process in. */
  readonly native?: string;
  /** The words typed in the thread before the restart. */
  readonly before?: readonly string[];
}

/** A thread on the model `small` whose first turn is done, then the daemon's next start: no live session. */
async function restarted(t: TestContext, { native = DEFAULT_MODE, before = [] }: Options = {}) {
  const agent = new ModeAgent({ plan: true, models: true });
  agent.native = native;
  t.after(() => agent.openGates());
  const first = await MessagesWorld.make(t, { agent, resumes: true });
  first.state.setDefaults(first.channel, { model: "small", effort: "default", mode: "normal" });
  agent.next(say("Ready."));
  const ref = await first.opened("hello");
  await until("idle", () => first.sessions.get(ref.channel, ref.thread)?.busy === false);
  for (const text of before) {
    await first.says(text, ref.thread);
    await first.settle();
  }
  await first.sessions.closeAll();
  await first.provider.stop();
  // While it plans this agent names another model, so that a read made too late shows.
  const start = agent.start.bind(agent);
  /** Reads asked of a process, and what holds or fails them. */
  const read = { asked: 0, gate: undefined as AsyncEvent | undefined, fails: false };
  // Before the world's teardown: a failed test would leave it waiting on a held read.
  t.after(() => read.gate?.set());
  agent.start = async (...args) => {
    const session = await start(...args);
    const record = agent.recorded.at(-1);
    const usage = session.contextUsage;
    session.contextUsage = async () => {
      read.asked += 1;
      const planning = record?.current === PLAN_MODE;
      await read.gate?.wait();
      if (read.fails) throw new Error("the context usage does not answer");
      return planning ? { model: "big-2", percentage: 1 } : usage();
    };
    return session;
  };
  const world = await MessagesWorld.make(t, { agent, resumes: true, restartOf: first });
  const processes = agent.recorded.length;
  /** The modes sent to the processes of this start. */
  const sent = () => agent.recorded.slice(processes).flatMap((record) => record.modes);
  const set = (values: SetValues) =>
    world.inbound.set?.({ channel: ref.channel, thread: ref.thread }, values);
  /** The settings of the lines told in this start, as the chat was handed them. */
  const told = () =>
    world.chat
      .calls("tell")
      .slice(told0)
      .map((call) => (call.args[1] as { settings?: ThreadSettings } | undefined)?.settings);
  const told0 = world.chat.calls("tell").length;
  const stored = () => world.state.thread(ref.channel, ref.thread)?.bypass ?? null;
  return { agent, world, ref, read, sent, set, told, stored };
}

/** Whether the popover would count its press of `values` as taken, as the app reads the answer. */
const counted = (values: SetValues, answer: { settings?: ThreadSettings | undefined }) =>
  tookSet(
    values as never,
    {
      body: { is: "control-answer" },
      settings: answer.settings && threadSettings(answer.settings),
    } as never,
  );

const known = (settings: ThreadSettings | undefined) => settings && [settings.model, settings.mode];

const CASES: readonly {
  readonly word: string;
  readonly values: SetValues;
  readonly mode: string;
  readonly options?: Options;
}[] = [
  { word: "/plan on", values: { plan: true }, mode: "plan" },
  { word: "/bypass-permissions on", values: { bypass: true }, mode: "bypass" },
  {
    word: "/bypass-permissions off",
    values: { bypass: false },
    mode: "normal",
    options: { before: ["/bypass-permissions on"] },
  },
  { word: "/plan off", values: { plan: false }, mode: "normal" },
];

for (const { word, values, mode, options } of CASES) {
  test(`\`${word}\` typed after a restart says the model in its line`, LIMIT, async (t) => {
    const w = await restarted(t, options);
    await w.world.says(word, w.ref.thread);
    await w.world.settle();
    assert.deepEqual(known(w.told().at(-1)), ["small", mode]);
  });

  test(`the set of \`${word}\` after a restart counts as taken`, LIMIT, async (t) => {
    const w = await restarted(t, options);
    const answer = await w.set(values);
    assert.deepEqual(known(answer?.settings), ["small", mode]);
    assert.equal(counted(values, answer ?? {}), true);
  });
}

test("the model is read before plan is sent", LIMIT, async (t) => {
  const w = await restarted(t);
  const gate = new AsyncEvent();
  w.read.gate = gate;
  const answer = w.set({ plan: true });
  await until("the model is asked", () => w.read.asked > 0);
  await w.world.settle();
  assert.deepEqual(w.sent(), [], "nothing is sent while the model is read");
  gate.set();
  assert.deepEqual(known((await answer)?.settings), ["small", "plan"]);
  assert.deepEqual(w.sent(), [PLAN_MODE]);
  assert.equal(w.read.asked, 1, "read once for all who wait");
});

test("a read that fails holds no plan", LIMIT, async (t) => {
  const w = await restarted(t);
  w.read.fails = true;
  const answer = await w.set({ plan: true });
  assert.deepEqual(w.sent(), [PLAN_MODE]);
  assert.equal(answer?.settings, undefined, "no model is known, and none is made up");
});

for (const off of ["a word", "a set"] as const) {
  test(`a read that never answers holds no bypass off of ${off}`, LIMIT, async (t) => {
    const w = await restarted(t, { native: BYPASS_MODE });
    w.read.gate = new AsyncEvent();
    if (off === "a word") void w.world.says("/bypass-permissions off", w.ref.thread);
    else void w.set({ bypass: false });
    await until("bypass is left", () => w.sent().includes(DEFAULT_MODE));
    assert.equal(w.stored(), false);
  });
}

// A change of model keeps the connect lock across its calls: an off goes to the live process past it.
for (const call of ["read", "switch"] as const) {
  test(`a set of a model whose ${call} never answers holds no bypass off`, LIMIT, async (t) => {
    const w = await restarted(t, { native: BYPASS_MODE });
    if (call === "read") w.read.gate = new AsyncEvent();
    else w.agent.gates.setModel = new AsyncEvent();
    void w.set({ model: "big" });
    await until("the change of model waits", () =>
      call === "read"
        ? w.read.asked > 0
        : (w.agent.recorded.at(-1)?.models.includes("big") ?? false),
    );
    void w.world.says("/bypass-permissions off", w.ref.thread);
    await until("bypass is left", () => w.sent().includes(DEFAULT_MODE));
    assert.equal(w.stored(), false);
  });
}

test("a bypass off behind a plan whose read never answers is made at once", LIMIT, async (t) => {
  const w = await restarted(t, { before: ["/bypass-permissions on"] });
  w.read.gate = new AsyncEvent();
  void w.set({ plan: true });
  await until("the model is asked", () => w.read.asked > 0);
  void w.set({ bypass: false });
  await until("the off reaches the process", () => w.sent().includes(PLAN_MODE));
  assert.equal(w.stored(), false);
  assert.ok(!w.sent().includes(BYPASS_MODE));
});

test("a plan with a bypass off reads nothing first in a process in bypass", LIMIT, async (t) => {
  const w = await restarted(t, { native: BYPASS_MODE });
  w.read.gate = new AsyncEvent();
  void w.set({ plan: true, bypass: false });
  await until("plan is sent", () => w.sent().includes(PLAN_MODE));
  assert.equal(w.stored(), false);
});

test("a `/stop` ends the wait for a read that never answers", LIMIT, async (t) => {
  const w = await restarted(t);
  w.read.gate = new AsyncEvent();
  const answer = w.set({ plan: true });
  await until("the model is asked", () => w.read.asked > 0);
  await w.world.says("/stop", w.ref.thread);
  assert.deepEqual(w.sent(), [PLAN_MODE], "what takes is made all the same");
  assert.match((await answer)?.markdown ?? "", /Plan mode is on/);
});

test("a model named while the read is on its way stands", LIMIT, async (t) => {
  const w = await restarted(t);
  const gate = new AsyncEvent();
  w.read.gate = gate;
  const answer = w.set({ plan: true });
  await until("the model is asked", () => w.read.asked > 0);
  w.agent.sessions.at(-1)?.emit({ type: "model_changed", model: "big-2" });
  await w.world.settle();
  gate.set();
  assert.equal((await answer)?.settings?.model, "big");
});

test("a `/stop` during the read keeps the model asked with plan as it was", LIMIT, async (t) => {
  const w = await restarted(t);
  const gate = new AsyncEvent();
  w.read.gate = gate;
  const answer = w.set({ plan: true, model: "big" });
  await until("the model is asked", () => w.read.asked > 0);
  await w.world.says("/stop", w.ref.thread);
  gate.set();
  await answer;
  await w.world.settle();
  assert.deepEqual(w.agent.recorded.at(-1)?.models, []);
});
