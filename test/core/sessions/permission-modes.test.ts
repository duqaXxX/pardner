/**
 * The permission modes alone (`PermissionModes`), over a session the test stands for: what
 * `reconcile` sends and when it ends a process, what the words, a thread's start and the answer to
 * a plan's request do, what the agent's own moves change, and what a plan that ends with its
 * process leaves and says. Then over a real session and the memory chat, for the orders that are
 * the session's to keep. Every order of events is in the Claude module's tests
 * (`test/agent/claude/permission-modes-orders.test.ts`), and the rest of what the words and the start
 * do is in the tests of the flows.
 */
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { AgentSession, PermissionMode } from "../../../src/agent/seam.ts";
import type { ThreadSettings } from "../../../src/chat/seam.ts";
import {
  BypassUnavailable,
  BypassWaitsForPlan,
  PlanNotSet,
  PlanUnavailable,
  SessionClosed,
} from "../../../src/core/sessions/errors.ts";
import { type ModeValues, PermissionModes } from "../../../src/core/sessions/permission-modes.ts";
import type { Place } from "../../../src/core/sessions/place.ts";
import type { ThreadSession } from "../../../src/core/sessions/session.ts";
import { Mutex } from "../../../src/core/sessions/tasks.ts";
import type { RestartMark } from "../../../src/core/state.ts";
import * as texts from "../../../src/core/texts.ts";
import { AsyncEvent } from "../../support/fake-clock.ts";
import { PlainAgent } from "../../support/plain-agent.ts";
import { settledTurn, until } from "../../support/settle.ts";
import { AskingWorld } from "../flows/asking-world.ts";
import { AUTO_MODE, BYPASS_MODE, DEFAULT_MODE, ModeAgent, PLAN_MODE } from "../flows/mode-agent.ts";

// What the lines on a lost plan name.
const NAMES = { agent: "Plain", chat: "Memory" } as unknown as texts.Names;

const line = (text: texts.Named) => texts.named(text, NAMES);
const LIMIT = { timeout: 15000 };

/** What a call answers: a mode, nothing (the one asked), or an error it throws. */
type Answers = (mode: PermissionMode) => PermissionMode | Error | undefined;

/** A client that records the modes set on it and answers `answers` in their place. */
function clientOf(answers?: Answers) {
  const set: PermissionMode[] = [];
  const client = {
    setPermissionMode: async (mode: PermissionMode) => {
      set.push(mode);
      const answer = answers?.(mode);
      if (answer instanceof Error) throw answer;
      return answer;
    },
  } as unknown as AgentSession;
  return { client, set };
}

/** The modes of one thread, over a session, a store and a thread the test stands for. */
function modesOf(
  options: {
    agent?: PlainAgent;
    stored?: boolean | null;
    mark?: RestartMark;
    /** A real setup lock, for a test of who goes first. */
    lock?: Mutex;
  } = {},
) {
  const agent = options.agent ?? new ModeAgent({ plan: true, auto: true });
  const store = { bypass: options.stored ?? null };
  const session = {
    client: null as AgentSession | null,
    closed: false,
    kept: options.mark ?? (null as RestartMark | null),
    planOpen: false,
    connectFails: null as Error | null,
    onConnect: () => {},
    /** No first prompt was sent and no start applied. */
    early: false,
    /** The setup lock taken and let go, and each connect, in order. */
    steps: [] as string[],
    /** Each switch the owner chose, as the marks and the kept start choice take it. */
    chosen: [] as ModeValues[],
    /** The clients that were ended. */
    ended: [] as AgentSession[],
    /** How many reconciles were asked for without being waited on. */
    settles: 0,
  };
  /** Each line told to the thread. */
  const told: string[] = [];
  const place = {
    deps: {
      agent,
      state: {
        thread: () => ({ bypass: store.bypass }),
        setBypass: (_channel: string, _thread: string, on: boolean | null) => {
          store.bypass = on;
        },
      },
    },
    channelId: "chan-1",
    threadId: "msg-1",
    where: "chan-1/msg-1",
    names: NAMES,
    thread: {
      tell: async (text: string) => {
        told.push(text);
        return "m-1";
      },
    },
  } as unknown as Place;
  const modes = new PermissionModes(place, {
    client: () => session.client,
    closedFlag: () => session.closed,
    // As the session does: a client being ended takes no more calls.
    endClient: (client) => {
      session.ended.push(client);
      session.client = null;
    },
    ensureConnected: async () => {
      session.steps.push("connect");
      session.onConnect();
      if (session.connectFails !== null) throw session.connectFails;
      return session.client as AgentSession;
    },
    lockSetup: async () => {
      session.steps.push("lock");
      const release = await options.lock?.acquire();
      return () => {
        session.steps.push("unlock");
        release?.();
      };
    },
    settle: () => {
      session.settles += 1;
    },
    beforeStart: () => session.early,
    keptMark: () => session.kept,
    chose: (values) => {
      session.chosen.push(values);
    },
    planOpen: () => session.planOpen,
    changed: () => {},
    knownSettings: () => ({}) as ThreadSettings,
    modelBeforePlan: () => null,
    lastRan: () => "plain-large",
  });
  /** The session's client is a new one that says it runs in `mode`. */
  const running = (mode: PermissionMode | null, answers?: Answers) => {
    const made = clientOf(answers);
    session.client = made.client;
    modes.connected(mode);
    return made;
  };
  return { modes, store, session, told, running };
}

