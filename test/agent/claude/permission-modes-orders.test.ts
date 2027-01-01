/**
 * Every order of what can move the permission modes: the real `PermissionModes` and setup lock,
 * over a session the test stands for, whose thread outlives its process and its session object.
 * The process tells the agent's own moves through the Claude module's `ModeReports`, in the order
 * measured there, which is why it lives with that module's tests. Each order runs twice, with each mode call answered as it is made and with every
 * call held until the last event has happened, so that the two overlap. A few lines hold the
 * owner's latest word on bypass and whether his plan waits for its approval (`Reference`), and
 * what must hold is checked after every order. The restart mark follows the words by the real
 * `RestartMarks`. A thread's start is only ever the first event: once a thread ran there is no
 * other.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { ModeReports } from "../../../src/agent/claude/modes.ts";
import type { AgentSession, PermissionMode } from "../../../src/agent/seam.ts";
import type { ThreadSettings } from "../../../src/chat/seam.ts";
import { type ModeValues, PermissionModes } from "../../../src/core/sessions/permission-modes.ts";
import type { Place } from "../../../src/core/sessions/place.ts";
import { RestartMarks } from "../../../src/core/sessions/restart-marks.ts";
import { Mutex } from "../../../src/core/sessions/tasks.ts";
import type { RestartMark } from "../../../src/core/state.ts";
import type { Names } from "../../../src/core/texts.ts";
import { setWriter } from "../../../src/log.ts";
import { BYPASS_MODE, DEFAULT_MODE, ModeAgent, PLAN_MODE } from "../../core/flows/mode-agent.ts";

const AGENT = new ModeAgent({ plan: true });
const LIMIT = { timeout: 120_000 };

let write: (line: string) => void;
// A refused call and a process ended are logged by design, thousands of times over these orders.
before(() => {
  write = setWriter(() => {});
});
after(() => {
  setWriter(write);
});

const turns = async (count: number) => {
  for (let i = 0; i < count; i += 1) await new Promise<void>((resolve) => setImmediate(resolve));
};

/** What the owner last said of bypass, and what else may leave a process in it. */
class Reference {
  /** Null while never said: the agent's own starting mode decides. */
  bypass: boolean | null = null;
  /** The agent moved itself into bypass, and no off came after. */
  agentGave = false;
  /** The owner's plan is in a process, and no approval, `/plan off` or way out of it came. */
  awaiting = false;
  /** The owner asked `/plan off`, and no `/plan` after it: a plan still on its way waits for none. */
  leaving = false;
  /** Counts the words on bypass, so that an answer that comes late knows it was overtaken. */
  said = 0;

  say(value: boolean | null): void {
    this.bypass = value;
    this.said += 1;
    if (value === false) this.agentGave = false;
  }
}

/** One agent process. */
class Process {
  dead = false;
  mode: PermissionMode;
  readonly reports: ModeReports;
  readonly world: World;

  constructor(session: Session) {
    this.world = session.world;
    this.mode = this.world.native;
    this.reports = new ModeReports((mode) => {
      if (session.process === this) session.modes.moved(mode);
    });
    this.reports.start(this.mode);
  }

  /** The process takes `mode`, and reports it when that changes its mode. */
  take(mode: PermissionMode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    if (mode === PLAN_MODE) this.world.planTaken();
    this.reports.status(mode);
  }

  setPermissionMode(mode: PermissionMode): Promise<PermissionMode> {
    const { world } = this;
    const call = this.reports.calling(mode);
    const answer = async (): Promise<PermissionMode> => {
      if (this.dead) throw new Error("the process is gone");
      if (world.failNext) {
        world.failNext = false;
        call.refused();
        throw new Error("refused");
      }
      if (world.otherNext) {
        world.otherNext = false;
        call.answered(this.mode);
        return this.mode;
      }
      // The response comes before the report of the change.
      call.answered(mode);
      this.take(mode);
      return mode;
    };
    if (!world.holding) return answer();
    return new Promise((resolve, reject) => {
      world.held.push(() => answer().then(resolve, reject));
    });
  }
}

/** One session object of the thread: its process, its setup lock and its modes. */
class Session {
  process: Process | null = null;
  closed = false;
  readonly lock = new Mutex();
  readonly modes: PermissionModes;
  readonly marks: RestartMarks;
  readonly world: World;

