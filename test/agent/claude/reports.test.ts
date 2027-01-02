/**
 * The reports of the back end (`AgentBackend.reports`: `/usage` and `/context`) on a fake
 * `query()`. The result of a local command has the shape of the recorded `usage.jsonl`, whose
 * text stands for either command's; a wait and a timeout are crossed on a `FakeClock`.
 */
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import type { McpServerStatus } from "@anthropic-ai/claude-agent-sdk";
import { ClaudeBackend, type ClaudeBackendOptions } from "../../../src/agent/claude/backend.ts";
import { MCP_WAIT } from "../../../src/agent/claude/reports.ts";
import { USAGE_TIMEOUT } from "../../../src/agent/claude/usage.ts";
import { NO_ANSWERS } from "../../../src/agent/claude/usage-probe.ts";
import { ResumeRefused } from "../../../src/agent/seam.ts";
import { FakeClock } from "../../support/fake-clock.ts";
import { END, type FakeScript, FakeSdk, fail } from "../../support/fake-query.ts";
import { sdkRecords } from "../../support/fixtures.ts";

const LIMIT = { timeout: 10_000 };
const FOLDER = "/srv/alice/app";
const ABOUT = { folder: FOLDER, session: "session-1", model: "haiku" };

const TEXT = String(sdkRecords("usage").find((record) => record.type === "result")?.result);
const ANSWERS: FakeScript = { turns: [sdkRecords("usage")] };
// What keeps a copy from running anything of the session it copies (environment variables page).
const NOTHING_OF_ITS_OWN = {
  CLAUDE_CODE_DISABLE_CRON: "1",
  CLAUDE_CODE_RESUME_INTERRUPTED_TURN: "0",
  CLAUDE_CODE_DISABLE_DEFERRED_TOOL_RESUME: "1",
  CLAUDE_CODE_DISABLE_FILE_CHECKPOINTING: "1",
};
// A turn nobody asked for, as a scheduled job's run: its result names no prompt.
const JOBS_RESULT = sdkRecords("scheduled-run").findLast((record) => record.type === "result");
const server = (status: McpServerStatus["status"]): McpServerStatus => ({ name: "docs", status });

/** A back end on an empty home, so that no read reaches the owner's own settings. */
async function backendOn(t: TestContext, script: FakeScript, options: ClaudeBackendOptions = {}) {
  const home = await mkdtemp(join(tmpdir(), "pardner-test-home-"));
  const sdk = new FakeSdk(script);
  const clock = new FakeClock();
  const backend = new ClaudeBackend({ query: sdk.query, home, clock, ...options });
  t.after(async () => {
    await backend.close();
    await rm(home, { recursive: true, force: true });
  });
  const usage = () => {
    const report = backend.reports.get("usage");
    assert.equal(report?.about, "account");
    return report.read();
  };
  const context = (model: string | null = ABOUT.model) => {
    const report = backend.reports.get("context");
    assert.equal(report?.about, "session");
    return report.read({ ...ABOUT, model });
  };
  return { sdk, clock, backend, usage, context };
}

const turn = () => new Promise((resolve) => setTimeout(resolve, 1));

/** Lets real file reads and the fake's stream run until `done`. */
async function until(done: () => boolean): Promise<void> {
  const bound = Date.now() + 5_000;
  while (!done()) {
    assert.ok(Date.now() < bound, "what the test waits for never came");
    await turn();
  }
}

/** Moves the clock a step at a time until the report has answered or failed. */
async function crossed(clock: FakeClock, step: number, report: Promise<unknown>): Promise<void> {
  let settled = false;
  report.then(
    () => (settled = true),
    () => (settled = true),
  );
  const bound = Date.now() + 5_000;
  while (!settled) {
    assert.ok(Date.now() < bound, "the report never ended");
    await clock.advance(step);
    await turn();
  }
}

