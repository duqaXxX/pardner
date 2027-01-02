/**
 * A thread is running while its own bot's newest state of the channel (kind 8) names it as worked on aside, with no prompt of the owner open:
 * a background task between two lines, or a turn the session started itself. The same state names the file a thread writes. Over synthetic
 * channels built message by message.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { sessionOf } from "../../../app/pages/requests/board/rows.ts";
import { readChannel } from "../../../app/pages/shared/reading/channel.ts";
import { setOwn, takeDropped, takeViews } from "../../../app/pages/shared/reading/reading.ts";
import { threadState } from "../../../app/pages/shared/reading/thread.ts";
import { ALICE, BOT, bash, Deck, keyOf, ONE, ONE_ID, type Ref, TWO } from "../requests/deck.ts";
import { filled, hexOf, messageView } from "./fixtures.ts";

/** A second bot of the person's own. */
const OTHER = 6;

const stateOf = (deck: Deck, root: Ref) => threadState(deck.thread(root, ONE));

/** A deck whose own bots are `BOT` and `OTHER`, with one session of each, both ended. */
function twoBots() {
  const deck = new Deck();
  deck.reading = setOwn(
    deck.reading,
    new Set([hexOf(ALICE, 32)]),
    new Set([hexOf(BOT, 32), hexOf(OTHER, 32)]),
  );
  const mine = deck.ended("one", ONE, 0, 5);
  const theirs = deck.send("prompt", ONE, ALICE, { text: "two" }, 10, { to: OTHER });
  const turn = deck.send("started", ONE, OTHER, {}, 11, { re: theirs });
  deck.send("closing", ONE, OTHER, { texts: ["Done."] }, 12, { re: turn, thread: theirs });
  return { deck, mine, theirs };
}

test("a thread its bot names as working is running, and idle again once a later state leaves it out", () => {
  const deck = new Deck();
  const root = deck.ended("watch the build", ONE, 0, 5);
  assert.equal(stateOf(deck, root), "idle");
  deck.working([root], ONE, 10);
  assert.equal(stateOf(deck, root), "running");
  deck.working([], ONE, 70);
  assert.equal(stateOf(deck, root), "idle");
  assert.equal(deck.thread(root, ONE).aside, undefined);
});

test("only the threads a state names are running", () => {
  const deck = new Deck();
  const one = deck.ended("one", ONE, 0, 5);
  const two = deck.ended("two", ONE, 10, 15);
  deck.working([two], ONE, 20);
  assert.equal(stateOf(deck, one), "idle");
  assert.equal(stateOf(deck, two), "running");
  deck.working([one], ONE, 80);
  assert.equal(stateOf(deck, one), "running");
  assert.equal(stateOf(deck, two), "idle");
});

test("a thread a state named before its root was held is running once the root comes", () => {
  const deck = new Deck();
  const root: Ref = [ALICE, 0x77];
  deck.working([root], ONE, 0);
  // Something of the thread first: the thread is made with no root and no bot yet.
  deck.send("text", ONE, BOT, { say: "notice", markdown: "n" }, 1, { thread: root });
  assert.equal(deck.thread(root, ONE).aside, undefined, "no bot is known yet");
  deck.send("prompt", ONE, ALICE, { text: "watch" }, 2, { to: BOT, name: 0x77 });
  deck.start(root, ONE, 3);
  deck.answer(root, root, ONE, 4);
  assert.equal(stateOf(deck, root), "running");
});

test("a state folded into a channel read earlier reaches the threads it holds", () => {
  const deck = new Deck();
  const root = deck.ended("watch", ONE, 0, 5);
  const before = deck.reading.channels.get(ONE_ID);
  deck.working([root], ONE, 10);
  assert.equal(before?.threads.get(keyOf(root))?.aside, undefined, "the old value is not written");
  assert.equal(deck.thread(root, ONE).aside, true);
});

