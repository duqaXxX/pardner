/**
 * What the relay keeps of its deletions (issue #640): one closure for each channel, signing person and length of her
 * device log, holding names and no index of the channel, and none for a deleted channel. Its answers and what it erases
 * are those of one closure for each deletion, the plain one of deletion design 3.2.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { mock, test } from "node:test";
import { Code } from "../../src/protocol/codes.ts";
import { idKey, type LoggedEntry } from "../../src/protocol/device-log.ts";
import { refKey } from "../../src/protocol/device-reader.ts";
import { decodeMessage, type MessageHeader, type Reference } from "../../src/protocol/messages.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import { erase } from "../../src/relay/erase.ts";
import { PlainCovered, seeded } from "../protocol/plain-closure.ts";
import { memoryUsed } from "../support/heap.ts";
import { DELETION, EPOCH, MESSAGE } from "./deletion-world.ts";
import { filesOf } from "./session.ts";
import { entries, platform, tick } from "./support.ts";
import {
  admit,
  channelled,
  DEVICE,
  epochEntry,
  type Keyed,
  keyed,
  message,
  numbered,
  type Person,
  secondPerson,
  signedDeletion,
} from "./world.ts";

/** The journal's kind of an erased record. */
const TOMBSTONE = 5;

const ascending = (positions: Iterable<number>) => [...positions].sort((a, b) => a - b);

/** Alice's channel on the relay as it stands since the last start, with the messages, deletions and devices a test adds. */
async function room() {
  const w = await channelled();
  const alice = w.alice;
  let relay = { seq: w.seq, journal: w.journal };
  let files = await filesOf(w);
  let counter = 0;
  let deletions = 0;
  // The journal's rewrite, which goes on in pieces while a test awaits, until a start stops it where it is.
  let live = true;
  let rewriting: Promise<unknown> = Promise.resolve();
  const submit = (by: Person, device: Keyed, kind: number, e: { signed: Bytes; sig: Bytes }) =>
    relay.seq.submit(by.conn(device), kind, e.signed, e.sig).code;
  const channel = () => {
    const held = relay.seq.channels.get(idKey(w.channel));
    assert.ok(held);
    return held;
  };
  const open = (persons = [alice]) => {
    const e = epochEntry(relay.seq, w.channel, { person: alice, device: alice.first }, persons);
    assert.equal(submit(alice, alice.first, EPOCH, e), 0);
    return { id: platform.sha256(e.signed), key: e.key };
  };
  let epoch = open();
  const log = () => relay.seq.devices.get(idKey(alice.id)) as LoggedEntry[];
  /** An entry of alice's log, and the epoch at the new heads. */
  const logged = (e: { signed: Bytes; sig: Bytes }) => {
    assert.equal(submit(alice, alice.first, DEVICE, e), 0);
    epoch = open();
  };
  /** A message in the current epoch, or in an older one: the relay's code, its header, and its position when placed. */
  const say = (sender: Keyed, header: Partial<MessageHeader>, into = epoch, by = alice) => {
    const e = message(sender, w.channel, into, { counter: ++counter, ...header });
    const decoded = decodeMessage(e.signed);
    assert.ok(decoded.ok);
    const position = relay.journal.placed.length;
    return { code: submit(by, sender, MESSAGE, e), header: decoded.value.header, position };
  };
  /** The relay's erase (`erase.ts`). Returns the positions it erased, ascending. */
  const erased = () => {
    const before = entries(relay.journal).map((p) => p.kind);
    erase(files);
    return entries(relay.journal).flatMap((p, i) =>
      p.kind === TOMBSTONE && before[i] !== TOMBSTONE ? [p.position] : [],
    );
  };
  return {
    w,
    alice,
    seq: () => relay.seq,
    channel,
    open,
    say,
    epoch: () => epoch,
    covers: () => channel().covers.length,
    index: () => channel().index,
    /** A message of alice's first device under the name `n`. */
    at: (n: number): Reference => ({ device: alice.first.id, name: numbered(n) }),
    join(device = keyed()) {
      logged(alice.add(log(), device));
      return device;
    },
    remove: (device: Keyed) => logged(alice.remove(log(), device)),
    /** A deletion of `targets`, of the channel when there is none, with its erase. */
    del(targets: Reference[], by = alice) {
      const name = numbered(1_000_000 + ++deletions);
      const d = signedDeletion(by.first, {
        channel: w.channel,
        signerPerson: by.id,
        name,
        targets,
      });
      assert.equal(submit(by, by.first, DELETION, d), 0);
      return erased();
    },
    journal: () => relay.journal,
    rewrite() {
      const going = relay.journal.rewrite(files.dir, files.lock, () => live, 300);
      rewriting = Promise.all([rewriting, going]);
    },
    /** Waits for the rewrite to have taken every erased item off the disk. */
    async rewritten() {
      await rewriting;
      await relay.journal.rewrite(files.dir, files.lock, () => true);
    },
    /**
     * The relay started again over what it wrote, wherever its rewrite was, and the erase a start runs: the positions the file held whole
     * and the ones erased.
     */
    async start() {
      live = false;
      await rewriting;
      live = true;
      await w.flush();
      relay = await w.restart();
      files = await filesOf({ ...w, ...relay });
      const whole = new Set(
        entries(relay.journal).flatMap((p) => (p.kind === MESSAGE ? [p.position] : [])),
      );
      return { whole, erased: erased() };
    },
  };
}

