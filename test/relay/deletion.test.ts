/**
 * Duty 7 of the deletion design (3.5) on real bytes: the relay checks a deletion, places it, erases what
 * it covers (tombstones in the journal, the blobs), and refuses what comes after it with code 12. X10 of
 * section 6 is the test that names it, and says which line of the code fails it when removed. A test named
 * after the model's rules ends with ` [model]`.
 */
import assert from "node:assert/strict";
import {
  closeSync,
  copyFileSync,
  existsSync,
  openSync,
  readdirSync,
  renameSync,
  statSync,
} from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Frame } from "../../src/protocol/frames.ts";
import { head } from "../../src/protocol/items.ts";
import { type Out, Reading } from "../../src/protocol/reading.ts";
import { changed } from "../../src/relay/directory.ts";
import {
  DARWIN,
  DELETED,
  DELETION,
  EPOCH,
  has,
  hex,
  items,
  kinds,
  MEMBER,
  MESSAGE,
  name,
  read,
  type Signed,
  started,
  tombstoneAt,
  type World,
  world,
} from "./deletion-world.ts";
import { type Device, hold, holdCopy, settle } from "./session.ts";
import { entries, platform, track } from "./support.ts";
import {
  admit,
  epochEntry,
  fill,
  keyed,
  memberEntry,
  message,
  person,
  secondPerson,
  signedDeletion,
} from "./world.ts";

/** The heads a device was given after its first tombstone: none may end at or before the deletion's position (3.6, point 2). */
function headsAfterTombstone(d: Device): number[] {
  const first = d.sent.findIndex((f) => f.type === "item" && f.kind === 5);
  assert.ok(first >= 0, "the device was given a tombstone");
  return d.sent.slice(first).flatMap((f) => (f.type === "head" ? [f.n] : []));
}

test("a deletion of messages is placed, answered accepted, and its targets become tombstones that keep their id and chain [model]", async () => {
  const w = await world();
  const [gone, kept] = [w.make.text(1), w.make.text(2)];
  await w.sent(gone, kept);
  const before = entries(w.journal).map((p) => ({ id: p.id, chain: p.chain }));
  const at = w.journal.placed.length - 2;
  assert.equal(await w.code(DELETION, w.deletion(10, [w.ref(1)])), 0);
  assert.equal(kinds(w)[at], 5, "the target is a tombstone in the index");
  assert.equal(kinds(w)[at + 1], 4, "what no deletion covers keeps its bytes");
  assert.deepEqual(
    entries(w.journal)
      .slice(0, before.length)
      .map((p) => ({ id: p.id, chain: p.chain })),
    before,
    "an erased item keeps its position, its id and its chain",
  );
  assert.equal(has(join(w.dir, "journal"), gone), false, "its signed bytes are gone from the file");
  assert.equal(has(join(w.dir, "journal"), kept), true);
  const reader = await w.connect().prove(w.alice.first, w.alice);
  await read(reader);
  assert.deepEqual(tombstoneAt(reader, at), {
    id: w.journal.placed.at(at)?.id,
    kind: 4,
    channel: w.channel,
    header: { sender: w.alice.first.id, name: name(1), re: undefined, thread: undefined },
  });
  assert.equal(items(reader).length, w.journal.placed.length, "every position is served once");
  const last = items(reader).at(-1);
  assert.equal(last?.kind, 6, "the deletion itself stays");
});

test("the exchange: a prompt takes its start, its turn's pieces and a reply, and no other message [model]", async () => {
  const w = await world();
  const prompt = w.make.prompt(1);
  const start = w.make.bot(2, "started", w.ref(1));
  const part = w.make.bot(3, "piece", w.own(2), { thread: w.ref(1) });
  const reply = w.make.text(4, { re: w.ref(1) });
  const other = w.make.text(5);
  await w.sent(prompt, start, part, reply, other);
  assert.equal(await w.code(DELETION, w.deletion(10, [w.ref(1)])), 0);
  for (const gone of [prompt, start, part, reply]) {
    assert.equal(has(join(w.dir, "journal"), gone), false);
  }
  assert.equal(has(join(w.dir, "journal"), other), true);
  assert.equal(kinds(w).filter((k) => k === 5).length, 4);
});

test(
  "after a prompt's deletion, a line of the bot and its change, and a reply of the owner and what names it, are each refused 12, and a start keeps none [model]",
  DARWIN,
  async () => {
    const w = await world();
    await w.sent(w.make.prompt(1));
    assert.equal(await w.code(DELETION, w.deletion(10, [w.ref(1)])), 0);
    const inThread = { thread: w.ref(1) };
    const line = w.make.bot(3, "line", w.own(2), inThread);
    const lineEdit = w.make.bot(4, "line-change", w.own(3), inThread);
    const asBot = w.alice.conn(w.bot);
    assert.equal(w.seq.submit(asBot, MESSAGE, line.signed, line.sig).code, DELETED);
    assert.equal(w.seq.submit(asBot, MESSAGE, lineEdit.signed, lineEdit.sig).code, DELETED);
    assert.equal(await w.code(MESSAGE, w.make.text(5, { re: w.ref(1) })), DELETED);
    const replyEdit = w.make.text(6, { re: w.ref(5), ...inThread });
    assert.equal(await w.code(MESSAGE, replyEdit), DELETED);
    await w.flush();
    await started(w.dir);
    for (const m of [line, lineEdit, replyEdit])
      assert.equal(has(join(w.dir, "journal"), m), false);
  },
);