test("a state that names a thread the app does not hold shows nothing", () => {
  const deck = new Deck();
  deck.working([[ALICE, 0x55]], ONE, 0);
  assert.equal(deck.reading.channels.get(ONE_ID)?.threads.size, 0);
});

test("a state of a bot that is not the person's own names nothing", () => {
  const deck = new Deck();
  const root = deck.ended("watch", ONE, 0, 5);
  deck.working([root], ONE, 10, 9);
  assert.equal(stateOf(deck, root), "idle");
});

test("a state that does not read changes nothing", () => {
  const deck = new Deck();
  const root = deck.ended("watch", ONE, 0, 5);
  deck.working([root], ONE, 10);
  deck.send("channel", ONE, BOT, { working: [] }, 20);
  deck.send("channel", ONE, BOT, undefined, 21);
  assert.equal(stateOf(deck, root), "running");
});

const writing = { path: "/work/docs/a.md", at: 1_000 };

test("the file a bot's state says a thread writes is the thread's step, until a later state says none", () => {
  const deck = new Deck();
  const root = deck.ended("watch", ONE, 0, 5);
  deck.working([root], ONE, 10, BOT, [{ root, ...writing }]);
  assert.deepEqual(deck.thread(root, ONE).step, writing);
  const held = deck.thread(root, ONE);
  deck.working([root], ONE, 20, BOT, [{ root, ...writing }]);
  assert.equal(deck.thread(root, ONE), held, "the same step again changes no thread");
  deck.working([root], ONE, 30);
  assert.equal(deck.thread(root, ONE).step, undefined);
});

test("a step is taken from the thread's own bot alone, and a removed bot's names none", () => {
  const { deck, mine } = twoBots();
  deck.working([], ONE, 20, OTHER, [{ root: mine, ...writing }]);
  assert.equal(deck.thread(mine, ONE).step, undefined);
  deck.working([], ONE, 30, BOT, [{ root: mine, ...writing }]);
  deck.working([], ONE, 40, OTHER);
  assert.deepEqual(deck.thread(mine, ONE).step, writing);
  const bots = new Set([hexOf(BOT, 32), hexOf(OTHER, 32)]);
  deck.reading = setOwn(deck.reading, new Set([hexOf(ALICE, 32)]), bots, new Set([hexOf(BOT, 32)]));
  assert.equal(deck.thread(mine, ONE).step, undefined);
});

test("a step a state named before the thread's root was held is the thread's once the root comes", () => {
  const deck = new Deck();
  const root: Ref = [ALICE, 0x77];
  deck.working([], ONE, 0, BOT, [{ root, ...writing }]);
  deck.send("prompt", ONE, ALICE, { text: "watch" }, 2, { to: BOT, name: 0x77 });
  assert.deepEqual(deck.thread(root, ONE).step, writing);
});

test("a bot cannot mark another bot's thread", () => {
  const { deck, mine, theirs } = twoBots();
  deck.working([mine], ONE, 20, OTHER);
  assert.equal(stateOf(deck, mine), "idle");
  deck.working([theirs], ONE, 30, BOT);
  assert.equal(stateOf(deck, theirs), "idle");
});

test("two bots in a channel: the state of one leaves the other's threads alone", () => {
  const { deck, mine, theirs } = twoBots();
  deck.working([mine], ONE, 20);
  deck.working([theirs], ONE, 30, OTHER);
  assert.equal(stateOf(deck, mine), "running");
  assert.equal(stateOf(deck, theirs), "running");
  deck.working([], ONE, 40, OTHER);
  assert.equal(stateOf(deck, mine), "running");
  assert.equal(stateOf(deck, theirs), "idle");
  // Naming the other's thread and then not naming it takes nothing from it either.
  deck.working([mine], ONE, 50, OTHER);
  deck.working([], ONE, 60, OTHER);
  assert.equal(stateOf(deck, mine), "running");
});

