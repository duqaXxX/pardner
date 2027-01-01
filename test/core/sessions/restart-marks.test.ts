/**
 * Which threads a restart marks to be taken up (#632): over the memory chat and the plain agent,
 * as the daemon calls `markCut` right after its drain.
 */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { AgentBackend } from "../../../src/agent/seam.ts";
import { DRAIN_POLL_SECONDS } from "../../../src/core/sessions/constants.ts";
import type { Place } from "../../../src/core/sessions/place.ts";
import { type RestartHeld, RestartMarks } from "../../../src/core/sessions/restart-marks.ts";
import { type ActiveTurn, Turn } from "../../../src/core/sessions/turn.ts";
import type { RestartMark } from "../../../src/core/state.ts";
import { AsyncEvent } from "../../support/fake-clock.ts";
import { hold, PLAIN_CAPABILITIES, PlainAgent, say } from "../../support/plain-agent.ts";
import { settledTurn } from "../../support/settle.ts";
import { AskingWorld } from "../flows/asking-world.ts";
import { ModeAgent } from "../flows/mode-agent.ts";

async function until(what: string, holds: () => boolean): Promise<void> {
  for (let round = 0; round < 1000; round += 1) {
    if (holds()) return;
    await settledTurn();
  }
  assert.fail(`never: ${what}`);
}

/** A plain agent with background tasks. */
class Background extends PlainAgent {
  override readonly capabilities = {
    ...PLAIN_CAPABILITIES,
    promptDuringTurn: true,
    backgroundTasks: true,
  };
}

const COMMAND_TASK = {
  type: "task_started",
  taskId: "task-1",
  kind: "command",
  taskType: null,
  description: "watch",
  callId: null,
  agentType: null,
  effort: null,
  background: true,
  parentTaskId: null,
} as const;

const TASK_ENDED = {
  type: "task_ended",
  taskId: "task-1",
  status: "completed",
  summary: "",
  durationMs: null,
  calls: null,
  callId: null,
  report: null,
  reportSent: false,
  foldNamed: false,
} as const;

/** A gate released as the test ends, before the world closes and waits on what it holds. */
function gated(t: TestContext): AsyncEvent {
  const gate = new AsyncEvent();
  t.after(() => gate.set());
  return gate;
}

/** A world with one thread whose first turn ended, so that its session id is stored. */
async function started<A extends AgentBackend & PlainAgent>(t: TestContext, agent: A) {
  const world = await AskingWorld.make(t, { agent, resumes: true });
  const { ref, session } = world.thread();
  agent.next(say("Ready."));
  await session.submit("hello", null, undefined, "msg-1");
  await until("the first turn ended", () => agent.sessions[0]?.prompts.length === 1);
  await until("idle", () => !session.busy);
  await settledTurn();
  const mark = () => world.state.thread(ref.channel, ref.thread)?.restart ?? null;
  /** Sends `prompt` as the owner's message `id` and waits until its turn holds. */
  const held = async (prompt: string, id: string) => {
    agent.next(say("Working."), hold());
    await session.submit(prompt, null, undefined, id);
    await until("the turn holds", () => agent.sessions[0]?.holding === true);
    await settledTurn();
  };
  return { world, ref, session, mark, held };
}

test("a mark keeps the sender of a task that outlives its turn beside the running turn's", async (t) => {
  const agent = new Background();
  const { world, mark, held, session } = await started(t, agent);
  world.chat.origins.set("msg-2", "device-2");
  world.chat.origins.set("msg-3", "device-3");
  agent.next(say("Started."), hold());
  await session.submit("start a job", null, undefined, "msg-2");
  const [plain] = agent.sessions;
  assert.ok(plain);
  await until("the turn holds", () => plain.holding);
  plain.emit(COMMAND_TASK);
  await settledTurn();
  plain.release();
  await until("idle", () => !session.busy);
  await held("publish", "msg-3");
  world.sessions.markCut();
  assert.deepEqual(mark()?.origins, ["device-3", "device-2"]);
});

