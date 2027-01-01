/**
 * The wait for the report of a background task: what it leaves awaited, when its timer and its
 * marks change, and in which order a turn's end and a stop read them. At the end, what the part
 * (`ReportWait`) answers and does alone.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Capabilities } from "../../../src/agent/seam.ts";
import type { Reply, RunningList } from "../../../src/chat/seam.ts";
import { LoopReply } from "../../../src/core/reply/loop-card.ts";
import { type TaskEvent, type TurnEnded, TurnRenderer } from "../../../src/core/reply/renderer.ts";
import { INJECTED_TURN_WAIT } from "../../../src/core/sessions/constants.ts";
import { type EndLine, writeEndLines } from "../../../src/core/sessions/end-lines.ts";
import type { Place } from "../../../src/core/sessions/place.ts";
import { ReportWait } from "../../../src/core/sessions/report-wait.ts";
import { TaskBook } from "../../../src/core/sessions/task-book.ts";
import type { Mutex, Task } from "../../../src/core/sessions/tasks.ts";
import { AsyncEvent, FakeClock } from "../../support/fake-clock.ts";
import { PLAIN_CAPABILITIES, PlainAgent, say } from "../../support/plain-agent.ts";
import { until } from "../../support/settle.ts";
import { settle, taskEnded, taskStarted } from "../../support/task-events.ts";
import { prompted, turnEnd } from "./tasking-world.ts";

/** A command of the agent's that runs on after its call, shown on that call's line. */
const command = (taskId: string) =>
  [
    { type: "call_started", callId: taskId, toolName: "run", input: {}, parentCallId: null },
    taskStarted(taskId, { kind: "command", callId: taskId }),
    {
      type: "call_ended",
      callId: taskId,
      isError: false,
      output: "started",
      images: [],
      fileChange: null,
      model: null,
      parentCallId: null,
    },
  ] as const;

/** A plain agent that runs background tasks and scheduled jobs. */
class Looping extends PlainAgent {
  override readonly capabilities: Capabilities = {
    ...PLAIN_CAPABILITIES,
    backgroundTasks: true,
    promptDuringTurn: true,
    scheduledJobs: true,
  };
}

// Today's behaviour, kept as it is: when a new process's task ends while a move to a terminal is
// still writing its ending line, the thread reads idle after the move with that report still to come.
// The state is short (the wait is 30 s at most) and known.
test("a report expected while a move to a terminal writes is still awaited after it", async (t) => {
  const r = await prompted(t);
  const written = new AsyncEvent();
  let ending = false;
  const { feedEnding } = TurnRenderer.prototype;
  t.mock.method(
    TurnRenderer.prototype,
    "feedEnding",
    async function (this: TurnRenderer, ...args: Parameters<TurnRenderer["feedEnding"]>) {
      ending = true;
      await written.wait();
      return feedEnding.apply(this, args);
    },
  );
  const moved = r.session.moveToTerminal();
  try {
    await until("the ending line is on its way", () => ending);

    // The owner writes meanwhile: a whole turn in a new process, whose background task then ends.
    r.agent.next(say("Two."));
    await r.session.submit("two");
    await until("the second turn ended", () => r.agent.sessions.length === 2 && !r.session.busy);
    await settle();
    const second = r.agent.sessions[1];
    second?.emit(taskStarted("b", { kind: "command" }));
    second?.emit(taskEnded("b"));
    await settle();
    assert.equal(r.session.idle, false, "the report is awaited");
  } finally {
    written.set(); // or the close at the test's end waits for ever on the line
  }
  await moved;
  assert.equal(r.session.idle, true);
  assert.equal(r.session.workingAside, true, "the report is still to come");
  await r.w.clock.advance(31);
  await until("the wait for it runs out", () => !r.session.workingAside);
});

test("a close waits for the line of the wait's end, though a turn began meanwhile", async (t) => {
  const r = await prompted(t);
  await r.says(taskStarted("a", { kind: "subagent" }));
  await r.finish();
  const written = new AsyncEvent();
  let writing = false;
  const { feedStep } = TurnRenderer.prototype;
  t.mock.method(
    TurnRenderer.prototype,
    "feedStep",
    async function (this: TurnRenderer, ...args: Parameters<TurnRenderer["feedStep"]>) {
      writing = true;
      await written.wait();
      return feedStep.apply(this, args);
    },
  );
  await r.says(taskEnded("a"));
  try {
    await r.w.clock.advance(31);
    await until("the wait ran out and writes the end", () => writing);

    // The report comes after all: its turn gives the wait up, the line still on its way.
    await r.says({ type: "text", text: "Late report." });
    assert.equal(r.session.busy, true);
    let closed = false;
    const closing = r.session.close("test").then(() => {
      closed = true;
    });
    await settle();
    assert.equal(closed, false, "no write of the session is left behind a close");
    written.set();
    await closing;
  } finally {
    written.set(); // or the close at the test's end waits for ever on the line
  }
});

test("a report due for a task no turn took in leaves an earlier waiting reply open", async (t) => {
  const r = await prompted(t);
  await r.says(...command("first"));
  await r.finish();
  r.agent.next(say("Two."));
  await r.session.submit("two");
  await until("the second prompt is answered", () => !r.session.busy);
  await settle();
  // The first command ends: its report turn writes below, in a reply of its own, and there
  // another command ends that the turn does not take in.
  await r.says(taskEnded("first"), { type: "text", text: "Report of the first." });
  await r.says(...command("third"), taskEnded("third", { foldNamed: true }));
  await r.says(turnEnd(r.plain, "Report of the first."));

  // While that second report is due, the first command's reply is not ended: it is told too.
  r.plain.kill();
  await until("the thread is at rest", () => r.session.idle && !r.session.workingAside);
  await settle();
  const first = r.w.shown(r.ref).find((line) => line.startsWith("Started."));
  assert.match(first ?? "", /the plain process exited/);
});

test("an end whose write fails leaves no report due", async (t) => {
  const r = await prompted(t);
  await r.says(...command("a"));
  await r.finish();
  const { feed } = TurnRenderer.prototype;
  t.mock.method(
    TurnRenderer.prototype,
    "feed",
    async function (this: TurnRenderer, ...args: Parameters<TurnRenderer["feed"]>) {
      if (args[0].type === "task_ended") throw new Error("the chat is gone");
      return feed.apply(this, args);
    },
  );
  await r.says(taskEnded("a"));
  const { reports } = r.session as unknown as { reports: ReportWait };
  assert.equal(reports.due, false, "no line of an end is being written");
});

test("a turn that said nothing keeps the session id its result names", async (t) => {
  const r = await prompted(t);
  await r.finish();
  const kept = () => r.w.state.thread(r.ref.channel, r.ref.thread)?.sessionId;
  await r.says({ ...(turnEnd(r.plain, null) as TurnEnded), sessionId: "session-2" });
  assert.equal(kept(), "session-2");
  for (const sessionId of ["", null]) {
    await r.says({ ...(turnEnd(r.plain, null) as TurnEnded), sessionId });
    assert.equal(kept(), "session-2", "a result that names none leaves it");
  }
});

test("a prompt's turn forgets the report the agent named: the next run is the loop's", async (t) => {
  const agent = new Looping();
  const r = await prompted(t, true, agent);
  await r.says({
    type: "scheduled_jobs",
    jobs: [{ id: "job-1", schedule: "*/10 * * * *", recurring: true, prompt: "check" }],
  });
  await r.finish();
  // A report is named, and the owner's prompt gets its turn first.
  await r.says({ type: "report_started", taskId: "a" });
  agent.next(say("Going on."));
  await r.session.submit("go on");
  await until("the prompt is answered", () => !r.session.busy);
  await settle();

  await r.says({ type: "text", text: "Checked." });
  await r.says(turnEnd(r.plain, "Checked."));
  await until("the run is written", () =>
    r.w.shown(r.ref).some((line) => line.includes("Checked.")),
  );
  const run = r.w.shown(r.ref).find((line) => line.includes("Checked."));
  assert.match(run ?? "", /^Scheduled run · .*run 1/);
});

