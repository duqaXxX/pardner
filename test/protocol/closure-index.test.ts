/**
 * The keys and the closures of the deletion package are cheap and change nothing (paged history design 8b,
 * B1 to B3): `idKey` gives the string it always gave, and the closure that walks an index covers what the plain
 * definition covers (deletion design 3.2: ask every row until nothing grows), written here as it was before
 * the index and compared over seeded random rows, targets and orders.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Deleted } from "../../src/protocol/deleted.ts";
import { ClosureIndex, Covered, type Held } from "../../src/protocol/deletion.ts";
import { idKey } from "../../src/protocol/device-log.ts";
import { refKey } from "../../src/protocol/device-reader.ts";
import { answerName, type Reference } from "../../src/protocol/messages.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import { platform } from "../relay/support.ts";
import { fill } from "../relay/world.ts";

/** The expression `idKey` was before B1: an array and a string for each byte. */
const oldIdKey = (id: Bytes) => Array.from(id, (b) => String.fromCharCode(b)).join("");

/** A small seeded generator (mulberry32): the same seed gives the same case, and a failure prints it. */
function seeded(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n: number) => Math.floor(next() * n);
  const chance = (p: number) => next() < p;
  const pick = <T>(list: readonly T[]): T => list[int(list.length)] as T;
  const shuffle = <T>(list: readonly T[]): T[] => {
    const out = [...list];
    for (let i = out.length; i-- > 1; ) {
      const j = int(i + 1);
      [out[i], out[j]] = [out[j] as T, out[i] as T];
    }
    return out;
  };
  return { next, int, chance, pick, shuffle };
}

test("idKey is the string the old expression built, for every byte value and for 16, 32 and 48 bytes (B1)", () => {
  const all = Uint8Array.from({ length: 256 }, (_, i) => i);
  assert.equal(idKey(all), oldIdKey(all));
  for (let b = 0; b < 256; b++) assert.equal(idKey(Uint8Array.of(b)), oldIdKey(Uint8Array.of(b)));
  assert.equal(idKey(new Uint8Array(0)), "");
  const rand = seeded(7);
  for (const length of [16, 32, 48]) {
    for (let i = 0; i < 50; i++) {
      const id = Uint8Array.from({ length }, () => rand.int(256));
      assert.equal(idKey(id), oldIdKey(id));
      assert.equal(idKey(id).length, length);
    }
  }
  // A view into a larger buffer keys only its own bytes.
  const view = all.subarray(10, 26);
  assert.equal(idKey(view), oldIdKey(view));
});

/** The closure as it was before the index: ask every row until nothing grows (the plain definition, DD 3.2). */
class PlainCovered {
  keys = new Map<string, Reference>();
  answers = new Set<string>();
  mine: (sender: Bytes) => boolean;
  constructor(
    held: readonly Held[],
    targets: readonly Reference[],
    mine: (sender: Bytes) => boolean,
  ) {
    this.mine = mine;
    for (const t of targets) this.feed(t);
    for (let grew = true; grew; ) {
      grew = false;
      for (const h of held) {
        const known = this.keys.size;
        this.covers(h);
        grew ||= this.keys.size > known;
      }
    }
  }
  get size() {
    return this.keys.size;
  }
  covers(h: Held): boolean {
    const at = { device: h.sender, name: h.name };
    if (this.keys.has(refKey(at))) return true;
    const covered =
      this.mine(h.sender) &&
      ((h.thread !== undefined && this.keys.has(refKey(h.thread))) ||
        (h.re !== undefined &&
          (this.keys.has(refKey(h.re)) || this.answers.has(idKey(h.re.name)))));
    if (covered) this.feed(at);
    return covered;
  }
  feed(m: Reference): void {
    this.keys.set(refKey(m), m);
    this.answers.add(idKey(answerName(platform, m)));
  }
  /** After `m` joined: every row of `held` that names `m`, or a row that joined after it, joins too, as the walk from `m` reaches them. */
  grow(held: readonly Held[], m: Reference): void {
    const fresh = new PlainCovered([], [m], this.mine);
    for (let grew = true; grew; ) {
      grew = false;
      for (const h of held) {
        const at = { device: h.sender, name: h.name };
        if (this.keys.has(refKey(at)) || !fresh.covers(h)) continue;
        this.feed(at);
        grew = true;
      }
    }
  }
}

const memberKeys = (c: { members(): Reference[] } | PlainCovered) =>
  (c instanceof PlainCovered ? [...c.keys.values()] : c.members()).map(refKey).sort();

