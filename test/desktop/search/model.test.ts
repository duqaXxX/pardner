/**
 * The search store (local copy design 8): the run's batches, those of the copy and then the older threads', the routing of `found` by run, the
 * results, and what ends a search. A stand-in link answers the calls and the test tells the events the reading would. Synthetic content.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Reading } from "../../../app/host-interface.ts";
import { fromHex } from "../../../app/pages/shared/reading/ids.ts";
import { startReading } from "../../../app/pages/shared/reading/store.ts";
import { createSearch, type Scope } from "../../../app/pages/shell/search/model.ts";
import {
  A,
  ALICE,
  B,
  batch,
  deletion,
  FakeHost,
  fakeReading,
  hit,
  nameOf,
  settle,
  until,
} from "./rig.ts";

const NOW = 1_800_000_000_000;
const EVERYWHERE: Scope = { is: "everywhere" };
const IN_A: Scope = { is: "channel", channel: A };

function make() {
  const host = new FakeHost();
  const reading = fakeReading();
  const search = createSearch({ host, reading, now: () => NOW });
  const snap = () => search.snapshot();
  const positions = () => snap().results.map((r) => r.position);
  /** A run that found messages 3 and 2, and has more of the copy to look in. */
  async function seeded() {
    search.start("needle", EVERYWHERE);
    await settle();
    reading.found(batch(NOW, [hit(3), hit(2)], { left: "copy", total: 4 }));
    await settle();
    return NOW;
  }
  return { host, reading, search, snap, positions, seeded };
}

// batches

test("a run asks the copy's batches one after the other, and stops before the older threads until it is to go on", async () => {
  const { host, reading, search, snap, positions } = make();
  search.start(" needle ", IN_A, { from: [ALICE], since: 7 });
  await settle();
  const ask = { run: NOW, query: "needle", scope: IN_A, from: [ALICE], since: 7 };
  assert.deepEqual(host.opens, [{ ...ask, older: false }]);
  assert.deepEqual([snap().state, snap().progress], ["running", 0]);
  reading.found(batch(NOW, [hit(5)], { left: "copy", searched: 1, total: 4 }));
  await settle();
  assert.equal(host.opens.length, 2);
  assert.deepEqual([snap().state, snap().progress, positions()], ["running", 0.25, [5]]);
  reading.found(batch(NOW, [hit(3)], { left: "older", searched: 2, total: 4 }));
  await settle();
  assert.equal(host.opens.length, 2, "the older threads wait for the full list");
  assert.deepEqual([snap().state, snap().progress], ["done", 0.5]);
  search.goOn();
  search.goOn();
  await settle();
  assert.deepEqual(host.opens.slice(2), [{ ...ask, older: true }]);
  assert.equal(snap().state, "running");
  reading.found(batch(NOW, [hit(1)], { left: "older", searched: 3, total: 4 }));
  await settle();
  assert.equal(host.opens.length, 4);
  reading.found(batch(NOW, [], { searched: 4, total: 4 }));
  await settle();
  assert.equal(host.opens.length, 4);
  assert.deepEqual([snap().state, snap().progress, positions()], ["done", 1, [5, 3, 1]]);
});

test("a run told to go on while it reads the copy goes on to the older threads by itself, and the next run does not", async () => {
  const { host, reading, search } = make();
  search.start("needle", EVERYWHERE);
  search.goOn();
  await settle();
  reading.found(batch(NOW, [], { left: "older" }));
  await settle();
  assert.deepEqual(
    host.opens.map((open) => open.older),
    [false, true],
  );
  search.start("needles", EVERYWHERE);
  await settle();
  reading.found(batch(NOW + 1, [], { left: "older" }));
  await settle();
  assert.equal(host.opens.length, 3);
});

test("a run at its end, and a search that is closed or stopped, have nothing to go on to", async () => {
  const { host, reading, search, snap } = make();
  search.goOn();
  search.start("needle", EVERYWHERE);
  await settle();
  reading.found(batch(NOW));
  search.goOn();
  await settle();
  assert.equal(host.opens.length, 1);
  assert.equal(snap().state, "done");
  reading.emit({ is: "reset" });
  search.goOn();
  await settle();
  assert.equal(host.opens.length, 1);
  assert.equal(snap().state, "stopped");
});

test("a batch told before the call that asked it is answered leaves the next one whole", async () => {
  const { host, reading, search, snap, positions } = make();
  host.holdOpen = true;
  search.start("needle", EVERYWHERE);
  await settle();
  reading.found(batch(NOW, [hit(2)], { left: "copy" }));
  reading.found(batch(NOW, [hit(1)]));
  for (const answer of host.heldOpens) answer();
  await settle();
  assert.equal(host.opens.length, 2);
  assert.deepEqual([snap().state, positions()], ["done", [2, 1]]);
});

