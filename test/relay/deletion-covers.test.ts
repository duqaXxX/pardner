/**
 * What the relay keeps of its deletions (issue #640): one closure for each channel, signing person and length of her
 * device log, holding names and no index of the channel, and none for a deleted channel. Its answers and what it erases
 * are those of one closure for each deletion, the plain one of deletion design 3.2.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { idKey, type LoggedEntry } from "../../src/protocol/device-log.ts";
import { refKey } from "../../src/protocol/device-reader.ts";
import {
  answerName,
  decodeMessage,
  type MessageHeader,
  type Reference,
} from "../../src/protocol/messages.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import { erase } from "../../src/relay/erase.ts";
import { Code } from "../../src/relay/sequence.ts";
import { PlainCovered, seeded } from "../protocol/plain-closure.ts";
import { heapUsed } from "../support/heap.ts";
import { DELETION, EPOCH, MESSAGE } from "./deletion-world.ts";
import { filesOf } from "./session.ts";
import { platform } from "./support.ts";
import {
  admit,
  channelled,
  DEVICE,
  epochEntry,
  type Keyed,
  keyed,
  message,
  type Person,
  secondPerson,
  signedDeletion,
} from "./world.ts";

/** The journal's kind of an erased record. */
const TOMBSTONE = 5;

/** A name for each number, past the 256 that `fill` gives. */
const numbered = (n: number) => {
  const name = new Uint8Array(16);
  new DataView(name.buffer).setUint32(0, n);
  return name;
};
const ascending = (positions: Iterable<number>) => [...positions].sort((a, b) => a - b);

