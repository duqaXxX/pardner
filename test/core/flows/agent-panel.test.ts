/**
 * The transcript of a subagent the owner asks the app for (`ChatInbound.panelAgent`): what is
 * answered, when a request is held and what wakes it, over the plain agent.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import type {
  AgentRecord,
  RecordEntry,
  SessionEvent,
  TaskOutcome,
} from "../../../src/agent/seam.ts";
import type { AgentPanel } from "../../../src/chat/seam.ts";
import { AgentRuns } from "../../../src/core/sessions/agent-runs.ts";
import { INJECTED_TURN_WAIT } from "../../../src/core/sessions/constants.ts";
import * as texts from "../../../src/core/texts.ts";
import { hold, PLAIN_CAPABILITIES, PlainAgent, say } from "../../support/plain-agent.ts";
import { MessagesWorld } from "./messages-world.ts";

const RUN = "session-1/task-1";

const call = (id: string, output: string | null): RecordEntry => ({
  type: "call",
  callId: id,
  toolName: "probe",
  input: { at: id },
  result: output === null ? null : { isError: false, output, fileChange: null, model: null },
});
const said = (type: "prompt" | "instruction" | "text", text: string): RecordEntry => ({
  type,
  text,
});

const recordOf = (entries: readonly RecordEntry[], tokens = 10): AgentRecord => ({
  entries,
  tokens,
  start: 1000,
  end: 2000,
  model: "plain-model",
  effort: "high",
  folder: "/srv/example",
});

const started = (
  taskId: string,
  run: string,
  parentTaskId: string | null = null,
): SessionEvent => ({
  type: "task_started",
  taskId,
  run,
  kind: "subagent",
  taskType: null,
  description: `${taskId} work`,
  callId: null,
  agentType: null,
  effort: null,
  background: true,
  parentTaskId,
});

const ended = (
  taskId: string,
  status: TaskOutcome = "completed",
  report: string | null = null,
): SessionEvent => ({
  type: "task_ended",
  taskId,
  status,
  summary: "",
  durationMs: null,
  calls: null,
  callId: null,
  report,
  reportSent: false,
  foldNamed: false,
});

const nested = (run: string): SessionEvent => ({
  type: "call_started",
  callId: "nested-1",
  toolName: "probe",
  input: {},
  parentCallId: "outer",
  run,
});

/** A plain agent whose subagents and tasks run in the background, as Claude's do. */
class WithSubagents extends PlainAgent {
  override readonly capabilities = {
    ...PLAIN_CAPABILITIES,
    subagents: true,
    backgroundTasks: true,
  };
}

const PENDING = Symbol("pending");

async function watching(t: TestContext, agent = new WithSubagents()) {
  const source: {
    record: AgentRecord | null;
    reads: [string, string][];
    during?: (() => Promise<void>) | undefined;
    /** What holds a watch of the record back before it opens. */
    opening?: Promise<void> | undefined;
    /** The watches of the record that are open. */
    readonly watches: Set<() => void>;
    /** Each watch opened and closed, and each read, in order. */
    readonly log: string[];
  } = { record: null, reads: [], watches: new Set(), log: [] };
  Object.assign(agent, {
    agentRecord: async (folder: string, run: string) => {
      source.reads.push([folder, run]);
      source.log.push("read");
      const { record, during } = source;
      source.during = undefined;
      await during?.();
      return record;
    },
    watchAgentRecord: async (_folder: string, _run: string, changed: () => void) => {
      source.log.push("watch");
      await source.opening;
      source.watches.add(changed);
      return () => {
        source.log.push("close");
        source.watches.delete(changed);
      };
    },
  });
  const world = await MessagesWorld.make(t, { agent });
  const ref = await world.opened("go");
  const session = agent.sessions[0];
  assert.ok(session);
  const emit = async (...events: SessionEvent[]) => {
    for (const event of events) session.emit(event);
    await world.settle();
  };
  const ask = (have: string | null, asker = "device-a", signal = new AbortController().signal) =>
    world.inbound.panelAgent?.(
      { channel: ref.channel, thread: ref.thread },
      { run: RUN, have, asker },
      signal,
    ) as Promise<AgentPanel>;
  /** The answer, or `PENDING` while the request is held. */
  const now = async <T>(answer: Promise<T>): Promise<T | typeof PENDING> => {
    await world.settle();
    return Promise.race([answer, Promise.resolve(PENDING)]);
  };
  const answered = async (answer: Promise<AgentPanel>): Promise<AgentPanel> => {
    const got = await now(answer);
    assert.notEqual(got, PENDING, "the request is still held");
    return got as AgentPanel;
  };
  const held = async (answer: Promise<AgentPanel>) =>
    assert.equal(await now(answer), PENDING, "the request was answered");
  /** The record now says `entries`, when given, and its watches are told. */
  const written = async (entries?: readonly RecordEntry[]) => {
    if (entries !== undefined) source.record = recordOf(entries);
    for (const changed of [...source.watches]) changed();
    await world.settle();
  };
  return { world, ref, session, source, emit, ask, answered, held, written, agent };
}

