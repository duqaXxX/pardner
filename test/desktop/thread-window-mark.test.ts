/**
 * The mark of a thread's own window that needs the owner (#571): the `● ` that leads its title and the rule that sets it, over
 * synthetic threads. The page's own use of both is `window/thread-page.window.ts`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { isMarked, markedTitle } from "../../desktop/pages/thread-window/mark.ts";
import { bash, Deck, ONE, ONE_ID } from "./requests/deck.ts";

const unread = { isUnread: () => true };
const read = { isUnread: () => false };

test("a marked title starts with a dot and a space, and an unmarked one is as it was", () => {
  assert.equal(markedTitle("go · #one · alpha", true), "● go · #one · alpha");
  assert.equal(markedTitle("go · #one · alpha", false), "go · #one · alpha");
  assert.equal(markedTitle("", true), "● ");
});

test("a request waiting for an answer marks the window, minimised or not, read or not", () => {
  const deck = new Deck();
  const thread = deck.thread(deck.waiting("alpha", bash("touch a.txt"), ONE, 0, 10), ONE);
  for (const minimised of [false, true])
    for (const marks of [read, unread])
      assert.equal(
        isMarked(thread, ONE_ID, minimised, marks),
        true,
        `${minimised} ${marks === read}`,
      );
});

test("an unread reply marks a minimised window and no other", () => {
  const deck = new Deck();
  const thread = deck.thread(deck.ended("alpha", ONE, 0, 5), ONE);
  assert.equal(isMarked(thread, ONE_ID, true, unread), true, "minimised and unread");
  assert.equal(
    isMarked(thread, ONE_ID, false, unread),
    false,
    "open: the reply is read on arrival",
  );
  assert.equal(isMarked(thread, ONE_ID, true, read), false, "minimised and read");
});

test("the unread test is asked of the thread's own channel and thread", () => {
  const deck = new Deck();
  const thread = deck.thread(deck.ended("alpha", ONE, 0, 5), ONE);
  const asked: unknown[] = [];
  isMarked(thread, ONE_ID, true, {
    isUnread: (...args) => {
      asked.push(args);
      return false;
    },
  });
  assert.deepEqual(asked, [[ONE_ID, thread]]);
});
