/** The prompts of a session: where each one is, and what a stop, a send and a cut do with it. */
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { PromptQueue } from "../../../src/core/sessions/prompt-queue.ts";
import { Turn } from "../../../src/core/sessions/turn.ts";
import * as texts from "../../../src/core/texts.ts";
import { AsyncEvent } from "../../support/fake-clock.ts";
import { sentTo } from "../../support/gated-agent.ts";
import { hold, PlainAgent, say } from "../../support/plain-agent.ts";
import { settledTurn, until } from "../../support/settle.ts";
import { AskingWorld } from "../flows/asking-world.ts";

const turnOf = (prompt: string) => new Turn(prompt, null as never);

const names = (turns: readonly Turn[]) => turns.map((turn) => turn.prompt);

/** A queue with `waiting` in it, and `inHand` taken out of it by the worker. */
async function holding(inHand: Turn, ...waiting: readonly Turn[]): Promise<PromptQueue> {
  const prompts = new PromptQueue();
  prompts.put(inHand);
  for (const turn of waiting) prompts.put(turn);
  prompts.took(await prompts.next(new AbortController().signal));
  return prompts;
}

/** A queue whose agent was sent `turns`, in their order. */
function sending(...turns: readonly Turn[]): PromptQueue {
  const prompts = new PromptQueue();
  for (const turn of turns) prompts.sending(turn);
  return prompts;
}

test("a stop catches the prompt in hand with those behind it, for the worker to end once", async () => {
  const [first, second, third, later] = ["a", "b", "c", "d"].map(turnOf) as Turn[];
  assert.ok(first && second && third && later);
  const prompts = await holding(first, second, third);

  const { caught, queued } = prompts.catchUnsent();
  assert.equal(caught, first);
  assert.deepEqual(names(queued), ["b", "c"]);
  assert.equal(prompts.stopped(first), true);
  assert.equal(prompts.stopped(second), false, "the mark is the one in hand's alone");
  assert.equal(prompts.queued, 0);
  assert.equal(prompts.unsentTurns.length, 3);

  prompts.put(later);
  assert.equal(prompts.unsentTurns.length, 4, "a stop's, the one in hand and the queued");
  assert.deepEqual(names(prompts.takeCaught()), ["b", "c"]);
  assert.deepEqual(prompts.takeCaught(), []);
  assert.equal(prompts.queued, 1, "a prompt written after the stop waits");
  assert.deepEqual([...prompts.drain()], [later]);
});

test("a prompt taken after the one a stop caught is not stopped", async () => {
  const [first, later] = [turnOf("a"), turnOf("b")];
  const prompts = await holding(first);
  prompts.catchUnsent();
  assert.equal(prompts.letGo(), first);
  assert.equal(prompts.stopped(first), false);

  prompts.put(later);
  prompts.took(await prompts.next(new AbortController().signal));
  assert.equal(prompts.stopped(later), false);
  assert.equal(prompts.holding, true);
});

test("with no prompt in hand a stop hands the queued ones to the caller alone", () => {
  const prompts = new PromptQueue();
  prompts.put(turnOf("a"));
  const { caught, queued } = prompts.catchUnsent();
  assert.equal(caught, null);
  assert.deepEqual(names(queued), ["a"]);
  assert.deepEqual(prompts.takeCaught(), []);
});

test("a send that never happened leaves the hand, and the stop's mark stands", async () => {
  const turn = turnOf("a");
  const prompts = await holding(turn);
  prompts.catchUnsent();
  prompts.leave();
  assert.equal(prompts.holding, false);
  assert.equal(prompts.stopped(turn), true);
});

test("every queued prompt is taken in the order sent, a stop's first", async () => {
  const [first, second, later] = [turnOf("a"), turnOf("b"), turnOf("c")];
  const prompts = await holding(first, second);
  prompts.catchUnsent();
  prompts.put(later);
  assert.deepEqual(names(prompts.takeQueued()), ["b", "c"]);
  assert.equal(prompts.queued, 0);
  assert.deepEqual(prompts.takeCaught(), []);
});

test("every unsent prompt is taken once, the one in hand first", async () => {
  const [first, second, later] = [turnOf("a"), turnOf("b"), turnOf("c")];
  const prompts = await holding(first, second);
  prompts.catchUnsent();
  prompts.put(later);
  assert.deepEqual(names(prompts.takeUnsent()), ["a", "b", "c"]);
  assert.equal(prompts.holding, false);
  assert.deepEqual(prompts.takeUnsent(), []);
});

test("a prompt being sent is sent and no longer in hand, with no stop's mark", async () => {
  const turn = turnOf("a");
  const prompts = await holding(turn);
  prompts.catchUnsent();
  prompts.sending(turn);
  assert.deepEqual(prompts.sent, [turn]);
  assert.equal(prompts.holding, false);
  assert.equal(prompts.stopped(turn), false);
});

