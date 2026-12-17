/**
 * The search store (design 4.1 to 4.3), ported from the Swift model's tests: the run's batches, the routing of `found` by run, the match, the cache with
 * its timer and the table of what ends it. A stand-in link answers the calls and the test tells the events the reading would; the timer is a clock the
 * test fires. Synthetic content.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Candidate, Reading } from "../../../desktop/host-interface.ts";
import { startReading } from "../../../desktop/pages/shared/reading/store.ts";
import { highlights } from "../../../desktop/pages/shell/search/match.ts";
import { createSearch, type Scope } from "../../../desktop/pages/shell/search/model.ts";
import {
  A,
  ALICE,
  B,
  cand,
  deletion,
  delivered,
  done,
  FakeHost,
  fakeReading,
  found,
  ManualClock,
  nameOf,
  say,
  settle,
  stopped,
  unread,
  until,
} from "./rig.ts";

const NOW = 1_800_000_000_000;
const EVERYWHERE: Scope = { is: "everywhere" };
const IN_A: Scope = { is: "channel", channel: A };

function make() {
  const host = new FakeHost();
  const reading = fakeReading();
  const clock = new ManualClock();
  const search = createSearch({ host, reading, clock, now: () => NOW });
  const snap = () => search.snapshot();
  /** Starts a run over `candidates` and waits for its first batch; returns its run number. */
  async function begin(candidates: Candidate[], query = "needle", scope: Scope = EVERYWHERE) {
    host.list = { is: "candidates", list: candidates };
    const before = host.opens.length;
    search.start(query, scope);
    await until(
      "the first batch is asked",
      () => host.opens.length > before || snap().state === "done",
    );
    return host.opens.at(-1)?.run ?? 0;
  }
  /** A run with three candidates, two of them found. */
  async function seeded() {
    const run = await begin([cand(3), cand(2), cand(1)]);
    reading.found(found(run, 3, say("needle 3")));
    reading.found(found(run, 2, say("needle 2")));
    return run;
  }
  return { host, reading, clock, search, snap, begin, seeded };
}

const reversed = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => to - i);

// batches

test("candidates go in batches of at most 256, newest first, one in flight at a time, under one run number", async () => {
  const { host, reading, snap, begin } = make();
  const run = await begin(reversed(401, 1000).map((p) => cand(p)));
  await settle();
  assert.equal(host.opens.length, 1, "one batch in flight at a time");
  assert.deepEqual(host.opens[0]?.positions, reversed(745, 1000), "the newest 256");
  assert.equal(snap().total, 600);
  for (const p of host.opens[0]?.positions ?? []) reading.found(found(run, p, say("nothing")));
  await settle();
  assert.equal(host.opens.length, 1, "the next batch waits for the end of this one");
  reading.found(done(run));
  await until("the second batch", () => host.opens.length === 2);
  assert.deepEqual(host.opens[1]?.positions, reversed(489, 744));
  reading.found(done(run));
  await until("the third batch", () => host.opens.length === 3);
  assert.equal(host.opens[2]?.positions.length, 88);
  assert.equal(snap().state, "running");
  reading.found(done(run));
  assert.equal(snap().state, "done");
  assert.deepEqual(
    host.opens.map((o) => o.run),
    [run, run, run],
  );
});

test("the scope and the filters go to the link as its contract takes them", async () => {
  const { host, search, snap } = make();
  search.start(
    "needle",
    { is: "thread", channel: A, root: { device: ALICE, name: nameOf(9) } },
    {
      from: [ALICE],
      since: 1_700_000_000_000,
    },
  );
  await until("listed", () => host.lists.length === 1);
  assert.deepEqual(host.lists[0], {
    scope: { is: "thread", channel: A, root: { device: ALICE, name: nameOf(9) } },
    from: [ALICE],
    since: 1_700_000_000_000,
  });
  search.start("needle", EVERYWHERE);
  await until("listed again", () => host.lists.length === 2);
  assert.deepEqual(host.lists[1], { scope: EVERYWHERE, from: [] }, "no filter sends no `since`");
  assert.deepEqual(snap().filters, { from: [] });
});

test("progress counts what is opened and what the link dropped", async () => {
  const { reading, snap, begin } = make();
  const run = await begin([cand(3), cand(2), cand(1)]);
  assert.equal(snap().progress, 0);
  reading.found(found(run, 1, say("a")));
  assert.equal(snap().progress, 0, "the progress moves when a batch ends, not for each message");
  reading.found(done(run)); // 2 and 3 were dropped by the link's own checks: handled, not searched
  assert.equal(snap().progress, 1);
  assert.equal(snap().state, "done");
  assert.equal(snap().unsearched, 0, "a message the reading dropped is passed, not counted");
});

test("no candidates is the empty state, and an empty query closes the search", async () => {
  const { host, search, snap, begin } = make();
  await begin([]);
  assert.equal(snap().state, "done");
  assert.deepEqual(snap().results, []);
  assert.equal(snap().progress, 1);
  assert.equal(host.opens.length, 0);
  search.start("  ", EVERYWHERE);
  assert.equal(snap().isOpen, false);
  assert.equal(snap().state, "idle");
});

test("a channel or thread the link no longer holds is the empty state", async () => {
  const { host, search, snap } = make();
  host.list = { is: "refused", why: "bad-input" };
  search.start("x", IN_A);
  await until("done", () => snap().state === "done");
  assert.deepEqual(snap().results, []);
});

test("a refusal of the candidates for another reason stops the run", async () => {
  const { host, search, snap } = make();
  host.list = { is: "refused", why: "malformed" };
  search.start("x", EVERYWHERE);
  await until("stopped", () => snap().state === "stopped");
});

test("a candidates call that fails stops the run: no unhandled rejection, the list can say so", async () => {
  const { host, search, snap } = make();
  host.failList = true;
  search.start("x", EVERYWHERE);
  await until("stopped", () => snap().state === "stopped");
});

test("an open call that fails counts its batch as not searched and goes on", async () => {
  const { host, snap, begin } = make();
  host.failOpen = true;
  await begin([cand(2), cand(1)]);
  await until("the run ends", () => snap().state === "done");
  assert.equal(snap().unsearched, 2);
  assert.equal(snap().progress, 1);
});

// runs

