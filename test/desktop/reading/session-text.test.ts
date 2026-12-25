/** The usage line and the usage reader: every line of the shared fixture, written as the core writes it. */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  hasWindow,
  loginNote,
  readSessionUsage,
  readUsageWindow,
  type SessionUsage,
  usageLine,
} from "../../../app/pages/shared/reading/session-text.ts";
import { formatUntil } from "../../../src/text.ts";
import { fixture } from "./fixtures.ts";

interface Window {
  percent: number;
  resetsAt: number | null;
}
interface FixtureUsage {
  at: number;
  session?: Window | null;
  week?: Window | null;
  cost?: number | null;
}

/** A usage as the fixture writes it, as the reading holds it: an absent window is none, a reset that is null is none. */
function held(usage: FixtureUsage | null | undefined): SessionUsage | undefined {
  if (!usage) return undefined;
  const window = (w: Window | null | undefined) =>
    w ? { percent: w.percent, ...(w.resetsAt !== null && { resetsAt: w.resetsAt }) } : undefined;
  return {
    at: usage.at,
    ...(usage.session && { session: window(usage.session) }),
    ...(usage.week && { week: window(usage.week) }),
    ...(typeof usage.cost === "number" && { cost: usage.cost }),
  };
}

test("every usage line of the shared fixture is written as the core writes it", () => {
  const lines = fixture<{
    name: string;
    now: number;
    place: "composer" | "bots";
    profileRead: boolean;
    plan: string | null;
    windows: FixtureUsage | null;
    cost: FixtureUsage | null;
    apiSeen: boolean;
    text: string | null;
  }>("content-vectors", "session-text-content", "usageLines");
  assert.ok(lines.length >= 11);
  for (const l of lines) {
    const text = usageLine({
      profileRead: l.profileRead,
      plan: l.plan ?? undefined,
      windows: held(l.windows),
      cost: held(l.cost),
      apiSeen: l.apiSeen,
      place: l.place,
      now: l.now,
    });
    assert.equal(text, l.text ?? undefined, l.name);
  }
});

test("a bot's line is its plan and its windows, whatever its login says", () => {
  const line = (over: object = {}) =>
    usageLine({
      profileRead: true,
      plan: "Claude Max",
      windows: { at: 1, session: { percent: 40 }, week: { percent: 24 } },
      apiSeen: false,
      place: "bots",
      now: 2,
      ...over,
    });
  assert.equal(line(), "Claude Max · 5h 40% · 7d 24%");
  // The login words are the card's own line (`loginNote`): a caller that still passes them gets none of them in the plan line.
  assert.equal(line({ signedOut: true, loginEndsAt: 3 }), "Claude Max · 5h 40% · 7d 24%");
  assert.equal(usageLine({ profileRead: true, apiSeen: false, place: "bots", now: 2 }), undefined);
});

test("a cost is written in cents as Swift's %.2f writes it: exact ties to the even cent, the rest by the binary value", () => {
  // Measured with `String(format: "$%.2f", v)` on 2026-12-07; 0.005 and 1.845 are not exact ties in binary.
  const line = (cost: number) =>
    usageLine({
      profileRead: true,
      cost: { at: 1, cost },
      apiSeen: true,
      place: "composer",
      now: 2,
    });
  for (const [cost, text] of [
    [0.125, "$0.12"],
    [1.375, "$1.38"],
    [2.625, "$2.62"],
    [0.005, "$0.01"],
    [1.845, "$1.84"],
    [0, "$0.00"],
    [999_999_999.125, "$999999999.12"],
  ] as const)
    assert.equal(line(cost), `API · ${text} this session`, String(cost));
});

test("the time to a reset is minutes under 60, hours under 48, then days and hours", () => {
  const minute = 60_000;
  assert.equal(formatUntil(0), "0m");
  assert.equal(formatUntil(-5 * minute), "0m");
  assert.equal(formatUntil(59 * minute + 59_999), "59m");
  assert.equal(formatUntil(60 * minute), "1h");
  assert.equal(formatUntil(47 * 60 * minute + 59 * minute), "47h");
  assert.equal(formatUntil(48 * 60 * minute), "2d");
  assert.equal(formatUntil(53 * 60 * minute), "2d 5h");
});

test("a window is a share up to a million percent and a reset that is null or a moment before the year 10000", () => {
  assert.deepEqual(readUsageWindow({ percent: 40, resetsAt: null }), { percent: 40 });
  assert.deepEqual(readUsageWindow({ percent: 0, resetsAt: 0 }), { percent: 0, resetsAt: 0 });
  assert.deepEqual(readUsageWindow({ percent: 1_000_000, resetsAt: 253_402_300_800_000 }), {
    percent: 1_000_000,
    resetsAt: 253_402_300_800_000,
  });
  for (const bad of [
    { percent: 1_000_001, resetsAt: null },
    { percent: -0.1, resetsAt: null },
    { percent: 1, resetsAt: 253_402_300_800_001 },
    { percent: 1, resetsAt: -1 },
    { percent: 1 },
    { resetsAt: null },
    { percent: "1", resetsAt: null },
    { percent: true, resetsAt: null },
    { percent: Number.NaN, resetsAt: null },
    null,
    "x",
    [],
  ])
    assert.equal(readUsageWindow(bad), undefined, JSON.stringify(bad));
});

test("a usage needs a moment and one window or a cost, each null, absent or well formed", () => {
  assert.deepEqual(readSessionUsage({ at: 5, cost: 1.5 }), { at: 5, cost: 1.5 });
  assert.deepEqual(
    readSessionUsage({ at: 5, session: null, week: { percent: 1, resetsAt: null } }),
    { at: 5, week: { percent: 1 } },
  );
  assert.equal(
    readSessionUsage({ at: 5, session: { percent: 1 } }),
    undefined,
    "a window that does not read spoils the usage",
  );
  assert.equal(readSessionUsage({ at: 5 }), undefined);
  assert.equal(readSessionUsage(null), undefined);
  assert.equal(readSessionUsage("x"), undefined);
  assert.equal(hasWindow({ at: 1, cost: 1 }), false);
  assert.equal(hasWindow({ at: 1, week: { percent: 1 } }), true);
  assert.equal(hasWindow({ at: 1, session: { percent: 1 } }), true);
});

// The login's end (login-end notice design, 3.4): Settings, Bots says it on a line of its own, under the description.
test("a bot's login line says when its login ends: within 5 days, or as may have ended once the date passed", () => {
  const DAY = 86_400_000;
  const note = (loginEndsAt: number | undefined, signedOut?: boolean) =>
    loginNote({ loginEndsAt, now: 10 * DAY, ...(signedOut !== undefined && { signedOut }) });
  assert.equal(note(10 * DAY + 3 * DAY), "Login ends in about 3 days");
  assert.equal(note(10 * DAY + 1), "Login ends in about 1 day");
  assert.equal(note(10 * DAY + 5 * DAY), "Login ends in about 5 days");
  assert.equal(note(10 * DAY + 5 * DAY + 1), undefined);
  assert.equal(note(10 * DAY), "Login may have ended");
  assert.equal(note(10 * DAY - 1), "Login may have ended");
  assert.equal(note(0), "Login may have ended");
  assert.equal(note(undefined), undefined);
  assert.equal(note(undefined, false), undefined);
  assert.equal(note(undefined, true), "Not signed in");
  assert.equal(note(10 * DAY + DAY, true), "Not signed in", "the signed-out mark wins");
  assert.equal(note(10 * DAY - 1, true), "Not signed in", "and so does it over a date that passed");
});
