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
import type { Reference } from "../../src/protocol/messages.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import { fill, numbered } from "../relay/world.ts";
import { memoryUsed } from "../support/heap.ts";
import { PlainCovered, seeded } from "./plain-closure.ts";

/** The expression `idKey` was before B1: an array and a string for each byte. */
const oldIdKey = (id: Bytes) => Array.from(id, (b) => String.fromCharCode(b)).join("");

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

const memberKeys = (c: { members(): Reference[] } | PlainCovered) =>
  (c instanceof PlainCovered ? [...c.keys.values()] : c.members()).map(refKey).sort();

/**
 * A random world: a few senders, a pool of names, rows that name them. An `honest` one holds one header for each name,
 * of the thread of what it names, as every writer makes them; else any header names anything in any thread.
 */
function world(rand: ReturnType<typeof seeded>, honest = false) {
  const senders = [fill(11), fill(12), fill(13)];
  const base = Array.from({ length: 6 }, (_, i) => fill(40 + i, 16));
  const refs: Reference[] = senders.flatMap((device) => base.map((name) => ({ device, name })));
  const target = () => rand.pick(refs);
  const mineSet = new Set(senders.filter(() => rand.chance(0.6)).map(idKey));
  const bare = (at: Reference): Held => ({ sender: at.device, name: at.name });
  // Each name names an earlier one of the pool, so that no chain turns back.
  const headers: Held[] = [];
  const roots: Reference[] = [];
  for (const [i, at] of refs.entries()) {
    const h = bare(at);
    if (i > 0 && rand.chance(0.7)) {
      const named = headers[rand.int(i)] as Held;
      h.re = { device: named.sender, name: named.name };
      h.thread = named.thread ?? named.re ?? (rand.chance(0.5) ? h.re : undefined);
    } else if (roots.length > 0 && rand.chance(0.3)) h.thread = rand.pick(roots);
    if (!h.re && !h.thread) roots.push(at);
    headers.push(h);
  }
  const row = (): Held => {
    if (honest) return rand.pick(headers);
    const h = bare(target());
    if (rand.chance(0.7)) h.re = target();
    if (rand.chance(0.3)) h.thread = target();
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

test("the index gives back each row as it was noted, and the rows that name a message in the order they came, across its growth", () => {
  for (let seed = 1; seed <= 40; seed++) {
    const rand = seeded(seed);
    const w = world(rand);
    const rows = Array.from({ length: 60 }, (): [Held, boolean] => [w.row(), rand.chance(0.6)]);
    const index = new ClosureIndex();
    const kept: [Held, boolean][] = [];
    const numbers: number[] = [];
    const check = () => {
      for (const [i, [h]] of kept.entries()) {
        const back = index.held(numbers[i] as number);
        assert.deepEqual(back, { re: undefined, thread: undefined, ...h }, `seed ${seed}`);
      }
      for (let i = 0; i < 12; i++) {
        const m = w.target();
        const same = (r: Reference | undefined) => r !== undefined && refKey(r) === refKey(m);
        const want = [
          ...kept.filter(([h]) => same(h.thread)),
          ...kept.filter(([h]) => same(h.re)),
        ].map(([h, relayed]) => [refKey({ device: h.sender, name: h.name }), relayed]);
        const got = [...index.naming(m)];
        assert.deepEqual(
          got.map((f) => [f.at, f.relayed]),
          want,
          `seed ${seed}, after ${kept.length} rows`,
        );
        for (const f of got) {
          assert.equal(refKey(f.ref()), f.at);
          assert.deepEqual(f.sender, f.ref().device);
        }
      }
    };
    for (const [h, relayed] of rows) {
      numbers.push(index.add(h, relayed));
      kept.push([h, relayed]);
      if (rand.chance(0.15)) check();
    }
    check();
  }
});

test("a row of the index costs a fraction of the arrays it is noted from (#722)", () => {
  const ROWS = 20_000;
  const index = new ClosureIndex();
  const before = memoryUsed();
  for (let i = 0; i < ROWS; i++) {
    const device = fill(1 + (i % 5));
    const root = { device, name: numbered(i - (i % 20)) };
    index.add({ sender: device, name: numbered(i), re: { ...root }, thread: root });
  }
  const each = (memoryUsed() - before) / ROWS;
  // 1,900 bytes and more as objects in three maps; 290 to 350 as rows here, whose buffers have just grown (130 at 100,000 rows).
  assert.ok(each < 900, `${Math.round(each)} bytes a row`);
  assert.equal([...index.naming({ device: fill(1), name: numbered(0) })].length, 8);
});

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
    const fromArray = new Covered(before, [...targets, ...fed], w.mine);
    const index = new ClosureIndex();
    for (const h of before) index.add(h);
    const fromIndex = new Covered(index, [...targets, ...fed], w.mine);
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
      const closure = new Covered(index, targets, w.mine);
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
    for (const h of tombs) index.add(h, true);

    const device = new Covered(index, targets, w.mine, { relayed: false });
    const judge = new Covered(index, targets, w.mine);
    const headers = { signed: rows, relayed: tombs };
    assert.deepEqual(
      memberKeys(device),
      memberKeys(new PlainCovered(rows, targets, w.mine, headers)),
      `seed ${seed}: device`,
    );
    assert.deepEqual(
      memberKeys(judge),
      memberKeys(new PlainCovered([...rows, ...tombs], targets, w.mine, headers)),
      `seed ${seed}: judge`,
    );
  }
});

