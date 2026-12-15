/**
 * The validator of the SDK's structured `/usage` answer (`SDKControlGetUsageResponse`, SDK 0.3.346).
 * The three fixtures are the answers measured on 2026-12-15 (Max/Ultra, Team, an API key), reduced:
 * the window values, the reset dates and the flags are the measured ones; of the ~39 keys the wire
 * carries beyond `sdk.d.ts` only `limits` and `indicator` are kept, and `session`, `extra_usage`
 * and `behaviors` hold synthetic values. No account name or organisation is in them.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { structuredUsage } from "../../../src/agent/claude/usage-structured.ts";
import { sdkJson } from "../../support/fixtures.ts";

type Answer = Record<string, unknown> & { rate_limits: Record<string, unknown> };

const ultra = sdkJson("usage-structured-ultra") as Answer;
const team = sdkJson("usage-structured-team") as Answer;
const apiKey = sdkJson("usage-structured-api-key") as Answer;

/** `answer` with its `rate_limits` replaced by `limits` merged over the Team answer's. */
function withLimits(limits: Record<string, unknown>): unknown {
  return { ...team, rate_limits: { ...team.rate_limits, ...limits } };
}

function unreadable(answer: unknown): string {
  const read = structuredUsage(answer);
  assert.equal(read.kind, "unreadable", JSON.stringify(read));
  return read.kind === "unreadable" ? read.reason : "";
}

test("the Ultra answer has a week and no session", () => {
  assert.deepEqual(structuredUsage(ultra), {
    kind: "limits",
    session: null,
    // `utilization` (13) is the percent, not `utilization_precise` (12.6).
    week: { percent: 13, resetsAt: Date.parse("2026-12-20T15:59:59.671Z") },
  });
});

test("the Team answer has a session and a week", () => {
  assert.deepEqual(structuredUsage(team), {
    kind: "limits",
    session: { percent: 0, resetsAt: Date.parse("2026-12-15T16:19:59.863Z") },
    week: { percent: 0, resetsAt: Date.parse("2026-12-16T04:59:59.863Z") },
  });
});

test("the microseconds of a measured reset are read to the millisecond", () => {
  const read = structuredUsage(ultra);
  assert.equal(
    read.kind === "limits" ? read.week?.resetsAt : null,
    Date.UTC(2026, 11, 20, 15, 59, 59, 671),
  );
});

test("an API key's answer says there are no plan limits", () => {
  assert.deepEqual(structuredUsage(apiKey), { kind: "none" });
});

test("a flag false with limits present is unreadable, not none", () => {
  assert.match(unreadable({ ...team, rate_limits_available: false }), /rate_limits/);
});

test("a flag true with no limits is unreadable", () => {
  assert.match(unreadable({ ...team, rate_limits: null }), /rate_limits/);
  assert.match(unreadable({ ...apiKey, rate_limits_available: true }), /rate_limits/);
});

test("a flag that is no boolean is unreadable", () => {
  assert.match(unreadable({ ...team, rate_limits_available: "true" }), /rate_limits_available/);
  const { rate_limits_available: _gone, ...without } = team;
  assert.match(unreadable(without), /rate_limits_available/);
});

test("an answer that is no object is unreadable", () => {
  for (const answer of [null, undefined, "usage", 7, [], [team]]) unreadable(answer);
});

// The mutant of the design: a renamed window must not read as "no window", or the week's bar
// goes missing with no text read and no log line.
test("a renamed seven_day is unreadable, and so is a renamed five_hour", () => {
  const { seven_day: week, ...noWeek } = ultra.rate_limits;
  assert.match(
    unreadable({ ...ultra, rate_limits: { ...noWeek, seven_day_renamed: week } }),
    /seven_day/,
  );
  const { five_hour: session, ...noSession } = team.rate_limits;
  assert.match(
    unreadable({ ...team, rate_limits: { ...noSession, five_hour_renamed: session } }),
    /five_hour/,
  );
});

test("a window key that is present with null is a plan with no such window", () => {
  assert.deepEqual(structuredUsage(withLimits({ five_hour: null })), {
    kind: "limits",
    session: null,
    week: { percent: 0, resetsAt: Date.parse("2026-12-16T04:59:59.863Z") },
  });
  assert.deepEqual(structuredUsage(withLimits({ five_hour: null, seven_day: null })), {
    kind: "limits",
    session: null,
    week: null,
  });
});

test("a window that is no object is unreadable", () => {
  for (const value of ["13%", 13, true, []]) unreadable(withLimits({ seven_day: value }));
});

test("a null utilization makes the answer unreadable, as chosen", () => {
  const window = { utilization: null, utilization_precise: null, resets_at: null };
  assert.match(unreadable(withLimits({ seven_day: window })), /utilization/);
});

test("a utilization that is no number in 0 to 100 is unreadable", () => {
  const resets_at = "2026-12-16T04:59:59Z";
  for (const utilization of [
    "13",
    Number.NaN,
    Number.POSITIVE_INFINITY,
    -1,
    100.5,
    101,
    undefined,
  ]) {
    unreadable(withLimits({ seven_day: { utilization, resets_at } }));
  }
  for (const utilization of [0, 99.9, 100]) {
    const read = structuredUsage(withLimits({ seven_day: { utilization, resets_at } }));
    assert.equal(read.kind, "limits");
  }
});

test("a reset of null is a limit with no reset time", () => {
  const read = structuredUsage(withLimits({ seven_day: { utilization: 40, resets_at: null } }));
  assert.equal(read.kind === "limits" ? read.week?.resetsAt : "unread", null);
});

test("a reset that is missing is unreadable", () => {
  assert.match(unreadable(withLimits({ seven_day: { utilization: 40 } })), /resets_at/);
});

test("a reset that is not ISO 8601 with a zone is unreadable", () => {
  for (const resets_at of [
    "Sat Dec 20", // `Date.parse` reads it as 2001
    "2026-12-20 17:00", // read in the zone of the Mac
    "2026-12-20T17:00:00", // no zone
    "2026-12-20T17:00:00+0000", // no colon in the offset
    "2026-12-20",
    "Dec 20 at 5pm (Europe/Rome)",
    "",
    1_766_246_399,
    {},
  ]) {
    assert.match(unreadable(withLimits({ seven_day: { utilization: 1, resets_at } })), /resets_at/);
  }
});

test("a reset that matches the pattern and is no date is unreadable", () => {
  assert.match(
    unreadable(withLimits({ seven_day: { utilization: 1, resets_at: "2026-13-45T25:61:61Z" } })),
    /resets_at/,
  );
});

test("a reset with Z, an offset or no fraction reads", () => {
  for (const [resets_at, ms] of [
    ["2026-12-20T16:00:00Z", Date.UTC(2026, 11, 20, 16)],
    ["2026-12-20T17:00:00+01:00", Date.UTC(2026, 11, 20, 16)],
    ["2026-12-20T11:00:00-05:00", Date.UTC(2026, 11, 20, 16)],
    ["2026-12-20T16:00:00.5Z", Date.UTC(2026, 11, 20, 16) + 500],
  ] as const) {
    const read = structuredUsage(withLimits({ seven_day: { utilization: 1, resets_at } }));
    assert.equal(read.kind === "limits" ? read.week?.resetsAt : null, ms);
  }
});

test("a window reads whatever the keys the declarations do not name hold", () => {
  const extra = {
    ...team,
    brand_new_key: { nested: [1] },
    rate_limits: { ...team.rate_limits, x: 1 },
  };
  assert.equal(structuredUsage(extra).kind, "limits");
});
