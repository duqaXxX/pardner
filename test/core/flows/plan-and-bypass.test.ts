/**
 * Plan and bypass as two switches of a thread (design 2026-12-17, rev3): N, B, P (planning, the
 * approval lands in the normal mode) and PB (planning, the approval lands in bypass). Bypass is
 * never in force while the thread plans: only the plan's approval in PB and the owner's
 * `/plan off` move a planning session into it. Over the flow harness: real core, memory chat, a
 * plain agent with a plan mode that says each new mode, fake clock.
 */
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { ThreadRef, ThreadSettings } from "../../../src/chat/seam.ts";
import { IDLE_CLOSE_SECONDS } from "../../../src/core/sessions/constants.ts";
import * as texts from "../../../src/core/texts.ts";
import { fill, named } from "../../../src/core/texts.ts";
import { AsyncEvent } from "../../support/fake-clock.ts";
import { OWNER } from "../../support/memory-chat.ts";
import { call, hold, type PlainStep, saved, say } from "../../support/plain-agent.ts";
import { settledTurn } from "../../support/settle.ts";
import { HoldWorld } from "./hold-world.ts";
import { PLAIN_NAMES } from "./messages-world.ts";
import {
  AUTO_MODE,
  BYPASS_MODE,
  DEFAULT_MODE,
  ModeAgent,
  type Move,
  PLAN_MODE,
} from "./mode-agent.ts";

const LIMIT = { timeout: 20000 };
const WORDS = { model: "model", effort: "effort" };
const NORMAL = { model: "default", effort: "default", mode: "normal", bypass: false };

interface Setup {
  /** The mode the folder's own settings start the agent in. */
  readonly native?: string;
  /** The agent says each new mode (`mode_changed`), as Claude Code does. */
  readonly reports?: boolean;
  /** The channel's default mode, which the thread starts with. */
  readonly starts?: "plan";
  /** The mode the agent answers when plan is asked, where it keeps another. */
  readonly keeps?: string;
  /** The agent has an automatic mode. */
  readonly auto?: boolean;
}

async function thread(t: TestContext, setup: Setup = {}) {
  const agent = new ModeAgent({
    models: true,
    live: true,
    plan: true,
    auto: setup.auto,
    words: WORDS,
    reports: setup.reports ?? true,
  });
  agent.native = setup.native ?? DEFAULT_MODE;
  if (setup.keeps !== undefined) agent.answers.set(PLAN_MODE, setup.keeps);
  t.after(() => agent.openGates());
  agent.next(say("hi"), saved("saved-1", 1));
  const world = await HoldWorld.make(t, { agent });
  if (setup.starts !== undefined) world.useDefaults({ mode: setup.starts });
  const ref = await world.opened("hello");
  await world.settle();
  return { agent, world, ref };
}

type World = Awaited<ReturnType<typeof thread>>;

/** The owner types `text` in the thread; what the thread shows last. */
async function word({ world, ref }: World, text: string): Promise<string | undefined> {
  await world.says(text, ref.thread);
  await world.settle();
  return world.shown(ref).at(-1);
}

/** A turn that asks to approve a plan, then runs `after`; the request, open. */
async function card({ agent, world, ref }: World, after: PlainStep[] = [say("done")]) {
  agent.next(call("propose", { steps: "1. change it" }, { permission: true }), ...after);
  await world.says("do it", ref.thread);
  return world.asked("permission", ref);
}

async function answer({ world }: World, requestId: string, allow: boolean): Promise<void> {
  await world.chat.as(OWNER).answers(requestId, { type: "permission", allow });
  await world.settle();
}

/** Every mode the agent received, by either way, across its processes. */
function moves(agent: ModeAgent): Move[] {
  return agent.recorded.flatMap((record) => record.moves);
}

const stored = ({ world, ref }: World) => world.stored(ref)?.bypass;
const settings = ({ world, ref }: World): ThreadSettings => world.session(ref).settings();
const say_ = (text: Parameters<typeof named>[0]): string => named(text, PLAIN_NAMES);

/** The idle close of the thread's session, over: the clock moves until the session closed. */
async function idleClose(world: HoldWorld, ref: ThreadRef): Promise<void> {
  const session = world.session(ref);
  // The timer is armed once the first turn's last writes are done, which may come after a settle.
  for (let round = 0; round < 5 && !session.closed; round += 1) {
    await world.clock.advance(IDLE_CLOSE_SECONDS + 1);
    await world.settle(60);
  }
  assert.ok(session.closed, "the session closed idle");
}

async function until(what: string, holds: () => boolean): Promise<void> {
  for (let round = 0; round < 1000; round += 1) {
    if (holds()) return;
    await settledTurn();
  }
  assert.fail(`never: ${what}`);
}

// --- The invariant: no bypass while the thread plans, but by the approval in PB or `/plan off`.

type Step =
  | "/plan on"
  | "/plan off"
  | "/bypass-permissions on"
  | "/bypass-permissions off"
  | "card"
  | "approve"
  | "refuse"
  | "enter"
  | "idle"
  | "crash"
  | "prompt";

interface Sequence {
  readonly steps: readonly Step[];
  /** The steps (by index) during which a bypass may reach the agent while it plans. */
  readonly allowed: readonly number[];
  readonly native?: string;
  /** The channel's default mode, which the thread starts with. */
  readonly starts?: "plan";
}

