/**
 * What a light reading gives a device to go on from (`point`, `restore`), the records it feeds and a thread asked whole
 * (`fetchThread`), on real bytes (local copy design 6, 7 and 9). A test named after one of the model's ends with
 * ` [model copy rule N]`; the model is `actions/scripts/2026-12-31-local-copy-model`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { bytesEqual, concat, toHex } from "../../src/protocol/bytes.ts";
import {
  decodeState,
  decodeThread,
  encodeState,
  encodeThread,
} from "../../src/protocol/copy-format.ts";
import { Covered } from "../../src/protocol/deletion.ts";
import { idKey } from "../../src/protocol/device-log.ts";
import { refKey } from "../../src/protocol/device-reader.ts";
import type { Frame } from "../../src/protocol/frames.ts";
import { head } from "../../src/protocol/items.ts";
import { labelBytes } from "../../src/protocol/labels.ts";
import { decodeHeader, encodeHeader, type MessageHeader } from "../../src/protocol/messages.ts";
import {
  newKept,
  type Out,
  type Point,
  type PointStub,
  Reading,
} from "../../src/protocol/reading.ts";
import { recordKey } from "../../src/protocol/thread-records.ts";
import { fill, numbered } from "../relay/world.ts";
import { lcg } from "../support/lcg.ts";
import { after, before, faultOf, kinds, messagesOf, type Rig, rig } from "./copy-rig.ts";
import { type Item, play } from "./reading-world.ts";

/** The files of a device that holds nothing. */
const NONE = { has: () => false };

for (const restarted of [false, true])
  test(`a reading that goes on from its saved point ends as one that reads from the start${
    restarted ? ", under a new start of the relay too [model copy rule 2]" : " [model copy rule 1]"
  }`, () => {
    const t = rig();
    before(t);
    const first = t.fromStart();
    const saved = t.pointOf(first);
    after(t);
    if (restarted) t.s.wire.incarnation = fill(8, 16);
    const { r } = t.resume(first, saved);
    assert.equal(r.cursor, saved.position);
    assert.equal(r.point(NONE), undefined, "nothing to save before the relay's end");
    const outs = t.read(r);
    assert.deepEqual(outs[1], { do: "read", from: saved.position, light: true });
    assert.deepEqual(outs.at(-1), { do: "rest", first: true });
    const other = t.fromStart();
    assert.deepEqual(t.pointOf(r), t.pointOf(other));
    assert.deepEqual(r.devices, other.devices);
    assert.deepEqual(r.channels(), other.channels());
    assert.deepEqual(r.channel(t.s.channel)?.epochs, other.channel(t.s.channel)?.epochs);
    assert.deepEqual(t.open(r, 10), []);
    assert.deepEqual(t.open(r, 20), []);
    assert.deepEqual(t.open(r, 40), [refKey(t.ref(t.alice, 40))]);
    assert.equal(t.record(r, 20)?.stepped, 26);
  });

test("what a restored reading still wants is asked and read as a reading from the start reads it, by the epoch and the log of its place [model copy rule 1]", () => {
  const t = rig();
  before(t);
  const first = t.fromStart();
  const saved = t.pointOf(first);
  const { r } = t.resume(first, saved);
  t.read(r);
  const answers = (q: Reading) => {
    // Thread 20 is open and held in part, so it is asked whole, and the rest by position.
    const whole = t.fetch(q, 20);
    const thread = t.record(q, 20)?.positions ?? [];
    const alone = saved.toFetch.filter((p) => !thread.includes(p));
    assert.equal(q.ask(1000, alone).ok, true);
    const frames = alone.map((p) => t.got(1000, p));
    return messagesOf([...whole, ...play(q, frames)]).map(({ request: _, ...m }) => m);
  };
  const mine = answers(r);
  const gave = new Set(mine.map((m) => m.position));
  assert.deepEqual(
    saved.toFetch.filter((p) => !gave.has(p)),
    [],
  );
  assert.deepEqual(mine, answers(t.fromStart()));
  assert.deepEqual(t.pointOf(r).toFetch, [], "given, and its key held: wanted no more");
});

test("what is open in a thread of which no header was saved stays open when the thread goes on [model copy rule 1]", () => {
  const t = rig();
  before(t);
  const first = t.fromStart();
  const wanted = t.pointOf(first).toFetch;
  assert.equal(first.ask(1, wanted).ok, true);
  play(
    first,
    wanted.map((p) => t.got(1, p)),
  );
  const saved = t.pointOf(first);
  assert.deepEqual(saved.toFetch, []);
  const { r } = t.resume(first, saved);
  t.read(r);
  t.part("piece", 29, 21, 20);
  t.follow(r);
  assert.deepEqual(t.open(r, 20), t.open(t.fromStart(), 20));
  assert.equal(t.open(r, 20)?.length, 3);
});

test("a saved point holds the records, the newest items, what is still to fetch and no header else [model copy rule 1]", () => {
  const t = rig();
  before(t);
  const point = t.pointOf(t.fromStart());
  assert.equal(point.position, t.s.wire.items.length);
  const named = point.stubs.map((s) =>
    new DataView(s.h.name.buffer, s.h.name.byteOffset).getUint32(0),
  );
  assert.deepEqual(
    named,
    [1, 2, 10, 11, 12, 15, 20, 21, 22, 24, 25],
    "no change of a step, no piece a closing message holds, no control",
  );
  assert.deepEqual(
    point.toFetch,
    point.stubs.map((s) => s.position),
  );
  assert.deepEqual(
    point.records.map((x) => x.positions.length),
    [6, 6, 1],
  );
  assert.deepEqual(
    point.logs.map((x) => x.kind),
    [1, 1, 2, 3],
  );
});

test("an own message the caller waits to read back is still to fetch, whatever its topic; another's is not [model copy rule 6]", () => {
  const t = rig();
  before(t);
  const r = t.fromStart();
  const control = t.s.wire.items.length - 1;
  assert.equal(t.pointOf(r).toFetch.includes(control), false);
  const owed = (name: Uint8Array) =>
    bytesEqual(name, numbered(30)) || bytesEqual(name, numbered(13));
  const point = t.pointOf(r, { owed });
  assert.equal(point.toFetch.includes(control), true);
  assert.equal(point.toFetch.length, t.pointOf(r).toFetch.length + 1, "13 is the bot's");
});

test("at its first message a thread with a record alone, held in part, is asked whole [model copy rule 1]", () => {
  const t = rig();
  before(t);
  const first = t.fromStart();
  const saved = t.pointOf(first);
  t.put(t.bot, "title", 31, { thread: t.ref(t.alice, 30) });
  const { r } = t.resume(first, saved);
  assert.deepEqual(
    t.read(r).at(-1),
    { do: "rest", first: true, fetch: [t.keyOf(20)] },
    "a field makes no thread to keep: the one at work alone is asked",
  );
  t.fetch(r, 20);
  t.put(t.bot, "text", 32, { thread: t.ref(t.alice, 30) });
  assert.deepEqual(t.follow(r).at(-1), { do: "rest", first: false, fetch: [t.keyOf(30)] });
  assert.equal(messagesOf(t.fetch(r, 30)).length, 3);
  assert.deepEqual(play(r, [t.s.wire.head()]), [{ do: "rest", first: false }]);
  const other = t.fromStart();
  t.fetch(other, 20);
  t.fetch(other, 30);
  assert.deepEqual(t.pointOf(r), t.pointOf(other));
});

test("a thread still to be asked whole is saved as such, and one of a deleted channel is asked no more [model copy rule 1]", () => {
  const t = rig();
  before(t);
  const first = t.fromStart();
  t.put(t.bot, "title", 31, { thread: t.ref(t.alice, 30) });
  t.follow(first);
  const saved = t.pointOf(first);
  assert.deepEqual(saved.toFetchWhole, []);
  t.put(t.bot, "text", 32, { thread: t.ref(t.alice, 30) });
  const { r } = t.resume(first, saved);
  t.read(r);
  const owed = t.pointOf(r);
  // 20 is at work, and held in part.
  assert.deepEqual(owed.toFetchWhole, [t.keyOf(20), t.keyOf(30)].toSorted());
  const again = t.resume(r, owed).r;
  assert.deepEqual(t.read(again).at(-1), { do: "rest", first: true, fetch: owed.toFetchWhole });
  t.del(900, []);
  assert.deepEqual(t.follow(again).at(-1), { do: "rest", first: false });
  assert.deepEqual(t.pointOf(again).toFetchWhole, []);
});

test("a deletion asks whole a thread held in part only if it takes something of it, not for what was taken before [model copy rule 1]", () => {
  const t = rig();
  before(t);
  t.del(900, [t.ref(t.bot, 14)]);
  const first = t.fromStart();
  const { r } = t.resume(first, t.pointOf(first));
  // 20 is at work: asked for that, not for a deletion.
  assert.deepEqual(t.read(r).at(-1), { do: "rest", first: true, fetch: [t.keyOf(20)] });
  t.fetch(r, 20);
  t.del(901, [t.ref(t.alice, 1)]);
  assert.deepEqual(t.follow(r).at(-1), { do: "rest", first: false });
});

test("a thread asked whole is read at the log and the epochs of each place, not as they are now [model copy rule 4]", () => {
  const t = rig();
  before(t);
  t.s.epoch();
  t.s.entry(t.s.alice.remove(t.s.log, t.bot));
  const first = t.fromStart();
  const { r } = t.resume(first, t.pointOf(first));
  t.read(r);
  const shown = (q: Reading) =>
    messagesOf(t.fetch(q, 10)).map(({ request: _request, ...message }) => message);
  const count = r.stubsOf(t.s.channel).length;
  const mine = shown(r);
  const positions = r.stubsOf(t.s.channel).map((s) => s.position);
  assert.ok(positions.length > count);
  assert.deepEqual(
    positions,
    positions.toSorted((a, b) => a - b),
  );
  assert.equal(mine.length, 6);
  assert.deepEqual(mine, shown(t.fromStart()));
});

