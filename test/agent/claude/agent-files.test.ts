/**
 * The hooks that failed on a subagent's calls, read from its own file
 * (`<session>/subagents/agent-<task_id>.jsonl`, Claude Code 2.1.352, 2026-12-19), and the order a
 * failure reaches the core in: after the record that starts its call, whatever the read held.
 * The files are real and the records of the stream are written to the shapes of `sdk.d.ts`
 * 0.3.352 (`task_started`, `task_notification`, `parent_tool_use_id`).
 */
import assert from "node:assert/strict";
import { access, appendFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock, type TestContext, test } from "node:test";
import { AgentFiles, logger as agentLogger } from "../../../src/agent/claude/agent-files.ts";
import { ClaudeSession } from "../../../src/agent/claude/session.ts";
import { Transcript } from "../../../src/agent/claude/transcript.ts";
import type { SessionEvent } from "../../../src/agent/seam.ts";
import { type Batch, FakeSdk, written } from "../../support/fake-query.ts";
import { type JsonObject, sdkJson, sdkRecords } from "../../support/fixtures.ts";

const LIMIT = { timeout: 10_000 };
const MODEL_COMMAND = sdkJson("model-command") as JsonObject[];
const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false,
  );
const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 20));
// The id the fake process gives the replay of the prompt, the first record of the stream: the first id holds.
const SESSION = "68da9311-0000-4000-8000-000000000001";
const PROMPT = { id: "00000000-0000-4000-8000-0000000000b1", content: "go" };
const CONFIG = {
  folder: "/srv/alice/app",
  resume: null,
  settingsSources: ["user", "project", "local"],
  model: null,
  effort: null,
  chrome: false,
} as const;

const stamp = { session_id: SESSION, uuid: "00000000-0000-4000-8000-000000000001" };
const started = (task: string, call: string): JsonObject => ({
  type: "system",
  subtype: "task_started",
  task_id: task,
  tool_use_id: call,
  description: "Fix the fold",
  task_type: "local_agent",
  subagent_type: "implementer",
  is_backgrounded: true,
  ...stamp,
});
const finished = (task: string, call: string): JsonObject => ({
  type: "system",
  subtype: "task_notification",
  task_id: task,
  tool_use_id: call,
  status: "completed",
  summary: "done",
  output_file: "",
  usage: { tool_uses: 1, duration_ms: 5, total_tokens: 9 },
  ...stamp,
});
/** An assistant record whose one `Bash` call is `call`, of the agent whose Agent call is `parent` (null: the session's own). */
const callRecord = (call: string, parent: string | null): JsonObject => ({
  type: "assistant",
  parent_tool_use_id: parent,
  message: {
    id: `msg-${call}`,
    role: "assistant",
    model: "m",
    content: [{ type: "tool_use", id: call, name: "Bash", input: { command: "echo hi" } }],
  },
  ...stamp,
});
const resultRecord = (call: string, parent: string | null): JsonObject => ({
  type: "user",
  parent_tool_use_id: parent,
  message: {
    role: "user",
    content: [{ type: "tool_result", tool_use_id: call, content: "hi", is_error: false }],
  },
  ...stamp,
});
/** A text of the assistant's: the first worded record, which the fake's replay of the prompt goes before. */
const TEXT: JsonObject = {
  type: "assistant",
  parent_tool_use_id: null,
  message: {
    id: "msg-text",
    role: "assistant",
    model: "m",
    content: [{ type: "text", text: "ok" }],
  },
  ...stamp,
};
/** What Claude Code writes to a transcript for a call and the hook that failed on it. */
const toolUse = (call: string): JsonObject => ({
  type: "assistant",
  entrypoint: "sdk-ts",
  uuid: `uuid-${call}`,
  timestamp: "2026-12-19T00:00:00.000Z",
  message: { content: [{ type: "tool_use", id: call, name: "Bash" }] },
});
const failure = (call: string, stderr = "boom", hookName = "PreToolUse:Bash"): JsonObject => ({
  type: "attachment",
  entrypoint: "sdk-ts",
  attachment: {
    type: "hook_non_blocking_error",
    hookName,
    hookEvent: hookName.split(":")[0] ?? "",
    toolUseID: call,
    exitCode: 1,
    stderr: `Failed with non-blocking status code: ${stderr}`,
  },
});