/** A random world: a few senders, a pool of names (some of them the answer names of others), rows that name them. */
function world(rand: ReturnType<typeof seeded>) {
  const senders = [fill(11), fill(12), fill(13)];
  const base = Array.from({ length: 6 }, (_, i) => fill(40 + i, 16));
  const refs: Reference[] = senders.flatMap((device) => base.map((name) => ({ device, name })));
  // Names that are the answer to a pool message: a part placed before its answer names one of these.
  const answers = Array.from({ length: 4 }, () => answerName(platform, rand.pick(refs)));
  const answered: Reference[] = senders.flatMap((device) =>
    answers.map((name) => ({ device, name })),
  );
  const everything = [...refs, ...answered];
  const target = () => rand.pick(everything);
  const mineSet = new Set(senders.filter(() => rand.chance(0.6)).map(idKey));
  const row = (): Held => {
    const at = target();
    const h: Held = { sender: at.device, name: at.name };
    if (rand.chance(0.7)) {
      const named = rand.pick(everything);
      // An `re` names a message, or an answer not yet placed (its name is the answer's name).
      h.re = rand.chance(0.25)
        ? { device: named.device, name: answerName(platform, rand.pick(refs)) }
        : named;
    }
    if (rand.chance(0.3)) h.thread = rand.pick(refs);
    return h;
  };
  return {
    target,
    row,
    mine: (sender: Bytes) => mineSet.has(idKey(sender)),
    some: <T>(make: () => T, n: number) => Array.from({ length: 1 + rand.int(n) }, make),
  };
}

const CASES = 400;

test(`a closure that walks the index covers what asking every row until nothing grows covers, over ${CASES} seeded cases (B3)`, () => {
  for (let seed = 1; seed <= CASES; seed++) {
    const rand = seeded(seed);
    const w = world(rand);
    const before = w.some(w.row, 24);
    const after = w.some(w.row, 12);
    const targets = w.some(w.target, 3);
    const fed = rand.chance(0.4) ? [w.target()] : [];
    const where = `seed ${seed}`;

    const plain = new PlainCovered(before, [...targets, ...fed], w.mine);
    const fromArray = new Covered(platform, before, [...targets, ...fed], w.mine);
    const index = new ClosureIndex();
    for (const h of before) index.add(h);
    const fromIndex = new Covered(platform, index, [...targets, ...fed], w.mine);
    for (const walked of [fromArray, fromIndex]) {
      assert.equal(walked.size, plain.size, `${where}: size after the build`);
      assert.deepEqual(memberKeys(walked), memberKeys(plain), `${where}: members after the build`);
    }

    // Rows that arrive after the deletion are asked one by one, in an order of their own, and join as they are found.
    const arrivals = rand.shuffle(after);
    for (const h of [...arrivals, ...rand.shuffle(before), ...arrivals]) {
      const want = plain.covers(h);
      assert.equal(
        fromArray.covers(h),
        want,
        `${where}: array, ${refKey({ device: h.sender, name: h.name })}`,
      );
      assert.equal(fromIndex.covers(h), want, `${where}: index`);
    }
    for (const walked of [fromArray, fromIndex]) {
      assert.equal(walked.size, plain.size, `${where}: size after the asks`);
      assert.deepEqual(memberKeys(walked), memberKeys(plain), `${where}: members after the asks`);
    }

    // A name fed later joins and is asked as before.
    const late = w.target();
    plain.feed(late);
    fromArray.feed(late);
    fromIndex.feed(late);
    for (const h of [...before, ...after]) {
      const want = plain.covers(h);
      assert.equal(fromArray.covers(h), want, `${where}: array after feed`);
      assert.equal(fromIndex.covers(h), want, `${where}: index after feed`);
    }
    assert.deepEqual(memberKeys(fromIndex), memberKeys(plain), `${where}: members after feed`);
  }
});

test("the order rows reach the index changes no closure, and every row is answered as the plain definition answers it (B3)", () => {
  for (let seed = 1000; seed < 1000 + CASES / 2; seed++) {
    const rand = seeded(seed);
    const w = world(rand);
    const rows = w.some(w.row, 30);
    const targets = w.some(w.target, 3);
    const plain = new PlainCovered(rows, targets, w.mine);
    for (let order = 0; order < 3; order++) {
      const index = new ClosureIndex();
      for (const h of rand.shuffle(rows)) index.add(h);
      const closure = new Covered(platform, index, targets, w.mine);
      assert.deepEqual(memberKeys(closure), memberKeys(plain), `seed ${seed}, order ${order}`);
      for (const h of rows)
        assert.equal(closure.covers(h), plain.covers(h), `seed ${seed}, order ${order}`);
    }
  }
});

test("the device's view leaves the relay's headers out, stubs' and tombstones', and the judge's and the relay's read them with their thread, over one shared index (B3, stub headers design 2.1)", () => {
  for (let seed = 2000; seed < 2000 + CASES / 2; seed++) {
    const rand = seeded(seed);
    const w = world(rand);
    const rows = w.some(w.row, 20);
    // A tombstone keeps the header's `re` and thread (deletion design 12); a stub is a header too.
    const tombs = w.some(w.row, 10).filter((h) => h.re || h.thread);
    const targets = w.some(w.target, 3);
    const index = new ClosureIndex();
    for (const h of rows) index.add(h);
    for (const h of tombs) index.add(h, rand.chance(0.5) ? "stub" : "tombstone");

    const device = new Covered(platform, index, targets, w.mine, { relayed: false });
    const judge = new Covered(platform, index, targets, w.mine);
    assert.deepEqual(
      memberKeys(device),
      memberKeys(new PlainCovered(rows, targets, w.mine)),
      `seed ${seed}: device`,
    );
    assert.deepEqual(
      memberKeys(judge),
      memberKeys(new PlainCovered([...rows, ...tombs], targets, w.mine)),
      `seed ${seed}: judge`,
    );
  }
});