test("after the deletion a piece of the turn, and a late change of a refused piece, are refused 12 and placed nowhere [model]", async () => {
  const w = await world();
  await w.sent(w.make.prompt(1));
  assert.equal(await w.code(DELETION, w.deletion(10, [w.ref(1)])), 0);
  const placed = w.journal.placed.length;
  const piece = w.make.bot(3, "piece", w.own(2), { thread: w.ref(1) });
  assert.equal(await w.code(MESSAGE, piece), DELETED);
  // The change names the refused piece, of which no header was placed: it says no thread, and is followed.
  const edit = w.make.bot(4, "change", w.own(3));
  assert.equal(await w.code(MESSAGE, edit), DELETED);
  assert.equal(await w.code(MESSAGE, w.make.text(6, { re: w.ref(1) })), DELETED, "a reply");
  assert.equal(w.journal.placed.length, placed, "nothing is placed");
});

test("a covered arrival is asked only once it passed the other checks: a bad signature grows no closure", async () => {
  const w = await world();
  // A reply in a thread that is not deleted: its pieces are covered by their `re`, never by their thread.
  const inThread = { thread: w.ref(9) };
  await w.sent(w.make.text(1, inThread));
  assert.equal(await w.code(DELETION, w.deletion(10, [w.ref(1)])), 0);
  const part = w.make.bot(3, "piece", w.ref(1), inThread);
  const forged = { signed: part.signed, sig: fill(1, 64) };
  assert.equal(await w.code(MESSAGE, forged), 1, "refused as before, not as deleted");
  const edit = w.make.bot(4, "change", w.own(3), inThread);
  assert.equal(await w.code(MESSAGE, edit), 0, "the forged piece is not in the closure");
});

test("the closure takes in an arrival it refused: what names it in its thread is refused too [model]", async () => {
  const w = await world();
  const inThread = { thread: w.ref(9) };
  await w.sent(w.make.text(1, inThread));
  assert.equal(await w.code(DELETION, w.deletion(10, [w.ref(1)])), 0);
  assert.equal(await w.code(MESSAGE, w.make.bot(3, "piece", w.ref(1), inThread)), DELETED);
  assert.equal(await w.code(MESSAGE, w.make.bot(4, "change", w.own(3), inThread)), DELETED);
});

test("the copy of an erased message sent again: identical bytes accepted, another epoch's copy refused 12, before ended [model]", async () => {
  const w = await world();
  const prompt = w.make.prompt(1);
  await w.sent(prompt);
  assert.equal(await w.code(DELETION, w.deletion(10, [w.ref(1)])), 0);
  assert.equal(await w.code(MESSAGE, prompt), 0, "bytes the relay holds as a tombstone");
  const old = message(w.alice.first, w.channel, w.epoch, {
    counter: 90,
    ...head("prompt"),
    to: w.bot.id,
    name: name(1),
  });
  w.join(keyed());
  const next = w.open();
  await w.flush();
  const copy = message(w.alice.first, w.channel, next, {
    counter: 1,
    ...head("prompt"),
    to: w.bot.id,
    name: name(1),
  });
  assert.equal(await w.code(MESSAGE, copy), DELETED, "a copy in the new epoch");
  assert.equal(await w.code(MESSAGE, old), DELETED, "the ended epoch's, deleted first");
  const fresh = message(w.alice.first, w.channel, next, { counter: 2, name: name(77) });
  assert.equal(await w.code(MESSAGE, fresh), 0, "an unrelated message is taken");
});

test("an erased message frees its slot: a second message under its epoch, sender, run and counter is placed, where one under a taken triple is refused (stub headers design 2.6, case A14) [model]", async () => {
  const placed = async (erase: boolean) => {
    const w = await world();
    await w.sent(w.make.text(1, { counter: 50 }));
    if (erase) assert.equal(await w.code(DELETION, w.deletion(10, [w.ref(1)])), 0);
    // Another name, the same epoch, sender, run (the helper's fixed one) and counter.
    const code = await w.code(MESSAGE, w.make.text(2, { counter: 50 }));
    return { code, kinds: kinds(w) };
  };
  assert.notEqual((await placed(false)).code, 0, "the triple is taken");
  const { code, kinds: k } = await placed(true);
  assert.equal(code, 0);
  assert.equal(k.at(-1), 4, "the second message is live");
  assert.ok(k.includes(5), "the first is a tombstone");
});

