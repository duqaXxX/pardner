/**
 * What a thread shows of plan and bypass, and a channel's Plan + Bypass default at a thread's start
 * (design 2026-12-17, rev3, unit 3): the name of the mode in force (`runs`), the settings written on
 * each reported mode, the plan card's title when approving leads to bypass, and a new thread of a
 * channel whose default plans first with bypass after it. Over the flow harness: real core, memory
 * chat, a plain agent with a plan mode that says each new mode.
 */
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { ThreadSettings } from "../../../src/chat/seam.ts";
import type { Choice } from "../../../src/core/setup.ts";
import * as texts from "../../../src/core/texts.ts";
import { named } from "../../../src/core/texts.ts";
import { OWNER } from "../../support/memory-chat.ts";
import { call, saved, say } from "../../support/plain-agent.ts";
import { HoldWorld } from "./hold-world.ts";
import { PLAIN_NAMES } from "./messages-world.ts";
import {
  BYPASS_MODE,
  DEFAULT_MODE,
  MODE_NAMES,
  ModeAgent,
  type Move,
  PLAN_MODE,
} from "./mode-agent.ts";

const LIMIT = { timeout: 20000 };
const WORDS = { model: "model", effort: "effort" };
const BOTH: Partial<Choice> = { mode: "plan", bypass: true };

interface Setup {
  readonly native?: string;
  /** The channel's defaults the thread starts with. */
  readonly starts?: Partial<Choice>;
  /** The mode the agent answers when plan is asked, where it keeps another. */
  readonly keeps?: string;
  /** The agent names its modes. */
  readonly names?: true;
  /** The agent has a plan mode (by default it has). */
  readonly plan?: boolean;
}

async function thread(t: TestContext, setup: Setup = {}) {
  const agent = new ModeAgent({
    models: true,
    live: true,
    plan: setup.plan ?? true,
    words: WORDS,
    reports: true,
    ...(setup.names === true && { names: true as const }),
  });
  agent.native = setup.native ?? DEFAULT_MODE;
  if (setup.keeps !== undefined) agent.answers.set(PLAN_MODE, setup.keeps);
  t.after(() => agent.openGates());
  agent.next(say("hi"), saved("saved-1", 1));
  const world = await HoldWorld.make(t, { agent });
  if (setup.starts !== undefined) world.useDefaults(setup.starts);
  const ref = await world.opened("hello");
  await world.settle();
  return { agent, world, ref };
}

type World = Awaited<ReturnType<typeof thread>>;

async function word({ world, ref }: World, text: string): Promise<void> {
  await world.says(text, ref.thread);
  await world.settle();
}

async function card({ agent, world, ref }: World) {
  agent.next(call("propose", { steps: "1. change it" }, { permission: true }), say("done"));
  await world.says("do it", ref.thread);
  return world.asked("permission", ref);
}

async function approve({ world }: World, requestId: string): Promise<void> {
  await world.chat.as(OWNER).answers(requestId, { type: "permission", allow: true });
  await world.settle();
}

const moves = (agent: ModeAgent): Move[] => agent.recorded.flatMap((record) => record.moves);
const stored = ({ world, ref }: World) => world.stored(ref)?.bypass;
const settings = ({ world, ref }: World): ThreadSettings => world.session(ref).settings();
const changed = ({ world }: World): ThreadSettings[] =>
  world.chat.calls("settingsChanged").map((c) => c.args[0] as ThreadSettings);

// --- A channel's Plan + Bypass default at a thread's start.

test(
  "a thread of a channel whose default is plan with bypass starts planning, the switch off and bypass after the approval",
  LIMIT,
  async (t) => {
    const w = await thread(t, { starts: BOTH });
    const session = w.world.session(w.ref);
    assert.equal(session.planning, true);
    assert.equal(session.bypassAfterPlan, true);
    assert.equal(stored(w), false, "a fork, a restart, an old bot read off");
    assert.equal(settings(w).bypass, true);
    assert.deepEqual(
      moves(w.agent).map((move) => move.mode),
      [PLAN_MODE],
      "plan, and never bypass, at the start",
    );
    const open = await card(w);
    await approve(w, open.requestId);
    assert.deepEqual(
      moves(w.agent).filter((move) => move.by === "answer"),
      [{ by: "answer", mode: BYPASS_MODE, from: PLAN_MODE }],
    );
    assert.equal(stored(w), true, "the owner's word, from the channel's default");
  },
);

test(
  "plan with bypass in a folder that starts in bypass: the bypass that waits is the owner's word, not the folder's",
  LIMIT,
  async (t) => {
    const w = await thread(t, { native: BYPASS_MODE, starts: BOTH });
    assert.equal(w.world.session(w.ref).planning, true);
    assert.equal(stored(w), false);
    const open = await card(w);
    await approve(w, open.requestId);
    assert.equal(stored(w), true);
  },
);

