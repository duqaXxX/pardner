/**
 * The reader of a subagent's record file. The entries below have the shapes read on records of
 * CLI 2.1.352 (2026-12-23) with synthetic content.
 */
import assert from "node:assert/strict";
import fs, { appendFileSync, renameSync } from "node:fs";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { mock, test } from "node:test";
import { agentRecord, watchAgentRecord } from "../../../src/agent/claude/agent-record.ts";
import { projectKey } from "../../../src/agent/claude/listing.ts";
import type { RecordEntry } from "../../../src/agent/seam.ts";
import { tempDir } from "../../support/temp.ts";

const SESSION = "11111111-2222-4333-8444-555555555555";
const AGENT = "a1b2c3d4e5f6a7b8c";
const RUN = `${SESSION}/${AGENT}`;
const FOLDER = "/srv/example/project";

type Entry = Record<string, unknown>;

const at = (second: number) => new Date(Date.UTC(2026, 11, 23, 10, 0, second)).toISOString();

const base = (second: number) => ({
  isSidechain: true,
  agentId: AGENT,
  sessionId: SESSION,
  cwd: FOLDER,
  timestamp: at(second),
  uuid: `u-${second}`,
});

const user = (second: number, content: unknown, extra: Entry = {}) => ({
  type: "user",
  message: { role: "user", content },
  ...base(second),
  ...extra,
});

const USAGE = {
  input_tokens: 2,
  cache_creation_input_tokens: 10,
  cache_read_input_tokens: 100,
  output_tokens: 5,
};

const assistant = (second: number, id: string, block: unknown, extra: Entry = {}) => ({
  type: "assistant",
  message: { id, model: "claude-haiku-5-5", role: "assistant", content: [block], usage: USAGE },
  effort: "medium",
  ...base(second),
  ...extra,
});

const text = (value: string) => ({ type: "text", text: value });
const use = (id: string, name: string, input: Entry) => ({ type: "tool_use", id, name, input });
const result = (id: string, content: unknown, isError?: boolean) => ({
  type: "tool_result",
  tool_use_id: id,
  content,
  ...(isError !== undefined && { is_error: isError }),
});

/** Writes `lines` (an object, or a raw string) as the record of `RUN` and gives the projects folder. */
async function record(lines: readonly (Entry | string)[], others: readonly string[] = []) {
  const projects = await tempDir("pardner-test-agent-record-");
  const folder = join(projects, await projectKey(FOLDER), SESSION, "subagents");
  await mkdir(folder, { recursive: true });
  const body = lines.map((line) => (typeof line === "string" ? line : JSON.stringify(line)));
  await writeFile(join(folder, `agent-${AGENT}.jsonl`), `${body.join("\n")}\n`);
  for (const other of others) await writeFile(join(folder, `agent-${other}.jsonl`), "");
  return projects;
}

const read = async (lines: readonly (Entry | string)[], others: readonly string[] = []) => {
  const got = await agentRecord(await record(lines, others), FOLDER, RUN);
  assert.ok(got);
  return got;
};

type Call = Extract<RecordEntry, { type: "call" }>;
const calls = (entries: readonly RecordEntry[]) =>
  entries.filter((entry): entry is Call => entry.type === "call");

const WRAPPED = (words: string) =>
  `The coordinator sent a message while you were working:\n${words}\n\nAddress this before completing your current task.`;

