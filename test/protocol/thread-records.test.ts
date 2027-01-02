/**
 * The record a device that keeps a copy holds of each thread, made from headers alone (local copy design 3 and 4). A test
 * named after one of the model's ends with ` [model copy rule N]`; the model is `actions/scripts/2026-12-31-local-copy-model`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { bytesEqual, toHex } from "../../src/protocol/bytes.ts";
import { Covered } from "../../src/protocol/deletion.ts";
import { refKey } from "../../src/protocol/device-reader.ts";
import { fieldSlot } from "../../src/protocol/fields.ts";
import { rowOf } from "../../src/protocol/items.ts";
import { ITEM } from "../../src/protocol/kinds.ts";
import { holding, rootBot, rootKey } from "../../src/protocol/paging.ts";
import { headerDigest, type Stub } from "../../src/protocol/reading.ts";
import {
  type Erased,
  isStub,
  keptPiece,
  ThreadRecords,
} from "../../src/protocol/thread-records.ts";
import { platform } from "../relay/support.ts";
import { fill } from "../relay/world.ts";
import { ALICE, BOT, Heads, openThreads, ref, written } from "./heads.ts";
import { seeded } from "./plain-closure.ts";

const CHANNEL = fill(9);

const keyOf = (s: Stub): string => refKey(ref(s));
const idOf = (position: number): Uint8Array => fill(position + 1);
/** What a tombstone keeps of the item of `s`, and what the reading keeps of it whole. */
const keptOf = (s: Stub) => ({
  kind: ITEM.message,
  channel: s.h.channel,
  header: headerDigest(platform, s.h),
});
const erased = (s: Stub): Erased => {
  const { channel, sender, name, re, thread } = s.h;
  return { channel, sender, name, re, thread };
};

/** Records fed by `note`, in the order of the calls, of a device whose active devices are all but `gone`. */
function rig() {
  const gone: Uint8Array[] = [];
  const records = new ThreadRecords(
    platform,
    written,
    (id) => gone.every((g) => !bytesEqual(g, id)),
    (id) => bytesEqual(id, BOT),
  );
  const note = (...items: Stub[]) => {
    for (const s of items) records.note(s.position, idOf(s.position), keptOf(s), s);
  };
  const of = (root: Stub) => {
    const record = records.get(CHANNEL, keyOf(root));
    assert.ok(record, "a record");
    return record;
  };
  /** Works the record of `root` out again from `held`. */
  const reopen = (root: Stub, held: readonly (Stub | Erased)[]) => {
    records.reopen(of(root), held);
    return of(root).open;
  };
  return { records, gone, note, of, reopen };
}

/** A thread whose prompt the bot answers: `turn` is the start of the turn, still at work. */
function asked(t = new Heads()) {
  const root = t.prompt(1, { time: 10 });
  const turn = t.bot("started", 2, { re: ref(root), time: 11 });
  const line = t.bot("line", 3, { re: ref(turn), thread: ref(root), time: 12 });
  const change = (name: number, over: Parameters<Heads["bot"]>[2] = {}) =>
    t.bot("line-change", name, { re: ref(line), thread: ref(root), ...over });
  const closing = (time = 20) => t.bot("closing", 20, { re: ref(turn), thread: ref(root), time });
  return { t, root, turn, line, change, closing };
}

test("a record holds its thread's positions, its bot and the time of its last `copy` item, one for each thread of each channel [model copy rule 1]", () => {
  const { t, root, turn, line, closing } = asked();
  const end = closing(30);
  const after = t.bot("piece", 21, { re: ref(turn), thread: ref(root), time: 99 });
  const elsewhere = t.prompt(1, { channel: fill(8), time: 50 });
  const { records, note, of } = rig();
  note(root, turn, line, end, after, elsewhere);
  const record = of(root);
  assert.deepEqual(record.positions, [0, 1, 2, 3, 4]);
  assert.deepEqual(record.bot, BOT);
  assert.equal(record.talk, true);
  assert.equal(record.last, 30, "a step's time is not the thread's");
  assert.deepEqual(records.get(fill(8), keyOf(elsewhere))?.positions, [5]);
});

test("a record says which of its items are fields: a title, a state and the rest, whoever wrote them, and none of a tombstone", () => {
  const { t, root, turn, closing } = asked();
  const title = t.bot("title", 4, { thread: ref(root) });
  const end = closing();
  const state = t.add({ row: "state", name: 21, thread: ref(root) });
  const mine = t.add({ row: "title", name: 22, thread: ref(root) }); // no app may write one: it is none of a page's messages either
  const gone = t.bot("title", 23, { thread: ref(root) });
  const { records, note, of, reopen } = rig();
  note(root, turn, title, end, state, mine);
  records.note(gone.position, idOf(gone.position), keptOf(gone), erased(gone));
  const fields = [title, state, mine].map((s) => s.position);
  assert.deepEqual(of(root).fields, fields);
  reopen(root, [root, turn, title, end, state, mine, erased(gone)]);
  assert.deepEqual(of(root).fields, fields, "worked out again, nothing counts twice");
  const again = rig();
  again.records.restore(records.saved());
  note(t.bot("note", 24, { thread: ref(root) }));
  assert.deepEqual(again.of(root).fields, fields, "what is saved is a copy");
});

