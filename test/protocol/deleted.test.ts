/**
 * What a device holds of the deletions it read (`Deleted`, deletion design 3.6), without a reading around it:
 * the sweep's candidates are asked again when a caller's `covers` grows a closure.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Deleted, type Fed } from "../../src/protocol/deleted.ts";
import type { Held } from "../../src/protocol/deletion.ts";
import { head } from "../../src/protocol/items.ts";
import type { Reference } from "../../src/protocol/messages.ts";
import { dropCovered, type OutboxItem } from "../../src/protocol/outbox.ts";
import { fill } from "../relay/world.ts";
import { seeded } from "./plain-closure.ts";

const channel = fill(1, 32);
const alice = fill(2, 32);
const bot = fill(3, 32);
const ref = (device: Uint8Array, n: number): Reference => ({ device, name: fill(n, 16) });

test("a row made covered by a thread a caller names is asked again, so its answer of its own is owed [unit 3 row 13]", () => {
  const deleted = new Deleted([]);
  const root = ref(alice, 1);
  const outside = ref(alice, 2); // read with no `re` and no thread
  const answer = ref(bot, 3); // the bot's own, naming it
  deleted.note(channel, { sender: outside.device, name: outside.name });
  deleted.note(channel, { sender: answer.device, name: answer.name, re: outside }, true);
  deleted.add(
    channel,
    {
      channel,
      signerPerson: alice,
      signer: alice,
      name: fill(8, 16),
      scope: "messages",
      targets: [root],
    },
    () => true,
  );
  assert.deepEqual(deleted.owed(channel), [], "nothing covers the answer yet");
  // The outbox of the device finds `outside` is in the deleted thread.
  assert.equal(deleted.covers(channel, { sender: outside.device, name: outside.name }, root), true);
  assert.deepEqual(deleted.owed(channel), [answer]);
});

// The sweep skips a row none of whose names starts as a covered one does: each of the two must be asked.
for (const [what, row, thread] of [
  ["its re", ref(bot, 2), undefined],
  ["its thread", ref(alice, 9), ref(bot, 2)],
] as const)
  test(`an own message read before a dropped line of the outbox that it names by ${what} is owed`, () => {
    const deleted = new Deleted([]);
    const [root, line, own] = [ref(alice, 1), ref(bot, 2), ref(bot, 3)];
    deleted.note(channel, { sender: own.device, name: own.name, re: row }, true, thread);
    deleted.add(
      channel,
      {
        channel,
        signerPerson: alice,
        signer: alice,
        name: fill(8, 16),
        scope: "messages",
        targets: [root],
      },
      () => true,
    );
    assert.deepEqual(deleted.owed(channel), []);
    assert.equal(deleted.covers(channel, { sender: line.device, name: line.name, re: root }), true);
    assert.deepEqual(deleted.owed(channel), [own]);
  });

test("a name kept twice is fed once, and a channel deleted whole drops the names fed in it [unit 3 row 19]", () => {
  const fed: Fed[] = [];
  const deleted = new Deleted(fed);
  const other = fill(5, 32);
  const name = ref(bot, 4);
  deleted.keep(channel, name);
  deleted.keep(channel, name);
  deleted.keep(other, name);
  assert.equal(fed.length, 2, "once per channel and name");
  deleted.note(channel, { sender: alice, name: fill(6, 16), re: ref(alice, 9) });
  deleted.add(
    channel,
    {
      channel,
      signerPerson: alice,
      signer: alice,
      name: fill(8, 16),
      scope: "channel",
      targets: [],
    },
    () => true,
  );
  assert.deepEqual(
    fed.map((f) => f.channel),
    [other],
    "only the other channel's name stays",
  );
});

test("a deletion held outlives a reset, covers what is read as a deletion read does, and never takes a deletion of the outbox with a whole channel [deletion 3.8, D7]", () => {
  const deleted = new Deleted([]);
  const root = ref(alice, 1);
  const part = ref(bot, 2);
  const made = (scope: "messages" | "channel") => ({
    channel,
    signerPerson: alice,
    signer: alice,
    name: fill(8, 16),
    scope,
    targets: scope === "messages" ? [root] : [],
  });
  deleted.hold(channel, made("messages"), () => true);
  deleted.note(channel, { sender: part.device, name: part.name, re: root });
  assert.deepEqual(
    deleted.members(channel, fill(8, 16)),
    [root, part],
    "the closure of a held deletion is told",
  );
  deleted.reset(); // another incarnation: what was read is forgotten, what was made here is not
  assert.equal(deleted.has(channel), true);
  assert.equal(deleted.covers(channel, { sender: root.device, name: root.name }), true);
  assert.equal(deleted.covers(channel, { sender: part.device, name: part.name, re: root }), true);
  const other = fill(9, 32);
  deleted.hold(other, made("channel"), () => true);
  deleted.reset();
  assert.equal(
    deleted.covers(other, { sender: bot, name: fill(5, 16) }),
    true,
    "a whole channel hides what is read",
  );
  assert.equal(deleted.deleted(other), false, "and is no deletion read: it is not a channel's end");
});

test("a channel deleted whole keeps no name fed in it, and a name offered after it is not kept [unit 4 row 9]", () => {
  const fed: Fed[] = [];
  const deleted = new Deleted(fed);
  deleted.add(
    channel,
    {
      channel,
      signerPerson: alice,
      signer: alice,
      name: fill(8, 16),
      scope: "channel",
      targets: [],
    },
    () => true,
  );
  deleted.keep(channel, ref(bot, 4));
  assert.deepEqual(fed, []);
});

test("a deletion held is released by name: what it hid is shown again, and it never covers a tombstone [unit 4 rows 3 and 4]", () => {
  const deleted = new Deleted([]);
  const target = ref(alice, 1);
  const d = {
    channel,
    signerPerson: alice,
    signer: alice,
    name: fill(8, 16),
    scope: "messages" as const,
    targets: [target],
  };
  deleted.hold(channel, d, () => true);
  const row = { sender: target.device, name: target.name };
  assert.equal(deleted.covers(channel, row), true, "held: it hides");
  assert.equal(
    deleted.covers(channel, row, undefined, true),
    false,
    "but no tombstone rests on it",
  );
  deleted.reset();
  assert.equal(deleted.covers(channel, row), true, "a reset keeps what is held");
  deleted.release(channel, d.name);
  assert.equal(deleted.covers(channel, row), false, "released: it hides nothing");
  deleted.reset();
  assert.equal(deleted.covers(channel, row), false, "and a reset does not bring it back");
});

test("`taken` moves whenever more is dropped, by each way a closure grows, never goes back and rests otherwise", () => {
  const deleted = new Deleted([]);
  const [root, line, outside, fed] = [ref(alice, 1), ref(bot, 2), ref(alice, 3), ref(alice, 4)];
  const row = (m: Reference, re?: Reference): Held => ({
    sender: m.device,
    name: m.name,
    ...(re && { re }),
  });
  let at = deleted.taken;
  const moves = (act: () => void) => {
    const before = at;
    act();
    at = deleted.taken;
    assert.ok(at >= before, "never back");
    return at > before;
  };
  const d = { channel, signerPerson: alice, signer: alice, name: fill(8, 16) };
  const read = () => deleted.add(channel, { ...d, scope: "messages", targets: [root] }, () => true);
  assert.equal(
    moves(() => deleted.note(channel, row(root))),
    false,
    "no deletion is read",
  );
  assert.equal(moves(read), true, "a deletion read");
  assert.equal(
    moves(() => deleted.note(channel, row(ref(alice, 9)))),
    false,
    "not covered",
  );
  assert.equal(
    moves(() => deleted.note(channel, row(line, root))),
    true,
    "a row read signed",
  );
  assert.equal(
    moves(() => deleted.covers(channel, row(outside), root)),
    true,
    "a row asked",
  );
  assert.equal(
    moves(() => deleted.covers(channel, row(outside), root)),
    false,
    "asked again",
  );
  assert.equal(
    moves(() => deleted.drops(channel, row(ref(alice, 5), root))),
    false,
    "feeds none",
  );
  assert.equal(
    moves(() => deleted.keep(channel, fed)),
    true,
    "a name fed",
  );
  assert.equal(
    moves(() => deleted.reset()),
    false,
  );
  assert.equal(moves(read), true, "the same deletion read again");
  assert.equal(
    moves(() => deleted.add(channel, { ...d, scope: "channel", targets: [] }, () => true)),
    true,
    "the channel deleted",
  );
});

test("after a start, a part answering a reply whose chain to the deleted message runs through tombstones is covered by the judge closure, not by the one that decides what is dropped [tombstone headers, 3.6 point 2]", () => {
  const thread = ref(alice, 10); // the root, which stays: what names the deleted reply by `re` goes with it
  const prompt = ref(alice, 11);
  const reply = ref(bot, 12);
  const next = ref(bot, 13);
  const deleted = new Deleted([]);
  // Read after the start: the request and the owner's reply are tombstones, whose headers no one signed.
  deleted.noteTombstone(channel, { sender: reply.device, name: reply.name, re: prompt, thread });
  deleted.noteTombstone(channel, { sender: next.device, name: next.name, re: reply, thread });
  deleted.add(
    channel,
    {
      channel,
      signerPerson: alice,
      signer: alice,
      name: fill(15, 16),
      scope: "messages",
      targets: [prompt],
    },
    () => true,
  );
  const part: OutboxItem = {
    name: fill(14, 16),
    ...head("piece"),
    re: next,
    thread,
    content: "{}",
    files: [],
  };
  const { kept } = dropCovered(deleted, channel, bot, [part]);
  assert.equal(kept.length, 1, "the closure that decides what is dropped does not take it");
  const held = { sender: bot, name: part.name, re: part.re, thread };
  assert.equal(deleted.covers(channel, held, undefined, true), true, "the judge closure does");
  assert.equal(
    deleted.covers(channel, held),
    false,
    "and asking the judge fed nothing to the other",
  );
});

test("the relay's closure grows over tombstone headers, so the bot owes no deletion of a line the relay erased through one [tombstone headers, review row 5]", () => {
  const thread = ref(alice, 20);
  const prompt = ref(alice, 21);
  const reply = ref(alice, 22); // a tombstone: the relay erased it as a reply to the deleted message
  const line = ref(bot, 23); // the bot's own line, naming that reply
  const owed = (tombstone: boolean) => {
    const deleted = new Deleted([]);
    deleted.keep(channel, reply); // dropped from the outbox once: what covers it here without the relay's header
    deleted.note(channel, { sender: line.device, name: line.name, re: reply }, true, thread);
    if (tombstone)
      deleted.noteTombstone(channel, {
        sender: reply.device,
        name: reply.name,
        re: prompt,
        thread,
      });
    deleted.add(channel, { ...made([prompt]), name: fill(25, 16) }, () => true);
    return deleted.owed(channel);
  };
  assert.deepEqual(owed(false), [line], "control: with no tombstone the relay's closure misses it");
  assert.deepEqual(owed(true), [], "the relay's closure took it, which is all that is owed");
});

const made = (targets: Reference[]) => ({
  channel,
  signerPerson: alice,
  signer: alice,
  name: fill(8, 16),
  scope: "messages" as const,
  targets,
});

test("the relay's model reads the thread: an own row of a covered thread is not owed, and one that names a fed name outside it is [12.6, X16]", () => {
  const fed: Fed[] = [];
  const deleted = new Deleted(fed);
  const root = ref(alice, 1);
  const inThread = ref(bot, 2); // no `re`: only its thread covers it
  const residual = ref(bot, 3);
  const dropped = ref(bot, 4); // a name fed from an outbox the relay never held
  deleted.keep(channel, dropped);
  deleted.note(channel, { sender: inThread.device, name: inThread.name }, true, root);
  deleted.note(channel, { sender: residual.device, name: residual.name, re: dropped }, true);
  deleted.add(channel, made([root]), () => true);
  assert.deepEqual(deleted.owed(channel), [residual]);
});

test("another person's row in a deleted thread is not covered, and is no row of the person's to owe [12.4]", () => {
  const deleted = new Deleted([]);
  const root = ref(alice, 1);
  const theirs = ref(fill(9, 32), 2);
  const mine = (sender: Uint8Array) => sender[0] !== 9;
  deleted.add(channel, made([root]), mine);
  const row = { sender: theirs.device, name: theirs.name };
  assert.equal(
    deleted.covers(channel, row, root),
    false,
    "named by the caller, as the outbox does",
  );
  deleted.note(channel, { ...row }, false, root);
  assert.equal(deleted.covers(channel, row), false, "noted with its thread");
});

test("a tombstone that keeps a thread and no `re` is noted: the judge covers it, and what names it after [12.3]", () => {
  const deleted = new Deleted([]);
  const root = ref(alice, 1);
  const line = ref(bot, 2);
  deleted.noteTombstone(channel, { sender: line.device, name: line.name, thread: root });
  deleted.add(channel, made([root]), () => true);
  const next = ref(alice, 3);
  assert.equal(
    deleted.covers(channel, { sender: next.device, name: next.name, re: line }, undefined, true),
    true,
    "a reply to it is covered through the tombstone, whose thread the closure was grown over",
  );
  const held = { sender: line.device, name: line.name, thread: root };
  assert.equal(deleted.covers(channel, held, undefined, true), true, "the judge reads its thread");
  assert.equal(
    deleted.covers(
      channel,
      { sender: bot, name: fill(5, 16), thread: ref(alice, 9) },
      undefined,
      true,
    ),
    false,
    "another thread is not covered",
  );
});

test("a row read signed that grows a closure walks to the rows read before it that name it, asks the own rows again, and lists its deletion once as grown (stub headers design 2.3)", () => {
  const owedAfter = (order: "older-first" | "newer-first") => {
    const fed: Fed[] = [{ channel, device: bot, name: fill(5, 16) }]; // an outbox item a deletion covered, dropped and fed
    const deleted = new Deleted(fed);
    deleted.add(
      channel,
      {
        channel,
        signerPerson: alice,
        signer: alice,
        name: fill(8, 16),
        scope: "messages",
        targets: [ref(alice, 9)],
      },
      () => true,
    );
    const thread = ref(alice, 30); // a thread nothing deletes, which the two share
    const w = { sender: bot, name: fill(6, 16), re: ref(bot, 5), thread }; // answers the fed name: not the relay's closure's
    const v = { sender: bot, name: fill(7, 16), re: ref(bot, 6), thread }; // answers w
    for (const row of order === "older-first" ? [w, v] : [v, w]) {
      deleted.note(channel, row, true);
      deleted.owed(channel); // a rest between two gots runs the sweep
    }
    return {
      owed: deleted.owed(channel).map((r) => r.name[0]),
      members: deleted.members(channel, fill(8, 16)).map((r) => r.name[0]),
      grown: deleted.grown().map((g) => g.name[0]),
      again: deleted.grown(),
    };
  };
  for (const order of ["older-first", "newer-first"] as const) {
    const { owed, members, grown, again } = owedAfter(order);
    assert.deepEqual(owed.sort(), [6, 7], order);
    assert.deepEqual(
      members.sort(),
      [6, 7, 9],
      `${order}: the fed name is no member the screens drop`,
    );
    assert.deepEqual(grown, [8], `${order}: listed once`);
    assert.deepEqual(again, [], `${order}: emptied by the call`);
  }
});

test("a stub's header grows the judge's and the relay's closures and what is hidden, never the closure that decides nor the sweep's rows (stub headers design 2.1, messages design 8)", () => {
  const deleted = new Deleted([]);
  deleted.add(
    channel,
    {
      channel,
      signerPerson: alice,
      signer: alice,
      name: fill(8, 16),
      scope: "messages",
      targets: [ref(alice, 1)],
    },
    () => true,
  );
  const stub = { sender: bot, name: fill(2, 16), re: ref(alice, 1) };
  deleted.noteStub(channel, stub);
  deleted.noteStub(channel, { sender: bot, name: fill(3, 16), re: ref(bot, 2) });
  const after = { sender: bot, name: fill(4, 16), re: ref(bot, 3) };
  assert.equal(deleted.covers(channel, after), false, "the deciding closure holds no stub");
  assert.equal(deleted.covers(channel, after, undefined, true), true, "the judge's does");
  assert.deepEqual(
    deleted.members(channel, fill(8, 16)).map((r) => r.name[0]),
    [1, 2],
    "hidden: the screens drop it, but for the line that says no thread",
  );
  assert.deepEqual(
    deleted.grown().map((g) => g.name[0]),
    [8],
  );
  assert.deepEqual(deleted.owed(channel), []);
});

/** A deletion of `targets`, as `Deleted.add` takes it. */
const deletionOfTargets = (targets: Reference[]) => ({
  channel,
  signerPerson: alice,
  signer: alice,
  name: fill(8, 16),
  scope: "messages" as const,
  targets,
});
const mine = () => true;