test("a found of another run is ignored, and a new run drops the old one at the link", async () => {
  const { host, reading, snap, begin } = make();
  const first = await begin([cand(2), cand(1)]);
  const second = await begin([cand(2), cand(1)]);
  assert.ok(second > first);
  assert.deepEqual(host.stops, [first], "a new run drops the old one at the link");
  reading.found(found(first, 2, say("needle")));
  reading.found(done(first));
  assert.deepEqual(snap().results, [], "a late answer of the old run adds nothing");
  assert.equal(snap().opened, 0);
  reading.found(found(second, 2, say("needle")));
  reading.found(found(second, 1, say("nothing")));
  assert.deepEqual(
    snap().results.map((r) => r.position),
    [2],
  );
});

test("run numbers start at the clock and add one, and they go on after a reset (C22)", async () => {
  const { reading, snap, search, begin } = make();
  const first = await begin([cand(1)]);
  assert.equal(first, NOW, "the first number is the page's `Date.now()`");
  const seen: unknown[] = [];
  search.subscribe(() => seen.push(snap().state));
  reading.emit({ is: "reset" });
  assert.equal(snap().state, "stopped", "the run stopped: the list reads that the history changed");
  reading.found(found(first, 1, say("needle")));
  assert.deepEqual(snap().results, [], "a found of the stopped run is ignored");
  const second = await begin([cand(1)]);
  assert.equal(second, NOW + 1, "the number goes on after a reset");
  assert.ok(
    seen.length > 0,
    "emptied, never replaced: the same store tells its readers after the reset",
  );
  const third = await begin([cand(1)]);
  assert.equal(third, NOW + 2);
});

test("a stopped run can start again with the same text, under a new run number", async () => {
  const { host, reading, snap, search, begin } = make();
  const first = await begin([cand(2), cand(1)], "needle");
  reading.found(stopped(first));
  assert.equal(snap().state, "stopped");
  assert.equal(snap().query, "needle", "kept, to search again");
  const lists = host.lists.length;
  search.start("needle", EVERYWHERE);
  await until("listed again", () => host.lists.length > lists);
  await until("the batch", () => host.opens.length === 2);
  assert.equal(host.opens[1]?.run, first + 1);
  assert.equal(snap().state, "running");
});

test("an answer that arrives after a new run is discarded", async () => {
  const { host, search } = make();
  host.holdList = true;
  host.list = { is: "candidates", list: [cand(9)] };
  search.start("needle", EVERYWHERE);
  await until("the first call waits", () => host.held.length === 1);
  host.list = { is: "candidates", list: [cand(5)] };
  search.start("needle", EVERYWHERE);
  await until("the second call waits", () => host.held.length === 2);
  host.holdList = false;
  host.held[0]?.(); // the old run's candidates come back last: the store holds the new run's
  await settle();
  assert.equal(host.opens.length, 0, "the old run opens nothing");
  host.held[1]?.();
  await until("the new run's batch", () => host.opens.length === 1);
  assert.deepEqual(host.opens[0]?.positions, [5]);
});

test("an open answered after a new run changes nothing of it: no requeue, no wait", async () => {
  const { host, search, snap } = make();
  host.holdOpen = true;
  host.outcomes = [{ is: "refused", why: "not-ready" }];
  host.list = { is: "candidates", list: [cand(2), cand(1)] };
  search.start("needle", EVERYWHERE);
  await until("the first batch is out", () => host.opens.length === 1);
  host.holdOpen = false;
  search.start("other", EVERYWHERE);
  await until("the new run's batch", () => host.opens.length === 2);
  host.heldOpens[0]?.(); // the old run's answer comes back last, a refusal that would make it wait
  await settle();
  assert.equal(snap().state, "running", "the old answer put the new run in no wait");
  assert.equal(host.opens.length, 2, "and queued nothing again");
});

test("a candidate list answered after a reset opens nothing", async () => {
  const { host, reading, search, snap } = make();
  host.holdList = true;
  host.list = { is: "candidates", list: [cand(1)] };
  search.start("needle", EVERYWHERE);
  await until("the call waits", () => host.held.length === 1);
  reading.emit({ is: "reset" });
  host.holdList = false;
  host.held[0]?.();
  await settle();
  assert.equal(host.opens.length, 0, "the run was dropped: the answer is not used");
  assert.equal(snap().state, "stopped");
});

test("an open answered after the search was closed changes nothing", async () => {
  const { host, reading, search, snap, begin } = make();
  host.outcomes = [{ is: "refused", why: "not-ready" }];
  const run = await begin([cand(1)]);
  search.close();
  await settle();
  assert.equal(snap().state, "idle");
  reading.emit({ is: "loaded" });
  await settle();
  assert.equal(host.opens.length, 1, "no retry for a closed search");
  assert.deepEqual(host.stops, [run]);
});

// what the link refuses

test("not-ready waits for loaded and asks again, once", async () => {
  const { host, reading, search, snap } = make();
  host.list = { is: "refused", why: "not-ready" };
  search.start("needle", EVERYWHERE);
  await until("waiting", () => snap().state === "waiting");
  host.list = { is: "candidates", list: [cand(1)] };
  reading.emit({ is: "loaded" });
  await until("the batch", () => host.opens.length === 1);
  assert.equal(host.lists.length, 2, "listed again at loaded, once");
  assert.equal(snap().state, "running");
  reading.emit({ is: "loaded" });
  await settle();
  assert.equal(host.lists.length, 2, "a loaded outside a wait changes nothing");
});

test("a loaded told while a call is out and answered not-ready is not lost", async () => {
  const { host, reading, search, snap } = make();
  host.holdList = true;
  host.listOutcomes = [{ is: "refused", why: "not-ready" }];
  host.list = { is: "candidates", list: [cand(1)] };
  search.start("needle", EVERYWHERE);
  await until("the call waits", () => host.held.length === 1);
  reading.emit({ is: "loaded" }); // the link loaded while its answer was on the way
  host.holdList = false;
  host.held[0]?.();
  await until(
    "asked again, and the batch sent",
    () => host.lists.length === 2 && host.opens.length === 1,
  );
  assert.equal(snap().state, "running");
});

test("a loaded told while an open is out and answered not-ready is not lost either", async () => {
  const { host, reading, begin } = make();
  host.outcomes = [{ is: "refused", why: "not-ready" }];
  host.onOpen = () => reading.emit({ is: "loaded" });
  await begin([cand(2), cand(1)]);
  await until("sent again with no wait", () => host.opens.length === 2);
  assert.deepEqual(host.opens[1]?.positions, [2, 1]);
});

test("not-ready on a batch keeps it and sends it again at loaded", async () => {
  const { host, reading, snap, begin } = make();
  host.outcomes = [{ is: "refused", why: "not-ready" }];
  await begin([cand(2), cand(1)]);
  await until("waiting", () => snap().state === "waiting");
  await settle();
  assert.equal(host.opens.length, 1, "no resend by itself");
  reading.emit({ is: "loaded" });
  await until("sent again", () => host.opens.length === 2);
  assert.deepEqual(host.opens[1]?.positions, [2, 1]);
});