test("the state of one channel says nothing of a thread of another", () => {
  const deck = new Deck();
  const root = deck.ended("watch", ONE, 0, 5);
  deck.working([root], TWO, 10);
  assert.equal(stateOf(deck, root), "idle");
});

test("an open request wins over work aside", () => {
  const deck = new Deck();
  const root = deck.waiting("deploy", bash("npm run deploy"), ONE, 0, 5);
  deck.working([root], ONE, 10);
  assert.equal(stateOf(deck, root), "waiting");
});

test("a prompt the bot has not taken keeps a thread named as working out of running: its row stays Queued", () => {
  const deck = new Deck();
  const root = deck.ended("watch", ONE, 0, 5);
  deck.working([root], ONE, 10);
  const next = deck.prompt("and now deploy", ONE, 20, root);
  assert.equal(stateOf(deck, root), "idle");
  const channel = deck.reading.channels.get(ONE_ID);
  assert.ok(channel);
  assert.equal(sessionOf(deck.thread(root, ONE), channel)?.chip, "Queued");
  deck.start(next, ONE, 25);
  assert.equal(stateOf(deck, root), "running");
  deck.answer(next, root, ONE, 30);
  assert.equal(stateOf(deck, root), "running", "answered, and the bot still names it");
});

test("a prompt to another bot in the thread does not end running aside", () => {
  const { deck, mine } = twoBots();
  deck.working([mine], ONE, 20);
  deck.send("prompt", ONE, ALICE, { text: "and you?" }, 30, { to: OTHER, thread: mine });
  assert.equal(stateOf(deck, mine), "running");
  // One to the session's bot, before or after it, still waits to be taken.
  deck.prompt("and now deploy", ONE, 40, mine);
  deck.send("prompt", ONE, ALICE, { text: "you again?" }, 50, { to: OTHER, thread: mine });
  assert.equal(stateOf(deck, mine), "idle");
});

test("a root the bot has not taken keeps a thread named as working out of running", () => {
  const deck = new Deck();
  const root = deck.prompt("watch", ONE, 0);
  deck.working([root], ONE, 10);
  assert.equal(stateOf(deck, root), "idle");
});

test("a word the bot answered in the thread does not end running aside", () => {
  const deck = new Deck();
  const root = deck.ended("watch", ONE, 0, 5);
  deck.working([root], ONE, 10);
  const word = deck.prompt("/status", ONE, 20, root);
  deck.send("text", ONE, BOT, { markdown: "Working.", say: "tell" }, 21, {
    re: word,
    thread: root,
  });
  deck.start(word, ONE, 22);
  deck.answer(word, root, ONE, 23);
  assert.equal(stateOf(deck, root), "running");
});

test("a drop that keeps the states of the bots keeps the thread running", () => {
  const deck = new Deck();
  const gone = deck.ended("old", ONE, 0, 5);
  const root = deck.ended("watch", ONE, 10, 15);
  const state = deck.working([root], ONE, 20);
  const reference = ([device, name]: Ref) => ({
    device: filled(device, 32),
    name: filled(name, 16),
  });
  const dropped = takeDropped(deck.reading, {
    channel: filled(ONE, 32),
    // Its prompt, the bot's start and the bot's answer, and the state, which a drop keeps.
    gone: [gone, [BOT, 2], [BOT, 3], state].map((ref) => reference(ref as Ref)),
  });
  const channel = dropped.channels.get(ONE_ID);
  assert.ok(channel);
  assert.equal(channel.threads.has(keyOf(gone)), false, "the drop took the other thread");
  const thread = channel.threads.get(keyOf(root));
  assert.ok(thread);
  assert.equal(threadState(thread), "running");
});

