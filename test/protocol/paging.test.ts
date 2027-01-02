/**
 * What the app asks of the relay, chosen from the headers of the stubs (paged-history design 4.3 point 4, 5.2, 5.3). A test
 * named after one of the model's ends with ` [model L...]`; the model is `actions/scripts/2026-11-13-app-protocol-model`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { idKey } from "../../src/protocol/device-log.ts";
import { refKey } from "../../src/protocol/device-reader.ts";
import { head, rowOf, rowRule } from "../../src/protocol/items.ts";
import type { MessageHeader, Reference } from "../../src/protocol/messages.ts";
import {
  fallbacks,
  membersOf,
  newestFields,
  openThreads,
  PAGE,
  pageOf,
  startSet,
  threadsOf,
} from "../../src/protocol/paging.ts";
import type { Stub } from "../../src/protocol/reading.ts";
import type { RowName } from "../../src/protocol/table.ts";
import { fill } from "../relay/world.ts";
import { lcg } from "../support/lcg.ts";

const ALICE = fill(1);
const BOT = fill(2);
// As the app asks it, of these two devices.
const written = (s: Stub): boolean =>
  !rowRule(s.h, idKey(s.h.sender) === idKey(ALICE) ? "app" : "bot", false);

/** A list of stubs, each at the position it is given in the order of the calls. */
class Heads {
  list: Stub[] = [];
  add(
    { row, ...h }: Omit<Partial<MessageHeader>, "name"> & { row: RowName; name: number },
    position = this.list.length,
  ): Stub {
    const header = {
      channel: fill(9),
      counter: 1,
      epoch: fill(3),
      sender: ALICE,
      run: fill(4, 16),
      incarnation: fill(5, 16),
      time: 0,
      blobs: [],
      ...head(row),
      ...h,
      name: fill(h.name, 16),
    } as MessageHeader;
    const stub = { position, h: header, header: new Uint8Array(), epochs: 1, length: 1 };
    this.list.push(stub);
    return stub;
  }
  prompt = (name: number, over: Omit<Partial<MessageHeader>, "name"> = {}) =>
    this.add({ row: "prompt", name, to: BOT, ...over });
  bot = (row: RowName, name: number, over: Omit<Partial<MessageHeader>, "name"> = {}) =>
    this.add({ row, name, sender: BOT, ...over });
  /** The bot's turn of `prompt`: its start, named `name`, and the closing that ends it, named one past it. */
  answer = (name: number, prompt: Stub, over: Omit<Partial<MessageHeader>, "name"> = {}) => {
    const start = this.bot("started", name, { re: ref(prompt), ...over });
    this.bot("closing", name + 1, { re: ref(start), ...over });
    return start;
  };
}
const ref = (s: Stub): Reference => ({ device: s.h.sender, name: s.h.name });
const positions = (list: readonly Stub[] | undefined) => list?.map((s) => s.position);
const none = () => false;

test("a thread is open while it holds a prompt with no turn ended and no not-run of its bot, or a request no outcome of its bot closes [model L5]", () => {
  const t = new Heads();
  const lone = t.prompt(1); // never answered
  const answered = t.prompt(2);
  t.answer(30, answered);
  const ended = t.prompt(4);
  t.bot("ended", 5, { re: ref(t.bot("started", 32, { re: ref(ended) })) });
  const notRun = t.prompt(6);
  t.bot("not-run", 7, { re: ref(notRun) });
  const asked = t.prompt(8); // answered root with a follow-up prompt of the thread that is not
  t.answer(34, asked, { thread: ref(asked) });
  t.prompt(10, { thread: ref(asked) });
  const waiting = t.prompt(11);
  const turn = t.answer(36, waiting, { thread: ref(waiting) });
  t.bot("request", 13, { re: ref(turn), thread: ref(waiting) });
  const closed = t.prompt(14);
  const other = t.answer(38, closed, { thread: ref(closed) });
  const asked2 = t.bot("request", 16, { re: ref(other), thread: ref(closed) });
  t.bot("outcome", 17, { re: ref(asked2), thread: ref(closed) });
  const noBot = t.add({ row: "text", name: 18 }); // a text with no `to` is no thread's root
  const open = [...openThreads(t.list, written).keys()];
  assert.deepEqual(
    open.sort(),
    [lone, asked, waiting].map((s) => idKey(s.h.sender) + idKey(s.h.name)).sort(),
  );
  assert.equal(open.includes(idKey(noBot.h.sender) + idKey(noBot.h.name)), false);
  assert.equal(open.length, 3, "an outcome and a turn's end close nothing else");
});

