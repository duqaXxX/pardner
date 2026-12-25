/**
 * The permission modes alone (`PermissionModes`), over a session the test stands for: what a
 * connect sets, what a report of the agent changes, what waits for a plan's approval and what a
 * plan that ends with its process leaves and says; what the words, the start's plan and the answer
 * to a plan's request do, and in which order, read while the agent has not answered. Then over a
 * real session and the memory chat, for the orders that are the session's to keep. The rest of what
 * the words and the start do is in the tests of the flows.
 */
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { AgentSession, PermissionMode } from "../../../src/agent/seam.ts";
import type { ThreadSettings } from "../../../src/chat/seam.ts";
import {
  BypassUnavailable,
  BypassWaitsForPlan,
  PlanJustApproved,
  PlanNotSet,
  PlanUnavailable,
  SessionClosed,
} from "../../../src/core/sessions/errors.ts";
import { PermissionModes } from "../../../src/core/sessions/permission-modes.ts";
import type { Place } from "../../../src/core/sessions/place.ts";
import type { ThreadSession } from "../../../src/core/sessions/session.ts";
import type { RestartMark } from "../../../src/core/state.ts";
import * as texts from "../../../src/core/texts.ts";
import { AsyncEvent } from "../../support/fake-clock.ts";
import { call, PlainAgent, say } from "../../support/plain-agent.ts";
import { settledTurn, until } from "../../support/settle.ts";
import { AskingWorld } from "../flows/asking-world.ts";
import { AUTO_MODE, BYPASS_MODE, DEFAULT_MODE, ModeAgent, PLAN_MODE } from "../flows/mode-agent.ts";

// What the lines on a lost plan name.
const NAMES = { agent: "Plain", chat: "Memory" } as unknown as texts.Names;

/** A client that records the modes set on it and answers `answers` in their place. */
function clientOf(answers?: (mode: PermissionMode) => PermissionMode | undefined) {
  const set: PermissionMode[] = [];
  const client = {
    setPermissionMode: async (mode: PermissionMode) => {
      set.push(mode);
      return answers?.(mode);
    },
  } as unknown as AgentSession;
  return { client, set };
}

/** The modes of one thread, over a session, a store and a thread the test stands for. */
function modesOf(options: { agent?: PlainAgent; stored?: boolean | null } = {}) {
  const agent = options.agent ?? new ModeAgent({ plan: true, auto: true });
  const store = { bypass: options.stored ?? null };
  /** Each value the switch was stored with, in order. */
  const writes: (boolean | null)[] = [];
  const session = {
    client: null as AgentSession | null,
    closed: false,
    kept: null as RestartMark | null,
    ran: "plain-large" as string | null,
    planOpen: false,
    /** No first prompt was sent and no start applied. */
    early: false,
    /** The setup lock taken and let go, and each connect, in order. */
    steps: [] as string[],
    /** How many times the restart mark was told to keep plan no more. */
    unmarked: 0,
    /** The connect lock, free unless a test holds it. */
    drop: async (): Promise<() => void> => () => {},
  };
  /** Each line told to the thread, with the settings it carried. */
  const told: { readonly text: string; readonly ran: string | null | undefined }[] = [];
  let ran: string | null | undefined;
  const place = {
    deps: {
      agent,
      state: {
        thread: () => ({ bypass: store.bypass }),
        setBypass: (_channel: string, _thread: string, on: boolean | null) => {
          store.bypass = on;
          writes.push(on);
        },
      },
    },
    channelId: "chan-1",
    threadId: "msg-1",
    where: "chan-1/msg-1",
    names: NAMES,
    thread: {
      tell: async (text: string) => {
        told.push({ text, ran });
        return "m-1";
      },
    },
  } as unknown as Place;
  const modes = new PermissionModes(place, {
    client: () => session.client,
    closedFlag: () => session.closed,
    ensureConnected: async () => {
      session.steps.push("connect");
      return session.client as AgentSession;
    },
    lockSetup: async () => {
      session.steps.push("lock");
      return () => {
        session.steps.push("unlock");
      };
    },
    beforeStart: () => session.early,
    keptMark: () => session.kept,
    knownSettings: (named) => {
      ran = named;
      return {} as ThreadSettings;
    },
    lastRan: () => session.ran,
    dropSettled: () => session.drop(),
    unmarkPlan: () => {
      session.unmarked += 1;
    },
    planOpen: () => session.planOpen,
  });
  /** The session's client is one that runs in `mode`. */
  const running = (mode: PermissionMode) => {
    session.client = clientOf().client;
    modes.connected(mode);
  };
  return { modes, store, writes, session, told, running };
}

/** A start's plan run through its steps, as the session runs them (`applyChoice`). */
async function startPlan(modes: PermissionModes, client: AgentSession, owners: boolean) {
  const asked = modes.startPlan(client, owners);
  assert.ok(asked !== null, "the agent has a plan mode");
  try {
    const left = asked.planned(await asked.set);
    if (left !== null) await left;
  } catch (error) {
    asked.undo();
    throw error;
  }
}

/** The fields a test reads, or sets where no call of the part alone leads to the state. */
const inside = (modes: PermissionModes) =>
  modes as unknown as {
    afterPlan: { readonly choice: true | null } | undefined;
    planApproving: boolean;
    readonly bypassToPend: boolean;
    modeAfterPlan(): string;
    pendBypass(owners?: boolean): () => void;
  };

/** The line `key` as the thread reads it. */
const line = (text: texts.Named) => texts.named(text, NAMES);

test("a session starts in the mode the agent starts in by default", () => {
  const { modes } = modesOf();
  assert.equal(modes.mode, DEFAULT_MODE);
  assert.equal(modes.nativeMode, DEFAULT_MODE);
});

test("a connect sets a mode only where the thread's switch asks for one", async () => {
  // [the stored switch, the mode the agent reports, the mode set, the mode left in]
  const cases = [
    [null, DEFAULT_MODE, null, DEFAULT_MODE],
    [null, BYPASS_MODE, null, BYPASS_MODE],
    [null, null, null, DEFAULT_MODE],
    [false, DEFAULT_MODE, null, DEFAULT_MODE],
    [false, AUTO_MODE, null, AUTO_MODE],
    [true, DEFAULT_MODE, BYPASS_MODE, BYPASS_MODE],
    [true, BYPASS_MODE, BYPASS_MODE, BYPASS_MODE],
    // An explicit off outlives the folder's own bypass, also where the agent names no mode.
    [false, BYPASS_MODE, DEFAULT_MODE, DEFAULT_MODE],
    [false, null, DEFAULT_MODE, DEFAULT_MODE],
  ] as const;
  for (const [stored, reported, set, left] of cases) {
    const { modes } = modesOf({ stored });
    const made = clientOf();
    const offered = modes.offered(made.client, reported);
    // Where nothing is set there is no call: the connect goes on in the same stretch.
    assert.equal(offered.set === null, set === null, `${stored} ${reported}: at once`);
    await offered.set;
    assert.equal(offered.wanted, left, `${stored} ${reported}: left in`);
    assert.deepEqual(made.set, set === null ? [] : [set], `${stored} ${reported}: set`);
    assert.equal(modes.nativeMode, reported ?? DEFAULT_MODE, `${stored} ${reported}: native`);
    assert.equal(modes.mode, DEFAULT_MODE, "the mode is taken once the client is the session's");
  }
});