  constructor(world: World) {
    this.world = world;
    const place = {
      deps: {
        agent: AGENT,
        state: {
          thread: () => ({ bypass: world.stored, restart: world.mark }),
          setBypass: (_channel: string, _thread: string, on: boolean | null) => {
            world.stored = on;
          },
          setRestartMarks: ([[, , mark]]: [[string, string, RestartMark | null]]) => {
            world.mark = mark;
          },
        },
      },
      channelId: "chan-1",
      threadId: "msg-1",
      where: "chan-1/msg-1",
      names: { agent: "Plain", chat: "Memory" } as unknown as Names,
      thread: { tell: async () => "m-1" },
    } as unknown as Place;
    this.marks = new RestartMarks(
      place,
      {
        closedFlag: () => this.closed,
        restartMark: () => null,
        planMark: () => this.modes.planMark,
        bypassAfterPlan: () => this.modes.bypassAfterPlan,
        markGivenUp: () => this.modes.markGivenUp(),
        tellPlanLoss: () => this.modes.tellPlanLoss(),
        knownSettings: () => undefined,
      },
      {},
    );
    this.modes = new PermissionModes(place, {
      client: () => this.process as unknown as AgentSession | null,
      closedFlag: () => this.closed,
      endClient: (client) => {
        if (this.process === (client as unknown as Process)) this.lose();
      },
      ensureConnected: async () => {
        if (this.closed) throw new Error("closed");
        return this.connect() as unknown as AgentSession;
      },
      lockSetup: (signal) => this.lock.acquire(signal),
      settle: () => {
        this.world.track(this.settle());
      },
      beforeStart: () => false,
      keptMark: () => this.marks.keptMark,
      chose: (values) => {
        world.chose(values);
        this.marks.markChosen(values);
      },
      planOpen: () => false,
      changed: () => {},
      knownSettings: () => ({}) as ThreadSettings,
      modelBeforePlan: () => null,
      lastRan: () => null,
    });
  }

  connect(): Process {
    if (this.process !== null) return this.process;
    const made = new Process(this);
    this.process = made;
    this.modes.connected(made.mode);
    this.world.track(this.settle());
    return made;
  }

  async settle(): Promise<void> {
    const release = await this.lock.acquire();
    try {
      await this.modes.reconcile();
    } finally {
      release();
    }
  }

  lose(tell = true): void {
    const process = this.process;
    if (process === null) return;
    this.process = null;
    process.dead = true;
    this.world.reference.agentGave = false;
    // A restart's mark keeps the plan: it still waits in the next process.
    if (this.marks.keptMark?.plan == null) this.world.reference.awaiting = false;
    this.modes.lost(tell);
  }

  close(): void {
    this.lose();
    this.closed = true;
  }
}

/** The thread: what outlives a process and a session object, and what can happen to it. */
class World {
  stored: boolean | null = null;
  mark: RestartMark | null = null;
  readonly reference = new Reference();
  holding = false;
  readonly held: (() => void)[] = [];
  failNext = false;
  otherNext = false;
  /** A start failed: it is undone, and an off said of it waits in the kept start choice. */
  undone = false;
  /** Aborted as the held calls are answered: senders removed while their call is out. */
  readonly removed: AbortController[] = [];
  readonly broken: string[] = [];
  private waiting = 0;
  session: Session;
  readonly native: PermissionMode;

  constructor(native: PermissionMode) {
    this.native = native;
    this.session = new Session(this);
    this.session.connect();
  }

  track(work: Promise<unknown>): void {
    this.waiting += 1;
    void work.then(
      () => {
        this.waiting -= 1;
      },
      (error: unknown) => {
        this.waiting -= 1;
        // A refused call, a closed session and a removed sender are what the events ask for.
        if (error instanceof TypeError || error instanceof ReferenceError) {
          this.broken.push(String(error));
        }
      },
    );
  }

  /** A process is in plan: it waits for the approval where the owner asked it. */
  planTaken(): void {
    const { plan } = this.session.modes as unknown as { plan: unknown };
    if (plan === true && !this.reference.leaving) this.reference.awaiting = true;
  }

  /** A plan asked of a process that plans already waits for its approval too. */
  chose({ plan }: ModeValues): void {
    if (plan === true && this.session.process?.mode === PLAN_MODE) this.planTaken();
  }

