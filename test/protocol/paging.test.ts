/**
 * What the app asks of the relay, chosen from the headers of the stubs (paged-history design 4.3 point 4, 5.2, 5.3). A test
 * named after one of the model's ends with ` [model L...]`; the model is `actions/scripts/2026-11-13-app-protocol-model`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { idKey } from "../../src/protocol/device-log.ts";
import { answerName, type MessageHeader, type Reference } from "../../src/protocol/messages.ts";
import {
  closureOf,
  fallbacks,
  membersOf,
  openThreads,
  PAGE,
  pageOf,
  startSet,
} from "../../src/protocol/paging.ts";
import type { Stub } from "../../src/protocol/reading.ts";
import { platform } from "../relay/support.ts";
import { fill } from "../relay/world.ts";

const ALICE = fill(1);
const BOT = fill(2);
const PROMPT = 2;
const PART = 4;
const ANSWER = 5;
const CUT = 6;
const REQUEST = 9;
const REPLY = 10;
const EDIT = 11;

/** A list of stubs, each at the position it is given in the order of the calls. */
class Heads {
  list: Stub[] = [];
  add(
    h: Omit<Partial<MessageHeader>, "name"> & { kind: number; name: number },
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
      ...h,
      name: fill(h.name, 16),
    } as MessageHeader;
    const stub = { position, h: header, header: new Uint8Array(), epochs: 1, length: 1 };
    this.list.push(stub);
    return stub;
  }
  prompt = (name: number, over: Omit<Partial<MessageHeader>, "name"> = {}) =>
    this.add({ kind: PROMPT, name, to: BOT, ...over });
  bot = (kind: number, name: number, over: Omit<Partial<MessageHeader>, "name"> = {}) =>
    this.add({ kind, name, sender: BOT, ...over });
}
const ref = (s: Stub): Reference => ({ device: s.h.sender, name: s.h.name });
const positions = (list: Stub[] | undefined) => list?.map((s) => s.position);
const answerOf = (p: Stub) => idKey(answerName(platform, ref(p)));
const none = () => false;

test("a thread is open while it holds a prompt no answer, cut or not-read of its bot names, or a request no edit of its bot names [model L5]", () => {
  const t = new Heads();
  const lone = t.prompt(1); // never answered
  const answered = t.prompt(2);
  t.bot(ANSWER, 3, { re: ref(answered) });
  const cut = t.prompt(4);
  t.bot(CUT, 5, { re: ref(cut) });
  const unread = t.prompt(6);
  t.bot(7, 7, { re: ref(unread) });
  const asked = t.prompt(8); // answered root with a follow-up prompt of the thread that is not
  t.bot(ANSWER, 9, { re: ref(asked), thread: ref(asked) });
  t.prompt(10, { thread: ref(asked) });
  const waiting = t.prompt(11);
  t.bot(ANSWER, 12, { re: ref(waiting), thread: ref(waiting) });
  t.bot(REQUEST, 13, { re: ref(waiting), thread: ref(waiting) });
  const closed = t.prompt(14);
  t.bot(ANSWER, 15, { re: ref(closed), thread: ref(closed) });
  const asked2 = t.bot(REQUEST, 16, { re: ref(closed), thread: ref(closed) });
  t.bot(EDIT, 17, { re: { device: BOT, name: asked2.h.name }, thread: ref(closed) });
  const noBot = t.add({ kind: 1, name: 18 }); // a text with no `to` is no thread's root
  const open = [...openThreads(t.list).keys()];
  assert.deepEqual(
    open.sort(),
    [lone, asked, waiting].map((s) => idKey(s.h.sender) + idKey(s.h.name)).sort(),
  );
  assert.equal(open.includes(idKey(noBot.h.sender) + idKey(noBot.h.name)), false);
  assert.equal(open.length, 3, "a request an edit names and a reply close nothing else");
});

test("a reply the bot refused closes no request, and a prompt another sender answered stays open: only the thread's bot counts [model L5]", () => {
  const t = new Heads();
  const root = t.prompt(1);
  t.bot(ANSWER, 2, { re: ref(root) });
  const request = t.bot(REQUEST, 3, { re: ref(root), thread: ref(root) });
  t.add({ kind: REPLY, name: 4, to: BOT, re: ref(request), thread: ref(root) });
  assert.equal(openThreads(t.list).size, 1, "a reply is not an edit: the request waits");
  const other = new Heads();
  const p = other.prompt(1);
  other.add({ kind: ANSWER, name: 2, sender: fill(77), re: ref(p) });
  assert.equal(openThreads(other.list).size, 1, "an answer of a bot the root's `to` does not name");
});