test("a session starts in the mode the agent starts in by default", () => {
  const { modes } = modesOf();
  assert.equal(modes.mode, DEFAULT_MODE);
  assert.equal(modes.nativeMode, DEFAULT_MODE);
});

test("a connect sends nothing, and reconcile sends a mode only where a switch asks", async () => {
  // [the stored switch, the mode the agent reports, the modes sent, the mode left in]
  const cases = [
    [null, DEFAULT_MODE, [], DEFAULT_MODE],
    [null, BYPASS_MODE, [], BYPASS_MODE],
    [null, null, [], DEFAULT_MODE],
    [false, DEFAULT_MODE, [], DEFAULT_MODE],
    [false, AUTO_MODE, [], AUTO_MODE],
    [true, DEFAULT_MODE, [BYPASS_MODE], BYPASS_MODE],
    [true, BYPASS_MODE, [], BYPASS_MODE],
    // An explicit off outlives the folder's own bypass, also where the agent names no mode.
    [false, BYPASS_MODE, [DEFAULT_MODE], DEFAULT_MODE],
    [false, null, [DEFAULT_MODE], DEFAULT_MODE],
  ] as const;
  for (const [stored, reported, sent, left] of cases) {
    const { modes, running } = modesOf({ stored });
    const { set } = running(reported);
    assert.deepEqual(set, [], `${stored} ${reported}: at the connect`);
    assert.equal(await modes.reconcile(), null);
    assert.deepEqual(set, sent, `${stored} ${reported}: sent`);
    assert.equal(modes.mode, left, `${stored} ${reported}: left in`);
    assert.equal(modes.nativeMode, reported ?? DEFAULT_MODE, `${stored} ${reported}: native`);
  }
});

test("a stored bypass of an agent that has none sends nothing", async () => {
  const { modes, running } = modesOf({ agent: new PlainAgent(), stored: true });
  const { set } = running(null);
  await modes.reconcile();
  assert.deepEqual(set, []);
  assert.equal(modes.bypassInForce, false);
});

test("a process that does not leave bypass is ended, and the off stays", async () => {
  for (const answer of [BYPASS_MODE, new Error("refused")]) {
    const { modes, session, store, running } = modesOf({ stored: false });
    const { client, set } = running(BYPASS_MODE, () => answer);
    assert.notEqual(await modes.reconcile(), null);
    assert.deepEqual([set, session.ended, store.bypass], [[DEFAULT_MODE], [client], false]);
  }
});

test("a bypass the agent will not take is sent once, stays saved, and is tried again", async () => {
  const { modes, store, running } = modesOf({ stored: true });
  const { set } = running(DEFAULT_MODE, () => DEFAULT_MODE);
  await modes.reconcile();
  assert.deepEqual([set, store.bypass, modes.bypassInForce], [[BYPASS_MODE], true, false]);
  await modes.reconcile();
  assert.deepEqual(set, [BYPASS_MODE, BYPASS_MODE]);
});

test("off lands on the default mode where the agent refuses to return to auto", async () => {
  const { modes, store, running } = modesOf({ stored: false });
  const { set } = running(AUTO_MODE);
  // The folder's own mode is auto, the process in bypass.
  modes.moved(BYPASS_MODE);
  const refusing = clientOf((mode) => (mode === AUTO_MODE ? new Error("no auto") : undefined));
  const ran = running(AUTO_MODE, (mode) => (mode === AUTO_MODE ? new Error("no auto") : undefined));
  modes.moved(BYPASS_MODE);
  assert.equal(await modes.reconcile(), null);
  assert.deepEqual(
    [set, refusing.set, ran.set, modes.mode, store.bypass],
    [[], [], [AUTO_MODE, DEFAULT_MODE], DEFAULT_MODE, false],
  );
});

test("before the thread's start a word connects nothing, and only an off is kept", async () => {
  const { modes, session, store } = modesOf();
  session.early = true;
  for (const values of [{ plan: true }, { bypass: true }, { bypass: false }]) {
    assert.deepEqual(await modes.ask(values), { beforeStart: true });
  }
  assert.deepEqual(
    [session.steps, session.settles, session.chosen, store.bypass],
    [[], 1, [{ bypass: false }], false],
  );
});

test("a mode the agent does not have is refused before anything changes", async () => {
  const { modes, session, store } = modesOf({ agent: new PlainAgent() });
  await assert.rejects(modes.ask({ plan: true }), PlanUnavailable);
  await assert.rejects(modes.ask({ bypass: false }), BypassUnavailable);
  assert.deepEqual([session.steps, session.chosen, store.bypass], [[], [], null]);
});

test("bypass on is refused while a plan's card is open, and off is taken", async () => {
  const { modes, session, store, running } = modesOf();
  running(PLAN_MODE);
  session.planOpen = true;
  // The whole change is refused, what takes included.
  for (const values of [{ bypass: true }, { plan: true, bypass: true }]) {
    await assert.rejects(modes.ask(values), BypassWaitsForPlan);
  }
  assert.deepEqual([session.chosen, store.bypass], [[], null]);
  assert.deepEqual(await modes.ask({ bypass: false }), {});
  assert.equal(store.bypass, false);
});

