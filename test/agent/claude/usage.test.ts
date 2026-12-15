import assert from "node:assert/strict";
import { test } from "node:test";
import { parseReset, parseUsage } from "../../../src/agent/claude/usage.ts";
import { type Json, sdkRecords } from "../../support/fixtures.ts";

// 2026-09-23 21:00 in Europe/Berlin (UTC+2 in September).
const NOW = Date.UTC(2026, 8, 23, 19, 0);

function recordedUsageText(): string {
  const results = sdkRecords("usage").filter((record) => record.type === "result");
  const text: Json | undefined = results.at(-1)?.result;
  assert.equal(typeof text, "string");
  assert.ok(text);
  return text as string;
}

test("parses the recorded usage", () => {
  const usage = parseUsage(recordedUsageText(), NOW);
  assert.ok(usage.session !== null && usage.session.percent >= 0 && usage.session.percent <= 100);
  assert.ok(usage.week !== null && usage.week.percent >= 0 && usage.week.percent <= 100);
  assert.ok(usage.session.resetsAt !== null && Number.isFinite(usage.session.resetsAt));
});

test("parses the measured wording", () => {
  const text = [
    "Current session: 3% used · resets Sep 24 at 1:10am (Europe/Berlin)",
    "Current week (all models): 25% used · resets Sep 27 at 6pm (Europe/Berlin)",
    "Current week (Fable): 0% used · resets Sep 27 at 6pm (Europe/Berlin)",
  ].join("\n");
  const usage = parseUsage(text, NOW);
  assert.deepEqual(usage.session, { percent: 3, resetsAt: Date.UTC(2026, 8, 23, 23, 10) });
  assert.deepEqual(usage.week, { percent: 25, resetsAt: Date.UTC(2026, 8, 27, 16, 0) });
});

test("parses the week line of Claude Code 2.1.347 with its day segment and no session line", () => {
  // Measured 2026-12-15, Ultra plan: a week line with `· day 2 of 7` and no `Current session` line.
  const text = [
    "Current week (all models): 9% used · day 2 of 7 · resets Dec 20 at 5pm (Europe/Rome)",
    "Current week (Fable): 0% used · resets Dec 20 at 5pm (Europe/Rome)",
  ].join("\n");
  const usage = parseUsage(text, Date.UTC(2026, 11, 15, 12, 0));
  assert.equal(usage.session, null);
  // 5pm in Rome is UTC+1 in December.
  assert.deepEqual(usage.week, { percent: 9, resetsAt: Date.UTC(2026, 11, 20, 16, 0) });
});

test("a week line with no extra segment still parses beside the 2.1.347 wording", () => {
  const usage = parseUsage(
    "Current week (all models): 9% used · resets Dec 20 at 5pm (Europe/Rome)",
    Date.UTC(2026, 11, 15, 12, 0),
  );
  assert.deepEqual(usage.week, { percent: 9, resetsAt: Date.UTC(2026, 11, 20, 16, 0) });
});

test("a synthetic session line with an extra segment parses (only the week wording was measured)", () => {
  const usage = parseUsage(
    "Current session: 3% used · hour 1 of 5 · resets Sep 24 at 1:10am (Europe/Berlin)",
    NOW,
  );
  assert.deepEqual(usage.session, { percent: 3, resetsAt: Date.UTC(2026, 8, 23, 23, 10) });
});

test("a segment after the reset leaves the reset readable", () => {
  const usage = parseUsage(
    "Current week (all models): 9% used · day 2 of 7 · resets Dec 20 at 5pm (Europe/Rome) · on pace",
    Date.UTC(2026, 11, 15, 12, 0),
  );
  assert.deepEqual(usage.week, { percent: 9, resetsAt: Date.UTC(2026, 11, 20, 16, 0) });
});

test("a line with an extra segment and no reset keeps its percent", () => {
  const usage = parseUsage("Current week (all models): 9% used · day 2 of 7", NOW);
  assert.deepEqual(usage.week, { percent: 9, resetsAt: null });
});

test("a line that is no limit gives null", () => {
  const text = "Current week (all models): unavailable\nCurrent session: n/a";
  assert.deepEqual(parseUsage(text, NOW), { session: null, week: null });
  // `% used` must follow the figure: another unit is no limit.
  assert.deepEqual(parseUsage("Current week (all models): 9% left", NOW), {
    session: null,
    week: null,
  });
});