test("a deletion read after the saved point of a thread held in part asks the whole of it, and the reading ends as one from the start [model copy rule 1]", () => {
  const t = rig();
  before(t);
  const first = t.fromStart();
  const saved = t.pointOf(first);
  t.del(900, [t.ref(t.alice, 10)]);
  const { r } = t.resume(first, saved);
  assert.deepEqual(t.read(r).at(-1), {
    do: "rest",
    first: true,
    fetch: [t.keyOf(10), t.keyOf(20)],
  });
  assert.equal(t.record(r, 10)?.stepped, 13, "held in part: the time stays");
  assert.deepEqual(messagesOf(t.fetch(r, 10)), [], "covered");
  t.fetch(r, 20);
  assert.deepEqual(play(r, [t.s.wire.head()]), [{ do: "rest", first: false }]);
  assert.equal(t.record(r, 10)?.stepped, 0);
  const other = t.fromStart();
  t.fetch(other, 20);
  assert.deepEqual(t.pointOf(r), t.pointOf(other));
});

test("a deletion that reaches a turn known by its stub alone asks the thread whole, and then takes what hangs on it [model copy rule 5]", () => {
  const t = rig();
  t.prompt(10);
  const thread = t.ref(t.alice, 10);
  t.put(t.alice, "prompt", 20, { to: t.bot.id, thread });
  const turn = t.put(t.bot, "started", 11, { re: t.ref(t.alice, 20), thread });
  const r = t.fromStart(); // the prompts and the start are stubs
  const taken = [t.part("line", 12, 11, 10), t.part("request", 14, 11, 10)];
  t.follow(r);
  t.del(13, [t.ref(t.alice, 20)]);
  t.follow(r);
  assert.deepEqual(t.pointOf(r).toFetchWhole, [t.keyOf(10)]);
  // As an honest relay, which erased the prompt, its turn and what hangs on it.
  const erased = [turn - 1, turn, ...taken];
  t.fetch(r, 10, (request, p) => (erased.includes(p) ? t.tombOf(request, p) : t.got(request, p)));
  t.follow(r);
  assert.deepEqual(t.open(r, 10), t.open(t.fromStart(erased), 10), "the request is open no more");
  assert.deepEqual(
    taken.map((p) => r.copies(p)),
    [false, false],
  );
});

test("a deletion asks no thread that left for a message it hides and does not drop", () => {
  const t = rig();
  t.prompt(10);
  const thread = t.ref(t.alice, 10);
  t.started(9, 10);
  t.part("closing", 8, 9, 10);
  t.put(t.alice, "prompt", 20, { to: t.bot.id, thread });
  t.put(t.bot, "started", 11, { re: t.ref(t.alice, 20), thread });
  const r = t.fromStart(); // the prompts and the starts are stubs
  t.part("closing", 15, 11, 10);
  t.follow(r);
  assert.equal(
    r.leave(15 + 1, () => true),
    true,
  );
  assert.equal(t.record(r, 10)?.left, true);
  t.del(13, [t.ref(t.alice, 20)]);
  t.follow(r);
  assert.deepEqual(t.pointOf(r).toFetchWhole, []);
});

test("a saved point scrubbed of a deletion keeps of a record's prompts and their starts no more than the reading does", () => {
  const t = rig();
  t.prompt(10);
  t.started(11, 10);
  const thread = t.ref(t.alice, 10);
  t.put(t.alice, "prompt", 20, { to: t.bot.id, thread });
  t.put(t.bot, "started", 21, { re: t.ref(t.alice, 20), thread });
  const r = t.fromStart();
  const saved = t.pointOf(r);
  // A turn's start, and a whole follow-up prompt.
  t.del(900, [t.ref(t.bot, 11)]);
  t.del(901, [t.ref(t.alice, 20)]);
  t.follow(r);
  r.scrubPoint(saved, t.s.channel, []);
  const prompts = [[refKey(thread), []]];
  assert.deepEqual(
    saved.records.map((x) => x.prompts),
    [prompts],
  );
  assert.deepEqual(t.record(r, 10)?.prompts, prompts);
});

test("of a message the deletions take only what a tombstone keeps is saved, and its thread is not open; a deletion held takes nothing [model copy rule 5]", () => {
  const t = rig();
  before(t);
  const r = t.fromStart();
  const whole = t.pointOf(r);
  r.deleted.hold(
    t.s.channel,
    {
      channel: t.s.channel,
      signer: t.alice.id,
      signerPerson: t.s.alice.id,
      name: numbered(900),
      scope: "messages",
      targets: [t.ref(t.alice, 20)],
    },
    () => true,
  );
  assert.deepEqual(t.pointOf(r), whole, "only hidden: the relay may still refuse it");
  r.deleted.release(t.s.channel, numbered(900));
  t.del(900, [t.ref(t.alice, 20)]);
  t.follow(r);
  assert.deepEqual(t.open(r, 20), []);
  const point = t.pointOf(r);
  const covered = t.record(r, 20)?.positions ?? [];
  assert.deepEqual(
    point.tombstones.map((x) => x.position),
    covered,
  );
  assert.equal(
    point.stubs.some((s) => covered.includes(s.position)),
    false,
  );
});

test("a restored reading does not come to rest on a relay that ends before the last head or does not reach it through what was read [model copy rule 3]", () => {
  const cases: [string, (t: Rig, at: number) => void][] = [
    ["honest", () => {}],
    ["shorter", (t) => t.s.wire.items.pop()],
    [
      "another item after the saved point, grown past the head",
      (t, at) => {
        t.s.wire.items[at] = t.item(t.bot, "text", 700);
        t.prompt(701);
      },
    ],
  ];
  for (const [name, lie] of cases) {
    const t = rig();
    before(t);
    const first = t.fromStart();
    const saved = t.pointOf(first);
    after(t);
    t.follow(first);
    const last = first.kept.head?.head.n ?? 0;
    assert.ok(last > saved.position, "the head is ahead of the saved point");
    lie(t, saved.position);
    const { r } = t.resume(first, saved);
    const outs = t.read(r);
    if (name === "honest") {
      assert.equal(r.state, "rest", name);
      continue;
    }
    assert.equal(r.state, "giving-back", name);
    assert.equal(kinds(outs).includes("rest"), false, name);
    assert.deepEqual(faultOf(outs), [], name);
    assert.ok(r.cursor < last, name);
    assert.deepEqual(r.gaveBack(11), [{ do: "put-back" }], name);
  }
});

test("before the first rest of a restored reading a refused entry gives the head back first [model copy rule 3]", () => {
  const t = rig();
  before(t);
  const first = t.fromStart();
  const saved = t.pointOf(first);
  // A message of alice's placed as a member entry.
  const { signed, sig } = t.item(t.alice, "text", 800) as Item & { sig: Uint8Array };
  t.s.wire.put(2, { signed, sig });
  const { r } = t.resume(first, saved);
  assert.deepEqual(faultOf(t.read(r)), []);
  assert.equal(r.state, "giving-back");
  assert.deepEqual(r.gaveBack(0), [{ do: "fault", why: "an item that is not of its kind" }]);
});

test("a point and the messages held come back from the bytes of the copy's files as they were, and the reading goes on from them", () => {
  const t = rig();
  before(t);
  t.del(50, [t.ref(t.alice, 1)]);
  const first = t.fromStart([0]);
  for (const owed of [undefined, () => true]) {
    const saved = t.pointOf(first, owed && { owed });
    const state = decodeState(encodeState({ point: saved, threads: [], newest: [] }));
    assert.deepEqual(state, { ok: true, value: { point: saved, threads: [], newest: [] } });
  }
  const files = t.heldOf(t.giveAll(first));
  const saved = t.pointOf(first);
  assert.ok(saved.logs.length && saved.tombstones.length && saved.records.length && files.length);
  const state = decodeState(encodeState({ point: saved, threads: [], newest: [] }));
  const held = decodeThread(encodeThread(files));
  assert.ok(state.ok && held.ok);
  assert.deepEqual(held.value, files);
  after(t);
  const [from, back] = [
    t.resume(first, saved, files),
    t.resume(first, state.value.point, held.value),
  ];
  assert.deepEqual(back.outs, from.outs);
  assert.deepEqual(t.read(back.r), t.read(from.r));
  assert.deepEqual(t.pointOf(back.r), t.pointOf(from.r));
});

test("a point is taken back before the relay is served, and one whose log does not verify is refused as read [model copy rule 6]", () => {
  const t = rig();
  before(t);
  const first = t.fromStart();
  const point = t.pointOf(first);
  assert.deepEqual(first.restore(point), []);
  assert.deepEqual(t.pointOf(first), point);
  const served = t.reading();
  served.take(t.s.wire.served());
  served.restore(point);
  assert.equal(served.cursor, 0, "a read asked from 0 is on its way");
  const [entry, ...logs] = point.logs;
  assert.ok(entry);
  const forged = { ...entry, sig: Uint8Array.from(entry.sig, (byte) => byte ^ 1) };
  const { r, outs } = t.resume(first, { ...point, logs: [forged, ...logs] });
  assert.deepEqual(faultOf(outs), ["a device entry refused"]);
  assert.equal(r.state, "reading");
  assert.equal(r.cursor, 0);
});