test("a record gives the prompt, the instructions, the texts and the calls in order", async () => {
  const got = await read([
    // Injected before the prompt in some records: no instruction, and not the prompt.
    { type: "attachment", attachment: { type: "queued_command", prompt: "injected" }, ...base(0) },
    user(1, "Count the lines.", { isMeta: true }),
    assistant(2, "m1", { type: "thinking", thinking: "" }),
    assistant(2, "m1", text("I will count them.")),
    assistant(2, "m1", use("c1", "Bash", { command: "wc -l a" })),
    "not json at all",
    { type: "api-request", id: "x" },
    user(3, [result("c1", "3 a", false)]),
    user(4, "a system reminder", { isMeta: true }),
    user(5, [text("This session is being continued")], { isCompactSummary: true }),
    { type: "system", subtype: "compact_boundary", ...base(5) },
    user(6, "a task ended", { origin: { kind: "task-notification" } }),
    user(7, WRAPPED("Also count b."), { isMeta: true, origin: { kind: "coordinator" } }),
    {
      type: "attachment",
      attachment: {
        type: "queued_command",
        prompt: "And c.\u2028Then stop.",
        origin: { kind: "coordinator" },
      },
      ...base(8),
    },
    assistant(9, "m2", text("Three lines.")),
  ]);
  assert.deepEqual(
    got.entries.map((entry) => (entry.type === "call" ? entry.toolName : [entry.type, entry.text])),
    [
      ["prompt", "Count the lines."],
      ["text", "I will count them."],
      "Bash",
      ["instruction", "Also count b."],
      ["instruction", "And c.\u2028Then stop."],
      ["text", "Three lines."],
    ],
  );
  assert.deepEqual(calls(got.entries)[0]?.result, {
    isError: false,
    output: "3 a",
    fileChange: null,
    model: null,
  });
  // Each request counted once, however many entries its blocks take.
  assert.equal(got.tokens, 2 * 117);
  assert.equal(got.start, Date.parse(at(1)));
  assert.equal(got.end, Date.parse(at(9)));
  assert.equal(got.model, "claude-haiku-5-5");
  assert.equal(got.effort, "medium");
  assert.equal(got.folder, FOLDER);
});

test("a call with no result has none, and a failed one its words without the SDK's tag", async () => {
  const got = await read([
    user(1, [text("Run "), text("them.")]),
    assistant(2, "m1", use("c1", "Read", { file_path: "/x" })),
    user(3, [result("c1", "<tool_use_error>File does not exist.</tool_use_error>", true)]),
    assistant(4, "m2", use("c2", "Bash", { command: "sleep 9" })),
    assistant(4, "m2", use("c3", "Grep", { pattern: "x" })),
    user(5, [result("c3", [text("one"), text("two")])]),
  ]);
  assert.equal(got.entries[0]?.type === "prompt" && got.entries[0].text, "Run \nthem.");
  assert.deepEqual(
    calls(got.entries).map((call) => call.result?.output ?? call.result),
    ["File does not exist.", null, "one\ntwo"],
  );
});

test("an API error's words are a text and its made-up model is no model", async () => {
  const got = await read([
    user(1, "p"),
    assistant(2, "m1", text("ok")),
    assistant(3, "m2", text("API Error: overloaded"), {
      isApiErrorMessage: true,
      message: {
        id: "m2",
        model: "<synthetic>",
        content: [text("API Error: overloaded")],
        usage: { input_tokens: 0, output_tokens: 0 },
      },
    }),
  ]);
  assert.equal(got.model, "claude-haiku-5-5");
  assert.equal(got.entries.length, 3);
});

test("the report a subagent sent back with SubagentHandback is a text, not a call", async () => {
  const got = await read([
    user(1, "p"),
    assistant(2, "m1", use("h1", "SubagentHandback", { message: "All done." })),
    user(3, [result("h1", "Delivered.")]),
  ]);
  assert.deepEqual(got.entries, [
    { type: "prompt", text: "p" },
    { type: "text", text: "All done.", report: true },
  ]);
});

