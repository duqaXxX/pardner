/**
 * The turn-end message a forced end draws (a process lost, the drain of a stop or a restart) asks the agent
 * nothing: the model and the context share are the last a read gave, so the line keeps what the
 * turn-end message of the turn before it said (issue #171). A read that answers after its process was
 * replaced is no such read, however late it comes.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  Capabilities,
  ContextUsage,
  RequestHandler,
  StartOptions,
} from "../../../src/agent/seam.ts";
import type { TurnEndFields } from "../../../src/chat/seam.ts";
import {
  die,
  hold,
  PLAIN_CAPABILITIES,
  PlainAgent,
  type PlainSession,
  say,
} from "../../support/plain-agent.ts";
import { taskStarted } from "../../support/task-events.ts";
import { HoldWorld } from "./hold-world.ts";

const LIMIT = { timeout: 8000 };

/** A plain agent whose context read names a model and a share, as an agent that reports them. */
class WithContext extends PlainAgent {
  override async start(options: StartOptions, requests: RequestHandler) {
    const session = await super.start(options, requests);
    session.contextUsage = async () => ({ model: "plain-model", percentage: 12 });
    return session;
  }
}

const turnEndsOf = (world: HoldWorld): TurnEndFields[] =>
  world.chat.calls("showTurnEnd").map((call) => call.args[0] as TurnEndFields);

test(
  "a turn-end message drawn at a forced end keeps the model and the context of the last read",
  LIMIT,
  async (t) => {
    const agent = new WithContext();
    const world = await HoldWorld.make(t, { agent });
    agent.next(say("one"));
    const ref = await world.opened("hello");
    await world.settle();
    const [first] = turnEndsOf(world);
    assert.equal(first?.model, "plain-model");
    assert.equal(first?.contextPercent, 12);
    agent.next(say("Half"), die()); // the process is lost mid-turn: a forced end
    await world.says("again", ref.thread);
    await world.settle();
    assert.equal(turnEndsOf(world).length, 2, "the forced end drew a turn-end message");
    const forced = turnEndsOf(world).at(-1);
    assert.equal(forced?.model, "plain-model");
    assert.equal(forced?.contextPercent, 12);
  },
);

/** A plain agent whose first process reads a context share of 12%, and each later one 34%. */
class Replaced extends PlainAgent {
  override readonly capabilities: Capabilities = { ...PLAIN_CAPABILITIES, backgroundTasks: true };

  override async start(options: StartOptions, requests: RequestHandler) {
    const session = await super.start(options, requests);
    const percentage = this.sessions.length > 1 ? 34 : 12;
    session.contextUsage = async () => ({ model: "plain-model", percentage });
    return session;
  }
}

/** From here a context read of `session` stays on its way until `answer`, which says 12%. */
function holdRead(session: PlainSession) {
  let give: ((usage: ContextUsage) => void) | undefined;
  session.contextUsage = () =>
    new Promise((resolve) => {
      give = resolve;
    });
  return {
    asked: () => give !== undefined,
    answer: () => give?.({ model: "plain-model", percentage: 12 }),
  };
}

/** The process that replaced the lost one runs a turn, which reads its own share. */
async function replaced(world: HoldWorld, agent: PlainAgent, thread: string): Promise<void> {
  agent.next(say("two"));
  await world.says("again", thread);
  await world.settle();
  assert.equal(agent.sessions.length, 2);
  assert.equal(turnEndsOf(world).at(-1)?.contextPercent, 34);
}

/** The next turn's process is lost mid-turn: its turn-end message holds the last share kept. */
async function forcedEndShare(
  world: HoldWorld,
  agent: PlainAgent,
  thread: string,
): Promise<number | null | undefined> {
  agent.next(say("Half"), die());
  await world.says("once more", thread);
  await world.settle();
  return turnEndsOf(world).at(-1)?.contextPercent;
}

test("a /status read answered after its process was replaced is not kept", LIMIT, async (t) => {
  const agent = new Replaced();
  const world = await HoldWorld.make(t, { agent });
  agent.next(say("one"));
  const ref = await world.opened("hello");
  const session = world.sessions.get(ref.channel, ref.thread);
  const [first] = agent.sessions;
  assert.ok(session !== null && first !== undefined);
  const read = holdRead(first);
  const status = session.status();
  await world.settle();
  assert.ok(read.asked(), "the status reads the first process");
  first.kill();
  await world.settle();
  await replaced(world, agent, ref.thread);
  read.answer();
  await status;
  assert.equal(await forcedEndShare(world, agent, ref.thread), 34);
});

test(
  "the read made under background work, answered after its process was replaced, is not kept",
  LIMIT,
  async (t) => {
    const agent = new Replaced();
    const world = await HoldWorld.make(t, { agent });
    agent.next(say("Started."), hold());
    const ref = await world.opened("start it");
    const [first] = agent.sessions;
    assert.ok(first?.holding, "the turn runs");
    const read = holdRead(first);
    first.emit(taskStarted("watch", { kind: "command" }));
    await world.settle();
    first.release(); // the turn ends with the task running: its share is read now, and kept
    await world.settle();
    assert.ok(read.asked(), "the turn's end reads the context under the task");
    first.kill();
    await world.settle();
    await replaced(world, agent, ref.thread);
    read.answer();
    await world.settle();
    assert.equal(await forcedEndShare(world, agent, ref.thread), 34);
  },
);
