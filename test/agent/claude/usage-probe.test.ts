/**
 * The usage probe on a fake `query()`. The recorded `/usage` answer is `usage.jsonl`; the test
 * with no answer crosses the timeout on a `FakeClock`.
 */
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ClaudeBackend } from "../../../src/agent/claude/backend.ts";
import { USAGE_TIMEOUT } from "../../../src/agent/claude/usage.ts";
import { UsageProbe } from "../../../src/agent/claude/usage-probe.ts";
import { setWriter } from "../../../src/log.ts";
import { FakeClock } from "../../support/fake-clock.ts";
import { END, FakeSdk, fail } from "../../support/fake-query.ts";
import { sdkJson, sdkRecords } from "../../support/fixtures.ts";

const LIMIT = { timeout: 10_000 };
const FOLDER = "/srv/alice/app";
// 2026-09-30 at 22:00 UTC: the recorded limits reset on the 1st and the 4th of October.
const NOW = Date.UTC(2026, 8, 30, 22, 0);

function probeOn(sdk: FakeSdk, clock = new FakeClock()): { probe: UsageProbe; clock: FakeClock } {
  const backend = new ClaudeBackend({ query: sdk.query });
  const probe = new UsageProbe(FOLDER, backend.startBare.bind(backend), { clock, now: () => NOW });
  return { probe, clock };
}

/** Lets real file reads finish: the back end reads the owner's Chrome choice before it starts. */
async function started(sdk: FakeSdk): Promise<void> {
  while (sdk.queries.length === 0) await new Promise((resolve) => setTimeout(resolve, 1));
}

test("a usage probe with no answer gives up and closes", LIMIT, async () => {
  const sdk = new FakeSdk(); // no scripted turn: /usage never answers
  const { probe, clock } = probeOn(sdk);
  const reading = probe.read();
  const outcome = assert.rejects(reading, { name: "TimeoutError" });
  // The session exists before the time runs out, as in a real minute: on a loaded machine the
  // fake clock could otherwise cross the timeout while the start still read a file.
  await started(sdk);
  await clock.advance(USAGE_TIMEOUT / 1000);
  await outcome;
  assert.equal(sdk.only.closed, true); // the next refresh starts from a clean session
});

test(
  "a usage probe that times out before its session started closes it when it comes",
  LIMIT,
  async () => {
    const sdk = new FakeSdk();
    const { probe, clock } = probeOn(sdk);
    const outcome = assert.rejects(probe.read(), { name: "TimeoutError" });
    await clock.advance(USAGE_TIMEOUT / 1000); // at once: the start may still be on its way
    await outcome;
    await started(sdk);
    while (!sdk.only.closed) await new Promise((resolve) => setTimeout(resolve, 1));
    assert.equal(sdk.only.closed, true);
  },
);

test("the probe asks /usage and reads the limits off the answer", LIMIT, async () => {
  const sdk = new FakeSdk({ turns: [sdkRecords("usage")] });
  const { probe } = probeOn(sdk);
  const usage = await probe.read();
  assert.equal(usage.session?.percent, 5);
  assert.equal(usage.week?.percent, 29);
  assert.equal(sdk.only.sent[0]?.message.content, "/usage");
  await probe.close();
});

// The daemon paces the back end on a monotonic clock, which counts from the process's start: a
// reset dated on it lands in 1970, and the turn-end message counts every reset down to `0m`.
test("the probe dates a reset on the wall clock, not on the clock it waits on", LIMIT, async () => {
  const sdk = new FakeSdk({ turns: [sdkRecords("usage")] });
  const clock = new FakeClock();
  clock.now = 12; // seconds since the daemon started
  const backend = new ClaudeBackend({ query: sdk.query });
  const probe = new UsageProbe(FOLDER, backend.startBare.bind(backend), { clock, now: () => NOW });
  const usage = await probe.read();
  // "Oct 1 at 1:29am" and "Oct 4 at 5:59pm" in Europe/Berlin, two hours ahead of UTC.
  assert.equal(usage.session?.resetsAt, Date.UTC(2026, 8, 30, 23, 29));
  assert.equal(usage.week?.resetsAt, Date.UTC(2026, 9, 4, 15, 59));
  await probe.close();
});

