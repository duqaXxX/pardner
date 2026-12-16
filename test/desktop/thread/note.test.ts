/**
 * The thread's note as the head reads and writes it (thread fields design 7): the note shown, from this device's outbox while a saved note is
 * not placed; whether one may be written; what leaving the field does; the message a save sends; and where a saved note stands until the relay
 * places or refuses it.
 * Synthetic content.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { OutboxItem } from "../../../desktop/host-interface.ts";
import { refOfKey } from "../../../desktop/pages/shared/reading/ids.ts";
import {
  commitOf,
  type NoteOpen,
  noteMessage,
  noteMoved,
  noteView,
  refusedNotes,
  sendEnded,
} from "../../../desktop/pages/thread/note.ts";
import { CHANNEL, hexOf } from "../reading/fixtures.ts";
import { ALICE, BOB, keyOf, Session } from "../rows/session.ts";

const channel = hexOf(CHANNEL, 32);

/** A note field message of `from`'s in the session's thread; `content` undefined is one this device cannot open. */
const note = (talk: Session, content: object | undefined, from = ALICE) =>
  talk.put(11, from, content, {
    inThread: true,
    re: [from, 0xf0],
    field: { slot: "note", senderKind: "app" },
  });

/** An item of this device's outbox: a note of the session's thread unless told otherwise. */
function item(talk: Session, name: number, fields: Partial<OutboxItem> = {}): OutboxItem {
  return {
    name: hexOf(name, 16),
    kind: 11,
    thread: refOfKey(keyOf(talk.prompt)),
    re: { device: hexOf(ALICE, 32), name: hexOf(0xf0, 16) },
    content: JSON.stringify({ note: `pending ${name}` }),
    state: "waiting",
    files: [],
    ...fields,
  };
}

test("the note shown is the thread's, or the newest one of this device's outbox the relay has not refused", () => {
  const talk = new Session();
  assert.deepEqual(noteView(talk.thread, undefined), { text: "", locked: false });
  note(talk, { note: "Why it exists" });
  assert.deepEqual(noteView(talk.thread, []), { text: "Why it exists", locked: false });
  const outbox = [item(talk, 1), item(talk, 2, { state: "sent" })];
  assert.equal(noteView(talk.thread, outbox).text, "pending 2", "the newest pending one");
  assert.equal(
    noteView(talk.thread, [item(talk, 1), item(talk, 2, { state: "refused" })]).text,
    "pending 1",
    "a refused one is no note",
  );
  assert.equal(
    noteView(talk.thread, [item(talk, 3, { content: '{"note":""}' })]).text,
    "",
    "a pending removal",
  );
  const other = { device: hexOf(BOB, 32), name: hexOf(9, 16) };
  for (const foreign of [
    item(talk, 4, { thread: other }),
    item(talk, 5, { thread: undefined }),
    item(talk, 6, { kind: 1, content: '{"note":"a text"}' }),
    item(talk, 7, { content: '{"markdown":"not a note"}' }),
    item(talk, 8, { content: "not json" }),
  ])
    assert.equal(noteView(talk.thread, [foreign]).text, "Why it exists", foreign.name);
});

test("a newest note that does not read here locks the note, whatever the outbox holds", () => {
  const talk = new Session();
  note(talk, { note: "Readable" });
  note(talk, undefined, BOB);
  assert.deepEqual(noteView(talk.thread, []), { text: "Readable", locked: true });
  assert.equal(noteView(talk.thread, [item(talk, 1)]).locked, true);
});

test("leaving the field sends a changed note, sends nothing for an unchanged one and stays where the text cannot be saved", () => {
  const edit = (base: string, text: string, failed?: true) => ({
    is: "edit" as const,
    base,
    text,
    shown: true,
    ...(failed && { failed }),
  });
  const view = (text: string, locked = false) => ({ text, locked });
  for (const [what, open, now, trigger, does] of [
    ["untouched", edit("Old", "Old"), view("Old"), "leave", "none"],
    ["untouched, by Cmd+Enter", edit("Old", "Old"), view("Old"), "key", "none"],
    ["no note, nothing typed", edit("", ""), view(""), "leave", "none"],
    ["untouched, another note since", edit("Old", "Old"), view("Theirs"), "leave", "none"],
    ["untouched, locked since", edit("Old", "Old"), view("Old", true), "leave", "none"],
    ["typed to the other note's text", edit("Old", "Theirs"), view("Theirs"), "leave", "none"],
    ["emptied after a removal by another", edit("Old", ""), view(""), "leave", "none"],
    ["changed", edit("Old", "New"), view("Old"), "leave", "send"],
    ["changed, by Cmd+Enter", edit("Old", "New"), view("Old"), "key", "send"],
    ["a first note", edit("", "New"), view(""), "leave", "send"],
    ["emptied: the note is deleted", edit("Old", ""), view("Old"), "leave", "send"],
    ["only a space more", edit("Old", "Old "), view("Old"), "leave", "send"],
    ["500 code points", edit("", "😀".repeat(500)), view(""), "leave", "send"],
    ["501 code points", edit("", "😀".repeat(501)), view(""), "leave", "stay"],
    ["501 code points, by Cmd+Enter", edit("", "x".repeat(501)), view(""), "key", "stay"],
    ["locked", edit("Old", "New"), view("Old", true), "leave", "stay"],
    ["locked, by Cmd+Enter", edit("Old", "New"), view("Old", true), "key", "stay"],
    ["another note since", edit("Old", "New"), view("Theirs"), "leave", "stay"],
    ["another note since, by Cmd+Enter", edit("Old", "New"), view("Theirs"), "key", "stay"],
    ["removed by another since", edit("Old", "New"), view(""), "leave", "stay"],
    ["failed, untouched", edit("Old", "New", true), view("Old"), "leave", "hide"],
    ["failed, by Cmd+Enter", edit("Old", "New", true), view("Old"), "key", "send"],
    ["failed, another note since", edit("Old", "New", true), view("Theirs"), "leave", "stay"],
    ["failed, locked since", edit("Old", "New", true), view("Old", true), "key", "stay"],
    ["failed, the note has its text", edit("Old", "New", true), view("New"), "leave", "none"],
  ] as const)
    assert.equal(commitOf(open, now, trigger), does, what);
});