test("busy keeps the batch until the last one ends", async () => {
  const { host, reading, begin } = make();
  host.outcomes = [{ is: "refused", why: "busy" }];
  const run = await begin([cand(2), cand(1)]);
  await settle();
  assert.equal(host.opens.length, 1, "no loop on busy");
  reading.found(done(run)); // the batch the link still held ends
  await until("sent again", () => host.opens.length === 2);
  assert.deepEqual(host.opens[1]?.positions, [2, 1]);
});

// What the link can tell of a batch (`searchOpen` and `#found`, `#searched`, `#searchEnd` in `src/protocol/index.ts`): a `found` for each position it heard, then a `done`. A message it
// drops on its own checks (a bad signature, a covered one) is never told and stays among the positions it has not heard: `done` carries `unsearched` only when the answer was refused,
// and then it is the whole count of those positions.
const WIDE = reversed(1, 300).map((p) => cand(p));

test("a batch the link ends with no refusal counts what it dropped on its checks as handled, not as unsearched", async () => {
  const { host, reading, snap, begin } = make();
  const run = await begin(WIDE);
  const batch = host.opens[0]?.positions ?? [];
  assert.equal(batch.length, 256);
  for (const p of batch.slice(0, 10)) reading.found(found(run, p, say("needle")));
  reading.found(done(run)); // the other 246 were dropped by the link's checks
  assert.equal(snap().unsearched, 0);
  assert.equal(snap().opened, 256);
  assert.equal(snap().results.length, 10);
  await until("the next batch", () => host.opens.length === 2);
  assert.equal(host.opens[1]?.positions.length, 44);
});

test("a refused batch counts exactly the positions the link left unheard, whatever it dropped before, and the next batch is not touched", async () => {
  const { host, reading, snap, begin } = make();
  const run = await begin(WIDE);
  const batch = host.opens[0]?.positions ?? [];
  for (const p of batch.slice(0, 10)) reading.found(found(run, p, say("needle")));
  reading.found(done(run, 246)); // `left`: 256 asked, 10 heard
  assert.equal(snap().unsearched, 246);
  assert.equal(snap().opened, 256);
  await until("the next batch", () => host.opens.length === 2);
  for (const p of host.opens[1]?.positions ?? []) reading.found(found(run, p, say("needle")));
  reading.found(done(run));
  assert.equal(snap().state, "done");
  assert.equal(snap().unsearched, 246, "the second batch adds none");
  assert.equal(snap().opened, 300);
  assert.equal(snap().progress, 1);
});

test("a found of one batch and its end told before the call's own answer leave the next batch whole", async () => {
  // The link's events and the answer of an IPC call travel apart: the `done` of a batch can reach the page before the answer to the `searchOpen` that began it.
  const { host, reading, snap, begin } = make();
  host.holdOpen = true;
  const run = await begin(WIDE);
  for (const p of host.opens[0]?.positions ?? []) reading.found(found(run, p, say("needle")));
  reading.found(done(run));
  await until("the next batch is out while the first answer is not", () => host.opens.length === 2);
  host.heldOpens[0]?.(); // the first call's answer (`asked`), late
  await settle();
  assert.equal(host.opens.length, 2, "nothing is asked again");
  assert.equal(snap().opened, 256);
  host.heldOpens[1]?.();
  await settle();
  for (const p of host.opens[1]?.positions ?? []) reading.found(found(run, p, say("needle")));
  reading.found(done(run));
  assert.equal(snap().state, "done");
  assert.equal(snap().opened, 300);
  assert.equal(snap().results.length, 300);
  assert.equal(host.opens.length, 2);
});

test("a batch with a deleted channel is split by channel and the rest goes on", async () => {
  const { host, reading, snap, begin } = make();
  // Position 100 is of channel A, deleted since the candidates were listed.
  host.refuse = (positions) =>
    positions.includes(100) ? { is: "refused", why: "bad-input" } : undefined;
  const run = await begin([
    cand(101, { channel: B }),
    cand(100, { channel: A }),
    cand(99, { channel: B }),
  ]);
  await until("the first share", () => host.opens.length === 2);
  assert.deepEqual(host.opens[0]?.positions, [101, 100, 99], "the whole batch first, refused");
  assert.deepEqual(host.opens[1]?.positions, [101, 99], "then channel B's share, alone");
  reading.found(found(run, 101, say("needle")));
  reading.found(found(run, 99, say("needle")));
  reading.found(done(run));
  await until("the deleted channel's share", () => host.opens.length === 3);
  assert.deepEqual(host.opens[2]?.positions, [100], "refused again, and counted");
  await until("the run ends", () => snap().state === "done");
  assert.equal(host.opens.length, 3, "a refused share is not sent again");
  assert.deepEqual(
    snap().results.map((r) => r.position),
    [101, 99],
  );
  assert.equal(snap().unsearched, 1);
  assert.equal(snap().progress, 1);
});

test("the deletion of a channel drops its candidates before their batch, and the results it found", async () => {
  const { host, reading, snap, begin } = make();
  const run = await begin(reversed(1, 300).map((p) => cand(p, { channel: p % 2 === 0 ? A : B })));
  for (const p of host.opens[0]?.positions ?? [])
    if (p % 2 === 0) reading.found(found(run, p, say("needle")));
  assert.ok(snap().results.length > 0);
  const total = snap().total;
  reading.delivered(deletion(A));
  assert.deepEqual(snap().results, [], "the channel's results leave");
  assert.ok(snap().total < total, "and its candidates not yet asked");
  reading.found(done(run));
  await until("the next batch", () => host.opens.length === 2);
  assert.ok(
    host.opens[1]?.positions.every((p) => p % 2 === 1),
    "none of the deleted channel's positions is asked",
  );
});

test("a refusal with unsearched counts the unheard positions", async () => {
  const { reading, snap, begin } = make();
  const run = await begin([cand(3), cand(2), cand(1)]);
  reading.found(found(run, 3, say("needle")));
  reading.found(done(run, 2));
  assert.equal(snap().unsearched, 2);
  assert.equal(snap().progress, 1);
  assert.deepEqual(
    snap().results.map((r) => r.position),
    [3],
  );
});

test("an unread message is counted once and not cached", async () => {
  const { reading, search, snap, begin } = make();
  const run = await begin([cand(2), cand(1)]);
  reading.found(unread(run, 2, "no-key"));
  reading.found(unread(run, 1, "unopened"));
  reading.found(unread(run, 1, "unopened"));
  reading.found(done(run));
  assert.equal(snap().unsearched, 2);
  assert.deepEqual(search.cachedPositions(), []);
  assert.equal(snap().opened, 2, "counted once, though told twice");
});

