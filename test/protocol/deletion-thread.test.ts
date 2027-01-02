/**
 * A deletion stays inside the thread of what it names (messages design 8): the thread of an item is its `thread`,
 * else its `re`, else its own name. The closures of `Deleted` as the apps and the bots hold them, and what is
 * hidden beside them while a relay is at fault. A test named after one of the model's ends with ` [model]`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Deleted } from "../../src/protocol/deleted.ts";
import { ClosureIndex, Covered, type Held } from "../../src/protocol/deletion.ts";
import { refKey } from "../../src/protocol/device-reader.ts";
import type { Reference } from "../../src/protocol/messages.ts";
import { chainedTo, type OutboxItem } from "../../src/protocol/outbox.ts";
import { fill } from "../relay/world.ts";

const channel = fill(1, 32);
const alice = fill(2, 32);
const bot = fill(3, 32);
const ref = (device: Uint8Array, n: number): Reference => ({ device, name: fill(n, 16) });
const row = (at: Reference, over: { re?: Reference; thread?: Reference } = {}): Held => ({
  sender: at.device,
  name: at.name,
  ...over,
});
const own = () => true;

/** A thread rooted at `R`, a second prompt `P` of it, and its start `S`. */
const [R, P, S] = [ref(alice, 1), ref(alice, 2), ref(bot, 3)];
const U = ref(alice, 4); // the root of another thread
const thread = [row(R), row(P, { thread: R }), row(S, { re: P, thread: R })];

const closure = (rows: Held[], targets: Reference[]) =>
  new Covered(rows, targets, own).members().map(refKey).sort();
const keys = (...all: Reference[]) => all.map(refKey).sort();

test("design 8: an `re` is followed inside the thread of what it names, and a thread's root takes its thread", () => {
  const inside = ref(bot, 5);
  const outside = ref(bot, 6);
  const rows = [
    ...thread,
    row(inside, { re: S, thread: R }),
    row(outside, { re: S, thread: U }),
    row(U),
  ];
  assert.deepEqual(closure(rows, [P]), keys(P, S, inside), "one prompt");
  assert.deepEqual(closure(rows, [R]), keys(R, P, S, inside), "the thread's root");
});

test("design 8: an item with no `thread` is of the thread its `re` names, so a reply left without one is left behind", () => {
  const without = ref(bot, 5);
  assert.deepEqual(closure([...thread, row(without, { re: S })], [P]), keys(P, S));
  const root = ref(alice, 7);
  const start = ref(bot, 8);
  assert.deepEqual(closure([row(root), row(start, { re: root })], [root]), keys(root, start));
});

test("design 8: a name no header is held of is followed; a name in two threads is followed when any of them matches", () => {
  const namer = ref(bot, 5);
  assert.deepEqual(closure([row(namer, { re: P, thread: U })], [P]), keys(P, namer));
  const twice = [row(P, { thread: R }), row(P, { thread: U })];
  assert.deepEqual(closure([...twice, row(namer, { re: P, thread: U })], [P]), keys(P, namer));
  assert.deepEqual(closure([...twice, row(namer, { re: P, thread: S })], [P]), keys(P));
});

test("design 8: a header not read signed says no thread, so its `re` is followed; a walk that takes the relay's word reads it", () => {
  const namer = ref(bot, 5);
  const index = new ClosureIndex();
  index.add(row(P, { thread: R }), true);
  index.add(row(namer, { re: P, thread: U }));
  const device = new Covered(index, [P], own, { relayed: false });
  assert.deepEqual(device.members().map(refKey).sort(), keys(P, namer));
  const said = new Covered(index, [P], own, { said: true });
  assert.deepEqual(said.members().map(refKey).sort(), keys(P), "the relay's own rows are its word");
});

test("design 8: a stub whose `got` passed says its thread as the message does", () => {
  const namer = ref(bot, 5);
  const index = new ClosureIndex();
  index.add(row(P, { thread: R }), true);
  index.add(row(P, { thread: R }));
  index.add(row(namer, { re: P, thread: U }));
  assert.deepEqual(new Covered(index, [P], own, { relayed: false }).members().map(refKey), keys(P));
});

const deletion = (targets: Reference[]) => ({
  channel,
  signerPerson: alice,
  signer: alice,
  name: fill(9, 16),
  scope: "messages" as const,
  targets,
});

test("design 8: a write is refused for an `re` of its own thread alone", () => {
  const deleted = new Deleted([]);
  for (const h of thread) deleted.note(channel, h);
  deleted.add(channel, deletion([P]), own);
  assert.equal(deleted.refuses(channel, R, S), true, "the start of the deleted prompt");
  assert.equal(deleted.refuses(channel, U, S), false, "from another thread");
  assert.equal(deleted.refuses(channel, R), false, "the thread stands");
});

test("design 8: a deleted reply stays hidden when the relay is at fault: the tombstones say what the deletion covers [model]", () => {
  const deleted = new Deleted([]);
  const closing = ref(bot, 5);
  const elsewhere = ref(bot, 6);
  deleted.add(channel, deletion([P]), own);
  // A new device: the start is a tombstone, and the relay keeps the closing message of the deleted turn.
  deleted.noteTombstone(channel, row(S, { re: P, thread: R }));
  const kept = row(closing, { re: S, thread: R });
  deleted.note(channel, kept);
  deleted.note(channel, row(elsewhere, { re: S, thread: U }));
  assert.equal(
    deleted.covers(channel, kept),
    false,
    "nothing signed reaches it, so nothing drops it",
  );
  assert.equal(deleted.hides(channel, kept), true);
  assert.equal(deleted.covers(channel, kept), false, "hiding feeds nothing the device drops by");
  assert.equal(
    deleted.hides(channel, row(elsewhere, { re: S, thread: U })),
    false,
    "another thread than what it names: the relay keeps it, and so does the screen",
  );
  assert.deepEqual(
    deleted.members(channel, fill(9, 16)).map(refKey).sort(),
    keys(P, S, closing),
    "a screen drops what is hidden",
  );
});

test("design 8: what is hidden beside the closure is told to the screens as it grows", () => {
  const deleted = new Deleted([]);
  const closing = ref(bot, 5);
  deleted.add(channel, deletion([P]), own);
  deleted.noteTombstone(channel, row(S, { re: P, thread: R }));
  deleted.grown();
  deleted.note(channel, row(closing, { re: S, thread: R }));
  assert.deepEqual(
    deleted.grown().map((g) => g.name),
    [fill(9, 16)],
  );
});

const item = (n: number, over: { re?: Reference; thread?: Reference } = {}): OutboxItem => ({
  name: fill(n, 16),
  type: 1,
  topic: 0,
  closes: false,
  to: undefined,
  re: over.re,
  thread: over.thread,
  content: "{}",
  files: [],
});

test("design 8: the chain of an outbox item follows `re` inside its thread alone", () => {
  const first = item(10, { thread: R });
  const inside = item(11, { re: ref(alice, 10), thread: R });
  const outside = item(12, { re: ref(alice, 10), thread: U });
  const deeper = item(13, { re: ref(alice, 11), thread: R });
  assert.deepEqual(chainedTo([first, inside, outside, deeper], alice, first), [inside, deeper]);
});