test("a connect hands back the mode asked beside the answer of the call", async () => {
  const { modes } = modesOf({ stored: true });
  const offered = modes.offered(clientOf(() => AUTO_MODE).client, DEFAULT_MODE);
  assert.deepEqual([offered.wanted, await offered.set], [BYPASS_MODE, AUTO_MODE]);
});

test("a connect for a thread with bypass on fails with an agent that has no bypass", () => {
  const { modes } = modesOf({ agent: new PlainAgent(), stored: true });
  assert.throws(() => modes.offered(clientOf().client, null), BypassUnavailable);
});

test("the client's mode says whether it runs in bypass", () => {
  const { modes } = modesOf();
  modes.connected(BYPASS_MODE);
  assert.deepEqual([modes.mode, modes.clientRunsBypass], [BYPASS_MODE, true]);
  modes.connected(DEFAULT_MODE);
  assert.deepEqual([modes.mode, modes.clientRunsBypass], [DEFAULT_MODE, false]);
});

test("a report of plan makes the bypass in force wait for the approval, the switch stored off", () => {
  const { modes, store, running } = modesOf({ stored: true });
  running(BYPASS_MODE);
  modes.reported(PLAN_MODE);
  assert.deepEqual([modes.mode, modes.planning, modes.bypassAfterPlan], [PLAN_MODE, true, true]);
  assert.deepEqual(inside(modes).afterPlan, { choice: true });
  assert.equal(store.bypass, false);
});

test("a folder's own bypass waits for the approval as never chosen", () => {
  const { modes, store } = modesOf();
  void modes.offered(clientOf().client, BYPASS_MODE);
  modes.connected(BYPASS_MODE);
  modes.reported(PLAN_MODE);
  assert.deepEqual(inside(modes).afterPlan, { choice: null });
  assert.equal(store.bypass, false);
});

test("a report of plan makes nothing wait where no bypass of the switch's ran", () => {
  for (const [stored, ran] of [
    [false, BYPASS_MODE],
    [true, DEFAULT_MODE],
  ] as const) {
    const { modes, writes, running } = modesOf({ stored });
    running(ran);
    modes.reported(PLAN_MODE);
    assert.equal(modes.bypassAfterPlan, false, `${stored} ${ran}`);
    assert.deepEqual(writes, [], `${stored} ${ran}: the switch is left`);
  }
});

test("a second report of plan keeps the wait and the owner's choice", () => {
  const { modes, writes, running } = modesOf({ stored: true });
  running(BYPASS_MODE);
  modes.reported(PLAN_MODE);
  modes.reported(PLAN_MODE);
  assert.deepEqual(inside(modes).afterPlan, { choice: true });
  assert.deepEqual(writes, [false]);
});

test("a report of another mode drops the wait and stores no switch", () => {
  const { modes, writes, running } = modesOf({ stored: true });
  running(BYPASS_MODE);
  modes.reported(PLAN_MODE);
  inside(modes).planApproving = true;
  modes.reported(BYPASS_MODE);
  assert.deepEqual(
    [modes.mode, modes.bypassAfterPlan, inside(modes).planApproving],
    [BYPASS_MODE, false, false],
  );
  assert.deepEqual(writes, [false], "the switch stays off, whatever the mode reported");
});

test("the end of a turn closes the window after an approval and nothing else", () => {
  const { modes, running } = modesOf({ stored: true });
  running(BYPASS_MODE);
  modes.reported(PLAN_MODE);
  inside(modes).planApproving = true;
  modes.turnEnded();
  assert.deepEqual(
    [inside(modes).planApproving, modes.mode, modes.bypassAfterPlan],
    [false, PLAN_MODE, true],
  );
});

test("a bypass put to wait is stored off, and undone as it was", () => {
  // [the stored switch, the folder's mode, the owner's word, what waits]
  const cases = [
    [true, DEFAULT_MODE, false, true],
    [null, BYPASS_MODE, false, null],
    [null, DEFAULT_MODE, true, true],
    [false, DEFAULT_MODE, true, true],
  ] as const;
  for (const [stored, native, owners, choice] of cases) {
    const { modes, store } = modesOf({ stored });
    void modes.offered(clientOf().client, native);
    const undo = inside(modes).pendBypass(owners);
    assert.deepEqual(inside(modes).afterPlan, { choice }, `${stored} ${owners}`);
    assert.equal(store.bypass, false, `${stored} ${owners}: off while it waits`);
    undo();
    assert.equal(modes.bypassAfterPlan, false, `${stored} ${owners}: nothing waits`);
    assert.equal(store.bypass, stored, `${stored} ${owners}: the switch as it was`);
  }
});

test("a plan that ends with its client leaves the next one's mode before its line, said once", async () => {
  const { modes, told, running } = modesOf();
  running(PLAN_MODE);
  inside(modes).planApproving = true;
  modes.takePlanLoss();
  assert.deepEqual(
    [modes.mode, inside(modes).planApproving, told.length],
    [DEFAULT_MODE, false, 0],
  );
  assert.deepEqual(
    await Promise.all([modes.announcePlanLost(), modes.announcePlanLost()]),
    [true, false],
    "the line is taken before it is posted",
  );
  assert.deepEqual(told, [{ text: line(texts.PLAN_LOST), ran: "plain-large" }]);
});

test("the next client's mode is the one a connect would leave it in", () => {
  // [the stored switch, the folder's mode, the mode left]
  const cases = [
    [true, DEFAULT_MODE, BYPASS_MODE],
    [false, BYPASS_MODE, DEFAULT_MODE],
    [false, AUTO_MODE, AUTO_MODE],
    [null, BYPASS_MODE, BYPASS_MODE],
    [null, AUTO_MODE, AUTO_MODE],
  ] as const;
  for (const [stored, native, left] of cases) {
    const { modes, running } = modesOf({ stored });
    void modes.offered(clientOf().client, native);
    running(PLAN_MODE);
    modes.takePlanLoss();
    assert.equal(modes.mode, left, `${stored} ${native}`);
  }
});

