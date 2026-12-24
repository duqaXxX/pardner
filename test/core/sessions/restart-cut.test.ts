/**
 * How a stop that resumes cuts its sessions (#632): together, the agent's process before the open
 * requests, and with nothing in the thread that reads as the end of the work.
 */
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type {
  PermissionAnswer,
  PermissionRequest,
  RequestHandler,
  StartOptions,
} from "../../../src/agent/seam.ts";
import * as texts from "../../../src/core/texts.ts";
import { named } from "../../../src/core/texts.ts";
import { AsyncEvent } from "../../support/fake-clock.ts";
import {
  call,
  hold,
  PLAIN_CAPABILITIES,
  PlainAgent,
  type PlainSession,
  say,
} from "../../support/plain-agent.ts";
import { settledTurn } from "../../support/settle.ts";
import { AskingWorld } from "../flows/asking-world.ts";
import { PLAIN_NAMES } from "../flows/messages-world.ts";
import { ModeAgent } from "../flows/mode-agent.ts";

async function until(what: string, holds: () => boolean): Promise<void> {
  for (let round = 0; round < 1000; round += 1) {
    if (holds()) return;
    await settledTurn();
  }
  assert.fail(`never: ${what}`);
}

/** A plain agent with background tasks, which keeps each session's request handler. */
class Background extends PlainAgent {
  override readonly capabilities = {
    ...PLAIN_CAPABILITIES,
    promptDuringTurn: true,
    backgroundTasks: true,
  };
  readonly handlers = new Map<PlainSession, RequestHandler>();