test("the probe takes no setting source of the owner's", LIMIT, async () => {
  const sdk = new FakeSdk({ turns: [sdkRecords("usage")] });
  const { probe } = probeOn(sdk);
  await probe.read();
  assert.deepEqual(sdk.only.options.settingSources, []);
  assert.equal(sdk.only.options.cwd, FOLDER);
  assert.equal("resume" in sdk.only.options, false);
  await probe.close();
});

// The probe's session is a bare one (`startBare`): the folder and no setting sources, nothing
// else. A session started like a thread's would be given the permission to bypass and, when the
// owner enabled it, the Chrome flag.
test(
  "the probe's session takes neither the bypass permission nor the Chrome flag",
  LIMIT,
  async (t) => {
    const home = await mkdtemp(join(tmpdir(), "pardner-test-probe-"));
    t.after(() => rm(home, { recursive: true, force: true }));
    await writeFile(
      join(home, ".claude.json"),
      JSON.stringify({ claudeInChromeDefaultEnabled: true }),
    );
    const sdk = new FakeSdk({ turns: [sdkRecords("usage")] });
    const backend = new ClaudeBackend({ query: sdk.query, home });
    const probe = new UsageProbe(FOLDER, backend.startBare.bind(backend), {
      clock: new FakeClock(),
      now: () => NOW,
    });
    await probe.read();
    const { options } = sdk.only;
    assert.notEqual(options.allowDangerouslySkipPermissions, true);
    assert.equal("chrome" in (options.extraArgs ?? {}), false);
    assert.deepEqual(options.settingSources, []);
    // A session per read, never resumed: none is kept on disk.
    assert.equal(options.persistSession, false);
    assert.equal("resume" in options, false);
    assert.equal("permissionMode" in options, false);
    assert.equal("model" in options, false);
    assert.equal("effort" in options, false);
    await probe.close();
  },
);

// A process keeps the account it started on (`initializationResult`), while the limits follow
// the login of the moment: a session of its own per read reads both on the same login (#276).
test("each read starts a session of its own and closes it", LIMIT, async () => {
  const sdk = new FakeSdk(() => ({ turns: [sdkRecords("usage")] }));
  const { probe } = probeOn(sdk);
  await probe.read();
  await probe.read();
  assert.equal(sdk.queries.length, 2);
  assert.ok(sdk.queries.every((query) => query.closed));
  await probe.close();
});

test("the limits name the account their session started on", LIMIT, async () => {
  const accounts = ["alice@example.com", "bob@example.com"];
  const sdk = new FakeSdk((index) => ({
    turns: [sdkRecords("usage")],
    init: { account: { email: accounts[index], subscriptionType: "Claude Max" } },
  }));
  const { probe } = probeOn(sdk);
  assert.deepEqual((await probe.read()).account, { name: "alice@example.com", plan: "Claude Max" });
  // The owner logged in to another account between the two reads.
  assert.deepEqual((await probe.read()).account, { name: "bob@example.com", plan: "Claude Max" });
});

test("after a failure the next read starts a clean session", LIMIT, async () => {
  const sdk = new FakeSdk((index) => ({ turns: [index === 0 ? [END] : sdkRecords("usage")] }));
  const { probe } = probeOn(sdk);
  await assert.rejects(probe.read());
  assert.equal(sdk.queries[0]?.closed, true);
  const usage = await probe.read();
  assert.equal(sdk.queries.length, 2);
  assert.equal(usage.session?.percent, 5);
  await probe.close();
});

test("an answer that holds no limits reads as none", LIMIT, async () => {
  const bare = sdkRecords("usage").map((record) =>
    record.type === "result" ? { ...record, result: "Nothing to show" } : record,
  );
  const sdk = new FakeSdk({ turns: [bare] });
  const { probe } = probeOn(sdk);
  assert.deepEqual(await probe.read(), {
    session: null,
    week: null,
    account: { name: "alice@example.com", plan: "Claude Ultra" },
    loginEndsAt: null,
  });
  await probe.close();
});

