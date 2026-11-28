/**
 * What a device holds of the deletions it read (`Deleted`, deletion design 3.6), without a reading around it:
 * the sweep's candidates are asked again when a caller's `covers` grows a closure.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Deleted, type Fed } from "../../src/protocol/deleted.ts";
import type { Reference } from "../../src/protocol/messages.ts";
import { platform } from "../relay/support.ts";
import { fill } from "../relay/world.ts";

const channel = fill(1, 32);
const alice = fill(2, 32);
const bot = fill(3, 32);
const ref = (device: Uint8Array, n: number): Reference => ({ device, name: fill(n, 16) });

test("a row made covered by a thread a caller names is asked again, so its answer of its own is owed [unit 3 row 13]", () => {
  const deleted = new Deleted(platform, []);
  const root = ref(alice, 1);
  const outside = ref(alice, 2); // read with a `re` that no deletion covers, and no thread
  const answer = ref(bot, 3); // the bot's own, naming it
  deleted.note(channel, { sender: outside.device, name: outside.name, re: ref(alice, 9) });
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

test("a name kept twice is fed once, and a channel deleted whole drops the names fed in it [unit 3 row 19]", () => {
  const fed: Fed[] = [];
  const deleted = new Deleted(platform, fed);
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
  const deleted = new Deleted(platform, []);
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
  const deleted = new Deleted(platform, fed);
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
  const deleted = new Deleted(platform, []);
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