  off(): void {
    if (this.stored !== false) this.broken.push(`an off is not stored: ${this.stored}`);
  }

  bypassOff(): void {
    this.reference.say(false);
    this.track(this.session.modes.ask({ bypass: false }));
    this.off();
  }

  removedBypassOn(): void {
    const sender = new AbortController();
    const at = this.reference.said;
    const { modes } = this.session;
    this.track(
      modes.ask({ bypass: true }, { signal: sender.signal }).then((asked) => {
        const made = asked.skipped === undefined;
        if (made && asked.beforeStart !== true && this.reference.said === at) {
          this.reference.say(true);
        }
      }),
    );
    if (this.holding) this.removed.push(sender);
    else sender.abort();
  }

  planOn(): void {
    this.reference.leaving = false;
    this.track(this.session.modes.ask({ plan: true }));
  }

  planOff(values: ModeValues = { plan: false }, between?: () => Promise<boolean>): void {
    this.reference.awaiting = false;
    this.reference.leaving = true;
    this.track(this.session.modes.ask(values, { between }));
  }

  removedPlanOff(): void {
    // What it sends may leave plan before the sender's removal is seen.
    this.reference.awaiting = false;
    this.reference.leaving = true;
    const sender = new AbortController();
    this.track(this.session.modes.ask({ plan: false }, { signal: sender.signal }));
    if (this.holding) this.removed.push(sender);
    else sender.abort();
  }

  /** The agent asks to leave plan and the owner answers at once. */
  approve(signal = new AbortController().signal, allow = true): void {
    const { session } = this;
    const process = session.process;
    if (process === null || process.mode !== PLAN_MODE) return;
    const answering = session.modes.answerPlan(
      allow ? { allow: true } : { allow: false, message: "no" },
      session.modes.chosenPlan,
      signal,
    );
    this.track(
      answering.then((answer) => {
        // The allow is written as the handler returns, and the agent takes the mode it names.
        if (answer !== null && "allow" in answer && answer.allow && !process.dead) {
          const { mode } = answer as { mode?: PermissionMode };
          if (mode !== undefined) {
            // Approved. An allow that yields to a later `/plan` sends the process back into plan.
            this.reference.awaiting = false;
            process.reports.allowed(mode);
            process.take(mode);
          }
        }
      }),
    );
  }

  /** The agent moves to `mode` by itself and says so. */
  move(mode: PermissionMode): void {
    const process = this.session.process;
    if (process === null) return;
    const planning = process.mode === PLAN_MODE;
    if (mode === PLAN_MODE ? planning : !planning) return;
    if (mode === BYPASS_MODE) this.reference.agentGave = true;
    if (mode !== PLAN_MODE) this.reference.awaiting = false;
    process.take(mode);
  }

  /** The session object goes and another is built from what is stored, with `mark`. */
  rebuild(mark: RestartMark | null): void {
    this.mark = mark;
    this.session.close();
    this.session = new Session(this);
  }

  start(choice: { mode: "normal" | "plan" | "bypass"; bypass?: boolean }): void {
    const { session } = this;
    this.reference.say(choice.mode === "bypass" ? true : (choice.bypass ?? null));
    this.mark = null;
    this.reference.leaving = false;
    const at = session.modes.startChoosing(choice);
    this.track(
      (async () => {
        const release = await session.lock.acquire();
        try {
          session.connect();
          await session.modes.startModes(choice, at);
        } catch (error) {
          this.undone = true;
          this.undo(session);
          throw error;
        } finally {
          release();
        }
      })(),
    );
  }

  /** As the session undoes a start: nothing asked, and its process dropped, which loses nothing. */
  undo(session: Session): void {
    session.modes.resetWish();
    const { process } = session;
    session.process = null;
    if (process !== null) process.dead = true;
    session.modes.dropped();
  }

  /** A start undone before its message was sent. */
  cancelledStart(): void {
    this.reference.say(null);
    this.session.modes.startChoosing({ mode: "plan", bypass: true });
    this.undo(this.session);
  }