test("there is no point to save for a bot, before the first rest, under a new start before its head, or with a tombstone not judged [model copy rule 6]", () => {
  const t = rig();
  before(t);
  const bot = new Reading(t.s.who);
  play(bot, [t.s.wire.served(), ...t.s.wire.read()]);
  assert.equal(bot.point(NONE), undefined);
  assert.deepEqual(bot.records(t.s.channel), []);
  assert.equal(bot.fetchThread(t.keyOf(10)), undefined);
  const r = t.reading();
  r.take(t.s.wire.served());
  assert.equal(r.point(NONE), undefined);
  play(r, t.s.wire.readLight());
  const point = t.pointOf(r);
  assert.deepEqual(bot.restore(point), [], "a bot reads from the start");
  r.dropped();
  assert.deepEqual(t.pointOf(r), point, "a quit with no connection saves");
  r.take({ type: "served", incarnation: fill(8, 16) });
  assert.equal(r.point(NONE), undefined);
  play(r, [t.s.wire.head()]);
  const name = point.toFetch[0] as number;
  assert.equal(r.ask(1, [name]).ok, true);
  play(r, [t.tombOf(1, name)]);
  assert.equal(r.point(NONE), undefined);
  assert.deepEqual(faultOf(play(r, [t.s.wire.head()])), ["a tombstone no deletion covers"]);
  assert.equal(r.point(NONE), undefined);
});

/** A prompt and its turn of 300 pieces: a thread of more positions than one `get` takes. */
function long(t: Rig, closed = true) {
  t.prompt(10);
  t.started(11, 10);
  for (let n = 100; n < 400; n++) t.part("piece", n, 11, 10);
  if (closed) t.part("closing", 12, 11, 10);
}

test("a thread over 256 is asked in lots and shown once the whole of it is there, whatever joins it between two [model copy rule 4]", () => {
  const t = rig();
  long(t);
  const r = t.fromStart();
  const key = t.keyOf(10);
  const positions = r.fetchThread(key) ?? [];
  assert.equal(positions.length, 303);
  const [one, two] = [positions.slice(0, 256), positions.slice(256)];
  assert.equal(r.ask(1, one, [key]).ok, true);
  assert.equal(r.ask(2, two, [key]).ok, true);
  const first = one.map((p) => t.got(1, p));
  const early = play(r, [...first, { type: "result", request: 1, code: 0 }]);
  assert.deepEqual(early, [], "nothing before the whole");
  const late = t.part("line", 500, 11, 10);
  assert.deepEqual(messagesOf(t.follow(r)), [], "held until the thread is given");
  const second = two.map((p) => t.got(2, p));
  assert.deepEqual(
    messagesOf(play(r, second)).map((o) => [o.position, o.request]),
    [...positions.map((p) => [p, one.includes(p) ? 1 : 2]), [late, undefined]],
  );
  assert.equal(r.state, "rest");
});

test("a thread is asked by its own positions alone, of a record, while the reading takes a get", () => {
  const t = rig();
  before(t);
  const r = t.reading();
  assert.equal(r.fetchThread(t.keyOf(10)), undefined, "not asking yet");
  t.read(r);
  const key = t.keyOf(10);
  const positions = r.fetchThread(key) ?? [];
  const other = r.fetchThread(t.keyOf(20)) ?? [];
  assert.deepEqual(r.fetchThread(t.keyOf(99)), []);
  assert.equal(r.ask(1, other, [key]).ok, false, "another thread's");
  assert.equal(r.ask(1, [], [key]).ok, false);
  assert.equal(r.ask(1, positions.toReversed(), [key]).ok, false);
  assert.equal(r.ask(1, positions, ["no thread"]).ok, false);
  r.dropped();
  assert.equal(r.ask(1, positions, [key]).ok, false);
});

test("one get asks several threads, each given once all of it is there and refused with the get [model copy rule 4]", () => {
  const t = rig();
  before(t);
  const r = t.fromStart();
  const keys = [t.keyOf(10), t.keyOf(20)];
  const ask = (request: number) => {
    const lots = keys.map((key) => r.fetchThread(key) ?? []);
    const all = lots.flat().sort((x, y) => x - y);
    assert.equal(
      r.ask(request, all, [keys[0] as string]).ok,
      false,
      "a position of no thread of it",
    );
    assert.equal(r.ask(request, all, keys).ok, true);
    return { lots, all };
  };
  ask(1);
  assert.deepEqual(play(r, [{ type: "result", request: 1, code: 1 }]), []);
  const { lots, all } = ask(2);
  const given = all.map((p) => messagesOf(play(r, [t.got(2, p)])).map((m) => m.position));
  for (const lot of lots) assert.deepEqual(given[all.indexOf(lot.at(-1) as number)], lot);
  assert.equal(given.flat().length, all.length, "and nothing before its last");
  assert.deepEqual(faultOf(play(r, [{ type: "result", request: 2, code: 0 }])), []);
  // One that is not what was read is not given, whatever came right beside it.
  ask(3);
  const wrong = lots[1]?.[0] as number;
  const outs = play(
    r,
    all.map((p) => (p === wrong ? t.altered(3, p, t.alice) : t.got(3, p))),
  );
  assert.deepEqual(faultOf(outs), ["a thread that is not what was read"]);
  assert.equal(
    messagesOf(outs).some((m) => lots[1]?.includes(m.position)),
    false,
  );
});

test("an item of a thread altered, missing or moved is not what was read, and nothing of the thread is shown [model copy rule 4]", () => {
  const lies: [string, string, (t: Rig, request: number, position: number) => Frame][] = [
    [
      "missing",
      "a get that left a position unanswered",
      (_t, request) => ({ type: "result", request, code: 0 }),
    ],
    [
      "another body",
      "a thread that is not what was read",
      (t, request, p) => t.altered(request, p, t.bot),
    ],
    [
      "no message",
      "a thread that is not what was read",
      (t, request, p) => ({ ...t.got(request, p), kind: 2 }) as Frame,
    ],
    [
      "another item in its place",
      "a got that is not what the position holds",
      (t, request, p) => ({ ...t.got(request, p + 1), position: p }),
    ],
    [
      "the tombstone of another",
      "a thread that is not what was read",
      (t, request, p) => ({ ...t.tombOf(request, p + 1), position: p }),
    ],
  ];
  for (const [name, why, lie] of lies) {
    const t = rig();
    before(t);
    const r = t.fromStart();
    // The closing of the closed thread, whose next position is another thread's prompt.
    const at = t.record(r, 10)?.positions.at(-1) as number;
    const outs = t.fetch(r, 10, (request, p) =>
      p === at ? lie(t, request, p) : t.got(request, p),
    );
    assert.deepEqual(faultOf(outs), [why], name);
    assert.deepEqual(messagesOf(outs), [], name);
  }
  // Held in part, no stub says what stood there: the record's hash does.
  const t = rig();
  before(t);
  const first = t.fromStart();
  const { r } = t.resume(first, t.pointOf(first));
  t.read(r);
  const piece = t.record(r, 10)?.positions.at(-2) as number;
  const moved = t.fetch(r, 10, (request, p) =>
    p === piece ? { ...t.got(request, p - 1), position: p } : t.got(request, p),
  );
  assert.deepEqual(faultOf(moved), ["a thread that is not what was read"]);
  assert.deepEqual(messagesOf(moved), []);
});

test("a thread's fetch that brings tombstones asks for the relay's end, where they are judged [model copy rule 4]", () => {
  for (const covered of [true, false]) {
    const t = rig();
    before(t);
    const r = t.fromStart();
    if (covered) {
      t.del(900, [t.ref(t.alice, 10)]);
      t.follow(r);
    }
    const [root] = t.record(r, 10)?.positions ?? [];
    const outs = t.fetch(r, 10, (request, p) =>
      covered || p === root ? t.tombOf(request, p) : t.got(request, p),
    );
    assert.deepEqual(
      outs.filter((o) => o.do === "read"),
      [{ do: "read", from: r.cursor }],
    );
    assert.equal(r.point(NONE), undefined);
    const end = play(r, [t.s.wire.head()]);
    assert.deepEqual(faultOf(end), covered ? [] : ["a tombstone no deletion covers"]);
  }
});

test("a get of a thread that is refused ends its fetch, and one lost with its connection is asked again", () => {
  const t = rig();
  long(t, false);
  const r = t.fromStart();
  const key = t.keyOf(10);
  const ask = () => {
    const positions = r.fetchThread(key) ?? [];
    return [positions.slice(0, 256), positions.slice(256)] as const;
  };
  const gots = (request: number, lot: readonly number[]) =>
    play(
      r,
      lot.map((p) => t.got(request, p)),
    );
  const [one, two] = ask();
  assert.equal(r.ask(1, one, [key]).ok, true);
  assert.equal(r.ask(2, two, [key]).ok, true);
  assert.deepEqual(play(r, [{ type: "result", request: 1, code: 1 }]), []);
  assert.deepEqual(gots(2, two), []);
  assert.equal(r.ask(3, one, [key]).ok, false, "the fetch is over");
  const [again, rest] = ask();
  assert.equal(r.ask(3, again, [key]).ok, true);
  gots(3, again);
  r.dropped();
  play(r, [t.s.wire.served(), t.s.wire.head()]);
  assert.equal(r.ask(4, rest, [key]).ok, false, "the fetch went with its connection");
  const [first, second] = ask();
  assert.equal(r.ask(4, first, [key]).ok && r.ask(5, second, [key]).ok, true);
  gots(4, first);
  assert.equal(messagesOf(gots(5, second)).length, 302);
  assert.equal(r.state, "rest");
});

for (const restarted of [false, true])
  test(`what was held for a thread whose get went with its connection is given, and what comes after it (a restart too: ${restarted}) [model copy rule 6]`, () => {
    const t = rig();
    before(t);
    const r = t.fromStart();
    const key = t.keyOf(10);
    const text = (n: number) => t.put(t.bot, "text", n, { thread: t.ref(t.alice, 10) });
    assert.equal(r.ask(1, r.fetchThread(key) ?? [], [key]).ok, true);
    const early = text(31);
    assert.deepEqual(messagesOf(t.follow(r)), []);
    r.dropped();
    assert.equal(r.fetchThread(key), undefined, "no fetch starts that no get could end");
    if (restarted) t.s.wire.incarnation = fill(8, 16);
    const back = play(r, [t.s.wire.served(), ...t.s.wire.read(r.cursor)]);
    const late = text(32);
    assert.deepEqual(
      [...messagesOf(back), ...messagesOf(t.follow(r))].map((m) => m.position),
      [early, late],
    );
  });