const SEQUENCES: readonly Sequence[] = [
  { steps: ["/bypass-permissions on", "/plan on", "card", "approve"], allowed: [3] },
  { steps: ["/plan on", "/bypass-permissions on", "card", "approve"], allowed: [3] },
  {
    steps: ["/bypass-permissions on", "/plan on", "/bypass-permissions off", "card", "approve"],
    allowed: [],
  },
  { steps: ["/plan on", "card", "/bypass-permissions on", "approve"], allowed: [] },
  { steps: ["/bypass-permissions on", "/plan on", "/plan off"], allowed: [2] },
  { steps: ["/bypass-permissions on", "/plan on", "card", "/plan off", "approve"], allowed: [3] },
  { steps: ["/bypass-permissions on", "enter", "card", "approve"], allowed: [3] },
  {
    steps: [
      "/bypass-permissions on",
      "/plan on",
      "card",
      "refuse",
      "/bypass-permissions off",
      "card",
      "approve",
    ],
    allowed: [],
  },
  {
    steps: ["/bypass-permissions on", "/plan on", "idle", "prompt", "/plan on", "card", "approve"],
    allowed: [],
  },
  { steps: ["/bypass-permissions on", "/plan on", "crash", "prompt"], allowed: [] },
  { steps: ["/plan on", "/bypass-permissions on", "/plan on", "card", "approve"], allowed: [4] },
  {
    steps: ["enter", "/bypass-permissions on", "card", "approve"],
    allowed: [3],
    native: BYPASS_MODE,
  },
  { steps: ["/plan on", "card", "approve"], allowed: [2], native: BYPASS_MODE },
  { steps: ["/plan on", "card", "approve"], allowed: [], native: PLAN_MODE },
  { steps: ["card", "approve"], allowed: [1], native: BYPASS_MODE, starts: "plan" },
  {
    steps: ["/bypass-permissions off", "card", "approve"],
    allowed: [],
    native: BYPASS_MODE,
    starts: "plan",
  },
];

for (const sequence of SEQUENCES) {
  const start = sequence.starts === undefined ? "" : `, started in ${sequence.starts}`;
  const name = `${sequence.native ?? "normal"} folder${start}: ${sequence.steps.join(", ")}`;
  test(`the agent gets no bypass while it plans: ${name}`, LIMIT, async (t) => {
    const w = await thread(t, {
      ...(sequence.native !== undefined && { native: sequence.native }),
      ...(sequence.starts !== undefined && { starts: sequence.starts }),
    });
    const { agent, world } = w;
    let open: Awaited<ReturnType<typeof card>> | null = null;
    const during: number[] = [];
    for (const [index, step] of sequence.steps.entries()) {
      const before = moves(agent).length;
      switch (step) {
        case "card":
          open = await card(w);
          break;
        case "approve":
        case "refuse":
          assert.ok(open !== null, "a card is open");
          await answer(w, open.requestId, step === "approve");
          open = null;
          break;
        case "enter":
          agent.movesItself(PLAN_MODE);
          await world.settle();
          break;
        case "idle":
          await idleClose(world, w.ref);
          break;
        case "crash":
          world.process().kill();
          await world.settle(60);
          break;
        case "prompt":
          await world.says("next", w.ref.thread);
          await world.settle();
          break;
        default:
          await word(w, step);
      }
      for (const move of moves(agent).slice(before)) {
        if (move.mode === BYPASS_MODE && move.from === PLAN_MODE) during.push(index);
      }
    }
    assert.deepEqual(during, sequence.allowed);
  });
}

// --- The rows of the table.

test("N, /plan on: plan, with the line that says what plan allows", LIMIT, async (t) => {
  const w = await thread(t);
  assert.equal(await word(w, "/plan on"), say_(texts.PLAN_ON_THREAD));
  assert.deepEqual(w.agent.recorded.at(-1)?.modes, [PLAN_MODE]);
  assert.deepEqual(settings(w), { ...NORMAL, mode: "plan" });
});

test(
  "B, /plan on: the switch reads off while the plan waits, the settings say plan with bypass",
  LIMIT,
  async (t) => {
    const w = await thread(t);
    await word(w, "/bypass-permissions on");
    assert.equal(stored(w), true, "precondition: the switch is on");
    assert.equal(await word(w, "/plan on"), say_(texts.PLAN_ON_THREAD_BYPASS));
    assert.deepEqual(w.agent.recorded.at(-1)?.modes, [BYPASS_MODE, PLAN_MODE]);
    assert.equal(stored(w), false, "a fork, a restart, an old bot read off");
    assert.deepEqual(settings(w), { ...NORMAL, mode: "plan", bypass: true });
    assert.equal(w.world.session(w.ref).bypassInForce, false);
  },
);

test(
  "B, /plan on that the agent answers with another mode: the switch is back on",
  LIMIT,
  async (t) => {
    const w = await thread(t);
    await word(w, "/bypass-permissions on");
    w.agent.answers.set(PLAN_MODE, BYPASS_MODE);
    assert.equal(
      await word(w, "/plan on"),
      fill(say_(texts.PLAN_KEPT_MODE), { mode: BYPASS_MODE }),
    );
    assert.equal(stored(w), true);
    assert.equal(w.world.session(w.ref).planning, false);
    assert.deepEqual(settings(w), { ...NORMAL, mode: "bypass", bypass: true });
  },
);

test("B, /plan on whose call fails: the switch is back on", LIMIT, async (t) => {
  const w = await thread(t);
  await word(w, "/bypass-permissions on");
  w.agent.modeFails.set(PLAN_MODE, new Error("refused"));
  await w.world.says("/plan on", w.ref.thread).catch(() => {});
  await w.world.settle();
  assert.equal(stored(w), true);
  assert.deepEqual(settings(w), { ...NORMAL, mode: "bypass", bypass: true });
});

test(
  "B, /plan on while the process goes: the switch is back on, and plan was not turned on",
  LIMIT,
  async (t) => {
    const w = await thread(t);
    await word(w, "/bypass-permissions on");
    const gate = new AsyncEvent();
    w.agent.gates.setPermissionMode = gate;
    const sent = w.world.says("/plan on", w.ref.thread);
    await until("the call is under way", () => w.agent.recorded.at(-1)?.modes.at(-1) === PLAN_MODE);
    w.world.process().kill();
    await w.world.settle(60);
    gate.set();
    await sent;
    await w.world.settle();
    assert.equal(stored(w), true);
    assert.ok(w.world.shown(w.ref).includes(say_(texts.PLAN_ON_LOST)));
  },
);

test("P, /bypass-permissions on: PB with no call to the agent", LIMIT, async (t) => {
  const w = await thread(t);
  await word(w, "/plan on");
  const calls = w.agent.recorded.at(-1)?.modes.length;
  assert.equal(await word(w, "/bypass-permissions on"), say_(texts.BYPASS_ON_PLANNING));
  assert.equal(w.agent.recorded.at(-1)?.modes.length, calls);
  assert.equal(stored(w), false);
  assert.deepEqual(settings(w), { ...NORMAL, mode: "plan", bypass: true });
});