interface Stage {
  readonly main: string;
  readonly folder: string;
  readonly agentFile: (task: string) => string;
  readonly transcript: Transcript;
}

/** A project folder: the main file's place and the folder of its agents' files. */
async function stage(t: TestContext): Promise<Stage> {
  const folder = await mkdtemp(join(tmpdir(), "pardner-test-agent-files-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  await mkdir(join(folder, SESSION, "subagents"), { recursive: true });
  return {
    main: join(folder, `${SESSION}.jsonl`),
    folder,
    agentFile: (task) => join(folder, SESSION, "subagents", `agent-${task}.jsonl`),
    transcript: new Transcript(async (id) => join(folder, `${id}.jsonl`), { project: folder }),
  };
}

const lines = (...entries: JsonObject[]) => entries.map((e) => `${JSON.stringify(e)}\n`).join("");

/** The events of `batch` run through a session, up to the end of the stream's records. */
async function run(t: TestContext, place: Stage, batch: Batch): Promise<SessionEvent[]> {
  const sdk = new FakeSdk({ turns: [batch], transcript: place.main });
  const session = new ClaudeSession(
    { ...CONFIG, transcript: place.transcript },
    handler,
    sdk.query,
  );
  t.after(() => session.close());
  await session.ready();
  await session.send(PROMPT);
  const seen: SessionEvent[] = [];
  const iterator = session.events[Symbol.asyncIterator]();
  for (;;) {
    const next = await iterator.next();
    if (next.done) return seen;
    seen.push(next.value);
    if (next.value.type === "turn_ended") return seen;
  }
}
const handler = {
  permission: async () => ({ allow: true }) as const,
  question: async () => ({ answered: false, message: "skipped" }) as const,
};

const RESULT: JsonObject = {
  type: "result",
  subtype: "success",
  is_error: false,
  result: "ok",
  duration_ms: 1,
  duration_api_ms: 1,
  num_turns: 1,
  total_cost_usd: 0,
  usage: {},
  modelUsage: {},
  permission_denials: [],
  ...stamp,
};
const kinds = (events: readonly SessionEvent[]) =>
  events.flatMap((e) =>
    e.type === "hook_failed"
      ? [`failed:${e.callId}`]
      : e.type === "call_started" || e.type === "call_ended"
        ? [`${e.type}:${e.callId}`]
        : [],
  );

// The order race: Claude Code writes a call's line and the hook's record, and the daemon takes the
// call's mark only after both (a stall of its event loop). One read then holds the hook's record,
// which would reach the core before the call it belongs to.
test(
  "a hook record read with its call's own line comes after the call starts",
  LIMIT,
  async (t) => {
    const place = await stage(t);
    const batch: Batch = [
      TEXT,
      written([toolUse("toolu_X"), failure("toolu_X")]),
      callRecord("toolu_X", null),
      resultRecord("toolu_X", null),
      RESULT,
    ];
    assert.deepEqual(kinds(await run(t, place, batch)), [
      "call_started:toolu_X",
      "failed:toolu_X",
      "call_ended:toolu_X",
    ]);
  },
);

test(
  "a failure of a call already started comes in the transcript's order, before the record that ends it",
  LIMIT,
  async (t) => {
    const place = await stage(t);
    const batch: Batch = [
      TEXT,
      callRecord("toolu_X", null),
      written([failure("toolu_X", "boom", "PostToolUse:Bash")]),
      resultRecord("toolu_X", null),
      RESULT,
    ];
    assert.deepEqual(kinds(await run(t, place, batch)), [
      "call_started:toolu_X",
      "failed:toolu_X",
      "call_ended:toolu_X",
    ]);
  },
);

// The real order of a PostToolUse failure: Claude Code writes it after the call's `tool_result`
// (`hook-failures-store.json`, probe session of 2026-12-19), so the call has ended when it is read.
test(
  "a PostToolUse failure read after its call ended is told before the turn ends, not after it",
  LIMIT,
  async (t) => {
    const place = await stage(t);
    const batch: Batch = [
      TEXT,
      callRecord("toolu_X", null),
      resultRecord("toolu_X", null),
      written([toolUse("toolu_X"), failure("toolu_X", "boom", "PostToolUse:Bash")]),
      RESULT,
    ];
    const seen = await run(t, place, batch);
    assert.deepEqual(kinds(seen), ["call_started:toolu_X", "call_ended:toolu_X", "failed:toolu_X"]);
    assert.ok(
      seen.findIndex((e) => e.type === "hook_failed") <
        seen.findIndex((e) => e.type === "turn_ended"),
    );
  },
);

test(
  "a failure naming no call of the session is told with the first record, as a SessionStart hook's is",
  LIMIT,
  async (t) => {
    const place = await stage(t);
    const batch: Batch = [
      written([failure("a-session-id", "boom", "SessionStart:startup")]),
      TEXT,
      RESULT,
    ];
    const seen = await run(t, place, batch);
    assert.deepEqual(kinds(seen), ["failed:a-session-id"]);
  },
);

// A subagent's calls.

test(
  "a subagent's failure is read with the agent's own record and comes after its call starts",
  LIMIT,
  async (t) => {
    const place = await stage(t);
    const batch: Batch = [
      callRecord("toolu_A", null),
      started("t1", "toolu_A"),
      written([toolUse("toolu_C"), failure("toolu_C")], place.agentFile("t1")),
      callRecord("toolu_C", "toolu_A"),
      resultRecord("toolu_C", "toolu_A"),
      RESULT,
    ];
    assert.deepEqual(kinds(await run(t, place, batch)), [
      "call_started:toolu_A",
      "call_started:toolu_C",
      "failed:toolu_C",
      "call_ended:toolu_C",
    ]);
  },
);

test(
  "an agent's failure comes after the main turn's result, with the agent's next record",
  LIMIT,
  async (t) => {
    const place = await stage(t);
    const batch: Batch = [
      callRecord("toolu_A", null),
      started("t1", "toolu_A"),
      RESULT,
      written([toolUse("toolu_C"), failure("toolu_C")], place.agentFile("t1")),
      callRecord("toolu_C", "toolu_A"),
    ];
    const sdk = new FakeSdk({ turns: [batch], transcript: place.main });
    const session = new ClaudeSession(
      { ...CONFIG, transcript: place.transcript },
      handler,
      sdk.query,
    );
    t.after(() => session.close());
    await session.ready();
    await session.send(PROMPT);
    const seen: SessionEvent[] = [];
    for await (const event of session.events) {
      seen.push(event);
      if (event.type === "hook_failed") break;
    }
    assert.equal(seen.at(-1)?.type, "hook_failed");
  },
);

test("two agents are read apart: a record reads its own agent's file alone", LIMIT, async (t) => {
  const place = await stage(t);
  const reads = mock.method(Transcript.prototype, "read");
  t.after(() => reads.mock.restore());
  const batch: Batch = [
    started("t1", "toolu_A1"),
    started("t2", "toolu_A2"),
    started("t3", "toolu_A3"),
    written([toolUse("toolu_C1"), failure("toolu_C1")], place.agentFile("t1")),
    written([toolUse("toolu_C2"), failure("toolu_C2")], place.agentFile("t2")),
    callRecord("toolu_C2", "toolu_A2"),
    callRecord("toolu_C1", "toolu_A1"),
    RESULT,
  ];
  const seen = await run(t, place, batch);
  // The second agent's record came first, and told its own failure alone.
  assert.deepEqual(
    kinds(seen).filter((k) => k.startsWith("failed")),
    ["failed:toolu_C2", "failed:toolu_C1"],
  );
  const order = seen.flatMap((e) =>
    e.type === "hook_failed" || e.type === "call_started"
      ? [e.type + (e.type === "hook_failed" ? e.callId : e.callId)]
      : [],
  );
  assert.ok(order.indexOf("hook_failedtoolu_C2") < order.indexOf("call_startedtoolu_C1"));
  // One read per agent record, a task that started and nothing else adds none: N + A, never one per running agent.
  const agentReads = reads.mock.calls.filter((c) =>
    (c.this as Transcript).path?.includes("subagents"),
  );
  assert.ok(agentReads.length <= 2 + 3, `${agentReads.length} agent reads`);
});

test(
  "an agent's file that is not there yet is read from its start when it appears",
  LIMIT,
  async (t) => {
    const place = await stage(t);
    const batch: Batch = [
      started("t1", "toolu_A"),
      callRecord("toolu_C0", "toolu_A"),
      written([toolUse("toolu_C"), failure("toolu_C")], place.agentFile("t1")),
      callRecord("toolu_C", "toolu_A"),
      RESULT,
    ];
    assert.deepEqual(
      kinds(await run(t, place, batch)).filter((k) => k.startsWith("failed")),
      ["failed:toolu_C"],
    );
  },
);

test(
  "a file there at task_started gives no old failure: it is read from its size",
  LIMIT,
  async (t) => {
    const place = await stage(t);
    await writeFile(place.agentFile("t1"), lines(toolUse("toolu_OLD"), failure("toolu_OLD")));
    const batch: Batch = [
      callRecord("toolu_A", null),
      started("t1", "toolu_A"),
      written([toolUse("toolu_NEW"), failure("toolu_NEW")], place.agentFile("t1")),
      callRecord("toolu_NEW", "toolu_A"),
      RESULT,
    ];
    assert.deepEqual(
      kinds(await run(t, place, batch)).filter((k) => k.startsWith("failed")),
      ["failed:toolu_NEW"],
    );
  },
);

test(
  "the end of the task reads once more, a task whose only read is its end loses nothing",
  LIMIT,
  async (t) => {
    const place = await stage(t);
    const batch: Batch = [
      started("t1", "toolu_A"),
      written([toolUse("toolu_C"), failure("toolu_C")], place.agentFile("t1")),
      finished("t1", "toolu_A"),
      RESULT,
    ];
    assert.deepEqual(
      kinds(await run(t, place, batch)).filter((k) => k.startsWith("failed")),
      ["failed:toolu_C"],
    );
  },
);

test("a file that cannot be read is logged once, whatever the records after", LIMIT, async (t) => {
  const place = await stage(t);
  // A folder where the file goes: reading it fails with the same error at every record.
  await mkdir(place.agentFile("t1"));
  const logged = mock.method(agentLogger, "error", () => {});
  t.after(() => logged.mock.restore());
  const batch: Batch = [
    started("t1", "toolu_A"),
    callRecord("toolu_C1", "toolu_A"),
    callRecord("toolu_C2", "toolu_A"),
    callRecord("toolu_C3", "toolu_A"),
    RESULT,
  ];
  const seen = await run(t, place, batch);
  // The session goes on: its calls started, and the failure to read is said once, by name only.
  assert.equal(seen.filter((e) => e.type === "call_started").length, 3);
  assert.equal(logged.mock.calls.length, 1);
  assert.match(String(logged.mock.calls[0]?.arguments[0]), /NotAFileError/);
});

// A hidden command (`/model`) runs beside a background agent: its records give nothing, but a
// hook that failed is the owner's, wherever it is written.

/** The `hook_failed` events a hidden `/model` gives while `middle` is written and streamed. */
async function failedDuringModelCommand(
  t: TestContext,
  place: Stage,
  before: Batch,
  middle: Batch,
  transcript: Transcript = place.transcript,
): Promise<SessionEvent[]> {
  const sdk = new FakeSdk({ turns: [before], transcript: place.main });
  const session = new ClaudeSession({ ...CONFIG, transcript }, handler, sdk.query);
  t.after(() => session.close());
  await session.ready();
  const seen: SessionEvent[] = [];
  const consumed = (async () => {
    for await (const event of session.events) seen.push(event);
  })();
  const setting = session.setModel("haiku");
  for (let turns = 0; sdk.only.sent.length === 0; turns++) {
    assert.ok(turns < 250, "/model was never sent");
    await pause();
  }
  sdk.only.answer([...MODEL_COMMAND.slice(0, -2), ...middle, ...MODEL_COMMAND.slice(-2)]);
  await setting;
  // The command ends before the last reads of its lines: a close waits for all the work in line, then ends the events.
  await session.close();
  await consumed;
  return seen.filter((event) => event.type === "hook_failed");
}

test(
  "a hook failure of the main transcript, read during a hidden command, is told",
  LIMIT,
  async (t) => {
    const place = await stage(t);
    const seen = await failedDuringModelCommand(
      t,
      place,
      [],
      [written([failure("a-session-id", "boom", "SessionStart:startup")])],
    );
    assert.deepEqual(kinds(seen), ["failed:a-session-id"]);
  },
);

test(
  "a hook failure of an agent's file, read during a hidden command, is told",
  LIMIT,
  async (t) => {
    const place = await stage(t);
    const seen = await failedDuringModelCommand(
      t,
      place,
      [],
      [
        started("t1", "toolu_A"),
        written([toolUse("toolu_C"), failure("toolu_C")], place.agentFile("t1")),
        callRecord("toolu_C", "toolu_A"),
      ],
    );
    assert.deepEqual(kinds(seen), ["failed:toolu_C"]);
  },
);

test("a hook failure read by the last read of a hidden command is told", LIMIT, async (t) => {
  const place = await stage(t);
  // The file is found only when the command's end arrives: that record has no mark, and the
  // one more read the end takes (`#dropCommandLines`) is the one that holds the failure.
  const found = new Transcript(async () => ((await exists(place.main)) ? place.main : null));
  const seen = await failedDuringModelCommand(
    t,
    place,
    [],
    [written([failure("a-session-id", "boom", "SessionStart:startup")])],
    found,
  );
  assert.deepEqual(kinds(seen), ["failed:a-session-id"]);
});

test("a hidden command still hides the other lines of the transcript", LIMIT, async (t) => {
  const place = await stage(t);
  const seen = await failedDuringModelCommand(
    t,
    place,
    [],
    [written([toolUse("toolu_X"), failure("toolu_X")]), callRecord("toolu_X", null)],
  );
  // The call's own record is the command's, hidden: only the failure is told.
  assert.deepEqual(kinds(seen), ["failed:toolu_X"]);
});

// The map of readers on its own.

test("an agent continued by a message keeps its reader: its records still name its first Agent call", async (t) => {
  const place = await stage(t);
  const main = new Transcript(async (id) => join(place.folder, `${id}.jsonl`), {
    project: place.folder,
  });
  main.locate(SESSION);
  const files = new AgentFiles(main);
  // Recorded 2026-12 (`report-turn-agent-resume.jsonl`): the task starts under the Agent call,
  // ends, starts again under the message's call, and its records keep naming the first call.
  const records = sdkRecords("report-turn-agent-resume");
  const starts = records.filter(
    (r) => r.type === "system" && r.subtype === "task_started" && r.task_type === "local_agent",
  );
  const [first, second] = starts;
  assert.ok(first !== undefined && second !== undefined);
  assert.equal(first.task_id, second.task_id);
  assert.notEqual(first.tool_use_id, second.tool_use_id);
  const end = records.find(
    (r) => r.type === "system" && r.subtype === "task_notification" && r.task_id === first.task_id,
  );
  assert.ok(end !== undefined);
  files.take(first);
  const ended = files.take(end);
  assert.ok(ended !== null);
  files.ended(ended);
  files.take(second);
  const task = String(first.task_id);
  await appendFile(place.agentFile(task), lines(toolUse("toolu_C"), failure("toolu_C")));
  const next = files.take(callRecord("toolu_C", String(first.tool_use_id)));
  assert.ok(next !== null, "a record naming the first Agent call reads the file");
  assert.equal((await files.read(next)).length, 1);
  // A message's own call names it as well.
  assert.ok(files.take(callRecord("toolu_D", String(second.tool_use_id))) !== null);
});

test("a newer start of a running task keeps its reader and the offset it read to", async (t) => {
  const place = await stage(t);
  const main = new Transcript(async (id) => join(place.folder, `${id}.jsonl`), {
    project: place.folder,
  });
  main.locate(SESSION);
  const files = new AgentFiles(main);
  files.take(started("t1", "toolu_A"));
  await appendFile(place.agentFile("t1"), lines(toolUse("toolu_C"), failure("toolu_C")));
  // Written but not read yet when the task starts again under another call.
  files.take(started("t1", "toolu_B"));
  const next = files.take(callRecord("toolu_D", "toolu_A"));
  assert.ok(next !== null);
  assert.equal((await files.read(next)).length, 1, "what the first reader had not read is told");
  assert.ok(files.take(callRecord("toolu_D", "toolu_B")) !== null);
});

test("a running task that started again, after 200 later starts, answers to its new call", async (t) => {
  const place = await stage(t);
  const main = new Transcript(async (id) => join(place.folder, `${id}.jsonl`), {
    project: place.folder,
  });
  main.locate(SESSION);
  const files = new AgentFiles(main);
  files.take(started("t1", "toolu_A"));
  // Each later task ends, so its reader goes and only its calls stay: the first task's entry is
  // the oldest of them and is evicted, while its own reader runs.
  for (let n = 0; n < 200; n++) {
    files.take(started(`later-${n}`, `toolu_L${n}`));
    const end = files.take(finished(`later-${n}`, `toolu_L${n}`));
    assert.ok(end !== null);
    files.ended(end);
  }
  files.take(started("t1", "toolu_B"));
  assert.ok(files.take(callRecord("toolu_C", "toolu_B")) !== null);
  assert.ok(files.take(callRecord("toolu_C", "toolu_A")) !== null);
});

test("a reader replaced by a task that started again is not dropped by the old end", async (t) => {
  const place = await stage(t);
  const main = new Transcript(async (id) => join(place.folder, `${id}.jsonl`), {
    project: place.folder,
  });
  main.locate(SESSION);
  const files = new AgentFiles(main);
  files.take(started("t1", "toolu_A"));
  const oldEnd = files.take(finished("t1", "toolu_A"));
  assert.ok(oldEnd !== null);
  files.take(started("t1", "toolu_A"));
  files.ended(oldEnd);
  await appendFile(place.agentFile("t1"), lines(toolUse("toolu_C"), failure("toolu_C")));
  const next = files.take(callRecord("toolu_C", "toolu_A"));
  assert.ok(next !== null);
  assert.equal((await files.read(next)).length, 1);
});

test("a fresh reader's first mark is 0 for a file not there, and its first read gives what is written", async (t) => {
  const place = await stage(t);
  const main = new Transcript(async (id) => join(place.folder, `${id}.jsonl`), {
    project: place.folder,
  });
  main.locate(SESSION);
  const files = new AgentFiles(main);
  files.take(started("t1", "toolu_A"));
  const absent = files.take(callRecord("toolu_C", "toolu_A"));
  assert.equal(absent?.until, 0);
  await appendFile(place.agentFile("t1"), lines(toolUse("toolu_C"), failure("toolu_C")));
  const present = files.take(callRecord("toolu_C", "toolu_A"));
  assert.ok(present !== null && present.until !== null && present.until > 0);
  assert.equal((await files.read(present)).length, 1);
});

test("a task's reader goes with its end: a record after it names no agent", async (t) => {
  const place = await stage(t);
  const main = new Transcript(async (id) => join(place.folder, `${id}.jsonl`), {
    project: place.folder,
  });
  main.locate(SESSION);
  const files = new AgentFiles(main);
  files.take(started("t1", "toolu_A"));
  const end = files.take(finished("t1", "toolu_A"));
  assert.ok(end !== null);
  files.ended(end);
  assert.equal(files.take(callRecord("toolu_C", "toolu_A")), null);
  assert.equal(files.take(finished("t1", "toolu_A")), null);
});

test("a record names no agent that runs: nothing is read", async (t) => {
  const place = await stage(t);
  const main = new Transcript(async (id) => join(place.folder, `${id}.jsonl`), {
    project: place.folder,
  });
  main.locate(SESSION);
  const files = new AgentFiles(main);
  files.take(started("t1", "toolu_A"));
  assert.equal(files.take(callRecord("toolu_C", null)), null);
  assert.equal(files.take(callRecord("toolu_C", "toolu_OTHER")), null);
  assert.equal(files.take({ type: "stream_event", parent_tool_use_id: "toolu_A" }), null);
  // A background command is no subagent: it has no file.
  files.take({ ...started("t9", "toolu_B"), task_type: "local_bash" });
  assert.equal(files.take(finished("t9", "toolu_B")), null);
});