test("a run is no work of the owner's: its card notes no start for a turn-end message", async (t) => {
  const agent = new Looping();
  const r = await prompted(t, true, agent);
  await r.says({
    type: "scheduled_jobs",
    jobs: [{ id: "job-1", schedule: "*/10 * * * *", recurring: true, prompt: "check" }],
  });
  await r.finish();
  const work = r.session as unknown as { workStartedAt: number | null };
  assert.equal(work.workStartedAt, null, "the owner's turn was told");
  await r.says({ type: "text", text: "Checked." });
  await r.says(turnEnd(r.plain, "Checked."));
  await until("the run is written", () => !r.session.busy);
  await settle();
  assert.equal(work.workStartedAt, null);
});

// A late mark shows only when the agent's end of a task is already on its way to the reader as the
// stop closes the process: marked in time it is the stopped task's, told in the stop's answer; marked
// late it is a task that ended by itself. That window is one microtask wide, so the end is told at
// several distances from the close, and one of them falls in it. A red here with the mark in its
// place means that the window has closed.
test("a stop marks its tasks before the process is closed", async (t) => {
  const answers: string[] = [];
  for (let ticks = 0; ticks < 10; ticks += 1) {
    const r = await prompted(t);
    await r.says(taskStarted("a", { kind: "subagent" }));
    await r.finish();
    // The stop waits for the lock: freeing it closes the process.
    const { connectLock } = r.session as unknown as { connectLock: Mutex };
    const free = await connectLock.acquire();
    const stopping = r.session.stop();
    await settle();
    r.plain.emit(taskEnded("a"));
    for (let tick = 0; tick < ticks; tick += 1) await Promise.resolve();
    free();
    assert.equal(await stopping, true);
    answers.push(...r.session.takeStopEnds());
  }
  assert.ok(
    answers.some((end) => end.includes('Agent "a work" finished')),
    JSON.stringify(answers),
  );
});

test("a stop awaits no report of what the interrupted turn ran", async (t) => {
  const r = await prompted(t);
  // A command the turn still waits for: the stop finds no task in the background to end.
  await r.says(
    { type: "call_started", callId: "c1", toolName: "run", input: {}, parentCallId: null },
    taskStarted("a", { kind: "command", callId: "c1", background: false }),
  );
  r.agent.beforeInterrupt = async () => {
    // The interrupt ends it, and the agent says so before the interrupt answers.
    await r.says({ type: "task_updated", taskId: "a", status: "killed", terminal: true });
    return true;
  };
  assert.equal(await r.session.stop(), true);
  await until("the turn ended", () => !r.session.busy);
  await settle();
  assert.equal(r.session.workingAside, false, "the thread reads at rest");
  assert.equal(r.session.restartHold, "", "and holds no restart");
});

test("a turn that did not end well waits for no report of a task that ended inside it", async (t) => {
  const awaitedAfter = async (ending: "done" | "error") => {
    const r = await prompted(t);
    await r.says(...command("a"), taskEnded("a", { foldNamed: true }));
    await r.says({ ...(turnEnd(r.plain, "Started.") as TurnEnded), startedBy: "owner", ending });
    await until("the turn ended", () => !r.session.busy);
    await settle();
    return r.session.workingAside;
  };
  assert.equal(await awaitedAfter("done"), true, "one that ended well does wait for it");
  assert.equal(await awaitedAfter("error"), false);
});

// The part alone, driven through its methods. What the part keeps to itself is read and never set.

/** The state and the queries of the part that a test reads. */
interface Inner {
  readonly expiry: Task | null;
  readonly expiring: ReadonlySet<Task>;
  readonly taskReplies: ReadonlyMap<string, TurnRenderer>;
  readonly resting: ReadonlySet<TurnRenderer>;
  readonly unfolded: ReadonlyMap<string, unknown>;
  readonly unreported: ReadonlyMap<string, number>;
  readonly opening: ReadonlyArray<readonly [string, EndLine]> | null;
  readonly ended: ReadonlyArray<readonly [string, EndLine]>;
  readonly endedAhead: ReadonlyArray<readonly [string, EndLine]>;
  endsTold(): ReadonlyArray<readonly [string, EndLine]>;
  trackedAndUnfolded(): TurnRenderer[];
  stillOwed(renderer: TurnRenderer): boolean;
  lineReply(taskId: string): TurnRenderer | null;
  replyShowing(taskId: string): TurnRenderer | null;
}

const inner = (reports: ReportWait): Inner => reports as unknown as Inner;

/**
 * The wait of a session the test stands for, with the renderer of its running turn when one is
 * set. `calls` is what it did to the thread and to the replies made by `fake`; a sleep ends when
 * `elapse` crosses it.
 */
function waitOf(capabilities: Partial<Capabilities> = {}) {
  const clock = new FakeClock();
  const turn: { running?: TurnRenderer } = {};
  const calls: string[] = [];
  const prompt = { owed: false };
  const session = { closed: false };
  /** Whether a report was expected, each time the thread's status was shown. */
  const told: boolean[] = [];
  const place = {
    deps: {
      agent: {
        capabilities: {
          ...PLAIN_CAPABILITIES,
          backgroundTasks: true,
          foldedNotifications: true,
          ...capabilities,
        },
      },
      clock,
    },
    previews: { described: () => null },
    thread: {
      showRunning: (list: RunningList | null) => calls.push(`running ${list?.lines.length ?? 0}`),
    },
  } as unknown as Place;
  const book = new TaskBook(place);
  const reports: ReportWait = new ReportWait(place, book, {
    activeRenderer: () => turn.running,
    showThreadStatus: () => told.push(reports.expected),
    reply: (renderer) => (renderer as unknown as { reply: Reply }).reply,
    trackLanding: () => {},
    reactDoneIfIdle: async (_signal, change) => {
      calls.push(change?.byOwner ? "done? by the owner" : "done?");
    },
    promptOwed: ({ certain }) => certain === true && prompt.owed,
    anyOwed: () => prompt.owed,
    newReply: () => ({}) as Reply,
    newRenderer: () => fake(calls, "new"),
    worksIn: () => {},
    idleTimerCheck: () => {},
    closedFlag: () => session.closed,
  });
  return { reports, book, clock, turn, calls, prompt, session, told };
}

/** Lets the timers of the wait reach their sleep, then crosses it. */
async function elapse(clock: FakeClock): Promise<void> {
  await settle();
  await clock.advance(INJECTED_TURN_WAIT);
}

/**
 * A reply as the wait reads and closes it: `running` are its tasks, `shown` those it only shows,
 * `lined` those with a line in it that still runs, `lineless` those with none, `waited` the
 * agents a call of it waits for, `last` whether nothing sits below it.
 */
