/**
 * What the owner's `/stop` takes out of a restart's mark (#632), and what it must not: over an
 * agent that says which of its tasks live, whose word on a stopped task comes later than the stop.
 */
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { RequestHandler, SessionEvent, StartOptions } from "../../../src/agent/seam.ts";
import { hold, PLAIN_CAPABILITIES, PlainAgent, say } from "../../support/plain-agent.ts";
import { settledTurn } from "../../support/settle.ts";
import { AskingWorld } from "../flows/asking-world.ts";

async function until(what: string, holds: () => boolean): Promise<void> {
  for (let round = 0; round < 1000; round += 1) {
    if (holds()) return;
    await settledTurn();
  }
  assert.fail(`never: ${what}`);
}

/** Runs subagents in the background and says which live; `interrupting` runs before an interrupt. */
class Declaring extends PlainAgent {
  override readonly capabilities = {
    ...PLAIN_CAPABILITIES,
    promptDuringTurn: true,
    backgroundTasks: true,
    subagents: true,
    foldedNotifications: true,
    declaredTasks: true,
  };
  interrupting: (() => Promise<void>) | null = null;

  override async start(options: StartOptions, requests: RequestHandler) {
    const session = await super.start(options, requests);
    const interrupt = session.interrupt.bind(session);
    session.interrupt = async () => {
      await this.interrupting?.();
      await interrupt();
    };
    return session;
  }
}

const STARTED = {
  type: "task_started",
  taskId: "agent-1",
  kind: "subagent",
  taskType: null,
  description: "Fix the fold",
  callId: null,
  agentType: null,
  effort: null,
  background: true,
  parentTaskId: null,
} as const;

const ENDED = {
  type: "task_ended",
  taskId: "agent-1",
  status: "completed",
  summary: "done",
  durationMs: null,
  calls: null,
  callId: null,
  report: null,
  reportSent: false,
  foldNamed: true,
} as const;

/** The subagent is over and its notification has not come: a report of it is due. */
const REPORT_DUE = {
  type: "task_updated",
  taskId: "agent-1",
  status: "completed",
  terminal: true,
} as const;

const live = (...taskIds: string[]): SessionEvent => ({ type: "tasks_live", taskIds });

/** A thread whose turn holds, with a subagent in the background. */
async function working(t: TestContext) {
  const agent = new Declaring();
  const world = await AskingWorld.make(t, { agent, resumes: true });
  const { ref, session } = world.thread();
  const process = () => {
    const last = agent.sessions.at(-1);
    assert.ok(last);
    return last;
  };
  const held = async (prompt: string, id: string) => {
    agent.next(say("Working."), hold());
    await session.submit(prompt, null, undefined, null, id);
    await until("the turn holds", () => agent.sessions.at(-1)?.holding === true);
  };
  const runs = async () => {
    process().emit(STARTED);
    process().emit(live("agent-1"));
    await until("the subagent runs", () => session.workingAside);
    await settledTurn();
  };
  const released = async () => {
    process().release();
    await until("the turn ended", () => !session.busy);
    await settledTurn();
  };
  const stop = async () => {
    await world.sessions.giveUp(session, await session.stop());
  };
  const mark = () => world.state.thread(ref.channel, ref.thread)?.restart ?? null;
  agent.next(say("Ready."));
  await session.submit("hello", null, undefined, null, "msg-1");
  await until("the first turn ended", () => agent.sessions[0]?.prompts.length === 1);
  await until("the session is idle", () => !session.busy);
  await held("start the agent", "msg-2");
  await runs();
  return { agent, world, session, process, held, runs, released, stop, mark };
}

test("a task the owner stopped is marked neither at the marks nor as the chat stops, though the agent has not said it ended", async (t) => {
  for (const when of ["during the wait", "after the marks"]) {
    const { world, released, stop, mark } = await working(t);
    if (when === "after the marks") {
      world.sessions.markCut();
      assert.equal(mark()?.tasks, "1 agent");
    }
    await stop();
    await released();
    if (when === "during the wait") world.sessions.markCut();
    world.sessions.keepMarks();
    assert.equal(mark(), null, when);
  }
});

test("a turn begun after the stop is marked without the task the owner stopped", async (t) => {
  const { world, held, released, stop, mark } = await working(t);
  await stop();
  await released();
  await held("something else", "msg-3");
  world.sessions.markCut();
  assert.deepEqual(mark()?.prompts, ["msg-3"]);
  assert.equal(mark()?.tasks, "");
});

test("a stopped task whose report was due leaves nothing to mark", async (t) => {
  // The agent says that the task lives no more before it says that it ended (as recorded), or after.
  for (const said of [true, false]) {
    const { world, session, process, released, stop, mark } = await working(t);
    if (said) process().emit(live());
    process().emit(REPORT_DUE);
    await until("its report is due", () => session.reporting);
    await stop();
    await released();
    world.sessions.markCut();
    world.sessions.keepMarks();
    assert.equal(mark(), null, `said: ${said}`);
  }
});

test("a subagent the owner's stop met as it ended, and which goes on later under the same id, is marked", async (t) => {
  for (const when of ["idle, its report due", "as the turn is interrupted"]) {
    const { agent, world, session, process, held, runs, released, stop, mark } = await working(t);
    if (when === "as the turn is interrupted") {
      agent.interrupting = async () => {
        agent.interrupting = null;
        process().emit(ENDED);
        process().emit(live());
        await until("its end is read", () => !session.workingAside);
      };
      await stop();
      await released();
    } else {
      await released();
      process().emit(REPORT_DUE);
      await until("its report is due", () => session.reporting);
      await stop();
    }
    await held("continue that agent", "msg-3");
    await runs();
    await released();
    world.sessions.markCut();
    assert.equal(mark()?.tasks, "1 agent", when);
  }
});

test("a thread stops reading as working once the agent says that no task lives, its report still due", async (t) => {
  const { session, process, released } = await working(t);
  await released();
  process().emit(REPORT_DUE);
  process().emit(live());
  await until("its report is due", () => session.reporting);
  await until("the thread reads as not working", () => !session.workingAside);
  assert.equal(session.reporting, true);
});
