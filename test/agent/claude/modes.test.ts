/**
 * Which changes of the permission mode are the agent's own: the orders measured on SDK 0.3.356,
 * Claude Code 2.1.356 (2027-01-01). A call that changes the mode is reported once, after its
 * response; one that changes nothing or is refused is not reported; a call written before an
 * approval's allow is overridden by it.
 */
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { ModeReports } from "../../../src/agent/claude/modes.ts";
import { ClaudeSession, type SessionConfig } from "../../../src/agent/claude/session.ts";
import type { PermissionAnswer, RequestHandler } from "../../../src/agent/seam.ts";
import { ask, type FakeScript, FakeSdk } from "../../support/fake-query.ts";
import { type JsonObject, sdkJson, sdkRecords } from "../../support/fixtures.ts";

const LIMIT = { timeout: 5000 };

function reading(start = "default") {
  const told: string[] = [];
  const reports = new ModeReports((mode) => told.push(mode));
  reports.start(start);
  return { reports, told };
}

test("the report of a call is not told, and the next one is the agent's own", () => {
  const { reports, told } = reading();
  const call = reports.calling("plan");
  call.answered(undefined);
  reports.status("plan");
  assert.deepEqual(told, []);
  reports.status("default");
  assert.deepEqual(told, ["default"]);
});

test("a call that changes nothing is reported by nothing: the agent's move after it is told", () => {
  const { reports, told } = reading();
  reports.calling("default").answered("default");
  reports.status("plan");
  assert.deepEqual(told, ["plan"]);
});

test("the mode the session started in is the one a first call is compared with", () => {
  const { reports, told } = reading("plan");
  reports.calling("plan").answered("plan");
  reports.status("default");
  assert.deepEqual(told, ["default"]);
});

test("an allow with a mode is not told, and one with the mode in force expects nothing", () => {
  const { reports, told } = reading("plan");
  reports.allowed("default");
  reports.status("default");
  reports.allowed("default");
  reports.status("bypassPermissions");
  assert.deepEqual(told, ["bypassPermissions"]);
});

test("a call written around an approval: neither report is told", () => {
  // The allow first, the call right after: "default, bypass".
  const after = reading("plan");
  after.reports.allowed("default");
  after.reports.calling("bypassPermissions").answered("bypassPermissions");
  after.reports.status("default");
  after.reports.status("bypassPermissions");
  after.reports.status("plan");
  assert.deepEqual(after.told, ["plan"]);
  // The call first, then the allow: "bypass, default".
  const before = reading("plan");
  const call = before.reports.calling("bypassPermissions");
  before.reports.allowed("default");
  call.answered("bypassPermissions");
  before.reports.status("bypassPermissions");
  before.reports.status("default");
  before.reports.status("plan");
  assert.deepEqual(before.told, ["plan"]);
  // Plan asked before the allow changes nothing and reports nothing: "default only".
  const nothing = reading("plan");
  nothing.reports.calling("plan").answered("plan");
  nothing.reports.allowed("default");
  nothing.reports.status("default");
  nothing.reports.status("plan");
  assert.deepEqual(nothing.told, ["plan"]);
});

test("a move read while our report is expected is older than our call", () => {
  const { reports, told } = reading();
  const call = reports.calling("bypassPermissions");
  reports.status("plan");
  call.answered("bypassPermissions");
  reports.status("bypassPermissions");
  assert.deepEqual(told, []);
});

test("a move read while a call that asks the mode in force is unanswered is older than it", () => {
  const { reports, told } = reading();
  const call = reports.calling("default");
  reports.status("plan");
  call.answered("default");
  reports.status("default");
  assert.deepEqual(told, []);
  reports.status("plan");
  assert.deepEqual(told, ["plan"]);
});

test("a move to the mode such a call asks leaves it nothing to report", () => {
  const { reports, told } = reading("plan");
  reports.allowed("default");
  reports.status("default");
  const call = reports.calling("default");
  reports.status("default");
  call.answered("default");
  reports.status("plan");
  assert.deepEqual(told, ["default", "plan"]);
});

test("a refused call expects no report, and the mode in force stays the one before it", () => {
  const { reports, told } = reading();
  reports.calling("bypassPermissions").refused();
  assert.deepEqual(told, []);
  // A call for `default` changes nothing again: the agent's move after it is told.
  reports.calling("default").answered("default");
  reports.status("bypassPermissions");
  assert.deepEqual(told, ["bypassPermissions"]);
});

test("a move remembered behind a call that is refused was the agent's own", () => {
  const { reports, told } = reading();
  const call = reports.calling("bypassPermissions");
  reports.status("plan");
  assert.deepEqual(told, []);
  call.refused();
  assert.deepEqual(told, ["plan"]);
});

test("a move matched to the entry of a call that is refused was the agent's own", () => {
  const { reports, told } = reading();
  const call = reports.calling("bypassPermissions");
  reports.status("bypassPermissions");
  call.refused();
  assert.deepEqual(told, ["bypassPermissions"]);
});

test("a move matched to a call that is refused is not told after a later own move", () => {
  const { reports, told } = reading();
  const call = reports.calling("bypassPermissions");
  reports.status("bypassPermissions");
  reports.status("plan");
  call.refused();
  assert.deepEqual(told, ["plan"]);
});

test("the agent's own move is told once nothing else is expected, and not over a later report", () => {
  const overridden = reading();
  const first = overridden.reports.calling("bypassPermissions");
  overridden.reports.status("plan");
  const second = overridden.reports.calling("auto");
  first.refused();
  assert.deepEqual(overridden.told, []);
  second.answered("auto");
  overridden.reports.status("auto");
  assert.deepEqual(overridden.told, []);

  const refused = reading();
  const one = refused.reports.calling("bypassPermissions");
  refused.reports.status("plan");
  const other = refused.reports.calling("auto");
  one.refused();
  other.refused();
  assert.deepEqual(refused.told, ["plan"]);
});