test("a closure that rows reach in any order, each walked from as it joins, ends as the plain closure over them all, and a relayed row is never walked to (stub headers design 2.3)", () => {
  for (let seed = 5000; seed < 5000 + CASES / 2; seed++) {
    const rand = seeded(seed);
    const w = world(rand, true);
    const rows = w.some(w.row, 30);
    const relayed = w.some(w.row, 10).filter((h) => h.re || h.thread);
    const targets = w.some(w.target, 3);
    const index = new ClosureIndex();
    for (const h of relayed) index.add(h, true);
    const closure = new Covered(index, targets, w.mine, { relayed: false });
    for (const h of rand.shuffle(rows)) {
      index.add(h);
      closure.noted(h);
    }
    assert.deepEqual(
      memberKeys(closure),
      memberKeys(new PlainCovered(rows, targets, w.mine)),
      `seed ${seed}`,
    );
  }
});

/** What `Deleted` was before the index, for one channel and the deletions read: the closures as plain ones. */
class PlainDeleted {
  rows: Held[] = [];
  tombs: Held[] = [];
  deletions: {
    targets: Reference[];
    mine: (s: Bytes) => boolean;
    closure: PlainCovered;
    said: PlainCovered;
    judge?: PlainCovered;
  }[] = [];
  all = () => [...this.rows, ...this.tombs];
  note(h: Held, thread?: Reference) {
    const row = thread ? { ...h, thread } : h;
    this.rows.push(row);
    for (const d of this.deletions) {
      for (const closure of [d.closure, d.said]) {
        const known = closure.size;
        closure.covers(row);
        if (closure.size > known)
          closure.grow(closure === d.said ? this.all() : this.rows, {
            device: row.sender,
            name: row.name,
          });
      }
      d.judge?.covers(row);
    }
  }
  noteTombstone(h: Held) {
    this.tombs.push(h);
    const key = (r: Held) => refKey({ device: r.sender, name: r.name });
    const read = this.rows.some((r) => key(r) === key(h));
    for (const d of this.deletions) {
      const known = d.said.size;
      if (!read) d.said.covers(h);
      if (d.said.size > known) d.said.grow(this.all(), { device: h.sender, name: h.name });
      d.judge?.covers(h);
    }
  }
  add(targets: Reference[], mine: (s: Bytes) => boolean) {
    const headers = { signed: this.rows, relayed: this.tombs };
    this.deletions.push({
      targets,
      mine,
      closure: new PlainCovered(this.rows, targets, mine, headers),
      said: new PlainCovered(this.all(), targets, mine, { ...headers, said: true }),
    });
  }
  covers(h: Held, thread?: Reference, read = false) {
    const row = thread ? { ...h, thread } : h;
    return this.deletions.some((d) => {
      if (read) {
        const headers = { signed: this.rows, relayed: this.tombs };
        d.judge ??= new PlainCovered(this.all(), d.targets, d.mine, headers);
        return d.judge.covers(row);
      }
      return d.closure.covers(row);
    });
  }
}

test("a Deleted answers `covers` and `members` as the plain closures do, over a random sequence of rows, tombstones and deletions (B2, B3)", () => {
  const channel = fill(1);
  for (let seed = 3000; seed < 3000 + CASES / 2; seed++) {
    const rand = seeded(seed);
    const w = world(rand, true);
    const deleted = new Deleted([]);
    const plain = new PlainDeleted();
    let deletions = 0;
    const where = (step: number) => `seed ${seed}, step ${step}`;
    // Half the asks give the thread beside the row, as the caller that noted it without one does.
    const split = (h: Held): [Held, Reference | undefined] => {
      if (rand.chance(0.5)) return [h, undefined];
      const { thread, ...rest } = h;
      return [rest, thread];
    };
    for (let step = 0; step < 40; step++) {
      const what = rand.int(10);
      if (what < 5) {
        const [h, thread] = split(w.row());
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
        const [h, thread] = split(w.row());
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
      const want = [
        ...new Set([...memberKeys(d.closure), ...memberKeys(d.said), ...d.targets.map(refKey)]),
      ].sort();
      assert.deepEqual(members, want, `${where(100)}: members of deletion ${i}`);
    }
  }
});