test("the usage report is the text of /usage, from a session of its own", LIMIT, async (t) => {
  const { sdk, usage } = await backendOn(t, ANSWERS);
  assert.equal(await usage(), TEXT);
  assert.equal(sdk.only.sent[0]?.message.content, "/usage");
  const { options } = sdk.only;
  assert.deepEqual(
    [options.persistSession, options.settingSources, options.resume],
    [false, [], undefined],
  );
  assert.equal(sdk.only.closed, true);
});

test(
  "the context report is read from a copy of the session that keeps nothing",
  LIMIT,
  async (t) => {
    const { sdk, context } = await backendOn(t, ANSWERS);
    assert.equal(await context(), TEXT);
    assert.equal(sdk.only.sent[0]?.message.content, "/context");
    const { options } = sdk.only;
    assert.deepEqual(
      {
        cwd: options.cwd,
        resume: options.resume,
        forkSession: options.forkSession,
        persistSession: options.persistSession,
        model: options.model,
        settingSources: options.settingSources,
        settings: options.settings,
        promptSuggestions: options.promptSuggestions,
      },
      {
        cwd: FOLDER,
        resume: "session-1",
        forkSession: true,
        persistSession: false,
        model: "haiku",
        settingSources: ["user", "project", "local"],
        settings: { disableAllHooks: true, env: NOTHING_OF_ITS_OWN },
        promptSuggestions: false,
      },
    );
    // The prompt and the tools of a thread's session, which the figures count.
    assert.ok(options.systemPrompt);
    assert.ok(options.toolConfig);
    assert.equal(sdk.only.closed, true);
  },
);

test(
  "the context report names no model where the session's is the agent's own",
  LIMIT,
  async (t) => {
    const { sdk, context } = await backendOn(t, ANSWERS);
    await context(null);
    assert.equal(sdk.only.options.model, undefined);
  },
);

test("the context report waits for the MCP servers still connecting", LIMIT, async (t) => {
  const mcpServers = [[server("pending")], [server("pending")], [server("connected")]];
  const { sdk, clock, context } = await backendOn(t, { ...ANSWERS, mcpServers });
  const report = context();
  await until(() => sdk.queries[0]?.calls.some((c) => c.method === "mcpServerStatus") === true);
  assert.deepEqual(sdk.only.sent, []);
  await crossed(clock, 0.25, report);
  assert.equal(await report, TEXT);
  assert.equal(sdk.only.calls.filter((c) => c.method === "mcpServerStatus").length, 3);
});

test("a server that never connects is waited for so long and no longer", LIMIT, async (t) => {
  const script = { ...ANSWERS, mcpServers: [[server("pending")]] };
  const { sdk, clock, context } = await backendOn(t, script);
  const report = context();
  await until(() => sdk.queries[0]?.calls.some((c) => c.method === "mcpServerStatus") === true);
  await crossed(clock, 0.25, report);
  assert.equal(await report, TEXT);
  assert.ok(clock.now >= MCP_WAIT / 1000 && clock.now < MCP_WAIT / 1000 + 1, `${clock.now}`);
});

test("a report with no answer gives up and closes its session", LIMIT, async (t) => {
  const { sdk, clock, context } = await backendOn(t, {}); // no scripted turn
  const report = context();
  const outcome = assert.rejects(report, { name: "TimeoutError" });
  await until(() => sdk.queries[0]?.sent.length === 1);
  await clock.advance(USAGE_TIMEOUT / 1000);
  await outcome;
  await until(() => sdk.only.closed);
});

test("a report whose process ends first is a failure", LIMIT, async (t) => {
  const { sdk, usage } = await backendOn(t, { turns: [[END]] });
  await assert.rejects(usage());
  assert.equal(sdk.only.closed, true);
});

test("the back end's close ends a report in flight, and none starts after it", LIMIT, async (t) => {
  const { sdk, backend, usage, context } = await backendOn(t, {});
  const outcome = assert.rejects(context());
  await until(() => sdk.queries[0]?.sent.length === 1);
  await backend.close();
  await outcome;
  assert.equal(sdk.only.closed, true);
  await assert.rejects(usage());
  assert.equal(sdk.queries.length, 1);
});