test("a switch left on with an agent that has no bypass leaves the next client as it starts", () => {
  const agent = new ModeAgent({ plan: true });
  Object.assign(agent, {
    capabilities: {
      ...agent.capabilities,
      permissionModes: { ...agent.capabilities.permissionModes, bypass: null },
    },
  });
  const { modes, running } = modesOf({ agent, stored: true });
  running(PLAN_MODE);
  modes.takePlanLoss();
  assert.equal(modes.mode, DEFAULT_MODE);
});

test("the line on a lost plan says what became of bypass", async () => {
  const waiting = modesOf({ stored: true });
  waiting.running(BYPASS_MODE);
  waiting.modes.reported(PLAN_MODE);
  waiting.modes.takePlanLoss();
  assert.equal(waiting.modes.bypassAfterPlan, false);
  await waiting.modes.announcePlanLost();
  assert.equal(waiting.told[0]?.text, line(texts.PLAN_LOST_BYPASS_OFF));

  const inForce = modesOf({ stored: true });
  inForce.running(PLAN_MODE);
  inForce.modes.takePlanLoss();
  inForce.session.client = null;
  await inForce.modes.announcePlanLost();
  assert.equal(inForce.told[0]?.text, line(texts.PLAN_LOST_BYPASS));
});

test("where the folder starts in plan only the waiting bypass goes, and says so", async () => {
  const made = modesOf({ stored: true });
  void made.modes.offered(clientOf().client, PLAN_MODE);
  made.running(PLAN_MODE);
  inside(made.modes).pendBypass();
  made.modes.takePlanLoss();
  assert.deepEqual([made.modes.mode, made.modes.bypassAfterPlan], [PLAN_MODE, false]);
  assert.equal(await made.modes.announcePlanLost(), true);
  assert.equal(made.told[0]?.text, line(texts.PLAN_STAYS_BYPASS_OFF));

  made.modes.takePlanLoss();
  assert.equal(await made.modes.announcePlanLost(), false, "nothing waited: nothing went");
});

test("a line owed where plan stayed is dropped once plan is left or bypass waits again", async () => {
  const owed = () => {
    const made = modesOf({ stored: true });
    void made.modes.offered(clientOf().client, PLAN_MODE);
    made.running(PLAN_MODE);
    inside(made.modes).pendBypass();
    made.modes.takePlanLoss();
    return made;
  };
  const left = owed();
  left.modes.connected(DEFAULT_MODE);
  assert.equal(await left.modes.announcePlanLost(), false);

  const again = owed();
  inside(again.modes).pendBypass();
  assert.equal(await again.modes.announcePlanLost(), false);
  assert.deepEqual([...left.told, ...again.told], []);
});

test("a line owed is dropped when the session plans again by the time it is posted", async () => {
  const { modes, told, running } = modesOf();
  running(PLAN_MODE);
  modes.takePlanLoss();
  modes.connected(PLAN_MODE);
  assert.equal(await modes.announcePlanLost(), false);
  assert.deepEqual(told, []);
});

test("no line where the thread is to be told nothing, or its restart mark brings plan back", async () => {
  const silent = modesOf();
  silent.running(PLAN_MODE);
  silent.modes.takePlanLoss(false);
  assert.equal(silent.modes.mode, DEFAULT_MODE);
  assert.equal(await silent.modes.announcePlanLost(), false);

  const marked = modesOf({ stored: true });
  marked.running(BYPASS_MODE);
  marked.modes.reported(PLAN_MODE);
  marked.session.kept = { plan: { bypass: "owner" } } as RestartMark;
  marked.modes.takePlanLoss();
  assert.equal(marked.modes.bypassAfterPlan, false);
  assert.equal(await marked.modes.announcePlanLost(), false);

  const unplanned = modesOf();
  unplanned.running(PLAN_MODE);
  unplanned.session.kept = { plan: null } as RestartMark;
  unplanned.modes.takePlanLoss();
  assert.equal(await unplanned.modes.announcePlanLost(), true, "a mark with no plan brings none");
});

test("a bypass put back after its plan was lost is told as bypass in force", async () => {
  const { modes, told, running, session } = modesOf({ stored: true });
  running(BYPASS_MODE);
  const undo = inside(modes).pendBypass();
  modes.reported(PLAN_MODE);
  modes.takePlanLoss();
  undo();
  session.client = null;
  await modes.announcePlanLost();
  assert.deepEqual(
    told.map((said) => said.text),
    [line(texts.PLAN_LOST_BYPASS)],
  );
});

test("a bypass put back where plan stayed leaves nothing to tell", async () => {
  const { modes, told, running } = modesOf({ stored: true });
  void modes.offered(clientOf().client, PLAN_MODE);
  running(PLAN_MODE);
  const undo = inside(modes).pendBypass();
  modes.takePlanLoss();
  undo();
  // Nothing is owed even once plan is left.
  modes.connected(DEFAULT_MODE);
  assert.equal(await modes.announcePlanLost(), false);
  assert.deepEqual(told, []);
});

test("at a stop a live session in plan is told now, once", async () => {
  const { modes, told, running } = modesOf();
  running(PLAN_MODE);
  assert.equal(await modes.tellPlanLoss(), true);
  assert.equal(modes.mode, DEFAULT_MODE);
  assert.equal(await modes.tellPlanLoss(), false);
  assert.deepEqual(
    told.map((said) => said.text),
    [line(texts.PLAN_LOST)],
  );
});

test("a restart mark keeps plan with whose bypass waits", () => {
  const { modes, running } = modesOf({ stored: true });
  running(DEFAULT_MODE);
  assert.equal(modes.planMark, null);
  modes.connected(PLAN_MODE);
  assert.deepEqual(modes.planMark, { bypass: null });
  inside(modes).pendBypass();
  assert.deepEqual(modes.planMark, { bypass: "owner" });
  inside(modes).afterPlan = { choice: null };
  assert.deepEqual(modes.planMark, { bypass: "folder" });
});

test("a plan leads to bypass only where bypass waited for it, and never to plan", () => {
  const { modes, running } = modesOf({ stored: true });
  running(PLAN_MODE);
  assert.equal(inside(modes).modeAfterPlan(), DEFAULT_MODE, "the switch alone gives none in plan");
  inside(modes).pendBypass();
  assert.equal(inside(modes).modeAfterPlan(), BYPASS_MODE);
  modes.reported(DEFAULT_MODE);
  inside(modes).afterPlan = undefined;
  assert.equal(inside(modes).modeAfterPlan(), DEFAULT_MODE);

  const folder = modesOf();
  void folder.modes.offered(clientOf().client, PLAN_MODE);
  folder.running(PLAN_MODE);
  assert.equal(inside(folder.modes).modeAfterPlan(), DEFAULT_MODE);
});