test("bypass chosen while the session plans sends nothing: it says what follows", async () => {
  const { modes, store, running } = modesOf();
  const { set } = running(DEFAULT_MODE);
  await modes.ask({ plan: true });
  await modes.ask({ bypass: true });
  assert.deepEqual([set, store.bypass, modes.bypassAfterPlan], [[PLAN_MODE], false, true]);
  await modes.ask({ bypass: false });
  assert.deepEqual([set, store.bypass, modes.bypassAfterPlan], [[PLAN_MODE], false, false]);
});

test("a start's plan with bypass after it stores the switch off before plan is asked", async () => {
  const { modes, store, running } = modesOf();
  const choice = { mode: "plan", bypass: true } as const;
  const at = modes.startChoosing(choice);
  const stored: (boolean | null)[] = [];
  const { set } = running(DEFAULT_MODE, () => void stored.push(store.bypass));
  await modes.startModes(choice, at);
  assert.deepEqual([set, stored], [[PLAN_MODE], [false]]);
  assert.deepEqual([modes.mode, modes.bypassAfterPlan, store.bypass], [PLAN_MODE, true, false]);
});

test("a start's plan with bypass that does not take leaves bypass and says so", async () => {
  for (const native of [DEFAULT_MODE, BYPASS_MODE]) {
    const { modes, store, told, running } = modesOf();
    const choice = { mode: "plan", bypass: true } as const;
    const at = modes.startChoosing(choice);
    running(native, (mode) => (mode === PLAN_MODE ? native : undefined));
    await modes.startModes(choice, at);
    assert.deepEqual([modes.mode, store.bypass], [DEFAULT_MODE, false], native);
    assert.deepEqual(told, [line(texts.PLAN_START_NOT_SET)], native);
  }
});

test("a start whose process stays in bypass fails", async () => {
  const { modes, told, running } = modesOf();
  const choice = { mode: "plan", bypass: true } as const;
  const at = modes.startChoosing(choice);
  running(BYPASS_MODE, () => BYPASS_MODE);
  await assert.rejects(modes.startModes(choice, at), PlanNotSet);
  assert.deepEqual(told, []);
});

test("a start's bypass is given in a folder that starts in plan", async () => {
  const { modes, store, running } = modesOf();
  const choice = { mode: "bypass" } as const;
  const at = modes.startChoosing(choice);
  const { set } = running(PLAN_MODE);
  await modes.startModes(choice, at);
  assert.deepEqual([set, modes.mode, store.bypass], [[BYPASS_MODE], BYPASS_MODE, true]);
});

test("a word for a session that closed stores nothing", async () => {
  const { modes, session, store } = modesOf({ stored: true });
  session.closed = true;
  await modes.ask({ bypass: false });
  assert.equal(store.bypass, true);
});

test("a /plan chosen again while the call for it fails is sent again", async () => {
  const { modes, running } = modesOf({ lock: new Mutex() });
  let again: Promise<unknown> | undefined;
  const { set } = running(DEFAULT_MODE, () => {
    if (again !== undefined) return undefined;
    again = modes.ask({ plan: true });
    return new Error("not now");
  });
  await modes.ask({ plan: true });
  await again;
  assert.deepEqual([set, modes.mode], [[PLAN_MODE, PLAN_MODE], PLAN_MODE]);
});

test("a restart's mark keeps its plan when the process refuses it", async () => {
  const mark = { plan: { bypass: "owner" } } as RestartMark;
  const { modes, running } = modesOf({ stored: false, mark });
  const { set } = running(DEFAULT_MODE, () => new Error("no plan now"));
  await modes.reconcile();
  assert.deepEqual([set, modes.planMark], [[PLAN_MODE], { bypass: "owner" }]);
});

test("a plan the owner left is left again on a new process of a folder that starts in plan", async () => {
  const { modes, running } = modesOf();
  running(PLAN_MODE);
  await modes.ask({ plan: false });
  // Replaced with nothing lost, as a start drops its own.
  modes.dropped();
  const { set } = running(PLAN_MODE);
  await modes.reconcile();
  assert.deepEqual([set, modes.mode], [[DEFAULT_MODE], DEFAULT_MODE]);
});

test("an off outside plan is sent even where the session shows no bypass", async () => {
  const { modes, running } = modesOf();
  // The process may have moved and not reported it yet.
  const { set } = running(DEFAULT_MODE);
  await modes.ask({ bypass: false });
  assert.deepEqual(set, [DEFAULT_MODE]);
});

test("a /plan with no process to take it is no longer wanted, and bypass goes back", async () => {
  const { modes, session, store } = modesOf({ stored: true });
  session.connectFails = new Error("no process");
  await assert.rejects(modes.ask({ plan: true }), /no process/);
  assert.deepEqual([modes.planMark, store.bypass], [null, true]);
});

test("a /plan off chosen again before it is made is left alone", async () => {
  const { modes, running } = modesOf();
  const { set } = running(DEFAULT_MODE);
  await modes.ask({ plan: true });
  const between = async () => {
    await modes.ask({ plan: true });
    return true;
  };
  const asked = await modes.ask({ plan: false }, { between });
  assert.deepEqual([set, asked], [[PLAN_MODE], { skipped: { plan: false } }]);
});

