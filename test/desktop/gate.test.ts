/**
 * What the app has heard of the Mac's lock, which stills the menu bar item's arc, and the channel and thread a notification's
 * id names, which the main process opens at a press (P10 design 4.2).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createLock, type Lock } from "../../desktop/main/os/gate.ts";
import { readNoteId, requestNoteId } from "../../src/notification/note-id.ts";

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