test("the switch reads what follows the plan while it plans, and the thread's own outside it", () => {
  const { modes, store, running } = modesOf({ stored: true });
  running(DEFAULT_MODE);
  assert.equal(modes.bypassSwitch, true);
  modes.connected(PLAN_MODE);
  assert.equal(modes.bypassSwitch, false);
  inside(modes).pendBypass();
  assert.equal(modes.bypassSwitch, true);
  inside(modes).afterPlan = undefined;
  modes.connected(DEFAULT_MODE);
  assert.equal(store.bypass, false);
  assert.equal(modes.bypassSwitch, false);
});

test("bypass waits for a plan where the client runs in it and the switch gives it", () => {
  const { modes, store, running } = modesOf({ stored: true });
  running(BYPASS_MODE);
  assert.equal(inside(modes).bypassToPend, true);
  running(DEFAULT_MODE);
  assert.equal(inside(modes).bypassToPend, false, "the client runs without it");
  running(BYPASS_MODE);
  store.bypass = false;
  assert.equal(inside(modes).bypassToPend, false, "a late report's bypass, the switch off");
});

test("a client plans for the session only while it is the session's and in plan", () => {
  const { modes, session, running } = modesOf();
  running(PLAN_MODE);
  const client = session.client as AgentSession;
  assert.equal(modes.plansOn(client), true);
  assert.equal(modes.plansOn(clientOf().client), false);
  modes.connected(DEFAULT_MODE);
  assert.equal(modes.plansOn(client), false);
});

test("/status shows the client's mode, and with none the bypass the next one would run", () => {
  const { modes, session, running } = modesOf({ stored: true });
  assert.equal(modes.shownMode, BYPASS_MODE);
  assert.equal(modes.bypassInForce, true);
  running(DEFAULT_MODE);
  assert.equal(modes.shownMode, DEFAULT_MODE);
  assert.equal(modes.bypassInForce, false);
  // A plan the folder starts in stays with no client.
  modes.connected(PLAN_MODE);
  session.client = null;
  assert.equal(modes.shownMode, PLAN_MODE);

  const off = modesOf();
  assert.equal(off.modes.shownMode, DEFAULT_MODE);
});

/** A client whose mode calls wait for the test, which answers or fails the oldest; `asked` runs as one is made. */
function heldClient(asked?: () => void) {
  const set: PermissionMode[] = [];
  const held: {
    resolve(mode: PermissionMode | undefined): void;
    reject(error: Error): void;
  }[] = [];
  const client = {
    setPermissionMode: (mode: PermissionMode) => {
      set.push(mode);
      asked?.();
      return new Promise<PermissionMode | undefined>((resolve, reject) => {
        held.push({ resolve, reject });
      });
    },
  } as unknown as AgentSession;
  return {
    client,
    set,
    answer: (mode?: PermissionMode) => held.shift()?.resolve(mode),
    fail: () => held.shift()?.reject(new Error("refused")),
  };
}

/**
 * The modes of a thread whose client runs in `mode`, of an agent that started in `native`, its mode
 * calls held. `at` is the stored switch and whether bypass waited as each call was made.
 */
function holding(mode: PermissionMode, stored: boolean | null = null, native = DEFAULT_MODE) {
  const made = modesOf({ stored });
  void made.modes.offered(clientOf().client, native);
  const at: [boolean | null, boolean][] = [];
  const agent = heldClient(() => at.push([made.store.bypass, made.modes.bypassAfterPlan]));
  made.session.client = agent.client;
  made.modes.connected(mode);
  /** The stored switch and whether bypass waits, now. */
  const state = () => [made.store.bypass, made.modes.bypassAfterPlan] as const;
  return { ...made, agent, at, state };
}

test("/plan from bypass stores the switch off before the agent is asked, and puts it back where plan does not take", async () => {
  for (const outcome of ["fails", "is not plan", "meets a close", "fails at a close"] as const) {
    const made = holding(BYPASS_MODE, true);
    const word = made.modes.switchPlan(true);
    await settledTurn();
    assert.deepEqual([made.agent.set, made.at], [[PLAN_MODE], [[false, true]]], outcome);
    if (outcome === "fails") {
      made.agent.fail();
      await assert.rejects(word, /refused/);
    } else if (outcome === "is not plan") {
      made.agent.answer(AUTO_MODE);
      assert.equal(await word, true);
      assert.equal(made.modes.mode, AUTO_MODE);
    } else {
      made.session.closed = true;
      if (outcome === "fails at a close") made.agent.fail();
      else made.agent.answer(PLAN_MODE);
      await assert.rejects(word, SessionClosed);
    }
    assert.deepEqual(made.state(), [true, false], outcome);
    assert.equal(made.session.unmarked, 0, "plan on leaves the restart mark");
  }
});

test("/plan that takes keeps the bypass waiting, and one with no bypass in force stores nothing", async () => {
  const waiting = holding(BYPASS_MODE, true);
  const word = waiting.modes.switchPlan(true);
  await settledTurn();
  waiting.agent.answer();
  assert.equal(await word, true);
  assert.deepEqual([waiting.modes.mode, ...waiting.state()], [PLAN_MODE, false, true]);

  const plain = holding(DEFAULT_MODE, true);
  const second = plain.modes.switchPlan(true);
  await settledTurn();
  plain.agent.answer();
  await second;
  assert.deepEqual([plain.modes.mode, plain.writes], [PLAN_MODE, []]);
});

test("/plan off gives the switch its choice back before the agent is asked for bypass", async () => {
  const made = holding(BYPASS_MODE, true);
  inside(made.modes).pendBypass();
  made.modes.connected(PLAN_MODE);
  const word = made.modes.switchPlan(false);
  await settledTurn();
  assert.deepEqual([made.agent.set, made.at], [[BYPASS_MODE], [[true, false]]]);
  made.agent.answer();
  assert.equal(await word, true);
  assert.deepEqual(
    [made.modes.mode, made.session.unmarked, ...made.state()],
    [BYPASS_MODE, 1, true, false],
  );
});

test("/plan off that fails puts the wait back only while the session still plans on that client", async () => {
  // [what happened to the client meanwhile, the stored switch and the wait left]
  const cases = [
    ["nothing", [false, true]],
    ["a new one that plans", [true, false]],
    ["a new one that does not plan", [true, false]],
  ] as const;
  for (const [meanwhile, left] of cases) {
    const made = holding(BYPASS_MODE, true);
    inside(made.modes).pendBypass();
    made.modes.connected(PLAN_MODE);
    const word = made.modes.switchPlan(false);
    await settledTurn();
    if (meanwhile !== "nothing") {
      made.session.client = clientOf().client;
      made.modes.connected(meanwhile === "a new one that plans" ? PLAN_MODE : BYPASS_MODE);
    }
    made.agent.fail();
    await assert.rejects(word, /refused/);
    assert.deepEqual(made.state(), left, meanwhile);
    assert.equal(made.session.unmarked, 0, meanwhile);
  }
});