test("a channel keeps one cover for the deletions of one log length, another after a device is added, and none once it is deleted", async () => {
  const r = await room();
  for (let i = 0; i <= 50; i++) assert.equal(r.say(r.alice.first, { name: numbered(i) }).code, 0);
  for (let i = 0; i < 50; i++) r.del([r.at(i)]);
  assert.equal(r.covers(), 1, "50 deletions while the log had one length");
  r.join();
  r.del([r.at(50)]);
  assert.equal(r.covers(), 2, "one more after a device was added");
  await r.start();
  assert.equal(r.covers(), 2, "a start makes the same covers");
  r.del([]);
  assert.equal(r.covers(), 0, "the channel's deletion");
  await r.start();
  assert.equal(r.covers(), 0, "and a start after it");
});

/** The memory in use once a buffer let go by the first collection is freed too. */
const settledMemory = async () => {
  memoryUsed();
  await tick();
  return memoryUsed() / 1e6;
};

// The relay keeps a few hundred bytes for a deletion, and an index of the channel about 40 KB: one kept for each deletion is 13 MB.
test("the memory does not grow by an index of the channel for each deletion", async (t) => {
  const r = await room();
  for (let i = 0; i < 400; i++)
    assert.equal(
      r.say(r.alice.first, { name: numbered(i), ...(i > 0 && { thread: r.at(0) }) }).code,
      0,
    );
  const before = await settledMemory();
  for (let i = 1; i <= 300; i++) r.del([r.at(i)]);
  const grown = (await settledMemory()) - before;
  t.diagnostic(`400 messages, 300 deletions: the memory grew by ${grown.toFixed(1)} MB`);
  assert.ok(grown < 5, `300 deletions kept ${grown.toFixed(1)} MB`);
});

// An index of the channel is about 0.4 MB, all of it in arrays outside the heap: with one for each cover the memory grows by 4.1 MB (2026-12-25).
test("a cover holds no index of its own: with a cover for each of ten log lengths the memory does not grow by one", async (t) => {
  const r = await room();
  for (let i = 0; i < 4000; i++)
    assert.equal(
      r.say(r.alice.first, { name: numbered(i), ...(i > 0 && { thread: r.at(0) }) }).code,
      0,
    );
  const before = await settledMemory();
  for (let i = 0; i < 20; i++) {
    if (i > 0 && i % 2 === 0) r.join();
    r.del([r.at(i + 1)]);
  }
  const grown = (await settledMemory()) - before;
  t.diagnostic(
    `4,000 messages, 20 deletions, 9 devices: the memory grew by ${grown.toFixed(1)} MB`,
  );
  assert.ok(grown < 2, `the covers kept ${grown.toFixed(1)} MB`);
  assert.equal(r.covers(), 10);
});

test("a channel's deletion lets go its index", async () => {
  const r = await room();
  for (let i = 0; i < 3; i++)
    r.say(r.alice.first, { name: numbered(i), ...(i > 0 && { re: r.at(0) }) });
  r.del([]);
  const named = { ...r.at(9), sender: r.alice.first.id, re: r.at(0) };
  assert.equal(r.index().add(named), 0, "the first row of an empty index");
});

test("a deletion reads the records it erases and no other, however many the journal holds", async () => {
  const asked = async (messages: number) => {
    const r = await room();
    for (let i = 0; i < messages; i++) r.say(r.alice.first, { name: numbered(i) });
    r.say(r.alice.first, { name: numbered(messages), re: r.at(3) });
    const lengths = [3, messages].map((n) => {
      const at = entries(r.journal()).filter((p) => p.kind === MESSAGE)[n];
      return at?.length ?? Number.NaN;
    });
    const reads: number[] = [];
    const real = fs.readSync;
    const reading = mock.method(fs, "readSync", ((
      ...args: [number, Uint8Array, number, number, number]
    ) => {
      reads.push(args[3]);
      return real(...args);
    }) as typeof real);
    syncBuiltinESMExports();
    try {
      assert.equal(r.del([r.at(3)]).length, 2);
    } finally {
      reading.mock.restore();
      syncBuiltinESMExports();
    }
    assert.deepEqual(reads, lengths, `${messages} messages`);
  };
  await asked(20);
  await asked(400);
});