test("the refusal of an old lot leaves the new fetch of the same thread alone [model copy rule 4]", () => {
  const t = rig();
  long(t);
  const r = t.fromStart();
  const key = t.keyOf(10);
  const positions = r.fetchThread(key) ?? [];
  const lots = [positions.slice(0, 256), positions.slice(256)];
  const askAll = (from: number) => lots.every((lot, i) => r.ask(from + i, lot, [key]).ok);
  assert.equal(askAll(1), true);
  play(r, [{ type: "result", request: 1, code: 1 }]);
  r.fetchThread(key);
  assert.equal(askAll(3), true);
  play(r, [{ type: "result", request: 2, code: 1 }]);
  const outs = lots.flatMap((lot, i) =>
    play(r, [...lot.map((p) => t.got(3 + i, p)), { type: "result", request: 3 + i, code: 0 }]),
  );
  assert.equal(messagesOf(outs).length, positions.length);
});

test("a tombstone of a thread held in part waits to be judged with the whole of it, and faults then if no deletion covers it [model copy rule 4]", () => {
  for (const deleted of [true, false]) {
    const t = rig();
    t.prompt(10);
    const turn = t.started(11, 10);
    t.part("piece", 12, 11, 10);
    const changed = t.change("change", 13, 12, 10);
    t.part("closing", 14, 11, 10);
    const first = t.fromStart();
    const saved = t.pointOf(first);
    const { r } = t.resume(first, saved);
    t.read(r);
    assert.equal(r.ask(900, [changed]).ok, true);
    // What goes with the turn's start is covered through the piece, which the point does not hold. It comes while the `get` is
    // in flight: after it no `get` takes a position of the thread by itself.
    if (deleted) {
      t.del(900, [t.ref(t.bot, 11)]);
      t.follow(r);
    }
    const waits = play(r, [t.tombOf(900, changed), t.s.wire.head()]);
    assert.deepEqual(faultOf(waits), [], "not judged before the rest of its thread is there");
    assert.deepEqual(waits.at(-1), { do: "rest", first: false, fetch: [t.keyOf(10)] });
    assert.equal(r.point(NONE), undefined, "not saved while it waits");
    const erased = deleted ? [turn, turn + 1, changed, changed + 1] : [changed];
    const as = (request: number, p: number) =>
      erased.includes(p) ? t.tombOf(request, p) : t.got(request, p);
    const outs = t.fetch(r, 10, as);
    const end = play(r, [t.s.wire.head()]);
    if (!deleted) {
      assert.deepEqual(faultOf([...outs, ...end]), ["a tombstone no deletion covers"]);
      continue;
    }
    assert.deepEqual(end, [{ do: "rest", first: false }]);
    const other = t.fromStart(erased);
    t.fetch(other, 10, as);
    play(other, [t.s.wire.head()]);
    // A record keeps the times of a message erased since: a device that reads only its tombstone never had it.
    const timeless = ({ records, ...point }: Point) => ({
      ...point,
      records: records.map(({ last: _last, latest: _latest, ...record }) => record),
    });
    assert.deepEqual(timeless(t.pointOf(r)), timeless(t.pointOf(other)));
  }
});

test("the records are up to date when asked for, the changed ones are told once, and a removed bot left nothing open [model copy rule 1]", () => {
  const t = rig();
  before(t);
  const r = t.fromStart();
  const changed = () => r.changedRecords().map((x) => x.thread);
  const threads = [10, 20, 30].map((n) => refKey(t.ref(t.alice, n)));
  assert.deepEqual(changed(), threads);
  assert.deepEqual(changed(), []);
  assert.deepEqual(t.open(r, 10), []);
  assert.deepEqual(
    t.open(r, 20),
    [t.ref(t.alice, 20), t.ref(t.bot, 22), t.ref(t.bot, 25)].map(refKey).toSorted(),
  );
  t.part("piece", 29, 21, 20);
  t.follow(r);
  assert.deepEqual(changed(), [threads[1]]);
  t.s.entry(t.s.alice.remove(t.s.log, t.bot));
  t.follow(r);
  assert.deepEqual(t.open(r, 20), []);
  assert.deepEqual(changed(), [threads[1]]);
});

test("a message placed again under its name after its end holds no thread open, after a restore too", () => {
  const t = rig();
  // A turn with a line, both over, and then the prompt and the line placed a second time.
  const turn = [t.prompt(1), t.started(2, 1), t.part("line", 3, 2, 1)];
  t.change("line-change", 4, 3, 1, true);
  turn.push(t.part("closing", 5, 2, 1));
  const first = t.fromStart();
  // The copy's files keep no change of a line.
  const files = t.heldOf(turn);
  const saved = t.pointOf(first);
  const again = () => {
    t.prompt(1);
    t.part("line", 3, 2, 1);
  };
  again();
  assert.deepEqual(t.open(t.fromStart(), 1), [], "read from the start");
  t.follow(first);
  assert.deepEqual(t.open(first, 1), [], "read as they came");
  const { r } = t.resume(first, saved, files);
  t.read(r);
  assert.deepEqual(t.open(r, 1), [], "after a restore");
});

test("the devices of the log are worked out again only when the log grows, not at each message [model copy rule 1]", () => {
  const t = rig();
  let folded = 0;
  const label = toHex(labelBytes("device-id"));
  const { sha256 } = t.who.platform;
  t.who.platform = {
    ...t.who.platform,
    sha256: (bytes) => {
      if (toHex(bytes).startsWith(label)) folded++;
      return sha256(bytes);
    },
  };
  t.prompt(1);
  t.started(2, 1);
  for (let n = 3; n < 23; n++) t.part("piece", n, 2, 1);
  // Of a thread with no bot, which each of its messages may be the first to give one.
  const alone = (n: number) => t.put(t.alice, "text", n);
  alone(23);
  const r = t.fromStart();
  t.open(r, 1);
  const before = folded;
  for (let n = 24; n < 44; n++) t.part("piece", n, 2, 1);
  for (let n = 44; n < 64; n++) alone(n);
  t.follow(r);
  assert.equal(t.open(r, 1)?.length, 1);
  assert.equal(folded - before, 0);
});

test("the reading records the threads a bot takes part in, a removed one too, and a saved point keeps it [model copy rule 4]", () => {
  const t = rig();
  before(t);
  t.put(t.alice, "text", 50);
  const first = t.fromStart();
  const withBot = (r: Reading) => [10, 30, 50].map((n) => t.record(r, n)?.withBot);
  assert.deepEqual(withBot(first), [true, true, false]);
  const saved = decodeState(encodeState({ point: t.pointOf(first), threads: [], newest: [] }));
  assert.ok(saved.ok);
  const { r } = t.resume(first, saved.value.point);
  assert.deepEqual(withBot(r), [true, true, false]);
  t.put(t.bot, "text", 51, { thread: t.ref(t.alice, 50) });
  t.read(r);
  assert.deepEqual(withBot(r), [true, true, true]);
  t.s.entry(t.s.alice.remove(t.s.log, t.bot));
  assert.deepEqual(withBot(t.fromStart()), [true, true, true]);
});

test("a deleted channel takes its records, its newest items and its messages, and keeps its epoch entries as tombstones [model copy rule 5]", () => {
  const t = rig();
  before(t);
  const first = t.fromStart();
  const kept = t.pointOf(first);
  t.del(900, []);
  t.follow(first);
  assert.deepEqual(first.records(t.s.channel), []);
  const point = t.pointOf(first);
  assert.deepEqual([point.records, point.newest, point.stubs, point.toFetch], [[], [], [], []]);
  assert.deepEqual(
    point.logs.map((x) => x.kind),
    kept.logs.map((x) => x.kind).toSpliced(-1, 1, 6),
    "the epoch entry is gone from them",
  );
  assert.deepEqual(
    point.tombstones.map((x) => x.tombstone.kind),
    [3],
  );
  const { r } = t.resume(first, point);
  assert.deepEqual(faultOf(t.read(r)), []);
  assert.deepEqual(t.pointOf(r), point);
  assert.deepEqual(t.pointOf(t.fromStart()), point);
});

test("at each deletion the headers are asked of that deletion, not of every one read before it [model copy rule 5]", (c) => {
  const t = rig();
  const [threads, deletions] = [40, 20];
  for (let i = 0; i < threads; i++) {
    const n = 1000 + 10 * i;
    t.prompt(n);
    t.started(n + 1, n);
    for (let k = 2; k < 5; k++) t.part("piece", n + k, n + 1, n);
    t.part("closing", n + 5, n + 1, n);
  }
  for (let i = 0; i < deletions; i++) t.del(900 + i, [t.ref(t.alice, 1000 + 10 * i)]);
  const asked = c.mock.method(Covered.prototype, "includes");
  const r = t.fromStart();
  assert.equal(t.pointOf(r).tombstones.length, 6 * deletions);
  // Each header at each deletion and once at the point is twice this; every header of every deletion each time is ten times more.
  const bound = 4 * 6 * threads * deletions;
  assert.ok(asked.mock.callCount() < bound, `${asked.mock.callCount()} asks, ${bound} at most`);
});