test("a deletion the relay refuses is answered 1 and places nothing: a target no log names, a deletion, a signer that is not the connection's, a bad signature [model]", async () => {
  const w = await world();
  const o = await w.other();
  await w.sent(w.make.text(1), o.text(2));
  assert.equal(await w.code(MESSAGE, o.text(3)), 0);
  const stranger = { device: keyed().id, name: name(1) };
  const refused = [
    w.deletion(10, [stranger]),
    w.deletion(12, [w.ref(1)], { channel: fill(9) }),
    w.deletion(13, [w.ref(1)], {}, w.bot),
    { signed: w.deletion(14, [w.ref(1)]).signed, sig: fill(1, 64) },
    { signed: new Uint8Array(5), sig: fill(1, 64) },
  ];
  const placed = w.journal.placed.length;
  for (const e of refused) assert.equal(await w.code(DELETION, e), 1);
  assert.equal(w.journal.placed.length, placed);
  assert.equal(
    await w.code(DELETION, w.deletion(15, [w.ref(1)])),
    0,
    "the same, by the right signer",
  );
  // A deletion is no target (3.4): its sender and name are held under it.
  assert.equal(await w.code(DELETION, w.deletion(16, [{ ...w.ref(15) }])), 1);
});

test("a name placed in two channels is erased in the deletion's own alone", async () => {
  const w = await world();
  const o = await w.other();
  await w.sent(o.text(1), w.make.text(1));
  const [theirs, mine] = messagesAt(w) as [number, number];
  assert.equal(await w.code(DELETION, w.deletion(10, [w.ref(1)])), 0);
  assert.deepEqual(
    [theirs, mine].map((p) => kinds(w)[p]),
    [MESSAGE, 5],
  );
});

test("a target held in another channel alone is taken and erases nothing there: a deletion is judged in its own channel (#641)", async () => {
  const w = await world();
  const o = await w.other();
  const text = o.text(2);
  await w.sent(text);
  assert.equal(await w.code(DELETION, w.deletion(10, [w.ref(2)])), 0);
  assert.equal(has(join(w.dir, "journal"), text), true);
});

test("a name erased in one channel refuses nothing that names it in another (#641)", async () => {
  const w = await world();
  const o = await w.other();
  await w.sent(w.make.text(1), o.text(1));
  assert.equal(await w.code(DELETION, w.deletion(10, [w.ref(1)])), 0);
  assert.equal(await w.code(MESSAGE, w.make.text(2, { re: w.ref(1) })), DELETED, "its own");
  const there = message(w.alice.first, o.channel, o.epoch, {
    counter: 90,
    name: name(3),
    re: w.ref(1),
  });
  assert.equal(await w.code(MESSAGE, there), 0, "the other channel");
});

test("a deletion of a name that is a deletion in another channel alone is taken (#641)", async () => {
  const w = await world();
  const o = await w.other();
  await w.sent(w.make.text(1), o.text(2));
  assert.equal(await w.code(DELETION, w.deletion(10, [w.ref(1)])), 0);
  const there = w.deletion(11, [w.ref(10)], { channel: o.channel });
  assert.equal(await w.code(DELETION, there), 0);
});

test("what answers a deleted reply is refused in the reply's thread alone: its `re` is followed inside one thread (messages design 8) [model]", async () => {
  const w = await world();
  const inThread = { thread: w.ref(9) };
  await w.sent(w.make.text(1, inThread));
  assert.equal(await w.code(DELETION, w.deletion(10, [w.ref(1)])), 0);
  assert.equal(
    await w.code(MESSAGE, w.make.text(2, { re: w.ref(1), ...inThread })),
    DELETED,
    "of its thread",
  );
  assert.equal(
    await w.code(MESSAGE, w.make.text(3, { re: w.ref(1) })),
    0,
    "no thread: the thread it begins is its own",
  );
  assert.equal(await w.code(MESSAGE, w.make.text(4, { re: w.ref(1), thread: w.ref(8) })), 0);
});

test(
  "after a start the relay still judges an `re` inside the thread of the erased message, read from its tombstone [model]",
  DARWIN,
  async () => {
    const w = await world();
    const inThread = { thread: w.ref(9) };
    await w.sent(w.make.text(1, inThread));
    assert.equal(await w.code(DELETION, w.deletion(10, [w.ref(1)])), 0);
    const relay = await started(w.dir);
    const submit = (e: Signed) => relay.seq.submit(w.a, MESSAGE, e.signed, e.sig).code;
    assert.equal(submit(w.make.text(2, { re: w.ref(1), ...inThread })), DELETED);
    assert.equal(submit(w.make.text(3, { re: w.ref(1) })), 0);
  },
);

test("c1: a deletion from a device of a person who is not a member of the channel is refused (SD 5.5)", async () => {
  const w = await world();
  const bob = secondPerson(w.journal);
  await w.flush();
  const started = await w.restart();
  const own = { device: bob.first.id, name: name(2) };
  const d = signedDeletion(bob.first, {
    channel: w.channel,
    signerPerson: bob.id,
    name: name(1),
    targets: [own],
  });
  assert.equal(started.seq.submit(bob.conn(), DELETION, d.signed, d.sig).code, 1);
  assert.equal(started.journal.placed.length, w.journal.placed.length);
});