test("a running turn is marked with its prompt and the sender of it, not of a turn before", async (t) => {
  const { world, mark, held } = await started(t, new Background());
  world.chat.origins.set("msg-2", "device-2");
  await held("publish", "msg-2");
  world.sessions.markCut();
  assert.deepEqual(mark(), {
    tasks: "",
    prompts: ["msg-2"],
    origins: ["device-2"],
    plan: null,
  });
});

test("a prompt taken into the cut turn is marked with it", async (t) => {
  const { world, session, mark, ref } = await started(t, new Background());
  const agent = world.agent as Background;
  const gate = new AsyncEvent();
  const [plain] = agent.sessions;
  assert.ok(plain);
  plain.playGate = gate.wait();
  agent.next(say("Working."), hold());
  await session.submit("publish", null, undefined, "msg-2");
  await until("sent", () => plain.prompts.length === 2);
  await session.submit("and tag it", null, undefined, "msg-3");
  await until("sent", () => plain.prompts.length === 3);
  gate.set();
  await until("the turn holds", () => plain.holding);
  await settledTurn();
  world.sessions.markCut();
  assert.deepEqual(mark()?.prompts, ["msg-2", "msg-3"], ref.thread);
});

test("a turn that runs a background task is marked with it, and one with the task alone holds no prompt", async (t) => {
  const { world, mark, held, session } = await started(t, new Background());
  const agent = world.agent as Background;
  await held("watch it", "msg-2");
  agent.sessions[0]?.emit(COMMAND_TASK);
  await settledTurn();
  world.sessions.markCut();
  assert.deepEqual(mark(), {
    tasks: "1 shell",
    prompts: ["msg-2"],
    origins: ["device-1"],
    plan: null,
  });

  agent.sessions[0]?.release();
  await until("the turn ended", () => !session.busy);
  await settledTurn();
  world.sessions.markCut();
  assert.deepEqual(mark(), { tasks: "1 shell", prompts: [], origins: ["device-1"], plan: null });
});

test("a thread whose task ended and whose report is still due is marked", async (t) => {
  const { world, mark, held, session } = await started(t, new Background());
  const agent = world.agent as Background;
  await held("watch it", "msg-2");
  agent.sessions[0]?.emit(COMMAND_TASK);
  agent.sessions[0]?.release();
  await until("the turn ended", () => !session.busy);
  agent.sessions[0]?.emit(TASK_ENDED);
  await settledTurn();
  world.sessions.markCut();
  assert.deepEqual(mark(), { tasks: "", prompts: [], origins: ["device-1"], plan: null });
});

test("the session that ordered the restart is marked for the task it waits with, after a drain that ended well", async (t) => {
  const { world, mark, held, session } = await started(t, new Background());
  const agent = world.agent as Background;
  await held("restart the bot", "msg-2");
  const drained = world.sessions.drain(new AbortController().signal);
  agent.sessions[0]?.emit(COMMAND_TASK);
  agent.sessions[0]?.release();
  await until("the turn ended", () => !session.busy);
  await world.clock.advance(DRAIN_POLL_SECONDS);
  await drained;
  world.sessions.markCut();
  assert.deepEqual(mark(), { tasks: "1 shell", prompts: [], origins: ["device-1"], plan: null });
});

test("an idle thread, an owner's command alone and a turn the owner is stopping are not marked", async (t) => {
  const agent = new Background({ shell: {} });
  const { world, mark, held, session } = await started(t, agent);
  world.sessions.markCut();
  assert.equal(mark(), null, "idle");

  const command = "touch running && exec sleep 30";
  await session.submit(`!${command}`, command, undefined, null, "msg-2");
  // `settledTurn` waits for child processes: the command is looked for on a timer of its own.
  for (let i = 0; i < 500 && !existsSync(join(world.folder, "running")); i++) await delay(10);
  assert.ok(existsSync(join(world.folder, "running")), "the command runs");
  world.sessions.markCut();
  assert.equal(mark(), null, "a command of the owner's");
  await session.stop();
  await until("idle", () => session.idle);

  await held("publish", "msg-3");
  agent.beforeInterrupt = () => false;
  await session.stop();
  await settledTurn();
  assert.equal(session.busy, true, "the interrupt is still under way");
  world.sessions.markCut();
  assert.equal(mark(), null, "a turn being stopped");
  agent.sessions[0]?.release();
  await until("the turn ended", () => !session.busy);
});

