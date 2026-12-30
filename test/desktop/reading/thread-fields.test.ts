/**
 * The fold of a thread's field messages (thread fields design 7): per thread and slot, the newest readable field message of an accepted sender wins over
 * what the ordinary messages say, and a field message, opened or not, is never a row, a reply, an edit or a message of its thread for those who read the
 * thread's members. The link tags each field view with its slot and its sender's kind of device; these views carry that tag as it would. Synthetic content.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readMessage } from "../../../app/pages/shared/reading/message.ts";
import { replies, threadTitle } from "../../../app/pages/shared/reading/naming.ts";
import {
  emptyReading,
  type ReadingState,
  takeViews,
} from "../../../app/pages/shared/reading/reading.ts";
import { threadState } from "../../../app/pages/shared/reading/thread.ts";
import { searchable } from "../../../app/pages/shell/search/entry.ts";
import { readField } from "../../../src/protocol/fields.ts";
import type { MessageView } from "../../../src/protocol/index.ts";
import { ALICE, BOB, BOT, keyOf, type Ref, Session } from "../rows/session.ts";
import { CHANNEL, fixture, hexOf, messageView } from "./fixtures.ts";

type Slot = NonNullable<MessageView["field"]>["slot"];
/** The kind the link tags the sender with; `none` for a sender whose kind it could not tell. */
type Kind = "app" | "bot" | "none";

/** The name byte a field message's `re` names: no message of these sessions has it. */
const FIELD_NAME = 0xf0;

/** A field message of `from`'s of `slot` in the session's thread; `content` undefined is one this device cannot open. */
function field(
  talk: Session,
  slot: Slot,
  content: object | undefined,
  from = BOT,
  kind: Kind = from === BOT ? "bot" : "app",
  re: Ref = [from, FIELD_NAME],
): Ref {
  return talk.put(11, from, content, {
    inThread: true,
    re,
    field: { slot, ...(kind !== "none" && { senderKind: kind }) },
  });
}

const SETTINGS = { model: "opus", effort: "high", mode: "bypass", bypass: true } as const;
const settingsOf = (model: string, mode = "normal") => ({
  model,
  effort: "low",
  mode,
  bypass: false,
});

/** The thread, read through a call so that an earlier assertion on one of its fields narrows nothing. */
const threadNow = (talk: Session) => talk.thread;
const noteOf = (talk: Session) => threadNow(talk).note;
const stateOf = (talk: Session) => threadNow(talk).state;

/** A turn-end of the bot's, as it writes one today. */
function turnEnd(talk: Session, session: string, extra: object = {}): void {
  talk.put(1, BOT, { say: "turn-end", markdown: "4s", session, ...extra }, { inThread: true });
}

// MARK: the tag

test("a view's field tag is read with its slot, its sender's kind and, for a content that opened and reads, its value", () => {
  const read = (text: unknown, tag: unknown) =>
    readMessage({
      ...messageView({ kind: 11, text, thread: [ALICE, 1], re: [BOT, FIELD_NAME] }),
      field: tag,
    } as MessageView)?.field;
  assert.deepEqual(read({ title: "Fix it" }, { slot: "title", senderKind: "bot" }), {
    slot: "title",
    senderKind: "bot",
    opened: true,
    value: { slot: "title", title: "Fix it" },
  });
  assert.deepEqual(read(undefined, { slot: "note", senderKind: "app" }), {
    slot: "note",
    senderKind: "app",
    opened: false,
  });
  assert.deepEqual(
    read({ title: 3 }, { slot: "title" }),
    { slot: "title", opened: true },
    "a content that does not read",
  );
  assert.deepEqual(read("not json", { slot: "work" }), { slot: "work", opened: true });
  assert.deepEqual(
    read({ title: "x" }, { slot: "title", senderKind: "server" }),
    { slot: "title", opened: true, value: { slot: "title", title: "x" } },
    "a kind it does not know is no kind",
  );
  assert.equal(read({ title: "x" }, { slot: "colour" }), undefined, "no slot of the five");
  assert.deepEqual(read({ state: "done" }, { slot: "state", senderKind: "app" }), {
    slot: "state",
    senderKind: "app",
    opened: true,
    value: { slot: "state", state: "done" },
  });
  assert.equal(read({ title: "x" }, "title"), undefined);
  assert.equal(read({ title: "x" }, undefined), undefined);
});