test("a target the relay does not hold is no refusal, and covers the arrival that names it; an erased one is none either (case 17) [model]", async () => {
  const w = await world();
  const first = w.make.text(1);
  await w.sent(first);
  assert.equal(await w.code(DELETION, w.deletion(10, [w.ref(1), w.ref(50)])), 0);
  assert.equal(await w.code(DELETION, w.deletion(11, [w.ref(1)])), 0, "already erased");
  const late = w.deletion(12, [w.ref(1)]);
  assert.equal(await w.code(DELETION, late), 0);
  assert.equal(await w.code(DELETION, late), 0, "the same bytes again");
  assert.equal(await w.code(MESSAGE, w.make.text(50)), DELETED, "a target that arrives after");
});

test("the blobs of an erased message go with it; a blob a surviving message names stays, and a put of the erased one is answered gone [model]", async () => {
  const w = await world();
  const { put } = w;
  const [a, b] = [Buffer.alloc(100, 7), Buffer.alloc(100, 8)];
  assert.equal(await put(a), 0);
  assert.equal(await put(b), 0);
  const [idA, idB] = [platform.sha256(a), platform.sha256(b)];
  await w.sent(w.make.text(1, {}, [idA]), w.make.text(2, {}, [idB]));
  const file = (id: Uint8Array) => join(w.dir, "blobs", hex(id));
  assert.equal(existsSync(file(idA)) && existsSync(file(idB)), true);
  assert.equal(await w.code(DELETION, w.deletion(10, [w.ref(1)])), 0);
  await settle();
  assert.equal(existsSync(file(idA)), false, "no message wants it");
  assert.equal(existsSync(file(idB)), true);
  assert.equal(await put(a), 9, "gone: its message is erased");
});

test("a deletion of a channel erases its messages and epoch entries, and keeps its member log and the other channel [model]", async () => {
  const w = await world();
  const o = await w.other();
  const next = w.nextEpoch(); // a second epoch entry, built while the channel still holds its logs
  const [mine, theirs] = [w.make.text(1), o.text(2)];
  await w.sent(mine, theirs);
  assert.equal(await w.code(DELETION, w.deletion(10, [])), 0);
  const journal = join(w.dir, "journal");
  assert.equal(has(journal, mine) || has(journal, w.epoch.entry), false);
  assert.equal(has(journal, theirs), true, "the other channel's message");
  const fresh = await w.connect().prove(w.alice.first, w.alice);
  await read(fresh);
  const tomb = items(fresh).flatMap((i) => (i.kind === 5 ? [i.tombstone] : []));
  assert.deepEqual(tomb.map((t) => t.kind).sort(), [3, 4], "its epoch entry and its message");
  assert.ok(tomb.every((t) => hex(t.channel) === hex(w.channel)));
  assert.equal(items(fresh).filter((i) => i.kind === 2).length, 2, "the member logs stay");
  // From then on: everything but a member entry is refused 12, bytes held as tombstones accepted.
  assert.equal(await w.code(MESSAGE, w.make.text(3)), DELETED);
  assert.equal(await w.code(EPOCH, next), DELETED);
  assert.equal(
    await w.code(EPOCH, w.epoch.entry),
    0,
    "an epoch entry the relay holds as a tombstone",
  );
  assert.equal(await w.code(MESSAGE, mine), 0, "so is a message");
  assert.equal(await w.code(DELETION, w.deletion(11, [])), DELETED);
  const bob = person();
  const members = w.seq.channels.get(Buffer.from(w.channel).toString("latin1"))?.members ?? [];
  const add = memberEntry(w.alice, members, { kind: "add", person: bob.id, role: "member" });
  assert.equal(await w.code(MEMBER, add), 0, "the member log takes entries");
  assert.equal(await w.code(MESSAGE, o.text(4)), 0, "the other channel is served");
});