/**
 * One sequence of messages, deletions, devices added and removed, rewrites of the journal and starts, each answer and each erase
 * compared to a plain closure kept for each deletion, asked in order, and then to the set of erased names. A rewrite goes on between the
 * steps, and a start stops it where it is. Returns the codes seen, and whether a start found an erased item whole.
 */
async function compared(seed: number): Promise<{ codes: Set<number>; stopped: boolean }> {
  const rand = seeded(seed);
  const r = await room();
  const bot = r.join(keyed("bot"));
  const active = [r.alice.first, bot];
  // The devices added later exist from the start, so that a message may name one before its log does.
  const later = [keyed(), keyed("bot"), keyed()];
  const all = [...active, ...later];
  const named = new Set(active.map((k) => idKey(k.id)));
  // Who an epoch's check knows: the devices active under its generation, those added after it included (keys design 5).
  let generation = 0;
  const known = () => ({
    ...r.epoch(),
    generation,
    devices: new Set(active.map((k) => idKey(k.id))),
  });
  const epochs = [known()];
  // Few names: two copies of one name occur, in threads of their own.
  const names = Array.from({ length: 7 }, (_, i) => numbered(40 + i));
  const refs = all.flatMap((k) => names.map((name) => ({ device: k.id, name })));
  const any = () => rand.pick(refs);
  const own = (h: MessageHeader) => refKey({ device: h.sender, name: h.name });

  const held: (MessageHeader & { position: number; erased?: boolean })[] = [];
  const deletions: {
    targets: Reference[];
    mine: (sender: Bytes) => boolean;
    closure: PlainCovered;
  }[] = [];
  // The names of the erased messages and refused arrivals, each with the threads it has (none for a refused one).
  const erased = new Map<string, Set<string>>();
  const erasedName = (h: MessageHeader, thread?: string) => {
    const threads = erased.get(own(h)) ?? new Set<string>();
    erased.set(own(h), thread === undefined ? threads : threads.add(thread));
  };
  const threadOf = (h: MessageHeader) =>
    h.thread ? refKey(h.thread) : h.re ? refKey(h.re) : own(h);
  const taken = (closure: PlainCovered) =>
    held
      .filter((h) => !h.erased && closure.covers(h))
      .map((h) => {
        h.erased = true;
        erasedName(h, threadOf(h));
        return h.position;
      });

  /** An item is served as a tombstone from its deletion on, and whole until then, wherever the rewrite is. */
  const served = (h: (typeof held)[number], where: string) => {
    const item = r.journal().read(h.position);
    assert.equal(item.kind, h.erased ? TOMBSTONE : MESSAGE, where);
    if (item.tombstone) assert.deepEqual(item.tombstone.header?.name, h.name, where);
  };

  const codes = new Set<number>();
  let stopped = false;
  for (let step = 0; step < 70; step++) {
    for (let n = rand.int(3); n > 0; n--) await tick();
    if (held.length > 0) served(rand.pick(held), `seed ${seed}, before step ${step}`);
    const where = `seed ${seed}, step ${step}`;
    const what = rand.int(100);
    if (what < 6 && later.length > 0) {
      const device = later.shift() as Keyed;
      r.join(device);
      active.push(device);
      named.add(idKey(device.id));
      for (const e of epochs) if (e.generation === generation) e.devices.add(idKey(device.id));
      epochs.push(known());
    } else if (what < 8 && active.length > 2) {
      const [device] = active.splice(2 + rand.int(active.length - 2), 1);
      r.remove(device as Keyed);
      generation++;
      epochs.push(known());
    } else if (what < 24) {
      const drawn = Array.from({ length: 1 + rand.int(2) }, any);
      const theirs = drawn.filter((m) => named.has(idKey(m.device)));
      const targets = [...new Map(theirs.map((m) => [refKey(m), m])).values()];
      if (targets.length === 0) continue;
      const devices = new Set(named);
      const mine = (sender: Bytes) => devices.has(idKey(sender));
      const closure = new PlainCovered(held, targets, mine);
      deletions.push({ targets, mine, closure });
      const want = taken(closure);
      assert.deepEqual(r.del(targets), ascending(want), where);
      if (rand.chance(0.8)) r.rewrite();
    } else if (what < 27) {
      // A start builds each closure again over what the journal holds, and the refusals are forgotten (case 22).
      erased.clear();
      for (const h of held) if (h.erased) erasedName(h, threadOf(h));
      const want = deletions.flatMap((d) => {
        d.closure = new PlainCovered(held, d.targets, d.mine);
        return taken(d.closure);
      });
      const before = held.filter((h) => h.erased).map((h) => h.position);
      const start = await r.start();
      const again = before.filter((p) => start.whole.has(p) && !want.includes(p));
      if (again.length > 0) stopped = true;
      assert.deepEqual(start.erased, ascending([...want, ...again]), where);
    } else {
      const sender = rand.pick(active);
      const current = epochs.at(-1) as (typeof epochs)[number];
      const into = rand.chance(0.05) ? rand.pick(epochs) : current;
      const sent = r.say(
        sender,
        {
          name: rand.pick(names),
          ...(rand.chance(0.55) && { re: any() }),
          ...(rand.chance(0.25) && { thread: any() }),
        },
        into,
      );
      const h = sent.header;
      let want: number = into === current ? 0 : Code.ended;
      // An epoch that does not know the sender says nothing of the message, so no closure is asked.
      if (into.devices.has(idKey(sender.id))) {
        const threads = h.re && erased.get(refKey(h.re));
        const answers = threads && (threads.size === 0 || threads.has(threadOf(h)));
        if (deletions.some((d) => d.closure.covers(h))) want = Code.deleted;
        else if (answers || (h.thread && erased.has(refKey(h.thread)))) {
          erasedName(h);
          want = Code.deleted;
        }
      }
      assert.equal(sent.code, want, where);
      if (want === 0) held.push({ ...h, position: sent.position });
      codes.add(want);
    }
  }
  await r.rewritten();
  for (const h of held) served(h, `seed ${seed}, at the end`);
  const { whole } = await r.start();
  assert.deepEqual(
    [...whole],
    held.filter((h) => !h.erased || whole.has(h.position)).map((h) => h.position),
    `seed ${seed}: the file holds each message that stays`,
  );
  assert.equal(
    held.some((h) => h.erased && whole.has(h.position)),
    false,
    "and none erased",
  );
  return { codes, stopped };
}