test("each content of thread-field-content.json reads in the page's reading as its case says", () => {
  const cases = fixture<{
    name: string;
    slot: Slot;
    content?: unknown;
    raw?: string;
    read: Record<string, unknown> | null;
  }>("content-vectors", "thread-field-content");
  assert.ok(cases.length > 0);
  for (const c of cases) {
    const read = readField(c.slot, c.raw ?? JSON.stringify(c.content));
    if (c.read === null) assert.equal(read.ok, false, c.name);
    else {
      assert.ok(read.ok, c.name);
      const { slot, ...held } = read.value;
      assert.equal(slot, c.slot, c.name);
      assert.deepEqual(held, c.read, c.name);
    }
  }
  assert.equal(readField("title", '\uFEFF{"title":"x"}').ok, false, "no mark");
});

// MARK: the bot's three slots

test("the title slot wins over the bot's title messages, before and after it, and the newest title slot is the title", () => {
  const talk = new Session();
  talk.say("title", "From the text");
  field(talk, "title", { title: "From the field" });
  assert.equal(threadTitle(talk.thread), "From the field");
  talk.say("title", "A newer text");
  assert.equal(threadTitle(talk.thread), "From the field");
  field(talk, "title", { title: "A newer field" });
  assert.equal(threadTitle(talk.thread), "A newer field");
  field(talk, "title", { title: "" });
  assert.equal(talk.thread.sessionTitle, undefined, "an empty title is none");
  assert.equal(threadTitle(talk.thread), "go", "the opening message's first line");
});

test("the settings slot wins over the settings of the bot's lines and turn-ends, and reads as theirs", () => {
  const talk = new Session();
  talk.put(
    1,
    BOT,
    { say: "tell", markdown: "ok", settings: settingsOf("haiku") },
    { inThread: true },
  );
  field(talk, "settings", { settings: { ...SETTINGS, advisor: "sonnet", planStays: true } });
  const want = {
    choice: { model: "opus", effort: "high", mode: "bypass" }, // an older bot's advisor is ignored
    bypass: true,
  };
  assert.deepEqual(talk.thread.settings, want);
  turnEnd(talk, "Haiku", { settings: settingsOf("haiku") });
  talk.put(
    1,
    BOT,
    { say: "tell", markdown: "ok", settings: settingsOf("haiku", "plan") },
    { inThread: true },
  );
  assert.deepEqual(talk.thread.settings, want);
  field(talk, "settings", { settings: settingsOf("sonnet", "plan") });
  assert.deepEqual(talk.thread.settings, {
    choice: { model: "sonnet", effort: "low", mode: "plan" },
    bypass: false,
  });
});

test("the settings slot carries the name of the mode in force, and a name that is none leaves the slot unread", () => {
  const talk = new Session();
  field(talk, "settings", { settings: { ...settingsOf("opus"), runs: "auto" } });
  assert.deepEqual(threadNow(talk).settings, {
    choice: { model: "opus", effort: "low", mode: "normal" },
    bypass: false,
    runs: "auto",
  });
  for (const runs of ["", "x".repeat(65), 1, null]) {
    const content = JSON.stringify({ settings: { ...settingsOf("haiku"), runs } });
    assert.equal(readField("settings", content).ok, false, JSON.stringify(runs));
  }
  field(talk, "settings", { settings: settingsOf("opus") });
  assert.equal(threadNow(talk).settings?.runs, undefined, "a slot is whole: no name is none");
});

test("the work slot is the session line and the cost, whole: what it lacks is none, whatever a turn-end says", () => {
  const talk = new Session();
  turnEnd(talk, "Line one", { usage: { at: 1, cost: 1 } });
  field(talk, "work", { session: "Line two", usage: { at: 5, cost: 2 } });
  assert.equal(talk.thread.session, "Line two");
  assert.deepEqual(talk.thread.costUsage, { at: 5, cost: 2 });
  turnEnd(talk, "Line three", { usage: { at: 10, cost: 3 } });
  assert.equal(talk.thread.session, "Line two");
  assert.deepEqual(talk.thread.costUsage, { at: 5, cost: 2 });
  field(talk, "work", { session: "Line four" });
  assert.equal(talk.thread.session, "Line four");
  assert.equal(talk.thread.costUsage, undefined, "a second member joined: the cost left");
  field(talk, "work", { usage: { at: 20, cost: 4 } });
  assert.equal(talk.thread.session, undefined);
  assert.deepEqual(talk.thread.costUsage, { at: 20, cost: 4 });
  field(talk, "work", '{"usage":{"at":30,"cost":-0}}' as unknown as object);
  assert.ok(Object.is(threadNow(talk).costUsage?.cost, 0), "-0 reads as 0, never $-0.00");
});

