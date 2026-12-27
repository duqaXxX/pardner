/**
 * When a notification's button answers from the notification itself (P10 design 4.5 and 4.6), and the channel and thread a
 * notification's id names, which the main process opens at a press (design 4.2).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Events } from "../../app/host-interface.ts";
import { readNoteId, requestNoteId } from "../../app/note-id.ts";
import { createLock, type Lock, mayAnswer } from "../../desktop/main/os/gate.ts";

const LIGHTS: (Events["link:light"] | undefined)[] = [
  undefined,
  "connected",
  "reconnecting",
  "unreached",
  "other-key",
  "ended",
];
const LOCKS: Lock[] = ["unknown", "locked", "unlocked"];

test("a button answers only on a Mac known to be unlocked, with the link connected", () => {
  const allowed = LOCKS.flatMap((lock) =>
    LIGHTS.filter((light) => mayAnswer(lock, light)).map((light) => [lock, light]),
  );
  assert.deepEqual(allowed, [["unlocked", "connected"]]);
});

test("the lock is not known at start, and a lock or an unlock says it", () => {
  const lock = createLock();
  assert.equal(lock.get(), "unknown");
  lock.locked();
  assert.equal(lock.get(), "locked");
  lock.unlocked();
  assert.equal(lock.get(), "unlocked");
});

test("a button of the mouse or a key sent to a page says the Mac is unlocked, a move or a wheel nothing", () => {
  const after = (type: string) => {
    const lock = createLock();
    lock.locked();
    lock.input(type);
    return lock.get();
  };
  for (const type of ["mouseDown", "rawKeyDown", "keyDown"]) assert.equal(after(type), "unlocked");
  for (const type of ["mouseUp", "mouseMove", "mouseEnter", "mouseWheel", "keyUp", "char"])
    assert.equal(after(type), "locked", type);
});

test("a watcher is told of each change of the lock, the input's included, and of nothing else", () => {
  const lock = createLock();
  const heard: Lock[] = [];
  lock.watch(() => heard.push(lock.get()));
  lock.locked();
  lock.locked();
  lock.input("mouseMove");
  lock.input("keyDown");
  lock.unlocked();
  lock.input("mouseDown");
  lock.locked();
  lock.unlocked();
  assert.deepEqual(heard, ["locked", "unlocked", "locked", "unlocked"]);
});

const CHANNEL = "ab".repeat(32);
const THREAD = "cd".repeat(48);
const REQUEST = "ef".repeat(48);
const place = { channel: CHANNEL, thread: THREAD };

test("an id names its channel and thread, and a request's its request", () => {
  const id = requestNoteId(place, REQUEST);
  assert.equal(id, `${CHANNEL}/${THREAD}/${REQUEST}`);
  assert.deepEqual(readNoteId(id), { place, request: REQUEST });
  assert.deepEqual(readNoteId(`done/${CHANNEL}/${THREAD}/0f0f`), { place });
  assert.deepEqual(readNoteId(`checks/${CHANNEL}/${THREAD}/0f0f`), { place });
});

test("an id that is no notification's names nothing", () => {
  for (const id of [
    "",
    "done/",
    "ABCD",
    `${CHANNEL}/${THREAD}`,
    `${CHANNEL}/${THREAD}/${REQUEST}/more`,
    `${CHANNEL.toUpperCase()}/${THREAD}/${REQUEST}`,
    `${CHANNEL.slice(2)}/${THREAD}/${REQUEST}`,
    `done/${CHANNEL}/${THREAD}`,
    `x${CHANNEL}/${THREAD}/${REQUEST}`,
  ])
    assert.equal(readNoteId(id), undefined, id);
});