test("a message given before the saved point, given again at a new place, is refused after a restore too [model copy rule 6]", () => {
  const t = rig();
  before(t);
  const first = t.fromStart();
  const given = t.giveAll(first);
  const saved = t.pointOf(first);
  const closing = t.record(first, 10)?.positions.at(-1) as number;
  const again = t.s.wire.put(4, t.s.wire.items[closing] as Item);
  assert.deepEqual(messagesOf(t.follow(first)), [], "without a restart");
  const { r } = t.resume(first, saved, t.heldOf(given));
  t.read(r);
  assert.equal(r.ask(900, [again]).ok, true);
  assert.deepEqual(messagesOf(play(r, [t.got(900, again)])), []);
});

test("a whole message of a thread still to be asked whole is held by its header until the thread is given [model copy rule 6]", () => {
  const t = rig();
  before(t);
  const first = t.fromStart();
  t.put(t.bot, "title", 31, { thread: t.ref(t.alice, 30) });
  const text = t.put(t.bot, "text", 32, { thread: t.ref(t.alice, 30) });
  t.follow(first);
  const saved = t.pointOf(first);
  saved.toFetchWhole.push(t.keyOf(30)); // as for a thread whose file is missing
  saved.unfiled.push(t.keyOf(30));
  const { r } = t.resume(first, saved);
  t.read(r);
  const again = t.s.wire.put(4, t.s.wire.items[text] as Item);
  assert.deepEqual(messagesOf(t.follow(r)), []);
  const whole = messagesOf(t.fetch(r, 30)).map((m) => m.position);
  assert.deepEqual([whole.includes(text), whole.includes(again)], [true, false]);
});

test("a message that came while its thread was asked is given when the get is refused", () => {
  const t = rig();
  before(t);
  const r = t.fromStart();
  const key = t.keyOf(10);
  assert.equal(r.ask(1, r.fetchThread(key) ?? [], [key]).ok, true);
  const late = t.put(t.bot, "text", 31, { thread: t.ref(t.alice, 10) });
  assert.deepEqual(messagesOf(t.follow(r)), []);
  const outs = play(r, [{ type: "result", request: 1, code: 1 }]);
  assert.deepEqual(
    messagesOf(outs).map((m) => m.position),
    [late],
  );
});

test("a message held for its thread is listed by no get but that thread's [model copy rule 6]", () => {
  const t = rig();
  before(t);
  const r = t.fromStart();
  const key = t.keyOf(10);
  const positions = r.fetchThread(key) ?? [];
  const held = t.put(t.bot, "text", 31, { thread: t.ref(t.alice, 10) });
  t.follow(r);
  assert.equal(r.heldFor(held), key);
  assert.equal(r.listed([held]), false);
  assert.equal(r.ask(9, [held]).ok, false);
  assert.equal(r.listed(positions, [key]), true);
  assert.equal(r.ask(1, positions, [key]).ok, true);
  play(
    r,
    positions.map((p) => t.got(1, p)),
  );
  assert.equal(r.heldFor(held), undefined);
  assert.equal(r.listed([held]), true);
});

test("a position read before its thread is to be asked whole is held for it too, but not a newest item [model copy rule 6]", () => {
  const t = rig();
  before(t);
  // A newest item, and a reply that names it as its thread: the two have one key.
  const state = t.put(t.bot, "channel", 30);
  t.put(t.bot, "text", 31, { thread: t.ref(t.bot, 30) });
  const first = t.fromStart();
  const saved = t.pointOf(first);
  const key = t.keyOf(10);
  saved.toFetchWhole.push(key, idKey(t.s.channel) + refKey(t.ref(t.bot, 30)));
  const { r } = t.resume(first, saved);
  const positions = t.record(first, 10)?.positions ?? [];
  assert.equal(r.heldFor(positions[0] as number), key);
  assert.equal(r.listed(positions), false);
  assert.equal(r.heldFor(state), undefined);
  assert.equal(r.listed([state]), true);
  // The same while it is asked, whether or not a rest lists it.
  const asked = t.fromStart();
  t.read(asked);
  assert.equal(asked.heldFor(positions[0] as number), undefined);
  asked.fetchThread(key);
  assert.equal(asked.heldFor(positions[0] as number), key);
});

test("a thread saved as to be asked whole with no record holds nothing, and no rest lists it", () => {
  const t = rig();
  before(t);
  const first = t.fromStart();
  const saved = t.pointOf(first);
  const key = t.keyOf(10);
  const positions = t.record(first, 10)?.positions ?? [];
  saved.records = saved.records.filter((x) => x.thread !== refKey(t.ref(t.alice, 10)));
  saved.toFetchWhole.push(key);
  const { r } = t.resume(first, saved);
  const rest = t.read(r).find((o) => o.do === "rest");
  assert.ok(rest?.do === "rest");
  assert.equal(rest.fetch?.includes(key) ?? false, false);
  assert.equal(r.heldFor(positions[0] as number), undefined);
});

test("after a restore what the files hold is seen, so what ends it closes it [model copy rule 1]", () => {
  const t = rig();
  before(t);
  const first = t.fromStart();
  const given = t.giveAll(first);
  const saved = t.pointOf(first);
  after(t);
  const { r } = t.resume(first, saved, t.heldOf(given));
  t.read(r);
  assert.deepEqual(t.open(r, 20), []);
  assert.deepEqual(t.open(r, 40), [refKey(t.ref(t.alice, 40))]);
});

test("the newest items given before the saved point are not to fetch again after a restore [model copy rule 1]", () => {
  const t = rig();
  before(t);
  const first = t.fromStart();
  t.giveAll(first);
  const saved = t.pointOf(first);
  assert.deepEqual(saved.toFetch, []);
  assert.equal(saved.stubs.length, 2, "the two names");
  const { r } = t.resume(first, saved);
  t.read(r);
  // The thread at work is asked whole besides.
  assert.deepEqual(t.pointOf(r), { ...saved, toFetchWhole: [t.keyOf(20)] });
});

test("a message read whole that did not pass is to fetch with its header: a get of it gives nothing, and after a restore its thread is not held in part for it [model copy rule 1]", () => {
  const t = rig();
  before(t);
  const r = t.fromStart();
  const given = t.giveAll(r);
  const name = given[1] as number;
  const closing = t.record(r, 10)?.positions.at(-1) as number;
  const again = t.s.wire.put(4, t.s.wire.items[name] as Item);
  const twice = t.s.wire.put(4, t.s.wire.items[closing] as Item);
  assert.deepEqual(messagesOf(t.follow(r)), []);
  const point = t.pointOf(r);
  assert.deepEqual(point.toFetch, [again, twice]);
  assert.deepEqual(
    point.stubs.map((s) => s.position).filter((p) => p >= again),
    [again, twice],
    "not taken as given by a restore",
  );
  assert.equal(r.pointStub(twice)?.position, twice);
  assert.equal(r.ask(800, point.toFetch).ok, true);
  const frames = point.toFetch.map((p) => t.got(800, p));
  assert.deepEqual(play(r, [...frames, { type: "result", request: 800, code: 0 }]), []);
  const resumed = t.resume(r, point, t.heldOf(given)).r;
  t.read(resumed);
  assert.equal(resumed.ask(801, point.toFetch).ok, true);
  const late = point.toFetch.map((p) => t.got(801, p));
  assert.deepEqual(messagesOf(play(resumed, late)), [], "claimed by what was given before");
});

test("a deletion of an item a record holds open, in a thread held in part, closes it and asks the thread whole [model copy rule 5]", () => {
  const t = rig();
  before(t);
  const first = t.fromStart();
  t.giveAll(first);
  const { r } = t.resume(first, t.pointOf(first));
  t.read(r);
  const request = refKey(t.ref(t.bot, 25));
  assert.equal(t.open(r, 20)?.includes(request), true);
  t.del(900, [t.ref(t.bot, 25)]);
  assert.deepEqual(t.follow(r).at(-1), { do: "rest", first: false, fetch: [t.keyOf(20)] });
  assert.equal(t.open(r, 20)?.includes(request), false);
});

test("a tombstone a get brings asks for the relay's end, where it is judged [model copy rule 4]", () => {
  const t = rig();
  before(t);
  const r = t.fromStart();
  t.del(900, [t.ref(t.alice, 10)]);
  t.follow(r);
  const root = t.record(r, 10)?.positions[0] as number;
  assert.equal(r.ask(1, [root]).ok, true);
  assert.deepEqual(play(r, [t.tombOf(1, root)]), [{ do: "read", from: r.cursor }]);
});

test("with what the files hold said, a message they lack is to fetch though it was given, and one they hold is not [model copy rule 6]", () => {
  const t = rig();
  before(t);
  const r = t.fromStart();
  const wanted = t.pointOf(r).toFetch;
  const given = t.giveAll(r);
  assert.deepEqual(given, wanted);
  assert.deepEqual(t.pointOf(r).toFetch, [], "without `has`, what was given");
  const [first, ...others] = given as [number, ...number[]];
  const has = (p: number) => p !== first;
  assert.deepEqual(t.pointOf(r, { has }).toFetch, [first]);
  assert.deepEqual(t.pointOf(r, { has: () => false }).toFetch, wanted);
  assert.deepEqual(t.pointOf(t.fromStart(), { has: () => true }).toFetch, []);
  // Never in the files, as one a deletion held hid: it stays in memory after a restore, and is no step.
  const saved = t.pointOf(r, { has });
  assert.equal(
    saved.stubs.some((s) => s.position === first),
    true,
  );
  assert.equal(others.length > 0, true);
});