test("a sender removed while the process connects has nothing given", async () => {
  const { modes, session, running } = modesOf();
  const { set } = running(DEFAULT_MODE);
  const removed = new AbortController();
  let connects = 0;
  session.onConnect = () => {
    connects += 1;
    // The connect of what gives, after the one of what takes.
    if (connects === 2) removed.abort();
  };
  await assert.rejects(modes.ask({ bypass: true }, { signal: removed.signal }));
  assert.deepEqual(set, []);
});

test("bypass on in a folder's own plan that would not be left waits for the approval", async () => {
  const { modes, store, running } = modesOf({ stored: true });
  running(PLAN_MODE, () => PLAN_MODE);
  await modes.ask({ bypass: true });
  assert.deepEqual([modes.bypassAfterPlan, store.bypass], [true, false]);
});

test("a bypass on that waited is not given once the agent's way out of plan dropped it", async () => {
  const { modes, running } = modesOf();
  const { set } = running(DEFAULT_MODE);
  modes.moved(PLAN_MODE);
  const between = async () => {
    modes.moved(DEFAULT_MODE);
    return true;
  };
  const asked = await modes.ask({ bypass: true }, { between });
  assert.deepEqual([set, asked], [[], { skipped: { bypass: true } }]);
});

test("an approval keeps the setup lock until its allow can be written", async () => {
  const lock = new Mutex();
  const { modes, running } = modesOf({ lock });
  running(DEFAULT_MODE);
  modes.moved(PLAN_MODE);
  const order: string[] = [];
  const signal = new AbortController().signal;
  const answering = modes.answerPlan({ allow: true }, modes.chosenPlan, signal);
  // A mode call that waits its turn behind the approval.
  const waiting = lock.acquire().then((release) => {
    order.push("mode call");
    release();
  });
  await answering;
  // The back end writes the allow in the turn of the event loop in which the handler returned.
  for (let tick = 0; tick < 20; tick++) await Promise.resolve();
  order.push("allow");
  await waiting;
  assert.deepEqual(order, ["allow", "mode call"]);
});

test("an approved plan's answer names bypass where it waited, written before it returns", async () => {
  const { modes, store, running } = modesOf({ stored: true });
  running(BYPASS_MODE);
  modes.moved(PLAN_MODE);
  assert.equal(store.bypass, false);
  const signal = new AbortController().signal;
  const answer = await modes.answerPlan({ allow: true }, modes.chosenPlan, signal);
  assert.deepEqual(answer, { allow: true, mode: BYPASS_MODE });
  assert.deepEqual([store.bypass, modes.mode], [true, BYPASS_MODE]);
});

test("a denial, and an approval the agent gave up, change nothing", async () => {
  const { modes, store, running } = modesOf({ stored: true });
  running(BYPASS_MODE);
  modes.moved(PLAN_MODE);
  const denied = { allow: false, message: "no" } as const;
  const signal = new AbortController().signal;
  assert.equal(await modes.answerPlan(denied, modes.chosenPlan, signal), denied);
  const aborted = AbortSignal.abort();
  assert.equal(await modes.answerPlan({ allow: true }, modes.chosenPlan, aborted), null);
  assert.deepEqual([store.bypass, modes.mode], [false, PLAN_MODE]);
});

test("an approval of a process that is gone is refused and records nothing", async () => {
  const { modes, session, store, running } = modesOf({ stored: true });
  running(BYPASS_MODE);
  modes.moved(PLAN_MODE);
  const signal = new AbortController().signal;
  const answering = modes.answerPlan({ allow: true }, modes.chosenPlan, signal);
  // Gone and replaced while the answer waits for the setup lock.
  running(PLAN_MODE);
  assert.equal(await answering, null);
  assert.deepEqual([store.bypass, modes.mode], [false, PLAN_MODE]);
  session.client = null;
  assert.equal(await modes.answerPlan({ allow: true }, modes.chosenPlan, signal), null);
});

test("a /plan typed after the card was answered keeps plan, and the process goes back", async () => {
  const { modes, session, store, running } = modesOf({ stored: true });
  running(BYPASS_MODE);
  modes.moved(PLAN_MODE);
  const chosen = modes.chosenPlan;
  await modes.ask({ plan: true });
  const signal = new AbortController().signal;
  const answer = await modes.answerPlan({ allow: true }, chosen, signal);
  assert.deepEqual(answer, { allow: true, mode: DEFAULT_MODE });
  assert.deepEqual([session.settles, store.bypass, modes.mode], [1, false, DEFAULT_MODE]);
  assert.equal(modes.bypassAfterPlan, true, "plan is still wanted, with its bypass");
});

test("the agent's own entry into plan makes the bypass wait, and its own way out settles it", () => {
  const { modes, store, running } = modesOf({ stored: true });
  running(BYPASS_MODE);
  modes.moved(PLAN_MODE);
  assert.deepEqual([modes.planning, modes.bypassAfterPlan, store.bypass], [true, true, false]);
  // Back to bypass, which the owner never turned off: it stays.
  modes.moved(BYPASS_MODE);
  assert.deepEqual([modes.planning, modes.bypassAfterPlan, store.bypass], [false, false, true]);

  const other = modesOf({ stored: true });
  other.running(BYPASS_MODE);
  other.modes.moved(PLAN_MODE);
  other.modes.moved(DEFAULT_MODE);
  assert.deepEqual([other.store.bypass, other.session.settles], [false, 0]);
});

