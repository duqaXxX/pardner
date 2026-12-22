/**
 * The mark of a thread's own window that needs the owner (#571): the `● ` that leads its title and the rule that sets it, over
 * synthetic threads. The page's own use of both is `window/thread-page.window.ts`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { attentionOf } from "../../app/pages/requests/board/board.ts";
import { markOf } from "../../app/pages/thread-window/mark.ts";
import { markedTitle } from "../../desktop/main/tab-groups.ts";
import { bash, Deck, ONE, ONE_ID } from "./requests/deck.ts";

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
        markOf(deck.reading, ONE_ID, thread, unseen, marks),
        "waiting",
        `${unseen} ${marks === read}`,
      );
});

test("an unread reply marks a window that is not seen and no other", () => {
  const deck = new Deck();
  const thread = deck.thread(deck.ended("alpha", ONE, 0, 5), ONE);
  assert.equal(markOf(deck.reading, ONE_ID, thread, true, unread), "unread", "not seen and unread");
  assert.equal(
    markOf(deck.reading, ONE_ID, thread, false, unread),
    undefined,
    "seen: the reply is read on arrival",
  );
  assert.equal(markOf(deck.reading, ONE_ID, thread, true, read), undefined, "not seen and read");
});

test("a done thread marks nothing even with a reply not read, as on the board", () => {
  const deck = new Deck();
  const root = deck.ended("alpha", ONE, 0, 5);
  deck.state(root, ONE, "done", 6);
  const thread = deck.thread(root, ONE);
  assert.equal(markOf(deck.reading, ONE_ID, thread, true, unread), undefined);
  assert.equal(attentionOf(deck.reading, ONE_ID, thread, unread), undefined);
});

test("a turn still running marks nothing, whatever the read marks say: the dot comes when the turn is over", () => {
  const deck = new Deck();
  const root = deck.prompt("turning", ONE, 0);
  deck.start(root, ONE, 1);
  const thread = deck.thread(root, ONE);
  assert.equal(markOf(deck.reading, ONE_ID, thread, true, unread), undefined);
});

test("the unread test is put to the thread's own channel and thread", () => {
  const deck = new Deck();
  const ended = deck.thread(deck.ended("alpha", ONE, 0, 5), ONE);
  const asked: unknown[] = [];
  markOf(deck.reading, ONE_ID, ended, true, {
    isUnread: (...args) => {
      asked.push(args);
      return false;
    },
  });
  assert.deepEqual(asked, [[ONE_ID, ended]]);
});
