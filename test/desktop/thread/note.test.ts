/**
 * The thread's note as the head reads and writes it (thread fields design 7): the note shown, from this device's outbox while a saved note is
 * not placed; whether one may be written; what leaving the field does; the message a save sends; and where a saved note stands until the relay
 * places or refuses it.
 * Synthetic content.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { OutboxItem } from "../../../app/host-interface.ts";
import {
  type Block,
  block,
  type Doc,
  doc,
  marksOf,
  run,
} from "../../../app/pages/composer/field/model.ts";
import { restored } from "../../../app/pages/composer/field/parse.ts";
import { serialize } from "../../../app/pages/composer/field/serialize.ts";
import { refOfKey } from "../../../app/pages/shared/reading/ids.ts";
import {
  commitOf,
  type NoteOpen,
  noteMessage,
  noteMoved,
  noteView,
  refusedNotes,
  sendEnded,
  sentText,
} from "../../../app/pages/thread/note.ts";
import { head } from "../../../src/protocol/items.ts";
import { CHANNEL, hexOf } from "../reading/fixtures.ts";
import { ALICE, BOB, keyOf, Session } from "../rows/session.ts";

const channel = hexOf(CHANNEL, 32);

/** A note field message of `from`'s in the session's thread; `content` undefined is one this device cannot open. */
const note = (talk: Session, content: object | undefined, from = ALICE) =>
  talk.put("note", from, content, {
    inThread: true,
    re: [from, 0xf0],
    field: { slot: "note", senderKind: "app" },
  });

/** An item of this device's outbox: a note of the session's thread unless told otherwise. */
function item(talk: Session, name: number, fields: Partial<OutboxItem> = {}): OutboxItem {
  return {
    name: hexOf(name, 16),
    ...head("note"),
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
    item(talk, 6, { ...head("text"), content: '{"note":"a text"}' }),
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
    item(talk, 2, { ...head("text"), content: '{"markdown":"hi"}', state: "refused" }),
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

const bold = marksOf({ strong: true });
const p = (...runs: ReturnType<typeof run>[]) => block("p", runs);
/** The text a save sends for a field whose model is `d`. */
const sentFor = (d: Doc) => sentText({ text: serialize(d), doc: d });

for (const [what, d, want] of [
  [
    "an empty line between a bold line and the next",
    doc([p(run("done", bold)), p(), p(run("next: deploy"))]),
    "**done**\nnext: deploy",
  ],
  ["a trailing Return", doc([p(run("done", bold)), p()]), "**done**"],
  ["a trailing space after a mark", doc([p(run("done", bold), run(" "))]), "**done**"],
] as const)
  test(`a formatted note with ${what} is sent as a text that reopens formatted`, () => {
    const sent = sentFor(d);
    assert.equal(sent, want);
    assert.ok(
      restored(sent).blocks.some((b) => b.runs.some((r) => r.marks.strong)),
      `${JSON.stringify(serialize(d))} was sent as ${JSON.stringify(sent)}`,
    );
  });

for (const text of [
  "17. call Anna",
  "[PR]: https://example.com/pull/3",
  "__init__.py is broken",
  "---",
  "before\n\n---\n\nafter",
  "trailing Return\n",
  "",
])
  test(`text with no formatting is sent as typed: ${JSON.stringify(text)}`, () => {
    const d = doc(text.split("\n").map((line) => (line ? p(run(line)) : p())));
    assert.equal(sentText({ text, doc: d }), text);
  });

test("a formatted text that reads back is sent as it is", () => {
  const d = doc([p(run("done", bold)), p(run("next"))]);
  assert.equal(sentFor(d), "**done**\nnext");
});

test("a formatted text that no canonical form reads back is sent as it is", () => {
  // A list item right under a paragraph interrupts it: with or without the trailing space the text does not write back.
  const d = doc([p(run("done", bold)), p(run("1. call "))]);
  assert.equal(sentFor(d), serialize(d));
  assert.equal(restored(sentFor(d)).blocks[0]?.runs[0]?.marks.strong, undefined);
});

test("a list or a quote with an empty line after it is sent without that line", () => {
  const d = doc([block("bullet", [run("one ")]), p()]);
  assert.equal(sentFor(d), "- one");
});

test("a field not edited since it was given its text sends that text as it is", () => {
  assert.equal(sentText({ text: "**done** " }), "**done** ");
});

const line = (type: Block["type"], text = "") => block(type, text ? [run(text)] : []);
for (const [what, blocks, want] of [
  ["a Return after a bullet", [line("bullet", "one"), line("bullet")], "- one"],
  [
    "a Return after the second bullet",
    [line("bullet", "one"), line("bullet", "two"), line("bullet")],
    "- one\n- two",
  ],
  ["a Return after a numbered item", [line("number", "one"), line("number")], "1. one"],
  ["a Return after a quote", [line("quote", "one"), line("quote")], "> one"],
  ["a Return in a code block", [line("code", "one"), line("code")], "```\none\n```"],
  [
    "two Returns in a code block",
    [line("code", "one"), line("code"), line("code")],
    "```\none\n```",
  ],
  [
    "a line of blanks after a bullet's text",
    [line("bullet", "one"), line("bullet", "  "), line("p")],
    "- one",
  ],
  [
    "an empty item between two bullets",
    [line("bullet", "one"), line("bullet"), line("bullet", "two")],
    "- one\n- two",
  ],
  [
    "an empty item between two numbered ones",
    [line("number", "one"), line("number"), line("number", "two")],
    "1. one\n2. two",
  ],
  [
    "an empty line in a quote",
    [line("quote", "one"), line("quote"), line("quote", "two")],
    "> one\n> two",
  ],
  [
    "an empty line inside a code block, with a Return at its end",
    [line("code", "one"), line("code"), line("code", "two"), line("code")],
    "```\none\n\ntwo\n```",
  ],
] as const)
  test(`a note with ${what} is sent as a text that reopens formatted`, () => {
    const sent = sentFor(doc(blocks));
    assert.equal(sent, want);
    assert.equal(restored(sent).blocks[0]?.type, blocks[0].type);
  });

test("an edit whose sent text is the note it opened on, or the note as it is now, sends nothing", () => {
  const d = doc([p(run("done", bold)), p()]);
  const edit = (base: string) => ({
    is: "edit" as const,
    base,
    text: serialize(d),
    doc: d,
    shown: true,
  });
  const view = (text: string) => ({ text, locked: false });
  assert.equal(commitOf(edit("**done**"), view("**done**"), "leave"), "none");
  assert.equal(commitOf(edit("**done**"), view("Theirs"), "leave"), "none");
  assert.equal(commitOf(edit("**done**"), view("Theirs"), "key"), "none");
  assert.equal(commitOf(edit("Old"), view("**done**"), "leave"), "none");
  assert.equal(commitOf(edit("Old"), view("Old"), "leave"), "send");
});

test("the 500 characters are counted on the text that is sent", () => {
  const edit = (letters: number, after: Block[]) => {
    const d = doc([p(run("a".repeat(letters), bold)), ...after]);
    return { is: "edit" as const, base: "", text: serialize(d), doc: d, shown: true };
  };
  const view = { text: "", locked: false };
  assert.equal(commitOf(edit(496, [p()]), view, "leave"), "send");
  assert.equal(commitOf(edit(497, [p()]), view, "leave"), "stay");
});