test("a plan the owner asked, left into bypass by the agent, is left", () => {
  const { modes, session, store, running } = modesOf({ stored: true });
  running(DEFAULT_MODE);
  void modes.ask({ plan: true });
  modes.moved(PLAN_MODE);
  modes.moved(BYPASS_MODE);
  assert.deepEqual([store.bypass, session.settles], [false, 1]);
});

test("a folder that starts in plan has its plan wanted, so that an off leaves it", async () => {
  const { modes, running } = modesOf();
  const { set } = running(PLAN_MODE);
  assert.deepEqual([await modes.reconcile(), set], [null, []]);
  await modes.ask({ plan: false });
  assert.deepEqual([set, modes.mode], [[DEFAULT_MODE], DEFAULT_MODE]);
});

test("a plan that ends with its client leaves the next one's mode before its line, said once", async () => {
  const { modes, session, told, running } = modesOf();
  running(DEFAULT_MODE);
  modes.moved(PLAN_MODE);
  modes.lost();
  session.client = null;
  assert.deepEqual([modes.mode, told.length], [DEFAULT_MODE, 0]);
  assert.deepEqual(
    await Promise.all([modes.announcePlanLost(), modes.announcePlanLost()]),
    [true, false],
    "the line is taken before it is posted",
  );
  assert.deepEqual(told, [line(texts.PLAN_LOST)]);
});

test("the next client's mode is the one a reconcile would leave it in", () => {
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
    running(native);
    modes.lost();
    assert.equal(modes.mode, left, `${stored} ${native}`);
  }
});

test("the line on a lost plan says what became of bypass", async () => {
  const waiting = modesOf({ stored: true });
  waiting.running(BYPASS_MODE);
  waiting.modes.moved(PLAN_MODE);
  waiting.modes.lost();
  assert.deepEqual([waiting.modes.bypassAfterPlan, waiting.store.bypass], [false, false]);
  await waiting.modes.announcePlanLost();
  assert.deepEqual(waiting.told, [line(texts.PLAN_LOST_BYPASS_OFF)]);

  // A folder that starts in plan loses only the bypass that waited.
  const folder = modesOf();
  folder.running(PLAN_MODE);
  await folder.modes.ask({ bypass: true });
  folder.modes.lost();
  assert.deepEqual([folder.modes.mode, folder.modes.bypassAfterPlan], [PLAN_MODE, false]);
});

test("a wanted plan never entered gives bypass back, and no line", async () => {
  const { modes, session, told, store, running } = modesOf({ stored: true });
  running(DEFAULT_MODE, () => new Error("not sent"));
  const release = new AsyncEvent();
  session.client = { setPermissionMode: () => release.wait() } as unknown as AgentSession;
  const asked = modes.ask({ plan: true });
  await settledTurn();
  assert.equal(store.bypass, false, "off while plan is wanted");
  modes.lost();
  assert.deepEqual([store.bypass, await modes.announcePlanLost(), told], [true, false, []]);
  session.client = null;
  release.set();
  await asked.catch(() => {});
});

test("no line where the thread is to be told nothing, or its restart mark brings plan back", async () => {
  const silent = modesOf();
  silent.running(DEFAULT_MODE);
  silent.modes.moved(PLAN_MODE);
  silent.modes.lost(false);
  assert.equal(silent.modes.mode, DEFAULT_MODE);
  assert.equal(await silent.modes.announcePlanLost(), false);

  const marked = modesOf({ stored: false, mark: { plan: { bypass: "owner" } } as RestartMark });
  marked.running(PLAN_MODE);
  marked.modes.lost();
  assert.equal(marked.modes.bypassAfterPlan, true, "the mark keeps what was asked");
  assert.equal(await marked.modes.announcePlanLost(), false);
});

test("a dropped client of a start loses nothing", async () => {
  const { modes, store, running } = modesOf();
  const at = modes.startChoosing({ mode: "plan", bypass: true });
  running(DEFAULT_MODE);
  await modes.startModes({ mode: "plan", bypass: true }, at);
  modes.dropped();
  assert.deepEqual([modes.mode, modes.bypassAfterPlan], [DEFAULT_MODE, true]);
  assert.equal(store.bypass, false);
});

test("at a stop a live session in plan is told now, once, and no mode is sent after", async () => {
  const { modes, session, store, told, running } = modesOf();
  running(DEFAULT_MODE);
  modes.moved(PLAN_MODE);
  assert.equal(await modes.tellPlanLoss(), true);
  // A bypass that would be given is not sent either.
  store.bypass = true;
  const { set } = running(DEFAULT_MODE);
  await modes.reconcile();
  session.client = null;
  assert.equal(await modes.tellPlanLoss(), false);
  assert.deepEqual([told, set], [[line(texts.PLAN_LOST)], []]);
});

