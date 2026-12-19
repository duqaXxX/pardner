/**
 * Whether a thread is told to the app as working (`workingAside`), from the set of background
 * tasks an agent says lives (`tasks_live`, `declaredTasks`): what names the thread, what stops
 * naming it, and that `Stop` and `/terminal` end whatever names it. Every value the chat is told
 * is read, not only the last.
 */
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { Capabilities, SessionEvent } from "../../../src/agent/seam.ts";
import { INJECTED_TURN_WAIT } from "../../../src/core/sessions/constants.ts";
import type { ThreadSession } from "../../../src/core/sessions/session.ts";
import {
  hold,
  PLAIN_CAPABILITIES,
  PlainAgent,
  type PlainSession,
  say,
} from "../../support/plain-agent.ts";
import { settledTurn } from "../../support/settle.ts";
import { AskingWorld } from "../flows/asking-world.ts";

const SAYS: Partial<Capabilities> = {
  promptDuringTurn: true,
  backgroundTasks: true,
  foldedNotifications: true,
  declaredTasks: true,
};

/** A plain agent that runs background tasks and says which of them live. */
class Declaring extends PlainAgent {
  override readonly capabilities: Capabilities = { ...PLAIN_CAPABILITIES, ...SAYS };
}

/** The same one, which also says whether it works. */
class Stating extends PlainAgent {
  override readonly capabilities: Capabilities = {
    ...PLAIN_CAPABILITIES,
    ...SAYS,
    declaredState: true,
  };
}

/** The same one, which takes one prompt at a time: a prompt waits for the reports to come. */
class Queuing extends PlainAgent {
  override readonly capabilities: Capabilities = {
    ...PLAIN_CAPABILITIES,
    ...SAYS,
    promptDuringTurn: false,
  };
}

/** A plain agent that runs background tasks and says nothing of which live. */
class Pairing extends PlainAgent {
  override readonly capabilities: Capabilities = {
    ...PLAIN_CAPABILITIES,
    ...SAYS,
    declaredTasks: false,
  };
}

const live = (...taskIds: string[]): SessionEvent => ({ type: "tasks_live", taskIds });

const started = (taskId: string): SessionEvent => ({
  type: "task_started",
  taskId,
  kind: "other",
  taskType: null,
  description: `watch ${taskId}`,
  callId: null,
  agentType: null,
  effort: null,
  background: true,
  parentTaskId: null,
});

const ended = (taskId: string): SessionEvent => ({
  type: "task_ended",
  taskId,
  status: "completed",
  summary: "done",
  durationMs: null,
  calls: null,
  callId: null,
  report: null,
  reportSent: false,
  foldNamed: true,
});

const turnEnd = (session: PlainSession, words: string | null): SessionEvent => ({
  type: "turn_ended",
  sessionId: session.id,
  startedBy: "agent",
  finalText: words,
  ending: "done",
  steps: words === null ? 0 : 1,
  answers: [],
  tokens: {},
  cost: null,
});

/** The first events of a turn the agent starts by itself and that says something. */
const opening: readonly SessionEvent[] = [
  { type: "message_started", parentCallId: null },
  { type: "text_started" },
  { type: "text_delta", text: "Reported." },
];

async function until(what: string, test: () => boolean): Promise<void> {
  for (let round = 0; round < 400 && !test(); round += 1) await settledTurn();
  assert.ok(test(), what);
}

async function settle(): Promise<void> {
  for (let round = 0; round < 20; round += 1) await settledTurn();
}

/** A thread whose first prompt's turn runs and is held open, with every value told from here on. */
async function prompted(t: TestContext, agent: PlainAgent = new Declaring()) {
  const w = await AskingWorld.make(t, { agent, botState: true });
  const { session } = w.thread();
  agent.next(say("Started."), hold());
  await session.submit("start it");
  await until("the first turn holds", () => agent.sessions[0]?.holding === true);
  const plain = agent.sessions[0];
  assert.ok(plain);
  const told: boolean[] = [];
  const sink = w.provider.botState;
  assert.ok(sink);
  const real = sink.channelChanged.bind(sink);
  Object.assign(sink, {
    channelChanged: (channel: string, check: boolean) => {
      if (!check) told.push(session.workingAside);
      real(channel, check);
    },
  });
  /** The agent says `events`, and the session has read them when this returns. */
  const says = async (...events: readonly SessionEvent[]) => {
    for (const event of events) plain.emit(event);
    await settle();
  };
  const finish = async () => {
    plain.release();
    await until("the prompt's turn ended", () => !session.busy);
    await settle();
  };
  const report = async (words: string | null) =>
    says(...(words === null ? [] : opening), turnEnd(plain, words));
  return { w, agent, session, plain, told, says, finish, report };
}

