/**
 * What the owner is told of between two readings (menu bar item design 4.3): each row of the table,
 * the position rule of the gate, a channel made after the start set, a page of older history and a request that waits again. Over synthetic
 * channels built message by message; no host.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { NOTHING_SEEN } from "../../../app/pages/menu-panel/model/checks.ts";
import {
  type Change,
  changes,
  type Held,
  newest,
} from "../../../app/pages/menu-panel/model/plan.ts";
import type { Message } from "../../../app/pages/shared/reading/message.ts";
import {
  emptyReading,
  type ReadingState,
  setOwn,
  takeArrangement,
  takeViews,
} from "../../../app/pages/shared/reading/reading.ts";
import { threadState } from "../../../app/pages/shared/reading/thread.ts";
import { fileView, filled, hexOf, messageView } from "../reading/fixtures.ts";
import {
  ALICE,
  BOT,
  BOT_ID,
  bash,
  Deck,
  keyOf,
  ONE,
  ONE_ID,
  PANELS,
  question,
  type Ref,
  shell,
  TWO,
  TWO_ID,
} from "../requests/deck.ts";
import { task } from "../rows/session.ts";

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
    held: new Map(),
    checks: NOTHING_SEEN,
    stated: true,
  }).changes;
}

/** The notifier's passes over `deck`: each call is one batch, what was sent since the call before, with the holds kept between them. */
function passes(deck: Deck): () => Change[] {
  let old = deck.reading;
  let held: Held = new Map();
  return () => {
    const seen = seenOf(old);
    const heads = headsOf(old);
    const known = { seen, heads, raised: new Set<string>(), again: new Set<string>(), held };
    const found = changes(old, deck.reading, { ...known, checks: NOTHING_SEEN, stated: true });
    old = deck.reading;
    held = found.held;
    return found.changes;
  };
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
  const heads = new Map([[ONE_ID, deck.position(root) + 2]]);
  deck.prompt("other", ONE, 40);
  assert.deepEqual(told(old, deck.reading, { seen: new Map(), heads }), []);
});

