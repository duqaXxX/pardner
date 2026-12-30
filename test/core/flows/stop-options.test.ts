/**
 * The core's stop with `{ quiet, close }`, which `removed` runs on a session it stops whole (design 2026-12-22,
 * M3): `quiet` leaves the core's "nothing to stop" and stopped lines unwritten, so that the chat says
 * why; `close` ends the agent's process in every path and keeps the thread, so that a scheduled job
 * of the stopped work cannot fire and the next message resumes the session.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { InFlight } from "../../../src/core/flows/in-flight.ts";
import { Talk } from "../../../src/core/flows/talk.ts";
import { inboundStop } from "../../../src/core/flows/words.ts";
import * as texts from "../../../src/core/texts.ts";
import {
  hold,
  PLAIN_CAPABILITIES,
  PlainAgent,
  say,
  scheduledJobs,
} from "../../support/plain-agent.ts";
import { settledTurn } from "../../support/settle.ts";
import { MessagesWorld } from "./messages-world.ts";

const LIMIT = { timeout: 8000 };

class Background extends PlainAgent {
  override readonly capabilities = {
    ...PLAIN_CAPABILITIES,
    promptDuringTurn: true,
    backgroundTasks: true,
  };
}

/** The flow behind `ChatInbound.stop`, which also takes the options the seam does not name. */
const stopOf = (world: MessagesWorld) =>
  inboundStop(world.deps, new Talk(world.deps), new InFlight());

async function until(what: string, check: () => boolean): Promise<void> {
  for (let round = 0; round < 200 && !check(); round += 1) await settledTurn();
  assert.ok(check(), what);
}

const nothingToStop = (lines: readonly string[]) =>
  lines.filter((l) => l === texts.NOTHING_TO_STOP_THREAD).length;

test(
  "quiet: a stop of a running turn writes no stopped line, and answers true",
  LIMIT,
  async (t) => {
    const world = await MessagesWorld.make(t);
    const ref = await world.opened();
    (world.agent as PlainAgent).next(hold());
    await world.says("a long job", ref.thread);
    await world.settle();
    assert.equal(await stopOf(world)(ref, { quiet: true }), true);
    assert.ok(!world.shown(ref).includes(texts.STOPPED_THREAD), "no stopped line of the core");
  },
);

test("without the option the stop still says it, as before", LIMIT, async (t) => {
  const world = await MessagesWorld.make(t);
  const ref = await world.opened();
  (world.agent as PlainAgent).next(hold());
  await world.says("a long job", ref.thread);
  await world.settle();
  assert.equal(await stopOf(world)(ref), true);
  assert.equal(world.shown(ref).at(-1), texts.STOPPED_THREAD);
  assert.equal(await stopOf(world)(ref, {}), false);
  assert.equal(nothingToStop(world.shown(ref)), 1);
});

test(
  "quiet: nothing running, in a session and in a thread with no session, writes no line and answers false",
  LIMIT,
  async (t) => {
    const world = await MessagesWorld.make(t);
    const ref = await world.opened();
    assert.equal(await stopOf(world)(ref, { quiet: true }), false);
    assert.equal(nothingToStop(world.shown(ref)), 0, "a session with nothing running");
    world.state.removeThread(ref.channel, ref.thread); // the thread is shown, and the core keeps no session of it
    const before = nothingToStop(world.shown(ref));
    assert.equal(await stopOf(world)(ref, { quiet: true }), false);
    assert.equal(nothingToStop(world.shown(ref)), before, "no session at all");
    assert.equal(await stopOf(world)(ref), false);
    assert.equal(nothingToStop(world.shown(ref)), before + 1, "while the plain stop says it");
  },
);

test(
  "quiet, close: the turn is stopped, the process closed, the thread keeps its session id and the next message resumes it",
  LIMIT,
  async (t) => {
    const agent = new PlainAgent();
    const world = await MessagesWorld.make(t, { agent });
    const ref = await world.opened();
    agent.next(hold());
    await world.says("a long job", ref.thread);
    await world.settle();
    const id = world.state.thread(ref.channel, ref.thread)?.sessionId ?? null;
    assert.notEqual(id, null);
    assert.equal(await stopOf(world)(ref, { quiet: true, close: true }), true);
    assert.equal(agent.sessions[0]?.closed, true, "the process is closed");
    assert.equal(
      world.state.thread(ref.channel, ref.thread)?.sessionId ?? null,
      id,
      "the entry and the id stay",
    );
    assert.ok(!world.shown(ref).includes(texts.STOPPED_THREAD));
    agent.next(say("Back."));
    await world.says("again", ref.thread);
    await world.settle();
    assert.equal(agent.sessions.length, 2, "a second process");
    assert.ok((await world.prompts()).includes("again"));
  },
);