test("an open line is in the record from its header on, until a change of its writer closes it [model copy rule 1]", () => {
  const { t, root, turn, line, change, closing } = asked();
  const { note, of, reopen } = rig();
  note(root, turn, line);
  assert.deepEqual(of(root).open, [root, line].map(keyOf));
  const running = change(4);
  const forged = t.add({
    row: "line-change",
    name: 5,
    sender: ALICE,
    re: ref(line),
    thread: ref(root),
    closes: true,
  });
  note(running, forged);
  assert.deepEqual(of(root).open, [root, line].map(keyOf), "neither closes it");
  const end = closing();
  note(end);
  // What memory holds after a launch: every `copy` item and the line's title, and no change of the line.
  assert.deepEqual(
    reopen(root, [root, turn, line, end]),
    [keyOf(line)],
    "the turn's end ends no line",
  );
  const done = change(6, { closes: true });
  note(done);
  assert.deepEqual(of(root).open, []);
  assert.deepEqual(
    reopen(root, [root, turn, line, end]),
    [],
    "with the change that ended it no longer held, the record says it is over",
  );
});

test("a prompt is open until the end of its turn, and a request until its outcome [model copy rule 1]", () => {
  const { t, root, turn, closing } = asked();
  const request = t.bot("request", 7, { re: ref(turn), thread: ref(root) });
  const follow = t.prompt(8, { thread: ref(root) });
  const { note, reopen } = rig();
  note(root, turn, request, follow);
  assert.deepEqual(
    reopen(root, [root, turn, request, follow]).sort(),
    [root, request, follow].map(keyOf).sort(),
  );
  const end = closing();
  const outcome = t.bot("outcome", 9, { re: ref(request), thread: ref(root) });
  const notRun = t.bot("not-run", 10, { re: ref(follow), thread: ref(root) });
  note(end, outcome, notRun);
  assert.deepEqual(reopen(root, [root, turn, request, follow, end, outcome, notRun]), []);
});

test("a turn no prompt opened holds its thread open until an item of its bot closes its start [model copy rule 1]", () => {
  const t = new Heads();
  const turn = t.bot("started", 1);
  const { note, of, reopen } = rig();
  note(turn);
  assert.equal(of(turn).talk, true, "a thread of its own, with a turn and no message");
  assert.deepEqual(of(turn).bot, BOT);
  assert.deepEqual(reopen(turn, [turn]), [keyOf(turn)]);
  const end = t.bot("ended", 2, { re: ref(turn) });
  note(end);
  assert.deepEqual(reopen(turn, [turn, end]), []);
});

test("a removed bot is at work on nothing [model copy rule 1]", () => {
  const { t, root, turn, line } = asked();
  const request = t.bot("request", 7, { re: ref(turn), thread: ref(root) });
  const { gone, note, reopen } = rig();
  note(root, turn, line, request);
  gone.push(BOT);
  assert.deepEqual(reopen(root, [root, turn, line, request]), []);
});

test("what its writer may not send opens nothing, ends nothing and moves no time [model copy rule 1]", () => {
  const { t, root, turn } = asked();
  const { note, of, reopen } = rig();
  // An app's line, change of a line, start and closing: each a row of the bot's.
  const line = t.add({ row: "line", name: 30, sender: ALICE, thread: ref(root), time: 40 });
  const change = t.add({
    row: "line-change",
    name: 31,
    sender: ALICE,
    re: { device: ALICE, name: line.h.name },
    thread: ref(root),
    time: 41,
  });
  const report = t.add({ row: "started", name: 32, sender: ALICE, thread: ref(root) });
  const forged = t.add({
    row: "closing",
    name: 33,
    sender: ALICE,
    re: ref(turn),
    thread: ref(root),
  });
  note(root, turn, line, change, report, forged);
  assert.deepEqual(of(root).open, [keyOf(root)], "the prompt alone, which nothing of them ends");
  assert.equal(of(root).stepped, 0);
  assert.deepEqual(reopen(root, [root, turn, line, change, report, forged]), [keyOf(root)]);
  assert.equal(of(root).stepped, 0);
});

test("the record keeps the time of the last change of a step, which no file keeps [model copy rule 1]", () => {
  const { t, root, turn, line, change, closing } = asked();
  const { note, of, reopen } = rig();
  const end = closing(20);
  const first = change(4, { time: 30 });
  const later = change(5, { time: 25, closes: true });
  note(root, turn, line, end, first, later);
  assert.equal(of(root).stepped, 30, "the latest by its header, not the last read");
  const field = t.bot("title", 6, { thread: ref(root), time: 90 });
  note(field);
  assert.equal(of(root).stepped, 30);
  // Held in part, as after a launch: what is not held is not forgotten.
  reopen(root, [root, turn, line, end, field]);
  assert.equal(of(root).stepped, 30);
  // Held whole, with the last change deleted: only the whole thread says which is now the last.
  reopen(root, [root, turn, line, end, erased(first), later, field]);
  assert.equal(of(root).stepped, 25);
});

test("the record keeps the time of its newest item of any mark, which a deletion does not take back", () => {
  const { t, root, turn, line, closing } = asked();
  const { records, note, of, reopen } = rig();
  const end = closing(20);
  note(root, turn);
  assert.equal(of(root).latest, 11);
  const piece = t.bot("piece", 6, { re: ref(turn), thread: ref(root), time: 40 });
  note(line, end, piece);
  assert.equal(of(root).latest, 40);
  const field = t.bot("title", 7, { thread: ref(root), time: 30 });
  note(field);
  assert.equal(of(root).latest, 40, "the latest by its header, not the last read");
  reopen(root, [root, turn, line, end, erased(piece), field]);
  assert.equal(of(root).latest, 40);
  // What is left of an erased item says no time.
  const gone = t.bot("piece", 8, { re: ref(turn), thread: ref(root), time: 50 });
  records.note(gone.position, idOf(gone.position), keptOf(gone), erased(gone));
  assert.equal(of(root).latest, 40);
});