  /** A message of the owner's: it gives a mark up, then goes once the process takes the takes. */
  prompt(): void {
    const { session } = this;
    this.track(
      (async () => {
        const release = await session.lock.acquire();
        const dropping = session.marks.dropMark();
        release();
        await dropping;
        if (session.closed) return;
        session.connect();
        const lock = await session.lock.acquire();
        try {
          await session.modes.reconcile();
          const process = session.process;
          if (process === null) return;
          const { mustTake } = session.modes as unknown as { mustTake: boolean };
          if (mustTake) this.broken.push("a prompt passes while something must be taken");
          if (this.reference.bypass === false && process.mode === BYPASS_MODE) {
            this.broken.push("a prompt runs in a bypass that was turned off");
          }
        } finally {
          lock();
        }
      })(),
    );
  }

  /** Answers every held call in the order made, and lets everything end. */
  async drain(): Promise<void> {
    for (const sender of this.removed.splice(0)) sender.abort();
    await turns(3);
    for (let round = 0; this.held.length > 0 && round < 50; round += 1) {
      this.held.shift()?.();
      await turns(3);
    }
    await turns(3);
  }

  /** What must hold of the modes whenever nothing is under way. */
  state(): string[] {
    const { session, reference } = this;
    const process = session.process;
    const found: string[] = [];
    const { wanted } = session.modes as unknown as { wanted: boolean };
    const given = reference.bypass ?? this.native === BYPASS_MODE;
    if (this.stored === true && reference.bypass !== true) found.push("stored on, never said");
    if (this.stored === true && wanted) found.push("stored on while plan is wanted");
    // The next message of an undone start is a start again, which the flows' tests make.
    if (process !== null && !this.undone) {
      if (process.mode !== session.modes.mode) {
        found.push(`the process is in ${process.mode}, the core says ${session.modes.mode}`);
      }
      const own = reference.agentGave && reference.bypass !== false;
      if (process.mode === BYPASS_MODE && !given && !own) found.push("in bypass, not given");
      if (process.mode === BYPASS_MODE && reference.awaiting) {
        found.push("in bypass while the plan waits for its approval");
      }
    }
    return found;
  }

  /** What must hold once an order is over; then one more message goes, checked as it does. */
  async check(): Promise<string[]> {
    const found = this.state();
    if (this.waiting > 0 || this.held.length > 0) found.push("something never ends");
    if (this.undone) return [...this.broken, ...found];
    this.failNext = false;
    this.otherNext = false;
    this.holding = false;
    this.prompt();
    await turns(6);
    if (this.waiting > 0) found.push("the next message never goes");
    return [...this.broken, ...found];
  }
}

const EVENTS = {
  planOn: (world) => world.planOn(),
  planOff: (world) => world.planOff(),
  bypassOn: (world) => {
    world.reference.say(true);
    world.track(world.session.modes.ask({ bypass: true }));
  },
  bypassOff: (world) => world.bypassOff(),
  setWithModel: (world) => {
    world.reference.say(true);
    world.planOff({ plan: false, bypass: true }, async () => true);
  },
  approve: (world) => world.approve(),
  deny: (world) => world.approve(undefined, false),
  approveAfterStop: (world) => world.approve(AbortSignal.abort()),
  entersPlan: (world) => world.move(PLAN_MODE),
  leavesToDefault: (world) => world.move(DEFAULT_MODE),
  leavesToBypass: (world) => world.move(BYPASS_MODE),
  callFails: (world) => {
    world.failNext = true;
  },
  otherMode: (world) => {
    world.otherNext = true;
  },
  processDies: (world) => world.session.lose(),
  processReplaced: (world) => {
    world.session.lose();
    world.session.connect();
  },
  sessionRebuilt: (world) => world.rebuild(null),
  restart: (world) => {
    const plan = world.session.modes.planMark;
    world.rebuild(plan === null ? null : ({ plan } as RestartMark));
  },
  removedBypassOn: (world) => world.removedBypassOn(),
  removedPlanOff: (world) => world.removedPlanOff(),
  startPlanThenBypass: (world) => world.start({ mode: "plan", bypass: true }),
  startBypass: (world) => world.start({ mode: "bypass" }),
  startCancelled: (world) => world.cancelledStart(),
  prompt: (world) => world.prompt(),
} satisfies Record<string, (world: World) => void>;

type Name = keyof typeof EVENTS;