test("a restart mark keeps plan with whose bypass waits", async () => {
  const { modes, running } = modesOf();
  running(DEFAULT_MODE);
  assert.equal(modes.planMark, null);
  await modes.ask({ plan: true });
  assert.deepEqual(modes.planMark, { bypass: null });
  await modes.ask({ bypass: true });
  assert.deepEqual(modes.planMark, { bypass: "owner" });

  const folder = modesOf();
  folder.running(BYPASS_MODE);
  folder.modes.moved(PLAN_MODE);
  assert.deepEqual(folder.modes.planMark, { bypass: "folder" });
});

test("a restart mark is what was asked until its resume prompt is sent", async () => {
  // [whose bypass the mark kept, the stored switch, what waits, what the approval stores]
  const cases = [
    ["owner", false, true, true],
    ["folder", false, true, null],
    [null, false, false, false],
  ] as const;
  for (const [waited, stored, waits, approved] of cases) {
    const mark = { plan: { bypass: waited } } as RestartMark;
    const { modes, store, running } = modesOf({ stored, mark });
    const { set } = running(BYPASS_MODE);
    await modes.reconcile();
    assert.deepEqual([set, modes.bypassAfterPlan], [[PLAN_MODE], waits], `${waited}`);
    const signal = new AbortController().signal;
    await modes.answerPlan({ allow: true }, modes.chosenPlan, signal);
    assert.equal(store.bypass, approved, `${waited}`);
  }
});

test("a mark given up takes what it asked with it, unless the process took the plan", async () => {
  const mark = { plan: { bypass: "owner" } } as RestartMark;
  const unsent = modesOf({ stored: false, mark });
  unsent.running(DEFAULT_MODE);
  unsent.modes.markGivenUp();
  const { set } = unsent.running(DEFAULT_MODE);
  await unsent.modes.reconcile();
  assert.deepEqual([set, unsent.store.bypass, unsent.modes.bypassAfterPlan], [[], false, false]);

  const taken = modesOf({ stored: false, mark });
  taken.running(DEFAULT_MODE);
  await taken.modes.reconcile();
  taken.modes.markGivenUp();
  assert.deepEqual([taken.modes.planning, taken.modes.bypassAfterPlan], [true, true]);
});

test("the switch reads what follows the plan while it plans, and the thread's own outside it", async () => {
  const { modes, running } = modesOf({ stored: true });
  running(DEFAULT_MODE);
  assert.equal(modes.bypassSwitch, true);
  await modes.ask({ plan: true });
  assert.equal(modes.bypassSwitch, true);
  await modes.ask({ bypass: false });
  assert.equal(modes.bypassSwitch, false);
  await modes.ask({ plan: false });
  assert.equal(modes.bypassSwitch, false);
});