/** A run that works, and the request that follows it, held. */
async function following(t: TestContext, agent?: WithSubagents) {
  const rig = await watching(t, agent);
  await rig.emit(started("task-1", RUN));
  rig.source.record = recordOf([said("prompt", "p"), call("a", "done"), call("b", null)]);
  const first = await rig.answered(rig.ask(null));
  const next = rig.ask(first.have);
  await rig.held(next);
  return { ...rig, first, next };
}

test("an ended run is answered at once with its whole record", async (t) => {
  const { world, source, ask, answered } = await watching(t);
  source.record = recordOf([said("prompt", "p"), call("a", null), said("text", "report")], 42);
  const got = await answered(ask(null));
  assert.deepEqual(source.reads, [[world.folder, RUN]]);
  assert.equal(got.base, 0);
  assert.equal(typeof got.have, "string");
  assert.deepEqual(got.facts, {
    ended: true,
    calls: 1,
    tokens: 42,
    start: 1000,
    end: 2000,
    model: "plain-model",
    effort: "high",
    folder: "/srv/example",
  });
  assert.deepEqual(
    got.entries.map((entry) => entry.is),
    ["prompt", "call", "text"],
  );
  const [, step] = got.entries;
  assert.ok(step?.is === "call");
  assert.equal(step.id, "a");
  // No result in an ended run: it gets none.
  assert.deepEqual([step.line.status, step.line.output], ["error", "Stopped"]);
});

test("the answer has the fixture's shape, shared with the app", async (t) => {
  const { emit, source, ask, answered } = await watching(t);
  const fixture = JSON.parse(
    readFileSync(
      join(import.meta.dirname, "..", "..", "fixtures", "agent-panel", "answer.json"),
      "utf8",
    ),
  );
  await emit(started("task-1", RUN));
  source.record = recordOf([
    said("prompt", "p"),
    said("text", "t"),
    said("instruction", "i"),
    call("a", null),
  ]);
  const got = JSON.parse(JSON.stringify(await answered(ask(null))));
  assert.deepEqual(Object.keys(got).sort(), Object.keys(fixture).sort());
  assert.deepEqual(Object.keys(got.facts).sort(), Object.keys(fixture.facts).sort());
  const shape = (entries: { is: string; line?: object }[]) =>
    new Set(entries.flatMap((entry) => Object.keys(entry).map((key) => `${entry.is}.${key}`)));
  const known = shape(fixture.entries);
  for (const key of shape(got.entries)) assert.ok(known.has(key), key);
  // Every key the fixture's running call has, the bot writes (`kind` comes from the tool's words).
  const running = fixture.entries.at(-1).line;
  const written = got.entries.at(-1).line;
  for (const key of Object.keys(running).filter((k) => !["kind", "detail"].includes(k))) {
    assert.ok(key in written, key);
  }
  // Fold words are the pair a thread's line carries.
  for (const entry of fixture.entries) {
    if (entry.line?.fold) assert.equal(entry.line.fold.length, 2);
  }
});