test("an edit's change comes from its patch, else from its input with no line numbers", async () => {
  const patch = [{ oldStart: 4, oldLines: 1, newStart: 4, newLines: 1, lines: ["-a", "+b"] }];
  const got = await read([
    user(1, "p"),
    assistant(2, "m1", use("c1", "Edit", { file_path: "/x", old_string: "a", new_string: "b" })),
    user(3, [result("c1", "updated")], {
      toolUseResult: { filePath: "/x", structuredPatch: patch },
    }),
    assistant(
      4,
      "m2",
      use("c2", "Edit", { file_path: "/y", old_string: "one\ntwo", new_string: "three" }),
    ),
    user(5, [result("c2", "updated")]),
    assistant(6, "m3", use("c3", "Write", { file_path: "/z", content: "new\n" })),
    user(7, [result("c3", "written")]),
    assistant(8, "m4", use("c4", "Edit", { file_path: "/w", old_string: "", new_string: "made" })),
    user(9, [result("c4", "updated")]),
    assistant(10, "m5", use("c5", "Edit", { file_path: "/v", old_string: "a", new_string: "b" })),
    user(11, [result("c5", "String to replace not found.", true)]),
    assistant(12, "m6", use("c6", "Edit", { file_path: "/u" })),
    user(13, [result("c6", "updated")]),
  ]);
  const changes = calls(got.entries).map((call) => call.result?.fileChange);
  assert.deepEqual(changes[0], {
    path: "/x",
    kind: "edited",
    content: null,
    hunks: [{ oldStart: 4, newStart: 4, lines: ["-a", "+b"] }],
  });
  assert.deepEqual(changes[1], {
    path: "/y",
    kind: "edited",
    content: null,
    hunks: [{ oldStart: 0, newStart: 0, lines: ["-one", "-two", "+three"], unnumbered: true }],
  });
  assert.deepEqual(changes[2], { path: "/z", kind: "created", content: "new\n", hunks: [] });
  assert.deepEqual(changes[3], {
    path: "/w",
    kind: "edited",
    content: null,
    hunks: [{ oldStart: 0, newStart: 0, lines: ["+made"], unnumbered: true }],
  });
  assert.equal(changes[4], null);
  assert.equal(changes[5], null);
});

test("an edit of every occurrence with no patch says that its counts are not known", async () => {
  const edit = { file_path: "/x", old_string: "a", new_string: "b", replace_all: true };
  const patch = [{ oldStart: 4, oldLines: 1, newStart: 4, newLines: 1, lines: ["-a", "+b"] }];
  const got = await read([
    user(1, "p"),
    assistant(2, "m1", use("c1", "Edit", edit)),
    user(3, [result("c1", "updated")]),
    assistant(4, "m2", use("c2", "Edit", edit)),
    user(5, [result("c2", "updated")], {
      toolUseResult: { filePath: "/x", structuredPatch: patch },
    }),
  ]);
  assert.deepEqual(
    calls(got.entries).map((call) => call.result?.fileChange?.uncounted),
    [true, undefined],
  );
});

test("an MCP call is named by its server's name when the session told it", async () => {
  const tool = "mcp__claude_ai_Example_Docs__batch";
  const projects = await record([user(1, "p"), assistant(2, "m1", use("c1", tool, {}))]);
  const verbOf = async (servers: ReadonlyMap<string, readonly string[]>) =>
    calls((await agentRecord(projects, FOLDER, RUN, servers))?.entries ?? [])[0]?.verb;
  assert.equal(
    await verbOf(new Map([[SESSION, ["claude.ai Example Docs"]]])),
    "claude.ai Example Docs - batch (MCP)",
  );
  // Another session's servers, and none at all: the normalized name the call carries.
  assert.equal(
    await verbOf(new Map([["another", ["claude.ai Example Docs"]]])),
    "claude_ai_Example_Docs - batch (MCP)",
  );
});

test("a command or an agent that went to the background is marked, with no result yet too", async () => {
  const got = await read([
    user(1, "p"),
    assistant(2, "m1", use("c1", "Bash", { command: "x", run_in_background: true })),
    assistant(2, "m1", use("c2", "Bash", { command: "y" })),
    user(3, [result("c2", "Command running in background with ID: b1")], {
      toolUseResult: { backgroundTaskId: "b1" },
    }),
    assistant(4, "m2", use("c3", "Agent", { description: "d", prompt: "q" })),
    user(5, [result("c3", "Async agent launched successfully.\nagentId: a9 (internal)")], {
      toolUseResult: { isAsync: true, status: "async_launched", agentId: "a9" },
    }),
    assistant(6, "m3", use("c4", "Bash", { command: "z" })),
    user(7, [result("c4", "z")]),
  ]);
  assert.deepEqual(
    calls(got.entries).map((call) => call.background === true),
    [true, true, true, false],
  );
});