test("a client plans for the session only while it is the session's and in plan", () => {
  const { modes, session, running } = modesOf();
  running(PLAN_MODE);
  const client = session.client as AgentSession;
  assert.equal(modes.plansOn(client), true);
  assert.equal(modes.plansOn(clientOf().client), false);
  modes.moved(DEFAULT_MODE);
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
  running(PLAN_MODE);
  session.client = null;
  assert.equal(modes.shownMode, PLAN_MODE);

  const off = modesOf();
  assert.equal(off.modes.shownMode, DEFAULT_MODE);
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

test("a close ends a plan before it settles the requests", async (t) => {
  const { session } = await planSession(t);
  const settled = planAtSettle(session);
  await session.close();
  assert.deepEqual([settled, session.planning], [[false], false]);
});

test("a start that plans in a folder in bypass stores the switch off before it asks for plan", async (t) => {
  const agent = new ModeAgent({ plan: true });
  agent.native = BYPASS_MODE;
  const world = await AskingWorld.make(t, { agent });
  const { ref, session } = world.thread();
  world.state.openThread(ref.channel, ref.thread);
  const gate = new AsyncEvent();
  t.after(() => gate.set());
  agent.gates.setPermissionMode = gate;
  const choice = { model: "default", effort: "default", mode: "plan" } as const;
  const starting = session.start(
    () => choice,
    async () => choice,
  );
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

/** A thread of a real session with one turn over, whose mode calls wait at the returned gate. */
async function gatedSession(t: TestContext, native = DEFAULT_MODE) {
  const agent = new ModeAgent({ plan: true });
  agent.native = native;
  const world = await AskingWorld.make(t, { agent });
  const { ref, session } = world.thread();
  world.state.openThread(ref.channel, ref.thread);
  await (await session.submit("hello")).done.wait();
  await until("the turn is over", () => !session.busy);
  await session.ensureConnected();
  const gate = new AsyncEvent();
  t.after(() => gate.set());
  agent.gates.setPermissionMode = gate;
  return { agent, world, ref, session, gate };
}

const calls = (agent: ModeAgent) => agent.recorded[0]?.modes.length ?? 0;
const prompts = (agent: ModeAgent) => agent.sessions[0]?.prompts.length ?? 0;

test("after the plan loss was told at a stop, bypass is still taken away", async () => {
  const { modes, store, running } = modesOf({ stored: true });
  const { set } = running(BYPASS_MODE);
  assert.equal(await modes.tellPlanLoss(), false);
  await modes.ask({ bypass: false });
  assert.deepEqual([set, modes.mode, store.bypass], [[DEFAULT_MODE], DEFAULT_MODE, false]);
});

test("a /plan with no process leaves the folder's own plan to the next one", async () => {
  const { modes, session, running } = modesOf();
  running(PLAN_MODE);
  session.client = null;
  modes.lost();
  session.connectFails = new Error("no process");
  await assert.rejects(modes.ask({ plan: true }), /no process/);
  const { set } = running(PLAN_MODE);
  await modes.reconcile();
  assert.deepEqual([set, modes.mode, modes.planMark], [[], PLAN_MODE, { bypass: null }]);
});

test("a refused /plan does not take a process out of the plan it entered itself", async () => {
  const { modes, running } = modesOf({ stored: true });
  const { set } = running(BYPASS_MODE, () => {
    // The model's own entry, told while the call is out.
    modes.moved(PLAN_MODE);
    return new Error("refused");
  });
  await modes.ask({ plan: true });
  assert.deepEqual([set, modes.mode, modes.bypassAfterPlan], [[PLAN_MODE], PLAN_MODE, true]);
});

test("a start's plan taken back after the connect leaves a folder's own plan wanted", async () => {
  const { modes, running } = modesOf();
  const at = modes.startChoosing({ mode: "plan" });
  const { set } = running(PLAN_MODE);
  await modes.startModes({ mode: "normal" }, at);
  assert.deepEqual([set, modes.planMark], [[], { bypass: null }]);
});

test("a start whose process is already gone fails, and sends no mode", async () => {
  for (const choice of [{ mode: "plan" }, { mode: "bypass" }] as const) {
    const { modes, session, running } = modesOf();
    const at = modes.startChoosing(choice);
    running(DEFAULT_MODE);
    session.client = null;
    modes.lost();
    await assert.rejects(modes.startModes(choice, at), SessionClosed, choice.mode);
  }
});

test("where plan stays, the line on a lost bypass is dropped once it no longer holds", async () => {
  // Bypass waits again, or plan was left, before the line is posted.
  for (const values of [{ bypass: true }, { plan: false }] as const) {
    const { modes, session, told, running } = modesOf();
    running(PLAN_MODE);
    await modes.ask({ bypass: true });
    modes.lost();
    session.client = null;
    running(PLAN_MODE);
    await modes.ask(values);
    assert.deepEqual([await modes.announcePlanLost(), told], [false, []], JSON.stringify(values));
  }
});

test("a connect stores the switch off where plan is wanted and the folder starts in bypass", async () => {
  const { modes, store, running } = modesOf();
  modes.startChoosing({ mode: "plan" });
  assert.equal(store.bypass, null, "the folder's mode is not known yet");
  running(BYPASS_MODE);
  assert.deepEqual([store.bypass, modes.bypassAfterPlan], [false, true]);
});

test("a move told after the session closed changes nothing", () => {
  const { modes, session, running } = modesOf();
  running(DEFAULT_MODE);
  session.closed = true;
  modes.moved(PLAN_MODE);
  assert.equal(modes.mode, DEFAULT_MODE);
});

test("an off outside bypass that is answered bypass is sent again, and ends the process", async () => {
  const { modes, session, running } = modesOf({ stored: false });
  const { client, set } = running(DEFAULT_MODE, () => BYPASS_MODE);
  await modes.reconcile(true);
  assert.deepEqual([set, session.ended], [[DEFAULT_MODE, DEFAULT_MODE], [client]]);
});

test("a switch made on a process replaced while it waited goes to the new one", LIMIT, async () => {
  const lock = new Mutex();
  const { modes, session, running } = modesOf({ lock });
  const first = running(DEFAULT_MODE);
  let release = () => {};
  const asked = modes.ask(
    { bypass: true },
    {
      // A start, say, holds the setup lock when the switch comes to be made.
      between: async () => {
        release = await lock.acquire();
        return true;
      },
    },
  );
  await until("the lock is asked again", () => session.steps.lastIndexOf("lock") > 2);
  const second = running(DEFAULT_MODE);
  release();
  await asked;
  assert.deepEqual([first.set, second.set], [[], [BYPASS_MODE]]);
});

test("a bypass whose wait the agent dropped while it was sent is taken back", async () => {
  const { modes, running } = modesOf();
  const { set } = running(DEFAULT_MODE, (mode) => {
    // The agent's own way out of plan, told while the call is out.
    if (mode === BYPASS_MODE) modes.moved(DEFAULT_MODE);
    return undefined;
  });
  await modes.ask({ plan: true });
  await modes.ask({ plan: false, bypass: true });
  assert.deepEqual([set, modes.mode], [[PLAN_MODE, BYPASS_MODE, DEFAULT_MODE], DEFAULT_MODE]);
});

test("each switch the owner chose reaches the marks and the kept start choice", async () => {
  const { modes, session, running } = modesOf();
  running(DEFAULT_MODE);
  await modes.ask({ plan: true });
  await modes.ask({ bypass: true });
  await modes.ask({ bypass: false });
  await modes.ask({ plan: false });
  assert.deepEqual(session.chosen, [
    { plan: true },
    { bypass: true },
    { bypass: false },
    { plan: false },
  ]);
});

test("a bypass that waits for a mark's plan is not given once the mark is given up", async () => {
  const mark = { plan: { bypass: null } } as RestartMark;
  const { modes, running } = modesOf({ mark });
  // The process does not take plan, so the mark's is still only asked.
  const { set } = running(DEFAULT_MODE, (mode) =>
    mode === PLAN_MODE ? new Error("refused") : undefined,
  );
  await modes.ask(
    { bypass: true },
    {
      between: async () => {
        modes.markGivenUp();
        return true;
      },
    },
  );
  assert.deepEqual([set, modes.mode], [[PLAN_MODE], DEFAULT_MODE]);
});

// A start reads its choice again after the connect, and a word may not be in what it reads.
for (const [word, mode, native, sent, left] of [
  [{ plan: true }, "normal", DEFAULT_MODE, [PLAN_MODE], PLAN_MODE],
  [{ bypass: false }, "bypass", BYPASS_MODE, [DEFAULT_MODE], DEFAULT_MODE],
] as const)
  test(`${JSON.stringify(word)} typed while a start connects holds`, LIMIT, async () => {
    const lock = new Mutex();
    const { modes, running } = modesOf({ lock });
    const at = modes.startChoosing({ mode });
    // The start holds the setup lock from before the connect until its modes are sent.
    const release = await lock.acquire();
    const { set } = running(native);
    const typed = modes.ask(word);
    await settledTurn();
    await modes.startModes({ mode }, at);
    release();
    await typed;
    assert.deepEqual([[...new Set(set)], modes.mode], [sent, left], "the only mode sent");
  });

test("a word waits until the word before it has set its mode", LIMIT, async (t) => {
  for (const [first, second] of [
    [{ plan: true }, { bypass: true }],
    [{ bypass: true }, { plan: true }],
  ] as const) {
    const { agent, session, gate } = await gatedSession(t);
    const one = session.ask(first);
    await until("the call is out", () => calls(agent) === 1);
    const two = session.ask(second);
    await settledTurn();
    assert.equal(calls(agent), 1, `${JSON.stringify(second)} waits`);
    gate.set();
    await Promise.all([one, two]);
  }
});

test("a prompt and /status wait for a mode call under way", LIMIT, async (t) => {
  const { agent, session, gate } = await gatedSession(t);
  const word = session.ask({ plan: true });
  await until("the call is out", () => calls(agent) === 1);
  await session.submit("plan it");
  let status = "";
  const asked = session.status().then((text) => {
    status = text;
  });
  await settledTurn();
  assert.deepEqual([prompts(agent), status], [1, ""]);
  gate.set();
  await Promise.all([word, asked]);
  await until("the prompt is sent", () => prompts(agent) === 2);
  assert.match(status, new RegExp(PLAN_MODE));
});

test("a stop leaves the waits behind a mode call that never answers", LIMIT, async (t) => {
  const { agent, session, gate } = await gatedSession(t);
  const word = session.ask({ plan: true });
  await until("the call is out", () => calls(agent) === 1);
  // A prompt, and a word that only gives: both wait behind the call.
  const turn = await session.submit("plan it");
  const later = session.ask({ bypass: true });
  await settledTurn();
  await session.stop();
  await turn.done.wait();
  assert.deepEqual(await later, { stopped: true });
  assert.equal(prompts(agent), 1);
  gate.set();
  await word;
});

test(
  "a `/stop` leaves the setup lock held until the waiting prompt's own mode call is over",
  LIMIT,
  async (t) => {
    const { agent, session, gate } = await gatedSession(t);
    delete agent.gates.setPermissionMode;
    // A bypass the agent does not take, which the next prompt tries again.
    agent.answers.set(BYPASS_MODE, DEFAULT_MODE);
    await session.ask({ bypass: true });
    agent.gates.setPermissionMode = gate;
    const turn = await session.submit("go on");
    await until("the prompt's call is out", () => calls(agent) === 2);
    await session.stop();
    await turn.done.wait();
    let status = "";
    const asked = session.status().then((text) => {
      status = text;
    });
    await settledTurn();
    assert.equal(status, "");
    gate.set();
    await asked;
    assert.equal(prompts(agent), 1);
  },
);

test("a prompt is given up when its process ends twice before it can be sent", LIMIT, async (t) => {
  const { agent, world, ref, session } = await gatedSession(t, BYPASS_MODE);
  delete agent.gates.setPermissionMode;
  // No process of this folder leaves bypass, so each one the off reaches is ended. The fifth
  // would, and the prompt would be sent: the gate gives up before.
  agent.modeFails.set(DEFAULT_MODE, new Error("refused"));
  const start = agent.start.bind(agent);
  agent.start = (...args) => {
    if (agent.recorded.length >= 4) agent.modeFails.clear();
    return start(...args);
  };
  world.state.setBypass(ref.channel, ref.thread, false);
  await (await session.submit("go on")).done.wait();
  assert.deepEqual(
    agent.sessions.flatMap((process) => process.prompts.map((prompt) => prompt.content)),
    ["hello"],
  );
});

test(
  "a prompt is not sent while the process still has what was taken from it",
  LIMIT,
  async (t) => {
    const { agent, session, gate } = await gatedSession(t);
    agent.modeFails.set(PLAN_MODE, new Error("refused"));
    const word = assert.rejects(session.ask({ plan: true }), /refused/);
    await until("the call is out", () => calls(agent) === 1);
    await session.submit("plan it");
    gate.set();
    await word;
    await until("the prompt is sent", () => prompts(agent) === 2);
    assert.equal(session.planning, false);
  },
);