test("a sent prompt leaves once by identity, and one put back is first", () => {
  const [first, second] = [turnOf("a"), turnOf("b")];
  const prompts = sending(first, second);
  prompts.unsend(turnOf("a"));
  assert.deepEqual(names(prompts.sent), ["a", "b"], "a prompt not sent takes none with it");
  prompts.unsend(second);
  prompts.putBack(second);
  assert.deepEqual(names(prompts.sent), ["b", "a"]);
});

test("a sent prompt is pending until it is done, and owed until a cut leaves it in doubt", () => {
  const [done, doubted] = [turnOf("a"), turnOf("b")];
  const prompts = sending(done, doubted);
  done.done.set();
  doubted.inDoubt = true;
  assert.deepEqual(names(prompts.pending), ["b"]);
  assert.deepEqual(names(prompts.owed()), ["a"]);
  assert.equal(prompts.anyOwed, true);
  done.inDoubt = true;
  assert.equal(prompts.anyOwed, false, "a prompt a cut may have taken is owed no turn");
});

test("a cut puts in doubt only what was sent before the stop's interrupt", () => {
  const [before, after] = [turnOf("a"), turnOf("b")];
  const prompts = sending(before);
  prompts.markGap();
  prompts.sending(after);
  prompts.doubt([before, after], 3);
  assert.deepEqual([before.inDoubt, after.inDoubt], [true, false]);
  assert.deepEqual(prompts.endDoubt(), { left: [before], workAtCut: 3 });
  assert.equal(prompts.endDoubt(), null);
  // The wait that ended took its record with it: a later cut does not doubt the prompt again.
  before.inDoubt = false;
  prompts.doubt([before], 4);
  assert.equal(before.inDoubt, false);
  assert.equal(prompts.endDoubt(), null);
});

test("a cut with nothing marked opens no wait", () => {
  const turn = turnOf("a");
  const prompts = sending(turn);
  prompts.doubt([turn], 1);
  assert.equal(prompts.endDoubt(), null);
});

test("a second cut before the wait ends adds its prompts and keeps the first work count", () => {
  const [first, second] = [turnOf("a"), turnOf("b")];
  const prompts = sending(first);
  prompts.markGap();
  prompts.doubt([first], 1);
  prompts.sending(second);
  prompts.markGap();
  prompts.doubt([first, second], 5);
  prompts.doubt([second], 7);
  assert.deepEqual(prompts.endDoubt(), { left: [first, second], workAtCut: 1 });
});

test("a cut's wait leaves out a prompt the agent replayed and one no longer sent", () => {
  const [replayed, gone, left] = [turnOf("a"), turnOf("b"), turnOf("c")];
  const prompts = sending(replayed, gone, left);
  prompts.markGap();
  prompts.doubt([replayed, gone, left], 1);
  replayed.inDoubt = false;
  prompts.unsend(gone);
  assert.deepEqual(prompts.endDoubt(), { left: [left], workAtCut: 1 });
});

test("what left the sent prompts is no longer marked at the next cut", () => {
  const [taken, other] = [turnOf("a"), turnOf("b")];
  const prompts = sending(taken, other);
  prompts.markGap();
  prompts.unsend(taken);
  prompts.doubt([other], 1);
  prompts.putBack(taken);
  prompts.doubt([taken], 2);
  assert.equal(taken.inDoubt, false);
});

test("a lost process leaves no sent prompt, no record of a stop and no wait", () => {
  const turn = turnOf("a");
  const prompts = sending(turn);
  prompts.markGap();
  prompts.doubt([turn], 1);
  prompts.forget();
  assert.deepEqual(prompts.sent, []);
  assert.equal(prompts.endDoubt(), null);
  prompts.sending(turn);
  turn.inDoubt = false;
  prompts.doubt([turn], 2);
  assert.equal(turn.inDoubt, false);
});