test("a search started with no link yet (ended) waits for the first loaded and runs then", async () => {
  const { host, reading, search, snap } = make();
  host.list = { is: "ended" };
  search.start("needle", EVERYWHERE);
  await until("waiting", () => snap().state === "waiting");
  assert.equal(snap().progress, 0, "the list is not known");
  host.list = { is: "candidates", list: [cand(1)] };
  reading.emit({ is: "loaded" });
  await until("the batch", () => host.opens.length === 1);
  assert.equal(snap().state, "running");
  assert.equal(host.lists.length, 2);
});

test("an ended batch empties the results and the cache as a changed history does, and drops the run at the link", async () => {
  const { host, reading, search, snap, begin } = make();
  host.outcomes = [{ is: "asked" }, { is: "ended" }];
  const run = await begin(reversed(1, 300).map((p) => cand(p)));
  reading.found(found(run, 300, say("needle")));
  assert.equal(snap().results.length, 1);
  reading.found(done(run)); // the 44 left go in a second batch, which the link no longer takes
  await until("the second batch is out", () => host.opens.length === 2);
  await until("stopped", () => snap().state === "stopped");
  assert.deepEqual(snap().results, []);
  assert.deepEqual(search.cachedPositions(), []);
  assert.equal(snap().opened, 0);
  assert.equal(snap().progress, 0);
  await until("the run is dropped at the link", () => host.stops.includes(run));
});

test("the progress is 0 while the list is asked, 1 once it is known whole and empty, and 0 while the link is not ready", async () => {
  const { host, search, snap } = make();
  host.holdList = true;
  host.list = { is: "candidates", list: [] };
  search.start("needle", EVERYWHERE);
  await until("the call waits", () => host.held.length === 1);
  assert.equal(snap().state, "listing");
  assert.equal(snap().progress, 0);
  host.holdList = false;
  host.held[0]?.();
  await until("done", () => snap().state === "done");
  assert.equal(snap().progress, 1, "an empty list is a whole bar");
  host.list = { is: "refused", why: "not-ready" };
  search.start("other", EVERYWHERE);
  await until("waiting", () => snap().state === "waiting");
  assert.equal(snap().progress, 0);
});

// a channel deleted during the run

test("a deletion told while the batch is out counts no message of the deleted channel", async () => {
  const { host, reading, snap, begin } = make();
  host.refuse = (positions) =>
    positions.includes(100) ? { is: "refused", why: "bad-input" } : undefined;
  host.onOpen = () => reading.delivered(deletion(A));
  const run = await begin([
    cand(101, { channel: B }),
    cand(100, { channel: A }),
    cand(99, { channel: B }),
  ]);
  await until("channel B's share", () => host.opens.length === 2);
  assert.deepEqual(
    host.opens.map((o) => o.positions),
    [
      [101, 100, 99],
      [101, 99],
    ],
    "the deleted channel's share is not sent again",
  );
  reading.found(found(run, 101, say("needle")));
  reading.found(found(run, 99, say("needle")));
  reading.found(done(run));
  await until("the run ends", () => snap().state === "done");
  assert.equal(host.opens.length, 2);
  assert.equal(
    snap().unsearched,
    0,
    "a message of a deleted channel is not one that could not be searched",
  );
  assert.equal(snap().progress, 1);
  assert.equal(snap().total, 2);
});

test("a deletion told after the split leaves the progress whole", async () => {
  const { host, reading, snap, begin } = make();
  host.refuse = (positions) =>
    positions.includes(100) ? { is: "refused", why: "bad-input" } : undefined;
  const run = await begin([
    cand(101, { channel: B }),
    cand(100, { channel: A }),
    cand(99, { channel: B }),
  ]);
  await until("channel B's share", () => host.opens.length === 2);
  reading.delivered(deletion(A));
  reading.found(found(run, 101, say("needle")));
  reading.found(found(run, 99, say("needle")));
  reading.found(done(run));
  await until("the run ends", () => snap().state === "done");
  assert.equal(host.opens.length, 2, "the deleted channel's share is never asked");
  assert.equal(snap().unsearched, 0);
  assert.equal(snap().total, 2);
  assert.equal(
    snap().progress,
    1,
    `opened ${snap().opened} of total ${snap().total} at the end of the run`,
  );
});

test("a deletion lowers the total by the candidates of the batch in flight", async () => {
  const { reading, snap, begin } = make();
  const run = await begin([
    cand(3, { channel: A }),
    cand(2, { channel: B }),
    cand(1, { channel: A }),
  ]);
  reading.delivered(deletion(A));
  assert.equal(snap().total, 1);
  reading.found(found(run, 3, say("needle"))); // told before the deletion was read: the position is no longer in the batch
  assert.equal(snap().opened, 0);
  reading.found(done(run));
  await until("the run ends", () => snap().state === "done");
  assert.equal(snap().opened, 1);
  assert.equal(snap().progress, 1);
  assert.equal(snap().unsearched, 0);
});

test("a batch sent again after a deletion leaves the deleted channel out", async () => {
  const { host, reading, snap, begin } = make();
  host.outcomes = [{ is: "refused", why: "not-ready" }];
  host.onOpen = () => reading.delivered(deletion(A));
  await begin([cand(3, { channel: B }), cand(2, { channel: A }), cand(1, { channel: B })]);
  await until("waiting", () => snap().state === "waiting");
  reading.emit({ is: "loaded" });
  await until("sent again", () => host.opens.length === 2);
  assert.deepEqual(host.opens[1]?.positions, [3, 1]);
  assert.equal(snap().total, 2);
});

test("a batch of a deleted channel alone is not sent again, and never as an empty batch", async () => {
  const { host, reading, snap, begin } = make();
  host.outcomes = [{ is: "refused", why: "not-ready" }];
  host.onOpen = () => reading.delivered(deletion(A));
  await begin([cand(2, { channel: A }), cand(1, { channel: A })]);
  await until("waiting", () => snap().state === "waiting");
  reading.emit({ is: "loaded" });
  await until("done", () => snap().state === "done");
  assert.equal(host.opens.length, 1, "no second batch, and never an empty one");
  assert.equal(snap().total, 0);
  assert.equal(snap().progress, 1);
});

