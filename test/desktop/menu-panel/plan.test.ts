/**
 * What the owner is told of between two readings (menu bar item design 4.3): each row of the table,
 * the position rule of the gate, a channel made after the start set, a page of older history and a request that waits again. Over synthetic
 * channels built message by message; no host.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { changes, newest } from "../../../desktop/pages/menu-panel/model/plan.ts";
import type { Message } from "../../../desktop/pages/shared/reading/message.ts";
import {
  emptyReading,
  type ReadingState,
  takeArrangement,
} from "../../../desktop/pages/shared/reading/reading.ts";
import { threadState } from "../../../desktop/pages/shared/reading/thread.ts";
import { hexOf } from "../reading/fixtures.ts";
import {
  ALICE,
  BOT,
  bash,
  Deck,
  keyOf,
  ONE,
  ONE_ID,
  PANELS,
  question,
  type Ref,
  TWO,
  TWO_ID,
} from "../requests/deck.ts";

const PANELS_ID = hexOf(PANELS, 32);

const seenOf = (reading: ReadingState) => newest(reading);

function told(
  old: ReadingState,
  now: ReadingState,
  known: { seen?: ReadonlyMap<string, number>; raised?: Ref[]; again?: Ref[] } = {},
) {
  return changes(old, now, {
    seen: known.seen ?? seenOf(old),
    raised: new Set((known.raised ?? []).map(keyOf)),
    again: new Set((known.again ?? []).map(keyOf)),
  });
}

function message(deck: Deck, ref: Ref, channel: number): Message {
  const found = deck.reading.channels
    .get(hexOf(channel, 32))
    ?.messages.find((m) => m.key === keyOf(ref));
  assert.ok(found, "the message is read");
  return found;
}

const place = (channel: number, root: Ref) => ({
  channel: hexOf(channel, 32),
  thread: keyOf(root),
});

/** A session of `channel` that waits on a command: the root's ref and the request's. */
function waiting(deck: Deck, channel = ONE, seconds = 0): { root: Ref; request: Ref } {
  const root = deck.prompt("deploy", channel, seconds);
  deck.start(root, channel, seconds + 1);
  return { root, request: deck.request(bash("npm run deploy"), root, channel, seconds + 2) };
}

const waits = (deck: Deck, channel: number, found: { root: Ref; request: Ref }) => ({
  is: "waiting" as const,
  place: place(channel, found.root),
  request: message(deck, found.request, channel),
});

const done = (deck: Deck, channel: number, root: Ref) => ({
  is: "done" as const,
  place: place(channel, root),
  prompt: message(deck, root, channel),
});

test("the start set raises nothing", () => {
  const deck = new Deck();
  waiting(deck);
  deck.start(deck.prompt("busy", TWO, 9), TWO, 10);
  assert.deepEqual(told(deck.reading, deck.reading), []);
});

test("a live request raises waiting with its message", () => {
  const deck = new Deck();
  deck.ended("earlier", ONE, 0, 5);
  const old = deck.reading;
  const found = waiting(deck, ONE, 10);
  assert.deepEqual(told(old, deck.reading), [waits(deck, ONE, found)]);
});

test("a request that is no permission or shell is raised too", () => {
  const deck = new Deck();
  const root = deck.prompt("ask", ONE, 0);
  deck.start(root, ONE, 1);
  const old = deck.reading;
  const request = deck.request(question("Which?"), root, ONE, 2);
  assert.deepEqual(told(old, deck.reading), [waits(deck, ONE, { root, request })]);
});

test("a request of a page of older history raises nothing", () => {
  const deck = new Deck();
  waiting(deck);
  assert.deepEqual(told(emptyReading(), deck.reading, { seen: new Map([[ONE_ID, 1000]]) }), []);
});

test("a channel made after the start set is all live", () => {
  const deck = new Deck();
  waiting(deck);
  const old = deck.reading;
  const found = waiting(deck, TWO, 20);
  const seen = seenOf(old);
  assert.equal(seen.get(TWO_ID), undefined);
  assert.deepEqual(told(old, deck.reading, { seen }), [waits(deck, TWO, found)]);
});

test("a request in the channel of Panels is not listed", () => {
  const deck = new Deck();
  const old = deck.reading;
  waiting(deck, PANELS);
  assert.deepEqual(told(old, takeArrangement(deck.reading, { panels: PANELS_ID })), []);
});

test("a request of a thread that is no session is not listed", () => {
  const deck = new Deck();
  const old = deck.reading;
  // The bot never read the prompt, which settles it as never run, and still asks in its thread.
  const root = deck.prompt("go", ONE, 0);
  deck.notRead(root, ONE, 1);
  const request = deck.request(bash("ls"), root, ONE, 2);
  assert.equal(deck.thread(root, ONE).requests.get(keyOf(request))?.is, "open");
  assert.deepEqual(told(old, deck.reading), [], "as the board and the panel list no session of it");
});