test("a first prompt whose session has no id yet is not marked", async (t) => {
  const agent = new Background();
  const gate = new AsyncEvent();
  const start = agent.start.bind(agent);
  let asked = false;
  agent.start = async (...args) => {
    asked = true;
    await gate.wait();
    return start(...args);
  };
  // Registered before the world's own close, which waits for the start.
  t.after(() => gate.set());
  const world = await AskingWorld.make(t, { agent, resumes: true });
  const { ref, session } = world.thread();
  await session.submit("hello", null, undefined, "msg-1");
  await until("the process is starting", () => asked);
  world.sessions.markCut();
  assert.equal(world.state.thread(ref.channel, ref.thread)?.restart ?? null, null);
});

test("a session in plan is marked with the bypass that waits for its approval", async (t) => {
  for (const [bypass, waits] of [
    [false, null],
    [true, "owner"],
  ] as const) {
    const agent = new ModeAgent({ plan: true });
    const { world, mark, held, session } = await started(t, agent);
    if (bypass) await session.ask({ bypass: true });
    await session.ask({ plan: true });
    await held("plan it", "msg-2");
    world.sessions.markCut();
    assert.deepEqual(mark()?.plan, { bypass: waits });
  }
});

/** The same agent, one that also says which of its tasks live, as a level (`declaredTasks`). */
class Declaring extends Background {
  override readonly capabilities = {
    ...PLAIN_CAPABILITIES,
    promptDuringTurn: true,
    backgroundTasks: true,
    foldedNotifications: true,
    declaredTasks: true,
  };
}

test("work the owner ended with /stop or /terminal, or lost with its process, is not marked by a later restart", async (t) => {
  for (const how of ["stop", "terminal", "lost"] as const) {
    const agent = new Declaring();
    const { world, mark, held, session } = await started(t, agent);
    await held("watch it", "msg-2");
    const [plain] = agent.sessions;
    assert.ok(plain);
    plain.emit({ type: "tasks_live", taskIds: [COMMAND_TASK.taskId] });
    plain.emit(COMMAND_TASK);
    plain.release();
    await until("the turn ended", () => !session.busy);
    await settledTurn();
    assert.equal(session.workingAside, true, `${how}: the task lives`);
    if (how === "stop") await session.stop();
    else if (how === "terminal") await session.moveToTerminal();
    else plain.kill();
    await until("the process is gone", () => !session.connected);
    await settledTurn();
    world.sessions.markCut();
    world.sessions.keepMarks();
    assert.equal(mark(), null, how);
  }
});

test("a thread whose task's end is still being written is marked, as it reads working", async (t) => {
  const agent = new Background();
  const gate = gated(t);
  const { world, mark, held, session } = await started(t, agent);
  await held("watch it", "msg-2");
  const [plain] = agent.sessions;
  assert.ok(plain);
  plain.emit(COMMAND_TASK);
  plain.release();
  await until("the turn ended", () => !session.busy);
  await settledTurn();
  // A chat that writes the task's end slowly.
  const { reports } = session as unknown as {
    reports: { taskReplies: Map<string, { feed(event: unknown): Promise<void> }> };
  };
  const holder = reports.taskReplies.get(COMMAND_TASK.taskId);
  assert.ok(holder);
  const feed = holder.feed.bind(holder);
  holder.feed = async (event) => {
    await feed(event);
    await gate.wait();
  };
  plain.emit(TASK_ENDED);
  await settledTurn();
  assert.equal(session.workingAside, true);
  world.sessions.markCut();
  assert.deepEqual(mark(), { tasks: "", prompts: [], origins: ["device-1"], plan: null });
});