/** Alice's channel on the relay as it stands since the last start, with the messages, deletions and devices a test adds. */
async function room() {
  const w = await channelled();
  const alice = w.alice;
  let relay = { seq: w.seq, journal: w.journal };
  let files = await filesOf(w);
  let counter = 0;
  let deletions = 0;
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
    const before = relay.journal.placed.map((p) => p.kind);
    erase(files);
    return relay.journal.placed.flatMap((p, i) =>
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
    /** The relay started again over what it wrote, and the erase a start runs. */
    async start() {
      await w.flush();
      relay = await w.restart();
      files = await filesOf({ ...w, ...relay });
      return erased();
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

// The relay keeps a few hundred bytes for a deletion, and one index of the channel takes about 1 MB in the first run, where
// a relay that kept one for each deletion grows by hundreds. No test runs between the two readings: nothing there waits.
test("the heap does not grow by an index of the channel for each deletion", async (t) => {
  const r = await room();
  for (let i = 0; i < 400; i++)
    assert.equal(
      r.say(r.alice.first, { name: numbered(i), ...(i > 0 && { thread: r.at(0) }) }).code,
      0,
    );
  const before = heapUsed();
  for (let i = 1; i <= 300; i++) r.del([r.at(i)]);
  const grown = (heapUsed() - before) / 1e6;
  t.diagnostic(`400 messages, 300 deletions: the heap grew by ${grown.toFixed(1)} MB`);
  assert.ok(grown < 30, `300 deletions kept ${grown.toFixed(1)} MB`);
});

// The bound stands between the two figures measured on 2026-12-24: the heap grows by -4.1 to 1.0 MB on this code, and by
// 9.2 to 14.2 MB with one index of the channel kept.
test("a cover holds no index of the channel: with a cover for each of ten log lengths the heap does not grow by one", async (t) => {
  const r = await room();
  for (let i = 0; i < 4000; i++)
    assert.equal(
      r.say(r.alice.first, { name: numbered(i), ...(i > 0 && { thread: r.at(0) }) }).code,
      0,
    );
  const before = heapUsed();
  for (let i = 0; i < 20; i++) {
    if (i > 0 && i % 2 === 0) r.join();
    r.del([r.at(i + 1)]);
  }
  const grown = (heapUsed() - before) / 1e6;
  t.diagnostic(`4,000 messages, 20 deletions, 9 devices: the heap grew by ${grown.toFixed(1)} MB`);
  assert.ok(grown < 5, `the covers kept ${grown.toFixed(1)} MB`);
  assert.equal(r.covers(), 10);
});

/**
 * One sequence of messages, deletions, devices added and removed and starts, each answer and each erase compared to a
 * plain closure kept for each deletion, asked in order, and then to the set of erased names. Returns the codes seen.
 */
async function compared(seed: number): Promise<Set<number>> {
  const rand = seeded(seed);
  const r = await room();
  const bot = r.join(keyed("bot"));
  const active = [r.alice.first, bot];
  // The devices added later exist from the start, so that a message may name one before its log does.
  const later = [keyed(), keyed("bot"), keyed()];
  const all = [...active, ...later];
  const named = new Set(active.map((k) => idKey(k.id)));
  const known = () => ({ ...r.epoch(), devices: new Set(active.map((k) => idKey(k.id))) });
  const epochs = [known()];
  // Few names, and the answers' names of some of them: two copies of one name occur.
  const names = Array.from({ length: 7 }, (_, i) => numbered(40 + i));
  const refs = all.flatMap((k) => names.map((name) => ({ device: k.id, name })));
  const answers = refs.slice(0, 14).map((m) => answerName(platform, m));
  const any = () =>
    rand.chance(0.25) ? { device: rand.pick(all).id, name: rand.pick(answers) } : rand.pick(refs);
  const own = (h: MessageHeader) => refKey({ device: h.sender, name: h.name });

  const held: (MessageHeader & { position: number; erased?: boolean })[] = [];
  const deletions: {
    targets: Reference[];
    mine: (sender: Bytes) => boolean;
    closure: PlainCovered;
  }[] = [];
  let erased = new Set<string>();
  const taken = (closure: PlainCovered) =>
    held
      .filter((h) => !h.erased && closure.covers(h))
      .map((h) => {
        h.erased = true;
        erased.add(own(h));
        return h.position;
      });

  const codes = new Set<number>();
  for (let step = 0; step < 70; step++) {
    const where = `seed ${seed}, step ${step}`;
    const what = rand.int(100);
    if (what < 6 && later.length > 0) {
      const device = later.shift() as Keyed;
      r.join(device);
      active.push(device);
      named.add(idKey(device.id));
      epochs.push(known());
    } else if (what < 8 && active.length > 2) {
      const [device] = active.splice(2 + rand.int(active.length - 2), 1);
      r.remove(device as Keyed);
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
    } else if (what < 27) {
      // A start builds each closure again over what the journal holds, and the refusals are forgotten (case 22).
      erased = new Set(held.filter((h) => h.erased).map(own));
      const want = deletions.flatMap((d) => {
        d.closure = new PlainCovered(held, d.targets, d.mine);
        return taken(d.closure);
      });
      assert.deepEqual(await r.start(), ascending(want), where);
    } else {
      const sender = rand.pick(active);
      const current = epochs.at(-1) as (typeof epochs)[number];
      const into = rand.chance(0.05) ? rand.pick(epochs) : current;
      const sent = r.say(
        sender,
        {
          name: rand.chance(0.2) ? rand.pick(answers) : rand.pick(names),
          ...(rand.chance(0.55) && { re: any() }),
          ...(rand.chance(0.25) && { thread: any() }),
        },
        into,
      );
      const h = sent.header;
      let want: number = into === current ? 0 : Code.ended;
      // An epoch that does not know the sender says nothing of the message, so no closure is asked.
      if (into.devices.has(idKey(sender.id))) {
        if (deletions.some((d) => d.closure.covers(h))) want = Code.deleted;
        else if ([h.re, h.thread].some((m) => m && erased.has(refKey(m)))) {
          erased.add(own(h));
          want = Code.deleted;
        }
      }
      assert.equal(sent.code, want, where);
      if (want === 0) held.push({ ...h, position: sent.position });
      codes.add(want);
    }
  }
  return codes;
}

test("the relay answers and erases as one closure for each deletion does, over 60 seeded sequences", async () => {
  const codes = new Set<number>();
  for (let seed = 1; seed <= 60; seed++) {
    for (const code of await compared(seed)) codes.add(code);
  }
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
  assert.equal(r.say(r.alice.first, { name: numbered(62), re: r.at(60) }).code, Code.deleted);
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
