/**
 * The search store (design 4.1 to 4.3), ported from the Swift model's tests: the run's batches, the routing of `found` by run, the match, the cache with
 * its timer and the table of what ends it. A stand-in link answers the calls and the test tells the events the reading would; the timer is a clock the
 * test fires. Synthetic content.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Candidate, Reading } from "../../../app/host-interface.ts";
import { highlights } from "../../../app/pages/shared/match.ts";
import { fromHex, type Hex } from "../../../app/pages/shared/reading/ids.ts";
import { startReading } from "../../../app/pages/shared/reading/store.ts";
import { createSearch, type Scope } from "../../../app/pages/shell/search/model.ts";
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

// What the link can tell of a batch (`searchOpen` of `AppLink`; `found`, `answered` and `end` of `Search` in `src/protocol/app-search.ts`): a `found` for each position it heard, then a `done`. A message it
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

test("the channels the link could not read are counted from the list, also when it holds no candidate, and the next run starts from none", async () => {
  const { host, reading, search, snap, begin } = make();
  host.list = { is: "candidates", list: [], unreadable: 1 };
  search.start("needle", EVERYWHERE);
  await until("the run ends", () => snap().state === "done");
  assert.equal(snap().unreadable, 1, "a list with no candidate still counts it");
  assert.equal(snap().progress, 1);
  assert.equal(snap().unsearched, 0, "the messages are counted apart");
  // A run whose list holds candidates counts them and the channels together.
  host.list = { is: "candidates", list: [cand(2), cand(1)], unreadable: 2 };
  search.start("needle", EVERYWHERE);
  assert.equal(snap().unreadable, 0, "a run counts from none while its list is asked");
  await until("the batch", () => host.opens.length === 1);
  const run = host.opens[0]?.run ?? 0;
  reading.found(found(run, 2, say("needle")));
  reading.found(found(run, 1, say("needle")));
  reading.found(done(run));
  assert.equal(snap().state, "done");
  assert.equal(snap().unreadable, 2);
  assert.equal(snap().unsearched, 0);
  // The answer that names none says none.
  await begin([cand(3)]);
  assert.equal(snap().unreadable, 0);
});

test("the count of channels the link could not read goes with the run: closing, or a change of the history, or a list the link refused", async () => {
  const { host, reading, search, snap } = make();
  host.list = { is: "candidates", list: [], unreadable: 1 };
  search.start("needle", EVERYWHERE);
  await until("the run ends", () => snap().state === "done");
  search.close();
  assert.equal(snap().unreadable, 0, "closed");
  search.start("needle", EVERYWHERE);
  await until("the run ends again", () => snap().state === "done");
  assert.equal(snap().unreadable, 1);
  reading.delivered({ do: "refused" });
  assert.equal(snap().state, "stopped");
  assert.equal(snap().unreadable, 0, "the history changed under the run");
  host.list = { is: "refused", why: "bad-input" };
  search.start("needle", EVERYWHERE);
  await until("the run ends once more", () => snap().state === "done");
  assert.equal(snap().unreadable, 0, "a refusal carries no count");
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
      row: "text",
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

test("what is never a row is skipped and the rest is searched, a text the bot took back included (S9)", async () => {
  const { reading, snap, begin } = make();
  const run = await begin([
    cand(4, { row: "line" }),
    cand(3, { row: "work-done" }),
    cand(2, { row: "control-answer" }),
    cand(1),
  ]);
  const scheduled = { at: 0, title: "needle", status: "complete", scheduledAt: 1_700_000_000_000 };
  reading.found(found(run, 4, JSON.stringify(scheduled)));
  reading.found(found(run, 3, JSON.stringify({ duration: "needle 4s" })));
  reading.found(found(run, 2, JSON.stringify({ markdown: "New threads here start with needle" })));
  assert.deepEqual(snap().results, []);
  reading.found(found(run, 1, say("a withdrawn needle")));
  assert.deepEqual(
    snap().results.map((r) => r.position),
    [1],
  );
});

/** A title message of the thread named by `n`, as the session's bot writes it. */
const titleOf = (words: string): string => JSON.stringify({ title: words });
const THREAD = { device: ALICE, name: nameOf(90) };

test("a title is found in every scope, as a row of its thread with the title as its snippet and its own date", async () => {
  const scopes: Scope[] = [
    EVERYWHERE,
    IN_A,
    { is: "thread", channel: A, root: { device: ALICE, name: nameOf(90) } },
  ];
  for (const scope of scopes) {
    const { host, reading, snap, begin } = make();
    reading.seat(A, THREAD, ALICE);
    const run = await begin(
      [cand(7, { row: "title", thread: THREAD }), cand(6, { thread: THREAD })],
      "needle",
      scope,
    );
    assert.deepEqual(host.lists.at(-1)?.scope, scope);
    reading.found(found(run, 7, titleOf("Fix the Needle bug")));
    reading.found(found(run, 6, say("nothing")));
    assert.deepEqual(
      snap().results.map((r) => ({ ...r })),
      [
        {
          position: 7,
          key: ALICE + nameOf(7),
          sender: ALICE,
          name: nameOf(7),
          channel: A,
          thread: ALICE + nameOf(90),
          row: "title",
          time: 1_700_000_007_000,
          snippet: "Fix the Needle bug",
          title: true,
        },
      ],
      scope.is,
    );
  }
});

test("a title that changed is found under its new words and not the old, whichever the batches tell first", async () => {
  for (const order of [
    [8, 5],
    [5, 8],
  ]) {
    const { reading, snap, begin } = make();
    reading.seat(A, THREAD, ALICE);
    const run = await begin(
      [cand(8, { row: "title", thread: THREAD }), cand(5, { row: "title", thread: THREAD })],
      "alpha",
    );
    const words: Record<number, string> = { 5: "alpha plan", 8: "beta plan" };
    for (const p of order) reading.found(found(run, p, titleOf(words[p] ?? "")));
    assert.deepEqual(snap().results, [], `the old words, ${order}`);
    const again = await begin(
      [cand(8, { row: "title", thread: THREAD }), cand(5, { row: "title", thread: THREAD })],
      "beta",
    );
    for (const p of order) reading.found(found(again, p, titleOf(words[p] ?? "")));
    assert.deepEqual(
      snap().results.map((r) => r.position),
      [8],
      `the new words, ${order}`,
    );
  }
});