// A read that comes after the daemon's last close (a turn-end message refresh a listener in flight still
// asks for) would start a Claude Code process nobody closes.
test("a stopped probe closes its session and starts no other", LIMIT, async () => {
  const sdk = new FakeSdk({ turns: [sdkRecords("usage")] });
  const { probe } = probeOn(sdk);
  await probe.read();
  await probe.stop();
  assert.equal(sdk.only.closed, true);
  await assert.rejects(probe.read(), /stopped/);
  assert.equal(sdk.queries.length, 1);
});

test("a stopped probe that never started refuses a read", LIMIT, async () => {
  const sdk = new FakeSdk();
  const { probe } = probeOn(sdk);
  await probe.stop();
  await assert.rejects(probe.read(), /stopped/);
  assert.equal(sdk.queries.length, 0);
});

test("close is idempotent, and a read after it starts again", LIMIT, async () => {
  const sdk = new FakeSdk({ turns: [sdkRecords("usage")] });
  const { probe } = probeOn(sdk);
  await probe.close();
  await probe.close();
  assert.equal(sdk.queries.length, 0);
  await probe.read();
  await probe.close();
  await probe.close();
  assert.equal(sdk.only.calls.filter((call) => call.method === "close").length, 1);
});

// The structured call (`usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET`) is asked first;
// the recorded `/usage` text (5% and 29%) is what each fallback shows, the Team fixture's 0% and 0%
// what the structured answer shows. `/usage` is asked after it too, for the login's end date.
const TEAM = sdkJson("usage-structured-team");
const API_KEY = sdkJson("usage-structured-api-key");
const TEXT_TURN = sdkRecords("usage");
const EMPTY_TURN = TEXT_TURN.map((record) =>
  record.type === "result" ? { ...record, result: "Nothing to show" } : record,
);
const NO_ACCOUNT_PLAN = { account: { email: "alice@example.com" } };

function renamedWeek(): unknown {
  const { seven_day: week, ...rest } = (TEAM as { rate_limits: Record<string, unknown> })
    .rate_limits;
  return { ...(TEAM as object), rate_limits: { ...rest, seven_day_renamed: week } };
}

/** The log lines `run` writes, as `level message`. */
async function logged(run: () => Promise<void>): Promise<string[]> {
  const lines: string[] = [];
  const restore = setWriter((line) => lines.push(line));
  try {
    await run();
  } finally {
    setWriter(restore);
  }
  return lines
    .map((line) => /^\S+ \S+ (\w+) pardner\.agent\.claude\.usage-probe: (.*)$/.exec(line))
    .filter((found) => found !== null)
    .map((found) => `${found[1]} ${found[2]}`);
}

// The date the login ends is read off the result of the `/usage` run, which is asked after every
// structured answer; the structured answer gives the limits alone.
const ENDS = "2026-12-15T16:19:59.863622+00:00";
const ENDS_AT = Date.parse(ENDS);
const DATED_TURN = TEXT_TURN.map((record) =>
  record.type === "result" ? { ...record, credential_expires_at: ENDS } : record,
);

test(
  "the structured answer gives the limits and the /usage run the login's end",
  LIMIT,
  async () => {
    const sdk = new FakeSdk({ usage: TEAM, turns: [DATED_TURN] });
    const { probe } = probeOn(sdk);
    const usage = await probe.read();
    // The limits are the structured ones (0%), not the text's (5% and 29%).
    assert.deepEqual(usage.session, {
      percent: 0,
      resetsAt: Date.parse("2026-12-15T16:19:59.863Z"),
    });
    assert.deepEqual(usage.week, { percent: 0, resetsAt: Date.parse("2026-12-16T04:59:59.863Z") });
    assert.deepEqual(usage.account, { name: "alice@example.com", plan: "Claude Ultra" });
    assert.equal(usage.loginEndsAt, ENDS_AT);
    assert.equal(sdk.only.sent[0]?.message.content, "/usage");
    assert.deepEqual(
      sdk.only.calls.filter((call) => call.method === "usage"),
      [{ method: "usage", skipBehaviors: true }],
    );
    await probe.close();
  },
);