test(
  "close: a scheduled job the work left believed does not keep the process open; the loop line stays under quiet",
  LIMIT,
  async (t) => {
    const agent = new PlainAgent({ scheduledJobs: true });
    const world = await MessagesWorld.make(t, { agent });
    const ref = await world.opened();
    agent.next(
      scheduledJobs([{ id: "job-1", schedule: "*/10 * * * *", recurring: true, prompt: "deploy" }]),
      say("Scheduled."),
    );
    await world.says("/loop 10m deploy", ref.thread);
    await world.settle();
    const session = world.sessions.get(ref.channel, ref.thread);
    assert.equal(session?.scheduledJobs.length, 1, "the job is believed");
    assert.equal(
      await stopOf(world)(ref, { quiet: true, close: true }),
      false,
      "nothing was running",
    );
    assert.equal(agent.sessions[0]?.closed, true, "the process that holds the job is closed");
    assert.ok(
      world.shown(ref).some((l) => l.startsWith("Scheduled loop paused")),
      `the loop line stays: ${JSON.stringify(world.shown(ref))}`,
    );
    assert.equal(nothingToStop(world.shown(ref)), 0);
  },
);

test(
  "close without quiet: the stop is said as before, then the process is closed",
  LIMIT,
  async (t) => {
    const agent = new PlainAgent();
    const world = await MessagesWorld.make(t, { agent });
    const ref = await world.opened();
    agent.next(hold());
    await world.says("a long job", ref.thread);
    await world.settle();
    assert.equal(await stopOf(world)(ref, { close: true }), true);
    assert.equal(world.shown(ref).at(-1), texts.STOPPED_THREAD);
    assert.equal(agent.sessions[0]?.closed, true);
  },
);

test(
  "close: a stop that fails still closes, and the failure is told as the plain stop tells it",
  LIMIT,
  async (t) => {
    const agent = new PlainAgent();
    const world = await MessagesWorld.make(t, { agent });
    const ref = await world.opened();
    agent.next(hold());
    await world.says("a long job", ref.thread);
    await world.settle();
    const session = world.sessions.get(ref.channel, ref.thread);
    assert.ok(session !== null);
    session.stop = async () => {
      throw new Error("boom");
    };
    assert.equal(await stopOf(world)(ref, { quiet: true, close: true }), true);
    assert.equal(agent.sessions[0]?.closed, true, "closed although the stop threw");
  },
);

test(
  "close: a background task that outlived its turn is ended with the process",
  LIMIT,
  async (t) => {
    const agent = new Background();
    const world = await MessagesWorld.make(t, { agent });
    const ref = await world.opened();
    const session = world.sessions.get(ref.channel, ref.thread);
    assert.ok(session !== null);
    agent.next(say("Started."), hold());
    await world.says("start a long background job", ref.thread);
    await until("the turn runs", () => agent.sessions[0]?.holding === true);
    agent.sessions[0]?.emit({
      type: "task_started",
      taskId: "task-1",
      kind: "other",
      taskType: null,
      description: "long job",
      callId: null,
      agentType: null,
      effort: null,
      background: true,
      parentTaskId: null,
    });
    await settledTurn();
    agent.sessions[0]?.release();
    await until("the turn ended", () => !session.busy);
    assert.equal(await stopOf(world)(ref, { quiet: true, close: true }), true);
    assert.equal(agent.sessions[0]?.closed, true, "the process that ran the task is closed");
  },
);

test("a thread being deleted is neither stopped nor closed", LIMIT, async (t) => {
  const agent = new PlainAgent();
  const world = await MessagesWorld.make(t, { agent });
  const ref = await world.opened();
  assert.equal(world.sessions.holdDeleted(ref.channel, ref.thread), true);
  assert.equal(await stopOf(world)(ref, { quiet: true, close: true }), false);
  assert.equal(agent.sessions[0]?.closed, false);
});