test("a result of the old title already shown goes when the new title is told, and a second run over the cache agrees", async () => {
  const { reading, search, snap, begin } = make();
  reading.seat(A, THREAD, ALICE);
  const run = await begin(
    [cand(8, { row: "title", thread: THREAD }), cand(5, { row: "title", thread: THREAD })],
    "plan",
  );
  reading.found(found(run, 5, titleOf("alpha plan")));
  assert.deepEqual(
    snap().results.map((r) => r.position),
    [5],
  );
  reading.found(found(run, 8, titleOf("beta plan")));
  assert.deepEqual(
    snap().results.map((r) => r.position),
    [8],
    "one row for the thread, its newest title",
  );
  assert.deepEqual(search.cachedPositions().sort(), [5, 8]);
  search.start("alpha", EVERYWHERE);
  await until("the cached run is done", () => snap().state === "done");
  assert.deepEqual(
    snap().results,
    [],
    "the cache holds both titles; the old one is no longer the title",
  );
});

test("a newer title that is empty or in another thread supersedes nothing", async () => {
  const { reading, snap, begin } = make();
  const other = { device: ALICE, name: nameOf(91) };
  reading.seat(A, THREAD, ALICE);
  reading.seat(A, other, ALICE);
  const run = await begin(
    [
      cand(9, { row: "title", thread: THREAD }),
      cand(8, { row: "title", thread: other }),
      cand(5, { row: "title", thread: THREAD }),
    ],
    "plan",
  );
  reading.found(found(run, 9, titleOf("")));
  reading.found(found(run, 8, titleOf("beta plan")));
  reading.found(found(run, 5, titleOf("alpha plan")));
  assert.deepEqual(
    snap().results.map((r) => r.position),
    [8, 5],
  );
});

test("a title is no row of a thread that has no title: the other messages are unchanged", async () => {
  const { reading, snap, begin } = make();
  const run = await begin([cand(2, { thread: THREAD }), cand(1, { thread: THREAD })]);
  reading.found(found(run, 2, say("needle")));
  reading.found(found(run, 1, say("needle again")));
  assert.deepEqual(
    snap().results.map((r) => ({ position: r.position, title: r.title })),
    [
      { position: 2, title: undefined },
      { position: 1, title: undefined },
    ],
  );
});

test("a deleted title message takes its entry and its result out", async () => {
  const { reading, search, snap, begin } = make();
  reading.seat(A, THREAD, ALICE);
  const run = await begin(
    [cand(7, { row: "title", thread: THREAD }), cand(6, { thread: THREAD })],
    "needle",
  );
  reading.found(found(run, 7, titleOf("needle title")));
  reading.found(found(run, 6, say("needle text")));
  assert.deepEqual(
    snap().results.map((r) => r.position),
    [7, 6],
  );
  reading.delivered(deletion(A, [[ALICE, nameOf(7)]]));
  assert.deepEqual(
    snap().results.map((r) => r.position),
    [6],
  );
  assert.deepEqual(search.cachedPositions(), [6]);
});

test("a title delivered to the screens while the cache lives is found by the next run without asking the link", async () => {
  const { host, reading, search, snap, begin } = make();
  reading.seat(A, THREAD, ALICE);
  const run = await begin([cand(1)], "needle");
  reading.found(found(run, 1, say("a text")));
  reading.found(done(run));
  const thread = THREAD;
  reading.delivered({
    ...(delivered(7, { row: "title", text: titleOf("the needle title") }) as object),
    thread: {
      device: Uint8Array.from(Buffer.from(ALICE, "hex")),
      name: Uint8Array.from(Buffer.from(nameOf(90), "hex")),
    },
  });
  assert.deepEqual(search.cachedPositions().sort(), [1, 7]);
  const before = host.opens.length;
  host.list = { is: "candidates", list: [cand(7, { row: "title", thread }), cand(1)] };
  search.start("needle", EVERYWHERE);
  await until("done from the cache", () => snap().state === "done");
  assert.equal(host.opens.length, before);
  assert.deepEqual(
    snap().results.map((r) => [r.position, r.title]),
    [[7, true]],
  );
});

const MALLORY: Hex = "04".repeat(32);
const BOT: Hex = "03".repeat(32);

test("a title message of a member who is not the thread's bot is no title: it supersedes nothing and is not found", async () => {
  const candidates = [
    { ...cand(8, { row: "title", thread: THREAD }), sender: MALLORY },
    { ...cand(5, { row: "title", thread: THREAD }), sender: BOT },
  ];
  const texts = { 8: titleOf("buy gift cards"), 5: titleOf("alpha plan") };
  for (const [query, want] of [
    ["alpha", [5]],
    ["gift", []],
  ] as const) {
    const { reading, snap, begin } = make();
    reading.seat(A, THREAD, BOT);
    const run = await begin(candidates, query);
    for (const p of [8, 5] as const) reading.found(found(run, p, texts[p]));
    assert.deepEqual(
      snap().results.map((r) => r.position),
      want,
      query,
    );
  }
});