test("X10 no new incarnation: after a deletion and its rewrite rule 11 finds nothing changed, and a read in slices gives one sequence", async () => {
  const w = await world();
  await w.sent(...[1, 2, 3, 4, 5, 6].map((n) => w.make.text(n)));
  const lock = track(openSync(w.dir, "r"));
  const reader = await w.connect().prove(w.alice.first, w.alice);
  reader.blockAfter(4); // position and three items, then the socket is full
  await read(reader);
  const before = items(reader).length;
  assert.ok(before > 0 && before < w.journal.placed.length - 3);
  const file = join(w.dir, "journal");
  const inode = statSync(file).ino;
  assert.equal(await w.code(DELETION, w.deletion(10, [w.ref(1), w.ref(2), w.ref(3)])), 0);
  const deletionAt = w.journal.placed.length - 1;
  assert.notEqual(statSync(file).ino, inode, "the journal was replaced");
  assert.equal(changed(w.dir, lock, w.journal), null, "rule 11 finds what the relay last wrote");
  await reader.flush();
  const positions = items(reader).map((i) => i.position);
  assert.deepEqual(
    positions,
    Array.from({ length: w.journal.placed.length }, (_, i) => i),
    "one sequence, no position twice or missing",
  );
  assert.equal(reader.sent.filter((f) => f.type === "position").length, 1);
  const last = reader.sent.at(-1);
  assert.equal(last?.type, "head");
  assert.deepEqual(last?.type === "head" ? last.n : -1, w.journal.placed.length);
  assert.ok(
    items(reader).some((i, at) => at >= before && i.kind === 5),
    "crossed the rewrite",
  );
  assert.ok(
    headsAfterTombstone(reader).every((n) => n > deletionAt),
    "no head that ends before the deletion follows a tombstone (a read in slices)",
  );
  assert.deepEqual(w.s.stops, [], "the relay did not stop to start a new incarnation");
  assert.equal(await w.code(MESSAGE, w.make.text(7)), 0, "and it goes on answering");
  assert.equal(changed(w.dir, lock, w.journal), null);
});

/** The positions of the messages, in order. */
const messagesAt = (w: Awaited<ReturnType<typeof world>>) =>
  entries(w.journal)
    .filter((p) => p.kind === MESSAGE)
    .map((p) => p.position);

test(
  "while the journal is copied the relay answers a deletion and a message, serves tombstones, and takes a second deletion with one more copy",
  DARWIN,
  async () => {
    const w = await world();
    const texts = [1, 2, 3].map((n) => w.make.text(n));
    await w.sent(...texts);
    const [first, second, third] = messagesAt(w) as [number, number, number];
    const file = join(w.dir, "journal");
    const inode = statSync(file).ino;
    const copy = holdCopy(w);
    assert.equal(await w.code(DELETION, w.deletion(10, [w.ref(1)])), 0, "answered at once");
    const deletionAt = w.journal.placed.length - 1;
    const late = w.make.text(4);
    assert.equal(await w.code(MESSAGE, late), 0, "a message is placed and answered");
    assert.equal(await w.code(DELETION, w.deletion(11, [w.ref(2)])), 0, "and a second deletion");
    assert.equal(copy.held.length, 1, "one copy, at its first piece");
    assert.equal(statSync(file).ino, inode, "the file in place is the old one");
    assert.equal(has(file, texts[0] as Signed), true, "with the bytes still in it");

    const reader = await w.connect().prove(w.alice.first, w.alice);
    await read(reader);
    assert.ok(tombstoneAt(reader, first) && tombstoneAt(reader, second), "a read");
    assert.ok(headsAfterTombstone(reader).every((n) => n > deletionAt));
    const asked = [first, second, third];
    const from = reader.sent.length;
    reader.frame({ type: "get", request: 1, positions: asked.map((position) => ({ position })) });
    await settle();
    const got = reader.sent.slice(from).flatMap((f) => (f.type === "got" ? [f.kind] : []));
    assert.deepEqual(got, [5, 5, MESSAGE], "a get");

    await copy.release();
    assert.equal(copy.held.length, 2, "one more copy for the second deletion, and no third");
    assert.equal(existsSync(join(w.dir, "journal.tmp")), false);
    assert.deepEqual(
      [...texts, late].map((e) => has(file, e)),
      [false, false, true, true],
      "the bytes that go and the ones that stay",
    );
    const lock = track(openSync(w.dir, "r"));
    assert.equal(changed(w.dir, lock, w.journal), null, "rule 11 finds what the relay last wrote");
    assert.equal(await w.code(MESSAGE, w.make.text(5)), 0, "appended to the new file");
    const before = kinds(w);
    assert.deepEqual(
      entries((await started(w.dir)).journal).map((p) => p.kind),
      before,
    );
    assert.deepEqual(w.s.stops, []);
  },
);

test("a journal put back by hand while it is copied is not renamed over: the relay stops with 75", async () => {
  const w = await world();
  await w.sent(w.make.text(1));
  const file = join(w.dir, "journal");
  copyFileSync(file, `${file}-kept`);
  const copy = holdCopy(w);
  assert.equal(await w.code(DELETION, w.deletion(10, [w.ref(1)])), 0);
  renameSync(`${file}-kept`, file);
  const inode = statSync(file).ino;
  await copy.release();
  assert.deepEqual(w.s.stops, [75]);
  assert.equal(statSync(file).ino, inode, "the file put back stands");
});

