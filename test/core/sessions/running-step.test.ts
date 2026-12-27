/**
 * The step a thread runs, for the bot's state: the file a write call the reply holds is on, from the moment the agent prepares
 * the call, and when the chat is told it changed. On the plain agent, whose `change` tool is held and writes a file here.
 */
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { SessionEvent } from "../../../src/agent/seam.ts";
import type { BotChannelState } from "../../../src/chat/seam.ts";
import { botStateSource } from "../../../src/core/bot-state.ts";
import { HOSTS } from "../../support/github-host.ts";
import { hold, PLAIN_TOOLS, PlainAgent, say } from "../../support/plain-agent.ts";
import { settledTurn } from "../../support/settle.ts";
import { AskingWorld } from "../flows/asking-world.ts";

/** The plain agent with tools that write a file: `change`, which a reply holds, and `jot`, which writes its line as it starts. */
class Writing extends PlainAgent {
  override readonly tools = {
    ...PLAIN_TOOLS,
    writes: { change: "target", jot: "target" },
  };
}

const NOTES = "/work/notes.txt";
const OTHER = "/work/other.txt";

const preparing = (callId: string, path = NOTES, toolName = "change"): SessionEvent => ({
  type: "call_preparing",
  callId,
  toolName,
  path,
});

const started = (
  callId: string,
  toolName = "change",
  input: Record<string, unknown> = { target: NOTES },
  parentCallId: string | null = null,
): SessionEvent => ({ type: "call_started", callId, toolName, input, parentCallId });

const ended = (callId: string, isError = false): SessionEvent => ({
  type: "call_ended",
  callId,
  isError,
  output: "done",
  images: [],
  fileChange: null,
  model: null,
  parentCallId: null,
});

/** A thread of a turn that holds, so that a test says what the agent does in it. */
async function running(t: TestContext) {
  const agent = new Writing();
  // The bot's time, which a test moves by hand.
  const time = { now: 1_800_000_000_000 };
  const w = await AskingWorld.make(t, { agent, botState: true, now: () => time.now });
  const source = botStateSource({
    state: w.state,
    sessions: w.sessions,
    agent: w.agent,
    hosts: HOSTS,
    usage: () => null,
  });
  const open = async () => {
    const { ref, session } = w.thread();
    const at = agent.sessions.length;
    agent.next(say("Working."), hold());
    await session.submit("write the notes");
    await until(() => agent.sessions[at]?.holding === true);
    const plain = agent.sessions[at];
    assert.ok(plain);
    await settledTurn();
    const emit = async (...events: SessionEvent[]) => {
      for (const event of events) plain.emit(event);
      await settledTurn();
    };
    return { ref, session, plain, emit };
  };
  const steps = async () => {
    let got: BotChannelState | undefined;
    await source.channel(w.channel, false, (state) => {
      got = state;
    });
    return got?.steps;
  };
  /** How many times the chat was told the channel's state may have changed. */
  const told = () => w.chat.botStates.filter((c) => c.of === "channel").length;
  await source.channel(w.channel, true, () => {});
  return { w, time, open, steps, told };
}

async function until(test: () => boolean): Promise<void> {
  for (let round = 0; round < 200 && !test(); round += 1) await settledTurn();
  assert.ok(test(), "the condition came");
}

test("a write call is its thread's step from the moment the agent prepares it, with the file and the bot's time, until it ends; the chat is told at each change", async (t) => {
  const { w, time, open, steps, told } = await running(t);
  const { ref, session, emit } = await open();
  assert.deepEqual(await steps(), [], "a turn with no call runs no step");
  const at = time.now;
  let mark = told();
  await emit(preparing("c1"));
  assert.deepEqual(await steps(), [{ thread: ref.thread, path: NOTES, at }]);
  assert.deepEqual(session.runningStep, { path: NOTES, at });
  assert.equal(told(), mark + 1);
  assert.deepEqual(
    w.chat.botStates.at(-1),
    { of: "channel", channel: w.channel, check: false },
    "no check of the folder is asked for",
  );

  time.now += 5_000;
  mark = told();
  await emit(started("c1"), { type: "message_ended", parentCallId: null });
  assert.deepEqual(await steps(), [{ thread: ref.thread, path: NOTES, at }], "as prepared");
  assert.equal(told(), mark, "nothing changed");

  await emit(ended("c1"));
  assert.deepEqual(await steps(), []);
  assert.equal(session.runningStep, null);
  assert.equal(told(), mark + 1);
});