test("/plan off that meets a close leaves the switch as the word stored it", async () => {
  const made = holding(BYPASS_MODE, true);
  inside(made.modes).pendBypass();
  made.modes.connected(PLAN_MODE);
  const word = made.modes.switchPlan(false);
  await settledTurn();
  made.session.closed = true;
  made.agent.answer();
  await assert.rejects(word, SessionClosed);
  assert.deepEqual(made.state(), [true, false]);
  assert.deepEqual([made.modes.mode, made.session.unmarked], [PLAN_MODE, 0]);
});

test("/plan answered by a client dropped meanwhile waits for the drop and takes no mode from it", async () => {
  // [the word, the mode the drop leaves, the refusal]
  const cases = [
    [true, DEFAULT_MODE, PlanNotSet],
    [false, DEFAULT_MODE, null],
    [false, PLAN_MODE, SessionClosed],
  ] as const;
  for (const [on, after, refusal] of cases) {
    const made = holding(on ? BYPASS_MODE : PLAN_MODE, true);
    const dropped = new AsyncEvent();
    let released = false;
    made.session.drop = async () => {
      await dropped.wait();
      return () => {
        released = true;
      };
    };
    let over = false;
    const word = made.modes.switchPlan(on).finally(() => {
      over = true;
    });
    const outcome = refusal === null ? word : assert.rejects(word, refusal);
    await settledTurn();
    made.session.client = null;
    made.agent.answer(AUTO_MODE);
    await settledTurn();
    assert.equal(over, false, "the drop may still be waiting for its reader");
    if (on) assert.deepEqual(made.state(), [false, true], "the drop sees bypass still waiting");
    // What the drop does before it lets the lock go.
    made.modes.connected(after);
    dropped.set();
    await outcome;
    assert.equal(released, true, "the lock is let go");
    assert.equal(made.modes.mode, after, `${on} ${after}: the answer is not taken`);
    assert.equal(made.session.unmarked, refusal === null ? 1 : 0, `${on} ${after}`);
  }
});

test("a bypass that waited is put back in the stretch that lets the connect lock go", async () => {
  const made = holding(BYPASS_MODE, true);
  const seen: (readonly [boolean | null, boolean])[] = [];
  made.session.drop = async () => () => queueMicrotask(() => seen.push(made.state()));
  const word = made.modes.switchPlan(true);
  await settledTurn();
  made.session.client = null;
  made.agent.answer(PLAN_MODE);
  await assert.rejects(word, PlanNotSet);
  assert.deepEqual(seen, [[true, false]]);
  assert.equal(made.modes.mode, BYPASS_MODE, "a drop that left the mode: the answer is not taken");
});

test("a word takes the setup lock, connects, and lets the lock go however it ends", async () => {
  for (const word of ["switchPlan", "switchBypass"] as const) {
    for (const outcome of ["switched", "fails", "is refused"] as const) {
      const made = holding(DEFAULT_MODE);
      inside(made.modes).planApproving = outcome === "is refused";
      const said = made.modes[word](true);
      const over =
        outcome === "switched"
          ? said
          : assert.rejects(said, outcome === "fails" ? /refused/ : PlanJustApproved);
      await settledTurn();
      if (outcome === "switched") made.agent.answer();
      else made.agent.fail();
      await over;
      const { steps } = made.session;
      const locked = steps.filter((step) => step !== "connect");
      assert.deepEqual(
        [steps[1], steps.at(-1), locked],
        ["connect", "unlock", ["lock", "unlock"]],
        `${word} ${outcome}`,
      );
    }
  }
});

test("before the thread's start a word changes nothing and connects nothing", async () => {
  const made = holding(BYPASS_MODE, true);
  made.session.early = true;
  assert.equal(await made.modes.switchPlan(true), false);
  assert.equal(await made.modes.switchBypass(false), false);
  assert.deepEqual(made.session.steps, ["lock", "unlock", "lock", "unlock"]);
  assert.deepEqual([made.agent.set, made.writes], [[], []]);
});

test("a word of a mode the agent does not have takes no lock", async () => {
  const made = modesOf({ agent: new PlainAgent() });
  await assert.rejects(made.modes.switchPlan(true), PlanUnavailable);
  await assert.rejects(made.modes.switchBypass(false), BypassUnavailable);
  assert.deepEqual(made.session.steps, []);
});

test("a word right after an approval is refused, before a plan's card is looked at", async () => {
  const made = holding(PLAN_MODE, false);
  made.modes.planAnswer({ allow: true });
  made.session.planOpen = true;
  await assert.rejects(made.modes.switchPlan(true), PlanJustApproved);
  await assert.rejects(made.modes.switchPlan(false), PlanJustApproved);
  await assert.rejects(made.modes.switchBypass(true), PlanJustApproved);
  await assert.rejects(made.modes.switchBypass(false), PlanJustApproved);
  assert.deepEqual([made.agent.set, made.session.unmarked], [[], 0]);
});

test("bypass is refused on while a plan's card is open, and off is taken", async () => {
  const made = holding(PLAN_MODE);
  made.session.planOpen = true;
  await assert.rejects(made.modes.switchBypass(true), BypassWaitsForPlan);
  assert.deepEqual([made.writes, made.session.unmarked], [[], 0]);
  assert.equal(await made.modes.switchBypass(false), true);
  assert.deepEqual(made.writes, [false]);

  // `/plan off` while the card waited: it is open still.
  const left = modesOf();
  left.running(DEFAULT_MODE);
  left.session.planOpen = true;
  await assert.rejects(left.modes.switchBypass(true), BypassWaitsForPlan);
  assert.deepEqual(left.writes, []);
});

test("/bypass-permissions while the session plans sends nothing: it says what follows the approval", async () => {
  // A folder's own bypass that waits takes the owner's word.
  const made = holding(BYPASS_MODE, null, BYPASS_MODE);
  inside(made.modes).pendBypass();
  made.modes.connected(PLAN_MODE);
  // A client that would answer, so that a mode sent shows at once.
  const answering = clientOf();
  made.session.client = answering.client;
  assert.equal(await made.modes.switchBypass(true), true);
  assert.deepEqual([inside(made.modes).afterPlan, made.store.bypass], [{ choice: true }, false]);
  assert.equal(await made.modes.switchBypass(false), true);
  assert.deepEqual(made.state(), [false, false]);
  assert.deepEqual([answering.set, made.session.unmarked], [[], 2]);
});