test("a deleted reply whose chain runs through a stub is hidden, as through a tombstone, and nothing is dropped by it (messages design 8)", () => {
  const deleted = new Deleted([]);
  deleted.add(channel, deletionOfTargets([ref(alice, 1)]), mine);
  const thread = ref(alice, 20); // the thread's root, which stays
  deleted.noteStub(channel, { sender: bot, name: fill(2, 16), re: ref(alice, 1), thread });
  const closing = { sender: bot, name: fill(3, 16), re: ref(bot, 2), thread };
  deleted.note(channel, closing);
  assert.equal(deleted.hides(channel, closing), true);
  assert.equal(deleted.covers(channel, closing), false, "the closure that decides holds no stub");
});

test("a stub that a header read signed contradicts hides nothing once that header is read, whichever came first (messages design 8)", () => {
  const thread = ref(alice, 20); // the thread's root, which stays
  const stub = { sender: bot, name: fill(2, 16), re: ref(alice, 1), thread };
  const real = { sender: bot, name: fill(2, 16), thread };
  const after = { sender: bot, name: fill(3, 16), re: ref(bot, 2), thread };
  for (const signedFirst of [true, false]) {
    const deleted = new Deleted([]);
    deleted.add(channel, deletionOfTargets([ref(alice, 1)]), mine);
    deleted.note(channel, after);
    if (signedFirst) deleted.note(channel, real);
    deleted.noteStub(channel, stub);
    if (!signedFirst) deleted.note(channel, real);
    assert.equal(deleted.hides(channel, real), false, `signed first: ${signedFirst}`);
    assert.equal(deleted.hides(channel, after), false, `signed first: ${signedFirst}`);
  }
});