test(
  "P, /bypass-permissions on while a plan card waits: refused, nothing changes",
  LIMIT,
  async (t) => {
    const w = await thread(t);
    await word(w, "/plan on");
    const open = await card(w);
    assert.equal(await word(w, "/bypass-permissions on"), texts.BYPASS_WAITS_FOR_PLAN);
    assert.equal(stored(w), null);
    assert.deepEqual(settings(w), { ...NORMAL, mode: "plan" });
    w.agent.onAnswer = (mode) => assert.equal(mode, DEFAULT_MODE);
    await answer(w, open.requestId, true);
    assert.deepEqual(
      moves(w.agent).filter((move) => move.by === "answer"),
      [{ by: "answer", mode: DEFAULT_MODE, from: PLAN_MODE }],
    );
  },
);

test(
  "N after /plan off, /bypass-permissions on while the plan card still waits: refused",
  LIMIT,
  async (t) => {
    const w = await thread(t);
    await word(w, "/plan on");
    await card(w);
    await word(w, "/plan off");
    assert.equal(await word(w, "/bypass-permissions on"), texts.BYPASS_WAITS_FOR_PLAN);
    assert.equal(stored(w), null);
  },
);

test("P, /bypass-permissions off: stays P, the switch stored off, no call", LIMIT, async (t) => {
  const w = await thread(t);
  await word(w, "/plan on");
  const calls = w.agent.recorded.at(-1)?.modes.length;
  assert.equal(await word(w, "/bypass-permissions off"), say_(texts.BYPASS_OFF_PLANNING));
  assert.equal(w.agent.recorded.at(-1)?.modes.length, calls);
  assert.equal(stored(w), false);
  assert.equal(w.world.session(w.ref).planning, true);
});

test(
  "PB, /bypass-permissions on: nothing to do, the line says it is on for after the plan",
  LIMIT,
  async (t) => {
    const w = await thread(t);
    await word(w, "/bypass-permissions on");
    await word(w, "/plan on");
    const calls = w.agent.recorded.at(-1)?.modes.length;
    assert.equal(await word(w, "/bypass-permissions on"), say_(texts.BYPASS_ON_PLANNING));
    assert.equal(w.agent.recorded.at(-1)?.modes.length, calls);
    assert.equal(stored(w), false);
  },
);

test(
  "PB, /bypass-permissions off: P, and the approval lands in the normal mode",
  LIMIT,
  async (t) => {
    const w = await thread(t);
    await word(w, "/bypass-permissions on");
    await word(w, "/plan on");
    assert.equal(await word(w, "/bypass-permissions off"), say_(texts.BYPASS_OFF_PLANNING));
    assert.deepEqual(settings(w), { ...NORMAL, mode: "plan" });
    const open = await card(w);
    await answer(w, open.requestId, true);
    assert.equal(stored(w), false);
    assert.equal(w.agent.recorded.at(-1)?.current, DEFAULT_MODE);
  },
);

test("P, /plan off: back to the normal mode", LIMIT, async (t) => {
  const w = await thread(t);
  await word(w, "/plan on");
  assert.equal(await word(w, "/plan off"), texts.PLAN_OFF_THREAD);
  assert.deepEqual(w.agent.recorded.at(-1)?.modes, [PLAN_MODE, DEFAULT_MODE]);
});

test("PB, /plan off: the owner's word, bypass now and the switch on", LIMIT, async (t) => {
  const w = await thread(t);
  await word(w, "/bypass-permissions on");
  await word(w, "/plan on");
  assert.equal(await word(w, "/plan off"), say_(texts.PLAN_OFF_TO_BYPASS));
  assert.deepEqual(w.agent.recorded.at(-1)?.modes, [BYPASS_MODE, PLAN_MODE, BYPASS_MODE]);
  assert.equal(stored(w), true);
  assert.deepEqual(settings(w), { ...NORMAL, mode: "bypass", bypass: true });
});

test("PB, /plan off whose call fails: still PB, the switch still off", LIMIT, async (t) => {
  const w = await thread(t);
  await word(w, "/bypass-permissions on");
  await word(w, "/plan on");
  w.agent.modeFails.set(BYPASS_MODE, new Error("refused"));
  await w.world.says("/plan off", w.ref.thread).catch(() => {});
  await w.world.settle();
  assert.equal(stored(w), false);
  assert.deepEqual(settings(w), { ...NORMAL, mode: "plan", bypass: true });
});

test(
  "PB, approve: the switch is stored on before the answer goes, with bypass",
  LIMIT,
  async (t) => {
    const w = await thread(t);
    await word(w, "/bypass-permissions on");
    await word(w, "/plan on");
    const open = await card(w);
    const seen: (boolean | null | undefined)[] = [];
    w.agent.onAnswer = (mode) => {
      assert.equal(mode, BYPASS_MODE);
      seen.push(stored(w));
    };
    await answer(w, open.requestId, true);
    assert.deepEqual(seen, [true]);
    assert.equal(w.agent.recorded.at(-1)?.current, BYPASS_MODE);
    assert.deepEqual(settings(w), { ...NORMAL, mode: "bypass", bypass: true });
  },
);

test(
  "P in a folder that starts in plan, approve: the normal mode, never plan",
  LIMIT,
  async (t) => {
    const w = await thread(t, { native: PLAN_MODE });
    assert.equal(w.world.session(w.ref).planning, true, "precondition: the folder plans");
    const open = await card(w);
    await answer(w, open.requestId, true);
    assert.deepEqual(
      moves(w.agent).filter((move) => move.by === "answer"),
      [{ by: "answer", mode: DEFAULT_MODE, from: PLAN_MODE }],
    );
  },
);

test("an allow on any other tool carries no mode", LIMIT, async (t) => {
  const w = await thread(t);
  await word(w, "/plan on");
  w.agent.next(call("change", { target: "a" }, { permission: true }), say("done"));
  await w.world.says("change it", w.ref.thread);
  const open = await w.world.asked("permission", w.ref);
  await answer(w, open.requestId, true);
  assert.deepEqual(
    w.agent.sessions.at(-1)?.answers.map((a) => a.answer),
    [{ allow: true }],
  );
});