test("a /usage result with no date reads as none, not as not known", LIMIT, async () => {
  const sdk = new FakeSdk({ usage: TEAM, turns: [TEXT_TURN] });
  const { probe } = probeOn(sdk);
  assert.equal((await probe.read()).loginEndsAt, null);
  await probe.close();
});

test("the text fallback gives the login's end from its own result", LIMIT, async () => {
  const sdk = new FakeSdk({ turns: [DATED_TURN] });
  const { probe } = probeOn(sdk);
  const usage = await probe.read();
  assert.equal(usage.session?.percent, 5);
  assert.equal(usage.loginEndsAt, ENDS_AT);
  await probe.close();
});

test("a date the translator refuses reads as none", LIMIT, async () => {
  const bad = TEXT_TURN.map((record) =>
    record.type === "result"
      ? { ...record, credential_expires_at: "2026-12-15T25:00:00Z" }
      : record,
  );
  const sdk = new FakeSdk({ usage: TEAM, turns: [bad] });
  const { probe } = probeOn(sdk);
  assert.equal((await probe.read()).loginEndsAt, null);
  await probe.close();
});

// A failed /usage leg after good limits is "not known" (`undefined`), never "none" (`null`): the
// profile writer drops its date for the second and keeps it for the first.
test("a /usage run that ends without a result after good limits gives no date", LIMIT, async () => {
  const sdk = new FakeSdk({ usage: TEAM, turns: [[END]] });
  const { probe } = probeOn(sdk);
  const usage = await probe.read();
  assert.equal(usage.week?.percent, 0);
  assert.equal(usage.loginEndsAt, undefined);
  assert.equal("loginEndsAt" in usage, false);
  await probe.close();
});

test("a /usage run that lost its process after good limits gives no date", LIMIT, async () => {
  const sdk = new FakeSdk({ usage: TEAM, turns: [[fail(new Error("the process died"))]] });
  const { probe } = probeOn(sdk);
  const usage = await probe.read();
  assert.equal(usage.week?.percent, 0);
  assert.equal(usage.loginEndsAt, undefined);
  await probe.close();
});

test("a /usage run silent for 10 seconds after good limits gives no date", LIMIT, async () => {
  const sdk = new FakeSdk({ usage: TEAM }); // no scripted turn: /usage never answers
  const { probe, clock } = probeOn(sdk);
  const reading = probe.read();
  await started(sdk);
  while (sdk.only.sent.length === 0) await new Promise((resolve) => setTimeout(resolve, 1));
  await clock.advance(10);
  const usage = await reading;
  assert.equal(usage.week?.percent, 0);
  assert.equal(usage.loginEndsAt, undefined);
  assert.equal(clock.sleeping, 0);
  await probe.close();
});

test("a lost end date is logged once with its reason", LIMIT, async () => {
  const sdk = new FakeSdk({ usage: TEAM, turns: [[END]] }); // each read's query replays this script
  const { probe } = probeOn(sdk);
  const lines = await logged(async () => {
    await probe.read();
    await probe.read();
  });
  assert.deepEqual(lines, [
    "INFO usage: structured",
    "INFO usage: login end date not read (error)",
  ]);
  await probe.close();
});

test("a read that gets the date again lets the next loss be logged", LIMIT, async () => {
  // One script per read: the first and the third lose the date, the second reads it.
  const sdk = new FakeSdk((index) => ({
    usage: TEAM,
    turns: [index === 1 ? DATED_TURN : [END]],
  }));
  const { probe } = probeOn(sdk);
  const lines = await logged(async () => {
    await probe.read();
    await probe.read();
    await probe.read();
  });
  assert.deepEqual(lines, [
    "INFO usage: structured",
    "INFO usage: login end date not read (error)",
    "INFO usage: login end date not read (error)",
  ]);
  await probe.close();
});

test("a /usage run silent for 10 seconds is logged as a timeout", LIMIT, async () => {
  const sdk = new FakeSdk({ usage: TEAM });
  const { probe, clock } = probeOn(sdk);
  const lines = await logged(async () => {
    const reading = probe.read();
    await started(sdk);
    while (sdk.only.sent.length === 0) await new Promise((resolve) => setTimeout(resolve, 1));
    await clock.advance(10);
    await reading;
  });
  assert.deepEqual(lines, [
    "INFO usage: structured",
    "INFO usage: login end date not read (timeout)",
  ]);
  await probe.close();
});