test("a slot with no readable field message keeps today's derivation; one with an older readable one keeps that one", () => {
  const talk = new Session();
  talk.say("title", "From the text");
  turnEnd(talk, "Line one", { settings: settingsOf("haiku"), usage: { at: 1, cost: 1 } });
  field(talk, "title", undefined);
  field(talk, "title", { title: 7 });
  field(talk, "settings", undefined);
  field(talk, "settings", { settings: { model: "opus" } });
  field(talk, "work", undefined);
  field(talk, "work", { session: 3 });
  assert.equal(threadTitle(talk.thread), "From the text");
  assert.equal(talk.thread.settings?.choice.model, "haiku");
  assert.equal(talk.thread.session, "Line one");
  assert.deepEqual(talk.thread.costUsage, { at: 1, cost: 1 });
  field(talk, "title", { title: "Readable" });
  field(talk, "title", undefined);
  field(talk, "title", { title: [] });
  talk.say("title", "A newer text");
  assert.equal(threadTitle(talk.thread), "Readable");
});

test("the bot's slots count from the thread's bot alone, the note from an app device alone", () => {
  const talk = new Session();
  talk.say("title", "From the text");
  field(talk, "title", { title: "Alice's" }, ALICE);
  field(talk, "title", { title: "Another bot's" }, BOB, "bot");
  field(talk, "settings", { settings: SETTINGS }, BOB, "bot");
  field(talk, "work", { session: "Bob's line" }, ALICE);
  assert.equal(threadTitle(talk.thread), "From the text");
  assert.equal(talk.thread.settings, undefined);
  assert.equal(talk.thread.session, undefined);
  field(talk, "note", { note: "The bot's" }, BOT, "bot");
  field(talk, "note", { note: "Of no known kind" }, ALICE, "none");
  assert.equal(noteOf(talk), undefined);
  field(talk, "note", { note: "Bob's, another person's" }, BOB, "app");
  assert.equal(talk.thread.note?.text, "Bob's, another person's");
});

// MARK: the note

test("the note is the newest readable note of an app device, with who wrote it and where; an unread newest one is said", () => {
  const talk = new Session();
  assert.equal(noteOf(talk), undefined);
  assert.equal(talk.thread.noteUnreadable, undefined);
  const [, name] = field(talk, "note", { note: "Waiting for the key" }, ALICE);
  const first = {
    text: "Waiting for the key",
    sender: hexOf(ALICE, 32),
    position: name,
    time: talk.views.at(-1)?.time,
  };
  assert.deepEqual(talk.thread.note, first);
  field(talk, "note", undefined, BOB);
  assert.deepEqual(talk.thread.note, first, "the older readable note stays");
  assert.equal(talk.thread.noteUnreadable, true);
  field(talk, "note", { note: "" }, BOB);
  assert.equal(talk.thread.note?.text, "", "an empty note is no note");
  assert.equal(talk.thread.note?.sender, hexOf(BOB, 32));
  assert.equal(talk.thread.noteUnreadable, undefined);
});

test("a newest note that opened and does not read is unread as one that did not open: nothing is written over it", () => {
  for (const content of [
    { note: 5 },
    "{not json",
    { note: "x".repeat(501) },
    { other: "no note key" },
  ] as unknown as object[]) {
    const talk = new Session();
    field(talk, "note", { note: "Readable" }, ALICE);
    field(talk, "note", content, BOB);
    assert.equal(talk.thread.noteUnreadable, true, JSON.stringify(content));
    assert.equal(talk.thread.note?.text, "Readable", "the older readable note stays");
    field(talk, "note", { note: "Newer" }, ALICE);
    assert.equal(talk.thread.noteUnreadable, undefined, "a newer readable note clears it");
  }
});

// MARK: the state (thread state design 1 to 3)

test("the state is what the newest state field of an app device says, by position, whichever device wrote it; with no field it is not set", () => {
  const talk = new Session();
  assert.equal(stateOf(talk), undefined);
  field(talk, "state", { state: "verify" }, ALICE);
  assert.equal(stateOf(talk), "verify");
  field(talk, "state", { state: "publish" }, BOB);
  assert.equal(stateOf(talk), "publish");
  field(talk, "state", { state: "done" }, BOB);
  assert.equal(stateOf(talk), "done");
  field(talk, "state", { state: "active" }, ALICE);
  assert.equal(stateOf(talk), "active");
});