test("a thread's members are its root, what names it as `thread` and what names it by `re`, a root's notices included [model L14]", () => {
  const t = new Heads();
  const root = t.prompt(1);
  const notice = t.bot(3, 2, { re: ref(root) }); // a start: no thread
  const part = t.bot(PART, 3, { re: { device: BOT, name: fill(50, 16) }, thread: ref(root) });
  const other = t.prompt(4);
  t.bot(ANSWER, 5, { re: ref(other) });
  assert.deepEqual(
    positions(membersOf(t.list, ref(root))),
    [root, notice, part].map((s) => s.position),
  );
});

test("the start set takes the space whole but a bot's older profile and usage, and of a channel its newest name and each bot's newest state [model L5, L15]", () => {
  const space = new Heads();
  const [p1, p2, u1, u2, arrangement] = [
    space.bot(13, 1),
    space.bot(13, 2),
    space.bot(18, 3),
    space.bot(18, 4),
    space.add({ kind: 17, name: 5 }),
  ];
  const otherBot = space.add({ kind: 13, name: 6, sender: fill(8) });
  assert.deepEqual(
    startSet(space.list, true),
    [p2, u2, arrangement, otherBot].map((s) => s.position),
  );
  assert.equal(startSet(space.list, true).includes(p1.position), false);
  assert.equal(startSet(space.list, true).includes(u1.position), false);
  const c = new Heads();
  c.add({ kind: 14, name: 1 });
  const n2 = c.add({ kind: 14, name: 2 });
  c.add({ kind: 1, name: 3 });
  c.bot(8, 4);
  const s2 = c.bot(8, 5);
  const s3 = c.bot(8, 6, { sender: fill(8) });
  assert.deepEqual(
    startSet(c.list, false),
    [n2, s2, s3].map((s) => s.position),
  );
});

test("the state before a newest one that does not read is asked once the newest are answered [model L15]", () => {
  const c = new Heads();
  const a = c.bot(8, 1);
  c.bot(8, 2);
  c.bot(8, 3, { sender: fill(8) });
  assert.deepEqual(
    fallbacks(c.list, [8], none),
    [a.position],
    "one bot's newest does not read, the other has one only",
  );
  assert.deepEqual(
    fallbacks(c.list, [8], () => true),
    [],
    "the newest reads",
  );
});

test("a page is the newest messages below the floor that are not held, in ascending order, and says when nothing older is left [model L12]", () => {
  const t = new Heads();
  for (let i = 0; i < PAGE + 5; i++) t.add({ kind: 1, name: i % 200 });
  const first = pageOf(t.list, t.list.length, none, answerOf, none);
  assert.equal(first.positions.length, PAGE);
  assert.deepEqual(
    first.positions,
    [...first.positions].sort((a, b) => a - b),
  );
  assert.equal(first.positions[0], 5);
  assert.equal(first.lowest, 5);
  assert.equal(first.done, false);
  const held = (p: number) => p >= 5;
  const second = pageOf(t.list, 5, held, answerOf, none);
  assert.deepEqual(second.positions, [0, 1, 2, 3, 4]);
  assert.equal(second.done, true);
  const empty = pageOf(t.list, 0, none, answerOf, none);
  assert.deepEqual(empty, { positions: [], lowest: undefined, done: true });
  // What is held is skipped, whatever its place.
  assert.deepEqual(pageOf(t.list, 4, (p) => p === 2, answerOf, none).positions, [0, 1, 3]);
});