test("a turn's start drops the answered entries alone", () => {
  const answered = reading();
  answered.reports.calling("bypassPermissions").answered("bypassPermissions");
  answered.reports.status("plan");
  answered.reports.turnStarted();
  assert.deepEqual(answered.told, []);
  answered.reports.status("plan");
  assert.deepEqual(answered.told, ["plan"]);

  const pending = reading();
  pending.reports.calling("bypassPermissions");
  pending.reports.turnStarted();
  pending.reports.status("plan");
  assert.deepEqual(pending.told, []);
});

test("a report ends what was expected before it: a move after it is told", () => {
  const { reports, told } = reading();
  reports.calling("plan").answered("plan");
  reports.calling("bypassPermissions").answered("bypassPermissions");
  reports.status("bypassPermissions");
  reports.status("default");
  assert.deepEqual(told, ["default"]);
});

test("a turn's start leaves a call still unanswered, and the move read behind it", () => {
  const { reports, told } = reading();
  const call = reports.calling("plan");
  reports.status("bypassPermissions");
  reports.turnStarted();
  call.refused();
  assert.deepEqual(told, ["bypassPermissions"]);
});

test("a call answered with another mode leaves the session in that one", () => {
  // Nothing changed: no report is expected, and the next move is the agent's own.
  const kept = reading();
  kept.reports.calling("bypassPermissions").answered("default");
  kept.reports.status("plan");
  assert.deepEqual(kept.told, ["plan"]);
  // A third mode is what the call's report will name.
  const third = reading();
  third.reports.calling("bypassPermissions").answered("auto");
  third.reports.status("auto");
  third.reports.status("plan");
  assert.deepEqual(third.told, ["plan"]);
  // The same from a call that expected no report.
  const moved = reading();
  moved.reports.calling("default").answered("plan");
  moved.reports.status("plan");
  moved.reports.status("default");
  assert.deepEqual(moved.told, ["default"]);
});

// --- The session: where the records, the calls and the allows meet.

const CONFIG: SessionConfig = {
  folder: "/tmp/project",
  resume: null,
  settingsSources: [],
  model: null,
  effort: null,
  chrome: false,
  variables: {},
};
const STATUS = sdkRecords("permission-mode-status")[0] as JsonObject;
const TOOLS = sdkRecords("tools");
const INIT = TOOLS.find((record) => record.subtype === "init") as JsonObject;
const MODEL_COMMAND = sdkJson("model-command") as JsonObject[];
const says = (mode: string): JsonObject => ({ ...STATUS, permissionMode: mode });
const pause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20));

async function session(
  t: TestContext,
  script: FakeScript = {},
  answer: PermissionAnswer = { allow: true },
) {
  const told: string[] = [];
  const sdk = new FakeSdk({ init: { current_permission_mode: "default" }, ...script });
  const requests: RequestHandler = {
    permission: async () => answer,
    question: async () => ({ answered: false, message: "skipped" }),
  };
  const made = new ClaudeSession(
    { ...CONFIG, moved: (mode) => told.push(mode) },
    requests,
    sdk.query,
  );
  t.after(() => made.close());
  await made.ready();
  void (async () => {
    for await (const _ of made.events);
  })();
  return { session: made, query: sdk.only, told };
}

test(
  "a session tells the agent's own moves alone, from the mode it started in",
  LIMIT,
  async (t) => {
    const { session: made, query, told } = await session(t);
    await made.setPermissionMode("plan");
    query.inject([says("plan"), says("default")]);
    await pause();
    assert.deepEqual(told, ["default"]);
  },
);

test("a move reported during a hidden command is told", LIMIT, async (t) => {
  const command = [MODEL_COMMAND[0] as JsonObject, says("plan"), ...MODEL_COMMAND.slice(1)];
  const { session: made, told } = await session(t, { turns: [command] });
  await made.setModel(null);
  await pause();
  assert.deepEqual(told, ["plan"]);
});

test("a refused mode call leaves the mode as it was", LIMIT, async (t) => {
  const {
    session: made,
    query,
    told,
  } = await session(t, {
    rejects: { setPermissionMode: new Error("refused") },
  });
  await assert.rejects(made.setPermissionMode("bypassPermissions"), /refused/);
  query.inject([says("bypassPermissions")]);
  await pause();
  assert.deepEqual(told, ["bypassPermissions"]);
});

test(
  "a turn's init drops the entry of an answered call that no report matched",
  LIMIT,
  async (t) => {
    const { session: made, query, told } = await session(t);
    await made.setPermissionMode("bypassPermissions");
    query.inject([says("plan")]);
    await pause();
    assert.deepEqual(told, []);
    query.inject([INIT, says("plan")]);
    await pause();
    assert.deepEqual(told, ["plan"]);
  },
);

const EXIT_PLAN = { toolName: "ExitPlanMode", input: { plan: "1. change it" } };

test("the mode an allow names is not told as the agent's own", LIMIT, async (t) => {
  const { query, told } = await session(t, {}, { allow: true, mode: "auto" });
  query.inject([ask(EXIT_PLAN), says("auto"), says("plan")]);
  await pause();
  assert.deepEqual(told, ["plan"]);
});

test("an allow of a request the agent cancelled names no mode it expects", LIMIT, async (t) => {
  const { query, told } = await session(t, {}, { allow: true, mode: "auto" });
  query.inject([ask({ ...EXIT_PLAN, giveUp: true }), says("auto")]);
  await pause();
  assert.deepEqual(told, ["auto"]);
});