test(
  "an approval after /plan off carries the mode in force, and opens no wait",
  LIMIT,
  async (t) => {
    const w = await thread(t, { reports: false });
    await word(w, "/bypass-permissions on");
    await word(w, "/plan on");
    const open = await card(w, [hold()]);
    await word(w, "/plan off");
    await answer(w, open.requestId, true);
    assert.deepEqual(
      moves(w.agent).filter((move) => move.by === "answer"),
      [{ by: "answer", mode: BYPASS_MODE, from: BYPASS_MODE }],
    );
    assert.equal(await word(w, "/bypass-permissions off"), say_(texts.BYPASS_OFF_THREAD));
  },
);

/**
 * The owner approves the card while the agent has not answered a word's `setPermissionMode`: the
 * agent takes the set before the allow, so the allow carries the mode the word is setting.
 */
async function approveDuringWord(w: World, requestId: string, text: string, sent: string) {
  const record = w.agent.recorded.at(-1);
  const gate = new AsyncEvent();
  w.agent.gates.setPermissionMode = gate;
  const typed = w.world.says(text, w.ref.thread);
  await until(`${text} is sent`, () => record?.modes.at(-1) === sent);
  await w.world.chat.as(OWNER).answers(requestId, { type: "permission", allow: true });
  await until("the allow reached the agent", () =>
    (record?.moves ?? []).some((move) => move.by === "answer"),
  );
  gate.set();
  await typed;
  await w.world.settle();
  return record?.moves.find((move) => move.by === "answer");
}

test(
  "PB with a card, approved while /plan off is being set: the allow carries bypass",
  LIMIT,
  async (t) => {
    const w = await thread(t);
    await word(w, "/bypass-permissions on");
    await word(w, "/plan on");
    const open = await card(w);
    const allow = await approveDuringWord(w, open.requestId, "/plan off", BYPASS_MODE);
    assert.equal(allow?.mode, BYPASS_MODE);
    assert.equal(stored(w), true, "the owner's /plan off stored bypass");
    assert.equal(w.agent.recorded.at(-1)?.current, BYPASS_MODE);
  },
);

test(
  "B with a card, approved while /bypass-permissions off is being set: the allow does not put bypass back",
  LIMIT,
  async (t) => {
    const w = await thread(t);
    await word(w, "/bypass-permissions on");
    await word(w, "/plan on");
    const open = await card(w);
    await word(w, "/plan off");
    assert.equal(w.world.session(w.ref).planning, false, "precondition: B, the card still waits");
    const allow = await approveDuringWord(
      w,
      open.requestId,
      "/bypass-permissions off",
      DEFAULT_MODE,
    );
    assert.equal(allow?.mode, DEFAULT_MODE);
    assert.equal(stored(w), false, "the owner's /bypass-permissions off is stored");
    assert.equal(w.agent.recorded.at(-1)?.current, DEFAULT_MODE);
  },
);

test(
  "N with a card, approved while /plan on is being set: the allow never carries plan",
  LIMIT,
  async (t) => {
    const w = await thread(t);
    await word(w, "/plan on");
    const open = await card(w);
    await word(w, "/plan off");
    const allow = await approveDuringWord(w, open.requestId, "/plan on", PLAN_MODE);
    assert.equal(allow?.mode, DEFAULT_MODE);
  },
);

// --- Out of plan by a way that is not pardner's (the owner's rule or hook, a refused mode): a report
// never sends a mode or stores the switch on. Accepted: the mode the agent reports stays.

test(
  "PB left into bypass by the owner's own rule: the switch stays off, nothing sent",
  LIMIT,
  async (t) => {
    // Accepted: a report never turns bypass on, so the bypass that waited is lost.
    const w = await thread(t);
    await word(w, "/bypass-permissions on");
    await word(w, "/plan on");
    const sent = moves(w.agent).length;
    w.agent.movesItself(BYPASS_MODE);
    await w.world.settle();
    assert.equal(moves(w.agent).length, sent, "nothing sent");
    assert.equal(stored(w), false);
    assert.equal(w.world.session(w.ref).bypassAfterPlan, false);
  },
);

test(
  "a folder that starts in bypass, PB left into bypass by the owner's own rule: the switch stays off, nothing sent",
  LIMIT,
  async (t) => {
    const w = await thread(t, { native: BYPASS_MODE });
    w.agent.movesItself(PLAN_MODE);
    await w.world.settle();
    const sent = moves(w.agent).length;
    w.agent.movesItself(BYPASS_MODE);
    await w.world.settle();
    assert.equal(moves(w.agent).length, sent, "nothing sent");
    assert.equal(stored(w), false);
  },
);

test(
  "P, then /bypass-permissions on, left into the normal mode by the owner's own rule: the switch stays off, nothing sent",
  LIMIT,
  async (t) => {
    // Accepted: a report never turns bypass on, so the owner's word that waited is lost.
    const w = await thread(t);
    await word(w, "/plan on");
    await word(w, "/bypass-permissions on");
    assert.equal(w.world.session(w.ref).bypassAfterPlan, true, "precondition: PB");
    const sent = moves(w.agent).length;
    w.agent.movesItself(DEFAULT_MODE);
    await w.world.settle();
    assert.equal(moves(w.agent).length, sent, "nothing sent");
    assert.equal(stored(w), false);
    assert.equal(w.world.session(w.ref).bypassAfterPlan, false);
    assert.deepEqual(settings(w), NORMAL);
  },
);

/** The last process says `mode` while it runs another: a report read late. */
function staleReport(agent: ModeAgent, mode: string): void {
  agent.sessions.at(-1)?.emit({ type: "mode_changed", mode });
}

test(
  "PB, a report of the normal mode read late while the agent plans: no bypass sent or stored",
  LIMIT,
  async (t) => {
    const w = await thread(t);
    await word(w, "/plan on");
    await word(w, "/bypass-permissions on");
    staleReport(w.agent, DEFAULT_MODE);
    await w.world.settle();
    assert.equal(w.agent.recorded.at(-1)?.current, PLAN_MODE, "precondition: the agent plans");
    assert.ok(!moves(w.agent).some((move) => move.mode === BYPASS_MODE), "bypass never sent");
    assert.equal(stored(w), false);
  },
);