/** What `hides` says of `row` once `rows` were noted in this order, the deletion of `target` applied before the row at `at`. */
function hiddenAfter(rows: Held[], target: Reference, at: number, row: Held): boolean {
  const deleted = new Deleted([]);
  rows.forEach((each, i) => {
    if (i === at) deleted.add(channel, deletionOfTargets([target]), mine);
    deleted.note(channel, each);
  });
  if (at >= rows.length) deleted.add(channel, deletionOfTargets([target]), mine);
  return deleted.hides(channel, row);
}

/** Every order of `rows`, with the deletion applied at every place in it. */
function everyOrder(rows: Held[]): { order: Held[]; at: number }[] {
  const orders = (list: Held[]): Held[][] =>
    list.length < 2
      ? [list]
      : list.flatMap((one, i) => orders(list.toSpliced(i, 1)).map((rest) => [one, ...rest]));
  return orders(rows).flatMap((order) =>
    Array.from({ length: order.length + 1 }, (_, at) => ({ order, at })),
  );
}

test("whether an `re` of another thread is covered does not depend on the order the headers are read in (messages design 8)", () => {
  const [one, two] = [ref(alice, 40), ref(alice, 41)];
  // A name used twice, the deleted one: its second header says the thread of what names it.
  const first = { sender: bot, name: fill(5, 16), thread: one };
  const second = { sender: bot, name: fill(5, 16), thread: two };
  const reply = { sender: bot, name: fill(6, 16), re: ref(bot, 5), thread: two };
  for (const { order, at } of everyOrder([first, second, reply]))
    assert.equal(
      hiddenAfter(order, ref(bot, 5), at, reply),
      true,
      `twice: ${order.map((r) => (r === first ? 1 : r === second ? 2 : 3))} at ${at}`,
    );
  // One header alone, of another thread: what names it was followed only while no header was held.
  for (const { order, at } of everyOrder([first, reply]))
    assert.equal(
      hiddenAfter(order, ref(bot, 5), at, reply),
      false,
      `once: ${order.map((r) => (r === first ? 1 : 3))} at ${at}`,
    );
});