test(
  "the copy runs nothing of its session, whatever the owner's variables say",
  LIMIT,
  async (t) => {
    const variables = {
      CLAUDE_CODE_DISABLE_CRON: "0",
      CLAUDE_CODE_RESUME_INTERRUPTED_TURN: "1",
      OWNERS_OWN: "kept",
    };
    const { sdk, context } = await backendOn(t, ANSWERS, { variables });
    await context();
    const { env = {} } = sdk.only.options;
    assert.deepEqual(
      Object.fromEntries(Object.keys(NOTHING_OF_ITS_OWN).map((name) => [name, env[name]])),
      NOTHING_OF_ITS_OWN,
    );
    assert.equal(env.OWNERS_OWN, "kept");
    assert.notEqual(sdk.only.options.enableFileCheckpointing, true);
  },
);

test("a thread's session keeps its jobs and its checkpoints", LIMIT, async (t) => {
  const { sdk, backend } = await backendOn(t, ANSWERS);
  const session = await backend.start(
    { folder: FOLDER, resume: null, model: null, effort: null },
    NO_ANSWERS,
  );
  const { env = {}, enableFileCheckpointing, settings } = sdk.only.options;
  assert.equal(env.CLAUDE_CODE_DISABLE_CRON, process.env.CLAUDE_CODE_DISABLE_CRON);
  assert.equal(enableFileCheckpointing, true);
  assert.equal(settings, undefined);
  await session.close();
});

test("a report takes only the turn that answers the command it sent", LIMIT, async (t) => {
  assert.equal(JOBS_RESULT?.result, "CRONRUN");
  const { context } = await backendOn(t, { ...ANSWERS, start: [JOBS_RESULT] });
  assert.equal(await context(), TEXT);
});

for (const [what, change] of [
  ["an empty text", { result: "" }],
  ["a blank text", { result: " \n" }],
  ["an error with no text", { subtype: "error_during_execution", is_error: true, result: null }],
] as const) {
  test(`a report answered with ${what} is a failure`, LIMIT, async (t) => {
    const turns = sdkRecords("usage").map((record) =>
      record.type === "result" ? { ...record, ...change } : record,
    );
    const { sdk, context, usage } = await backendOn(t, { turns: [turns] });
    await assert.rejects(context(), /\/context had no answer/);
    await assert.rejects(usage(), /\/usage had no answer/);
    assert.ok(sdk.queries.every((query) => query.closed));
  });
}

test("/cost and /stats are answered as /usage is", LIMIT, async (t) => {
  const { sdk, backend } = await backendOn(t, ANSWERS);
  for (const name of ["cost", "stats"]) {
    const report = backend.reports.get(name);
    assert.equal(report?.about, "account");
    assert.equal(await report.read(), TEXT);
  }
  assert.deepEqual(
    sdk.queries.map((query) => query.sent[0]?.message.content),
    ["/usage", "/usage"],
  );
});

test("a report given up while it waits for its answer closes its session", LIMIT, async (t) => {
  const { sdk, backend } = await backendOn(t, {}); // no scripted turn
  const report = backend.reports.get("context");
  assert.equal(report?.about, "session");
  const caller = new AbortController();
  const gone = new Error("nobody reads it");
  const outcome = assert.rejects(report.read(ABOUT, caller.signal), gone);
  await until(() => sdk.queries[0]?.sent.length === 1);
  caller.abort(gone);
  await outcome;
  assert.equal(sdk.only.closed, true);
});

test("the report of a session that is gone rejects with ResumeRefused", LIMIT, async (t) => {
  const failure = new Error("Claude Code returned an error result: No conversation found");
  const refusal = { ...sdkRecords("interrupt").at(-1), is_error: true };
  const { sdk, context } = await backendOn(t, {
    initError: failure,
    start: [refusal, fail(failure)],
  });
  await assert.rejects(context(), ResumeRefused);
  assert.equal(sdk.only.closed, true);
});