for (const native of [DEFAULT_MODE, AUTO_MODE]) {
  test(
    `normal mode ${native}: /plan on from bypass, a report of bypass read late: the agent still plans, nothing sent`,
    LIMIT,
    async (t) => {
      const w = await thread(t, { native, auto: true });
      await word(w, "/bypass-permissions on");
      await word(w, "/plan on");
      const record = w.agent.recorded.at(-1);
      assert.equal(record?.current, PLAN_MODE, "precondition: the agent plans");
      const sent = moves(w.agent).length;
      staleReport(w.agent, BYPASS_MODE);
      await w.world.settle();
      assert.equal(moves(w.agent).length, sent, "no mode call after /plan on");
      assert.equal(record?.current, PLAN_MODE, "the agent still plans");
    },
  );
}

test(
  "P after /bypass-permissions off with a card, a report of bypass read late, then approved: the allow does not carry bypass",
  LIMIT,
  async (t) => {
    const w = await thread(t);
    await word(w, "/bypass-permissions on");
    await word(w, "/plan on");
    const open = await card(w, [hold()]);
    await word(w, "/bypass-permissions off");
    staleReport(w.agent, BYPASS_MODE);
    await w.world.settle();
    await answer(w, open.requestId, true);
    assert.deepEqual(
      moves(w.agent).filter((move) => move.by === "answer"),
      [{ by: "answer", mode: DEFAULT_MODE, from: PLAN_MODE }],
    );
    assert.equal(stored(w), false);
  },
);

test(
  "a folder that starts in bypass, /bypass-permissions off, a report of bypass read late, /plan on, approved: the allow does not carry bypass",
  LIMIT,
  async (t) => {
    const w = await thread(t, { native: BYPASS_MODE });
    await word(w, "/bypass-permissions off");
    assert.equal(stored(w), false, "precondition: explicit off");
    staleReport(w.agent, BYPASS_MODE);
    await w.world.settle();
    await word(w, "/plan on");
    const open = await card(w, [hold()]);
    await answer(w, open.requestId, true);
    assert.deepEqual(
      moves(w.agent)
        .filter((move) => move.by === "answer")
        .map((move) => move.mode),
      [DEFAULT_MODE],
    );
    assert.equal(stored(w), false, "the owner's off is kept");
  },
);

test(
  "a switch stored on that the agent did not take, then /plan on: the settings promise no bypass after the plan",
  LIMIT,
  async (t) => {
    const w = await thread(t);
    w.agent.answers.set(BYPASS_MODE, DEFAULT_MODE);
    await word(w, "/bypass-permissions on");
    assert.equal(stored(w), true, "precondition: the switch is stored on");
    w.agent.answers.delete(BYPASS_MODE);
    await word(w, "/plan on");
    const session = w.world.session(w.ref);
    assert.equal(session.planning, true, "precondition: the agent plans");
    assert.equal(session.bypassAfterPlan, false, "precondition: no bypass waits");
    assert.equal(session.knownSettings()?.bypass, false);
  },
);

test(
  "P after /bypass-permissions off, the reports of bypass and of plan read late: no bypass waits, the approval does not carry it",
  LIMIT,
  async (t) => {
    const w = await thread(t);
    await word(w, "/bypass-permissions on");
    await word(w, "/plan on");
    await word(w, "/bypass-permissions off");
    staleReport(w.agent, BYPASS_MODE);
    staleReport(w.agent, PLAN_MODE);
    await w.world.settle();
    assert.equal(w.world.session(w.ref).bypassAfterPlan, false);
    assert.equal(stored(w), false);
    const open = await card(w, [hold()]);
    await answer(w, open.requestId, true);
    assert.deepEqual(
      moves(w.agent).filter((move) => move.by === "answer"),
      [{ by: "answer", mode: DEFAULT_MODE, from: PLAN_MODE }],
    );
    assert.equal(stored(w), false);
  },
);

test(
  "/plan on from bypass, a report of bypass read late while the agent plans: the switch is not stored on",
  LIMIT,
  async (t) => {
    const w = await thread(t);
    await word(w, "/bypass-permissions on");
    await word(w, "/plan on");
    const sent = moves(w.agent).length;
    staleReport(w.agent, BYPASS_MODE);
    await w.world.settle();
    assert.equal(stored(w), false);
    assert.ok(
      !moves(w.agent)
        .slice(sent)
        .some((move) => move.mode === BYPASS_MODE),
      "bypass never sent",
    );
  },
);

test(
  "P after /bypass-permissions off, left into bypass by the owner's own rule: the switch stays off, nothing sent",
  LIMIT,
  async (t) => {
    // Accepted: the bypass the agent goes back to stays, against the owner's last word.
    const w = await thread(t);
    await word(w, "/bypass-permissions on");
    await word(w, "/plan on");
    await word(w, "/bypass-permissions off");
    const sent = moves(w.agent).length;
    w.agent.movesItself(BYPASS_MODE);
    await w.world.settle();
    assert.equal(moves(w.agent).length, sent, "nothing sent");
    assert.equal(stored(w), false);
  },
);

test(
  "P after /bypass-permissions off, approved, the agent goes back to bypass anyway: the switch stays off, nothing sent",
  LIMIT,
  async (t) => {
    // No report of the allow's mode: the agent did not take it (a mode the model refuses).
    const w = await thread(t, { reports: false });
    await word(w, "/bypass-permissions on");
    await word(w, "/plan on");
    await word(w, "/bypass-permissions off");
    const open = await card(w, [hold()]);
    await answer(w, open.requestId, true);
    const sent = moves(w.agent).length;
    w.agent.movesItself(BYPASS_MODE);
    await w.world.settle();
    assert.equal(moves(w.agent).length, sent, "nothing sent");
    assert.equal(stored(w), false);
  },
);

// --- Rule 2: between the approval and the mode it sets, the words wait.