test("a refused batch counts no candidate of a channel deleted meanwhile", async () => {
  const { host, reading, snap, begin } = make();
  host.outcomes = [{ is: "refused", why: "malformed" }];
  host.onOpen = () => reading.delivered(deletion(A));
  await begin([cand(3, { channel: B }), cand(2, { channel: A })]);
  await until("the run ends", () => snap().state === "done");
  assert.equal(snap().unsearched, 1, "channel B's message only");
  assert.equal(snap().total, 1);
  assert.equal(snap().progress, 1);
});

test("a candidate list answered after the channel's deletion leaves it out", async () => {
  const { host, reading, search, snap } = make();
  host.holdList = true;
  host.list = {
    is: "candidates",
    list: [cand(3, { channel: B }), cand(2, { channel: A }), cand(1, { channel: B })],
  };
  search.start("needle", EVERYWHERE);
  await until("the call waits", () => host.held.length === 1);
  reading.delivered(deletion(A));
  host.holdList = false;
  host.held[0]?.();
  await until("the batch", () => host.opens.length === 1);
  assert.deepEqual(host.opens[0]?.positions, [3, 1]);
  assert.equal(snap().total, 2);
});

test("the deleted channels of a run do not leave the next run", async () => {
  const { host, reading, begin } = make();
  await begin([cand(1, { channel: A })]);
  reading.delivered(deletion(A));
  await begin([cand(2, { channel: A })]);
  assert.deepEqual(host.opens.at(-1)?.positions, [2]);
});

// match

test("a result is kept by position, newest first, and one heard twice adds nothing", async () => {
  const { reading, snap, begin } = make();
  const run = await begin(reversed(1, 7).map((p) => cand(p)));
  for (const p of [1, 2, 3, 4, 5, 6, 7]) reading.found(found(run, p, say(`a needle ${p}`)));
  reading.found(found(run, 4, say("a needle 4")));
  assert.deepEqual(
    snap().results.map((r) => r.position),
    [7, 6, 5, 4, 3, 2, 1],
    "newest first",
  );
  assert.deepEqual(
    snap().top.map((r) => r.position),
    [7, 6, 5, 4, 3],
    "the dropdown holds five",
  );
  assert.equal(snap().opened, 7);
});

test("results come in whatever order the batches tell them and stay sorted", async () => {
  const { reading, snap, begin } = make();
  const run = await begin([cand(9), cand(7), cand(5), cand(3)]);
  for (const p of [5, 9, 3, 7]) reading.found(found(run, p, say("needle")));
  assert.deepEqual(
    snap().results.map((r) => r.position),
    [9, 7, 5, 3],
  );
});

test("an unmatched text adds no result, and a found outside the batch adds nothing", async () => {
  const { reading, snap, begin } = make();
  const run = await begin([cand(2), cand(1)]);
  reading.found(found(run, 2, say("nothing here")));
  reading.found(found(run, 77, say("needle")));
  assert.deepEqual(snap().results, []);
  assert.equal(snap().opened, 1);
});

test("the match ignores case and accents, and a result keeps the header of its candidate", async () => {
  const { reading, snap, begin } = make();
  const thread = { device: ALICE, name: nameOf(9) };
  const run = await begin([cand(2), cand(1, { thread })], "citta");
  reading.found(found(run, 1, say("La CITTÀ vecchia")));
  reading.found(found(run, 2, say("niente")));
  const [result] = snap().results;
  assert.equal(snap().results.length, 1);
  assert.deepEqual(
    { ...result },
    {
      position: 1,
      key: ALICE + nameOf(1),
      sender: ALICE,
      name: nameOf(1),
      channel: A,
      thread: ALICE + nameOf(9),
      kind: 1,
      time: 1_700_000_001_000,
      snippet: "La CITTÀ vecchia",
    },
  );
  const snippet = result?.snippet ?? "";
  assert.deepEqual(
    highlights(snippet, "citta").map(([from, to]) => snippet.slice(from, to)),
    ["CITTÀ"],
  );
});

test("what the body alone marks as never a row is skipped and the rest is searched, a hidden confirmation included (S9)", async () => {
  const { reading, snap, begin } = make();
  const run = await begin([cand(4, { kind: 2 }), cand(3), cand(2), cand(1)]);
  reading.found(found(run, 4, JSON.stringify({ text: "/model needle", control: true })));
  reading.found(found(run, 3, JSON.stringify({ say: "title", markdown: "needle title" })));
  assert.deepEqual(snap().results, []);
  reading.found(
    found(
      run,
      2,
      JSON.stringify({
        say: "say",
        markdown: "New threads here start with the needle model",
        defaults: { model: "opus", effort: "high" },
      }),
    ),
  );
  reading.found(found(run, 1, say("a withdrawn needle")));
  assert.deepEqual(
    snap().results.map((r) => r.position),
    [2, 1],
  );
});

test("the snippet is a short line around the match, made once, and a text of another kind is found by its own words", async () => {
  const { reading, snap, begin } = make();
  const long = `${"word ".repeat(80)}the NEEDLE here\nand a second line ${"tail ".repeat(80)}`;
  const run = await begin([cand(2, { kind: 5 }), cand(1)]);
  reading.found(found(run, 1, say(long)));
  reading.found(found(run, 2, JSON.stringify({ markdown: "the needle answer" })));
  const [answer, text] = snap().results;
  assert.equal(answer?.snippet, "the needle answer");
  assert.ok(text?.snippet.startsWith("…") && text.snippet.endsWith("…"));
  assert.ok((text?.snippet.length ?? 999) < 210);
  assert.ok(!text?.snippet.includes("\n"));
});

// the cache

test("the texts of an opened batch are cached by position, and a second run asks only what the cache lacks", async () => {
  const { host, reading, search, snap, begin } = make();
  const run = await begin([cand(3), cand(2), cand(1)]);
  reading.found(found(run, 2, say("a needle")));
  reading.found(found(run, 1, say("other")));
  reading.found(unread(run, 3));
  reading.found(done(run));
  assert.deepEqual(search.cachedPositions().sort(), [1, 2]);
  const before = host.opens.length;
  const second = await begin([cand(3), cand(2), cand(1)], "other");
  assert.equal(host.opens.length, before + 1);
  assert.deepEqual(host.opens.at(-1)?.positions, [3], "only the one the cache lacks");
  assert.deepEqual(
    snap().results.map((r) => r.position),
    [1],
    "the held ones matched at once",
  );
  assert.equal(snap().opened, 2);
  reading.found(done(second));
  assert.equal(snap().state, "done");
});

