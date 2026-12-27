/**
 * What the owner is told of between two readings (menu bar item design 4.3): each row of the table,
 * the position rule of the gate, a channel made after the start set, a page of older history and a request that waits again. Over synthetic
 * channels built message by message; no host.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { NOTHING_SEEN } from "../../../app/pages/menu-panel/model/checks.ts";
import { changes, newest } from "../../../app/pages/menu-panel/model/plan.ts";
import type { Message } from "../../../app/pages/shared/reading/message.ts";
import {
  emptyReading,
  type ReadingState,
  takeArrangement,
} from "../../../app/pages/shared/reading/reading.ts";
import { threadState } from "../../../app/pages/shared/reading/thread.ts";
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
/** Each channel's newest position: what a notifier that opened on `reading` takes for the channel's heads. */
const headsOf = (reading: ReadingState) =>
  new Map([...reading.channels].map(([id, c]) => [id, c.messages.at(-1)?.position ?? 0] as const));

function told(
  old: ReadingState,
  now: ReadingState,
  known: {
    seen?: ReadonlyMap<string, number>;
    heads?: ReadonlyMap<string, number>;
    raised?: Ref[];
    again?: Ref[];
  } = {},
) {
  return changes(old, now, {
    seen: known.seen ?? seenOf(old),
    heads: known.heads ?? headsOf(old),
    raised: new Set((known.raised ?? []).map(keyOf)),
    again: new Set((known.again ?? []).map(keyOf)),
    checks: NOTHING_SEEN,
    stated: true,
  }).changes;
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

/** The bot's mark that a work of the thread `root` has ended. */
const mark = (deck: Deck, root: Ref, channel: number, seconds: number, sender = BOT): Ref =>
  deck.send(
    1,
    channel,
    sender,
    { say: "turn-end", markdown: "", done: { durationMs: 4000 } },
    seconds,
    {
      thread: root,
    },
  );

const done = (deck: Deck, channel: number, root: Ref, at: Ref) => ({
  is: "done" as const,
  place: place(channel, root),
  mark: message(deck, at, channel),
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
  assert.deepEqual(told(emptyReading(), deck.reading, { heads: new Map([[ONE_ID, 1000]]) }), []);
});

test("a channel made after the start set is all live", () => {
  const deck = new Deck();
  waiting(deck);
  const old = deck.reading;
  const found = waiting(deck, TWO, 20);
  assert.equal(headsOf(old).get(TWO_ID), undefined);
  assert.deepEqual(told(old, deck.reading), [waits(deck, TWO, found)]);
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
  const later = (held: ReadonlyMap<string, number>) =>
    new Map([...held].map(([id, at]) => [id, at + 1]));
  const known = { seen: later(seenOf(asked)), heads: later(headsOf(asked)) };
  assert.deepEqual(told(replied, deck.reading, { ...known, again: [found.request] }), [
    waits(deck, ONE, found),
  ]);
  assert.deepEqual(told(replied, deck.reading, known), []);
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

/** A session of `ONE` at work, and the reading then. */
function running(deck = new Deck()) {
  const root = deck.prompt("fix it", ONE, 0);
  deck.start(root, ONE, 1);
  return { deck, root, old: deck.reading };
}

test("the bot's mark of a work's end raises done, once", () => {
  const { deck, root, old } = running();
  deck.answer(root, root, ONE, 30);
  const end = mark(deck, root, ONE, 31);
  assert.deepEqual(told(old, deck.reading), [done(deck, ONE, root, end)]);
  assert.deepEqual(told(deck.reading, deck.reading), [], "judged, it is told once");
});

test("an answered prompt and its turn-end line raise nothing without the mark, as from an older bot", () => {
  const { deck, root, old } = running();
  deck.answer(root, root, ONE, 30);
  deck.send(1, ONE, BOT, { say: "turn-end", markdown: "4s" }, 31, { thread: root });
  assert.equal(threadState(deck.thread(root, ONE)), "idle");
  assert.deepEqual(told(old, deck.reading), []);
});

test("the mark raises done whatever the thread shows still running", () => {
  const { deck, root, old } = running();
  deck.answer(root, root, ONE, 30);
  deck.working([root], ONE, 31);
  const end = mark(deck, root, ONE, 32);
  assert.equal(threadState(deck.thread(root, ONE)), "running", "the bot still names it");
  assert.deepEqual(told(old, deck.reading), [done(deck, ONE, root, end)]);
});

test("two works that ended in one batch raise one done, the newest's", () => {
  const { deck, root, old } = running();
  mark(deck, root, ONE, 30);
  deck.prompt("and tag it", ONE, 40, root);
  const second = mark(deck, root, ONE, 50);
  assert.deepEqual(told(old, deck.reading), [done(deck, ONE, root, second)]);
});

test("a mark of another bot is not the session's", () => {
  const { deck, root, old } = running();
  mark(deck, root, ONE, 30, 4);
  assert.deepEqual(told(old, deck.reading), []);
});

test("a mark of the start set or of a page of older history raises nothing", () => {
  const { deck, root, old } = running();
  mark(deck, root, ONE, 30);
  assert.deepEqual(told(deck.reading, deck.reading), []);
  const heads = new Map([[ONE_ID, 1000]]);
  assert.deepEqual(told(old, deck.reading, { seen: new Map(), heads }), []);
});

test("a work that ends in a channel made after the start set is told", () => {
  const before = emptyReading();
  const { deck, root } = running();
  const end = mark(deck, root, ONE, 30);
  assert.deepEqual(told(before, deck.reading), [done(deck, ONE, root, end)]);
});

test("a session that was waiting and ends in one batch raises no done: it was answered elsewhere", () => {
  const deck = new Deck();
  const found = waiting(deck);
  const old = deck.reading;
  deck.send(11, ONE, BOT, { answered: true }, 10, { re: found.request, thread: found.root });
  deck.answer(found.root, found.root, ONE, 20);
  mark(deck, found.root, ONE, 21);
  assert.deepEqual(
    told(old, deck.reading).filter((change) => change.is === "done"),
    [],
  );
});

test("a mark that comes with the end of a request nobody answered raises done", () => {
  // The bot's two ways to end one: withdrawn (its process was lost) or rewritten (the crash repair).
  for (const edit of [{ withdrawn: true }, { markdown: "Stopped before answering." }]) {
    const deck = new Deck();
    const found = waiting(deck);
    const old = deck.reading;
    deck.send(11, ONE, BOT, edit, 10, { re: found.request, thread: found.root });
    const end = mark(deck, found.root, ONE, 21);
    assert.deepEqual(
      told(old, deck.reading).filter((change) => change.is === "done"),
      [done(deck, ONE, found.root, end)],
      JSON.stringify(edit),
    );
  }
});

test("a mark that comes with the owner's answer raises no done, however the request ends", () => {
  for (const edit of [{ withdrawn: true }, { markdown: "Not sent." }]) {
    const deck = new Deck();
    const found = waiting(deck);
    const old = deck.reading;
    deck.send(10, ONE, ALICE, { answer: { type: "permission", allow: false } }, 10, {
      to: BOT,
      re: found.request,
      thread: found.root,
    });
    deck.send(11, ONE, BOT, edit, 11, { re: found.request, thread: found.root });
    mark(deck, found.root, ONE, 21);
    assert.deepEqual(
      told(old, deck.reading).filter((change) => change.is === "done"),
      [],
      JSON.stringify(edit),
    );
  }
});

test("one request answered and another withdrawn unanswered raises done", () => {
  const deck = new Deck();
  const found = waiting(deck);
  const other = deck.request(bash("npm test"), found.root, ONE, 3);
  const old = deck.reading;
  deck.send(11, ONE, BOT, { answered: true }, 10, { re: found.request, thread: found.root });
  deck.send(11, ONE, BOT, { withdrawn: true }, 11, { re: other, thread: found.root });
  const end = mark(deck, found.root, ONE, 21);
  assert.deepEqual(
    told(old, deck.reading).filter((change) => change.is === "done"),
    [done(deck, ONE, found.root, end)],
  );
});

test("a session answered elsewhere and read at work again raises done at its end", () => {
  const deck = new Deck();
  const found = waiting(deck);
  deck.send(11, ONE, BOT, { answered: true }, 10, { re: found.request, thread: found.root });
  const old = deck.reading;
  deck.answer(found.root, found.root, ONE, 20);
  const end = mark(deck, found.root, ONE, 21);
  assert.deepEqual(told(old, deck.reading), [done(deck, ONE, found.root, end)]);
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

test("the newest position of each thread of each listed channel but the channel of Panels, never lowered", () => {
  const deck = new Deck();
  const { root } = waiting(deck);
  waiting(deck, PANELS);
  const reading = takeArrangement(deck.reading, { panels: PANELS_ID });
  const positions = newest(reading);
  const thread = `${ONE_ID}/${keyOf(root)}`;
  assert.deepEqual([...positions.keys()], [thread]);
  assert.equal(positions.get(thread), reading.channels.get(ONE_ID)?.messages.at(-1)?.position);
  assert.equal(newest(reading, new Map([[thread, 1000]])).get(thread), 1000);
});

test("an end and a request of one channel come in their order", () => {
  const deck = new Deck();
  const root = deck.prompt("fix it", ONE, 0);
  deck.start(root, ONE, 1);
  const old = deck.reading;
  const end = mark(deck, root, ONE, 30);
  const found = waiting(deck, ONE, 40);
  assert.deepEqual(told(old, deck.reading), [done(deck, ONE, root, end), waits(deck, ONE, found)]);
});

test("a thread that cannot be read leaves the others of the pass told", () => {
  const deck = new Deck();
  const old = deck.reading;
  const broken = waiting(deck, ONE, 10);
  const found = waiting(deck, ONE, 20);
  const channel = deck.reading.channels.get(ONE_ID);
  assert.ok(channel);
  const threads = new Map(channel.threads);
  const thread = threads.get(keyOf(broken.root));
  assert.ok(thread);
  threads.set(
    keyOf(broken.root),
    Object.defineProperty({ ...thread }, "items", {
      get() {
        throw new Error("a thread that cannot be read");
      },
    }),
  );
  const now = { ...deck.reading, channels: new Map([[ONE_ID, { ...channel, threads }]]) };
  assert.deepEqual(told(old, now), [waits(deck, ONE, found)]);
  // The error is not lost: it is returned beside the changes, for the notifier to throw after it applied them.
  const known = {
    seen: seenOf(old),
    heads: headsOf(old),
    raised: new Set<string>(),
    again: new Set<string>(),
    checks: NOTHING_SEEN,
    stated: true,
  };
  assert.deepEqual(changes(old, now, known).failed, {
    error: new Error("a thread that cannot be read"),
  });
  assert.equal(
    changes(old, deck.reading, known).failed,
    undefined,
    "every thread judged: no error",
  );
});

test("a request is news above its own thread's position, whatever another thread of the channel reached", () => {
  const deck = new Deck();
  const root = deck.prompt("go", ONE, 0);
  deck.start(root, ONE, 1);
  const old = deck.reading;
  const other = deck.prompt("and you", ONE, 2);
  deck.start(other, ONE, 3);
  // The request of the first thread was on its way while the other one, above it, was already on screen.
  const seen = newest(old);
  const request = deck.request(bash("ls"), root, ONE, 4);
  const heads = headsOf(old);
  assert.deepEqual(told(old, deck.reading, { seen: newest(deck.reading, seen), heads }), []);
  assert.deepEqual(told(old, deck.reading, { seen, heads }), [waits(deck, ONE, { root, request })]);
});