test("the copy keeps of a thread its conversation, the titles of its lines and the pieces no closing message holds, and of the channel the newest [model copy rule 1]", () => {
  const t = rig();
  before(t);
  const r = t.fromStart();
  const named = new Map(
    r.stubsOf(t.s.channel).map((s) => [t.nameOf(s.position), s.position] as const),
  );
  const kept = [...named].filter(([, p]) => r.copies(p)).map(([n]) => n);
  assert.deepEqual(kept, [1, 2, 10, 11, 12, 15, 20, 21, 22, 24, 25]);
  for (const [n, p] of named) {
    const stub = r.pointStub(p);
    assert.deepEqual(stub, t.heldOf([p])[0], String(n));
  }
  assert.equal(r.copies(0), false, "a log entry");
  assert.equal(r.pointStub(0), undefined, "a log entry");
  assert.equal(r.pointStub(t.s.wire.items.length), undefined, "past the end");
  const thread = t.record(r, 10);
  assert.ok(thread);
  thread.left = true;
  const prompt = named.get(10) as number;
  assert.equal(r.copies(prompt), false, "a thread that left the copy");
  assert.equal(r.pointStub(prompt)?.position, prompt, "still held");
  thread.left = false;
  t.del(900, [t.ref(t.alice, 10)]);
  t.follow(r);
  assert.equal(r.copies(prompt), false, "erased");
  assert.equal(r.pointStub(prompt), undefined, "of it only a tombstone is kept");
});

test("a thread that left the copy is wanted nothing of, and opening it leaves it out [model copy rule 4]", () => {
  const t = rig();
  before(t);
  const first = t.fromStart();
  const record = t.record(first, 10);
  assert.ok(record);
  record.left = true;
  const saved = t.pointOf(first);
  const gone = new Set(record.positions);
  assert.equal(
    saved.toFetch.some((p) => gone.has(p)),
    false,
  );
  assert.equal(
    saved.stubs.some((s) => gone.has(s.position)),
    false,
  );
  const owed = (name: Uint8Array) => bytesEqual(name, numbered(10));
  assert.equal(t.pointOf(first, { owed }).toFetch.includes(record.positions[0] as number), true);
  const { r } = t.resume(first, saved);
  assert.equal(t.record(r, 10)?.left, true);
  t.read(r);
  assert.equal(messagesOf(t.fetch(r, 10)).length, 6);
  assert.equal(t.record(r, 10)?.left, true, "shown, and not kept");
});

for (const restarted of [false, true])
  test(`a thread that left the copy and gets a new item comes back whole, the item held until then (through a restart too: ${restarted}) [model copy rule 6]`, () => {
    const t = rig();
    before(t);
    const first = t.fromStart();
    const record = t.record(first, 10);
    assert.ok(record);
    record.left = true;
    const saved = t.pointOf(first);
    const text = () => t.put(t.bot, "text", 31, { thread: t.ref(t.alice, 10) });
    const early = restarted ? text() : undefined;
    if (restarted) t.s.wire.incarnation = fill(8, 16);
    const { r } = t.resume(first, saved);
    const rest = t.read(r).at(-1);
    const live = early ?? text();
    const followed = t.follow(r);
    assert.deepEqual(messagesOf(followed), [], "held until the thread is given");
    const last = restarted ? rest : followed.at(-1);
    assert.equal(last?.do === "rest" && last.fetch?.includes(t.keyOf(10)), true);
    assert.equal(t.record(r, 10)?.left, false);
    assert.equal(t.pointOf(r).toFetchWhole.includes(t.keyOf(10)), true);
    const outs = t.fetch(r, 10);
    assert.deepEqual(faultOf(outs), []);
    assert.deepEqual(
      messagesOf(outs).map((m) => m.position),
      [...record.positions, live],
    );
  });

test("a thread whose file is missing comes whole and is not taken for one with a message served as a step [model copy rule 6]", () => {
  const t = rig();
  before(t);
  const first = t.fromStart();
  t.giveAll(first);
  const saved = t.pointOf(first);
  saved.toFetchWhole.push(t.keyOf(10));
  saved.unfiled.push(t.keyOf(10));
  const { r } = t.resume(first, saved);
  t.read(r);
  const outs = t.fetch(r, 10);
  assert.deepEqual(faultOf(outs), []);
  assert.equal(messagesOf(outs).length, 6);
});

/** The relay's light read, the header of the message `n` changed by `over`: its word, which no signature checks. */
const relabelled = (t: Rig, n: number, over: Partial<MessageHeader>): Frame[] =>
  t.s.wire.readLight().map((f) => {
    if (f.type !== "stub" || t.nameOf(f.position) !== n) return f;
    const h = decodeHeader(f.header);
    assert.ok(h.ok);
    return { ...f, header: encodeHeader({ ...h.value, ...over }) };
  });

/** A reading under the lie `frames`, its wanted messages given and held by the files, and another gone on from it. */
function liedTo(t: Rig, frames: Frame[], whole: number[] = []) {
  const first = t.reading();
  play(first, [t.s.wire.served(), ...frames]);
  const wanted = t.pointOf(first).toFetch;
  if (wanted.length) assert.equal(first.ask(700, wanted).ok, true);
  play(
    first,
    wanted.map((p) => t.got(700, p)),
  );
  const saved = t.pointOf(first);
  saved.toFetchWhole = [...new Set([...saved.toFetchWhole, ...whole.map(t.keyOf)])];
  return t.resume(first, saved, t.heldOf(wanted)).r;
}

test("a message the relay served as a step is refused when its thread, held by the copy, is asked [model copy rule 4]", () => {
  const cases: [string, (t: Rig) => void, number, number][] = [
    ["a closing message as the change of a step", (t) => before(t), 15, 10],
    [
      "a prompt as a control, its thread then with a record alone",
      (t) => {
        t.prompt(10);
        t.put(t.bot, "title", 31, { thread: t.ref(t.alice, 10) });
      },
      10,
      10,
    ],
  ];
  for (const [name, world, lied, root] of cases) {
    const t = rig();
    world(t);
    const as = lied === root ? head("control") : head("line-change");
    const r = liedTo(t, relabelled(t, lied, as));
    t.read(r);
    const outs = t.fetch(r, root);
    assert.deepEqual(faultOf(outs), ["a message the relay served as a step"], name);
    assert.deepEqual(messagesOf(outs), [], name);
  }
});

test("a thread still to be asked whole that the copy holds files of refuses it too [model copy rule 4]", () => {
  const t = rig();
  before(t);
  const r = liedTo(t, relabelled(t, 15, head("line-change")), [10]);
  t.read(r);
  assert.deepEqual(faultOf(t.fetch(r, 10)), ["a message the relay served as a step"]);
});

test("a message at the place of a tombstone, which no deletion read signed takes, is refused as no step [model copy rule 4]", () => {
  const t = rig();
  t.prompt(10);
  const turn = t.started(11, 10);
  const piece = t.part("piece", 12, 11, 10);
  const changed = t.change("change", 13, 12, 10);
  t.part("closing", 14, 11, 10);
  t.del(900, [t.ref(t.bot, 11)]);
  // Read after the erasing: the piece, a tombstone, alone ties the change of it to what is deleted.
  const first = t.fromStart([turn, piece, changed]);
  const { r } = t.resume(first, t.pointOf(first));
  t.read(r);
  const outs = t.fetch(r, 10, (request, p) =>
    p === turn || p === piece ? t.tombOf(request, p) : t.got(request, p),
  );
  assert.deepEqual(faultOf(outs), []);
});

test("a step of a thread the copy holds, a field of a thread with a record alone and a message a deletion covers are refused by no fetch [model copy rule 4]", () => {
  const t = rig();
  before(t);
  t.put(t.bot, "title", 31, { thread: t.ref(t.alice, 30) });
  const r = liedTo(t, t.s.wire.readLight());
  t.read(r);
  for (const root of [10, 30]) assert.deepEqual(faultOf(t.fetch(r, root)), [], String(root));

  const lie = rig();
  before(lie);
  const covered = liedTo(lie, relabelled(lie, 15, head("line-change")));
  lie.del(900, [lie.ref(lie.bot, 15)]);
  lie.read(covered);
  assert.deepEqual(faultOf(lie.fetch(covered, 10)), []);
});

test("a copy is taken back by a reading of a relay put back, and by one at fault, which stay so [model copy rule 7]", () => {
  const t = rig();
  before(t);
  const first = t.fromStart();
  const saved = t.pointOf(first);
  const states = [
    ["put-back", newKept({ head: first.kept.head, putBack: true }), false],
    ["fault", newKept({ head: first.kept.head }), true],
  ] as const;
  for (const [state, kept, fault] of states) {
    const r = t.reading(kept, { fault });
    r.restore(saved);
    assert.equal(r.state, state);
    assert.equal(r.cursor, saved.position);
    assert.deepEqual(r.devices, first.devices);
    assert.deepEqual(r.channels(), first.channels());
    assert.deepEqual(r.records(t.s.channel), first.records(t.s.channel));
    assert.deepEqual(r.take(t.s.wire.served()), []);
    assert.equal(r.point(NONE), undefined, "nothing of it is saved");
  }
});

test("a copy's log entry that is refused or not known takes nothing of the copy: the reading starts from 0 [model copy rule 6]", () => {
  const t = rig();
  before(t);
  const first = t.fromStart();
  const saved = t.pointOf(first);
  const last = saved.logs.at(-1);
  assert.ok(last);
  const cases = [
    // The device's own genesis again, and an entry of a kind of entry this version does not know.
    ["fault", { ...(saved.logs[0] as typeof last), position: last.position + 1 }],
    [
      "update-needed",
      {
        ...(saved.logs[0] as typeof last),
        position: last.position + 1,
        signed: concat([labelBytes("device-entry"), fill(9, 4)]),
      },
    ],
  ] as const;
  for (const [said, entry] of cases) {
    const { r, outs } = t.resume(first, { ...saved, logs: [...saved.logs, entry] });
    assert.deepEqual(kinds(outs), [said]);
    assert.equal(r.state, "reading", said);
    assert.deepEqual([r.cursor, r.devices, r.channels()], [0, [], []], said);
    assert.deepEqual(r.records(t.s.channel), [], said);
    assert.deepEqual(faultOf(t.read(r)), [], "and reads the log from its first entry");
    assert.equal(r.state, "rest");
  }
});