test("a prompt whose turn was erased is over: a tombstone of its bot that names it says started and over", () => {
  const { t, root, turn, line } = asked();
  const { note, of, reopen } = rig();
  note(root, turn, line);
  assert.deepEqual(
    reopen(root, [root, erased(turn), erased(line)]),
    [],
    "the turn and its line gone",
  );
  // With another turn of the prompt held, that one is judged.
  const again = t.bot("started", 40, { re: ref(root) });
  note(again);
  assert.deepEqual(reopen(root, [root, erased(turn), erased(line), again]), [keyOf(root)]);
  assert.deepEqual(of(root).positions.length, 4);
});

test("a thread read from tombstones alone has its positions, and no bot, time or open name", () => {
  const { root, turn } = asked();
  const { records, of, reopen } = rig();
  for (const s of [root, turn]) records.note(s.position, idOf(s.position), keptOf(s), erased(s));
  const record = of(root);
  assert.deepEqual(record.positions, [0, 1]);
  assert.deepEqual([record.bot, record.last, record.talk], [undefined, 0, false]);
  assert.deepEqual(reopen(root, [erased(root), erased(turn)]), []);
});

test("a record says whether a bot takes part in its thread: named by a message of it, or the writer of one [model copy rule 4]", () => {
  const { records, note, of } = rig();
  const t = new Heads();
  const alone = t.add({ row: "text", name: 1 });
  note(alone, t.add({ row: "text", name: 2, thread: ref(alone) }));
  assert.equal(of(alone).withBot, false);
  note(t.add({ row: "prompt", name: 3, to: BOT, thread: ref(alone) }));
  assert.deepEqual([of(alone).withBot, of(alone).bot], [true, undefined], "named inside it");
  const answered = t.add({ row: "text", name: 4 });
  note(answered, t.bot("text", 5, { thread: ref(answered) }));
  note(t.add({ row: "text", name: 6, thread: ref(answered) }));
  assert.equal(of(answered).withBot, true, "written in it, and so it stays");
  // A tombstone keeps no `to` (design, case 21): its writer is all that says of a bot.
  const gone = (s: Stub): Stub => {
    records.note(s.position, idOf(s.position), keptOf(s), erased(s));
    return s;
  };
  assert.equal(of(gone(t.prompt(7))).withBot, false);
  assert.equal(of(gone(t.bot("started", 8))).withBot, true);
});

test("a thread of a control has a record alone: nothing of it is wanted [model copy rule 1]", () => {
  const t = new Heads();
  const control = t.add({ row: "control", name: 1, to: BOT });
  const answer = t.bot("control-answer", 2, { re: ref(control) });
  // A field is a `copy` item that is no message, no approval and no turn: it alone makes no thread to keep.
  const title = t.bot("title", 3, { thread: ref(control) });
  const { records, note, of } = rig();
  note(control, answer, title);
  assert.equal(of(control).talk, false);
  for (const s of [control, answer, title])
    assert.equal(records.wants(s, [control, answer, title]), false, String(s.position));
});

test("of a thread the copy wants its `copy` items, the title of a line and no step else [model copy rule 1]", () => {
  const { t, root, turn, line, change, closing } = asked();
  const piece = t.bot("piece", 5, { re: ref(turn), thread: ref(root) });
  const running = change(4);
  const end = closing();
  const later = t.add({ row: "text", name: 50, sender: BOT, thread: ref(root), topic: 200 });
  const { records, note } = rig();
  const held = [root, turn, line, piece, running, end, later];
  note(...held);
  assert.deepEqual(
    held.map((s) => records.wants(s, held)),
    // The piece has its closing message, and a change of a step is the relay's; a row this version does not know is kept.
    [true, true, true, false, false, true, true],
  );
  assert.equal(records.wants(piece, [root, turn, line, piece]), true, "a turn still at work");
  const unread = new Heads().prompt(60);
  assert.equal(records.wants(unread, []), false, "a thread with no record");
});

test("a piece is kept until a closing message of its turn: a turn ended otherwise keeps its pieces [model copy rule 1]", () => {
  const { t, root, turn, closing } = asked();
  const piece = t.bot("piece", 5, { re: ref(turn), thread: ref(root) });
  assert.equal(keptPiece(piece, [root, turn, piece], written), true, "a turn at work");
  assert.equal(keptPiece(turn, [root, turn], written), false, "no piece");
  const ended = t.bot("ended", 6, { re: ref(turn), thread: ref(root) });
  const end = closing();
  assert.equal(keptPiece(piece, [root, turn, piece, ended], written), true, "cut");
  assert.equal(
    keptPiece(piece, [root, turn, piece, ended, end], written),
    true,
    "a later end counts for nothing",
  );
  assert.equal(keptPiece(piece, [root, turn, piece, end], written), false);
  const forged = t.add({
    row: "closing",
    name: 51,
    sender: ALICE,
    re: ref(turn),
    thread: ref(root),
  });
  assert.equal(keptPiece(piece, [root, turn, piece, forged], written), true, "not its writer's");
  const addressed = t.bot("closing", 54, { to: ALICE, re: ref(turn), thread: ref(root) });
  assert.equal(
    keptPiece(piece, [root, turn, piece, addressed], written),
    true,
    "a header its row refuses",
  );
  const other = t.bot("closing", 52, { re: { device: BOT, name: fill(53, 16) } });
  assert.equal(keptPiece(piece, [root, turn, piece, other], written), true);
});

