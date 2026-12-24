/**
 * Which threads a restart marks to be taken up (#632): over the memory chat and the plain agent,
 * as the daemon calls `markCut` right after its drain.
 */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { AgentBackend, RequestHandler, StartOptions } from "../../../src/agent/seam.ts";
import { DRAIN_POLL_SECONDS } from "../../../src/core/sessions/constants.ts";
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

/** A plain agent with background tasks; `deaf` leaves an interrupted turn running. */
class Background extends PlainAgent {
  override readonly capabilities = {
    ...PLAIN_CAPABILITIES,
    promptDuringTurn: true,
    backgroundTasks: true,
  };
  deaf = false;

  override async start(options: StartOptions, requests: RequestHandler) {
    const session = await super.start(options, requests);
    const interrupt = session.interrupt.bind(session);
    session.interrupt = async () => {
      if (!this.deaf) await interrupt();
    };
    return session;
  }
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
  await session.submit("hello", null, undefined, null, "msg-1");
  await until("the first turn ended", () => agent.sessions[0]?.prompts.length === 1);
  await until("idle", () => !session.busy);
  await settledTurn();
  const mark = () => world.state.thread(ref.channel, ref.thread)?.restart ?? null;
  /** Sends `prompt` as the owner's message `id` and waits until its turn holds. */
  const held = async (prompt: string, id: string) => {
    agent.next(say("Working."), hold());
    await session.submit(prompt, null, undefined, null, id);
    await until("the turn holds", () => agent.sessions[0]?.holding === true);
    await settledTurn();
  };
  return { world, ref, session, mark, held };
}

test("a running turn is marked with its prompt and the devices that made it work", async (t) => {
  const { world, ref, mark, held } = await started(t, new Background());
  world.chat.devices.set(ref.thread, ["device-1", "device-2"]);
  await held("publish", "msg-2");
  world.sessions.markCut();
  assert.deepEqual(mark(), {
    tasks: "",
    prompts: ["msg-2"],
    origins: ["device-1", "device-2"],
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
  await session.submit("publish", null, undefined, null, "msg-2");
  await until("sent", () => plain.prompts.length === 2);
  await session.submit("and tag it", null, undefined, null, "msg-3");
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
  await session.submit(`!${command}`, command, undefined, null, null, "msg-2");
  // `settledTurn` waits for child processes: the command is looked for on a timer of its own.
  for (let i = 0; i < 500 && !existsSync(join(world.folder, "running")); i++) await delay(10);
  assert.ok(existsSync(join(world.folder, "running")), "the command runs");
  world.sessions.markCut();
  assert.equal(mark(), null, "a command of the owner's");
  await session.stop();
  await until("idle", () => session.idle);

  await held("publish", "msg-3");
  agent.deaf = true;
  await session.stop();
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
  await session.submit("hello", null, undefined, null, "msg-1");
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
    if (bypass) await session.switchBypass(true);
    await session.switchPlan(true);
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
  const { taskReplies } = session as unknown as {
    taskReplies: Map<string, { feed(event: unknown): Promise<void> }>;
  };
  const holder = taskReplies.get(COMMAND_TASK.taskId);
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
  await session.submit("publish", null, undefined, null, "msg-2");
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
  await session.submit("then tag", null, undefined, null, "msg-3");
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

test("the chat's stop keeps the devices and the plan of a mark this stop wrote", async (t) => {
  const agent = new ModeAgent({ plan: true });
  const { world, ref, mark, held, session } = await started(t, agent);
  await session.switchPlan(true);
  await held("plan it", "msg-2");
  world.sessions.markCut();
  const first = mark();
  assert.deepEqual(first?.plan, { bypass: null });
  // As `tellPlanLosses` leaves the session, and as a removal under way would leave the chat.
  await world.sessions.tellPlanLosses();
  world.chat.devices.set(ref.thread, []);
  world.sessions.keepMarks();
  assert.deepEqual(mark(), first);
});

test("a session in plan whose turn begins after the marks is marked with the plan the drain ended in", async (t) => {
  const agent = new ModeAgent({ plan: true });
  const gate = gated(t);
  const { world, mark, session } = await started(t, agent);
  await session.switchPlan(true);
  const [plain] = agent.sessions;
  assert.ok(plain);
  plain.playGate = gate.wait();
  agent.next(say("Planning."), hold());
  await session.submit("plan it", null, undefined, null, "msg-2");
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