test("a decision closes no request, and a prompt another sender answered stays open: only the thread's bot counts [model L5]", () => {
  const t = new Heads();
  const root = t.prompt(1);
  const turn = t.answer(2, root);
  const request = t.bot("request", 4, { re: ref(turn), thread: ref(root) });
  t.add({ row: "decision", name: 5, to: BOT, re: ref(request), thread: ref(root) });
  assert.equal(openThreads(t.list, written).size, 1, "a decision is no outcome: the request waits");
  const other = new Heads();
  const p = other.prompt(1);
  const theirs = other.add({ row: "started", name: 2, sender: fill(77), re: ref(p) });
  other.add({ row: "closing", name: 3, sender: fill(77), re: ref(theirs) });
  assert.equal(
    openThreads(other.list, written).size,
    1,
    "a turn of a bot the root's `to` does not name",
  );
});

test("a thread's members are its root, what names it as `thread` and what names it by `re`, a root's notices included [model L14]", () => {
  const t = new Heads();
  const root = t.prompt(1);
  const start = t.bot("started", 2, { re: ref(root) }); // of a turn of the root: no thread
  const part = t.bot("piece", 3, { re: { device: BOT, name: fill(50, 16) }, thread: ref(root) });
  const other = t.prompt(4);
  t.answer(5, other);
  assert.deepEqual(
    positions(membersOf(t.list, ref(root))),
    [root, start, part].map((s) => s.position),
  );
});

test("the start set takes the space whole but a bot's older profile and usage, and of a channel its newest name and each bot's newest state [model L5, L15]", () => {
  const space = new Heads();
  const [p1, p2, u1, u2, arrangement] = [
    space.bot("profile", 1),
    space.bot("profile", 2),
    space.bot("usage", 3),
    space.bot("usage", 4),
    space.add({ row: "sidebar", name: 5 }),
  ];
  const otherBot = space.add({ row: "profile", name: 6, sender: fill(8) });
  assert.deepEqual(
    startSet(space.list, true, written),
    [p2, u2, arrangement, otherBot].map((s) => s.position),
  );
  assert.equal(startSet(space.list, true, written).includes(p1.position), false);
  assert.equal(startSet(space.list, true, written).includes(u1.position), false);
  const c = new Heads();
  c.add({ row: "channel-name", name: 1 });
  const n2 = c.add({ row: "channel-name", name: 2 });
  c.add({ row: "text", name: 3 });
  c.bot("channel", 4);
  const s2 = c.bot("channel", 5);
  const s3 = c.bot("channel", 6, { sender: fill(8) });
  assert.deepEqual(
    startSet(c.list, false, written),
    [n2, s2, s3].map((s) => s.position),
  );
});

test("the state before a newest one that does not read is asked once the newest are answered [model L15]", () => {
  const c = new Heads();
  const a = c.bot("channel", 1);
  c.bot("channel", 2);
  c.bot("channel", 3, { sender: fill(8) });
  assert.deepEqual(
    fallbacks(c.list, ["channel"], none),
    [a.position],
    "one bot's newest does not read, the other has one only",
  );
  assert.deepEqual(
    fallbacks(c.list, ["channel"], () => true),
    [],
    "the newest reads",
  );
});

test("a page is the newest messages below the floor that are not held, in ascending order, and says when nothing older is left [model L12]", () => {
  const t = new Heads();
  for (let i = 0; i < PAGE + 5; i++) t.add({ row: "text", name: i % 200 });
  const first = pageOf(t.list, t.list.length, none, none);
  assert.equal(first.positions.length, PAGE);
  assert.deepEqual(
    first.positions,
    [...first.positions].sort((a, b) => a - b),
  );
  assert.equal(first.positions[0], 5);
  assert.equal(first.lowest, 5);
  assert.equal(first.done, false);
  const held = (p: number) => p >= 5;
  const second = pageOf(t.list, 5, held, none);
  assert.deepEqual(second.positions, [0, 1, 2, 3, 4]);
  assert.equal(second.done, true);
  const empty = pageOf(t.list, 0, none, none);
  assert.deepEqual(empty, { positions: [], lowest: undefined, done: true });
  // What is held is skipped, whatever its place.
  assert.deepEqual(pageOf(t.list, 4, (p) => p === 2, none).positions, [0, 1, 3]);
});