function fake(
  calls: string[],
  name: string,
  {
    running = [],
    shown = [],
    lined = [],
    lineless = [],
    waited = [],
    last = true,
  }: {
    readonly running?: readonly string[];
    readonly shown?: readonly string[];
    readonly lined?: readonly string[];
    readonly lineless?: readonly string[];
    readonly waited?: readonly string[];
    readonly last?: boolean;
  } = {},
): TurnRenderer {
  const does = (what: string) => async () => {
    calls.push(`${what} ${name}`);
  };
  const renderer = {
    runningTasks: running,
    backgroundTasks: running,
    closedOut: false,
    shows: (taskId: string) => shown.includes(taskId),
    inBackground: (taskId: string) => lined.includes(taskId),
    lineless: (taskId: string) => lineless.includes(taskId),
    waitedAgent: (taskId: string) => waited.includes(taskId),
    nests: () => false,
    takePromoted: () => [],
    cutTask: (taskId: string) => calls.push(`cut ${name} ${taskId}`),
    feedLine: async (text: string) => {
      calls.push(`line ${name} ${text}`);
    },
    close: does("close"),
    closeOut: async () => {
      calls.push(`end ${name}`);
      renderer.closedOut = true;
      return true;
    },
    stopRunning: does("stop"),
    taskTitle: () => null,
    reply: { last, rest: () => calls.push(`rest ${name}`), settle: does("settle") },
  };
  return renderer as unknown as TurnRenderer;
}

/** A reply the wait only reads: the tasks whose lines still run, and those it only shows. */
const replyWith = (running: readonly string[] = [], shown: readonly string[] = []) =>
  fake([], "read", { running, shown });

const endLine = (text: string): EndLine => ({ text, card: null, step: null });

/** The line of the end of a task the session holds no record of. */
const lineOf = (taskId: string) => `✓ Task "${taskId}" finished`;

/** `reply` tracked for `taskId`, as the call of it that started the task leaves it. */
const track = (reports: ReportWait, taskId: string, reply: TurnRenderer) =>
  reports.fedCall(taskStarted(taskId), reply);

/** The facts of a task that was not stopped and waits on nothing of its own. */
const RUNNING = { stopped: false, waiting: false };

/** The end of `taskId` said with no notification yet: it is counted on, on a timer of its own. */
const over = (reports: ReportWait, taskId: string) =>
  reports.endTask({ type: "task_updated", taskId, status: "completed", terminal: true }, RUNNING);

/** The notification of `taskId` with no turn running: it is waiting for a report's turn. */
const notice = (reports: ReportWait, taskId: string) => reports.endTask(taskEnded(taskId), RUNNING);

/** `taskId` ends inside the turn of `reply`, which shows its line and has not taken the end. */
function endInTurn(fx: ReturnType<typeof waitOf>, taskId: string, reply: TurnRenderer): void {
  const before = fx.turn.running;
  fx.turn.running = reply;
  fx.reports.sayEnd(taskEnded(taskId, { foldNamed: true }));
  fx.turn.running = before;
}

const taskIds = (ends: ReadonlyArray<readonly [string, EndLine]>) => ends.map(([taskId]) => taskId);

/** The wait's two flags, `atRest` and `expected`, as the names of its states read them. */
const flags = (reports: ReportWait) => [reports.atRest, reports.expected];
const AT_REST = [true, false];
const EXPECTED = [false, true];
const UNDER_WAY = [false, false];

test("a task's notification is counted on until the wait for it has passed", () => {
  const { reports, clock } = waitOf();
  assert.equal(reports.reporting, false);
  over(reports, "old");
  clock.now = INJECTED_TURN_WAIT - 1;
  assert.equal(reports.reporting, true);
  clock.now = INJECTED_TURN_WAIT;
  assert.equal(reports.reporting, false, "at the limit it is counted on no more");
  over(reports, "young");
  assert.equal(reports.reporting, true, "one still counted on is enough");
});

test("the wait is at rest until it is cleared, and its wait ends with the rest or a cancel", async () => {
  const { reports } = waitOf();
  const { signal } = new AbortController();
  assert.equal(reports.atRest, true);
  reports.turnStarts(true);
  assert.equal(reports.atRest, false);
  let rested = false;
  const waiting = reports.untilRest(signal).then(() => {
    rested = true;
  });
  await settle();
  assert.equal(rested, false);
  reports.rest();
  await waiting;
  reports.turnStarts(true);
  const cancel = new AbortController();
  const cancelled = assert.rejects(reports.untilRest(cancel.signal), /given up/);
  cancel.abort(new Error("given up"));
  await cancelled;
});

test("a report is due while one is expected, was put off, or waits for the line of an end", () => {
  const due = (set: (reports: ReportWait) => void) => {
    const { reports } = waitOf();
    set(reports);
    return [reports.due, reports.expected];
  };
  assert.deepEqual(
    due(() => {}),
    [false, false],
  );
  assert.deepEqual(
    due((reports) => reports.expectInjectedTurn()),
    [true, true],
  );
  assert.deepEqual(
    due((reports) => {
      reports.expectInjectedTurn();
      reports.promptFirst();
      reports.turnStarts(false);
    }),
    [true, false],
  );
  assert.deepEqual(
    due((reports) => reports.feedBegins(taskEnded("a"), false)),
    [true, false],
  );
});

test("a turn with no prompt may be a run only when nothing of a report is left", async () => {
  assert.equal(waitOf().reports.nothingDue, true);
  type Setup = (fx: ReturnType<typeof waitOf>) => unknown;
  const left: ReadonlyArray<readonly [string, Setup]> = [
    [
      "a report was given up on",
      async ({ reports, clock }) => {
        reports.expectInjectedTurn();
        await elapse(clock);
      },
    ],
    ["a report is expected", ({ reports }) => reports.expectInjectedTurn()],
    ["the agent named a task", ({ reports }) => reports.nameReport("a")],
    ["an end is told", ({ reports }) => reports.sayEnd(taskEnded("a"))],
    [
      "ends are set aside for the turn",
      ({ reports }) => {
        reports.sayEnd(taskEnded("a"));
        reports.turnAnnounced();
      },
    ],
    ["an event is held", ({ reports }) => reports.holdTask(taskStarted("a"), false)],
    [
      "an end waits for a prompt's reply",
      ({ reports }) => {
        reports.sayEnd(taskEnded("a"));
        reports.openPrompt();
      },
    ],
  ];
  for (const [what, set] of left) {
    const fx = waitOf();
    await set(fx);
    assert.equal(fx.reports.nothingDue, false, what);
  }
});

test("a named task, a waiting notification and a stopped task are told as such", () => {
  const { reports } = waitOf();
  const told = () => [reports.reportNamed, reports.noticeWaits, reports.isStopped("a")];
  assert.deepEqual(told(), [false, false, false]);
  reports.nameReport("a");
  assert.deepEqual(told(), [true, false, false]);
  notice(reports, "b");
  assert.deepEqual(told(), [true, true, false]);
  reports.markStopped(["a"]);
  assert.deepEqual(told(), [true, true, true]);
});

test("the ends told are those set aside for the turn that began, then those told since", () => {
  const { reports } = waitOf();
  reports.sayEnd(taskEnded("early"));
  assert.deepEqual(taskIds(inner(reports).endsTold()), ["early"]);
  reports.turnAnnounced();
  reports.sayEnd(taskEnded("late"));
  const told = inner(reports).endsTold() as Array<readonly [string, EndLine]>;
  assert.deepEqual(taskIds(told), ["early", "late"]);
  told.length = 0;
  assert.equal(inner(reports).endsTold().length, 2, "a copy: emptying it takes no end away");
});

test("a task's reply is the one that holds it, and the two fallbacks differ", () => {
  const { reports, turn } = waitOf();
  const holds = replyWith([], []);
  const showsIt = replyWith([], ["shown", "held"]);
  track(reports, "other", showsIt);
  track(reports, "held", holds);
  assert.equal(
    inner(reports).replyShowing("held"),
    holds,
    "the reply that holds it, not one that shows it",
  );
  assert.equal(inner(reports).replyShowing("shown"), showsIt);
  assert.equal(inner(reports).replyShowing("none"), null);
  assert.equal(inner(reports).lineReply("held"), holds);
  assert.equal(
    inner(reports).lineReply("shown"),
    null,
    "a reply that only shows it keeps no line of it",
  );
  turn.running = replyWith();
  assert.equal(inner(reports).lineReply("shown"), turn.running);
  assert.equal(inner(reports).lineReply("held"), holds);
  assert.equal(inner(reports).replyShowing("none"), null, "the running turn does not stand in");
});