test("a Save sends the note of the thread's root, empty to remove it", () => {
  const talk = new Session();
  const key = keyOf(talk.prompt);
  assert.deepEqual(noteMessage(channel, key, "Two\nlines"), {
    is: "note",
    channel,
    thread: refOfKey(key),
    text: "Two\nlines",
  });
  const removal = noteMessage(channel, key, "");
  assert.ok(removal?.is === "note");
  assert.equal(removal.text, "");
});

test("the refused notes of the thread are the ones to acknowledge, and no other refused item", () => {
  const talk = new Session();
  const refused = [
    item(talk, 1, { state: "refused" }),
    item(talk, 2, { kind: 1, content: '{"markdown":"hi"}', state: "refused" }),
    item(talk, 3, { thread: { device: hexOf(BOB, 32), name: hexOf(9, 16) }, state: "refused" }),
  ];
  assert.deepEqual(refusedNotes(refused, keyOf(talk.prompt)), [hexOf(1, 16)]);
  assert.deepEqual(refusedNotes(undefined, keyOf(talk.prompt)), []);
});

test("a saved note: the answer names it, the outbox lists it, and it is placed when listed no more; a refusal is Not saved", () => {
  const talk = new Session();
  const saving: NoteOpen = {
    is: "saving",
    base: "",
    text: "pending 1",
    since: -1,
    listed: false,
    shown: false,
  };
  const name = hexOf(1, 16);
  // The call failed: the text goes back to its field with the failure, which waits to be shown where the head can be.
  for (const sent of [
    undefined,
    { is: "refused", why: "bad-input" },
    { is: "ended" },
    { is: "not-saved" },
  ] as const)
    assert.deepEqual(sendEnded(saving, sent), {
      is: "edit",
      base: "",
      text: "pending 1",
      shown: false,
      waits: true,
      failed: true,
    });
  const named = sendEnded(saving, { is: "queued", name });
  assert.deepEqual(named, { ...saving, name });
  assert.equal(sendEnded(named, { is: "queued", name: hexOf(2, 16) }), named, "answered once");
  const world = (outbox: OutboxItem[], undelivered: OutboxItem[] = []) => ({
    outbox,
    undelivered,
    note: talk.thread.note,
  });
  assert.equal(noteMoved(named, world([])), named, "not listed yet: on its way");
  const listed = noteMoved(named, world([item(talk, 1)]));
  assert.deepEqual(listed, { ...named, listed: true });
  assert.equal(noteMoved(listed, world([item(talk, 1, { state: "sent" })])), listed);
  assert.equal(noteMoved(listed, world([])), undefined, "read back: the editor closes");
  const refused = item(talk, 1, { state: "refused" });
  assert.deepEqual(noteMoved(listed, world([refused], [refused])), {
    is: "edit",
    base: "",
    text: "pending 1",
    shown: false,
    waits: true,
    failed: true,
  });
  assert.deepEqual(noteMoved(named, world([], [refused])), {
    is: "edit",
    base: "",
    text: "pending 1",
    shown: false,
    waits: true,
    failed: true,
  });
  const edit: NoteOpen = { is: "edit", base: "", text: "x", shown: true };
  assert.equal(noteMoved(edit, world([], [refused])), edit, "only a note on its way moves");
});

test("a saved note the outbox dropped before this page heard it listed is placed once the thread holds its text", () => {
  const talk = new Session();
  note(talk, { note: "Older" });
  const since = talk.thread.note?.position ?? -1;
  const named: NoteOpen = {
    is: "saving",
    base: "Older",
    text: "Newer",
    since,
    name: hexOf(1, 16),
    listed: false,
    shown: false,
  };
  const world = () => ({ outbox: [], undelivered: [], note: talk.thread.note });
  assert.equal(noteMoved(named, world()), named);
  note(talk, { note: "Another" }, BOB);
  assert.equal(noteMoved(named, world()), named, "another text is not this save");
  note(talk, { note: "Newer" });
  assert.equal(noteMoved(named, world()), undefined);
});