test("of the channel and the space the copy keeps the newest of each sender and the one before, and no record [model copy rule 1]", () => {
  const t = new Heads();
  const names = [1, 2, 3].map((n) => t.add({ row: "channel-name", name: n }));
  const states = [t.bot("channel", 4), t.bot("channel", 5, { sender: fill(8) })];
  const { records, note } = rig();
  const all = [...names, ...states];
  note(...all);
  assert.equal(records.records.size, 0);
  assert.deepEqual(
    all.map((s) => records.wants(s, [])),
    [false, true, true, true, true],
  );
});

test("the running hash takes the position, the id and what a tombstone keeps, so one item changed, missing or moved gives another", () => {
  const t = new Heads();
  const root = t.prompt(1);
  const turn = t.bot("started", 2, { re: ref(root) });
  type Noted = [position: number, id: Uint8Array, item: Stub | Erased, said: Stub];
  const hashOf = (items: readonly Noted[]) => {
    const { records } = rig();
    for (const [position, id, item, said] of items) records.note(position, id, keptOf(said), item);
    return toHex(records.get(CHANNEL, keyOf(root))?.hash ?? new Uint8Array());
  };
  const a: Noted = [0, idOf(0), root, root];
  const b: Noted = [1, idOf(1), turn, turn];
  const whole = hashOf([a, b]);
  assert.equal(whole.length, 64);
  assert.equal(hashOf([a, b]), whole);
  assert.equal(
    hashOf([a, [1, idOf(1), erased(turn), turn]]),
    whole,
    "a tombstone holds what the hash takes",
  );
  const moved = t.bot("started", 2, { re: ref(root), thread: ref(root) });
  for (const other of [
    [a],
    [b, a],
    [a, [2, idOf(1), turn, turn]],
    [a, [1, idOf(9), turn, turn]],
    [a, [1, idOf(1), moved, moved]],
    [[0, idOf(9), root, root], b],
  ] satisfies Noted[][])
    assert.notEqual(hashOf(other), whole);
});

test("a thread that left the copy is wanted nothing of until an item of it is noted again [model copy rule 6]", () => {
  const { records, note, of } = rig();
  const { t, root, turn, line } = asked();
  note(root, turn, line);
  assert.equal(of(root).left, false);
  of(root).left = true;
  const held = [root, turn, line];
  assert.deepEqual(
    held.map((s) => records.wants(s, held)),
    [false, false, false],
  );
  note(t.bot("text", 4, { thread: ref(root), time: 13 }));
  assert.equal(of(root).left, false);
  assert.deepEqual(
    held.map((s) => records.wants(s, held)),
    [true, true, true],
  );
});

const OTHER = fill(8);

/** What a reader of every header of the thread of `root` works out (`openThreads`, and what is left of erased items). */
function fromAll(root: Stub, held: readonly (Stub | Erased)[], removed: boolean) {
  const stubs = held.filter(isStub);
  const erased = held.filter((x): x is Erased => !isStub(x));
  const first = stubs.find((s) => rootKey(s) === keyOf(root) && written(s) && rootBot(s));
  const bot = first && rootBot(first);
  const holds = holding(stubs, written, erased);
  const live = bot && !(removed && bytesEqual(bot, BOT));
  const open = live ? stubs.filter((s) => holds(s, bot)).map(rootKey) : [];
  const state = stubs.findLast((s) => fieldSlot(s.h) === "state" && written(s))?.position ?? 0;
  if (live && erased.length === 0)
    assert.equal(openThreads(stubs, written).has(keyOf(root)), open.length > 0, "openThreads");
  return { bot, open: [...new Set(open)].sort(), state };
}

/** What the record of `root` says, as `fromAll` gives it. */
function said(records: ThreadRecords, root: Stub) {
  const record = records.get(CHANNEL, keyOf(root));
  assert.ok(record, "a record");
  return { bot: record.bot, open: [...record.open].sort(), state: record.state };
}

/** A message as a device is given it: its header, or what is left of it once erased. */
type Given = [s: Stub, gone?: boolean];
const heldOf = ([s, gone]: Given): Stub | Erased => (gone ? erased(s) : s);

/** `s` sent again after a drop: the same name, in another run, at a place after it (security design 5.6). */
const resent = (t: Heads, s: Stub): Stub => {
  const copy = { ...s, position: t.list.length, h: { ...s.h, run: fill(7, 16) } };
  t.list.push(copy);
  return copy;
};
const nameOf = (x: Stub | Erased): string =>
  isStub(x) ? rootKey(x) : refKey({ device: x.sender, name: x.name });

/**
 * Notes `given` one at a time, at the positions of their order, and asks the record after each what a reader of all those
 * noted works out. A second record is also worked out again from all of them each time, as a reading does while it holds
 * them: both say the same. A record noted alone has no headers to decide from, so from the first name given again, or
 * placed after its end, the second alone is asked. `removed` is whether the bot's device is removed before the first.
 */