test("a /stop that lands as the worker takes a prompt still drops it", async (t) => {
  const world = await AskingWorld.make(t);
  const { ref, session } = world.thread();
  const agent = world.agent as PlainAgent;
  const { prompts } = session as unknown as {
    prompts: { queue: { get(signal?: AbortSignal): Promise<unknown> } };
  };
  const get = prompts.queue.get.bind(prompts.queue);
  const stopped = new AsyncEvent();
  let first = true;
  t.mock.method(prompts.queue, "get", (signal?: AbortSignal) => {
    const taking = get(signal);
    if (!first) return taking;
    first = false;
    // Registered before the worker's own wait: the step queued here is the first one after the
    // worker has its prompt, the earliest a `/stop` can come.
    taking.then(
      () => queueMicrotask(() => session.stop().then(() => stopped.set())),
      () => {},
    );
    return taking;
  });
  agent.next(say("Done."));
  await session.submit("work");
  await stopped.wait();
  const note = texts.fill(texts.NOT_SENT_ONE, { count: 1, because: texts.BECAUSE_OWNER_STOPPED });
  const noted = () => world.shown(ref).some((line) => line.startsWith(note));
  for (let round = 0; round < 200 && !noted(); round += 1) await settledTurn();
  assert.ok(noted(), "the thread is told the prompt was not sent");
  assert.deepEqual(
    agent.sessions.flatMap((process) => process.prompts),
    [],
  );
});

async function threadOf(t: TestContext, agent: PlainAgent) {
  const world = await AskingWorld.make(t, { agent });
  return { world, ...world.thread() };
}

test("a prompt whose start failed leaves the worker's hands, and the session can rest", async (t) => {
  const agent = new PlainAgent();
  agent.failNextStart(new Error("no process"));
  const { session } = await threadOf(t, agent);
  const turn = await session.submit("one");
  await turn.done.wait();
  await until("idle", () => session.idle);
  assert.equal(session.unsent, 0);
});

test("a stop that cuts a shell command drops only the prompts queued before it", {
  skip: process.platform === "win32" && "a real Bash",
  timeout: 20_000,
}, async (t) => {
  const agent = new PlainAgent({ shell: {} });
  const { session } = await threadOf(t, agent);
  await session.submit("", "sleep 10");
  const running = () => (session as unknown as { shellStop: unknown }).shellStop !== null;
  for (let round = 0; round < 1500 && !running(); round += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.ok(running(), "the command runs");
  // Written with the stop, before the command's process has ended: the stop is not its own.
  const stopping = session.stop();
  const later = session.submit("after");
  await stopping;
  await (await later).done.wait();
  assert.deepEqual(sentTo(agent), ["after"]);
});

test("a prompt whose turn was the agent's own waits again for a turn of its own", async (t) => {
  const agent = new PlainAgent();
  const { world, ref, session } = await threadOf(t, agent);
  agent.next(say("Noted."), hold(), say("Answer."));
  const turn = await session.submit("work");
  await until("the turn holds", () => agent.sessions[0]?.holding === true);
  const [process] = agent.sessions;
  assert.ok(process);
  // The result says the turn guessed to be the prompt's was one the agent started.
  process.emit({
    type: "turn_ended",
    sessionId: world.state.thread(ref.channel, ref.thread)?.sessionId ?? "",
    startedBy: "agent",
    finalText: "Noted.",
    ending: "done",
    steps: 1,
    answers: [],
    tokens: {},
    cost: null,
  });
  await until("the prompt waits again", () => session.unsent === 1);
  assert.equal(turn.done.isSet, false);
  process.release();
  await until("the prompt's own turn ended", () => turn.done.isSet);
  assert.ok(world.shown(ref).some((line) => line.includes("Answer.")));
});

test("a prompt written while the stop's interrupt is under way is not in doubt after the cut", async (t) => {
  const agent = new PlainAgent({ promptDuringTurn: true, declaredState: true });
  const world = await AskingWorld.make(t, { agent });
  const { ref, session } = world.thread();
  agent.next(say("a"));
  agent.next(say("b"));
  agent.next(say("after the stop"));
  await (await session.submit("first")).done.wait();
  await until("idle", () => !session.busy);
  const [plain] = agent.sessions;
  assert.ok(plain);
  plain.gapCutLeavesRest = true;
  const open = new AsyncEvent();
  const openThird = new AsyncEvent();
  t.after(() => {
    open.set();
    openThird.set();
  });
  plain.playGate = open.wait();
  await session.submit("second");
  await until("second sent", () => plain.prompts.length === 2);
  const interrupt = plain.interrupt.bind(plain);
  const answered = new AsyncEvent();
  let asked = false;
  plain.interrupt = async () => {
    await interrupt();
    asked = true;
    await answered.wait();
  };
  const stopping = session.stop();
  await until("the interrupt is under way", () => asked);
  const third = await session.submit("third");
  await until("third sent", () => plain.prompts.length === 3);
  answered.set();
  await stopping;
  open.set();
  plain.playGate = openThird.wait();
  await settledTurn();
  plain.emit({ type: "state_changed", state: "idle" });
  await settledTurn();
  const lost = third.done.isSet;
  openThird.set();
  assert.equal(lost, false, "the agent has the prompt, which is not dropped as not sent");
  await until("idle", () => !session.busy);
  assert.ok(world.shown(ref).some((line) => line.includes("after the stop")));
});