test("a message of the cache at the position of another message is not trusted", async () => {
  const { host, reading, begin } = make();
  const run = await begin([cand(1)]);
  reading.found(found(run, 1, say("needle")));
  reading.found(done(run));
  const before = host.opens.length;
  await begin([{ ...cand(1), name: nameOf(900) }]);
  assert.equal(host.opens.length, before + 1, "asked again: the cache held another message there");
  assert.deepEqual(host.opens.at(-1)?.positions, [1]);
});

test("the timer runs only after the search is closed, for ten minutes, and empties the cache", async () => {
  const { reading, clock, search, begin } = make();
  const run = await begin([cand(1)]);
  reading.found(found(run, 1, say("needle")));
  reading.found(done(run));
  await settle();
  assert.deepEqual(clock.durations, [], "no timer while a list is shown");
  search.close();
  assert.equal(clock.sleeping, 1);
  assert.deepEqual(clock.durations, [600_000]);
  assert.deepEqual(search.cachedPositions(), [1]);
  search.close(); // Escape twice
  assert.equal(clock.durations.length, 1, "a second close starts no second timer");
  await begin([cand(1)], "x"); // the owner searches again: the timer is cancelled
  assert.equal(clock.sleeping, 0);
  clock.fire();
  await settle();
  assert.deepEqual(search.cachedPositions(), [1], "a cancelled timer empties nothing");
  search.close();
  assert.equal(clock.sleeping, 1, "a new timer");
  clock.fire();
  assert.deepEqual(search.cachedPositions(), [], "the cache goes after the wait");
});

test("the cache takes the delivered texts while it lives, of the channels a run listed", async () => {
  const { reading, clock, search, snap, begin } = make();
  reading.delivered(delivered(5, { text: say("needle early") }));
  assert.deepEqual(search.cachedPositions(), [], "no cache lives before a search");
  const run = await begin([cand(1)]);
  reading.found(found(run, 1, say("x")));
  reading.found(done(run));
  reading.delivered(
    delivered(8, { text: say("needle live") }),
    delivered(9, { channel: B, text: say("another channel") }),
    delivered(10, { kind: 4, text: JSON.stringify({ markdown: "part" }) }),
    delivered(11, { kind: 3, text: "{}" }),
  );
  assert.deepEqual(
    search.cachedPositions().sort((a, b) => a - b),
    [1, 8, 10],
    "a text of a listed channel, a part included, and not another channel's nor a kind the search does not read",
  );
  search.close();
  reading.delivered(delivered(12, { text: say("while the timer runs") }));
  assert.ok(search.cachedPositions().includes(12), "it lives until the timer ends");
  clock.fire();
  assert.deepEqual(search.cachedPositions(), []);
  reading.delivered(delivered(13, { text: say("after") }));
  assert.deepEqual(search.cachedPositions(), [], "nothing joins a cache that is gone");
  // A text that arrived after the run is found by the next one without asking the link.
  const next = await begin([cand(1)]);
  reading.found(found(next, 1, say("x")));
  reading.found(done(next));
  reading.delivered(delivered(20, { text: say("needle arrived later") }));
  await begin([cand(20), cand(1)]);
  assert.deepEqual(
    snap().results.map((r) => r.position),
    [20],
  );
  assert.equal(snap().state, "done", "both were held: nothing to ask");
});

test("a delivered message that cannot be read adds nothing to the cache", async () => {
  const { reading, search, begin } = make();
  const run = await begin([cand(1)]);
  reading.found(found(run, 1, say("x")));
  reading.delivered(
    { do: "message", position: 5 },
    "not a view",
    null,
    delivered(6, { text: "not json" }),
  );
  assert.deepEqual(search.cachedPositions(), [1]);
});

// the invalidation table

test("a deletion of messages takes them out of the cache and the results, and the run goes on", async () => {
  const { reading, search, snap, seeded } = make();
  await seeded();
  reading.delivered(deletion(A, [[ALICE, nameOf(3)]]));
  assert.deepEqual(
    snap().results.map((r) => r.position),
    [2],
  );
  assert.deepEqual(search.cachedPositions(), [2]);
  assert.equal(snap().state, "running", "the run goes on");
});

test("a deletion that names a message by a device and name removes only that one, though others share its name or its device", async () => {
  const { reading, snap, begin } = make();
  const run = await begin([cand(3), cand(2), cand(1)]);
  for (const p of [1, 2, 3]) reading.found(found(run, p, say("needle")));
  reading.delivered(
    deletion(A, [
      ["0c".repeat(32), nameOf(3)],
      [ALICE, nameOf(7)],
    ]),
  );
  assert.equal(
    snap().results.length,
    3,
    "another device's message of that name, and another name of this device",
  );
});

test("a deletion after a found removes it, in the order the link tells them, through the reading store", async () => {
  const run = NOW;
  const host = new FakeHost();
  host.list = { is: "candidates", list: [cand(1)] };
  const told: ((event: Reading) => void)[] = [];
  const store = startReading(
    {
      onReading: (listener) => {
        told.push(listener);
        return () => {};
      },
      onDevices: () => () => {},
      page: async () => ({ is: "ended" }),
      floor: async () => null,
      drop: async () => undefined,
    },
    { messages: true, pages: false },
  );
  const search = createSearch({ host, reading: store, clock: new ManualClock(), now: () => NOW });
  search.start("needle", EVERYWHERE);
  await until("batch", () => host.opens.length === 1);
  const tell = (event: Reading) => {
    for (const listener of told) listener(event);
  };
  tell({ is: "found", value: found(run, 1, say("needle")) });
  await until("found", () => search.snapshot().results.length === 1);
  tell({ is: "delivered", views: [deletion(A, [[ALICE, nameOf(1)]])] as never });
  await until("deleted", () => search.snapshot().results.length === 0);
  tell({ is: "found", value: done(run) });
  await until("done", () => search.snapshot().state === "done");
  tell({ is: "reset" });
  await until("stopped", () => search.snapshot().state === "stopped");
  assert.deepEqual(search.snapshot().results, []);
  store.stop();
});

test("a deletion of a channel takes its entries out", async () => {
  const { reading, search, snap, begin } = make();
  const run = await begin([cand(2, { channel: B }), cand(1, { channel: A })]);
  reading.found(found(run, 2, say("needle")));
  reading.found(found(run, 1, say("needle")));
  reading.delivered(deletion(A));
  assert.deepEqual(
    snap().results.map((r) => r.position),
    [2],
  );
  assert.deepEqual(search.cachedPositions(), [2]);
});