test("/bypass-permissions sets the mode and then stores the switch, and nothing for a closed session", async () => {
  const made = holding(DEFAULT_MODE);
  const word = made.modes.switchBypass(true);
  await settledTurn();
  assert.deepEqual([made.agent.set, made.writes], [[BYPASS_MODE], []]);
  made.agent.answer();
  assert.equal(await word, true);
  assert.deepEqual(
    [made.modes.mode, made.modes.clientRunsBypass, made.store.bypass, made.session.unmarked],
    [BYPASS_MODE, true, true, 1],
  );

  const closed = holding(DEFAULT_MODE);
  const late = closed.modes.setBypass(true);
  await settledTurn();
  closed.session.closed = true;
  closed.agent.answer();
  await assert.rejects(late, SessionClosed);
  assert.deepEqual(closed.writes, []);

  const failed = holding(DEFAULT_MODE);
  const refused = failed.modes.switchBypass(true);
  await settledTurn();
  failed.agent.fail();
  await assert.rejects(refused, /refused/);
  assert.deepEqual([failed.writes, failed.session.unmarked], [[], 0]);
});

test("a start's plan with bypass after it stores the switch off before plan is asked", async () => {
  const made = holding(DEFAULT_MODE);
  const starting = startPlan(made.modes, made.agent.client, true);
  assert.deepEqual([made.agent.set, made.at], [[PLAN_MODE], [[false, true]]]);
  made.agent.answer();
  await starting;
  assert.deepEqual([made.modes.mode, inside(made.modes).afterPlan], [PLAN_MODE, { choice: true }]);
  assert.deepEqual(made.told, []);
});

test("a start's plan in a folder in bypass makes that bypass wait, and puts it back where plan does not take", async () => {
  for (const outcome of [
    "fails",
    "is not plan",
    "is answered after the client is gone",
    "meets a close",
  ] as const) {
    const made = holding(BYPASS_MODE, null, BYPASS_MODE);
    const starting = startPlan(made.modes, made.agent.client, false);
    assert.deepEqual(made.at, [[false, true]], outcome);
    if (outcome === "fails") {
      made.agent.fail();
      await assert.rejects(starting, /refused/);
    } else if (outcome === "is not plan") {
      made.agent.answer(BYPASS_MODE);
      await starting;
    } else {
      if (outcome === "meets a close") made.session.closed = true;
      else made.session.client = null;
      made.agent.answer(PLAN_MODE);
      await assert.rejects(starting, SessionClosed);
      assert.equal(made.modes.mode, BYPASS_MODE, `${outcome}: the answer is not taken`);
    }
    assert.deepEqual(made.state(), [null, false], outcome);
    assert.deepEqual(made.told, [], outcome);
  }
});

test("a channel's plan not set at the start fails closed: the switch off, out of bypass, then told", async () => {
  const made = holding(BYPASS_MODE, null, BYPASS_MODE);
  const starting = startPlan(made.modes, made.agent.client, true);
  made.agent.answer(BYPASS_MODE);
  await settledTurn();
  assert.deepEqual(
    [made.agent.set, made.state(), made.told],
    [[PLAN_MODE, DEFAULT_MODE], [false, false], []],
  );
  made.agent.answer();
  await starting;
  assert.deepEqual(
    [made.modes.mode, made.modes.clientRunsBypass, made.store.bypass],
    [DEFAULT_MODE, false, false],
  );
  assert.deepEqual(
    made.told.map((said) => said.text),
    [line(texts.PLAN_START_NOT_SET)],
  );

  const outside = holding(DEFAULT_MODE);
  const second = startPlan(outside.modes, outside.agent.client, true);
  outside.agent.answer(DEFAULT_MODE);
  await second;
  assert.deepEqual([outside.agent.set, outside.store.bypass], [[PLAN_MODE], false]);
  assert.equal(outside.told.length, 1);
});

test("a start whose client stays in bypass fails, and takes no mode from a client that is gone", async () => {
  const stays = holding(BYPASS_MODE, null, BYPASS_MODE);
  const starting = startPlan(stays.modes, stays.agent.client, true);
  stays.agent.answer(BYPASS_MODE);
  await settledTurn();
  stays.agent.answer(BYPASS_MODE);
  await assert.rejects(starting, PlanNotSet);
  assert.deepEqual(stays.told, []);

  const gone = holding(BYPASS_MODE, null, BYPASS_MODE);
  const second = startPlan(gone.modes, gone.agent.client, true);
  gone.agent.answer(BYPASS_MODE);
  await settledTurn();
  gone.session.client = null;
  gone.agent.answer(DEFAULT_MODE);
  await assert.rejects(second, SessionClosed);
  assert.deepEqual([gone.modes.mode, gone.told], [BYPASS_MODE, []]);
});

test("an approved plan's answer names bypass where it waited, with everything written before it returns", () => {
  const made = holding(BYPASS_MODE, true);
  made.modes.reported(PLAN_MODE);
  assert.deepEqual(made.modes.planAnswer({ allow: true }), { allow: true, mode: BYPASS_MODE });
  assert.deepEqual([...made.state(), inside(made.modes).planApproving], [true, false, true]);
});

test("an answer that approves nothing changes nothing", () => {
  const made = holding(BYPASS_MODE, true);
  made.modes.reported(PLAN_MODE);
  const denied = { allow: false, message: "no" } as const;
  assert.equal(made.modes.planAnswer(denied), denied);
  assert.deepEqual([...made.state(), inside(made.modes).planApproving], [false, true, false]);

  const planless = modesOf({ agent: new ModeAgent() });
  const allowed = { allow: true } as const;
  assert.equal(planless.modes.planAnswer(allowed), allowed);
});

test("an approval never names a bypass the stored switch does not give", () => {
  // A late report left bypass in force, with the switch off and the plan already left.
  const made = holding(BYPASS_MODE, false);
  assert.deepEqual(made.modes.planAnswer({ allow: true }), { allow: true, mode: DEFAULT_MODE });
  assert.equal(inside(made.modes).planApproving, false, "no plan was open: no window");
});

test("an approval read while a mode call is under way goes by the mode that call sets", async () => {
  const entering = holding(DEFAULT_MODE);
  const on = entering.modes.switchPlan(true);
  await settledTurn();
  assert.deepEqual(entering.modes.planAnswer({ allow: true }), { allow: true, mode: DEFAULT_MODE });
  assert.equal(
    inside(entering.modes).planApproving,
    true,
    "the agent takes plan before the answer",
  );
  entering.agent.answer();
  await on;

  const leaving = holding(PLAN_MODE);
  const off = leaving.modes.switchPlan(false);
  await settledTurn();
  assert.deepEqual(leaving.modes.planAnswer({ allow: true }), { allow: true, mode: DEFAULT_MODE });
  assert.equal(
    inside(leaving.modes).planApproving,
    false,
    "the agent leaves plan before the answer",
  );
  leaving.agent.answer();
  await off;

  // The call is over, answered or failed: the mode shown decides again.
  for (const over of ["answered", "failed"] as const) {
    const made = holding(PLAN_MODE);
    const word = made.modes.setBypass(false);
    await settledTurn();
    if (over === "answered") {
      made.agent.answer(PLAN_MODE);
      await word;
    } else {
      made.agent.fail();
      await assert.rejects(word, /refused/);
    }
    made.modes.planAnswer({ allow: true });
    assert.equal(inside(made.modes).planApproving, true, over);
  }
});