/** A thread whose task runs on after the prompt that started it was answered. */
async function working(t: TestContext, agent?: PlainAgent) {
  const r = await prompted(t, agent);
  await r.says(started("task-1"), live("task-1"));
  await r.finish();
  assert.equal(r.session.workingAside, true);
  return r;
}

/** A thread whose task ended inside the prompt's turn, which did not take its notification. */
async function unfolded(t: TestContext, tasks: readonly string[] = ["task-1"], agent?: PlainAgent) {
  const r = await prompted(t, agent);
  await r.says(...tasks.map(started), live(...tasks), ...tasks.map(ended), live());
  await r.finish();
  return r;
}

test("a task in the set names the thread, during its prompt's turn and after it, and an empty set does not", async (t) => {
  const r = await prompted(t);
  await r.says(live("task-1"));
  assert.equal(r.session.workingAside, true, "named as soon as the task lives");
  await r.finish();
  assert.equal(r.session.workingAside, true, "named after the answer");
  await r.says(live());
  assert.equal(r.session.workingAside, false, "no task and no report to come");
  assert.deepEqual(r.told, [true, false]);
});

test("a prompt sent during a task never drops the name", async (t) => {
  const r = await working(t);
  r.agent.next(say("Again."), hold());
  await r.session.submit("one more");
  await until("the second turn holds", () => r.plain.holding);
  await settle();
  assert.equal(r.session.workingAside, true);
  await r.finish();
  assert.equal(r.session.workingAside, true);
  assert.ok(!r.told.includes(false), JSON.stringify(r.told));
});

test("a task that leaves the set with no end of its own drops the name at once", async (t) => {
  const r = await working(t);
  await r.says(live());
  assert.equal(r.session.workingAside, false, "no clock was advanced");
  assert.deepEqual(r.told, [true, false]);
});

test("a task's end keeps the name through its report turn, told idle once, at that turn's end", async (t) => {
  const r = await working(t);
  await r.says(
    { type: "task_updated", taskId: "task-1", terminal: true } as SessionEvent,
    ended("task-1"),
    live(),
  );
  assert.equal(r.session.workingAside, true, "the report is awaited");
  await r.says(...opening);
  assert.equal(r.session.workingAside, true, "the report turn runs");
  await r.report("Reported.");
  await until("idle at the report's end", () => !r.session.workingAside);
  assert.deepEqual(r.told, [true, false]);
});

test("a task that ends inside a prompt's turn and is reported after it is named again from that turn's end", async (t) => {
  const r = await unfolded(t);
  assert.equal(r.session.workingAside, true);
  await r.report("Reported.");
  await until("idle at the report's end", () => !r.session.workingAside);
  assert.deepEqual(r.told, [true, false, true, false]);
});

test("such a task whose report turn says nothing leaves no name behind", async (t) => {
  const r = await unfolded(t);
  await r.report(null);
  assert.equal(r.session.workingAside, false);
  assert.deepEqual(r.told, [true, false, true, false], "told at once, with no clock advanced");
  await r.w.clock.advance(INJECTED_TURN_WAIT);
  await settle();
  assert.equal(r.session.workingAside, false);
});

test("two such tasks keep the name after the first one's empty report turn, until the second report", async (t) => {
  const r = await unfolded(t, ["task-1", "task-2"]);
  assert.equal(r.session.workingAside, true);
  await r.report(null);
  assert.equal(r.session.workingAside, true, "the second report is still to come");
  await r.report("Reported.");
  await until("idle at the last report's end", () => !r.session.workingAside);
  assert.deepEqual(r.told, [true, false, true, false]);
});

test("two such tasks whose second report never comes keep the name until the wait ends", async (t) => {
  const r = await unfolded(t, ["task-1", "task-2"]);
  await r.report(null);
  assert.equal(r.session.workingAside, true);
  await r.w.clock.advance(INJECTED_TURN_WAIT);
  await until("idle once the wait is over", () => !r.session.workingAside);
  await until("the chat was told", () => r.told.at(-1) === false);
});