function alone(given: readonly Given[], { removed = false, at = "" } = {}) {
  const placed = given.map(([s, gone], position): Given => [{ ...s, position }, gone]);
  const root = (placed[0] as Given)[0];
  const [one, two] = [rig(), rig()];
  if (removed) for (const x of [one, two]) x.gone.push(BOT);
  const held: (Stub | Erased)[] = [];
  let late = false;
  for (const [i, x] of placed.entries()) {
    const [s] = x;
    late ||= held.some(
      (e) =>
        nameOf(e) === keyOf(s) ||
        (isStub(e) && e.h.closes && e.h.re && refKey(e.h.re) === keyOf(s)),
    );
    for (const { records } of [one, two])
      records.note(s.position, idOf(s.position), keptOf(s), heldOf(x));
    held.push(heldOf(x));
    const where = `${at} after ${i + 1} of ${placed.length}`;
    const whole = fromAll(root, held, removed);
    if (!late) assert.deepEqual(said(one.records, root), whole, `noted alone, ${where}`);
    two.reopen(root, held);
    assert.deepEqual(said(two.records, root), whole, `worked out again, ${where}`);
  }
  const asked = late ? two : one;
  const record = () => asked.of(root);
  return { ...asked, root, placed, held, record, open: () => [...record().open].sort() };
}
/**
 * A device that saved after the first `saved` items of `given` and was restored: of those it holds no change of a line,
 * which no file keeps. After each later item its record says what a reader of all of them works out.
 */
function restored(given: readonly Given[], saved: number, at = "") {
  const placed = given.map(([s, gone], position): Given => [{ ...s, position }, gone]);
  const root = (placed[0] as Given)[0];
  const before = rig();
  for (const x of placed.slice(0, saved))
    before.records.note(x[0].position, idOf(x[0].position), keptOf(x[0]), heldOf(x));
  before.records.settle(() => placed.slice(0, saved).map(heldOf));
  const after = rig();
  after.records.restore(before.records.saved());
  const all = placed.map(heldOf);
  const held = all.filter((h, i) => i >= saved || !isStub(h) || rowOf(h.h) !== "line-change");
  for (const [i, x] of placed.entries()) {
    if (i < saved) continue;
    after.records.note(x[0].position, idOf(x[0].position), keptOf(x[0]), heldOf(x));
    after.records.settle(() => held.slice(0, held.indexOf(all[i] as Stub) + 1));
    assert.deepEqual(
      said(after.records, root),
      fromAll(root, all.slice(0, i + 1), false),
      `${at} saved after ${saved}, after ${i + 1} of ${placed.length}`,
    );
  }
  return saved === placed.length ? [] : [...after.of(root).open].sort();
}
const keys = (...items: Stub[]) => items.map(keyOf).sort();
const given = (...items: Stub[]): Given[] => items.map((s) => [s]);

test("noted alone, a prompt is open until the turn that answers it ends, and nothing of an ended turn is kept [model copy rule 1]", () => {
  const { t, root, turn, closing } = asked();
  const follow = t.prompt(30, { thread: ref(root) });
  const other = t.prompt(31, { thread: ref(root), to: OTHER });
  const end = closing();
  const again = t.bot("started", 32, { re: ref(follow), thread: ref(root) });
  const cut = t.bot("ended", 33, { re: ref(again), thread: ref(root) });
  const retry = t.bot("started", 34, { re: ref(follow), thread: ref(root) });
  assert.deepEqual(alone(given(root)).open(), keys(root));
  assert.deepEqual(alone(given(root, turn)).open(), keys(root), "at work");
  const both = alone(given(root, turn, follow, other, end));
  assert.deepEqual(both.open(), keys(follow, other), "another bot's prompt is the thread bot's");
  const done = alone(given(root, turn, end, follow, again, cut, retry));
  assert.deepEqual(done.open(), [], "a prompt whose turn ended stays ended, whatever starts later");
  assert.deepEqual(done.record().prompts, []);
});

test("noted alone, a turn no prompt opened, a request and a line are open until their bot ends them [model copy rule 1]", () => {
  const t = new Heads();
  const turn = t.bot("started", 1);
  const request = t.bot("request", 2, { re: ref(turn), thread: ref(turn) });
  const line = t.bot("line", 3, { re: ref(turn), thread: ref(turn) });
  // Another bot's request is not the thread's.
  const others = t.bot("request", 4, { sender: OTHER, re: ref(turn), thread: ref(turn) });
  assert.deepEqual(alone(given(turn, request, line, others)).open(), keys(turn, request, line));
  const outcome = t.bot("outcome", 5, { re: ref(request), thread: ref(turn) });
  const over = t.bot("line-change", 6, { re: ref(line), thread: ref(turn), closes: true });
  const end = t.bot("ended", 7, { re: ref(turn), thread: ref(turn) });
  assert.deepEqual(alone(given(turn, request, line, others, outcome, over, end)).open(), []);
});

test("noted alone, an erased closing leaves its prompt open, and an erased start says started and over until another starts", () => {
  const { t, root, turn, closing } = asked();
  const end = closing();
  const again = t.bot("started", 40, { re: ref(root) });
  assert.deepEqual(alone([[root], [turn], [end, true]]).open(), keys(root));
  const over = alone([[root], [turn, true], [end, true]]);
  assert.deepEqual(over.open(), []);
  assert.deepEqual(alone([[root], [turn, true], [end, true], [again]]).open(), keys(root));
  assert.deepEqual(alone([[root], [again], [turn, true]]).open(), keys(root));
  // A thread whose first item is erased has no bot, and nothing of it is open.
  assert.deepEqual(alone([[root, true], [turn]]).open(), []);
});

