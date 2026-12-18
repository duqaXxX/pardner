/**
 * The usage limits of the account in `/status`: the share used, and the time to its reset when
 * the account says one. A time is read from the wall clock the sessions are given, in
 * milliseconds as the limits' reset times are. The turn-end message of a reply hands the chat the same
 * figures, which draws them in its own words (the memory chat writes `session 3%`): that drawing is the
 * chat's.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { USAGE_WAIT } from "../../../../src/core/sessions/constants.ts";
import { type Usage, UsageCache } from "../../../../src/core/turn-end.ts";
import { memoryHarnessFor } from "../../../support/sessions.ts";
import { splitBackground } from "./helpers.ts";

const HOUR = 3_600_000;
const MINUTE = 60_000;
/** The wall clock of the sessions: 10:00 on a day of 2026, in milliseconds. */
const NOW = Date.UTC(2026, 8, 23, 10, 0);

/** A harness whose usage cache answers `usage`, with the wall clock at `NOW`. */
function limited(t: Parameters<typeof memoryHarnessFor>[0], usage: Usage) {
  const h = memoryHarnessFor(t)({ turns: [] });
  h.wall = NOW;
  (h.deps as { usage: UsageCache | null }).usage = new UsageCache(async () => usage);
  return h;
}

test("the status counts a limit down from the wall clock, and writes the share alone when no reset is known", async (t) => {
  const h = limited(t, {
    session: { percent: 3, resetsAt: NOW + 2 * HOUR + 10 * MINUTE },
    week: { percent: 25, resetsAt: null },
    account: null,
  });
  const session = h.session();
  await session.status(); // the first read starts the fetch
  await h.until(() => h.deps.usage !== null);
  await h.idle();
  const text = await session.status();
  assert.ok(text.includes("5h limit: `3% ↻ 2h`"), text);
  assert.ok(text.includes("7d limit: `25%`"), text);
  assert.ok(!text.includes("7d limit: `25% ↻"), "no reset, no time");
});

test("a weekly limit with a reset shows the days and hours to it in the status", async (t) => {
  const h = limited(t, {
    session: null,
    week: { percent: 45, resetsAt: NOW + 3 * 24 * HOUR + 4 * HOUR + 12 * MINUTE },
    account: null,
  });
  const session = h.session();
  await session.status();
  await h.idle();
  const text = await session.status();
  assert.ok(text.includes("7d limit: `45% ↻ 3d 4h`"), text);
});

test("the status waits for a usage read already running, and carries its time", async (t) => {
  const h = memoryHarnessFor(t)({ turns: [] });
  h.wall = NOW;
  const usage: Usage = { session: { percent: 7, resetsAt: null }, week: null, account: null };
  // A read that answers after real time, as `/usage` does: the status starts it and must wait for it.
  (h.deps as { usage: UsageCache | null }).usage = new UsageCache(
    () => new Promise((resolve) => setTimeout(() => resolve(usage), 50)),
    { now: () => NOW + 1 },
  );
  const text = await h.session().status();
  assert.ok(text.includes("5h limit: `7%`"), text);
  assert.equal(h.deps.usage?.readAt, NOW + 1);
});

test("the status stops waiting for a usage read after USAGE_WAIT, and shows no limit", async (t) => {
  const h = memoryHarnessFor(t)({ turns: [] });
  h.wall = NOW;
  (h.deps as { usage: UsageCache | null }).usage = new UsageCache(
    () => new Promise<Usage>(() => {}),
  );
  let text: string | null = null;
  const status = h
    .session()
    .status()
    .then((written) => {
      text = written;
    });
  // The wait starts once the status has read the rest; each advance crosses a wait begun before it.
  for (let round = 0; round < 50 && text === null; round += 1) await h.clock.advance(USAGE_WAIT);
  await status;
  assert.ok(text !== null && !String(text).includes("5h limit"), String(text));
});

test("the status answers when a usage read it did not start rejects, with what is in memory", async (t) => {
  const h = memoryHarnessFor(t)({ turns: [] });
  h.wall = NOW;
  const none: Usage = { session: null, week: null, account: null };
  let broken = false;
  let release: () => void = () => {};
  const usage = new UsageCache(
    () =>
      new Promise<Usage>((resolve) => {
        release = () => resolve({ ...none, session: { percent: 9, resetsAt: null } });
        if (!broken) resolve(none);
      }),
    {
      // What the cache tells its sink runs outside the read's own `try`, so it rejects the read.
      changed: () => {
        if (broken) throw new Error("the sink failed");
      },
    },
  );
  (h.deps as { usage: UsageCache | null }).usage = usage;
  const session = h.session();
  await session.status(); // connects
  await h.idle();
  // With starts blocked the status starts no read of its own and waits for the one that runs.
  h.manager.blockStarts();
  broken = true;
  usage.invalidate();
  usage.refreshIfStale().catch(() => {});
  const status = session.status();
  await h.idle();
  release();
  const text = await status;
  assert.ok(text.includes("5h limit: `9%`"), text);
});

test("a turn-end message owed after background work does not wait for a usage read in flight", async (t) => {
  const [first, notice, injected] = splitBackground();
  const h = memoryHarnessFor(t)({ turns: [first] });
  h.wall = NOW;
  (h.deps as { usage: UsageCache | null }).usage = new UsageCache(
    () => new Promise<Usage>(() => {}),
  );
  const drawn = () => h.room.calls("showTurnEnd").length;
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  await h.idle();
  assert.equal(drawn(), 0, "owed while the background task runs");
  h.clients[0]?.inject([...notice, ...injected]);
  // The read is never answered and the clock never moves: a message that waited for it would not come.
  await h.until(() => drawn() === 1);
});