test("a task of a call inside another call is fed to the reply that holds the call, and no more", () => {
  const { reports, turn, calls } = waitOf();
  const nesting = (name: string) => {
    const reply = fake(calls, name);
    const holds = { nests: false };
    Object.assign(reply, {
      nests: () => holds.nests,
      feed: async () => {
        calls.push(`fed ${name}`);
      },
    });
    return { reply, holds };
  };
  const other = nesting("other");
  const running = nesting("running");
  const tracked = nesting("tracked");
  track(reports, "other", other.reply);
  turn.running = running.reply;
  running.holds.nests = true;
  calls.length = 0;
  assert.equal(reports.sayEnd(taskEnded("a")).facts, null, "the running turn's reply takes it");
  track(reports, "held", tracked.reply);
  tracked.holds.nests = true;
  calls.length = 0;
  assert.equal(reports.sayEnd(taskEnded("a")).facts, null);
  assert.deepEqual(calls, ["fed tracked"], "a tracked reply comes before the running one");
  running.holds.nests = false;
  tracked.holds.nests = false;
  assert.notEqual(reports.sayEnd(taskEnded("a")).facts, null);
});

test("the replies are told once each, however many of their tasks are tracked", () => {
  const { reports } = waitOf();
  const reply = replyWith();
  track(reports, "a", reply);
  track(reports, "b", reply);
  assert.deepEqual([...reports.replies()], [reply]);
});

test("a stop ends the tasks that outlived their turn and the running turn's, each once", () => {
  const set = (capabilities: Partial<Capabilities>) => {
    const { reports, turn } = waitOf(capabilities);
    track(reports, "a", replyWith(["a"]));
    track(reports, "over", replyWith());
    turn.running = replyWith(["a", "c"]);
    return reports;
  };
  assert.deepEqual(set({}).toStop(), ["a", "c"]);
  assert.deepEqual(set({}).runningTaskIds({ outlived: true }), ["a"]);
  assert.deepEqual(set({ backgroundTasks: false }).toStop(), [], "no task outlives a turn");
});

test("the timers of the wait are a copy: the one of the wait, then those of the tasks", async () => {
  const { reports } = waitOf();
  over(reports, "a");
  over(reports, "b");
  const [first, second] = [...inner(reports).expiring];
  assert.deepEqual(reports.timers(), [first, second]);
  reports.expectInjectedTurn();
  const expiry = inner(reports).expiry;
  const timers = reports.timers();
  first?.cancel();
  second?.cancel();
  await settle();
  assert.equal(inner(reports).expiring.size, 0, "a timer that ends leaves the set");
  assert.deepEqual(timers, [expiry, first, second]);
  expiry?.cancel();
});

test("a reply whose task still runs rests; one with none, or a forced one, ends at once", async () => {
  const { reports, calls } = waitOf();
  await reports.closeReply(fake(calls, "b"));
  assert.deepEqual(calls.splice(0), ["running 0", "close b", "end b"]);
  const waits = fake(calls, "a", { running: ["t"] });
  await reports.closeReply(waits);
  assert.equal(inner(reports).taskReplies.get("t"), waits);
  assert.deepEqual([...inner(reports).resting], [waits]);
  assert.deepEqual(calls.splice(0), ["running 1", "close a", "rest a"]);
  await reports.closeReply(waits, { force: true });
  assert.deepEqual(calls, ["running 1", "close a", "end a"]);
});

test("the thread's last reply waits while a reply above it is owed a task's end", () => {
  const { reports, calls } = waitOf();
  const above = fake(calls, "a", { running: ["t"], last: false });
  const last = fake(calls, "b");
  track(reports, "t", above);
  assert.equal(inner(reports).stillOwed(last), true);
  assert.equal(
    inner(reports).stillOwed(fake(calls, "c", { last: false })),
    false,
    "only the last waits",
  );
  // A reply owed only the report of a task that ended inside its turn counts as well.
  const fx = waitOf();
  const inside = fake(calls, "d", { last: false, lined: ["u"] });
  endInTurn(fx, "u", inside);
  assert.equal(inner(fx.reports).stillOwed(last), true);
  assert.equal(inner(fx.reports).stillOwed(inside), true);
  Object.assign(inside, { closedOut: true });
  assert.equal(inner(fx.reports).stillOwed(last), false, "one that ended is owed nothing more");
  track(fx.reports, "t", above);
  assert.deepEqual(
    inner(fx.reports).trackedAndUnfolded(),
    [above, inside],
    "the tracked ones first",
  );
});

test("a sweep leaves the replies while a report is expected or its wait is under way", async () => {
  const { reports, calls, turn } = waitOf();
  turn.running = fake(calls, "b");
  track(reports, "t", fake(calls, "a"));
  track(reports, "u", turn.running);
  calls.length = 0;
  reports.expectInjectedTurn();
  reports.rest();
  await reports.sweepClosedOut();
  assert.deepEqual(calls, [], "a report is expected, though the wait reads at rest");
  reports.turnStarts(true);
  await reports.sweepClosedOut();
  assert.deepEqual(calls, [], "the wait is under way");
  reports.rest();
  await reports.sweepClosedOut();
  assert.deepEqual(calls, ["end a"], "the running turn's reply is not the sweep's to end");
});

test("a lost process's tasks go before any wait, and the list is empty before a reply ends", async (t) => {
  const fx = waitOf();
  const { reports, calls, book, turn } = fx;
  const reply = fake(calls, "a", { running: ["t"], lined: ["t"] });
  await reports.closeReply(reply); // rests, owed its running task
  reports.sayEnd(taskEnded("t"));
  reports.openPrompt();
  reports.sayEnd(taskEnded("t"));
  reports.turnAnnounced();
  reports.sayEnd(taskEnded("t"));
  notice(reports, "other");
  over(reports, "t");
  endInTurn(fx, "t", reply);
  reports.markStopped(["t"]);
  assert.equal(turn.running, undefined);
  assert.deepEqual(
    [inner(reports).resting.size, inner(reports).endedAhead.length, inner(reports).ended.length],
    [1, 1, 1],
    "there is something of each to lose",
  );
  calls.length = 0;
  t.mock.method(book, "clear", () => calls.push("book cleared"));
  const ending = reports.stopTaskReplies();
  // Read in the stretch of the call: only the first reply's stop has begun.
  assert.deepEqual(calls, ["book cleared", "stop a"]);
  assert.deepEqual(
    [
      inner(reports).trackedAndUnfolded(),
      inner(reports).resting.size,
      inner(reports).endsTold(),
      inner(reports).endedAhead,
    ],
    [[], 0, [], []],
  );
  assert.deepEqual(
    [inner(reports).unreported.size, reports.noticeWaits, reports.isStopped("t")],
    [0, false, false],
  );
  await ending;
  assert.deepEqual(calls, ["book cleared", "stop a", "running 0", "end a", "settle a"]);
});

test("giving up on a task's notification ends the reply it held open", async () => {
  const { reports, calls, clock } = waitOf();
  track(reports, "t", fake(calls, "a"));
  over(reports, "t");
  calls.length = 0;
  await elapse(clock);
  assert.equal(inner(reports).unreported.size, 0);
  assert.deepEqual(calls, ["end a", "done?"]);
});