test("off lands on the default mode where the agent refuses to return to auto", async () => {
  const made = holding(AUTO_MODE, true, AUTO_MODE);
  made.modes.connected(BYPASS_MODE);
  const off = made.modes.setBypass(false);
  await settledTurn();
  made.agent.fail();
  await settledTurn();
  // The second call is under way too: an approval goes by it.
  assert.deepEqual(made.modes.planAnswer({ allow: true }), { allow: true, mode: DEFAULT_MODE });
  made.agent.answer();
  await off;
  assert.deepEqual(
    [made.agent.set, made.modes.mode, made.store.bypass],
    [[AUTO_MODE, DEFAULT_MODE], DEFAULT_MODE, false],
  );
});

/** A session whose agent moved itself into plan. */
async function planSession(t: TestContext) {
  const agent = new ModeAgent({ plan: true });
  const world = await AskingWorld.make(t, { agent });
  const { session } = world.thread();
  await session.ensureConnected();
  agent.movesItself(PLAN_MODE);
  await until("in plan", () => session.planning);
  const process = agent.sessions[0];
  assert.ok(process);
  return { agent, world, session, process };
}

/** What `planning` reads right after the session lets go of its client, before anything that yields. */
function planAsClientDrops(session: ThreadSession): boolean[] {
  const seen: boolean[] = [];
  let client = (session as unknown as { client: AgentSession | null }).client;
  Object.defineProperty(session, "client", {
    configurable: true,
    get: () => client,
    set: (next: AgentSession | null) => {
      client = next;
      if (next === null) queueMicrotask(() => seen.push(session.planning));
    },
  });
  return seen;
}

/** What `planning` reads as the session settles the requests of a client that goes. */
function planAtSettle(session: ThreadSession): boolean[] {
  const seen: boolean[] = [];
  const { requests } = session as unknown as {
    requests: { settleRequests(messages: readonly (string | null)[]): Promise<void> };
  };
  const settle = requests.settleRequests.bind(requests);
  requests.settleRequests = (messages) => {
    seen.push(session.planning);
    return settle(messages);
  };
  return seen;
}

test("a plan is over as soon as the session lets go of a lost process", async (t) => {
  const { session, process } = await planSession(t);
  const dropped = planAsClientDrops(session);
  const settled = planAtSettle(session);
  process.kill();
  await until("the requests are settled", () => settled.length > 0);
  assert.deepEqual([dropped, settled], [[false], [false]]);
});

test("a plan is over before the process of a dropped client is closed", async (t) => {
  const { session, process } = await planSession(t);
  const gate = new AsyncEvent();
  t.after(() => gate.set());
  const close = process.close.bind(process);
  let asked = false;
  process.close = async (options) => {
    asked = true;
    await gate.wait();
    return close(options);
  };
  const inner = session as unknown as { dropClient(wait: boolean, tell: boolean): Promise<void> };
  const dropping = inner.dropClient(true, true);
  await until("the process is asked to close", () => asked);
  assert.equal(session.planning, false);
  gate.set();
  await dropping;
});

test("a close ends a plan after its reader stopped and before it settles the requests", async (t) => {
  const { agent, session } = await planSession(t);
  const reached = new AsyncEvent();
  const go = new AsyncEvent();
  t.after(() => go.set());
  const inner = session as unknown as {
    dispatch(event: { type: string }, signal?: AbortSignal): Promise<void>;
  };
  const dispatch = inner.dispatch.bind(session);
  // A report the reader has in hand as the close begins.
  inner.dispatch = async (event, signal) => {
    reached.set();
    await go.wait();
    return dispatch(event, signal);
  };
  agent.movesItself(PLAN_MODE);
  await reached.wait();
  const settled = planAtSettle(session);
  const closing = session.close();
  await settledTurn();
  go.set();
  await closing;
  assert.deepEqual([settled, session.planning], [[false], false]);
});

test("a connect that sets no mode takes its client in the stretch that read what it offers", async (t) => {
  const agent = new ModeAgent({ plan: true, models: true });
  const world = await AskingWorld.make(t, { agent });
  const { session } = world.thread();
  const inner = session as unknown as { client: AgentSession | null };
  const taken: boolean[] = [];
  (world.provider as { agentModels?: () => void }).agentModels = () => {
    queueMicrotask(() => taken.push(inner.client !== null));
  };
  await session.ensureConnected();
  assert.deepEqual(taken, [true]);
});

test("a connect that sets a mode takes its client as soon as the call answers, with the mode answered", async (t) => {
  // [the mode the call answers: one it names, or none, which leaves the one asked]
  for (const answered of [AUTO_MODE, undefined]) {
    const agent = new ModeAgent({ plan: true, auto: true });
    const world = await AskingWorld.make(t, { agent });
    const { ref, session } = world.thread();
    world.state.openThread(ref.channel, ref.thread);
    world.state.setBypass(ref.channel, ref.thread, true);
    let answer: ((mode: PermissionMode | undefined) => void) | null = null;
    const start = agent.start.bind(agent);
    agent.start = async (options, requests) => {
      const process = await start(options, requests);
      process.setPermissionMode = () =>
        new Promise((resolve) => {
          answer = resolve;
        });
      return process;
    };
    const inner = session as unknown as { client: AgentSession | null };
    const taken: boolean[] = [];
    const connecting = session.ensureConnected();
    await until("the mode is asked", () => answer !== null);
    assert.ok(answer);
    (answer as (mode: PermissionMode | undefined) => void)(answered);
    queueMicrotask(() => taken.push(inner.client !== null));
    await connecting;
    assert.deepEqual([taken, session.mode], [[true], answered ?? BYPASS_MODE]);
  }
});

test("a start that plans in a folder in bypass stores the switch off before it asks for plan", async (t) => {
  const agent = new ModeAgent({ plan: true });
  agent.native = BYPASS_MODE;
  const world = await AskingWorld.make(t, { agent });
  const { ref, session } = world.thread();
  const gate = new AsyncEvent();
  t.after(() => gate.set());
  agent.gates.setPermissionMode = gate;
  const starting = session.start(async () => ({
    model: "default",
    effort: "default",
    mode: "plan",
  }));
  await until("plan is asked", () => agent.recorded.at(-1)?.modes.at(-1) === PLAN_MODE);
  assert.equal(world.state.thread(ref.channel, ref.thread)?.bypass, false);
  gate.set();
  await starting;
});