test("a call the agent did not prepare is a step from its start, and one that fails or is refused ends it", async (t) => {
  const { time, open, steps } = await running(t);
  const { ref, emit } = await open();
  time.now += 3_000;
  await emit(started("c1"));
  assert.deepEqual(await steps(), [{ thread: ref.thread, path: NOTES, at: time.now }]);
  await emit(ended("c1", true));
  assert.deepEqual(await steps(), []);
});

test("only a held call that writes a file is a step, and only the session's own", async (t) => {
  const { open, steps, told } = await running(t);
  const { emit } = await open();
  const mark = told();
  // A write that writes its own line, a held call that is no write, a read, and calls with no path.
  await emit(preparing("jot", NOTES, "jot"), started("jot", "jot"));
  await emit(started("ask", "ask", { target: NOTES }));
  await emit(started("launch", "delegate", { target: NOTES }));
  await emit(started("look", "look", { target: NOTES }));
  await emit(started("blank", "change", { target: " " }), started("none", "change", {}));
  // A subagent's.
  await emit(started("sub", "change", { target: NOTES }, "parent"));
  assert.deepEqual(await steps(), []);
  assert.equal(told(), mark);
});

test("a prepared call with no start goes at the session's next message end or start; a subagent's message drops nothing", async (t) => {
  const { open, steps } = await running(t);
  const { emit } = await open();
  for (const type of ["message_ended", "message_started"] as const) {
    await emit(preparing(`lost-${type}`));
    await emit({ type, parentCallId: "parent" });
    assert.equal((await steps())?.length, 1, `a subagent's ${type}`);
    await emit({ type, parentCallId: null });
    assert.deepEqual(await steps(), [], type);
  }
  await emit(preparing("kept"), started("kept"), { type: "message_ended", parentCallId: null });
  await emit({ type: "message_started", parentCallId: null });
  assert.equal((await steps())?.length, 1, "a started call runs on");
});

test("with several calls open the step is the newest, and its end brings back the one before", async (t) => {
  const { open, steps } = await running(t);
  const { emit } = await open();
  const paths = async () => (await steps())?.map((step) => step.path);
  await emit(preparing("a"), started("a"), preparing("b", OTHER), started("b", "change"));
  assert.deepEqual(await paths(), [OTHER]);
  await emit(ended("b"));
  assert.deepEqual(await paths(), [NOTES]);
  await emit(ended("a"));
  assert.deepEqual(await paths(), []);
});

test("each thread has its own step, and the end of a turn, a lost process and a close leave none", async (t) => {
  const { open, steps, told } = await running(t);
  const [one, two, three] = [await open(), await open(), await open()];
  await one.emit(started("a"));
  await two.emit(started("b", "change", { target: OTHER }));
  await three.emit(started("c"));
  assert.deepEqual(
    (await steps())?.map((step) => step.thread).sort(),
    [one.ref.thread, two.ref.thread, three.ref.thread].sort(),
  );

  let mark = told();
  one.plain.release();
  await until(() => !one.session.busy);
  await settledTurn();
  assert.equal(one.session.runningStep, null, "the turn's end");
  assert.ok(told() > mark);

  mark = told();
  await two.emit({ type: "process_lost", reason: "gone" });
  await until(() => !two.session.busy);
  assert.equal(two.session.runningStep, null, "the process is gone");
  assert.ok(told() > mark);

  mark = told();
  await three.session.close();
  assert.equal(three.session.runningStep, null, "the session is closed");
  assert.ok(told() > mark);
  assert.deepEqual(await steps(), []);
});