test("a cut task awaits no report; a marked one still does, until the reports are dropped", () => {
  const { reports, calls } = waitOf();
  track(reports, "a", fake(calls, "r"));
  for (const taskId of ["a", "b", "c"]) over(reports, taskId);
  calls.length = 0;
  const state = (taskId: string) => [
    reports.isStopped(taskId),
    inner(reports).unreported.has(taskId),
  ];
  reports.drawCut("a");
  assert.deepEqual(state("a"), [false, true], "drawn only");
  reports.cutTask("a");
  assert.deepEqual(state("a"), [true, false]);
  assert.deepEqual(calls, ["cut r a", "cut r a"]);
  reports.markStopped(["b"]);
  assert.deepEqual(state("b"), [true, true]);
  reports.dropReports();
  assert.deepEqual(
    [state("b"), state("c")],
    [
      [true, false],
      [true, false],
    ],
  );
});

test("the answer to a stop carries the end lines left since it began, once", () => {
  const { reports, calls } = waitOf();
  // An agent the stop ended, whose line is in a tracked reply and which no turn is left to say.
  const stopAgent = (taskId: string) => {
    reports.sayEnd(taskStarted(taskId, { kind: "subagent" }));
    track(reports, taskId, fake(calls, taskId, { lined: [taskId] }));
    reports.markStopped([taskId]);
    reports.sayEnd(taskEnded(taskId));
  };
  stopAgent("earlier");
  reports.stopBegins();
  stopAgent("this");
  assert.deepEqual(reports.takeStopEnds(), ['✓ Agent "this work" finished']);
  assert.deepEqual(reports.takeStopEnds(), []);
});

test("a process given up takes the wait with it and leaves its timer", (t) => {
  const fx = waitOf();
  const { reports, calls } = fx;
  reports.expectInjectedTurn();
  const expiry = inner(reports).expiry as Task;
  const cancel = t.mock.method(expiry, "cancel");
  reports.promptFirst();
  notice(reports, "n");
  endInTurn(fx, "t", fake(calls, "a", { lined: ["t"] }));
  assert.deepEqual(
    [reports.expected, reports.due, reports.noticeWaits, inner(reports).unfolded.size],
    [true, true, true, 1],
  );
  reports.forgetWait();
  assert.deepEqual(
    [reports.expected, reports.due, reports.noticeWaits, inner(reports).unfolded.size],
    [false, false, false, 0],
  );
  assert.equal(inner(reports).expiry, expiry);
  assert.equal(cancel.mock.callCount(), 0);
});

test("dropped prompts' end lines go into their replies, or to the note with no reply", async () => {
  const { reports, calls, prompt } = waitOf();
  const gone = fake(calls, "b");
  track(reports, "x", fake(calls, "a"));
  track(reports, "y", gone);
  Object.assign(gone, { closedOut: true });
  for (const taskId of ["x", "y", "z"]) reports.sayEnd(taskEnded(taskId));
  reports.openPrompt();
  calls.length = 0;
  prompt.owed = true;
  assert.deepEqual(reports.partitionEndedAhead(), [new Map(), []]);
  assert.equal(inner(reports).endedAhead.length, 3, "a prompt still waits: its reply says them");
  prompt.owed = false;
  const [inPlace, stranded] = reports.partitionEndedAhead();
  assert.deepEqual(
    stranded.map((line) => line.text),
    [lineOf("y"), lineOf("z")],
  );
  assert.equal(inner(reports).endedAhead.length, 0);
  await reports.writeInPlace(inPlace);
  assert.deepEqual(calls, [`line a ${lineOf("x")}`, "end a", "end b"]);
});

test("a report expected takes the rest away and arms a timer, a new one only past the last", async () => {
  const { reports } = waitOf();
  reports.expectInjectedTurn();
  const first = inner(reports).expiry;
  reports.expectInjectedTurn();
  assert.deepEqual(flags(reports), EXPECTED);
  assert.equal(inner(reports).expiry, first, "the one that runs is kept");
  first?.cancel();
  await first?.settled();
  reports.expectInjectedTurn();
  assert.notEqual(inner(reports).expiry, first, "one that ended counts no more");
  inner(reports).expiry?.cancel();
});

test("the wait's timer gives the report up only while no turn runs", async () => {
  const { reports, turn, clock } = waitOf();
  turn.running = replyWith();
  reports.expectInjectedTurn();
  await elapse(clock);
  assert.deepEqual(flags(reports), EXPECTED);
  turn.running = undefined;
  reports.expectInjectedTurn();
  await elapse(clock);
  assert.deepEqual(flags(reports), AT_REST);
});

test("a turn that starts takes the report expected, and holds the next prompt only when told", async (t) => {
  const { reports, clock } = waitOf();
  reports.expectInjectedTurn();
  await elapse(clock); // a report is given up on
  reports.expectInjectedTurn();
  const timer = inner(reports).expiry as Task;
  const cancel = t.mock.method(timer, "cancel");
  reports.turnStarts(false);
  assert.deepEqual(flags(reports), UNDER_WAY);
  assert.equal(cancel.mock.callCount(), 1);
  assert.equal(inner(reports).expiry, timer, "the cancelled timer stays in its field");
  assert.equal(reports.nothingDue, true, "no report is given up on since this turn");

  const turnOn = (blocks: boolean) => {
    const { reports: rested } = waitOf();
    rested.turnStarts(blocks);
    return flags(rested);
  };
  assert.deepEqual([turnOn(false), turnOn(true)], [AT_REST, UNDER_WAY]);
});

test("rest lets the next prompt go and leaves a report expected; a lost process does not rest", () => {
  const { reports } = waitOf();
  reports.expectInjectedTurn();
  inner(reports).expiry?.cancel();
  reports.forgetWait();
  assert.deepEqual(flags(reports), UNDER_WAY);
  reports.rest();
  assert.deepEqual(flags(reports), AT_REST);
  reports.expectInjectedTurn();
  reports.rest();
  assert.deepEqual(flags(reports), [true, true]);
  inner(reports).expiry?.cancel();
});

test("a prompt's turn taken while a report is expected has it awaited again, once", () => {
  const { reports } = waitOf();
  reports.promptFirst();
  assert.equal(reports.takeReportDue(), false, "none was expected");
  reports.expectInjectedTurn();
  reports.promptFirst();
  reports.turnStarts(false);
  assert.equal(reports.due, true);
  assert.deepEqual([reports.takeReportDue(), reports.takeReportDue()], [true, false]);
});

test("a report's turn opens with the ends set aside for it, in the reply of their task", () => {
  const fx = waitOf();
  const { reports, calls } = fx;
  const reply = fake(calls, "a", { lined: ["u"] });
  track(reports, "early", reply);
  reports.sayEnd(taskEnded("early"));
  reports.turnAnnounced();
  reports.sayEnd(taskEnded("late"));
  endInTurn(fx, "u", reply);
  notice(reports, "n");
  const [ends, target, aside] = reports.openReport();
  assert.deepEqual(
    ends.map((line) => line.text),
    [lineOf("early")],
  );
  assert.equal(target, reply);
  assert.equal(aside, true);
  assert.deepEqual(taskIds(inner(reports).endsTold()), ["late"], "told since: the next turn's");
  assert.deepEqual([reports.noticeWaits, inner(reports).unfolded.size], [false, 0]);
  assert.deepEqual(reports.openReport()[0].length, 1, "with none set aside, all told so far");
  assert.deepEqual(inner(reports).endsTold(), []);
});