test("a read closed while the /usage leg waits fails", LIMIT, async () => {
  const sdk = new FakeSdk({ usage: TEAM });
  const { probe } = probeOn(sdk);
  const outcome = assert.rejects(probe.read());
  await started(sdk);
  while (sdk.only.sent.length === 0) await new Promise((resolve) => setTimeout(resolve, 1));
  await probe.close();
  await outcome;
});

// With no good structured answer the text leg is the read, and its 60 seconds the only limit.
test("the text leg keeps the 60 second limit when the structured call failed", LIMIT, async () => {
  const sdk = new FakeSdk({ usageError: new Error("denied") });
  const { probe, clock } = probeOn(sdk);
  const outcome = assert.rejects(probe.read(), { name: "TimeoutError" });
  await started(sdk);
  while (sdk.only.sent.length === 0) await new Promise((resolve) => setTimeout(resolve, 1));
  await clock.advance(10);
  assert.equal(clock.sleeping, 1);
  await clock.advance(USAGE_TIMEOUT / 1000);
  await outcome;
});

const FALLBACKS: readonly [string, ConstructorParameters<typeof FakeSdk>[0], string][] = [
  ["no plan limits", { usage: API_KEY, turns: [TEXT_TURN] }, "no-limits"],
  ["an unreadable answer", { usage: renamedWeek(), turns: [TEXT_TURN] }, "unreadable"],
  ["an error", { usageError: new Error("denied"), turns: [TEXT_TURN] }, "error"],
  ["a missing method", { turns: [TEXT_TURN] }, "no-method"],
];

for (const [what, script, reason] of FALLBACKS) {
  test(`the text of /usage is read after ${what}`, LIMIT, async () => {
    const sdk = new FakeSdk(script);
    const { probe } = probeOn(sdk);
    let usage: Awaited<ReturnType<UsageProbe["read"]>> | undefined;
    const lines = await logged(async () => {
      usage = await probe.read();
    });
    assert.equal(usage?.session?.percent, 5);
    assert.equal(usage?.week?.percent, 29);
    assert.equal(sdk.only.sent[0]?.message.content, "/usage");
    assert.deepEqual(lines, [`INFO usage: text fallback (${reason})`]);
    await probe.close();
  });
}

test(
  "the text of /usage is read when the structured call is silent for 10 seconds",
  LIMIT,
  async () => {
    const sdk = new FakeSdk({ usageHangs: true, turns: [TEXT_TURN] });
    const { probe, clock } = probeOn(sdk);
    let usage: Awaited<ReturnType<UsageProbe["read"]>> | undefined;
    const lines = await logged(async () => {
      const reading = probe.read();
      await started(sdk);
      while (sdk.only.calls.every((call) => call.method !== "usage")) {
        await new Promise((resolve) => setTimeout(resolve, 1));
      }
      assert.deepEqual(sdk.only.sent, []); // still waiting on the call
      await clock.advance(10);
      usage = await reading;
    });
    assert.equal(usage?.week?.percent, 29);
    assert.deepEqual(lines, ["INFO usage: text fallback (timeout)"]);
    await probe.close();
  },
);

test("a source line is written when the source changes and not on each read", LIMIT, async () => {
  const sdk = new FakeSdk((index) => ({
    // structured, structured, error, error, structured, no method
    ...(index === 2 || index === 3
      ? { usageError: new Error("denied") }
      : index === 5
        ? {}
        : { usage: TEAM }),
    turns: [TEXT_TURN],
  }));
  const { probe } = probeOn(sdk);
  const lines = await logged(async () => {
    for (let read = 0; read < 6; read += 1) await probe.read();
  });
  assert.deepEqual(lines, [
    "INFO usage: structured",
    "INFO usage: text fallback (error)",
    "INFO usage: structured",
    "INFO usage: text fallback (no-method)",
  ]);
  await probe.close();
});