test("a relay that fails closed while the journal is copied renames nothing and keeps no descriptor of the copy", async () => {
  const w = await world();
  await w.sent(w.make.text(1));
  const file = join(w.dir, "journal");
  const inode = statSync(file).ino;
  const copy = holdCopy(w);
  assert.equal(await w.code(DELETION, w.deletion(10, [w.ref(1)])), 0);
  const open = readdirSync("/dev/fd").length;
  const { head, mark } = w.headOf(w.journal.placed.length + 5, fill(9));
  const uploader = w.connect();
  uploader.upload(keyed(), head, mark);
  uploader.frame({ type: "upload-done", request: 9, head, mark });
  await settle();
  await copy.release();
  assert.equal(statSync(file).ino, inode);
  assert.equal(readdirSync("/dev/fd").length, open - 1, "the copy's is closed");
});

test("a relay whose storage fails while the journal is copied stops once, and the copy ends with nothing more to say", async () => {
  const w = await world();
  await w.sent(w.make.text(1));
  const inode = statSync(join(w.dir, "journal")).ino;
  const copy = holdCopy(w);
  assert.equal(await w.code(DELETION, w.deletion(10, [w.ref(1)])), 0);
  const { sync } = w.s.seam;
  w.s.seam.sync = async (fd) => {
    if (fd === w.journal.fd) throw Object.assign(new Error("EIO"), { code: "EIO" });
    await sync(fd);
  };
  w.submit(w.me, MESSAGE, w.make.text(2));
  await settle();
  assert.deepEqual(w.s.stops, [75]);
  const said = w.s.lines.length;
  await copy.release();
  assert.deepEqual(w.s.stops, [75]);
  assert.equal(w.s.lines.length, said);
  assert.equal(statSync(join(w.dir, "journal")).ino, inode, "nothing was renamed");
});

/** A message of alice's in one slot of `epoch`, whatever its name. */
const inSlot = (w: Awaited<ReturnType<typeof world>>, n: number, epoch = w.epoch) =>
  message(w.alice.first, w.channel, epoch, { counter: 77, name: name(n) });

test(
  "a stop during the copy: the start erases again, and frees no slot that another message took meanwhile",
  DARWIN,
  async () => {
    const w = await world();
    const erased = inSlot(w, 1);
    await w.sent(erased);
    const copy = holdCopy(w);
    assert.equal(await w.code(DELETION, w.deletion(10, [w.ref(1)])), 0);
    await w.sent(inSlot(w, 2)); // the slot is free once its message is erased
    assert.equal(await w.code(MESSAGE, inSlot(w, 3)), 1, "taken");
    assert.equal(copy.held.length, 1, "the copy never ends");
    const relay = await started(w.dir);
    assert.equal(has(join(w.dir, "journal"), erased), false, "its bytes are gone");
    const third = inSlot(w, 3);
    assert.equal(relay.seq.submit(w.a, MESSAGE, third.signed, third.sig).code, 1, "taken still");
  },
);

test("a message erased in an earlier epoch frees no slot of this one", async () => {
  const w = await world();
  await w.sent(inSlot(w, 1));
  const next = w.open();
  await w.sent(inSlot(w, 2, next)); // a run counts from 1 in each epoch
  assert.equal(await w.code(DELETION, w.deletion(10, [w.ref(1)])), 0);
  assert.equal(await w.code(MESSAGE, inSlot(w, 3, next)), 1);
});

test("a journal shorter than the relay wrote, found while a deletion erases, stops the relay with 75 as rule 11 (F13)", async () => {
  const w = await world();
  await w.sent(w.make.text(1), w.make.text(2));
  const inode = statSync(join(w.dir, "journal")).ino;
  // The deletion's record is counted written and never reaches the file: the erase reads less than the journal holds.
  w.s.seam.write = (_fd, bytes) => bytes.length;
  w.submit(w.me, DELETION, w.deletion(10, [w.ref(1)]));
  await settle();
  assert.deepEqual(w.s.stops, [75]);
  assert.ok(
    w.s.lines.some((l) =>
      l.includes("rule 11: the directory differs from what the relay wrote (journal)"),
    ),
    "the stop is rule 11's, not an unexpected error",
  );
  assert.equal(statSync(join(w.dir, "journal")).ino, inode, "nothing was renamed");
});

test("X10 a round held while the deletion lands: no head that ends before the deletion follows the tombstone it erased", async () => {
  const w = await world();
  await w.sent(w.make.prompt(1));
  const botConn = await w.connect().prove(w.bot, w.alice);
  const watcher = await w.connect().prove(w.alice.first, w.alice);
  await read(watcher);
  const release = hold(w);
  w.submit(botConn, MESSAGE, w.make.bot(3, "piece", w.own(2), { thread: w.ref(1) })); // placed, its round held at the sync
  await settle();
  w.submit(w.me, DELETION, w.deletion(10, [w.ref(1)])); // erases the part under the held round
  const deletionAt = w.journal.placed.length - 1;
  await release();
  assert.equal(w.journal.placed.at(deletionAt)?.kind, 6);
  assert.ok(
    headsAfterTombstone(watcher).every((n) => n > deletionAt),
    "the head reaches the deletion",
  );
  assert.equal(
    (watcher.sent.findLast((f) => f.type === "head") as { n: number }).n,
    deletionAt + 1,
  );
});