test("a prompt's turn forgets the named task and takes the ends told into its reply", async () => {
  const { reports, calls } = waitOf();
  reports.sayEnd(taskEnded("kept"));
  reports.openPrompt();
  reports.nameReport("a");
  reports.sayEnd(taskEnded("early"));
  reports.turnAnnounced();
  reports.sayEnd(taskEnded("late"));
  reports.openPrompt();
  assert.equal(reports.reportNamed, false);
  assert.deepEqual(inner(reports).endsTold(), []);
  assert.deepEqual(taskIds(inner(reports).endedAhead), ["early", "late", "kept"]);
  const writing = reports.writeAhead(fake(calls, "a"));
  assert.equal(inner(reports).endedAhead.length, 0);
  await writing;
  assert.deepEqual(calls, [`line a ${lineOf("early")}\n${lineOf("late")}\n${lineOf("kept")}`]);
});

/** How many microtasks pass before `promise` settles. */
async function microtasks(promise: Promise<unknown>): Promise<number> {
  let settled = false;
  void promise.then(() => {
    settled = true;
  });
  let ticks = 0;
  for (; !settled && ticks < 100; ticks += 1) await null;
  return ticks;
}

test("the ends kept for a turn are written with no wait added", async () => {
  const { reports, calls } = waitOf();
  reports.sayEnd(taskEnded("a"));
  reports.openPrompt();
  const direct = await microtasks(writeEndLines(fake(calls, "a"), [endLine(lineOf("a"))]));
  assert.equal(await microtasks(reports.writeAhead(fake(calls, "a"))), direct);
});

test("the events held for the next reply are given once", () => {
  const { reports } = waitOf();
  const event = taskStarted("a");
  reports.holdTask(event, false);
  assert.deepEqual([reports.takeHeldEvents(), reports.takeHeldEvents()], [[event], []]);
});

test("a task's event between turns is held, its report expected before the thread is told", () => {
  const holds = (event: TaskEvent, stopped: boolean, capabilities: Partial<Capabilities> = {}) => {
    const { reports, told } = waitOf(capabilities);
    reports.holdTask(event, stopped);
    inner(reports).expiry?.cancel();
    return [reports.takeHeldEvents().length, reports.expected, told];
  };
  const end = taskEnded("a");
  assert.deepEqual(holds(end, false), [1, true, [true]]);
  assert.deepEqual(holds(end, true), [1, false, []], "a stopped task gets no report");
  assert.deepEqual(holds(taskStarted("a"), false), [1, false, []]);
  assert.deepEqual(holds(end, false, { backgroundTasks: false }), [0, false, []]);

  const { reports, told, prompt } = waitOf();
  prompt.owed = true;
  reports.holdTask(end, false);
  assert.deepEqual([reports.expected, told], [false, [false]], "the prompt's turn carries it");
});

test("the agent names the task of its next turn only while no turn runs", () => {
  const { reports, turn } = waitOf();
  turn.running = replyWith();
  reports.nameReport("a");
  assert.equal(reports.reportNamed, false);
  turn.running = undefined;
  reports.nameReport("a");
  assert.equal(reports.reportNamed, true);
});

test("the ends told are set aside for a turn of the agent's own, once, and not for a prompt's", () => {
  const { reports, prompt } = waitOf();
  reports.turnAnnounced();
  assert.equal(inner(reports).opening, null, "nothing told: nothing to set aside");
  reports.sayEnd(taskEnded("a"));
  prompt.owed = true;
  reports.turnAnnounced();
  assert.equal(inner(reports).opening, null);
  prompt.owed = false;
  reports.turnAnnounced();
  reports.sayEnd(taskEnded("b"));
  reports.turnAnnounced();
  assert.deepEqual(
    [taskIds(inner(reports).opening ?? []), taskIds(inner(reports).ended)],
    [["a"], ["b"]],
  );
});

test("an end told after its turn began expects a report once that turn is over", () => {
  const { reports } = waitOf();
  reports.turnOver();
  assert.deepEqual(flags(reports), AT_REST);
  reports.sayEnd(taskEnded("a"));
  reports.turnOver();
  inner(reports).expiry?.cancel();
  assert.deepEqual(flags(reports), EXPECTED);
});

test("a turn that said nothing ends the wait, unless a task it left is still to report", async (t) => {
  const fx = waitOf();
  const { reports, calls } = fx;
  reports.expectInjectedTurn();
  const timer = inner(reports).expiry as Task;
  const cancel = t.mock.method(timer, "cancel");
  // A command's end, which its line says: one with words is said by the turn (`saidNothing`).
  track(reports, "a", fake([], "a", { lined: ["a"] }));
  reports.sayEnd(taskStarted("a", { kind: "command" }));
  reports.sayEnd(taskEnded("a"));
  assert.equal(inner(reports).ended[0]?.[1].text, "");
  calls.length = 0;
  reports.nameReport("a");
  notice(reports, "n");
  await reports.nothingReported();
  assert.deepEqual(flags(reports), AT_REST);
  assert.equal(cancel.mock.callCount(), 1);
  assert.equal(inner(reports).expiry, null);
  assert.deepEqual(
    [inner(reports).endsTold(), reports.reportNamed, reports.noticeWaits],
    [[], false, false],
  );
  assert.deepEqual(calls.splice(0), ["done?"]);

  // Two tasks ended inside earlier turns and the turn names none: it settles the oldest.
  const reply = fake(calls, "r", { lined: ["u", "v"] });
  endInTurn(fx, "u", reply);
  endInTurn(fx, "v", reply);
  await reports.nothingReported();
  for (const armed of reports.timers()) armed.cancel();
  assert.deepEqual([...inner(reports).unfolded.keys()], ["v"]);
  assert.deepEqual(flags(reports), EXPECTED);
  assert.equal(inner(reports).taskReplies.get("v"), reply, "tracked for the sweep");
  assert.deepEqual(calls, ["done?"]);
});

test("giving the wait up ends its timers, and answers a wait only when a report was expected", async (t) => {
  const { reports, calls } = waitOf();
  // A timer of the wait with no report expected: the turn that took the report cancelled it.
  reports.expectInjectedTurn();
  reports.turnStarts(false);
  over(reports, "t");
  const [ofWait, ofTask] = reports.timers() as [Task, Task];
  const cancelled = [t.mock.method(ofTask, "cancel"), t.mock.method(ofWait, "cancel")];
  const counts = () => cancelled.map((cancel) => cancel.mock.callCount());
  notice(reports, "z");
  assert.equal(reports.giveUp(), null);
  assert.deepEqual(counts(), [1, 0]);
  assert.deepEqual([reports.noticeWaits, reports.isStopped("t")], [false, true]);
  assert.deepEqual(calls, [], "the caller sweeps");

  reports.expectInjectedTurn();
  const notComing = reports.giveUp();
  assert.ok(notComing instanceof Promise);
  assert.deepEqual(counts(), [2, 1]);
  await notComing;
  assert.deepEqual(flags(reports), AT_REST);
  assert.deepEqual(calls, ["done? by the owner"]);
});

test("a report given up is under way while its line is written, then at rest", async () => {
  const { reports, calls, clock } = waitOf();
  const reply = fake(calls, "a");
  const writing: boolean[][] = [];
  Object.assign(reply, {
    feedLine: async (line: string) => {
      writing.push(flags(reports));
      calls.push(`line a ${line}`);
    },
  });
  track(reports, "t", reply);
  reports.sayEnd(taskEnded("t"));
  calls.length = 0;
  reports.expectInjectedTurn();
  await elapse(clock);
  assert.deepEqual(writing, [UNDER_WAY]);
  assert.deepEqual(flags(reports), AT_REST);
  assert.equal(reports.nothingDue, false, "a turn that comes may be that report, late");
  assert.deepEqual(calls, [`line a ${lineOf("t")}`, "end a", "done?"]);
});