test(
  "after an approval in plan, /bypass-permissions and /plan are refused until the agent says the mode",
  LIMIT,
  async (t) => {
    const w = await thread(t, { reports: false });
    await word(w, "/bypass-permissions on");
    await word(w, "/plan on");
    const open = await card(w, [hold()]);
    await answer(w, open.requestId, true);
    assert.equal(stored(w), true, "the choice is stored with the answer");
    assert.equal(await word(w, "/bypass-permissions off"), texts.PLAN_JUST_APPROVED);
    assert.equal(await word(w, "/plan on"), texts.PLAN_JUST_APPROVED);
    assert.equal(stored(w), true);
    w.agent.movesItself(BYPASS_MODE);
    await w.world.settle();
    assert.equal(await word(w, "/bypass-permissions off"), say_(texts.BYPASS_OFF_THREAD));
    assert.equal(stored(w), false);
  },
);

test("the wait after an approval ends with the turn", LIMIT, async (t) => {
  const w = await thread(t, { reports: false });
  await word(w, "/plan on");
  const open = await card(w);
  await answer(w, open.requestId, true);
  assert.equal(await word(w, "/bypass-permissions on"), say_(texts.BYPASS_ON_PLANNING));
});

// --- The model's own entry into plan.

test("B, the model enters plan: PB, the switch off, the owner's choice kept", LIMIT, async (t) => {
  const w = await thread(t);
  await word(w, "/bypass-permissions on");
  w.agent.movesItself(PLAN_MODE);
  await w.world.settle();
  assert.equal(stored(w), false);
  assert.deepEqual(settings(w), { ...NORMAL, mode: "plan", bypass: true });
  const open = await card(w);
  await answer(w, open.requestId, true);
  assert.equal(stored(w), true);
});

test(
  "a folder that starts in bypass, the model enters plan: approved, the switch is never chosen",
  LIMIT,
  async (t) => {
    const w = await thread(t, { native: BYPASS_MODE });
    w.agent.movesItself(PLAN_MODE);
    await w.world.settle();
    assert.equal(stored(w), false);
    const open = await card(w);
    await answer(w, open.requestId, true);
    assert.equal(stored(w), null);
    assert.equal(w.agent.recorded.at(-1)?.current, BYPASS_MODE);
  },
);

test(
  "a thread that starts in plan in a folder that starts in bypass: the folder's bypass waits for the approval",
  LIMIT,
  async (t) => {
    const w = await thread(t, { native: BYPASS_MODE, starts: "plan" });
    assert.equal(w.world.session(w.ref).planning, true, "precondition: the start applied plan");
    assert.equal(stored(w), false);
    assert.deepEqual(settings(w).bypass, true);
    const open = await card(w);
    await answer(w, open.requestId, true);
    assert.deepEqual(
      moves(w.agent).filter((move) => move.by === "answer"),
      [{ by: "answer", mode: BYPASS_MODE, from: PLAN_MODE }],
    );
    assert.equal(stored(w), null, "the folder's own bypass, no word of the owner");
  },
);

test(
  "a thread that starts in plan in a folder that starts in bypass, plan not taken: nothing waits, the switch as it was",
  LIMIT,
  async (t) => {
    // No report of the mode: the start's own answer is all the session knows.
    const w = await thread(t, {
      native: BYPASS_MODE,
      starts: "plan",
      keeps: BYPASS_MODE,
      reports: false,
    });
    const session = w.world.session(w.ref);
    assert.equal(session.planning, false, "precondition: the agent kept its own mode");
    assert.equal(session.bypassAfterPlan, false);
    assert.equal(stored(w), null);
    assert.deepEqual(settings(w), { ...NORMAL, mode: "bypass", bypass: true });
  },
);

/** A new thread of a channel whose default is plan, in a folder that starts in bypass, not awaited. */
async function startInPlan(t: TestContext) {
  const agent = new ModeAgent({ models: true, live: true, plan: true, words: WORDS });
  agent.native = BYPASS_MODE;
  t.after(() => agent.openGates());
  const world = await HoldWorld.make(t, { agent });
  world.useDefaults({ mode: "plan" });
  return { agent, world, sending: world.says("hello") };
}

test(
  "a thread that starts in plan in a folder that starts in bypass, plan refused: nothing waits",
  LIMIT,
  async (t) => {
    const { agent, world, sending } = await startInPlan(t);
    agent.modeFails.set(PLAN_MODE, new Error("refused"));
    const { ref } = await sending;
    await world.settle();
    assert.deepEqual(agent.recorded[0]?.modes, [PLAN_MODE], "precondition: plan was asked");
    assert.equal(world.stored(ref)?.bypass, null);
    const session = world.sessions.get(ref.channel, ref.thread);
    assert.equal(session?.bypassAfterPlan ?? false, false);
  },
);

test(
  "a thread that starts in plan in a folder that starts in bypass, plan refused and its undo stopped short: nothing waits",
  LIMIT,
  async (t) => {
    const { agent, world, sending } = await startInPlan(t);
    agent.modeFails.set(PLAN_MODE, new Error("refused"));
    // The start writes the effort first; the undo's own write of it fails.
    const setEffort = world.state.setEffort.bind(world.state);
    let writes = 0;
    t.mock.method(world.state, "setEffort", (...args: Parameters<typeof setEffort>) => {
      writes += 1;
      if (writes === 2) throw new Error("disk full");
      return setEffort(...args);
    });
    const { ref } = await sending;
    await world.settle();
    assert.equal(writes >= 2, true, "precondition: the undo ran");
    assert.equal(world.stored(ref)?.bypass, null);
    const session = world.sessions.get(ref.channel, ref.thread);
    assert.equal(session?.bypassAfterPlan ?? false, false);
  },
);

test(
  "a thread that starts in plan in a folder that starts in bypass, process gone during the call: nothing waits",
  LIMIT,
  async (t) => {
    const { agent, world, sending } = await startInPlan(t);
    const gate = new AsyncEvent();
    agent.gates.setPermissionMode = gate;
    await until("plan is asked", () => agent.recorded[0]?.modes.at(-1) === PLAN_MODE);
    world.process().kill();
    await world.settle(60);
    gate.set();
    const { ref } = await sending;
    await world.settle();
    assert.equal(world.stored(ref)?.bypass, null);
    const session = world.sessions.get(ref.channel, ref.thread);
    assert.equal(session?.bypassAfterPlan ?? false, false);
  },
);