test("a title is found only once the reading holds its thread: before, the bot is unknown and the title message is skipped, and a later run finds it", async () => {
  const { reading, search, snap, begin } = make();
  const run = await begin([cand(7, { row: "title", thread: THREAD })], "needle");
  reading.found(found(run, 7, titleOf("the needle title")));
  reading.found(done(run));
  assert.deepEqual(snap().results, [], "the thread is not read yet");
  reading.seat(A, THREAD, ALICE);
  search.start("needle", EVERYWHERE);
  await until("the cached run is done", () => snap().state === "done");
  assert.deepEqual(
    snap().results.map((r) => [r.position, r.title]),
    [[7, true]],
    "the cached title entry counts once the thread is read",
  );
});

/** Candidates 10 to 309 of plain messages, so that a run takes two batches of 256. */
const filler = (n: number): Candidate[] => Array.from({ length: n }, (_, i) => cand(10 + i));

/** A run over `list`, newest first, whose messages the test tells as `texts` and a plain line otherwise (a root with its `bot` where `roots` names one); `between` runs once the first batch is told. */
async function twoBatches(
  { host, reading, snap, search }: ReturnType<typeof make>,
  list: Candidate[],
  query: string,
  texts: Record<number, string>,
  between?: () => void,
  roots: Record<number, Hex> = {},
) {
  host.list = { is: "candidates", list: [...list].sort((a, b) => b.position - a.position) };
  const before = host.opens.length;
  search.start(query, EVERYWHERE);
  for (let batch = 0; batch < 2; batch++) {
    await until("asked", () => host.opens.length > before + batch);
    const open = host.opens.at(-1);
    for (const p of [...(open?.positions ?? [])].sort((a, b) => a - b))
      reading.found(found(open?.run ?? 0, p, texts[p] ?? say("filler"), roots[p]));
    if (batch === 0) between?.();
    reading.found(done(open?.run ?? 0));
  }
  await until("done", () => snap().state === "done");
  return snap().results.map((r) => r.position);
}

/** The thread of position `n`'s name: a root at position `n` (its key is the thread's), and the threads of the planning tests, one per root. */
const threadAt = (n: number) => ({ device: ALICE, name: nameOf(n) });
/** A prompt body, as a thread's root carries it. */
const PROMPT = JSON.stringify({ text: "go" });
const rootAt = (n: number): Candidate => cand(n, { row: "prompt" });
/** A title candidate of the bot's in the thread of `root`. */
const titleAt = (p: number, root: number, sender: Hex = BOT): Candidate => ({
  ...cand(p, { row: "title", thread: threadAt(root), root }),
  sender,
});
const placed = (host: FakeHost) => host.opens.flatMap((o) => o.positions);
const ascending = (positions: number[] | undefined) => [...(positions ?? [])].sort((a, b) => a - b);

// D1: a title waits for the verdict of its thread, which only a verified source gives

test("D1: a title counts only once its thread's root is found with a bot, wherever the root's found comes in the batch; another sender's title is skipped and supersedes nothing", async () => {
  for (const order of [
    [8, 7, 90],
    [90, 8, 7],
    [8, 90, 7],
  ]) {
    const { reading, snap, begin } = make();
    const run = await begin([titleAt(8, 90, MALLORY), titleAt(7, 90), rootAt(90)], "needle");
    for (const p of order)
      reading.found(
        p === 90
          ? found(run, 90, say("go"), BOT)
          : found(run, p, titleOf(p === 8 ? "fake needle" : "the needle title")),
      );
    reading.found(done(run));
    assert.deepEqual(
      snap().results.map((r) => [r.position, r.title]),
      [[7, true]],
      order.join(),
    );
  }
});

test("D1: a root with no bot, a root the link dropped and a root of another bot give no title", async () => {
  for (const root of ["no bot", "dropped", "other bot"] as const) {
    const { reading, snap, begin } = make();
    const run = await begin([titleAt(7, 90), rootAt(90)], "needle");
    reading.found(found(run, 7, titleOf("the needle title")));
    if (root === "no bot") reading.found(found(run, 90, say("go")));
    if (root === "other bot") reading.found(found(run, 90, say("go"), MALLORY));
    reading.found(done(run));
    assert.deepEqual(snap().results, [], root);
    assert.equal(snap().unsearched, 0, `${root}: skipped, never counted as unsearched`);
    assert.equal(snap().state, "done");
  }
});

test("D1: an unread root (no key, a body that does not open) still tells its bot", async () => {
  for (const why of ["no-key", "unopened"] as const) {
    const { reading, snap, begin } = make();
    const run = await begin([titleAt(7, 90), rootAt(90)], "needle");
    reading.found(found(run, 7, titleOf("the needle title")));
    reading.found(unread(run, 90, why, BOT));
    reading.found(done(run));
    assert.deepEqual(
      snap().results.map((r) => r.position),
      [7],
      why,
    );
  }
});

// D2: the root decided in an earlier batch

test("D2: a root decided in an earlier batch judges the titles of the later ones, and is asked once, in the batch of the first member", async () => {
  const rig = make();
  const got = await twoBatches(
    rig,
    [...filler(300), titleAt(400, 5), titleAt(6, 5), rootAt(5)],
    "plan",
    { 400: titleOf("beta plan"), 6: titleOf("alpha plan") },
    undefined,
    { 5: BOT },
  );
  assert.deepEqual(
    got,
    [400],
    "`beta plan` is the title; `alpha plan` is the old one, judged by the verdict of the first batch",
  );
  assert.ok(rig.host.opens[0]?.positions.includes(5), "the root went forward with its member");
  assert.equal(placed(rig.host).filter((p) => p === 5).length, 1, "asked once");
  assert.equal(rig.host.opens[0]?.positions.length, 256);
});

// D3 (row 16) is in `title-reading.test.ts`, which holds the real reading store.

// D4: the verdicts `refused` and `none`