test("noted alone, a removed bot is at work on nothing, whether it was removed before or after [model copy rule 1]", () => {
  const { root, turn, line } = asked();
  assert.deepEqual(alone(given(root, turn, line), { removed: true }).open(), []);
  const later = alone(given(root, turn, line));
  later.gone.push(BOT);
  later.reopen(later.root, []);
  assert.deepEqual([later.record().open, later.record().prompts], [[], []]);
});

test("the record keeps the position of the newest state an app wrote, so that `Done` is asked at a first reading [model copy rule 1]", () => {
  const { t, root, turn } = asked();
  const first = t.add({ row: "state", name: 40, thread: ref(root) });
  const second = t.add({ row: "state", name: 41, thread: ref(root) });
  const forged = t.bot("state", 42, { thread: ref(root) });
  assert.equal(alone(given(root, turn)).record().state, 0);
  assert.equal(alone(given(root, first, turn, second, forged)).record().state, 3);
  assert.equal(alone([[root], [first], [second, true]]).record().state, 1, "the one left");
  // Held in part, as after a launch, it stays; held whole with the newest deleted, the one left is it.
  const noted = alone(given(root, first, second));
  noted.reopen(noted.root, noted.held.slice(0, 2));
  assert.equal(noted.record().state, 2);
  noted.reopen(noted.root, [noted.root, noted.held[1] as Stub, erased(second)]);
  assert.equal(noted.record().state, 1);
});

/** Takes what a deletion of `target` covers out of the record, as one of every device of the person does. */
function deletion(x: ReturnType<typeof alone>, target: Stub) {
  const rows = x.placed.map(([{ h }]) => h);
  const covered = new Covered(rows, [ref(target)], () => true).members().map(refKey);
  const before = [...x.record().open];
  const taken = x.records.close(x.record(), new Set(covered));
  const gone = new Set(covered);
  const left = x.placed.map(([s, erasedBefore]): Given => [s, erasedBefore || gone.has(keyOf(s))]);
  return { taken, before, whole: fromAll(x.root, left.map(heldOf), false) };
}

test("a deletion takes a prompt, a turn's start, a request or a line out of the record as all the headers say [model copy rule 1]", () => {
  const { t, root, turn, line, closing } = asked();
  const follow = t.prompt(30, { thread: ref(root) });
  const again = t.bot("started", 31, { re: ref(follow), thread: ref(root) });
  const retry = t.bot("started", 32, { re: ref(follow), thread: ref(root) });
  const request = t.bot("request", 33, { re: ref(again), thread: ref(root) });
  const world = given(root, turn, line, closing(), follow, again, retry, request);
  for (const target of [root, turn, follow, again, request, line]) {
    const x = alone(world);
    const { whole } = deletion(x, x.placed.find(([s]) => keyOf(s) === keyOf(target))?.[0] as Stub);
    assert.deepEqual(said(x.records, x.root).open, whole.open, String(target.position));
  }
  // The last start of a prompt: it started and is over, and the record says it took something.
  const x = alone(given(root, follow, again));
  x.records.close(x.record(), new Set([keyOf(again)]));
  assert.deepEqual(x.open(), keys(root));
  assert.equal(x.records.close(x.record(), new Set([keyOf(turn)])), false);
  // Of what ended an item the record keeps nothing: the whole thread says that the item is open again.
  const end = closing();
  const answered = alone(given(root, turn, end));
  assert.deepEqual(answered.open(), []);
  answered.reopen(answered.root, [answered.root, answered.held[1] as Stub, erased(end)]);
  assert.deepEqual(answered.open(), keys(root));
});

test("reopened from nothing, or from all but the changes of lines, a record says what it was noted to say [model copy rule 1]", () => {
  const { t, root, turn, line, change, closing } = asked();
  const follow = t.prompt(30, { thread: ref(root) });
  const again = t.bot("started", 31, { re: ref(follow), thread: ref(root) });
  const other = t.bot("line", 32, { re: ref(again), thread: ref(root) });
  const x = alone(
    given(root, turn, line, change(4, { closes: true }), closing(), follow, again, other),
  );
  const saved = () => [[...x.record().open].sort(), x.record().prompts, x.record().state];
  const noted = structuredClone(saved());
  x.reopen(x.root, []);
  assert.deepEqual(saved(), noted);
  x.reopen(
    x.root,
    x.held.filter((h) => !isStub(h) || rowOf(h.h) !== "line-change"),
  );
  assert.deepEqual(saved(), noted);
  x.reopen(x.root, [x.held[6] as Stub]);
  assert.deepEqual(saved(), noted, "a turn's start held alone");
  x.reopen(x.root, [erased(follow)]);
  assert.deepEqual(x.record().prompts, [], "what is left of a prompt takes it out");
});

test("reopened whole, a record is in the order of one noted from the start: a device that fetched a thread saves what one that read it does [model copy rule 1]", () => {
  const { t, root, turn, closing } = asked();
  const end = closing();
  const follow = t.prompt(30, { thread: ref(root) });
  const fetched = alone(given(root, turn, end, follow));
  fetched.reopen(fetched.root, [
    fetched.root,
    fetched.held[1] as Stub,
    erased(end),
    fetched.held[3] as Stub,
  ]);
  const read = alone([[root], [turn], [end, true], [follow]]);
  const saved = (x: typeof read) => [x.record().open, x.record().prompts];
  assert.deepEqual(saved(fetched), saved(read));
});