test("/status of a thread with no process shows the mode its next one would run in", async (t) => {
  const agent = new ModeAgent({ plan: true });
  const world = await AskingWorld.make(t, { agent });
  const { ref, session } = world.thread();
  world.state.openThread(ref.channel, ref.thread);
  world.state.setBypass(ref.channel, ref.thread, true);
  agent.start = async () => {
    throw new Error("no process");
  };
  assert.match(await session.status(), new RegExp(BYPASS_MODE));
});

/** A thread of a real session, connected, whose mode calls wait at the returned gate. */
async function gatedSession(t: TestContext, native = DEFAULT_MODE) {
  const agent = new ModeAgent({ plan: true });
  agent.native = native;
  const world = await AskingWorld.make(t, { agent });
  const { ref, session } = world.thread();
  world.state.openThread(ref.channel, ref.thread);
  await session.submit("hello");
  await until("the turn is over", () => !session.busy);
  await session.ensureConnected();
  const gate = new AsyncEvent();
  t.after(() => gate.set());
  agent.gates.setPermissionMode = gate;
  const stored = () => world.state.thread(ref.channel, ref.thread)?.bypass ?? null;
  return { agent, world, ref, session, gate, stored };
}

test("a word waits until the word before it has set its mode", async (t) => {
  for (const [first, second] of [
    ["switchPlan", "switchBypass"],
    ["switchBypass", "switchPlan"],
  ] as const) {
    const { agent, session, gate } = await gatedSession(t);
    const one = session[first](true);
    await until("the call is out", () => agent.recorded[0]?.modes.length === 1);
    const two = session[second](true);
    await settledTurn();
    assert.equal(agent.recorded[0]?.modes.length, 1, `${second} waits for ${first}`);
    gate.set();
    await Promise.all([one, two]);
  }
});

test("an approval read while a word connects refuses the word", async (t) => {
  for (const word of ["switchPlan", "switchBypass"] as const) {
    const { agent, session, gate } = await gatedSession(t);
    gate.set();
    const inner = session as unknown as {
      connectLock: { acquire(): Promise<() => void> };
      modes: { connected(mode: string): void; planAnswer(decision: { allow: true }): unknown };
    };
    const release = await inner.connectLock.acquire();
    const asked = assert.rejects(session[word](true), PlanJustApproved);
    await settledTurn();
    inner.modes.connected(PLAN_MODE);
    inner.modes.planAnswer({ allow: true });
    release();
    await asked;
    assert.deepEqual(agent.recorded[0]?.modes, [], word);
  }
});

test("a /plan off that fails as the next process plans revives no wait", async (t) => {
  // A folder in bypass: its bypass waits while the session plans.
  const { agent, world, ref, session, gate, stored } = await gatedSession(t, BYPASS_MODE);
  gate.set();
  assert.equal(await session.switchPlan(true), true);
  await until("the turn is over", () => !session.busy);
  const held = new AsyncEvent();
  agent.gates.setPermissionMode = held;
  agent.modeFails.set(BYPASS_MODE, new Error("the process is gone"));
  const off = assert.rejects(session.switchPlan(false), /the process is gone/);
  await until("the call is out", () => agent.recorded[0]?.modes.at(-1) === BYPASS_MODE);
  // The folder's settings now start it in plan: the next process plans.
  agent.native = PLAN_MODE;
  agent.sessions[0]?.kill();
  await until("the process is gone", () => !session.planning);
  await session.ensureConnected();
  assert.equal(session.planning, true, "precondition: the next process plans");
  // Its plan waits for an approval as the call fails.
  agent.next(call("propose", { steps: "1" }, { permission: true }), say("done"));
  await session.submit("plan it");
  const request = await world.asked(ref, "permission");
  held.set();
  await off;
  assert.deepEqual([session.bypassAfterPlan, stored()], [false, null]);
  await world.answers(request.requestId, { type: "permission", allow: true });
  await until("the approval is answered", () => agent.recorded[1]?.moves.at(-1)?.by === "answer");
  assert.notEqual(agent.recorded[1]?.moves.at(-1)?.mode, BYPASS_MODE);
});

test("a /plan whose process is dropped puts the switch back before anyone else takes the connect lock", async (t) => {
  const { agent, session, gate, stored } = await gatedSession(t, BYPASS_MODE);
  const inner = session as unknown as {
    connectLock: { acquire(): Promise<() => void> };
    dropClient(wait: boolean, tell: boolean): Promise<void>;
  };
  const process = agent.sessions[0];
  assert.ok(process);
  const closing = new AsyncEvent();
  t.after(() => closing.set());
  const close = process.close.bind(process);
  let asked = false;
  process.close = async (options) => {
    asked = true;
    await closing.wait();
    return close(options);
  };
  const word = assert.rejects(session.switchPlan(true), PlanNotSet);
  await until("plan is asked", () => agent.recorded[0]?.modes.at(-1) === PLAN_MODE);
  const dropping = inner.dropClient(true, false);
  await until("the process is asked to close", () => asked);
  gate.set();
  await settledTurn();
  assert.equal(stored(), false, "precondition: the word waits for the drop");
  const next = inner.connectLock.acquire().then((release) => {
    const seen = stored();
    release();
    return seen;
  });
  closing.set();
  assert.equal(await next, null);
  await Promise.all([word, dropping]);
});

test("an agent with no plan mode is asked for no plan at a start", () => {
  const { modes, writes } = modesOf({ agent: new ModeAgent({ plan: false }) });
  const { client, set } = clientOf();
  assert.equal(modes.startPlan(client, true), null);
  assert.deepEqual([set, writes], [[], []]);
});

for (const [waited, planning, choice] of [
  ["owner", true, true],
  ["folder", true, null],
  [null, true, undefined],
  ["owner", false, undefined],
] as const) {
  const where = planning ? "in plan" : "out of plan";
  test(`a mark whose bypass waited for ${waited}, read back ${where}`, () => {
    const { modes, running, store, writes } = modesOf();
    running(planning ? PLAN_MODE : DEFAULT_MODE);
    assert.equal(modes.pendAgain({ bypass: waited }), choice !== undefined);
    assert.equal(modes.bypassAfterPlan, choice !== undefined);
    // The approval stores what waited: a folder's own bypass is no choice of the owner.
    modes.planAnswer({ allow: true });
    assert.equal(store.bypass, choice ?? null);
    assert.deepEqual(writes, choice === undefined ? [] : [false, choice]);
  });
}