test("the empty report turn of a command that ended between turns settles that command, not a task still to be reported", async (t) => {
  const r = await prompted(t);
  await r.says(
    { type: "message_started", parentCallId: null },
    {
      type: "call_started",
      callId: "call-2",
      toolName: "Run",
      input: { command: "watch" },
      parentCallId: null,
    },
    { ...started("task-2"), kind: "command", callId: "call-2" } as SessionEvent,
    {
      type: "call_ended",
      callId: "call-2",
      isError: false,
      output: null,
      images: [],
      fileChange: null,
      model: null,
      parentCallId: null,
    },
    started("task-1"),
    live("task-1", "task-2"),
    ended("task-1"),
    live("task-2"),
  );
  await r.finish();
  await r.says({ ...ended("task-2"), callId: "call-2" } as SessionEvent, live());
  await r.report(null);
  assert.equal(r.session.workingAside, true, "task-1's report is still to come");
  await r.report("Reported.");
  await until("idle at task-1's report's end", () => !r.session.workingAside);
});

test("a prompt that waits for two reports is not sent after the first one's empty turn", async (t) => {
  const r = await unfolded(t, ["task-1", "task-2"], new Queuing());
  r.agent.next(say("Next."));
  await r.session.submit("next one");
  await settle();
  assert.equal(r.plain.prompts.length, 1, "it waits for the reports");
  await r.report(null);
  assert.equal(r.plain.prompts.length, 1, "it still waits for the second report");
  await r.report("Reported.");
  await until("it is sent after the last report", () => r.plain.prompts.length === 2);
});

test("a plain prompt's turn never names the thread", async (t) => {
  const r = await prompted(t);
  assert.equal(r.session.workingAside, false);
  await r.finish();
  assert.equal(r.session.workingAside, false);
  assert.ok(!r.told.includes(true), JSON.stringify(r.told));
});

test("a turn the agent starts by itself names the thread from its first event to its end", async (t) => {
  const r = await prompted(t);
  await r.finish();
  await r.says(...opening);
  assert.equal(r.session.workingAside, true);
  await r.report("Reported.");
  await until("idle at the run's end", () => !r.session.workingAside);
});

test("a new process starts with an empty set", async (t) => {
  const r = await working(t);
  r.plain.kill();
  await until("idle without a process", () => !r.session.workingAside);
  r.agent.next(say("Back."), hold());
  await r.session.submit("again");
  await until("the second process's turn holds", () => r.agent.sessions[1]?.holding === true);
  assert.equal(r.session.workingAside, false);
  r.agent.sessions[1]?.release();
  await until("the second turn ended", () => !r.session.workingAside && !r.session.busy);
});

/** The states of a thread with no turn running in which it is named. */
const NAMED = {
  "a task lives": working,
  "a report is awaited": async (t: TestContext) => {
    const r = await working(t);
    await r.says(ended("task-1"), live());
    return r;
  },
  "a task ended inside its prompt's turn": unfolded,
} as const;

const ENDS = {
  "a lost process": async (r: { plain: PlainSession }) => r.plain.kill(),
  "a close": async (r: { session: ThreadSession }) => void (await r.session.close("test", false)),
  "/terminal": async (r: { session: ThreadSession }) => void (await r.session.moveToTerminal()),
  "a stop": async (r: { session: ThreadSession }) => void (await r.session.stop()),
} as const;

for (const [state, make] of Object.entries(NAMED)) {
  for (const [end, apply] of Object.entries(ENDS)) {
    test(`${end} while ${state} drops the name and tells the chat`, async (t) => {
      const r = await make(t);
      assert.equal(r.session.workingAside, true);
      await apply(r);
      await until("idle", () => !r.session.workingAside);
      await until("the chat was told", () => r.told.at(-1) === false);
    });
  }
}

test("stopForTerminal ends the task and drops the name", async (t) => {
  const r = await working(t);
  await r.session.stopForTerminal();
  await until("idle", () => !r.session.workingAside);
  await until("the chat was told", () => r.told.at(-1) === false);
});