test("a name given again is ended for every copy of it, as all the headers say, after a restore too", () => {
  const { t, root, turn, line, change, closing } = asked();
  const end = closing();
  const follow = t.prompt(30, { thread: ref(root) });
  const again = t.bot("started", 31, { re: ref(follow), thread: ref(root) });
  const request = t.bot("request", 32, { re: ref(again), thread: ref(root) });
  const outcome = t.bot("outcome", 33, { re: ref(request), thread: ref(root) });
  const done = t.bot("closing", 34, { re: ref(again), thread: ref(root) });
  const world = [root, turn, line, change(4, { closes: true }), end, follow, again, request];
  world.push(outcome, done);
  for (const [what, s] of Object.entries({ root, follow, line, request, turn, again })) {
    const twice = given(...world, resent(t, s));
    const x = alone(twice, { at: what });
    assert.deepEqual([x.open(), x.record().prompts], [[], []], what);
    for (let saved = 0; saved <= twice.length; saved++) restored(twice, saved, what);
  }
  // A turn no prompt opened, and a line still open given again: one name, open.
  const u = new Heads();
  const own = u.bot("started", 1);
  const ended = u.bot("ended", 2, { re: ref(own) });
  const twice = given(own, ended, resent(u, own));
  assert.deepEqual(alone(twice).open(), []);
  for (let saved = 0; saved <= twice.length; saved++) restored(twice, saved);
  const open = asked();
  const copy = resent(open.t, open.line);
  const still = given(open.root, open.turn, open.line, copy);
  assert.deepEqual(alone(still).open(), keys(open.root, open.line));
  for (let saved = 0; saved < still.length; saved++)
    assert.deepEqual(restored(still, saved), keys(open.root, open.line));
});

test("an end placed before what it ends closes it, as all the headers say [model copy rule 1]", () => {
  const t = new Heads();
  const root = t.prompt(1);
  const later = { device: BOT, name: fill(2, 16) };
  const prompted = { device: ALICE, name: fill(3, 16) };
  const outcome = t.bot("outcome", 4, { re: later, thread: ref(root) });
  const request = t.bot("request", 2, { re: ref(root), thread: ref(root) });
  const notRun = t.bot("not-run", 5, { re: prompted, thread: ref(root) });
  const follow = t.prompt(3, { thread: ref(root) });
  assert.deepEqual(alone(given(root, outcome, request, notRun, follow)).open(), keys(root));
  // A turn's end before its start, of a prompt whose header is not held.
  const u = new Heads();
  const prompt = u.prompt(1);
  const end = u.bot("closing", 3, { re: { device: BOT, name: fill(2, 16) }, thread: ref(prompt) });
  const turn = u.bot("started", 2, { re: ref(prompt) });
  const x = rig();
  x.note(prompt, end, turn);
  assert.deepEqual(x.reopen(prompt, [end, turn]), []);
});

test("held in part, a prompt is judged by the starts the record knows too, not by a tombstone alone [model copy rule 1]", () => {
  const { t, root, turn } = asked();
  const again = t.bot("started", 40, { re: ref(root) });
  const { note, reopen } = rig();
  note(root, turn, again);
  assert.deepEqual(reopen(root, [root, erased(turn)]), [keyOf(root)]);
});

test("a prompt marked over stays so when reopened from part, until a turn of it starts [model copy rule 1]", () => {
  const { root, turn, t } = asked();
  const again = t.bot("started", 40, { re: ref(root) });
  for (const erase of [
    (x: ReturnType<typeof rig>) => {
      x.note(turn);
      x.records.close(x.of(root), new Set([keyOf(turn)]));
    },
    (x: ReturnType<typeof rig>) =>
      x.records.note(turn.position, idOf(turn.position), keptOf(turn), erased(turn)),
  ]) {
    const x = rig();
    x.note(root);
    erase(x);
    assert.deepEqual(x.of(root).open, []);
    assert.deepEqual(x.reopen(root, [root]), []);
    x.note(resent(t, root));
    assert.deepEqual(x.of(root).open, [keyOf(root)], "given again with no headers to decide from");
    assert.deepEqual(x.reopen(root, [root]), [], "the header held from before says it was over");
    x.note(again);
    assert.deepEqual(x.reopen(root, [root, again]), [keyOf(root)]);
  }
});

test("a reopen asks once whether the bot is active, however many items it holds [model copy rule 1]", () => {
  const { t, root, turn, line, closing } = asked();
  let asks = 0;
  const records = new ThreadRecords(
    platform,
    written,
    () => ++asks > 0,
    () => true,
  );
  const items = [root, turn, line, closing()];
  for (let i = 0; i < 50; i++)
    items.push(t.bot("piece", 100 + i, { re: ref(turn), thread: ref(root) }));
  for (const s of items) records.note(s.position, idOf(s.position), keptOf(s), s);
  asks = 0;
  records.settle(() => items);
  assert.equal(asks, 1);
});

test("the changed records are told for a change of what they say, the state included, and not for another order [model copy rule 1]", () => {
  const { t, root, turn, line } = asked();
  const state = t.add({ row: "state", name: 40, thread: ref(root) });
  const { records, note, of } = rig();
  note(root, turn, line, state);
  records.settle(() => [root, turn, line, state]);
  records.changed();
  const order = [...of(root).open];
  records.touch(of(root), false);
  records.settle(() => [root]);
  assert.notDeepEqual(of(root).open, order, "the same names in another order");
  assert.deepEqual(records.changed(), []);
  records.touch(of(root), false);
  records.settle(() => [root, turn, line, erased(state)]);
  assert.equal(of(root).state, 0);
  assert.deepEqual(records.changed(), [of(root)]);
});