test("a wait given up arms again for a report expected meanwhile, unless the session is closed", async () => {
  for (const { closed, fails } of [
    { closed: false, fails: false },
    { closed: false, fails: true },
    { closed: true, fails: false },
  ]) {
    const { reports, calls, session } = waitOf();
    session.closed = closed;
    reports.expectInjectedTurn();
    const waiting = inner(reports).expiry;
    const reply = fake(calls, "a");
    // A task ends while the sweep ends the reply: the wait at hand has not ended, so no timer of
    // its own is armed for that report. Once only, so that a mistake here fails and does not spin.
    let ends = 0;
    Object.assign(reply, {
      closeOut: async () => {
        if (ends++ > 0) return true;
        reports.expectInjectedTurn();
        if (fails) throw new Error("the chat is gone");
        return true;
      },
    });
    track(reports, "t", reply);
    const notComing = reports.giveUp() as Promise<void>;
    if (fails) await assert.rejects(notComing, /the chat is gone/);
    else await notComing;
    const what = `closed: ${closed}, the sweep fails: ${fails}`;
    assert.deepEqual(flags(reports), EXPECTED, what);
    assert.equal(inner(reports).expiry === waiting, closed, what);
    inner(reports).expiry?.cancel();
  }
});

test("the line of an end between turns is due while it is written, and of no other end", () => {
  const { reports, turn } = waitOf();
  const ending = reports.feedBegins(taskEnded("a"), false);
  assert.deepEqual([ending, reports.due], [true, true]);
  reports.feedOver(reports.feedBegins(taskEnded("b"), true));
  assert.equal(reports.due, true, "an end that was none takes nothing away");
  reports.feedOver(ending);
  assert.equal(reports.due, false);
  assert.equal(reports.feedBegins(taskEnded("a"), true), false, "a stopped task gets no report");
  assert.equal(reports.feedBegins(taskStarted("a"), false), false, "no end");
  turn.running = replyWith();
  assert.equal(reports.feedBegins(taskEnded("a"), false), false, "the turn takes it");
  assert.equal(reports.due, false);
});

test("a report is expected before the chat is told the task no longer runs, and not once a turn runs", () => {
  const between = waitOf();
  const reply = fake(between.calls, "a");
  track(between.reports, "t", reply);
  between.told.length = 0;
  const close = between.reports.fedHolder(taskEnded("t"), reply, false);
  assert.equal(close, false, "the report keeps the reply open");
  assert.deepEqual(between.told, [true]);
  inner(between.reports).expiry?.cancel();

  // A turn that began while the reply was fed: no report of the agent's own follows.
  const fed = waitOf();
  assert.equal(fed.reports.feedBegins(taskEnded("t"), false), true);
  fed.turn.running = replyWith();
  assert.equal(fed.reports.fedHolder(taskEnded("t"), reply, false), true);
  assert.equal(fed.reports.expected, false);
});

test("the reply that holds an ended task closes when nothing is owed to it and no turn writes it", () => {
  const closes = (set: (fx: ReturnType<typeof waitOf>) => TurnRenderer) => {
    const fx = waitOf();
    const holder = set(fx);
    return fx.reports.fedHolder(taskEnded("t"), holder, true);
  };
  assert.equal(
    closes(({ calls }) => fake(calls, "a")),
    true,
  );
  assert.equal(
    closes(({ calls }) => fake(calls, "a", { running: ["u"] })),
    false,
    "one of its tasks still runs",
  );
  assert.equal(
    closes(({ calls, turn }) => {
      turn.running = fake(calls, "a");
      return turn.running;
    }),
    false,
    "the turn closes its own reply",
  );
  assert.equal(
    closes(({ calls, reports }) => {
      reports.turnStarts(true);
      return fake(calls, "a");
    }),
    false,
    "the wait is under way: its report may still render here",
  );
});

test("a task's end with no notification yet is counted once, on a timer that leaves when it ends", async (t) => {
  const { reports, book, calls, clock } = waitOf();
  const reply = fake(calls, "a");
  track(reports, "t", reply);
  assert.equal(over(reports, "t"), reply, "the reply that holds it");
  clock.now = 5;
  over(reports, "t");
  assert.equal(inner(reports).unreported.get("t"), 0, "from the first word of its end");
  assert.equal(inner(reports).expiring.size, 1);
  const updated = { type: "task_updated", taskId: "s", status: "killed", terminal: true } as const;
  reports.endTask(updated, { stopped: true, waiting: false });
  reports.endTask({ ...updated, terminal: false }, RUNNING);
  assert.equal(inner(reports).unreported.has("s"), false, "stopped, or not over");
  const expired = t.mock.method(book, "expired");
  await elapse(clock);
  assert.equal(inner(reports).expiring.size, 0);
  assert.deepEqual(expired.mock.calls[0]?.arguments, ["t"], "its run is given up with it");

  const none = waitOf({ backgroundTasks: false }).reports;
  over(none, "t");
  assert.equal(inner(none).unreported.size, 0, "no task outlives a turn");
});

test("an end between turns waits for its report's turn, and takes the task's count and mark", () => {
  const waits = (stopped: boolean, running: boolean, capabilities: Partial<Capabilities> = {}) => {
    const { reports, turn } = waitOf(capabilities);
    if (running) turn.running = replyWith();
    reports.endTask(taskEnded("t"), { stopped, waiting: false });
    return reports.noticeWaits;
  };
  assert.deepEqual(
    [
      waits(false, false),
      waits(true, false),
      waits(false, true),
      waits(false, false, { backgroundTasks: false }),
    ],
    [true, false, false, false],
  );

  const { reports } = waitOf();
  over(reports, "t");
  reports.markStopped(["t"]);
  reports.endTask(taskEnded("t"), RUNNING);
  assert.deepEqual([inner(reports).unreported.has("t"), reports.isStopped("t")], [false, false]);
});

test("an end inside a turn is written into its reply before the event goes on, when a line is owed", async () => {
  type Fx = ReturnType<typeof waitOf>;
  /** What an end says while a turn runs: whether it is written, and what stays for later. */
  const said = async (
    set: (fx: Fx, reply: TurnRenderer) => unknown,
    shape: Parameters<typeof fake>[2],
    extra: Parameters<typeof taskEnded>[1] = {},
  ) => {
    const fx = waitOf();
    const reply = fake(fx.calls, "r", shape);
    fx.turn.running = reply;
    await set(fx, reply);
    const { write, facts } = fx.reports.sayEnd(taskEnded("a", extra));
    await write;
    assert.notEqual(facts, null);
    return { written: write !== null, calls: fx.calls, fx };
  };
  const agent = ({ reports }: Fx) => reports.sayEnd(taskStarted("a", { kind: "subagent" }));
  const command = ({ reports }: Fx) => reports.sayEnd(taskStarted("a", { kind: "command" }));
  const folds = { foldNamed: true };

  // A task with no line of its own: its end is said where the turn is, and no reply holds it.
  const lineless = await said(() => {}, { lineless: ["a"] });
  assert.deepEqual(lineless.calls, [`line r ${lineOf("a")}`]);
  assert.equal(lineless.fx.reports.endTask(taskEnded("a"), RUNNING), undefined);

  assert.equal((await said(agent, { lined: ["a"] })).written, true, "an agent's end is a line");
  assert.equal((await said(command, { lined: ["a"] })).written, true, "not folded: said here");
  const folded = await said(command, { lined: ["a"] }, folds);
  assert.equal(folded.written, false, "the turn takes the notification");
  assert.equal(inner(folded.fx.reports).unfolded.size, 1);
  const waiting = await said(agent, { waited: ["a"] }, folds);
  assert.equal(waiting.written, true);
  assert.equal(inner(waiting.fx.reports).unfolded.size, 0, "no report follows a waited agent");
  assert.equal((await said(() => {}, {})).written, false, "no line in the reply");
});