test("a prompt sent before the marks, whose turn begins before the chat stops, is marked then", async (t) => {
  const agent = new Background();
  const gate = gated(t);
  const { world, mark, session } = await started(t, agent);
  const [plain] = agent.sessions;
  assert.ok(plain);
  plain.playGate = gate.wait();
  agent.next(say("Working."), hold());
  await session.submit("publish", null, undefined, "msg-2");
  await until("sent", () => plain.prompts.length === 2);
  world.sessions.markCut();
  assert.equal(mark(), null, "no turn has begun");
  gate.set();
  await until("the turn holds", () => plain.holding);
  await settledTurn();
  world.sessions.keepMarks();
  assert.deepEqual(mark(), { tasks: "", prompts: ["msg-2"], origins: ["device-1"], plan: null });
});

test("a marked turn that ends before the chat stops leaves the next one, begun meanwhile, marked", async (t) => {
  const agent = new Background();
  const { world, mark, held, session } = await started(t, agent);
  const [plain] = agent.sessions;
  assert.ok(plain);
  await held("publish", "msg-2");
  await session.submit("then tag", null, undefined, "msg-3");
  await until("sent", () => plain.prompts.length === 3);
  agent.next(say("Tagging."), hold());
  world.sessions.markCut();
  assert.deepEqual(mark()?.prompts, ["msg-2"]);
  plain.release();
  await until("the second turn holds", () => mark() === null && plain.holding);
  await settledTurn();
  world.sessions.keepMarks();
  assert.deepEqual(mark()?.prompts, ["msg-3"]);
});

test("the chat's stop keeps the senders and the plan of a mark this stop wrote", async (t) => {
  const agent = new ModeAgent({ plan: true });
  const { world, mark, held, session } = await started(t, agent);
  await session.ask({ plan: true });
  await held("plan it", "msg-2");
  world.sessions.markCut();
  const first = mark();
  assert.deepEqual(first?.plan, { bypass: null });
  // As `tellPlanLosses` leaves the session.
  await world.sessions.tellPlanLosses();
  world.sessions.keepMarks();
  assert.deepEqual(mark(), first);
});

test("a session in plan whose turn begins after the marks is marked with the plan the drain ended in", async (t) => {
  const agent = new ModeAgent({ plan: true });
  const gate = gated(t);
  const { world, mark, session } = await started(t, agent);
  await session.ask({ plan: true });
  const [plain] = agent.sessions;
  assert.ok(plain);
  plain.playGate = gate.wait();
  agent.next(say("Planning."), hold());
  await session.submit("plan it", null, undefined, "msg-2");
  await until("sent", () => plain.prompts.length === 2);
  world.sessions.markCut();
  await world.sessions.tellPlanLosses();
  gate.set();
  await until("the turn holds", () => plain.holding);
  await settledTurn();
  world.sessions.keepMarks();
  assert.deepEqual(mark()?.plan, { bypass: null });
});

test("work that ended on its own since the marks takes away the mark this stop wrote", async (t) => {
  const agent = new Declaring();
  const { world, mark, held, session } = await started(t, agent);
  await held("watch it", "msg-2");
  const [plain] = agent.sessions;
  assert.ok(plain);
  plain.emit({ type: "tasks_live", taskIds: [COMMAND_TASK.taskId] });
  plain.release();
  await until("the turn ended", () => !session.busy);
  await settledTurn();
  world.sessions.markCut();
  assert.notEqual(mark(), null);
  plain.emit({ type: "tasks_live", taskIds: [] });
  await settledTurn();
  world.sessions.keepMarks();
  assert.equal(mark(), null);
});

test("a stop that does not resume marks nothing as the chat stops", async (t) => {
  const agent = new Background();
  const { world, mark, held } = await started(t, agent);
  await held("publish", "msg-2");
  // A SIGINT or a failure: the daemon calls no `markCut`.
  world.sessions.keepMarks();
  assert.equal(mark(), null);
});

// The marks alone, for what the session above reaches only in an order of events no agent makes
// on demand.

const MARK: RestartMark = { tasks: "", prompts: ["msg-1"], origins: [], plan: null };
const PLANNED: RestartMark = { ...MARK, plan: { bypass: "owner" } };