test("a page holds what its messages' `re` name, directly and as a part names its prompt's answer, and so on down, in ascending order [model L12]", () => {
  const t = new Heads();
  const prompt = t.prompt(1);
  const older = t.add({ kind: 1, name: 2 });
  t.add({ kind: 1, name: 3 });
  const part = t.bot(PART, 4, { re: { device: BOT, name: answerName(platform, ref(prompt)) } });
  const reply = t.add({ kind: 1, name: 5, re: ref(older) });
  for (let i = 0; i < PAGE - 2; i++) t.add({ kind: 1, name: 10 + i });
  const floor = t.list.length;
  const page = pageOf(t.list, floor, none, answerOf, none);
  assert.equal(page.lowest, part.position, "the page's own messages are its newest 100");
  assert.equal(page.positions.length, PAGE + 2);
  assert.deepEqual(page.positions.slice(0, 2), [prompt.position, older.position]);
  assert.deepEqual(
    [part, reply].map((s) => page.positions.includes(s.position)),
    [true, true],
  );
  // A chain of names two steps long is followed: the closure walks what a closure names.
  const c = new Heads();
  const a = c.add({ kind: 1, name: 1 });
  const b = c.add({ kind: 1, name: 2, re: ref(a) });
  for (let i = 0; i < PAGE; i++) c.add({ kind: 1, name: 10 + i, re: i === 0 ? ref(b) : undefined });
  const chain = pageOf(c.list, c.list.length, none, answerOf, none);
  assert.deepEqual(chain.positions.slice(0, 2), [a.position, b.position]);
  assert.equal(chain.positions.length, PAGE + 2);
});

test("a channel's page holds the root each message names by its thread, and a thread's page keeps to the thread's members and always asks its root [model L14, row 14]", () => {
  const t = new Heads();
  const root = t.prompt(1);
  t.bot(ANSWER, 2, { re: ref(root) });
  for (let i = 0; i < PAGE; i++) t.add({ kind: 1, name: 20 + i });
  const inThread = t.prompt(3, { thread: ref(root) });
  const outside = t.add({ kind: 1, name: 4 });
  const floor = t.list.length;
  const channel = pageOf(t.list, floor, none, answerOf, none);
  assert.equal(channel.positions.includes(root.position), true, "the root a member's header names");
  assert.equal(channel.positions.includes(outside.position), true);
  const thread = pageOf(t.list, floor, none, answerOf, none, ref(root));
  assert.deepEqual(
    thread.positions,
    [root.position, root.position + 1, inThread.position],
    "the members alone, the root first",
  );
  // The root is asked even when it is older than the thread's newest page.
  const long = new Heads();
  const top = long.prompt(1);
  for (let i = 0; i < PAGE + 3; i++)
    long.prompt(2 + (i % 150), { thread: ref(top), counter: i + 1 });
  const page = pageOf(long.list, long.list.length, none, answerOf, none, ref(top));
  assert.equal(page.positions.includes(top.position), true);
  assert.equal(page.lowest !== top.position, true, "the floor does not move to the root");
  assert.equal(page.done, false);
});

test("a field message takes none of a page's places and leaves nothing older to ask, and neither a page nor a drop's closure follows its `thread` [model thread fields 6 point 6]", () => {
  const t = new Heads();
  const root = t.prompt(1);
  const fields = new Set<number>();
  const field = (name: number) => {
    const s = t.bot(EDIT, name, {
      thread: ref(root),
      re: { device: BOT, name: fill(name + 200, 16) },
    });
    fields.add(s.position);
    return s;
  };
  const isField = (s: Stub) => fields.has(s.position);
  field(2);
  for (let i = 0; i < PAGE; i++) t.add({ kind: 1, name: 10 + i });
  const title = field(3);
  const reply = t.add({ kind: 1, name: 4, re: ref(title) });
  const floor = t.list.length;
  const page = pageOf(t.list, floor, none, answerOf, isField);
  assert.equal(page.positions.includes(root.position), false, "no old root");
  assert.deepEqual(
    page.positions,
    [...t.list.slice(3, 2 + PAGE).map((s) => s.position), title.position, reply.position],
    "the 100 ordinary messages, and the field the reply names by `re`",
  );
  assert.equal(page.lowest, 3);
  assert.equal(page.done, false, "the root is left");
  const last = pageOf(t.list, 3, none, answerOf, isField);
  assert.deepEqual(last, { positions: [0, 2], lowest: 0, done: true });
  const fieldsOnly = pageOf(t.list, 3, (p) => p !== 1, answerOf, isField);
  assert.deepEqual(
    fieldsOnly,
    { positions: [], lowest: undefined, done: true },
    "a field alone below the floor is nothing to ask",
  );
  const kept = closureOf(t.list, floor, [title], () => true, answerOf, isField);
  assert.deepEqual([...kept], [title.position], "a drop keeps no root for a field");
});