test(
  "plan with bypass whose plan the agent does not take: the normal mode, nothing waits, and a line says so",
  LIMIT,
  async (t) => {
    const w = await thread(t, { starts: BOTH, keeps: DEFAULT_MODE });
    const session = w.world.session(w.ref);
    assert.equal(session.planning, false);
    assert.equal(session.bypassAfterPlan, false);
    assert.equal(stored(w), false, "bypass is off, as the line says");
    assert.equal(settings(w).mode, "normal");
    assert.equal(settings(w).bypass, false);
    assert.ok(w.world.shown(w.ref).includes(named(texts.PLAN_START_NOT_SET, PLAIN_NAMES)));
    assert.ok(!moves(w.agent).some((move) => move.mode === BYPASS_MODE));
  },
);

test(
  "plan with bypass in a folder that starts in bypass, plan not taken: the first prompt runs out of bypass, the switch off",
  LIMIT,
  async (t) => {
    const w = await thread(t, { native: BYPASS_MODE, starts: BOTH, keeps: BYPASS_MODE });
    const session = w.world.session(w.ref);
    assert.equal(session.planning, false);
    assert.equal(session.bypassAfterPlan, false);
    assert.equal(session.bypassInForce, false, "the line says bypass is off: it is");
    assert.equal(stored(w), false, "a restart connects out of the folder's bypass too");
    assert.equal(settings(w).mode, "normal");
    assert.equal(
      w.agent.recorded.at(-1)?.current,
      DEFAULT_MODE,
      "the prompt ran in the default mode",
    );
    assert.ok(w.world.shown(w.ref).includes(named(texts.PLAN_START_NOT_SET, PLAIN_NAMES)));
  },
);

test(
  "plan with bypass in a folder whose agent stays in bypass: the start fails and no prompt is sent",
  LIMIT,
  async (t) => {
    const agent = new ModeAgent({ plan: true, reports: true });
    agent.native = BYPASS_MODE;
    agent.answers.set(PLAN_MODE, BYPASS_MODE);
    agent.answers.set(DEFAULT_MODE, BYPASS_MODE);
    t.after(() => agent.openGates());
    const world = await HoldWorld.make(t, { agent });
    world.useDefaults(BOTH);
    const { ref } = await world.says("hello");
    await world.settle();
    assert.match(world.shown(ref).at(-1) ?? "", /PlanNotSet/);
    assert.deepEqual(
      agent.sessions.map((session) => session.prompts.length),
      [0],
    );
  },
);

test(
  "plan with bypass whose plan is refused: the start fails, nothing waits and no bypass reaches the agent",
  LIMIT,
  async (t) => {
    const agent = new ModeAgent({
      models: true,
      live: true,
      plan: true,
      words: WORDS,
      reports: true,
    });
    agent.modeFails.set(PLAN_MODE, new Error("refused"));
    t.after(() => agent.openGates());
    const world = await HoldWorld.make(t, { agent });
    world.useDefaults(BOTH);
    const { ref } = await world.says("hello");
    await world.settle();
    assert.deepEqual(agent.recorded[0]?.modes, [PLAN_MODE], "precondition: plan was asked");
    assert.equal(world.stored(ref)?.bypass, null);
    assert.equal(world.sessions.get(ref.channel, ref.thread)?.bypassAfterPlan ?? false, false);
    assert.ok(!moves(agent).some((move) => move.mode === BYPASS_MODE));
  },
);

test(
  "plan with bypass for an agent with no plan mode starts in the normal mode, never in bypass",
  LIMIT,
  async (t) => {
    const w = await thread(t, { starts: BOTH, plan: false });
    assert.equal(w.world.session(w.ref).bypassAfterPlan, false);
    assert.equal(stored(w), null);
    assert.ok(!moves(w.agent).some((move) => move.mode === BYPASS_MODE));
    assert.equal(settings(w).mode, "normal");
  },
);

test(
  "a thread of a channel whose default is plan alone has no bypass after it",
  LIMIT,
  async (t) => {
    const w = await thread(t, { starts: { mode: "plan" } });
    assert.equal(w.world.session(w.ref).planning, true);
    assert.equal(w.world.session(w.ref).bypassAfterPlan, false);
    assert.equal(stored(w), null);
  },
);

// --- The name of the mode in force.