test("what `saved` gave is unchanged by what is noted after it", () => {
  const { root, turn, closing } = asked();
  const { records, note } = rig();
  note(root);
  const saved = records.saved();
  const before = structuredClone(saved);
  note(turn, closing());
  assert.deepEqual(saved, before);
});

/**
 * A thread made at random: its items in an order a relay may give them, in which one that names another comes after it,
 * the first item of the thread first. Some of them are erased.
 */
function world(rand: ReturnType<typeof seeded>): Given[] {
  const t = new Heads();
  let n = 0;
  const name = () => ++n;
  const root = rand.chance(0.85) ? t.prompt(name()) : t.bot("started", name());
  const thread = ref(root);
  const needs = new Map<Stub, Stub[]>([[root, []]]);
  const add = (s: Stub, ...of: Stub[]) => void needs.set(s, [root, ...of]);
  const rows = (row: string) => [...needs.keys()].filter((s) => rowOf(s.h) === row);
  const on = (row: string, then: (named: Stub) => void) => () => {
    const held = rows(row);
    if (held.length > 0) then(rand.pick(held));
  };
  const bot = () => (rand.chance(0.85) ? BOT : OTHER);
  /** An item of a bot that names `of`; of the first item it may leave `thread` out, as a notice does. */
  const names = (row: Parameters<Heads["bot"]>[0], of: Stub, over = {}) => {
    const inside = of !== root || rand.chance(0.5);
    add(t.bot(row, name(), { re: ref(of), ...(inside && { thread }), ...over }), of);
  };
  const actions = [
    () => add(t.prompt(name(), { thread, to: bot() })),
    () => add(t.bot("started", name(), { thread, sender: bot() })),
    () => add(t.add({ row: "state", name: name(), thread })),
    () => add(t.bot("state", name(), { thread })),
    on("prompt", (p) => names("started", p, { sender: bot() })),
    on("prompt", (p) => names("started", p)),
    on("prompt", (p) => names("not-run", p)),
    on("started", (s) => names("request", s, { thread, sender: s.h.sender })),
    on("started", (s) => names("line", s, { thread, sender: s.h.sender })),
    on("started", (s) => names("piece", s, { thread, sender: s.h.sender })),
    on("started", (s) => names("closing", s, { thread, sender: s.h.sender })),
    on("started", (s) => names("ended", s, { thread, sender: bot() })),
    on("started", (s) => names("closing", s, { thread, sender: ALICE })),
    on("request", (r) => names("outcome", r, { thread, sender: r.h.sender })),
    on("line", (l) => names("line-change", l, { thread, sender: l.h.sender })),
    on("line", (l) => names("line-change", l, { thread, sender: l.h.sender, closes: true })),
  ];
  /** One of them given again: it comes after the first copy, as whatever names it does. */
  const again = () => {
    const s = rand.pick([...needs.keys()]);
    add(resent(t, s), s);
  };
  const twice = rand.chance(0.5);
  for (let i = rand.int(30); i > 0; i--)
    if (twice && rand.chance(0.15)) again();
    else rand.pick(actions)();
  const order: Stub[] = [];
  const left = new Set(needs.keys());
  while (left.size > 0) {
    const s = rand.pick([...left].filter((x) => needs.get(x)?.every((of) => !left.has(of))));
    left.delete(s);
    order.push(s);
  }
  const part = rand.pick([0, 0, 0.1, 0.4]);
  // A deletion takes a name, so every copy of it.
  const gone = new Map(order.map((s) => [keyOf(s), rand.chance(part)]));
  return order.map((s) => [s, gone.get(keyOf(s))]);
}

const WORLDS = 1500;

test(`noted alone, ${WORLDS} threads made at random say after each item what all their headers say, and what a deletion leaves [model copy rule 1]`, () => {
  for (let seed = 1; seed <= WORLDS; seed++) {
    const rand = seeded(seed);
    const removed = rand.chance(0.1);
    const made = world(rand);
    const x = alone(made, { removed, at: `seed ${seed},` });
    if (removed) continue;
    restored(made, rand.int(made.length + 1), `seed ${seed},`);
    const noted = said(x.records, x.root);
    const partial = x.held.filter((h) => !isStub(h) || rowOf(h.h) !== "line-change");
    for (const held of [[], partial]) {
      x.reopen(x.root, held);
      assert.deepEqual(said(x.records, x.root), noted, `seed ${seed}, reopened from part`);
    }
    // A deletion that takes an ending opens again what it ended, which only the whole thread says. The end of one of two
    // turns of a prompt is the prompt's end, so a start that was ended and has another beside it is one too.
    const items = x.placed.map(([s]) => s);
    const named = (s: Stub) => (s.h.re ? refKey(s.h.re) : undefined);
    const ended = (s: Stub) => items.some((e) => e.h.closes && named(e) === keyOf(s));
    const beside = (s: Stub) =>
      s.h.re && items.some((o) => o !== s && rowOf(o.h) === "started" && named(o) === named(s));
    const targets = items.filter(
      (s) =>
        ["prompt", "request", "line"].includes(rowOf(s.h) ?? "") ||
        (rowOf(s.h) === "started" && !(beside(s) && ended(s))),
    );
    if (targets.length === 0) continue;
    const { whole } = deletion(x, rand.pick(targets));
    assert.deepEqual(said(x.records, x.root).open, whole.open, `seed ${seed}, after a deletion`);
  }
});