test(
  "a folder that starts in bypass, the model enters plan, then /bypass-permissions on: the owner's word is stored at the approval",
  LIMIT,
  async (t) => {
    const w = await thread(t, { native: BYPASS_MODE });
    w.agent.movesItself(PLAN_MODE);
    await w.world.settle();
    assert.equal(await word(w, "/bypass-permissions on"), say_(texts.BYPASS_ON_PLANNING));
    const open = await card(w);
    await answer(w, open.requestId, true);
    assert.equal(stored(w), true);
  },
);

test("N, the model enters plan: P, nothing stored", LIMIT, async (t) => {
  const w = await thread(t);
  w.agent.movesItself(PLAN_MODE);
  await w.world.settle();
  assert.equal(stored(w), null);
  assert.deepEqual(settings(w), { ...NORMAL, mode: "plan" });
});

// --- A plan lost with its process, bypass pending.

const OFF_BYPASS = named(texts.PLAN_LOST_BYPASS_OFF, PLAIN_NAMES);
const STAYS_BYPASS_OFF = named(texts.PLAN_STAYS_BYPASS_OFF, PLAIN_NAMES);

test(
  "PB, idle close: the line says bypass is off too, and no bypass comes back",
  LIMIT,
  async (t) => {
    const w = await thread(t);
    await word(w, "/bypass-permissions on");
    await word(w, "/plan on");
    await idleClose(w.world, w.ref);
    assert.ok(w.world.shown(w.ref).includes(OFF_BYPASS));
    assert.equal(stored(w), false);
    await w.world.says("next", w.ref.thread);
    await w.world.settle();
    assert.deepEqual(w.agent.recorded.at(-1)?.modes, []);
    assert.equal(await word(w, "/plan on"), say_(texts.PLAN_ON_THREAD));
  },
);

test("PB, the process dies, the session stays: pending bypass dropped", LIMIT, async (t) => {
  const w = await thread(t);
  await word(w, "/plan on");
  await word(w, "/bypass-permissions on");
  w.world.process().kill();
  await until("the line", () => w.world.shown(w.ref).includes(OFF_BYPASS));
  assert.deepEqual(settings(w), NORMAL);
  assert.equal(await word(w, "/plan on"), say_(texts.PLAN_ON_THREAD));
});

test("PB at a stop: the line says bypass is off too", LIMIT, async (t) => {
  const w = await thread(t);
  await word(w, "/bypass-permissions on");
  await word(w, "/plan on");
  assert.equal(await w.world.sessions.tellPlanLosses(), true);
  assert.ok(w.world.shown(w.ref).includes(OFF_BYPASS));
});

test(
  "PB in a folder that starts in plan, idle close: back as plan, the line says bypass is off",
  LIMIT,
  async (t) => {
    const w = await thread(t, { native: PLAN_MODE });
    await word(w, "/bypass-permissions on");
    assert.deepEqual(settings(w), { ...NORMAL, mode: "plan", bypass: true, planStays: true });
    await idleClose(w.world, w.ref);
    await w.world.says("next", w.ref.thread);
    await w.world.settle();
    assert.ok(w.world.shown(w.ref).includes(STAYS_BYPASS_OFF));
    assert.ok(!w.world.shown(w.ref).includes(OFF_BYPASS));
    const { mode, bypass, planStays } = settings(w);
    assert.deepEqual({ mode, bypass, planStays }, { mode: "plan", bypass: false, planStays: true });
  },
);

test(
  "PB in a folder that starts in plan, the process dies and the session stays: the approval lands in the normal mode",
  LIMIT,
  async (t) => {
    const w = await thread(t, { native: PLAN_MODE });
    await word(w, "/bypass-permissions on");
    const session = w.world.session(w.ref);
    w.world.process().kill();
    await w.world.settle(60);
    assert.equal(w.world.session(w.ref), session, "precondition: the session is kept");
    const open = await card(w);
    assert.equal(session.bypassAfterPlan, false);
    assert.ok(w.world.shown(w.ref).includes(STAYS_BYPASS_OFF));
    await answer(w, open.requestId, true);
    assert.deepEqual(
      moves(w.agent).filter((move) => move.by === "answer"),
      [{ by: "answer", mode: DEFAULT_MODE, from: PLAN_MODE }],
    );
  },
);

test(
  "PB in a folder that starts in plan, at a stop: the line says bypass is off",
  LIMIT,
  async (t) => {
    const w = await thread(t, { native: PLAN_MODE });
    await word(w, "/bypass-permissions on");
    assert.equal(await w.world.sessions.tellPlanLosses(), true);
    assert.ok(w.world.shown(w.ref).includes(STAYS_BYPASS_OFF));
  },
);

test("P in a folder that starts in plan, at a stop: no line", LIMIT, async (t) => {
  const w = await thread(t, { native: PLAN_MODE });
  const shown = w.world.shown(w.ref).length;
  assert.equal(await w.world.sessions.tellPlanLosses(), false);
  assert.equal(w.world.shown(w.ref).length, shown);
});

test("a /model word in PB sends the agent no bypass", LIMIT, async (t) => {
  const w = await thread(t);
  await word(w, "/bypass-permissions on");
  await word(w, "/plan on");
  await word(w, "/model small");
  assert.deepEqual(w.agent.recorded.at(-1)?.modes, [BYPASS_MODE, PLAN_MODE]);
  assert.deepEqual(settings(w).mode, "plan");
});

// --- The plan a start asks for is over, set or refused, in the stretch that reads the agent's
// answer. A `/stop` a few microtasks after that answer shows it: the counts are those of the code
// before the split, and one wait added on the way moves them by one.

/** Runs `then` once `ticks` microtasks have run. */
function afterTicks(ticks: number, then: () => void): void {
  let chain = Promise.resolve();
  for (let tick = 0; tick < ticks; tick += 1) chain = chain.then(() => {});
  void chain.then(then);
}

/**
 * A thread that starts in plan, the plan call held and then answered or refused, and `/stop` typed
 * `ticks` microtasks after: the first line of each message the thread shows.
 */