test("D4: a refused root's batch counts the matching title unsearched with no result, and a title that does not match not at all", async () => {
  const { reading, snap, begin } = make();
  const run = await begin([titleAt(8, 90), titleAt(7, 90), rootAt(90)], "needle");
  reading.found(found(run, 8, titleOf("unrelated words")));
  reading.found(found(run, 7, titleOf("the needle title")));
  reading.found(done(run, 1)); // the relay refused the get, the root unheard
  assert.deepEqual(snap().results, []);
  assert.equal(snap().unsearched, 2, "the root, and the matching title once");
  assert.equal(snap().opened, 3, "the matching title is not handled twice");
  assert.equal(snap().state, "done");
});

test("D4: a dropped root beside a refusal in one batch counts its matching titles unsearched, a genuine root's thread is judged", async () => {
  const { reading, snap, begin } = make();
  const other = (p: number, root: number): Candidate => ({
    ...cand(p, { row: "title", thread: threadAt(root), root }),
    sender: BOT,
  });
  const run = await begin([other(8, 91), other(7, 90), rootAt(91), rootAt(90)], "needle");
  reading.found(found(run, 8, titleOf("the needle one")));
  reading.found(found(run, 7, titleOf("the needle two")));
  reading.found(found(run, 90, say("go"), BOT)); // 91 was dropped by the link, and the done says a position was left unheard
  reading.found(done(run, 1));
  assert.deepEqual(
    snap().results.map((r) => r.position),
    [7],
  );
  assert.equal(snap().unsearched, 2, "the dropped root and its matching title");
});

// D5: planning

/** A search whose cache holds the bot's title at 7 of thread 5 (delivered by the screens, its root not held), and whose next run lists it: it owes the root at 5. */
async function cachedTitle(rig: ReturnType<typeof make>): Promise<void> {
  const first = await rig.begin([cand(1)], "zzz");
  rig.reading.found(found(first, 1, say("a text")));
  rig.reading.found(done(first));
  rig.reading.delivered(
    delivered(7, { row: "title", text: titleOf("the needle title"), thread: threadAt(5) }),
  );
  rig.host.list = { is: "candidates", list: [titleAt(7, 5, ALICE)] };
}

test("D5: a batch holds at most 256 positions with the roots it owes, which are in neither the total nor the progress, and a member whose root would pass the cap waits", async () => {
  const { host, reading, snap, begin } = make();
  // One plain candidate first: it and 127 pairs make 255, so the next member with its root would be 257 and waits for the next batch.
  const list = [
    cand(5000),
    ...Array.from({ length: 200 }, (_, i) => titleAt(2000 + 199 - i, 1000 + 199 - i)),
  ];
  const run = await begin(list, "needle");
  assert.equal(snap().total, 201);
  const first = host.opens[0]?.positions ?? [];
  assert.equal(first.length, 255, "the plain candidate, 127 members and the 127 roots they owe");
  assert.equal(first.filter((p) => p < 2000).length, 127);
  const tell = (positions: number[]) => {
    for (const p of positions)
      reading.found(
        p < 2000
          ? found(run, p, say("go"), BOT)
          : p === 5000
            ? found(run, p, say("go"))
            : found(run, p, titleOf("the needle title")),
      );
  };
  tell(first);
  assert.equal(snap().opened, 128, "the roots do not count");
  assert.equal(snap().progress, 128 / 201);
  reading.found(done(run));
  await until("the next batch", () => host.opens.length === 2);
  const second = host.opens[1]?.positions ?? [];
  assert.equal(second.length, 146, "the 73 members left and their 73 roots");
  tell(second);
  reading.found(done(run));
  assert.equal(snap().results.length, 200);
  assert.equal(snap().opened, 201);
  assert.equal(snap().state, "done");
});

test("D5: a root among the candidates goes forward into the batch of the member that owes it, and a root owed by a cached title is no extra", async () => {
  // Owed by a member: D2. Owed by a cached title: the title came with the screens, the thread is unknown.
  const { host, reading, search, snap, begin } = make();
  const run = await begin([cand(1)], "zzz");
  reading.found(found(run, 1, say("a text")));
  reading.found(done(run));
  reading.delivered(
    delivered(7, { row: "title", text: titleOf("the needle title"), thread: threadAt(5) }),
  );
  assert.ok(search.cachedPositions().includes(7));
  host.list = {
    is: "candidates",
    list: [titleAt(7, 5, ALICE), ...filler(300), rootAt(5)].sort((a, b) => b.position - a.position),
  };
  const before = host.opens.length;
  search.start("needle", EVERYWHERE);
  await until("asked", () => host.opens.length > before);
  const first = host.opens.at(-1)?.positions ?? [];
  assert.ok(first.includes(5), "the root goes in the first batch, which the cached title owes");
  assert.equal(first.length, 256);
  assert.equal(first.filter((p) => p === 5).length, 1);
  assert.equal(placed(host).filter((p) => p === 5).length, 1, "asked once, as a candidate");
  void snap;
});

test("D5: a title candidate with no root is decided at once, from the reading and else as none, and asks nothing", async () => {
  const { host, reading, snap, begin } = make();
  reading.seat(A, threadAt(5), BOT);
  const run = await begin(
    [
      { ...cand(7, { row: "title", thread: threadAt(5) }), sender: BOT },
      { ...cand(6, { row: "title", thread: threadAt(6) }), sender: BOT },
    ],
    "needle",
  );
  reading.found(found(run, 7, titleOf("the needle title")));
  reading.found(found(run, 6, titleOf("another needle title")));
  reading.found(done(run));
  assert.deepEqual(
    snap().results.map((r) => r.position),
    [7],
  );
  assert.equal(host.opens.length, 1);
  assert.deepEqual(ascending(host.opens[0]?.positions), [6, 7]);
  assert.equal(snap().state, "done");
});