test("an agent's own agent has its head, and its run when the record names a record that is there", async () => {
  const launch = (second: number, id: string, input: Entry, said: Entry, output: string) => [
    assistant(second, `m${id}`, use(id, "Agent", input)),
    user(second, [result(id, output)], said),
  ];
  const got = await read(
    [
      user(1, "p"),
      ...launch(
        2,
        "c1",
        { description: "Look", prompt: "q", subagent_type: "Explore", effort: "low" },
        { toolUseResult: { status: "completed", agentId: "a1", resolvedModel: "claude-opus-5" } },
        "found",
      ),
      ...launch(3, "c2", { description: "Two", prompt: "q" }, {}, "agentId: zz\nagentId: a2"),
      ...launch(4, "c3", { description: "Gone", prompt: "q" }, {}, "agentId: a3"),
      // An id that is no file name of a record is never put in a path.
      ...launch(5, "c4", { description: "Bad", prompt: "q" }, {}, "agentId: ../../x"),
    ],
    ["a1", "a2"],
  );
  assert.deepEqual(
    calls(got.entries).map((call) => call.agent),
    [
      { name: "Look", type: "Explore", effort: "low", run: `${SESSION}/a1` },
      { name: "Two", type: null, effort: null, run: `${SESSION}/a2` },
      // Named, its record not there yet: a later read can give its run.
      { name: "Gone", type: null, effort: null, run: null, awaited: true },
      { name: "Bad", type: null, effort: null, run: null },
    ],
  );
  assert.equal(calls(got.entries)[0]?.result?.model, "claude-opus-5");
});

test("a run that is no session and agent id, or that has no record, gives null", async () => {
  const projects = await record([user(1, "p")]);
  const refused = [
    "",
    AGENT,
    `${SESSION}/`,
    `${SESSION}/a b`,
    `${SESSION}/a.b`,
    `${SESSION}/../${SESSION}/subagents/agent-${AGENT}`,
    `${SESSION}/${"a".repeat(65)}`,
    `not-a-session/${AGENT}`,
    `${SESSION}/${AGENT}/x`,
    `${SESSION}/${AGENT}\n`,
  ];
  for (const run of refused) assert.equal(await agentRecord(projects, FOLDER, run), null, run);
  assert.equal(await agentRecord(projects, FOLDER, `${SESSION}/other`), null);
  assert.equal(await agentRecord(projects, "/srv/other", RUN), null);
});

test("an empty record has no entry and no fact", async () => {
  const empty = await read([]);
  assert.deepEqual(
    [empty.entries, empty.tokens, empty.start, empty.end, empty.model, empty.effort, empty.folder],
    [[], 0, null, null, null, null, null],
  );
});

test("a record of CLI 2.1.352, scrubbed, gives what the view reads", async () => {
  // test/fixtures/agent-panel/record.jsonl: a subagent sent a second instruction once it ended.
  const lines = await readFile(
    new URL("../../fixtures/agent-panel/record.jsonl", import.meta.url),
    "utf8",
  );
  const got = await read(lines.trimEnd().split("\n"));
  assert.deepEqual(
    got.entries.map((entry) =>
      entry.type === "call"
        ? `call ${entry.input.command} -> ${entry.result?.output}`
        : `${entry.type} ${entry.text.split(" ").slice(0, 3).join(" ")}`,
    ),
    [
      "prompt Do these steps",
      "call echo ALPHA -> ALPHA",
      "call echo BRAVO -> BRAVO",
      "text I ran `echo",
      "instruction Use the Bash",
      "call echo DELTA -> DELTA",
      "text ECHO",
    ],
  );
  // Each request's usage once, however many entries its blocks take.
  assert.equal(got.tokens, 12402 + 15108 + 15204 + 15418 + 15457);
  assert.deepEqual([got.model, got.effort, got.folder], ["claude-haiku-5-5", "medium", FOLDER]);
  assert.equal((got.end ?? 0) - (got.start ?? 0), 12_030);
});

