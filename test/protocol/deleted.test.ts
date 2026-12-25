/**
 * What a device holds of the deletions it read (`Deleted`, deletion design 3.6), without a reading around it:
 * the sweep's candidates are asked again when a caller's `covers` grows a closure.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Deleted, type Fed } from "../../src/protocol/deleted.ts";
import { answerName, type Reference } from "../../src/protocol/messages.ts";
import { dropCovered, type OutboxItem } from "../../src/protocol/outbox.ts";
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

// The sweep skips a row none of whose names starts as a covered one does: each of the three must be asked.
for (const [what, row, thread] of [
  ["its re", ref(bot, 2), undefined],
  ["its re's answer name", { device: alice, name: answerName(platform, ref(bot, 2)) }, undefined],
  ["its thread", ref(alice, 9), ref(bot, 2)],
] as const)
  test(`an own message read before a dropped line of the outbox that it names by ${what} is owed`, () => {
    const deleted = new Deleted(platform, []);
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

test("after a start, a part answering a reply whose chain to the deleted prompt runs through tombstones is covered by the judge closure, not by the one that decides what is dropped [tombstone headers, 3.6 point 2]", () => {
  const prompt = ref(alice, 11);
  const reply = ref(bot, 12);
  const next = ref(alice, 13);
  const deleted = new Deleted(platform, []);
  // Read after the start: the request and the owner's reply are tombstones, whose headers no one signed.
  deleted.noteTombstone(channel, { sender: reply.device, name: reply.name, re: prompt });
  deleted.noteTombstone(channel, { sender: next.device, name: next.name, re: reply });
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
    kind: 4,
    re: { device: bot, name: answerName(platform, next) },
    content: "{}",
    files: [],
  };
  const { kept } = dropCovered(deleted, channel, bot, [part]);
  assert.equal(kept.length, 1, "the closure that decides what is dropped does not take it");
  const held = { sender: bot, name: part.name, re: part.re };
  assert.equal(deleted.covers(channel, held, undefined, true), true, "the judge closure does");
  assert.equal(
    deleted.covers(channel, held),
    false,
    "and asking the judge fed nothing to the other",
  );
});

test("the relay's closure grows over tombstone headers, so the bot owes no deletion of a line the relay erased through one [tombstone headers, review row 5]", () => {
  const prompt = ref(alice, 21);
  const reply = ref(alice, 22); // a tombstone: the relay erased it as a reply to the prompt
  const line = ref(bot, 23); // the bot's own line, naming the answer to that reply
  const deleted = new Deleted(platform, []);
  deleted.note(
    channel,
    {
      sender: line.device,
      name: line.name,
      re: { device: bot, name: answerName(platform, reply) },
    },
    true,
    prompt,
  );
  deleted.noteTombstone(channel, { sender: reply.device, name: reply.name, re: prompt });
  deleted.add(
    channel,
    {
      channel,
      signerPerson: alice,
      signer: alice,
      name: fill(25, 16),
      scope: "messages",
      targets: [prompt],
    },
    () => true,
  );
  assert.deepEqual(
    deleted.owed(channel),
    [],
    "the relay's closure took it, which is all that is owed",
  );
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
  const deleted = new Deleted(platform, fed);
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
  const deleted = new Deleted(platform, []);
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
  const deleted = new Deleted(platform, []);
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
    const deleted = new Deleted(platform, fed);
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
    const w = { sender: bot, name: fill(6, 16), re: ref(bot, 5) }; // answers the fed name: not the relay's closure's
    const v = { sender: bot, name: fill(7, 16), re: ref(bot, 6) }; // answers w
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

test("a stub's header grows the judge's and the relay's closures and never the one that decides, nor the sweep's rows (stub headers design 2.1)", () => {
  const deleted = new Deleted(platform, []);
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
    [1],
  );
  assert.deepEqual(deleted.grown(), []);
  assert.deepEqual(deleted.owed(channel), []);
});