test("a field message of the thread is no live message: it does not end a session filled in from history (thread fields design 7)", () => {
  const deck = new Deck();
  const root = deck.prompt("fix it", ONE, 0);
  deck.start(root, ONE, 1);
  const old = deck.reading;
  deck.answer(root, root, ONE, 30);
  const heads = new Map([[ONE_ID, deck.position(root) + 2]]);
  deck.send(11, ONE, BOT, { title: "Fix it" }, 40, {
    thread: root,
    re: [BOT, 0xf0],
    field: { slot: "title", senderKind: "bot" },
  });
  assert.deepEqual(told(old, deck.reading, { seen: new Map(), heads }), []);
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

test("a turn that ends while the thread works aside raises done at the turn-end message", () => {
  const deck = new Deck();
  const root = deck.prompt("watch the build", ONE, 0);
  deck.start(root, ONE, 1);
  deck.working([root], ONE, 2);
  const pass = passes(deck);
  deck.answer(root, root, ONE, 30);
  assert.equal(threadState(deck.thread(root, ONE)), "running", "the bot still names it");
  assert.deepEqual(pass(), []);
  turnEnd(deck, root, ONE, 90);
  assert.deepEqual(pass(), [done(deck, ONE, root)]);
  assert.deepEqual(pass(), []);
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
  const heads = new Map([[ONE_ID, 1000]]);
  assert.deepEqual(told(old, deck.reading, { seen: new Map(), heads }), []);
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

// MARK: a background task and its report

function turnEnd(deck: Deck, root: Ref, channel: number, seconds: number): void {
  deck.send(1, channel, BOT, { say: "turn-end", markdown: "4s" }, seconds, { thread: root });
}

/** An open line of the thread `root`: its message, which `close` edits. */
function open(deck: Deck, root: Ref, channel: number, seconds: number): Ref {
  const line = task("Wait", { status: "in_progress", task: true });
  return deck.send(1, channel, BOT, { say: "task", task: line }, seconds, {
    re: root,
    thread: root,
  });
}

function close(deck: Deck, line: Ref, root: Ref, channel: number, seconds: number): void {
  deck.send(11, channel, BOT, { task: task("Wait", { task: true }) }, seconds, {
    re: line,
    thread: root,
  });
}

/** A part of the report: text of the bot in the thread, of no prompt. */
function story(deck: Deck, root: Ref, seconds: number): void {
  deck.send(1, ONE, BOT, { say: "say", markdown: "Once upon a time." }, seconds, { thread: root });
}

function stop(deck: Deck, root: Ref, seconds: number): void {
  deck.send(2, ONE, ALICE, { text: "/stop", control: true }, seconds, { to: BOT, thread: root });
}

/** A prompt answered with a background line still open, and the passes from there. */
function background(deck: Deck, channel = ONE, seconds = 0) {
  const root = deck.prompt("wait, then tell a story", channel, seconds);
  deck.start(root, channel, seconds + 1);
  const line = open(deck, root, channel, seconds + 2);
  deck.answer(root, root, channel, seconds + 5);
  return { root, line };
}

/** As `background`, with the line closed and seen closed by a pass: the hold has started. */
function held() {
  const deck = new Deck();
  const { root, line } = background(deck);
  const pass = passes(deck);
  close(deck, line, root, ONE, 90);
  assert.deepEqual(pass(), [], "the hold starts");
  return { deck, root, pass };
}

test("done waits for the report of a background task and comes once, at its turn-end message", () => {
  const deck = new Deck();
  const { root, line } = background(deck);
  deck.working([root], ONE, 6);
  const pass = passes(deck);
  close(deck, line, root, ONE, 90);
  assert.deepEqual(pass(), []);
  story(deck, root, 95);
  assert.deepEqual(pass(), []);
  turnEnd(deck, root, ONE, 100);
  assert.deepEqual(pass(), [done(deck, ONE, root)]);
  deck.working([], ONE, 160);
  assert.deepEqual(pass(), [], "none after a later state");
});

test("done waits for the report with no state of the bot read at all", () => {
  const { deck, root, pass } = held();
  story(deck, root, 95);
  assert.deepEqual(pass(), []);
  turnEnd(deck, root, ONE, 100);
  assert.deepEqual(pass(), [done(deck, ONE, root)]);
  assert.deepEqual(pass(), []);
});

test("work aside seen and then cleared releases nothing: done waits for the turn-end message", () => {
  const deck = new Deck();
  const { root, line } = background(deck);
  deck.working([root], ONE, 6);
  const pass = passes(deck);
  close(deck, line, root, ONE, 90);
  assert.deepEqual(pass(), []);
  deck.working([], ONE, 160);
  assert.deepEqual(pass(), []);
  assert.deepEqual(pass(), [], "nor at a later pass");
  turnEnd(deck, root, ONE, 170);
  assert.deepEqual(pass(), [done(deck, ONE, root)]);
});

test("a state that names the thread only after the line closed, then clears it, releases nothing", () => {
  const { deck, root, pass } = held();
  deck.working([root], ONE, 95);
  assert.deepEqual(pass(), []);
  deck.working([], ONE, 160);
  assert.deepEqual(pass(), []);
  turnEnd(deck, root, ONE, 170);
  assert.deepEqual(pass(), [done(deck, ONE, root)]);
});

test("a state cleared before a line of the report opens and closes leaves one done, at the turn-end message", () => {
  const deck = new Deck();
  const { root, line } = background(deck);
  deck.working([root], ONE, 6);
  const pass = passes(deck);
  close(deck, line, root, ONE, 90);
  const told = [...pass()];
  deck.working([], ONE, 92);
  told.push(...pass());
  const tool = open(deck, root, ONE, 93);
  told.push(...pass());
  close(deck, tool, root, ONE, 94);
  told.push(...pass());
  assert.deepEqual(told, [], "none before the turn-end message");
  turnEnd(deck, root, ONE, 95);
  assert.deepEqual(pass(), [done(deck, ONE, root)]);
});

test("a new prompt taken during the hold drops it and raises its own done alone", () => {
  const { deck, root, pass } = held();
  const next = deck.prompt("and another", ONE, 95, root);
  assert.deepEqual(pass(), []);
  deck.start(next, ONE, 96);
  assert.deepEqual(pass(), []);
  deck.answer(next, root, ONE, 120);
  assert.deepEqual(pass(), [
    { is: "done", place: place(ONE, root), prompt: message(deck, next, ONE) },
  ]);
  turnEnd(deck, root, ONE, 121);
  assert.deepEqual(pass(), []);
});

test("a new prompt whose whole turn comes in one batch during the hold raises its done", () => {
  const { deck, root, pass } = held();
  const next = deck.prompt("and another", ONE, 95, root);
  deck.start(next, ONE, 96);
  deck.answer(next, root, ONE, 120);
  turnEnd(deck, root, ONE, 121);
  assert.deepEqual(pass(), [
    { is: "done", place: place(ONE, root), prompt: message(deck, next, ONE) },
  ]);
  assert.deepEqual(pass(), []);
});

for (const [how, end] of [
  ["cut", (deck: Deck, next: Ref) => deck.cut(next, ONE, 96)],
  ["not read", (deck: Deck, next: Ref) => deck.notRead(next, ONE, 96)],
] as const)
  test(`a new prompt that comes back ${how} during the hold drops it with no done`, () => {
    const { deck, root, pass } = held();
    const next = deck.prompt("and another", ONE, 95, root);
    deck.start(next, ONE, 95);
    end(deck, next);
    assert.deepEqual(pass(), []);
    turnEnd(deck, root, ONE, 100);
    assert.deepEqual(pass(), []);
  });

test("a new prompt the bot has not taken leaves the hold: done at the turn-end message", () => {
  const { deck, root, pass } = held();
  deck.prompt("and another", ONE, 95, root);
  story(deck, root, 96);
  assert.deepEqual(pass(), []);
  turnEnd(deck, root, ONE, 100);
  assert.deepEqual(pass(), [done(deck, ONE, root)]);
});

test("a stop with only the background task running raises no done at the line's end", () => {
  const deck = new Deck();
  const { root, line } = background(deck);
  const pass = passes(deck);
  stop(deck, root, 50);
  close(deck, line, root, ONE, 51);
  assert.deepEqual(pass(), []);
  turnEnd(deck, root, ONE, 52);
  assert.deepEqual(pass(), []);
});

test("a stop during the report drops the hold: no done at the turn-end message", () => {
  const { deck, root, pass } = held();
  stop(deck, root, 95);
  assert.deepEqual(pass(), []);
  turnEnd(deck, root, ONE, 96);
  assert.deepEqual(pass(), []);
});

for (const [where, send] of [
  ["typed in the thread", (deck: Deck, root: Ref) => deck.prompt("/stop", ONE, 95, root)],
  [
    "typed in the thread in other case, with blanks",
    (deck: Deck, root: Ref) => deck.prompt(" /Stop\n", ONE, 95, root),
  ],
  ["typed at the top of the channel", (deck: Deck) => deck.prompt("/stop", ONE, 95)],
  [
    "of a control at the top of the channel",
    (deck: Deck) => deck.send(2, ONE, ALICE, { text: "/stop", control: true }, 95, { to: BOT }),
  ],
] as const)
  test(`a /stop ${where} during the report drops the hold: no done at the turn-end message`, () => {
    const { deck, root, pass } = held();
    send(deck, root);
    assert.deepEqual(pass(), []);
    turnEnd(deck, root, ONE, 96);
    assert.deepEqual(pass(), []);
  });

for (const [where, send] of [
  ["typed in the thread", (deck: Deck, root: Ref) => deck.prompt("/stop", ONE, 50, root)],
  ["typed at the top of the channel", (deck: Deck) => deck.prompt("/stop", ONE, 50)],
] as const)
  test(`a /stop ${where} with only the background task running raises no done at the line's end`, () => {
    const deck = new Deck();
    const { root, line } = background(deck);
    const pass = passes(deck);
    send(deck, root);
    close(deck, line, root, ONE, 51);
    assert.deepEqual(pass(), []);
    turnEnd(deck, root, ONE, 52);
    assert.deepEqual(pass(), []);
  });

for (const [what, send] of [
  [
    "a /stop to another bot at the top of the channel",
    (deck: Deck) => deck.send(2, ONE, ALICE, { text: "/stop" }, 95, { to: 9 }),
  ],
  [
    "a /stop of a device that is not the owner's",
    (deck: Deck, root: Ref) =>
      deck.send(2, ONE, 9, { text: "/stop" }, 95, { to: BOT, thread: root }),
  ],
  [
    "a prompt that only begins with /stop",
    (deck: Deck, root: Ref) => deck.prompt("/stop the music in the story", ONE, 95, root),
  ],
] as const)
  test(`${what} leaves the hold: done at the turn-end message`, () => {
    const { deck, root, pass } = held();
    send(deck, root);
    assert.deepEqual(pass(), []);
    turnEnd(deck, root, ONE, 96);
    assert.deepEqual(pass(), [done(deck, ONE, root)]);
  });

test("a /stop typed in another thread of the channel leaves the hold", () => {
  const deck = new Deck();
  const other = deck.ended("something else", ONE, 0, 1);
  const { root, line } = background(deck, ONE, 10);
  const pass = passes(deck);
  close(deck, line, root, ONE, 90);
  assert.deepEqual(pass(), []);
  deck.prompt("/stop", ONE, 95, other);
  assert.deepEqual(pass(), []);
  turnEnd(deck, root, ONE, 96);
  assert.deepEqual(pass(), [done(deck, ONE, root)]);
});

test("a stop of an earlier work does not hold back the next prompt's done", () => {
  const { deck, root, pass } = held();
  stop(deck, root, 95);
  assert.deepEqual(pass(), []);
  const next = deck.prompt("again", ONE, 100, root);
  deck.start(next, ONE, 101);
  assert.deepEqual(pass(), []);
  deck.answer(next, root, ONE, 110);
  assert.deepEqual(pass(), [
    { is: "done", place: place(ONE, root), prompt: message(deck, next, ONE) },
  ]);
});

test("the removal of the bot drops the hold: no done at a later turn-end message", () => {
  const { deck, root, pass } = held();
  const own = new Set([hexOf(ALICE, 32)]);
  deck.reading = setOwn(deck.reading, own, new Set([BOT_ID]), new Set([BOT_ID]));
  assert.deepEqual(pass(), []);
  turnEnd(deck, root, ONE, 96);
  assert.deepEqual(pass(), []);
});

function removeBot(deck: Deck): void {
  const bots = new Set([BOT_ID]);
  deck.reading = setOwn(deck.reading, new Set([hexOf(ALICE, 32)]), bots, bots);
}

test("the removal of the bot ends what its thread showed as running, and raises nothing", () => {
  const deck = new Deck();
  const { root } = background(deck);
  const pass = passes(deck);
  assert.equal(threadState(deck.thread(root, ONE)), "running");
  removeBot(deck);
  story(deck, root, 90);
  assert.equal(threadState(deck.thread(root, ONE)), "idle");
  assert.deepEqual(pass(), []);
});

test("a line of a removed bot's thread that closes with a turn-end message raises done as any thread's", () => {
  const deck = new Deck();
  const { root, line } = background(deck);
  removeBot(deck);
  const pass = passes(deck);
  close(deck, line, root, ONE, 90);
  turnEnd(deck, root, ONE, 96);
  assert.deepEqual(pass(), [done(deck, ONE, root)]);
});

test("a plain answer of a removed bot's thread raises done as any thread's", () => {
  const deck = new Deck();
  const root = deck.prompt("fix it", ONE, 0);
  deck.start(root, ONE, 1);
  removeBot(deck);
  const pass = passes(deck);
  deck.answer(root, root, ONE, 30);
  assert.deepEqual(pass(), [done(deck, ONE, root)]);
});

test("a removed bot's background line that closes starts no hold", () => {
  const deck = new Deck();
  const { root, line } = background(deck);
  removeBot(deck);
  const pass = passes(deck);
  close(deck, line, root, ONE, 90);
  assert.deepEqual(pass(), [], "no done at the line's close");
  // The bot is added again: a hold kept from the close would be released by this turn-end message.
  deck.reading = setOwn(deck.reading, new Set([hexOf(ALICE, 32)]), new Set([BOT_ID]), new Set());
  turnEnd(deck, root, ONE, 96);
  assert.deepEqual(pass(), []);
});

test("the removal of the bot in the batch of the report's end drops the hold with no done", () => {
  const { deck, root, pass } = held();
  const tool = open(deck, root, ONE, 95);
  assert.deepEqual(pass(), []);
  close(deck, tool, root, ONE, 96);
  turnEnd(deck, root, ONE, 96);
  removeBot(deck);
  assert.deepEqual(pass(), []);
});

test("a request during the report raises waiting and keeps the hold for the turn-end message", () => {
  const { deck, root, pass } = held();
  const request = deck.request(bash("ls"), root, ONE, 95);
  assert.deepEqual(pass(), [waits(deck, ONE, { root, request })]);
  deck.send(11, ONE, BOT, { answered: true }, 96, { re: request, thread: root });
  assert.deepEqual(pass(), []);
  turnEnd(deck, root, ONE, 100);
  assert.deepEqual(pass(), [done(deck, ONE, root)]);
});

test("a tool line inside the report raises nothing at its close", () => {
  const { deck, root, pass } = held();
  const tool = open(deck, root, ONE, 95);
  assert.deepEqual(pass(), []);
  close(deck, tool, root, ONE, 96);
  assert.deepEqual(pass(), []);
  turnEnd(deck, root, ONE, 100);
  assert.deepEqual(pass(), [done(deck, ONE, root)]);
});

test("a turn-end message read while a line of the report is open waits for the line", () => {
  const { deck, root, pass } = held();
  const tool = open(deck, root, ONE, 95);
  turnEnd(deck, root, ONE, 96);
  assert.deepEqual(pass(), []);
  close(deck, tool, root, ONE, 97);
  assert.deepEqual(pass(), [done(deck, ONE, root)]);
});

test("the report's last line close and the turn-end message in one batch raise one done", () => {
  const { deck, root, pass } = held();
  const tool = open(deck, root, ONE, 95);
  assert.deepEqual(pass(), []);
  close(deck, tool, root, ONE, 96);
  turnEnd(deck, root, ONE, 96);
  assert.deepEqual(pass(), [done(deck, ONE, root)]);
  assert.deepEqual(pass(), []);
});

test("a line's close and the turn-end message in one batch raise done with no hold", () => {
  const deck = new Deck();
  const { root, line } = background(deck);
  const pass = passes(deck);
  close(deck, line, root, ONE, 90);
  turnEnd(deck, root, ONE, 91);
  assert.deepEqual(pass(), [done(deck, ONE, root)]);
  assert.deepEqual(pass(), []);
});

test("a line that closes after the prompt's work had ended announces nothing", () => {
  const deck = new Deck();
  const root = deck.ended("fix it", ONE, 0, 5);
  turnEnd(deck, root, ONE, 6);
  const line = open(deck, root, ONE, 60);
  const pass = passes(deck);
  close(deck, line, root, ONE, 90);
  assert.deepEqual(pass(), []);
  turnEnd(deck, root, ONE, 91);
  assert.deepEqual(pass(), [], "no hold either");
});

test("a later work's turn-end message in the batch of a late line's close does not announce the prompt again", () => {
  const deck = new Deck();
  const root = deck.ended("fix it", ONE, 0, 5);
  turnEnd(deck, root, ONE, 6);
  const line = open(deck, root, ONE, 60);
  const pass = passes(deck);
  close(deck, line, root, ONE, 90);
  turnEnd(deck, root, ONE, 91);
  assert.deepEqual(pass(), []);
});

test("an earlier work's turn-end message between a prompt and its start is not the prompt's end", () => {
  const deck = new Deck();
  const root = deck.ended("first", ONE, 0, 5);
  const next = deck.prompt("wait, then tell a story", ONE, 10, root);
  turnEnd(deck, root, ONE, 11);
  deck.start(next, ONE, 12);
  const line = open(deck, root, ONE, 13);
  deck.answer(next, root, ONE, 15);
  const pass = passes(deck);
  close(deck, line, root, ONE, 90);
  assert.deepEqual(pass(), [], "held");
  turnEnd(deck, root, ONE, 100);
  assert.deepEqual(pass(), [
    { is: "done", place: place(ONE, root), prompt: message(deck, next, ONE) },
  ]);
});

test("a prompt whose start is not held is read from its own position", () => {
  const deck = new Deck();
  const root = deck.ended("first", ONE, 0, 5);
  turnEnd(deck, root, ONE, 6);
  const next = deck.prompt("wait, then tell a story", ONE, 10, root);
  const line = open(deck, root, ONE, 13);
  deck.answer(next, root, ONE, 15);
  const pass = passes(deck);
  close(deck, line, root, ONE, 90);
  assert.deepEqual(pass(), [], "held: the only turn-end message is before the prompt");
  turnEnd(deck, root, ONE, 100);
  assert.deepEqual(pass(), [
    { is: "done", place: place(ONE, root), prompt: message(deck, next, ONE) },
  ]);
});

test("a plain answer raises done at once, and nothing at its turn-end message", () => {
  const deck = new Deck();
  const root = deck.prompt("fix it", ONE, 0);
  deck.start(root, ONE, 1);
  const pass = passes(deck);
  deck.answer(root, root, ONE, 30);
  assert.deepEqual(pass(), [done(deck, ONE, root)]);
  turnEnd(deck, root, ONE, 31);
  assert.deepEqual(pass(), []);
});

test("an answer and its turn-end message in one batch raise one done", () => {
  const deck = new Deck();
  const root = deck.prompt("fix it", ONE, 0);
  deck.start(root, ONE, 1);
  const pass = passes(deck);
  deck.answer(root, root, ONE, 30);
  turnEnd(deck, root, ONE, 31);
  assert.deepEqual(pass(), [done(deck, ONE, root)]);
  assert.deepEqual(pass(), []);
});

test("a turn-end message of another bot is not the end of the work", () => {
  const { deck, root, pass } = held();
  deck.send(1, ONE, 9, { say: "turn-end", markdown: "4s" }, 95, { thread: root });
  assert.deepEqual(pass(), []);
  turnEnd(deck, root, ONE, 100);
  assert.deepEqual(pass(), [done(deck, ONE, root)]);
});

test("a hold of one channel is not released by the other's turn-end message", () => {
  const deck = new Deck();
  const one = background(deck, ONE, 0);
  const two = background(deck, TWO, 20);
  const pass = passes(deck);
  close(deck, one.line, one.root, ONE, 90);
  close(deck, two.line, two.root, TWO, 91);
  assert.deepEqual(pass(), []);
  turnEnd(deck, two.root, TWO, 100);
  assert.deepEqual(pass(), [done(deck, TWO, two.root)]);
  turnEnd(deck, one.root, ONE, 110);
  assert.deepEqual(pass(), [done(deck, ONE, one.root)]);
});

test("a hold whose channel stops being listed is dropped", () => {
  const { deck, root, pass } = held();
  const listed = deck.reading;
  deck.reading = takeArrangement(listed, { panels: ONE_ID });
  assert.deepEqual(pass(), []);
  deck.reading = listed;
  assert.deepEqual(pass(), []);
  turnEnd(deck, root, ONE, 100);
  assert.deepEqual(pass(), []);
});

test("a page of older history with an older turn-end message releases nothing", () => {
  const deck = new Deck();
  // Messages of another channel, so that the page's places are free below this one's.
  for (let i = 0; i < 4; i++) deck.floor(TWO, i);
  const { root, line } = background(deck, ONE, 10);
  const pass = passes(deck);
  close(deck, line, root, ONE, 90);
  assert.deepEqual(pass(), []);
  const older = messageView({
    kind: 1,
    sender: BOT,
    name: 0x79,
    position: 2,
    thread: root,
    text: { say: "turn-end", markdown: "4s", thread: keyOf(root) },
  });
  deck.reading = takeViews(deck.reading, [{ ...older, channel: filled(ONE, 32) }]);
  assert.equal(deck.reading.channels.get(ONE_ID)?.messages[0]?.position, 2, "the page is read");
  assert.deepEqual(pass(), []);
  turnEnd(deck, root, ONE, 100);
  assert.deepEqual(pass(), [done(deck, ONE, root)]);
});

// MARK: a word of the bot is no work

/** A word typed in the thread of an ended session, as the bot takes it: its start, what it says and its answer. */
function word(deck: Deck, root: Ref, text: string, seconds: number): Ref {
  const typed = deck.prompt(text, ONE, seconds, root);
  deck.start(typed, ONE, seconds + 1);
  return typed;
}

/** An ended session of `ONE`, with the passes from there. */
function ended() {
  const deck = new Deck();
  const root = deck.prompt("fix it", ONE, 0);
  deck.start(root, ONE, 1);
  deck.answer(root, root, ONE, 5);
  return { deck, root, pass: passes(deck) };
}

for (const text of [
  "/bypass-permissions on",
  "/bypass off",
  "/Plan off",
  "/model opus",
  "  /status",
]) {
  test(`${JSON.stringify(text)}, taken and answered between two passes, raises nothing`, () => {
    const { deck, root, pass } = ended();
    const typed = word(deck, root, text, 20);
    assert.deepEqual(pass(), []);
    deck.answer(typed, root, ONE, 22);
    assert.deepEqual(pass(), []);
  });
}

// A command of the agent's own, one of the bot's words followed by text it does not take, and a shell command whose output is answered.
for (const text of ["/review", "/memory usage is too high", "!npm test"]) {
  test(`${JSON.stringify(text)}, which runs a turn of the agent, raises done`, () => {
    const { deck, root, pass } = ended();
    const typed = word(deck, root, text, 20);
    assert.deepEqual(pass(), []);
    deck.answer(typed, root, ONE, 90);
    const prompt = message(deck, typed, ONE);
    assert.deepEqual(pass(), [{ is: "done", place: place(ONE, root), prompt }]);
  });
}

test("a word answered during the turn raises nothing, and the work's end is still told", () => {
  const deck = new Deck();
  const root = deck.prompt("fix it", ONE, 0);
  deck.start(root, ONE, 1);
  const pass = passes(deck);
  const typed = word(deck, root, "/model sonnet", 5);
  deck.answer(typed, root, ONE, 7);
  assert.deepEqual(pass(), []);
  deck.answer(root, root, ONE, 30);
  assert.deepEqual(pass(), [done(deck, ONE, root)]);
});

test("a word answered while the report of a background task is awaited leaves the wait in place", () => {
  const { deck, root, pass } = held();
  const typed = word(deck, root, "/plan on", 100);
  assert.deepEqual(pass(), []);
  deck.answer(typed, root, ONE, 102);
  assert.deepEqual(pass(), []);
  turnEnd(deck, root, ONE, 120);
  assert.deepEqual(pass(), [done(deck, ONE, root)]);
});

/** A `!command` typed in the thread of an ended session, its confirmation raised and answered with `run`, then the bot's answer. */
function confirmed(run: boolean, mark = "") {
  const { deck, root, pass } = ended();
  const typed = word(deck, root, "!rm -rf build", 20);
  const asked = { request: shell("rm -rf build"), title: "Run?" };
  // `mark` is written before the body's JSON as a bot could, which the page's reader accepts when it is a byte order mark.
  const request =
    mark === ""
      ? deck.send(9, ONE, BOT, asked, 22, { re: typed, thread: root })
      : deck.send(9, ONE, BOT, mark + JSON.stringify({ thread: keyOf(root), ...asked }), 22, {
          re: typed,
          thread: root,
        });
  pass();
  deck.send(10, ONE, ALICE, { answer: { type: "shell", run } }, 30, { re: request, thread: root });
  pass();
  deck.send(5, ONE, BOT, { markdown: "" }, 30, { re: request, thread: root });
  deck.answer(typed, root, ONE, 31);
  return { deck, root, typed, pass, told: pass() };
}

test("a !command the owner declines ran no turn and raises nothing", () => {
  assert.deepEqual(confirmed(false).told, []);
});

// Advisory vvg6, F35: a bot's request that starts with U+FEFF reads and is drawn as any other, and must be read the same here.
test("a declined !command whose request starts with a byte order mark is read as any other, and the pass ends", () => {
  const { told, pass } = confirmed(false, "\ufeff");
  // Read as declined: a command that was not found would raise done at the bot's answer, as in the test of `confirmed(true)`.
  assert.deepEqual(told, [], "nothing ran, so nothing is raised");
  assert.doesNotThrow(pass);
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
    held: new Map(),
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

test("a !command the owner runs raises done at its answer", () => {
  const { deck, root, typed, told } = confirmed(true);
  const prompt = message(deck, typed, ONE);
  assert.deepEqual(told, [{ is: "done", place: place(ONE, root), prompt }]);
});

// The bot writes a request as of the thread's latest message, which is not the command when something was typed while it waited.
test("a declined !command is told apart from a message typed while its confirmation waited", () => {
  const { deck, root, pass } = ended();
  const typed = word(deck, root, "!rm -rf build", 20);
  const later = deck.prompt("and then run the tests", ONE, 21, root);
  const asked = { request: { type: "shell", command: "rm -rf build" }, title: "Run?" };
  const request = deck.send(9, ONE, BOT, asked, 22, { re: later, thread: root });
  pass();
  deck.send(10, ONE, ALICE, { answer: { type: "shell", run: false } }, 30, {
    re: request,
    thread: root,
  });
  pass();
  deck.send(5, ONE, BOT, { markdown: "" }, 30, { re: request, thread: root });
  deck.answer(typed, root, ONE, 31);
  assert.deepEqual(pass(), [], "nothing ran");
  deck.start(later, ONE, 32);
  assert.deepEqual(pass(), []);
  deck.answer(later, root, ONE, 60);
  const prompt = message(deck, later, ONE);
  assert.deepEqual(pass(), [{ is: "done", place: place(ONE, root), prompt }]);
});

// A message with files is read as a prompt, whatever its text begins with: it is never the shell command.
test("a declined !command is not a later message with files that reads as it", () => {
  const { deck, root, pass } = ended();
  const typed = word(deck, root, "!rm -rf build", 20);
  const later = deck.send(2, ONE, ALICE, { text: "!rm -rf build" }, 21, {
    to: BOT,
    thread: root,
    files: [fileView(7, "shot.png")],
  });
  const asked = { request: { type: "shell", command: "rm -rf build" }, title: "Run?" };
  const request = deck.send(9, ONE, BOT, asked, 22, { re: later, thread: root });
  pass();
  deck.send(10, ONE, ALICE, { answer: { type: "shell", run: false } }, 30, {
    re: request,
    thread: root,
  });
  pass();
  deck.send(5, ONE, BOT, { markdown: "" }, 30, { re: request, thread: root });
  deck.answer(typed, root, ONE, 31);
  pass();
  deck.start(later, ONE, 32);
  pass();
  deck.answer(later, root, ONE, 60);
  const prompt = message(deck, later, ONE);
  assert.deepEqual(pass(), [{ is: "done", place: place(ONE, root), prompt }]);
});

// A command sent from the channel's composer opens a thread: it is the thread's root, which the items do not hold.
for (const text of ["/usage", "/context", "/compact"]) {
  test(`a session opened with ${text} raises no done`, () => {
    const deck = new Deck();
    const pass = passes(deck);
    const root = deck.prompt(text, ONE, 0);
    deck.start(root, ONE, 1);
    assert.deepEqual(pass(), []);
    deck.answer(root, root, ONE, 5);
    assert.deepEqual(pass(), []);
  });
}

// The compaction's line names the /compact prompt, and counts as little as it.
test("a /compact queued behind a prompt raises no second done for that prompt", () => {
  const { deck, root, pass } = ended();
  const first = word(deck, root, "do it", 20);
  const compact = word(deck, root, "/compact", 22);
  pass();
  deck.answer(first, root, ONE, 30);
  const prompt = message(deck, first, ONE);
  assert.deepEqual(pass(), [{ is: "done", place: place(ONE, root), prompt }]);
  const line = deck.send(
    1,
    ONE,
    BOT,
    { say: "task", task: task("Compacting", { status: "in_progress" }) },
    31,
    {
      re: compact,
      thread: root,
    },
  );
  assert.deepEqual(pass(), []);
  deck.send(11, ONE, BOT, { task: task("Compacted") }, 35, { re: line, thread: root });
  deck.answer(compact, root, ONE, 36);
  turnEnd(deck, root, ONE, 37);
  assert.deepEqual(pass(), []);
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

test("an end of work that came in one piece is told, unless the session waited", () => {
  const deck = new Deck();
  const root = deck.prompt("go", ONE, 0);
  const old = deck.reading;
  deck.start(root, ONE, 1);
  deck.answer(root, root, ONE, 2);
  assert.deepEqual(told(old, deck.reading), [done(deck, ONE, root)]);
  assert.deepEqual(told(deck.reading, deck.reading), [], "judged, it is told once");

  const waited = new Deck();
  const asked = waiting(waited);
  const before = waited.reading;
  waited.answer(asked.root, asked.root, ONE, 30);
  assert.deepEqual(
    told(before, waited.reading).filter((c) => c.is === "done"),
    [],
    "it was answered elsewhere",
  );
});