test("a reset in january seen in december is next year", () => {
  const december = Date.UTC(2026, 11, 31, 22, 0);
  const usage = parseUsage("Current session: 1% used · resets Jan 1 at 12am (UTC)", december);
  assert.deepEqual(usage.session, { percent: 1, resetsAt: Date.UTC(2027, 0, 1, 0, 0) });
});

test("unknown wording fails soft", () => {
  assert.deepEqual(parseUsage("Session budget: plenty", NOW), { session: null, week: null });
  const usage = parseUsage("Current session: 9% used · resets sometime (Nowhere/Zone)", NOW);
  assert.deepEqual(usage.session, { percent: 9, resetsAt: null });
});

// Zones and wall times, where `Intl` has to give the answers Python's `zoneinfo` gave.

test("a zone the runtime does not know gives no reset", () => {
  assert.equal(parseReset("Sep 24 at 1:10am (Nowhere/Zone)", NOW), null);
  assert.equal(parseReset("Sep 24 at 1:10am (+02:00)", NOW), null);
});

test("a reset is read with Python's strip around it", () => {
  // U+0085 and U+001C are whitespace to Python and U+FEFF is not.
  assert.equal(parseReset("\u0085Sep 24 at 12am (UTC)\u001c", NOW), Date.UTC(2026, 8, 24, 0, 0));
  assert.equal(parseReset("\ufeffSep 24 at 12am (UTC)", NOW), null);
});

test("a date that does not exist gives no reset", () => {
  assert.equal(parseReset("Feb 30 at 1:10am (UTC)", NOW), null);
  assert.equal(parseReset("Sep 24 at 1:99am (UTC)", NOW), null);
  assert.equal(parseReset("Foo 24 at 1:10am (UTC)", NOW), null);
  assert.equal(parseReset("Sep 24 at 1:10 (UTC)", NOW), null);
});

test("twelve am is midnight and twelve pm is noon", () => {
  assert.equal(parseReset("Sep 24 at 12am (UTC)", NOW), Date.UTC(2026, 8, 24, 0, 0));
  assert.equal(parseReset("Sep 24 at 12pm (UTC)", NOW), Date.UTC(2026, 8, 24, 12, 0));
  assert.equal(parseReset("Sep 24 at 11:59pm (UTC)", NOW), Date.UTC(2026, 8, 24, 23, 59));
});

test("a reset a little in the past stays in this year", () => {
  // The cut is one day: a limit that reset a few hours ago is not a year ahead.
  assert.equal(parseReset("Sep 23 at 6pm (UTC)", NOW), Date.UTC(2026, 8, 23, 18, 0));
  assert.equal(parseReset("Sep 21 at 6pm (UTC)", NOW), Date.UTC(2027, 8, 21, 18, 0));
});

test("the offset is the zone's on the day of the reset, not on the day of now", () => {
  // Berlin is UTC+1 in January and UTC+2 in September.
  assert.equal(
    parseReset("Jan 5 at 9am (Europe/Berlin)", Date.UTC(2026, 0, 2)),
    Date.UTC(2026, 0, 5, 8, 0),
  );
  assert.equal(
    parseReset("Jul 5 at 9am (Europe/Berlin)", Date.UTC(2026, 0, 2)),
    Date.UTC(2026, 6, 5, 7, 0),
  );
});

test("a wall time the zone repeats is its first occurrence and one it skips takes the old offset", () => {
  // Python's zoneinfo, fold=0 (PEP 495): Berlin 2026-10-25 02:30 happens twice (the first is UTC+2), and
  // 2026-03-29 02:30 never happens (read with the offset before the jump, UTC+1).
  const winter = Date.UTC(2026, 0, 2);
  assert.equal(
    parseReset("Oct 25 at 2:30am (Europe/Berlin)", winter),
    Date.UTC(2026, 9, 25, 0, 30),
  );
  assert.equal(
    parseReset("Mar 29 at 2:30am (Europe/Berlin)", winter),
    Date.UTC(2026, 2, 29, 1, 30),
  );
});