test("a request already raised is not raised twice", () => {
  const deck = new Deck();
  const old = deck.reading;
  const { request } = waiting(deck, ONE, 10);
  assert.deepEqual(told(old, deck.reading, { raised: [request] }), []);
});

test("a request that waits again is raised whatever its position", () => {
  const deck = new Deck();
  const found = waiting(deck);
  const asked = deck.reading;
  const reply = deck.send(10, ONE, ALICE, { answer: { type: "permission", allow: true } }, 10, {
    to: BOT,
    re: found.request,
    thread: found.root,
  });
  const replied = deck.reading;
  assert.equal(
    deck.thread(found.root, ONE).requests.get(keyOf(found.request))?.is,
    "replied",
    "the reply stands",
  );
  deck.send(5, ONE, BOT, { markdown: "Not allowed here." }, 11, { re: reply, thread: found.root });
  assert.equal(deck.thread(found.root, ONE).requests.get(keyOf(found.request))?.is, "open");
  const seen = new Map([...seenOf(asked)].map(([id, at]) => [id, at + 1]));
  assert.deepEqual(told(replied, deck.reading, { seen, again: [found.request] }), [
    waits(deck, ONE, found),
  ]);
  assert.deepEqual(told(replied, deck.reading, { seen }), []);
});

test("changes are ordered by position within a channel and by the channels' order across them", () => {
  const deck = new Deck();
  const old = deck.reading;
  // The channel listed second holds the lower positions.
  const later = waiting(deck, TWO, 0);
  const first = waiting(deck, ONE, 10);
  const second = waiting(deck, ONE, 20);
  assert.deepEqual(told(old, deck.reading), [
    waits(deck, ONE, first),
    waits(deck, ONE, second),
    waits(deck, TWO, later),
  ]);
});

test("a running session that is answered raises done with the prompt", () => {
  const deck = new Deck();
  const root = deck.prompt("fix it", ONE, 0);
  deck.start(root, ONE, 1);
  const old = deck.reading;
  deck.answer(root, root, ONE, 30);
  assert.deepEqual(told(old, deck.reading), [done(deck, ONE, root)]);
});

test("a turn whose text came in parts raises done at its answer", () => {
  const deck = new Deck();
  const root = deck.prompt("fix it", ONE, 0);
  deck.start(root, ONE, 1);
  const answer = 0xaa;
  deck.send(1, ONE, BOT, { say: "part", markdown: "Fixed the test." }, 20, {
    re: [BOT, answer],
    thread: root,
  });
  const old = deck.reading;
  assert.equal(threadState(deck.thread(root, ONE)), "running");
  const items = deck.thread(root, ONE).items.length;
  deck.send(5, ONE, BOT, { markdown: "" }, 30, { re: root, thread: root, name: answer });
  assert.equal(deck.thread(root, ONE).items.length, items, "the answer joins the part");
  assert.deepEqual(told(old, deck.reading), [done(deck, ONE, root)]);
});

test("a message of another thread does not end a session filled in from history", () => {
  const deck = new Deck();
  const root = deck.prompt("fix it", ONE, 0);
  deck.start(root, ONE, 1);
  const old = deck.reading;
  deck.answer(root, root, ONE, 30);
  const seen = new Map([[ONE_ID, deck.position(root) + 2]]);
  deck.prompt("other", ONE, 40);
  assert.deepEqual(told(old, deck.reading, { seen }), []);
});

test("a field message of the thread is no live message: it does not end a session filled in from history (thread fields design 7)", () => {
  const deck = new Deck();
  const root = deck.prompt("fix it", ONE, 0);
  deck.start(root, ONE, 1);
  const old = deck.reading;
  deck.answer(root, root, ONE, 30);
  const seen = new Map([[ONE_ID, deck.position(root) + 2]]);
  deck.send(11, ONE, BOT, { title: "Fix it" }, 40, {
    thread: root,
    re: [BOT, 0xf0],
    field: { slot: "title", senderKind: "bot" },
  });
  assert.deepEqual(told(old, deck.reading, { seen }), []);
});

test("an interrupted session raises no done", () => {
  const deck = new Deck();
  const root = deck.prompt("fix it", ONE, 0);
  deck.start(root, ONE, 1);
  const old = deck.reading;
  deck.cut(root, ONE, 30);
  assert.equal(threadState(deck.thread(root, ONE)), "idle");
  assert.deepEqual(told(old, deck.reading), []);
});

test("a prompt the bot never read raises no done", () => {
  const deck = new Deck();
  const root = deck.prompt("fix it", ONE, 0);
  const old = deck.reading;
  deck.notRead(root, ONE, 1);
  assert.deepEqual(told(old, deck.reading), []);
});

test("a session that was waiting and ends in one batch raises no done", () => {
  const deck = new Deck();
  const found = waiting(deck);
  const old = deck.reading;
  deck.send(11, ONE, BOT, { answered: true }, 10, { re: found.request, thread: found.root });
  deck.answer(found.root, found.root, ONE, 20);
  assert.equal(threadState(deck.thread(found.root, ONE)), "idle");
  assert.deepEqual(told(old, deck.reading), []);
});