test("the results stay newest first whatever order the batches come in, and the dropdown has the newest five", async () => {
  const { reading, search, snap, positions } = make();
  search.start("needle", EVERYWHERE);
  await settle();
  reading.found(batch(NOW, [hit(9), hit(4), hit(7)], { left: "copy" }));
  const before = snap();
  reading.found(batch(NOW, [hit(8), hit(1), hit(12)], { left: "copy" }));
  assert.deepEqual(positions(), [12, 9, 8, 7, 4, 1]);
  assert.deepEqual(
    snap().top.map((r) => r.position),
    [12, 9, 8, 7, 4],
  );
  assert.equal(before.results.length, 3, "a snapshot taken before keeps its own");
  const { results } = snap();
  reading.found(batch(NOW));
  assert.equal(snap().results, results, "a batch that finds nothing leaves the list");
});

test("what could not be searched is told with each batch, and the next run starts from none", async () => {
  const { reading, search, snap } = make();
  search.start("needle", EVERYWHERE);
  await settle();
  reading.found(batch(NOW, [], { unsearched: 2, unreadable: 1, left: "copy" }));
  reading.found(batch(NOW, [], { unsearched: 5, unreadable: 1 }));
  assert.deepEqual([snap().unsearched, snap().unreadable], [5, 1]);
  search.start("needles", EVERYWHERE);
  assert.deepEqual([snap().unsearched, snap().unreadable, snap().progress], [0, 0, 0]);
});

test("a scope with nothing in it, and one the link no longer holds, are searched whole", async () => {
  const { host, reading, search, snap } = make();
  search.start("needle", EVERYWHERE);
  await settle();
  reading.found(batch(NOW, [], { searched: 0, total: 0 }));
  assert.deepEqual([snap().state, snap().progress], ["done", 1]);
  host.outcomes = [{ is: "refused", why: "bad-input" }];
  search.start("needle", IN_A);
  await settle();
  assert.deepEqual([snap().state, snap().progress], ["done", 1]);
});

// runs

test("a new run replaces the old one, which the link ends by itself, and a found of another run is ignored", async () => {
  const { host, reading, search, snap, positions, seeded } = make();
  await seeded();
  search.start("other", EVERYWHERE);
  assert.deepEqual([snap().run, snap().query, positions()], [NOW + 1, "other", []]);
  await settle();
  assert.deepEqual(host.stops, [], "the link keeps the older texts it fetched for the next run");
  const asked = host.opens.length;
  reading.found(batch(NOW, [hit(1)], { left: "copy" }));
  await settle();
  assert.deepEqual([positions(), host.opens.length], [[], asked]);
});

test("an answer that comes after a new run or the close changes nothing", async () => {
  for (const why of ["not-ready", "bad-input", "failed"]) {
    const { host, search, snap } = make();
    host.holdOpen = true;
    host.outcomes = [{ is: "refused", why }];
    search.start("needle", EVERYWHERE);
    search.start("other", EVERYWHERE);
    for (const answer of host.heldOpens) answer();
    await settle();
    assert.deepEqual([snap().state, snap().query], ["running", "other"], why);
    search.close();
    assert.equal(snap().state, "idle");
  }
});

test("closing tells the link, empties the list and ends nothing twice; an empty query closes too", async () => {
  const { host, search, snap, positions, seeded } = make();
  await seeded();
  search.start("  ", EVERYWHERE);
  assert.deepEqual(
    [snap().state, snap().isOpen, snap().query, positions()],
    ["idle", false, "", []],
  );
  search.close();
  assert.deepEqual(host.stops, [NOW]);
  search.start("needle", EVERYWHERE);
  assert.equal(snap().sessions, 2, "a search opened again is another");
  search.start("needles", EVERYWHERE);
  assert.equal(snap().sessions, 2);
});

// the link's answers

test("with no link yet, or one not ready, a run waits for `loaded` and asks again", async () => {
  for (const outcome of [{ is: "ended" } as const, { is: "refused", why: "not-ready" } as const]) {
    const { host, reading, search, snap } = make();
    host.outcomes = [outcome];
    search.start("needle", EVERYWHERE);
    await settle();
    assert.equal(snap().state, "waiting");
    reading.emit({ is: "loaded" });
    await settle();
    assert.equal(host.opens.length, 2);
    assert.equal(snap().state, "running");
    reading.emit({ is: "loaded" });
    await settle();
    assert.equal(host.opens.length, 2, "once");
  }
});

test("a `loaded` told while the call is out and answered not-ready is not lost", async () => {
  const { host, reading, search, snap } = make();
  host.outcomes = [{ is: "refused", why: "not-ready" }];
  host.onOpen = () => reading.emit({ is: "loaded" });
  search.start("needle", EVERYWHERE);
  await settle();
  assert.equal(host.opens.length, 2);
  assert.equal(snap().state, "running");
});