test(
  "a start after the erasing serves the same sequence, and bytes held as a tombstone are accepted again [model]",
  DARWIN,
  async () => {
    const w = await world();
    const [prompt, part] = [
      w.make.prompt(1),
      w.make.bot(3, "piece", w.own(2), { thread: w.ref(1) }),
    ];
    await w.sent(prompt, part, w.make.text(2));
    assert.equal(await w.code(DELETION, w.deletion(10, [w.ref(1)])), 0);
    const kinds0 = kinds(w);
    const ids = entries(w.journal).map((p) => hex(p.id));
    const relay = await started(w.dir);
    assert.deepEqual(
      entries(relay.journal).map((p) => p.kind),
      kinds0,
    );
    assert.deepEqual(
      entries(relay.journal).map((p) => hex(p.id)),
      ids,
      "ids and chains are the stored ones",
    );
    assert.equal(relay.seq.submit(w.a, MESSAGE, prompt.signed, prompt.sig).code, 0);
  },
);

// Q4 (deletion design 12): the relay's closure reads the header's thread, as a device's does, so it erases a
// thread whole, keeps the thread in the tombstone and refuses a message into the deleted thread.
test(
  "the relay erases a thread's member of no `re` when the root is deleted, and its tombstone keeps the thread [model X12, X14]",
  DARWIN,
  async () => {
    const w = await world();
    const root = w.make.prompt(1);
    const member = w.make.bot(2, "text", undefined, { thread: w.ref(1) });
    const elsewhere = w.make.bot(3, "text", undefined, { thread: w.ref(9) });
    await w.sent(root, member, elsewhere);
    const at = w.journal.placed.length - 2;
    assert.equal(await w.code(DELETION, w.deletion(10, [w.ref(1)])), 0, "the root alone is listed");
    assert.equal(kinds(w)[at], 5, "the member is a tombstone");
    assert.equal(kinds(w)[at + 1], MESSAGE, "a member of another thread stays");
    assert.equal(has(join(w.dir, "journal"), member), false, "its signed bytes are gone");
    const reader = await w.connect().prove(w.alice.first, w.alice);
    await read(reader);
    assert.deepEqual(tombstoneAt(reader, at)?.header, {
      sender: w.bot.id,
      name: name(2),
      re: undefined,
      thread: w.ref(1),
    });
  },
);

test(
  "the relay refuses a message into a deleted thread on its thread alone, with 12 and nothing placed [model X13]",
  DARWIN,
  async () => {
    const w = await world();
    await w.sent(w.make.prompt(1));
    assert.equal(await w.code(DELETION, w.deletion(10, [w.ref(1)])), 0);
    const placed = w.journal.placed.length;
    const late = w.make.bot(3, "text", undefined, { thread: w.ref(1) });
    assert.equal(await w.code(MESSAGE, late), DELETED);
    const edit = w.make.bot(4, "change", w.own(3), { thread: w.ref(1) });
    assert.equal(await w.code(MESSAGE, edit), DELETED, "an edit of the refused one");
    const other = w.make.bot(5, "text", undefined, { thread: w.ref(9) });
    assert.equal(await w.code(MESSAGE, other), 0, "another thread is not refused");
    assert.equal(w.journal.placed.length, placed + 1);
  },
);

test(
  "X9 a start that finds a deletion not erased erases the thread whole from the journal's headers, keeps its thread in the tombstone, and refuses an arrival into it",
  DARWIN,
  async () => {
    const w = await world();
    const root = w.make.prompt(1);
    const member = w.make.bot(2, "text", undefined, { thread: w.ref(1) });
    await w.sent(root, member);
    const d = w.deletion(10, [w.ref(1)]);
    // Placed and not erased: the process stops before the handler's erase.
    assert.equal(w.seq.submit(w.a, DELETION, d.signed, d.sig).code, 0);
    await w.flush();
    const relay = await started(w.dir);
    assert.deepEqual(
      entries(relay.journal)
        .map((p) => p.kind)
        .slice(-3),
      [5, 5, DELETION],
    );
    assert.equal(has(join(w.dir, "journal"), member), false);
    const erased = entries(relay.journal).filter((p) => p.kind === 5);
    const tombs = erased.map((p) => relay.journal.read(p.position).tombstone?.header?.thread);
    assert.deepEqual(tombs, [undefined, w.ref(1)], "the member's tombstone names its thread");
    const late = w.make.bot(3, "text", undefined, { thread: w.ref(1) });
    assert.equal(
      relay.seq.submit(w.alice.conn(w.bot), MESSAGE, late.signed, late.sig).code,
      DELETED,
      "by the closure rebuilt from the targets, with no tombstone's thread",
    );
  },
);