test(
  "a plan account whose two sources find nothing is logged once, on the change",
  LIMIT,
  async () => {
    // none, none, a read with limits, none again
    const sdk = new FakeSdk((index) =>
      index === 2 ? { usage: TEAM, turns: [TEXT_TURN] } : { usage: API_KEY, turns: [EMPTY_TURN] },
    );
    const { probe } = probeOn(sdk);
    const lines = await logged(async () => {
      for (let read = 0; read < 4; read += 1) await probe.read();
    });
    assert.deepEqual(lines, [
      "INFO usage: text fallback (no-limits)",
      "WARNING usage: no limits read for a plan account",
      "INFO usage: structured",
      "INFO usage: text fallback (no-limits)",
      "WARNING usage: no limits read for a plan account",
    ]);
    await probe.close();
  },
);

test("an account with no plan that reads no limits writes no warning", LIMIT, async () => {
  const sdk = new FakeSdk({ usage: API_KEY, turns: [EMPTY_TURN], init: NO_ACCOUNT_PLAN });
  const { probe } = probeOn(sdk);
  const lines = await logged(async () => {
    assert.equal((await probe.read()).session, null);
  });
  assert.deepEqual(lines, ["INFO usage: text fallback (no-limits)"]);
  await probe.close();
});

test(
  "a structured answer with no window for a plan account goes on to the text, and an empty text is logged as no limits",
  LIMIT,
  async () => {
    const none = { ...(TEAM as object), rate_limits: { five_hour: null, seven_day: null } };
    const sdk = new FakeSdk({ usage: none, turns: [EMPTY_TURN] });
    const { probe } = probeOn(sdk);
    const lines = await logged(async () => {
      assert.equal((await probe.read()).week, null);
    });
    assert.deepEqual(lines, [
      "INFO usage: text fallback (no-limits)",
      "WARNING usage: no limits read for a plan account",
    ]);
    assert.equal(sdk.only.sent[0]?.message.content, "/usage");
    await probe.close();
  },
);

test(
  "a structured answer with no window gives way to a text that shows the limits",
  LIMIT,
  async () => {
    const none = { ...(TEAM as object), rate_limits: { five_hour: null, seven_day: null } };
    const sdk = new FakeSdk({ usage: none, turns: [TEXT_TURN] });
    const { probe } = probeOn(sdk);
    const lines = await logged(async () => {
      assert.notEqual((await probe.read()).week, null);
    });
    assert.deepEqual(lines, ["INFO usage: text fallback (no-limits)"]);
    await probe.close();
  },
);

test("a read closed while the structured call is pending writes no line", LIMIT, async () => {
  const sdk = new FakeSdk({ usageHangs: true });
  const { probe } = probeOn(sdk);
  const lines = await logged(async () => {
    const reading = probe.read();
    const outcome = assert.rejects(reading);
    await started(sdk);
    await probe.close();
    await outcome;
  });
  assert.deepEqual(lines, []);
  assert.equal(sdk.only.closed, true);
});

test("a read that times out as a whole writes no line", LIMIT, async () => {
  const sdk = new FakeSdk({ usageHangs: true });
  const { probe, clock } = probeOn(sdk);
  const lines = await logged(async () => {
    const outcome = assert.rejects(probe.read(), { name: "TimeoutError" });
    await started(sdk);
    await clock.advance(USAGE_TIMEOUT / 1000);
    await outcome;
  });
  assert.deepEqual(lines, []);
  assert.equal(clock.sleeping, 0); // the 10 second wait is gone with the read
});

// The read's own timeout still sleeps while the text is read; the 10 second wait of the structured
// call must not, or a timer outlives the call that it was set for.
test("the 10 second wait ends once the call answered", LIMIT, async () => {
  const sdk = new FakeSdk({ usage: renamedWeek() }); // unreadable, and no scripted text turn
  const { probe, clock } = probeOn(sdk);
  const outcome = assert.rejects(probe.read(), { name: "TimeoutError" });
  await started(sdk);
  while (sdk.only.sent.length === 0) await new Promise((resolve) => setTimeout(resolve, 1));
  assert.equal(clock.sleeping, 1); // the read's 60 seconds alone
  await clock.advance(USAGE_TIMEOUT / 1000);
  await outcome;
});