test("each view that ends the history stops the run and empties the cache and the results", async () => {
  const changed = { do: "incarnation", changed: true, first: false };
  for (const view of [changed, { do: "put-back" }, { do: "fault" }, { do: "refused" }]) {
    const { host, reading, search, snap, seeded } = make();
    const run = await seeded();
    reading.delivered(view);
    const word = view.do;
    assert.equal(snap().state, "stopped", word);
    assert.deepEqual(snap().results, [], word);
    assert.deepEqual(search.cachedPositions(), [], word);
    await until(`${word}: the link's run is dropped`, () => host.stops.includes(run));
    reading.found(found(run, 1, say("needle")));
    assert.deepEqual(snap().results, [], `${word}: a found of the stopped run is ignored`);
  }
});

test("an incarnation that did not change changes nothing", async () => {
  const { reading, snap, seeded } = make();
  await seeded();
  reading.delivered({ do: "incarnation", changed: false, first: false }, { do: "rest" });
  assert.equal(snap().results.length, 2);
  assert.equal(snap().state, "running");
});

test("the link's own stop empties the search and a search again runs", async () => {
  const { reading, search, snap, seeded, begin } = make();
  const run = await seeded();
  reading.found(stopped(run));
  assert.equal(snap().state, "stopped");
  assert.deepEqual(snap().results, []);
  assert.deepEqual(search.cachedPositions(), []);
  assert.equal(snap().query, "needle", "kept, to search again");
  const again = await begin([cand(1)]);
  assert.ok(again > run);
  assert.equal(snap().state, "running");
});

test("a reset while the search is closed empties the cache and stops its timer", async () => {
  const { reading, clock, search, snap, begin } = make();
  const run = await begin([cand(1)]);
  reading.found(found(run, 1, say("needle")));
  search.close();
  assert.equal(clock.sleeping, 1);
  reading.emit({ is: "reset" });
  assert.deepEqual(search.cachedPositions(), []);
  assert.equal(snap().state, "idle");
  assert.equal(clock.sleeping, 0, "the timer was cancelled");
});

test("closing stops the run at the link and empties the list", async () => {
  const { host, search, snap, seeded } = make();
  const run = await seeded();
  search.close();
  await until("stopped at the link", () => host.stops.length === 1);
  assert.deepEqual(host.stops, [run]);
  assert.deepEqual(snap().results, []);
  assert.equal(snap().state, "idle");
  assert.equal(snap().isOpen, false);
  assert.equal(snap().query, "");
});

test("what the reading drops touches nothing: the cache and the results stay whole (4.1)", async () => {
  const { reading, search, snap, seeded } = make();
  await seeded();
  reading.emit({ is: "dropped", value: { channel: new Uint8Array(32), gone: [] } as never });
  assert.equal(snap().results.length, 2);
  assert.deepEqual(search.cachedPositions().sort(), [2, 3]);
  assert.equal(snap().state, "running");
});

test("the store reads the events of the reading in their order: a found, a loaded and a reset", async () => {
  const { reading, snap, begin } = make();
  const run = await begin([cand(2), cand(1)]);
  reading.found(found(run, 2, say("needle")));
  reading.emit({ is: "loaded" });
  assert.deepEqual(
    snap().results.map((r) => r.position),
    [2],
  );
  reading.emit({ is: "reset" });
  assert.equal(snap().state, "stopped");
  assert.deepEqual(snap().results, []);
});

test("a search is told to its readers once a change, and a snapshot stays the same object until then", async () => {
  const { reading, search, snap, begin } = make();
  const told: number[] = [];
  search.subscribe(() => told.push(snap().results.length));
  const run = await begin([cand(2), cand(1)]);
  const before = snap();
  assert.equal(snap(), before, "no change, the same snapshot");
  reading.found(found(run, 2, say("needle")));
  assert.equal(snap(), before, "a batch not yet ended tells nobody");
  reading.found(found(run, 1, say("needle")));
  assert.notEqual(snap(), before);
  assert.equal(told.at(-1), 2);
});

test("the results of a long run are inserted without copying the list for each match, and stay in order", async () => {
  const COUNT = 5_120;
  // A copy of the list for each match is quadratic, which no time limit tells from a slow runner: the test counts. The
  // list is the array the matches are spliced into, and a copy of it is a spread, or a `slice`, `concat` or `toSpliced`
  // of more than the dropdown's five. A reader takes the snapshot at each notification, as the page's
  // `useSyncExternalStore` does, so one copy for each notification is the most there may be. `hits` newest messages match.
  for (const hits of [COUNT, COUNT / 4]) {
    const { host, reading, search, snap, begin } = make();
    let told = 0;
    search.subscribe(() => {
      told++;
      snap();
    });
    let copies = 0;
    let inserted = 0;
    const lists = new Set<unknown[]>();
    const watch = (list: unknown[]) => {
      lists.add(list);
      for (const key of [Symbol.iterator, "slice", "concat", "toSpliced"] as const) {
        const real = Array.prototype[key] as (...args: unknown[]) => unknown;
        const value = function (this: unknown[], ...args: unknown[]) {
          const made = Reflect.apply(real, this, args);
          if (key === Symbol.iterator || (made as unknown[]).length > 5) copies++;
          return made;
        };
        Object.defineProperty(list, key, { value, configurable: true });
      }
    };
    const { splice } = Array.prototype;
    Array.prototype.splice = function (this: unknown[], ...args: unknown[]) {
      const item = args[2];
      if (args[1] === 0 && typeof item === "object" && item !== null && "snippet" in item) {
        inserted++;
        if (!lists.has(this)) watch(this);
      }
      return Reflect.apply(splice, this, args);
    } as typeof splice;
    try {
      await begin(reversed(1, COUNT).map((p) => cand(p)));
      for (let b = 0; b < host.opens.length; b++) {
        const { run, positions } = host.opens[b] ?? { run: 0, positions: [] };
        for (const p of [...positions].sort((x, y) => x - y))
          reading.found(
            found(run, p, say(p > COUNT - hits ? `a needle in message ${p}` : `nothing in ${p}`)),
          );
        reading.found(done(run));
        await settle();
      }
    } finally {
      Array.prototype.splice = splice;
    }
    assert.equal(inserted, hits, "each match is spliced into the list");
    assert.equal(lists.size, 1, "one list through the run, changed in place");
    assert.ok(
      copies > 0 && copies <= told,
      `${copies} copies of the list for ${told} notifications`,
    );
    assert.ok(told < 2 * Math.ceil(COUNT / 256) + 10, `told ${told} times`);
    const { results } = snap();
    assert.equal(results.length, hits);
    assert.ok(
      results.every((r, i) => r.position === COUNT - i),
      "newest first",
    );
    assert.equal(snap().results, results, "one stable list between changes");
  }
});

