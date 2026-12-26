/**
 * The mark of a thread's own window that needs the owner (#571): the `● ` that leads its title and the rule that sets it, and what
 * else its tab says (#745): the thread's work and its status. Synthetic threads. The page's own use of them is
 * `window/thread-page.window.ts`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { OutboxItem } from "../../app/host-interface.ts";
import { attentionOf } from "../../app/pages/requests/board/board.ts";
import type { BotsPresence } from "../../app/pages/shared/presence.ts";
import { refOfKey } from "../../app/pages/shared/reading/ids.ts";
import { setOwn } from "../../app/pages/shared/reading/reading.ts";
import { markOf, statusOf, workingOf } from "../../app/pages/thread-window/mark.ts";
import { markedTitle } from "../../desktop/main/tab-groups.ts";
import { hexOf } from "./reading/fixtures.ts";
import { ALICE, BOT, BOT_ID, bash, Deck, keyOf, ONE, ONE_ID, type Ref } from "./requests/deck.ts";

const unread = { isUnread: () => true };
const read = { isUnread: () => false };

test("a marked title starts with a dot and a space, and an unmarked one is as it was", () => {
  assert.equal(markedTitle("go · #one · alpha", true), "● go · #one · alpha");
  assert.equal(markedTitle("go · #one · alpha", false), "go · #one · alpha");
  assert.equal(markedTitle("", true), "● ");
});

test("a request waiting for an answer marks the window as waiting, seen or not, read or not", () => {
  const deck = new Deck();
  const thread = deck.thread(deck.waiting("alpha", bash("touch a.txt"), ONE, 0, 10), ONE);
  for (const unseen of [false, true])
    for (const marks of [read, unread])
      assert.equal(
        markOf(deck.reading, ONE_ID, thread, unseen, marks, undefined),
        "waiting",
        `${unseen} ${marks === read}`,
      );
});

test("an unread reply marks a window that is not seen and no other", () => {
  const deck = new Deck();
  const thread = deck.thread(deck.ended("alpha", ONE, 0, 5), ONE);
  assert.equal(
    markOf(deck.reading, ONE_ID, thread, true, unread, undefined),
    "unread",
    "not seen and unread",
  );
  assert.equal(
    markOf(deck.reading, ONE_ID, thread, false, unread, undefined),
    undefined,
    "seen: the reply is read on arrival",
  );
  assert.equal(
    markOf(deck.reading, ONE_ID, thread, true, read, undefined),
    undefined,
    "not seen and read",
  );
});

test("a done thread marks nothing even with a reply not read, as on the board", () => {
  const deck = new Deck();
  const root = deck.ended("alpha", ONE, 0, 5);
  deck.state(root, ONE, "done", 6);
  const thread = deck.thread(root, ONE);
  assert.equal(markOf(deck.reading, ONE_ID, thread, true, unread, undefined), undefined);
  assert.equal(attentionOf(deck.reading, ONE_ID, thread, unread, undefined), undefined);
});

test("a turn still running marks nothing, whatever the read marks say: the dot comes when the turn is over", () => {
  const deck = new Deck();
  const root = deck.prompt("turning", ONE, 0);
  deck.start(root, ONE, 1);
  const thread = deck.thread(root, ONE);
  assert.equal(markOf(deck.reading, ONE_ID, thread, true, unread, undefined), undefined);
});

test("the unread test is put to the thread's own channel and thread", () => {
  const deck = new Deck();
  const ended = deck.thread(deck.ended("alpha", ONE, 0, 5), ONE);
  const asked: unknown[] = [];
  const marks = {
    isUnread: (...args: unknown[]) => {
      asked.push(args);
      return false;
    },
  };
  markOf(deck.reading, ONE_ID, ended, true, marks, undefined);
  assert.deepEqual(asked, [[ONE_ID, ended]]);
});

/** This device's pick of `value` in the thread of `root`, not read back yet. */
const pick = (root: Ref, value: string): OutboxItem => ({
  name: hexOf(0x77, 16),
  kind: 11,
  thread: refOfKey(keyOf(root)),
  re: { device: hexOf(ALICE, 32), name: hexOf(0xf0, 16) },
  content: JSON.stringify({ state: value }).padEnd(32),
  state: "waiting",
  files: [],
});