test("an open thread the copy holds in part is asked whole at the first rest, unless what came since closed it [model copy rule 1]", () => {
  const t = rig();
  before(t);
  const first = t.fromStart();
  const given = t.giveAll(first);
  const saved = t.pointOf(first);
  const { r } = t.resume(first, saved, t.heldOf(given));
  assert.deepEqual(t.read(r).at(-1), { do: "rest", first: true, fetch: [t.keyOf(20)] });
  assert.deepEqual(messagesOf(t.fetch(r, 20)).length, t.record(r, 20)?.positions.length);
  assert.deepEqual(play(r, [t.s.wire.head()]), [{ do: "rest", first: false }]);
  after(t);
  const closed = t.resume(first, saved, t.heldOf(given)).r;
  assert.deepEqual(t.read(closed).at(-1), { do: "rest", first: true });
});

test("an app is told of no refusal by a give-back with no answer, and is told by one the relay refused [model copy rule 7]", () => {
  const t = rig();
  before(t);
  const r = t.fromStart();
  for (const answer of [undefined, undefined]) {
    r.dropped();
    assert.deepEqual(kinds(r.take({ type: "refused", reason: 2 })), ["give-back"], "owed");
    assert.deepEqual(r.gaveBack(answer), []);
    assert.equal(r.state, "refused");
    assert.equal(r.sendable, false);
  }
  r.take({ type: "refused", reason: 1 });
  assert.deepEqual(r.gaveBack(undefined, 2), [{ do: "refused", reason: 1 }], "an answer");
});

/**
 * The files of a device as `point` and `restore` have it keep them: of the messages given, those `copies` says the copy
 * keeps. `launch` saves `r` and goes on from what was saved.
 */
function device(t: Rig) {
  const files = new Set<number>();
  const give = (outs: Out[]) => {
    for (const m of messagesOf(outs)) files.add(m.position);
    return outs;
  };
  const save = (r: Reading) => {
    for (const p of [...files]) if (!r.copies(p)) files.delete(p);
    const point = t.pointOf(r, { has: (p) => files.has(p) });
    return { point, held: [...files].map((p) => r.pointStub(p) as PointStub) };
  };
  const launch = (r: Reading, saved = save(r)) => {
    const again = t.resume(r, saved.point, saved.held).r;
    const outs = give(t.read(again));
    return { r: again, rest: outs.at(-1) };
  };
  return { files, give, save, launch };
}

/** A reading from the start whose device holds all it keeps of `before`. */
function filled(t: Rig) {
  const d = device(t);
  const first = t.fromStart();
  for (const p of t.giveAll(first)) d.files.add(p);
  return { d, first };
}

const unfiled: [string, number, (t: Rig) => { d: ReturnType<typeof device>; r: Reading }][] = [
  [
    "that left the copy and gets a reply",
    10,
    (t) => {
      const { d, first } = filled(t);
      (t.record(first, 10) as { left: boolean }).left = true;
      const saved = d.save(first);
      t.put(t.bot, "text", 31, { thread: t.ref(t.alice, 10) });
      return { d, r: d.launch(first, saved).r };
    },
  ],
  [
    "with a record alone that gets its first message",
    30,
    (t) => {
      t.put(t.bot, "title", 31, { thread: t.ref(t.alice, 30) });
      const { d, first } = filled(t);
      const { r } = d.launch(first);
      t.put(t.bot, "text", 32, { thread: t.ref(t.alice, 30) });
      assert.equal(messagesOf(d.give(t.follow(r))).length, 1, "given before the thread is");
      return { d, r };
    },
  ],
  [
    "whose file is missing and that gets a reply",
    10,
    (t) => {
      const { d, first } = filled(t);
      const saved = d.save(first);
      const lost = new Set(t.record(first, 10)?.positions);
      saved.held = saved.held.filter((x) => !lost.has(x.position));
      for (const p of lost) d.files.delete(p);
      saved.point.toFetchWhole.push(t.keyOf(10));
      saved.point.unfiled.push(t.keyOf(10));
      t.put(t.bot, "text", 31, { thread: t.ref(t.alice, 10) });
      return { d, r: d.launch(first, saved).r };
    },
  ],
];
for (const [what, root, make] of unfiled)
  test(`a thread ${what}, saved before it came whole, is still one no file holds at the next launch [model copy rule 6]`, () => {
    const t = rig();
    before(t);
    const { d, r } = make(t);
    const positions = t.record(r, root)?.positions ?? [];
    const saved = d.save(r);
    assert.deepEqual(saved.point.unfiled, [t.keyOf(root)]);
    assert.equal(saved.point.toFetchWhole.includes(t.keyOf(root)), true);
    const of = (list: { position: number }[]) => list.filter((x) => positions.includes(x.position));
    assert.deepEqual(
      [saved.point.toFetch.filter((p) => positions.includes(p)), of(saved.point.stubs)],
      [[], []],
      "the thread brings its own",
    );
    assert.deepEqual([positions.filter((p) => r.copies(p)), of(saved.held)], [[], []], "no file");
    const again = d.launch(r, saved);
    assert.equal(again.rest?.do === "rest" && again.rest.fetch?.includes(t.keyOf(root)), true);
    const outs = d.give(t.fetch(again.r, root));
    assert.deepEqual(faultOf(outs), []);
    assert.deepEqual(
      messagesOf(outs).map((m) => m.position),
      positions,
    );
    assert.deepEqual(d.save(again.r).point.unfiled, [], "given, its file holds it");
  });

test("a message replayed in a thread that left the copy is asked by no get but the thread's, which is judged first, after a launch too [model copy rule 6]", () => {
  const t = rig();
  before(t);
  const { d, first } = filled(t);
  const record = t.record(first, 10) as { left: boolean; positions: number[] };
  record.left = true;
  const saved = d.save(first);
  const original = record.positions.at(-1) as number;
  const copy = t.s.wire.put(4, t.s.wire.items[original] as Item);
  let { r } = d.launch(first, saved);
  assert.deepEqual([r.heldFor(copy), r.listed([copy])], [t.keyOf(10), false]);
  assert.equal(d.save(r).point.toFetch.includes(copy), false);
  ({ r } = d.launch(r));
  assert.equal(r.listed([copy]), false);
  const shown = messagesOf(t.fetch(r, 10)).map((m) => m.position);
  assert.deepEqual([shown.includes(original), shown.includes(copy)], [true, false]);
});

test("a copy with an entry it cannot take leaves a reading of a relay put back, or at fault, stopped [model copy rule 7]", () => {
  const t = rig();
  before(t);
  const first = t.fromStart();
  const saved = t.pointOf(first);
  const last = saved.logs.at(-1) as (typeof saved.logs)[number];
  const newer = {
    ...(saved.logs[0] as typeof last),
    position: last.position + 1,
    signed: concat([labelBytes("device-entry"), fill(9, 4)]),
  };
  const again = { ...(saved.logs[0] as typeof last), position: last.position + 1 };
  for (const [said, entry] of [
    ["update-needed", newer],
    ["fault", again],
  ] as const)
    for (const [state, putBack] of [
      ["put-back", true],
      ["fault", false],
    ] as const) {
      const r = t.reading(newKept({ head: first.kept.head, putBack }), { fault: !putBack });
      assert.deepEqual(kinds(r.restore({ ...saved, logs: [...saved.logs, entry] })), [said]);
      assert.deepEqual([r.state, r.cursor], [state, 0]);
      r.dropped();
      t.read(r);
      assert.deepEqual([r.state, r.sendable], [state, false]);
    }
});

test("an open thread the copy holds in part is asked whole at the first rest under a new start of the relay too [model copy rule 1]", () => {
  const t = rig();
  before(t);
  const first = t.fromStart();
  const given = t.giveAll(first);
  const { r } = t.resume(first, t.pointOf(first), t.heldOf(given));
  t.read(r);
  t.fetch(r, 20);
  t.put(t.alice, "prompt", 40, { to: t.bot.id, thread: t.ref(t.alice, 10) });
  t.follow(r);
  t.s.wire.incarnation = fill(8, 16);
  assert.deepEqual(t.read(r).at(-1), { do: "rest", first: false, fetch: [t.keyOf(10)] });
});

test("what the copy keeps is judged on what is held now, not on what was held when it was last asked [model copy rule 1]", () => {
  const t = rig();
  before(t);
  const r = t.fromStart();
  t.giveAll(r);
  const piece = t.record(r, 20)?.positions.find((p) => t.nameOf(p) === 24) as number;
  assert.equal(r.copies(piece), true, "no closing message holds its text");
  assert.equal(r.point(NONE)?.toFetch.includes(piece), true);
  t.part("closing", 28, 21, 20);
  t.follow(r);
  assert.equal(r.copies(piece), false);
  assert.equal(r.point(NONE)?.toFetch.includes(piece), false);
});

/** The positions of which `r` holds a header. */
const headersOf = (r: Reading): number[] =>
  Array.from({ length: r.cursor }, (_, p) => p).filter((p) => r.pointStub(p));

