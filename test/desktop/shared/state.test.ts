/**
 * A thread's state as the screens read and write it (thread state design 4): the value shown, from this device's outbox while a picked
 * value is not read back; when `Status` is off; the menu; the message a pick sends; and the refusals that are this thread's.
 * Synthetic content.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { OutboxItem } from "../../../app/host-interface.ts";
import { refOfKey } from "../../../app/pages/shared/reading/ids.ts";
import {
  refusedStates,
  stateItems,
  stateMessage,
  stateView,
} from "../../../app/pages/shared/state/state.ts";
import { noteView } from "../../../app/pages/thread/note.ts";
import { head } from "../../../src/protocol/items.ts";
import { CHANNEL, hexOf } from "../reading/fixtures.ts";
import { ALICE, BOB, keyOf, Session } from "../rows/session.ts";

const channel = hexOf(CHANNEL, 32);

/** A state field message of an app device's in the session's thread; `content` undefined is one this device cannot open. */
const field = (talk: Session, content: object | undefined) =>
  talk.put("state", ALICE, content, {
    inThread: true,
    re: [ALICE, 0xf0],
    field: { slot: "state", senderKind: "app" },
  });

/** An item of this device's outbox: a state of the session's thread unless told otherwise. */
function item(talk: Session, name: number, fields: Partial<OutboxItem> = {}): OutboxItem {
  return {
    name: hexOf(name, 16),
    ...head("state"),
    thread: refOfKey(keyOf(talk.prompt)),
    re: { device: hexOf(ALICE, 32), name: hexOf(0xf0, 16) },
    content: JSON.stringify({ state: "done" }).padEnd(32),
    state: "waiting",
    files: [],
    ...fields,
  };
}
const picked = (state: string) => JSON.stringify({ state }).padEnd(32);

test("a thread with no state shows active; the state shown is the thread's, or the newest pick of this device the relay has not refused", () => {
  const talk = new Session();
  assert.deepEqual(stateView(talk.thread, undefined), { state: "active", locked: false });
  field(talk, { state: "verify" });
  assert.deepEqual(stateView(talk.thread, []), { state: "verify", locked: false });
  const outbox = [item(talk, 1), item(talk, 2, { content: picked("active"), state: "sent" })];
  assert.equal(stateView(talk.thread, outbox).state, "active", "the newest pending one");
  assert.equal(
    stateView(talk.thread, [item(talk, 1), item(talk, 2, { state: "refused" })]).state,
    "done",
    "a refused one is no state",
  );
});

test("a pending item of another thread, of the note or of another kind is no state, and a pending state is no note", () => {
  const talk = new Session();
  field(talk, { state: "verify" });
  const others = [
    item(talk, 1, { thread: { device: hexOf(BOB, 32), name: hexOf(9, 16) } }),
    item(talk, 2, { thread: undefined }),
    item(talk, 3, { ...head("note"), content: '{"note":"why"}' }),
    item(talk, 4, head("prompt")),
  ];
  assert.equal(stateView(talk.thread, others).state, "verify");
  // Over a note that is itself on its way: a state read as an empty note would blank it.
  const note = item(talk, 6, { ...head("note"), content: JSON.stringify({ note: "why" }) });
  assert.equal(
    noteView(talk.thread, [note, item(talk, 5)]).text,
    "why",
    "no note of a pending state",
  );
});

test("a newest state that does not read shows active with the control off", () => {
  const talk = new Session();
  field(talk, { state: "done" });
  field(talk, undefined);
  assert.deepEqual(stateView(talk.thread, []), { state: "active", locked: true });
});

test("the menu lists the four values with the shown one checked", () => {
  assert.deepEqual(stateItems("verify"), [
    { is: "item", id: "active", label: "Active", checked: false },
    { is: "item", id: "verify", label: "To verify", checked: true },
    { is: "item", id: "publish", label: "To publish", checked: false },
    { is: "item", id: "done", label: "Done", checked: false },
  ]);
});

test("a pick sends the state of the thread's root", () => {
  const talk = new Session();
  const key = keyOf(talk.prompt);
  assert.deepEqual(stateMessage(channel, key, "done"), {
    is: "state",
    channel,
    thread: refOfKey(key),
    state: "done",
  });
  assert.equal(stateMessage(channel, "no key", "done"), undefined);
});

test("the refused states of a thread are named, and neither its notes nor another thread's states", () => {
  const talk = new Session();
  const key = keyOf(talk.prompt);
  const undelivered = [
    item(talk, 1, { state: "refused" }),
    item(talk, 2, { ...head("note"), state: "refused", content: '{"note":"why"}' }),
    item(talk, 3, {
      state: "refused",
      thread: { device: hexOf(BOB, 32), name: hexOf(9, 16) },
    }),
  ];
  assert.deepEqual(refusedStates(undelivered, key), [hexOf(1, 16)]);
  assert.deepEqual(refusedStates(undefined, key), []);
});