test("a closure that rows reach in any order, each walked from as it joins, ends as the plain closure over them all, and a relayed row is never walked to (stub headers design 2.3)", () => {
  for (let seed = 5000; seed < 5000 + CASES / 2; seed++) {
    const rand = seeded(seed);
    const w = world(rand);
    const rows = w.some(w.row, 30);
    const relayed = w.some(w.row, 10).filter((h) => h.re || h.thread);
    const targets = w.some(w.target, 3);
    const index = new ClosureIndex();
    for (const h of relayed) index.add(h, "stub");
    const closure = new Covered(platform, index, targets, w.mine, { relayed: false });
    for (const h of rand.shuffle(rows)) {
      index.add(h);
      closure.reaches(h);
    }
    assert.deepEqual(
      memberKeys(closure),
      memberKeys(new PlainCovered(rows, targets, w.mine)),
      `seed ${seed}`,
    );
  }
});

/** What `Deleted` was before the index, for one channel and the deletions read: the three closures as plain ones. */
class PlainDeleted {
  rows: Held[] = [];
  tombs: Held[] = [];
  deletions: {
    targets: Reference[];
    mine: (s: Bytes) => boolean;
    closure: PlainCovered;
    judge?: PlainCovered;
  }[] = [];
  note(h: Held, thread?: Reference) {
    if (!h.re && !thread) return;
    const row = thread ? { ...h, thread } : h;
    this.rows.push(row);
    for (const d of this.deletions) {
      const known = d.closure.size;
      d.closure.covers(row);
      if (d.closure.size > known) d.closure.grow(this.rows, { device: row.sender, name: row.name });
      d.judge?.covers(row);
    }
  }
  noteTombstone(h: Held) {
    if (!h.re && !h.thread) return;
    this.tombs.push(h);
    for (const d of this.deletions) d.judge?.covers(h);
  }
  add(targets: Reference[], mine: (s: Bytes) => boolean) {
    this.deletions.push({ targets, mine, closure: new PlainCovered(this.rows, targets, mine) });
  }
  covers(h: Held, thread?: Reference, read = false) {
    const row = thread ? { ...h, thread } : h;
    return this.deletions.some((d) => {
      if (read) {
        d.judge ??= new PlainCovered([...this.rows, ...this.tombs], d.targets, d.mine);
        return d.judge.covers(row);
      }
      return d.closure.covers(row);
    });
  }
}

test("a Deleted answers `covers` and `members` as the closures before the index did, over a random sequence of rows, tombstones and deletions (B2, B3)", () => {
  const channel = fill(1);
  for (let seed = 3000; seed < 3000 + CASES / 2; seed++) {
    const rand = seeded(seed);
    const w = world(rand);
    const deleted = new Deleted(platform, []);
    const plain = new PlainDeleted();
    let deletions = 0;
    const where = (step: number) => `seed ${seed}, step ${step}`;
    for (let step = 0; step < 40; step++) {
      const what = rand.int(10);
      if (what < 5) {
        const h = w.row();
        const thread = rand.chance(0.2) ? w.target() : undefined;
        deleted.note(channel, h, false, thread);
        plain.note(h, thread);
      } else if (what < 6) {
        const header = w.row();
        deleted.noteTombstone(channel, header);
        plain.noteTombstone(header);
      } else if (what < 7 && deletions < 3) {
        const targets = w.some(w.target, 2);
        const name = fill(60 + deletions, 16);
        deleted.add(
          channel,
          { channel, signerPerson: fill(2), signer: fill(2), name, scope: "messages", targets },
          w.mine,
        );
        plain.add(targets, w.mine);
        deletions++;
      } else {
        const h = w.row();
        const thread = rand.chance(0.2) ? w.target() : undefined;
        const read = rand.chance(0.4);
        assert.equal(
          deleted.covers(channel, h, thread, read),
          plain.covers(h, thread, read),
          where(step),
        );
      }
    }
    for (const h of w.some(w.row, 10))
      for (const read of [false, true])
        assert.equal(
          deleted.covers(channel, h, undefined, read),
          plain.covers(h, undefined, read),
          `${where(99)}, read ${read}`,
        );
    for (let i = 0; i < deletions; i++) {
      const members = deleted
        .members(channel, fill(60 + i, 16))
        .map(refKey)
        .sort();
      const d = plain.deletions[i] as PlainDeleted["deletions"][number];
      const want = [...new Set([...memberKeys(d.closure), ...d.targets.map(refKey)])].sort();
      assert.deepEqual(members, want, `${where(100)}: members of deletion ${i}`);
    }
  }
});