async function run(native: PermissionMode, held: boolean, order: readonly Name[]) {
  const world = new World(native);
  await turns(3);
  world.holding = held;
  const between: string[] = [];
  for (const name of order) {
    EVENTS[name](world);
    await turns(3);
    // With each call answered as made, nothing is under way between two events.
    if (!held) between.push(...world.state().map((what) => `after ${name}, ${what}`));
  }
  await world.drain();
  return { world, found: [...between, ...(await world.check())] };
}

const NAMES = Object.keys(EVENTS) as Name[];
const STARTS: readonly Name[] = ["startPlanThenBypass", "startBypass", "startCancelled"];
const LATER = NAMES.filter((name) => !STARTS.includes(name));

for (const native of [DEFAULT_MODE, BYPASS_MODE, PLAN_MODE]) {
  for (const held of [false, true]) {
    const calls = held ? "held until the last" : "answered as made";
    test(`every order of three events, folder in ${native}, calls ${calls}`, LIMIT, async () => {
      const failed: string[] = [];
      for (const first of NAMES) {
        for (const second of LATER) {
          for (const third of LATER) {
            const order = [first, second, third];
            const { found } = await run(native, held, order);
            if (found.length > 0) failed.push(`${order.join(", ")}: ${found.join("; ")}`);
          }
        }
      }
      assert.deepEqual(failed.slice(0, 20), [], `${failed.length} orders fail`);
    });
  }
}

// The longer orders a review of the design or of the code once found a defect with.
const LONGER: readonly (readonly [PermissionMode, readonly Name[]])[] = [
  [DEFAULT_MODE, ["bypassOn", "planOn", "approve", "bypassOff"]],
  [DEFAULT_MODE, ["removedBypassOn", "planOn", "approve"]],
  [BYPASS_MODE, ["planOn", "processDies", "prompt"]],
  [DEFAULT_MODE, ["planOn", "bypassOn", "restart", "sessionRebuilt", "prompt"]],
  [DEFAULT_MODE, ["planOn", "bypassOn", "restart", "prompt"]],
  [DEFAULT_MODE, ["callFails", "bypassOn", "entersPlan", "leavesToBypass", "bypassOff"]],
  [DEFAULT_MODE, ["planOn", "bypassOn", "approve"]],
  [DEFAULT_MODE, ["planOn", "bypassOn", "planOff", "processDies", "sessionRebuilt", "bypassOff"]],
  [DEFAULT_MODE, ["bypassOn", "entersPlan", "leavesToBypass", "prompt"]],
  [DEFAULT_MODE, ["planOn", "bypassOn", "restart", "callFails", "planOn", "prompt"]],
  [DEFAULT_MODE, ["planOn", "bypassOn", "restart", "planOn", "processDies", "prompt"]],
  [DEFAULT_MODE, ["entersPlan", "bypassOn", "planOn", "prompt"]],
  [DEFAULT_MODE, ["bypassOn", "entersPlan", "bypassOff", "planOn", "prompt"]],
  [DEFAULT_MODE, ["planOn", "bypassOn", "restart", "prompt", "prompt"]],
  [DEFAULT_MODE, ["callFails", "planOn", "bypassOn", "prompt"]],
  [DEFAULT_MODE, ["planOn", "bypassOn", "bypassOff", "bypassOn", "approve", "planOn"]],
  [DEFAULT_MODE, ["planOn", "processDies", "startPlanThenBypass", "prompt"]],
  [DEFAULT_MODE, ["bypassOff", "planOn", "entersPlan", "prompt"]],
];

test("the longer orders, with each call answered as made and held", LIMIT, async () => {
  for (const [native, order] of LONGER) {
    for (const held of [false, true]) {
      const { found } = await run(native, held, order);
      assert.deepEqual(found, [], `${native}, held ${held}: ${order.join(", ")}`);
    }
  }
});

test("a removed sender's plan off does not take a folder's own plan away", LIMIT, async () => {
  for (const held of [false, true]) {
    const { world, found } = await run(PLAN_MODE, held, ["removedPlanOff", "prompt"]);
    assert.deepEqual(found, []);
    assert.equal(world.session.process?.mode, PLAN_MODE, `held ${held}`);
  }
});

test("bypass off in a folder that starts in plan leaves plan on", LIMIT, async () => {
  const { world, found } = await run(PLAN_MODE, false, ["bypassOff", "prompt"]);
  assert.deepEqual(found, []);
  assert.equal(world.session.process?.mode, PLAN_MODE);
});