test("a state a bot wrote, or a sender of no known kind, is never the thread's state", () => {
  const talk = new Session();
  field(talk, "state", { state: "done" }, BOT, "bot");
  field(talk, "state", { state: "done" }, ALICE, "none");
  assert.equal(stateOf(talk), undefined);
  field(talk, "state", { state: "verify" }, ALICE);
  field(talk, "state", { state: "done" }, BOT, "bot");
  field(talk, "state", undefined, BOT, "bot");
  assert.equal(stateOf(talk), "verify");
});

test("no message changes the state: a prompt, a typed word, a reply, a work's end and a run leave a done thread done", () => {
  const talk = new Session();
  field(talk, "state", { state: "done" }, ALICE);
  talk.answer();
  turnEnd(talk, "Opus");
  talk.put(2, ALICE, { text: "one more thing" }, { to: BOT, inThread: true });
  talk.put(2, ALICE, { text: "/status" }, { to: BOT, inThread: true });
  talk.put(2, ALICE, { text: "!ls" }, { to: BOT, inThread: true });
  talk.put(1, BOT, { say: "run", at: 1, markdown: "Checked the deploy" }, { inThread: true });
  talk.answer();
  assert.equal(stateOf(talk), "done");
});

test("a newest state that does not read is not known, whatever an older one says; a newer readable one is known again", () => {
  for (const content of [
    undefined,
    { state: "blocked" },
    { state: 2 },
    { note: "no state key" },
    "{not json",
  ] as unknown as (object | undefined)[]) {
    const talk = new Session();
    field(talk, "state", { state: "done" }, ALICE);
    field(talk, "state", content, BOB);
    assert.equal(stateOf(talk), "unknown", JSON.stringify(content));
    field(talk, "state", { state: "verify" }, ALICE);
    assert.equal(stateOf(talk), "verify");
  }
});

test("a state field moves nothing else: no note, no mode mark, no field place", () => {
  const talk = new Session();
  turnEnd(talk, "Opus", { settings: settingsOf("opus", "plan") });
  turnEnd(talk, "⚡ bypass permissions on · Opus");
  field(talk, "note", { note: "Why" }, ALICE);
  const before = talk.thread;
  field(talk, "state", { state: "done" }, ALICE);
  assert.equal(talk.thread.note, before.note);
  assert.equal(talk.thread.settingsBehind, true);
  assert.equal(talk.thread.fieldPlaces, before.fieldPlaces);
});

// MARK: the mode mark (#518)

test("with a settings or a work slot, the settings are behind exactly when the newest work slot is newer than the newest settings slot", () => {
  const talk = new Session();
  field(talk, "settings", { settings: settingsOf("opus", "plan") });
  assert.equal(talk.thread.settingsBehind, undefined);
  turnEnd(talk, "⚡ bypass permissions on · Opus");
  assert.equal(
    talk.thread.settingsBehind,
    undefined,
    "a turn-end with no slot of its own moves nothing",
  );
  field(talk, "work", { session: "⚡ bypass permissions on · Opus" });
  assert.equal(talk.thread.settingsBehind, true);
  talk.put(
    1,
    BOT,
    { say: "tell", markdown: "ok", settings: settingsOf("opus") },
    { inThread: true },
  );
  assert.equal(talk.thread.settingsBehind, true, "the ordinary settings do not decide it");
  field(talk, "settings", { settings: settingsOf("opus") });
  assert.equal(talk.thread.settingsBehind, undefined);
});

test("a work slot with no settings slot puts the settings of the ordinary messages behind it", () => {
  const talk = new Session();
  turnEnd(talk, "Opus", { settings: settingsOf("opus", "plan") });
  assert.equal(talk.thread.settingsBehind, undefined);
  field(talk, "work", { session: "Opus" });
  assert.equal(talk.thread.settingsBehind, true);
  turnEnd(talk, "Opus", { settings: settingsOf("opus") });
  assert.equal(talk.thread.settingsBehind, true);
});