/** The bots the relay says are connected, of a person whose one bot is the deck's. */
const connected = (present: string[]) =>
  ({ light: "connected", present, activeBots: new Set([BOT_ID]) }) as unknown as BotsPresence;
const here = connected([BOT_ID]);
const away = connected([]);

/** The work of the thread of `root` under `presence`. */
const work = (deck: Deck, root: Ref, presence = here) =>
  workingOf(deck.reading, ONE_ID, deck.thread(root, ONE), undefined, presence);

test("a turn that runs, or a background task after it, turns the arc; a queued prompt and an offline bot still it", () => {
  const deck = new Deck();
  const turning = deck.prompt("turning", ONE, 0);
  deck.start(turning, ONE, 1);
  const aside = deck.ended("aside", ONE, 2, 3);
  deck.working([aside], ONE, 4);
  const queued = deck.prompt("queued", ONE, 5);
  assert.equal(work(deck, turning), "running");
  assert.equal(work(deck, aside), "running", "the work after the turn");
  assert.equal(work(deck, queued), "still");
  assert.equal(work(deck, turning, away), "still", "the bot is offline");
  assert.equal(work(deck, aside, away), "still", "the bot is offline");
  assert.equal(
    work(deck, turning, { ...away, light: "off" } as unknown as BotsPresence),
    "running",
    "a link that is not connected says nothing of the bot",
  );
});

test("a thread at rest, one that waits for an answer however long, and one of a removed bot have no arc", () => {
  const deck = new Deck();
  const ended = deck.ended("ended", ONE, 0, 5);
  const waiting = deck.waiting("asks", bash("ls"), ONE, 10, 20);
  const orphan = deck.prompt("orphan", ONE, 30);
  deck.start(orphan, ONE, 31);
  assert.equal(work(deck, ended), undefined);
  assert.equal(work(deck, waiting), undefined);
  assert.equal(work(deck, waiting, away), undefined, "still no arc with the bot away");
  assert.equal(work(deck, orphan), "running");
  deck.reading = setOwn(
    deck.reading,
    deck.reading.ownApps,
    deck.reading.ownBots,
    new Set([hexOf(BOT, 32)]),
  );
  assert.equal(work(deck, orphan), undefined, "nothing runs for a removed bot");
});

/** The status the tab of the thread of `root` says. */
const status = (deck: Deck, root: Ref, outbox?: OutboxItem[]) =>
  statusOf(deck.reading, ONE_ID, deck.thread(root, ONE), outbox);

test("a tab says each status but `active`, the pick on its way before the one read, whatever the thread does", () => {
  const deck = new Deck();
  const root = deck.ended("alpha", ONE, 0, 5);
  assert.equal(status(deck, root), undefined);
  for (const [at, value] of (["verify", "publish", "done"] as const).entries()) {
    deck.state(root, ONE, value, 6 + at);
    assert.equal(status(deck, root), value);
  }
  assert.equal(status(deck, root, [pick(root, "verify")]), "verify", "not read back yet");
  assert.equal(status(deck, root, [pick(root, "active")]), undefined);
  // A later prompt runs: the status is still the thread's.
  const later = deck.prompt("again", ONE, 10, root);
  deck.start(later, ONE, 11);
  assert.equal(status(deck, root), "done");
});

test("a status this device cannot read, and a thread that is no session, say none", () => {
  const deck = new Deck();
  const root = deck.ended("alpha", ONE, 0, 5);
  deck.send(11, ONE, ALICE, undefined, 6, {
    thread: root,
    re: [ALICE, 0xf0],
    field: { slot: "state", senderKind: "app" },
  });
  assert.equal(deck.thread(root, ONE).state, "unknown");
  assert.equal(status(deck, root), undefined);
  const word = deck.floor(ONE, 7);
  deck.state(word, ONE, "done", 8);
  assert.equal(status(deck, word), undefined);
});