test("a page names its newest messages alone, whose threads the link asks whole, and a thread's page keeps to the thread's members [model L14]", () => {
  const t = new Heads();
  const root = t.prompt(1);
  t.bot("closing", 2, { re: ref(root) });
  for (let i = 0; i < PAGE; i++) t.add({ row: "text", name: 20 + i });
  const inThread = t.prompt(3, { thread: ref(root) });
  const outside = t.add({ row: "text", name: 4 });
  const floor = t.list.length;
  const channel = pageOf(t.list, floor, none, none);
  assert.equal(channel.positions.length, PAGE);
  assert.equal(channel.positions.includes(root.position), false);
  assert.equal(channel.positions.includes(outside.position), true);
  const thread = pageOf(t.list, floor, none, none, ref(root));
  assert.deepEqual(thread.positions, [root.position, root.position + 1, inThread.position]);
  assert.equal(thread.done, true);
});

test("a field message takes none of a page's places and leaves nothing older to ask [model thread fields 6 point 6]", () => {
  const t = new Heads();
  const root = t.prompt(1);
  const fields = new Set<number>();
  const field = (name: number) => {
    const s = t.bot("title", name, {
      thread: ref(root),
      re: { device: BOT, name: fill(name + 200, 16) },
    });
    fields.add(s.position);
    return s;
  };
  const isField = (s: Stub) => fields.has(s.position);
  field(2);
  for (let i = 0; i < PAGE; i++) t.add({ row: "text", name: 10 + i });
  const title = field(3);
  const floor = t.list.length;
  const page = pageOf(t.list, floor, none, isField);
  assert.deepEqual(
    page.positions,
    t.list.slice(2, 2 + PAGE).map((s) => s.position),
    "the 100 ordinary messages, no field",
  );
  assert.equal(page.positions.includes(title.position), false);
  assert.equal(page.done, false, "the root is left");
  const last = pageOf(t.list, 2, none, isField);
  assert.deepEqual(last, { positions: [0], lowest: 0, done: true });
  const fieldsOnly = pageOf(t.list, 2, (p) => p !== 1, isField);
  assert.deepEqual(
    fieldsOnly,
    { positions: [], lowest: undefined, done: true },
    "a field alone below the floor is nothing to ask",
  );
});

test("a channel's state takes none of a page's places and leaves nothing older to ask: the start set brings the newest [running step design 4.2]", () => {
  const t = new Heads();
  const state = (name: number) => t.bot("channel", name);
  state(1);
  for (let i = 0; i < PAGE; i++) {
    t.add({ row: "text", name: 10 + i });
    state(120 + i);
  }
  const page = pageOf(t.list, t.list.length, none, none);
  assert.deepEqual(
    page.positions,
    positions(t.list.filter((s) => rowOf(s.h) === "text")),
    "the 100 ordinary messages, no state",
  );
  assert.equal(page.done, true, "a state alone below the floor is nothing to ask");
});

// Advisory vvg6, F5: the relay and the checker do not refuse two messages of one sender with one name, so every function that keys by
// sender and name must read such a list without throwing.
test("two messages of one sender and name make no thread's bot undefined: the root is the one with a `to` and no thread, whichever comes first [advisory vvg6 F5]", () => {
  const forged = (order: "plain first" | "root first") => {
    const t = new Heads();
    const plain = { row: "text" as const, name: 1 };
    const root = { row: "control" as const, name: 1, to: BOT };
    for (const h of order === "plain first" ? [plain, root] : [root, plain]) t.add(h);
    t.bot("request", 9, {
      re: { device: BOT, name: fill(6, 16) },
      thread: { device: ALICE, name: fill(1, 16) },
    });
    return t;
  };
  for (const order of ["plain first", "root first"] as const) {
    const t = forged(order);
    let open: Map<string, readonly Stub[]> | undefined;
    assert.doesNotThrow(() => {
      open = openThreads(t.list, written);
    }, order);
    assert.deepEqual(
      [...(open?.keys() ?? [])],
      [idKey(ALICE) + idKey(fill(1, 16))],
      `${order}: the request the thread holds waits for an edit of its bot`,
    );
  }
});

test("a name with no root that has a `to` and no thread opens no thread, and a request of the bot's thread named by a stub with no `to` is skipped [advisory vvg6 F5]", () => {
  const t = new Heads();
  t.bot("text", 1);
  t.bot("text", 1, { thread: { device: ALICE, name: fill(5, 16) } }); // same name, a thread: no root
  t.bot("request", 9, { thread: { device: BOT, name: fill(1, 16) } });
  assert.doesNotThrow(() => openThreads(t.list, written));
  assert.equal(openThreads(t.list, written).size, 0);
});