  override async start(options: StartOptions, requests: RequestHandler) {
    const session = (await super.start(options, requests)) as PlainSession;
    this.handlers.set(session, requests);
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

/** A thread of `world` whose first turn ended and whose second one holds, sent as `msg-2`. */
async function working(
  world: AskingWorld,
  agent: PlainAgent,
  steps: Parameters<PlainAgent["next"]> = [say("Working."), hold()],
) {
  const { ref, session } = world.thread();
  const known = agent.sessions.length;
  agent.next(say("Ready."));
  await session.submit("hello", null, undefined, null, "msg-1");
  await until("the process started", () => agent.sessions.length > known);
  const plain = agent.sessions[known] as PlainSession;
  await until("idle", () => plain.prompts.length === 1 && !session.busy);
  await settledTurn();
  agent.next(...steps);
  await session.submit("publish", null, undefined, null, "msg-2");
  return {
    ref,
    session,
    plain,
    mark: () => world.state.thread(ref.channel, ref.thread)?.restart ?? null,
    lines: () =>
      world.chat
        .calls("text")
        .filter((recorded) => recorded.ref?.thread === ref.thread)
        .map((recorded) => String(recorded.args[0])),
    ends: () =>
      world.chat.calls("showTurnEnd").filter((recorded) => recorded.ref?.thread === ref.thread),
  };
}

async function setup(t: TestContext, agent: PlainAgent = new Background()) {
  return { agent, world: await AskingWorld.make(t, { agent, resumes: true }) };
}

const CUT = texts.CUT_FOR_RESTART;
const ENDED = texts.fill(texts.ENDED, { reason: texts.ENDED_SHUTDOWN });

test("a marked thread's reply says the work goes on, with no end of work and no error status", async (t) => {
  const { agent, world } = await setup(t);
  const thread = await working(world, agent);
  await until("the turn holds", () => thread.plain.holding);
  await settledTurn();
  const ends = thread.ends().length;
  world.sessions.markCut();
  await world.sessions.closeAll();
  const lines = thread.lines().join("\n");
  assert.ok(lines.includes(CUT), lines);
  assert.ok(!lines.includes(ENDED), lines);
  assert.equal(thread.ends().length, ends, "no end of work");
  assert.notEqual(world.state.thread(thread.ref.channel, thread.ref.thread)?.ended, "error");
});

test("a stop with no mark cuts as before", async (t) => {
  const { agent, world } = await setup(t);
  const thread = await working(world, agent);
  await until("the turn holds", () => thread.plain.holding);
  await settledTurn();
  await world.sessions.closeAll();
  const lines = thread.lines().join("\n");
  assert.ok(lines.includes(ENDED), lines);
  assert.ok(!lines.includes(CUT), lines);
  assert.equal(world.state.thread(thread.ref.channel, thread.ref.thread)?.ended, "error");
});

test("a reply cut by a stop that wrote no mark of its own ends as before", async (t) => {
  for (const why of ["ctrl-c", "the write failed"] as const) {
    const { agent, world } = await setup(t);
    const thread = await working(world, agent);
    await until("the turn holds", () => thread.plain.holding);
    await settledTurn();
    const { channel, thread: id } = thread.ref;
    const state = world.state as unknown as { write: () => void };
    if (why === "ctrl-c") {
      // A mark an earlier stop left, and a `SIGINT`: the daemon calls no `markCut`.
      const earlier = { tasks: "", prompts: ["msg-0"], origins: ["device-1"], plan: null };
      world.state.setRestartMarks([[channel, id, earlier]]);
    } else {
      const write = state.write;
      state.write = () => {
        state.write = write;
        throw new Error("ENOSPC");
      };
      world.sessions.markCut();
    }
    await world.sessions.closeAll();
    const lines = thread.lines().join("\n");
    assert.ok(lines.includes(ENDED), `${why}: ${lines}`);
    assert.ok(!lines.includes(CUT), `${why}: ${lines}`);
  }
});

test("the close of a thread marked for its background task alone writes no end of work", async (t) => {
  const { agent, world } = await setup(t);
  const thread = await working(world, agent);
  await until("the turn holds", () => thread.plain.holding);
  thread.plain.emit(COMMAND_TASK);
  await settledTurn();
  thread.plain.release();
  await until("the turn ended", () => !thread.session.busy);
  await settledTurn();
  const ends = thread.ends().length;
  world.sessions.markCut();
  await world.sessions.closeAll();
  assert.equal(thread.ends().length, ends);
});

test("an open request gets no answer from a cut session", async (t) => {
  for (const marked of [true, false]) {
    const { agent, world } = await setup(t);
    const thread = await working(world, agent, [
      call("bash", { command: "publish" }, { permission: true }),
      say("Done."),
    ]);
    await until("asked", () => world.open(thread.ref).length === 1);
    if (marked) world.sessions.markCut();
    await world.sessions.closeAll();
    await settledTurn();
    // Without a mark the stop denies first, which a live process takes for the owner's refusal.
    assert.equal(thread.plain.answers.length, marked ? 0 : 1, String(marked));
    assert.equal(world.open(thread.ref).length, 0, "the card is withdrawn");
  }
});

test("a request a cut session makes during its close is answered once its process is gone", async (t) => {
  const { agent, world } = await setup(t);
  const thread = await working(world, agent);
  await until("the turn holds", () => thread.plain.holding);
  await settledTurn();
  world.sessions.markCut();
  const handler = (agent as Background).handlers.get(thread.plain) as RequestHandler;
  const closing = world.sessions.closeAll();
  const request: PermissionRequest = {
    type: "permission",
    callId: null,
    toolName: "bash",
    input: {},
    title: null,
    description: null,
  };
  let closed: boolean | null = null;
  const answer: Promise<PermissionAnswer> = handler
    .permission(request, new AbortController().signal)
    .then((given) => {
      closed = thread.plain.closed;
      return given;
    });
  await closing;
  await answer;
  assert.equal(closed, true);
});

test("the sessions of a stop close together, and one that fails does not hold the others", async (t) => {
  const { agent, world } = await setup(t);
  const first = await working(world, agent);
  const second = await working(world, agent);
  await until("both hold", () => first.plain.holding && second.plain.holding);
  await settledTurn();
  const gate = new AsyncEvent();
  t.after(() => gate.set());
  const close = first.plain.close.bind(first.plain);
  first.plain.close = async (options) => {
    await gate.wait();
    await close(options);
    throw new Error("the process did not close");
  };
  world.sessions.markCut();
  const closing = world.sessions.closeAll();
  assert.deepEqual([first.session.closed, second.session.closed], [true, true], "in one step");
  await until("the second is closed while the first still waits", () => second.plain.closed);
  gate.set();
  await closing;
  assert.ok(second.lines().join("\n").includes(CUT));
});

test("a turn that ends before the chat stops is answered and takes its thread's mark away", async (t) => {
  const { agent, world } = await setup(t);
  const thread = await working(world, agent);
  await until("the turn holds", () => thread.plain.holding);
  await settledTurn();
  world.sessions.markCut();
  assert.deepEqual(thread.mark()?.prompts, ["msg-2"]);
  thread.plain.release();
  await until("the mark is gone", () => thread.mark() === null);
});

test("with a background task still running, a turn that ends leaves the mark without its prompt", async (t) => {
  const { agent, world } = await setup(t);
  const thread = await working(world, agent);
  await until("the turn holds", () => thread.plain.holding);
  thread.plain.emit(COMMAND_TASK);
  await settledTurn();
  world.sessions.markCut();
  thread.plain.release();
  await until("the turn ended", () => !thread.session.busy);
  await settledTurn();
  assert.deepEqual(thread.mark(), {
    tasks: "1 shell",
    prompts: [],
    origins: ["device-1"],
    plan: null,
  });
});

test("once the chat stops the marks are kept as they are", async (t) => {
  const { agent, world } = await setup(t);
  const thread = await working(world, agent);
  await until("the turn holds", () => thread.plain.holding);
  await settledTurn();
  world.sessions.markCut();
  world.sessions.keepMarks();
  thread.plain.release();
  await until("the turn ended", () => !thread.session.busy);
  await settledTurn();
  assert.deepEqual(thread.mark()?.prompts, ["msg-2"]);
});

test("neither the stop, nor the close, nor a lost process says a marked thread's plan ended", async (t) => {
  const lost = named(texts.PLAN_LOST, PLAIN_NAMES);
  for (const how of ["stop", "lost"] as const) {
    const agent = new ModeAgent({ plan: true });
    const { world } = await setup(t, agent);
    const { ref, session } = world.thread();
    agent.next(say("Ready."));
    await session.submit("hello", null, undefined, null, "msg-1");
    await until("idle", () => agent.sessions[0]?.prompts.length === 1 && !session.busy);
    await session.switchPlan(true);
    agent.next(say("Planning."), hold());
    await session.submit("plan it", null, undefined, null, "msg-2");
    await until("the turn holds", () => agent.sessions[0]?.holding === true);
    await settledTurn();
    world.sessions.markCut();
    if (how === "stop") await world.sessions.tellPlanLosses();
    else {
      agent.sessions[0]?.kill();
      await until("the turn ended", () => !session.busy);
    }
    await world.sessions.closeAll();
    const told = world.chat.calls("tell").filter((recorded) => recorded.args[0] === lost);
    assert.deepEqual(told, [], `${how}: ${ref.thread}`);
  }
});