test("a running run is answered at once, then held until the record says something new", async (t) => {
  const { source, emit, first, next, held, answered } = await following(t);
  assert.deepEqual([first.facts.ended, first.facts.status], [false, "running"]);
  // An event with the record as it was: still held.
  await emit(nested(RUN));
  await held(next);
  // Another run's events wake nothing.
  source.record = recordOf([said("prompt", "p"), call("a", "done"), call("b", "ok")]);
  await emit(nested("session-1/other"));
  await held(next);
  await emit(nested(RUN));
  const got = await answered(next);
  // The first call with no result was the third entry: the answer starts there.
  assert.equal(got.base, 2);
  assert.deepEqual(
    got.entries.map((entry) => entry.is === "call" && entry.id),
    ["b"],
  );
});

test("an unchanged read during which something changed reads again at once", async (t) => {
  const { source, emit, next, answered, written } = await following(t);
  const after = recordOf([said("prompt", "p"), call("a", "done"), call("b", "ok")]);
  const reads = source.reads.length;
  source.during = async () => {
    source.record = after;
    await emit(nested(RUN));
  };
  await written();
  const got = await answered(next);
  assert.equal(source.reads.length, reads + 2);
  const last = got.entries.at(-1);
  assert.equal(last?.is === "call" && last.line.output, "ok");
});

test("a read that says something new is answered though something changed during it", async (t) => {
  const { source, emit, next, answered, written } = await following(t);
  const reads = source.reads.length;
  source.during = async () => {
    source.record = recordOf([said("prompt", "p"), call("a", "done"), call("b", "later")]);
    await emit(nested(RUN));
  };
  await written([said("prompt", "p"), call("a", "done"), call("b", "first")]);
  const got = await answered(next);
  assert.equal(source.reads.length, reads + 1);
  const last = got.entries.at(-1);
  assert.equal(last?.is === "call" && last.line.output, "first");
});

test("the run's end answers it, with its outcome", async (t) => {
  for (const [status, word] of [
    ["completed", "finished"],
    ["failed", "failed"],
    ["stopped", "stopped"],
    ["killed", "stopped"],
  ] as const) {
    const { emit, next, answered, ask } = await following(t);
    await emit(ended("task-1", status));
    const got = await answered(next);
    assert.deepEqual([got.facts.ended, got.facts.status], [true, word]);
    // Asked from the start, it is said at once.
    assert.equal((await answered(ask(null))).facts.status, word);
  }
});

test("an end while the agent's own background work runs is no end", async (t) => {
  const { emit, next, held, source, answered, ask } = await following(t);
  await emit(started("command-1", "session-1/command-1", "task-1"));
  await emit(ended("task-1"));
  await held(next);
  source.record = recordOf([said("prompt", "p"), call("a", "done"), call("b", "ok")]);
  await emit({ type: "task_updated", taskId: "task-1", status: "completed", terminal: true });
  const waiting = await answered(next);
  assert.deepEqual([waiting.facts.ended, waiting.facts.status], [false, "running"]);
  const then = ask(waiting.have);
  // Its command ends and wakes it: the same run goes on.
  await emit(ended("command-1"), started("task-1", RUN));
  await held(then);
  await emit(ended("task-1"));
  assert.equal((await answered(then)).facts.ended, true);
});

test("a last text the record does not hold yet is added from the report of the end", async (t) => {
  const { source, emit, next, answered, ask } = await following(t);
  await emit(ended("task-1", "completed", "The report.\n"));
  const got = await answered(next);
  assert.deepEqual(got.entries.at(-1), { is: "text", text: "The report." });
  // It is not an entry that cannot change: the next answer sends it from the record.
  source.record = recordOf([
    said("prompt", "p"),
    call("a", "done"),
    call("b", "ok"),
    said("text", "The report."),
  ]);
  const settled = await answered(ask(got.have));
  // The call that had no result when the run ended is sent again, with the result written since.
  assert.equal(settled.base, 2);
  assert.deepEqual(
    settled.entries.map((entry) => (entry.is === "call" ? entry.line.output : entry)),
    ["ok", { is: "text", text: "The report." }],
  );
});