test("the readers are told when a batch ends, not for each message", async () => {
  const { host, reading, search, begin } = make();
  const candidates = Array.from({ length: 600 }, (_, i) => cand(600 - i));
  const run = await begin(candidates);
  let told = 0;
  search.subscribe(() => told++);
  const first = host.opens.at(-1)?.positions ?? [];
  assert.equal(first.length, 256);
  for (const p of first.slice(0, -1)) reading.found(found(run, p, say("needle")));
  assert.equal(told, 0, "the batch is not over");
  reading.found(found(run, first.at(-1) ?? 0, say("needle")));
  assert.equal(told, 1, "its last position ends it");
  reading.found(done(run));
  assert.ok(told <= 2, "and its `done` adds one more at most");
});

test("a snapshot hands out the same list until the results change, and a run or a close changes them", async () => {
  const { reading, snap, search, begin } = make();
  const run = await begin([cand(3), cand(2), cand(1)]);
  reading.found(found(run, 1, say("needle")));
  reading.found(found(run, 2, say("nothing")));
  reading.found(found(run, 3, say("nothing")));
  const first = snap();
  assert.equal(first.results.length, 1);
  reading.found(done(run));
  assert.notEqual(snap(), first, "the state moved");
  assert.equal(snap().results, first.results, "the same list: the results did not change");
  assert.equal(snap().top, first.top);
  search.start("needle", EVERYWHERE);
  assert.notEqual(snap().results, first.results, "a new run starts a list of its own");
  assert.deepEqual(
    first.results.map((r) => r.position),
    [1],
    "the one handed out is whole",
  );
});

test("closing the search empties the list a snapshot hands out", async () => {
  const { reading, snap, search, begin } = make();
  const run = await begin([cand(1)]);
  reading.found(found(run, 1, say("needle")));
  assert.equal(snap().results.length, 1);
  search.close();
  assert.deepEqual(snap().results, []);
  assert.deepEqual(snap().top, []);
});

test("a snapshot taken earlier keeps its results when later matches come", async () => {
  const { reading, snap, begin } = make();
  const run = await begin([cand(3), cand(2), cand(1)]);
  reading.found(found(run, 1, say("needle")));
  const before = snap();
  reading.found(found(run, 2, say("needle")));
  reading.found(found(run, 3, say("needle")));
  assert.deepEqual(
    before.results.map((r) => r.position),
    [1],
  );
  assert.equal(snap().results.length, 3);
});

test("a delivered batch that changes nothing of the search tells nobody and keeps the snapshot", () => {
  const { reading, search, snap } = make();
  let told = 0;
  search.subscribe(() => told++);
  const before = snap();
  for (let i = 0; i < 100; i++) reading.delivered(delivered(i, { text: say("streamed") }));
  assert.equal(told, 0);
  assert.equal(snap(), before);
});

test("a deletion that takes nothing from the search tells nobody, one that takes a result does", async () => {
  const { reading, search, snap, begin } = make();
  const run = await begin([cand(2), cand(1)]);
  reading.found(found(run, 2, say("needle")));
  let told = 0;
  search.subscribe(() => told++);
  const before = snap();
  reading.delivered(deletion(A, [[ALICE, nameOf(99)]])); // a message the search holds nowhere
  reading.delivered(deletion(B)); // a channel it holds no candidate of
  assert.equal(told, 0);
  assert.equal(snap(), before);
  reading.delivered(deletion(A, [[ALICE, nameOf(2)]]));
  assert.equal(told, 1);
  assert.equal(snap().results.length, 0);
});

test("a search closed before its first text keeps no cache: no text joins one that no timer ends (S2)", async () => {
  const { host, reading, clock, search, begin } = make();
  await begin([cand(1)]);
  search.close(); // before any found: the cache is empty, so no timer starts
  assert.equal(clock.sleeping, 0);
  reading.delivered(delivered(7, { text: say("arrives while closed") }));
  assert.deepEqual(search.cachedPositions(), []);
  assert.equal(host.stops.length, 1);
});

test("a deleted channel leaves the set the cache takes texts from", async () => {
  const { reading, search, begin } = make();
  const run = await begin([cand(2, { channel: B }), cand(1, { channel: A })]);
  reading.found(found(run, 1, say("x")));
  reading.delivered(deletion(A));
  reading.delivered(delivered(9, { channel: A, text: say("of the deleted channel") }));
  reading.delivered(delivered(8, { channel: B, text: say("of one that stays") }));
  assert.deepEqual(search.cachedPositions(), [8]);
});

// the page

test("disposing stops the run at the link, empties the cache, ends the timer and stops listening", async () => {
  const { host, reading, clock, search, snap, begin } = make();
  const run = await begin([cand(2), cand(1)]);
  reading.found(found(run, 2, say("needle")));
  reading.found(found(run, 1, say("nothing")));
  assert.equal(snap().results.length, 1, "a list was handed out before the page went");
  search.dispose();
  await until("stopped at the link", () => host.stops.length === 1);
  assert.deepEqual(host.stops, [run]);
  assert.deepEqual(search.cachedPositions(), []);
  assert.equal(reading.listening, 0, "no event reaches a store that is gone");
  reading.found(found(run, 1, say("needle")));
  assert.equal(snap().results.length, 0, "the store holds no results after the page went");
  assert.equal(clock.sleeping, 0);
});

test("a search started after the page went starts nothing", async () => {
  const { host, search, snap } = make();
  search.dispose();
  search.start("needle", EVERYWHERE);
  await settle();
  assert.equal(host.lists.length, 0);
  assert.equal(snap().isOpen, false);
});

test("disposing a closed search clears the timer it had running", async () => {
  const { reading, clock, search, begin } = make();
  const run = await begin([cand(1)]);
  reading.found(found(run, 1, say("needle")));
  search.close();
  assert.equal(clock.sleeping, 1);
  search.dispose();
  assert.equal(clock.sleeping, 0, "window close and quit end the timer");
  assert.deepEqual(search.cachedPositions(), []);
});

test("a page that is hidden or closed disposes the store, and disposing twice is harmless", async () => {
  const host = new FakeHost();
  const page = new EventTarget();
  const reading = fakeReading();
  const search = createSearch({ host, reading, clock: new ManualClock(), now: () => NOW, page });
  host.list = { is: "candidates", list: [cand(1)] };
  search.start("needle", EVERYWHERE);
  await until("the batch", () => host.opens.length === 1);
  page.dispatchEvent(new Event("pagehide"));
  await until("stopped at the link", () => host.stops.length === 1);
  assert.equal(reading.listening, 0);
  search.dispose();
  await settle();
  assert.equal(host.stops.length, 1, "a second disposal sends no second stop");
});