test("a title slot leaves the mode mark of the ordinary messages as it is", () => {
  const talk = new Session();
  turnEnd(talk, "Opus", { settings: settingsOf("opus", "plan") });
  turnEnd(talk, "⚡ bypass permissions on · Opus");
  assert.equal(talk.thread.settingsBehind, true, "a work's end with no settings came after them");
  field(talk, "title", { title: "Fix the login" });
  assert.equal(talk.thread.settingsBehind, true, "no work or settings slot: today's derivation");
  field(talk, "note", { note: "Why" }, ALICE);
  assert.equal(talk.thread.settingsBehind, true);
});

// MARK: what the thread did

const did = (commits: number) => ({ commits, items: 0, issues: 0, repositories: [] });

test("the work slot says what the thread did, and a slot that changes that alone moves no mode mark", () => {
  const talk = new Session();
  const usage = { at: 5, cost: 1 };
  field(talk, "work", { session: "Opus", usage, git: did(1) });
  field(talk, "settings", { settings: settingsOf("opus", "plan") });
  assert.deepEqual(talk.thread.git, did(1));
  assert.equal(talk.thread.settingsBehind, undefined);
  field(talk, "work", { session: "Opus", usage, git: did(2) });
  assert.deepEqual(talk.thread.git, did(2));
  assert.equal(talk.thread.settingsBehind, undefined, "the line and the cost are those held");
  for (const changed of [
    { session: "Opus", usage: { at: 6, cost: 1 }, git: did(2) },
    { session: "Opus · ctx 3%", usage: { at: 6, cost: 1 }, git: did(2) },
  ]) {
    field(talk, "work", changed);
    assert.equal(talk.thread.settingsBehind, true);
    field(talk, "settings", { settings: settingsOf("opus") });
    assert.equal(talk.thread.settingsBehind, undefined);
  }
  // The newest work slot is the whole of it: one with none takes it back.
  field(talk, "work", { session: "Opus · ctx 3%" });
  assert.equal(talk.thread.git, undefined);
});

test("a work slot with neither line nor cost says what the thread did and leaves the line to the ordinary messages", () => {
  const talk = new Session();
  turnEnd(talk, "Opus", { settings: settingsOf("opus", "plan"), usage: { at: 5, cost: 1 } });
  field(talk, "work", { git: did(1) });
  assert.deepEqual(talk.thread.git, did(1));
  assert.equal(talk.thread.session, "Opus");
  assert.deepEqual(talk.thread.costUsage, { at: 5, cost: 1 });
  assert.equal(talk.thread.settingsBehind, undefined);
  turnEnd(talk, "Sonnet");
  assert.equal(talk.thread.session, "Sonnet");
});

test("a work slot with the old key `done` gives its line and cost, and nothing of what the thread did", () => {
  const talk = new Session();
  const usage = { at: 5, cost: 1 };
  field(talk, "work", { session: "Opus", usage, done: did(1) });
  assert.deepEqual([talk.thread.session, talk.thread.costUsage], ["Opus", usage]);
  assert.equal(talk.thread.git, undefined);
  assert.equal("done" in talk.thread, false);
});

test("what a thread did is its own bot's to say", () => {
  const talk = new Session();
  field(talk, "work", { session: "Opus", git: did(1) }, ALICE, "app");
  assert.equal(talk.thread.git, undefined);
});

// MARK: what a field message never is

test("a field message, opened or not, of any slot and sender, is no row, no reply, no last activity and moves no state", () => {
  const talk = new Session();
  talk.answer();
  talk.put(1, BOT, { say: "next", next: "run the tests" }, { inThread: true });
  const before = talk.thread;
  const timeline = talk.channel.timeline;
  for (const slot of ["title", "settings", "work", "note", "state"] as const)
    for (const from of [BOT, ALICE, BOB]) {
      field(talk, slot, undefined, from);
      field(talk, slot, { withdrawn: true, answered: true, markdown: "Edited" }, from);
    }
  const after = talk.thread;
  assert.equal(after.items, before.items, "the items keep their object");
  assert.equal(replies(after), replies(before));
  assert.equal(after.lastReply, before.lastReply);
  assert.equal(after.hint, "run the tests", "the hint stays");
  assert.equal(threadState(after), threadState(before));
  assert.equal(after.settlement, before.settlement);
  assert.equal(talk.channel.timeline, timeline, "nothing in the channel's list");
  for (const view of talk.views.filter((v) => v.field))
    assert.equal(
      talk.channel.threadOf.has(keyOf([view.sender[0] as number, view.name[0] as number])),
      false,
    );
  assert.equal(talk.channel.messages.filter((m) => m.field).length, 30, "each is read");
});