test("a report the record already ends with is not added again", async (t) => {
  const { source, emit, next, answered } = await following(t);
  source.record = recordOf([
    said("prompt", "p"),
    call("a", "done"),
    call("b", "ok"),
    said("text", "The report."),
  ]);
  await emit(ended("task-1", "completed", "The report.\n"));
  assert.equal((await answered(next)).entries.filter((entry) => entry.is === "text").length, 1);
});

test("a run resumed where the bot does not see it keeps its old report out of the end", async (t) => {
  const { emit, next, ask, answered, written } = await following(t);
  await emit(ended("task-1", "completed", "The report."));
  const first = await answered(next);
  const waiting = ask(first.have);
  await written([
    said("prompt", "p"),
    call("a", "done"),
    call("b", "ok"),
    said("text", "The report."),
    said("instruction", "again"),
  ]);
  const got = await answered(waiting);
  assert.equal(got.entries.at(-1)?.is, "instruction");
});

test("a session closed under a followed run ends it as stopped", async (t) => {
  const { world, ref, next, answered } = await following(t);
  await world.sessions.get(ref.channel, ref.thread)?.close();
  const got = await answered(next);
  assert.deepEqual([got.facts.ended, got.facts.status], [true, "stopped"]);
});

test("a followed run keeps its outcome when the next session is built as its own closes", async (t) => {
  const { world, ref, next, written, answered } = await following(t);
  const first = world.sessions.get(ref.channel, ref.thread);
  const closing = first?.close();
  assert.notEqual(world.sessions.get(ref.channel, ref.thread), first);
  await written();
  await closing;
  const got = await answered(next);
  assert.deepEqual([got.facts.ended, got.facts.status], [true, "stopped"]);
});

test("an ended run keeps its outcome under a held request once its session closes", async (t) => {
  const { world, ref, emit, next, ask, answered, held, written } = await following(t);
  await emit(ended("task-1", "failed"));
  const first = await answered(next);
  const waiting = ask(first.have);
  await held(waiting);
  await world.sessions.get(ref.channel, ref.thread)?.close();
  await written();
  // Nothing new to say: the outcome was not lost, so the answer would be the same.
  await held(waiting);
});

test("a terminal update alone ends the run once its report is given up", async (t) => {
  const { world, emit, next, held, answered } = await following(t);
  await emit({ type: "task_updated", taskId: "task-1", status: "failed", terminal: true });
  await held(next);
  await world.clock.advance(INJECTED_TURN_WAIT + 1);
  const got = await answered(next);
  assert.deepEqual([got.facts.ended, got.facts.status], [true, "failed"]);
});

test("a run that its process takes down is answered as stopped, with the record as it stands", async (t) => {
  const { session, next, answered, ask } = await following(t);
  session.kill();
  const got = await answered(next);
  assert.deepEqual([got.facts.ended, got.facts.status], [true, "stopped"]);
  assert.equal((await answered(ask(null))).facts.status, "stopped");
});

/** A run launched inside a turn that still works, as an agent's is, and the request that follows it. */
async function launched(t: TestContext, agent = new WithSubagents()) {
  const rig = await watching(t, agent);
  agent.next(say("Working"), hold());
  await rig.world.says("a long job", rig.ref.thread);
  await rig.emit(started("task-1", RUN));
  rig.source.record = recordOf([said("prompt", "p"), call("a", "done"), call("b", null)]);
  const first = await rig.answered(rig.ask(null));
  const next = rig.ask(first.have);
  await rig.held(next);
  return { ...rig, next };
}

test("a /stop of an idle session ends its background subagent's run as stopped", async (t) => {
  const { world, ref, session, next, answered, ask } = await launched(t);
  session.release();
  await world.settle();
  assert.equal(world.sessions.get(ref.channel, ref.thread)?.busy, false);
  await world.says("/stop", ref.thread);
  const got = await answered(next);
  assert.deepEqual([got.facts.ended, got.facts.status], [true, "stopped"]);
  assert.equal((await answered(ask(null))).facts.status, "stopped");
});