test("a channel read again from its messages gives the same state", () => {
  const { deck, mine, theirs } = twoBots();
  deck.working([mine], ONE, 20);
  deck.working([theirs], ONE, 30, OTHER);
  deck.working([], ONE, 40, OTHER);
  const channel = deck.reading.channels.get(ONE_ID);
  assert.ok(channel);
  const { ownApps: own, ownBots, goneBots, goneApps } = deck.reading;
  const ctx = { own, ownBots, goneBots, goneApps };
  assert.deepStrictEqual(channel.threads, readChannel(ONE_ID, channel.messages, ctx).threads);
});

test("a root that comes by a page of older history, below the state that names it", () => {
  const deck = new Deck();
  // Messages of another channel, so that the page's places are free below this one's.
  for (let i = 0; i < 4; i++) deck.floor(TWO, i);
  const root: Ref = [ALICE, 0x77];
  deck.working([root], ONE, 10);
  deck.send("text", ONE, BOT, { say: "notice", markdown: "n" }, 11, { thread: root });
  assert.equal(deck.thread(root, ONE).root, undefined);
  const older = messageView({
    row: "prompt",
    sender: ALICE,
    name: 0x77,
    position: 2,
    to: BOT,
    text: { text: "watch" },
  });
  const start = messageView({
    row: "started",
    sender: BOT,
    name: 0x78,
    position: 3,
    re: root,
    text: {},
  });
  deck.reading = takeViews(deck.reading, [
    { ...older, channel: filled(ONE, 32) },
    { ...start, channel: filled(ONE, 32) },
  ]);
  const thread = deck.thread(root, ONE);
  assert.ok(thread.root);
  assert.equal(thread.aside, true);
});

test("the own bots changing reads the states again", () => {
  const deck = new Deck();
  deck.reading = setOwn(deck.reading, new Set([hexOf(ALICE, 32)]), new Set());
  const root = deck.ended("watch", ONE, 0, 5);
  deck.working([root], ONE, 10);
  assert.equal(stateOf(deck, root), "idle", "not known as an own bot yet");
  deck.reading = setOwn(deck.reading, new Set([hexOf(ALICE, 32)]), new Set([hexOf(BOT, 32)]));
  assert.equal(stateOf(deck, root), "running");
});

/** The deck's reading after a device list that keeps `BOT` as an own bot, removed or not. */
function listed(deck: Deck, removed: boolean): void {
  const bot = hexOf(BOT, 32);
  deck.reading = setOwn(
    deck.reading,
    new Set([hexOf(ALICE, 32)]),
    new Set([bot]),
    new Set(removed ? [bot] : []),
  );
}

test("a removed bot's last state names nothing, and names again once the bot is added back", () => {
  const deck = new Deck();
  const root = deck.ended("watch", ONE, 0, 5);
  deck.working([root], ONE, 10);
  listed(deck, true);
  assert.equal(stateOf(deck, root), "idle");
  assert.equal(deck.thread(root, ONE).aside, undefined);
  listed(deck, false);
  assert.equal(stateOf(deck, root), "running");
});

test("a state of a removed bot that comes after the removal names nothing", () => {
  const deck = new Deck();
  const root = deck.ended("watch", ONE, 0, 5);
  listed(deck, true);
  deck.working([root], ONE, 10);
  assert.equal(stateOf(deck, root), "idle");
});

test("the removal of one bot leaves the other's threads running", () => {
  const { deck, mine, theirs } = twoBots();
  deck.working([mine], ONE, 20);
  deck.working([theirs], ONE, 30, OTHER);
  deck.reading = setOwn(
    deck.reading,
    new Set([hexOf(ALICE, 32)]),
    new Set([hexOf(BOT, 32), hexOf(OTHER, 32)]),
    new Set([hexOf(BOT, 32)]),
  );
  assert.equal(stateOf(deck, mine), "idle");
  assert.equal(stateOf(deck, theirs), "running");
});