async function stoppedAfterPlanCall(t: TestContext, refused: boolean, ticks: number) {
  const agent = new ModeAgent({ plan: true, reports: true });
  const gate = new AsyncEvent();
  agent.gates.setPermissionMode = gate;
  if (refused) agent.modeFails.set(PLAN_MODE, new Error("refused"));
  t.after(() => agent.openGates());
  const world = await HoldWorld.make(t, { agent });
  world.useDefaults({ mode: "plan" });
  const start = agent.start.bind(agent);
  agent.start = async (options, requests) => {
    const session = await start(options, requests);
    const set = session.setPermissionMode.bind(session);
    session.setPermissionMode = (mode) => {
      const answered = set(mode);
      const stop = () => afterTicks(ticks, () => void world.says("/stop", "thread-1"));
      void answered.then(stop, stop);
      return answered;
    };
    return session;
  };
  const first = world.says("first").catch(() => {});
  await until("plan is asked", () => agent.recorded[0]?.modes.length === 1);
  await world.settle();
  gate.set();
  await first;
  await world.settle();
  const shown = world.shown({ channel: world.channel, thread: "thread-1" });
  return shown.map((text) => text.split("\n")[0]);
}

test(
  "a /stop after a start's plan is set finds the start over as soon as it did",
  LIMIT,
  async (t) => {
    assert.deepEqual(await stoppedAfterPlanCall(t, false, 5), ["first", "/stop", texts.NOT_SENT]);
    assert.deepEqual(await stoppedAfterPlanCall(t, false, 6), [
      "first",
      "/stop",
      fill(texts.NOT_SENT_ONE, { because: texts.BECAUSE_OWNER_STOPPED }),
    ]);
  },
);

test(
  "a /stop after a start's plan is refused finds the start undone as soon as it did",
  LIMIT,
  async (t) => {
    assert.deepEqual(await stoppedAfterPlanCall(t, true, 16), ["first", "/stop", texts.NOT_SENT]);
    assert.deepEqual(await stoppedAfterPlanCall(t, true, 17), [
      "first",
      "/stop",
      fill(say_(texts.ERROR_REPLY), { error: "Error" }),
    ]);
  },
);

test(
  "a start whose plan is refused puts its wait for bypass back before it is undone",
  LIMIT,
  async (t) => {
    const agent = new ModeAgent({ plan: true });
    agent.native = BYPASS_MODE;
    const gate = new AsyncEvent();
    agent.gates.setPermissionMode = gate;
    agent.modeFails.set(PLAN_MODE, new Error("refused"));
    t.after(() => agent.openGates());
    const world = await HoldWorld.make(t, { agent });
    world.useDefaults({ mode: "plan" });
    const first = world.says("first").catch(() => {});
    await until("plan is asked", () => agent.recorded[0]?.modes.length === 1);
    const session = world.session({ channel: world.channel, thread: "thread-1" });
    assert.equal(session.bypassAfterPlan, true, "precondition: the folder's bypass waits");
    // The start's undo may stop short, so nothing of the wait is left to it.
    const waiting: boolean[] = [];
    session.forgetSetup = async () => {
      waiting.push(session.bypassAfterPlan);
    };
    gate.set();
    await first;
    assert.equal(waiting.at(-1), false);
  },
);

// --- A word's reply reads the session in the stretch after the word's own. A report the session
// reads late must still find the reply written: one wait added anywhere in between changes what
// the owner is told.

/** The lines on the two switches that the thread shows, in order. */
const switchLines = ({ world, ref }: World) =>
  world.shown(ref).filter((text) => /^(Plan |Bypass |Plain kept )/.test(text));

/**
 * The owner sends `text` while the agent holds its mode call. The answer comes, and `behind`
 * microtasks after it a report, read late, that the agent is still in its default mode: as close
 * behind as the reply can still be written first.
 */
async function answeredBeforeAReport({ agent, world, ref }: World, text: string, behind: number) {
  const gate = new AsyncEvent();
  agent.gates.setPermissionMode = gate;
  const asked = () => agent.recorded[0]?.modes.length ?? 0;
  const before = asked();
  const said = world.says(text, ref.thread);
  await until("the mode is asked", () => asked() > before);
  gate.set();
  for (let tick = 0; tick < behind; tick += 1) await Promise.resolve();
  agent.movesItself(DEFAULT_MODE);
  await said;
  await world.settle();
}

test("/plan says plan is on where a report read late comes with the answer", LIMIT, async (t) => {
  const made = await thread(t, { reports: false });
  await card(made);
  await answeredBeforeAReport(made, "/plan on", 1);
  assert.deepEqual(switchLines(made), [say_(texts.PLAN_ON_THREAD)]);
});

test(
  "/bypass-permissions says bypass is on where a report read late comes with the answer",
  LIMIT,
  async (t) => {
    const made = await thread(t, { reports: false });
    await answeredBeforeAReport(made, "/bypass-permissions on", 2);
    assert.deepEqual(switchLines(made), [texts.BYPASS_ON_THREAD]);
  },
);

test("/plan off has the last word over modes the agent said before it asked", LIMIT, async (t) => {
  const made = await thread(t, { reports: false });
  await word(made, "/plan on");
  const { agent, world, ref } = made;
  // Two reports wait to be read as the word arrives: both are taken before the agent is asked.
  const off = world.chat.as(OWNER).says(world.channel, "/plan off", { thread: ref.thread });
  agent.movesItself(BYPASS_MODE);
  agent.movesItself(BYPASS_MODE);
  await off;
  await world.settle();
  assert.equal(world.shown(ref).at(-1), texts.PLAN_OFF_THREAD);
  assert.equal(world.sessions.get(ref.channel, ref.thread)?.mode, DEFAULT_MODE);
});

// --- The words.

test("the new lines name the agent and say what each switch does", () => {
  assert.equal(
    say_(texts.PLAN_ON_THREAD),
    "Plan mode is on in this session: Plain proposes a plan and asks you to approve it. While it " +
      "plans, shell commands can still run without asking when auto mode is available, and an " +
      "edit you approve is written. `/plan off` leaves it.",
  );
  assert.equal(
    say_(texts.PLAN_LOST_BYPASS_OFF),
    "Plan mode ended with Plain's process before you approved the plan, so bypass is off too. " +
      "`/plan on` and `/bypass-permissions on` turn them on again.",
  );
});