test("the relay answers and erases as one closure for each deletion does, over 60 seeded sequences", async () => {
  const codes = new Set<number>();
  let stopped = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const run = await compared(seed);
    for (const code of run.codes) codes.add(code);
    if (run.stopped) stopped += 1;
  }
  assert.ok(stopped >= 5, `${stopped} of the sequences stop before the bytes are gone`);
  assert.deepEqual(
    ascending(codes),
    [0, Code.ended, Code.deleted],
    "the sequences reach each answer",
  );
});

test("two deletions with a device added between them are judged each by the devices of its own place", async () => {
  const r = await room();
  r.del([r.at(50)]);
  const mac = r.join();
  r.del([r.at(51)]);
  const first = r.say(mac, { name: numbered(60), re: r.at(50) }).code;
  const second = r.say(mac, { name: numbered(61), re: r.at(51) }).code;
  assert.deepEqual([first, second], [0, Code.deleted]);
});

test("a refused arrival joins the closure of the first deletion that covers it, and no later one", async () => {
  const r = await room();
  r.del([r.at(50)]);
  const mac = r.join();
  r.del([r.at(50)]);
  const hers = r.say(r.alice.first, { name: numbered(60), re: r.at(50) }).code;
  const macs = r.say(mac, { name: numbered(61), re: r.at(60) }).code;
  assert.deepEqual([hers, macs], [Code.deleted, 0]);
});

test("a deletion walks alone: it erases what the sequence holds, and only what it covers itself", async () => {
  const r = await room();
  r.del([r.at(50)]);
  const h = r.say(r.alice.first, { name: numbered(60), re: r.at(61) });
  const n = r.say(r.alice.first, { name: numbered(61), re: r.at(50) });
  assert.deepEqual([h.code, n.code], [0, Code.deleted]);
  assert.deepEqual(r.del([r.at(52)]), [], "a name an earlier closure holds ties nothing to it");
  assert.deepEqual(r.del([r.at(61)]), [h.position], "and stops no later walk");
  // What answers the erased one carries its thread, as every item whose `re` names a non-root does (messages design 8).
  const late = { name: numbered(62), re: r.at(60), thread: r.at(61) };
  assert.equal(r.say(r.alice.first, late).code, Code.deleted);
});

test("two persons whose logs are of one length keep a cover each", async () => {
  const r = await room();
  const bob = secondPerson(r.w.journal);
  await r.start();
  admit(r.seq(), r.w.channel, r.alice, bob);
  const epoch = r.open([r.alice, bob]);
  const bobs = { device: bob.first.id, name: numbered(50) };
  r.del([r.at(50)]);
  r.del([bobs], bob);
  const hers = r.say(r.alice.first, { name: numbered(60), re: r.at(50) }, epoch).code;
  const his = r.say(bob.first, { name: numbered(60), re: bobs }, epoch, bob).code;
  assert.deepEqual([hers, his], [Code.deleted, Code.deleted]);
});