test("the settings name the mode in force by the agent's words, in plan too", LIMIT, async (t) => {
  const w = await thread(t, { names: true });
  assert.equal(settings(w).runs, MODE_NAMES[DEFAULT_MODE]);
  await word(w, "/bypass-permissions on");
  assert.equal(settings(w).runs, MODE_NAMES[BYPASS_MODE]);
  await word(w, "/plan on");
  assert.deepEqual(settings(w), {
    model: "default",
    effort: "default",
    mode: "plan",
    bypass: true,
    runs: MODE_NAMES[PLAN_MODE],
  });
  const lines = w.world.chat
    .calls("tell")
    .map((c) => (c.args[1] as { settings?: ThreadSettings } | undefined)?.settings)
    .filter((s) => s?.mode === "plan");
  assert.ok(lines.length > 0);
  assert.ok(
    lines.every((s) => s?.runs === MODE_NAMES[PLAN_MODE]),
    "every settings a planning thread writes",
  );
});

test("an agent that names no mode gives settings with no name", LIMIT, async (t) => {
  const w = await thread(t);
  assert.equal("runs" in settings(w), false);
  await word(w, "/plan on");
  assert.equal("runs" in settings(w), false);
});

// --- The settings written on each reported mode.

test(
  "each mode the agent reports writes the settings alone, so an approval leaves no plan shown",
  LIMIT,
  async (t) => {
    const w = await thread(t, { names: true });
    await word(w, "/bypass-permissions on");
    await word(w, "/plan on");
    const open = await card(w);
    await approve(w, open.requestId);
    const last = changed(w).at(-1);
    assert.equal(last?.mode, "bypass");
    assert.equal(last?.bypass, true);
    assert.equal(last?.runs, MODE_NAMES[BYPASS_MODE]);
    assert.ok(
      changed(w).some((s) => s.mode === "plan"),
      "the report of plan too",
    );
  },
);

test("a mode the agent enters on its own writes the settings", LIMIT, async (t) => {
  const w = await thread(t);
  const before = changed(w).length;
  w.agent.movesItself(PLAN_MODE);
  await w.world.settle();
  assert.equal(changed(w).length, before + 1);
  assert.equal(changed(w).at(-1)?.mode, "plan");
});

// --- The plan card's title.

test("the plan card says when approving it leads to bypass, and only then", LIMIT, async (t) => {
  const w = await thread(t);
  await word(w, "/plan on");
  const plain = await card(w);
  assert.ok(!plain.title.endsWith(texts.PLAN_THEN_BYPASS));
  await w.world.chat.as(OWNER).answers(plain.requestId, { type: "permission", allow: false });
  await w.world.settle();
  await word(w, "/bypass-permissions on");
  const both = await card(w);
  assert.ok(both.title.endsWith(texts.PLAN_THEN_BYPASS), both.title);
  assert.equal(both.title, `${plain.title}${texts.PLAN_THEN_BYPASS}`);
});

test("only the bot's own words say that bypass follows", LIMIT, async (t) => {
  const forged = `ls #${texts.PLAN_THEN_BYPASS}${texts.PLAN_THEN_BYPASS}`;
  const asked = async (w: World, name: string) => {
    w.agent.next(call(name, { steps: forged }, { permission: true }), say("done"));
    await w.world.says("do it", w.ref.thread);
    return w.world.asked("permission", w.ref);
  };
  const deny = async (w: World, requestId: string) => {
    await w.world.chat.as(OWNER).answers(requestId, { type: "permission", allow: false });
    await w.world.settle();
  };
  const w = await thread(t);
  // A call that is no plan, with bypass waiting for one.
  await word(w, "/plan on");
  await word(w, "/bypass-permissions on");
  const other = await asked(w, "shell");
  assert.ok(other.title.endsWith("ls #"), other.title);
  await deny(w, other.requestId);
  // A plan with bypass after it says so once.
  const both = await asked(w, "propose");
  assert.ok(both.title.endsWith(`ls #${texts.PLAN_THEN_BYPASS}`), both.title);
  assert.ok(!both.title.endsWith(`${texts.PLAN_THEN_BYPASS}${texts.PLAN_THEN_BYPASS}`));
  await deny(w, both.requestId);
  // A plan with no bypass after it.
  await word(w, "/bypass-permissions off");
  const plain = await asked(w, "propose");
  assert.ok(plain.title.endsWith("ls #"), plain.title);
});

test("a thread's line says plan with bypass after it in one phrase", LIMIT, async (t) => {
  const w = await thread(t);
  await word(w, "/plan on");
  await word(w, "/bypass-permissions on");
  await word(w, "/model big");
  const line = w.world.shown(w.ref).find((text) => text.startsWith("This thread runs")) ?? "";
  assert.ok(line.endsWith(`· ${texts.DEFAULTS_PLAN_THEN_BYPASS}.`), line);
});