test("a field message edits no message, whatever its `re` names and its content says", () => {
  const talk = new Session();
  const request = talk.put(
    9,
    BOT,
    { title: "Allow?", request: { type: "permission" } },
    { re: talk.prompt, inThread: true },
  );
  const line = talk.line("Bash: ls", { status: "in_progress" });
  const text = talk.put(1, BOT, { markdown: "Restarting." }, { inThread: true });
  const before = talk.thread;
  field(talk, "title", { withdrawn: true }, BOT, "bot", request);
  field(talk, "title", { answered: true }, BOT, "bot", request);
  field(talk, "work", { task: { title: "Bash: ls", status: "complete" } }, BOT, "bot", line);
  field(talk, "settings", { withdrawn: true }, BOT, "bot", text);
  field(talk, "note", { withdrawn: true }, BOT, "bot", talk.prompt);
  assert.equal(talk.thread.items, before.items);
  assert.equal(talk.thread.requests, before.requests);
  assert.equal(threadState(talk.thread), "waiting");
  assert.deepEqual(talk.channel.timeline, [1], "the opening prompt stays in the channel's list");
});

test("a field message whose root is not held makes no thread and stands nowhere", () => {
  const talk = new Session();
  const threads = talk.channel.threads;
  const timeline = talk.channel.timeline;
  for (const content of [{ title: "Elsewhere" }, undefined])
    talk.put(11, BOT, content, {
      thread: [ALICE, 0xee],
      re: [BOT, FIELD_NAME],
      field: { slot: "title", senderKind: "bot" },
    });
  assert.equal(talk.channel.threads, threads);
  assert.equal(talk.channel.timeline, timeline);
});

test("a thread another message made without its root takes no field, in either order; the root from an older page brings them in", () => {
  const ROOT: Ref = [ALICE, 10];
  const root = messageView({
    kind: 2,
    sender: ALICE,
    name: 10,
    position: 10,
    to: BOT,
    text: { text: "go" },
  });
  const reply = messageView({
    kind: 2,
    sender: ALICE,
    name: 20,
    position: 20,
    to: BOT,
    text: { text: "and then" },
    thread: ROOT,
  });
  const note = messageView({
    kind: 11,
    sender: BOB,
    name: 30,
    position: 30,
    text: { note: "Why it exists" },
    thread: ROOT,
    re: [BOB, FIELD_NAME],
    field: { slot: "note", senderKind: "app" },
  });
  const title = messageView({
    kind: 11,
    sender: BOT,
    name: 31,
    position: 31,
    text: { title: "From the field" },
    thread: ROOT,
    re: [BOT, FIELD_NAME],
    field: { slot: "title", senderKind: "bot" },
  });
  const threadOf = (state: ReadingState) =>
    state.channels.get(hexOf(CHANNEL, 32))?.threads.get(keyOf(ROOT));
  for (const order of [
    [reply, note, title],
    [note, title, reply],
  ]) {
    let state = emptyReading();
    for (const view of order) state = takeViews(state, [view]);
    const rootless = threadOf(state);
    assert.ok(rootless, "the reply makes the thread");
    assert.equal(rootless.root, undefined);
    assert.equal(rootless.note, undefined, "no note without the root");
    assert.equal(rootless.sessionTitle, undefined, "no title without the root");
    state = takeViews(state, [root]);
    assert.equal(threadOf(state)?.note?.text, "Why it exists", "the root's page brings the note");
    assert.equal(threadOf(state)?.sessionTitle, "From the field");
  }
});

test("the newest field message is the newest by position, whatever order the pages bring them in", () => {
  const talk = new Session();
  const view = (position: number, title: string) =>
    messageView({
      kind: 11,
      sender: BOT,
      name: position,
      position,
      text: { title },
      thread: talk.prompt,
      re: [BOT, FIELD_NAME],
      field: { slot: "title", senderKind: "bot" },
    });
  talk.state = takeViews(talk.state, [view(40, "Newer")]);
  talk.state = takeViews(talk.state, [view(30, "Older, from an older page")]);
  assert.equal(threadTitle(talk.thread), "Newer");
});

test("a field message is never a search result", () => {
  const view = messageView({
    kind: 11,
    text: { note: "find me" },
    thread: [ALICE, 1],
    re: [ALICE, FIELD_NAME],
    field: { slot: "note", senderKind: "app" },
  });
  assert.equal(searchable(readMessage(view)), undefined);
});