/** A `changed` to wait on: `next()`, taken before a change, resolves at the call that follows. */
function listening() {
  const waiting: (() => void)[] = [];
  let calls = 0;
  return {
    calls: () => calls,
    changed: () => {
      calls += 1;
      for (const resolve of waiting.splice(0)) resolve();
    },
    next: () =>
      new Promise<void>((resolve, reject) => {
        const late = setTimeout(() => reject(new Error("the watch told nothing")), 20_000);
        waiting.push(() => {
          clearTimeout(late);
          resolve();
        });
      }),
  };
}

const fileOf = async (projects: string) =>
  join(projects, await projectKey(FOLDER), SESSION, "subagents", `agent-${AGENT}.jsonl`);

/** A watch of the record of `RUN` under `projects`, which there is. */
async function watched(projects: string) {
  const heard = listening();
  const close = await watchAgentRecord(projects, FOLDER, RUN, heard.changed);
  assert.ok(close);
  return { heard, close };
}

test("the watch of a record tells what is written to it and a rename of it", async () => {
  const projects = await record([user(1, "p")]);
  const file = await fileOf(projects);
  const writes = await watched(projects);
  const written = writes.heard.next();
  // Written in the loop turn the watch resolved in: a watch registered only at the next turn misses it.
  appendFileSync(file, `${JSON.stringify(user(2, "more"))}\n`);
  await written;
  writes.close();
  const renames = await watched(projects);
  const renamed = renames.heard.next();
  renameSync(file, `${file}.old`);
  await renamed;
  renames.close();
});

test("a closed watch of a record tells nothing more", async () => {
  const projects = await record([user(1, "p")]);
  const closed = await watched(projects);
  closed.close();
  // A second watch, opened after, says when the write has been told.
  const open = await watched(projects);
  const written = open.heard.next();
  await appendFile(await fileOf(projects), "{}\n");
  await written;
  open.close();
  assert.equal(closed.heard.calls(), 0);
});

test("a run that is no session and agent id, or that has no record yet, has nothing to watch", async () => {
  const projects = await record([user(1, "p")]);
  const none = async (folder: string, run: string) =>
    assert.equal(await watchAgentRecord(projects, folder, run, () => {}), null, run);
  await none(FOLDER, "");
  await none(FOLDER, `${SESSION}/../${SESSION}/subagents/agent-${AGENT}`);
  await none(FOLDER, `${SESSION}/other`);
  await none("/srv/other", RUN);
});

/** Runs `body` with `fs.watch` replaced by `watch`, as the module imports it. */
async function withWatch(watch: typeof fs.watch, body: () => Promise<void>): Promise<void> {
  const replaced = mock.method(fs, "watch", watch);
  syncBuiltinESMExports();
  try {
    await body();
  } finally {
    replaced.mock.restore();
    syncBuiltinESMExports();
  }
}

test("the record's file is watched, holding no process, and a watcher's error closes it and tells", async () => {
  const projects = await record([user(1, "p")]);
  const real = fs.watch;
  const opened: unknown[][] = [];
  let watcher: fs.FSWatcher | undefined;
  const spy = ((...args: Parameters<typeof real>) => {
    opened.push(args.slice(0, 2));
    watcher = real(...args);
    return watcher;
  }) as typeof real;
  await withWatch(spy, async () => {
    const { heard, close } = await watched(projects);
    assert.deepEqual(opened, [[await fileOf(projects), { persistent: false }]]);
    let closes = 0;
    assert.ok(watcher);
    const shut = watcher.close.bind(watcher);
    watcher.close = () => {
      closes += 1;
      shut();
    };
    watcher.emit("error", new Error("the system gave up the watch"));
    assert.deepEqual([heard.calls(), closes], [1, 1]);
    close();
  });
});

test("a watch that cannot open is no watch", async () => {
  const projects = await record([user(1, "p")]);
  const failing = (() => {
    throw new Error("the system gave no watch");
  }) as unknown as typeof fs.watch;
  await withWatch(failing, async () => {
    assert.equal(await watchAgentRecord(projects, FOLDER, RUN, () => {}), null);
  });
});