test("a link that ends under a run that had begun stops it, and so does a refusal no word names or a call that fails", async () => {
  const ended = make();
  ended.host.outcomes = [{ is: "asked" }, { is: "ended" }];
  await ended.seeded();
  assert.deepEqual([ended.snap().state, ended.positions()], ["stopped", []]);
  const refused = make();
  refused.host.outcomes = [{ is: "refused", why: "internal" }];
  refused.search.start("needle", EVERYWHERE);
  await settle();
  assert.equal(refused.snap().state, "stopped");
  const failed = make();
  failed.host.failOpen = true;
  failed.search.start("needle", EVERYWHERE);
  await settle();
  assert.equal(failed.snap().state, "stopped");
});

test("of a busy link the batch it has is told", async () => {
  const { host, reading, search, snap } = make();
  host.outcomes = [{ is: "refused", why: "busy" }];
  search.start("needle", EVERYWHERE);
  await settle();
  assert.equal(snap().state, "running");
  reading.found(batch(NOW, [hit(1)]));
  assert.equal(snap().state, "done");
});

// the history under it

test("a deletion takes its messages, or its channel's, out of the results, and the run goes on", async () => {
  const { reading, search, snap, positions } = make();
  search.start("needle", EVERYWHERE);
  await settle();
  const other = hit(5, { channel: B });
  const sameName = hit(6, { sender: B, key: B + nameOf(3) });
  reading.found(batch(NOW, [hit(3), hit(2), other, sameName], { left: "copy" }));
  let told = 0;
  search.subscribe(() => told++);
  reading.delivered(deletion(A, [[ALICE, nameOf(3)]]));
  assert.deepEqual(
    positions(),
    [6, 5, 2],
    "the one the deletion names, by its sender and its name",
  );
  assert.equal(snap().top.length, 3);
  reading.delivered(deletion(A, [[ALICE, nameOf(9)]]));
  assert.equal(told, 1, "a deletion of nothing it holds tells nobody");
  reading.delivered(deletion(A));
  assert.deepEqual(positions(), [5]);
  assert.equal(snap().state, "running");
});

test("what ends the reading, a channel back, a history read again or another link stops the search, which keeps its words", async () => {
  const ends: ((reading: ReturnType<typeof fakeReading>) => void)[] = [
    ...["refused", "put-back", "fault", "update-needed", "channel-back"].map(
      (kind) => (reading: ReturnType<typeof fakeReading>) => reading.delivered({ do: kind }),
    ),
    (reading) => reading.delivered({ do: "incarnation", changed: true }),
    (reading) => reading.emit({ is: "reset" }),
  ];
  for (const end of ends) {
    const { host, reading, search, snap, positions, seeded } = make();
    await seeded();
    end(reading);
    assert.deepEqual([snap().state, snap().query, positions()], ["stopped", "needle", []]);
    assert.deepEqual(host.stops, [NOW]);
    reading.found(batch(NOW, [hit(1)]));
    assert.deepEqual(positions(), []);
    search.start("needle", EVERYWHERE);
    assert.deepEqual([snap().state, snap().run], ["running", NOW + 1]);
  }
});

test("a relay that started again, what the reading lets go of and a message that comes change nothing of a search", async () => {
  const { reading, search, snap, seeded } = make();
  await seeded();
  const before = snap();
  let told = 0;
  search.subscribe(() => told++);
  reading.delivered({ do: "incarnation", changed: false }, { do: "message" }, null);
  reading.emit({ is: "dropped", value: { channel: fromHex(A), gone: [] } } as never);
  assert.equal(snap(), before);
  assert.equal(told, 0);
  reading.emit({ is: "reset" });
  search.close();
  told = 0;
  reading.emit({ is: "reset" });
  assert.equal(told, 0, "nor does any end of the reading once it is closed");
});

test("through the reading store, a deletion after a found takes it out, in the order the link tells them", async () => {
  const host = new FakeHost();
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
  const search = createSearch({ host, reading: store, now: () => NOW });
  search.start("needle", EVERYWHERE);
  await until("batch", () => host.opens.length === 1);
  const tell = (event: Reading) => {
    for (const listener of told) listener(event);
  };
  tell({ is: "found", value: batch(NOW, [hit(1)], { left: "copy" }) });
  await until("found", () => search.snapshot().results.length === 1);
  tell({ is: "delivered", views: [deletion(A, [[ALICE, nameOf(1)]])] as never });
  await until("deleted", () => search.snapshot().results.length === 0);
  tell({ is: "reset" });
  await until("stopped", () => search.snapshot().state === "stopped");
  store.stop();
});

// the page's end

test("a page that is hidden or closed closes the search at the link and hears nothing after, once", async () => {
  const host = new FakeHost();
  const reading = fakeReading();
  const page = new EventTarget();
  const search = createSearch({ host, reading, now: () => NOW, page });
  let told = 0;
  search.start("needle", EVERYWHERE);
  search.subscribe(() => told++);
  page.dispatchEvent(new Event("pagehide"));
  search.dispose();
  assert.deepEqual(host.stops, [NOW]);
  assert.equal(reading.listening, 0);
  assert.deepEqual([search.snapshot().isOpen, told], [false, 0]);
  search.start("needle", EVERYWHERE);
  await settle();
  assert.equal(host.opens.length, 1, "nothing starts after");
});