test("a /terminal during a turn ends the run as stopped", async (t) => {
  const agent = new WithSubagents({ terminal: true });
  const { world, ref, next, answered, ask } = await launched(t, agent);
  await world.says("/terminal", ref.thread);
  await world.settle();
  assert.equal(world.sessions.get(ref.channel, ref.thread)?.busy, false);
  const got = await answered(next);
  assert.deepEqual([got.facts.ended, got.facts.status], [true, "stopped"]);
  assert.equal((await answered(ask(null))).facts.status, "stopped");
});

test("a run already said over when its process goes keeps that outcome", async (t) => {
  const { session, emit, next, answered } = await following(t);
  await emit({ type: "task_updated", taskId: "task-1", status: "completed", terminal: true });
  session.kill();
  assert.equal((await answered(next)).facts.status, "finished");
});

test("a launch whose record is not there yet is sent again once it names its run", async (t) => {
  const { emit, source, ask, answered } = await watching(t);
  await emit(started("task-1", RUN));
  const launch = (run: string | null): RecordEntry => ({
    ...(call("l", "launched") as Extract<RecordEntry, { type: "call" }>),
    agent: {
      name: "Look",
      type: null,
      effort: null,
      run,
      ...(run === null && { awaited: true as const }),
    },
  });
  source.record = recordOf([said("prompt", "p"), launch(null), call("a", "done")]);
  const first = await answered(ask(null));
  const next = ask(first.have);
  source.record = recordOf([said("prompt", "p"), launch("session-1/child"), call("a", "done")]);
  await emit(nested(RUN));
  const got = await answered(next);
  assert.equal(got.base, 1);
  const [step] = got.entries;
  assert.equal(step?.is === "call" && step.line.run, "session-1/child");
});

const handed = (text: string): RecordEntry => ({ type: "text", text, report: true });
const texted = (entries: AgentPanel | { refusal: string }) =>
  "entries" in entries
    ? entries.entries.map((entry) => (entry.is === "call" ? entry.id : entry.text))
    : [];

test("the report a run handed back stands last once it has ended", async (t) => {
  const { source, emit, ask, answered } = await watching(t);
  await emit(started("task-1", RUN));
  source.record = recordOf([
    said("prompt", "p"),
    call("a", "done"),
    handed("THE REPORT"),
    said("text", "I have sent it."),
  ]);
  const live = await answered(ask(null));
  assert.deepEqual(texted(live), ["p", "a", "THE REPORT", "I have sent it."]);
  const next = ask(live.have);
  await emit(ended("task-1", "completed", "THE REPORT"));
  const got = await answered(next);
  // The view holds what comes before the report: the answer starts where it moved from.
  assert.equal(got.base, 2);
  assert.deepEqual(texted(got), ["I have sent it.", "THE REPORT"]);
  assert.deepEqual(texted(await answered(ask(null))), ["p", "a", "I have sent it.", "THE REPORT"]);
});

test("a report handed back before the caller's last instruction stays where it was", async (t) => {
  const { source, ask, answered } = await watching(t);
  source.record = recordOf([
    said("prompt", "p"),
    handed("first report"),
    said("instruction", "more"),
    said("text", "second"),
  ]);
  const got = await answered(ask(null));
  assert.deepEqual(texted(got), ["p", "first report", "more", "second"]);
  // The app cuts an earlier report: the answer says which text was handed back as one.
  assert.deepEqual(
    got.entries.flatMap((entry) => (entry.is === "text" ? [[entry.text, entry.report]] : [])),
    [
      ["first report", true],
      ["second", undefined],
    ],
  );
});

test("a stop of the bot settles no held request", async (t) => {
  const { world, next } = await following(t);
  world.stopping.abort();
  await world.sessions.closeAll();
  assert.equal(await next, undefined);
});