test("closures fed row by row, stubs and tombstones among them, end as closures built once over the same rows", () => {
  const rand = seeded(729);
  const people = [alice, bot];
  const some = () => ref(rand.pick(people), 10 + rand.int(5));
  const names = (rows: Reference[]) => rows.map((r) => `${r.device[0]}.${r.name[0]}`).sort();
  for (let round = 0; round < 3000; round++) {
    const roots = [ref(alice, 40), ref(alice, 41)];
    const rows = Array.from({ length: 1 + rand.int(8) }, () => {
      const { device: sender, name } = some();
      const row: Held = { sender, name };
      if (rand.chance(0.7)) row.re = some();
      if (rand.chance(0.6)) row.thread = rand.chance(0.7) ? rand.pick(roots) : some();
      const own = sender === bot && rand.chance(0.5);
      return { row, own, how: rand.pick(["signed", "signed", "stub", "tombstone"] as const) };
    });
    const target = some();
    const at = rand.int(rows.length + 1);
    const answers = (deletionAt: number, list: typeof rows) => {
      const deleted = new Deleted([]);
      const apply = () => deleted.add(channel, deletionOfTargets([target]), mine);
      list.forEach(({ row, own, how }, i) => {
        if (i === deletionAt) apply();
        if (how === "stub") deleted.noteStub(channel, row);
        else if (how === "tombstone") deleted.noteTombstone(channel, row);
        else deleted.note(channel, row, own);
        if (rand.chance(0.2)) deleted.owed(channel); // a rest in between runs the sweep
      });
      if (deletionAt >= list.length) apply();
      const owed = names(deleted.owed(channel));
      return {
        of: rows.map(({ row }) => [
          deleted.covers(channel, row),
          deleted.hides(channel, row),
          deleted.covers(channel, row, undefined, true),
        ]),
        owed,
      };
    };
    const shown = JSON.stringify({ target: names([target]), at, rows }, (_, v) =>
      v instanceof Uint8Array ? v[0] : v,
    );
    assert.deepEqual(answers(at, rows).of, answers(rows.length, rows).of, `${round}: ${shown}`);
    const shuffled = rand.shuffle(rows);
    assert.deepEqual(answers(at, shuffled).of, answers(rows.length, rows).of, `${round}: ${shown}`);
  }
});

