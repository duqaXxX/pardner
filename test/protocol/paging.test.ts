/**
 * What the app asks of the relay, chosen from the headers of the stubs (paged-history design 4.3 point 4, 5.2, 5.3). A test
 * named after one of the model's ends with ` [model L...]`; the model is `actions/scripts/2026-11-13-app-protocol-model`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { idKey } from "../../src/protocol/device-log.ts";
import { fallbacks, membersOf, startSet } from "../../src/protocol/paging.ts";
import type { Stub } from "../../src/protocol/reading.ts";
import { fill } from "../relay/world.ts";
import { ALICE, BOT, Heads, openThreads, ref, written } from "./heads.ts";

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
    fallbacks(c.list, false, written, none),
    [a.position],
    "one bot's newest does not read, the other has one only",
  );
  assert.deepEqual(
    fallbacks(c.list, false, written, () => true),
    [],
    "the newest reads",
  );
});

test("a channel's name placed again counts where it was first, and the one before is asked when the newest does not read [local copy design 3]", () => {
  const c = new Heads();
  const name = (n: number, over = {}) => c.add({ row: "channel-name", name: n, ...over });
  const [docs, web] = [name(1), name(2)];
  name(1); // sent again after a drop
  name(3, { sender: BOT }); // its writer may not send it
  assert.deepEqual(startSet(c.list, false, written), [web.position]);
  assert.deepEqual(fallbacks(c.list, false, written, none), [docs.position]);
  assert.deepEqual(
    fallbacks(c.list, false, written, () => true),
    [],
  );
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
  assert.deepEqual(startSet(t.list, false, written), [state2.position]);
  assert.deepEqual(
    startSet(t.list, true, written),
    t.list.map((s) => s.position),
  );
  assert.deepEqual(fallbacks(t.list, false, written, none), [state1.position]);
});