test("a dropped request is answered nothing", async (t) => {
  const { ask, first, answered } = await following(t);
  const drop = new AbortController();
  const other = ask(first.have, "device-b", drop.signal);
  drop.abort();
  assert.equal(await answered(other as Promise<AgentPanel>), undefined);
});

test("a second request of a device for a run answers the first; another device's does not", async (t) => {
  const { ask, first, next, held, answered } = await following(t);
  const other = ask(first.have, "device-b");
  await held(next);
  const again = ask(first.have);
  assert.equal((await answered(next)).have, first.have);
  await held(again);
  await held(other);
});

test("a run with no record yet waits for its first event", async (t) => {
  const { emit, source, ask, held, answered } = await watching(t);
  await emit(started("task-1", RUN));
  const waiting = ask(null);
  await held(waiting);
  source.record = recordOf([said("prompt", "p")]);
  await emit(nested(RUN));
  assert.equal((await answered(waiting)).entries.length, 1);
});

test("no record, no thread and an agent that keeps none are refusals", async (t) => {
  const { world, ref, ask, answered } = await watching(t);
  assert.deepEqual(await answered(ask(null)), { refusal: texts.AGENT_NO_TRANSCRIPT });
  const signal = new AbortController().signal;
  const request = { run: RUN, have: null, asker: "d" };
  assert.deepEqual(await world.inbound.panelAgent?.({ channel: ref.channel }, request, signal), {
    refusal: texts.PANEL_NO_FOLDER,
  });
  assert.deepEqual(
    await world.inbound.panelAgent?.({ channel: "no", thread: ref.thread }, request, signal),
    { refusal: texts.PANEL_NO_FOLDER },
  );
  const plain = await MessagesWorld.make(t, { agent: new PlainAgent() });
  const other = await plain.opened("go");
  assert.deepEqual(await plain.inbound.panelAgent?.(other, request, signal), {
    refusal: texts.AGENT_NO_TRANSCRIPT,
  });
});

test("prompt, instructions, texts and report are cut at 64 KiB", async (t) => {
  const { source, ask, answered } = await watching(t);
  const long = `${"\u00e9".repeat(100)}\n`.repeat(1000);
  source.record = recordOf([
    said("prompt", long),
    said("instruction", long),
    said("text", long),
    said("text", "x".repeat(70_000)),
  ]);
  const got = await answered(ask(null));
  for (const entry of got.entries) {
    assert.ok(entry.is !== "call");
    const bytes = Buffer.byteLength(entry.text);
    assert.ok(bytes <= 65_536 && bytes > 65_000, `${entry.is} ${bytes}`);
  }
});

test("a have this bot did not write is answered from the start", async (t) => {
  const { source, ask, answered } = await watching(t);
  source.record = recordOf([said("prompt", "p")]);
  for (const have of ["", "x", "99.abc", "-1.abc"]) {
    const got = await answered(ask(have));
    assert.ok(got.base <= 1, have);
    assert.equal(got.entries.length, 1 - got.base, have);
  }
});

/** The entries a view holds once `answer` is added to what it held. */
const merged = (held: AgentPanel["entries"], answer: AgentPanel): AgentPanel["entries"] => [
  ...held.slice(0, answer.base),
  ...answer.entries,
];

test("a change of the record answers the held request, with no event of the run", async (t) => {
  const { next, answered, written } = await following(t);
  await written([said("prompt", "p"), call("a", "done"), call("b", "ok")]);
  const got = await answered(next);
  assert.equal(got.base, 2);
  assert.deepEqual(
    got.entries.map((entry) => entry.is === "call" && entry.line.output),
    ["ok"],
  );
});

test("an ended run is held until its record says more", async (t) => {
  const { emit, next, held, answered, ask, written } = await following(t);
  await emit(ended("task-1"));
  const got = await answered(next);
  const after = ask(got.have);
  await held(after);
  // Told of a change that says nothing new, it waits on.
  await written();
  await held(after);
  await written([
    said("prompt", "p"),
    call("a", "done"),
    call("b", "ok"),
    said("text", "Last words."),
  ]);
  const last = await answered(after);
  assert.equal(last.facts.ended, true);
  assert.deepEqual(last.entries.at(-1), { is: "text", text: "Last words." });
});