test("D5: the owed roots wait in more than one batch when 300 cached titles owe them: the run stays running with progress 1 until the last, every title decided", async () => {
  const { host, reading, search, snap, begin } = make();
  const run = await begin([cand(1)], "zzz");
  reading.found(found(run, 1, say("a text")));
  reading.found(done(run));
  const cached = Array.from({ length: 300 }, (_, i) => 3000 + i);
  for (const p of cached)
    reading.delivered(
      delivered(p, { row: "title", text: titleOf("the needle title"), thread: threadAt(p - 2000) }),
    );
  assert.equal(search.cachedPositions().length, 301);
  // The titles are of the bot's: the cache keeps the sender of the delivered view (Alice's), which the root then names.
  host.list = {
    is: "candidates",
    list: cached.map((p) => cand(p, { thread: threadAt(p - 2000), root: p - 2000 })).reverse(),
  };
  const before = host.opens.length;
  search.start("needle", EVERYWHERE);
  await until("the first batch of roots", () => host.opens.length === before + 1);
  assert.equal(snap().state, "running");
  assert.equal(
    snap().progress,
    1,
    "every candidate was a cache hit: the bar is full while roots are owed",
  );
  const one = host.opens.at(-1);
  assert.equal(one?.positions.length, 256, "roots alone, 256");
  for (const p of one?.positions ?? []) reading.found(found(one?.run ?? 0, p, say("go"), ALICE));
  reading.found(done(one?.run ?? 0));
  await until("the second batch of roots", () => host.opens.length === before + 2);
  assert.equal(snap().state, "running");
  const two = host.opens.at(-1);
  assert.equal(two?.positions.length, 44);
  for (const p of two?.positions ?? []) reading.found(found(two?.run ?? 0, p, say("go"), ALICE));
  reading.found(done(two?.run ?? 0));
  assert.equal(snap().state, "done");
  assert.equal(snap().results.length, 300, "every title decided, the sender being the root's bot");
  assert.equal(snap().total, 300);
});

test("D5: a refused batch's retry groups hold the roots of that batch and no root that was left owed", async () => {
  const { host, reading, search, snap, begin } = make();
  const run = await begin([cand(1)], "zzz");
  reading.found(found(run, 1, say("a text")));
  reading.found(done(run));
  const cached = Array.from({ length: 260 }, (_, i) => 3000 + i);
  for (const p of cached)
    reading.delivered(
      delivered(p, { row: "title", text: titleOf("the needle title"), thread: threadAt(p - 2000) }),
    );
  host.list = {
    is: "candidates",
    list: cached.map((p) => cand(p, { thread: threadAt(p - 2000), root: p - 2000 })).reverse(),
  };
  const before = host.opens.length;
  host.outcomes = [{ is: "refused", why: "bad-input" }];
  search.start("needle", EVERYWHERE);
  await until("the retry", () => host.opens.length === before + 2);
  const [first, retry] = host.opens.slice(-2);
  assert.equal(first?.positions.length, 256);
  assert.deepEqual(
    retry?.positions,
    first?.positions,
    "the group is the batch's own roots, none of the 4 left owed",
  );
  for (const p of retry?.positions ?? [])
    reading.found(found(retry?.run ?? 0, p, say("go"), ALICE));
  reading.found(done(retry?.run ?? 0));
  await until("the rest", () => host.opens.length === before + 3);
  assert.equal(
    host.opens.at(-1)?.positions.length,
    4,
    "the 4 owed roots go in a batch of their own",
  );
  void snap;
});

test("D5: a channel deleted while a batch with extras is out sends them no more, and the batch's refusal does not refuse them again", async () => {
  const { host, reading, snap, begin } = make();
  host.holdOpen = true;
  host.outcomes = [{ is: "refused", why: "bad-input" }];
  const inB = (c: Candidate): Candidate => ({ ...c, channel: B });
  const run = await begin([titleAt(3001, 1001), inB(titleAt(3002, 1002))], "needle");
  assert.deepEqual(ascending(host.opens[0]?.positions), [1001, 1002, 3001, 3002]);
  reading.delivered(deletion(A));
  host.heldOpens.shift()?.();
  await until("the group of B", () => host.opens.length === 2);
  assert.deepEqual(
    ascending(host.opens[1]?.positions),
    [1002, 3002],
    "channel A's extra and candidate are gone with it",
  );
  assert.equal(snap().total, 1);
  host.holdOpen = false;
  host.heldOpens.shift()?.();
  reading.found(found(run, 1002, say("go"), BOT));
  reading.found(found(run, 3002, titleOf("the needle title")));
  reading.found(done(run));
  await settle();
  assert.equal(host.opens.length, 2, "no group is left for channel A's extra");
  assert.ok(!placed(host).slice(4).includes(1001), "no later open carries it");
  assert.equal(snap().state, "done");
  assert.equal(snap().unsearched, 0);
  assert.deepEqual(
    snap().results.map((r) => r.position),
    [3002],
  );
});

test("D5: a channel deleted while a cached title waits for its root takes the owed root and the title with it: nothing is sent again and nothing comes back unsearched", async () => {
  // The root is owed again after a refusal as not ready.
  const owed = make();
  await cachedTitle(owed);
  const before = owed.host.opens.length;
  owed.host.outcomes = [{ is: "refused", why: "not-ready" }];
  owed.search.start("needle", EVERYWHERE);
  await until("waiting for the link", () => owed.snap().state === "waiting");
  owed.reading.delivered(deletion(A));
  owed.reading.emit({ is: "loaded" });
  await settle();
  assert.equal(
    owed.host.opens.length,
    before + 1,
    "the deleted channel's owed root is not sent again",
  );
  assert.equal(owed.snap().state, "done");
  assert.equal(owed.snap().unsearched, 0);
  assert.deepEqual(owed.snap().results, []);
  // The root is out in the batch while the channel goes, and the batch is refused.
  const out = make();
  await cachedTitle(out);
  const run = await out.begin([titleAt(7, 5, ALICE)], "needle");
  assert.deepEqual(out.host.opens.at(-1)?.positions, [5]);
  out.reading.delivered(deletion(A));
  let told = 0;
  out.search.subscribe(() => told++);
  out.reading.found(found(run, 5, say("go"), ALICE));
  assert.equal(told, 0, "the root of the deleted channel is no extra of the run any more");
  out.reading.found(done(run, 1));
  assert.equal(out.snap().state, "done");
  assert.equal(out.snap().unsearched, 0, "its waiting title does not come back as unsearched");
  assert.deepEqual(out.snap().results, []);
});