/** The marks of one thread, over a stored mark and a session the test stands for. */
function marksOf(stored: RestartMark | null) {
  const kept = { mark: stored };
  const session = {
    closed: false,
    now: null as RestartMark | null,
    plan: null as RestartMark["plan"],
    waits: false,
    planLosses: 0,
  };
  const told: string[] = [];
  const written: string[] = [];
  const held: RestartHeld = {};
  const state = {
    thread: () => ({ restart: kept.mark }),
    setRestartMarks: (marks: readonly (readonly [string, string, RestartMark | null])[]) => {
      kept.mark = marks[0]?.[2] ?? null;
      written.push(kept.mark === null ? "no mark" : "a mark");
    },
  };
  const place = {
    deps: { state },
    channelId: "chan-1",
    threadId: "msg-1",
    where: "chan-1/msg-1",
    names: { agent: "Plain" },
    thread: {
      tell: async (text: string) => {
        told.push(text);
      },
    },
  } as unknown as Place;
  const marks = new RestartMarks(
    place,
    {
      closedFlag: () => session.closed,
      restartMark: () => session.now,
      planMark: () => session.plan,
      bypassAfterPlan: () => session.waits,
      tellPlanLoss: async () => {
        session.planLosses += 1;
        return true;
      },
      knownSettings: () => undefined,
      markGivenUp: () => {},
    },
    held,
  );
  return { marks, kept, session, told, held, written };
}

/** A prompt of the bot's own that takes up what a restart cut. */
function resumePrompt(): Turn {
  const turn = new Turn("go on", null as never);
  turn.restart = { prompts: ["msg-1"], answer: null };
  return turn;
}

test("a closed session leaves the stored mark as it is", async () => {
  const { marks, kept, session } = marksOf(MARK);
  marks.marksWritten(true);
  session.closed = true;
  assert.equal(marks.cutMark(), undefined);
  await marks.judgeMark();
  assert.equal(kept.mark, MARK);
});

test("the work goes on only while the mark this stop wrote stands", async () => {
  const { marks } = marksOf(MARK);
  marks.marksWritten(true);
  assert.equal(marks.goesOn, true);
  await marks.dropMark();
  assert.equal(marks.goesOn, false);
});

test("what a mark still owes is paid once", async () => {
  const { marks, kept, held } = marksOf(PLANNED);
  const paid: string[] = [];
  held.handled = (answer) => paid.push(`handled ${answer}`);
  held.planLost = async () => {
    paid.push("plan lost");
  };
  await marks.dropMark();
  kept.mark = PLANNED;
  await marks.dropMark();
  assert.deepEqual(paid, ["handled false", "plan lost"]);
});

test("the store is written before the chat is told, for a mark dropped and for one given back", async () => {
  const dropped = marksOf(MARK);
  dropped.held.handled = (answer) => dropped.written.push(`handled ${answer}`);
  await dropped.marks.dropMark();
  assert.deepEqual(dropped.written, ["no mark", "handled false"]);

  const back = marksOf(MARK);
  back.held.handled = (answer) => back.written.push(`handled ${answer}`);
  const turn = resumePrompt();
  back.marks.markSent(turn);
  assert.ok(turn.restart);
  turn.restart.loggedOut = true;
  turn.end();
  assert.deepEqual(back.written, ["no mark", "a mark", "handled false"]);
});

test("work that waits after a failed login is closed when its mark is given up, not at the next start", async () => {
  const { marks, held } = marksOf(MARK);
  const told: [boolean, boolean | undefined][] = [];
  held.handled = (answer, later) => void told.push([answer, later]);
  const turn = resumePrompt();
  marks.markSent(turn);
  assert.ok(turn.restart);
  turn.restart.loggedOut = true;
  turn.end();
  assert.deepEqual(told, [[false, true]], "it waits");
  await marks.dropMark(); // an owner message, or `/stop`
  assert.deepEqual(told.slice(1), [[false, undefined]]);
});