test("each turn closes the record's watch and opens another before it reads", async (t) => {
  const { source, next, held, answered, written } = await following(t);
  // The first ask read once and was answered; the second is held on a watch of its own.
  assert.deepEqual(source.log, ["watch", "read", "close", "watch", "read"]);
  assert.equal(source.watches.size, 1);
  source.log.splice(0);
  await written();
  await held(next);
  assert.deepEqual(source.log, ["close", "watch", "read"]);
  assert.equal(source.watches.size, 1);
  await written([said("prompt", "p")]);
  await answered(next);
  assert.equal(source.watches.size, 0, "answered, it watches nothing");
});

test("no watch is left by a request that is dropped, cut by a stop or whose read fails", async (t) => {
  const dropped = await following(t);
  const drop = new AbortController();
  const other = dropped.ask(dropped.first.have, "device-b", drop.signal);
  await dropped.held(other);
  assert.equal(dropped.source.watches.size, 2);
  drop.abort();
  assert.equal(await dropped.answered(other), undefined);
  assert.equal(dropped.source.watches.size, 1);

  const stopped = await following(t);
  stopped.world.stopping.abort();
  await stopped.world.sessions.closeAll();
  assert.equal(await stopped.answered(stopped.next), undefined);
  assert.equal(stopped.source.watches.size, 0);

  const failing = await following(t);
  failing.source.during = async () => {
    throw new Error("unreadable");
  };
  await failing.written();
  await assert.rejects(failing.answered(failing.next), /unreadable/);
  assert.equal(failing.source.watches.size, 0);
});

test("a watch that opens after its request was dropped is closed, and nothing is read", async (t) => {
  const { source, ask, answered } = await watching(t);
  source.record = recordOf([said("prompt", "p")]);
  let open = () => {};
  source.opening = new Promise((resolve) => {
    open = resolve;
  });
  const drop = new AbortController();
  const waiting = ask(null, "device-a", drop.signal);
  drop.abort();
  open();
  assert.equal(await answered(waiting), undefined);
  assert.deepEqual(source.log, ["watch", "close"]);
  assert.equal(source.watches.size, 0);
});

test("an agent with no watch is read at the run's events alone", async (t) => {
  const agent = new WithSubagents();
  const rig = await watching(t, agent);
  Object.assign(agent, { watchAgentRecord: undefined });
  await rig.emit(started("task-1", RUN));
  rig.source.record = recordOf([said("prompt", "p")]);
  const first = await rig.answered(rig.ask(null));
  const next = rig.ask(first.have);
  await rig.held(next);
  rig.source.record = recordOf([said("prompt", "p"), said("text", "t")]);
  await rig.held(next);
  await rig.emit(nested(RUN));
  assert.deepEqual(texted(await rig.answered(next)), ["t"]);
});

test("the thread's runs are looked up at each turn: a run that starts again in new ones is followed", async (t) => {
  const { world, emit, next, answered, ask, held, written, source } = await following(t);
  await emit(ended("task-1"));
  const ran = await answered(next);
  const waiting = ask(ran.have);
  await held(waiting);
  // An idle close or a restart of the session makes new runs; the record's watch wakes the hold.
  const fresh = new AgentRuns(10);
  world.sessions.agentRuns = () => fresh;
  fresh.started("task-1", RUN);
  await written();
  const again = await answered(waiting);
  assert.deepEqual([again.facts.ended, again.facts.status], [false, "running"]);
  const then = ask(again.have);
  await held(then);
  // The new runs' own events wake it: the record says more, and no watch is told.
  source.record = recordOf([said("prompt", "p"), said("text", "more")]);
  await held(then);
  fresh.stepped(RUN);
  assert.equal((await answered(then)).facts.ended, false);
});