test("an end told between turns is kept for its report, or for the waiting message's reply", () => {
  const { reports, prompt, calls } = waitOf();
  track(reports, "c", fake(calls, "r", { lined: ["c"] }));
  reports.sayEnd(taskStarted("c", { kind: "command" }));
  assert.equal(reports.sayEnd(taskEnded("c")).write, null);
  const [, line] = inner(reports).ended[0] ?? [];
  assert.equal(line?.text, "", "the command's line says it");
  assert.equal(line?.said?.in, inner(reports).taskReplies.get("c"));

  prompt.owed = true;
  reports.sayEnd(taskEnded("c"));
  assert.deepEqual(taskIds(inner(reports).endedAhead), ["c"]);
  assert.equal(inner(reports).ended.length, 1);

  // The loop card draws no line that could say it, so the end keeps its words.
  const run = waitOf().reports;
  const card = fake(calls, "card", { lined: ["c"] });
  Object.assign(card, { reply: Object.create(LoopReply.prototype) });
  track(run, "c", card);
  run.sayEnd(taskStarted("c", { kind: "command" }));
  run.sayEnd(taskEnded("c"));
  assert.notEqual(inner(run).ended[0]?.[1].text, "");

  const none = waitOf({ backgroundTasks: false }).reports;
  none.sayEnd(taskEnded("c"));
  assert.deepEqual(inner(none).ended, [], "no task outlives a turn: no report is to come");
});

/** The subagent `a`, over while the work it started in the background still runs. */
function goesOn({ reports }: ReturnType<typeof waitOf>): void {
  reports.sayEnd(taskStarted("a", { kind: "subagent", run: "run-a" }));
  reports.sayEnd(taskStarted("child", { parentTaskId: "a" }));
}

test("the end of a subagent whose own work goes on is said where the turn is, its line left open", async () => {
  const fx = waitOf();
  const { reports, turn, calls, prompt } = fx;
  goesOn(fx);
  track(reports, "a", fake(calls, "held", { lined: ["a"] }));
  const between = reports.sayEnd(taskEnded("a"));
  assert.deepEqual(between.facts, { stopped: false, waiting: true });
  assert.match(inner(reports).ended[0]?.[1].text ?? "", /waiting/);

  // A message of the owner's waits: its reply says so.
  prompt.owed = true;
  reports.sayEnd(taskEnded("a"));
  assert.deepEqual(taskIds(inner(reports).endedAhead), ["a"]);
  prompt.owed = false;

  turn.running = fake(calls, "turn");
  await reports.sayEnd(taskEnded("a", { foldNamed: true })).write;
  assert.match(calls.at(-1) ?? "", /^line turn .*waiting/);
});

test("a stopped agent says its end, and a stopped command leaves it to its line", async () => {
  const ends = async (kind: "subagent" | "command", inTurn: boolean) => {
    const { reports, turn, calls } = waitOf();
    const reply = fake(calls, "r", { lined: ["a"] });
    track(reports, "a", reply);
    reports.sayEnd(taskStarted("a", { kind }));
    reports.markStopped(["a"]);
    if (inTurn) turn.running = reply;
    calls.length = 0;
    await reports.sayEnd(taskEnded("a", { status: "stopped" })).write;
    return [calls.length, reports.takeStopEnds().length];
  };
  assert.deepEqual(await ends("subagent", true), [1, 0], "in the reply still open");
  assert.deepEqual(await ends("subagent", false), [0, 1], "in the answer to the stop");
  assert.deepEqual(await ends("command", true), [0, 0]);
  assert.deepEqual(await ends("command", false), [0, 0]);
});

test("a folded notification takes the end off the wait, and puts a command's words back", async () => {
  const folded = async (running: "none" | "other" | "same") => {
    const fx = waitOf();
    const reply = fake(fx.calls, "a", { lined: ["c"] });
    fx.reports.sayEnd(taskStarted("c", { kind: "command" }));
    endInTurn(fx, "c", reply);
    if (running !== "none") fx.turn.running = running === "same" ? reply : fake(fx.calls, "b");
    const write = fx.reports.folded("c");
    await write;
    assert.equal(inner(fx.reports).unfolded.size, 0, running);
    assert.equal(fx.reports.folded("c"), null, "once");
    return [write !== null, fx.calls];
  };
  assert.deepEqual(await folded("none"), [false, []]);
  assert.deepEqual(await folded("same"), [true, []]);
  assert.deepEqual(await folded("other"), [
    true,
    ['line b ✓ Background command "c work" finished'],
  ]);
});

test("a turn that said nothing is one of the agent's with no words and nothing held for it", () => {
  const quiet = {
    type: "turn_ended",
    startedBy: "agent",
    steps: 0,
    finalText: null,
    ending: "done",
  } as TurnEnded;
  const { reports } = waitOf();
  assert.equal(reports.saidNothing(quiet), true);
  for (const one of [
    { startedBy: "owner" },
    { steps: 1 },
    { finalText: "Done." },
    { ending: "error" },
  ] as const) {
    assert.equal(reports.saidNothing({ ...quiet, ...one }), false, JSON.stringify(one));
  }

  const worded = waitOf().reports;
  worded.sayEnd(taskEnded("a"));
  assert.equal(worded.saidNothing(quiet), false, "an end with words waits to be said");
  const held = waitOf().reports;
  held.holdTask(taskStarted("a"), false);
  assert.equal(held.saidNothing(quiet), false);
});

test("a task of a tracked reply's call, or one promoted out of a call, is tracked and listed", () => {
  const { reports, calls } = waitOf();
  const reply = fake(calls, "a", { running: ["t"] });
  reports.fedCall(taskStarted("t"), reply);
  assert.equal(inner(reports).taskReplies.get("t"), reply);
  assert.deepEqual(calls.splice(0), ["running 1"]);

  const promoting = fake(calls, "b", { running: ["p"] });
  const started = [taskStarted("p")];
  Object.assign(promoting, { takePromoted: () => started.splice(0) });
  const call = { type: "call_started", callId: "c", toolName: "run", input: {} } as const;
  reports.fedTurn({ ...call, parentCallId: null }, promoting);
  assert.equal(inner(reports).taskReplies.get("p"), promoting);
  assert.deepEqual(calls.splice(0), ["running 2"]);

  const over = {
    type: "call_ended",
    callId: "c",
    isError: false,
    output: "",
    images: [],
    fileChange: null,
    model: null,
    parentCallId: null,
  } as const;
  reports.fedTurn(over, fake(calls, "c"));
  assert.deepEqual(calls, [], "the call left nothing in the background");
  reports.fedTurn(over, promoting);
  assert.deepEqual(calls, ["running 2"]);
});

test("a subagent's step redraws the list only when the subagent outlived its turn", () => {
  const { reports, calls, told } = waitOf();
  reports.sayEnd(taskStarted("s", { kind: "subagent", callId: "c1" }));
  const step = {
    type: "call_started",
    callId: "c2",
    toolName: "run",
    input: {},
    parentCallId: "c1",
  } as const;
  reports.followStep(step);
  assert.deepEqual(calls, [], "its turn still runs");
  track(reports, "s", fake(calls, "a", { running: ["s"] }));
  calls.length = 0;
  told.length = 0;
  reports.followStep(step);
  assert.deepEqual(calls, ["running 1"]);
  assert.deepEqual(told, [], "the activity line counts no step");
});

test("a turn the agent starts by itself tells the reply it goes into", async (t) => {
  const r = await prompted(t);
  await r.finish();
  const started = () => r.w.chat.calls("turnStarts").length;
  const before = started();
  await r.says({ type: "text", text: "Later." }, turnEnd(r.plain, "Later."));
  assert.equal(started(), before + 1);
});