test("a reading that lets go holds the headers a launch from its copy holds, and both go on as one that let go of none, whatever comes [model copy rule 1]", () => {
  const pick = lcg(217n);
  let fewer = 0;
  for (let round = 0; round < 40; round++) {
    const t = rig();
    let n = 0;
    let deletions = 0;
    type Turn = { root: number; of: number; line?: number };
    const roots: number[] = [];
    const turns: Turn[] = [];
    const said: { by: typeof t.alice; n: number }[] = [];
    const say = (by: typeof t.alice, make: (n: number) => void) => {
      make(++n);
      said.push({ by, n });
      return n;
    };
    const begin = (root: number, prompt: number) =>
      turns.push({
        root,
        of: say(t.bot, (m) =>
          t.put(t.bot, "started", m, {
            re: t.ref(t.alice, prompt),
            ...(prompt !== root && { thread: t.ref(t.alice, root) }),
          }),
        ),
      });
    const act = () => {
      const at = pick(turns.length || 1);
      const turn = turns[at];
      const root = roots[pick(roots.length || 1)];
      const kind = pick(12);
      if (!turn || root === undefined || kind === 0) {
        const made = say(t.alice, (m) => t.prompt(m));
        roots.push(made);
        begin(made, made);
      } else if (kind <= 2) turn.line = say(t.bot, (m) => t.part("line", m, turn.of, turn.root));
      else if (kind <= 4 && turn.line !== undefined) {
        const { line } = turn;
        say(t.bot, (m) => t.change("line-change", m, line, turn.root, pick(2) === 0));
      } else if (kind === 5) say(t.bot, (m) => t.part("piece", m, turn.of, turn.root));
      else if (kind === 6) {
        say(t.bot, (m) => t.part("closing", m, turn.of, turn.root));
        turns.splice(at, 1);
      } else if (kind === 7) {
        const prompt = say(t.alice, (m) =>
          t.put(t.alice, "prompt", m, { to: t.bot.id, thread: t.ref(t.alice, root) }),
        );
        begin(root, prompt);
      } else if (kind === 8) t.put(t.alice, "channel-name", ++n);
      else if (kind === 9 && pick(2) === 0) {
        const gone = said[pick(said.length)] as (typeof said)[number];
        t.del(10_000 + deletions++, [t.ref(gone.by, gone.n)]);
      } else say(t.alice, (m) => t.put(t.alice, "text", m, { thread: t.ref(t.alice, root) }));
    };
    for (let i = 10 + pick(30); i > 0; i--) act();
    const whole = t.fromStart();
    t.answer(whole, headersOf(whole)); // read signed, so that the deletions reach what they do in the others
    const { d, first: r } = filled(t);
    /** Each of `readings` asks whole what a rest lists of `rest`, and gives it. */
    const asks = (rest: Out | undefined, readings: Reading[]) => {
      for (const q of readings)
        for (const key of (rest?.do === "rest" && rest.fetch) || [])
          assert.deepEqual(faultOf(d.give(t.fetch(q, key))), [], `round ${round}`);
    };
    const { r: launched, rest } = d.launch(r);
    r.letGo(() => false);
    const before = headersOf(r);
    assert.deepEqual(before, headersOf(launched), `round ${round}`);
    asks(rest, [r, launched]); // the steps of an open thread, for the screens
    for (const q of [r, launched]) q.letGo(() => false);
    fewer += headersOf(whole).length - before.length;
    for (let step = 0; step < 4; step++) {
      for (let i = 1 + pick(5); i > 0; i--) act();
      const rests = [r, launched].map((q) => d.give(t.follow(q)).at(-1));
      t.follow(whole);
      assert.deepEqual(rests[0], rests[1], `round ${round}, step ${step}`);
      // A thread held in part that a deletion took something of comes whole.
      asks(rests[0], [r, launched]);
      const states = [r, launched, whole].map((q) =>
        q.records(t.s.channel).map((x) => ({
          ...x,
          open: x.open.toSorted(),
          prompts: x.prompts.map(([p, starts]) => [p, starts.toSorted()]).sort(),
        })),
      );
      assert.deepEqual(states[0], states[1], `round ${round}, step ${step}`);
      // A step that goes with a turn deleted before moves the time in the record of a thread given whole alone.
      const less = (list: (typeof states)[number] = []) => list.map(({ stepped: _, ...x }) => x);
      assert.deepEqual(less(states[0]), less(states[2]), `round ${round}, step ${step}`);
      for (const q of [r, launched]) q.letGo(() => false);
      assert.deepEqual(headersOf(r), headersOf(launched), `round ${round}, step ${step}`);
    }
  }
  assert.ok(fewer > 100, `${fewer} headers let go`);
});

/** `before` and a reading of it whose device holds all it keeps. */
function held(t: Rig) {
  before(t);
  return filled(t).first;
}

test("a reading lets go of no header of what is asked, held for its thread, or said to stay, nor of a thread's state", () => {
  const t = rig();
  const r = held(t);
  const at = (n: number) => headersOf(r).find((p) => t.nameOf(p) === n) as number;
  const [step, change, other] = [at(13), at(23), at(14)];
  assert.equal(r.ask(70, [step]).ok, true);
  r.letGo((stub) => stub.position === change);
  const left = headersOf(r).map(t.nameOf);
  assert.deepEqual(
    [13, 23, 14, 30].map((n) => left.includes(n)),
    [true, true, false, false],
  );
  const outs = play(r, [t.got(70, step), { type: "result", request: 70, code: 0 }]);
  assert.deepEqual(
    messagesOf(outs).map((m) => m.position),
    [step],
    "the answer finds its header",
  );
  r.letGo(() => false);
  assert.deepEqual(
    headersOf(r).filter((p) => [step, change, other].includes(p)),
    [],
  );
  // A thread being asked keeps what came of it meanwhile, which waits for it.
  assert.ok(r.fetchThread(t.keyOf(10)));
  const reply = t.put(t.alice, "text", 50, { thread: t.ref(t.alice, 10) });
  t.follow(r);
  r.letGo(() => false);
  assert.equal(headersOf(r).includes(reply), true);
  assert.equal(r.heldFor(reply), t.keyOf(10));
});

test("the state of a thread of controls keeps its header, and a thread that left the copy keeps none until it comes back whole", () => {
  const t = rig();
  const r = held(t);
  const state = t.put(t.alice, "state", 51, { thread: t.ref(t.alice, 30) });
  t.follow(r);
  r.letGo(() => false);
  assert.deepEqual([t.record(r, 30)?.state, r.pointStub(state)?.position], [state, state]);
  const record = t.record(r, 10) as { left: boolean; positions: number[] };
  record.left = true;
  r.letGo(() => false);
  const ofIt = () => headersOf(r).filter((p) => record.positions.includes(p));
  assert.deepEqual(ofIt(), []);
  assert.deepEqual(faultOf(t.fetch(r, 10)), []);
  assert.deepEqual(ofIt(), record.positions, "opened, until it is let go again");
  r.letGo(() => false);
  assert.deepEqual(ofIt(), []);
});

test("a reading told which threads to let go of leaves the headers of every other, and a thread with no record is none", () => {
  const t = rig();
  const r = held(t);
  const before = headersOf(r);
  const [one] = [...t.pointOf(r).records.values()].filter((x) =>
    x.positions.some((p) => before.includes(p)),
  );
  assert.ok(one);
  r.letGo(() => false, []);
  r.letGo(() => false, ["gone"]);
  assert.deepEqual(headersOf(r), before);
  r.letGo(() => false, [recordKey(one)]);
  const some = headersOf(r);
  assert.ok(some.length < before.length);
  assert.deepEqual(
    some.filter((p) => !one.positions.includes(p)),
    before.filter((p) => !one.positions.includes(p)),
  );
  r.letGo(() => false);
  assert.deepEqual(
    some.filter((p) => one.positions.includes(p)),
    headersOf(r).filter((p) => one.positions.includes(p)),
    "of its own those that go anyway",
  );
});

test("of a message the deletions take a reading that lets go keeps the tombstone, and nothing of a deleted channel", () => {
  const t = rig();
  const r = held(t);
  const positions = t.record(r, 10)?.positions ?? [];
  const answer = positions.find((p) => t.nameOf(p) === 15) as number;
  t.del(900, [t.ref(t.bot, 15)]);
  t.follow(r);
  t.fetch(r, 10);
  r.letGo(() => false);
  assert.deepEqual([r.pointStub(answer), r.erased(answer)], [undefined, true]);
  assert.equal(
    t.pointOf(r).tombstones.some((x) => x.position === answer),
    true,
  );
  t.del(901, []);
  t.follow(r);
  r.letGo(() => true);
  assert.deepEqual(headersOf(r), [], "the channel is deleted");
});

test("a deletion of a step alone, no header of which is held, asks whole the thread it is of, unless it left the copy [model copy rule 5]", () => {
  for (const left of [false, true]) {
    const t = rig();
    const r = held(t);
    r.letGo(() => false);
    (t.record(r, 10) as { left: boolean }).left = left;
    t.del(900, [t.ref(t.bot, 13)]);
    const rest = t.follow(r).at(-1);
    assert.deepEqual(rest, { do: "rest", first: false, ...(!left && { fetch: [t.keyOf(10)] }) });
    t.fetch(r, 10);
    t.del(901, [t.ref(t.bot, 13)]);
    assert.deepEqual(t.follow(r).at(-1), { do: "rest", first: false }, "taken before");
  }
});

test("a tombstone of a thread of which the headers were let go waits for the whole of it, and faults then if no deletion covers it [model copy rule 4]", () => {
  for (const covered of [true, false]) {
    const t = rig();
    const r = held(t);
    r.letGo(() => false);
    (t.record(r, 10) as { left: boolean }).left = true;
    r.letGo(() => false);
    if (covered) t.del(900, [t.ref(t.bot, 15)]);
    t.follow(r);
    const outs = t.fetch(r, 10, (request, p) =>
      t.nameOf(p) === 15 ? t.tombOf(request, p) : t.got(request, p),
    );
    assert.deepEqual(faultOf(outs), []);
    const end = t.follow(r);
    assert.deepEqual(faultOf(end), covered ? [] : ["a tombstone no deletion covers"]);
  }
});

test("a reading with no point lets nothing go", () => {
  const t = rig();
  const r = held(t);
  const all = headersOf(r);
  t.s.wire.incarnation = fill(8, 16);
  r.dropped();
  r.take(t.s.wire.served());
  r.letGo(() => false);
  assert.deepEqual(headersOf(r), all);
});
