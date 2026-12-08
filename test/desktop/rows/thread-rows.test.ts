/**
 * The rows of a thread and of a typed word's answer: their heads, turns and lengths, and that the reading read again gives the same
 * rows. The row cases of the Swift `ThreadColumnTests` and `LineViewsTests`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Message } from "../../../desktop/pages/shared/reading/message.ts";
import { emptyReading, takeViews } from "../../../desktop/pages/shared/reading/reading.ts";
import { channelJoins } from "../../../desktop/pages/shared/rows/grouping.ts";
import { answered, buildRows } from "../../../desktop/pages/shared/rows/thread-rows.ts";
import { CHANNEL, hexOf } from "../reading/fixtures.ts";
import { ALICE, BOB, BOT, keyOf, READ, Session, START, shape } from "./session.ts";

const never = () => false;
const open = () => true;
const notices = (message: Message) => message.body.is === "text" && message.body.say === "notice";
const lines = (count: number) =>
  Array.from({ length: count }, (_, i) => `+line ${i + 1}`).join("\n");
const diff = (body: string) => ({
  preview: { title: "Update(a.txt)", summary: "", body, language: "diff" },
});
const column = <K extends "joins" | "showsHead" | "duration" | "gap">(s: Session, field: K) =>
  s.rows.map((row) => row[field]);

test("a thread with nothing in it has no rows", () => {
  assert.deepEqual(new Session().rows, []);
});

test("a diff of 20,000 lines is one head and rows of 200 lines", () => {
  const s = new Session();
  s.line("Edit", diff(lines(20_000)));
  const rows = s.rows;
  assert.equal(rows.length, 1 + 100);
  assert.equal(new Set(rows.map((row) => row.id)).size, rows.length, "each row has an identity");
  assert.equal(rows[0]?.content.is, "line");
  const last = rows[100]?.content;
  assert.ok(last?.is === "body");
  assert.equal(last.index, 99);
  assert.ok(
    rows.slice(1).every((row) => row.time === undefined),
    "the body rows open no day",
  );
});

test("a closed long diff has its first row alone and an open one all of them; the block is named by its call", () => {
  const s = new Session();
  s.line("Edit", diff(lines(450)));
  assert.equal(buildRows(s.thread, never, never).length, 1 + 1);
  const key = `call ${keyOf([BOT, 3])}`;
  assert.equal(buildRows(s.thread, never, (k) => k === key).length, 1 + 3);
  s.line("Edit", diff(lines(30)));
  assert.equal(buildRows(s.thread, never, never).length, 2 + 2, "30 lines are one row, whole");
});

test("a record and a line with no preview are one row, and an empty body has none", () => {
  const s = new Session();
  s.line("Run: ls");
  s.line("Asked", { preview: { title: "Asked", summary: "", body: "a\nb", record: true } });
  s.line("Edit", diff(""));
  assert.equal(s.rows.length, 3);
});

test("the rows keep the order of the entries, and an answer's later segment draws no head", () => {
  const s = new Session();
  s.part(0xaa, "Before. ");
  s.line("Run: ls");
  s.part(0xaa, "After.");
  assert.deepEqual(shape(s.rows), ["segment", "line Run: ls", "segment"]);
  assert.deepEqual(column(s, "showsHead"), [true, false, false]);
});

test("a later segment draws no head even when it cannot join the one above", () => {
  const s = new Session();
  s.part(0xaa, "Before. ");
  s.typed("and this");
  s.part(0xaa, "After.");
  assert.deepEqual(column(s, "joins"), [false, false, false]);
  assert.deepEqual(column(s, "showsHead"), [true, true, false]);
});

test("a run of messages that cannot be read is one row with its count", () => {
  const s = new Session();
  const line = s.line("Run: ls", { status: "in_progress" });
  for (let i = 0; i < 12; i++) s.unreadable(BOT, line, 11);
  const rows = s.rows;
  assert.equal(rows.length, 2);
  const content = rows[1]?.content;
  assert.ok(content?.is === "unreadable");
  assert.equal(content.count, 12);
});

test("rows of one author join and anything drawn between breaks them", () => {
  const s = new Session();
  s.typed("one");
  s.typed("two");
  s.line("Read: a.txt");
  s.typed("three");
  assert.deepEqual(column(s, "joins"), [false, true, false, false]);
});

test("a call that opens the bot's reply carries the bot's head, and the text after it joins that head (#136)", () => {
  const s = new Session();
  s.typed("read the file");
  s.line("Read: a.txt");
  s.text("Its first line is a title.");
  s.line("Read: b.txt");
  assert.deepEqual(column(s, "showsHead"), [true, true, false, false]);
  assert.equal(s.rows[1]?.head?.author, hexOf(BOT, 32));
  assert.deepEqual(column(s, "joins"), [false, false, true, false]);
});

test("a fold that opens the bot's reply carries the bot's head", () => {
  const s = new Session();
  s.typed("read the file");
  s.call("Read: a.txt", {}, READ);
  assert.equal(s.rows[1]?.head?.author, hexOf(BOT, 32));
  assert.ok(s.rows[1]?.showsHead);
});

test("a bot's reply has one head through its calls and system events (#166)", () => {
  const s = new Session();
  s.typed("run the tests");
  s.text("Running them.");
  s.line("Bash: npm test");
  s.text("They pass.");
  s.say("notice", "Stopped.");
  s.text("Anything else?");
  s.typed("no");
  const rows = buildRows(s.thread, notices, open);
  assert.deepEqual(
    rows.map((row) => row.showsHead),
    [true, true, false, false, false, false, true],
  );
  assert.deepEqual(
    rows.map((row) => row.joins),
    [false, false, false, true, false, true, false],
  );
});

test("a bot's text after unreadable messages opens its own head", () => {
  const s = new Session();
  s.text("First.");
  s.unreadable();
  s.unreadable();
  s.text("Second.");
  assert.equal(s.rows[1]?.content.is, "unreadable");
  assert.deepEqual(column(s, "joins"), [false, false, false]);
  assert.ok(s.rows[2]?.showsHead);
});

test("a scheduled run opens a turn of its own, with its own head and length", () => {
  const s = new Session();
  s.text("Done earlier.");
  s.run();
  s.line("Read: a.txt");
  s.text("Read it.");
  s.footer("5s");
  assert.deepEqual(column(s, "showsHead"), [true, false, true, false]);
  assert.deepEqual(column(s, "duration"), [undefined, undefined, "5s", undefined]);
});

test("a single unreadable message is a head with a message's gap", () => {
  const s = new Session();
  s.typed("one");
  s.put(1, BOT, {}, { inThread: true });
  const content = s.rows[1]?.content;
  assert.ok(content?.is === "unreadable");
  assert.equal(content.count, 1);
  assert.ok(s.rows[1]?.head);
  assert.equal(s.rows[1]?.gap, "message");
});

test("another day starts a head again", () => {
  const s = new Session();
  s.typed("one", ALICE, START);
  s.typed("two", ALICE, START + 3 * 86_400_000);
  assert.deepEqual(column(s, "joins"), [false, false]);
});

test("a work's end draws nothing, so it breaks nothing between a person's messages", () => {
  const s = new Session();
  s.typed("one");
  s.footer();
  s.typed("two");
  assert.equal(s.rows.length, 2);
  assert.ok(s.rows[1]?.joins);
});

test("a system event is no head and breaks the group of a person", () => {
  const s = new Session();
  s.typed("one");
  s.say("notice", "Stopped.");
  s.typed("two");
  const rows = buildRows(s.thread, notices, open);
  assert.deepEqual(
    rows.map((row) => row.joins),
    [false, false, false],
  );
  assert.equal(rows[1]?.head, undefined);
});

test("a request is drawn without a head", () => {
  const s = new Session();
  s.put(9, BOT, { title: "Allow?", request: {} }, { inThread: true });
  assert.equal(s.rows[0]?.content.is, "message");
  assert.equal(s.rows[0]?.head, undefined);
});

test("the length stands beside the time of the bot's answer", () => {
  const s = new Session();
  s.answer();
  s.footer();
  assert.deepEqual(column(s, "duration"), ["4s"]);
});

test("a turn of calls alone gives its length to the head over its first call, never a person's (#136)", () => {
  const s = new Session();
  s.typed("one");
  s.line("Read: a.txt");
  s.footer();
  assert.deepEqual(column(s, "duration"), [undefined, "4s"]);
});

test("a footer with no length draws no row and gives none", () => {
  const s = new Session();
  s.typed("one");
  s.footer("");
  assert.equal(s.rows.length, 1);
  s.answer();
  s.footer("");
  assert.equal(s.rows.at(-1)?.duration, undefined);
});

test("a person's prompt closes the turn, so that a later length is not the earlier answer's", () => {
  const s = new Session();
  s.part(0xa1);
  s.typed("/stop");
  s.line("Read: a.txt");
  s.footer("9s");
  assert.deepEqual(column(s, "duration"), [undefined, undefined, "9s"]);
});

test("a work's end closes its turn and the next one has its own head and length", () => {
  const s = new Session();
  s.part(0xa1);
  s.footer("4s");
  s.line("Read: a.txt");
  s.footer("9s");
  assert.deepEqual(column(s, "duration"), ["4s", "9s"]);
  assert.ok(s.rows[1]?.showsHead);
});

test("each idle turn has its head and its length", () => {
  const s = new Session();
  s.part(0xa1);
  s.footer("4s");
  s.part(0xa2);
  s.footer("9s");
  assert.deepEqual(column(s, "duration"), ["4s", "9s"]);
  assert.deepEqual(column(s, "joins"), [false, false]);
});

test("the gap above a row is its group's, a message's or a card's", () => {
  const s = new Session();
  s.typed("one");
  s.typed("two");
  s.line("Read: a.txt");
  s.typed("three");
  assert.deepEqual(column(s, "gap"), ["message", "group", "message", "message"]);
});

test("a thread between people has no bot: its replies group by author, and an unreadable group breaks them", () => {
  const s = new Session();
  const root = s.put(1, ALICE, { markdown: "root" });
  const reply = (from: number, body: object | undefined) =>
    s.put(1, from, body, { thread: root, re: root });
  reply(ALICE, { markdown: "a" });
  reply(ALICE, { markdown: "b" });
  reply(BOB, { markdown: "c" });
  const thread = s.channel.threads.get(keyOf(root));
  assert.ok(thread && thread.bot === undefined);
  const rows = buildRows(thread, never, open);
  assert.deepEqual(
    rows.map((row) => row.joins),
    [false, true, false],
  );
  reply(BOB, {});
  reply(BOB, {});
  reply(BOB, { markdown: "d" });
  const after = s.channel.threads.get(keyOf(root));
  assert.ok(after);
  assert.deepEqual(
    buildRows(after, never, open).map((row) => [row.content.is, row.joins]),
    [
      ["message", false],
      ["message", true],
      ["message", false],
      ["unreadable", false],
      ["message", false],
    ],
  );
});

// MARK: a typed word's answer

const word = (s: Session) => answered(s.thread, keyOf(s.prompt), open);

test("a word's answer that starts with a call or a segment says its length on a line of its own", () => {
  const s = new Session();
  s.line("Read: a.txt");
  s.answer();
  s.footer("3s");
  assert.equal(word(s).rows[0]?.duration, "3s", "the call's row carries it");
  assert.equal(word(s).worked, "Worked for 3s");
  const t = new Session();
  t.answer();
  t.footer("3s");
  assert.equal(word(t).worked, "Worked for 3s");
});

test("a word's answer that starts with a text or a lone unreadable message says its length once, beside its time", () => {
  const s = new Session();
  s.text("Done.");
  s.footer("3s");
  assert.equal(word(s).rows[0]?.duration, "3s");
  assert.equal(word(s).worked, undefined);
  const t = new Session();
  t.put(1, BOT, {}, { inThread: true });
  t.footer("3s");
  assert.equal(word(t).rows[0]?.duration, "3s");
  assert.equal(word(t).worked, undefined);
});

test("a word's answer with no length says none", () => {
  const s = new Session();
  s.answer();
  assert.equal(word(s).worked, undefined);
});

test("a word's answer says that its prompt was cut or never run, and nothing otherwise", () => {
  const state = (kind: number | undefined) => {
    const s = new Session();
    if (kind !== undefined) s.put(kind, BOT, {}, { re: s.prompt });
    return word(s).state;
  };
  assert.equal(state(6), "Interrupted");
  assert.equal(state(7), "Not run");
  assert.equal(state(5), undefined);
  assert.equal(state(undefined), undefined, "running");
  assert.equal(answered(new Session().thread, "unknown", open).state, undefined);
});

test("a word's answer holds the thread's rows, with no system events", () => {
  const s = new Session();
  s.publishProfile();
  s.say("notice", "Stopped.");
  s.line("Edit", diff(lines(450)));
  const { rows } = answered(s.thread, keyOf(s.prompt), never);
  assert.deepEqual(rows, buildRows(s.thread, never, never));
  assert.ok(rows[0]?.head, "a notice is drawn as a message there");
});

// MARK: the same rows after the reading is read again

test("the same views give the same rows and joins, folded one at a time, in one batch or in any order", () => {
  const s = new Session();
  s.typed("one");
  s.typed("two", BOB);
  const slow = s.call("Bash: slow", { status: "in_progress" });
  s.call("Bash: fast");
  const shot = s.call("Read: shot.png", {}, READ);
  s.image(shot);
  s.part(0xaa, "Before. ");
  s.line("Edit", diff(lines(250)));
  s.part(0xaa, "After.");
  s.edit(slow, "Bash: slow", { fold: READ });
  s.unreadable();
  s.unreadable();
  s.footer("9s");
  s.put(1, ALICE, { markdown: "top one" });
  s.put(1, ALICE, { markdown: "top two" });
  s.word();

  const read = (batches: readonly (readonly unknown[])[]) => {
    let state = emptyReading();
    for (const batch of batches) state = takeViews(state, batch);
    const channel = state.channels.get(hexOf(CHANNEL, 32));
    const thread = channel?.threads.get(keyOf(s.prompt));
    assert.ok(channel && thread);
    return {
      rows: buildRows(thread, never, open),
      closed: buildRows(thread, never, never),
      joins: [...channelJoins(channel, undefined)],
    };
  };
  const batch = read([s.views]);
  assert.deepEqual(batch.rows, s.rows, "the live fold, one view at a time");
  assert.deepEqual(batch.joins, [...channelJoins(s.channel, undefined)]);
  assert.deepEqual(read([...s.views].reverse().map((view) => [view])), batch, "newest first");
  assert.deepEqual(read([s.views.slice(5), s.views.slice(0, 5)]), batch, "an older page last");
  assert.ok(batch.joins.length > 0, "the check covers a join");
  assert.ok(
    batch.rows.some((row) => row.content.is === "fold"),
    "and a fold",
  );
});