test(
  "X15 another person's message in a deleted thread is not erased, and is refused when it arrives after the root was erased [model X15]",
  DARWIN,
  async () => {
    const w = await world();
    const bob = secondPerson(w.journal);
    await w.flush();
    const relay = await started(w.dir);
    const seq = relay.seq;
    admit(seq, w.channel, w.alice, bob);
    const e = epochEntry(seq, w.channel, { person: w.alice, device: w.alice.first }, [
      w.alice,
      bob,
    ]);
    assert.equal(seq.submit(w.a, EPOCH, e.signed, e.sig).code, 0);
    const epoch = { id: platform.sha256(e.signed), key: e.key };
    const put = (by: typeof bob, counter: number, n: number, over = {}, to = seq) => {
      const m = message(by.first, w.channel, epoch, { counter, name: name(n), ...over });
      return { m, code: to.submit(by.conn(), MESSAGE, m.signed, m.sig).code };
    };
    const inThread = { thread: w.ref(1) };
    const root = put(w.alice, 1, 1, { ...head("prompt"), to: w.bot.id });
    const mine = put(w.alice, 2, 2, inThread);
    const theirs = put(bob, 1, 3, inThread);
    assert.deepEqual([root.code, mine.code, theirs.code], [0, 0, 0]);
    const d = w.deletion(10, [w.ref(1)]);
    assert.equal(seq.submit(w.a, DELETION, d.signed, d.sig).code, 0);
    await relay.rounds.wait(relay.rounds.written);
    closeSync(relay.lock);
    const after = await started(w.dir); // a start erases what the deletion covers
    assert.equal(has(join(w.dir, "journal"), root.m), false, "the root is erased");
    assert.equal(has(join(w.dir, "journal"), mine.m), false, "so is hers in the thread");
    assert.equal(has(join(w.dir, "journal"), theirs.m), true, "his stays: not hers to erase");
    assert.equal(
      put(bob, 2, 4, inThread, after.seq).code,
      DELETED,
      "his arrival is refused by the erased root",
    );
    assert.equal(put(w.alice, 3, 5, inThread, after.seq).code, DELETED, "and hers by the closure");
    assert.equal(
      put(bob, 3, 6, {}, after.seq).code,
      0,
      "a message of his outside the thread is not",
    );
  },
);

/** A bot that reads the channel of `w`, on a connection of its own each time, from where it stopped. */
function readingBot(w: World) {
  const receiving = w.bot.sign.replace(/\.s$/, ".r");
  const who = { platform, relay: fill(9), person: w.alice.id, self: w.bot.id, receiving };
  const r = new Reading(who);
  let from = 0;
  const catchUp = async (): Promise<Out[]> => {
    const d = await w.connect().prove(w.bot, w.alice);
    await read(d, from);
    const taken: Frame["type"][] = ["served", "position", "item", "head"];
    const outs = d.sent.filter((f) => taken.includes(f.type)).flatMap((f) => r.take(f));
    from = r.cursor;
    r.dropped();
    return outs;
  };
  return { r, catchUp };
}
const faults = (outs: Out[]) => outs.flatMap((o) => (o.do === "fault" ? [o.why] : []));

/**
 * An item of the owner's that the table refuses (her app writing a bot's row), beside a text of the same thread as a control: the relay
 * reads no row, so a deletion reaches through either, and a device that reads it must follow it the same way (messages design 8).
 */
for (const [what, refused] of [
  ["a start an app wrote", true],
  ["control, a text that names the thread", false],
] as const) {
  const linked = (w: World) => {
    const thread = w.ref(refused ? 1 : 2);
    const link = refused
      ? w.make.text(3, { ...head("started"), re: w.ref(2), thread })
      : w.make.text(3, { thread });
    return { thread, link };
  };
  const prompts = (w: World) => [
    w.make.prompt(1),
    w.make.text(2, { ...head("prompt"), to: w.bot.id, thread: w.ref(1) }),
  ];

  test(`an edit of ${what}, placed while a bot was away, is tombstoned with it by an honest relay: no fault (messages design 8)`, async () => {
    const w = await world();
    const b = readingBot(w);
    const { thread, link } = linked(w);
    await w.sent(...prompts(w), link);
    assert.deepEqual(faults(await b.catchUp()), []);
    await w.sent(w.make.text(4, { ...head("change"), re: w.ref(3), thread }));
    assert.equal(await w.code(DELETION, w.deletion(10, [w.ref(2)])), 0);
    assert.deepEqual(faults(await b.catchUp()), [], "the relay is honest");
  });

  test(`what names ${what}, read before the deletion, is hidden by it (messages design 8)`, async () => {
    const w = await world();
    const b = readingBot(w);
    const { thread, link } = linked(w);
    const edit = w.make.text(4, { ...head("change"), re: w.ref(3), thread });
    await w.sent(...prompts(w), link, edit);
    await b.catchUp();
    assert.equal(await w.code(DELETION, w.deletion(10, [w.ref(2)])), 0);
    await b.catchUp();
    const header = { sender: w.alice.first.id, name: name(4), re: w.ref(3) };
    assert.equal(b.r.deleted.hides(w.channel, header, thread), true);
  });
}