test("a word typed during the turn does not hide the end of the work", () => {
  const deck = new Deck();
  const root = deck.prompt("fix it", ONE, 0);
  deck.start(root, ONE, 1);
  const word = deck.prompt("/model sonnet", ONE, 5, root);
  deck.send(1, ONE, BOT, { markdown: "Model set.", say: "notice" }, 6, { re: word, thread: root });
  const old = deck.reading;
  assert.equal(threadState(deck.thread(root, ONE)), "running");
  deck.answer(root, root, ONE, 30);
  assert.equal(deck.thread(root, ONE).prompts.get(keyOf(word)), "sent");
  assert.deepEqual(told(old, deck.reading), [done(deck, ONE, root)]);
});

test("no done for the start set or for an ended session that stays ended", () => {
  const deck = new Deck();
  deck.ended("old", ONE, 0, 5);
  assert.deepEqual(told(deck.reading, deck.reading), []);
  const old = deck.reading;
  deck.start(deck.prompt("again", TWO, 10), TWO, 11);
  assert.deepEqual(told(old, deck.reading), [], "a session that starts running is no end");
});

test("a turn that ends while the thread works aside raises done as any turn", () => {
  const deck = new Deck();
  const root = deck.prompt("watch the build", ONE, 0);
  deck.start(root, ONE, 1);
  deck.working([root], ONE, 2);
  const old = deck.reading;
  deck.answer(root, root, ONE, 30);
  assert.equal(threadState(deck.thread(root, ONE)), "running", "the bot still names it");
  assert.deepEqual(told(old, deck.reading), [done(deck, ONE, root)]);
});

test("work aside that goes on and off with no prompt raises nothing", () => {
  const deck = new Deck();
  const root = deck.ended("watch the build", ONE, 0, 5);
  const ended = deck.reading;
  deck.working([root], ONE, 10);
  assert.deepEqual(told(ended, deck.reading), []);
  const aside = deck.reading;
  deck.working([], ONE, 70);
  assert.deepEqual(told(aside, deck.reading), []);
});

test("work aside that ends with a live message of the thread does not announce the prompt answered before it", () => {
  const deck = new Deck();
  const root = deck.ended("watch the build", ONE, 0, 5);
  deck.working([root], ONE, 10);
  const aside = deck.reading;
  assert.equal(threadState(deck.thread(root, ONE)), "running");
  deck.working([], ONE, 70);
  deck.send(1, ONE, BOT, { markdown: "The build passed." }, 71, { thread: root });
  assert.equal(threadState(deck.thread(root, ONE)), "idle");
  assert.deepEqual(told(aside, deck.reading), []);
});

test("no done for a page of older history", () => {
  const deck = new Deck();
  const root = deck.prompt("fix it", ONE, 0);
  deck.start(root, ONE, 1);
  const old = deck.reading;
  deck.answer(root, root, ONE, 30);
  assert.deepEqual(told(old, deck.reading, { seen: new Map([[ONE_ID, 1000]]) }), []);
});

test("a request answered elsewhere or withdrawn is gone", () => {
  const deck = new Deck();
  const found = waiting(deck);
  const old = deck.reading;
  deck.send(11, ONE, BOT, { withdrawn: true }, 10, { re: found.request, thread: found.root });
  assert.deepEqual(told(old, deck.reading, { raised: [found.request] }), [
    { is: "gone", request: keyOf(found.request) },
  ]);
});

test("a request the owner replied to is gone", () => {
  const deck = new Deck();
  const found = waiting(deck);
  const old = deck.reading;
  deck.send(10, ONE, ALICE, { answer: { type: "permission", allow: true } }, 10, {
    to: BOT,
    re: found.request,
    thread: found.root,
  });
  assert.deepEqual(told(old, deck.reading, { raised: [found.request] }), [
    { is: "gone", request: keyOf(found.request) },
  ]);
});

test("a request whose thread was deleted is gone", () => {
  const deck = new Deck();
  const { request } = waiting(deck);
  assert.deepEqual(told(deck.reading, emptyReading(), { raised: [request] }), [
    { is: "gone", request: keyOf(request) },
  ]);
});

test("a request still open is not gone", () => {
  const deck = new Deck();
  const { request } = waiting(deck);
  assert.deepEqual(told(deck.reading, deck.reading, { raised: [request] }), []);
});

test("the newest position of each listed channel but the channel of Panels", () => {
  const deck = new Deck();
  waiting(deck);
  waiting(deck, PANELS);
  const reading = takeArrangement(deck.reading, { panels: PANELS_ID });
  const positions = newest(reading);
  assert.equal(positions.get(ONE_ID), reading.channels.get(ONE_ID)?.messages.at(-1)?.position);
  assert.equal(positions.has(PANELS_ID), false);
});