test("a page of older history that comes after the removal does not set the thread running again", () => {
  const deck = new Deck();
  // Messages of another channel, so that the page's places are free below this one's.
  for (let i = 0; i < 4; i++) deck.floor(TWO, i);
  const root = deck.ended("watch", ONE, 10, 15);
  deck.working([root], ONE, 20);
  listed(deck, true);
  const older = messageView({
    row: "text",
    sender: ALICE,
    name: 0x79,
    position: 2,
    text: { markdown: "earlier" },
  });
  deck.reading = takeViews(deck.reading, [{ ...older, channel: filled(ONE, 32) }]);
  assert.equal(deck.reading.channels.get(ONE_ID)?.messages[0]?.position, 2, "the page is read");
  assert.equal(stateOf(deck, root), "idle");
});

test("a channel read again from its messages gives the same state for a removed bot", () => {
  const deck = new Deck();
  const root = deck.ended("watch", ONE, 0, 5);
  listed(deck, true);
  deck.working([root], ONE, 10);
  const channel = deck.reading.channels.get(ONE_ID);
  assert.ok(channel);
  const { ownApps: own, ownBots, goneBots, goneApps } = deck.reading;
  const again = readChannel(ONE_ID, channel.messages, { own, ownBots, goneBots, goneApps });
  assert.deepStrictEqual(channel.threads, again.threads);
  assert.equal(again.working.get(hexOf(BOT, 32))?.size, 0);
});

test("a line a removed bot left open does not keep its thread running, and does again once the bot is added back", () => {
  const deck = new Deck();
  const root = deck.ended("watch", ONE, 0, 5);
  deck.line({ id: "t1", title: "Watch", status: "in_progress", task: true }, root, ONE, 6);
  assert.equal(stateOf(deck, root), "running");
  listed(deck, true);
  assert.equal(stateOf(deck, root), "idle");
  listed(deck, false);
  assert.equal(stateOf(deck, root), "running");
});

test("a prompt a removed bot left running does not keep its thread running", () => {
  const deck = new Deck();
  const root = deck.prompt("watch", ONE, 0);
  deck.start(root, ONE, 1);
  assert.equal(stateOf(deck, root), "running");
  listed(deck, true);
  assert.equal(stateOf(deck, root), "idle");
  const channel = deck.reading.channels.get(ONE_ID);
  assert.ok(channel);
  assert.notEqual(sessionOf(deck.thread(root, ONE), channel)?.chip, "Running");
});

test("a request a removed bot left open no longer waits for the owner: nobody takes the answer", () => {
  const deck = new Deck();
  const root = deck.waiting("deploy", bash("npm run deploy"), ONE, 0, 5);
  assert.equal(stateOf(deck, root), "waiting");
  listed(deck, true);
  assert.equal(stateOf(deck, root), "idle");
});

test("a thread of a removed bot first read after the removal is not running, as when the channel is read again", () => {
  const deck = new Deck();
  listed(deck, true);
  const root = deck.prompt("watch", ONE, 0);
  deck.start(root, ONE, 1);
  assert.equal(stateOf(deck, root), "idle");
  const channel = deck.reading.channels.get(ONE_ID);
  assert.ok(channel);
  const { ownApps: own, ownBots, goneBots, goneApps } = deck.reading;
  assert.deepStrictEqual(
    channel.threads,
    readChannel(ONE_ID, channel.messages, { own, ownBots, goneBots, goneApps }).threads,
  );
});

test("the removal of one bot leaves a prompt the other runs", () => {
  const { deck, theirs } = twoBots();
  const next = deck.send("prompt", ONE, ALICE, { text: "again" }, 20, {
    to: OTHER,
    thread: theirs,
  });
  deck.send("started", ONE, OTHER, {}, 21, { re: next });
  deck.reading = setOwn(
    deck.reading,
    new Set([hexOf(ALICE, 32)]),
    new Set([hexOf(BOT, 32), hexOf(OTHER, 32)]),
    new Set([hexOf(BOT, 32)]),
  );
  assert.equal(stateOf(deck, theirs), "running");
});