test("D5: a retry group's root that gets no found leaves its title decided: unsearched when the batch was refused, skipped when the link only dropped it", async () => {
  for (const refused of [true, false]) {
    const rig = make();
    await cachedTitle(rig);
    const before = rig.host.opens.length;
    rig.host.outcomes = [{ is: "refused", why: "bad-input" }];
    rig.search.start("needle", EVERYWHERE);
    await until("the retry group", () => rig.host.opens.length === before + 2);
    assert.deepEqual(rig.host.opens.at(-1)?.positions, [5]);
    const run = rig.host.opens.at(-1)?.run ?? 0;
    rig.reading.found(refused ? done(run, 1) : done(run));
    assert.equal(rig.snap().state, "done", `refused ${refused}`);
    assert.equal(rig.snap().unsearched, refused ? 1 : 0, `refused ${refused}`);
    assert.deepEqual(rig.snap().results, []);
  }
});

test("D5: a batch of roots alone goes when every candidate is cached and the thread is unknown, and a requeued batch carries its extras", async () => {
  const { host, reading, search, snap, begin } = make();
  const first = await begin([cand(1)], "zzz");
  reading.found(found(first, 1, say("a text")));
  reading.found(done(first));
  reading.delivered(
    delivered(7, { row: "title", text: titleOf("the needle title"), thread: threadAt(5) }),
  );
  host.list = { is: "candidates", list: [titleAt(7, 5, ALICE)] };
  const before = host.opens.length;
  host.outcomes = [{ is: "refused", why: "not-ready" }];
  search.start("needle", EVERYWHERE);
  await until("asked", () => host.opens.length === before + 1);
  assert.deepEqual(host.opens.at(-1)?.positions, [5], "roots alone");
  reading.emit({ is: "loaded" });
  await until("asked again", () => host.opens.length === before + 2);
  assert.deepEqual(host.opens.at(-1)?.positions, [5], "the requeued batch carries the root again");
  const run = host.opens.at(-1)?.run ?? 0;
  reading.found(found(run, 5, say("go"), ALICE));
  reading.found(done(run));
  assert.deepEqual(
    snap().results.map((r) => r.position),
    [7],
  );
});

test("D5: a batch is told when its extra's found comes too, and a new run started while extras are out is not held by them: its changed() comes at its own last found", async () => {
  const { host, reading, search, snap, begin } = make();
  const first = await begin([titleAt(7, 5)], "needle"); // batch [5, 7]: the root 5 is an extra out
  assert.deepEqual(ascending(host.opens[0]?.positions), [5, 7]);
  let told = 0;
  search.subscribe(() => told++);
  reading.found(found(first, 7, titleOf("the needle title")));
  assert.equal(told, 0, "the last candidate is found, the extra is not: nobody is told yet");
  reading.found(found(first, 5, say("go"), BOT));
  assert.equal(told, 1, "the batch is told at the extra's found");
  assert.equal(snap().results.length, 1);
  told = 0;
  const second = await begin([cand(2)], "plain");
  assert.deepEqual(host.opens[1]?.positions, [2]);
  told = 0;
  reading.found(found(second, 2, say("a plain line")));
  assert.equal(told, 1, "the run's batch is told at its last found, the old extra holds nothing");
  assert.equal(snap().results.length, 1);
});

test("D5: the extras of a run that ends leave with it, and so do the roots it owes and the titles waiting for them: a run with nothing to open maps no old position, so a found of it names no thread", async () => {
  const { host, reading, search, snap, begin } = make();
  await begin([titleAt(7, 5)], "needle"); // the root 5 is an extra out
  host.list = { is: "candidates", list: [] };
  search.start("empty", EVERYWHERE); // ends at once: no batch of its own to replace what the run before mapped
  await until("done", () => snap().state === "done");
  reading.found(found(snap().run, 5, say("go"), BOT));
  const before = host.opens.length;
  await begin([titleAt(7, 5)], "needle");
  assert.equal(host.opens.length, before + 1);
  assert.deepEqual(
    ascending(host.opens.at(-1)?.positions),
    [5, 7],
    "no bot was learned from the old extra",
  );
  // A cached title waits for its root, which a batch refused as not ready gave back to the run as owed.
  const owing = async () => {
    const rig = make();
    await cachedTitle(rig);
    rig.host.outcomes = [{ is: "refused", why: "not-ready" }];
    rig.search.start("needle", EVERYWHERE);
    await until("waiting for the link", () => rig.snap().state === "waiting");
    assert.deepEqual(rig.host.opens.at(-1)?.positions, [5]);
    return rig;
  };
  const other = await owing();
  const next = await other.begin([cand(2)], "title");
  assert.deepEqual(other.host.opens.at(-1)?.positions, [2], "the old run's owed root is not asked");
  other.reading.found(found(next, 2, say("plain")));
  other.reading.found(done(next));
  assert.equal(other.snap().state, "done");
  assert.deepEqual(other.snap().results, []);
  const again = await owing();
  const third = await again.begin([rootAt(5)], "title");
  assert.deepEqual(again.host.opens.at(-1)?.positions, [5]);
  again.reading.found(found(third, 5, say("go"), ALICE));
  again.reading.found(done(third));
  assert.equal(again.snap().state, "done");
  assert.deepEqual(again.snap().results, [], "the old title waits for nothing: it never appears");
});

// D6: the three sources, and what the cache's life keeps