test("the leading entries that cannot change stop at a call with no result, the run over or not", async (t) => {
  const { source, emit, ask, answered, written } = await watching(t);
  await emit(started("task-1", RUN));
  source.record = recordOf([said("prompt", "p"), call("a", "done"), call("b", null)]);
  await emit(ended("task-1", "stopped"));
  const first = await answered(ask(null));
  const next = ask(first.have);
  // A result written after the end.
  await written([said("prompt", "p"), call("a", "done"), call("b", "ok"), said("text", "t")]);
  const got = await answered(next);
  assert.equal(got.base, 2);
  const step = merged(first.entries, got)[2];
  assert.equal(step?.is === "call" && step.line.output, "ok");
});

test("a launch still waiting for its run can change after the end too", async (t) => {
  const { source, ask, answered, written } = await watching(t);
  const launch = (run: string | null): RecordEntry => ({
    ...(call("l", "launched") as Extract<RecordEntry, { type: "call" }>),
    agent: {
      name: "Look",
      type: null,
      effort: null,
      run,
      ...(run === null && { awaited: true as const }),
    },
  });
  source.record = recordOf([said("prompt", "p"), launch(null), call("a", "done")]);
  const first = await answered(ask(null));
  assert.equal(first.facts.ended, true);
  const next = ask(first.have);
  await written([said("prompt", "p"), launch("session-1/child"), call("a", "done")]);
  const got = await answered(next);
  assert.equal(got.base, 1);
  const [step] = got.entries;
  assert.equal(step?.is === "call" && step.line.run, "session-1/child");
});

test("a view that watched the end keeps the record's order once the run starts again", async (t) => {
  const { source, emit, ask, answered } = await watching(t);
  await emit(started("task-1", RUN));
  const before = [
    said("prompt", "p"),
    call("a", "done"),
    handed("THE REPORT"),
    said("text", "I have sent it."),
  ];
  source.record = recordOf(before);
  await emit(ended("task-1", "completed", "THE REPORT"));
  const first = await answered(ask(null));
  // The view asks again only once the run has started again and been spoken to.
  source.record = recordOf([...before, said("instruction", "more")]);
  await emit(started("task-1", RUN));
  const got = await answered(ask(first.have));
  assert.deepEqual(texted({ ...got, entries: merged(first.entries, got) }), [
    "p",
    "a",
    "THE REPORT",
    "I have sent it.",
    "more",
  ]);
});

test("a run that does not run and has no record is refused on a first ask and on a forced one only", async (t) => {
  const { source, ask, answered, held, written } = await watching(t);
  source.record = recordOf([said("prompt", "p")]);
  const first = await answered(ask(null));
  // The record is gone: a later ask is held, not refused.
  source.record = null;
  const later = ask(first.have);
  await held(later);
  await written();
  await held(later);
  // The newer request of the device forces the held one, whose answer the app drops.
  const newer = ask(first.have);
  assert.deepEqual(await answered(later), { refusal: texts.AGENT_NO_TRANSCRIPT });
  await held(newer);
  await written([said("prompt", "p"), said("text", "back")]);
  assert.equal((await answered(newer)).entries.length, 1);
});

test("a nested agent that starts, takes its first step or ends wakes its parent's request", async (t) => {
  const { emit, next, held, answered, ask, source } = await following(t);
  // Each state of the parent's record holds one more text than the one before.
  const words: RecordEntry[] = [said("prompt", "p"), call("a", "done"), call("b", "ok")];
  const wrote = (text: string) => {
    words.push(said("text", text));
    source.record = recordOf([...words]);
  };
  const child = "session-1/child";
  const last = (got: AgentPanel) => texted(got).at(-1);

  wrote("started");
  await emit(started("child", child, "task-1"));
  let got = await answered(next);
  assert.equal(last(got), "started");
  let waiting = ask(got.have);
  await held(waiting);

  wrote("stepped");
  await emit(nested(child));
  got = await answered(waiting);
  assert.equal(last(got), "stepped");
  waiting = ask(got.have);
  await held(waiting);

  // Its later steps are its own view's alone.
  wrote("again");
  await emit(nested(child));
  await held(waiting);

  await emit(ended("child"));
  assert.equal(last(await answered(waiting)), "again");
});