test("a stub of a root's name with no `to`, placed before the root, never stands for the root: threadsOf names the stub that is the root and keeps both as members [advisory vvg6 F5, review 1]", () => {
  const t = new Heads();
  const stub = t.bot("text", 1, { re: { device: ALICE, name: fill(9, 16) } }); // same sender and name, no `to`
  const root = t.bot("change", 1, { to: BOT, re: { device: ALICE, name: fill(8, 16) } });
  const thread = threadsOf(t.list).get(idKey(BOT) + idKey(root.h.name));
  assert.equal(thread?.root, root);
  assert.deepEqual(positions(thread?.members), [stub.position, root.position]);
});

test("every function of the file reads a list in which two messages of one sender share a name: no throw, and the answer holds both [advisory vvg6 F5 audit]", () => {
  const t = new Heads();
  const first = t.add({ row: "text", name: 1, sender: BOT });
  const second = t.add({
    row: "change",
    name: 1,
    sender: BOT,
    to: BOT,
    re: { device: BOT, name: fill(7, 16) },
  });
  const member = t.bot("request", 9, { thread: ref(first) });
  const state1 = t.bot("channel", 20);
  const state2 = t.bot("channel", 20); // the same name and kind again: the newest is the later one
  const root = ref(first);
  assert.deepEqual(
    positions(membersOf(t.list, root)),
    [first, second, member].map((s) => s.position),
  );
  assert.deepEqual(
    positions(threadsOf(t.list).get(idKey(BOT) + idKey(root.name))?.members),
    [first, second, member].map((s) => s.position),
  );
  assert.deepEqual(startSet(t.list, false, written), [state2.position]);
  assert.deepEqual(
    startSet(t.list, true, written),
    t.list.map((s) => s.position),
  );
  assert.deepEqual(fallbacks(t.list, ["channel"], none), [state1.position]);
  const page = pageOf(t.list, t.list.length, none, none);
  assert.deepEqual(
    page.positions,
    [first, second, member].map((s) => s.position),
    "a channel's states are no message of a page",
  );
  const thread = pageOf(t.list, t.list.length, none, none, root);
  assert.deepEqual(
    thread.positions,
    [first, second, member].map((s) => s.position),
  );
  const fields = newestFields(t.list, new Set([idKey(BOT) + idKey(root.name)]), (s) =>
    s === member ? "state" : undefined,
  );
  assert.deepEqual(positions(fields), [member.position]);
});

// The threads are kept for a list of headers, which only grows: a rewind gives another list.
test("the threads of a list that has not grown are the ones already found, and a longer list is read again", () => {
  const t = new Heads();
  const root = t.prompt(1);
  const found = threadsOf(t.list);
  assert.equal(threadsOf(t.list), found);
  t.bot("closing", 2, { re: ref(root) });
  const grown = threadsOf(t.list);
  assert.notEqual(grown, found);
  assert.deepEqual(positions(grown.get(idKey(ALICE) + idKey(root.h.name))?.members), [0, 1]);
});

test("the threads kept for a growing list are those a fresh reading of it finds, in the same order", () => {
  const pick = lcg(701n);
  let threads = 0;
  for (let round = 0; round < 40; round++) {
    const t = new Heads();
    for (let step = 0; step < 40; step++) {
      // Six names among two senders: roots of one key twice, and links to names that come later.
      const sender = pick(2) === 0 ? ALICE : BOT;
      const named = (): Reference => ({
        device: pick(2) === 0 ? ALICE : BOT,
        name: fill(1 + pick(6), 16),
      });
      t.add({
        row: "prompt",
        name: 1 + pick(6),
        sender,
        ...(pick(3) === 0 && { to: BOT }),
        ...(pick(3) === 0 && { thread: named() }),
        ...(pick(3) === 0 && { re: named() }),
      });
      const kept = threadsOf(t.list);
      assert.deepEqual([...kept], [...threadsOf([...t.list])], `round ${round}, step ${step}`);
      for (const { root, members } of kept.values()) {
        const first = t.list.find(
          (s) => s.h.to && !s.h.thread && refKey(ref(s)) === refKey(ref(root)),
        );
        assert.equal(root, first, `round ${round}, step ${step}`);
        assert.deepEqual(members, membersOf(t.list, ref(root)), `round ${round}, step ${step}`);
      }
    }
    threads += threadsOf(t.list).size;
  }
  assert.ok(threads > 100, `${threads} threads in the generated lists`);
});