test("D6: the reading holding a thread's root decides it with no position asked, one that holds the thread without its root does not", async () => {
  const withRoot = make();
  withRoot.reading.seat(A, threadAt(5), BOT);
  const run = await withRoot.begin([titleAt(7, 5)], "needle");
  assert.deepEqual(withRoot.host.opens[0]?.positions, [7]);
  withRoot.reading.found(found(run, 7, titleOf("the needle title")));
  withRoot.reading.found(done(run));
  assert.deepEqual(
    withRoot.snap().results.map((r) => r.position),
    [7],
  );
  const without = make();
  without.reading.seatNoRoot(A, threadAt(5));
  await without.begin([titleAt(7, 5)], "needle");
  assert.deepEqual(
    ascending(without.host.opens[0]?.positions),
    [5, 7],
    "the root is asked beside its member",
  );
  const rootless = make();
  rootless.reading.seat(A, threadAt(5)); // a root that names no bot
  const second = await rootless.begin([titleAt(7, 5)], "needle");
  rootless.reading.found(found(second, 7, titleOf("the needle title")));
  rootless.reading.found(done(second));
  assert.deepEqual(rootless.host.opens[0]?.positions, [7]);
  assert.deepEqual(rootless.snap().results, [], "a root with no bot gives the thread no title");
});

test("D6: a second run in the cache's life asks no root, for a thread decided by a root candidate's found, by an extra's found and by a delivered root", async () => {
  const roots: [string, (rig: ReturnType<typeof make>, run: number) => void, Candidate[]][] = [
    [
      "candidate",
      (rig, run) => {
        rig.reading.found(found(run, 5, say("go"), BOT));
        rig.reading.found(found(run, 7, titleOf("the needle title")));
      },
      [titleAt(7, 5), rootAt(5)],
    ],
    [
      "extra",
      (rig, run) => {
        rig.reading.found(found(run, 5, say("go"), BOT));
        rig.reading.found(found(run, 7, titleOf("the needle title")));
      },
      [titleAt(7, 5)],
    ],
  ];
  for (const [how, tell, list] of roots) {
    const rig = make();
    const run = await rig.begin(list, "needle");
    tell(rig, run);
    rig.reading.found(done(run));
    assert.deepEqual(
      rig.snap().results.map((r) => r.position),
      [7],
      how,
    );
    const before = rig.host.opens.length;
    rig.host.list = { is: "candidates", list };
    rig.search.start("needle", EVERYWHERE);
    await until("done from the cache", () => rig.snap().state === "done");
    assert.equal(rig.host.opens.length, before, `${how}: nothing asked`);
    assert.deepEqual(
      rig.snap().results.map((r) => r.position),
      [7],
      `${how}: the second run`,
    );
  }
  // A delivered root: the title is cached by the first run's found, the root by the screens.
  const rig = make();
  const run = await rig.begin([cand(1)], "zzz");
  rig.reading.found(found(run, 1, say("a text")));
  rig.reading.found(done(run));
  rig.reading.delivered(delivered(5, { row: "prompt", text: PROMPT, to: BOT }));
  rig.reading.delivered(
    delivered(7, { row: "title", text: titleOf("the needle title"), thread: threadAt(5) }),
  );
  const before = rig.host.opens.length;
  rig.host.list = { is: "candidates", list: [titleAt(7, 5, ALICE)] };
  rig.search.start("needle", EVERYWHERE);
  await until("done", () => rig.snap().state === "done");
  assert.equal(rig.host.opens.length, before, "a delivered root decides the cached title");
  assert.deepEqual(rig.snap().results, [], "the bot is not the title's sender, Alice");
});

test("D6: a history change empties what the cache and the bots hold, so the next run asks the root again", async () => {
  const rig = make();
  const run = await rig.begin([titleAt(7, 5), rootAt(5)], "needle");
  rig.reading.found(found(run, 7, titleOf("the needle title")));
  rig.reading.found(found(run, 5, say("go"), BOT));
  rig.reading.found(done(run));
  rig.reading.delivered({ do: "fault" });
  assert.equal(rig.snap().state, "stopped");
  const before = rig.host.opens.length;
  rig.host.list = { is: "candidates", list: [titleAt(7, 5)] };
  rig.search.start("needle", EVERYWHERE);
  await until("asked", () => rig.host.opens.length > before);
  assert.deepEqual(ascending(rig.host.opens.at(-1)?.positions), [5, 7], "the root is asked again");
});

test("D6: a root delivered while its batch is out decides at the done, and a cached title deleted while it waits for its root is not counted when the root's found comes", async () => {
  const rig = make();
  const run = await rig.begin([titleAt(7, 5)], "needle");
  rig.reading.found(found(run, 7, titleOf("the needle title")));
  // The link drops the root, and the screens are delivered it meanwhile.
  rig.reading.delivered(delivered(5, { row: "prompt", text: PROMPT, to: BOT }));
  rig.reading.found(done(run));
  assert.deepEqual(
    rig.snap().results.map((r) => r.position),
    [7],
    "decided at the done by the bots the screens filled",
  );

  const waiting = make();
  const first = await waiting.begin([cand(1)], "zzz");
  waiting.reading.found(found(first, 1, say("a text")));
  waiting.reading.found(done(first));
  waiting.reading.delivered(
    delivered(7, { row: "title", text: titleOf("the needle title"), thread: threadAt(5) }),
  );
  waiting.host.list = { is: "candidates", list: [titleAt(7, 5, ALICE)] };
  const before = waiting.host.opens.length;
  waiting.search.start("needle", EVERYWHERE);
  await until("the root asked", () => waiting.host.opens.length > before);
  const open = waiting.host.opens.at(-1);
  waiting.reading.delivered(deletion(A, [[ALICE, nameOf(7)]]));
  waiting.reading.found(found(open?.run ?? 0, 5, say("go"), ALICE));
  waiting.reading.found(done(open?.run ?? 0));
  assert.deepEqual(
    waiting.snap().results,
    [],
    "the deleted title does not come back with its root",
  );
});