test("a process dropped with nothing after it tells the chat", async (t) => {
  const r = await working(t);
  const inside = r.session as unknown as {
    dropClient(awaitExit: boolean, tellPlanLoss: boolean): Promise<void>;
  };
  await inside.dropClient(false, false);
  assert.equal(r.session.workingAside, false);
  assert.equal(r.told.at(-1), false);
});

test("/terminal after an approval a background task asked for drops the name", async (t) => {
  const r = await working(t, new Stating());
  await r.says(
    { type: "state_changed", state: "waiting" },
    { type: "state_changed", state: "working" },
  );
  await r.session.moveToTerminal();
  await settle();
  assert.equal(r.session.workingAside, false);
  assert.equal(r.told.at(-1), false);
});

for (const [state, make] of Object.entries(NAMED)) {
  test(`Stop has work to stop while ${state}`, async (t) => {
    const r = await make(t);
    assert.equal(r.session.workingAside, true);
    assert.equal(await r.session.stop(), true);
    assert.equal(r.plain.closed, true, "the process is closed, which ends every task");
  });
}

test("Stop ends a task the core never saw start", async (t) => {
  const r = await prompted(t);
  await r.finish();
  await r.says(live("unseen"));
  assert.equal(r.session.workingAside, true);
  assert.equal(await r.session.stop(), true);
  assert.equal(r.plain.closed, true);
  assert.equal(r.session.workingAside, false);
});

test("Stop with a turn running stops the tasks of the set the core never saw start", async (t) => {
  const r = await prompted(t);
  const stopped: string[] = [];
  Object.assign(r.plain, {
    stopTask: async (taskId: string) => {
      stopped.push(taskId);
    },
  });
  await r.says(started("task-1"), live("task-1", "unseen"));
  assert.equal(await r.session.stop(), true);
  assert.deepEqual(stopped.sort(), ["task-1", "unseen"]);
});

/** Holds the write of the task's end once its line changed and before the chat has answered. */
function holdEnd(session: ThreadSession) {
  type Holder = { feed(event: SessionEvent): Promise<unknown> };
  const inside = session as unknown as { taskReplies: Map<string, Holder> };
  const [holder] = [...inside.taskReplies.values()];
  assert.ok(holder, "a reply holds the task");
  const real = holder.feed.bind(holder);
  let open: () => void = () => {};
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  const gate = { reached: false, go: () => open() };
  holder.feed = async (event: SessionEvent) => {
    if (event.type !== "task_ended" || gate.reached) return real(event);
    const written = real(event);
    gate.reached = true;
    await written;
    await wait;
  };
  return gate;
}

test("Stop while a task's end is being written has work to stop, and leaves no name", async (t) => {
  const r = await working(t);
  const gate = holdEnd(r.session);
  r.plain.emit(ended("task-1"));
  r.plain.emit(live());
  await until("the end is being written", () => gate.reached);
  assert.equal(r.session.workingAside, true);
  const stopping = r.session.stop();
  await settle();
  gate.go();
  assert.equal(await stopping, true);
  await until("idle", () => !r.session.workingAside);
});

test("a prompt sent right after a /terminal given during a task's last write leaves no name", async (t) => {
  const r = await working(t);
  const gate = holdEnd(r.session);
  r.plain.emit(ended("task-1"));
  r.plain.emit(live());
  await until("the end is being written", () => gate.reached);
  const moving = r.session.moveToTerminal();
  await settle();
  gate.go();
  await moving;
  r.agent.next(say("Next."), hold());
  await r.session.submit("next");
  await until("the next turn holds", () => r.agent.sessions[1]?.holding === true);
  r.agent.sessions[1]?.release();
  await until("the next turn ended", () => !r.session.busy);
  await settle();
  assert.equal(r.session.workingAside, false);
});

test("an agent that does not say which tasks live is read from its tasks' own events", async (t) => {
  const r = await prompted(t, new Pairing());
  await r.says(started("task-1"));
  await r.finish();
  assert.equal(r.session.workingAside, true, "the task runs");
  await r.says(ended("task-1"));
  assert.equal(r.session.workingAside, true, "its report is awaited");
  await r.w.clock.advance(INJECTED_TURN_WAIT);
  await until("idle once the wait is over", () => !r.session.workingAside);
});

test("a set said by an agent that declares none is not read", async (t) => {
  const r = await prompted(t, new Pairing());
  await r.finish();
  await r.says(live("task-1"));
  assert.equal(r.session.workingAside, false);
});