test("a relayed header of a name read signed, however it disagrees, walks no closure again", () => {
  const nm = (n: number) => {
    const name = new Uint8Array(16);
    new DataView(name.buffer).setUint32(4, n);
    return name;
  };
  const item = (n: number) => ({ device: bot, name: nm(n) });
  const deleted = new Deleted([]);
  const request = { channel, signerPerson: bot, signer: bot, name: nm(900_000) };
  deleted.add(channel, { ...request, scope: "messages", targets: [item(1)] }, () => true);
  deleted.note(channel, { sender: bot, name: nm(1) });
  for (let n = 2; n <= 10_000; n++)
    deleted.note(channel, { sender: bot, name: nm(n), re: item(n - 1) }, false, item(1));
  const start = performance.now();
  for (let n = 2; n < 302; n++)
    deleted.noteStub(channel, {
      sender: bot,
      name: nm(n),
      re: item(n - 1),
      thread: item(500_000 + n),
    });
  // Walking 10,000 names at each of 300 headers takes over 4 s; hearing none of them takes a few ms.
  assert.ok(performance.now() - start < 1500);
});

test("what is new to erase is asked of the deletion just read, though an earlier one of another device has its name", () => {
  const deleted = new Deleted([]);
  const [first, second] = [ref(alice, 1), ref(alice, 2)];
  deleted.add(channel, deletionOfTargets([first]), mine);
  deleted.add(channel, { ...deletionOfTargets([second]), signer: bot }, mine);
  const newly = deleted.newlyDrops(channel, fill(8, 16));
  const of = (r: Reference) => newly({ sender: r.device, name: r.name });
  assert.deepEqual([of(first), of(second)], [false, true]);
});