// The ordering of titles across batches and runs, for a thread the reading holds (the review of round 1, kept green)

const fromSender = (sender: Hex, c: Candidate): Candidate => ({ ...c, sender });

test("D6: a thread decided by the reading keeps its verdict when its root's found comes later with no bot", async () => {
  const { reading, snap, begin } = make();
  const run = await begin([titleAt(7, 5), titleAt(6, 5)], "needle"); // the root 5 is an extra
  reading.seat(A, threadAt(5), BOT); // the reading reads the thread while the batch is out
  reading.found(found(run, 6, titleOf("the needle first")));
  reading.found(found(run, 5, say("go"))); // a root with no bot decides nothing against the verdict set
  reading.found(found(run, 7, titleOf("the needle second")));
  reading.found(done(run));
  assert.deepEqual(
    snap().results.map((r) => r.position),
    [7],
    "the bot's verdict stays: the newer title replaces the older",
  );
});

test("D6: a covered root leaves the bots, so the next run asks it again", async () => {
  const rig = make();
  const first = await rig.begin([cand(1)], "zzz");
  rig.reading.found(found(first, 1, say("a text")));
  rig.reading.found(done(first));
  rig.reading.delivered(delivered(5, { row: "prompt", text: PROMPT, to: BOT }));
  rig.reading.delivered(deletion(A, [[ALICE, nameOf(5)]]));
  await rig.begin([titleAt(7, 5)], "needle");
  assert.deepEqual(
    ascending(rig.host.opens.at(-1)?.positions),
    [5, 7],
    "the deleted root names no bot any more",
  );
});

test("a non-bot title newer than the bot's, in another batch, supersedes nothing, in both orders", async () => {
  for (const [hi, lo] of [
    [MALLORY, BOT],
    [BOT, MALLORY],
  ] as const) {
    const rig = make();
    rig.reading.seat(A, THREAD, BOT);
    const list = [
      ...filler(300),
      fromSender(hi, cand(400, { row: "title", thread: THREAD })),
      fromSender(lo, cand(5, { row: "title", thread: THREAD })),
    ];
    const texts = {
      400: titleOf(hi === BOT ? "real alpha" : "fake alpha"),
      5: titleOf(lo === BOT ? "real alpha" : "fake alpha"),
    };
    assert.deepEqual(await twoBatches(rig, list, "alpha", texts), [hi === BOT ? 400 : 5]);
  }
});

test("supersession by position holds across batches, and a thread the reading reads between two batches keeps the verdict of its first", async () => {
  const bot = (p: number) => fromSender(BOT, cand(p, { row: "title", thread: THREAD }));
  const texts = { 400: titleOf("beta plan"), 5: titleOf("alpha plan") };
  const held = make();
  held.reading.seat(A, THREAD, BOT);
  assert.deepEqual(await twoBatches(held, [...filler(300), bot(400), bot(5)], "alpha", texts), []);
  const between = make();
  assert.deepEqual(
    await twoBatches(between, [...filler(300), bot(400), bot(5)], "alpha", texts, () =>
      between.reading.seat(A, THREAD, BOT),
    ),
    [],
    "the first batch found no thread: none for the run, and the old title is not promoted",
  );
});

test("a title cached from a delivered message before the thread is read counts once it is read, and a bot that changes between runs is followed", async () => {
  const { host, reading, search, snap, begin } = make();
  const first = await begin([cand(2)], "zzz");
  reading.found(found(first, 2, say("nothing")));
  reading.found(done(first));
  reading.delivered({
    ...(delivered(7, {
      row: "title",
      text: titleOf("the needle title"),
      thread: THREAD,
    }) as object),
    sender: Uint8Array.from(Buffer.from(BOT, "hex")),
  });
  assert.ok(search.cachedPositions().includes(7));
  const list = [fromSender(BOT, cand(7, { row: "title", thread: THREAD })), cand(2)];
  const run = async () => {
    search.start("needle", EVERYWHERE);
    await until("done", () => snap().state === "done");
    return snap().results.map((r) => [r.position, r.title]);
  };
  host.list = { is: "candidates", list };
  assert.deepEqual(await run(), [], "thread not read: no title");
  reading.seat(A, THREAD, BOT);
  assert.deepEqual(await run(), [[7, true]], "thread read: the cached title counts");
  reading.seat(A, THREAD, "05".repeat(32));
  assert.deepEqual(await run(), [], "the thread's bot changed: the cached entry is judged again");
});

test("the snippet is a short line around the match, made once, and a text of another kind is found by its own words", async () => {
  const { reading, snap, begin } = make();
  const long = `${"word ".repeat(80)}the NEEDLE here\nand a second line ${"tail ".repeat(80)}`;
  const run = await begin([cand(2, { row: "closing" }), cand(1)]);
  reading.found(found(run, 1, say(long)));
  reading.found(found(run, 2, JSON.stringify({ texts: ["the needle answer"] })));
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
    delivered(10, { row: "closing", text: JSON.stringify({ texts: ["a reply"] }) }),
    delivered(11, { row: "started", text: "{}" }),
  );
  assert.deepEqual(
    search.cachedPositions().sort((a, b) => a - b),
    [1, 8, 10],
    "a text of a listed channel, a reply included, and not another channel's nor a row the search does not read",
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
    },
    { messages: true },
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
  const ends = ["put-back", "fault", "refused", "update-needed"].map((word) => ({ do: word }));
  for (const view of [changed, ...ends]) {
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

test("a channel back after a refused deletion ends the run, so that the next one lists it", async () => {
  const { reading, snap, begin } = make();
  await begin([cand(1, { channel: A })]);
  reading.delivered(deletion(A));
  reading.delivered({ do: "channel-back", channel: fromHex(A) });
  assert.equal(snap().state, "stopped");
});