test("a dropped mark with no kept line says bypass is off only where it went and plan stays", async () => {
  const cases = [
    { bypass: "owner", waits: false, lines: 1 },
    { bypass: "owner", waits: true, lines: 0 },
    { bypass: null, waits: false, lines: 0 },
  ] as const;
  for (const { bypass, waits, lines } of cases) {
    const { marks, session, told } = marksOf({ ...MARK, plan: { bypass } });
    session.waits = waits;
    await marks.dropMark();
    assert.equal(told.length, lines, `bypass ${bypass}, waits ${waits}`);
  }
});

test("a mode the owner sets takes plan out of the mark, of the drain's and of the kept line", () => {
  const { marks, kept, session, held } = marksOf(PLANNED);
  session.plan = { bypass: null };
  marks.notePlan();
  held.planLost = async () => {};
  marks.markChosen({ plan: false });
  assert.equal(kept.mark?.plan, null);
  assert.equal(held.planLost, undefined);
  kept.mark = null;
  session.now = MARK;
  assert.equal(marks.cutMark()?.plan, null);
});

test("a bypass the owner sets rewrites what waits in the mark and in the drain's", () => {
  const { marks, kept, session } = marksOf(PLANNED);
  session.plan = { bypass: "owner" };
  marks.notePlan();
  marks.markChosen({ bypass: false });
  assert.deepEqual(kept.mark?.plan, { bypass: null });
  kept.mark = null;
  session.now = MARK;
  assert.deepEqual(marks.cutMark()?.plan, { bypass: null });
});

test("a resume prompt whose turn ended before the send resolved is answered, once", async () => {
  const { marks, kept, held } = marksOf(MARK);
  const answered: boolean[] = [];
  held.handled = (answer) => answered.push(answer);
  const turn = resumePrompt();
  turn.done.set();
  marks.markSent(turn);
  assert.equal(kept.mark, null);
  assert.deepEqual(answered, [true]);
  turn.end();
  assert.deepEqual(answered, [true]);
});

test("only a turn that failed for the login, with nothing done, gives its mark back", () => {
  const { marks } = marksOf(MARK);
  const cases = [
    { ending: "error", authFailed: true, acted: false, loggedOut: true },
    { ending: "done", authFailed: true, acted: false, loggedOut: undefined },
    { ending: "interrupted", authFailed: true, acted: false, loggedOut: undefined },
    { ending: "error", authFailed: false, acted: false, loggedOut: undefined },
    { ending: "error", authFailed: true, acted: true, loggedOut: undefined },
  ] as const;
  for (const { ending, authFailed, acted, loggedOut } of cases) {
    const turn = resumePrompt();
    marks.noteLoggedOut({ turn, authFailed, acted } as unknown as ActiveTurn, { ending } as never);
    assert.equal(turn.restart?.loggedOut, loggedOut, `${ending} ${authFailed} ${acted}`);
  }
});

test("a plan whose mark goes as a turn ends is told then", async () => {
  const { marks, kept, session } = marksOf(PLANNED);
  marks.marksWritten(true);
  await marks.judgeMark();
  assert.equal(kept.mark, null);
  assert.equal(session.planLosses, 1);
});

test("a prompt that is not the mark's own gives the mark up before it is sent", async (t) => {
  const agent = new Background();
  const { world, ref, session, mark } = await started(t, agent);
  world.state.setRestartMarks([[ref.channel, ref.thread, MARK]]);
  const [plain] = agent.sessions;
  assert.ok(plain);
  plain.send = () => Promise.reject(new Error("no pipe"));
  await (await session.submit("again", null, undefined, "msg-2")).done.wait();
  assert.equal(mark(), null);
});

test("a resume prompt whose mark went is not sent, and leaves the worker's hands", async (t) => {
  const agent = new Background();
  const { session } = await started(t, agent);
  const own = { restart: ["msg-1"] };
  const turn = await session.submit("go on", null, undefined, null, null, own);
  await turn.done.wait();
  await until("idle", () => session.idle);
  assert.equal(session.unsent, 0);
  assert.equal(agent.sessions[0]?.prompts.length, 1);
});
